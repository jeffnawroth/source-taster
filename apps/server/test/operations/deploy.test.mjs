// SPDX-License-Identifier: AGPL-3.0-or-later
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const guard = resolve("apps/server/ops/deployment.mjs");

test("deployment guard refuses missing exact configuration and never starts deployment", () => {
  const r = spawnSync(process.execPath, ["apps/server/ops/deployment.mjs"], {
    env: { PATH: process.env.PATH },
    encoding: "utf8",
  });
  assert.equal(r.status, 78);
  assert.deepEqual(JSON.parse(r.stderr), { code: "deployment-refused" });
});

// Public-preview publication (#421, ADR-0030). Every key, packet and release
// check below is synthetic and generated here; none of it is release evidence.
// The guard runs in a throwaway git repository whose release check is a stub
// that records its arguments, so each refusal shows whether it got that far.
const previewGates = [
  "ci",
  "security",
  "licenses",
  "source-publication",
  "load-replay",
  "live-load",
  "sources",
  "providers",
  "isolation",
  "browser",
  "legal-tax",
  "selected-dependencies",
  "hosting",
  "recovery",
];
const digest = (text) => createHash("sha256").update(text).digest("hex");

const fixture = (() => {
  const root = mkdtempSync(join(tmpdir(), "deploy-preview-"));
  mkdirSync(join(root, "apps/server/scripts"), { recursive: true });
  // getBuiltinModule works whether Node loads the stub as CommonJS or ESM.
  writeFileSync(
    join(root, "apps/server/scripts/release-check.ts"),
    `const fs = process.getBuiltinModule("node:fs");
fs.writeFileSync(process.env.STUB_MARKER, JSON.stringify(process.argv.slice(2)));
process.exit(Number(process.env.STUB_EXIT));
`,
  );
  const git = (...args) =>
    spawnSync(
      "git",
      [
        "-c",
        "user.name=fixture",
        "-c",
        "user.email=fixture@example.invalid",
        "-c",
        "commit.gpgsign=false",
        ...args,
      ],
      { cwd: root, encoding: "utf8" },
    );
  git("init", "-q");
  git("add", ".");
  git("commit", "-q", "-m", "fixture");
  const commit = git("rev-parse", "HEAD").stdout.trim();
  assert.match(commit, /^[a-f0-9]{40}$/);
  const keys = generateKeyPairSync("ed25519");
  const other = generateKeyPairSync("ed25519");
  return { root, commit, keys, other };
})();

function previewConfig() {
  const environment = { SOURCE_TASTER_LAUNCH_PROFILE: "public-preview" };
  return {
    profile: "public-preview",
    program: "verification",
    commit: fixture.commit,
    region: "osc-fr1",
    appId: "00000000-0000-4000-8000-000000000000",
    runtime: "node24-pg18",
    mode: "hosted",
    providerRegisterSha256: digest("provider-register"),
    extraction: {
      enforcement: "os-enforced",
      image: `sha256:${digest("extraction-image")}`,
    },
    processes: {
      web: { environment: { ...environment } },
      worker: { environment: { ...environment } },
    },
  };
}

function previewPacket(configSha256) {
  const issuedAt = new Date(Date.now() - 60_000).toISOString();
  return {
    commit: fixture.commit,
    configSha256,
    issuedAt,
    expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    gates: Object.fromEntries(
      previewGates.map((name) => [
        name,
        { status: "passed", evidenceSha256: digest(`evidence:${name}`) },
      ]),
    ),
  };
}

/** Runs the guard; each mutate hook changes one input of a passing preview. */
function run({
  config: mutateConfig = () => {},
  packet: mutatePacket = () => {},
  env: mutateEnv = () => {},
  signWith = fixture.keys.privateKey,
  signedBytes,
  releaseExit = 0,
} = {}) {
  const dir = mkdtempSync(join(tmpdir(), "deploy-preview-run-"));
  const config = previewConfig();
  mutateConfig(config);
  const configBytes = JSON.stringify(config);
  const configSha256 = digest(configBytes);
  const packet = previewPacket(configSha256);
  packet.gates["legal-tax"].approvalKind = "operator-approved";
  mutatePacket(packet);
  const packetBytes = JSON.stringify(packet);
  const files = {
    config: join(dir, "deploy.json"),
    packet: join(dir, "approval.json"),
    signature: join(dir, "approval.sig"),
    key: join(dir, "approval.pem"),
    marker: join(dir, "release-check.argv"),
  };
  writeFileSync(files.config, configBytes);
  writeFileSync(files.packet, packetBytes);
  writeFileSync(
    files.signature,
    sign(null, Buffer.from(signedBytes ?? packetBytes), signWith).toString(
      "base64",
    ),
  );
  writeFileSync(
    files.key,
    fixture.keys.publicKey.export({ type: "spki", format: "pem" }),
  );
  const env = {
    PATH: process.env.PATH,
    OPS_DEPLOY_CONFIG: files.config,
    OPS_COMMIT: fixture.commit,
    OPS_CONFIG_SHA256: configSha256,
    OPS_APPROVAL_PACKET: files.packet,
    OPS_APPROVAL_SIGNATURE: files.signature,
    OPS_APPROVAL_PUBLIC_KEY: files.key,
    SOURCE_TASTER_LOAD_REPORT: join(dir, "load-report.json"),
    STUB_MARKER: files.marker,
    STUB_EXIT: String(releaseExit),
  };
  mutateEnv(env);
  const r = spawnSync(process.execPath, [guard], {
    cwd: fixture.root,
    env,
    encoding: "utf8",
  });
  return {
    ...r,
    config,
    configSha256,
    packet,
    releaseArgs: existsSync(files.marker)
      ? JSON.parse(readFileSync(files.marker, "utf8"))
      : undefined,
  };
}

function assertRefused(r, { releaseCheckRan = false } = {}) {
  assert.equal(r.status, 78, r.stderr);
  assert.equal(r.stdout, "");
  assert.deepEqual(JSON.parse(r.stderr), { code: "deployment-refused" });
  if (releaseCheckRan)
    assert.deepEqual(r.releaseArgs, ["--profile", "public-preview"]);
  else assert.equal(r.releaseArgs, undefined);
}

test("public-preview profile emits the publication without a Measured configuration", () => {
  const r = run();
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.releaseArgs, ["--profile", "public-preview"]);
  assert.deepEqual(JSON.parse(r.stdout), {
    version: 1,
    program: "verification",
    profile: "public-preview",
    commit: fixture.commit,
    configSha256: r.configSha256,
    region: "osc-fr1",
    appId: r.config.appId,
    configuration: null,
    measuredConfiguration: null,
    registrySha256: null,
    releaseCheckExitCode: 0,
    issuedAt: r.packet.issuedAt,
    expiresAt: r.packet.expiresAt,
    gates: r.packet.gates,
    activationEvidenceSha256: null,
    configurationDigest: null,
    evidenceDigest: null,
    complete: true,
  });
  assert.deepEqual(Object.keys(JSON.parse(r.stdout).gates), previewGates);
});

test("public-preview profile refuses a non-zero preview release check", () => {
  assertRefused(run({ releaseExit: 78 }), { releaseCheckRan: true });
});

test("the public-preview profile refuses Operator approval when paid Plans are active", () => {
  assertRefused(run({ config: (c) => (c.paidPlansActive = true) }));
});

test("the public-preview profile accepts Operator approval in the free preview and lawyer review in either state", () => {
  for (const [paidPlansActive, approvalKind] of [
    [false, "operator-approved"],
    [false, "lawyer-reviewed"],
    [true, "lawyer-reviewed"],
  ]) {
    const r = run({
      config: (c) => (c.paidPlansActive = paidPlansActive),
      packet: (p) => (p.gates["legal-tax"].approvalKind = approvalKind),
    });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(
      JSON.parse(r.stdout).gates["legal-tax"].approvalKind,
      approvalKind,
    );
  }
});

test("the public-preview profile requires a recognized legal approval kind", () => {
  assertRefused(
    run({ packet: (p) => delete p.gates["legal-tax"].approvalKind }),
  );
  assertRefused(
    run({ packet: (p) => (p.gates["legal-tax"].approvalKind = "reviewed") }),
  );
});

test("public-preview profile refuses a missing or failed remaining gate", () => {
  for (const name of previewGates) {
    assertRefused(run({ packet: (p) => delete p.gates[name] }));
    assertRefused(run({ packet: (p) => (p.gates[name].status = "failed") }));
    assertRefused(
      run({ packet: (p) => (p.gates[name].evidenceSha256 = "unreviewed") }),
    );
  }
});

test("public-preview profile refuses a packet carrying a waived Measured gate", () => {
  for (const name of ["quality", "calibration", "active-configuration"])
    assertRefused(
      run({
        packet: (p) =>
          (p.gates[name] = {
            status: "passed",
            evidenceSha256: digest(`evidence:${name}`),
          }),
      }),
    );
});

test("public-preview profile refuses a packet signature, commit or config mismatch", () => {
  assertRefused(run({ signWith: fixture.other.privateKey }));
  assertRefused(run({ signedBytes: "{}" }));
  assertRefused(run({ packet: (p) => (p.commit = "f".repeat(40)) }));
  assertRefused(run({ packet: (p) => (p.configSha256 = digest("other")) }));
  assertRefused(run({ env: (e) => (e.OPS_COMMIT = "f".repeat(40)) }));
  assertRefused(run({ env: (e) => (e.OPS_CONFIG_SHA256 = digest("other")) }));
  assertRefused(run({ config: (c) => (c.commit = "f".repeat(40)) }));
  assertRefused(
    run({
      packet: (p) => (p.expiresAt = new Date(Date.now() - 1_000).toISOString()),
    }),
  );
  for (const issuedAt of [
    new Date(Date.now() + 60_000).toISOString(),
    new Date(Date.now() - 86_400_000 - 60_000).toISOString(),
    "not-a-date",
  ])
    assertRefused(run({ packet: (p) => (p.issuedAt = issuedAt) }));
});

test("public-preview profile refuses each wrong deployment field", () => {
  for (const mutate of [
    (c) => (c.program = "service"),
    (c) => (c.region = "osc-secnum-fr1"),
    (c) => (c.appId = "not-an-app-id"),
    (c) => (c.runtime = "node22-pg17"),
    (c) => (c.mode = "standalone"),
    (c) => (c.extraction.enforcement = "advisory"),
    (c) => (c.extraction.image = "latest"),
    (c) => (c.providerRegisterSha256 = "unreviewed"),
    (c) => (c.paidPlansActive = "false"),
    (c) => (c.paidPlansActive = null),
  ])
    assertRefused(run({ config: mutate }));
});

test("public-preview profile refuses a Measured configuration in the config", () => {
  for (const [field, value] of [
    ["measuredConfiguration", `sha256:${digest("measured")}`],
    ["configurationDigest", `sha256:${digest("configuration")}`],
    ["measuredConfigurationEvidence", `sha256:${digest("evidence")}`],
    ["registrySha256", digest("registry")],
    ["measuredConfiguration", null],
  ])
    assertRefused(run({ config: (c) => (c[field] = value) }));
});

test("public-preview profile requires the launch profile on both runtime processes", () => {
  for (const name of ["web", "worker"]) {
    assertRefused(run({ config: (c) => delete c.processes[name] }));
    assertRefused(
      run({
        config: (c) =>
          delete c.processes[name].environment.SOURCE_TASTER_LAUNCH_PROFILE,
      }),
    );
    assertRefused(
      run({
        config: (c) =>
          (c.processes[name].environment.SOURCE_TASTER_LAUNCH_PROFILE =
            "normal"),
      }),
    );
    for (const key of [
      "SOURCE_TASTER_MEASURED_CONFIGURATIONS",
      "SOURCE_TASTER_QUALITY_EXTRACTION",
    ])
      assertRefused(
        run({
          config: (c) =>
            (c.processes[name].environment[key] = "/reviewed/file"),
        }),
      );
    for (const [key, value] of [
      ["SOURCE_TASTER_SEMANTICSCHOLAR_ENABLED", "true"],
      ["SOURCE_TASTER_OPENLIBRARY_ENABLED", "true"],
      ["SOURCE_TASTER_GOOGLEBOOKS_ENABLED", "true"],
      ["SOURCE_TASTER_URL_ENABLED", "true"],
      ["SOURCE_TASTER_INTERNETARCHIVE_ENABLED", "true"],
      ["SOURCE_TASTER_OPENALEX_ENABLED", "true"],
      ["SOURCE_TASTER_AI_EXTRACTION", ""],
    ])
      assertRefused(
        run({
          config: (c) => (c.processes[name].environment[key] = value),
        }),
      );
  }
});

test("public-preview preflight refuses Measured inputs and needs the load report", () => {
  assertRefused(run({ env: (e) => delete e.SOURCE_TASTER_LOAD_REPORT }));
  for (const key of [
    "SOURCE_TASTER_MEASURED_CONFIGURATIONS",
    "SOURCE_TASTER_QUALITY_EXTRACTION",
  ])
    assertRefused(run({ env: (e) => (e[key] = "/reviewed/file") }));
});

test("a missing or misspelled profile follows the normal path", () => {
  // The fixture names no Measured configuration, which the normal path
  // requires, so it refuses before reading the packet or any release check.
  for (const profile of [
    undefined,
    "Public-Preview",
    "public_preview",
    "",
    null,
    true,
    ["public-preview"],
    { profile: "public-preview" },
  ])
    assertRefused(
      run({
        config: (c) => {
          if (profile === undefined) delete c.profile;
          else c.profile = profile;
        },
      }),
    );
});

// Hosting target (#460, spec #458). A missing `hostingTarget` means Scalingo;
// config and packet must name the same target.
const invalidTargets = [
  "single-host",
  "Scalingo",
  "",
  null,
  true,
  ["scalingo"],
  { hostingTarget: "scalingo" },
];

test("public-preview profile accepts an explicit Scalingo target with the same publication", () => {
  const implicit = JSON.parse(run().stdout);
  for (const [config, packet] of [
    [true, true],
    [true, false],
    [false, true],
  ]) {
    const r = run({
      config: (c) => config && (c.hostingTarget = "scalingo"),
      packet: (p) => packet && (p.hostingTarget = "scalingo"),
    });
    assert.equal(r.status, 0, r.stderr);
    const publication = JSON.parse(r.stdout);
    assert.deepEqual(Object.keys(publication), Object.keys(implicit));
    assert.equal(publication.region, "osc-fr1");
    assert.equal(publication.appId, r.config.appId);
  }
});

test("public-preview profile refuses an unknown target or a config/packet target mismatch", () => {
  for (const target of invalidTargets) {
    assertRefused(run({ config: (c) => (c.hostingTarget = target) }));
    assertRefused(run({ packet: (p) => (p.hostingTarget = target) }));
    assertRefused(
      run({
        config: (c) => (c.hostingTarget = target),
        packet: (p) => (p.hostingTarget = target),
      }),
    );
  }
});

/**
 * A normal-profile run that gets as far as the release check. The stub then
 * passes, and the guard refuses afterwards because the synthetic registry is
 * not the signed one; `releaseArgs` shows whether the target checks let it in.
 */
function runNormal({ config = () => {}, packet = () => {} } = {}) {
  return run({
    config: (c) => {
      delete c.profile;
      delete c.processes;
      c.measuredConfiguration = `sha256:${digest("measured")}`;
      c.configurationDigest = `sha256:${digest("configuration")}`;
      c.measuredConfigurationEvidence = `sha256:${digest("evidence")}`;
      c.registrySha256 = digest("registry");
      config(c);
    },
    packet: (p) => {
      for (const name of ["quality", "calibration", "active-configuration"])
        p.gates[name] = {
          status: "passed",
          evidenceSha256: digest(`evidence:${name}`),
        };
      packet(p);
    },
    env: (e) => {
      e.SOURCE_TASTER_MEASURED_CONFIGURATIONS = e.STUB_MARKER + ".missing";
      e.SOURCE_TASTER_QUALITY_CONFIGURATION = "/reviewed/configuration";
      e.SOURCE_TASTER_QUALITY_ROOT = "/reviewed/root";
    },
  });
}

test("the normal profile requires lawyer review before release checks when paid Plans are active", () => {
  const config = (c) => (c.paidPlansActive = true);
  assertRefused(runNormal({ config }));
  const reviewed = runNormal({
    config,
    packet: (p) => (p.gates["legal-tax"].approvalKind = "lawyer-reviewed"),
  });
  assert.deepEqual(reviewed.releaseArgs, []);
});

test("normal profile reaches the release check with an implicit or explicit Scalingo target", () => {
  for (const [config, packet] of [
    [false, false],
    [true, true],
    [true, false],
    [false, true],
  ]) {
    const r = runNormal({
      config: (c) => config && (c.hostingTarget = "scalingo"),
      packet: (p) => packet && (p.hostingTarget = "scalingo"),
    });
    assert.equal(r.status, 78, r.stderr);
    assert.deepEqual(r.releaseArgs, []);
  }
});

test("normal profile refuses an unknown target or a mismatch before the release check", () => {
  for (const target of invalidTargets)
    for (const mutate of [
      { config: (c) => (c.hostingTarget = target) },
      { packet: (p) => (p.hostingTarget = target) },
      {
        config: (c) => (c.hostingTarget = target),
        packet: (p) => (p.hostingTarget = target),
      },
    ]) {
      const r = runNormal(mutate);
      assert.equal(r.status, 78, r.stderr);
      assert.deepEqual(JSON.parse(r.stderr), { code: "deployment-refused" });
      assert.equal(r.releaseArgs, undefined);
    }
});

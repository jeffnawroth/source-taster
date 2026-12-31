// SPDX-License-Identifier: AGPL-3.0-or-later
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { copyFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const guard = resolve("apps/server/ops/deployment.mjs");

test("deployment guard refuses missing exact configuration and never starts deployment", () => {
  const r = spawnSync(process.execPath, ["apps/server/ops/deployment.mjs"], {
    env: { PATH: process.env.PATH },
    encoding: "utf8",
  });
  assert.equal(r.status, 78);
  assert.deepEqual(JSON.parse(r.stderr), {
    code: "deployment-refused",
    reason: "unreadable",
  });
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

after(() => rmSync(fixture.root, { recursive: true, force: true }));

function previewConfig() {
  const environment = { SOURCE_TASTER_LAUNCH_PROFILE: "public-preview" };
  return {
    profile: "public-preview",
    audience: "non-public",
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
  guardPath = guard,
} = {}) {
  const dir = mkdtempSync(join(fixture.root, "run-"));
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
  const r = spawnSync(process.execPath, [guardPath], {
    cwd: fixture.root,
    env,
    encoding: "utf8",
  });
  return {
    ...r,
    config,
    configSha256,
    configFile: files.config,
    packet,
    releaseArgs: existsSync(files.marker)
      ? JSON.parse(readFileSync(files.marker, "utf8"))
      : undefined,
  };
}

/** Exit 78, no publication and exactly `reason` on stderr (D4, spec #458). */
function assertRefused(r, reason, { releaseCheckRan = false } = {}) {
  assert.equal(r.status, 78, r.stderr);
  assert.equal(r.stdout, "");
  assert.equal(
    r.stderr,
    `${JSON.stringify({ code: "deployment-refused", reason })}\n`,
  );
  if (releaseCheckRan === true)
    assert.deepEqual(r.releaseArgs, ["--profile", "public-preview"]);
  else if (releaseCheckRan) assert.deepEqual(r.releaseArgs, releaseCheckRan);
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
    audience: "non-public",
    complete: true,
  });
  assert.deepEqual(Object.keys(JSON.parse(r.stdout).gates), previewGates);
});

test("public-preview profile refuses a non-zero preview release check", () => {
  assertRefused(run({ releaseExit: 78 }), "release-not-qualified", {
    releaseCheckRan: true,
  });
});

// Legal and tax gate (#467): one rule for every hosting target. `run` and
// `runSingleHost` are hoisted function declarations defined below.
const legalGateTargets = [
  ["Scalingo", (options) => run(options)],
  ["single-host", (options) => runSingleHost(options)],
];

test("the public-preview profile refuses Operator approval when paid Plans are active on every target", () => {
  for (const [, runTarget] of legalGateTargets)
    assertRefused(
      runTarget({ config: (c) => (c.paidPlansActive = true) }),
      "legal-approval",
    );
});

test("the public-preview profile accepts Operator approval in the free preview and lawyer review in either state on every target", () => {
  for (const [target, runTarget] of legalGateTargets)
    for (const [paidPlansActive, approvalKind] of [
      [undefined, "operator-approved"],
      [false, "operator-approved"],
      [false, "lawyer-reviewed"],
      [true, "lawyer-reviewed"],
    ]) {
      const r = runTarget({
        config: (c) => {
          if (paidPlansActive !== undefined)
            c.paidPlansActive = paidPlansActive;
        },
        packet: (p) => (p.gates["legal-tax"].approvalKind = approvalKind),
      });
      assert.equal(r.status, 0, `${target}: ${r.stderr}`);
      assert.equal(
        JSON.parse(r.stdout).gates["legal-tax"].approvalKind,
        approvalKind,
      );
    }
});

test("the public-preview profile requires a recognized legal approval kind on every target", () => {
  for (const [, runTarget] of legalGateTargets) {
    assertRefused(
      runTarget({ packet: (p) => delete p.gates["legal-tax"].approvalKind }),
      "legal-approval",
    );
    assertRefused(
      runTarget({
        packet: (p) => (p.gates["legal-tax"].approvalKind = "reviewed"),
      }),
      "legal-approval",
    );
  }
});

test("public-preview profile refuses a missing or failed remaining gate", () => {
  for (const name of previewGates) {
    assertRefused(run({ packet: (p) => delete p.gates[name] }), "gates");
    assertRefused(
      run({ packet: (p) => (p.gates[name].status = "failed") }),
      "gates",
    );
    assertRefused(
      run({ packet: (p) => (p.gates[name].evidenceSha256 = "unreviewed") }),
      "gates",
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
      "gates",
    );
});

test("public-preview profile refuses a packet signature, commit or config mismatch", () => {
  assertRefused(run({ signWith: fixture.other.privateKey }), "packet");
  assertRefused(run({ signedBytes: "{}" }), "packet");
  assertRefused(run({ packet: (p) => (p.commit = "f".repeat(40)) }), "packet");
  assertRefused(
    run({ packet: (p) => (p.configSha256 = digest("other")) }),
    "packet",
  );
  assertRefused(
    run({ env: (e) => (e.OPS_COMMIT = "f".repeat(40)) }),
    "configuration",
  );
  assertRefused(
    run({ env: (e) => (e.OPS_CONFIG_SHA256 = digest("other")) }),
    "configuration",
  );
  assertRefused(
    run({ config: (c) => (c.commit = "f".repeat(40)) }),
    "configuration",
  );
  assertRefused(
    run({
      packet: (p) => (p.expiresAt = new Date(Date.now() - 1_000).toISOString()),
    }),
    "packet",
  );
  for (const issuedAt of [
    new Date(Date.now() + 60_000).toISOString(),
    new Date(Date.now() - 86_400_000 - 60_000).toISOString(),
    "not-a-date",
  ])
    assertRefused(run({ packet: (p) => (p.issuedAt = issuedAt) }), "packet");
});

test("the guard refuses a missing or non-JSON configuration, packet or key as unreadable", () => {
  for (const env of [
    (e) => (e.OPS_DEPLOY_CONFIG += ".missing"),
    (e) => (e.OPS_APPROVAL_PACKET += ".missing"),
    (e) => (e.OPS_APPROVAL_SIGNATURE += ".missing"),
    (e) => (e.OPS_APPROVAL_PUBLIC_KEY += ".missing"),
    (e) => (e.OPS_APPROVAL_PUBLIC_KEY = e.OPS_APPROVAL_SIGNATURE),
    (e) => (e.OPS_DEPLOY_CONFIG = e.OPS_APPROVAL_SIGNATURE),
  ])
    assertRefused(run({ env }), "unreadable");
});

test("public-preview profile refuses each wrong deployment field", () => {
  for (const [mutate, reason] of [
    [(c) => (c.program = "service"), "configuration"],
    [(c) => (c.region = "osc-secnum-fr1"), "target-configuration"],
    [(c) => (c.appId = "not-an-app-id"), "target-configuration"],
    [(c) => (c.runtime = "node22-pg17"), "target-configuration"],
    [(c) => (c.mode = "standalone"), "configuration"],
    [(c) => (c.extraction.enforcement = "advisory"), "isolation"],
    [(c) => (c.extraction.image = "latest"), "isolation"],
    [(c) => (c.providerRegisterSha256 = "unreviewed"), "configuration"],
    [(c) => (c.paidPlansActive = "false"), "configuration"],
    [(c) => (c.paidPlansActive = null), "configuration"],
  ])
    assertRefused(run({ config: mutate }), reason);
});

test("public-preview profile refuses a Measured configuration in the config", () => {
  for (const [field, value] of [
    ["measuredConfiguration", `sha256:${digest("measured")}`],
    ["configurationDigest", `sha256:${digest("configuration")}`],
    ["measuredConfigurationEvidence", `sha256:${digest("evidence")}`],
    ["registrySha256", digest("registry")],
    ["measuredConfiguration", null],
  ])
    assertRefused(run({ config: (c) => (c[field] = value) }), "launch-profile");
});

test("public-preview profile requires the launch profile on both runtime processes", () => {
  for (const name of ["web", "worker"]) {
    assertRefused(
      run({ config: (c) => delete c.processes[name] }),
      "launch-profile",
    );
    assertRefused(
      run({
        config: (c) =>
          delete c.processes[name].environment.SOURCE_TASTER_LAUNCH_PROFILE,
      }),
      "launch-profile",
    );
    assertRefused(
      run({
        config: (c) =>
          (c.processes[name].environment.SOURCE_TASTER_LAUNCH_PROFILE =
            "normal"),
      }),
      "launch-profile",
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
        "launch-profile",
      );
    for (const [key, value] of [
      ["SOURCE_TASTER_SEMANTICSCHOLAR_ENABLED", "true"],
      // Google Books and the Internet Archive are refused for paid Plans
      // first; see their own test.
      ["SOURCE_TASTER_AI_EXTRACTION", ""],
    ])
      assertRefused(
        run({
          config: (c) => (c.processes[name].environment[key] = value),
        }),
        "route-without-rights",
      );
  }
});

// #480: the profile survives only as a non-public pre-launch mode, and every
// enabled route needs a rights record in apps/server/ops/route-rights.mjs.
test("public-preview profile requires the config to declare the non-public audience", () => {
  for (const audience of [undefined, "public", "Non-Public", "", null, true])
    assertRefused(
      run({
        config: (c) => {
          if (audience === undefined) delete c.audience;
          else c.audience = audience;
        },
      }),
      "launch-profile",
    );
});

test("Europe PMC and arXiv with rights records are accepted on both processes and both targets", () => {
  // Non-public: the User-Agent contact may still be the placeholder (#486).
  for (const contact of [undefined, "contact@example.invalid"]) {
    const enable = (c) => {
      for (const name of ["web", "worker"]) {
        const environment = c.processes[name].environment;
        environment.SOURCE_TASTER_EUROPEPMC_ENABLED = "true";
        environment.SOURCE_TASTER_ARXIV_ENABLED = "true";
        if (contact) environment.SOURCE_TASTER_USER_AGENT_CONTACT = contact;
      }
    };
    for (const r of [
      run({ config: enable }),
      runSingleHost({ config: enable }),
    ])
      assert.equal(r.status, 0, r.stderr);
  }
});

test("Google Books is refused while paid Plans are active or not stated inactive to the runtime", () => {
  const books = (paidPlansActive, runtime) => (c) => {
    c.paidPlansActive = paidPlansActive;
    for (const name of ["web", "worker"]) {
      const environment = c.processes[name].environment;
      environment.SOURCE_TASTER_GOOGLEBOOKS_ENABLED = "true";
      if (runtime !== undefined)
        environment.SOURCE_TASTER_PAID_PLANS_ACTIVE = runtime;
    }
  };
  for (const [paid, runtime] of [
    [true, "false"],
    [true, "true"],
    [false, undefined],
    [false, "true"],
  ])
    assertRefused(
      run({ config: books(paid, runtime) }),
      "googlebooks-paid-plans",
    );
  assertRefused(
    run({
      config: (c) => {
        delete c.paidPlansActive;
        books(false, "false")(c);
        delete c.paidPlansActive;
      },
    }),
    "googlebooks-paid-plans",
  );
  // Free launch: the paid Plans rule holds, so the rights rule decides.
  const free = run({ config: books(false, "false") });
  assert.equal(free.status, 0, free.stderr);
});

// #140: the Internet Archive grants access for scholarship and research only,
// so it closes through the same SHA-bound paid Plans gate.
test("the Internet Archive is refused while paid Plans are active or not stated inactive to the runtime", () => {
  const archive = (paidPlansActive, runtime) => (c) => {
    c.paidPlansActive = paidPlansActive;
    for (const name of ["web", "worker"]) {
      const environment = c.processes[name].environment;
      environment.SOURCE_TASTER_INTERNETARCHIVE_ENABLED = "true";
      if (runtime !== undefined)
        environment.SOURCE_TASTER_PAID_PLANS_ACTIVE = runtime;
    }
  };
  for (const [paid, runtime] of [
    [true, "false"],
    [false, undefined],
    [false, "true"],
  ])
    assertRefused(
      run({ config: archive(paid, runtime) }),
      "internetarchive-paid-plans",
    );
  const free = run({ config: archive(false, "false") });
  assert.equal(free.status, 0, free.stderr);
});

test("release and deploy agree on paid Plans from the reviewed configuration", () => {
  for (const [paid, runtime] of [
    [false, "false"],
    [true, "false"],
    [false, "true"],
    [undefined, "false"],
  ]) {
    const checked = runSingleHost({
      config: (c) => {
        if (paid !== undefined) c.paidPlansActive = paid;
        for (const { environment } of Object.values(c.processes)) {
          environment.SOURCE_TASTER_GOOGLEBOOKS_ENABLED = "true";
          environment.SOURCE_TASTER_PAID_PLANS_ACTIVE = runtime;
        }
      },
    });
    const release = spawnSync(
      process.execPath,
      ["apps/server/scripts/release-check.ts", "--profile", "public-preview"],
      {
        env: {
          PATH: process.env.PATH,
          OPS_DEPLOY_CONFIG: checked.configFile,
          OPS_CONFIG_SHA256: checked.configSha256,
          // A contradictory CI flag cannot override the configured status.
          SOURCE_TASTER_PAID_PLANS_ACTIVE: paid === false ? "true" : "false",
        },
        encoding: "utf8",
      },
    );
    const refused = paid !== false || runtime !== "false";
    assert.equal(
      checked.stderr.includes("googlebooks-paid-plans"),
      refused,
      checked.stderr,
    );
    assert.match(release.stderr, /^Release refused \(profile public-preview\)/);
    assert.equal(
      release.stderr.includes("googlebooks-with-paid-plans"),
      refused,
      release.stderr,
    );
    assert.doesNotMatch(release.stderr, /paid-plans-status-mismatch/);
  }
});

test("public-preview preflight refuses Measured inputs and needs the load report", () => {
  assertRefused(
    run({ env: (e) => delete e.SOURCE_TASTER_LOAD_REPORT }),
    "preview-environment",
  );
  for (const key of [
    "SOURCE_TASTER_MEASURED_CONFIGURATIONS",
    "SOURCE_TASTER_QUALITY_EXTRACTION",
  ])
    assertRefused(
      run({ env: (e) => (e[key] = "/reviewed/file") }),
      "preview-environment",
    );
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
      "configuration",
    );
});

// Hosting target (#460, spec #458). A missing `hostingTarget` means Scalingo;
// config and packet must name the same target.
const invalidTargets = [
  "Single-Host",
  "single_host",
  "hetzner",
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
    assertRefused(
      run({ config: (c) => (c.hostingTarget = target) }),
      "hosting-target",
    );
    assertRefused(
      run({ packet: (p) => (p.hostingTarget = target) }),
      "hosting-target",
    );
    assertRefused(
      run({
        config: (c) => (c.hostingTarget = target),
        packet: (p) => (p.hostingTarget = target),
      }),
      "hosting-target",
    );
  }
});

/**
 * A normal-profile run that gets as far as the release check. The stub then
 * passes, and the guard refuses afterwards with `registry-binding` because
 * the synthetic registry file does not exist; `releaseArgs` shows whether the
 * target checks let it in.
 */
function runNormal({ config = () => {}, packet = () => {} } = {}) {
  return run({
    config: (c) => {
      delete c.profile;
      delete c.audience;
      // Every public release needs the real contact on both processes (#299).
      const environment = {
        SOURCE_TASTER_USER_AGENT_CONTACT: "operator@source-taster.test",
      };
      c.processes = {
        web: { environment: { ...environment } },
        worker: { environment: { ...environment } },
      };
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
      e.OPS_QUALIFICATION_RECORD = e.STUB_MARKER + ".record";
    },
  });
}

/** Refused after the stubbed release check passed: every guard check held. */
function assertReachedReleaseCheck(r) {
  assertRefused(r, "registry-binding", { releaseCheckRan: [] });
}

test("the normal profile requires lawyer review before release checks when paid Plans are active on every target", () => {
  for (const [target, packet] of [
    [() => {}, () => {}],
    [singleHostConfig, singleHostPacket],
  ]) {
    const config = (c) => {
      target(c);
      c.paidPlansActive = true;
    };
    assertRefused(runNormal({ config, packet }), "legal-approval");
    assertReachedReleaseCheck(
      runNormal({
        config,
        packet: (p) => {
          packet(p);
          p.gates["legal-tax"].approvalKind = "lawyer-reviewed";
        },
      }),
    );
  }
});

test("the normal profile refuses a non-public audience and an enabled route without rights", () => {
  assertRefused(
    runNormal({ config: (c) => (c.audience = "non-public") }),
    "configuration",
  );
  const environment = { SOURCE_TASTER_SEMANTICSCHOLAR_ENABLED: "true" };
  assertRefused(
    runNormal({
      config: (c) =>
        (c.processes = {
          web: { environment: { ...environment } },
          worker: { environment: { ...environment } },
        }),
    }),
    "route-without-rights",
  );
  assertRefused(
    runNormal({
      config: (c) => {
        c.paidPlansActive = true;
        c.processes = {
          web: { environment: { SOURCE_TASTER_GOOGLEBOOKS_ENABLED: "true" } },
          worker: { environment: {} },
        };
      },
    }),
    "googlebooks-paid-plans",
  );
});

test("public deploy refuses a placeholder contact; live-only catalogs need no recording permission", () => {
  const withCatalog = (environment) => (c) => {
    c.paidPlansActive = false;
    c.audience = "public";
    c.processes = { web: { environment }, worker: { environment } };
  };
  assertRefused(
    runNormal({
      config: withCatalog({
        SOURCE_TASTER_OPENLIBRARY_ENABLED: "true",
        SOURCE_TASTER_OPENLIBRARY_CONTACT: "contact@example.invalid",
      }),
    }),
    "openlibrary-contact-unconfirmed",
  );
  // #299: Crossref is always queried and always gets the contact.
  assertRefused(
    runNormal({
      config: withCatalog({
        SOURCE_TASTER_OPENLIBRARY_ENABLED: "true",
        SOURCE_TASTER_OPENLIBRARY_CONTACT: "operator@catalog-operator.test",
      }),
    }),
    "user-agent-contact-unconfirmed",
  );
  // Both catalogs are queried live (ADR-0006 amendment), so with a real
  // contact the guard reaches the release check.
  assertReachedReleaseCheck(
    runNormal({
      config: withCatalog({
        SOURCE_TASTER_OPENLIBRARY_ENABLED: "true",
        SOURCE_TASTER_OPENLIBRARY_CONTACT: "operator@catalog-operator.test",
        SOURCE_TASTER_USER_AGENT_CONTACT: "operator@catalog-operator.test",
        SOURCE_TASTER_GOOGLEBOOKS_ENABLED: "true",
        SOURCE_TASTER_PAID_PLANS_ACTIVE: "false",
      }),
    }),
  );
});

const publicArticleSources = (contact) => (c) => {
  const environment = {
    SOURCE_TASTER_EUROPEPMC_ENABLED: "true",
    SOURCE_TASTER_ARXIV_ENABLED: "true",
    ...(contact === undefined
      ? {}
      : { SOURCE_TASTER_USER_AGENT_CONTACT: contact }),
  };
  c.audience = "public";
  c.processes = {
    web: { environment: { ...environment } },
    worker: { environment: { ...environment } },
  };
};

test("the normal profile reaches the release check with Europe PMC and arXiv enabled and an explicit public audience", () => {
  assertReachedReleaseCheck(
    runNormal({ config: publicArticleSources("operator@source-taster.test") }),
  );
});

// #481/#486: Europe PMC and arXiv are asked with an identified User-Agent.
// Until the Owner chooses the contact, a public release is refused.
test("the normal profile refuses Europe PMC and arXiv without a real User-Agent contact", () => {
  for (const contact of [
    undefined,
    "contact@example.invalid",
    "someone@example.com",
    "not an address",
  ])
    assertRefused(
      runNormal({ config: publicArticleSources(contact) }),
      "user-agent-contact-unconfirmed",
    );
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
    assertReachedReleaseCheck(r);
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
      assertRefused(runNormal(mutate), "hosting-target");
    }
});

// Single-host target (#461, spec #458). The host key, location and stack
// digest are synthetic and generated here. The guard cannot reach the host:
// it checks their format and binds them through `configSha256`; the deploy
// workflow pins the key at SSH connect and recomputes the stack digest.

/** OpenSSH `SHA256:<base64>` fingerprint of an Ed25519 public key. */
function hostKeyFingerprint(publicKey) {
  const raw = publicKey.export({ type: "spki", format: "der" }).subarray(-32);
  const field = (bytes) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(bytes.length);
    return Buffer.concat([length, bytes]);
  };
  const blob = Buffer.concat([field(Buffer.from("ssh-ed25519")), field(raw)]);
  return `SHA256:${createHash("sha256").update(blob).digest("base64").replace(/=+$/, "")}`;
}
const hostKey = hostKeyFingerprint(generateKeyPairSync("ed25519").publicKey);
const otherHostKey = hostKeyFingerprint(
  generateKeyPairSync("ed25519").publicKey,
);
const stackDigest = `sha256:${digest("single-host-stack")}`;

const singleHostConfig = (c) => {
  delete c.region;
  delete c.appId;
  delete c.runtime;
  c.hostingTarget = "single-host";
  c.location = "fsn1";
  c.sshHostKeyFingerprint = hostKey;
  c.stackDigest = stackDigest;
};
const singleHostPacket = (p) => (p.hostingTarget = "single-host");

/** A single-host preview run; `config`/`packet` change one input after it. */
function runSingleHost({ config = () => {}, packet = () => {}, ...rest } = {}) {
  return run({
    ...rest,
    config: (c) => {
      singleHostConfig(c);
      config(c);
    },
    packet: (p) => {
      singleHostPacket(p);
      packet(p);
    },
  });
}

test("single-host public preview emits the publication with host, location and stack", () => {
  const r = runSingleHost();
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.releaseArgs, ["--profile", "public-preview"]);
  const publication = JSON.parse(r.stdout);
  assert.deepEqual(publication, {
    version: 1,
    program: "verification",
    profile: "public-preview",
    commit: fixture.commit,
    configSha256: r.configSha256,
    hostingTarget: "single-host",
    location: "fsn1",
    sshHostKeyFingerprint: hostKey,
    stackDigest,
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
    audience: "non-public",
    complete: true,
  });
  assert.deepEqual(Object.keys(publication).slice(5, 9), [
    "hostingTarget",
    "location",
    "sshHostKeyFingerprint",
    "stackDigest",
  ]);
});

test("single-host target refuses a malformed host key fingerprint", () => {
  for (const fingerprint of [
    undefined,
    null,
    [hostKey],
    hostKey.toLowerCase(),
    hostKey.replace("SHA256:", "MD5:"),
    `${hostKey}=`,
    hostKey.slice(0, -1),
    `SHA256:${digest("host-key")}`,
    "",
  ])
    assertRefused(
      runSingleHost({
        config: (c) => {
          if (fingerprint === undefined) delete c.sshHostKeyFingerprint;
          else c.sshHostKeyFingerprint = fingerprint;
        },
      }),
      "host-key-fingerprint",
    );
});

test("single-host target refuses a location outside the EU allow-list", () => {
  for (const location of [
    undefined,
    "ash",
    "hil",
    "sin",
    "FSN1",
    "fsn1-dc14",
    "eu-central",
    "",
    null,
    ["fsn1"],
  ])
    assertRefused(
      runSingleHost({
        config: (c) => {
          if (location === undefined) delete c.location;
          else c.location = location;
        },
      }),
      "location",
    );
  for (const location of ["nbg1", "hel1"]) {
    const r = runSingleHost({ config: (c) => (c.location = location) });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(JSON.parse(r.stdout).location, location);
  }
});

test("single-host target refuses a malformed stack digest", () => {
  for (const value of [
    undefined,
    digest("single-host-stack"),
    stackDigest.toUpperCase(),
    `sha256:${digest("stack").slice(1)}`,
    `sha512:${digest("stack")}`,
    [stackDigest],
    null,
  ])
    assertRefused(
      runSingleHost({
        config: (c) => {
          if (value === undefined) delete c.stackDigest;
          else c.stackDigest = value;
        },
      }),
      "stack-digest",
    );
});

test("single-host target refuses a host key or stack other than the signed one", () => {
  // The packet is signed over configuration A; the run deploys B, which
  // differs only in the host key or the stack digest.
  for (const mutate of [
    (c) => (c.sshHostKeyFingerprint = otherHostKey),
    (c) => (c.stackDigest = `sha256:${digest("other-stack")}`),
  ]) {
    const signed = previewConfig();
    singleHostConfig(signed);
    const signedSha = digest(JSON.stringify(signed));
    assertRefused(
      runSingleHost({
        config: mutate,
        packet: (p) => (p.configSha256 = signedSha),
      }),
      "packet",
    );
  }
});

test("single-host and Scalingo targets refuse each other's configuration and packet", () => {
  // A packet without `hostingTarget` was signed for Scalingo.
  assertRefused(
    runSingleHost({ packet: (p) => delete p.hostingTarget }),
    "hosting-target",
  );
  assertRefused(
    runSingleHost({ packet: (p) => (p.hostingTarget = "scalingo") }),
    "hosting-target",
  );
  assertRefused(run({ packet: singleHostPacket }), "hosting-target");
  assertRefused(
    run({
      config: (c) => (c.hostingTarget = "scalingo"),
      packet: singleHostPacket,
    }),
    "hosting-target",
  );
  // A relabelled configuration of the other target.
  assertRefused(
    run({
      config: (c) => (c.hostingTarget = "single-host"),
      packet: singleHostPacket,
    }),
    "target-configuration",
  );
  for (const [key, value] of [
    ["region", "osc-fr1"],
    ["appId", "00000000-0000-4000-8000-000000000000"],
    ["runtime", "node24-pg18"],
  ])
    assertRefused(
      runSingleHost({ config: (c) => (c[key] = value) }),
      "target-configuration",
    );
  assertRefused(
    run({
      config: (c) => {
        singleHostConfig(c);
        c.hostingTarget = "scalingo";
      },
    }),
    "target-configuration",
  );
});

test("single-host public preview keeps the shared checks", () => {
  for (const [options, reason] of [
    [
      {
        config: (c) =>
          (c.processes.web.environment.SOURCE_TASTER_SEMANTICSCHOLAR_ENABLED =
            "true"),
      },
      "route-without-rights",
    ],
    [
      {
        config: (c) =>
          (c.processes.worker.environment.SOURCE_TASTER_AI_EXTRACTION = ""),
      },
      "route-without-rights",
    ],
    [{ config: (c) => delete c.extraction.image }, "isolation"],
    [{ config: (c) => delete c.extraction }, "isolation"],
    [{ config: (c) => (c.extraction.enforcement = "advisory") }, "isolation"],
    [{ signWith: fixture.other.privateKey }, "packet"],
    [{ packet: (p) => delete p.gates.hosting }, "gates"],
  ])
    assertRefused(runSingleHost(options), reason);
  assertRefused(runSingleHost({ releaseExit: 78 }), "release-not-qualified", {
    releaseCheckRan: true,
  });
});

test("normal profile reaches the release check only with a valid single-host target", () => {
  assertReachedReleaseCheck(
    runNormal({ config: singleHostConfig, packet: singleHostPacket }),
  );
  assertRefused(runNormal({ config: singleHostConfig }), "hosting-target");
  assertRefused(
    runNormal({
      config: (c) => {
        singleHostConfig(c);
        c.location = "ash";
      },
      packet: singleHostPacket,
    }),
    "location",
  );
});

test("the public single-host guard requires a passed Measured configuration and publishes the exact binding", () => {
  // The actual release check recomputes measurement evidence in quality-release.test.ts.
  // Here the two qualification results are synthetic so we can exercise the
  // signed config, packet, registry and publication through the preflight CLI.
  const ops = join(fixture.root, "apps/server/ops");
  const quality = join(fixture.root, "apps/server/src/quality");
  mkdirSync(ops, { recursive: true });
  mkdirSync(quality, { recursive: true });
  const guardPath = join(ops, "deployment.mjs");
  copyFileSync(guard, guardPath);
  symlinkSync(
    resolve("apps/server/ops/route-rights.mjs"),
    join(ops, "route-rights.mjs"),
  );
  symlinkSync(
    resolve("apps/server/src/quality/configuration.ts"),
    join(quality, "configuration.ts"),
  );
  const configuration = JSON.stringify({
    enabledSources: ["openalex", "openlibrary", "googlebooks"],
  });
  const configurationFile = join(quality, "configuration.json");
  writeFileSync(configurationFile, configuration);
  const registry = JSON.stringify([{ configuration: configurationFile }]);
  const registryFile = join(quality, "registry.json");
  writeFileSync(registryFile, registry);
  const measured = `sha256:${digest("measured")}`;
  const evidence = `sha256:${digest("evidence")}`;
  const configurationDigest = `sha256:${digest(configuration)}`;
  writeFileSync(
    join(quality, "activation.ts"),
    `
    // Eligible only when judged against the reviewed configuration's runtime
    // environments and paid Plans status, never the guard's own (#488).
    export const measuredConfigurations = (_registry, _clock, runtime) => ({
      resolve(id, evidence) {
        if (id !== ${JSON.stringify(measured)} || evidence !== ${JSON.stringify(evidence)})
          throw new Error("unknown-measured-configuration");
        const contact = "operator@source-taster.test";
        return { configuration: ${configuration}, summary: {
          eligible:
            process.env.STUB_ELIGIBLE === "true" &&
            runtime?.paidPlansActive === false &&
            runtime.environment?.SOURCE_TASTER_OPENLIBRARY_CONTACT === contact &&
            runtime.deploymentEnvironments?.length === 2 &&
            runtime.deploymentEnvironments.every(
              (e) => e.SOURCE_TASTER_OPENLIBRARY_CONTACT === contact,
            ),
          codeVersion: process.env.OPS_COMMIT,
          configurationDigest: ${JSON.stringify(configurationDigest)},
        } };
      },
    });
  `,
  );

  // The record's own rules are covered where the hosted program reads it
  // (unit/hosted-measured-configuration.test.ts); this stub names one setting
  // as conflicting and otherwise returns what the guard selected.
  writeFileSync(
    join(quality, "qualification-record.ts"),
    `
    export const conflictingSettings = (configuration, environment) =>
      environment.SOURCE_TASTER_ARXIV_ENABLED === undefined ? [] : ["SOURCE_TASTER_ARXIV_ENABLED"];
    export const qualificationRecord = ({ configuration, summary }) =>
      ({ format: "synthetic", configuration, summary });
  `,
  );
  const recordFile = join(quality, "qualification.json");

  function publicDeploy({
    eligible = false,
    missing = false,
    runtimeProfile,
    releaseExit = 0,
    environment: runtime = {},
    record = recordFile,
  } = {}) {
    return run({
      guardPath,
      releaseExit,
      config(c) {
        singleHostConfig(c);
        delete c.profile;
        c.audience = "public";
        c.paidPlansActive = false;
        c.configurationDigest = configurationDigest;
        c.measuredConfiguration = measured;
        c.measuredConfigurationEvidence = evidence;
        c.registrySha256 = digest(registry);
        for (const { environment } of Object.values(c.processes)) {
          delete environment.SOURCE_TASTER_LAUNCH_PROFILE;
          if (runtimeProfile)
            environment.SOURCE_TASTER_LAUNCH_PROFILE = runtimeProfile;
          // The routes stay unset: the record brings them to the host.
          environment.SOURCE_TASTER_PAID_PLANS_ACTIVE = "false";
          environment.SOURCE_TASTER_OPENLIBRARY_CONTACT =
            "operator@source-taster.test";
          environment.SOURCE_TASTER_USER_AGENT_CONTACT =
            "operator@source-taster.test";
          Object.assign(environment, runtime);
        }
      },
      packet(p) {
        singleHostPacket(p);
        for (const name of ["quality", "calibration", "active-configuration"])
          p.gates[name] = { status: "passed", evidenceSha256: digest(name) };
      },
      env(e) {
        if (!missing) e.SOURCE_TASTER_MEASURED_CONFIGURATIONS = registryFile;
        e.SOURCE_TASTER_QUALITY_CONFIGURATION = configurationFile;
        e.SOURCE_TASTER_QUALITY_ROOT = quality;
        e.STUB_ELIGIBLE = String(eligible);
        // The guard's own environment carries no runtime contact.
        delete e.SOURCE_TASTER_OPENLIBRARY_CONTACT;
        if (record) e.OPS_QUALIFICATION_RECORD = record;
      },
    });
  }
  assertRefused(publicDeploy({ missing: true }), "measured-configuration");
  // #481/#486: the shared placeholder contact never ships publicly.
  assertRefused(
    publicDeploy({
      eligible: true,
      environment: {
        SOURCE_TASTER_OPENLIBRARY_CONTACT: "contact@example.invalid",
      },
    }),
    "openlibrary-contact-unconfirmed",
    { releaseCheckRan: [] },
  );
  // Crossref is always queried, so this one refuses before the release check.
  assertRefused(
    publicDeploy({
      eligible: true,
      environment: {
        SOURCE_TASTER_USER_AGENT_CONTACT: "contact@example.invalid",
      },
    }),
    "user-agent-contact-unconfirmed",
  );
  // Routes that only the configuration names are judged like stated ones.
  assertRefused(
    publicDeploy({
      eligible: true,
      environment: { SOURCE_TASTER_PAID_PLANS_ACTIVE: "true" },
    }),
    "googlebooks-paid-plans",
    { releaseCheckRan: [] },
  );
  assertRefused(
    publicDeploy({
      eligible: true,
      environment: { SOURCE_TASTER_ARXIV_ENABLED: "true" },
    }),
    "runtime-settings",
    { releaseCheckRan: [] },
  );
  assertRefused(
    publicDeploy({ eligible: true, record: null }),
    "measured-configuration",
  );
  assertRefused(publicDeploy({ releaseExit: 78 }), "release-not-qualified", {
    releaseCheckRan: [],
  });
  assertRefused(publicDeploy(), "selected-configuration-not-qualified", {
    releaseCheckRan: [],
  });
  assertRefused(
    publicDeploy({ eligible: true, runtimeProfile: "public-preview" }),
    "launch-profile",
  );
  assert.equal(existsSync(recordFile), false, "a refusal writes no record");
  const publicRelease = publicDeploy({ eligible: true });
  assert.equal(publicRelease.status, 0, publicRelease.stderr);
  assert.deepEqual(publicRelease.releaseArgs, []);
  const publication = JSON.parse(publicRelease.stdout);
  assert.equal(publication.audience, "public");
  assert.equal(publication.profile, "normal");
  assert.equal(publication.configSha256, publicRelease.configSha256);
  assert.equal(publication.measuredConfiguration, measured);
  assert.equal(publication.configurationDigest, configurationDigest);
  assert.equal(publication.evidenceDigest, evidence);
  // The host gets the record and the digest that pins exactly these bytes.
  const recordBytes = readFileSync(recordFile, "utf8");
  assert.deepEqual(JSON.parse(recordBytes).configuration, {
    enabledSources: ["openalex", "openlibrary", "googlebooks"],
  });
  assert.equal(
    readFileSync(`${recordFile}.sha256`, "utf8"),
    `${digest(recordBytes)}\n`,
  );
  assert.equal(publication.qualificationSha256, digest(recordBytes));
  // A record of an earlier run is never replaced or passed on.
  assertRefused(publicDeploy({ eligible: true }), "qualification-record", {
    releaseCheckRan: [],
  });

  const previewRelease = runSingleHost();
  assert.equal(previewRelease.status, 0, previewRelease.stderr);
  assert.equal(JSON.parse(previewRelease.stdout).audience, "non-public");
});

// #480: the examples show the two modes. The preview examples are the
// non-public pre-launch mode; the single-host example is the launch shape,
// with a Measured configuration and only routes that have rights records.
test("the deploy examples declare their audience and enable only routes with rights records", async () => {
  const { enabledRoutes, routesWithoutRights } =
    await import("../../ops/route-rights.mjs");
  const example = (name) =>
    JSON.parse(readFileSync(resolve("deploy", name), "utf8"));
  for (const name of [
    "single-host-preview.example.json",
    "scalingo-preview.example.json",
  ]) {
    const c = example(name);
    assert.equal(c.profile, "public-preview", name);
    assert.equal(c.audience, "non-public", name);
  }
  const launch = example("single-host.example.json");
  assert.equal(launch.profile, undefined);
  assert.equal(launch.audience, "public");
  assert.equal(launch.hostingTarget, "single-host");
  assert.equal(launch.paidPlansActive, false);
  for (const field of [
    "measuredConfiguration",
    "configurationDigest",
    "measuredConfigurationEvidence",
    "registrySha256",
  ])
    assert.equal(typeof launch[field], "string", field);
  for (const name of ["web", "worker"]) {
    const environment = launch.processes[name].environment;
    assert.equal(environment.SOURCE_TASTER_LAUNCH_PROFILE, undefined);
    assert.deepEqual(
      enabledRoutes(environment).sort(),
      ["googlebooks", "openalex", "openlibrary"],
      name,
    );
    assert.deepEqual(routesWithoutRights(enabledRoutes(environment)), []);
    // release-over-ssh.sh refuses these placeholders.
    for (const source of ["OPENALEX", "GOOGLEBOOKS"])
      assert.match(
        environment[`SOURCE_TASTER_${source}_API_KEY`],
        /^REQUIRES_/,
      );
  }
  // The Owner replaces the placeholders (#486); the guard refuses them.
  for (const file of ["single-host.example.json", "scalingo.example.json"])
    for (const name of ["web", "worker"])
      for (const setting of [
        "SOURCE_TASTER_OPENLIBRARY_CONTACT",
        "SOURCE_TASTER_USER_AGENT_CONTACT",
      ])
        assert.equal(
          example(file).processes[name].environment[setting],
          "contact@example.invalid",
          `${file} ${name} ${setting}`,
        );
});

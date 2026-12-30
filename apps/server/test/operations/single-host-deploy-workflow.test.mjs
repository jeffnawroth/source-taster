// SPDX-License-Identifier: AGPL-3.0-or-later
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";

const [workflow, routeCheck] = await Promise.all(
  ["deploy-single-host.yml", "check-release-route.yml"].map(async (name) =>
    parse(
      await readFile(
        new URL(`../../../../.github/workflows/${name}`, import.meta.url),
        "utf8",
      ),
    ),
  ),
);

test("only a manual exact-commit release can use the protected single-host environment", () => {
  assert.deepEqual(Object.keys(workflow.on), ["workflow_dispatch"]);
  const inputs = workflow.on.workflow_dispatch.inputs;
  assert.equal(inputs.commit.required, true);
  assert.equal(workflow.jobs.deploy.environment, "single-host-preview");
  assert.equal(workflow.jobs.deploy.needs, "verify");
  assert.equal(workflow.jobs.prepare.needs, "verify");
  assert.equal(workflow.jobs.prepare.environment, undefined);
  const preparation = workflow.jobs.prepare.steps;
  const publication = preparation.findIndex((step) =>
    step.run?.includes("build:publication"),
  );
  const image = preparation.findIndex((step) =>
    step.run?.includes("app-image.ts --publication"),
  );
  assert.ok(publication >= 0 && image > publication);
  // Vite fixes the client mode at build time; its default is standalone.
  const webApp = preparation.findIndex((step) =>
    step.run?.includes('"@source-taster/web..."'),
  );
  assert.ok(webApp >= 0 && image > webApp);
  assert.deepEqual(preparation[webApp].env, {
    VITE_SOURCE_TASTER_MODE: "hosted",
    VITE_SOURCE_TASTER_SERVICE_URL: "https://account.sourcetaster.com",
    VITE_SOURCE_TASTER_SENSITIVE_ACCOUNT_ACTIONS: "enabled",
  });
  // The publication build refuses pages without the cancellation address.
  const website = preparation.findIndex((step) =>
    step.run?.includes("build:publication"),
  );
  assert.ok(website > webApp && image > website);
  assert.deepEqual(preparation[website].env, {
    SOURCE_TASTER_CANCELLATION_SERVICE_ORIGIN:
      preparation[webApp].env.VITE_SOURCE_TASTER_SERVICE_URL,
  });
  // Docker 29 gives a loaded image another ID, so the ID is never approved.
  const identities = preparation.flatMap(
    (step) => step.run?.match(/image-identity\.sh/g) ?? [],
  );
  assert.equal(identities.length, 2);
  // It also loads only one of several unnamed images of one archive.
  const archives = preparation.flatMap(
    (step) => step.run?.match(/(?<=docker save -o ).*/g) ?? [],
  );
  assert.deepEqual(archives, [
    '"$RUNNER_TEMP/prepared/app.tar" "$app_image"',
    '"$RUNNER_TEMP/prepared/extractor.tar" "$extractor_image"',
  ]);

  for (const job of [workflow.jobs.prepare, workflow.jobs.deploy]) {
    const checkout = job.steps.find((step) =>
      step.uses?.startsWith("actions/checkout@"),
    );
    assert.equal(checkout.with.ref, "${{ inputs.commit }}");
    assert.equal(checkout.with["persist-credentials"], false);
  }
  const deploy = workflow.jobs.deploy.steps;
  const guard = deploy.findIndex((step) =>
    step.run?.includes("ops/deployment.mjs"),
  );
  const ssh = deploy.findIndex((step) =>
    step.run?.includes("release-over-ssh.sh"),
  );
  const receipt = deploy.findIndex((step) =>
    step.with?.path?.endsWith("/deployment-receipt.json"),
  );
  assert.ok(guard >= 0 && ssh > guard && receipt > ssh);
  assert.equal(
    deploy[ssh].env.SSH_PRIVATE_KEY,
    "${{ secrets.SINGLE_HOST_SSH_PRIVATE_KEY }}",
  );
  assert.equal(
    deploy[ssh].env.SSH_HOST_KEY,
    "${{ secrets.SINGLE_HOST_SSH_HOST_KEY }}",
  );
  const { route } = routeCheck.jobs;
  assert.deepEqual(Object.keys(routeCheck.on), ["workflow_dispatch"]);
  assert.equal(route.if, "github.ref == 'refs/heads/main'");
  assert.equal(route.environment, workflow.jobs.deploy.environment);
  assert.deepEqual(route.concurrency, workflow.jobs.deploy.concurrency);
  assert.deepEqual(
    route.steps.find((step) => step.run?.includes("release-over-ssh.sh")).env,
    deploy[ssh].env,
  );
  // A cancelled job may be killed before the script closes its own route.
  for (const steps of [route.steps, deploy]) {
    const last = steps.findLastIndex((step) =>
      step.run?.endsWith("release-route.mjs close"),
    );
    assert.ok(
      last > steps.findIndex((s) => s.run?.includes("release-over-ssh.sh")),
    );
    assert.equal(steps[last].if, "always()");
    assert.equal(steps[last].env.HCLOUD_TOKEN, deploy[ssh].env.HCLOUD_TOKEN);
    assert.equal(steps[last].env.SSH_HOST, deploy[ssh].env.SSH_HOST);
  }
  assert.equal(
    deploy[ssh].env.HCLOUD_TOKEN,
    "${{ secrets.HCLOUD_DEPLOY_TOKEN }}",
  );
});

test("each release workflow lets the guard write the qualification record, which is no uploaded evidence (#515)", async () => {
  for (const file of ["deploy-single-host.yml", "deploy-scalingo.yml"]) {
    const { jobs } = parse(
      await readFile(
        new URL(`../../../../.github/workflows/${file}`, import.meta.url),
        "utf8",
      ),
    );
    const guard = jobs.deploy.steps.find((step) =>
      step.run?.includes("ops/deployment.mjs"),
    );
    assert.equal(
      guard.env?.OPS_QUALIFICATION_RECORD,
      "${{ runner.temp }}/qualification.json",
      file,
    );
    for (const step of jobs.deploy.steps)
      assert.ok(
        !String(step.with?.path ?? "").includes("qualification.json"),
        file,
      );
  }
});

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const sshRelease = join(root, "deploy/single-host/release-over-ssh.sh");

test("the SSH release checks the approved fingerprint before connecting", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "st-ssh-deploy-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const key = join(dir, "host-key");
  const generated = spawnSync("ssh-keygen", [
    "-q",
    "-t",
    "ed25519",
    "-N",
    "",
    "-f",
    key,
  ]);
  assert.equal(generated.status, 0, generated.stderr?.toString());
  const hostKey = (await readFile(key + ".pub", "utf8"))
    .split(" ")
    .slice(0, 2)
    .join(" ");
  const fingerprint = spawnSync("ssh-keygen", ["-lf", key + ".pub"], {
    encoding: "utf8",
  }).stdout.split(" ")[1];
  await mkdir(join(dir, "bin"));
  await writeFile(
    join(dir, "bin/ssh"),
    '#!/bin/sh\necho ssh >> "$RUNNER_TEMP/route"\nprintf "%s\\n" "$@" > "$RUNNER_TEMP/ssh-args"\n[ ! -f "$RUNNER_TEMP/ssh-works" ] || exit 0\ntar -tf - > "$RUNNER_TEMP/ssh-files"\nexit 255\n',
    { mode: 0o700 },
  );
  // Only the route talks to Hetzner; every other script runs for real.
  await writeFile(
    join(dir, "bin/node"),
    `#!/bin/sh\ncase "$1" in */release-route.mjs) echo "$2" >> "$RUNNER_TEMP/route"; [ ! -f "$RUNNER_TEMP/fail-$2" ] ;; *) exec '${process.execPath}' "$@" ;; esac\n`,
    { mode: 0o700 },
  );
  const routeEvents = async () => {
    const text = await readFile(join(dir, "route"), "utf8").catch(() => "");
    await rm(join(dir, "route"), { force: true });
    return text.split("\n").filter(Boolean);
  };
  const image = "sha256:" + "1".repeat(64);
  const stackDigest = spawnSync(
    process.execPath,
    [
      "deploy/single-host/stack-digest.mjs",
      "--app",
      image,
      "--extractor",
      image,
    ],
    { cwd: root, encoding: "utf8" },
  ).stdout.trim();
  const environment = {
    SOURCE_TASTER_LAUNCH_PROFILE: "public-preview",
    SOURCE_TASTER_WEBSITE_MODE: "publication",
    SOURCE_TASTER_WEBSITE_DIRECTORY: "/app/apps/website/dist",
    SOURCE_TASTER_WEBSITE_HOST: "preview.example.org",
  };
  const config = {
    hostingTarget: "single-host",
    paidPlansActive: false,
    extraction: { image },
    stackDigest,
    processes: { web: { environment }, worker: { environment } },
  };
  await symlink(join(root, "deploy"), join(dir, "deploy"));
  await mkdir(join(dir, "apps", "website"), { recursive: true });
  await writeFile(
    join(dir, "apps", "website", "publication.json"),
    JSON.stringify({
      domain: "https://preview.example.org",
      paidPlansActive: false,
    }),
  );
  const configFile = join(dir, "deploy.json");
  const env = {
    ...process.env,
    PATH: join(dir, "bin") + ":" + process.env.PATH,
    RUNNER_TEMP: dir,
    // This test may itself run in GitHub Actions.
    GITHUB_ACTIONS: "",
    OPS_DEPLOY_CONFIG: configFile,
    SSH_HOST: "preview.example.org",
    SSH_USER: "deploy",
    SSH_HOST_KEY: hostKey,
    SSH_PRIVATE_KEY: await readFile(key, "utf8"),
  };
  await mkdir(join(dir, "prepared"));
  await writeFile(
    join(dir, "prepared/stack.json"),
    JSON.stringify({ app: image, extractor: image, stackDigest }),
  );
  for (const name of ["app", "extractor"])
    await writeFile(join(dir, `prepared/${name}.tar`), "fixture");
  // What the guard wrote for the configuration that is about to be released.
  const record = '{"synthetic":"qualification record"}';
  const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
  async function release(receipt = {}) {
    await writeFile(join(dir, "qualification.json"), record);
    await writeFile(
      join(dir, "deployment-receipt.json"),
      JSON.stringify({
        complete: true,
        profile: "normal",
        configSha256: sha256(await readFile(configFile)),
        qualificationSha256: sha256(record),
        ...receipt,
      }),
    );
    return spawnSync("bash", [sshRelease], {
      cwd: dir,
      env,
      encoding: "utf8",
    });
  }
  await writeFile(
    configFile,
    JSON.stringify({
      ...config,
      sshHostKeyFingerprint: "SHA256:" + "A".repeat(43),
    }),
  );
  const refused = await release();
  assert.equal(refused.status, 78, refused.stderr);
  assert.match(refused.stderr, /"reason":"host-key-fingerprint"/);
  await assert.rejects(readFile(join(dir, "ssh-args")), { code: "ENOENT" });

  await writeFile(
    configFile,
    JSON.stringify({ ...config, sshHostKeyFingerprint: fingerprint }),
  );
  await writeFile(
    join(dir, "prepared/stack.json"),
    JSON.stringify({
      app: image,
      extractor: "sha256:" + "2".repeat(64),
      stackDigest,
    }),
  );
  const wrongExtractor = await release();
  assert.equal(wrongExtractor.status, 78, wrongExtractor.stderr);
  assert.match(wrongExtractor.stderr, /"reason":"isolation"/);
  await assert.rejects(readFile(join(dir, "ssh-args")), { code: "ENOENT" });

  await writeFile(
    join(dir, "prepared/stack.json"),
    JSON.stringify({ app: image, extractor: image, stackDigest }),
  );
  await writeFile(
    configFile,
    JSON.stringify({
      ...config,
      sshHostKeyFingerprint: fingerprint,
      processes: {
        web: {
          environment: {
            ...environment,
            SOURCE_TASTER_WEBSITE_MODE: "preview",
          },
        },
        worker: { environment },
      },
    }),
  );
  const draftWebsite = await release();
  assert.equal(draftWebsite.status, 78, draftWebsite.stderr);
  assert.match(draftWebsite.stderr, /"reason":"website-publication"/);
  await assert.rejects(readFile(join(dir, "ssh-args")), { code: "ENOENT" });
  await writeFile(
    configFile,
    JSON.stringify({
      ...config,
      sshHostKeyFingerprint: fingerprint,
      paidPlansActive: !config.paidPlansActive,
    }),
  );
  const mismatchedPlans = await release();
  assert.equal(mismatchedPlans.status, 78, mismatchedPlans.stderr);
  assert.match(mismatchedPlans.stderr, /"reason":"website-publication"/);
  await assert.rejects(readFile(join(dir, "ssh-args")), { code: "ENOENT" });
  await writeFile(
    configFile,
    JSON.stringify({ ...config, sshHostKeyFingerprint: fingerprint }),
  );
  for (const apiKey of [undefined, " ", "REQUIRES_OPENALEX_API_KEY"]) {
    const keyless = {
      ...environment,
      SOURCE_TASTER_OPENALEX_ENABLED: "true",
      SOURCE_TASTER_OPENALEX_API_KEY: apiKey,
    };
    await writeFile(
      configFile,
      JSON.stringify({
        ...config,
        sshHostKeyFingerprint: fingerprint,
        processes: {
          web: { environment: keyless },
          worker: { environment: keyless },
        },
      }),
    );
    const refusedKey = await release();
    assert.equal(refusedKey.status, 78, refusedKey.stderr);
    assert.match(refusedKey.stderr, /"reason":"source-key"/);
  }
  await writeFile(
    configFile,
    JSON.stringify({ ...config, sshHostKeyFingerprint: fingerprint }),
  );
  for (const [receipt, reason] of [
    [{ complete: false }, "receipt"],
    [{ configSha256: "b".repeat(64) }, "receipt"],
    [{ qualificationSha256: "b".repeat(64) }, "qualification-record"],
    [{ qualificationSha256: undefined }, "qualification-record"],
  ]) {
    const refusedReceipt = await release(receipt);
    assert.equal(refusedReceipt.status, 78, refusedReceipt.stderr);
    assert.ok(refusedReceipt.stderr.includes(`"reason":"${reason}"`));
  }
  await assert.rejects(readFile(join(dir, "ssh-args")), { code: "ENOENT" });
  const sent = [
    "app.tar",
    "extractor.tar",
    "Caddyfile",
    "compose.yaml",
    "extractor-seccomp.json",
    "stack-digest.mjs",
    "image-identity.sh",
    "operational-probe.mjs",
    "activate-release.sh",
    "program.env",
  ];
  const sentFiles = async () =>
    (await readFile(join(dir, "ssh-files"), "utf8")).trim().split("\n");
  const preview = await release({
    profile: "public-preview",
    qualificationSha256: undefined,
  });
  assert.equal(preview.status, 255, preview.stderr);
  assert.deepEqual(await sentFiles(), sent);
  assert.match(await readFile(join(dir, "ssh-args"), "utf8"), / - *$/m);
  const disconnected = await release();
  assert.equal(disconnected.status, 255, disconnected.stderr);
  const args = (await readFile(join(dir, "ssh-args"), "utf8")).split("\n");
  assert.deepEqual(await sentFiles(), [...sent, "qualification.json"]);
  assert.ok(
    args
      .at(-2)
      .trimEnd()
      .endsWith(` ${sha256(record)}`),
    args.at(-2),
  );
  assert.ok(args.includes("StrictHostKeyChecking=yes"));
  assert.ok(args.includes("GlobalKnownHostsFile=/dev/null"));
  assert.ok(args.includes("HostKeyAlgorithms=ssh-ed25519"));

  // With a Hetzner token, port 22 is open only around the connection (#477).
  await routeEvents();
  env.GITHUB_ACTIONS = "true";
  const withoutToken = await release();
  assert.equal(withoutToken.status, 78, withoutToken.stderr);
  assert.match(withoutToken.stderr, /"reason":"ssh-route"/);
  assert.deepEqual(await routeEvents(), []);
  env.HCLOUD_TOKEN = "fixture";
  assert.equal((await release()).status, 255);
  assert.deepEqual(await routeEvents(), ["open", "ssh", "close"]);
  await writeFile(join(dir, "fail-open"), "");
  const unreachable = await release();
  assert.equal(unreachable.status, 78, unreachable.stderr);
  assert.match(unreachable.stderr, /"reason":"ssh-route"/);
  assert.deepEqual(await routeEvents(), ["open", "close"]);
  await rm(join(dir, "fail-open"));
  await writeFile(join(dir, "fail-close"), "");
  assert.match((await release()).stderr, /::error::The deploy route may still/);
  await rm(join(dir, "fail-close"));
  await routeEvents();

  const checkRoute = () =>
    spawnSync("bash", [sshRelease, "route"], {
      cwd: dir,
      env: { ...env, OPS_DEPLOY_CONFIG: "" },
      encoding: "utf8",
    });
  const noLogin = checkRoute();
  assert.equal(noLogin.status, 78, noLogin.stderr);
  assert.match(noLogin.stderr, /"reason":"ssh-login"/);
  assert.equal((await routeEvents()).at(-1), "close");
  await writeFile(join(dir, "ssh-works"), "");
  const checked = checkRoute();
  assert.equal(checked.status, 0, checked.stderr);
  assert.deepEqual(JSON.parse(checked.stdout), {
    code: "deployment-route-verified",
    hostKey: fingerprint,
  });
  assert.deepEqual(await routeEvents(), [
    "close",
    "closed",
    "open",
    "ssh",
    "close",
    "closed",
  ]);
  await writeFile(join(dir, "fail-closed"), "");
  assert.match(checkRoute().stderr, /"reason":"ssh-route-open"/);
  assert.deepEqual(await routeEvents(), ["close", "closed"]);
});

test("the host verifies its loaded image identities and stack bytes before starting Compose", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "st-activate-release-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const bin = join(dir, "bin");
  const release = join(dir, "candidate");
  await Promise.all(
    [bin, release, join(dir, "releases")].map((path) => mkdir(path)),
  );
  await writeFile(join(dir, "stack.env"), "");
  await writeFile(
    join(release, "program.env"),
    "SOURCE_TASTER_LAUNCH_PROFILE='public-preview'\nSOURCE_TASTER_WEBSITE_HOST='preview.example.org'\nFIXTURE_LITERAL='a $b $$ # c = d'\n",
  );
  const files = [
    "Caddyfile",
    "compose.yaml",
    "extractor-seccomp.json",
    "stack-digest.mjs",
    "image-identity.sh",
    "operational-probe.mjs",
    "activate-release.sh",
  ];
  for (const file of files)
    await writeFile(
      join(release, file),
      await readFile(join(root, "deploy/single-host", file)),
    );
  const app = "sha256:" + "1".repeat(64);
  const extractor = "sha256:" + "2".repeat(64);
  // The stand-in for docker load prints the archive.
  await writeFile(join(release, "app.tar"), `Loaded image ID: ${app}\n`);
  await writeFile(
    join(release, "extractor.tar"),
    `Loaded image ID: ${extractor}\n`,
  );
  const digest = spawnSync(
    process.execPath,
    ["stack-digest.mjs", "--app", app, "--extractor", extractor],
    { cwd: release, encoding: "utf8" },
  ).stdout.trim();
  const eventLog = join(dir, "events");
  for (const name of ["flock", "sleep"])
    await writeFile(join(bin, name), "#!/bin/sh\nexit 0\n", { mode: 0o700 });
  const programEnvironment = {
    SOURCE_TASTER_LAUNCH_PROFILE: "public-preview",
    SOURCE_TASTER_WEBSITE_HOST: "preview.example.org",
    FIXTURE_LITERAL: "a $$b $$$$ # c = d",
  };
  const rendered = JSON.stringify({
    services: {
      proxy: {
        environment: {
          SOURCE_TASTER_SITE: "app.preview.example.org, preview.example.org",
        },
      },
      web: { environment: programEnvironment },
      worker: { environment: programEnvironment },
    },
  });
  await writeFile(
    join(bin, "docker"),
    [
      "#!/bin/bash",
      'cd "$(dirname "$0")/.."',
      'case "$1" in',
      '  load) echo load >> events; cat "$3" ;;',
      '  image) for arg in "$@"; do :; done; printf "%s\\n" "$arg" ;;',
      // The classic image store: the image ID is the configuration digest.
      `  save) saved=$(mktemp -d); echo '[{"Config":"blobs/sha256/'"\${2#sha256:}"'"}]' > "$saved/manifest.json"`,
      '    tar -cf - -C "$saved" manifest.json; rm -r "$saved" ;;',
      "  ps) echo container ;;",
      "  inspect) echo web running 0 2027-01-01T00:00:00Z ;;",
      '  compose) case " $* " in',
      '    *" up --detach --wait "*" postgres ") echo database >> events ;;',
      '    *" up --detach --wait "*) echo up >> events ;;',
      '    *" exec -T postgres psql "*) cat > /dev/null ;;',
      "    *' config --format json '*) echo '" + rendered + "' ;;",
      "    *) exit 99 ;;",
      "  esac ;;",
      "  *) exit 99 ;;",
      "esac",
    ].join("\n"),
    { mode: 0o700 },
  );
  await writeFile(
    join(bin, "curl"),
    [
      "#!/bin/sh",
      'cd "$(dirname "$0")/.."',
      'for arg in "$@"; do :; done',
      'echo "$arg" >> events',
      'if [ "$arg" = "https://preview.example.org/" ]; then echo 302;',
      'elif [ -f fail-legal ] && [ "$arg" = "https://preview.example.org/de/terms/" ]; then echo 404;',
      "else echo 200; fi",
    ].join("\n"),
    { mode: 0o700 },
  );
  function activate() {
    const archive = spawnSync("tar", [
      "-cf",
      "-",
      "-C",
      release,
      ...files,
      "app.tar",
      "extractor.tar",
      "program.env",
    ]);
    assert.equal(archive.status, 0, archive.stderr?.toString());
    return spawnSync(
      "bash",
      [
        join(root, "deploy/single-host/activate-release.sh"),
        "verification",
        dir,
        digest,
        "a".repeat(64),
        app,
        extractor,
        "-",
      ],
      {
        env: { ...process.env, PATH: bin + ":" + process.env.PATH },
        input: archive.stdout,
        encoding: "utf8",
      },
    );
  }
  const caddy = join(release, "Caddyfile");
  const original = await readFile(caddy, "utf8");
  await writeFile(caddy, original + "# Changed after approval\n");
  const refused = activate();
  assert.equal(refused.status, 78, refused.stderr);
  assert.match(refused.stderr, /"reason":"stack-digest"/);
  assert.equal(await readFile(eventLog, "utf8"), "load\nload\n");
  await writeFile(caddy, original);
  await writeFile(join(dir, "fail-legal"), "");
  const missingLegal = activate();
  assert.equal(missingLegal.status, 78, missingLegal.stderr);
  assert.match(missingLegal.stderr, /"reason":"website-publication"/);
  await assert.rejects(stat(join(dir, "current")), { code: "ENOENT" });
  await rm(join(dir, "fail-legal"));
  await writeFile(eventLog, "");
  const deployed = activate();
  assert.equal(deployed.status, 0, deployed.stderr);
  for (const [file, mode] of [
    ["Caddyfile", 0o644],
    ["extractor-seccomp.json", 0o644],
    ["program.env", 0o600],
  ])
    assert.equal((await stat(join(dir, "current", file))).mode & 0o777, mode);
  assert.deepEqual((await readFile(eventLog, "utf8")).trim().split("\n"), [
    "load",
    "load",
    "database",
    "up",
    "https://app.preview.example.org/health/ready",
    "https://app.preview.example.org/",
    "https://preview.example.org/",
    "https://preview.example.org/en/legal-notice/",
    "https://preview.example.org/en/privacy/",
    "https://preview.example.org/en/terms/",
    "https://preview.example.org/en/withdrawal/",
    "https://preview.example.org/de/legal-notice/",
    "https://preview.example.org/de/privacy/",
    "https://preview.example.org/de/terms/",
    "https://preview.example.org/de/withdrawal/",
  ]);
});

test("CI must be green and fresh on main in this repository when the protected deploy job starts", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "st-deploy-ci-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(
    join(dir, "gh"),
    '#!/bin/sh\nprintf "%s\\n" "$@" > "$RUNNER_TEMP/gh-args"\ncat "$RUNNER_TEMP/response.json"\n',
    { mode: 0o700 },
  );
  const steps = workflow.jobs.deploy.steps;
  const ci = steps.find(
    (step) =>
      step.name === "Exact current CI, including dependency gates, must pass",
  );
  assert.equal(ci, steps[0]);
  const commit = "1".repeat(40);
  async function check(runs, candidate = commit) {
    await writeFile(
      join(dir, "response.json"),
      JSON.stringify({ workflow_runs: runs }),
    );
    return spawnSync("bash", ["-c", ci.run], {
      cwd: root,
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: dir + ":" + process.env.PATH,
        GITHUB_REPOSITORY: "test/repo",
        RUNNER_TEMP: dir,
        OPS_COMMIT: candidate,
      },
    });
  }
  const green = {
    head_sha: commit,
    head_branch: "main",
    head_repository: { full_name: "test/repo" },
    conclusion: "success",
    updated_at: new Date().toISOString(),
  };
  const invalid = await check([green], "main");
  assert.equal(invalid.status, 78);
  assert.match(invalid.stderr, /"reason":"commit"/);
  await assert.rejects(readFile(join(dir, "gh-args")), { code: "ENOENT" });
  for (const runs of [
    [],
    [{ ...green, head_sha: "2".repeat(40) }],
    [{ ...green, head_branch: "feature" }],
    [{ ...green, head_repository: { full_name: "fork/repo" } }],
    [{ ...green, conclusion: "failure" }, green],
    [{ ...green, updated_at: new Date(Date.now() - 86_401_000).toISOString() }],
    [{ ...green, updated_at: "invalid" }],
  ]) {
    const refused = await check(runs);
    assert.equal(refused.status, 78, refused.stderr);
    assert.match(refused.stderr, /"reason":"ci"/);
  }
  assert.equal((await check([green])).status, 0);
  assert.match(
    await readFile(join(dir, "gh-args"), "utf8"),
    /repos\/test\/repo\/actions\/workflows\/ci\.yml\/runs\?head_sha=1{40}&branch=main&per_page=1/,
  );
});

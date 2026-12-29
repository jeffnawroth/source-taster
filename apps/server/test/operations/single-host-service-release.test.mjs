// SPDX-License-Identifier: AGPL-3.0-or-later
// The combined release of a service overlay on top of the signed verification
// release. Overlay, images and host commands are synthetic; the scripts are real.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cp,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  readlink,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const scripts = join(root, "deploy/single-host");
const id = (digit) => "sha256:" + digit.repeat(64);
const [app, extractor, service, otherService] = ["1", "2", "3", "4"].map(id);
const configSha256 = "a".repeat(64);
const website = "example.org";
const serviceSite = "service.example.org";
const overlay = {
  Caddyfile: "import /etc/caddy/Caddyfile\n",
  "compose.yaml":
    "services:\n  service-web:\n    image: ${SOURCE_TASTER_SERVICE_IMAGE:?}\n",
};

function digest(...args) {
  const result = spawnSync(
    process.execPath,
    [join(scripts, "stack-digest.mjs"), ...args],
    { encoding: "utf8" },
  );
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}
const stackDigest = digest("--app", app, "--extractor", extractor);

async function temporary(t) {
  const dir = await mkdtemp(join(tmpdir(), "st-service-release-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

async function writeOverlay(dir) {
  await mkdir(dir);
  for (const [file, text] of Object.entries(overlay))
    await writeFile(join(dir, file), text);
}

/** The ID a containerd image store gives an image: never its identity. */
const local = (identity) =>
  identity.replace("sha256:", "sha256:f").slice(0, 71);
const record = '{"synthetic":"qualification record"}';
const sha256 = (text) => createHash("sha256").update(text).digest("hex");
const verificationFiles = [
  "Caddyfile",
  "compose.yaml",
  "extractor-seccomp.json",
  "stack-digest.mjs",
  "image-identity.sh",
  "operational-probe.mjs",
  "activate-release.sh",
];

/** A host directory with recording stand-ins for docker, curl, flock, sleep and
 * the operational probe. Its docker names images as a containerd store does.
 * Files named fail-*, containers, schema and rendered.json steer them. */
async function host(t) {
  const dir = await temporary(t);
  const bin = join(dir, "bin");
  const candidate = join(dir, "candidate");
  for (const path of [bin, candidate, join(dir, "releases")]) await mkdir(path);
  await writeFile(join(dir, "stack.env"), "");
  // The stand-in for docker load prints the archive.
  const save = (name, identity) =>
    writeFile(
      join(candidate, `${name}.tar`),
      `Loaded image ID: ${local(identity)}\n`,
    );
  await writeFile(
    join(dir, "store"),
    [app, extractor, service, otherService]
      .map((name) => `${local(name)} ${name.slice(7)}\n`)
      .join(""),
  );
  for (const file of verificationFiles)
    await cp(join(scripts, file), join(candidate, file));
  await writeFile(join(candidate, "qualification.json"), record);
  await writeFile(
    join(candidate, "program.env"),
    `SOURCE_TASTER_WEBSITE_HOST='${website}'\n`,
  );
  await writeOverlay(join(candidate, "service"));
  const serviceStackDigest = digest(
    "--stack",
    stackDigest,
    "--service",
    service,
    "--service-dir",
    join(candidate, "service"),
  );
  async function render({
    name = serviceSite,
    aliases = [[name], [`app.${website}`]],
  } = {}) {
    const environment = { SOURCE_TASTER_WEBSITE_HOST: website };
    const restart = "unless-stopped";
    await writeFile(
      join(dir, "rendered.json"),
      JSON.stringify({
        services: {
          proxy: {
            restart,
            environment: {
              SOURCE_TASTER_SITE: `app.${website}, ${website}`,
              SOURCE_TASTER_SERVICE_SITE: name,
            },
            networks: {
              public: null,
              egress: { aliases: aliases[0] },
              "service-edge": { aliases: aliases[1] },
            },
          },
          web: { restart, environment },
          worker: { restart, environment },
          "service-worker": { restart },
          backup: {
            restart,
            command: ["node", "backup.mjs"],
            environment: { DATABASE_URL: "postgres://u:p@postgres:5432/first" },
          },
          migrate: { restart: "no" },
        },
      }),
    );
  }
  await render();
  const steady = ["proxy", "web", "worker", "service-worker", "backup"].map(
    (name) => `${name} running 0 2027-01-01T00:00:00Z\n`,
  );
  await writeFile(join(dir, "containers"), steady.join(""));
  await writeFile(join(dir, "schema"), "20270101_first|checksum\n");
  const executables = {
    flock: "exit 0",
    sleep: "[ ! -f containers-later ] || cp containers-later containers",
    docker: [
      'for last in "$@"; do :; done',
      'case "$1" in',
      '  load) echo load >> events; cat "$last" ;;',
      "  save)",
      '    config=$(sed -n "s/^$2 //p" store)',
      "    saved=$(mktemp -d)",
      `    echo '[{"Config":"blobs/sha256/'"$config"'","RepoTags":null}]' > "$saved/manifest.json"`,
      '    tar -cf - -C "$saved" manifest.json; rm -r "$saved" ;;',
      '  image) case "$2" in inspect) echo "$last" ;; rm) echo "rm $last" >> events ;; esac ;;',
      "  ps) echo container ;;",
      "  inspect) cat containers ;;",
      '  compose) case " $* " in',
      '    *" up --detach --wait "*" postgres "*) echo up-postgres >> events; [ ! -f fail-database ] ;;',
      '    *" up --detach --wait "*)',
      '      case " $* " in *"/service/compose.yaml "*) echo up-combined ;; *) echo up-verification ;; esac >> events',
      '      while [ "$1" != -f ]; do case "$1" in */release.env) cp "$1" up-environment ;; esac; shift; done',
      "      [ ! -f fail-up ] ;;",
      '    *" config --format json "*) cat rendered.json ;;',
      '    *" run --rm --no-deps -T "*)',
      '      all="$*"; echo "${all#* -T }" >> events',
      '      if [ -f fail-backup ]; then case " $* " in *"$(cat fail-backup)"*) exit 1 ;; esac; fi ;;',
      '    *" exec -T postgres psql "*) cat > /dev/null; cat schema; [ ! -f fail-schema ] ;;',
      "    *) exit 99 ;;",
      "  esac ;;",
      "  *) exit 99 ;;",
      "esac",
    ].join("\n"),
    curl: [
      'local=public; for arg in "$@"; do case "$arg" in *:443:127.0.0.1) local=local ;; esac; done',
      'echo "$local $arg" >> events',
      'if [ -f fail-curl ] && [ "$local $arg" = "$(cat fail-curl)" ]; then echo 503; exit 22; fi',
      `case "$arg" in https://${website}/) echo 302 ;; *) echo 200 ;; esac`,
    ].join("\n"),
    // Only the probe talks to the network; every other script runs for real.
    node: [
      'case "$1" in',
      '  */operational-probe.mjs) shift; echo "probe $*" >> events; [ ! -f fail-probe ] || exit "$(cat fail-probe)" ;;',
      `  *) cd "$OLDPWD" && exec '${process.execPath}' "$@" ;;`,
      "esac",
    ].join("\n"),
  };
  for (const [name, body] of Object.entries(executables))
    await writeFile(
      join(bin, name),
      `#!/bin/bash\ncd "$(dirname "$0")/.."\n${body}\n`,
      { mode: 0o700 },
    );

  function run(script, args, input) {
    return spawnSync("bash", [script, ...args], {
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
      input,
      encoding: "utf8",
    });
  }
  function activate(files, args) {
    const archive = spawnSync("tar", ["-cf", "-", "-C", candidate, ...files], {
      maxBuffer: 1e7,
    });
    assert.equal(archive.status, 0, archive.stderr?.toString());
    return run(join(scripts, "activate-release.sh"), args, archive.stdout);
  }
  const events = async () => {
    const text = await readFile(join(dir, "events"), "utf8").catch(() => "");
    await rm(join(dir, "events"), { force: true });
    return text.trim().split("\n");
  };
  return {
    dir,
    candidate,
    render,
    steady,
    events,
    serviceStackDigest,
    releases: async () =>
      (await readdir(join(dir, "releases")))
        .filter((name) => name.startsWith("release."))
        .map((name) => join(dir, "releases", name))
        .sort(),
    link: (name) => readlink(join(dir, name)).catch(() => null),
    flag: (name, text = "") => writeFile(join(dir, name), text),
    clear: (name) => rm(join(dir, name)),
    verification: async ({ config = configSha256, qualification } = {}) => {
      await save("app", app);
      await save("extractor", extractor);
      return activate(
        [
          "app.tar",
          "extractor.tar",
          ...verificationFiles,
          "program.env",
          ...(qualification ? ["qualification.json"] : []),
        ],
        [
          "verification",
          dir,
          stackDigest,
          config,
          app,
          extractor,
          qualification ?? "-",
        ],
      );
    },
    service: async ({
      config = configSha256,
      combined = serviceStackDigest,
      image = service,
    } = {}) => {
      await save("service", image);
      return activate(
        ["service.tar", "service/Caddyfile", "service/compose.yaml"],
        ["service", dir, stackDigest, config, service, combined],
      );
    },
    // As the Operator calls it: the script of the started release.
    operator: (mode, ...args) =>
      run(join(dir, "started", "activate-release.sh"), [mode, dir, ...args]),
  };
}

function refused(result, reason) {
  assert.equal(result.status, 78, result.stdout + result.stderr);
  assert.ok(result.stderr.includes(`"reason":"${reason}"`), result.stderr);
}
function passed(result, code) {
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(JSON.parse(result.stdout).code, code);
}
const upEnvironment = async (h) =>
  Object.fromEntries(
    (await readFile(join(h.dir, "up-environment"), "utf8"))
      .trimEnd()
      .split("\n")
      .map((line) => line.split("=")),
  );

test("the host refuses a service release before changing services when anything signed differs", async (t) => {
  const h = await host(t);
  refused(await h.service(), "verification-release");
  assert.deepEqual(await h.events(), [""]);

  passed(await h.verification(), "deployment-verified");
  const current = await h.link("current");
  assert.equal(await h.link("verification"), current);
  await h.events();

  refused(await h.service({ config: "b".repeat(64) }), "verification-release");
  for (const file of ["Caddyfile", "compose.yaml"]) {
    const path = join(h.candidate, "service", file);
    await writeFile(path, overlay[file] + "# Changed after approval\n");
    refused(await h.service(), "service-stack-digest");
    await writeFile(path, overlay[file]);
  }
  // Another service image than the approved one.
  refused(await h.service({ image: otherService }), "service-stack-digest");
  // Another app image under the ID that the staged release names.
  const store = await readFile(join(h.dir, "store"), "utf8");
  await writeFile(
    join(h.dir, "store"),
    store.replace(` ${app.slice(7)}`, ` ${otherService.slice(7)}`),
  );
  refused(await h.service(), "stack-digest");
  await writeFile(join(h.dir, "store"), store);
  for (const [file, reason] of [
    ["Caddyfile", "stack-digest"],
    ["program.env", "program-environment"],
  ]) {
    const base = join(h.dir, "verification", file);
    const original = await readFile(base, "utf8");
    await writeFile(base, original + "# Changed on the host\n");
    refused(await h.service(), reason);
    await writeFile(base, original);
  }

  for (const names of [
    { name: website },
    { name: `app.${website}` },
    { name: `APP.${website}` },
    { aliases: [[serviceSite], [`app.${website}, ${website}`]] },
    { aliases: [[serviceSite], []] },
  ]) {
    await h.render(names);
    refused(await h.service(), "program-environment");
  }
  await h.render();

  const seen = await h.events();
  assert.ok(
    seen.every((event) => event === "load"),
    seen.join(),
  );
  assert.equal(await h.link("current"), current);
  await assert.rejects(stat(join(h.dir, "combined")), { code: "ENOENT" });
});

test("the release pointer moves only after the service, public TLS and operational probes pass", async (t) => {
  const h = await host(t);
  passed(await h.verification(), "deployment-verified");
  const current = await h.link("current");
  await h.events();

  for (const [failure, reason] of [
    [`local https://${serviceSite}/health/ready`, "service-readiness"],
    [`public https://${serviceSite}/health/ready`, "public-tls"],
    [`public https://${website}/`, "public-tls"],
    [`local https://${website}/de/terms/`, "website-publication"],
  ]) {
    await h.flag("fail-curl", failure);
    refused(await h.service(), reason);
    assert.equal(await h.link("current"), current, reason);
  }
  await h.clear("fail-curl");
  // The preview profile knows no activation, so status 3 is a failure there.
  for (const status of ["1", "3"]) {
    await h.flag("fail-probe", status);
    refused(await h.service(), "operational-probe");
  }
  assert.equal(await h.link("current"), current);
  await h.clear("fail-probe");

  // The combined stack has started, so a verification release must not replace
  // it even though no combined release has been promoted yet.
  await h.events();
  passed(await h.verification({ config: "c".repeat(64) }), "deployment-staged");
  assert.equal((await h.events()).filter((e) => e.startsWith("up")).length, 0);
  assert.equal(await h.link("current"), current);
  assert.notEqual(await h.link("verification"), current);
  refused(await h.service(), "verification-release");
  await h.events();

  const released = await h.service({ config: "c".repeat(64) });
  passed(released, "deployment-verified");
  assert.match(released.stdout, /"signIn":"not-run"/);
  const promoted = await h.link("current");
  assert.notEqual(promoted, current);
  assert.deepEqual(await upEnvironment(h), {
    SOURCE_TASTER_APP_IMAGE: local(app),
    SOURCE_TASTER_DOCUMENT_IMAGE: local(extractor),
    SOURCE_TASTER_PROGRAM_ENV: `${promoted}/program.env`,
    SOURCE_TASTER_QUALIFICATION_FILE: "",
    SOURCE_TASTER_QUALIFICATION_SHA256: "",
    SOURCE_TASTER_SERVICE_IMAGE: local(service),
    SOURCE_TASTER_SERVICE_STACK_DIR: `${promoted}/service`,
    SOURCE_TASTER_APP_SITE: `app.${website}`,
  });
  const seen = await h.events();
  assert.deepEqual(seen.slice(0, 4), [
    "load",
    "up-postgres",
    "backup node backup.mjs --once",
    "up-combined",
  ]);
  assert.deepEqual(seen.filter((event) => !event.startsWith("rm ")).slice(-5), [
    `local https://${serviceSite}/health/ready`,
    `public https://app.${website}/health/ready`,
    `public https://${website}/`,
    `public https://${serviceSite}/health/ready`,
    `probe https://app.${website} https://${serviceSite}`,
  ]);
  for (const [file, mode] of [
    ["Caddyfile", 0o644],
    ["service/Caddyfile", 0o644],
    ["program.env", 0o600],
  ])
    assert.equal((await stat(join(promoted, file))).mode & 0o777, mode, file);
});

test("a normal release carries its qualification record and is promoted only after the activation (#488)", async (t) => {
  const h = await host(t);
  const qualification = sha256(record);
  refused(
    await h.verification({ qualification: "d".repeat(64) }),
    "qualification-record",
  );
  // Without the service this program could not serve a Check: nothing starts.
  passed(await h.verification({ qualification }), "deployment-staged");
  assert.equal(await h.link("started"), null);
  const staged = join(await h.link("verification"), "qualification.json");
  assert.equal((await stat(staged)).mode & 0o777, 0o644);
  await writeFile(staged, record + " ");
  refused(await h.service(), "qualification-record");
  await writeFile(staged, record);

  await h.events();
  await h.flag("fail-probe", "3");
  passed(await h.service(), "deployment-activation-pending");
  const pending = await h.link("started");
  assert.equal(await h.link("current"), null);
  const environment = await upEnvironment(h);
  assert.equal(
    environment.SOURCE_TASTER_QUALIFICATION_FILE,
    `${pending}/qualification.json`,
  );
  assert.equal(environment.SOURCE_TASTER_QUALIFICATION_SHA256, qualification);
  // The database is new, so there is nothing to back up.
  assert.deepEqual((await h.events()).slice(0, 2), ["load", "up-combined"]);

  refused(h.operator("confirm"), "configuration-not-active");
  assert.equal(await h.link("current"), null);
  await h.clear("fail-probe");
  passed(h.operator("confirm"), "deployment-verified");
  assert.equal(await h.link("current"), pending);
  assert.ok(!(await h.events()).includes("up-combined"));
});

test("a program that restarts in a loop never becomes the current release", async (t) => {
  const h = await host(t);
  passed(await h.verification(), "deployment-verified");
  const current = await h.link("current");
  for (const line of [
    "service-worker running 7 2027-01-01T00:00:30Z\n",
    "service-worker restarting 7 2027-01-01T00:00:00Z\n",
    "service-worker running 0 2027-01-01T00:00:30Z\n",
    "",
  ]) {
    await h.flag("containers", h.steady.join(""));
    await h.flag(
      "containers-later",
      h.steady.join("").replace(/service-worker .*\n/, line),
    );
    const result = await h.service();
    refused(result, "container-state");
    assert.match(result.stderr, /"service":"service-worker"/);
    assert.equal(await h.link("current"), current);
  }
});

test("a release needs a fresh backup, and a verified release starts again only on its own schema", async (t) => {
  const h = await host(t);
  passed(await h.verification(), "deployment-verified");
  passed(await h.service(), "deployment-verified");
  const first = await h.link("current");
  await h.events();

  await h.flag("fail-backup", "backup.mjs");
  refused(await h.service(), "backup");
  assert.deepEqual(await h.events(), [
    "load",
    "up-postgres",
    "backup node backup.mjs --once",
  ]);
  await h.clear("fail-backup");

  // A release that fails after its start names the way back.
  await h.flag("fail-up");
  const failed = await h.service();
  refused(failed, "start");
  assert.match(failed.stderr, /activate-release\.sh recover \S+ current/);
  assert.notEqual(await h.link("started"), first);
  await h.clear("fail-up");

  // The broken release fails its own backup; the verified one is asked next.
  await h.flag("fail-backup", await h.link("started"));
  await h.events();
  passed(await h.service(), "deployment-verified");
  const second = await h.link("current");
  assert.deepEqual((await h.events()).slice(0, 5), [
    "load",
    "up-postgres",
    "backup node backup.mjs --once",
    "backup node backup.mjs --once",
    "up-combined",
  ]);
  await h.clear("fail-backup");
  assert.equal(await h.link("previous"), first);

  refused(h.operator("recover", "verification"), "mode");
  await h.flag("schema", "20270102_second|checksum\n");
  refused(h.operator("recover", "previous"), "schema-changed");
  await h.flag("schema", "20270101_first|checksum\n");
  const compose = join(first, "service", "compose.yaml");
  const approved = await readFile(compose, "utf8");
  await writeFile(compose, approved + "# Changed on the host\n");
  refused(h.operator("recover", "previous"), "service-stack-digest");
  await writeFile(compose, approved);
  assert.equal(await h.link("started"), second);

  await h.events();
  const recovered = h.operator("recover", "previous");
  passed(recovered, "deployment-verified");
  assert.equal(JSON.parse(recovered.stdout).combined, h.serviceStackDigest);
  assert.deepEqual((await h.events()).slice(0, 2), [
    "up-postgres",
    "up-combined",
  ]);
  assert.deepEqual(
    [
      await h.link("started"),
      await h.link("current"),
      await h.link("previous"),
    ],
    [first, first, second],
  );
});

test("a failed migration or a stopped database is named before any program starts", async (t) => {
  const h = await host(t);
  passed(await h.verification(), "deployment-verified");
  passed(await h.service(), "deployment-verified");
  await h.events();

  await h.flag("schema", "20270101_first|checksum\nunfinished 20270102|c\n");
  for (const result of [await h.service(), h.operator("recover", "current")]) {
    refused(result, "migration-failed");
    assert.match(result.stderr, /^unfinished 20270102/m);
  }
  // Also if the rest of the schema cannot be read.
  await h.flag("fail-schema");
  refused(await h.service(), "migration-failed");
  await h.clear("fail-schema");
  await h.flag("schema", "20270101_first|checksum\n");
  await h.flag("fail-database");
  refused(await h.service(), "database");
  refused(h.operator("recover", "current"), "database");
  await h.clear("fail-database");
  const events = await h.events();
  assert.ok(!events.includes("up-combined"));
  assert.ok(!events.some((event) => event.startsWith("backup")));
  passed(h.operator("recover", "current"), "deployment-verified");
});

test("a failed backup is skipped only before the first release has passed its probes", async (t) => {
  const h = await host(t);
  const qualification = sha256(record);
  passed(await h.verification({ qualification }), "deployment-staged");
  await h.flag("fail-up");
  refused(await h.service(), "start");
  await h.clear("fail-up");
  await h.flag("fail-backup", "backup.mjs");
  await h.flag("fail-probe", "3");
  const repeated = await h.service();
  passed(repeated, "deployment-activation-pending");
  assert.match(repeated.stderr, /"code":"backup-skipped"/);
  // From here on an Operator and Accounts can exist.
  refused(await h.service(), "backup");
});

test("a confirm that reaches the activation also ends the time without a backup", async (t) => {
  const h = await host(t);
  const qualification = sha256(record);
  passed(await h.verification({ qualification }), "deployment-staged");
  await h.flag("fail-probe", "3");
  await h.flag("fail-curl", `public https://${website}/`);
  refused(await h.service(), "public-tls");
  await h.clear("fail-curl");
  refused(h.operator("confirm"), "configuration-not-active");
  await h.flag("fail-backup", "backup.mjs");
  refused(await h.service(), "backup");
});

test("the host keeps the releases that a pointer names and only their images", async (t) => {
  const h = await host(t);
  passed(await h.verification(), "deployment-verified");
  passed(await h.service(), "deployment-verified");
  passed(await h.service(), "deployment-verified");
  passed(await h.service(), "deployment-verified");
  const kept = await Promise.all(
    ["verification", "current", "previous"].map((name) => h.link(name)),
  );
  assert.deepEqual(await h.releases(), kept.sort());
  // A refused image is no part of any release, so the next one removes it.
  refused(await h.service({ image: otherService }), "service-stack-digest");
  await h.events();
  passed(await h.service(), "deployment-verified");
  assert.deepEqual(
    (await h.events()).filter((event) => event.startsWith("rm ")),
    [`rm ${local(otherService)}`],
  );
});

test("the SSH release sends only the prepared service image and the signed overlay", async (t) => {
  const dir = await temporary(t);
  for (const path of ["bin", "prepared"]) await mkdir(join(dir, path));
  await symlink(join(root, "deploy"), join(dir, "deploy"));
  await writeOverlay(join(dir, "overlay"));
  spawnSync("ssh-keygen", [
    "-q",
    "-t",
    "ed25519",
    "-N",
    "",
    "-f",
    join(dir, "key"),
  ]);
  const hostKey = (await readFile(join(dir, "key.pub"), "utf8"))
    .split(" ")
    .slice(0, 2)
    .join(" ");
  const fingerprint = spawnSync("ssh-keygen", ["-lf", join(dir, "key.pub")], {
    encoding: "utf8",
  }).stdout.split(" ")[1];
  await writeFile(
    join(dir, "bin/ssh"),
    '#!/bin/bash\nprintf "%s\\n" "$@" > "$RUNNER_TEMP/ssh-args"\ntar -tf - > "$RUNNER_TEMP/ssh-files"\n',
    { mode: 0o700 },
  );
  await writeFile(join(dir, "prepared/service.tar"), "fixture");
  const serviceStackDigest = digest(
    "--stack",
    stackDigest,
    "--service",
    service,
    "--service-dir",
    join(dir, "overlay"),
  );
  const config = {
    sshHostKeyFingerprint: fingerprint,
    stackDigest,
    verificationConfigSha256: configSha256,
    serviceImage: service,
    serviceStackDigest,
  };
  async function release(change = {}, prepared = {}) {
    await writeFile(
      join(dir, "config.json"),
      JSON.stringify({ ...config, ...change }),
    );
    await writeFile(
      join(dir, "prepared/release.json"),
      JSON.stringify({ service, serviceStackDigest, ...prepared }),
    );
    return spawnSync(
      "bash",
      [join(scripts, "release-over-ssh.sh"), "service"],
      {
        cwd: dir,
        encoding: "utf8",
        env: {
          ...process.env,
          PATH: `${join(dir, "bin")}:${process.env.PATH}`,
          // On the runner the script insists on the deploy firewall token.
          GITHUB_ACTIONS: "",
          RUNNER_TEMP: dir,
          OPS_DEPLOY_CONFIG: join(dir, "config.json"),
          SERVICE_STACK_DIR: join(dir, "overlay"),
          SSH_HOST: "preview.example.org",
          SSH_USER: "deploy",
          SSH_HOST_KEY: hostKey,
          SSH_PRIVATE_KEY: await readFile(join(dir, "key"), "utf8"),
        },
      },
    );
  }
  refused(
    await release({ sshHostKeyFingerprint: "SHA256:" + "A".repeat(43) }),
    "host-key-fingerprint",
  );
  refused(await release({}, { service: otherService }), "service-stack-digest");
  refused(
    await release({ serviceImage: otherService }, { service: otherService }),
    "service-stack-digest",
  );
  refused(
    await release({ verificationConfigSha256: undefined }),
    "service-stack-digest",
  );
  const caddyfile = join(dir, "overlay/Caddyfile");
  await writeFile(caddyfile, overlay.Caddyfile + "# Changed after approval\n");
  refused(await release(), "service-stack-digest");
  await writeFile(caddyfile, overlay.Caddyfile);
  await assert.rejects(readFile(join(dir, "ssh-args")), { code: "ENOENT" });

  const sent = await release();
  assert.equal(sent.status, 0, sent.stderr);
  const args = await readFile(join(dir, "ssh-args"), "utf8");
  assert.match(args, /^StrictHostKeyChecking=yes$/m);
  assert.ok(
    args
      .trimEnd()
      .endsWith(
        `-- service /srv/source-taster ${stackDigest} ${configSha256} ${service} ${serviceStackDigest}`,
      ),
  );
  assert.deepEqual(
    (await readFile(join(dir, "ssh-files"), "utf8")).trim().split("\n"),
    ["service.tar", "service/Caddyfile", "service/compose.yaml"],
  );
});

test("the operational probe requires a Guest token and a completed Check with a Verdict", async (t) => {
  const token = "synthetic-token";
  const healthy = {
    state: "ended",
    endReason: "completed",
    references: [{ outcome: { kind: "verdict" } }],
  };
  let check = healthy;
  let refuse;
  let refuseOnce = false;
  let refusal = "secret-body";
  const requests = [];
  const server = createServer((request, response) => {
    const route = `${request.method} ${request.url}`;
    requests.push([
      route,
      request.headers.authorization,
      request.headers.origin,
    ]);
    request.resume();
    if (route === refuse) {
      response.writeHead(503).end(refusal);
      if (refuseOnce) refuse = undefined;
      return;
    }
    const answers = {
      "POST /v1/guest-tokens": [200, { data: { accessToken: token } }],
      "POST /v1/checks": [201, { data: { id: "check-1" } }],
      "GET /v1/checks/check-1": [200, { data: check }],
    };
    if (route === "GET /v1/checks/check-1/events") {
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.end('data: {"type":"reference.updated"}\n\n');
      return;
    }
    const [status, body] = answers[route] ?? [404, {}];
    response.writeHead(status, { "content-type": "application/json" });
    response.end(JSON.stringify(body));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const origin = `http://127.0.0.1:${server.address().port}`;
  const probe = () =>
    new Promise((resolve) => {
      const child = spawn(
        process.execPath,
        [join(scripts, "operational-probe.mjs"), origin, origin],
        { env: { ...process.env, OPERATIONAL_PROBE_RETRY_MS: "1" } },
      );
      let output = "";
      child.stdout.on("data", (chunk) => (output += chunk));
      child.stderr.on("data", (chunk) => (output += chunk));
      child.on("close", (status) => resolve({ status, output }));
    });

  assert.deepEqual(await probe(), { status: 0, output: "" });
  assert.deepEqual(requests[0], ["POST /v1/guest-tokens", undefined, origin]);
  assert.ok(requests.slice(1).every(([, auth]) => auth === `Bearer ${token}`));

  for (const [route, step] of [
    ["POST /v1/guest-tokens", "guest-token"],
    ["POST /v1/checks", "check"],
    ["GET /v1/checks/check-1/events", "events"],
  ]) {
    refuse = route;
    assert.deepEqual(await probe(), {
      status: 1,
      output: `operational-probe: ${step}: status 503\n`,
    });
  }
  // A new abuse authority admits nobody at first; the probe waits for it.
  refuse = "POST /v1/guest-tokens";
  refuseOnce = true;
  assert.deepEqual(await probe(), { status: 0, output: "" });
  refuse = "POST /v1/checks";
  refuseOnce = false;
  refusal = JSON.stringify({ code: "authority-unavailable" });
  assert.deepEqual(await probe(), {
    status: 3,
    output: "operational-probe: check: no active configuration\n",
  });
  refuse = undefined;
  for (const change of [
    { state: "running" },
    { endReason: "stopped" },
    { references: [{ outcome: { kind: "status" } }] },
  ]) {
    check = { ...healthy, ...change };
    assert.equal((await probe()).status, 1, JSON.stringify(change));
  }
});

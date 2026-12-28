// SPDX-License-Identifier: AGPL-3.0-or-later
// The combined release of a service overlay on top of the signed verification
// release. Overlay, images and host commands are synthetic; the scripts are real.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import {
  cp,
  mkdir,
  mkdtemp,
  readFile,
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

/** A host directory with recording stand-ins for docker, curl, flock and the
 * operational probe. Files named fail-* and rendered.json steer them. */
async function host(t) {
  const dir = await temporary(t);
  const bin = join(dir, "bin");
  const candidate = join(dir, "candidate");
  for (const path of [bin, candidate, join(dir, "releases")]) await mkdir(path);
  await writeFile(join(dir, "stack.env"), "");
  await writeFile(join(candidate, "images.tar"), "fixture");
  for (const file of [
    "Caddyfile",
    "compose.yaml",
    "extractor-seccomp.json",
    "stack-digest.mjs",
    "operational-probe.mjs",
  ])
    await cp(join(scripts, file), join(candidate, file));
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
    await writeFile(
      join(dir, "rendered.json"),
      JSON.stringify({
        services: {
          proxy: {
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
          web: { environment },
          worker: { environment },
        },
      }),
    );
  }
  await render();
  const executables = {
    flock: "exit 0",
    docker: [
      'case "$1" in',
      "  load) echo load >> events ;;",
      '  image) for arg in "$@"; do :; done; if [ -f wrong-image ] && [ "$arg" = "$(cat wrong-image)" ]; then echo ' +
        otherService +
        '; else echo "$arg"; fi ;;',
      '  compose) case " $* " in',
      '    *" up --detach --wait "*)',
      '      case " $* " in *"/service/compose.yaml "*) echo up-combined ;; *) echo up-verification ;; esac >> events',
      '      echo "$SOURCE_TASTER_APP_SITE $SOURCE_TASTER_SERVICE_IMAGE" > up-environment ;;',
      '    *" config --format json "*) cat rendered.json ;;',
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
      '  */operational-probe.mjs) shift; echo "probe $*" >> events; [ ! -f fail-probe ] ;;',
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

  function activate(files, args) {
    const archive = spawnSync("tar", ["-cf", "-", "-C", candidate, ...files], {
      maxBuffer: 1e7,
    });
    assert.equal(archive.status, 0, archive.stderr?.toString());
    return spawnSync("bash", [join(scripts, "activate-release.sh"), ...args], {
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
      input: archive.stdout,
      encoding: "utf8",
    });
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
    events,
    serviceStackDigest,
    link: (name) => readlink(join(dir, name)).catch(() => null),
    flag: (name, text = "") => writeFile(join(dir, name), text),
    clear: (name) => rm(join(dir, name)),
    verification: (sha256 = configSha256) =>
      activate(
        [
          "images.tar",
          "Caddyfile",
          "compose.yaml",
          "extractor-seccomp.json",
          "stack-digest.mjs",
          "program.env",
        ],
        ["verification", dir, stackDigest, sha256, app, extractor],
      ),
    service: ({ sha256 = configSha256, combined = serviceStackDigest } = {}) =>
      activate(
        [
          "images.tar",
          "service/Caddyfile",
          "service/compose.yaml",
          "operational-probe.mjs",
        ],
        ["service", dir, stackDigest, sha256, service, combined],
      ),
  };
}

function refused(result, reason) {
  assert.equal(result.status, 78, result.stdout + result.stderr);
  assert.ok(result.stderr.includes(`"reason":"${reason}"`), result.stderr);
}

test("the host refuses a service release before changing services when anything signed differs", async (t) => {
  const h = await host(t);
  refused(h.service(), "verification-release");
  assert.deepEqual(await h.events(), [""]);

  const verified = h.verification();
  assert.equal(verified.status, 0, verified.stderr);
  const current = await h.link("current");
  assert.equal(await h.link("verification"), current);
  await h.events();

  refused(h.service({ sha256: "b".repeat(64) }), "verification-release");
  for (const file of ["Caddyfile", "compose.yaml"]) {
    const path = join(h.candidate, "service", file);
    await writeFile(path, overlay[file] + "# Changed after approval\n");
    refused(h.service(), "service-stack-digest");
    await writeFile(path, overlay[file]);
  }
  await h.flag("wrong-image", service);
  refused(h.service(), "service-stack-digest");
  await h.flag("wrong-image", app);
  refused(h.service(), "stack-digest");
  await h.clear("wrong-image");
  const base = join(h.dir, "verification", "Caddyfile");
  const original = await readFile(base, "utf8");
  await writeFile(base, original + "# Changed on the host\n");
  refused(h.service(), "stack-digest");
  await writeFile(base, original);

  for (const names of [
    { name: website },
    { name: `app.${website}` },
    { name: `APP.${website}` },
    { aliases: [[serviceSite], [`app.${website}, ${website}`]] },
    { aliases: [[serviceSite], []] },
  ]) {
    await h.render(names);
    refused(h.service(), "program-environment");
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
  assert.equal(h.verification().status, 0);
  const current = await h.link("current");
  await h.events();

  for (const [failure, reason] of [
    [`local https://${serviceSite}/health/ready`, "service-readiness"],
    [`public https://${serviceSite}/health/ready`, "public-tls"],
    [`public https://${website}/`, "public-tls"],
    [`local https://${website}/de/terms/`, "website-publication"],
  ]) {
    await h.flag("fail-curl", failure);
    refused(h.service(), reason);
    assert.equal(await h.link("current"), current, reason);
  }
  await h.clear("fail-curl");
  await h.flag("fail-probe");
  refused(h.service(), "operational-probe");
  assert.equal(await h.link("current"), current);
  await h.clear("fail-probe");

  // The combined stack has started, so a verification release must not replace
  // it even though no combined release has been promoted yet.
  await h.events();
  const staged = h.verification("c".repeat(64));
  assert.equal(staged.status, 0, staged.stderr);
  assert.match(staged.stdout, /"code":"deployment-staged"/);
  assert.deepEqual(await h.events(), ["load"]);
  assert.equal(await h.link("current"), current);
  assert.notEqual(await h.link("verification"), current);
  refused(h.service(), "verification-release");
  await h.events();

  const released = h.service({ sha256: "c".repeat(64) });
  assert.equal(released.status, 0, released.stderr);
  assert.match(released.stdout, /"signIn":"not-run"/);
  assert.equal(
    await readFile(join(h.dir, "up-environment"), "utf8"),
    `app.${website} ${service}\n`,
  );
  const seen = await h.events();
  assert.deepEqual(seen.slice(0, 2), ["load", "up-combined"]);
  assert.deepEqual(seen.slice(-5), [
    `local https://${serviceSite}/health/ready`,
    `public https://app.${website}/health/ready`,
    `public https://${website}/`,
    `public https://${serviceSite}/health/ready`,
    `probe https://app.${website} https://${serviceSite}`,
  ]);
  const promoted = await h.link("current");
  assert.notEqual(promoted, current);
  for (const [file, mode] of [
    ["Caddyfile", 0o644],
    ["service/Caddyfile", 0o644],
    ["program.env", 0o600],
  ])
    assert.equal((await stat(join(promoted, file))).mode & 0o777, mode, file);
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
  await writeFile(join(dir, "prepared/images.tar"), "fixture");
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
    [
      "images.tar",
      "service/Caddyfile",
      "service/compose.yaml",
      "operational-probe.mjs",
    ],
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
      response.writeHead(503).end("secret-body");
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
      const child = spawn(process.execPath, [
        join(scripts, "operational-probe.mjs"),
        origin,
        origin,
      ]);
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

// SPDX-License-Identifier: AGPL-3.0-or-later
// #462: boots the single-host stack from deploy/single-host with the built app
// and extractor images, then checks it from outside through the TLS proxy.
// Needs Docker, free ports 80/443 and the two image IDs:
//   SOURCE_TASTER_APP_IMAGE=$(node apps/server/scripts/app-image.ts) \
//   SOURCE_TASTER_DOCUMENT_IMAGE=$(node apps/server/scripts/extractor-image.ts) \
//   node --test apps/server/test/single-host/stack.test.mjs
// The stack, its volumes and the generated secrets are removed afterwards.
// Later checks extend this file or add services through an override passed in
// SOURCE_TASTER_STACK_OVERRIDES. Every run loads checks.compose.yaml: its
// service stand-in answers the abuse entrance of every /v1 request, so the
// client-address checks (#473) need it as much as the synthetic Check and the
// sign-in (#463, operational-checks.mjs).
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { request } from "node:https";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pdf } from "../support/documents.ts";
import { parse } from "yaml";
import { startClient } from "./abuse-origin.mjs";
import {
  checksOverride,
  registerOperationalChecks,
} from "./operational-checks.mjs";
import { registerQualifiedStack } from "./qualified-stack.mjs";
import { checkBackupRestore, prepareBackup } from "./backup-drill.mjs";

const root = join(import.meta.dirname, "..", "..", "..", "..");
const stackDir = join(root, "deploy", "single-host");
const site = "localhost";
const backupDrill = process.env.SOURCE_TASTER_STACK_BACKUP === "1";
let dir;
let ca;

function compose(args, options = {}) {
  const overrides = [
    checksOverride,
    ...(process.env.SOURCE_TASTER_STACK_OVERRIDES ?? "")
      .split(":")
      .filter((file) => file && resolve(file) !== checksOverride),
  ].flatMap((file) => ["-f", file]);
  const result = spawnSync(
    "docker",
    [
      "compose",
      "--env-file",
      join(dir, "stack.env"),
      "-f",
      join(stackDir, "compose.yaml"),
      ...(backupDrill ? ["-f", join(stackDir, "compose.backup-ci.yaml")] : []),
      ...overrides,
      ...args,
    ],
    { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, ...options },
  );
  return result;
}
function must(result, what) {
  assert.equal(
    result.status,
    0,
    `${what} failed:\n${result.stdout ?? ""}\n${result.stderr ?? ""}`,
  );
  return result.stdout;
}
function get(path) {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: "127.0.0.1",
        servername: site,
        port: 443,
        path,
        ca,
        headers: { host: site },
        timeout: 10000,
      },
      (res) => {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => (body += chunk));
        res.on("end", () =>
          resolve({ status: res.statusCode, headers: res.headers, body }),
        );
      },
    );
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", reject);
    req.end();
  });
}

before(async () => {
  for (const name of [
    "SOURCE_TASTER_APP_IMAGE",
    "SOURCE_TASTER_DOCUMENT_IMAGE",
  ])
    assert.match(process.env[name] ?? "", /^sha256:[a-f0-9]{64}$/, name);
  dir = await mkdtemp(join(tmpdir(), "st462-stack-"));
  const own = generateKeyPairSync("ed25519");
  const peer = generateKeyPairSync("ed25519");
  // Synthetic hosted authority at the stand-in of checks.compose.yaml. Real
  // values come from the Operator's signed config (#465).
  await writeFile(
    join(dir, "auth.json"),
    JSON.stringify({
      serviceOrigin: "https://service.example.invalid",
      serviceIssuer: "https://service.example.invalid",
      verificationAudience: `https://${site}`,
      assertionIssuer: `https://${site}`,
      internalKey: {
        kid: "verification",
        pem: own.privateKey.export({ format: "pem", type: "pkcs8" }).toString(),
      },
      serviceInternalJwks: {
        keys: [
          {
            ...peer.publicKey.export({ format: "jwk" }),
            kid: "service",
            alg: "EdDSA",
            use: "sig",
          },
        ],
      },
    }),
    { mode: 0o644 },
  );
  await writeFile(
    join(dir, "origin.json"),
    JSON.stringify({
      // Full addresses, so two client containers on one bridge get two budgets.
      ipv4Prefix: 32,
      ipv6Prefix: 48,
      keys: [
        {
          id: "ci",
          secret: randomBytes(32).toString("hex"),
          from: 0,
          until: 9000000000000,
        },
      ],
    }),
    { mode: 0o644 },
  );
  await writeFile(
    join(dir, "program.env"),
    [
      "SOURCE_TASTER_LAUNCH_PROFILE=public-preview",
      "SOURCE_TASTER_DOI_PREVIEW=uncalibrated",
      "SOURCE_TASTER_BIBLIOGRAPHIC_PREVIEW=uncalibrated",
      "",
    ].join("\n"),
  );
  await writeFile(
    join(dir, "stack.env"),
    [
      `SOURCE_TASTER_APP_IMAGE=${process.env.SOURCE_TASTER_APP_IMAGE}`,
      `SOURCE_TASTER_DOCUMENT_IMAGE=${process.env.SOURCE_TASTER_DOCUMENT_IMAGE}`,
      `SOURCE_TASTER_SITE=${site}`,
      "SOURCE_TASTER_TLS=internal",
      `SOURCE_TASTER_DB_PASSWORD=${randomBytes(24).toString("hex")}`,
      `SOURCE_TASTER_DB_ADMIN_PASSWORD=${randomBytes(24).toString("hex")}`,
      `SOURCE_TASTER_AUTH_CONFIG_FILE=${join(dir, "auth.json")}`,
      `SOURCE_TASTER_ABUSE_ORIGIN_CONFIG_FILE=${join(dir, "origin.json")}`,
      `SOURCE_TASTER_PROGRAM_ENV=${join(dir, "program.env")}`,
      `SOURCE_TASTER_BACKUP_DIR=${join(dir, "backup")}`,
      "",
    ].join("\n"),
  );
  if (backupDrill) await prepareBackup(dir);
  const up = compose(["up", "--detach", "--wait", "--wait-timeout", "300"]);
  if (up.status !== 0) console.error(compose(["logs", "--no-color"]).stdout);
  must(up, "docker compose up");
  must(
    compose([
      "cp",
      "proxy:/data/caddy/pki/authorities/local/root.crt",
      join(dir, "root.crt"),
    ]),
    "copy the local CA root",
  );
  const certificate = join(dir, "root.crt");
  await chmod(certificate, 0o644);
  ca = await readFile(certificate);
});

if (backupDrill)
  test("the single-host scheduler writes an Object Lock export and restores it with a traffic fence and no daily keys", async () => {
    await checkBackupRestore(dir, (args, options) =>
      must(compose(args, options), `compose ${args[0]} for backup drill`),
    );
  });

after(async () => {
  if (!dir) return;
  if (process.env.SOURCE_TASTER_STACK_KEEP !== "1")
    compose(["down", "--volumes", "--remove-orphans", "--timeout", "10"]);
  await rm(dir, { recursive: true, force: true });
});

test("readiness passes through the TLS proxy, and HSTS comes from the web process", async () => {
  const response = await get("/health/ready");
  assert.equal(response.status, 200, response.body);
  assert.deepEqual(JSON.parse(response.body), { status: "ready" });
  assert.equal(
    response.headers["strict-transport-security"],
    "max-age=31536000",
  );
});

test("the web process extracts a document through the restricted Docker API under the pinned seccomp profile", () => {
  const script = `
    import { isolatedExtractor } from "/app/apps/server/dist/documents/supervisor.js";
    const chunks = [];
    for await (const chunk of process.stdin) chunks.push(chunk);
    const extractor = isolatedExtractor(process.env.SOURCE_TASTER_DOCUMENT_IMAGE, undefined, {
      seccompProfile: process.env.SOURCE_TASTER_DOCUMENT_SECCOMP,
    });
    try {
      const result = await extractor.extract("pdf", new Uint8Array(Buffer.concat(chunks)), new AbortController().signal);
      process.stdout.write(JSON.stringify(result));
    } catch (error) {
      process.stdout.write(JSON.stringify({ failed: error.code ?? String(error) }));
    } finally {
      await extractor.close?.();
    }`;
  const result = compose(
    ["exec", "-T", "web", "node", "--input-type=module", "-e", script],
    { input: Buffer.from(pdf([["Single-host stack extraction"]])) },
  );
  const output = JSON.parse(must(result, "extraction in web"));
  assert.equal(output.format, "pdf", JSON.stringify(output));
  assert.match(output.text, /Single-host stack extraction/);
});

/** The code version and build identity that the image states about itself. */
function imageIdentity() {
  return JSON.parse(
    must(
      compose([
        "exec",
        "-T",
        "web",
        "node",
        "--input-type=module",
        "-e",
        `const m = await import("/app/apps/server/dist/quality/code-version.js");
         console.log(JSON.stringify({ code: m.codeVersion(), build: m.buildIdentity() }));`,
      ]),
      "reading the build identity",
    ),
  );
}

test("the image states the commit it was built from, without git and with a verdict digest (#515)", () => {
  const stated = imageIdentity();
  const head = spawnSync("git", ["rev-parse", "HEAD"], {
    cwd: root,
    encoding: "utf8",
  }).stdout.trim();
  assert.deepEqual(stated.code, { sha: head, dirty: false });
  assert.equal(stated.build.commit, head);
  assert.match(stated.build.verdictDigest, /^sha256:[a-f0-9]{64}$/);
});

test("the web container has no Docker socket and reaches no other Docker API section", () => {
  const probe = compose([
    "exec",
    "-T",
    "web",
    "sh",
    "-c",
    "test ! -e /var/run/docker.sock && ! docker image ls >/dev/null 2>&1 && ! docker network ls >/dev/null 2>&1 && echo closed",
  ]);
  assert.equal(must(probe, "Docker API probe").trim(), "closed");
});

// #463: synthetic Check and sign-in with captured mail (checks.compose.yaml).
registerOperationalChecks({
  compose,
  must,
  dir: () => dir,
  ca: () => ca,
  site,
});

test("the preview refuses to start with a route that has no rights record", () => {
  const refused = compose([
    "run",
    "--rm",
    "--no-deps",
    "-e",
    "SOURCE_TASTER_SEMANTICSCHOLAR_ENABLED=true",
    "worker",
  ]);
  assert.notEqual(refused.status, 0);
  assert.match(
    refused.stdout + refused.stderr,
    /Route semanticscholar has no rights record and cannot be enabled \(ADR-0030\)\./,
  );
});

test("behind the proxy each client address has its own origin abuse budget, and forwarding headers select none (#473)", (t) => {
  // The stand-in's policy allows `limit` entrances per origin and day; web
  // counts them itself and refuses the next one (429). Allowed probes reach
  // routing and end as 404. The test host's own requests share another
  // address, so the order of the cases does not matter.
  const limit = Number(
    parse(readFileSync(checksOverride, "utf8")).services.service.environment
      .STAND_IN_ORIGIN_LIMIT,
  );
  assert.ok(Number.isInteger(limit) && limit >= 2, `origin limit ${limit}`);
  const allowed = Array(limit).fill(404);
  const clients = [startClient(dir), startClient(dir), startClient(dir)];
  t.after(() => clients.forEach((client) => client.stop()));
  const first = clients[0].send(Array(limit + 1).fill({}));
  assert.deepEqual(first.statuses, [...allowed, 429], JSON.stringify(first));
  const spoofed = {
    "x-forwarded-for": first.address,
    forwarded: `for=${first.address}`,
    "x-real-ip": first.address,
  };
  // A second client naming the exhausted address gets its own fresh budget ...
  const second = clients[1].send(Array(limit + 1).fill(spoofed));
  assert.notEqual(second.address, first.address);
  assert.deepEqual(second.statuses, [...allowed, 429], JSON.stringify(second));
  // ... and a third client cannot spend another address's budget either.
  const third = clients[2].send([
    { "x-forwarded-for": "198.51.100.1", forwarded: "for=198.51.100.1" },
    ...Array(limit - 1).fill({}),
  ]);
  assert.notEqual(third.address, first.address);
  assert.notEqual(third.address, second.address);
  assert.deepEqual(third.statuses, allowed, JSON.stringify(third));
});

test("web is reachable only through the proxy's socket, which requires a PROXY v2 header (#473)", () => {
  // Another container on web's networks finds no TCP listener and no socket.
  const bypass = compose([
    "exec",
    "-T",
    "worker",
    "node",
    "-e",
    `const net = require("node:net");
    const fs = require("node:fs");
    const s = net.connect(3100, "web");
    s.on("connect", () => { console.log("open"); s.destroy(); });
    s.on("error", (e) => console.log(e.code + " " + fs.existsSync("/run/source-taster/edge/web.sock")));`,
  ]);
  assert.equal(must(bypass, "TCP bypass probe").trim(), "ECONNREFUSED false");
  // On the socket itself a request without the header gets no response.
  const headerless = compose([
    "exec",
    "-T",
    "web",
    "node",
    "-e",
    `const s = require("node:net").connect("/run/source-taster/edge/web.sock");
    let got = "";
    s.on("connect", () => s.write("GET /health/ready HTTP/1.1\\r\\nhost: localhost\\r\\nx-forwarded-for: 198.51.100.1\\r\\n\\r\\n"));
    s.on("data", (d) => (got += d));
    s.on("close", () => console.log(got === "" ? "closed" : got));`,
  ]);
  assert.equal(must(headerless, "headerless socket probe").trim(), "closed");
});

// Last: it restarts web and worker without the preview profile.
registerQualifiedStack({
  compose,
  must,
  buildIdentity: () => imageIdentity().build,
  dir: () => dir,
  ca: () => ca,
  site,
});

// SPDX-License-Identifier: AGPL-3.0-or-later
// #463, CI only: a stand-in for the private service at the edge that the
// single-host stack calls (jeffnawroth/source-taster-service#103 replaces it
// with the real service). Like test/support/abuse-service.ts it fakes only that
// HTTP edge: it mints access tokens, answers the internal authority and Quota
// calls with an always-allowing decision, serves an abuse policy whose only
// tight budget is web's own per-origin one (#473), allows every entrance, and
// runs the public sign-in API whose code mail goes over SMTP into the mail
// capture. Nothing here is a real identity, balance or policy. Node built-ins only; it runs from the app
// image, whose openssl issues its self-signed certificate.
import { spawnSync } from "node:child_process";
import { generateKeyPairSync, randomInt, randomUUID, sign } from "node:crypto";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:https";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const issuer = process.env.SERVICE_ISSUER;
const audience = process.env.VERIFICATION_AUDIENCE;
const hostname = new URL(issuer).hostname;
const [smtpHost, smtpPort] = process.env.SMTP_RELAY.split(":");
const published = process.env.STAND_IN_CERTIFICATE;
const activeConfiguration = join(
  dirname(published),
  "active-configuration.json",
);

// Self-signed TLS identity for the service host name. Only the certificate
// leaves the container, through the shared volume web and worker trust.
rmSync(published, { force: true });
const work = mkdtempSync(join(tmpdir(), "stand-in-"));
const openssl = spawnSync(
  "openssl",
  [
    "req",
    "-x509",
    "-newkey",
    "ec",
    "-pkeyopt",
    "ec_paramgen_curve:prime256v1",
    "-nodes",
    "-days",
    "2",
    "-subj",
    `/CN=${hostname}`,
    "-addext",
    `subjectAltName=DNS:${hostname}`,
    "-keyout",
    join(work, "key.pem"),
    "-out",
    join(work, "cert.pem"),
  ],
  { encoding: "utf8" },
);
if (openssl.status !== 0) throw new Error(openssl.stderr);
const tls = {
  key: readFileSync(join(work, "key.pem")),
  cert: readFileSync(join(work, "cert.pem")),
};

const access = generateKeyPairSync("ed25519");
const jwks = {
  keys: [
    {
      ...access.publicKey.export({ format: "jwk" }),
      kid: "access",
      alg: "EdDSA",
      use: "sig",
    },
  ],
};
function accessToken(claims) {
  const iat = Math.floor(Date.now() / 1000);
  const encode = (value) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  const head = encode({ alg: "EdDSA", typ: "at+jwt", kid: "access" });
  const body = encode({
    iat,
    nbf: iat,
    exp: iat + 300,
    iss: issuer,
    aud: audience,
    ...claims,
    jti: randomUUID(),
  });
  const signature = sign(
    null,
    Buffer.from(`${head}.${body}`),
    access.privateKey,
  ).toString("base64url");
  return {
    data: {
      accessToken: `${head}.${body}.${signature}`,
      tokenType: "Bearer",
      expiresAt: new Date((iat + 300) * 1000).toISOString(),
      expiresIn: 300,
    },
    quota: null,
  };
}

const rule = { limit: 10000, windowMs: 60000 };
// The one budget web visibly enforces in the stack test (#473): a few
// entrances per client address and day. The limit stays above the /v1
// requests the test host itself sends through the proxy (#463), so every
// case passes in any order.
const origin = {
  limit: Number(process.env.STAND_IN_ORIGIN_LIMIT),
  windowMs: 86400000,
};
if (!Number.isInteger(origin.limit) || origin.limit < 1)
  throw new Error("STAND_IN_ORIGIN_LIMIT must be a positive integer");
const budgets = {
  principal: { free: rule, pro: rule },
  guest: rule,
  allGuests: rule,
  origin,
};
const policy = {
  version: "stand-in-1",
  cacheMs: 30000,
  public: budgets,
  shared: budgets,
};
function quota() {
  return {
    consumed: 0,
    remaining: 1000,
    granted: 1000,
    reserved: 0,
    warning: "none",
    grants: [
      {
        kind: "guest",
        granted: 1000,
        remaining: 1000,
        expiresAt: new Date(Date.now() + 86400000).toISOString(),
      },
    ],
    features: [],
  };
}

/** Minimal SMTP submission (RFC 5321) to the capture; no auth, no TLS. */
function sendMail(to, subject, text) {
  return new Promise((resolve, reject) => {
    const socket = connect(Number(smtpPort), smtpHost);
    const steps = [
      null,
      `EHLO ${hostname}`,
      `MAIL FROM:<no-reply@${hostname}>`,
      `RCPT TO:<${to}>`,
      "DATA",
      [
        `From: Source Taster <no-reply@${hostname}>`,
        `To: <${to}>`,
        `Subject: ${subject}`,
        "Content-Type: text/plain; charset=utf-8",
        "",
        text,
        ".",
      ].join("\r\n"),
      "QUIT",
    ];
    let buffer = "";
    socket.setEncoding("utf8");
    socket.setTimeout(5000, () => socket.destroy(new Error("SMTP timeout")));
    socket.on("data", (chunk) => {
      buffer += chunk;
      // A reply ends with a line "ddd text"; continuation lines use "ddd-".
      const lines = buffer.split("\r\n");
      buffer = lines.pop();
      for (const line of lines) {
        if (!/^\d{3} /.test(line)) continue;
        if (!/^[23]/.test(line)) {
          socket.destroy(new Error(`SMTP refused: ${line}`));
          return;
        }
        steps.shift();
        if (!steps.length) {
          socket.end();
          return;
        }
        socket.write(`${steps[0]}\r\n`);
      }
    });
    socket.on("error", reject);
    socket.on("close", () =>
      steps.length ? reject(new Error("SMTP closed early")) : resolve(),
    );
  });
}

const guests = new Map();
const challenges = new Map();
const sessions = new Map();
const accounts = new Map();
function cookie(header, name) {
  return header
    ?.split(";")
    .map((part) => part.trim().split("="))
    .find(([key]) => key === name)?.[1];
}
function setCookie(name, value) {
  return `${name}=${value}; Path=/; Secure; HttpOnly; SameSite=Strict`;
}

async function handle(req, res) {
  let raw = "";
  for await (const part of req) raw += part;
  const input = raw ? JSON.parse(raw) : {};
  const reply = (status, value, headers = {}) => {
    res.writeHead(status, { "content-type": "application/json", ...headers });
    res.end(value === undefined ? undefined : JSON.stringify(value));
  };
  const path = req.url;
  if (req.method === "GET" && path === "/.well-known/jwks.json")
    return reply(200, jwks);
  if (req.method !== "POST") return reply(404);
  // Internal edge of verification: always allow, never consume.
  if (
    path === "/internal/guest-authority" ||
    path === "/internal/account-authority"
  )
    return reply(200, { allowed: true, version: 1 });
  // No configuration is active until a test places one (qualified-stack.mjs).
  if (path === "/internal/configuration/active")
    return reply(200, {
      active: existsSync(activeConfiguration)
        ? JSON.parse(readFileSync(activeConfiguration, "utf8"))
        : null,
    });
  if (path === "/internal/quota/snapshot")
    return reply(200, { outcome: "granted", quota: quota() });
  if (path === "/internal/quota/reserve")
    return reply(200, {
      outcome: "reserved",
      free: [],
      reserved: input.slots?.length ?? 0,
      quota: quota(),
    });
  if (path === "/internal/quota/release") return reply(200, { released: 0 });
  if (path === "/internal/quota/settle")
    return reply(200, { outcome: "debited" });
  if (path === "/internal/abuse/policy") return reply(200, policy);
  if (path === "/internal/abuse/entrances")
    return reply(200, {
      allowed: true,
      planId: "free",
      policyVersion: policy.version,
    });
  // Public service API (packages/contract-service).
  if (path === "/v1/guest-tokens") {
    let guest = guests.get(input.guestId);
    if (!guest) {
      guest = {
        sub: randomUUID(),
        ownerId: randomUUID(),
        guestContextId: randomUUID(),
      };
      guests.set(input.guestId, guest);
    }
    return reply(
      200,
      accessToken({
        purpose: "guest-access",
        ...guest,
        guestId: input.guestId,
        client: input.client,
      }),
    );
  }
  if (path === "/v1/sign-in/challenges") {
    const challengeId = randomUUID(),
      secret = randomUUID(),
      code = String(randomInt(0, 1000000)).padStart(6, "0");
    challenges.set(challengeId, { secret, code, email: input.email });
    await sendMail(
      input.email,
      "Your Source Taster sign-in code",
      `Your sign-in code is ${code}. It expires in 5 minutes.`,
    );
    return reply(
      201,
      { data: { challengeId, expiresIn: 300, resendAfter: 60 }, quota: null },
      { "set-cookie": setCookie("st_challenge", secret) },
    );
  }
  if (path === "/v1/sign-in/confirm") {
    const pending = challenges.get(input.challengeId);
    if (
      !pending ||
      pending.secret !== cookie(req.headers.cookie, "st_challenge") ||
      pending.code !== input.code
    )
      return reply(401, { code: "unauthenticated" });
    challenges.delete(input.challengeId);
    let account = accounts.get(pending.email);
    if (!account) {
      account = { accountId: randomUUID(), ownerId: randomUUID() };
      accounts.set(pending.email, account);
    }
    const secret = randomUUID();
    sessions.set(secret, {
      ...account,
      email: pending.email,
      sessionId: randomUUID(),
    });
    return reply(
      200,
      { data: { ...account, email: pending.email }, quota: null },
      { "set-cookie": setCookie("st_session", secret) },
    );
  }
  if (path === "/v1/account-tokens") {
    const session = sessions.get(cookie(req.headers.cookie, "st_session"));
    if (!session) return reply(401, { code: "unauthenticated" });
    return reply(
      200,
      accessToken({
        purpose: "account-access",
        sub: session.accountId,
        ownerId: session.ownerId,
        sessionId: session.sessionId,
      }),
    );
  }
  return reply(404);
}

createServer(tls, (req, res) => {
  handle(req, res).catch((error) => {
    console.error(error);
    if (!res.headersSent) res.writeHead(503);
    res.end();
  });
}).listen(443, () => {
  // Publish the certificate last: its presence is the health signal.
  writeFileSync(`${published}.tmp`, tls.cert, { mode: 0o644 });
  renameSync(`${published}.tmp`, published);
  console.log(JSON.stringify({ code: "service-stand-in-listening", hostname }));
});

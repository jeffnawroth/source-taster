// SPDX-License-Identifier: AGPL-3.0-or-later
// #463: the synthetic Check and the sign-in with captured mail, run against a
// booted single-host stack from outside. The probes only use public HTTP
// surfaces: the TLS proxy, the service's public sign-in API and the mail
// capture's read API. They take every address as an argument, so a later
// probe against the real host (#465, #468) or against the real service
// (jeffnawroth/source-taster-service#103) reuses them unchanged.
//
// In CI the service side is the stand-in in checks.compose.yaml; it mints
// access tokens and sends the sign-in code over SMTP into the capture. That
// proves the capture plumbing and that verification accepts the resulting
// Account session through the proxy, not the private service's own mail.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { request } from "node:https";
import { join } from "node:path";
import { Readable } from "node:stream";
import {
  CheckEvent,
  CheckResponse,
} from "../../../../packages/contract-verification/src/index.ts";
import { readSseFrames } from "../../../../packages/contract-verification/src/transport.ts";
import {
  AccountSessionResponse,
  AccountTokenResponse,
  GuestTokenResponse,
  SignInChallengeResponse,
} from "../../../../packages/contract-service/src/index.ts";

/** The checks override; CI passes it in SOURCE_TASTER_STACK_OVERRIDES. */
export const checksOverride = join(import.meta.dirname, "checks.compose.yaml");
/** Where checks.compose.yaml publishes the stand-in and the capture API (loopback only). */
export const standIn = {
  service: {
    host: "127.0.0.1",
    port: 8443,
    servername: "service.example.invalid",
  },
  capture: "http://127.0.0.1:8025",
};

/**
 * One HTTPS endpoint with a pinned trust root. `stream` returns the body as a
 * web stream for SSE, plus the Node response to abort it; otherwise the body
 * is read to a string.
 */
export function endpoint({ host, port, servername, ca }) {
  return (method, path, { headers = {}, body, stream = false } = {}) =>
    new Promise((resolve, reject) => {
      const payload = body === undefined ? undefined : JSON.stringify(body);
      const req = request(
        {
          host,
          port,
          servername,
          ca,
          method,
          path,
          headers: {
            host: servername,
            ...(payload === undefined
              ? {}
              : {
                  "content-type": "application/json",
                  "content-length": Buffer.byteLength(payload),
                }),
            ...headers,
          },
          timeout: 15000,
        },
        (res) => {
          if (stream) {
            resolve({
              status: res.statusCode,
              headers: res.headers,
              body: Readable.toWeb(res),
              response: res,
            });
            return;
          }
          let text = "";
          res.setEncoding("utf8");
          res.on("data", (chunk) => (text += chunk));
          res.on("end", () =>
            resolve({
              status: res.statusCode,
              headers: res.headers,
              body: text,
            }),
          );
        },
      );
      req.on("timeout", () =>
        req.destroy(new Error(`${method} ${path} timed out`)),
      );
      req.on("error", reject);
      req.end(payload);
    });
}

function json(response, what) {
  assert.ok(
    response.status >= 200 && response.status < 300,
    `${what}: ${response.status} ${response.body}`,
  );
  return JSON.parse(response.body);
}
function firstCookie(response, what) {
  const cookie = [response.headers["set-cookie"] ?? []].flat()[0];
  assert.ok(cookie, `${what} set no cookie`);
  return cookie.split(";")[0];
}

/** A web Guest token from the service's public token endpoint. */
export async function guestToken(service) {
  const response = await service("POST", "/v1/guest-tokens", {
    body: { guestId: randomUUID(), client: "web" },
  });
  return GuestTokenResponse.parse(json(response, "Guest token")).data
    .accessToken;
}

/** The fixed synthetic Reference: a webpage without DOI. */
export const syntheticReference = {
  originalText: "Source Taster synthetic Check. https://example.com/synthetic",
  fields: {
    type: "webpage",
    title: "Source Taster synthetic Check",
    URL: "https://example.com/synthetic",
  },
};

/**
 * Submits the synthetic Check through the proxy, follows its event stream to
 * the end and returns the streamed and the stored outcome of its Reference.
 */
export async function syntheticCheck({ api, token }) {
  const authorization = `Bearer ${token}`;
  const created = await api("POST", "/v1/checks", {
    headers: { authorization },
    body: { references: [syntheticReference] },
  });
  assert.equal(created.status, 201, created.body);
  const check = CheckResponse.parse(JSON.parse(created.body)).data;
  const events = await api("GET", `/v1/checks/${check.id}/events`, {
    headers: { authorization, accept: "text/event-stream" },
    stream: true,
  });
  assert.equal(events.status, 200);
  let streamed;
  // Heartbeats keep the socket busy, so only destroying it ends a stream
  // whose Check never finishes; the read then rejects and the test fails.
  const deadline = setTimeout(
    () =>
      events.response.destroy(
        new Error("The synthetic Check did not end within 60 s"),
      ),
    60000,
  );
  try {
    for await (const frame of readSseFrames(events.body)) {
      const event = CheckEvent.parse(JSON.parse(frame.data));
      if (
        event.type === "reference.updated" &&
        event.reference.outcome.kind === "verdict"
      )
        streamed = event.reference.outcome;
    }
  } finally {
    clearTimeout(deadline);
  }
  const snapshot = CheckResponse.parse(
    json(
      await api("GET", `/v1/checks/${check.id}`, {
        headers: { authorization },
      }),
      "Check snapshot",
    ),
  ).data;
  return { check: snapshot, streamed, stored: snapshot.references[0].outcome };
}

/** Newest captured message to `email`, polled from the Mailpit read API. */
export async function capturedMail(capture, email, timeoutMs = 20000) {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const list = await (
      await fetch(
        `${capture}/api/v1/search?query=${encodeURIComponent(`to:"${email}"`)}`,
        { signal: AbortSignal.timeout(5000) },
      )
    ).json();
    const id = list.messages?.[0]?.ID;
    if (id)
      return await (
        await fetch(`${capture}/api/v1/message/${id}`, {
          signal: AbortSignal.timeout(5000),
        })
      ).json();
    if (Date.now() > until) throw new Error(`No mail to ${email} captured`);
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

/**
 * The public sign-in flow: challenge, the six-digit code from the captured
 * mail, confirmation with the challenge cookie, then an Account access token
 * with the session cookie.
 */
export async function signIn({ service, capture, email }) {
  const challenge = await service("POST", "/v1/sign-in/challenges", {
    body: { email, language: "en" },
  });
  const pending = SignInChallengeResponse.parse(
    json(challenge, "Sign-in challenge"),
  ).data;
  const mail = await capturedMail(capture, email);
  const code = mail.Text.match(/\b[0-9]{6}\b/)?.[0];
  assert.ok(code, `No sign-in code in the captured mail:\n${mail.Text}`);
  const confirmed = await service("POST", "/v1/sign-in/confirm", {
    headers: { cookie: firstCookie(challenge, "Sign-in challenge") },
    body: { challengeId: pending.challengeId, code },
  });
  const session = AccountSessionResponse.parse(
    json(confirmed, "Sign-in confirmation"),
  ).data;
  const token = await service("POST", "/v1/account-tokens", {
    headers: { cookie: firstCookie(confirmed, "Sign-in confirmation") },
    body: {},
  });
  return {
    mail,
    session,
    token: AccountTokenResponse.parse(json(token, "Account token")).data
      .accessToken,
  };
}

/**
 * Registers the #463 cases on the live stack test. They run only when the
 * checks override is part of the stack; the CI step always passes it.
 */
export function registerOperationalChecks({ compose, must, dir, ca, site }) {
  const enabled = (process.env.SOURCE_TASTER_STACK_OVERRIDES ?? "")
    .split(":")
    .some((file) => file.endsWith("single-host/checks.compose.yaml"));
  const skip = !enabled && "needs the checks override (#463)";
  const api = () =>
    endpoint({ host: "127.0.0.1", port: 443, servername: site, ca: ca() });
  let service;
  async function standInService() {
    if (service) return service;
    const file = join(dir(), "service.crt");
    must(
      compose(["cp", "service:/run/stand-in/service.crt", file]),
      "copy the stand-in certificate",
    );
    service = endpoint({ ...standIn.service, ca: await readFile(file) });
    return service;
  }

  test(
    "a synthetic Check through the proxy is picked up by the worker and ends with the expected Verdict",
    { skip, timeout: 120000 },
    async () => {
      const token = await guestToken(await standInService());
      const { check, streamed, stored } = await syntheticCheck({
        api: api(),
        token,
      });
      assert.deepEqual(
        [check.state, check.endReason],
        ["ended", "completed"],
        JSON.stringify(check),
      );
      assert.equal(stored.kind, "verdict", JSON.stringify(stored));
      assert.deepEqual(stored, streamed);
      // Without a DOI and with URL checks disabled, the Verdict needs no
      // Source call: the check stays deterministic in CI.
      assert.equal(stored.verdict, "not-verifiable");
      assert.ok(
        stored.evidence.some(
          (item) =>
            item.source === "url" &&
            item.outcome === "disabled" &&
            item.reason === "operator-disabled",
        ),
        JSON.stringify(stored.evidence),
      );
    },
  );

  test(
    "a sign-in sends its code to the mail capture, and the confirmed session is accepted through the proxy",
    { skip, timeout: 120000 },
    async () => {
      const email = `synthetic-${randomUUID()}@example.invalid`;
      const { mail, session, token } = await signIn({
        service: await standInService(),
        capture: standIn.capture,
        email,
      });
      assert.deepEqual(
        mail.To.map((to) => to.Address),
        [email],
      );
      assert.equal(session.email, email);
      const consent = await api()("GET", "/v1/history/consent", {
        headers: { authorization: `Bearer ${token}` },
      });
      assert.equal(consent.status, 200, consent.body);
      // The Account-only surface refuses a Guest token, so the 200 above came
      // from the Account session and not from any valid token.
      const guest = await api()("GET", "/v1/history/consent", {
        headers: {
          authorization: `Bearer ${await guestToken(await standInService())}`,
        },
      });
      assert.notEqual(guest.status, 200, guest.body);
    },
  );
}

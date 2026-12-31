#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-or-later
// Synthetic Check against a running single-host release: a Guest token from the
// service, then one Check through the real queue and worker, followed over its
// event stream. The activation runs it on the host before the release pointer
// moves, so it has no dependencies. The CI probes with full contract
// validation are in apps/server/test/single-host/operational-checks.mjs.
//
//   node deploy/single-host/operational-probe.mjs <app origin> <service origin>
//
// Exit 1 names only the failed step and its HTTP status or Check state; the
// token and the response bodies are never printed. Exit 3: the app refuses the
// Check because no current Measured configuration is available to it. That is
// normal until the Operator activates the configuration of a new release.
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";

const [app, service] = process.argv.slice(2);

function fail(step, detail) {
  console.error(`operational-probe: ${step}: ${detail}`);
  process.exit(1);
}

// 24 attempts, 5 seconds apart: two minutes.
const retryDelay = Number(process.env.OPERATIONAL_PROBE_RETRY_MS ?? 5000);
let attempts = 24;

function awaitsActivation(body) {
  try {
    return JSON.parse(body).code === "authority-unavailable";
  } catch {
    return false;
  }
}

async function call(step, url, options = {}, timeout = 15_000) {
  try {
    const response = await fetch(url, {
      redirect: "error",
      ...options,
      signal: AbortSignal.timeout(timeout),
    });
    const body = await response.text();
    if (response.ok) return body;
    // A new abuse authority admits nobody for its first 60 seconds.
    if (step === "guest-token" && response.status === 503 && attempts > 0) {
      attempts -= 1;
      await delay(retryDelay);
      return call(step, url, options, timeout);
    }
    if (step === "check" && response.status === 503 && awaitsActivation(body)) {
      console.error("operational-probe: check: no active configuration");
      process.exit(3);
    }
    fail(step, `status ${response.status}`);
  } catch (error) {
    fail(step, error.cause?.code ?? error.name);
  }
}

function data(step, body) {
  try {
    return JSON.parse(body).data;
  } catch {
    fail(step, "invalid JSON");
  }
}

const json = { "content-type": "application/json" };
const accessToken = data(
  "guest-token",
  await call("guest-token", `${service}/v1/guest-tokens`, {
    method: "POST",
    headers: { ...json, origin: app },
    body: JSON.stringify({ guestId: randomUUID(), client: "web" }),
  }),
)?.accessToken;
if (typeof accessToken !== "string") fail("guest-token", "no token");

const authorization = `Bearer ${accessToken}`;
const id = data(
  "check",
  await call("check", `${app}/v1/checks`, {
    method: "POST",
    headers: { ...json, authorization },
    body: JSON.stringify({
      references: [
        {
          originalText:
            "Source Taster synthetic Check. https://example.com/synthetic",
          fields: {
            type: "webpage",
            title: "Source Taster synthetic Check",
            URL: "https://example.com/synthetic",
          },
        },
      ],
    }),
  }),
)?.id;
if (typeof id !== "string") fail("check", "no Check ID");

// The server closes the stream after the final event.
const check = `${app}/v1/checks/${encodeURIComponent(id)}`;
const events = await call(
  "events",
  `${check}/events`,
  { headers: { authorization, accept: "text/event-stream" } },
  150_000,
);
if (!events.includes('"reference.updated"')) fail("events", "no outcome");

const ended = data(
  "result",
  await call("result", check, { headers: { authorization } }),
);
if (ended?.state !== "ended" || ended.endReason !== "completed")
  fail("result", "not completed");
if (ended.references?.[0]?.outcome?.kind !== "verdict")
  fail("result", "no Verdict");

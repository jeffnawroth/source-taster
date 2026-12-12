// SPDX-License-Identifier: AGPL-3.0-or-later
// CI-only stand-in for the two service endpoints the abuse entrance of web
// calls (#473). It answers a fixed policy and allows every combined count, so
// only web's own per-origin budget can refuse a request. It verifies no
// assertion: it exists to make the origin budget observable through the proxy,
// never to model the service. Runs in the app image with node only.
import { readFileSync } from "node:fs";
import { createServer } from "node:https";

const day = 86_400_000;
const roomy = { limit: 1000, windowMs: day };
// Two entrances per origin and window; the third is refused (429).
const budgets = {
  principal: { guest: roomy },
  guest: roomy,
  allGuests: roomy,
  origin: { limit: 2, windowMs: day },
};
const policy = {
  version: "ci-473",
  cacheMs: 30_000,
  public: budgets,
  shared: budgets,
};
const decision = {
  allowed: true,
  policyVersion: policy.version,
  planId: "guest",
};

createServer(
  {
    key: readFileSync("/stub/tls/key.pem"),
    cert: readFileSync("/stub/tls/cert.pem"),
  },
  (request, response) => {
    request.resume();
    request.on("end", () => {
      const body =
        request.method !== "POST"
          ? undefined
          : request.url === "/internal/abuse/policy"
            ? policy
            : request.url === "/internal/abuse/entrances"
              ? decision
              : undefined;
      response.writeHead(body ? 200 : 404, {
        "content-type": "application/json",
      });
      response.end(JSON.stringify(body ?? {}));
    });
  },
).listen(8443);

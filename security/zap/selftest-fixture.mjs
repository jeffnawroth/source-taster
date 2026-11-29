// SPDX-License-Identifier: AGPL-3.0-or-later
// Seeded ZAP self-test target (ADR-0015, #266): a page with no CSP, no
// anti-clickjacking or nosniff header and a cookie without HttpOnly/SameSite,
// which the passive baseline must flag. It runs in its own process because the
// scan driver blocks its event loop while the ZAP container runs.
// Usage: node security/zap/selftest-fixture.mjs <port>
import { createServer } from "node:http";

const port = Number(process.argv[2]);
const page =
  '<!doctype html><title>seeded</title><a href="/assets/seeded.js">asset</a><script src="/assets/seeded.js"></script>';
createServer((request, response) => {
  const home = new URL(request.url ?? "/", "http://fixture").pathname === "/";
  if (home) {
    response.writeHead(200, {
      "content-type": "text/html",
      "set-cookie": "session=fixture-not-a-secret; Path=/",
    });
    response.end(page);
    return;
  }
  response.writeHead(404, { "content-type": "text/plain" });
  response.end("not found");
}).listen(port, "0.0.0.0", () => console.log("fixture ready"));

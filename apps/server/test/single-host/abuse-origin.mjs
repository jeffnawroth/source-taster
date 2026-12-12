// SPDX-License-Identifier: AGPL-3.0-or-later
// #473 helper for stack.test.mjs: throwaway client containers that reach the
// proxy from distinct addresses on the stack's public network. The abuse
// policy they run into comes from the service stand-in (checks.compose.yaml).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";

const clientScript = `
  const https = require("node:https");
  const os = require("node:os");
  const ca = require("node:fs").readFileSync("/ca.crt");
  const address = Object.values(os.networkInterfaces()).flat()
    .find((i) => i.family === "IPv4" && !i.internal).address;
  const one = (headers) => new Promise((resolve, reject) => {
    const req = https.request({ host: "proxy", port: 443, servername: "localhost",
      path: "/v1/origin-probe", ca, agent: false, timeout: 10000,
      headers: { host: "localhost", ...headers } }, (res) => {
      res.resume();
      res.on("end", () => resolve(res.statusCode));
    });
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", reject);
    req.end();
  });
  (async () => {
    const statuses = [];
    for (const headers of JSON.parse(process.env.REQUESTS)) statuses.push(await one(headers));
    process.stdout.write(JSON.stringify({ address, statuses }));
  })().catch((error) => { console.error(error); process.exit(1); });`;

/**
 * Starts a client container on the stack's public network, so the proxy sees
 * it under its own address. The container lives until `stop()`, so Docker
 * cannot hand its address to the next client. `send(requests)` sends the
 * requests in order to the site through the TLS proxy and returns the
 * container address and the statuses.
 */
export function startClient(dir) {
  const run = spawnSync(
    "docker",
    [
      "run",
      "--detach",
      "--rm",
      "--network",
      `${process.env.COMPOSE_PROJECT_NAME ?? "source-taster"}_public`,
      "--read-only",
      "--cap-drop",
      "ALL",
      "-v",
      `${join(dir, "root.crt")}:/ca.crt:ro`,
      process.env.SOURCE_TASTER_APP_IMAGE,
      "node",
      "-e",
      "setInterval(() => {}, 1 << 30)",
    ],
    { encoding: "utf8" },
  );
  assert.equal(run.status, 0, `client failed to start:\n${run.stderr}`);
  const id = run.stdout.trim();
  return {
    send(requests) {
      const result = spawnSync(
        "docker",
        [
          "exec",
          "-e",
          `REQUESTS=${JSON.stringify(requests)}`,
          id,
          "node",
          "-e",
          clientScript,
        ],
        { encoding: "utf8" },
      );
      assert.equal(result.status, 0, `client failed:\n${result.stderr}`);
      return JSON.parse(result.stdout);
    },
    stop() {
      spawnSync("docker", ["rm", "--force", id], { encoding: "utf8" });
    },
  };
}

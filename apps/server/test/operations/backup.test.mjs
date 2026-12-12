// SPDX-License-Identifier: AGPL-3.0-or-later
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
const cli = new URL("../../ops/backup.mjs", import.meta.url);
test("backup CLI refuses absent configuration without exposing credentials", async () => {
  const child = spawn(process.execPath, [cli.pathname, "export"], {
    env: { PATH: process.env.PATH },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  for (const stream of [child.stdout, child.stderr])
    stream.on("data", (b) => (output += b));
  const code = await new Promise((resolve) => child.on("exit", resolve));
  assert.equal(code, 78);
  assert.deepEqual(JSON.parse(output), {
    version: 1,
    complete: false,
    code: "backup-refused",
  });
});

test("a one-shot scheduler run reports the result of its export", () => {
  const scheduler = new URL("../../ops/scheduler.mjs", import.meta.url);
  const result = spawnSync(process.execPath, [scheduler.pathname, "--once"], {
    env: { PATH: process.env.PATH },
    encoding: "utf8",
    timeout: 5000,
  });
  assert.ifError(result.error);
  assert.equal(result.status, 78);
  assert.equal(JSON.parse(result.stderr).code, "backup-refused");
});

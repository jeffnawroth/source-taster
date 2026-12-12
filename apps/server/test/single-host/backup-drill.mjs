// SPDX-License-Identifier: AGPL-3.0-or-later
import assert from "node:assert/strict";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

export async function prepareBackup(dir) {
  const { publicKey, privateKey } = generateKeyPairSync("rsa", {
    modulusLength: 3072,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });
  const backup = join(dir, "backup");
  await mkdir(backup);
  await writeFile(join(backup, "public.pem"), publicKey);
  await writeFile(join(dir, "restore-key.pem"), privateKey);
  await writeFile(
    join(backup, "writer.env"),
    "AWS_ACCESS_KEY_ID=fixture-writer\nAWS_SECRET_ACCESS_KEY=fixture-writer-password\n",
    { mode: 0o600 },
  );
  await writeFile(
    join(backup, "config.json"),
    JSON.stringify({
      program: "verification",
      hostingTarget: "single-host",
      endpoint: "http://backup-storage:9000",
      bucket: "verification-ci",
      publicKey: "/run/source-taster/backup/public.pem",
      retentionHours: 312,
    }),
  );
}

export async function checkBackupRestore(dir, run) {
  const sql = (owner, database, input) =>
    run(
      [
        "exec",
        "-T",
        "postgres",
        "psql",
        "-XAtq",
        "-v",
        "ON_ERROR_STOP=1",
        "-U",
        owner,
        "-d",
        database,
      ],
      { input },
    ).trim();
  sql(
    "source_taster",
    "source_taster",
    `CREATE TABLE verification.ops_ci_retained (value text);
     INSERT INTO verification.ops_ci_retained VALUES ('stack-backup-fixture');
     INSERT INTO verification.transient_keys VALUES (1000000, decode(repeat('00', 32), 'hex'));`,
  );
  assert.match(
    run(["exec", "-T", "backup", "pg_dump", "--version"]),
    /PostgreSQL\) 18\./,
  );
  const exported = run([
    "run",
    "--rm",
    "--no-deps",
    "-T",
    "backup",
    "node",
    "apps/server/ops/scheduler.mjs",
    "--once",
  ]);
  const receipt = JSON.parse(exported);
  assert.equal(receipt.complete, true);
  assert.ok(receipt.version && receipt.manifestVersion);
  assert.equal(
    sql(
      "source_taster",
      "source_taster",
      "SELECT count(*) FROM verification.transient_keys WHERE day = 1000000;",
    ),
    "1",
  );
  await writeFile(join(dir, "receipt.json"), exported);

  const target = `st_restore_${randomBytes(12).toString("hex")}`;
  const password = randomBytes(24).toString("hex");
  sql(
    "postgres",
    "postgres",
    `CREATE ROLE ${target} LOGIN PASSWORD '${password}';
     CREATE DATABASE ${target} OWNER ${target};
     REVOKE CONNECT ON DATABASE ${target} FROM PUBLIC;`,
  );
  const restore = JSON.parse(
    run([
      "run",
      "--rm",
      "--no-deps",
      "-T",
      "-v",
      `${join(dir, "restore-key.pem")}:/run/restore-key.pem:ro`,
      "-v",
      `${join(dir, "receipt.json")}:/run/receipt.json:ro`,
      "-e",
      "OPS_PRIVATE_KEY=/run/restore-key.pem",
      "-e",
      "OPS_BACKUP_RECEIPT=/run/receipt.json",
      "-e",
      `OPS_RESTORE_TARGET_URL=postgres://${target}:${password}@postgres:5432/${target}`,
      "-e",
      `OPS_DRILL_DISRUPTION_AT=${new Date().toISOString()}`,
      "backup",
      "node",
      "apps/server/ops/backup.mjs",
      "restore-isolated",
    ]),
  );
  assert.equal(restore.complete, true);
  assert.equal(restore.traffic, "blocked");
  assert.equal(restore.cloudQualified, false);
  assert.equal(restore.rpoTargetMs, 6 * 3600000);
  assert.equal(restore.timingWithinTargets, true);
  assert.equal(
    sql(
      target,
      target,
      `SELECT value FROM verification.ops_ci_retained;
       SELECT count(*) FROM verification.transient_keys;
       SELECT blocked FROM public.ops_recovery_fence;`,
    ),
    "stack-backup-fixture\n0\nt",
  );
}

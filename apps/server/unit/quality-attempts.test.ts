// SPDX-License-Identifier: AGPL-3.0-or-later
// ADR-0006 attempt rule bound to the verdict digest (#514): an unrelated
// commit neither resets the attempt count nor hides a target miss.
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { attemptId, nextAttempt } from "../scripts/quality/attempts.ts";
import { verdictDigest } from "../src/quality/verdict-digest.ts";
import { gitRepository } from "./support/git-repository.ts";

const core = "packages/core/src/index.ts";
const messages = "packages/i18n/src/messages.ts";
const repository = gitRepository({ [core]: "1", [messages]: "1" });
let directory: string;
before(async () => {
  directory = await mkdtemp(join(tmpdir(), "st-514-attempts-"));
});
after(async () => {
  repository.remove();
  await rm(directory, { recursive: true, force: true });
});

/** What the runner logs when it measures the repository as it stands. */
const identity = (dirty = false) => ({
  testSetVersion: "synthetic-rts-1",
  codeVersion: { sha: repository.git("rev-parse", "HEAD"), dirty },
  verdictDigest: verdictDigest(repository.root),
  enabledSources: ["openalex"],
});
const invalid = { valid: false, replayMisses: 0, targets: [] };
const missed = { valid: true, replayMisses: 0, targets: [{ met: false }] };
const write = (name: string, run: unknown) =>
  writeFile(join(directory, name), JSON.stringify({ runs: [run] }));

test("only a commit to the deciding code starts a new attempt count", async () => {
  const id = attemptId(identity());
  assert.equal(await nextAttempt(directory, id), `${id}.json`);
  await write(`${id}.json`, invalid);

  repository.commit({ [messages]: "2" });
  const translated = attemptId(identity());
  assert.equal(translated, id);
  assert.equal(
    await nextAttempt(directory, translated),
    `${id}.attempt-2.json`,
  );

  await write(`${id}.attempt-2.json`, missed);
  repository.commit({ [messages]: "3" });
  await assert.rejects(
    nextAttempt(directory, attemptId(identity())),
    /missed a target in a valid run/,
  );

  await write(`${id}.attempt-2.json`, invalid);
  await write(`${id}.attempt-3.json`, invalid);
  repository.commit({ [messages]: "4" });
  await assert.rejects(
    nextAttempt(directory, attemptId(identity())),
    /already has three attempts/,
  );

  repository.commit({ [core]: "2" });
  const changed = attemptId(identity());
  assert.notEqual(changed, id);
  assert.equal(await nextAttempt(directory, changed), `${changed}.json`);
});

test("a dirty measurement never takes the attempt of the clean one", () => {
  assert.notEqual(attemptId(identity(true)), attemptId(identity(false)));
});

test("another configuration has its own attempts", () => {
  assert.notEqual(
    attemptId({ ...identity(), enabledSources: [] }),
    attemptId(identity()),
  );
});

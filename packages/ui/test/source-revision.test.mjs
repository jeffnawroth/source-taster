// SPDX-License-Identifier: AGPL-3.0-or-later
// #270: the source link of a build names one commit, never a branch.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gitHead, sourceRevision } from "../source-revision.ts";
import { assertSourceRevision, sourceTreeUrl } from "../src/source-offer.ts";

const sha = "0123456789abcdef0123456789abcdef01234567";

test("a full commit SHA is the only accepted revision", () => {
  assert.equal(assertSourceRevision(sha), sha);
  assert.equal(
    sourceTreeUrl(sha),
    `https://github.com/jeffnawroth/source-taster/tree/${sha}`,
  );
  for (const moving of [
    "main",
    "HEAD",
    "master",
    "release",
    "v1.0.0",
    "refs/heads/main",
    sha.slice(0, 7),
    sha.toUpperCase(),
    `${sha}0`,
    ` ${sha}`,
    "",
  ])
    assert.throws(() => sourceTreeUrl(moving), /full 40-character/, moving);
});

test("the variable wins over the checkout and is checked", () => {
  assert.equal(sourceRevision({ SOURCE_TASTER_SOURCE_REVISION: sha }), sha);
  assert.throws(
    () => sourceRevision({ SOURCE_TASTER_SOURCE_REVISION: "main" }),
    /full 40-character/,
  );
});

test("a checkout falls back to its HEAD commit", () => {
  const head = gitHead(import.meta.dirname);
  assert.match(head ?? "", /^[0-9a-f]{40}$/);
  assert.equal(sourceRevision({}, import.meta.dirname), head);
});

test("no variable and no checkout fails instead of naming a branch", () => {
  const bare = mkdtempSync(join(tmpdir(), "st270-nogit-"));
  try {
    assert.throws(
      () => sourceRevision({}, bare),
      /No source revision: set SOURCE_TASTER_SOURCE_REVISION/,
    );
  } finally {
    rmSync(bare, { recursive: true, force: true });
  }
});

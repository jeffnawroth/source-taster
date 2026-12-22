// SPDX-License-Identifier: AGPL-3.0-or-later
// #514: a measurement is bound to the code that decides Verdicts. Synthetic
// repositories only.
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { verdictDigest } from "../src/quality/verdict-digest.ts";
import { gitRepository } from "./support/git-repository.ts";

let repository: ReturnType<typeof gitRepository>;
beforeEach(() => {
  repository = gitRepository({
    "apps/server/src/config.ts": "config",
    "apps/server/src/quality/release.ts": "release",
    "apps/server/src/quality/targets.ts": "targets",
    "apps/server/src/load/analysis.ts": "analysis",
    "apps/server/ops/route-rights.mjs": "rights",
    "apps/server/ops/deployment.mjs": "deployment",
    "apps/server/prisma/schema.prisma": "schema",
    "apps/server/test/some.test.ts": "test",
    "packages/core/src/index.ts": "core",
    "packages/core/src/data/NOTICE.md": "notice",
    "packages/core/test/index.test.ts": "test",
    "packages/i18n/messages/de.json": "{}",
    "pnpm-lock.yaml": "lock",
    ".nvmrc": "24.14.0",
  });
});
afterEach(() => repository.remove());

const changes = (path: string, content = "changed") => {
  const before = verdictDigest(repository.root);
  repository.commit({ [path]: content });
  return verdictDigest(repository.root) !== before;
};

test("the digest is a sha256 that repeats for the same commit", () => {
  assert.match(verdictDigest(repository.root), /^sha256:[a-f0-9]{64}$/);
  assert.equal(verdictDigest(repository.root), verdictDigest(repository.root));
});

test("a commit outside the deciding code keeps the digest", () => {
  for (const path of [
    "packages/i18n/messages/de.json",
    "apps/server/test/some.test.ts",
    "apps/server/ops/deployment.mjs",
    "apps/server/src/quality/release.ts",
    "apps/server/src/load/analysis.ts",
    "packages/core/test/index.test.ts",
    "packages/core/src/data/NOTICE.md",
    "docs/some.md",
  ])
    assert.equal(changes(path), false, path);
});

test("a commit to the deciding code changes the digest", () => {
  for (const path of [
    "packages/core/src/index.ts",
    "packages/core/src/data/new-ümlaut.json",
    "apps/server/src/config.ts",
    "apps/server/src/quality/targets.ts",
    "apps/server/src/quality/new-module.ts",
    "apps/server/ops/route-rights.mjs",
    "apps/server/prisma/migrations/1/migration.sql",
    "pnpm-lock.yaml",
    ".nvmrc",
  ])
    assert.equal(changes(path), true, path);
});

test("renaming a deciding file changes the digest", () => {
  const before = verdictDigest(repository.root);
  repository.git("mv", "packages/core/src/index.ts", "packages/core/src/b.ts");
  repository.commit({});
  assert.notEqual(verdictDigest(repository.root), before);
});

test("the digest does not depend on local git path quoting", () => {
  repository.commit({ "packages/core/src/ümlaut.ts": "x" });
  repository.git("config", "core.quotePath", "true");
  const quoted = verdictDigest(repository.root);
  repository.git("config", "core.quotePath", "false");
  assert.equal(verdictDigest(repository.root), quoted);
});

test("a repository without any deciding code has no digest", () => {
  const empty = gitRepository({ "README.md": "nothing" });
  try {
    assert.throws(() => verdictDigest(empty.root), /no code that decides/);
  } finally {
    empty.remove();
  }
});

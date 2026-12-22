// SPDX-License-Identifier: AGPL-3.0-or-later
// The code identity a program states about itself (#515): git in a checkout,
// the file written by the image build elsewhere, and nothing in between.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";

const commit = "a".repeat(40);
const verdictDigest = `sha256:${"b".repeat(64)}`;
const identity = {
  format: "source-taster-build/1",
  commit,
  verdictDigest,
};

/** A tree that holds the module where the repository and the image hold it. */
function tree(t: TestContext, parent?: string) {
  const root = realpathSync(
    mkdtempSync(join(parent ?? tmpdir(), "code-version-")),
  );
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const quality = join(root, "apps/server/src/quality");
  mkdirSync(quality, { recursive: true });
  cpSync(
    new URL("../src/quality/code-version.ts", import.meta.url),
    join(quality, "code-version.ts"),
  );
  return {
    root,
    git: (...args: string[]) =>
      execFileSync(
        "git",
        ["-c", "user.name=Test", "-c", "user.email=test@invalid", ...args],
        { cwd: root, encoding: "utf8", stdio: "pipe" },
      ).trim(),
    commit() {
      this.git("init", "--quiet");
      this.git("add", "--all");
      this.git("commit", "--quiet", "--message", "state");
      return this.git("rev-parse", "HEAD");
    },
    identity: (value: unknown) =>
      writeFileSync(join(root, "build-identity.json"), JSON.stringify(value)),
    run: (env: NodeJS.ProcessEnv = process.env) =>
      JSON.parse(
        execFileSync(
          process.execPath,
          [
            "--input-type=module",
            "--eval",
            `const m = await import(${JSON.stringify(join(quality, "code-version.ts"))});
             console.log(JSON.stringify({ code: m.codeVersion(), build: m.buildIdentity() }));`,
          ],
          { env, encoding: "utf8", stdio: "pipe" },
        ),
      ) as unknown,
  };
}

void test("an image states the identity its build wrote, without git", (t) => {
  const image = tree(t);
  image.identity(identity);
  assert.deepEqual(image.run({ PATH: "/nonexistent" }), {
    code: { sha: commit, dirty: false },
    build: { commit, verdictDigest },
  });
});

void test("a checkout states its git commit and ignores a stale identity file", (t) => {
  const checkout = tree(t);
  checkout.identity(identity);
  const sha = checkout.commit();
  assert.deepEqual(checkout.run(), {
    code: { sha, dirty: false },
    build: null,
  });
  checkout.identity({ ...identity, commit: "c".repeat(40) });
  assert.deepEqual(checkout.run(), { code: { sha, dirty: true }, build: null });
});

void test("a checkout whose git fails has no identity, even with a file", (t) => {
  const checkout = tree(t);
  checkout.identity(identity);
  checkout.commit();
  assert.throws(() => checkout.run({ PATH: "/nonexistent" }));
});

void test("a tree with neither git nor an identity file has no identity", (t) => {
  assert.throws(() => tree(t).run(), /no build identity/);
});

void test("a surrounding repository never lends its commit", (t) => {
  const outer = tree(t);
  outer.commit();
  assert.throws(() => tree(t, outer.root).run(), /no build identity/);
  const broken = tree(t, outer.root);
  mkdirSync(join(broken.root, ".git"));
  broken.identity(identity);
  assert.throws(() => broken.run());
});

void test("a malformed identity file is refused", (t) => {
  const image = tree(t);
  for (const value of [
    {},
    { ...identity, format: "source-taster-build/2" },
    { ...identity, commit: "main" },
    { ...identity, verdictDigest: null },
    { ...identity, extra: true },
  ]) {
    image.identity(value);
    assert.throws(() => image.run(), /build identity/);
  }
});

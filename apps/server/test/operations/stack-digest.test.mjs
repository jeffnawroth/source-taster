// SPDX-License-Identifier: AGPL-3.0-or-later
// #462: the stack digest a release packet pins (#461) and the host recomputes
// (#465). Definition: docs/implementation/462-single-host-stack.md.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = join(import.meta.dirname, "..", "..", "..", "..");
const stackDir = join(root, "deploy", "single-host");
const script = join(stackDir, "stack-digest.mjs");
const app = `sha256:${"a".repeat(64)}`;
const extractor = `sha256:${"b".repeat(64)}`;

function digest(args, env = {}) {
  return spawnSync(process.execPath, [script, ...args], {
    encoding: "utf8",
    env: { PATH: process.env.PATH, ...env },
  });
}
async function withCopy(run) {
  const dir = await mkdtemp(join(tmpdir(), "st462-stack-"));
  try {
    await cp(stackDir, dir, { recursive: true });
    return await run(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test("prints sha256 over the documented manifest, equal to the coreutils recipe", () => {
  const result = digest(["--app", app, "--extractor", extractor]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^sha256:[a-f0-9]{64}\n$/);
  // The shell recipe from the docs, run independently of the script.
  const recipe = spawnSync(
    "sh",
    [
      "-c",
      `cd "$1" && {
        echo source-taster-stack/1
        for f in Caddyfile compose.yaml extractor-seccomp.json; do
          echo "file $f $(shasum -a 256 "$f" | cut -d' ' -f1)"
        done
        echo "image app $2"
        echo "image extractor $3"
      } | shasum -a 256 | sed 's/^\\([0-9a-f]*\\).*/sha256:\\1/'`,
      "recipe",
      stackDir,
      app,
      extractor,
    ],
    { encoding: "utf8" },
  );
  assert.equal(recipe.status, 0, recipe.stderr);
  assert.equal(result.stdout, recipe.stdout);
});

test("reads the image IDs from the stack environment when no arguments are given", () => {
  assert.equal(
    digest([], {
      SOURCE_TASTER_APP_IMAGE: app,
      SOURCE_TASTER_DOCUMENT_IMAGE: extractor,
    }).stdout,
    digest(["--app", app, "--extractor", extractor]).stdout,
  );
});

test("changes when a stack file or an image changes", async () => {
  const base = digest(["--app", app, "--extractor", extractor]).stdout;
  assert.notEqual(
    digest(["--app", app, "--extractor", `sha256:${"c".repeat(64)}`]).stdout,
    base,
  );
  await withCopy(async (dir) => {
    const same = digest(["--dir", dir, "--app", app, "--extractor", extractor]);
    assert.equal(same.stdout, base);
    await writeFile(
      join(dir, "Caddyfile"),
      (await readFile(join(dir, "Caddyfile"), "utf8")) + "# changed\n",
    );
    assert.notEqual(
      digest(["--dir", dir, "--app", app, "--extractor", extractor]).stdout,
      base,
    );
  });
});

test("refuses a mutable image reference", () => {
  for (const [flag, value] of [
    ["--app", "source-taster:latest"],
    ["--extractor", "sha256:abc"],
  ]) {
    const args = { "--app": app, "--extractor": extractor, [flag]: value };
    const result = digest(Object.entries(args).flat());
    assert.equal(result.status, 64, `${flag} ${value}`);
    assert.equal(result.stdout, "");
  }
  assert.equal(digest([]).status, 64);
});

test("refuses a stack that builds on the host or runs an unpinned image", async () => {
  for (const edit of [
    (text) =>
      text.replace(
        "image: caddy:2.11.9-alpine@sha256:",
        "build: .\n    image: caddy:2.11.9-alpine@sha256:",
      ),
    (text) => text.replace(/image: postgres:18[^\n]+/, "image: postgres:18"),
  ])
    await withCopy(async (dir) => {
      const file = join(dir, "compose.yaml");
      await writeFile(file, edit(await readFile(file, "utf8")));
      const result = digest([
        "--dir",
        dir,
        "--app",
        app,
        "--extractor",
        extractor,
      ]);
      assert.equal(result.status, 65, result.stderr);
      assert.equal(result.stdout, "");
    });
});

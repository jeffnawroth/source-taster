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

const service = `sha256:${"d".repeat(64)}`;
async function withOverlay(run) {
  const dir = await mkdtemp(join(tmpdir(), "st-overlay-"));
  try {
    await writeFile(join(dir, "Caddyfile"), "service.example.org {\n}\n");
    await writeFile(
      join(dir, "compose.yaml"),
      "services:\n  service-web:\n    image: ${SOURCE_TASTER_SERVICE_IMAGE:?}\n",
    );
    return await run(dir, (stack = app, image = service) =>
      digest(["--stack", stack, "--service", image, "--service-dir", dir]),
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test("the combined digest covers the signed stack, both overlay files and the service image", async () => {
  await withOverlay(async (dir, combined) => {
    const base = combined();
    assert.equal(base.status, 0, base.stderr);
    const recipe = spawnSync(
      "sh",
      [
        "-c",
        `cd "$1" && {
          echo source-taster-service-stack/1
          echo "stack $2"
          for f in Caddyfile compose.yaml; do
            echo "file $f $(shasum -a 256 "$f" | cut -d' ' -f1)"
          done
          echo "image service $3"
        } | shasum -a 256 | sed 's/^\\([0-9a-f]*\\).*/sha256:\\1/'`,
        "recipe",
        dir,
        app,
        service,
      ],
      { encoding: "utf8" },
    );
    assert.equal(base.stdout, recipe.stdout);
    assert.notEqual(combined(extractor).stdout, base.stdout);
    assert.notEqual(combined(app, extractor).stdout, base.stdout);
    for (const file of ["Caddyfile", "compose.yaml"]) {
      const original = await readFile(join(dir, file), "utf8");
      await writeFile(join(dir, file), original + "# changed\n");
      assert.notEqual(combined().stdout, base.stdout, file);
      await writeFile(join(dir, file), original);
    }
  });
});

test("the combined digest refuses mutable references and an overlay that builds or runs other images", async () => {
  await withOverlay(async (dir, combined) => {
    assert.equal(combined("latest").status, 64);
    assert.equal(combined(app, "service:latest").status, 64);
    assert.equal(digest(["--stack", app, "--service", service]).status, 64);
    for (const line of [
      "build: .",
      "image: postgres:18",
      "image: ${SOURCE_TASTER_APP_IMAGE:?}",
    ]) {
      await writeFile(
        join(dir, "compose.yaml"),
        `services:\n  service-web:\n    ${line}\n`,
      );
      const refused = combined();
      assert.equal(refused.status, 65, line);
      assert.equal(refused.stdout, "");
    }
  });
});

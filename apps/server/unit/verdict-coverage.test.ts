// SPDX-License-Identifier: AGPL-3.0-or-later
// #514 guard: whatever the deciding code imports must be covered by the
// verdict digest or excluded from it by name.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, posix } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  decidesVerdicts,
  verdictPaths,
} from "../src/quality/verdict-digest.ts";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const tracked = execFileSync("git", ["ls-files", "-z"], {
  cwd: root,
  encoding: "utf8",
  maxBuffer: 256 * 1024 * 1024,
})
  .split("\0")
  .filter((path) => path && existsSync(join(root, path)));
const packages = new Map(
  tracked
    .filter((path) => /^(?:apps|packages)\/[^/]+\/package\.json$/.test(path))
    .map((path) => [
      (JSON.parse(readFileSync(join(root, path), "utf8")) as { name: string })
        .name,
      `${posix.dirname(path)}/`,
    ]),
);

/** Static, side-effect and dynamic imports, re-exports and require calls. */
function specifiers(source: string) {
  return [
    ...source.matchAll(
      /(?:\bfrom|\bimport|\b(?:import|require)\s*\()\s*["'`]([^"'`\n]+)["'`]/g,
    ),
  ].map((match) => match[1]!);
}

/** Imports of a file outside its own package that the digest does not know. */
function unknownImports(path: string, source: string) {
  const own = `${path.split("/").slice(0, 2).join("/")}/`;
  return specifiers(source).filter((specifier) => {
    let target: string | undefined;
    if (specifier.startsWith("."))
      target = posix.join(posix.dirname(path), specifier);
    else {
      const name = specifier.split("/").slice(0, 2).join("/");
      if (!name.startsWith("@source-taster/")) return false;
      target = packages.get(name);
      if (!target) return true;
    }
    // Inside a covered directory every file is covered or excluded by name.
    if (target.startsWith("apps/server/src/")) return false;
    if (own !== "apps/server/" && target.startsWith(own)) return false;
    const known = [
      ...verdictPaths.covered,
      ...verdictPaths.excluded.map((entry) => entry.path),
    ];
    return !known.some((entry) =>
      entry.endsWith("/") ? target.startsWith(entry) : target === entry,
    );
  });
}

test("everything the server source and the covered packages import is covered or excluded by name", () => {
  const files = tracked.filter(
    (path) =>
      /\.(?:ts|mjs|js)$/.test(path) &&
      (path.startsWith("apps/server/src/") || decidesVerdicts(path)),
  );
  assert.ok(files.length > 100);
  assert.deepEqual(
    files.flatMap((path) =>
      unknownImports(path, readFileSync(join(root, path), "utf8")).map(
        (specifier) => `${path} imports ${specifier}`,
      ),
    ),
    [],
  );
});

test("the guard reports an unknown workspace package or ops module in every import form", () => {
  const path = "apps/server/src/checks/some.ts";
  for (const source of [
    'import { a } from "@source-taster/ui/check-workspace";',
    'import {\n  a,\n} from "@source-taster/ui";',
    'import "@source-taster/ui";',
    'export * from "@source-taster/not-a-package";',
    'await import("@source-taster/ui");',
    'import { a } from "../../ops/deployment.mjs";',
    'const a = require("../../ops/deployment.mjs");',
    'import { a } from "../../scripts/quality/runner.ts";',
  ])
    assert.equal(unknownImports(path, source).length, 1, source);
  for (const source of [
    'import { a } from "@source-taster/core";',
    'import { a } from "@source-taster/i18n";',
    'import { a } from "../../ops/route-rights.mjs";',
    'import { a } from "./other.ts";',
    'import { z } from "zod";',
    'const name = "@source-taster/ui/check-workspace";',
  ])
    assert.deepEqual(unknownImports(path, source), [], source);
});

test("every listed path exists, so the list cannot go stale", () => {
  const planned = "apps/server/src/quality/qualification-record.ts";
  const listed = [
    ...verdictPaths.covered,
    ...verdictPaths.excluded.map((entry) => entry.path),
  ].filter((entry) => entry !== planned);
  assert.deepEqual(
    listed.filter(
      (entry) =>
        !tracked.some((path) =>
          entry.endsWith("/") ? path.startsWith(entry) : path === entry,
        ) && !existsSync(join(root, entry)),
    ),
    [],
  );
});

test("every exclusion names its reason", () => {
  for (const { reason } of [
    ...verdictPaths.excluded,
    ...verdictPaths.excludedInside,
  ])
    assert.ok(reason.length > 0);
});

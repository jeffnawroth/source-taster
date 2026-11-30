// SPDX-License-Identifier: AGPL-3.0-or-later
// #271: both extension targets ship a notice for exactly the third-party
// packages in their module graph, the background script included.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  assertNoticesMatchGraph,
  buildAndProbe,
} from "../../packages/ui/test/bundle-graph.ts";

for (const target of ["chromium", "firefox"] as const)
  await test(`the ${target} build notices every bundled third-party package`, async () => {
    const built = await buildAndProbe(
      fileURLToPath(new URL(".", import.meta.url)),
      target,
    );
    try {
      assert.equal(built.index.product, "Source Taster browser extension");
      assertNoticesMatchGraph(built);
      assert.ok(built.graph.includes("react@19.3.1"));
      // The draft brand notice is listed beside the generated file.
      assert.match(built.text, /\n {2}notices\/brand\/NOTICE\.md\n/);
    } finally {
      await built.remove();
    }
  });

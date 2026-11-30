// SPDX-License-Identifier: AGPL-3.0-or-later
// #271: the production web build ships a notice for exactly the third-party
// packages in its module graph, at the stable path the source page links.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  assertNoticesMatchGraph,
  buildAndProbe,
} from "../../../packages/ui/test/bundle-graph.ts";

await test("the web build notices every bundled third-party package", async () => {
  const built = await buildAndProbe(
    fileURLToPath(new URL("..", import.meta.url)),
  );
  try {
    assert.equal(built.index.product, "Source Taster web app");
    assert.equal(built.index.notices, "notices/THIRD-PARTY-NOTICES.txt");
    assertNoticesMatchGraph(built);
    assert.ok(built.graph.includes("react@19.3.1"));
  } finally {
    await built.remove();
  }
});

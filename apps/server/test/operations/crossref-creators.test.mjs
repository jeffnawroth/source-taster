// SPDX-License-Identifier: AGPL-3.0-or-later
import { test } from "node:test";
import assert from "node:assert/strict";
import { createDoiAdapters } from "../../src/sources/doi.ts";

const adapters = createDoiAdapters({
  budget: {
    acquire: async () => {
      throw new Error("Projection must not perform I/O");
    },
    defer: async () => {},
  },
});
test("Crossref preserves edited-book editors and type without book-route options", () => {
  const raw = {
    DOI: "10.5555/synthetic-editors",
    type: "edited-book",
    title: ["Synthetic book"],
    editor: [{ family: "Alpha", given: "A" }, { name: "Synthetic board" }],
  };
  const result = adapters.project(raw, "combined", new Date(0).toISOString());
  assert.equal(result.csl.type, "book");
  assert.equal(result.csl.author, undefined);
  assert.deepEqual(result.csl.editor, [
    { family: "Alpha", given: "A" },
    { literal: "Synthetic board" },
  ]);
  assert.deepEqual(result.raw, raw);
});
test("Crossref does not relabel chapter editors as chapter authors", () => {
  const result = adapters.project(
    {
      DOI: "10.5555/synthetic-chapter",
      type: "book-chapter",
      editor: [{ family: "Alpha" }],
    },
    "combined",
    new Date(0).toISOString(),
  );
  assert.equal(result.csl.author, undefined);
  assert.equal(result.csl.type, undefined);
  assert.equal(result.csl.editor[0].family, "Alpha");
});

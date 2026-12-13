// SPDX-License-Identifier: AGPL-3.0-or-later
// PDF upload is withdrawn at launch (#429), so no product route reaches
// extractPdf. The measurement tooling (scripts/q03-gate.ts) still does; these
// cases keep the extractor's own behaviour covered. Synthetic PDFs only.
import assert from "node:assert/strict";
import { test } from "node:test";
import { extractPdf } from "../src/documents/pdf.ts";
import { Rejected } from "../src/documents/rejected.ts";
import { pdf } from "../test/support/documents.ts";

const line = "Doe, J. (2020). Signal maps. Journal of Testing, 12(3), 45-67.";

test("extracts a text PDF and identifies pages without text", async () => {
  assert.deepEqual(await extractPdf(pdf([[line], []]), 2000), {
    text: line,
    partialNoText: true,
  });
});

for (const [name, bytes, pages, failure] of [
  ["a PDF over the page limit", () => pdf([[], [], [line]]), 2, "page-limit"],
  ["an image-only PDF", () => pdf([[]]), 2000, "no-text"],
  [
    "an encrypted PDF",
    () => pdf([["Hidden"]], { encrypted: true }),
    2000,
    "encrypted",
  ],
  [
    "a broken PDF",
    () => new TextEncoder().encode("%PDF-1.4\nbroken"),
    2000,
    "unreadable",
  ],
] as const)
  test(`rejects ${name} with a distinct failure`, async () => {
    await assert.rejects(
      extractPdf(bytes(), pages),
      (error: unknown) =>
        error instanceof Rejected && error.failure === failure,
    );
  });

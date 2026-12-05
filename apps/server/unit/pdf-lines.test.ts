// SPDX-License-Identifier: AGPL-3.0-or-later
// Invented geometry only (#383): A4-like page of 842 units, 14-unit line step.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  joinPages,
  pageLines,
  type PdfRun,
} from "../src/documents/pdf-lines.ts";

const run = (str: string, x: number, y: number): PdfRun => ({ str, x, y });
const lines = (rows: Array<[string, number, number]>) =>
  pageLines(
    rows.map(([s, x, y]) => run(s, x, y)),
    842,
  );

test("lines at the same height are joined, lower ones start a new line", () => {
  const { body } = lines([
    ["Hello ", 45, 700],
    ["world", 90, 700],
    ["Next line", 45, 686],
  ]);
  assert.equal(body, "Hello world\nNext line");
});

test("a gap wider than the usual line step becomes a blank line", () => {
  const { body } = lines([
    ["First entry line one", 45, 700],
    ["first entry line two", 45, 686],
    ["Second entry", 45, 664],
    ["second entry tail", 45, 650],
    ["Third entry", 45, 628],
  ]);
  assert.equal(
    body,
    "First entry line one\nfirst entry line two\n\nSecond entry\nsecond entry tail\n\nThird entry",
  );
});

test("a line set in from its column edge keeps a leading indent", () => {
  const { body } = lines([
    ["Entry first line", 45, 700],
    ["wrapped tail", 63, 686],
    ["Next entry", 45, 664],
  ]);
  assert.equal(body, "Entry first line\n  wrapped tail\n\nNext entry");
});

test("each column is measured against its own left edge", () => {
  const { body } = lines([
    ["Left one", 45, 700],
    ["Left two", 45, 686],
    ["Right one", 320, 700],
    ["Right two", 320, 686],
  ]);
  assert.equal(body, "Left one\nLeft two\nRight one\nRight two");
});

test("a column break is not a paragraph gap", () => {
  const { body } = lines([
    ["Left last line", 45, 80],
    ["Right first line", 320, 780],
    ["Right second line", 320, 766],
  ]);
  assert.equal(body, "Left last line\nRight first line\nRight second line");
});

test("a bare page number on the page edge is dropped", () => {
  const { body, furniture } = lines([
    ["12", 295, 27],
    ["Body line", 45, 700],
    ["Body line two", 45, 686],
  ]);
  assert.equal(body, "Body line\nBody line two");
  assert.deepEqual(furniture, []);
});

test("other edge lines are returned as furniture instead of body", () => {
  const { body, furniture } = lines([
    ["2", 295, 27],
    ["2 Footnote text near the bottom", 45, 40],
    ["Body line", 45, 700],
  ]);
  assert.equal(body, "Body line");
  assert.deepEqual(furniture, ["2 Footnote text near the bottom"]);
});

test("a page that consists only of edge text keeps it as the body", () => {
  const { body } = lines([["Only line", 45, 20]]);
  assert.equal(body, "Only line");
});

test("an end-of-line mark ends the line even without a height change", () => {
  const { body } = pageLines(
    [
      { str: "One", x: 45, y: 700, hasEOL: true },
      { str: "Two", x: 45, y: 700 },
    ],
    842,
  );
  assert.equal(body, "One\nTwo");
});

test("a page that ends mid-sentence continues on the next page without a blank line", () => {
  assert.equal(
    joinPages(["First part of an entry,", "second part."]),
    "First part of an entry,\nsecond part.",
  );
  assert.equal(
    joinPages(["A finished entry.", "Next entry"]),
    "A finished entry.\n\nNext entry",
  );
  assert.equal(
    joinPages(["Ends at a link https://example.org/p1", "Next entry"]),
    "Ends at a link https://example.org/p1\n\nNext entry",
  );
});

test("a column that follows a finished line starts a new paragraph", () => {
  const { body } = lines([
    ["Left entry ends here.", 45, 80],
    ["Right entry starts here", 320, 780],
    ["and runs on", 320, 766],
  ]);
  assert.equal(
    body,
    "Left entry ends here.\n\nRight entry starts here\nand runs on",
  );
});

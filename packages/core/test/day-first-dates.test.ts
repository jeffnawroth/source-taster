// SPDX-License-Identifier: AGPL-3.0-or-later
// Constructed citations for day-first dates in the parenthesised APA date (#479).
// No text here is taken from a measurement record.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createParser } from "../src/structuring.ts";

const parser = createParser();

function parse(text: string) {
  const { references } = parser.structure(text);
  assert.equal(references.length, 1, text);
  const reference = references[0]!;
  for (const { raw, span } of Object.values(reference.fieldSources)) {
    assert.ok(span);
    assert.equal(text.slice(span.start, span.end), raw);
  }
  return reference.csl;
}

test("a German day-first APA date keeps the author and title", () => {
  const csl = parse(
    "Brandt, L. (2021, 12. März). Wasserstand im Hafen steigt. Nordkurier.",
  );
  assert.deepEqual(csl.issued, { literal: "2021, 12. März" });
  assert.deepEqual(csl.author, [{ family: "Brandt", given: "L." }]);
  assert.equal(csl.title, "Wasserstand im Hafen steigt");
});

test("day-first dates with and without the ordinal dot and with day ranges", () => {
  for (const [date, title] of [
    ["2021, 3.–5. März", "Hafentage im Norden"],
    ["2021, 12 March", "Harbour levels rise"],
    ["2021, 12–14 March", "Harbour levels rise"],
    ["2019, 1. Oktober", "Herbstflut an der Küste"],
  ] as const) {
    const csl = parse(`Brandt, L. (${date}). ${title}. Coast News.`);
    assert.deepEqual(csl.issued, { literal: date });
    assert.deepEqual(csl.author, [{ family: "Brandt", given: "L." }]);
    assert.equal(csl.title, title);
  }
});

test("a number in the date parentheses that is not a day stays out of the date", () => {
  const { references } = parser.structure(
    "Brandt, L. (2021, 12). Harbour levels rise. Coast News.",
  );
  assert.deepEqual(references[0]?.csl.issued, { literal: "2021" });
  assert.equal(references[0]?.csl.title, undefined);
  assert.equal(references[0]?.csl.author, undefined);
});

test("a volume and issue after the year are not a day", () => {
  const csl = parse(
    "Lind, K.; Berg, M. Shore erosion. Shore Stud. 2021, 12 (3), 45–60.",
  );
  assert.deepEqual(csl.issued, { literal: "2021" });
  assert.equal(csl.volume, "12");
  assert.equal(csl.issue, "3");
  const apa = parse(
    "Lind, K. (2021). Shore erosion. Shore Studies, 12(3), 45–60.",
  );
  assert.deepEqual(apa.issued, { literal: "2021" });
  assert.equal(apa.volume, "12");
  assert.equal(apa.issue, "3");
});

test("a day-first date inside a title is not the publication date", () => {
  const csl = parse(
    "Lind, K. (2019). The storm of 1906, 12 March and after. Coast Press.",
  );
  assert.deepEqual(csl.issued, { literal: "2019" });
  assert.equal(csl.title, "The storm of 1906, 12 March and after");
  const ieee = parse(
    '[4] K. Lind, "Diaries of 1914, 3. August," Shore Stud., vol. 2, pp. 1–9, 2019.',
  );
  assert.deepEqual(ieee.issued, { literal: "2019" });
  assert.equal(ieee.title, "Diaries of 1914, 3. August");
});

test("abbreviated months and English ordinals read day first", () => {
  for (const date of ["2021, 12 Mar.", "2021, 12th March", "2021, 1. Okt."]) {
    const csl = parse(`Brandt, L. (${date}). Harbour levels rise. Coast News.`);
    assert.deepEqual(csl.issued, { literal: date });
    assert.equal(csl.title, "Harbour levels rise");
  }
});

test("a word that only opens with a month name is not a month", () => {
  const { references } = parser.structure(
    "Brandt, L. (2021, 5 Maintenance). Harbour levels rise. Coast News.",
  );
  assert.deepEqual(references[0]?.csl.issued, { literal: "2021" });
});

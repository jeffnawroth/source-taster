// SPDX-License-Identifier: AGPL-3.0-or-later
// Constructed citations for five citation-pattern classes of #479. No text here
// is taken from a measurement record.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createParser, type Csl } from "../src/structuring.ts";

const parser = createParser();

/** One Reference whose every field is grounded at its span (ADR-0011). */
function parse(text: string): Csl {
  const { references } = parser.structure(text);
  assert.equal(references.length, 1);
  const reference = references[0]!;
  for (const { raw, span } of Object.values(reference.fieldSources)) {
    assert.ok(span);
    assert.equal(text.slice(span.start, span.end), raw);
  }
  return reference.csl;
}

// Class 1: an APA title is cut at the first sentence break whose remainder is
// a known tail, not blindly at the first ". ".

test("an APA subtitle after a period stays in the title before its journal", () => {
  const csl = parse(
    "Smith, J. (2020). Reading the city. Notes on urban memory. Journal of Urban History, 12(3), 45–67.",
  );
  assert.equal(csl.title, "Reading the city. Notes on urban memory");
  assert.equal(csl["container-title"], "Journal of Urban History");
  assert.equal(csl.volume, "12");
  assert.equal(csl.issue, "3");
  assert.equal(csl.page, "45–67");
});

test("an abbreviation inside an APA title is no sentence break", () => {
  const csl = parse(
    "Smith, J. (2020). The U.S. economy since 1990. Journal of Economic History, 12(3), 45–67.",
  );
  assert.equal(csl.title, "The U.S. economy since 1990");
  assert.equal(csl["container-title"], "Journal of Economic History");
});

test("an APA title with a volume label keeps its imprint apart", () => {
  const csl = parse(
    "Smith, J. (2020). Collected essays, Vol. 2. Oxford: Clarendon Press.",
  );
  assert.equal(csl.title, "Collected essays, Vol. 2");
  assert.equal(csl["publisher-place"], "Oxford");
  assert.equal(csl.publisher, "Clarendon Press");
  const bare = parse(
    "Smith, J. (2020). Collected essays, Vol. 2. Oxford University Press.",
  );
  assert.equal(bare.title, "Collected essays, Vol. 2");
  assert.equal(bare.publisher, "Oxford University Press");
});

test("initials in an APA title are passed over to the journal", () => {
  const csl = parse(
    "Smith, J. (2020). Notes on J. S. Bach. Journal of Music, 3(1), 1–9.",
  );
  assert.equal(csl.title, "Notes on J. S. Bach");
  assert.equal(csl["container-title"], "Journal of Music");
});

test("an APA subtitle reaches a chapter, a URL or a DOI tail", () => {
  const chapter = parse(
    "Smith, J. (2020). Reading the city. Notes on urban memory. In A. Lee (Ed.), Urban studies (pp. 1–9). Routledge.",
  );
  assert.equal(chapter.title, "Reading the city. Notes on urban memory");
  const doi = parse(
    "Smith, J. (2020). Reading the city. Notes on urban memory. https://doi.org/10.1234/abc.5",
  );
  assert.equal(doi.title, "Reading the city. Notes on urban memory");
  assert.equal(doi.DOI, "10.1234/abc.5");
});

test("a genuine sentence break before a journal still ends the title", () => {
  const csl = parse(
    "Smith, J. (2020). Reading the city. Journal of Urban History, 12(3), 45–67.",
  );
  assert.equal(csl.title, "Reading the city");
  assert.equal(csl["container-title"], "Journal of Urban History");
  const abbreviated = parse(
    "Smith, J. (2020). Reading the city. J. Urban Hist., 12(3), 45–67.",
  );
  assert.equal(abbreviated.title, "Reading the city");
});

test("a web page site name is not pulled into the APA title", () => {
  const csl = parse(
    "Smith, J. (2020). How to cook. Food Blog. https://example.org/cook",
  );
  assert.equal(csl.title, "How to cook");
  assert.equal(csl.publisher, undefined);
  assert.equal(csl["container-title"], undefined);
});

test("an edition statement after the title stays out of it", () => {
  const csl = parse(
    "Lind, P. (2017) Measuring harbours: a long observation. 3rd edn. Testville: Press of Nowhere.",
  );
  assert.equal(csl.title, "Measuring harbours: a long observation");
});

test("with no known tail the APA title keeps its first sentence", () => {
  const csl = parse(
    "Smith, J. (2020). Reading the city. Notes on urban memory, draft.",
  );
  assert.equal(csl.title, "Reading the city");
});

// Class 2: an MLA author list may end in "et al.".

test("an MLA author list ending in et al. keeps its first author only", () => {
  const { references } = parser.structure(
    'Garcia, Maria, et al. "Reading the city." Journal of Things, vol. 3, no. 2, 2019, pp. 1–9.',
  );
  const [reference] = references;
  assert.deepEqual(reference?.csl.author, [
    { family: "Garcia", given: "Maria" },
  ]);
  assert.equal(reference?.authorsTruncated, true);
  assert.equal(reference?.csl.title, "Reading the city");
  assert.equal(reference?.csl["container-title"], "Journal of Things");
  assert.equal(reference?.csl.volume, "3");
  assert.equal(reference?.csl.issue, "2");
  assert.equal(reference?.csl.page, "1–9");
});

test("an MLA et al. entry opens its own Reference among adjacent lines", () => {
  const { references } = parser.structure(
    [
      'Lee, Ann. "Another work." Journal of Things, vol. 4, no. 1, 2020, pp. 10–19.',
      'Garcia, M., et al. "Reading the city." Journal of Things, vol. 3, no. 2, 2019, pp. 1–9.',
    ].join("\n"),
  );
  assert.equal(references.length, 2);
  assert.deepEqual(references[1]?.csl.author, [
    { family: "Garcia", given: "M." },
  ]);
});

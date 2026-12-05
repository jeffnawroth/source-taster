// SPDX-License-Identifier: AGPL-3.0-or-later
// Synthetic text only (#383): invented authors and titles, no corpus content.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  bibliographyRulesVersion,
  createParser,
  detectBibliography,
  structureSelection,
} from "../src/index.ts";

const parser = createParser();
const emitted = (text: string, list = false) => {
  const selection = detectBibliography(text, { list });
  return structureSelection(
    parser,
    text,
    selection.regions,
    1000,
  ).references.map((reference) =>
    reference.originalText.replace(/\s+/gu, " ").trim(),
  );
};
const regionText = (text: string, list = false) =>
  detectBibliography(text, { list }).regions.map((r) =>
    text.slice(r.start, r.end),
  );

test("rules version is bibliography-rules/2", () => {
  assert.equal(bibliographyRulesVersion, "bibliography-rules/2");
  assert.equal(detectBibliography("x").version, "bibliography-rules/2");
});

test("author-year entries without punctuation after the initials start an entry", () => {
  const text = [
    "Intro prose.",
    "References",
    "Marlowe QT (2019) Weather stations on the plateau. J Test Res 12(3):45-60. https://doi.org/10.1000/abc.1",
    "van Eyck RS, Oduya LM (2020) Another invented title about nothing. Ann Test 4(1):1-9.",
  ].join("\n");
  assert.equal(regionText(text).length, 1);
  assert.equal(emitted(text).length, 2);
});

test("an author list that is not punctuated after initials is accepted", () => {
  const text = [
    "Bibliography",
    "Marlowe QT, Oduya LM, Falk NR. Invented title one. J Test Res. 2019;12(3):45-60. doi:10.1000/abc.2",
    "Falk NR, Marlowe QT. Invented title two. Ann Test. 2020;4(1):1-9. doi:10.1000/abc.3",
  ].join("\n");
  assert.equal(emitted(text).length, 2);
});

test("a run continues past an entry whose author form is not recognised", () => {
  // Corporate and all-caps authors are entries too; they must not end the run.
  const text = [
    "References",
    "Marlowe, Q. (2019) First invented title. Testville: Press of Nowhere.",
    "ACME TESTING INSTITUTE, 2015. Second invented title. Testville: Press of Nowhere.",
    "Falk, N. (2021) Third invented title. Testville: Press of Nowhere.",
  ].join("\n");
  assert.equal(emitted(text).length, 3);
  assert.equal(regionText(text).length, 1);
});

test("flush wrapped lines continue the entry they belong to", () => {
  const text = [
    "References",
    "",
    "Marlowe QT, Oduya LM. Invented title that wraps across several physical lines in",
    "the printed page and keeps going. J Test Res. 2019;12(3):45-60.",
    "",
    "Falk NR. A second title that also wraps over two lines of the page and",
    "ends here. Ann Test. 2020;4(1):1-9.",
  ].join("\n");
  assert.equal(emitted(text).length, 2);
  assert.equal(regionText(text).length, 1);
});

test("wrapped lines keep the entry whole when they start with a capital letter", () => {
  const text = [
    "References",
    "Marlowe, Q., & Oduya, L. (2019). Invented title about the surveys of tidal flats in the",
    "Testland estuary. Journal of Imaginary Research, 12(3), 45-60.",
    "Falk, N. (2020). Second title. Ann Test, 4(1), 1-9.",
  ].join("\n");
  assert.equal(emitted(text).length, 2);
});

test("the region ends before prose that carries no bibliographic signal", () => {
  const text = [
    "References",
    "",
    "Marlowe QT. Invented title. J Test Res. 2019;12(3):45-60.",
    "",
    "Falk NR. Another title. Ann Test. 2020;4(1):1-9.",
    "",
    "This closing paragraph is ordinary prose and must not be treated as an entry.",
  ].join("\n");
  assert.equal(emitted(text).length, 2);
  assert.ok(!regionText(text).join("\n").includes("closing paragraph"));
});

test("a section heading still ends the region", () => {
  const text = [
    "Literatur",
    "Marlowe, Q.: Erfundener Titel. Testhausen: Nirgendwo-Verlag, 2019.",
    "Falk, N.: Zweiter Titel. Testhausen: Nirgendwo-Verlag, 2020.",
    "Anhang",
    "Marlowe, Q.: Not part of the list. Testhausen: Nirgendwo-Verlag, 2021.",
  ].join("\n");
  assert.equal(emitted(text).length, 2);
});

test("a hanging indent still continues an entry", () => {
  const text = [
    "References",
    "Marlowe, Q. (2019). Invented title.",
    "    Journal of Imaginary Research, 12(3), 45-60.",
    "Falk, N. (2020). Second title. Ann Test, 4(1), 1-9.",
  ].join("\n");
  assert.equal(emitted(text).length, 2);
});

test("prose directly after the heading does not open a region", () => {
  const text = [
    "References",
    "This section simply explains how the list below was assembled and nothing more.",
    "It has no entries at all.",
  ].join("\n");
  assert.equal(detectBibliography(text).regions.length, 0);
});

test("a document that is only entries is accepted as a list, including unrecognised author forms", () => {
  const text = [
    "Marlowe, Q. (2019) First invented title. Testville: Press of Nowhere.",
    "ACME TESTING INSTITUTE, 2015. Second invented title. Testville: Press of Nowhere.",
    "Falk NR (2021) Third invented title. Ann Test 4(1):1-9.",
  ].join("\n");
  assert.equal(emitted(text, true).length, 3);
});

test("a wrapped title line that begins like a section word does not end the run", () => {
  const text = [
    "References",
    "",
    "1. Quillfeather, A. and Brandt, C. (2006)",
    "Notes on invented lighthouse keeping in",
    "the northern isles. Available at:",
    "https://example.org/page1",
    "",
    "2. Marrow, B. (2010) Another invented title. J Test 3(2):1-9.",
  ].join("\n");
  assert.equal(regionText(text).length, 1);
  assert.equal(emitted(text).length, 2);
});

test("a short section heading directly after the entries still ends the run", () => {
  const text = [
    "References",
    "Marlowe, Q. (2019) Weather stations. J Test 12(3):45-60.",
    "Notes",
    "Prose that follows the notes heading.",
  ].join("\n");
  assert.equal(regionText(text)[0]?.includes("Prose"), false);
});

test("a flush publisher line after a finished sentence stays with its entry", () => {
  const text = [
    "References",
    "",
    "1. Ibsen, Quentin. 2004. Measuring invented drift in the tidal flats:",
    "results of a long observation programme and their limits.",
    "Leipzig: Harbourline Press.",
    "",
    "2. Marrow, B. (2010) Another invented title. J Test 3(2):1-9.",
  ].join("\n");
  assert.equal(regionText(text)[0]?.includes("Marrow"), true);
  assert.equal(emitted(text).length, 2);
});

test("a wrapped line that looks like an author form does not hide the evidence of its entry", () => {
  const text = [
    "References",
    "",
    "Marlowe, Q. (2019). Invented first title. Testville: Press of Nowhere.",
    "https://example.org/page1",
    "",
    'Open Invented Consortium. "Lamp',
    'chemistry of invented glass: a comparison in the isles." Journal of Applied',
    "Signal Studies, vol. 22, no. 1, 2008, pp.",
    "30-55.",
    "",
    "Falk, N. (2021) Third invented title. Testville: Press of Nowhere.",
  ].join("\n");
  assert.equal(emitted(text).length, 3);
});

test("a title on the line after an entry that so far has only its year stays with that entry", () => {
  const text = [
    "References",
    "",
    "[1] Thornbury, W.D. and Lindqvist, T. (2024)",
    "Invented title about lighthouse keeping.",
    "Bergen: Harbourline Press.",
    "",
    "[2] Marrow, B. (2010) Another invented title. J Test 3(2):1-9.",
  ].join("\n");
  assert.equal(emitted(text).length, 2);
  assert.equal(regionText(text)[0]?.includes("Marrow"), true);
});

test("a wrapped tail that begins with a year and a section word is not a heading", () => {
  const text = [
    "References",
    "",
    "KÖSTLIN, Hannes S. und ALDERMANN, Elsa,",
    "2009. Anmerkungen zu invented lighthouses in",
    "northern isles. Cork: Harbourline Press.",
    "",
    "Marrow, B. (2010) Another invented title. J Test 3(2):1-9.",
  ].join("\n");
  assert.equal(regionText(text)[0]?.includes("Marrow"), true);
});

test("a title line closed by a comma inside the quotation marks is unfinished", () => {
  const text = [
    "References",
    "",
    "Marlowe, Q. (2019). Invented first title. Testville: Press of Nowhere.",
    "https://example.org/page1",
    "",
    'Council of Invented Archivists, "Measuring tariff design in the district,"',
    "Trans Rural Technol, vol. 3, no. 2, pp. 293-312, 2011.",
    "",
    "Falk, N. (2021) Third invented title. Testville: Press of Nowhere.",
  ].join("\n");
  assert.equal(emitted(text).length, 3);
});

test("a flush place, publisher and page range line stays with its entry", () => {
  const text = [
    "References",
    "",
    "[1] Sandvik, V. (2002) Invented title. In: Sandvik V (ed.): A study of light.",
    "Bergen: Orchard Lane Publishing, pp. 356–365.",
    "",
    "[2] Marrow, B. (2010) Another invented title. J Test 3(2):1-9.",
  ].join("\n");
  assert.equal(emitted(text).length, 2);
});

test("a section word after a line that stops mid-sentence is a wrapped tail", () => {
  const text = [
    "References",
    "",
    "Köstlin, Hannes S. und Aldermann, Elsa,",
    "Notes",
    "Invented title. Cork: Harbourline Press, 2009.",
    "",
    "Marrow, B. (2010) Another invented title. J Test 3(2):1-9.",
  ].join("\n");
  assert.equal(regionText(text)[0]?.includes("Marrow"), true);
});

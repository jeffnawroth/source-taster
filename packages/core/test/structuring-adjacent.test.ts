// SPDX-License-Identifier: AGPL-3.0-or-later
// Synthetic text only (#383): adjacent entries, one per line, as DOCX paragraphs arrive.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createParser } from "../src/index.ts";

const parser = createParser();
const count = (text: string) => parser.structure(text).references.length;

test("adjacent one-line entries in different styles stay separate", () => {
  const text = [
    "Marlowe, Q., & Oduya, L. (2019). Invented title one. Journal of Imaginary Research, 12(3), 45-60.",
    "Falk NR, Marlowe QT. Invented title two. Ann Test. 2020;4(1):1-9. doi:10.1000/abc.3",
    'Q. Marlowe and L. Oduya, "Invented title three," J. Test Res., vol. 5, no. 2, pp. 10-20, 2018.',
    "Falk, N. (2021) Fourth invented title. Testville: Press of Nowhere.",
  ].join("\n");
  assert.equal(count(text), 4);
});

test("an adjacent entry that starts with an unrecognised author form is its own entry", () => {
  const text = [
    "Marlowe, Q. (2019) First invented title. Testville: Press of Nowhere.",
    "ACME TESTING INSTITUTE, 2015. Second invented title. Journal of Imaginary Research 3(2): 11-19.",
    "Open Testing Consortium. Third invented title. Testville: Press of Nowhere, 2017.",
    "Falk, N. (2021) Fourth invented title. Testville: Press of Nowhere.",
  ].join("\n");
  assert.equal(count(text), 4);
});

test("an adjacent entry whose line looks like a journal tail is its own entry when it starts with an author", () => {
  const text = [
    "Marlowe QT. Invented title one. J Test Res. 2019;12(3):45-60.",
    "Falk NR, Oduya LM. Invented title two. Ann Test. 2020;4(1):1-9.",
    "Oduya LM. Invented title three. Bull Test. 2018;7(2):100-110.",
  ].join("\n");
  assert.equal(count(text), 3);
});

test("a wrapped continuation inside one entry is still merged", () => {
  const text = [
    "Marlowe, Q., & Oduya, L. (2019). Invented title that is long enough to wrap over",
    "two physical lines. Journal of Imaginary Research, 12(3), 45-60.",
    "Falk, N. (2021). Second title. Ann Test, 4(1), 1-9.",
  ].join("\n");
  assert.equal(count(text), 2);
});

test("entries separated by blank lines stay separate", () => {
  const text = [
    "Marlowe, Q. (2019) First invented title. Testville: Press of Nowhere.",
    "",
    "ACME TESTING INSTITUTE, 2015. Second invented title. Testville: Press of Nowhere.",
    "",
    "Falk, N. (2021) Third invented title. Testville: Press of Nowhere.",
  ].join("\n");
  assert.equal(count(text), 3);
});

test("in blank-line separated text a wrapped tail that begins with a date stays in its entry", () => {
  const text = [
    "1. Quillfeather, A. and Brandt, C. (2006) Invented title about nothing in",
    "(2009) Municipal records of the northern isles. Available at:",
    "https://example.org/page1",
    "December 10, 2002. Accessed online.",
    "",
    "2. Marrow, B. (2010) Another invented title. J Test 3(2):1-9.",
  ].join("\n");
  assert.equal(count(text), 2);
});

test("in blank-line separated text a wrapped tail that starts with a year is not a numbered entry", () => {
  const text = [
    "Kowalczyk, M. Measuring invented glaze chemistry. Archive Nord. Published",
    "2009. Accessed May 21, 2009. https://example.org/page73",
    "",
    "Falk, N. (2021) Third invented title. Testville: Press of Nowhere.",
    "",
    "Marrow, B. (2010) Another invented title with a late year on its own line.",
    "https://example.org/page9 Published",
    "1996",
  ].join("\n");
  assert.equal(count(text), 3);
});

test("an adjacent one-line entry that ends without a full stop is followed by a new entry, not a tail", () => {
  const text = [
    "Haddad JE, Thornbury W (2003) Invented title about nothing. Veldt & Marrow, Freiburg",
    "Nordholm AL, Quillfeather Y (2016) Another invented title. Tannenberg Verlag, Graz",
    "de Böhnisch K, Le Kestrel Z (2001) Third invented title. Lindenhof, Bergen",
  ].join("\n");
  assert.equal(count(text), 3);
});

test("an adjacent entry that opens with initials such as S. A. is not mistaken for a German page tail", () => {
  const text = [
    "de Böhnisch K, Le Kestrel Z (2001) Grain storage humidity control: a field comparison. Lindenhof, Bergen",
    "S. A. Çelikkaya et al., 'Notes on invented speech', Transactions on Rural Technology, 19/8 (2001), 442–462.",
  ].join("\n");
  assert.equal(count(text), 2);
});

test("an adjacent whole entry whose title holds a colon is not mistaken for a publisher tail", () => {
  const text = [
    "Haddad JE, Thornbury W (2003) Invented archive digitisation in the foothills: results of a long observation. Veldt & Marrow, Freiburg",
    "Council of Municipal Archivists Lexical change in dockside speech: a field comparison: results of a long study. Field Methods Wiki, https://example.org/page1",
  ].join("\n");
  assert.equal(count(text), 2);
});

test("a lone link set apart from its entry by a blank line belongs to that entry", () => {
  const text = [
    "1. Fairweather Q, Castellane K (2006) Invented title. Balt Stud Mater 27(6):223–249.",
    "",
    "https://doi.org/10.9535/qjci.2006.19731",
    "",
    "2. Marrow, B. (2010) Another invented title. J Test 3(2):1-9.",
  ].join("\n");
  assert.equal(count(text), 2);
});

test("a list of bare links stays one entry per link", () => {
  assert.equal(count("https://example.org/a\n\nhttps://example.org/b"), 2);
});

test("a title after an editors note is a wrapped tail", () => {
  const text = [
    "19. Szymanski H, Jankowski F (1997) Invented digitisation. In: Xiang T (eds)",
    "Towards a model of invented change in",
    "speech. Harbourline Press, Leipzig, pp 11–25",
    "",
    "20. Marrow, B. (2010) Another invented title. J Test 3(2):1-9.",
  ].join("\n");
  assert.equal(count(text), 2);
});

test("an In-line with initials continues the entry before it", () => {
  const text = [
    "Fröhlich, R. & Mühlhäuser, F. L. (2003). Invented title of a chapter.",
    "",
    "In O. de Çelikkaya (ed.), Invented book title (pp. 249-277). Veldt & Marrow.",
    "",
    "Falk, N. (2021). Third invented title. Testville: Press of Nowhere.",
  ].join("\n");
  assert.equal(count(text), 2);
});

test("an adjacent Vancouver entry is not mistaken for a journal tail after an unpunctuated entry", () => {
  const text = [
    "Thornbury H (2011) Invented title about nothing. Orchard Lane Publishing, Rotterdam",
    "Abendroth D, Fairweather I, Pfannkuch AA, Eskildsen ZP, Brevik L, et al. Another invented title in Westfinnland. Balt Stud Mater. 2006;18(4):187-200. doi:10.9536/amm.2006.22866",
  ].join("\n");
  assert.equal(count(text), 2);
});

test("an adjacent In-line keeps its editors and title with the chapter entry", () => {
  const text = [
    "Fröhlich, R. & Mühlhäuser, F. L. (2003). Invented chapter title.",
    "In O. de Çelikkaya (ed.), Invented book title (pp. 249–277). Veldt & Marrow.",
    "",
    "Falk, N. (2021). Third invented title. Testville: Press of Nowhere.",
  ].join("\n");
  assert.equal(count(text), 2);
});

test("in blank-line text a wrapped tail that starts with a Vancouver year stays in its entry", () => {
  const text = [
    "3. Dorrance K, Hoffmann-Lenz C, Sandvik O, et al. Invented adaptation title. Archivwiss Mitt.",
    "2003;4(12):756-770. doi:10.7929/aer.2003.48013",
    "",
    "4. Marrow B. Another invented title. J Test. 2010;3(2):1-9.",
  ].join("\n");
  assert.equal(count(text), 2);
});

test("in blank-line text an author line right after a link line opens a new entry", () => {
  const text = [
    'Szymanski, Zora, et al. "Invented title\nin dim light." Quarterly Journal of\nCivic Studies, vol. 10, no. 10, 2021, pp.\n157-182.',
    "https://doi.org/10.5205/nrfm.2021.19135",
    "van Kowalczyk, J., Yarrowby, S., & Vogelsang,",
    "P. (1997). Towards an invented thing. Journal of Tests, 3(2), 1-9.",
    "",
    "Falk, N. (2021). Third invented title. Testville: Press of Nowhere.",
  ].join("\n");
  assert.equal(count(text), 3);
});

test("a lone publisher line after a chapter entry's page range stays with that entry", () => {
  const text = [
    "Falk, N. (2021). Third invented title. Testville: Press of Nowhere.",
    "",
    "Marrow, V. & Quill, D. G. (2006). Invented chapter title. In Y. D. Test (ed.), Invented book title (pp. 208–216).",
    "",
    "Eschenbach Verlag.",
    "",
    "Wren, K. (2010). Last invented title. J Test, 3(2), 1-9.",
  ].join("\n");
  assert.equal(count(text), 3);
  assert.ok(
    createParser()
      .structure(text)
      .references.some((r) => r.originalText.endsWith("Eschenbach Verlag.")),
  );
});

test("a Vancouver volume tail after a blank line stays with its unfinished entry", () => {
  const text = [
    "3. Dorrance K, Hoffmann-Lenz C, Sandvik O, et al. Invented adaptation title. Archivwiss Mitt.",
    "",
    "2003;4(12):756-770. doi:10.7929/aer.2003.48013",
    "",
    "4. Marrow B. Another invented title. J Test. 2010;3(2):1-9.",
  ].join("\n");
  assert.equal(count(text), 2);
});

test("in a hanging-indent list an unindented line after indented ones opens a new entry", () => {
  const text = [
    "Falk, N. (2021). Third invented title. Testville: Press of Nowhere.",
    "",
    "Thornbury H (2011) Invented title about",
    "  nothing. Orchard Lane Publishing, Rotterdam",
    "Abendroth D, Fairweather I, Pfannkuch AA, et al. Another",
    "  invented title. Balt Stud Mater.",
    "  2006;18(4):187-200.",
    "",
    "Wren, K. (2010). Last invented title. J Test, 3(2), 1-9.",
  ].join("\n");
  assert.equal(count(text), 4);
});

test("a flush wrapped tail inside an indented entry is not a new entry", () => {
  const text = [
    "G. B. Sandvik, Q. Marchetti, and T. Thornbury, 'Invented title: a field comparison',",
    "  Journal of Applied",
    "Signal Studies, 26/9 (1994), 70–80.",
    "",
    "Tiedemann X, Abendroth YS (2015) Invented title. North Rev Field Methods 19(9):510–523.",
  ].join("\n");
  assert.equal(count(text), 2);
});

test("a hanging-indent Vancouver entry with spaced initials opens a new entry after an unfinished one", () => {
  const text = [
    "Thornbury H (2011) Invented title about",
    "  nothing. Orchard Lane Publishing, Rotterdam",
    "Abendroth D, Fairweather I, Pfannkuch A A,",
    "  Eskildsen Z P, et al. Another invented title. Balt Stud Mater.",
    "  2006;18(4):187-200.",
    "",
    "Wren, K. (2010). Last invented title. J Test, 3(2), 1-9.",
  ].join("\n");
  assert.equal(count(text), 3);
});

test("a long unbroken block among blank-line entries is still a list of adjacent entries", () => {
  const entries = Array.from(
    { length: 14 },
    (_, i) =>
      `Author${String.fromCharCode(65 + i)}, A. (20${10 + i}). Invented title number ${i}. Journal of Tests, ${i}(1), 1-9.`,
  );
  const text = [entries[0], "", ...entries.slice(1)].join("\n");
  assert.equal(count(text), 14);
});

test("a lone year is not an entry that a detached link can continue", () => {
  const text = [
    "World Health Organization (n.d.). Global health report.",
    "",
    "2020",
    "",
    "https://example.org/source",
  ].join("\n");
  assert.equal(count(text), 3);
});

test("plain lines without bibliographic shape stay one candidate each", () => {
  const { references, rejected } = parser.structure(
    "One Reference\nTwo References\nThree References",
  );
  assert.equal(references.length + rejected.length, 3);
});

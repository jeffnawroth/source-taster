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

// Class 1 regressions of citation-styles/8: a later sentence break ends the
// title only when no earlier remainder is a known tail.

test("an APA journal name with commas ends the title at the first break", () => {
  const csl = parse(
    "Smith, J. (2020). Title of the work. Journal of Law, Economics, and Organization, 12(3), 45–67. https://doi.org/10.1234/x",
  );
  assert.equal(csl.title, "Title of the work");
  assert.equal(
    csl["container-title"],
    "Journal of Law, Economics, and Organization",
  );
  assert.equal(csl.volume, "12");
  assert.equal(csl.issue, "3");
  assert.equal(csl.page, "45–67");
  assert.equal(csl.DOI, "10.1234/x");
  const ampersand = parse(
    "Smith, J. (2020). Title of the work. Law, Economics & Organization, 12(3), 45–67. https://doi.org/10.1234/x",
  );
  assert.equal(ampersand.title, "Title of the work");
  assert.equal(ampersand["container-title"], "Law, Economics & Organization");
  const plain = parse(
    "Smith, J. (2020). Title of the work. Law & Society Review, 12(3), 45–67.",
  );
  assert.equal(plain.title, "Title of the work");
  assert.equal(plain["container-title"], "Law & Society Review");
});

test("an APA subtitle still reaches a journal name with commas", () => {
  const csl = parse(
    "Smith, J. (2020). Reading the city. Notes on urban memory. Journal of Law, Economics, and Organization, 12(3), 45–67.",
  );
  assert.equal(csl.title, "Reading the city. Notes on urban memory");
  assert.equal(
    csl["container-title"],
    "Journal of Law, Economics, and Organization",
  );
});

test("journal syntax past the first break never joins the title", () => {
  const csl = parse(
    "Smith, J. (2020). Title of the work. Journal of Law, Economics, and Organization, 12(3). https://doi.org/10.1234/x",
  );
  assert.equal(csl.title, "Title of the work");
  const unpaged = parse(
    "Smith, J. (2020). Title of the work. Journal of Law, Economics, and Organization, 12. https://doi.org/10.1234/x",
  );
  assert.equal(unpaged.title, "Title of the work");
  const bare = parse(
    "Smith, J. (2020). Title of the work. Journal of Law, Economics, and Organization. https://doi.org/10.1234/x",
  );
  assert.equal(bare.title, "Title of the work");
});

test("a numbered APA subtitle still reaches its journal", () => {
  const csl = parse(
    "Smith, J. (2020). Title. Subtitle 2, 3(4). Journal of X, 12(3), 45–67.",
  );
  assert.equal(csl.title, "Title. Subtitle 2, 3(4)");
  assert.equal(csl["container-title"], "Journal of X");
});

test("a link label after a journal name with commas stays out of the title", () => {
  const csl = parse(
    "Smith, J. (2020) Title of the work. Journal of Law, Economics, and Organization, 12(3), 45–67. Available at: https://example.org/x (Accessed: 1 May 2021).",
  );
  assert.equal(csl.title, "Title of the work");
  assert.equal(
    csl["container-title"],
    "Journal of Law, Economics, and Organization",
  );
});

test("an APA subtitle reaches a place and publisher", () => {
  const csl = parse(
    "Smith, J. (2020). Reading the city. Notes on urban memory. London: Routledge.",
  );
  assert.equal(csl.title, "Reading the city. Notes on urban memory");
  assert.equal(csl["publisher-place"], "London");
  assert.equal(csl.publisher, "Routledge");
});

test("web-link text after a title is no place and publisher", () => {
  for (const link of [
    "Available at: https://example.org/x (Accessed: 1 May 2021).",
    "Available from: https://example.org/x.",
    "Retrieved from https://example.org/x.",
    "Abgerufen von https://example.org/x.",
    "URL: https://example.org/x.",
    "Verfügbar unter: https://example.org/x (Zugriff: 1. Mai 2021).",
  ]) {
    const csl = parse(
      `Smith, J. (2020) Title of the work. Publisher Name. ${link}`,
    );
    assert.equal(csl.title, "Title of the work", link);
    assert.equal(csl["publisher-place"], undefined, link);
  }
  for (const link of [
    "Available at: https://example.org/x (Accessed: 1 May 2021).",
    "Available from: https://example.org/x.",
    "Abgerufen von https://example.org/x.",
    "Verfügbar unter: https://example.org/x (Zugriff: 1. Mai 2021).",
    "https://example.org/x.",
  ]) {
    const harvard = parse(
      `Smith, J. (2020) Title of the work. London: Routledge. ${link}`,
    );
    assert.equal(harvard.title, "Title of the work", link);
    assert.equal(harvard["publisher-place"], "London", link);
    assert.equal(harvard.publisher, "Routledge", link);
  }
});

test("a web-link label is never read as a book imprint", () => {
  const csl = parse(
    "Smith, J. (2020). Title of the work. Available from: British Library.",
  );
  assert.equal(csl.title, "Title of the work");
  assert.equal(csl["publisher-place"], undefined);
  assert.equal(csl.publisher, undefined);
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

// Class 3: an ACS book imprint may name its publisher without a place.

test("an ACS book imprint without a place keeps publisher and year", () => {
  const csl = parse("Lee, J.; Park, K. Chemistry of Rings; Wiley, 2018.");
  assert.deepEqual(csl.author, [
    { family: "Lee", given: "J." },
    { family: "Park", given: "K." },
  ]);
  assert.equal(csl.title, "Chemistry of Rings");
  assert.equal(csl.publisher, "Wiley");
  assert.equal(csl["publisher-place"], undefined);
  assert.deepEqual(csl.issued, { literal: "2018" });
  assert.equal(csl.type, "book");
});

test("an ACS chapter imprint without a place keeps its pages", () => {
  const csl = parse(
    "Lee, J.; Park, K. Ring strain. In Chemistry of Rings; Kim, S., Ed.; Wiley, 2018; pp 12–30.",
  );
  assert.equal(csl.title, "Ring strain");
  assert.equal(csl["container-title"], "Chemistry of Rings");
  assert.equal(csl.publisher, "Wiley");
  assert.equal(csl["publisher-place"], undefined);
  assert.equal(csl.page, "12–30");
  assert.equal(csl.type, "chapter");
});

test("an ACS imprint with a place still reads it", () => {
  const csl = parse(
    "Lee, J.; Park, K. Chemistry of Rings; Wiley: Hoboken, NJ, 2018.",
  );
  assert.equal(csl.publisher, "Wiley");
  assert.equal(csl["publisher-place"], "Hoboken, NJ");
});

test("an ACS journal entry is not read as a placeless imprint", () => {
  const csl = parse(
    "Lee, J.; Park, K. Ring strain in small rings. J. Org. Chem. 2018, 83 (2), 12–30.",
  );
  assert.equal(csl.publisher, undefined);
  assert.equal(csl["container-title-short"], "J. Org. Chem.");
  assert.equal(csl.type, "article-journal");
});

// Class 4: an Oxford/humanities author list may name three or more persons.

test("an Oxford book keeps three authors apart from the title", () => {
  const csl = parse(
    "Jane Smith, Tom Lee, and Ann Park, Ruins of the City (Oxford: Clarendon Press, 2004).",
  );
  assert.deepEqual(csl.author, [
    { literal: "Jane Smith" },
    { literal: "Tom Lee" },
    { literal: "Ann Park" },
  ]);
  assert.equal(csl.title, "Ruins of the City");
  assert.equal(csl.publisher, "Clarendon Press");
});

test("an Oxford article keeps four authors joined by and", () => {
  const csl = parse(
    "Jane Smith, Tom Lee, Ann Park and Ole Berg, 'Ruins of the city', Urban History, 12 (2004), 45–67.",
  );
  assert.deepEqual(csl.author, [
    { literal: "Jane Smith" },
    { literal: "Tom Lee" },
    { literal: "Ann Park" },
    { literal: "Ole Berg" },
  ]);
  assert.equal(csl.title, "Ruins of the city");
  assert.equal(csl["container-title"], "Urban History");
});

test("an Oxford two-author and inverted single-author opening is unchanged", () => {
  assert.deepEqual(
    parse(
      "Jane Smith and Tom Lee, Ruins of the City (Oxford: Clarendon Press, 2004).",
    ).author,
    [{ literal: "Jane Smith" }, { literal: "Tom Lee" }],
  );
});

// Class 5: conservative organisation authors. A personal name never becomes
// an organisation; in doubt the author stays as before or empty.

test("an all-caps acronym author before the date is one organisation", () => {
  assert.deepEqual(
    parse("WHO. (2020). Global report on health. World Health Organization.")
      .author,
    [{ literal: "WHO" }],
  );
  const csl = parse(
    "OECD 2019. Education at a glance. Paris: OECD Publishing.",
  );
  assert.deepEqual(csl.author, [{ literal: "OECD" }]);
  assert.equal(csl.title, "Education at a glance");
  assert.deepEqual(csl.issued, { literal: "2019" });
});

test("two capitals before a bare date may be a surname and stay unread", () => {
  const csl = parse("LI 2019. Some title. Paris: Press.");
  assert.equal(csl.author, undefined);
  assert.deepEqual(csl.issued, { literal: "2019" });
});

test("a plural institution author is one organisation", () => {
  assert.deepEqual(
    parse(
      "National Ministries of Health and Education. (2020). Joint report on schools. Ministry Press.",
    ).author,
    [{ literal: "National Ministries of Health and Education." }],
  );
  const csl = parse(
    "Associations of Regional Archives. Guide to archival practice. Berlin: Archive Press; 2019.",
  );
  assert.deepEqual(csl.author, [
    { literal: "Associations of Regional Archives" },
  ]);
  assert.equal(csl.title, "Guide to archival practice");
});

test("a German e.V. author is one organisation before its title", () => {
  const csl = parse(
    "Deutsche Gesellschaft für Ernährung e.V. Referenzwerte für die Nährstoffzufuhr. Bonn; 2019.",
  );
  assert.deepEqual(csl.author, [
    { literal: "Deutsche Gesellschaft für Ernährung e.V." },
  ]);
  assert.equal(csl.title, "Referenzwerte für die Nährstoffzufuhr");
  const linked = parse(
    "Deutsche Gesellschaft für Ernährung e.V. Referenzwerte für die Nährstoffzufuhr. 2019. https://example.org/dge",
  );
  assert.deepEqual(linked.author, [
    { literal: "Deutsche Gesellschaft für Ernährung e.V." },
  ]);
  assert.equal(linked.title, "Referenzwerte für die Nährstoffzufuhr");
  assert.deepEqual(linked.issued, { literal: "2019" });
});

test("a personal name stays a person next to organisation words", () => {
  assert.deepEqual(
    parse("SMITH, J. (2020). A study. Journal of Testing, 1(1), 1–2.").author,
    [{ family: "SMITH", given: "J." }],
  );
  const csl = parse(
    "Smith, J. (2020). Associations of memory. Journal of Testing, 1(1), 1–2.",
  );
  assert.deepEqual(csl.author, [{ family: "Smith", given: "J." }]);
  assert.equal(csl.title, "Associations of memory");
});

test("a title opening with a plural noun is no organisation author", () => {
  const { references } = parser.structure(
    "Foundations of Statistics. Berlin: Springer; 2019.",
  );
  assert.equal(references[0]?.csl.author, undefined);
});

test("an organisation sentence is never read together with the title", () => {
  const csl = parse(
    "World Health Organization. Global report on health. 2020. https://example.org/report",
  );
  assert.deepEqual(csl.author, [{ literal: "World Health Organization" }]);
  assert.equal(csl.title, "Global report on health");
});

test("the parser names its rule version", () => {
  const { references } = parser.structure(
    "Smith, J. (2020). A study. Journal of Testing, 1(1), 1–2.",
  );
  assert.deepEqual(references[0]?.structuring, {
    path: "parser",
    version: "citation-styles/11",
  });
});

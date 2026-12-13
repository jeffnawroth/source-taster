// SPDX-License-Identifier: AGPL-3.0-or-later
// Constructed legal citations (#479). Legal texts are outside every Data
// source's coverage (ADR-0007, ADR-0011), so they end Not verifiable with the
// reason outside-coverage (ADR-0006 class, ADR-0008 "Coverage first") and are
// never searched. No text here is taken from a measurement record.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createBibliographicVerification,
  type BibliographicSource,
} from "../src/bibliographic.ts";
import { developmentProfile } from "../src/comparison.ts";
import { defaultSearchSettings } from "../src/search-settings.ts";
import { createParser, type StructuredReference } from "../src/structuring.ts";

const parser = createParser();

function structure(text: string): StructuredReference {
  const { references } = parser.structure(text);
  assert.equal(references.length, 1, text);
  const reference = references[0]!;
  for (const { raw, span } of Object.values(reference.fieldSources)) {
    assert.ok(span);
    assert.equal(text.slice(span.start, span.end), raw);
  }
  return reference;
}

/** Every source answers "no record"; the count shows whether any was asked. */
async function verify(reference: StructuredReference) {
  let searches = 0;
  const sources: BibliographicSource[] = (
    [
      "openalex",
      "crossref",
      "europepmc",
      "semanticscholar",
      "openlibrary",
      "googlebooks",
    ] as const
  ).map((name) => ({
    name,
    identifiers: [],
    lookup: () => Promise.reject(new Error("No identifier supplied")),
    search: (_reference, kind) => {
      searches++;
      return Promise.resolve({
        candidates: [],
        evidence: {
          source: name,
          operation: kind,
          outcome: "no-record" as const,
          attempts: 1,
          durationMs: 0,
          observedAt: new Date(0).toISOString(),
        },
      });
    },
  }));
  const result = await createBibliographicVerification({
    sources,
    resolver: { resolve: () => Promise.reject(new Error("No DOI resolved")) },
    now: () => 0,
    rules: {
      version: "synthetic",
      calibration: "uncalibrated",
      unicode: "synthetic",
      icu: "synthetic",
      profile: { ...developmentProfile },
    },
    parameters: developmentProfile,
    settings: defaultSearchSettings,
    settingsVersion: "synthetic",
  })(reference);
  return { result, searches };
}

test("an EU regulation in the Official Journal is Not verifiable, outside coverage", async () => {
  const reference = structure(
    "European Parliament and Council of the European Union. (2016). Regulation (EU) 2016/679 on the protection of natural persons with regard to the processing of personal data. Official Journal of the European Union, L 119, 1–88.",
  );
  assert.equal(reference.csl.type, "legislation");
  const { result, searches } = await verify(reference);
  assert.equal(result.verdict, "not-verifiable");
  assert.deepEqual(result.reasons, ["outside-coverage"]);
  assert.equal(searches, 0);
});

test("EU, German, US and UK legal citations are Not verifiable, outside coverage", async () => {
  for (const text of [
    "Regulation (EU) 2016/679 of the European Parliament and of the Council of 27 April 2016 on the protection of natural persons. Official Journal of the European Union, L 119, 1–88.",
    "Council Directive 93/13/EEC of 5 April 1993 on unfair terms in consumer contracts. OJ L 95, 21.4.1993, p. 29–34.",
    "European Union. (2016). Regulation (EU) 2016/679 on data protection. https://eur-lex.europa.eu/eli/reg/2016/679/oj",
    "Europäisches Parlament und Rat. (2016). Verordnung (EU) 2016/679 zum Schutz natürlicher Personen. Amtsblatt der Europäischen Union, L 119, 1–88.",
    "Bürgerliches Gesetzbuch in der Fassung der Bekanntmachung vom 2. Januar 2002, BGBl. I S. 42.",
    "§ 26 Abs. 1 Satz 1 BDSG (2018).",
    "Patient Protection and Affordable Care Act, Pub. L. No. 111-148, 124 Stat. 119 (2010).",
    "Civil action for deprivation of rights, 42 U.S.C. § 1983 (2018).",
    "Data Protection Act 2018, c. 12. https://www.legislation.gov.uk/ukpga/2018/12",
  ]) {
    const reference = structure(text);
    assert.equal(reference.csl.type, "legislation", text);
    const { result, searches } = await verify(reference);
    assert.equal(result.verdict, "not-verifiable", text);
    assert.deepEqual(result.reasons, ["outside-coverage"], text);
    assert.equal(searches, 0, text);
  }
});

test("a statute cited without a year is still a Reference", () => {
  assert.equal(structure("42 U.S.C. § 1983.").csl.type, "legislation");
});

test("a European Case Law Identifier makes a court decision", async () => {
  const reference = structure(
    "Court of Justice of the European Union. (2014). Judgment in Case C-131/12, ECLI:EU:C:2014:317.",
  );
  assert.equal(reference.csl.type, "legal_case");
  const { result } = await verify(reference);
  assert.deepEqual(result.reasons, ["outside-coverage"]);
});

test("articles about law stay articles and keep their normal route", async () => {
  for (const text of [
    "Kim, J. (2020). Consent under Regulation (EU) 2016/679. Journal of Privacy Law, 4(2), 1–20.",
    "Kim, J. (2020). Regulation (EU) 2016/679 and the right to explanation. Journal of Privacy Law, 4(2), 1–20.",
    "Weber, A. (2019). Die Haftung nach § 823 Abs. 1 BGB im Wandel. Zeitschrift für Zivilrecht, 12(3), 201–230.",
    "Moore, T. (2018). Reading 42 U.S.C. § 1983 after a decade. Civil Rights Review, 7(1), 33–58.",
  ]) {
    const reference = structure(text);
    assert.equal(reference.csl.type, "article-journal", text);
    const { result, searches } = await verify(reference);
    assert.notDeepEqual(result.reasons, ["outside-coverage"], text);
    assert.ok(searches > 0, text);
  }
});

test("a book about a regulation keeps its book route", () => {
  const reference = structure(
    "Kim, J. (2021). Regulation (EU) 2016/679: A commentary. Coast Press.",
  );
  assert.equal(reference.csl.type, "book");
});

test("a title that is a legal instrument counts only from an institution, with no venue", () => {
  assert.equal(
    structure(
      "European Union. (2016). Regulation (EU) 2016/679 on data protection.",
    ).csl.type,
    "legislation",
  );
  assert.equal(
    structure("Kim, J. (2020). Regulation (EU) 2016/679 explained.").csl.type,
    undefined,
  );
});

test("a UK Act with a spelled-out chapter is legislation", () => {
  assert.equal(
    structure("Companies Act 2006, chapter 46.").csl.type,
    "legislation",
  );
});

test("instrument, section and page numbers of a legal text are never its year", () => {
  for (const [text, year] of [
    [
      "Council Regulation (EEC) No 2658/87 of 23 July 1987 on the tariff and statistical nomenclature. OJ L 256, 7.9.1987, p. 1–675.",
      "1987",
    ],
    [
      "Regulation (EC) No 1907/2006 concerning chemicals. Official Journal of the European Union, L 396, 1–849.",
      undefined,
    ],
    ["18 U.S.C. § 1030.", undefined],
    ["Bundesdatenschutzgesetz vom 30. Juni 2017, BGBl. I S. 2097.", "2017"],
  ] as const) {
    const reference = structure(text);
    assert.equal(reference.csl.type, "legislation", text);
    assert.deepEqual(
      reference.csl.issued,
      year === undefined ? undefined : { literal: year },
      text,
    );
  }
});

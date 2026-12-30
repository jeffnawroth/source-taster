// SPDX-License-Identifier: AGPL-3.0-or-later
// Synthetic witnesses: no qualification-set metadata.
// #535: search and comparison use the whole printed Reference.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { BibliographicSource } from "../src/bibliographic.ts";
import { developmentProfile } from "../src/comparison.ts";
import { defaultSearchSettings } from "../src/search-settings.ts";
import {
  createParser,
  type Csl,
  type StructuredReference,
} from "../src/structuring.ts";
import { matchText, printed, wordingOf } from "../src/text-match.ts";
import { createTextVerification } from "../src/text-verification.ts";
import type {
  CandidateDataSource,
  Evidence,
  RetrievedCandidate,
} from "../src/verification.ts";

const parser = createParser();
function parse(text: string): StructuredReference {
  const { references } = parser.structure(text);
  assert.equal(references.length, 1, text);
  return references[0]!;
}

const article =
  "Alphason, B., & Betamann, C. (2019). Synthetic lattice growth under slow cooling. Journal of Invented Materials, 14(3), 201–219.";
const articleRecord: Csl = {
  type: "article-journal",
  title: "Synthetic lattice growth under slow cooling",
  author: [
    { family: "Alphason", given: "Berta" },
    { family: "Betamann", given: "Carl" },
  ],
  issued: { literal: "2019" },
  "container-title": "Journal of Invented Materials",
  volume: "14",
  issue: "3",
  page: "201-219",
  DOI: "10.5555/lattice.1",
};
type Outage = "http-error" | "rate-budget" | "timeout";
type Answer = Csl[] | Outage;

async function verify(
  reference: StructuredReference,
  answers: Partial<Record<CandidateDataSource, Answer>> = {},
  options: {
    doi?: Evidence["outcome"];
    lookups?: Partial<Record<CandidateDataSource, Csl>>;
    /** Answers of the follow-up title or author search. */
    followUp?: Csl[];
  } = {},
) {
  const calls: string[] = [];
  const evidence = (
    source: Evidence["source"],
    operation: Evidence["operation"],
    outcome: Evidence["outcome"],
    reason?: string,
  ): Evidence => ({
    source,
    operation,
    outcome,
    ...(reason ? { reason } : {}),
    attempts: 1,
    durationMs: 0,
    observedAt: new Date(0).toISOString(),
  });
  const record = (
    source: CandidateDataSource,
    csl: Csl,
    origin: RetrievedCandidate["origin"],
  ): RetrievedCandidate => ({
    id: `${source}:${csl.DOI ?? csl.title}`,
    source,
    origin,
    retrievedAt: new Date(0).toISOString(),
    raw: {},
    csl,
  });
  const names = ["crossref", "openlibrary", "googlebooks", "openalex"] as const;
  const sources: BibliographicSource[] = names.map((name) => ({
    name,
    identifiers: name === "openlibrary" ? ["isbn"] : ["doi"],
    lookup: (kind) => {
      calls.push(`${name}:${kind}`);
      const csl = options.lookups?.[name];
      return Promise.resolve({
        ...(csl ? { candidate: record(name, csl, "doi") } : {}),
        evidence: evidence(name, kind, csl ? "candidate" : "no-record"),
      });
    },
    search: (_reference, kind) => {
      calls.push(`${name}:${kind}`);
      const found = options.followUp ?? [];
      return Promise.resolve({
        candidates: found.map((csl) => record(name, csl, kind)),
        evidence: evidence(
          name,
          kind,
          found.length ? "candidate" : "no-record",
        ),
      });
    },
    searchText: (text) => {
      calls.push(`${name}:text:${text}`);
      const answer = answers[name] ?? [];
      return Promise.resolve(
        typeof answer === "string"
          ? {
              candidates: [],
              evidence: evidence(name, "combined", "unavailable", answer),
            }
          : {
              candidates: answer.map((csl) => record(name, csl, "combined")),
              evidence: evidence(
                name,
                "combined",
                answer.length ? "candidate" : "no-record",
              ),
            },
      );
    },
  }));
  const result = await createTextVerification({
    sources,
    resolver: {
      resolve: () =>
        Promise.resolve(evidence("doi.org", "doi", options.doi ?? "exists")),
    },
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
  const best = result.candidates.find((c) => c.id === result.bestMatchId);
  return {
    result,
    asked: calls.map((c) => c.split(":", 2).join(":")),
    calls,
    deviating: (best?.fields ?? [])
      .filter(
        (f) =>
          f.agreement === false || (f.score && !f.score.fullAgreement) || false,
      )
      .map((f) => f.field),
  };
}

await test("the whole Reference text is searched, without links and list number", async () => {
  const { calls, result } = await verify(
    parse(`[7] ${article} https://doi.org/10.5555/lattice.1`),
    {},
    { lookups: {} },
  );
  assert.equal(
    calls.find((c) => c.startsWith("crossref:text:")),
    `crossref:text:${article}`,
  );
  // The DOI exists, but no record of it was found: no Not found.
  assert.equal(result.verdict, "not-verifiable");
  assert.deepEqual(result.reasons, ["identity-unresolved"]);
});

await test("an agreeing record is Correct and ends the search", async () => {
  const { result, asked, deviating } = await verify(parse(article), {
    crossref: [articleRecord],
  });
  assert.equal(result.verdict, "correct");
  assert.deepEqual(result.reasons, ["identified"]);
  assert.equal(result.bestMatchId, "crossref:10.5555/lattice.1");
  assert.equal(result.identity.kind, "independent-bibliography");
  assert.deepEqual(asked, ["crossref:text"]);
  assert.deepEqual(deviating, []);
});

for (const [field, from, to] of [
  ["issued", "(2019)", "(2016)"],
  ["volume", "14(3)", "17(3)"],
  ["page", "201–219", "301–319"],
  ["title", "slow cooling", "rapid cooling"],
  ["author", "Betamann, C.", "Gammafeld, C."],
] as const)
  await test(`a wrong ${field} is a visible deviation`, async () => {
    const { result, deviating } = await verify(
      parse(article.replace(from, to)),
      { crossref: [articleRecord], openalex: [articleRecord] },
    );
    assert.equal(result.verdict, "exists-with-deviations");
    assert.deepEqual(result.reasons, ["fields-differ"]);
    assert.deepEqual(deviating, [field]);
  });

await test("an unknown article is Not found once Crossref and OpenAlex answered", async () => {
  const { result, asked } = await verify(parse(article));
  assert.equal(result.verdict, "not-found");
  assert.deepEqual(result.reasons, ["search-completed"]);
  // A clear journal article needs no book catalogue.
  assert.deepEqual(asked, ["crossref:text", "openalex:text"]);
});

await test("an outage or spent budget of a responsible source never gives Not found", async () => {
  for (const source of ["crossref", "openalex"] as const)
    for (const outage of ["http-error", "rate-budget", "timeout"] as const) {
      const { result } = await verify(parse(article), { [source]: outage });
      assert.equal(result.verdict, "not-verifiable", `${source} ${outage}`);
      assert.deepEqual(result.reasons, ["insufficient-search"]);
      assert.deepEqual(result.failedSources, [source]);
    }
  const both = await verify(parse(article), {
    crossref: "http-error",
    openalex: "http-error",
  });
  assert.deepEqual(both.result.reasons, ["sources-unavailable"]);
});

await test("a similar record keeps an article from being Not found", async () => {
  const { result } = await verify(parse(article), {
    crossref: [
      {
        ...articleRecord,
        title: "Synthetic lattice growth under slow light",
        volume: "9",
        page: "11-19",
      },
    ],
  });
  assert.equal(result.verdict, "not-verifiable");
  assert.deepEqual(result.reasons, ["ambiguous-identity"]);
});

const book =
  "Deltaberg, E. (2015). The invented history of paper lanterns. Imaginary Press.";
await test("an unknown work outside journals and proceedings is never Not found", async () => {
  for (const text of [
    book,
    "Deltaberg, E. (2015). Paper lantern use in small towns (Doctoral dissertation, University of Nowhere).",
    "Institute of Synthetic Studies. (2020). Annual report on paper lanterns (Report No. 12). Institute of Synthetic Studies.",
    "Deltaberg, E. (2021). How paper lanterns are made. Retrieved from https://lanterns.example/how",
  ]) {
    const { result } = await verify(parse(text));
    assert.equal(result.verdict, "not-verifiable", text);
    assert.deepEqual(result.reasons, ["outside-coverage"], text);
  }
});

await test("a book that a catalogue holds is judged like any other work", async () => {
  const record: Csl = {
    type: "book",
    title: "The invented history of paper lanterns",
    author: [{ family: "Deltaberg", given: "Emil" }],
    issued: { literal: "2015" },
    publisher: "Imaginary Press",
  };
  const found = await verify(parse(book), { openlibrary: [record] });
  assert.equal(found.result.verdict, "correct");
  const wrongYear = await verify(parse(book.replace("2015", "2003")), {
    openlibrary: [record],
  });
  assert.equal(wrongYear.result.verdict, "exists-with-deviations");
  assert.deepEqual(wrongYear.deviating, ["issued"]);
});

await test("a containing book does not confirm the chapter cited from it", async () => {
  const { result } = await verify(
    parse(
      "Epsilonsen, F. (2012). Invented glass blowing. In G. Zetaholm (Ed.), Handbook of synthetic crafts (pp. 33–58). Imaginary Press.",
    ),
    {
      crossref: [
        {
          type: "book",
          title: "Handbook of synthetic crafts",
          author: [{ family: "Epsilonsen", given: "Frida" }],
          issued: { literal: "2012" },
          publisher: "Imaginary Press",
        },
      ],
    },
  );
  assert.notEqual(result.verdict, "correct");
});

await test("one work's title with another work's authors is a Mixed citation", async () => {
  const other: Csl = {
    ...articleRecord,
    title: "Unrelated thermal probes of soft gels",
    DOI: "10.5555/gels.2",
  };
  const titled: Csl = {
    type: "article-journal",
    title: "Invented tidal rhythms in shallow basins",
    author: [{ family: "Etawald", given: "Hanna" }],
    issued: { literal: "2008" },
    "container-title": "Synthetic Oceanography",
    volume: "3",
    page: "1-9",
    DOI: "10.5555/tides.3",
  };
  const { result } = await verify(
    parse(article.replace(articleRecord.title!, titled.title!)),
    { crossref: [other] },
    { followUp: [titled] },
  );
  assert.equal(result.verdict, "mixed-citation");
  assert.deepEqual(result.reasons, ["mixed-components"]);
});

await test("a DOI that does not exist is a DOI conflict and shows the meant work", async () => {
  const { result, asked } = await verify(
    parse(`${article} https://doi.org/10.5555/typo.9`),
    { crossref: [articleRecord] },
    { doi: "nonexistent" },
  );
  assert.equal(result.verdict, "doi-conflict");
  assert.deepEqual(result.reasons, ["doi-nonexistent"]);
  assert.equal(result.bestMatchId, "crossref:10.5555/lattice.1");
  assert.deepEqual(asked, ["crossref:text"]);
});

await test("a DOI of another work is a DOI conflict", async () => {
  const { result } = await verify(
    parse(`${article} https://doi.org/10.5555/gels.2`),
    { crossref: [articleRecord] },
    {
      lookups: {
        crossref: {
          type: "article-journal",
          title: "Unrelated thermal probes of soft gels",
          author: [{ family: "Thetafors", given: "Ingrid" }],
          issued: { literal: "2001" },
          "container-title": "Gel Fictions",
          volume: "88",
          page: "7-8",
          DOI: "10.5555/gels.2",
        },
      },
    },
  );
  assert.equal(result.verdict, "doi-conflict");
  assert.deepEqual(result.reasons, ["foreign-doi"]);
});

await test("a detail the record lacks is checked against the DOI's second record", async () => {
  const { volume: _, ...withoutVolume } = articleRecord;
  const confirmed = await verify(
    parse(article),
    { crossref: [withoutVolume] },
    { lookups: { openalex: articleRecord } },
  );
  assert.equal(confirmed.result.verdict, "correct");
  assert.ok(confirmed.asked.includes("openalex:doi"));
  const contradicted = await verify(
    parse(article),
    { crossref: [withoutVolume] },
    { lookups: { openalex: { ...articleRecord, volume: "41" } } },
  );
  assert.equal(contradicted.result.verdict, "exists-with-deviations");
  assert.deepEqual(contradicted.deviating, ["volume"]);
});

await test("fields a person entered or edited replace the original text", () => {
  const parsed = parse(article);
  assert.equal(wordingOf(parsed).text, article);
  const edited = wordingOf({
    ...parsed,
    structuring: { path: "user", version: "synthetic" },
    csl: { ...parsed.csl, title: "A corrected title" },
  });
  assert.match(edited.text, /A corrected title/u);
  assert.doesNotMatch(edited.text, /slow cooling/u);
  assert.equal(edited.contribution, true);
});

await test("text rules name what the printed Reference says about a record", () => {
  const match = (text: string, csl = articleRecord) =>
    matchText(printed(wordingOf(parse(text)).text), {
      id: "x",
      source: "crossref",
      origin: "combined",
      retrievedAt: "",
      raw: {},
      csl,
    });
  assert.equal(match(article).exact, true);
  const year = match(article.replace("2019", "2016"));
  assert.equal(year.identified, true);
  assert.equal(year.exact, false);
  assert.equal(year.details.issued, "differs");
  const foreign = match(article, {
    type: "article-journal",
    title: "Gel fictions of the north",
    author: [{ family: "Thetafors", given: "Ingrid" }],
    issued: { literal: "2001" },
  });
  assert.equal(foreign.identified, false);
  assert.equal(foreign.near, false);
});

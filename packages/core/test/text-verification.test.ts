// SPDX-License-Identifier: AGPL-3.0-or-later
// Synthetic witnesses: no qualification-set metadata.
// #535: search and comparison use the whole printed Reference.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Csl } from "../src/structuring.ts";
import {
  matchText,
  printed,
  withoutAddresses,
  wordingOf,
} from "../src/text-match.ts";
import {
  article,
  articleRecord,
  parse,
  parser,
  verify,
} from "./support/text-verification.ts";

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

await test("an article is Not found when another work stands at its place", async () => {
  const { result } = await verify(parse(article), {
    crossref: [
      {
        ...articleRecord,
        title: "Migrating herons and the autonomy of ponds",
        author: [{ family: "Zetaholm", given: "Emil" }],
      },
    ],
  });
  assert.equal(result.verdict, "not-found");
  assert.deepEqual(result.reasons, ["search-completed"]);
  // Cited without its title, the article itself may stand there.
  const untitled = await verify(
    parse("OMEGA Collaboration, J. Invented Mater. 14, 201 (2019)."),
    { crossref: [articleRecord] },
  );
  assert.deepEqual(untitled.result.reasons, ["ambiguous-identity"]);
});

const chapter =
  "Epsilonsen, F. (2012). Invented glass blowing. In G. Zetaholm (Ed.), Handbook of synthetic crafts (pp. 33–58). Imaginary Press.";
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

await test("a DOI that a line break cut never proves a false DOI", async () => {
  // The forms the text allows, and the one that the resolver knows.
  for (const [cited, real] of [
    ["10.5555/lattice-\n2019.1", "10.5555/lattice-2019.1"],
    ["10.5555/lattice.\n2019.1", "10.5555/lattice.2019.1"],
    ["10.5555/lattice.1https://lanterns.example/a", "10.5555/lattice.1"],
    ["10.5555/lattice.1 Accessed 3 May 2020", "10.5555/lattice.1"],
    ["10.5555%2Flattice.1", "10.5555/lattice.1"],
  ] as const) {
    const record = { ...articleRecord, DOI: real };
    const { result, deviating } = await verify(
      parse(`${article} https://doi.org/${cited}`),
      { crossref: [record] },
      { doi: (doi) => (doi === real ? "exists" : "nonexistent") },
    );
    assert.equal(result.verdict, "correct", cited);
    assert.deepEqual(deviating, [], cited);
  }
  // The end of the DOI is lost, so no form of it exists.
  const cut = parse(`${article} https://doi.org/10.5555/lattice-\nab.`);
  // Its lone last line is taken for the number of a page.
  const lone = parse(`${article} https://doi.org/10.5555/lattice-\n8`);
  for (const reference of [cut, lone]) {
    const lost = await verify(
      reference,
      { crossref: [articleRecord] },
      { doi: "nonexistent" },
    );
    assert.equal(lost.result.verdict, "correct", reference.originalText);
  }
  // One form names another work, but the record confirms the other form.
  const { result: both } = await verify(
    parse(`${article} https://doi.org/10.5555/lattice-\n2019.1`),
    { crossref: [{ ...articleRecord, DOI: "10.5555/lattice" }] },
    {
      lookups: {
        crossref: {
          type: "article-journal",
          title: "Unrelated thermal probes of soft gels",
          author: [{ family: "Thetafors", given: "Ingrid" }],
          issued: { literal: "2001" },
          DOI: "10.5555/lattice-2019.1",
        },
      },
    },
  );
  assert.equal(both.verdict, "correct");
  // Without a match the work stays as open as without a DOI.
  const unknown = await verify(cut, {}, { doi: "nonexistent" });
  assert.equal(unknown.result.verdict, "not-found");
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

const outOfScope = [
  "Deltaberg, Emil. The invented history of paper lanterns. Berlin: Imaginary Press, 2015, 320 pp.",
  "Deltaberg, E.: Die erfundene Geschichte der Papierlaterne. Musterverlag, Berlin 2015, 320 S.",
  "Deltaberg, E.: Papierlaternen in kleinen Städten. Masterarbeit, Universität Nirgendwo, 2012, 120 S.",
  "Institute of Synthetic Studies. Annual lantern numbers. Nowhere: Institute of Synthetic Studies, March 12, 2018.",
  "Deltaberg, E. How paper lanterns are made. Lantern Blog, May 4, 2021.",
  "Deltaberg, E. Wie Papierlaternen entstehen. Laternenblog. Abgerufen am 12. März 2019, 14:30 Uhr.",
  "Deltaberg, E. (1995). The Harbourtown Conference and its aftermath. Imaginary Press.",
  "Deltaberg, E. (2001). In Lantern Fields: Paper crafts 1914–1918. Imaginary Press.",
  "Deltaberg, E. The invented history of paper lanterns, vol. 2, 2015. Imaginary Press.",
  "Deltaberg, E. (2015). The invented history of paper lanterns (3rd ed., Vol. 2, pp. 1-450). Imaginary Press.",
  "Deltaberg, E. (2015). 10,000 years of paper lanterns. Imaginary Press.",
  "Deltaberg, E. (2015). The invented history of paper lanterns. Imaginary Press. ISBN 978-3-16-148410-0.",
];
await test("numbers of books, theses, reports and web pages are no volume and page", () => {
  for (const text of outOfScope) {
    const wording = wordingOf(parse(text));
    assert.equal(wording.contribution, false, text);
    assert.equal(wording.journalArticle, false, text);
  }
  const preprint = wordingOf(
    parse("Alphason, B. Invented lattices. arXiv:2101.01234, 2021."),
  );
  assert.equal(preprint.contribution, false);
  for (const text of [
    article,
    "Alphason, B. Synthetic lattice growth. J. Inv. Mater. 2019, 14, 201–219.",
    "Alphason B, Betamann C. Synthetic lattice growth. J Inv Mater. 2019;14(3):201-19.",
    "Alphason, B. “Synthetic Lattice Growth.” Journal of Invented Materials, vol. 14, no. 3, 2019, pp. 201–19.",
    "Epsilonsen, F. (2012). Invented glass blowing. In G. Zetaholm (Ed.), Handbook of synthetic crafts (3rd ed., Vol. 2, pp. 33–58). Imaginary Press.",
    "Epsilonsen, F. Invented glass blowing. In Proceedings of the Second Lantern Conference, 2012.",
  ])
    assert.equal(wordingOf(parse(text)).contribution, true, text);
});

await test("a court decision asks no Data source", async () => {
  for (const text of [
    "BGH, Urteil vom 12. März 2018 – III ZR 12/17, NJW 2018, 1234.",
    "OLG Nirgendwo, Beschluss vom 3. Mai 2019, 4 U 12/18, NJW 2019, 55.",
    "Lanternson v. Papermaker, 410 U.S. 113 (1973).",
  ]) {
    const { result, asked } = await verify(parse(text));
    assert.deepEqual(result.reasons, ["outside-coverage"], text);
    assert.deepEqual(asked, [], text);
  }
});

await test("no web or e-mail address reaches a Data source", async () => {
  for (const address of [
    "https://lanterns.example.org/how?session=SECRET123",
    "lanterns.example.org/how?session=SECRET123",
    "www.example.org/SECRET123",
    "ftp://example.org/SECRET123",
    "https: //example.org/SECRET123",
    "https://lanterns.example.org/how?\nsession=SECRET123",
    "https://lanterns.example.org/how\n?session=SECRET123",
    "https://lanterns.example.org/a-\nSECRET123",
    "SECRET123@example.org",
    "SECRET123 (at) example.org",
    "SECRET123@ example.org",
    "SECRET123 [at] example [dot] org",
    "mailto:SECRET123@example.org",
    "SECRET123 at example.org",
    "https://example.org/files/\nSECRET123/lamps.pdf",
    "https://example.org /SECRET123",
    "/Users/SECRET123/lamps.pdf",
    "~/SECRET123/lamps.pdf",
    "C:\\Users\\SECRET123\\lamps.pdf",
    "\\\\server\\SECRET123",
    "file:///SECRET123/lamps.pdf",
  ]) {
    const { calls } = await verify(parse(`${article} ${address}`));
    assert.ok(calls.length > 0);
    for (const call of calls)
      assert.doesNotMatch(call, /SECRET123|example/u, address);
    assert.match(calls[0]!, /Synthetic lattice growth/u);
  }
  for (const number of [
    "Tel. 030 1234567",
    "+49 30 1234567",
    "ORCID: 0000-0002-1825-0097",
  ])
    assert.equal(withoutAddresses(`Lamps ${number}`).trim(), "Lamps", number);
  for (const title of [
    "Amazon.com and the lantern trade",
    "Phys.Rev.Lett",
    "Lamps and/or lanterns at sea",
  ])
    assert.equal(withoutAddresses(title), title);
});

await test("a title behind a long author list is searched first", async () => {
  const authors = Array.from(
    { length: 40 },
    (_, i) => `Name${"abcdefghij"[i % 10]!.repeat(3)}, A. B.`,
  ).join(", ");
  const { calls } = await verify(
    parse(article.replace("Alphason, B., & Betamann, C.", `${authors}`)),
  );
  assert.match(calls[0]!, /^crossref:text:Synthetic lattice growth/u);
});

await test("a long author list is read in linear time", () => {
  const names = Array.from(
    { length: 60 },
    (_, i) => `Name${"abcdefghij"[i % 10]!}`,
  );
  const rest =
    "(2019). Synthetic lattice growth. Journal of Invented Materials, 14(3), 201–219.";
  const start = performance.now();
  for (const text of [
    `${names.map((n) => `${n}, A. B.`).join(", ")}, & Last, C. ${rest}`,
    `${names.map((n) => `${n}, A. B.`).join(", ")}, … Last, C. ${rest}`,
    `${names.map((n) => `${n}, A.B.`).join(", ")} and Last, C. ${rest}`,
    `${names.map((n) => `${n}, A. B.`).join("; ")}; Last ${rest}`,
    `${names.map((n) => `A. B. ${n}`).join(", ")} & C. Last ${rest}`,
    `${names.map((n) => `${n} AB`).join(", ")}, Last ${rest}`,
  ])
    parser.structure(text);
  assert.ok(performance.now() - start < 2000);
});

await test("a changed detail is a deviation although the text prints the record's", async () => {
  const cases: [string, string[]][] = [
    ["Betamann, C., & Alphason, B. (2019). Synthetic", ["author"]],
    ["Alphason, B., & Betamann, C. (2019). No synthetic", ["title"]],
  ];
  for (const [opening, fields] of cases) {
    const { result, deviating } = await verify(
      parse(
        article
          .replace("Alphason, B., & Betamann, C. (2019). Synthetic", opening)
          .replace("No Synthetic", "No synthetic"),
      ),
      { crossref: [articleRecord] },
    );
    assert.equal(result.verdict, "exists-with-deviations", opening);
    assert.deepEqual(deviating, fields, opening);
  }
  for (const text of [
    article.replace("cooling.", "cooling: no effect in living mice."),
    article.replace("2019", "2012") + " Retrieved March 3, 2019.",
  ]) {
    const { result } = await verify(parse(text), { crossref: [articleRecord] });
    assert.equal(result.verdict, "exists-with-deviations", text);
  }
  const volume = await verify(
    parse(
      "Alphason, Berta, and Carl Betamann. “Synthetic Lattice Growth under Slow Cooling.” Journal of Invented Materials, vol. 17, no. 3, 2019, pp. 201–19.",
    ),
    { crossref: [{ ...articleRecord, volume: "3" }] },
  );
  assert.equal(volume.result.verdict, "exists-with-deviations");
});

await test("a record without authors does not confirm the named ones", async () => {
  const { author, ...unnamed } = articleRecord;
  assert.ok(author);
  const alone = await verify(parse(article), { crossref: [unnamed] });
  assert.equal(alone.result.verdict, "exists-with-deviations");
  assert.deepEqual(alone.deviating, ["author"]);
  const confirmed = await verify(
    parse(article),
    { crossref: [unnamed] },
    { lookups: { openalex: articleRecord } },
  );
  assert.equal(confirmed.result.verdict, "correct");
});

await test("a short title inside a longer one names another work", async () => {
  const { result } = await verify(
    parse(
      "Deltaberg, E. (2015). Machine learning for the detection of invented lantern defects. Imaginary Press.",
    ),
    {
      openlibrary: [
        {
          type: "book",
          title: "Machine learning",
          author: [{ family: "Deltaberg", given: "Emil" }],
          issued: { literal: "2015" },
        },
      ],
    },
  );
  assert.equal(result.verdict, "not-verifiable");
});

await test("a missing search or lookup never gives Not found", async () => {
  const noWords = await verify(parse(article), { openalex: "no-words" });
  assert.equal(noWords.result.verdict, "not-verifiable");
  assert.deepEqual(noWords.result.reasons, ["insufficient-search"]);
  const disabled = await verify(parse(article), {}, { disabled: ["openalex"] });
  assert.equal(disabled.result.verdict, "not-verifiable");
  assert.deepEqual(disabled.result.reasons, ["insufficient-search"]);
  // Open Library is responsible for a chapter, but not for an article.
  for (const [text, verdict] of [
    [chapter, "not-verifiable"],
    [article, "not-found"],
  ] as const)
    assert.equal(
      (await verify(parse(text), {}, { disabled: ["openlibrary"] })).result
        .verdict,
      verdict,
    );
  for (const id of ["PMCID: PMC1234567", "arXiv:2101.01234"]) {
    const { result } = await verify(parse(`${article} ${id}`));
    assert.equal(result.verdict, "not-verifiable", id);
  }
  const isbn = parse(`${chapter} ISBN 978-3-16-148410-0.`);
  assert.equal((await verify(isbn)).result.verdict, "not-found");
  const unreadable = await verify(isbn, {}, { unreadableLookup: true });
  assert.deepEqual(unreadable.result.reasons, ["insufficient-search"]);
  const outage = await verify(parse(book), { crossref: "http-error" });
  assert.deepEqual(outage.result.reasons, ["insufficient-search"]);
});

await test("another spelling of the author or a translated title keeps the work open", async () => {
  const cases: [string, Csl][] = [
    [
      "Müllerson, B. (2019). Laternen im Winter. Journal of Invented Materials, 14(3), 201–219.",
      {
        ...articleRecord,
        title: "Lanterns in winter",
        author: [{ family: "Muellerson", given: "Berta" }],
      },
    ],
    [
      "Berghuis, E. van der (2019). Laternen im Winter. Journal of Invented Materials, 14(3), 201–219.",
      {
        ...articleRecord,
        title: "Lanterns in winter",
        author: [{ family: "van der Berghuis", given: "Emil" }],
      },
    ],
  ];
  for (const [text, csl] of cases) {
    const { result } = await verify(parse(text), { crossref: [csl] });
    assert.notEqual(result.verdict, "not-found", text);
    assert.notEqual(result.verdict, "correct", text);
  }
});

await test("a title that no search could hold is not Not found", async () => {
  const authors = Array.from(
    { length: 40 },
    (_, i) => `Name${"abcdefghij"[i % 10]!.repeat(3)}, A. B.`,
  ).join(", ");
  const reference = parse(
    article.replace("Alphason, B., & Betamann, C.", authors),
  );
  assert.equal((await verify(reference)).result.verdict, "not-found");
  const { title: _, ...untitled } = reference.csl;
  const { result } = await verify({ ...reference, csl: untitled });
  assert.equal(result.verdict, "not-verifiable");
  assert.deepEqual(result.reasons, ["insufficient-search"]);
});

await test("the search goes on while a record explains only a part", async () => {
  const text =
    "Deltaberg, E. (2015). The invented history of paper lanterns: Light and craft. Imaginary Press.";
  const record: Csl = {
    type: "book",
    title: "The invented history of paper lanterns",
    author: [{ family: "Deltaberg", given: "Emil" }],
    issued: { literal: "2015" },
    publisher: "Imaginary Press",
  };
  const partly = await verify(parse(text), { crossref: [record] });
  // OpenAlex allows the fewest searches a day, so it is spared here.
  assert.deepEqual(partly.asked, [
    "crossref:text",
    "openlibrary:text",
    "googlebooks:text",
  ]);
  const whole = {
    ...record,
    title: "The invented history of paper lanterns: Light and craft",
  };
  const { result, asked } = await verify(parse(text), {
    crossref: [record],
    openlibrary: [whole],
  });
  assert.equal(result.verdict, "correct");
  assert.deepEqual(asked, ["crossref:text", "openlibrary:text"]);
  // Somebody else's record of this title may hide the cited work.
  const other = await verify(parse(article), {
    crossref: [{ ...articleRecord, author: [{ family: "Zetaholm" }] }],
    openalex: [articleRecord],
  });
  assert.equal(other.result.verdict, "correct");
  assert.deepEqual(other.asked, ["crossref:text", "openalex:text"]);
  // The same title by somebody else of this surname: OpenAlex is asked.
  const namesake: Csl = {
    ...record,
    author: [{ family: "Deltaberg", given: "Xaver" }],
    issued: { literal: "1950" },
  };
  const later = await verify(parse(text.replace(": Light and craft", "")), {
    crossref: [namesake],
    openalex: [record],
  });
  assert.equal(later.result.verdict, "correct");
  assert.ok(later.asked.includes("openalex:text"));
});

await test("one work under two descriptions is no Mixed citation", async () => {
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
  const sibling: Csl = {
    ...articleRecord,
    title: "Unrelated thermal probes of soft gels",
    DOI: "10.5555/gels.2",
  };
  const text = article.replace(articleRecord.title!, titled.title!);
  const verdict = async (title: Csl, other: Csl, cited = text) =>
    (await verify(parse(cited), { crossref: [other, title] })).result.verdict;
  assert.equal(await verdict(titled, sibling), "mixed-citation");
  // Both records carry the same DOI.
  for (const [DOI, mixed] of [
    ["10.5555/gels.2", true],
    [titled.DOI!, false],
  ] as const) {
    const { result } = await verify(parse(text), {
      crossref: [titled],
      openalex: [{ ...sibling, DOI }],
    });
    assert.equal(result.verdict === "mixed-citation", mixed, DOI);
  }
  // The title is only the beginning of the printed one.
  assert.notEqual(
    await verdict({ ...titled, title: "Invented tidal rhythms" }, sibling),
    "mixed-citation",
  );
  // Year, volume and page belong to the title: only the names differ.
  assert.notEqual(
    await verdict(
      { ...titled, issued: { literal: "2019" }, volume: "14", page: "201-219" },
      sibling,
    ),
    "mixed-citation",
  );
});

await test("a DOI is foreign only beside the printed work itself", async () => {
  const reference = parse(`${article} https://doi.org/10.5555/gels.2`);
  const foreign: Csl = {
    type: "article-journal",
    title: "Unrelated thermal probes of soft gels",
    author: [{ family: "Thetafors", given: "Ingrid" }],
    issued: { literal: "2001" },
    DOI: "10.5555/gels.2",
  };
  const { result } = await verify(
    reference,
    { crossref: [{ ...articleRecord, author: [{ family: "Zetaholm" }] }] },
    { lookups: { crossref: foreign } },
  );
  assert.notEqual(result.verdict, "doi-conflict");
});

await test("the follow-up search carries no address either", async () => {
  const reference = parse(article);
  const { calls } = await verify(
    {
      ...reference,
      csl: {
        ...reference.csl,
        title: "Another lantern title https://lanterns.example/SECRET123",
      },
    },
    {
      crossref: [{ ...articleRecord, title: "Unrelated thermal probes" }],
    },
  );
  const followUp = calls.filter((c) => c.startsWith("crossref:title:"));
  assert.deepEqual(followUp, ["crossref:title:Another lantern title"]);
});

await test("a leading zero in the record is no deviation, another number is", async () => {
  const zeros = [
    { ...articleRecord, volume: "014", issue: "03", page: "0201-0219" },
  ];
  const same = await verify(parse(article), { crossref: zeros });
  assert.equal(same.result.verdict, "correct");
  for (const [from, to] of [
    ["14(3)", "14(8)"],
    ["14(3)", "17(3)"],
    ["201–219", "201–239"],
  ] as const) {
    const { result } = await verify(parse(article.replace(from, to)), {
      crossref: zeros,
      openalex: zeros,
    });
    assert.equal(result.verdict, "exists-with-deviations", to);
  }
});

await test("the German article 'die' may be left out of a shortened journal name", async () => {
  const cited = article.replace(
    "Journal of Invented Materials",
    "Arch Erf Werk",
  );
  const record = (name: string) => [
    { ...articleRecord, "container-title": name },
  ];
  const { result } = await verify(parse(cited), {
    crossref: record("Archiv für die erfundenen Werkstoffe"),
  });
  assert.equal(result.verdict, "correct");
  const other = record("Archiv für die alten Lampen");
  const { deviating } = await verify(parse(cited), {
    crossref: other,
    openalex: other,
  });
  assert.deepEqual(deviating, ["container-title"]);
});

await test("the word 'editor' beside a name names nobody else", async () => {
  const cited = (name: string) =>
    parse(
      `${name}, Berta, editor. Synthetic Lattice Growth under Slow Cooling. Lantern Press, 2019, https://doi.org/10.5555/lattice.9.`,
    );
  const book: Csl = {
    type: "book",
    title: "Synthetic Lattice Growth under Slow Cooling",
    author: [{ family: "Alphason", given: "Berta" }],
    issued: { literal: "2019" },
    publisher: "Lantern Press",
    DOI: "10.5555/lattice.9",
  };
  const options = { lookups: { crossref: book, openalex: book } };
  const { result } = await verify(cited("Alphason"), {}, options);
  assert.equal(result.verdict, "correct");
  const other = await verify(cited("Gammafeld"), {}, options);
  assert.notEqual(other.result.verdict, "correct");
});

await test("hyphenated initials belong to the name in every style", () => {
  const authors = [
    { family: "Alphason", given: "B.-C." },
    { family: "Betamann", given: "D. E." },
  ];
  for (const text of [
    "Alphason, B.-C.; Betamann, D. E. Synthetic Lattice Growth. J. Inv. Mater. 2019, 14, 201–219.",
    "B.-C. Alphason and D. E. Betamann, “Synthetic lattice growth,” J. Inv. Mater., vol. 14, no. 3, pp. 201–219, 2019.",
    "Alphason, B.-C., Betamann, D. E.: Synthetic lattice growth. J. Inv. Mater. 14(3), 201–219 (2019).",
  ]) {
    const { csl } = parse(text);
    assert.deepEqual(csl.author, authors, text);
    assert.equal(csl.title?.toLowerCase(), "synthetic lattice growth", text);
  }
  const { csl } = parse(
    "Alphason B-C, Betamann DE. Synthetic lattice growth. J Inv Mater. 2019;14(3):201-219.",
  );
  assert.deepEqual(csl.author, [
    { family: "Alphason", given: "B-C" },
    { family: "Betamann", given: "DE" },
  ]);
});

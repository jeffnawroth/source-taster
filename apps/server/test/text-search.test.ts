// SPDX-License-Identifier: AGPL-3.0-or-later
// #535: a Check searches with the whole printed Reference and derives its
// Verdict from it. Real PG and public HTTP/SSE only; every provider is a
// loopback fixture and every work is invented.
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { CheckResponse } from "@source-taster/contract-verification";
import { readSseFrames } from "@source-taster/contract-verification/client";
import { startTestService } from "./support/service.ts";
import { guardWorkIsolation } from "./support/work-isolation.ts";
import { startDoiFixtures } from "./support/doi-fixtures.ts";
import {
  commerceCatalogPath,
  emptyCommerceCatalog,
} from "../scripts/empty-commerce-catalog.ts";
// @ts-expect-error -- plain JavaScript for the stack test, without types.
import { syntheticReference as stackReference } from "./single-host/operational-checks.mjs";

const syntheticReference = stackReference as {
  originalText: string;
  fields: Record<string, unknown>;
};
type Fixture = Awaited<ReturnType<typeof startDoiFixtures>>;
let crossref: Fixture,
  openalex: Fixture,
  openlibrary: Fixture,
  googlebooks: Fixture,
  commerce: Fixture;
let service: Awaited<ReturnType<typeof startTestService>>;
guardWorkIsolation({ appUrl: () => service.appUrl, mode: "serve" });
/** The requested URLs undecoded: the printed text may contain "&". */
const urls = new Map<Fixture, URL[]>();
const all = () => [crossref, openalex, openlibrary, googlebooks];

beforeAll(async () => {
  [crossref, openalex, openlibrary, googlebooks, commerce] = await Promise.all([
    startDoiFixtures(),
    startDoiFixtures(),
    startDoiFixtures(),
    startDoiFixtures(),
    startDoiFixtures(),
  ]);
  service = await startTestService(
    Number(process.env.SOURCE_TASTER_TEST_TEXT_SEARCH_PORT ?? 24886),
    0,
    {
      ...crossref.env,
      SOURCE_TASTER_BIBLIOGRAPHIC_PREVIEW: "uncalibrated",
      SOURCE_TASTER_OPENALEX_ENABLED: "true",
      SOURCE_TASTER_OPENALEX_BASE_URL:
        openalex.env.SOURCE_TASTER_CROSSREF_BASE_URL,
      SOURCE_TASTER_OPENLIBRARY_ENABLED: "true",
      SOURCE_TASTER_OPENLIBRARY_BASE_URL:
        openlibrary.env.SOURCE_TASTER_CROSSREF_BASE_URL,
      SOURCE_TASTER_GOOGLEBOOKS_ENABLED: "true",
      SOURCE_TASTER_GOOGLEBOOKS_API_KEY: "synthetic-books-key",
      // Google Books is asked only while the service sells nothing (#483).
      SOURCE_TASTER_COMMERCE_ORIGIN:
        commerce.env.SOURCE_TASTER_CROSSREF_BASE_URL,
      SOURCE_TASTER_GOOGLEBOOKS_BASE_URL:
        googlebooks.env.SOURCE_TASTER_CROSSREF_BASE_URL,
    },
  );
});
afterAll(async () => {
  await service?.stop();
  await Promise.all([...all(), commerce].map((f) => f?.stop()));
});
beforeEach(() => {
  for (const f of all()) {
    f.reset();
    f.requests.length = 0;
    const requested: URL[] = [];
    urls.set(f, requested);
    f.route((url) => void requested.push(url));
  }
  commerce.respond(commerceCatalogPath, 200, emptyCommerceCatalog);
  crossref.respond("/works", 200, { message: { items: [] } });
  openalex.respond("/works", 200, { results: [] });
  openlibrary.respond("/search.json", 200, { numFound: 0, docs: [] });
  googlebooks.respond("/books/v1/volumes", 200, { totalItems: 0 });
});

async function check(input: string | typeof syntheticReference) {
  const response = await fetch(`${service.apiUrl}/v1/checks`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(
      typeof input === "string" ? { text: input } : { references: [input] },
    ),
  });
  expect(response.status, await response.clone().text()).toBe(201);
  const { id } = CheckResponse.parse(await response.json()).data;
  const stream = await fetch(`${service.apiUrl}/v1/checks/${id}/events`, {
    signal: AbortSignal.timeout(40000),
  });
  // The stream closes when the Check has ended.
  for await (const frame of readSseFrames(stream.body!)) void frame;
  const snapshot = CheckResponse.parse(
    await (await fetch(`${service.apiUrl}/v1/checks/${id}`)).json(),
  ).data;
  expect(snapshot.references).toHaveLength(1);
  const { outcome } = snapshot.references[0]!;
  if (outcome.kind !== "verdict") throw new Error("Expected Verdict");
  return outcome;
}
const asked = (f: Fixture, name: string) =>
  urls.get(f)!.flatMap((url) => url.searchParams.getAll(name));

const article =
  "Alphason, B., & Betamann, C. (2019). Synthetic lattice growth under slow cooling. Journal of Invented Materials, 14(3), 201–219.";
const record = {
  DOI: "10.5555/synthetic.lattice",
  title: ["Synthetic lattice growth under slow cooling"],
  author: [
    { family: "Alphason", given: "Bea" },
    { family: "Betamann", given: "Cy" },
  ],
  issued: { "date-parts": [[2019]] },
  "container-title": ["Journal of Invented Materials"],
  volume: "14",
  issue: "3",
  page: "201-219",
  type: "journal-article",
};

it("sends the printed article to Crossref and its words to OpenAlex, and gives Not found when both know nothing", async () => {
  const result = await check(article);
  expect(result.verdict).toBe("not-found");
  expect(result.reasons).toEqual(["search-completed"]);
  expect(asked(crossref, "query.bibliographic")).toEqual([article]);
  const [filter] = asked(openalex, "filter");
  expect(filter).toMatch(/^title\.search:[\p{L}\p{N}|]+$/u);
  expect(filter).toContain("lattice");
  // A clear journal article needs neither book catalogue.
  expect(openlibrary.requests).toHaveLength(0);
  expect(googlebooks.requests).toHaveLength(0);
});

it("does not send web or e-mail addresses", async () => {
  await check(
    `${article} https://journal.example.org/14/3?session=abc alphason@example.org`,
  );
  for (const f of all())
    for (const { path } of f.requests)
      expect(path).not.toMatch(/example\.org|session/u);
});

it("asks all four sources for a chapter and forms no search operator from its punctuation", async () => {
  const result = await check(
    'Alphason, B. (2018). "Not" OR never: (invented) harbours & canals. In C. Betamann (Ed.), Handbook of synthetic waterways (pp. 88–104). Invented Press.',
  );
  expect(result.verdict).toBe("not-found");
  expect(crossref.requests.length).toBeGreaterThan(0);
  expect(openalex.requests.length).toBeGreaterThan(0);
  const [catalogue] = asked(openlibrary, "q");
  expect(catalogue).toMatch(
    /^title:\([\p{L}\p{N} ]+\) AND author_name:\([\p{L}\p{N} ]+\)$/u,
  );
  const [volumes] = asked(googlebooks, "q");
  expect(volumes).toMatch(/harbours/u);
  expect(volumes).not.toMatch(/["():&|]|\bOR\b|\bAND\b/u);
});

it("never gives Not found for a book without a match", async () => {
  const result = await check(
    "Alphason, B. (2018). A history of invented harbours. Invented Press.",
  );
  expect(result.verdict).toBe("not-verifiable");
  expect(result.reasons).toEqual(["outside-coverage"]);
  expect(result.failedSources).toEqual([]);
});

// The single-host stack test runs without fixtures and relies on this.
it("asks no Data source for the synthetic court decision of the stack test", async () => {
  const result = await check(syntheticReference);
  expect(result.verdict).toBe("not-verifiable");
  expect(result.reasons).toEqual(["outside-coverage"]);
  expect(result.evidence).toEqual([]);
  for (const f of all()) expect(f.requests).toHaveLength(0);
});

it.each([
  ["Crossref", () => crossref],
  ["OpenAlex", () => openalex],
])("never gives Not found while %s is unavailable", async (_, fixture) => {
  fixture().respond("/works", 503, {});
  const result = await check(article);
  expect(result.verdict).toBe("not-verifiable");
  expect(result.failedSources).toHaveLength(1);
});

it("reads an OpenAlex work whose record leaves out a name or its volume", async () => {
  openalex.respond("/works", 200, {
    results: [
      {
        id: "https://openalex.org/W78000009",
        doi: "https://doi.org/10.5555/synthetic.lattice",
        title: "Synthetic lattice growth under slow cooling",
        publication_year: 2019,
        type: "article",
        authorships: [
          { author: { display_name: "Bea Alphason" } },
          { author: { display_name: null } },
        ],
        biblio: null,
      },
    ],
  });
  const result = await check(article);
  expect(result.verdict).toBe("exists-with-deviations");
  expect(result.failedSources).toEqual([]);
});

it("judges a found work by its printed details", async () => {
  crossref.respond("/works", 200, { message: { items: [record] } });
  expect((await check(article)).verdict).toBe("correct");
  const deviating = await check(article.replace("14(3)", "41(3)"));
  expect(deviating.verdict).toBe("exists-with-deviations");
  expect(deviating.reasons).toEqual(["fields-differ"]);
});

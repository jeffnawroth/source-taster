// SPDX-License-Identifier: AGPL-3.0-or-later
// Public /v1 seam: real processes/PostgreSQL, external HTTP fixtures only.
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { createPrisma } from "../src/db/prisma.ts";
import { verificationSnapshot } from "../src/exports/snapshot.ts";
import { readFile } from "node:fs/promises";
import {
  CheckResponse,
  type CreateCheckRequest,
  type VerdictResult,
} from "@source-taster/contract-verification";
import { readSseFrames } from "@source-taster/contract-verification/client";
import { startTestService } from "./support/service.ts";
import { guardWorkIsolation } from "./support/work-isolation.ts";
import { startDoiFixtures } from "./support/doi-fixtures.ts";
type Csl = Extract<
  CreateCheckRequest,
  { references: unknown }
>["references"][number]["fields"];
let ol: Awaited<ReturnType<typeof startDoiFixtures>>;
let gb: typeof ol;
let commerce: typeof ol;
let oa: typeof ol;
let cr: typeof ol;
let service: Awaited<ReturnType<typeof startTestService>>;
// One worker serves every test of this file: each must finish its own work and
// no worker may serve a Check an earlier test created (#150).
guardWorkIsolation({ appUrl: () => service.appUrl, mode: "serve" });
let isbnFixture: unknown;
beforeAll(async () => {
  [ol, gb, oa, cr, commerce] = await Promise.all([
    startDoiFixtures(),
    startDoiFixtures(),
    startDoiFixtures(),
    startDoiFixtures(),
    startDoiFixtures(),
  ]);
  isbnFixture = JSON.parse(
    await readFile(
      new URL(
        "./fixtures/books/synthetic-openlibrary-isbn.json",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  service = await startTestService(
    Number(process.env.SOURCE_TASTER_TEST_BOOK_PORT ?? 24879),
    0,
    {
      ...cr.env,
      SOURCE_TASTER_BIBLIOGRAPHIC_PREVIEW: "uncalibrated",
      SOURCE_TASTER_TEST_FIELD_SEARCH: "true",
      SOURCE_TASTER_OPENALEX_ENABLED: "true",
      SOURCE_TASTER_OPENALEX_BASE_URL: oa.env.SOURCE_TASTER_CROSSREF_BASE_URL,
      SOURCE_TASTER_OPENLIBRARY_ENABLED: "true",
      SOURCE_TASTER_OPENLIBRARY_CONTACT: "catalog-tests@source-taster.test",
      SOURCE_TASTER_OPENLIBRARY_BASE_URL:
        ol.env.SOURCE_TASTER_CROSSREF_BASE_URL,
      SOURCE_TASTER_GOOGLEBOOKS_ENABLED: "true",
      SOURCE_TASTER_GOOGLEBOOKS_API_KEY: "synthetic-books-key",
      SOURCE_TASTER_COMMERCE_ORIGIN:
        commerce.env.SOURCE_TASTER_CROSSREF_BASE_URL,
      SOURCE_TASTER_GOOGLEBOOKS_BASE_URL:
        gb.env.SOURCE_TASTER_CROSSREF_BASE_URL,
    },
  );
});
afterAll(async () => {
  await service?.stop();
  await Promise.all([ol, gb, oa, cr, commerce].map((s) => s?.stop()));
});
beforeEach(() => {
  for (const source of [ol, gb, oa, cr, commerce]) {
    source.reset();
    source.requests.length = 0;
  }
  commerce.respond("/v1/commerce/catalog", 200, catalog());
  ol.respond("/api/books", 200, {});
  ol.respond("/search.json", 200, { docs: [] });
  gb.respond("/books/v1/volumes", 200, { totalItems: 0 });
  oa.respond("/works", 200, { results: [] });
  cr.respond("/works", 200, { message: { items: [] } });
});
const catalog = (packs: unknown[] = [], pro: unknown[] = []) => ({
  quota: null,
  data: {
    packs,
    pro,
    legal: { version: "", terms: "", consent: "", withdrawal: "" },
  },
});
const book: Csl = {
  type: "book",
  title: "Catalog routing witness",
  author: [{ family: "Example" }, { family: "Witness" }],
  issued: { literal: "1988" },
  ISBN: "978-0-00-000001-9",
  publisher: "Fixture Press",
};
async function run(fields: Csl): Promise<VerdictResult> {
  const response = await fetch(`${service.apiUrl}/v1/checks`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      references: [{ originalText: "Book route witness", fields }],
    }),
  });
  expect(response.status).toBe(201);
  const check = CheckResponse.parse(await response.json()).data;
  const stream = await fetch(`${service.apiUrl}/v1/checks/${check.id}/events`, {
    signal: AbortSignal.timeout(40000),
  });
  for await (const frame of readSseFrames(stream.body!)) JSON.parse(frame.data);
  const snapshot = CheckResponse.parse(
    await (await fetch(`${service.apiUrl}/v1/checks/${check.id}`)).json(),
  ).data;
  const outcome = snapshot.references[0]!.outcome;
  if (outcome.kind !== "verdict") throw new Error("Expected Verdict");
  return outcome;
}
it("identifies a book by its exact ISBN from the synthetic Open Library edition and stops", async () => {
  ol.respond("/api/books", 200, isbnFixture);
  const result = await run(book);
  expect(result.verdict).toBe("correct");
  expect(result.identity.kind).toBe("supplied-identifier");
  expect(result.candidates).toMatchObject([
    {
      source: "openlibrary",
      origin: "isbn",
      slot: 1,
      identifiers: ["isbn:9780000000019"],
      csl: { title: "Catalog routing witness" },
    },
  ]);
  expect(gb.requests).toHaveLength(0);
  expect(oa.requests).toHaveLength(0);
  expect(cr.requests).toHaveLength(0);
});
it("keeps live-only response data out of persisted Quality gate Verdicts", async () => {
  await service.restart({ SOURCE_TASTER_QUALITY_LIVE_ROUTES: "openlibrary" });
  try {
    ol.respond("/api/books", 200, isbnFixture);
    const result = await run(book);
    expect(result.verdict).toBe("correct");
    expect(result.candidates).toMatchObject([
      {
        source: "openlibrary",
        raw: null,
        csl: { title: "Catalog routing witness" },
      },
    ]);
  } finally {
    await service.restart({ SOURCE_TASTER_QUALITY_LIVE_ROUTES: "" });
  }
});
// Independently authored synthetic protocol witnesses, never live recordings.
const googleVolume = {
  id: "book79",
  volumeInfo: {
    title: "Catalog routing witness",
    authors: ["Ada Example", "Ben Witness"],
    publishedDate: "1988",
    publisher: "Fixture Press",
    industryIdentifiers: [{ type: "ISBN_13", identifier: "9780000000019" }],
  },
};
it("identifies Open Library requests and sends the Google Books key only in the server request header", async () => {
  gb.respond("/books/v1/volumes", 200, {
    totalItems: 1,
    items: [googleVolume],
  });
  const result = await run(book);
  expect(ol.requests[0]?.headers["user-agent"]).toBe(
    "Source-Taster/0.0.0 (catalog-tests@source-taster.test)",
  );
  expect(gb.requests[0]?.headers["x-goog-api-key"]).toBe("synthetic-books-key");
  expect(gb.requests[0]?.path).not.toContain("synthetic-books-key");
  expect(JSON.stringify(result)).not.toContain("synthetic-books-key");
  expect(result.candidates[0]?.raw).toBeNull();
  expect(
    result.evidence.find((e) => e.source === "googlebooks")?.raw,
  ).toBeUndefined();
});
it("falls back from an absent Open Library ISBN to Google Books and explains differing fields", async () => {
  gb.respond("/books/v1/volumes", 200, {
    totalItems: 1,
    items: [googleVolume],
  });
  const result = await run({ ...book, issued: { literal: "1989" } });
  expect(result.verdict).toBe("exists-with-deviations");
  expect(result.candidates).toMatchObject([
    {
      source: "googlebooks",
      origin: "isbn",
      slot: 1,
      csl: { ISBN: "9780000000019" },
    },
  ]);
  expect(result.candidates[0]!.fields).toContainEqual(
    expect.objectContaining({
      field: "issued",
      reference: { literal: "1989" },
      candidate: { literal: "1988" },
    }),
  );
  expect(
    result.evidence.map((e) => [e.source, e.operation, e.outcome]),
  ).toEqual([
    ["openlibrary", "isbn", "no-record"],
    ["googlebooks", "isbn", "candidate"],
    ["openalex", "combined", "skipped"],
    ["crossref", "combined", "skipped"],
  ]);
  expect(oa.requests).toHaveLength(0);
  expect(cr.requests).toHaveLength(0);
});
it("stops and resumes Google Books without restarting when live commerce changes", async () => {
  gb.respond("/books/v1/volumes", 200, {
    totalItems: 1,
    items: [googleVolume],
  });
  expect((await run(book)).candidates[0]?.source).toBe("googlebooks");
  expect(gb.requests).not.toHaveLength(0);
  gb.requests.length = 0;
  commerce.respond(
    "/v1/commerce/catalog",
    200,
    catalog([
      {
        version: "1",
        quota: 10,
        validityDays: 30,
        grossCents: 500,
        currency: "EUR",
        vatBps: 1900,
      },
    ]),
  );
  expect(
    (await run(book)).candidates.some((c) => c.source === "googlebooks"),
  ).toBe(false);
  expect(gb.requests).toHaveLength(0);
  commerce.respond(
    "/v1/commerce/catalog",
    200,
    catalog(
      [],
      [
        {
          version: "2",
          period: "month",
          quota: 10,
          grossCents: 500,
          currency: "EUR",
          vatBps: 1900,
        },
      ],
    ),
  );
  await run(book);
  expect(gb.requests).toHaveLength(0);
  commerce.respond("/v1/commerce/catalog", 503, {});
  await run(book);
  expect(gb.requests).toHaveLength(0);
  commerce.respond("/v1/commerce/catalog", 200, { data: { packs: [] } });
  await run(book);
  expect(gb.requests).toHaveLength(0);
  commerce.respond("/v1/commerce/catalog", 200, catalog());
  expect((await run(book)).candidates[0]?.source).toBe("googlebooks");
  expect(gb.requests).not.toHaveLength(0);
}, 60_000);

it("reuses a positive ISBN result only within the response max-age", async () => {
  const maxAge = 3;
  gb.respond(
    "/books/v1/volumes",
    200,
    { totalItems: 1, items: [googleVolume] },
    {
      "cache-control": `public, max-age=${maxAge}`,
    },
  );
  const first = await run(book);
  expect(first.candidates[0]?.source).toBe("googlebooks");
  expect((await run(book)).candidates[0]?.source).toBe("googlebooks");
  expect(gb.requests).toHaveLength(1);
  await new Promise((resolve) =>
    setTimeout(
      resolve,
      Math.max(0, gb.requests[0]!.at + maxAge * 1000 - Date.now()),
    ),
  );
  expect((await run(book)).candidates[0]?.source).toBe("googlebooks");
  expect(gb.requests).toHaveLength(2);
  commerce.respond("/v1/commerce/catalog", 503, {});
  const unavailable = await run(book);
  expect(unavailable.candidates.some((c) => c.source === "googlebooks")).toBe(
    false,
  );
  expect(gb.requests).toHaveLength(2);
});

it.each([
  { "cache-control": "max-age=300, no-store" },
  { "cache-control": "max-age=10", age: "10" },
  {},
])(
  "does not reuse Google Books responses without remaining cache permission (%j)",
  async (headers) => {
    gb.respond(
      "/books/v1/volumes",
      200,
      { totalItems: 1, items: [googleVolume] },
      headers as Record<string, string>,
    );
    for (let i = 0; i < 2; i++)
      expect((await run(book)).candidates[0]?.source).toBe("googlebooks");
    expect(gb.requests).toHaveLength(2);
  },
);

it("attributes the Google Books Candidates named in the portable data-subject export", async () => {
  gb.respond("/books/v1/volumes", 200, {
    totalItems: 1,
    items: [{ ...googleVolume, id: "source-attribution-volume" }],
  });
  const result = await run(book);
  expect(result.bestMatchId).toBe("googlebooks:source-attribution-volume");
  const db = createPrisma(service.appUrl);
  try {
    const snapshot = await verificationSnapshot(
      db,
      randomUUID(),
      "local",
      "local",
      "synthetic-export-credential",
      new Date(Date.now() + 60_000).toISOString(),
      { now: Date.now },
    );
    let attribution: unknown;
    for await (const check of snapshot.document.checks)
      for await (const reference of check.references)
        for await (const record of reference.results)
          if (
            JSON.stringify(record.content).includes(
              "googlebooks:source-attribution-volume",
            )
          )
            attribution = Reflect.get(record, "sourceAttribution");
    expect(attribution).toMatchObject({
      googlebooks: {
        credit: { en: "Powered by Google", de: "Unterstützt von Google" },
        candidates: {
          "googlebooks:source-attribution-volume":
            "https://books.google.com/books?id=source-attribution-volume",
        },
      },
    });
  } finally {
    await db.$disconnect();
  }
});

it("verifies a chapter bibliographically after ISBN catalogs return only its containing book", async () => {
  ol.respond("/api/books", 200, isbnFixture);
  const title = "Synthetic chapter identity";
  cr.respond("/works", 200, {
    message: {
      items: [
        {
          DOI: "10.5555/chapter79",
          type: "book-chapter",
          title: [title],
          author: [{ family: "Example" }, { family: "Witness" }],
          published: { "date-parts": [[1988]] },
          "container-title": ["Catalog routing witness"],
          ISBN: ["9780000000019"],
          publisher: "Fixture Press",
          page: "93-124",
        },
      ],
    },
  });
  const result = await run({
    ...book,
    type: "chapter",
    title,
    "container-title": "Catalog routing witness",
    page: "93-124",
  });
  expect(result.verdict).toBe("correct");
  expect(result.identity.kind).toBe("independent-bibliography");
  expect(
    result.candidates.find((c) => c.id === result.bestMatchId)?.csl,
  ).toMatchObject({
    type: "chapter",
    ISBN: "9780000000019",
    publisher: "Fixture Press",
    page: "93-124",
  });
  expect(
    result.evidence
      .filter((e) => e.attempts > 0)
      .map((e) => [e.source, e.operation]),
  ).toEqual([
    ["openlibrary", "isbn"],
    ["openalex", "combined"],
    ["openalex", "title"],
    ["openalex", "authors-year"],
    ["crossref", "combined"],
  ]);
});
it("searches books without ISBN bibliographically and preserves the synthetic Open Library edition ambiguity", async () => {
  const search: unknown = JSON.parse(
    await readFile(
      new URL(
        "./fixtures/books/synthetic-openlibrary-search.json",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  ol.respond("/search.json", 200, search);
  const { ISBN: _isbn, ...fields } = book;
  const result = await run(fields);
  expect(result.verdict).toBe("not-verifiable");
  expect(result.identity.kind).toBe("unresolved");
  expect(result.candidates[0]).toMatchObject({
    source: "openlibrary",
    origin: "combined",
    identityAmbiguous: true,
  });
  expect(
    result.evidence
      .filter((e) => e.attempts > 0)
      .map((e) => [e.source, e.operation]),
  ).toEqual([
    ["openalex", "combined"],
    ["openalex", "title"],
    ["openalex", "authors-year"],
    ["crossref", "combined"],
    ["crossref", "title"],
    ["crossref", "authors-year"],
    ["openlibrary", "combined"],
    ["openlibrary", "title"],
    ["openlibrary", "authors-year"],
    ["googlebooks", "combined"],
    ["googlebooks", "title"],
    ["googlebooks", "authors-year"],
  ]);
  expect(gb.requests).toHaveLength(3);
});
it("does not use a containing book ISBN to prove a chapter even with matching title and authors", async () => {
  ol.respond("/api/books", 200, isbnFixture);
  const result = await run({ ...book, type: "chapter" });
  expect(result.verdict).toBe("not-verifiable");
  expect(result.identity.kind).toBe("unresolved");
});
it("keeps multiple exact Google Books ISBN editions ambiguous and logs unevaluated alternatives", async () => {
  gb.respond("/books/v1/volumes", 200, {
    totalItems: 2,
    items: [googleVolume, { ...googleVolume, id: "otherEdition79" }],
  });
  const result = await run(book);
  expect(result.verdict).toBe("not-verifiable");
  expect(result.reasons).toContain("ambiguous-identity");
  expect(result.evidence).toContainEqual(
    expect.objectContaining({
      source: "googlebooks",
      operation: "isbn",
      identifierAmbiguity: ["googlebooks:otherEdition79"],
    }),
  );
  expect(result.candidates.filter((c) => c.origin === "isbn")).toHaveLength(1);
});
it("continues after a synthetic Google Books 429 and names the failed Data source", async () => {
  const failure: unknown = JSON.parse(
    await readFile(
      new URL(
        "./fixtures/books/synthetic-googlebooks-rate-limit.json",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  gb.respond("/books/v1/volumes", 429, failure, { "retry-after": "3" });
  oa.respond("/works", 200, {
    results: [
      {
        id: "https://openalex.org/W79001",
        title: book.title,
        publication_year: 1988,
        authorships: [
          { author: { display_name: "Ada Example" } },
          { author: { display_name: "Ben Witness" } },
        ],
      },
    ],
  });
  const result = await run(book);
  expect(result.verdict).toBe("correct");
  expect(result.failedSources).toEqual(["googlebooks"]);
  expect(result.evidence).toContainEqual(
    expect.objectContaining({
      source: "googlebooks",
      outcome: "unavailable",
      reason: "rate-budget",
      attempts: 1,
    }),
  );
  expect(gb.requests).toHaveLength(1);
});
// #78 rules: a 503 is a per-call http-error, so every operation of every
// book source is attempted (with one retry) before the total outage counts.
it("returns Not verifiable and names every Data source when all responsible sources fail", async () => {
  ol.respond("/api/books", 503, {});
  ol.respond("/search.json", 503, {});
  gb.respond("/books/v1/volumes", 503, {});
  oa.respond("/works", 503, {});
  cr.respond("/works", 503, {});
  const result = await run(book);
  expect(result.verdict).toBe("not-verifiable");
  expect(result.reasons).toEqual(["sources-unavailable"]);
  expect(result.failedSources).toEqual([
    "openlibrary",
    "googlebooks",
    "openalex",
    "crossref",
  ]);
  const contacted = result.evidence.filter((e) => e.attempts > 0);
  expect(contacted).toHaveLength(14);
  expect(
    contacted.every(
      (e) =>
        e.outcome === "unavailable" &&
        e.reason === "http-error" &&
        e.attempts === 2,
    ),
  ).toBe(true);
}, 45_000);
it("never treats one catalog outage as a completed negative search", async () => {
  ol.respond("/api/books", 503, {});
  const result = await run(book);
  expect(result.verdict).toBe("not-verifiable");
  expect(result.failedSources).toEqual(["openlibrary"]);
  expect(result.evidence).toContainEqual(
    expect.objectContaining({
      source: "openlibrary",
      operation: "isbn",
      outcome: "unavailable",
      reason: "http-error",
      attempts: 2,
    }),
  );
  // An http-error is per call (#78): the source's searches still run.
  expect(result.evidence).toContainEqual(
    expect.objectContaining({
      source: "openlibrary",
      operation: "combined",
      outcome: "no-record",
    }),
  );
});
it("shares five deduplicated Candidate slots across each source's bibliographic queries", async () => {
  const rows = Array.from({ length: 6 }, (_, i) => ({
    title: `ZZZZ unrelated ${i}`,
    author: "Other",
    year: 1970,
    i,
  }));
  oa.respond("/works", 200, {
    results: rows.map((r) => ({
      id: `https://openalex.org/W7901${r.i}`,
      title: r.title,
      publication_year: r.year,
      authorships: [{ author: { display_name: r.author } }],
    })),
  });
  cr.respond("/works", 200, {
    message: {
      items: rows.map((r) => ({
        DOI: `10.5555/book79-${r.i}`,
        title: [r.title],
        author: [{ family: r.author }],
        published: { "date-parts": [[r.year]] },
      })),
    },
  });
  ol.respond("/search.json", 200, {
    docs: rows.map((r) => ({
      key: `/works/OL79${r.i}W`,
      title: r.title,
      author_name: [r.author],
      publish_year: [r.year],
    })),
  });
  gb.respond("/books/v1/volumes", 200, {
    totalItems: 6,
    items: rows.map((r) => ({
      id: `google79${r.i}`,
      volumeInfo: {
        title: r.title,
        authors: [r.author],
        publishedDate: String(r.year),
      },
    })),
  });
  const result = await run({
    type: "book",
    title: "Wanted book",
    author: [{ family: "Wanted" }],
    issued: { literal: "2020" },
  });
  expect(result.verdict).toBe("not-found");
  expect(result.candidates).toHaveLength(20);
  for (const source of ["openalex", "crossref", "openlibrary", "googlebooks"]) {
    const candidates = result.candidates.filter((c) => c.source === source);
    expect(candidates.map((c) => c.slot).sort()).toEqual([1, 2, 3, 4, 5]);
    expect(new Set(candidates.map((c) => c.id)).size).toBe(5);
  }
});
it("resolves a supplied DOI before the book's ISBN and stops after its unambiguous metadata", async () => {
  const doi = "10.5555/doi-book79";
  cr.respond(`/api/handles/${doi}`, 200, { responseCode: 1, handle: doi });
  cr.respond(`/works/${doi}`, 200, {
    message: {
      DOI: doi,
      type: "book",
      title: [book.title],
      ISBN: ["0000000019"],
      author: [{ family: "Example" }, { family: "Witness" }],
      published: { "date-parts": [[1988]] },
    },
  });
  const result = await run({ ...book, DOI: doi });
  expect(result.verdict).toBe("correct");
  expect(result.identity.kind).toBe("supplied-doi");
  expect(
    result.evidence
      .filter((e) => e.attempts > 0)
      .map((e) => [e.source, e.operation]),
  ).toEqual([
    ["doi.org", "doi"],
    ["crossref", "doi"],
  ]);
  expect(oa.requests).toHaveLength(0);
  expect(ol.requests).toHaveLength(0);
  expect(gb.requests).toHaveLength(0);
});
it("includes an ISBN Candidate in the same five slots as Google Books bibliographic Candidates", async () => {
  const unrelated = Array.from({ length: 6 }, (_, i) => ({
    id: `slots79${i}`,
    volumeInfo: {
      title: `ZZZZZZ ${i}`,
      authors: ["Other"],
      publishedDate: "1970",
    },
  }));
  gb.respond(
    "/books/v1/volumes?q=isbn:9780000000019&maxResults=5&printType=books",
    200,
    {
      totalItems: 1,
      items: [
        {
          ...googleVolume,
          volumeInfo: {
            ...googleVolume.volumeInfo,
            title: "ZZZZ foreign book",
            authors: ["Other"],
          },
        },
      ],
    },
  );
  gb.respond("/books/v1/volumes", 200, { totalItems: 6, items: unrelated });
  const result = await run(book);
  expect(result.verdict).toBe("not-found");
  const candidates = result.candidates
    .filter((c) => c.source === "googlebooks")
    .sort((a, b) => a.slot - b.slot);
  expect(candidates.map((c) => [c.slot, c.origin])).toEqual([
    [1, "isbn"],
    [2, "combined"],
    [3, "title"],
    [4, "authors-year"],
    [5, "title"],
  ]);
  expect(
    result.evidence.filter((e) => e.source === "googlebooks" && e.attempts > 0),
  ).toHaveLength(4);
});
// Catalog rates are ADR-0007 per-source settings (#78), not separate env vars.
it("records Operator catalog rate changes in a new Search strategy version", async () => {
  ol.respond("/api/books", 200, isbnFixture);
  const initial = await run(book);
  try {
    await service.restart({
      SOURCE_TASTER_SEARCH_SETTINGS: JSON.stringify({
        sources: { openlibrary: { intervalMs: 500 } },
      }),
    });
    const changed = await run(book);
    expect(changed.searchConfiguration["settings.openlibrary.intervalMs"]).toBe(
      500,
    );
    expect(initial.searchConfiguration["settings.openlibrary.intervalMs"]).toBe(
      334,
    );
    expect(changed.searchStrategyVersion).not.toBe(
      initial.searchStrategyVersion,
    );
  } finally {
    await service.restart({ SOURCE_TASTER_SEARCH_SETTINGS: "" });
  }
});
it.each([
  "SOURCE_TASTER_OPENLIBRARY_REQUESTS_PER_SECOND",
  "SOURCE_TASTER_GOOGLEBOOKS_REQUESTS_PER_SECOND",
])("refuses the replaced catalog rate variable %s at startup", async (name) => {
  const { startProcess } = await import("./support/processes.ts");
  const process = startProcess(
    "worker",
    {
      SOURCE_TASTER_MODE: "standalone",
      DATABASE_URL: "postgres://unused:unused@127.0.0.1:1/unused",
      SOURCE_TASTER_DOI_PREVIEW: "uncalibrated",
      SOURCE_TASTER_BIBLIOGRAPHIC_PREVIEW: "uncalibrated",
      [name]: "2",
    },
    { inheritEnv: false },
  );
  try {
    expect(await process.exited).toBe(78);
  } finally {
    await process.stop();
  }
});
it("excludes Operator-disabled catalogs from failures without inventing complete negative coverage", async () => {
  try {
    await service.restart({ SOURCE_TASTER_GOOGLEBOOKS_ENABLED: "false" });
    const result = await run(book);
    expect(result.verdict).toBe("not-verifiable");
    expect(result.failedSources).toEqual([]);
    expect(result.evidence).toContainEqual(
      expect.objectContaining({
        source: "googlebooks",
        outcome: "disabled",
        reason: "operator-disabled",
      }),
    );
    expect(gb.requests).toHaveLength(0);
  } finally {
    await service.restart({ SOURCE_TASTER_GOOGLEBOOKS_ENABLED: "true" });
  }
});
it("marks a confirmed wrong ISBN as a field deviation when bibliography independently identifies the intended book", async () => {
  cr.respond("/works", 200, {
    message: {
      items: [
        {
          DOI: "10.5555/intended-book79",
          type: "book",
          title: [book.title],
          ISBN: ["9780000000019"],
          author: [{ family: "Example" }, { family: "Witness" }],
          published: { "date-parts": [[1988]] },
        },
      ],
    },
  });
  const result = await run({ ...book, ISBN: "9780000000026" });
  expect(result.verdict).toBe("exists-with-deviations");
  expect(result.identity.kind).toBe("independent-bibliography");
  expect(
    result.candidates.find((c) => c.id === result.bestMatchId)?.fields,
  ).toContainEqual(
    expect.objectContaining({
      field: "ISBN",
      reference: "9780000000026",
      candidate: "9780000000019",
      agreement: false,
    }),
  );
});
it("does not identify an article as a book merely because title and authors agree", async () => {
  oa.respond("/works", 200, {
    results: [
      {
        id: "https://openalex.org/W79999",
        type: "article",
        title: book.title,
        publication_year: 1988,
        authorships: [
          { author: { display_name: "Ada Example" } },
          { author: { display_name: "Ben Witness" } },
        ],
      },
    ],
  });
  const { ISBN: _isbn, ...fields } = book;
  const result = await run(fields);
  expect(result.verdict).toBe("not-verifiable");
  expect(result.identity.kind).toBe("unresolved");
});
it.each([
  ["book", "book", "Example Press eBooks", undefined],
  ["book-chapter", "chapter", "Example Press eBooks", undefined],
  ["book-chapter", "chapter", "Studies in Publishing", "Studies in Publishing"],
])(
  "projects an OpenAlex %s as a CSL %s with host %s",
  async (openalexType, type, host, container) => {
    oa.respond("/works", 200, {
      results: [
        {
          id: "https://openalex.org/W79002",
          type: openalexType,
          title: book.title,
          publication_year: 1988,
          authorships: [
            { author: { display_name: "Ada Example" } },
            { author: { display_name: "Ben Witness" } },
          ],
          primary_location: { source: { display_name: host } },
        },
      ],
    });
    const { ISBN: _isbn, ...fields } = book;
    const result = await run({ ...fields, type });
    expect(result.bestMatchId).toBe("https://openalex.org/W79002");
    expect(result.candidates[0]!.csl["container-title"]).toBe(container);
  },
);
it("compares a known edition deviation without changing weighted Scores", async () => {
  const doi = "10.5555/edition-book79";
  cr.respond(`/api/handles/${doi}`, 200, { responseCode: 1, handle: doi });
  oa.respond(`/works/doi:${doi}`, 404, {});
  cr.respond(`/works/${doi}`, 200, {
    message: {
      DOI: doi,
      type: "book",
      title: [book.title],
      edition: "2",
      ISBN: ["9780000000019"],
      author: [{ family: "Example" }, { family: "Witness" }],
      published: { "date-parts": [[1988]] },
    },
  });
  const result = await run({ ...book, DOI: doi, edition: "1" });
  expect(result.verdict).toBe("exists-with-deviations");
  expect(result.candidates[0]!.score?.value).toBe(100000000);
  expect(result.candidates[0]!.fields).toContainEqual(
    expect.objectContaining({
      field: "edition",
      reference: "1",
      candidate: "2",
      agreement: false,
    }),
  );
});
it("reuses an ISBN carried by an evaluated DOI Candidate without another catalog lookup", async () => {
  const doi = "10.5555/carried-book79";
  cr.respond(`/api/handles/${doi}`, 200, { responseCode: 1, handle: doi });
  oa.respond(`/works/doi:${doi}`, 404, {});
  cr.respond(`/works/${doi}`, 200, {
    message: {
      DOI: doi,
      type: "book",
      title: ["ZZZZ foreign book"],
      ISBN: ["0000000019"],
      author: [{ family: "Other" }],
      published: { "date-parts": [[1970]] },
    },
  });
  await run({ ...book, DOI: doi });
  expect(ol.requests.some((r) => r.path.startsWith("/api/books"))).toBe(false);
  expect(
    gb.requests.some((r) =>
      new URL(r.path, "http://fixture").searchParams
        .get("q")
        ?.startsWith("isbn:"),
    ),
  ).toBe(false);
});
it.each([["article-journal"]] as const)(
  "keeps existing metadata projection for CSL %s",
  async (type) => {
    const doi = "10.5555/legacy-projection79";
    cr.respond(`/api/handles/${doi}`, 200, { responseCode: 1, handle: doi });
    oa.respond(`/works/doi:${doi}`, 404, {});
    cr.respond(`/works/${doi}`, 200, {
      message: {
        DOI: doi,
        type: "book",
        title: [book.title],
        ISBN: ["9780000000019"],
        edition: "2",
        publisher: "Different publisher",
        author: [{ family: "Example" }, { family: "Witness" }],
        published: { "date-parts": [[1988]] },
      },
    });
    const result = await run({
      ...book,
      type,
      DOI: doi,
      ISBN: "0000000019",
      edition: "1",
    });
    expect(result.verdict).toBe("correct");
    expect(result.candidates[0]!.csl).not.toHaveProperty("ISBN");
    expect(result.candidates[0]!.csl).not.toHaveProperty("edition");
    expect(result.scoringRules.version).not.toContain("book-verdict");
  },
);
it.each([
  ["reference-book", "book"],
  ["book-section", "chapter"],
])("normalizes Crossref %s to CSL %s", async (crossrefType, type) => {
  const doi = "10.5555/book-types79";
  cr.respond(`/api/handles/${doi}`, 200, { responseCode: 1, handle: doi });
  oa.respond(`/works/doi:${doi}`, 404, {});
  cr.respond(`/works/${doi}`, 200, {
    message: {
      DOI: doi,
      type: crossrefType,
      title: [book.title],
      author: [{ family: "Example" }, { family: "Witness" }],
      published: { "date-parts": [[1988]] },
    },
  });
  const result = await run({ ...book, type, DOI: doi });
  expect(result.verdict).toBe("correct");
  expect(result.candidates[0]!.csl.type).toBe(type);
});

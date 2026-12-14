// SPDX-License-Identifier: AGPL-3.0-or-later
// Synthetic witnesses: no qualification-set metadata.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  bookSearchOrder,
  createBibliographicVerification,
  type BibliographicSource,
} from "../src/bibliographic.ts";
import { developmentProfile } from "../src/comparison.ts";
import { defaultSearchSettings } from "../src/search-settings.ts";
import type { Csl, StructuredReference } from "../src/structuring.ts";
import type { RetrievedCandidate } from "../src/verification.ts";

const reference: StructuredReference = {
  originalText: "Synthetic reference",
  span: { start: 0, end: 19 },
  fieldSources: {},
  structuring: { path: "user", version: "synthetic" },
  csl: {
    title: "abcd",
    author: [{ family: "Alpha" }],
    issued: { literal: "2020" },
  },
};
async function verify(csl: Csl, supplied = reference) {
  const evidence = (
    source: BibliographicSource["name"],
    operation: "combined" | "title" | "authors-year",
  ) => ({
    source,
    operation,
    outcome: "no-record" as const,
    attempts: 1,
    durationMs: 0,
    observedAt: new Date(0).toISOString(),
  });
  const candidate: RetrievedCandidate = {
    id: "synthetic",
    source: "crossref",
    origin: "combined",
    retrievedAt: new Date(0).toISOString(),
    raw: {},
    csl,
  };
  const sources: BibliographicSource[] = bookSearchOrder.map((name) => ({
    name,
    identifiers: [],
    lookup: () => Promise.reject(new Error("No identifier supplied")),
    search: (_reference, kind) =>
      Promise.resolve({
        candidates: name === "crossref" ? [candidate] : [],
        evidence: evidence(name, kind),
      }),
  }));
  return createBibliographicVerification({
    sources,
    resolver: {
      resolve: () => Promise.reject(new Error("No DOI supplied")),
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
  })(supplied);
}
await test("title counterevidence defeats a perfect lone-author match", async () => {
  const result = await verify({
    title: "wxyz",
    author: [{ family: "Alpha" }],
    issued: { literal: "2020" },
  });
  assert.equal(result.verdict, "not-found");
});
await test("the counterevidence boundary settles a candidate with a missing creator", async () => {
  const result = await verify({ title: "abxy", issued: { literal: "2010" } });
  assert.equal(
    result.candidates[0]?.fields.find((f) => f.field === "title")?.score?.value,
    50_000_000,
  );
  assert.equal(result.verdict, "not-found");
});
await test("an edited whole book compares editors when authors are absent", async () => {
  const result = await verify({
    type: "book",
    title: "abcd",
    editor: [{ family: "Omega" }],
    issued: { literal: "2010" },
  });
  assert.equal(
    result.candidates[0]?.fields.find((f) => f.field === "author")?.score
      ?.value,
    0,
  );
  assert.equal(result.verdict, "not-found");
});
await test("missing chapter authors remain unknown even if the volume has editors", async () => {
  const result = await verify({
    type: "chapter",
    title: "abcd",
    editor: [{ family: "Omega" }],
    issued: { literal: "2010" },
  });
  assert.equal(
    result.candidates[0]?.fields.find((f) => f.field === "author")?.reason,
    "missing-candidate",
  );
  assert.equal(result.verdict, "not-verifiable");
});
await test("authors take precedence over editors on an authored book", async () => {
  const result = await verify({
    type: "book",
    title: "abcd",
    author: [{ family: "Alpha" }],
    editor: [{ family: "Omega" }],
    issued: { literal: "2020" },
  });
  assert.equal(result.verdict, "correct");
});
await test("a title above the counterevidence boundary cannot settle missing creators", async () => {
  const result = await verify({ title: "abcx", issued: { literal: "2010" } });
  assert.equal(result.verdict, "not-verifiable");
});
await test("matching editors can establish an edited book without inventing authors", async () => {
  const result = await verify({
    type: "book",
    title: "abcd",
    editor: [{ family: "Alpha" }],
    issued: { literal: "2020" },
  });
  assert.equal(result.verdict, "correct");
  assert.equal(result.candidates[0]?.csl.author, undefined);
  assert.deepEqual(result.candidates[0]?.csl.editor, [{ family: "Alpha" }]);
});

// #484: a creator-less Candidate with a partial title match is a lookalike
// unless its container agrees or the Reference carries an unchecked URL.
const cited: StructuredReference = {
  ...reference,
  csl: { ...reference.csl, "container-title": "Journal of Synthetic Studies" },
};
const lookalike = (container?: string): Csl => ({
  title: "abcx",
  ...(container ? { "container-title": container } : {}),
  issued: { literal: "2010" },
});
const scoreOf = (result: Awaited<ReturnType<typeof verify>>, field: string) =>
  result.candidates[0]?.fields.find((f) => f.field === field)?.score?.value;
await test("a creator-less partial-title lookalike from another container does not block Not found", async () => {
  const result = await verify(
    lookalike("Quarterly Review of Unrelated Matters"),
    cited,
  );
  assert.equal(scoreOf(result, "title"), 75_000_000);
  assert.ok(scoreOf(result, "container-title")! < 50_000_000);
  assert.equal(result.verdict, "not-found");
});
await test("a creator-less partial-title candidate from the cited container keeps absence open", async () => {
  const result = await verify(lookalike("Journal of Synthetic Studies"), cited);
  assert.equal(scoreOf(result, "title"), 75_000_000);
  assert.equal(scoreOf(result, "container-title"), 100_000_000);
  assert.equal(result.verdict, "not-verifiable");
  assert.deepEqual(result.reasons, ["insufficient-search"]);
});
await test("a creator-less partial-title candidate without a container keeps absence open", async () => {
  const result = await verify(lookalike(), cited);
  assert.equal(scoreOf(result, "container-title"), undefined);
  assert.equal(result.verdict, "not-verifiable");
  assert.deepEqual(result.reasons, ["insufficient-search"]);
});
await test("an unchecked cited URL keeps absence open despite a contradicting container", async () => {
  const result = await verify(
    lookalike("Quarterly Review of Unrelated Matters"),
    {
      ...cited,
      csl: { ...cited.csl, URL: "https://example.org/synthetic" },
    },
  );
  assert.ok(scoreOf(result, "container-title")! < 50_000_000);
  assert.equal(result.verdict, "not-verifiable");
  assert.deepEqual(result.reasons, ["insufficient-search"]);
});
await test("a creator-less record of the cited work in the cited container stays unresolved", async () => {
  const result = await verify(
    {
      title: "abcd",
      "container-title": "Journal of Synthetic Studies",
      issued: { literal: "2020" },
    },
    cited,
  );
  assert.equal(scoreOf(result, "title"), 100_000_000);
  assert.equal(result.verdict, "not-verifiable");
});
await test("a creator-less full-title match from another container is no lookalike", async () => {
  const result = await verify(
    {
      title: "abcd",
      "container-title": "Quarterly Review of Unrelated Matters",
      issued: { literal: "2010" },
    },
    cited,
  );
  assert.ok(scoreOf(result, "container-title")! < 50_000_000);
  assert.equal(result.verdict, "not-verifiable");
  assert.deepEqual(result.reasons, ["insufficient-search"]);
});

const inventedBook: StructuredReference = {
  ...reference,
  csl: { ...reference.csl, type: "book" },
};
const chapterInAnotherBook: Csl = {
  type: "chapter",
  title: "abcx",
  "container-title": "wxyz",
  issued: { literal: "2010" },
};

await test("a chapter in another book with a partial title match does not block Not found for a book Reference", async () => {
  const result = await verify(chapterInAnotherBook, inventedBook);
  assert.equal(scoreOf(result, "title"), 75_000_000);
  assert.equal(result.verdict, "not-found");
  assert.deepEqual(result.reasons, ["search-completed"]);
});

await test("even a matching creator on a book-chapter Candidate leaves room for Not found", async () => {
  const result = await verify(
    {
      ...chapterInAnotherBook,
      type: "book-chapter",
      author: reference.csl.author,
    },
    inventedBook,
  );
  assert.equal(result.verdict, "not-found");
});

await test("a chapter in the cited book keeps identity open", async () => {
  const result = await verify(
    { ...chapterInAnotherBook, "container-title": inventedBook.csl.title },
    inventedBook,
  );
  assert.equal(result.verdict, "not-verifiable");
  assert.deepEqual(result.reasons, ["insufficient-search"]);
});

await test("a chapter with no container keeps book identity open", async () => {
  const result = await verify(
    { ...chapterInAnotherBook, "container-title": undefined },
    inventedBook,
  );
  assert.equal(result.verdict, "not-verifiable");
  assert.deepEqual(result.reasons, ["insufficient-search"]);
});

await test("a cited URL keeps book identity open despite a contradicting chapter container", async () => {
  const result = await verify(chapterInAnotherBook, {
    ...inventedBook,
    csl: { ...inventedBook.csl, URL: "https://example.org/synthetic-book" },
  });
  assert.equal(result.verdict, "not-verifiable");
  assert.deepEqual(result.reasons, ["insufficient-search"]);
});

await test("an identified book remains Correct", async () => {
  const book: StructuredReference = {
    ...reference,
    csl: {
      type: "book",
      title: "Pride and Prejudice",
      author: [{ given: "Jane", family: "Austen" }],
      issued: { literal: "1813" },
    },
  };
  const result = await verify(book.csl, book);
  assert.equal(result.verdict, "correct");
  assert.match(result.searchStrategyVersion, /^book-search-79-8-/u);
  assert.match(result.scoringRules.version, /-article-verdict-484-2-/u);
});

await test("a chapter Reference keeps identity open with a partially matching chapter Candidate", async () => {
  const result = await verify(chapterInAnotherBook, {
    ...reference,
    csl: { ...reference.csl, type: "chapter" },
  });
  assert.equal(result.verdict, "not-verifiable");
  assert.deepEqual(result.reasons, ["insufficient-search"]);
});

await test("a chapter whose title reaches the strong-field threshold keeps book identity open", async () => {
  const result = await verify(
    { ...chapterInAnotherBook, title: inventedBook.csl.title },
    inventedBook,
  );
  assert.equal(result.verdict, "not-verifiable");
  assert.deepEqual(result.reasons, ["insufficient-search"]);
});

await test("a chapter container that exceeds comparison limits keeps book identity open", async () => {
  const result = await verify(
    { ...chapterInAnotherBook, "container-title": "w".repeat(1_000_000) },
    inventedBook,
  );
  assert.equal(result.verdict, "not-verifiable");
  assert.deepEqual(result.reasons, ["insufficient-search"]);
});

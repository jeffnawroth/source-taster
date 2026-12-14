// SPDX-License-Identifier: AGPL-3.0-or-later
// Synthetic witnesses: no qualification-set metadata.
// #484: before a Correct is final, a missing or undeterminable cited field
// is compared against a second record of the same DOI.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createBibliographicVerification,
  type BibliographicSource,
} from "../src/bibliographic.ts";
import { developmentProfile } from "../src/comparison.ts";
import { defaultSearchSettings } from "../src/search-settings.ts";
import type { Csl, StructuredReference } from "../src/structuring.ts";
import type { Evidence, RetrievedCandidate } from "../src/verification.ts";

const doi = "10.5555/synthetic.1";
const reference: StructuredReference = {
  originalText: "Synthetic reference",
  span: { start: 0, end: 19 },
  fieldSources: {},
  structuring: { path: "user", version: "synthetic" },
  csl: {
    type: "article-journal",
    title: "Synthetic article",
    author: [{ family: "Alpha" }],
    issued: { literal: "2020" },
    "container-title": "Journal of Synthetic Studies",
    volume: "12",
    DOI: doi,
  },
};
const crossrefRecord: Csl = {
  type: "article-journal",
  title: "Synthetic article",
  author: [{ family: "Alpha" }],
  issued: { literal: "2020" },
  "container-title": "Journal of Synthetic Studies",
  DOI: doi,
};
type Answer = Csl | Omit<Evidence, "source" | "operation" | "observedAt">;

async function verify(options: {
  crossref?: Csl;
  openalex?: Answer;
  enabled?: readonly ("crossref" | "openalex")[];
  supplied?: StructuredReference;
}) {
  const calls: string[] = [];
  const evidence = (
    source: "crossref" | "openalex",
    operation: Evidence["operation"],
    outcome: Evidence["outcome"],
  ): Evidence => ({
    source,
    operation,
    outcome,
    attempts: 1,
    durationMs: 0,
    observedAt: new Date(0).toISOString(),
  });
  const record = (source: "crossref" | "openalex", csl: Csl) =>
    ({
      id: `${source}-record`,
      source,
      origin: "doi",
      retrievedAt: new Date(0).toISOString(),
      raw: {},
      csl,
    }) satisfies RetrievedCandidate;
  const answers = {
    crossref: options.crossref ?? crossrefRecord,
    openalex: options.openalex,
  };
  const sources: BibliographicSource[] = (
    options.enabled ?? (["openalex", "crossref"] as const)
  ).map((name) => ({
    name,
    identifiers: ["doi"],
    lookup: (kind, value) => {
      calls.push(`${name}:${kind}:${value}`);
      const answer = answers[name];
      if (!answer)
        return Promise.resolve({
          evidence: evidence(name, "doi", "no-record"),
        });
      if ("outcome" in answer)
        return Promise.resolve({
          evidence: { ...evidence(name, "doi", answer.outcome), ...answer },
        });
      return Promise.resolve({
        candidate: record(name, answer),
        evidence: evidence(name, "doi", "candidate"),
      });
    },
    search: (_reference, kind) => {
      calls.push(`${name}:${kind}`);
      return Promise.resolve({
        candidates: [],
        evidence: evidence(name, kind, "no-record"),
      });
    },
  }));
  const result = await createBibliographicVerification({
    sources,
    resolver: {
      resolve: () =>
        Promise.resolve({
          source: "doi.org",
          operation: "doi",
          outcome: "exists",
          attempts: 1,
          durationMs: 0,
          observedAt: new Date(0).toISOString(),
        }),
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
  })(options.supplied ?? reference);
  return { result, calls };
}

await test("a cited field the identifying record lacks and a second record contradicts is a deviation", async () => {
  const { result, calls } = await verify({
    openalex: { ...crossrefRecord, volume: "13" },
  });
  assert.deepEqual(calls, ["crossref:doi:" + doi, "openalex:doi:" + doi]);
  assert.equal(result.verdict, "exists-with-deviations");
  assert.deepEqual(result.reasons, ["fields-differ"]);
  assert.equal(result.bestMatchId, "crossref-record");
  const best = result.candidates.find((c) => c.id === result.bestMatchId);
  assert.deepEqual(
    best?.fields.find((f) => f.field === "volume"),
    {
      field: "volume",
      reference: "12",
      candidate: null,
      score: null,
      reason: "missing-candidate",
      agreement: false,
    },
  );
  assert.ok(result.candidates.some((c) => c.id === "openalex-record"));
});

await test("a cited field the identifying record lacks and a second record confirms stays Correct", async () => {
  const { result, calls } = await verify({
    openalex: { ...crossrefRecord, volume: "12" },
  });
  assert.deepEqual(calls, ["crossref:doi:" + doi, "openalex:doi:" + doi]);
  assert.equal(result.verdict, "correct");
  assert.equal(result.bestMatchId, "crossref-record");
  assert.deepEqual(
    result.candidates.map((c) => c.id),
    ["crossref-record"],
  );
});

const pageReference: StructuredReference = {
  ...reference,
  csl: { ...reference.csl, page: "30-35" },
};
const crossrefWithPage: Csl = {
  ...crossrefRecord,
  volume: "12",
  page: "S10-S20",
};

await test("a second record contradicting an undeterminable page range yields Exists, with deviations", async () => {
  const { result, calls } = await verify({
    supplied: pageReference,
    crossref: crossrefWithPage,
    openalex: { ...crossrefWithPage, page: "10-20" },
  });
  assert.equal(result.verdict, "exists-with-deviations");
  assert.deepEqual(result.reasons, ["fields-differ"]);
  assert.deepEqual(calls, ["crossref:doi:" + doi, "openalex:doi:" + doi]);
  assert.equal(result.bestMatchId, "crossref-record");
  const best = result.candidates.find((c) => c.id === result.bestMatchId);
  assert.deepEqual(
    best?.fields.find((f) => f.field === "page"),
    {
      field: "page",
      reference: "30-35",
      candidate: "S10-S20",
      score: null,
      reason: "not-determinable",
      agreement: false,
    },
  );
  assert.ok(result.candidates.some((c) => c.id === "openalex-record"));
});

await test("a second record confirming an undeterminable page range keeps Correct", async () => {
  const { result, calls } = await verify({
    supplied: pageReference,
    crossref: crossrefWithPage,
    openalex: { ...crossrefWithPage, page: "30-35" },
  });
  assert.deepEqual(calls, ["crossref:doi:" + doi, "openalex:doi:" + doi]);
  assert.equal(result.verdict, "correct");
  assert.equal(result.bestMatchId, "crossref-record");
  assert.deepEqual(
    result.candidates.map((c) => c.id),
    ["crossref-record"],
  );
});

for (const [scenario, openalex] of [
  ["no record", undefined],
  [
    "a failed lookup",
    {
      outcome: "unavailable",
      reason: "http-error",
      attempts: 2,
      durationMs: 0,
    },
  ],
  [
    "a spent budget",
    {
      outcome: "unavailable",
      reason: "rate-budget",
      attempts: 0,
      durationMs: 0,
    },
  ],
] as const) {
  await test(`an undeterminable page range keeps Correct with ${scenario} from the second data source`, async () => {
    const { result, calls } = await verify({
      supplied: pageReference,
      crossref: crossrefWithPage,
      openalex,
    });
    assert.deepEqual(calls, ["crossref:doi:" + doi, "openalex:doi:" + doi]);
    assert.equal(result.verdict, "correct");
    assert.deepEqual(result.reasons, ["identified"]);
    assert.equal(result.bestMatchId, "crossref-record");
  });
}

await test("a contradicted unweighted identifier the identifying record lacks is a deviation", async () => {
  const { result } = await verify({
    openalex: { ...crossrefRecord, volume: "12", PMID: "222" },
    supplied: { ...reference, csl: { ...reference.csl, PMID: "111" } },
  });
  assert.equal(result.verdict, "exists-with-deviations");
  const best = result.candidates.find((c) => c.id === result.bestMatchId);
  assert.equal(best?.fields.find((f) => f.field === "PMID")?.agreement, false);
});

await test("without a second record a lacking cited field keeps today's Correct", async () => {
  for (const openalex of [
    undefined,
    {
      outcome: "unavailable",
      reason: "http-error",
      attempts: 2,
      durationMs: 0,
    },
    {
      outcome: "unavailable",
      reason: "rate-budget",
      reasonDetail: "daily-search-cap-reached",
      attempts: 0,
      durationMs: 0,
    },
  ] as const) {
    const { result, calls } = await verify({ openalex });
    assert.equal(result.verdict, "correct", JSON.stringify(openalex));
    assert.deepEqual(result.reasons, ["identified"]);
    assert.equal(calls.length, 2);
  }
});

await test("a disabled second DOI source sends no lookup and keeps Correct", async () => {
  const { result, calls } = await verify({ enabled: ["crossref"] });
  assert.deepEqual(calls, ["crossref:doi:" + doi]);
  assert.equal(result.verdict, "correct");
});

await test("no second lookup when the identifying record holds every cited field", async () => {
  const { result, calls } = await verify({
    crossref: { ...crossrefRecord, volume: "12" },
    openalex: { ...crossrefRecord, volume: "13" },
  });
  assert.deepEqual(calls, ["crossref:doi:" + doi]);
  assert.equal(result.verdict, "correct");
  assert.ok(
    result.evidence.some(
      (e) =>
        e.source === "openalex" &&
        e.outcome === "skipped" &&
        e.reason === "early-termination",
    ),
  );
});

await test("a second record never re-judges fields that agree with the identifying record", async () => {
  const { result, calls } = await verify({
    supplied: pageReference,
    crossref: { ...crossrefRecord, page: "30-35" },
    openalex: {
      ...crossrefRecord,
      title: "Another synthetic article",
      "container-title": "Other Journal",
      volume: "12",
      page: "10-20",
    },
  });
  assert.deepEqual(calls, ["crossref:doi:" + doi, "openalex:doi:" + doi]);
  assert.equal(result.verdict, "correct");
});

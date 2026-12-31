// SPDX-License-Identifier: AGPL-3.0-or-later
// Explicitly synthetic protocol witnesses; real PG and public HTTP/SSE only.
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import pg from "pg";
import {
  CheckResponse,
  CheckEvent,
  type CreateCheckRequest,
} from "@source-taster/contract-verification";
import { readSseFrames } from "@source-taster/contract-verification/client";
import { startTestService } from "./support/service.ts";
import { guardWorkIsolation } from "./support/work-isolation.ts";
import { startDoiFixtures } from "./support/doi-fixtures.ts";
let openalex: Awaited<ReturnType<typeof startDoiFixtures>>;
let crossref: Awaited<ReturnType<typeof startDoiFixtures>>;
let service: Awaited<ReturnType<typeof startTestService>>;
// One worker serves every test of this file: each must finish its own work and
// no worker may serve a Check an earlier test created (#150).
guardWorkIsolation({ appUrl: () => service.appUrl, mode: "serve" });
const matching = (value: unknown): unknown =>
  expect.objectContaining(value) as unknown;
beforeAll(async () => {
  openalex = await startDoiFixtures();
  crossref = await startDoiFixtures();
  service = await startTestService(
    Number(process.env.SOURCE_TASTER_TEST_BIBLIOGRAPHIC_PORT ?? 24777),
    0,
    {
      ...crossref.env,
      SOURCE_TASTER_BIBLIOGRAPHIC_PREVIEW: "uncalibrated",
      SOURCE_TASTER_TEST_FIELD_SEARCH: "true",
      SOURCE_TASTER_OPENALEX_ENABLED: "true",
      SOURCE_TASTER_OPENALEX_BASE_URL:
        openalex.env.SOURCE_TASTER_CROSSREF_BASE_URL,
    },
  );
});
afterAll(async () => {
  await service?.stop();
  await openalex?.stop();
  await crossref?.stop();
});
beforeEach(() => {
  openalex.reset();
  crossref.reset();
  openalex.requests.length = 0;
  crossref.requests.length = 0;
});
it("identifies an article without a DOI in OpenAlex before querying Crossref", async () => {
  openalex.respond("/works", 200, {
    meta: { count: 1 },
    results: [
      {
        id: "https://openalex.org/W77",
        title: "Synthetic article",
        publication_year: 2021,
        authorships: [{ author: { display_name: "Alpha" } }],
        ids: {},
      },
    ],
  });
  crossref.respond("/works", 500, { sentinel: "must remain uncontacted" });
  const response = await fetch(`${service.apiUrl}/v1/checks`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      references: [
        {
          originalText: "Synthetic Alpha (2021). Synthetic article.",
          fields: {
            type: "article-journal",
            title: "Synthetic article",
            author: [{ family: "Alpha" }],
            issued: { literal: "2021" },
          },
        },
      ],
    }),
  });
  expect(response.status).toBe(201);
  const created = (await response.json()) as { data: { id: string } };
  const stream = await fetch(
    `${service.apiUrl}/v1/checks/${created.data.id}/events`,
  );
  const frames = [];
  for await (const frame of readSseFrames(stream.body!))
    frames.push(JSON.parse(frame.data) as unknown);
  const snapshot = (await (
    await fetch(`${service.apiUrl}/v1/checks/${created.data.id}`)
  ).json()) as {
    data: {
      references: {
        outcome: {
          verdict: string;
          candidates: {
            source: string;
            slot: number;
            score: { value: number };
          }[];
        };
      }[];
    };
  };
  expect(snapshot.data.references[0]!.outcome.verdict).toBe("correct");
  expect(snapshot.data.references[0]!.outcome.candidates).toMatchObject([
    { source: "openalex", slot: 1, score: { value: 100000000 } },
  ]);
  expect(frames).toContainEqual(
    expect.objectContaining({
      type: "reference.updated",
      reference: matching({
        outcome: snapshot.data.references[0]!.outcome,
      }),
    }),
  );
  expect(crossref.requests).toHaveLength(0);
});

type Fields = Extract<
  CreateCheckRequest,
  { references: unknown }
>["references"][number]["fields"];
async function run(fields: Fields, { apiUrl } = service) {
  const response = await fetch(`${apiUrl}/v1/checks`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      references: [{ originalText: "Synthetic protocol witness", fields }],
    }),
  });
  expect(response.status).toBe(201);
  const created = CheckResponse.parse(await response.json()).data;
  const stream = await fetch(`${apiUrl}/v1/checks/${created.id}/events`, {
    signal: AbortSignal.timeout(35000),
  });
  const events = [];
  for await (const frame of readSseFrames(stream.body!))
    events.push(CheckEvent.parse(JSON.parse(frame.data)));
  const snapshot = CheckResponse.parse(
    await (await fetch(`${apiUrl}/v1/checks/${created.id}`)).json(),
  ).data;
  const outcome = snapshot.references[0]!.outcome;
  if (outcome.kind !== "verdict")
    throw new Error(`Expected Verdict, received ${outcome.status}`);
  expect(events).toContainEqual(
    expect.objectContaining({
      type: "reference.updated",
      reference: matching({ outcome }),
    }),
  );
  return { outcome, snapshot };
}
const oa = (n: number, title = `Unrelated ${n}`, author = "Beta") => ({
  id: `https://openalex.org/W${n}`,
  title,
  authorships: [{ author: { display_name: author } }],
  publication_year: 2021,
});
it.each([
  ["PMC999", "exists-with-deviations"],
  ["https://pmc.ncbi.nlm.nih.gov/articles/PMC123/", "correct"],
  ["https://www.ncbi.nlm.nih.gov/pmc/articles/PMC123/", "correct"],
  ["pmcid: pmc123", "correct"],
])(
  "compares received PMCID with %s without a PMCID lookup",
  async (PMCID, verdict) => {
    const doi = "10.5555/received-pmcid";
    crossref.respond(`/api/handles/${doi}`, 200, {
      responseCode: 1,
      handle: doi,
    });
    openalex.respond(`/works/doi:${doi}`, 200, {
      ...oa(77123, "Synthetic article", "Alpha"),
      doi: `https://doi.org/${doi}`,
      ids: { pmcid: "https://pmc.ncbi.nlm.nih.gov/articles/PMC123/" },
    });
    const { outcome } = await run({
      DOI: doi,
      PMCID,
      title: "Synthetic article",
      author: [{ family: "Alpha" }],
      issued: { literal: "2021" },
    });
    expect(outcome.verdict).toBe(verdict);
    expect(outcome.searchStrategyVersion).toContain("article-search-394-4-");
    // Article Verdict derivation is part of the recorded Scoring rules version.
    expect(outcome.scoringRules.version).toMatch(/-article-verdict-484-2$/u);
    expect(outcome.candidates[0]!.score).toEqual({
      value: 100000000,
      fullAgreement: true,
    });
    expect(outcome.candidates[0]!.csl.PMCID).toBe("PMC123");
    expect(
      outcome.candidates[0]!.fields.find((f) => f.field === "PMCID"),
    ).toMatchObject({
      reference: PMCID,
      candidate: "PMC123",
      reason: "unweighted",
      score: null,
    });
    expect(openalex.requests).toHaveLength(1);
    expect(crossref.requests).toHaveLength(2);
  },
);
it("retains an affirmative OpenAlex retraction on the Best match independently of a Correct Verdict", async () => {
  openalex.respond("/works", 200, {
    results: [
      { ...oa(77124, "Synthetic article", "Alpha"), is_retracted: true },
    ],
  });
  const { outcome } = await run({
    title: "Synthetic article",
    author: [{ family: "Alpha" }],
    issued: { literal: "2021" },
  });
  expect(outcome).toMatchObject({
    verdict: "correct",
    retraction: "retracted",
    retractionEvidence: [
      {
        source: "openalex",
        candidateId: "https://openalex.org/W77124",
        observedAt: outcome.candidates[0]!.retrievedAt,
      },
    ],
  });
  expect(outcome.candidates[0]!.raw).toMatchObject({ is_retracted: true });
  expect(openalex.requests).toHaveLength(1);
  expect(crossref.requests).toHaveLength(0);
});
it.each([false, undefined])(
  "keeps %s retraction data unknown instead of inventing a verified negative",
  async (is_retracted) => {
    openalex.respond("/works", 200, {
      results: [
        {
          ...oa(77125, "Synthetic article", "Alpha"),
          ...(is_retracted === undefined ? {} : { is_retracted }),
        },
      ],
    });
    const { outcome } = await run({
      title: "Synthetic article",
      author: [{ family: "Alpha" }],
      issued: { literal: "2021" },
    });
    expect(outcome).toMatchObject({
      verdict: "correct",
      retraction: "unknown",
    });
    expect(outcome.retractionEvidence).toBeUndefined();
  },
);
it("does not attach a different Source's retraction to the Best match", async () => {
  openalex.respondSequence("/works", [
    { status: 200, body: { results: [{ ...oa(77126), is_retracted: true }] } },
    {
      status: 200,
      body: { results: [oa(77127, "Synthetic article", "Alpha")] },
    },
  ]);
  const { outcome } = await run({
    title: "Synthetic article",
    author: [{ family: "Alpha" }],
    issued: { literal: "2021" },
  });
  expect(outcome).toMatchObject({
    bestMatchId: "https://openalex.org/W77127",
    verdict: "correct",
    retraction: "unknown",
  });
  expect(outcome.retractionEvidence).toBeUndefined();
});
it("retains a received Crossref retraction report without requesting enrichment", async () => {
  openalex.respond("/works", 200, { results: [] });
  crossref.respond("/works", 200, {
    message: {
      items: [
        {
          DOI: "10.5555/crossref-retracted",
          title: ["Synthetic article"],
          author: [{ family: "Alpha" }],
          published: { "date-parts": [[2021]] },
          "updated-by": [
            {
              type: "retraction",
              source: "retraction-watch",
              DOI: "10.5555/retraction-notice",
            },
          ],
        },
      ],
    },
  });
  const { outcome } = await run({
    title: "Synthetic article",
    author: [{ family: "Alpha" }],
    issued: { literal: "2021" },
  });
  expect(outcome).toMatchObject({
    verdict: "correct",
    retraction: "retracted",
    retractionEvidence: [
      {
        source: "crossref",
        candidateId: "crossref:10.5555/crossref-retracted",
        observedAt: outcome.candidates[0]!.retrievedAt,
      },
    ],
  });
  expect(crossref.requests).toHaveLength(1);
});
it.each([
  { "updated-by": [{ type: "correction", source: "publisher" }] },
  {
    "update-to": [
      { type: "retraction", source: "publisher", DOI: "10.5555/original" },
    ],
  },
])(
  "does not retract a correction or a notice's updated Source: %j",
  async (updates) => {
    openalex.respond("/works", 200, { results: [] });
    crossref.respond("/works", 200, {
      message: {
        items: [
          {
            DOI: "10.5555/not-retracted",
            title: ["Synthetic article"],
            author: [{ family: "Alpha" }],
            published: { "date-parts": [[2021]] },
            ...updates,
          },
        ],
      },
    });
    const { outcome } = await run({
      title: "Synthetic article",
      author: [{ family: "Alpha" }],
      issued: { literal: "2021" },
    });
    expect(outcome).toMatchObject({
      verdict: "correct",
      retraction: "unknown",
    });
    expect(outcome.retractionEvidence).toBeUndefined();
  },
);
it("retains retraction evidence in a received duplicate without evaluating the record twice", async () => {
  const doi = "10.5555/retraction-duplicate";
  openalex.respondSequence("/works", [
    {
      status: 200,
      body: {
        results: [{ ...oa(77128, "Synthetic article", "Andreas Alpha"), doi }],
      },
    },
    {
      status: 200,
      body: {
        results: [
          {
            ...oa(77128, "Synthetic article", "Andreas Alpha"),
            doi,
            is_retracted: true,
          },
          { ...oa(77129, "Synthetic article", "Anna Alpha"), doi },
        ],
      },
    },
  ]);
  const { outcome } = await run({
    title: "Synthetic article",
    author: [{ family: "Alpha", given: "Anna" }],
    issued: { literal: "2021" },
  });
  expect(outcome).toMatchObject({
    verdict: "correct",
    retraction: "retracted",
    retractionEvidence: [
      { source: "openalex", candidateId: "https://openalex.org/W77128" },
    ],
  });
  expect(outcome.candidates).toHaveLength(2);
  expect(outcome.evidence).toContainEqual(
    matching({
      source: "openalex",
      skippedDuplicates: ["https://openalex.org/W77128"],
    }),
  );
});
it.each([
  { partial: true, conflict: true },
  { partial: true, conflict: false },
  { partial: false, conflict: true },
  { partial: false, conflict: false },
])(
  "does not launder conflicting identities through a third record: %j",
  async ({ partial, conflict }) => {
    const title = partial ? "Synthetic article" : "a".repeat(20);
    const family = partial ? "Alpha" : "a".repeat(50);
    const doi = "10.5555/identity-bridge";
    const indexed = (n: number, pmid: string) => ({
      id: `https://openalex.org/W${n}`,
      title,
      doi,
      publication_year: 2021,
      ids: { pmid: `https://pubmed.ncbi.nlm.nih.gov/${pmid}` },
      ...(partial
        ? {}
        : {
            authorships: [
              { author: { display_name: "b".repeat(5) + "a".repeat(45) } },
            ],
          }),
    });
    openalex.respondSequence("/works", [
      { status: 200, body: { results: [indexed(77801, "111")] } },
      {
        status: 200,
        body: { results: [indexed(77802, conflict ? "222" : "111")] },
      },
      { status: 200, body: { results: [] } },
    ]);
    crossref.respond("/works", 200, {
      message: {
        items: [
          {
            DOI: doi,
            title: [partial ? title : "b" + "a".repeat(19)],
            author: [
              { family: partial ? family : "b".repeat(2) + "a".repeat(48) },
            ],
            published: { "date-parts": [[2021]] },
          },
        ],
      },
    });
    const { outcome } = await run({
      title,
      author: [{ family }],
      issued: { literal: "2021" },
    });
    // Complete fields: OA title/author=100/90; Crossref=95/96. Both weighted means are 96.428571%.
    expect(outcome.candidates.map((c) => c.score?.value)).toEqual(
      Array(3).fill(partial ? 100000000 : 96428571),
    );
    expect(outcome.verdict).toBe(
      conflict
        ? "not-verifiable"
        : partial
          ? "correct"
          : "exists-with-deviations",
    );
    if (conflict) {
      expect(outcome.identity.kind).toBe("unresolved");
      expect(outcome.reasons).toContain("ambiguous-identity");
    }
  },
);
it.each([{}, { publication_year: 1900 }])(
  "retains unavailable identity comparisons as insufficient evidence: %j",
  async (metadata) => {
    openalex.respond("/works", 200, {
      results: [{ id: "https://openalex.org/W77803", ...metadata }],
    });
    crossref.respond("/works", 200, { message: { items: [] } });
    const { outcome } = await run({
      title: "Synthetic article",
      author: [{ family: "Alpha" }],
      issued: { literal: "2021" },
    });
    expect(outcome).toMatchObject({
      verdict: "not-verifiable",
      reasons: ["insufficient-search"],
      identity: { kind: "unresolved" },
      failedSources: [],
    });
    expect(outcome.candidates).toHaveLength(1);
    if (Object.keys(metadata).length === 0)
      expect(outcome.bestMatchId).toBeNull();
  },
);
it.each([
  { title: "Unrelated metadata" },
  { authorships: [{ author: { display_name: "Zed" } }] },
])(
  "settles a sparse different Source by available counterevidence: %j",
  async (metadata) => {
    openalex.respond("/works", 200, {
      results: [{ id: "https://openalex.org/W77803", ...metadata }],
    });
    crossref.respond("/works", 200, { message: { items: [] } });
    const { outcome } = await run(article);
    expect(outcome).toMatchObject({
      verdict: "not-found",
      reasons: ["search-completed"],
      identity: { kind: "unresolved" },
      failedSources: [],
    });
    // #78: Operator-disabled sources are recorded, never failed (ADR-0007).
    for (const source of ["europepmc", "semanticscholar"])
      expect(outcome.evidence).toContainEqual(
        expect.objectContaining({
          source,
          outcome: "disabled",
          reason: "operator-disabled",
        }),
      );
  },
);
it("identifies a strong match despite an author-less unrelated record", async () => {
  openalex.respondSequence("/works", [
    {
      status: 200,
      body: {
        results: [{ id: "https://openalex.org/W77810", title: "Maize yields" }],
      },
    },
    {
      status: 200,
      body: { results: [oa(77811, "Synthetic article", "Alpha")] },
    },
  ]);
  crossref.respond("/works", 200, { message: { items: [] } });
  const { outcome } = await run(article);
  expect(outcome).toMatchObject({
    verdict: "correct",
    bestMatchId: "https://openalex.org/W77811",
  });
});
it("does not let a conflict between unrelated records unsettle a strong match", async () => {
  openalex.respondSequence("/works", [
    {
      status: 200,
      body: {
        results: [{ ...oa(77812), doi: "10.5555/x", ids: { pmid: "1" } }],
      },
    },
    {
      status: 200,
      body: {
        results: [{ ...oa(77813), doi: "10.5555/x", ids: { pmid: "2" } }],
      },
    },
    {
      status: 200,
      body: { results: [oa(77814, "Synthetic article", "Alpha")] },
    },
  ]);
  crossref.respond("/works", 200, { message: { items: [] } });
  const { outcome } = await run(article);
  expect(outcome).toMatchObject({
    verdict: "correct",
    bestMatchId: "https://openalex.org/W77814",
  });
});
it("does not let a fully compared conflicting group unsettle a strong match", async () => {
  const medium = (n: number, doi: string) => ({
    ...oa(n, "Synthetic article review", "Alpha"),
    doi,
    ids: { pmid: "77" },
  });
  openalex.respondSequence("/works", [
    { status: 200, body: { results: [medium(77818, "10.5555/m1")] } },
    { status: 200, body: { results: [medium(77819, "10.5555/m2")] } },
    {
      status: 200,
      body: { results: [oa(77820, "Synthetic article", "Alpha")] },
    },
  ]);
  crossref.respond("/works", 200, { message: { items: [] } });
  const { outcome } = await run(article);
  const conflicting = outcome.candidates.filter((c) =>
    ["https://openalex.org/W77818", "https://openalex.org/W77819"].includes(
      c.id,
    ),
  );
  expect(conflicting).toHaveLength(2);
  // Both records are complete and neither carries counterevidence.
  for (const candidate of conflicting)
    for (const field of ["title", "author"])
      expect(
        candidate.fields.find((f) => f.field === field)?.score?.value,
      ).toBeGreaterThanOrEqual(50000000);
  expect(outcome).toMatchObject({
    verdict: "correct",
    bestMatchId: "https://openalex.org/W77820",
  });
});
it("attaches a retraction reported for a transitively equivalent record", async () => {
  const pmid = "https://pubmed.ncbi.nlm.nih.gov/77";
  const sparse = (n: number) => ({
    id: `https://openalex.org/W${n}`,
    title: "Synthetic article",
  });
  openalex.respondSequence("/works", [
    {
      status: 200,
      body: {
        results: [{ ...sparse(77817), ids: { pmid }, is_retracted: true }],
      },
    },
    {
      status: 200,
      body: {
        results: [{ ...sparse(77816), doi: "10.5555/r", ids: { pmid } }],
      },
    },
    {
      status: 200,
      body: {
        results: [
          { ...oa(77815, "Synthetic article", "Alpha"), doi: "10.5555/r" },
        ],
      },
    },
  ]);
  crossref.respond("/works", 200, { message: { items: [] } });
  const { outcome } = await run(article);
  // The Best match shares no identifier with the reported record directly.
  expect(outcome).toMatchObject({
    verdict: "correct",
    bestMatchId: "https://openalex.org/W77815",
    retraction: "retracted",
    retractionEvidence: [{ candidateId: "https://openalex.org/W77817" }],
  });
});
it.each([
  { completeFirst: false, lowerScore: false },
  { completeFirst: true, lowerScore: false },
  { completeFirst: false, lowerScore: true },
])(
  "uses complete same-Source evidence only at a tied highest Score: %j",
  async ({ completeFirst, lowerScore }) => {
    const sparseId = completeFirst ? 77831 : 77830;
    const completeId = completeFirst ? 77830 : 77831;
    const doi = "10.5555/same-source-tie";
    openalex.respondSequence("/works", [
      {
        status: 200,
        body: {
          results: [
            {
              id: `https://openalex.org/W${sparseId}`,
              title: "Synthetic article",
              publication_year: 2021,
              doi,
            },
          ],
        },
      },
      {
        status: 200,
        body: {
          results: [
            {
              ...oa(
                completeId,
                lowerScore ? "Synthetic articlf" : "Synthetic article",
                "Alpha",
              ),
              doi,
            },
          ],
        },
      },
      { status: 200, body: { results: [] } },
    ]);
    crossref.respond("/works", 200, { message: { items: [] } });
    const { outcome } = await run(article);
    expect(outcome.candidates).toHaveLength(2);
    if (lowerScore) {
      expect(outcome.candidates[0]!.score!.value).toBe(100000000);
      expect(outcome.candidates[1]!.score!.value).toBeLessThan(100000000);
      expect(outcome).toMatchObject({
        verdict: "not-verifiable",
        identity: { kind: "unresolved" },
        bestMatchId: `https://openalex.org/W${sparseId}`,
      });
    } else {
      expect(outcome.candidates.map((c) => c.score?.value)).toEqual([
        100000000, 100000000,
      ]);
      expect(outcome).toMatchObject({
        verdict: "correct",
        identity: {
          kind: "independent-bibliography",
          candidateId: `https://openalex.org/W${completeId}`,
        },
        bestMatchId: `https://openalex.org/W${completeId}`,
      });
      expect(openalex.requests).toHaveLength(2);
      expect(crossref.requests).toHaveLength(0);
    }
  },
);
it("does not manufacture a lead over a different Source with missing identity comparisons", async () => {
  openalex.respondSequence("/works", [
    { status: 200, body: { results: [{ id: "https://openalex.org/W77804" }] } },
    {
      status: 200,
      body: { results: [oa(77805, "Synthetic article", "Alpha")] },
    },
  ]);
  crossref.respond("/works", 200, { message: { items: [] } });
  const { outcome } = await run({
    title: "Synthetic article",
    author: [{ family: "Alpha" }],
    issued: { literal: "2021" },
  });
  expect(outcome).toMatchObject({
    verdict: "not-verifiable",
    reasons: ["insufficient-search"],
    identity: { kind: "unresolved" },
  });
  expect(outcome.candidates.map((c) => c.score?.value ?? null)).toEqual([
    100000000,
    null,
  ]);
});
it.each(["unknown", "same-source", "transitive"] as const)(
  "does not manufacture Mixed citation from incomplete or bridged records: %s",
  async (scenario) => {
    const first = {
      ...oa(77806, "Synthetic article", "Beta"),
      doi: "10.5555/title-component",
    };
    const second = {
      ...oa(77807, "ZZZZZZZZZZ", "Alpha"),
      ...(scenario === "transitive"
        ? { ids: { pmid: "https://pubmed.ncbi.nlm.nih.gov/111" } }
        : { doi: "10.5555/author-component" }),
    };
    const third = {
      id: "https://openalex.org/W77808",
      ...(scenario === "unknown" ? {} : { doi: "10.5555/title-component" }),
      ...(scenario === "transitive"
        ? {
            ids: { pmid: "https://pubmed.ncbi.nlm.nih.gov/111" },
            publication_year: 2021,
          }
        : {}),
    };
    openalex.respondSequence(
      "/works",
      [first, second, third].map((record) => ({
        status: 200,
        body: { results: [record] },
      })),
    );
    crossref.respond("/works", 200, { message: { items: [] } });
    const { outcome } = await run({
      title: "Synthetic article",
      author: [{ family: "Alpha" }],
      issued: { literal: "2021" },
    });
    expect(outcome.verdict).toBe(
      scenario === "same-source" ? "mixed-citation" : "not-verifiable",
    );
  },
);
it("shares five evaluated unique slots across combined, title and author queries in provider order", async () => {
  openalex.respondSequence("/works", [
    { status: 200, body: { results: [oa(1), oa(9)] } },
    { status: 200, body: { results: [oa(1), oa(2), oa(3), oa(8)] } },
    { status: 200, body: { results: [oa(2), oa(4), oa(5), oa(7)] } },
  ]);
  crossref.respond("/works", 200, { message: { items: [] } });
  const { outcome } = await run({
    title: "Synthetic article",
    author: [{ family: "Alpha" }],
    issued: { literal: "2021" },
  });
  expect(
    outcome.candidates
      .toSorted((a, b) => a.slot - b.slot)
      .map((c) => [c.id, c.slot, c.origin]),
  ).toEqual([
    ["https://openalex.org/W1", 1, "combined"],
    ["https://openalex.org/W2", 2, "title"],
    ["https://openalex.org/W4", 3, "authors-year"],
    ["https://openalex.org/W3", 4, "title"],
    ["https://openalex.org/W5", 5, "authors-year"],
  ]);
  expect(outcome.evidence).toContainEqual(
    expect.objectContaining({
      source: "openalex",
      operation: "title",
      skippedDuplicates: ["https://openalex.org/W1"],
    }),
  );
});
it("does not call a known existent DOI Not found when both metadata indexes lack its record", async () => {
  const doi = "10.5555/known-existence";
  crossref.respond(`/api/handles/${doi}`, 200, {
    responseCode: 1,
    handle: doi,
  });
  crossref.respond(`/works/${doi}`, 404, {});
  openalex.respond(`/works/doi:${doi}`, 404, {});
  openalex.respond("/works", 200, { results: [] });
  crossref.respond("/works", 200, { message: { items: [] } });
  const { outcome } = await run({
    DOI: doi,
    title: "Synthetic unknown",
    author: [{ family: "Zed" }],
    issued: { literal: "2021" },
  });
  expect(outcome.verdict).toBe("not-verifiable");
  expect(outcome.reasons).toContain("identity-unresolved");
  // The lookup found no record, so the independent searches still run.
  expect(
    openalex.requests.map((request) => request.path.split("?")[0]),
  ).toEqual([`/works/doi:${doi}`, "/works", "/works", "/works"]);
});
it("allocates the remaining OpenAlex search slots after a PMID lookup", async () => {
  openalex.respond("/works/pmid:77002", 200, {
    ...oa(102),
    ids: { pmid: "https://pubmed.ncbi.nlm.nih.gov/77002" },
  });
  openalex.respondSequence("/works", [
    { status: 200, body: { results: [oa(104)] } },
    { status: 200, body: { results: [oa(105), oa(106)] } },
    { status: 200, body: { results: [oa(107), oa(108)] } },
  ]);
  crossref.respond("/works", 200, { message: { items: [] } });
  const { outcome } = await run({ ...article, PMID: "77002" });
  const candidates = outcome.candidates
    .filter((c) => c.source === "openalex")
    .toSorted((a, b) => a.slot - b.slot);
  expect(candidates.map((c) => c.origin)).toEqual([
    "pmid",
    "combined",
    "title",
    "authors-year",
    "title",
  ]);
  expect(candidates.map((c) => c.slot)).toEqual([1, 2, 3, 4, 5]);
  expect(candidates[0]!.identifiers).toEqual(["pmid:77002"]);
});
it("carries unused combined capacity into title results without another request or page", async () => {
  openalex.respondSequence("/works", [
    { status: 200, body: { results: [] } },
    {
      status: 200,
      body: { results: [oa(10), oa(11), oa(12), oa(13), oa(14)] },
    },
    { status: 200, body: { results: [] } },
  ]);
  crossref.respond("/works", 200, { message: { items: [] } });
  const began = openalex.requests.length;
  const { outcome } = await run({
    title: "Synthetic article",
    author: [{ family: "Alpha" }],
    issued: { literal: "2021" },
  });
  expect(
    outcome.candidates
      .toSorted((a, b) => a.slot - b.slot)
      .map((c) => [c.slot, c.origin]),
  ).toEqual([
    [1, "title"],
    [2, "title"],
    [3, "title"],
    [4, "title"],
  ]);
  expect(outcome.evidence).toContainEqual(
    expect.objectContaining({
      source: "openalex",
      operation: "combined",
      unusedSlots: 1,
    }),
  );
  expect(openalex.requests.slice(began)).toHaveLength(3);
});
it("deduplicates identifiers already carried by an evaluated record and preserves all identifier provenance", async () => {
  const doi = "10.5555/carried";
  crossref.respond(`/api/handles/${doi}`, 200, {
    responseCode: 1,
    handle: doi,
  });
  crossref.respond(`/works/${doi}`, 404, {});
  openalex.respond(`/works/doi:${doi}`, 200, {
    ...oa(110),
    doi,
    ids: {
      pmid: "https://pubmed.ncbi.nlm.nih.gov/77002",
    },
  });
  openalex.respond("/works", 200, { results: [] });
  crossref.respond("/works", 200, { message: { items: [] } });
  const began = openalex.requests.length;
  const { outcome } = await run({
    DOI: doi,
    PMID: "77002",
    title: "Synthetic article",
    author: [{ family: "Alpha" }],
    issued: { literal: "2021" },
  });
  expect(outcome.candidates).toHaveLength(1);
  expect(outcome.candidates[0]!.identifiers).toEqual([
    `doi:${doi}`,
    "pmid:77002",
  ]);
  expect(
    openalex.requests
      .slice(began)
      .some((r) => /\/works\/(pmid|pmcid):/u.test(r.path)),
  ).toBe(false);
});
it("does not infer nonexistence from high Scores with missing identity fields", async () => {
  openalex.respond("/works", 200, {
    results: [{ id: "https://openalex.org/W999", publication_year: 2021 }],
  });
  crossref.respond("/works", 200, { message: { items: [] } });
  const { outcome } = await run({
    title: "Synthetic unknown",
    author: [{ family: "Zed" }],
    issued: { literal: "2021" },
  });
  expect(outcome.candidates[0]!.score?.value).toBe(100000000);
  expect(outcome.verdict).toBe("not-verifiable");
  expect(outcome.reasons).toContain("insufficient-search");
});
const article = {
  title: "Synthetic article",
  author: [{ family: "Alpha" }],
  issued: { literal: "2021" },
};
const cr = (doi: string, title = "Synthetic article", author = "Alpha") => ({
  DOI: doi,
  title: [title],
  author: [{ family: author }],
  published: { "date-parts": [[2021]] },
});
it("returns a Verdict when the Crossref rate row stays locked past the database transaction timeout", async () => {
  openalex.respond("/works", 200, { results: [] });
  crossref.respond("/works", 200, {
    message: { items: [cr("10.5555/crossref-395")] },
  });
  const blocker = new pg.Client({ connectionString: service.appUrl });
  const observer = new pg.Client({ connectionString: service.appUrl });
  try {
    await Promise.all([blocker.connect(), observer.connect()]);
    await blocker.query(
      "INSERT INTO verification.source_rates(source) VALUES ('crossref') ON CONFLICT DO NOTHING",
    );
    await blocker.query("BEGIN");
    await blocker.query(
      "SELECT source FROM verification.source_rates WHERE source='crossref' FOR UPDATE",
    );
    const release = async () => {
      try {
        await expect
          .poll(
            async () => {
              const result = await observer.query(
                "SELECT 1 FROM verification.source_waiters WHERE source='crossref'",
              );
              return result.rowCount;
            },
            { timeout: 8_000, interval: 25 },
          )
          .toBe(1);
        // Hold longer than Prisma's default 5 s, within the 10 s permit wait.
        await blocker.query("SELECT pg_sleep(6)");
      } finally {
        await blocker.query("ROLLBACK");
      }
    };
    const [result, released] = await Promise.allSettled([
      run(article),
      release(),
    ]);
    if (released.status === "rejected") throw released.reason;
    if (result.status === "rejected") throw result.reason;
    const { outcome } = result.value;
    expect(outcome).toMatchObject({
      verdict: "correct",
      failedSources: [],
    });
  } finally {
    await Promise.all([observer.end(), blocker.end()]);
  }
});
it("reaches Mixed citation from independently opposing title and author components", async () => {
  openalex.respondSequence("/works", [
    {
      status: 200,
      body: { results: [oa(201, "Synthetic article", "Zzzzzz")] },
    },
    {
      status: 200,
      body: { results: [oa(201, "Synthetic article", "Zzzzzz")] },
    },
    { status: 200, body: { results: [oa(202, "ZZZZZZZZZZZZZZZZZ", "Alpha")] } },
  ]);
  crossref.respond("/works", 200, { message: { items: [] } });
  const { outcome } = await run(article);
  expect(outcome.verdict).toBe("mixed-citation");
  expect(outcome.reasons).toEqual(["mixed-components"]);
  expect(outcome.candidates.map((c) => c.score?.value)).toEqual([
    64285714, 57142857,
  ]);
  expect(
    outcome.candidates[0]!.fields.find((f) => f.field === "title"),
  ).toMatchObject({
    reference: "Synthetic article",
    candidate: "Synthetic article",
    score: { value: 100000000 },
  });
});
it("does not build Mixed citation from a conflicting identity group", async () => {
  // The author component shares a DOI with a complete record but conflicts on PMID.
  const author = {
    ...oa(77825, "ZZZZZZZZZZZZZZZZZ", "Alpha"),
    doi: "10.5555/author-component",
    ids: { pmid: "5" },
  };
  const conflicting = {
    id: "https://openalex.org/W77824",
    title: "Synthetic article review",
    authorships: [
      { author: { display_name: "Alpha" } },
      { author: { display_name: "Beta" } },
    ],
    publication_year: 2015,
    doi: "10.5555/author-component",
    ids: { pmid: "6" },
  };
  openalex.respondSequence(
    "/works",
    [oa(77823, "Synthetic article", "Zzzzzz"), conflicting, author].map(
      (record) => ({ status: 200, body: { results: [record] } }),
    ),
  );
  crossref.respond("/works", 200, { message: { items: [] } });
  const { outcome } = await run(article);
  // The conflicting record is complete and carries no counterevidence.
  const record = outcome.candidates.find(
    (c) => c.id === "https://openalex.org/W77824",
  )!;
  for (const field of ["title", "author"])
    expect(
      record.fields.find((f) => f.field === field)?.score?.value,
    ).toBeGreaterThanOrEqual(50000000);
  expect(outcome).toMatchObject({
    verdict: "not-verifiable",
    reasons: ["ambiguous-identity"],
  });
});
it.each([
  [77826, 77827, 77828],
  [77829, 77827, 77828],
])(
  "keeps an equal top Score tie with a conflicting group ambiguous regardless of order: W%i",
  async (consistent, first, second) => {
    // Identical complete metadata, so all three Scores tie; only the IDs differ.
    const record = (n: number, doi: string, pmid?: string) => ({
      id: `https://openalex.org/W${n}`,
      title: "Synthetic article review",
      authorships: [
        { author: { display_name: "Alpha" } },
        { author: { display_name: "Beta" } },
      ],
      publication_year: 2015,
      doi,
      ...(pmid ? { ids: { pmid } } : {}),
    });
    openalex.respondSequence(
      "/works",
      [
        record(consistent, "10.5555/consistent"),
        record(first, "10.5555/conflict", "1"),
        record(second, "10.5555/conflict", "2"),
      ].map((r) => ({ status: 200, body: { results: [r] } })),
    );
    crossref.respond("/works", 200, { message: { items: [] } });
    const { outcome } = await run(article);
    expect(new Set(outcome.candidates.map((c) => c.score?.value)).size).toBe(1);
    expect(outcome).toMatchObject({
      verdict: "not-verifiable",
      reasons: ["ambiguous-identity"],
    });
  },
);
it("keeps mandatory DOI failure ahead of independently received Mixed evidence", async () => {
  const doi = "10.5555/mandatory";
  crossref.respond(`/api/handles/${doi}`, 503, {});
  crossref.respond(`/works/${doi}`, 404, {});
  openalex.respond(`/works/doi:${doi}`, 404, {});
  crossref.respond("/works", 200, {
    message: {
      items: [
        cr("10.5555/title-component", "Synthetic article", "Zzzzzz"),
        cr("10.5555/author-component", "ZZZZZZZZZZZZZZZZZ", "Alpha"),
      ],
    },
  });
  const { outcome } = await run({ ...article, DOI: doi });
  expect(outcome.verdict).toBe("not-verifiable");
  expect(outcome.reasons).toEqual(["mandatory-resolution-incomplete"]);
  expect(outcome.candidates).toHaveLength(2);
  expect(outcome.failedSources).toContain("doi.org");
});
it("keeps confirmed DOI nonexistence ahead of Mixed evidence", async () => {
  const doi = "10.5555/nonexistent";
  crossref.respond(`/api/handles/${doi}`, 404, {
    responseCode: 100,
    handle: doi,
  });
  crossref.respond(`/works/${doi}`, 404, {});
  openalex.respond(`/works/doi:${doi}`, 404, {});
  crossref.respond("/works", 200, {
    message: {
      items: [
        cr("10.5555/title-component", "Synthetic article", "Zzzzzz"),
        cr("10.5555/author-component", "ZZZZZZZZZZZZZZZZZ", "Alpha"),
      ],
    },
  });
  const { outcome } = await run({ ...article, DOI: doi });
  expect(outcome.verdict).toBe("doi-conflict");
  expect(outcome.reasons).toEqual(["doi-nonexistent"]);
  expect(outcome.candidates).toHaveLength(2);
});
it.each(["openalex", "crossref"] as const)(
  "independently establishes the intended Source when %s returns a foreign DOI record",
  async (source) => {
    const doi = "10.5555/foreign";
    crossref.respond(`/api/handles/${doi}`, 200, {
      responseCode: 1,
      handle: doi,
    });
    if (source === "openalex") {
      openalex.respond(`/works/doi:${doi}`, 200, {
        ...oa(203, "ZZZZZZZZZZZZZZZZZ", "Zzzzzz"),
        doi,
      });
      crossref.respond(`/works/${doi}`, 404, {});
    } else {
      crossref.respond(`/works/${doi}`, 200, {
        message: cr(doi, "ZZZZZZZZZZZZZZZZZ", "Zzzzzz"),
      });
      openalex.respond(`/works/doi:${doi}`, 404, {});
    }
    crossref.respond("/works", 200, {
      message: { items: [cr("10.5555/intended")] },
    });
    const { outcome } = await run({ ...article, DOI: doi });
    expect(outcome.verdict).toBe("doi-conflict");
    expect(outcome.reasons).toEqual(["foreign-doi"]);
    expect(outcome.bestMatchId).toBe("crossref:10.5555/intended");
    expect(openalex.requests[0]?.path).toBe(`/works/doi:${doi}`);
  },
);
// DOI first (#390) skips the OpenAlex search only once the DOI lookup has
// identified the cited work. A foreign or unresolvable DOI still needs the
// independent search (ADR-0007 identifier-first precedence, ADR-0008 rule 2).
it("searches OpenAlex for the intended Source when the DOI lookup does not identify the cited work", async () => {
  const doi = "10.5555/foreign-openalex";
  crossref.respond(`/api/handles/${doi}`, 200, {
    responseCode: 1,
    handle: doi,
  });
  openalex.respond(`/works/doi:${doi}`, 404, {});
  crossref.respond(`/works/${doi}`, 404, {});
  openalex.respond("/works", 200, {
    results: [
      { ...oa(204, "Synthetic article", "Alpha"), doi: "10.5555/intended" },
    ],
  });
  crossref.respond("/works", 200, { message: { items: [] } });
  const { outcome } = await run({ ...article, DOI: doi });
  expect(outcome.verdict).toBe("doi-conflict");
  expect(outcome.reasons).toEqual(["foreign-doi"]);
  expect(outcome.bestMatchId).toBe("https://openalex.org/W204");
  expect(outcome.identity).toMatchObject({ kind: "independent-bibliography" });
});
it("uses Crossref metadata for an identified DOI without asking OpenAlex", async () => {
  const doi = "10.5555/crossref-doi-first";
  crossref.respond(`/api/handles/${doi}`, 200, {
    responseCode: 1,
    handle: doi,
  });
  crossref.respond(`/works/${doi}`, 200, { message: cr(doi) });
  openalex.respond(`/works/doi:${doi}`, 200, {
    ...oa(205, "Synthetic article", "Alpha"),
    doi,
    publication_year: 2020,
  });
  const { outcome } = await run({ ...article, DOI: doi });
  expect(outcome).toMatchObject({
    verdict: "correct",
    bestMatchId: `crossref:${doi}`,
    identity: { kind: "supplied-doi" },
  });
  expect(crossref.requests.map((request) => request.path)).toEqual([
    `/api/handles/${doi}`,
    `/works/${doi}`,
  ]);
  expect(openalex.requests).toHaveLength(0);
});
it("falls back to the OpenAlex DOI lookup when Crossref has no record", async () => {
  const doi = "10.5555/identified-by-doi";
  crossref.respond(`/api/handles/${doi}`, 200, {
    responseCode: 1,
    handle: doi,
  });
  crossref.respond(`/works/${doi}`, 404, {});
  openalex.respond(`/works/doi:${doi}`, 200, {
    ...oa(205, "Synthetic article", "Alpha"),
    doi: `https://doi.org/${doi}`,
  });
  const { outcome } = await run({ ...article, DOI: doi });
  expect(outcome).toMatchObject({
    verdict: "correct",
    bestMatchId: "https://openalex.org/W205",
    identity: { kind: "supplied-doi" },
  });
  expect(crossref.requests.map((request) => request.path)).toEqual([
    `/api/handles/${doi}`,
    `/works/${doi}`,
  ]);
  expect(openalex.requests.map((request) => request.path)).toEqual([
    `/works/doi:${doi}`,
  ]);
});
it("continues to Crossref after an OpenAlex failure and distinguishes that failure from authority loss", async () => {
  openalex.respond("/works", 503, {});
  crossref.respond("/works", 200, {
    message: { items: [cr("10.5555/crossref-match")] },
  });
  const { outcome } = await run(article);
  expect(outcome.verdict).toBe("correct");
  expect(outcome.failedSources).toEqual(["openalex"]);
  expect(outcome.candidates).toMatchObject([
    {
      source: "crossref",
      id: "crossref:10.5555/crossref-match",
      score: { value: 100000000 },
    },
  ]);
  // ADR-0007 per-call rule: an HTTP error is retried once per call and does not
  // stop the source's later operations.
  expect(
    outcome.evidence
      .filter((e) => e.source === "openalex")
      .every((e) => e.outcome === "unavailable" && e.attempts === 2),
  ).toBe(true);
});
it.each(["neither", "openalex", "crossref"] as const)(
  "requires both searches for Not found when %s is unavailable",
  async (unavailable) => {
    openalex.respond("/works", 200, { results: [] });
    crossref.respond("/works", 200, { message: { items: [] } });
    if (unavailable !== "neither") {
      const source = unavailable === "openalex" ? openalex : crossref;
      source.respond("/works", 503, {});
    }
    const { outcome } = await run(article);
    if (unavailable !== "neither") {
      expect(outcome.verdict).toBe("not-verifiable");
      expect(outcome.failedSources).toEqual([unavailable]);
      return;
    }
    expect(outcome.verdict).toBe("not-found");
    expect(outcome.reasons).toEqual(["search-completed"]);
    expect(
      outcome.evidence.filter((e) => e.outcome === "no-record"),
    ).toHaveLength(6);
    expect(openalex.requests).toHaveLength(3);
    expect(crossref.requests).toHaveLength(3);
  },
);
it("shares the OpenAlex daily search cap across worker restarts and names it in Not verifiable", async () => {
  // The failed first attempt and its retry consume both slots.
  openalex.respondSequence("/works", [
    { status: 503, body: {} },
    {
      status: 200,
      body: { results: [oa(77125, "Synthetic article", "Alpha")] },
    },
  ]);
  crossref.respond("/works", 200, { message: { items: [] } });
  const cappedService = await startTestService(54890, 0, {
    ...crossref.env,
    SOURCE_TASTER_BIBLIOGRAPHIC_PREVIEW: "uncalibrated",
    SOURCE_TASTER_TEST_FIELD_SEARCH: "true",
    SOURCE_TASTER_OPENALEX_ENABLED: "true",
    SOURCE_TASTER_OPENALEX_BASE_URL:
      openalex.env.SOURCE_TASTER_CROSSREF_BASE_URL,
    SOURCE_TASTER_SEARCH_SETTINGS: '{"openalexDailySearchCap":2}',
  });
  try {
    const first = await run(article, cappedService);
    expect(first.outcome.verdict).toBe("correct");
    expect(openalex.requests).toHaveLength(2);
    await cappedService.restart();
    openalex.respond("/works", 200, { results: [] });
    const capped = await run(article, cappedService);
    expect(capped.outcome.verdict).toBe("not-verifiable");
    expect(capped.outcome.failedSources).toEqual(["openalex"]);
    expect(capped.outcome.evidence).toContainEqual(
      expect.objectContaining({
        source: "openalex",
        outcome: "unavailable",
        reason: "rate-budget",
        reasonDetail: "daily-search-cap-reached",
        attempts: 0,
      }),
    );
    expect(openalex.requests).toHaveLength(2);
    expect(crossref.requests).toHaveLength(3);

    const doi = "10.5555/openalex-at-cap";
    crossref.respond(`/api/handles/${doi}`, 200, {
      responseCode: 1,
      handle: doi,
    });
    openalex.respond(`/works/doi:${doi}`, 200, {
      ...oa(77126, "Synthetic article", "Alpha"),
      doi: `https://doi.org/${doi}`,
    });
    const identifier = await run({ ...article, DOI: doi }, cappedService);
    expect(identifier.outcome.verdict).toBe("correct");
    expect(openalex.requests).toHaveLength(3);
    expect(openalex.requests.at(-1)?.path).toBe(`/works/doi:${doi}`);
  } finally {
    await cappedService.stop();
  }
}, 60_000);
it("does not present malformed completed metadata as a successful empty search", async () => {
  openalex.respond("/works", 200, {
    results: [{ title: "invalid without record ID" }],
  });
  crossref.respond("/works", 200, { message: { items: [] } });
  const { outcome } = await run(article);
  expect(outcome.verdict).toBe("not-verifiable");
  // Malformed metadata blocks Not found, but OpenAlex answered: a data
  // finding, not a failed Data source (#78).
  expect(outcome.reasons).toEqual(["insufficient-search"]);
  expect(outcome.failedSources).toEqual([]);
  expect(outcome.evidence[0]).toMatchObject({
    outcome: "unavailable",
    reason: "invalid-metadata",
    raw: { results: [{ title: "invalid without record ID" }] },
  });
});
it("leaves equal top Scores for different Sources ambiguous", async () => {
  openalex.respondSequence("/works", [
    {
      status: 200,
      body: {
        results: [
          {
            id: "https://openalex.org/W301",
            title: "Synthetic article",
            doi: "10.5555/one",
          },
        ],
      },
    },
    {
      status: 200,
      body: {
        results: [
          { ...oa(302, "Synthetic article", "Alpha"), doi: "10.5555/two" },
        ],
      },
    },
    { status: 200, body: { results: [] } },
  ]);
  crossref.respond("/works", 200, { message: { items: [] } });
  const { outcome } = await run(article);
  expect(outcome.candidates.map((c) => c.score?.value)).toEqual([
    100000000, 100000000,
  ]);
  expect(outcome.verdict).toBe("not-verifiable");
  expect(outcome.reasons).toEqual(["ambiguous-identity"]);
});
it("keeps a low equal Score tie with missing identity comparisons insufficient", async () => {
  openalex.respondSequence("/works", [
    {
      status: 200,
      body: {
        results: [
          {
            id: "https://openalex.org/W303",
            title: "Synthetic article review",
            doi: "10.5555/three",
          },
        ],
      },
    },
    {
      status: 200,
      body: {
        results: [
          {
            id: "https://openalex.org/W304",
            title: "Synthetic article review",
            doi: "10.5555/four",
          },
        ],
      },
    },
    { status: 200, body: { results: [] } },
  ]);
  crossref.respond("/works", 200, { message: { items: [] } });
  const { outcome } = await run(article);
  const [first, second] = outcome.candidates.map((c) => c.score?.value);
  expect(first).toBe(second);
  // Between the synthetic 50% counterevidence and 85% overall thresholds.
  expect(first).toBeGreaterThanOrEqual(50000000);
  expect(first).toBeLessThan(85000000);
  expect(outcome.verdict).toBe("not-verifiable");
  expect(outcome.reasons).toEqual(["insufficient-search"]);
});
it("does not contact another source when exact identifier identity is settled, and compares remaining supplied identifiers", async () => {
  const doi = "10.5555/identifier-stop";
  crossref.respond(`/api/handles/${doi}`, 200, {
    responseCode: 1,
    handle: doi,
  });
  openalex.respond(`/works/doi:${doi}`, 200, {
    ...oa(303, "Synthetic article", "Alpha"),
    doi,
    ids: { pmid: "https://pubmed.ncbi.nlm.nih.gov/123" },
  });
  const { outcome } = await run({ ...article, DOI: doi, PMID: "999" });
  expect(outcome.verdict).toBe("exists-with-deviations");
  expect(outcome.identity.kind).toBe("supplied-doi");
  expect(openalex.requests).toHaveLength(1);
  expect(crossref.requests).toHaveLength(2);
  expect(
    outcome.candidates[0]!.fields.find((f) => f.field === "PMID"),
  ).toMatchObject({ reference: "999", candidate: "123", reason: "unweighted" });
});
it("does not collapse conflicting known identifiers just because another identifier agrees", async () => {
  openalex.respondSequence("/works", [
    {
      status: 200,
      body: {
        results: [
          {
            id: "https://openalex.org/W402",
            title: "Synthetic article",
            doi: "10.5555/shared",
            ids: { pmid: "https://pubmed.ncbi.nlm.nih.gov/111" },
          },
        ],
      },
    },
    {
      status: 200,
      body: {
        results: [
          {
            ...oa(401, "Synthetic article", "Alpha"),
            doi: "10.5555/shared",
            ids: { pmid: "https://pubmed.ncbi.nlm.nih.gov/222" },
          },
        ],
      },
    },
    { status: 200, body: { results: [] } },
  ]);
  crossref.respond("/works", 200, { message: { items: [] } });
  const { outcome } = await run(article);
  expect(outcome.verdict).toBe("not-verifiable");
  expect(outcome.reasons).toEqual(["ambiguous-identity"]);
});
it("publishes the sole launch OpenAPI document", async () => {
  const { readFile } = await import("node:fs/promises");
  const actual: unknown = await (
    await fetch(`${service.apiUrl}/v1/openapi.json`)
  ).json();
  const expected: unknown = JSON.parse(
    await readFile(
      new URL(
        "../../../packages/contract-verification/openapi.json",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  expect(actual).toEqual(expected);
  expect(
    Object.keys((actual as { paths: Record<string, unknown> }).paths).every(
      (path) => path.startsWith("/v1/"),
    ),
  ).toBe(true);
});
it("records supplied PMID identity separately from independent bibliographic proof", async () => {
  openalex.respond("/works/pmid:77002", 200, {
    ...oa(501, "Synthetic article", "Alpha"),
    ids: { pmid: "https://pubmed.ncbi.nlm.nih.gov/77002" },
  });
  const { outcome } = await run({ ...article, PMID: "77002" });
  expect(outcome).toMatchObject({
    verdict: "correct",
    identity: {
      kind: "supplied-identifier",
      candidateId: "https://openalex.org/W501",
    },
  });
  expect(openalex.requests).toHaveLength(1);
  expect(crossref.requests).toHaveLength(0);
});
it("records unsupported PMCID capability without inventing a lookup or negative evidence", async () => {
  openalex.respond("/works", 200, { results: [] });
  crossref.respond("/works", 200, { message: { items: [] } });
  const { outcome } = await run({ ...article, PMCID: "PMC5815332" });
  expect(outcome.verdict).toBe("not-verifiable");
  expect(outcome.failedSources).toEqual([]);
  expect(outcome.evidence).toContainEqual(
    expect.objectContaining({
      source: "openalex",
      operation: "pmcid",
      outcome: "unsupported",
      attempts: 0,
    }),
  );
  expect(openalex.requests.some((r) => r.path.includes("/works/pmcid:"))).toBe(
    false,
  );
});
it("does not resolve competing identity using a Score with an excluded resource-limited comparison", async () => {
  openalex.respondSequence("/works", [
    { status: 200, body: { results: [oa(601, "Z".repeat(120000), "Zzzzzz")] } },
    { status: 200, body: { results: [oa(602, "Synthetic article", "Alpha")] } },
    { status: 200, body: { results: [] } },
  ]);
  crossref.respond("/works", 200, { message: { items: [] } });
  const { outcome } = await run(article);
  expect(
    outcome.candidates.find((c) => c.id === "https://openalex.org/W601")
      ?.fields,
  ).toContainEqual(
    expect.objectContaining({
      field: "title",
      reason: "resource-limit",
      score: null,
    }),
  );
  expect(outcome.verdict).toBe("not-verifiable");
  expect(outcome.reasons).toContain("development-route-incomplete");
});
it("normalizes a supplied PMID URL while preserving the raw field and exact Score", async () => {
  openalex.respond("/works/pmid:77002", 200, {
    ...oa(701, "Synthetic article", "Alpha"),
    ids: { pmid: "https://pubmed.ncbi.nlm.nih.gov/77002" },
  });
  const { outcome } = await run({
    ...article,
    PMID: "https://pubmed.ncbi.nlm.nih.gov/77002/",
  });
  expect(outcome.verdict).toBe("correct");
  expect(outcome.candidates[0]!.score?.value).toBe(100000000);
  expect(outcome.candidates[0]!.fields).toContainEqual(
    expect.objectContaining({
      field: "PMID",
      reference: "https://pubmed.ncbi.nlm.nih.gov/77002/",
      candidate: "77002",
    }),
  );
});
it("logs a repeated source record reached by different identifiers without evaluating it twice", async () => {
  const doi = "10.5555/repeated-record";
  crossref.respond(`/api/handles/${doi}`, 200, {
    responseCode: 1,
    handle: doi,
  });
  openalex.respond(`/works/doi:${doi}`, 200, { ...oa(801), doi });
  openalex.respond("/works/pmid:77002", 200, {
    ...oa(801),
    doi,
    ids: { pmid: "https://pubmed.ncbi.nlm.nih.gov/77002" },
  });
  openalex.respond("/works", 200, { results: [] });
  crossref.respond("/works", 200, { message: { items: [] } });
  const { outcome } = await run({ ...article, DOI: doi, PMID: "77002" });
  expect(outcome.candidates).toHaveLength(1);
  expect(outcome.candidates[0]!.identifiers).toEqual([
    `doi:${doi}`,
    "pmid:77002",
  ]);
  expect(outcome.evidence).toContainEqual(
    expect.objectContaining({
      source: "openalex",
      operation: "pmid",
      skippedDuplicates: ["https://openalex.org/W801"],
    }),
  );
});

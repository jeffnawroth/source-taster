// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, expect, it } from "vitest";
import { CheckResponse } from "@source-taster/contract-verification";
import { readSseFrames } from "@source-taster/contract-verification/client";
import { startTestService } from "./support/service.ts";
import { startDoiFixtures } from "./support/doi-fixtures.ts";
const containing = (items: unknown[]): unknown =>
  expect.arrayContaining(items) as unknown;
const matching = (item: unknown): unknown =>
  expect.objectContaining(item) as unknown;
let fixtures: Awaited<ReturnType<typeof startDoiFixtures>>;
let service: Awaited<ReturnType<typeof startTestService>>;
beforeAll(async () => {
  fixtures = await startDoiFixtures();
  service = await startTestService(
    Number(process.env.SOURCE_TASTER_TEST_DOI_PORT ?? 54174),
    0,
    fixtures.env,
  );
});
afterAll(async () => {
  await service?.stop();
  await fixtures?.stop();
});
async function check(input: string | object) {
  const response = await fetch(`${service.apiUrl}/v1/checks`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(typeof input === "string" ? { text: input } : input),
  });
  expect(response.status).toBe(201);
  const created = CheckResponse.parse(await response.json()).data;
  const stream = await fetch(
    `${service.apiUrl}/v1/checks/${created.id}/events`,
    { signal: AbortSignal.timeout(15000) },
  );
  const events: unknown[] = [];
  for await (const frame of readSseFrames(stream.body!))
    events.push(JSON.parse(frame.data));
  const snapshot = CheckResponse.parse(
    await (await fetch(`${service.apiUrl}/v1/checks/${created.id}`)).json(),
  ).data;
  return { created, snapshot, events };
}
it("does not accept a nonexistent response for a different Handle as DOI nonexistence", async () => {
  fixtures.respond("/api/handles/10.5555/wrong-handle", 404, {
    responseCode: 100,
    handle: "10.5555/another",
  });
  fixtures.respond("/works/10.5555/wrong-handle", 404, {});
  const { snapshot } = await check("doi:10.5555/wrong-handle");
  expect(snapshot.references[0]!.outcome).toMatchObject({
    kind: "verdict",
    verdict: "not-verifiable",
    reasons: ["mandatory-resolution-incomplete"],
  });
});

it("does not confirm DOI nonexistence from an earlier failed response when its successful retry body is oversized", async () => {
  const doi = "10.5555/retry-body-isolation";
  fixtures.respondSequence(`/api/handles/${doi}`, [
    { status: 503, body: { responseCode: 100, handle: doi } },
    { status: 200, body: {}, headers: { "content-length": "6000000" } },
  ]);
  fixtures.respond(`/works/${doi}`, 404, {});
  const { snapshot } = await check(`doi:${doi}`);
  expect(snapshot.references[0]!.outcome).toMatchObject({
    kind: "verdict",
    verdict: "not-verifiable",
    evidence: containing([
      matching({
        source: "doi.org",
        outcome: "unavailable",
        reason: "response-size",
        status: 200,
        attempts: 2,
      }),
    ]),
  });
});

it("uses confirmed neutral nonexistence for a covered DOI conflict", async () => {
  const response = JSON.parse(
    await readFile(
      new URL("./fixtures/doi/handle-nonexistent.json", import.meta.url),
      "utf8",
    ),
  ) as unknown;
  fixtures.respond(
    "/api/handles/10.5555/source-taster-fixture-nonexistent",
    404,
    response,
  );
  fixtures.respond("/works/10.5555/source-taster-fixture-nonexistent", 404, {});
  const { snapshot } = await check(
    "doi:10.5555/source-taster-fixture-nonexistent",
  );
  expect(snapshot.references[0]!.outcome).toMatchObject({
    kind: "verdict",
    verdict: "doi-conflict",
    reasons: ["doi-nonexistent"],
    identity: { kind: "unresolved" },
  });
});
it.each([
  "legislation",
  "legal_case",
  "standard",
  "patent",
  "personal_communication",
  "map",
  "song",
  "manuscript",
])(
  "applies coverage first to known unsupported CSL type %s even with a DOI",
  async (type) => {
    const { snapshot } = await check({
      references: [
        {
          originalText: "Synthetic unsupported type",
          fields: { type, DOI: "10.5555/outside" },
        },
      ],
    });
    expect(snapshot.references[0]!.outcome).toMatchObject({
      kind: "verdict",
      verdict: "not-verifiable",
      reasons: ["outside-coverage"],
      evidence: [],
      candidates: [],
    });
  },
);
const arithmeticCases = [
  // Independently worked ADR-0025 examples, not a calibration corpus.
  {
    field: "title",
    supplied: "Jouranl",
    metadata: "Journal",
    value: 85714286,
    overall: 89285715,
  },
  {
    field: "title",
    supplied: "ABC",
    metadata: "ABD",
    value: 66666667,
    overall: 75000000,
  },
  {
    field: "title",
    supplied: "Müller",
    metadata: "Mueller",
    value: 100000000,
    overall: 100000000,
  },
  {
    field: "title",
    supplied: "Mueller",
    metadata: "Muller",
    value: 85714286,
    overall: 89285715,
  },
  {
    field: "title",
    supplied: "MÃ¼ller",
    metadata: "Muller",
    value: 100000000,
    overall: 100000000,
  },
  {
    field: "page",
    supplied: "125–126",
    metadata: "123–128",
    value: 100000000,
    overall: 100000000,
  },
  {
    field: "page",
    supplied: "127–130",
    metadata: "123–128",
    value: 50000000,
    overall: 91666667,
  },
  {
    field: "page",
    supplied: "123–8",
    metadata: "123–128",
    value: 100000000,
    overall: 100000000,
  },
  // 199,999,999 / 200,000,000 rounds to 100 at storage precision, but
  // one absent cited page must retain the independent deviation flag and cap.
  {
    field: "page",
    supplied: "1–200000000",
    metadata: "1–199999999",
    value: 99999999,
    overall: 99999999,
  },
  {
    field: "volume",
    supplied: "Vol. 12 (3)",
    metadata: "12",
    value: 100000000,
    overall: 100000000,
  },
  {
    field: "container-title",
    supplied: "Journal of Testing (JOT)",
    metadata: "Journal of Testing",
    value: 100000000,
    overall: 100000000,
  },
];
it.each(arithmeticCases)(
  "replays the fixed $field example $supplied / $metadata through HTTP with exact integer arithmetic",
  async (c) => {
    fixtures.respond("/api/handles/10.5555/arithmetic", 200, {
      responseCode: 1,
      handle: "10.5555/arithmetic",
    });
    fixtures.respond("/works/10.5555/arithmetic", 200, {
      message: {
        DOI: "10.5555/arithmetic",
        [c.field]:
          c.field === "title" || c.field === "container-title"
            ? [c.metadata]
            : c.metadata,
      },
    });
    const { snapshot } = await check({
      references: [
        {
          originalText: `Synthetic arithmetic ${c.supplied}`,
          fields: { DOI: "10.5555/arithmetic", [c.field]: c.supplied },
        },
      ],
    });
    expect(snapshot.references[0]!.outcome).toMatchObject({
      kind: "verdict",
      candidates: [
        {
          score: { value: c.overall },
          fields: containing([
            matching({
              field: c.field,
              score: { value: c.value, fullAgreement: c.value === 100000000 },
            }),
          ]),
        },
      ],
    });
  },
);
it.each(["web", "worker"] as const)(
  "refuses uncalibrated activation in the production %s process",
  async (entry) => {
    const { startProcess, testDatabase } =
      await import("./support/processes.ts");
    const process = startProcess(
      entry,
      {
        SOURCE_TASTER_MODE: "standalone",
        DATABASE_URL: testDatabase().appUrl,
        SOURCE_TASTER_DOI_PREVIEW: "uncalibrated",
        NODE_ENV: "production",
      },
      { inheritEnv: false },
    );
    expect(await process.exited).toBe(78);
    expect(process.output()).toContain(
      "Uncalibrated DOI rules cannot be released or activated",
    );
  },
);
it("does not retry or invent a conflict when provider Retry-After exceeds the permitted retry window", async () => {
  fixtures.respond(
    "/api/handles/10.5555/cooldown",
    429,
    { responseCode: 2 },
    { "retry-after": "3" },
  );
  fixtures.respond("/works/10.5555/cooldown", 404, {});
  const { snapshot } = await check("doi:10.5555/cooldown");
  expect(snapshot.references[0]!.outcome).toMatchObject({
    kind: "verdict",
    verdict: "not-verifiable",
    reasons: ["mandatory-resolution-incomplete"],
    evidence: containing([
      matching({
        source: "doi.org",
        attempts: 1,
        status: 429,
        reason: "rate-budget",
      }),
    ]),
  });
});
it("refuses an oversized comparison honestly instead of running unbounded work or inferring identity from the remaining DOI Score", async () => {
  fixtures.respond("/api/handles/10.5555/resource-bound", 200, {
    responseCode: 1,
    handle: "10.5555/resource-bound",
  });
  fixtures.respond("/works/10.5555/resource-bound", 200, {
    message: { DOI: "10.5555/resource-bound", title: ["a".repeat(1600)] },
  });
  const { snapshot } = await check({
    references: [
      {
        originalText: "Synthetic comparison resource bound",
        fields: {
          DOI: "10.5555/resource-bound",
          title: "a".repeat(1599) + "b",
        },
      },
    ],
  });
  expect(snapshot.references[0]!.outcome).toMatchObject({
    kind: "verdict",
    verdict: "not-verifiable",
    identity: { kind: "unresolved" },
    reasons: ["development-route-incomplete"],
    candidates: [
      {
        fields: containing([
          matching({ field: "title", score: null, reason: "resource-limit" }),
        ]),
      },
    ],
  });
});

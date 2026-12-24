// SPDX-License-Identifier: AGPL-3.0-or-later
// #299 / ADR-0029: one Check at the launch settings must not exhaust a Data
// source's permit wait with its own References. Deterministic: fake timers, the
// in-memory permit model, and the synthetic load fixtures for answers and
// latencies. No request leaves the process.
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  defaultSearchSettings,
  ownCheckPermitWaitMs,
  type Evidence,
  type SearchSettings,
  type StructuredReference,
} from "@source-taster/core";
import { loadConfig, parseSearchSettings } from "../src/config.ts";
import { referenceExecution } from "../src/checks/verification-runtime.ts";
import { systemSourceClock } from "../src/sources/doi.ts";
import {
  classify,
  syntheticPolicy,
  syntheticWorkload,
} from "../scripts/load/replay.ts";
import { launchConfiguration } from "./support/launch-configuration.ts";
import { permitModel } from "./support/permit-model.ts";

const base = "http://127.0.0.1:9";
const config = loadConfig({
  SOURCE_TASTER_MODE: "standalone",
  DATABASE_URL: "postgres://unused@127.0.0.1:9/unused",
  SOURCE_TASTER_DOI_PREVIEW: "uncalibrated",
  SOURCE_TASTER_BIBLIOGRAPHIC_PREVIEW: "uncalibrated",
  SOURCE_TASTER_DOI_RESOLVER_BASE_URL: base,
  SOURCE_TASTER_CROSSREF_BASE_URL: base,
  SOURCE_TASTER_OPENALEX_ENABLED: "true",
  SOURCE_TASTER_OPENALEX_BASE_URL: base,
  SOURCE_TASTER_EUROPEPMC_ENABLED: "true",
  SOURCE_TASTER_EUROPEPMC_BASE_URL: base,
});
// The target bibliography size (FA-UEB-42): 100 References in one Check.
const references = 100;

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** Answers a Crossref call instead of the fixture's plain latency. */
type Crossref = (call: { search: boolean; inFlight: number }) => {
  status: number;
  latencyMs: number;
};
/**
 * Crossref as measured on 23 and 24 December 2026 (#524): searches take 2.6 to
 * 20.8 s, and the more requests are in flight, the more of them end at once in
 * a 429 without Retry-After. Seeded, so every run is the same.
 */
function disturbedCrossref(): Crossref {
  const searchSeconds = [2.6, 3.5, 4.5, 5.5, 6.9, 8.5, 10.5, 13, 16.5, 20.8];
  let seed = 524;
  const random = () =>
    (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  return ({ search, inFlight }) => {
    const refused = inFlight === 1 ? 0.05 : inFlight === 2 ? 0.3 : 0.6;
    if (random() < refused) return { status: 429, latencyMs: 300 };
    return {
      status: 200,
      latencyMs: search
        ? 1000 * searchSeconds[Math.floor(random() * searchSeconds.length)]!
        : 300,
    };
  };
}

/** Runs one Check through its pool of active References on a fake clock. */
async function runCheck(options: {
  settings: SearchSettings;
  grants: "fifo" | "first-poll";
  latencyMs: number;
  notFindableShare: number;
  crossref?: Crossref;
}) {
  vi.useFakeTimers({
    toFake: [
      "Date",
      "setTimeout",
      "clearTimeout",
      "setInterval",
      "clearInterval",
    ],
  });
  const policy = syntheticPolicy({
    findableLatencyMs: options.latencyMs,
    notFindableLatencyMs: options.latencyMs,
  });
  const requests: string[] = [];
  let crossrefInFlight = 0;
  vi.stubGlobal(
    "fetch",
    (input: URL | string, init?: RequestInit) =>
      new Promise<Response>((resolve, reject) => {
        const url = new URL(String(input));
        const source = classify(url);
        requests.push(source);
        const answer = policy({ source, url, method: init?.method ?? "GET" });
        if (!answer) throw new Error(`No fixture for ${source}`);
        const crossref = source === "crossref" ? options.crossref : undefined;
        const { status, latencyMs } =
          crossref?.({
            search: url.pathname === "/works",
            inFlight: ++crossrefInFlight,
          }) ?? answer;
        const end = () => {
          if (crossref) crossrefInFlight -= 1;
        };
        const signal = init?.signal ?? undefined;
        signal?.throwIfAborted();
        const timer = setTimeout(() => {
          signal?.removeEventListener("abort", abort);
          end();
          resolve(
            new Response(JSON.stringify(answer.body), {
              status,
              headers: { "content-type": "application/json" },
            }),
          );
        }, latencyMs);
        function abort() {
          clearTimeout(timer);
          end();
          reject(signal!.reason as Error);
        }
        signal?.addEventListener("abort", abort, { once: true });
      }),
  );
  const clock = { now: () => Date.now(), sleep: systemSourceClock.sleep };
  const budget = permitModel(options.settings, clock, {
    grants: options.grants,
  });
  const verify = referenceExecution(
    { ...config, searchSettings: options.settings },
    undefined as never,
    { clock, budget: () => budget },
  );
  const [check] = syntheticWorkload({
    checks: 1,
    referencesPerCheck: references,
    notFindableShare: options.notFindableShare,
  });
  const queue = check!.map((entry): StructuredReference => ({
    originalText: entry.originalText,
    span: { start: 0, end: entry.originalText.length },
    csl: { type: "article-journal", ...entry.fields },
    fieldSources: {},
    structuring: { path: "user", version: "load-fixture" },
  }));
  const evidence: Evidence[] = [];
  const verdicts: string[] = [];
  let finished = 0;
  // The Check's active References: each slot takes the next one when free.
  const slots = Array.from(
    { length: options.settings.activeReferencesPerCheck },
    async () => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        const outcome = await verify(next, { startedAt: Date.now() });
        if (outcome.kind === "verdict") {
          evidence.push(...outcome.evidence);
          verdicts.push(outcome.verdict);
        }
        finished += 1;
      }
    },
  );
  const done = Promise.all(slots);
  const started = Date.now();
  while (finished < references) {
    await vi.advanceTimersByTimeAsync(25);
    // Let stream work scheduled outside the faked timers settle.
    await new Promise<void>((resolve) => setImmediate(resolve));
    if (Date.now() - started > 7_200_000) throw new Error("Check stalled");
  }
  await done;
  const failed = (reason: string) =>
    evidence.filter((e) => e.outcome === "unavailable" && e.reason === reason);
  return {
    evidence,
    verdicts,
    requests,
    rateBudget: failed("rate-budget"),
    deadline: failed("deadline"),
    elapsedMs: Date.now() - started,
    stats: budget.stats,
  };
}

const launch = parseSearchSettings(undefined);
// The values before #299, built directly: the launch validation refuses them.
const crossrefBefore524 = {
  requestTimeoutMs: 3000,
  intervalMs: 200,
  searchIntervalMs: 1000,
  concurrency: 1,
  maxWaitMs: 10000,
};
const before: SearchSettings = {
  ...defaultSearchSettings,
  activeReferencesPerCheck: 10,
  sources: { ...defaultSearchSettings.sources, crossref: crossrefBefore524 },
};

const launchPacing = parseSearchSettings(
  JSON.stringify(launchConfiguration.searchSettings),
);

describe("one Check's own References (#299, ADR-0029)", () => {
  it("launch settings bound the own-Check permit wait below every source's maxWaitMs", () => {
    expect(launch).toEqual(defaultSearchSettings);
    for (const source of Object.values(launch.sources))
      expect(ownCheckPermitWaitMs(launch, source)).toBeLessThanOrEqual(
        source.maxWaitMs,
      );
    expect(ownCheckPermitWaitMs(launch, launch.sources.crossref)).toBe(41600);
    expect(ownCheckPermitWaitMs(before, before.sources.crossref)).toBe(30000);
    expect(() =>
      parseSearchSettings(JSON.stringify({ activeReferencesPerCheck: 10 })),
    ).toThrow(/crossref needs 183000 ms, maxWaitMs is 45000 ms/u);
  });

  it("launch settings: no rate-budget and no deadline from the Check itself", async () => {
    const run = await runCheck({
      settings: launch,
      grants: "fifo",
      latencyMs: 70,
      notFindableShare: 1,
    });
    // Every not-findable Reference asks Crossref all three searches.
    expect(run.requests.filter((s) => s === "crossref").length).toBe(
      3 * references,
    );
    expect(run.rateBudget).toEqual([]);
    expect(run.deadline).toEqual([]);
    expect(run.stats.waitBudgetSpent).toEqual({});
    for (const source of ["openalex", "crossref", "europepmc"] as const)
      expect(run.stats.longestGrantWaitMs[source]).toBeLessThanOrEqual(
        ownCheckPermitWaitMs(launch, launch.sources[source]),
      );
  }, 120_000);

  it("launch settings: no permit wait runs out of maxWaitMs even when every answer nears the request timeout", async () => {
    // Searches this slow end Reference runs at their 120 s deadline. A permit
    // wait cut by the deadline is source latency, not contention: it reports
    // `deadline`, and no wait runs out of its own wait budget (#356).
    const run = await runCheck({
      settings: launch,
      grants: "fifo",
      latencyMs: 2900,
      notFindableShare: 1,
      crossref: () => ({ status: 200, latencyMs: 19_900 }),
    });
    expect(run.stats.waitBudgetSpent).toEqual({});
    expect(run.rateBudget).toEqual([]);
    // The deadline ends Crossref waits; each one says `deadline`. Other
    // `deadline` evidence (a call that reaches the deadline before its wait)
    // may add to the count.
    const crossrefWaits = run.stats.deadlineReached.crossref ?? 0;
    expect(crossrefWaits).toBeGreaterThan(0);
    expect(
      run.deadline.filter((e) => e.source === "crossref").length,
    ).toBeGreaterThanOrEqual(crossrefWaits);
    for (const source of ["openalex", "crossref", "europepmc"] as const)
      expect(run.stats.longestGrantWaitMs[source]).toBeLessThanOrEqual(
        ownCheckPermitWaitMs(launch, launch.sources[source]),
      );
  }, 120_000);

  it("launch pacing: a list of 100 not-findable References finishes within 180 s with no rate-budget and no deadline", async () => {
    const run = await runCheck({
      settings: launchPacing,
      grants: "fifo",
      latencyMs: 300,
      notFindableShare: 1,
    });
    expect(run.requests.filter((s) => s === "crossref").length).toBe(
      3 * references,
    );
    expect(run.rateBudget).toEqual([]);
    expect(run.deadline).toEqual([]);
    expect(run.stats.waitBudgetSpent).toEqual({});
    for (const source of ["openalex", "crossref", "europepmc"] as const)
      expect(run.stats.longestGrantWaitMs[source]).toBeLessThanOrEqual(
        ownCheckPermitWaitMs(launchPacing, launchPacing.sources[source]),
      );
    // FA-UEB-42, in the model only: the shipped pacing needs more than 300 s.
    expect(run.elapsedMs).toBeLessThan(180_000);
  }, 120_000);

  it("the settings before #299 exhaust the Crossref permit wait on their own", async () => {
    const run = await runCheck({
      settings: before,
      grants: "first-poll",
      latencyMs: 70,
      notFindableShare: 1,
    });
    expect(run.rateBudget.length).toBeGreaterThan(0);
    expect(new Set(run.rateBudget.map((e) => e.source))).toContain("crossref");
    expect(run.stats.waitBudgetSpent.crossref).toBeGreaterThan(0);
  }, 120_000);

  it("three active References alone do not hold the bound without first-come grants", async () => {
    // Every Reference is found by its first OpenAlex search: whichever waiter
    // polls first takes the freed permit, and one waiter loses until its wait
    // budget is spent.
    const run = await runCheck({
      settings: launch,
      grants: "first-poll",
      latencyMs: 300,
      notFindableShare: 0,
    });
    expect(run.stats.waitBudgetSpent.openalex).toBeGreaterThan(0);
    const fifo = await runCheck({
      settings: launch,
      grants: "fifo",
      latencyMs: 300,
      notFindableShare: 0,
    });
    expect(fifo.rateBudget).toEqual([]);
    expect(fifo.stats.waitBudgetSpent).toEqual({});
  }, 120_000);

  it("first-come grants alone do not save ten active References", async () => {
    const run = await runCheck({
      settings: before,
      grants: "fifo",
      latencyMs: 2900,
      notFindableShare: 1,
    });
    expect(run.stats.waitBudgetSpent.crossref).toBeGreaterThan(0);
  }, 120_000);
});

describe("a slow Crossref that refuses parallel requests (#524)", () => {
  const share = 0.22;
  const missing = Math.round(references * share);
  const run = (settings: SearchSettings) =>
    runCheck({
      settings,
      grants: "fifo",
      latencyMs: 300,
      notFindableShare: share,
      crossref: disturbedCrossref(),
    });
  const count = (verdicts: string[], verdict: string) =>
    verdicts.filter((v) => v === verdict).length;

  it("launch pacing still decides the References that need Crossref", async () => {
    const result = await run(launchPacing);
    expect(result.verdicts).toHaveLength(references);
    expect(count(result.verdicts, "not-verifiable")).toBeLessThanOrEqual(2);
  }, 120_000);

  it("the settings before #524 left most of them Not verifiable", async () => {
    const result = await run({
      ...launchPacing,
      sources: {
        ...launchPacing.sources,
        crossref: {
          ...crossrefBefore524,
          intervalMs: 125,
          searchIntervalMs: 400,
          concurrency: 3,
        },
      },
    });
    expect(count(result.verdicts, "not-verifiable")).toBeGreaterThan(
      missing / 2,
    );
  }, 120_000);
});

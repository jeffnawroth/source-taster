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

/** Runs one Check through its pool of active References on a fake clock. */
async function runCheck(options: {
  settings: SearchSettings;
  grants: "fifo" | "first-poll";
  latencyMs: number;
  notFindableShare: number;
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
  vi.stubGlobal(
    "fetch",
    (input: URL | string, init?: RequestInit) =>
      new Promise<Response>((resolve, reject) => {
        const url = new URL(String(input));
        const source = classify(url);
        requests.push(source);
        const answer = policy({ source, url, method: init?.method ?? "GET" });
        if (!answer) throw new Error(`No fixture for ${source}`);
        const signal = init?.signal ?? undefined;
        signal?.throwIfAborted();
        const timer = setTimeout(() => {
          signal?.removeEventListener("abort", abort);
          resolve(
            new Response(JSON.stringify(answer.body), {
              status: answer.status,
              headers: { "content-type": "application/json" },
            }),
          );
        }, answer.latencyMs);
        function abort() {
          clearTimeout(timer);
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
  let finished = 0;
  // The Check's active References: each slot takes the next one when free.
  const slots = Array.from(
    { length: options.settings.activeReferencesPerCheck },
    async () => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        const outcome = await verify(next, { startedAt: Date.now() });
        if (outcome.kind === "verdict") evidence.push(...outcome.evidence);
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
    if (Date.now() - started > 3_600_000) throw new Error("Check stalled");
  }
  await done;
  const failed = (reason: string) =>
    evidence.filter((e) => e.outcome === "unavailable" && e.reason === reason);
  return {
    evidence,
    requests,
    rateBudget: failed("rate-budget"),
    deadline: failed("deadline"),
    elapsedMs: Date.now() - started,
    stats: budget.stats,
  };
}

const launch = parseSearchSettings(undefined);
// The values before #299, built directly: the launch validation refuses them.
const before: SearchSettings = {
  ...defaultSearchSettings,
  activeReferencesPerCheck: 10,
};

// The pacing of the launch configuration (ADR-0029, note of 2026-12-22): inside
// ADR-0007's caps, which need Crossref's polite pool and an OpenAlex key.
const launchPacing = parseSearchSettings(
  JSON.stringify({
    activeReferencesPerCheck: 3,
    sources: {
      openalex: { intervalMs: 100, concurrency: 3 },
      crossref: { intervalMs: 125, searchIntervalMs: 400, concurrency: 3 },
    },
  }),
);

describe("one Check's own References (#299, ADR-0029)", () => {
  it("launch settings bound the own-Check permit wait below every source's maxWaitMs", () => {
    expect(launch).toEqual(defaultSearchSettings);
    for (const source of Object.values(launch.sources))
      expect(ownCheckPermitWaitMs(launch, source)).toBeLessThanOrEqual(
        source.maxWaitMs,
      );
    expect(ownCheckPermitWaitMs(launch, launch.sources.crossref)).toBe(7600);
    expect(ownCheckPermitWaitMs(before, before.sources.crossref)).toBe(30000);
    expect(() =>
      parseSearchSettings(JSON.stringify({ activeReferencesPerCheck: 10 })),
    ).toThrow(/crossref needs 30000 ms, maxWaitMs is 10000 ms/u);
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
    // Answers this slow end Reference runs at their 30 s deadline. A permit
    // wait cut by the deadline is source latency, not contention: it reports
    // `deadline`, and no wait runs out of its own wait budget (#356).
    const run = await runCheck({
      settings: launch,
      grants: "fifo",
      latencyMs: 2900,
      notFindableShare: 1,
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

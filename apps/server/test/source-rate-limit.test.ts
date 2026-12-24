// SPDX-License-Identifier: AGPL-3.0-or-later
// #524: Crossref answers some requests with 429 and no Retry-After, and its
// searches can take many seconds. Fake timers and the in-memory permit model;
// no request leaves the process.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  defaultSearchSettings,
  type Evidence,
  type SearchSettings,
} from "@source-taster/core";
import { createDoiAdapters, systemSourceClock } from "../src/sources/doi.ts";
import { launchConfiguration } from "./support/launch-configuration.ts";
import { parseSearchSettings } from "../src/config.ts";
import { permitModel } from "./support/permit-model.ts";

const base = "http://127.0.0.1:9";
const launch = parseSearchSettings(
  JSON.stringify(launchConfiguration.searchSettings),
);
interface Answer {
  status: number;
  afterMs: number;
  headers?: Record<string, string>;
}
type Provider = (call: { search: boolean; url: URL; index: number }) => Answer;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function crossref(
  provider: Provider,
  settings: SearchSettings = launch,
  dispatch?: Parameters<typeof createDoiAdapters>[0]["dispatch"],
) {
  const sent: { at: number; search: boolean }[] = [];
  let inFlight = 0;
  const peak = { all: 0, searches: 0 };
  let searches = 0;
  vi.stubGlobal(
    "fetch",
    (input: URL | string, init?: RequestInit) =>
      new Promise<Response>((resolve, reject) => {
        const url = new URL(String(input));
        const search = url.pathname === "/works";
        const answer = provider({ search, url, index: sent.length });
        sent.push({ at: Date.now(), search });
        peak.all = Math.max(peak.all, ++inFlight);
        if (search) peak.searches = Math.max(peak.searches, ++searches);
        const end = () => {
          inFlight -= 1;
          if (search) searches -= 1;
        };
        const timer = setTimeout(() => {
          end();
          resolve(
            new Response("{}", {
              status: answer.status,
              headers: answer.headers,
            }),
          );
        }, answer.afterMs);
        init?.signal?.addEventListener(
          "abort",
          () => {
            clearTimeout(timer);
            end();
            reject(init.signal!.reason as Error);
          },
          { once: true },
        );
      }),
  );
  const clock = { now: () => Date.now(), sleep: systemSourceClock.sleep };
  // One budget, two workers: the shared cooldown must reach both.
  const budget = permitModel(settings, clock, { grants: "fifo" });
  const worker = () =>
    createDoiAdapters({
      resolverBase: base,
      crossrefBase: base,
      budget,
      settings,
      timeoutReason: "timeout",
      permitDeadlineReason: "deadline",
      clock,
      dispatch,
    });
  const call = (operation: Evidence["operation"], deadlineMs = 90_000) =>
    worker()
      .request(
        "crossref",
        new URL(operation === "doi" ? "/works/10.5555%2Fx" : "/works", base),
        Date.now() + deadlineMs,
        operation,
      )
      .then(({ evidence }) => ({ ...evidence, endedAt: Date.now() }));
  return { call, sent, peak };
}
/** Runs the fake clock until the calls have ended. */
async function settle<T>(work: Promise<T>): Promise<T> {
  let ended = false;
  void work.finally(() => (ended = true)).catch(() => {});
  while (!ended) await vi.advanceTimersByTimeAsync(25);
  return work;
}
const limited: Answer = { status: 429, afterMs: 300 };

describe("a Crossref 429 without Retry-After (#524)", () => {
  it("is retried after a growing pause until Crossref answers", async () => {
    const { call, sent } = crossref(({ index }) =>
      index < 3 ? limited : { status: 200, afterMs: 500 },
    );
    const evidence = await settle(call("combined"));
    expect(evidence).toMatchObject({ reason: "response", attempts: 4 });
    const pauses = sent.slice(1).map((s, i) => s.at - sent[i]!.at - 300);
    [1000, 2000, 4000].forEach((pause, i) => {
      expect(pauses[i]).toBeGreaterThanOrEqual(pause);
      expect(pauses[i]).toBeLessThan(pause + 500);
    });
  });

  it("ends as rate-budget once the retries are spent", async () => {
    const { call } = crossref(() => limited);
    expect(await settle(call("combined"))).toMatchObject({
      outcome: "unavailable",
      reason: "rate-budget",
      status: 429,
      attempts: 5,
    });
  });

  it("counts a permit that was not dispatched as no attempt", async () => {
    let withheld = 0;
    const { call, sent } = crossref(
      () => ({ status: 200, afterMs: 200 }),
      launch,
      async (invoke) => (withheld++ < 5 ? null : invoke()),
    );
    expect(await settle(call("combined"))).toMatchObject({
      reason: "response",
      attempts: 1,
    });
    expect(withheld).toBe(6);
    expect(sent).toHaveLength(1);
  });

  it("still pauses the other workers after the last retry", async () => {
    const { call, sent } = crossref(({ index }) =>
      index < 5 ? limited : { status: 200, afterMs: 200 },
    );
    const given = await settle(call("combined"));
    expect(given.attempts).toBe(5);
    expect((await settle(call("doi"))).reason).toBe("response");
    expect(sent[5]!.at - given.endedAt).toBeGreaterThanOrEqual(8_000);
  });

  it("does not report the 429 of an earlier attempt for a timeout", async () => {
    const { call } = crossref(({ index }) =>
      index === 0 ? limited : { status: 200, afterMs: 60_000 },
    );
    const evidence = await settle(call("combined"));
    expect(evidence).toMatchObject({ reason: "timeout", attempts: 3 });
    expect(evidence).not.toHaveProperty("status");
  });

  it("never waits past the Reference deadline", async () => {
    const { call } = crossref(() => limited);
    const began = Date.now();
    const evidence = await settle(call("combined", 3_000));
    expect(evidence).toMatchObject({ reason: "rate-budget", attempts: 2 });
    expect(evidence.endedAt - began).toBeLessThanOrEqual(3_000);
  });

  it("pauses the other workers' Crossref calls as well", async () => {
    const { call, sent } = crossref(({ index }) =>
      index === 0 ? limited : { status: 200, afterMs: 200 },
    );
    const first = call("combined");
    await vi.advanceTimersByTimeAsync(350);
    const others = [call("doi"), call("title")];
    await settle(Promise.all([first, ...others]));
    expect(sent[0]!.at + 300 + 1000).toBeLessThanOrEqual(sent[1]!.at);
  });

  it("keeps the timeout retry separate from the rate-limit retries", async () => {
    const { call } = crossref(({ index }) =>
      index === 0
        ? limited
        : index === 1
          ? { status: 200, afterMs: 60_000 }
          : { status: 200, afterMs: 500 },
    );
    expect(await settle(call("combined"))).toMatchObject({
      reason: "response",
      attempts: 3,
    });
  });

  it("is not retried on a source without rate-limit retries", async () => {
    const settings = structuredClone(launch);
    delete settings.sources.crossref.rateLimitRetries;
    const { call } = crossref(() => limited, settings);
    expect(await settle(call("combined"))).toMatchObject({
      reason: "rate-budget",
      attempts: 1,
    });
  });
});

describe("slow Crossref searches (#524)", () => {
  it("waits for a search that needs 15 s but not for such a DOI lookup", async () => {
    const { call } = crossref(() => ({ status: 200, afterMs: 15_000 }));
    expect(await settle(call("combined"))).toMatchObject({
      reason: "response",
      attempts: 1,
    });
    expect(await settle(call("doi"))).toMatchObject({
      reason: "timeout",
      attempts: 2,
    });
  });

  it("a DOI lookup does not wait behind the searches in flight or queued", async () => {
    const { call, peak } = crossref(({ search }) => ({
      status: 200,
      afterMs: search ? 15_000 : 200,
    }));
    const began = Date.now();
    const searches = [call("combined"), call("title"), call("authors-year")];
    await vi.advanceTimersByTimeAsync(1_000);
    const doi = await settle(call("doi"));
    expect(doi.reason).toBe("response");
    expect(doi.endedAt - began).toBeLessThan(2_000);
    await settle(Promise.all(searches));
    expect(peak).toEqual({ all: 3, searches: 2 });
  });

  it("the shipped defaults keep one shared connection", async () => {
    const { call, peak } = crossref(
      () => ({ status: 200, afterMs: 500 }),
      defaultSearchSettings,
    );
    await settle(Promise.all([call("combined"), call("title"), call("doi")]));
    expect(peak.all).toBe(1);
  });
});

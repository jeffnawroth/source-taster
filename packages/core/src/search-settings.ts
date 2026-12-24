// SPDX-License-Identifier: AGPL-3.0-or-later
// Operator-changeable search operating settings (spec #70, ADR-0007). Every
// value can change retrieved evidence, so the exact settings are recorded with
// each article and book result and their hash enters its Search strategy version.
// These settings are the single source of truth for what runs; the Version 1
// DOI tracer limits are derived from the defaults below.
import type { SourceName } from "./verification.ts";
/**
 * ADR-0007 hard deadline per running Reference; not an Operator setting. It
 * leaves room for three Crossref searches at the durations measured for #524;
 * it can still cut them when every one comes close to its own timeout.
 */
export const referenceDeadlineMs = 120000;
/** $0.90 of the $1 daily OpenAlex allowance at $0.001 per search. */
export const defaultOpenAlexDailySearchCap = 900;
export interface SourceSettings {
  /** Bound of one request, including its complete body (ADR-0007: 3 s). */
  requestTimeoutMs: number;
  /** Crossref only: the longer bound of one bibliographic search (#524). */
  searchTimeoutMs?: number;
  /** Minimum spacing between actual sends, shared by all workers. */
  intervalMs: number;
  /** Crossref keeps a separate, slower spacing for bibliographic queries. */
  searchIntervalMs?: number;
  /** Concurrent in-flight requests across all workers; absent is unbounded. */
  concurrency?: number;
  /**
   * Crossref only: how many of `concurrency` bibliographic searches may use.
   * The others belong to DOI lookups, which then never wait behind a slow
   * search (#524). Absent: both share all of them in one queue.
   */
  searchConcurrency?: number;
  /**
   * Crossref only: retries after a 429 that names no Retry-After, each after a
   * doubled pause that holds back every worker (#524). Absent is none.
   */
  rateLimitRetries?: number;
  /**
   * Longest wait for a permit before this source is unavailable
   * (rate-budget). The wait always ends at the Reference deadline as well;
   * a wait the deadline ends first is reported as `deadline` (#356).
   */
  maxWaitMs: number;
  /** Identifier batching (ADR-0007): most distinct identifiers per request. */
  batchSize?: number;
  /** Collection time before a batch asks for its permit. */
  batchWindowMs?: number;
}
export interface SearchSettings {
  maxRetries: number;
  /** A 429/5xx Retry-After above this bound is not retried. */
  retryAfterMaxMs: number;
  /**
   * ADR-0007: at most this many running References per Check (ADR-0029: also
   * bounded by every source's permit wait, see ownCheckPermitWaitMs).
   */
  activeReferencesPerCheck: number;
  /** Concurrent References one worker process executes. */
  workerConcurrency: number;
  /** Shared searches per UTC day. Identifier lookups are outside this cap. */
  openalexDailySearchCap?: number;
  sources: Record<SourceName, SourceSettings>;
}
// Initial operating values. Europe PMC, Semantic Scholar, arXiv and Open
// Library use the ADR-0007 initial caps (10/s self-imposed, 1/s, one per 3 s
// on a single connection, 3/s). doi.org (20/s) matches ADR-0007 as well.
// Crossref (5/s single records, 1/s searches, one connection) and OpenAlex
// (1/s, one connection) deliberately keep the slower #74/#77 development
// values rather than ADR-0007's 8/s, 2.5/s, three connections and 25/s: the
// development preview runs in Crossref's public pool and without OpenAlex
// prepaid usage, which ADR-0007's caps assume.
//
// ADR-0029 (#299): three active References per Check is the largest value at
// which one Check's own References cannot exhaust a 10 s permit wait on a
// single-connection source with a 3 s request timeout (arXiv needs 9.6 s).
// Crossref searches may take 20 s (#524), so Crossref's permit wait is longer:
// 1.1 s + 2 x 20.1 s + 3 x 0.1 s = 41.6 s. The server refuses inconsistent
// settings.
export const defaultSearchSettings: SearchSettings = Object.freeze({
  maxRetries: 1,
  retryAfterMaxMs: 2000,
  activeReferencesPerCheck: 3,
  workerConcurrency: 20,
  sources: Object.freeze({
    "doi.org": { requestTimeoutMs: 3000, intervalMs: 50, maxWaitMs: 10000 },
    crossref: {
      requestTimeoutMs: 3000,
      searchTimeoutMs: 20000,
      intervalMs: 200,
      searchIntervalMs: 1000,
      concurrency: 1,
      rateLimitRetries: 4,
      maxWaitMs: 45000,
    },
    openalex: {
      requestTimeoutMs: 3000,
      intervalMs: 1000,
      concurrency: 1,
      maxWaitMs: 10000,
    },
    europepmc: {
      requestTimeoutMs: 3000,
      intervalMs: 100,
      concurrency: 1,
      maxWaitMs: 10000,
    },
    // ADR-0007: collect for at most 200 ms, at most 500 identifiers.
    semanticscholar: {
      requestTimeoutMs: 3000,
      intervalMs: 1000,
      concurrency: 1,
      maxWaitMs: 10000,
      batchSize: 500,
      batchWindowMs: 200,
    },
    // ADR-0007: one id_list request per three-second opportunity, collecting
    // until the permit is granted. The API returns at most 2000 results per
    // request; 100 identifiers keep the GET URL short.
    arxiv: {
      requestTimeoutMs: 3000,
      intervalMs: 3000,
      concurrency: 1,
      maxWaitMs: 10000,
      batchSize: 100,
      batchWindowMs: 0,
    },
    // ADR-0007: Open Library 3 requests/s (334 ms keeps actual sends at or
    // below it). Google Books has no ADR-0007 cap; one request per second is
    // a conservative development value pending a provider allowance (#79).
    // Neither catalog is bounded by a connection limit.
    openlibrary: { requestTimeoutMs: 3000, intervalMs: 334, maxWaitMs: 10000 },
    url: { requestTimeoutMs: 5000, intervalMs: 0, maxWaitMs: 10000 },
    internetarchive: {
      requestTimeoutMs: 3000,
      intervalMs: 200,
      maxWaitMs: 10000,
    },
    googlebooks: { requestTimeoutMs: 3000, intervalMs: 1000, maxWaitMs: 10000 },
  }),
});
/**
 * Spacing that a dispatch adds to the source's rate key on top of its interval
 * (the 100 ms dispatch window of the shared source budget).
 */
export const permitDispatchMarginMs = 100;
/**
 * Allowance per permit grant for the 25 ms permit poll plus the grant and
 * dispatch transactions.
 */
export const permitGrantSlackMs = 100;
/**
 * ADR-0029: the longest a permit wait of one Reference can last because of
 * its own Check, under first-come first-served permit grants. Each running
 * Reference has at most one call per source outstanding, so at most N - 1
 * other References of the Check are in flight or queued ahead of it. Each of
 * them holds the head of the queue for at most one step: the larger rate
 * spacing, or, with a connection bound, the longest request timeout plus the
 * dispatch margin (the permit is held until the response ends). The source's last
 * send, possibly this Reference's own previous call, adds one spacing. Waits
 * behind other Checks and provider rate-limit cooldowns are not included:
 * they are load, not self-contention.
 */
export function ownCheckPermitWaitMs(
  settings: Pick<SearchSettings, "activeReferencesPerCheck">,
  source: SourceSettings,
) {
  const spacing =
    Math.max(source.intervalMs, source.searchIntervalMs ?? 0) +
    permitDispatchMarginMs;
  const step =
    source.concurrency === undefined
      ? spacing
      : Math.max(
          spacing,
          Math.max(source.requestTimeoutMs, source.searchTimeoutMs ?? 0) +
            permitDispatchMarginMs,
        );
  const others = settings.activeReferencesPerCheck - 1;
  return (
    spacing +
    others * step +
    settings.activeReferencesPerCheck * permitGrantSlackMs
  );
}
/** Sources whose permit wait one Check's own References can exhaust. */
export function selfContendedSources(settings: SearchSettings) {
  return (Object.keys(settings.sources) as SourceName[]).filter(
    (name) =>
      ownCheckPermitWaitMs(settings, settings.sources[name]) >
      settings.sources[name].maxWaitMs,
  );
}
/** Flat record of the settings for the stored Search configuration. */
export function flattenSearchSettings(settings: SearchSettings) {
  const flat: Record<string, string | number> = {};
  for (const [key, value] of Object.entries(settings))
    if (key !== "sources") flat[`settings.${key}`] = value as string | number;
  for (const [source, values] of Object.entries(settings.sources))
    for (const [key, value] of Object.entries(values))
      flat[`settings.${source}.${key}`] = value as number;
  return flat;
}

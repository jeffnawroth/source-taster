// SPDX-License-Identifier: AGPL-3.0-or-later
// In-memory model of the shared permit budget (src/sources/budget.ts) for
// fake-clock tests. It keeps the budget's rate keys, cooldown, reservations,
// dispatch spacing and 25 ms polling, and decides grants with the same
// `permitGrantable` rule. Timers are the global ones, so fake timers drive it.
import {
  permitDispatchMarginMs,
  referenceDeadlineMs,
  type SearchSettings,
  type SourceName,
} from "@source-taster/core";
import { permitGrantable, permitWaitEnded } from "../../src/sources/budget.ts";
import type { SourceBudget } from "../../src/sources/doi.ts";

export interface PermitModelStats {
  /** Longest wait from first poll to grant, per Data source. */
  longestGrantWaitMs: Partial<Record<SourceName, number>>;
  /**
   * Waits that ended without a permit because the source's wait budget
   * (maxWaitMs) ran out: the exhaustion #299 is about.
   */
  waitBudgetSpent: Partial<Record<SourceName, number>>;
  /** Waits cut short by the Reference deadline instead. */
  deadlineReached: Partial<Record<SourceName, number>>;
}

/**
 * `fifo` is the ADR-0029 rule. `first-poll` is the rule before #299: whichever
 * waiter polls first after the slot frees gets it, regardless of arrival.
 */
export function permitModel(
  settings: SearchSettings,
  clock: { now(): number },
  options: { grants: "fifo" | "first-poll" },
): SourceBudget & { stats: PermitModelStats } {
  const nextAt = new Map<string, number>();
  const reservations = new Map<
    string,
    { source: SourceName; expiresAt: number }
  >();
  const waiters = new Map<SourceName, number[]>();
  const stats: PermitModelStats = {
    longestGrantWaitMs: {},
    waitBudgetSpent: {},
    deadlineReached: {},
  };
  let sequence = 0;
  let reservationId = 0;
  const leave = (source: SourceName, seq: number) => {
    const queue = waiters.get(source) ?? [];
    const index = queue.indexOf(seq);
    if (index >= 0) queue.splice(index, 1);
  };
  const sleep = (ms: number, signal?: AbortSignal) =>
    new Promise<void>((resolve, reject) => {
      signal?.throwIfAborted();
      const timer = setTimeout(() => {
        signal?.removeEventListener("abort", abort);
        resolve();
      }, ms);
      function abort() {
        clearTimeout(timer);
        reject(signal!.reason as Error);
      }
      signal?.addEventListener("abort", abort, { once: true });
    });
  return {
    stats,
    defer: (source, delayMs) => {
      nextAt.set(
        source,
        Math.max(nextAt.get(source) ?? 0, clock.now() + delayMs),
      );
      return Promise.resolve();
    },
    acquire: async (source, operation, deadline, handover) => {
      const key =
        source === "doi.org" || source === "crossref"
          ? `${source}:${operation === "doi" ? "doi" : "combined"}`
          : `${source}:all`;
      const limits = settings.sources[source];
      const interval =
        source === "crossref" && operation !== "doi"
          ? (limits.searchIntervalMs ?? limits.intervalMs)
          : limits.intervalMs;
      const began = clock.now();
      const waitUntil = Math.min(deadline, began + limits.maxWaitMs);
      const seq = ++sequence;
      const queue = waiters.get(source) ?? [];
      waiters.set(source, queue);
      queue.push(seq);
      let granted = false;
      try {
        while (clock.now() < waitUntil) {
          handover?.throwIfAborted();
          const now = clock.now();
          for (const [id, r] of reservations)
            if (r.source === source && r.expiresAt <= now)
              reservations.delete(id);
          const inFlight = [...reservations.values()].filter(
            (r) => r.source === source,
          ).length;
          if (
            permitGrantable({
              now,
              rateNextAt: nextAt.get(key) ?? 0,
              cooldownNextAt: nextAt.get(source) ?? 0,
              inFlight,
              concurrency: limits.concurrency,
              ahead:
                options.grants === "fifo"
                  ? queue.filter((other) => other < seq).length
                  : 0,
            })
          ) {
            granted = true;
            stats.longestGrantWaitMs[source] = Math.max(
              stats.longestGrantWaitMs[source] ?? 0,
              now - began,
            );
            const id = String(++reservationId);
            reservations.set(id, {
              source,
              expiresAt:
                now +
                Math.min(referenceDeadlineMs, Math.max(0, deadline - now)),
            });
            return {
              permit: {
                release: () => {
                  leave(source, seq);
                  reservations.delete(id);
                  return Promise.resolve();
                },
                dispatch: async (send) => {
                  // The budget prepares a dispatch in a database transaction,
                  // so a refused dispatch always costs time; without it a
                  // reacquire near the deadline would never let the clock move.
                  await sleep(1);
                  const now = clock.now();
                  const reservation = reservations.get(id);
                  const remaining = Math.min(
                    deadline - now,
                    (reservation?.expiresAt ?? 0) - now - 100,
                  );
                  if (
                    remaining <= 0 ||
                    (nextAt.get(key) ?? 0) > now ||
                    (nextAt.get(source) ?? 0) > now
                  )
                    return null;
                  const timeoutMs = Math.min(
                    limits.requestTimeoutMs,
                    remaining,
                  );
                  reservation!.expiresAt = now + timeoutMs + 100;
                  nextAt.set(key, now + interval + permitDispatchMarginMs);
                  leave(source, seq);
                  return {
                    pending: send(Math.min(timeoutMs, deadline - now)),
                  };
                },
              },
            };
          }
          await sleep(
            Math.min(25, Math.max(1, waitUntil - clock.now())),
            handover,
          );
        }
        const ended = permitWaitEnded(waitUntil, deadline);
        const counted =
          ended === "wait-budget"
            ? stats.waitBudgetSpent
            : stats.deadlineReached;
        counted[source] = (counted[source] ?? 0) + 1;
        return { permit: null, ended };
      } finally {
        if (!granted) leave(source, seq);
      }
    },
  };
}

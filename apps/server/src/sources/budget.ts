// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  defaultSearchSettings,
  defaultOpenAlexDailySearchCap,
  permitDispatchMarginMs,
  type Evidence,
  type SearchSettings,
  type SourceName,
  type SourceSettings,
} from "@source-taster/core";
import { randomUUID } from "node:crypto";
import { setTimeout } from "node:timers/promises";
import type { Db } from "../db/prisma.ts";
import type { PermitWaitEnd, SourceBudget, SourcePermit } from "./doi.ts";

// A reservation covers authority waits before the send. Its durable expiry ends
// at the Reference deadline and after at most 30 seconds, so a holder lost before
// dispatch recovers within that time. It is not the request's timeout:
// dispatch preparation narrows the lease to the request/body timeout plus its margin.
// A bounded dispatch window is durably prepared before HTTP. No provider lock
// is held at invocation or across response/body I/O. The Owner guard still fences
// invocation, but waits for neither headers nor the body.
//
// #524: a source with `searchConcurrency` has two lanes, one for its searches
// and one for its identifier lookups, each with its own queue and connections.
// The source-wide cooldown always holds back both.
//
// ADR-0029: permits are granted first come, first served per lane. A
// waiter keeps its place from its first poll until its permit is dispatched,
// released or abandoned, so no later caller, in this process or another, can
// overtake it. A waiter left behind by a lost process expires with its wait
// budget (before a grant) or with its reservation (after one).

/** Longest life of a reservation that has not been sent. */
export const permitReservationMs = 30_000;
/**
 * The limits of one operation, shared with the permit model of the tests:
 * its rate key, spacing, request timeout, and the lane whose queue and
 * connections it uses.
 */
export function permitLimits(
  source: SourceName,
  operation: Evidence["operation"],
  limits: SourceSettings,
) {
  const search = source === "crossref" && operation !== "doi";
  const key =
    source === "doi.org" || source === "crossref"
      ? `${source}:${operation === "doi" ? "doi" : "combined"}`
      : `${source}:all`;
  const { concurrency, searchConcurrency } = limits;
  const separate = concurrency !== undefined && searchConcurrency !== undefined;
  return {
    key,
    intervalMs: search
      ? (limits.searchIntervalMs ?? limits.intervalMs)
      : limits.intervalMs,
    timeoutMs: search
      ? (limits.searchTimeoutMs ?? limits.requestTimeoutMs)
      : limits.requestTimeoutMs,
    lane: separate ? key : source,
    concurrency: !separate
      ? concurrency
      : search
        ? searchConcurrency
        : concurrency - searchConcurrency,
  };
}
/** The grant rule shared by the budget and the permit model of the tests. */
export function permitGrantable(state: {
  now: number;
  /** Next allowed send on this operation's rate key. */
  rateNextAt: number;
  /** Source-wide cooldown, e.g. from a provider Retry-After. */
  cooldownNextAt: number;
  /** Reservations in flight; only read when the lane has a connection bound. */
  inFlight: number;
  concurrency?: number;
  /** Waiters of the same lane that asked earlier and are still waiting. */
  ahead: number;
}) {
  return (
    state.ahead === 0 &&
    state.rateNextAt <= state.now &&
    state.cooldownNextAt <= state.now &&
    (state.concurrency === undefined || state.inFlight < state.concurrency)
  );
}
/**
 * Which bound ended a wait that ran until `waitUntil` without a grant, shared
 * with the permit model of the tests (#356). The wait budget counts only when
 * it ends before the Reference deadline; a tie is the deadline.
 */
export function permitWaitEnded(
  waitUntil: number,
  deadline: number,
): PermitWaitEnd {
  return waitUntil < deadline ? "wait-budget" : "deadline";
}
// A waiter outlives its own wait budget by this much before others skip it.
const waiterExpiryMarginMs = 1000;
export function sourceBudget(
  db: Db,
  signal?: AbortSignal,
  clock: { now(): number } = { now: Date.now },
  settings: SearchSettings = defaultSearchSettings,
): SourceBudget {
  const searchCapReached = async (cap: number) => {
    if (cap === 0) return true;
    const [day] = await db.$queryRaw<{ searches: number }[]>`
      SELECT searches FROM verification.openalex_search_days
      WHERE utc_day = (clock_timestamp() AT TIME ZONE 'UTC')::date`;
    return (day?.searches ?? 0) >= cap;
  };
  return {
    defer: async (source, delayMs) => {
      await db.$executeRaw`UPDATE verification.source_rates SET next_at=GREATEST(next_at,clock_timestamp()+${delayMs}*interval '1 millisecond') WHERE source=${source}`;
    },
    acquire: async (source, operation, deadline, handover) => {
      const stop = handover
        ? AbortSignal.any(signal ? [signal, handover] : [handover])
        : signal;
      const dailyCap =
        source === "openalex" &&
        (operation === "combined" ||
          operation === "title" ||
          operation === "authors-year")
          ? (settings.openalexDailySearchCap ?? defaultOpenAlexDailySearchCap)
          : undefined;
      if (dailyCap !== undefined && (await searchCapReached(dailyCap)))
        return { permit: null, ended: "daily-search-cap-reached" };
      const limits = settings.sources[source];
      const { key, lane, concurrency, ...own } = permitLimits(
        source,
        operation,
        limits,
      );
      const interval =
        source === "openlibrary" || source === "googlebooks"
          ? Math.max(
              own.intervalMs,
              defaultSearchSettings.sources[source].intervalMs,
            )
          : own.intervalMs;
      // A source whose permit is not granted within its wait budget becomes
      // unavailable (rate-budget); the search continues with other sources.
      // A wait the Reference deadline ends first is reported as such (#356).
      const waitUntil = Math.min(deadline, clock.now() + limits.maxWaitMs);
      const waiter = randomUUID();
      const leave = async () => {
        await db.$executeRaw`DELETE FROM verification.source_waiters WHERE id=${waiter}::uuid`;
      };
      const [place] = await db.$queryRaw<{ seq: bigint }[]>`
        INSERT INTO verification.source_waiters(id,source,expires_at)
        VALUES (${waiter}::uuid,${lane},clock_timestamp()+${Math.max(0, waitUntil - clock.now()) + waiterExpiryMarginMs}*interval '1 millisecond')
        RETURNING seq`;
      const seq = place!.seq;
      let granted = false;
      try {
        // Seed the rate row outside the poll transaction so its first insert
        // cannot make another poll wait on the creating transaction's work.
        await db.$executeRaw`INSERT INTO verification.source_rates(source) VALUES (${source}) ON CONFLICT DO NOTHING`;
        while (clock.now() < waitUntil) {
          stop?.throwIfAborted();
          const id = randomUUID();
          const acquired = await db.$transaction(async (tx) => {
            // A busy rate row is part of the permit wait. Keep the waiter's
            // FIFO place and poll again outside the transaction.
            const [locked] = await tx.$queryRaw<{ source: string }[]>`
              SELECT source FROM verification.source_rates
              WHERE source=${source} FOR UPDATE SKIP LOCKED`;
            if (!locked) return false;
            await tx.$executeRaw`INSERT INTO verification.source_rates(source) VALUES (${key}) ON CONFLICT DO NOTHING`;
            const [timestamp] = await tx.$queryRaw<
              { now: Date }[]
            >`SELECT clock_timestamp() AS now`;
            const now = timestamp!.now;
            if (clock.now() >= waitUntil) return false;
            stop?.throwIfAborted();
            await tx.sourceRequest.deleteMany({
              where: { source: lane, expiresAt: { lte: now } },
            });
            await tx.$executeRaw`DELETE FROM verification.source_waiters WHERE source=${lane} AND expires_at<=${now}`;
            const [queue] = await tx.$queryRaw<{ ahead: bigint }[]>`
            SELECT count(*) AS ahead FROM verification.source_waiters
            WHERE source=${lane} AND seq<${seq}`;
            const rate = await tx.sourceRate.findUniqueOrThrow({
              where: { source: key },
            });
            const cooldown = await tx.sourceRate.findUniqueOrThrow({
              where: { source },
            });
            if (
              !permitGrantable({
                now: now.getTime(),
                rateNextAt: rate.nextAt.getTime(),
                cooldownNextAt: cooldown.nextAt.getTime(),
                ahead: Number(queue!.ahead),
                concurrency,
                inFlight:
                  concurrency === undefined
                    ? 0
                    : await tx.sourceRequest.count({ where: { source: lane } }),
              })
            )
              return false;
            const expiresAt = new Date(
              now.getTime() +
                Math.min(
                  permitReservationMs,
                  Math.max(0, deadline - clock.now()),
                ),
            );
            await tx.sourceRequest.create({
              data: { id, source: lane, expiresAt },
            });
            // The holder keeps the head until it sends. A holder lost before
            // its send stops blocking the queue after one request timeout.
            const headUntil = new Date(
              Math.min(
                expiresAt.getTime(),
                now.getTime() +
                  limits.requestTimeoutMs +
                  permitDispatchMarginMs,
              ),
            );
            await tx.$executeRaw`UPDATE verification.source_waiters SET expires_at=${headUntil} WHERE id=${waiter}::uuid`;
            return true;
          });
          if (acquired) {
            granted = true;
            const permit: SourcePermit = {
              release: async () => {
                await leave();
                await db.sourceRequest.deleteMany({ where: { id } });
              },
              dispatch: async (send) => {
                // Budget 100 ms for DB preparation/commit and synchronous send.
                // Failure to fit this window consumes no HTTP attempt. The extra
                // spacing ensures actual sends cannot compress the provider cap.
                const began = performance.now();
                const prepared = await db.$transaction(async (tx) => {
                  await tx.$queryRaw`SELECT source FROM verification.source_rates WHERE source=${source} FOR UPDATE`;
                  const [timestamp] = await tx.$queryRaw<
                    { now: Date }[]
                  >`SELECT clock_timestamp() AS now`;
                  const now = timestamp!.now;
                  const reservation = await tx.sourceRequest.findUnique({
                    where: { id },
                  });
                  const rate = await tx.sourceRate.findUniqueOrThrow({
                    where: { source: key },
                  });
                  const cooldown = await tx.sourceRate.findUniqueOrThrow({
                    where: { source },
                  });
                  // Leave a bounded dispatch margin inside the durable lease. Timeout
                  // includes the complete body, and begins only inside send(). Expired
                  // reservations cannot dispatch even after a paused process resumes.
                  const remaining = deadline - clock.now() - 100;
                  const live =
                    (reservation?.expiresAt.getTime() ?? 0) -
                      now.getTime() -
                      100 >
                    0;
                  if (
                    !live ||
                    remaining <= 0 ||
                    rate.nextAt > now ||
                    cooldown.nextAt > now
                  )
                    return null;
                  signal?.throwIfAborted();
                  if (dailyCap !== undefined) {
                    // The dispatch window must fit within the UTC day from
                    // the database. A committed slot covers one attempt, even
                    // if the process stops between commit and the HTTP send.
                    const utcDayMs = 86_400_000;
                    if (
                      utcDayMs - (now.getTime() % utcDayMs) <=
                      permitDispatchMarginMs
                    )
                      return null;
                    const updated = await tx.$executeRaw`
                      INSERT INTO verification.openalex_search_days (utc_day, searches)
                      VALUES (${now.toISOString().slice(0, 10)}::date, 1)
                      ON CONFLICT (utc_day) DO UPDATE
                        SET searches = openalex_search_days.searches + 1
                        WHERE openalex_search_days.searches < ${dailyCap}`;
                    if (updated === 0) return "daily-search-cap-reached";
                  }
                  const timeoutMs = Math.min(own.timeoutMs, remaining);
                  await tx.sourceRequest.update({
                    where: { id },
                    data: {
                      expiresAt: new Date(now.getTime() + timeoutMs + 100),
                    },
                  });
                  await tx.sourceRate.update({
                    where: { source: key },
                    data: {
                      nextAt: new Date(
                        now.getTime() + interval + permitDispatchMarginMs,
                      ),
                    },
                  });
                  // Sent: the next waiter of this lane moves to the head.
                  await tx.$executeRaw`DELETE FROM verification.source_waiters WHERE id=${waiter}::uuid`;
                  return timeoutMs;
                });
                if (prepared === "daily-search-cap-reached")
                  return { blocked: prepared };
                if (
                  prepared === null ||
                  performance.now() - began >= 100 ||
                  clock.now() >= deadline
                )
                  return null;
                signal?.throwIfAborted();
                return {
                  pending: send(Math.min(prepared, deadline - clock.now())),
                };
              },
            };
            return { permit };
          }
          await setTimeout(
            Math.min(25, Math.max(1, waitUntil - clock.now())),
            undefined,
            { signal: stop },
          );
        }
        return {
          permit: null,
          ended:
            dailyCap !== undefined && (await searchCapReached(dailyCap))
              ? "daily-search-cap-reached"
              : permitWaitEnded(waitUntil, deadline),
        };
      } finally {
        // Not granted (wait budget spent, aborted or failed): leave the queue.
        if (!granted) await leave();
      }
    },
  };
}

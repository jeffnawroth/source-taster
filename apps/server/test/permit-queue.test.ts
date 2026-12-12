// SPDX-License-Identifier: AGPL-3.0-or-later
// ADR-0029: the shared permit budget grants first come, first served per Data
// source. Runs against PostgreSQL; no request leaves the process.
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import pg from "pg";
import {
  defaultSearchSettings,
  type SearchSettings,
} from "@source-taster/core";
import { createPrisma } from "../src/db/prisma.ts";
import { sourceBudget } from "../src/sources/budget.ts";
import type { SourcePermit } from "../src/sources/doi.ts";
import { setupDatabase } from "../scripts/db-setup.ts";
import { testDatabase } from "./support/processes.ts";

const database = testDatabase();
const db = createPrisma(database.appUrl);
const settings = (maxWaitMs: number): SearchSettings => ({
  ...defaultSearchSettings,
  sources: {
    ...defaultSearchSettings.sources,
    crossref: { ...defaultSearchSettings.sources.crossref, maxWaitMs },
  },
});
/** The permit of a wait that must be granted. */
const granted = async (
  wait: Promise<{ permit: SourcePermit | null }>,
): Promise<SourcePermit> => {
  const { permit } = await wait;
  expect(permit).not.toBeNull();
  return permit!;
};
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const waiters = async () =>
  Number(
    (
      await db.$queryRaw<
        { count: bigint }[]
      >`SELECT count(*) FROM verification.source_waiters`
    )[0]!.count,
  );

beforeAll(async () => {
  await setupDatabase(database.adminUrl, database.appUrl);
});
beforeEach(async () => {
  await db.$executeRaw`DELETE FROM verification.source_waiters`;
  await db.$executeRaw`DELETE FROM verification.source_requests`;
  await db.$executeRaw`DELETE FROM verification.source_rates`;
});
afterAll(async () => {
  await db.$disconnect();
  const admin = new pg.Client({ connectionString: database.adminUrl });
  await admin.connect();
  const owned = new URL(database.appUrl);
  await admin.query(
    `DROP DATABASE ${admin.escapeIdentifier(owned.pathname.slice(1))} WITH (FORCE)`,
  );
  await admin.query(`DROP ROLE ${admin.escapeIdentifier(owned.username)}`);
  await admin.end();
});

it("grants a freed permit to the earliest waiter, never to a later one", async () => {
  const budget = sourceBudget(db, undefined, undefined, settings(10_000));
  const deadline = Date.now() + 30_000;
  const holder = await granted(budget.acquire("crossref", "title", deadline));
  const order: string[] = [];
  const wait = (name: string) =>
    granted(budget.acquire("crossref", "title", deadline)).then((permit) => {
      order.push(name);
      return permit;
    });
  const first = wait("first");
  await pause(150);
  const second = wait("second");
  await pause(150);
  expect(await waiters()).toBe(3);
  await holder.release();
  const head = await first;
  // The later waiter keeps waiting while the earlier one holds the head.
  await pause(300);
  expect(order).toEqual(["first"]);
  await head.release();
  const next = await second;
  expect(order).toEqual(["first", "second"]);
  await next.release();
  expect(await waiters()).toBe(0);
});

it("leaves the queue when the wait budget runs out, and says so", async () => {
  const budget = sourceBudget(db, undefined, undefined, settings(300));
  const deadline = Date.now() + 30_000;
  const holder = await granted(budget.acquire("crossref", "title", deadline));
  // #356: the source's own wait budget ended the wait (rate-budget).
  expect(await budget.acquire("crossref", "title", deadline)).toEqual({
    permit: null,
    ended: "wait-budget",
  });
  expect(await waiters()).toBe(1);
  await holder.release();
  expect(await waiters()).toBe(0);
});

it("names the Reference deadline when it ends the wait before the wait budget", async () => {
  const budget = sourceBudget(db, undefined, undefined, settings(10_000));
  const holder = await granted(
    budget.acquire("crossref", "title", Date.now() + 30_000),
  );
  // #356: the deadline arrives long before maxWaitMs; it is not rate-budget.
  expect(await budget.acquire("crossref", "title", Date.now() + 300)).toEqual({
    permit: null,
    ended: "deadline",
  });
  expect(await waiters()).toBe(1);
  await holder.release();
  expect(await waiters()).toBe(0);
});

it("leaves the queue when the wait is aborted", async () => {
  const abort = new AbortController();
  const budget = sourceBudget(db, abort.signal, undefined, settings(10_000));
  const deadline = Date.now() + 30_000;
  const holder = await granted(
    sourceBudget(db, undefined, undefined, settings(10_000)).acquire(
      "crossref",
      "title",
      deadline,
    ),
  );
  const waiting = budget.acquire("crossref", "title", deadline);
  await pause(100);
  abort.abort();
  await expect(waiting).rejects.toThrow();
  await holder.release();
  expect(await waiters()).toBe(0);
});

it("skips a waiter left behind by a lost process once it expires", async () => {
  await db.$executeRaw`
    INSERT INTO verification.source_waiters(id,source,expires_at)
    VALUES (gen_random_uuid(),'crossref',clock_timestamp()-interval '1 second')`;
  const budget = sourceBudget(db, undefined, undefined, settings(1_000));
  const permit = await granted(
    budget.acquire("crossref", "title", Date.now() + 30_000),
  );
  await permit.release();
  expect(await waiters()).toBe(0);
});

it("paces Open Library ISBN and search sends through one PostgreSQL budget even with a faster configured interval", async () => {
  const limits = settings(10_000);
  limits.sources.openlibrary = {
    ...limits.sources.openlibrary,
    intervalMs: 1,
  };
  const deadlines = Date.now() + 10_000;
  const times = await Promise.all(
    (["isbn", "combined", "title", "authors-year"] as const).map(
      async (operation) => {
        const budget = sourceBudget(db, undefined, undefined, limits);
        const permit = await granted(
          budget.acquire("openlibrary", operation, deadlines),
        );
        let sent = 0;
        try {
          const dispatched = await permit.dispatch(() => {
            sent = performance.now();
            return Promise.resolve(new Response());
          });
          expect(dispatched).toHaveProperty("pending");
          return sent;
        } finally {
          await permit.release();
        }
      },
    ),
  );
  times.sort((a, b) => a - b);
  expect(times[3]! - times[0]!).toBeGreaterThanOrEqual(1000);
});

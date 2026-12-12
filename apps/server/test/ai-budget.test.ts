// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterAll, beforeAll, expect, it } from "vitest";
import { aiBudget } from "../src/ai/budget.ts";
import { createPrisma } from "../src/db/prisma.ts";
import pg from "pg";
import { setupDatabase } from "../scripts/db-setup.ts";
import { testDatabase } from "./support/processes.ts";

const database = testDatabase();
let first: ReturnType<typeof createPrisma>;
let second: ReturnType<typeof createPrisma>;
beforeAll(async () => {
  await setupDatabase(database.adminUrl, database.appUrl);
  first = createPrisma(database.appUrl);
  second = createPrisma(database.appUrl);
});
afterAll(async () => {
  await first?.$disconnect();
  await second?.$disconnect();
  const admin = new pg.Client({ connectionString: database.adminUrl });
  await admin.connect();
  try {
    const owned = new URL(database.appUrl);
    await admin.query(
      `DROP DATABASE IF EXISTS ${admin.escapeIdentifier(owned.pathname.slice(1))} WITH (FORCE)`,
    );
    await admin.query(
      `DROP ROLE IF EXISTS ${admin.escapeIdentifier(owned.username)}`,
    );
  } finally {
    await admin.end();
  }
});

const limits = { inputTokens: 9, outputTokens: 1, timeoutMs: 1000 };
const settings = {
  monthlyCapCents: 1,
  inputMicroEurosPerMillion: 1_000_000_000,
  outputMicroEurosPerMillion: 1_000_000_000,
};
const signal = new AbortController().signal;

it("reserves atomically across independent connections and settles from reported usage", async () => {
  const clock = { now: () => Date.UTC(2026, 11, 12) };
  const workerA = aiBudget(first, settings, clock);
  const workerB = aiBudget(second, settings, clock);
  let dispatches = 0;
  const results = await Promise.allSettled(
    [workerA, workerB].map((worker) =>
      worker.run(limits, signal, (report) => {
        dispatches++;
        report.usage({ inputTokens: 9, outputTokens: 1 });
        return Promise.resolve();
      }),
    ),
  );
  expect(dispatches).toBe(1);
  expect(
    results.filter((result) => result.status === "rejected"),
  ).toMatchObject([{ reason: { message: "monthly-cap-reached" } }]);
  await expect(
    workerB.run(limits, signal, () => Promise.resolve()),
  ).rejects.toThrow("monthly-cap-reached");
});

it("releases the unused portion on settlement and keeps unknown usage through UTC month rollover", async () => {
  let now = Date.UTC(2027, 0, 15);
  const worker = aiBudget(first, settings, { now: () => now });
  await expect(
    worker.run(limits, signal, (report) => {
      report.usage({ inputTokens: 0, outputTokens: 0 });
      return Promise.reject(new Error("malformed extraction"));
    }),
  ).rejects.toThrow("malformed extraction");
  await expect(
    worker.run(limits, signal, () =>
      Promise.reject(new Error("provider disconnected")),
    ),
  ).rejects.toThrow("provider disconnected");
  await expect(
    worker.run(limits, signal, () => Promise.resolve()),
  ).rejects.toThrow("monthly-cap-reached");
  now = Date.UTC(2027, 1, 1);
  await expect(
    worker.run(limits, signal, (report) => {
      report.usage({ inputTokens: 9, outputTokens: 1 });
      return Promise.resolve("completed");
    }),
  ).resolves.toBe("completed");
});

it("accounts for input and output at different gross prices", async () => {
  const worker = aiBudget(
    first,
    { ...settings, outputMicroEurosPerMillion: 500_000_000 },
    { now: () => Date.UTC(2027, 3, 10) },
  );
  await worker.run({ ...limits, outputTokens: 2 }, signal, (report) => {
    report.usage({ inputTokens: 8, outputTokens: 2 });
    return Promise.resolve();
  });
  const oneInputToken = { inputTokens: 1, outputTokens: 0, timeoutMs: 1000 };
  await worker.run(oneInputToken, signal, (report) => {
    report.usage({ inputTokens: 1, outputTokens: 0 });
    return Promise.resolve();
  });
  await expect(
    worker.run(oneInputToken, signal, () => Promise.resolve()),
  ).rejects.toThrow("monthly-cap-reached");
});

it("blocks the rest of the month when a provider contradicts its token bound", async () => {
  const worker = aiBudget(first, settings, {
    now: () => Date.UTC(2027, 4, 10),
  });
  const oneInputToken = { inputTokens: 1, outputTokens: 0, timeoutMs: 1000 };
  await expect(
    worker.run(oneInputToken, signal, (report) => {
      report.usage({ inputTokens: 2, outputTokens: 0 });
      return Promise.resolve();
    }),
  ).rejects.toThrow("ai-usage-out-of-bounds");
  await expect(
    worker.run(oneInputToken, signal, () => Promise.resolve()),
  ).rejects.toThrow("monthly-cap-reached");
});

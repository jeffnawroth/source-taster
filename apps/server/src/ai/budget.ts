// SPDX-License-Identifier: AGPL-3.0-or-later
import { z } from "zod";
import type { Db } from "../db/prisma.ts";
import type { ExtractionPort, TokenUsage, UsageReport } from "./port.ts";

export const AiSpendSettings = z.strictObject({
  monthlyCapCents: z.number().int().min(0).max(100_000).default(500),
  // Gross microeuros per million tokens, numerically also picoeuros per token.
  inputMicroEurosPerMillion: z.number().int().positive().max(1_000_000_000),
  outputMicroEurosPerMillion: z.number().int().positive().max(1_000_000_000),
});

export class MonthlyAiCapReached extends Error {
  constructor() {
    super("monthly-cap-reached");
  }
}

export function aiBudget(
  db: Db,
  settings: z.input<typeof AiSpendSettings>,
  clock?: { now(): number },
) {
  const validated = AiSpendSettings.parse(settings);
  const cap = BigInt(validated.monthlyCapCents) * 10_000_000_000n;
  const price = (usage: TokenUsage) =>
    BigInt(usage.inputTokens) * BigInt(validated.inputMicroEurosPerMillion) +
    BigInt(usage.outputTokens) * BigInt(validated.outputMicroEurosPerMillion);
  return {
    async run<T>(
      limits: TokenUsage & { timeoutMs: number },
      signal: AbortSignal,
      send: (report: UsageReport) => Promise<T>,
    ) {
      signal.throwIfAborted();
      const maximum = price(limits);
      if (maximum > cap) throw new MonthlyAiCapReached();
      const started = performance.now();
      const [reservation] = await db.$queryRaw<
        { month: string; remaining: number }[]
      >`
        WITH stamp AS (
          SELECT (COALESCE(${clock ? new Date(clock.now()) : null}::timestamptz, statement_timestamp())
                  AT TIME ZONE 'UTC') AS utc
        ), period AS (
          SELECT date_trunc('month', utc)::date AS utc_month,
            (EXTRACT(EPOCH FROM (date_trunc('month', utc) + interval '1 month' - utc)) * 1000)::float8 AS remaining
          FROM stamp
        ), reserved AS (
          INSERT INTO verification.ai_spend_months (utc_month, committed_pico_eur)
          SELECT utc_month, ${maximum} FROM period WHERE remaining > ${limits.timeoutMs}
          ON CONFLICT (utc_month) DO UPDATE
            SET committed_pico_eur = ai_spend_months.committed_pico_eur + EXCLUDED.committed_pico_eur
            WHERE NOT ai_spend_months.blocked
              AND ai_spend_months.committed_pico_eur + EXCLUDED.committed_pico_eur <= ${cap}
          RETURNING utc_month
        )
        SELECT to_char(reserved.utc_month, 'YYYY-MM-DD') AS month, period.remaining
        FROM reserved JOIN period USING (utc_month)`;
      if (!reservation) throw new MonthlyAiCapReached();

      let usage: TokenUsage | undefined;
      let sent = false;
      let invalidUsage = false;
      try {
        signal.throwIfAborted();
        if (
          reservation.remaining - (performance.now() - started) <=
          limits.timeoutMs
        )
          throw new MonthlyAiCapReached();
        sent = true;
        const output = await send({
          usage(reported) {
            usage = reported;
            invalidUsage =
              !Number.isSafeInteger(reported.inputTokens) ||
              reported.inputTokens < 0 ||
              !Number.isSafeInteger(reported.outputTokens) ||
              reported.outputTokens < 0 ||
              reported.inputTokens > limits.inputTokens ||
              reported.outputTokens > limits.outputTokens;
            if (invalidUsage) throw new Error("ai-usage-out-of-bounds");
          },
        });
        if (!usage) throw new Error("ai-usage-unavailable");
        return output;
      } finally {
        if (invalidUsage) {
          // A provider reply that contradicts its agreed bounds invalidates further dispatch.
          await db.$executeRaw`
            UPDATE verification.ai_spend_months SET blocked = true
            WHERE utc_month = ${reservation.month}::date`;
        }
        // Unknown usage retains the maximum, including on timeout or lost workers.
        if (!invalidUsage && (usage || !sent)) {
          const release = maximum - (usage ? price(usage) : 0n);
          if (release > 0n)
            await db.$executeRaw`
            UPDATE verification.ai_spend_months
            SET committed_pico_eur = committed_pico_eur - ${release}
            WHERE utc_month = ${reservation.month}::date`;
        }
      }
    },
  };
}
/** Attach at the transport edge so previews, retries and measurements share the ledger. */
export function budgetExtraction(
  port: ExtractionPort,
  db: Db,
  limits: TokenUsage & { timeoutMs: number },
): void {
  if (!port.configuration?.spend || !port.extractSpans)
    throw new Error("ai-spend-configuration-unavailable");
  const budget = aiBudget(db, port.configuration.spend);
  const send = port.extractSpans.bind(port);
  port.extractSpans = (input, signal) =>
    budget.run(limits, signal, (report) => send(input, signal, report));
  port.monthlyBudgeted = true;
}

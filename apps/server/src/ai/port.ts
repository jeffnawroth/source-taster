// SPDX-License-Identifier: AGPL-3.0-or-later
// One port for runtime and ADR-0006 measurement. Legacy CSL-only diagnostic
// adapters remain measurable, but cannot dispatch through the grounded intake.
import type { StructuredCsl } from "@source-taster/contract-verification";
import type { AiConfiguration } from "../quality/extraction.ts";
export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
}
export interface UsageReport {
  usage(value: TokenUsage): void;
}
export interface ExtractionPort {
  model: string;
  /** Exact adapter entry-module bytes, derived by the loader. */
  codeDigest?: string;
  configuration?: AiConfiguration;
  monthlyBudgeted?: true;
  extract(input: string, signal?: AbortSignal): Promise<StructuredCsl[]>;
  warmup?(): Promise<void>;
  extractSpans?(
    input: string,
    signal: AbortSignal,
    report?: UsageReport,
  ): Promise<unknown>;
}

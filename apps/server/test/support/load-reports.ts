// SPDX-License-Identifier: AGPL-3.0-or-later
// Synthetic launch-scale load reports for the release-guard tests (#117). The
// observations are generated, never recorded latencies: the report builder is
// real, the evidence provenance is declared by the test.
import { defaultSearchSettings } from "@source-taster/core";
import {
  buildReport,
  type CheckObservation,
  type LoadReport,
  type ReportInput,
} from "../../src/load/analysis.ts";

export const syntheticSha = "a".repeat(40);

/** Checks of 100 References, each finished within a few seconds; launch scale is one. */
export function launchObservations(
  durations = { findable: 1000, notFindable: 4000 },
  checks = 1,
): CheckObservation[] {
  return Array.from({ length: checks }, (_, index) => {
    const sentAtMs = index * 10;
    const references = Array.from({ length: 100 }, (_, i) => {
      const findable = i % 2 === 0;
      return {
        slot: i + 1,
        id: `r${i + 1}`,
        category: findable ? ("findable" as const) : ("not-findable" as const),
        firstActiveAtMs: sentAtMs,
        endedAtMs:
          sentAtMs + (findable ? durations.findable : durations.notFindable),
        outcome: {
          kind: "verdict" as const,
          verdict: findable ? "correct" : "not-found",
          unavailable: [],
        },
      };
    });
    return {
      index,
      checkId: `check-${index}`,
      sentAtMs,
      createdAtMs: sentAtMs + 5,
      endedAtMs: Math.max(...references.map((r) => r.endedAtMs)),
      endReason: "completed",
      reconnects: 0,
      leaseRenewals: 0,
      failedRequests: 0,
      references,
    };
  });
}

/** A report that passes every launch target on recorded evidence, built by the real report builder. */
export function passingReport(
  changes: Partial<ReportInput> = {},
  checks = launchObservations(),
): LoadReport {
  const enabledSources = changes.enabledSources ?? ["europepmc", "openalex"];
  return buildReport({
    checks,
    scope: { concurrentChecks: checks.length, referencesPerCheck: 100 },
    durationBasis: "slot-eligible",
    searchSettings: defaultSearchSettings,
    placeholderDelayMs: 0,
    codeVersion: { sha: syntheticSha, dirty: false },
    enabledSources,
    topology: { webProcesses: 1, workerProcesses: 1, database: "postgres" },
    evidence: {
      provenance: "recorded",
      recordingDigest: `sha256:${"a".repeat(64)}`,
      authorization: "synthetic-test-authorization",
      unmatchedRequests: 0,
      requests: Object.fromEntries(enabledSources.map((s) => [s, 1])),
    },
    ...changes,
  });
}

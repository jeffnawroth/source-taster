// SPDX-License-Identifier: AGPL-3.0-or-later
// Release guard for the load replay (#117, #278, ADR-0007). ADR-0007
// runs the clock- and limiter-aware replay on every release and makes the
// operating budgets part of the measured configuration, with no blanket
// exemption. The guard therefore accepts a report only when it was produced by
// recorded, authorized evidence at launch scale (one Check of at least 100
// References that runs alone; FA-UEB-43 is Deferred) on the qualifying clock for
// exactly this clean code version, with exactly the production
// configuration that #94 measures: the same optional Data sources and the same
// effective search settings. Every number is recomputed from the report's own
// measurements; its `qualifying`, `outcome` and target statuses are not trusted.
import { readFile } from "node:fs/promises";
import { isDeepStrictEqual } from "node:util";
import { parseSearchSettings } from "../config.ts";
import {
  launchScale,
  LoadReport,
  serviceInterrupted,
  TARGETS,
  unaskedSources,
} from "./analysis.ts";

export interface LoadReplayInput {
  /** Private report location (`SOURCE_TASTER_LOAD_REPORT`); undefined when not configured. */
  path: string | undefined;
  /** Derived from git by the caller, never from the report. */
  code: { sha: string; dirty: boolean };
  /** The configuration being released, from the #94 Measured configuration file. */
  expected?: {
    configurationDigest?: string;
    enabledSources: string[];
    searchSettings: Record<string, unknown> | null;
  };
}
export interface LoadReplayResult {
  ok: boolean;
  reasons: string[];
}

const LAUNCH_TARGETS = [
  ["FA-UEB-40", TARGETS.findableMeanMs],
  ["FA-UEB-41", TARGETS.notFindableMeanMs],
  ["FA-UEB-42-first-verdict", TARGETS.firstVerdictMs],
  ["FA-UEB-42-list", TARGETS.listCompletionMs],
] as const;

const maximum = (values: (number | null)[]) =>
  values.length && values.every((v) => v !== null) ? Math.max(...values) : null;

export async function checkLoadReplay(
  input: LoadReplayInput,
): Promise<LoadReplayResult> {
  const result = (reasons: string[]) => ({
    ok: reasons.length === 0,
    reasons,
  });
  if (!input.path) return result(["no-load-report"]);
  let text: string;
  try {
    text = await readFile(input.path, "utf8");
  } catch {
    return result(["load-report-unreadable"]);
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return result(["invalid-load-report"]);
  }
  const parsed = LoadReport.safeParse(json);
  if (!parsed.success) return result(["invalid-load-report"]);
  const report = parsed.data;
  const reasons: string[] = [];

  // Authorized recorded evidence only; a synthetic witness is a regression aid.
  if (
    report.evidence.provenance !== "recorded" ||
    !report.evidence.recordingDigest ||
    !report.evidence.authorization
  )
    reasons.push("load-synthetic-evidence");
  if (
    report.evidence.unmatchedRequests > 0 ||
    report.invalidEvidence.length > 0
  )
    reasons.push("load-invalid-evidence");
  if (report.checks.some((c) => c.endReason !== "completed" || c.failure))
    reasons.push("load-check-not-completed");
  if (serviceInterrupted(report.diagnostics))
    reasons.push("load-service-interrupted");
  for (const source of unaskedSources(
    report.configuration.enabledSources ?? [],
    report.evidence.requests,
  ))
    reasons.push(`load-source-not-asked:${source}`);

  // Launch scale, from the Checks actually observed.
  if (
    !launchScale(
      report.checks,
      report.diagnostics.findable.count,
      report.diagnostics.notFindable.count,
    )
  )
    reasons.push("load-scope-reduced");

  if (report.durationBasis !== "slot-eligible")
    reasons.push("load-duration-basis");

  // The targets are fixed requirement constants; recompute each measurement.
  const recomputed: Record<string, number | null> = {
    "FA-UEB-40": report.diagnostics.findable.count
      ? report.diagnostics.findable.meanSlotEligibleMs
      : null,
    "FA-UEB-41": report.diagnostics.notFindable.count
      ? report.diagnostics.notFindable.meanSlotEligibleMs
      : null,
    "FA-UEB-42-first-verdict": maximum(
      report.checks.map((c) => c.firstVerdictMs),
    ),
    "FA-UEB-42-list": maximum(report.checks.map((c) => c.durationMs)),
  };
  for (const [id, limit] of LAUNCH_TARGETS) {
    const stated = report.targets.filter((t) => t.id === id);
    if (stated.length !== 1 || stated[0]!.limit !== limit) {
      reasons.push(`load-target-changed:${id}`);
      continue;
    }
    const measured = recomputed[id] ?? null;
    if (measured === null || measured > limit)
      reasons.push(`load-target-missed:${id}`);
    else if (stated[0]!.measured !== measured)
      reasons.push(`load-target-inconsistent:${id}`);
  }

  // This exact, clean code version.
  if (
    input.code.dirty ||
    !report.codeVersion ||
    report.codeVersion.dirty ||
    report.codeVersion.sha !== input.code.sha
  )
    reasons.push("load-code-version-mismatch");

  // The exact production configuration measured by the Quality gate (#94).
  // Without one, only the shipped search settings are released.
  if (
    input.expected?.configurationDigest &&
    report.configuration.reviewed?.digest !== input.expected.configurationDigest
  )
    reasons.push("load-configuration-digest-mismatch");
  let effective: unknown;
  try {
    effective = JSON.parse(
      JSON.stringify(
        parseSearchSettings(
          JSON.stringify(input.expected?.searchSettings ?? {}),
        ),
      ),
    );
  } catch {
    reasons.push("load-configuration-invalid");
  }
  if (
    effective !== undefined &&
    !isDeepStrictEqual(effective, report.configuration.searchSettings)
  )
    reasons.push("load-configuration-mismatch");
  if (
    input.expected &&
    !isDeepStrictEqual(
      [...(report.configuration.enabledSources ?? [])].sort(),
      [...input.expected.enabledSources].sort(),
    )
  )
    reasons.push("load-sources-mismatch");
  return result(reasons);
}

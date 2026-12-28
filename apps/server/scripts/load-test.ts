// SPDX-License-Identifier: AGPL-3.0-or-later
// Performance and load harness for the launch targets (#117, #278, FA-UEB-40–42).
//
//   DATABASE_ADMIN_URL=postgres://… node scripts/load-test.ts [options]
//
// Starts real web and worker processes against an owned PostgreSQL database,
// replays Data source answers and latencies at the adapters' HTTP edge, runs
// Checks concurrently and writes a machine-readable report. Exit codes:
//   0 all launch targets measured and met      1 a target missed / invalid evidence
//   3 reduced scope, nothing missed             78 configuration error
import { parseArgs } from "node:util";
import { exitCodeFor, type DurationBasis } from "../src/load/analysis.ts";
import {
  DEFAULT_SOURCES,
  HARNESS_SOURCES,
  runLoad,
  type HarnessSource,
} from "./load/run.ts";
import { parseSearchSettings } from "../src/config.ts";
import type { GateConfiguration } from "../src/quality/configuration-types.ts";
import {
  readConfigurationFile,
  resolveConfiguration,
} from "./quality/configuration.ts";
import {
  loadRecording,
  recordedPolicy,
  syntheticPolicy,
  syntheticWorkload,
  type WorkloadReference,
} from "./load/replay.ts";

class UsageError extends Error {}

const { values } = (() => {
  try {
    return parseArgs({
      options: {
        checks: { type: "string", default: "1" },
        references: { type: "string", default: "100" },
        "not-findable-share": { type: "string", default: "0.2" },
        "book-share": { type: "string" },
        workers: { type: "string", default: "1" },
        "placeholder-delay-ms": { type: "string" },
        settings: { type: "string" },
        configuration: { type: "string" },
        "duration-basis": { type: "string", default: "slot-eligible" },
        report: { type: "string" },
        "max-run-seconds": { type: "string", default: "900" },
        recording: { type: "string" },
        "synthetic-findable-ms": { type: "string", default: "150" },
        "synthetic-not-findable-ms": { type: "string", default: "300" },
        "api-port": { type: "string", default: "4501" },
        "replay-port": { type: "string", default: "4502" },
        release: { type: "boolean", default: false },
      },
    });
  } catch (error) {
    console.error(`load-test: ${(error as Error).message}`);
    process.exit(78);
  }
})();

function integer(name: string, raw: string, minimum: number) {
  const value = Number(raw);
  if (!Number.isInteger(value) || value < minimum)
    throw new UsageError(
      `--${name} must be an integer of at least ${minimum}.`,
    );
  return value;
}

async function main() {
  const adminUrl = process.env.DATABASE_ADMIN_URL;
  if (!adminUrl)
    throw new UsageError(
      "DATABASE_ADMIN_URL is required; the harness provisions and drops its own database and role.",
    );
  const checks = integer("checks", values.checks, 1);
  const references = integer("references", values.references, 1);
  const share = Number(values["not-findable-share"]);
  if (!(share >= 0 && share < 1))
    throw new UsageError("--not-findable-share must be in [0, 1).");
  const bookShare =
    values["book-share"] === undefined
      ? undefined
      : Number(values["book-share"]);
  if (bookShare !== undefined && !(bookShare >= 0 && bookShare <= 1))
    throw new UsageError("--book-share must be in [0, 1].");
  const basis = values["duration-basis"] as DurationBasis;
  if (basis !== "slot-eligible" && basis !== "check-start")
    throw new UsageError(
      "--duration-basis is slot-eligible (default, qualifying) or check-start (diagnostic).",
    );
  let configuration: GateConfiguration & { enabledSources: HarnessSource[] } = {
    enabledSources: DEFAULT_SOURCES,
  };
  if (values.settings) {
    try {
      configuration.searchSettings = JSON.parse(values.settings) as Record<
        string,
        unknown
      >;
    } catch {
      throw new UsageError("--settings must be a JSON object.");
    }
  }

  // The reviewed production configuration (the #94 Measured configuration file)
  // supplies the optional Data sources, the search-settings patch and, through
  // its calibration record, the comparison parameters: they decide when a search
  // stops. An AI-calibrated file is refused; the replay runs without AI. This is
  // how the replay is bound to the configuration the release guard compares
  // (ADR-0007: Operator budgets are part of the measured configuration).
  // Release runs default to the file release-check receives, so the Quality
  // gate and the replay cannot silently be pointed at different configurations.
  const configurationPath =
    values.configuration ??
    (values.release
      ? process.env.SOURCE_TASTER_QUALITY_CONFIGURATION || undefined
      : undefined);
  let reviewed: { digest: string } | undefined;
  if (configurationPath) {
    if (configuration.searchSettings)
      throw new UsageError(
        "--configuration supplies the search settings; remove --settings.",
      );
    let file: GateConfiguration;
    try {
      reviewed = {
        digest: (await readConfigurationFile(configurationPath)).digest,
      };
      file = await resolveConfiguration(configurationPath, null);
      parseSearchSettings(JSON.stringify(file.searchSettings ?? {}));
    } catch (error) {
      throw new UsageError(
        `--configuration is invalid: ${(error as Error).message}`,
      );
    }
    const replayable = (s: string): s is HarnessSource =>
      (HARNESS_SOURCES as readonly string[]).includes(s);
    const unreplayed = file.enabledSources.filter((s) => !replayable(s));
    if (unreplayed.length)
      throw new UsageError(
        `The replay harness replays only ${HARNESS_SOURCES.join(", ")}; the configuration enables ${unreplayed.join(", ")}. It cannot be load-qualified until the harness replays that source set.`,
      );
    configuration = {
      ...file,
      enabledSources: file.enabledSources.filter(replayable),
    };
  }

  const recordingPath =
    values.recording ?? process.env.SOURCE_TASTER_LOAD_RECORDING;
  // The release flow writes the report where the release guard reads it.
  const reportPath =
    values.report ??
    (values.release ? process.env.SOURCE_TASTER_LOAD_REPORT : undefined);
  if (values.release) {
    const eased = [
      basis !== "slot-eligible" && "--duration-basis",
      values.settings && "--settings",
      checks !== 1 && "--checks",
    ].filter(Boolean);
    if (eased.length)
      throw new UsageError(
        `--release measures the reviewed configuration with one Check on the qualifying clock; remove ${eased.join(", ")}.`,
      );
    const missing = [
      !recordingPath &&
        "authorized recordings (--recording or SOURCE_TASTER_LOAD_RECORDING; synthetic latency witnesses are no qualification)",
      !configurationPath &&
        "--configuration <file> or SOURCE_TASTER_QUALITY_CONFIGURATION (the reviewed production configuration that the release guard compares)",
      !reportPath &&
        "--report <file> or SOURCE_TASTER_LOAD_REPORT (where the release guard reads the result)",
    ].filter(Boolean);
    if (missing.length)
      throw new UsageError(`--release needs ${missing.join("; ")}.`);
  }
  let workload: WorkloadReference[][];
  let replay: Parameters<typeof runLoad>[0]["replay"];
  if (recordingPath) {
    const { recording, digest } = await loadRecording(recordingPath);
    if (!recording.workload.length)
      throw new UsageError("The recording contains no workload.");
    // A repeated Reference is answered from the cache.
    if (values.release && recording.workload.length < references)
      throw new UsageError(
        `--release needs ${references} different References; the recording holds ${recording.workload.length}.`,
      );
    workload = Array.from({ length: checks }, (_, c) =>
      Array.from({ length: references }, (_, r) => {
        const entry =
          recording.workload[(c * 7 + r) % recording.workload.length]!;
        return { ...entry, id: `${entry.id}#${c}.${r}` };
      }),
    );
    replay = {
      policy: recordedPolicy(recording),
      provenance: "recorded",
      recordingDigest: digest,
      authorization: recording.authorization,
    };
  } else {
    if (values.release)
      throw new UsageError(
        "--release needs authorized recordings (--recording or SOURCE_TASTER_LOAD_RECORDING); synthetic latency witnesses are no qualification.",
      );
    workload = syntheticWorkload({
      checks,
      referencesPerCheck: references,
      notFindableShare: share,
      // Only a book asks the book catalogs; without one their budgets would
      // be reported as measured while nothing used them.
      bookShare:
        bookShare ??
        (configuration.enabledSources.some(
          (s) => s === "openlibrary" || s === "googlebooks",
        )
          ? 0.2
          : 0),
    });
    replay = {
      policy: syntheticPolicy({
        findableLatencyMs: integer(
          "synthetic-findable-ms",
          values["synthetic-findable-ms"],
          0,
        ),
        notFindableLatencyMs: integer(
          "synthetic-not-findable-ms",
          values["synthetic-not-findable-ms"],
          0,
        ),
      }),
      provenance: "synthetic-witness",
    };
  }

  const report = await runLoad({
    workload,
    replay,
    adminUrl,
    apiPort: integer("api-port", values["api-port"], 1),
    replayPort: integer("replay-port", values["replay-port"], 1),
    configuration,
    reviewedConfiguration: reviewed,
    // Off like the service's default; a delay only makes the run slower and is disclosed.
    placeholderDelayMs:
      values["placeholder-delay-ms"] === undefined
        ? 0
        : integer("placeholder-delay-ms", values["placeholder-delay-ms"], 0),
    workers: integer("workers", values.workers, 1),
    durationBasis: basis,
    maxRunMs: integer("max-run-seconds", values["max-run-seconds"], 1) * 1000,
    reportPath,
    log: (line) => console.error(`load-test: ${line}`),
  });

  console.log(
    `${report.outcome.toUpperCase()}  qualifying=${report.qualifying}  provenance=${report.evidence.provenance}  basis=${report.durationBasis}`,
  );
  for (const t of report.targets)
    console.log(
      `  ${t.status.padEnd(16)} ${t.id.padEnd(24)} measured=${t.measured === null ? "-" : Math.round(t.measured)} <= ${t.limit} ${t.unit}  (n=${t.samples})`,
    );
  console.log(`  outcomes: ${JSON.stringify(report.diagnostics.outcomes)}`);
  console.log(
    `  unavailable reasons: ${JSON.stringify(report.diagnostics.unavailableReasons)}  requests: ${JSON.stringify(report.evidence.requests)}`,
  );
  console.log(
    `  failed requests: ${report.diagnostics.failedRequests}  reconnects: ${report.diagnostics.reconnects}`,
  );
  for (const e of report.invalidEvidence)
    console.log(`  invalid evidence: ${e.code} x${e.count}`);
  for (const line of report.limitations) console.log(`  limitation: ${line}`);
  if (reportPath) console.log(`report: ${reportPath}`);
  // A release run offers qualification evidence: a pass that cannot qualify is not one.
  process.exitCode =
    values.release && report.outcome === "passed" && !report.qualifying
      ? 1
      : exitCodeFor(report);
}

main().catch((error: unknown) => {
  if (error instanceof UsageError) {
    console.error(`load-test: ${error.message}`);
    process.exitCode = 78;
  } else {
    console.error(error);
    process.exitCode = 70;
  }
});

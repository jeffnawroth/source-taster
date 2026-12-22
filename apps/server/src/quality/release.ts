// SPDX-License-Identifier: AGPL-3.0-or-later
// #94 release eligibility. A build is releasable only if the code itself
// reports calibrated Scoring rules, the working tree is clean, and a
// measurement log for exactly the code that decides Verdicts (its verdict
// digest, #514) and this fixture state passes the Quality gate. Targets are
// recomputed from the logged outcomes against the private Reference test set;
// what a log says about itself is never trusted.
import {
  sourceQualification,
  providerQualification,
} from "./source-qualification.ts";
import { measuredConfigurationId } from "./configuration.ts";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { createHash } from "node:crypto";
import { LiveMeasurement, recordingStatus } from "./live-measurement.ts";
import { isDeepStrictEqual } from "node:util";
import { loadDataset } from "./dataset.ts";
import { measureStructuring } from "./structuring.ts";
import { checkLoadReplay } from "../load/release.ts";
import { routeRightsReasons } from "./route-rights.ts";
import { qualifiedAi, type AiConfiguration } from "./extraction.ts";
import type { GateConfiguration } from "./configuration-types.ts";
import {
  attemptState,
  checkComposition,
  decideRelease,
  evaluatePath,
  invalidOutcome,
  type RecordOutcome,
} from "./targets.ts";

const Outcome = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("verdict"),
    verdict: z.enum([
      "correct",
      "exists-with-deviations",
      "mixed-citation",
      "doi-conflict",
      "not-found",
      "not-verifiable",
    ]),
    identifiers: z.array(z.string()),
    failedSources: z.array(z.string()),
    reasons: z.array(z.string()),
  }),
  z.object({ kind: z.literal("status"), status: z.string() }),
  z.object({
    kind: z.literal("unstructured"),
    references: z.number().int().nonnegative(),
  }),
]);
const LoggedRun = z.object({
  path: z.enum(["parser", "ai"]),
  run: z.number().int(),
  valid: z.boolean(),
  invalidRecords: z.array(z.string()),
  replayMisses: z.number().int().nonnegative(),
  outcomes: z.record(z.string(), Outcome),
  structuredFields: z.record(z.string(), z.array(z.unknown())).default({}),
});
/** The configuration a measurement log names, as far as evidence depends on it. */
export const LoggedConfiguration = z.object({
  testSetVersion: z.string(),
  fixtureState: z.string(),
  datasetState: z.string(),
  codeVersion: z.object({ sha: z.string(), dirty: z.boolean() }),
  // Optional so that a log from before #514 is skipped, not malformed.
  verdictDigest: z.string().optional(),
  extractionCodeDigest: z.string().nullable().optional(),
  aiModel: z.string().nullable(),
  aiConfiguration: z.unknown().optional(),
  enabledSources: z.array(z.string()),
  comparisonParameters: z.record(z.string(), z.number()),
  searchSettings: z.record(z.string(), z.unknown()).nullable(),
  calibration: z
    .object({
      record: z.string(),
      selected: z.record(z.string(), z.number()),
    })
    .nullable(),
});
const MeasurementLog = z.object({
  configuration: LoggedConfiguration,
  runs: z.array(LoggedRun),
  liveMeasurement: LiveMeasurement.optional(),
});

export interface ReleaseInput {
  paidPlansActive?: boolean;
  deploymentEnvironments?: readonly Record<string, string | undefined>[];
  /** Private measurement location; undefined when not configured. */
  root: string | undefined;
  configurationDigest?: string;
  now?: number;
  /**
   * The commit and the digest of the code that decides Verdicts. Measurement
   * logs match on the digest; receipts and the load replay on the commit.
   */
  code: { sha: string; dirty: boolean; verdictDigest: string };
  /** The calibration the code's Scoring rules report. */
  runtimeCalibration: string;
  /**
   * Private fifty-Check replay report (#117, ADR-0007: replay on every
   * release); undefined when not configured, which refuses the release. The
   * key is required so no caller can skip the replay by omission.
   */
  loadReport: string | undefined;
  /**
   * The process environment the release is built with; its enabled routes
   * need rights records (ADR-0030 as amended by #480). Absent means none.
   */
  env?: Record<string, string | undefined>;
  /** The frozen configuration being released/activated, never inferred from a log. */
  expected?: {
    configuration: GateConfiguration;
    extractionCodeDigest?: string;
    aiModel: string | null;
    aiConfiguration: AiConfiguration | null;
  };
}
export interface ReleaseResult {
  releasable: boolean;
  reasons: string[];
  /** Per matching measurement log, its recomputed decision. */
  measurements?: { log: string; releasable: boolean; reasons: string[] }[];
}

/**
 * Whether a logged measurement is an attempt of the expected configuration
 * with the same deciding code. The release check and the evidence fingerprint
 * share it, so they can never disagree about which logs count. A dirty log is
 * an attempt too: the release check must see it to refuse it.
 */
export function measuresExpected(
  logged: z.infer<typeof LoggedConfiguration>,
  input: Pick<ReleaseInput, "expected" | "code">,
) {
  const wanted = input.expected;
  if (!wanted || logged.verdictDigest === undefined) return false;
  return isDeepStrictEqual(
    {
      verdictDigest: logged.verdictDigest,
      enabledSources: [...logged.enabledSources].sort(),
      comparisonParameters: logged.comparisonParameters,
      searchSettings: logged.searchSettings,
      calibration: logged.calibration,
      extractionCodeDigest: logged.extractionCodeDigest ?? null,
      aiModel: logged.aiModel,
      aiConfiguration: logged.aiConfiguration ?? null,
    },
    {
      verdictDigest: input.code.verdictDigest,
      enabledSources: [...wanted.configuration.enabledSources].sort(),
      comparisonParameters: wanted.configuration.comparisonParameters ?? {},
      searchSettings: wanted.configuration.searchSettings ?? null,
      calibration: wanted.configuration.calibration ?? null,
      extractionCodeDigest: wanted.extractionCodeDigest ?? null,
      aiModel: wanted.aiModel,
      aiConfiguration: wanted.aiConfiguration,
    },
  );
}

export async function checkRelease(
  input: ReleaseInput,
): Promise<ReleaseResult> {
  // The replay must measure exactly the configuration the Quality gate does.
  const replay = await checkLoadReplay({
    path: input.loadReport,
    code: input.code,
    expected: input.expected && {
      configurationDigest: input.configurationDigest,
      enabledSources: input.expected.configuration.enabledSources,
      searchSettings: input.expected.configuration.searchSettings ?? null,
    },
  });
  const configurationId =
    input.expected && input.configurationDigest
      ? measuredConfigurationId(
          input.code,
          input.configurationDigest,
          input.expected.configuration,
          input.expected.aiModel,
          input.expected.aiConfiguration,
          input.expected.extractionCodeDigest ?? null,
        )
      : undefined;
  const qualification = await sourceQualification({
    root: input.root,
    configurationId,
    comparisonParameters: input.expected?.configuration.comparisonParameters,
    sources: input.expected?.configuration.enabledSources ?? [],
    codeVersion: input.code.sha,
    configurationDigest: input.configurationDigest,
    now: input.now,
  });
  const codeReasons = [
    ...(await providerQualification({
      root: input.root,
      configurationDigest: input.configurationDigest,
      configurationId,
      aiModel: input.expected?.aiModel ?? null,
      aiConfiguration: input.expected?.aiConfiguration,
      codeVersion: input.code.sha,
      now: input.now,
    })),
    ...qualification.reasons,
    ...replay.reasons,
    ...routeRightsReasons({
      paidPlansActive: input.paidPlansActive,
      deploymentEnvironments: input.deploymentEnvironments,
      publicRelease: true,
      env: input.env ?? {},
      configured: [
        ...(input.expected?.configuration.enabledSources ?? []),
        ...(input.expected?.aiModel ? ["ai-extraction"] : []),
      ],
    }),
    ...(input.runtimeCalibration === "uncalibrated" ? ["uncalibrated"] : []),
    ...(input.code.dirty ? ["code-version-dirty"] : []),
    ...(!input.expected ? ["no-measured-configuration"] : []),
  ];
  const refuse = (
    reasons: string[],
    measurements?: ReleaseResult["measurements"],
  ) => ({
    releasable: false,
    reasons: [...new Set([...codeReasons, ...reasons])],
    ...(measurements ? { measurements } : {}),
  });
  if (!input.root) return refuse(["no-measurement-location"]);
  let dataset;
  try {
    dataset = await loadDataset(input.root, "reference-test-set");
  } catch (error) {
    return refuse([
      `reference-test-set-unavailable: ${(error as Error).message}`,
    ]);
  }
  const directory = join(input.root, "measurement-logs", dataset.version);
  const files = (await readdir(directory).catch(() => [] as string[]))
    .filter((f) => f.endsWith(".json"))
    .sort();
  const measurements: NonNullable<ReleaseResult["measurements"]> = [];
  // Every matching log is an attempt of the one expected configuration. A
  // target miss in a valid run is final, whatever a later attempt shows.
  const targetMissed: string[] = [];
  for (const file of files) {
    let value: unknown;
    let bytes: Buffer;
    try {
      bytes = await readFile(join(directory, file));
      value = JSON.parse(bytes.toString("utf8"));
    } catch {
      measurements.push({
        log: file,
        releasable: false,
        reasons: ["invalid-log"],
      });
      continue;
    }
    const parsed = MeasurementLog.safeParse(value);
    if (!parsed.success) {
      measurements.push({
        log: file,
        releasable: false,
        reasons: ["invalid-log"],
      });
      continue;
    }
    const log = parsed.data;
    // Only a measurement of this deciding code and fixture state counts.
    if (
      !measuresExpected(log.configuration, input) ||
      log.configuration.testSetVersion !== dataset.version ||
      log.configuration.fixtureState !== dataset.fixtureState ||
      log.configuration.datasetState !== dataset.datasetState
    )
      continue;
    const runs = log.runs.map((run) => {
      const outcomes = new Map(
        Object.entries(run.outcomes) as [string, RecordOutcome][],
      );
      return {
        path: run.path,
        run: run.run,
        valid:
          run.valid &&
          dataset.records.every((r) => !invalidOutcome(outcomes.get(r.id))),
        invalidRecords: dataset.records
          .filter((r) => invalidOutcome(outcomes.get(r.id)))
          .map((r) => r.id),
        replayMisses: run.replayMisses,
        targets: evaluatePath(dataset.records, outcomes, run.path).targets,
        structuring: measureStructuring(dataset.records, run.structuredFields),
      };
    });
    const decision = decideRelease({
      configuration: {
        aiModel: log.configuration.aiModel,
        aiQualified: qualifiedAi(
          log.configuration.aiModel,
          log.configuration.aiConfiguration,
        ),
        calibration: log.configuration.calibration,
        runtimeCalibration: input.runtimeCalibration,
        codeVersion: {
          sha: input.code.sha,
          dirty: input.code.dirty || log.configuration.codeVersion.dirty,
        },
        liveOnlySources: log.configuration.enabledSources.some(
          (source) => recordingStatus(source) === "live-only",
        ),
      },
      composition: checkComposition(dataset.records),
      runs,
    });
    if (attemptState(runs) === "target-missed") targetMissed.push(file);
    const measurementDigest = qualification.liveEvidence.size
      ? `sha256:${createHash("sha256").update(bytes).digest("hex")}`
      : undefined;
    const liveReasons = [...qualification.liveEvidence].flatMap(
      ([source, evidence]) =>
        evidence.measurementLog === measurementDigest &&
        evidence.measuredOn === log.liveMeasurement?.measuredOn &&
        isDeepStrictEqual(log.liveMeasurement.sources[source], {
          requests: evidence.requests,
          statusCodes: evidence.statusCodes,
        })
          ? []
          : [`source-qualification-invalid:${source}`],
    );
    measurements.push({
      log: file,
      releasable: decision.releasable && liveReasons.length === 0,
      reasons: [...decision.reasons, ...liveReasons],
    });
  }
  if (
    measurements.some((m) => m.releasable) &&
    targetMissed.length === 0 &&
    codeReasons.length === 0
  )
    return { releasable: true, reasons: [], measurements };
  if (!measurements.length) return refuse(["no-measurement-log"]);
  return refuse(
    [
      ...targetMissed.map((file) => `target-missed-attempt:${file}`),
      ...measurements.flatMap((m) => m.reasons),
    ],
    measurements,
  );
}

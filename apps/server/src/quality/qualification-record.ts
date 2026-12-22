// SPDX-License-Identifier: AGPL-3.0-or-later
// The qualification record (#515): what the deployment guard established where
// the private evidence is, in the form the host needs to run it. It names the
// configuration and digests only: no Reference, no per-record outcome, no
// recording and no path to the Reference test set, logs or load report.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { isAbsolute } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import {
  ConfigurationId,
  MeasuredConfiguration,
} from "@source-taster/contract-internal";
import { createDevelopmentProfile } from "@source-taster/core";
import { contactRefused, contactValid } from "../../ops/route-rights.mjs";
import { scoringRules } from "../checks/scoring-rules.ts";
import { buildIdentity, codeVersion } from "./code-version.ts";
import { measuredConfigurationId } from "./configuration.ts";
import {
  optionalSources,
  type GateConfiguration,
} from "./configuration-types.ts";
import {
  effectiveSettings,
  previewSettings,
} from "./effective-configuration.ts";
import { verdictDigest } from "./verdict-digest.ts";

const Parameters = z.record(z.string(), z.number());
const RecordFile = z.strictObject({
  format: z.literal("source-taster-qualification/1"),
  verdictDigest: ConfigurationId,
  /** As resolved for the measurement: an omitted setting stays omitted. */
  configuration: z.strictObject({
    enabledSources: z.array(z.enum(optionalSources)),
    searchSettings: z.record(z.string(), z.unknown()).optional(),
    comparisonParameters: Parameters.optional(),
    calibration: z
      .strictObject({ record: ConfigurationId, selected: Parameters })
      .optional(),
  }),
  summary: MeasuredConfiguration,
});
export interface QualificationRecord {
  format: "source-taster-qualification/1";
  verdictDigest: string;
  configuration: GateConfiguration;
  summary: MeasuredConfiguration;
}

export const recordSetting = "SOURCE_TASTER_QUALIFICATION_RECORD";
export const recordDigestSetting = "SOURCE_TASTER_QUALIFICATION_SHA256";
/** Settings that would select code paths or evidence next to the record. */
const refusedSettings = [
  ...previewSettings,
  "SOURCE_TASTER_MEASURED_CONFIGURATIONS",
  "SOURCE_TASTER_QUALITY_CONFIGURATION",
  "SOURCE_TASTER_QUALITY_EXTRACTION",
  "SOURCE_TASTER_QUALITY_ROOT",
  "SOURCE_TASTER_LOAD_REPORT",
];
type Environment = { [name: string]: string | undefined };

/** The verdict digest of the running program: computed in a checkout, recorded in an image. */
export const runningVerdictDigest = () =>
  buildIdentity()?.verdictDigest ?? verdictDigest();

function parsed(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}
/**
 * Settings a deployment states that a hosted Measured configuration cannot
 * run with: refused ones, and any that differ from the record. The record is
 * the only source of these values, so an unset one is no difference.
 */
export function conflictingSettings(
  configuration: GateConfiguration,
  environment: Environment,
) {
  const settings = effectiveSettings(configuration);
  const derived = [
    ...Object.keys(settings),
    "SOURCE_TASTER_COMPARISON_PARAMETERS",
    "SOURCE_TASTER_SEARCH_SETTINGS",
  ];
  return [
    ...refusedSettings.filter((name) => environment[name] !== undefined),
    ...[...new Set(derived)].filter((name) => {
      const deployed = environment[name];
      return (
        !refusedSettings.includes(name) &&
        deployed !== undefined &&
        !isDeepStrictEqual(
          parsed(deployed),
          settings[name] === undefined ? undefined : parsed(settings[name]),
        )
      );
    }),
  ];
}

/** Throws unless the record is the eligible one of exactly this program. */
function assertRunnable(
  record: QualificationRecord,
  code: { sha: string; dirty: boolean },
  digest: string,
) {
  const { configuration, summary } = record;
  if (!summary.eligible || summary.reasons.length > 0)
    throw new Error("its Measured configuration is not eligible");
  if (summary.model !== null || summary.provider !== null)
    throw new Error("it names an AI model, which this record cannot carry");
  if (code.dirty || summary.codeVersion !== code.sha)
    throw new Error("it belongs to another commit");
  if (record.verdictDigest !== digest)
    throw new Error("it belongs to another verdict digest");
  const profile = createDevelopmentProfile(
    configuration.comparisonParameters ?? {},
  );
  if (
    summary.id !==
      measuredConfigurationId(
        code,
        summary.configurationDigest,
        configuration,
        null,
        null,
      ) ||
    summary.rulesVersion !== scoringRules(profile).version ||
    !isDeepStrictEqual(summary.comparisonParameters, { ...profile }) ||
    !isDeepStrictEqual(summary.sources, configuration.enabledSources)
  )
    throw new Error("its configuration does not match its identity");
}

/** The record of a configuration that the release check found eligible. */
export function qualificationRecord(selected: {
  configuration: GateConfiguration;
  summary: MeasuredConfiguration;
}): QualificationRecord {
  const digest = runningVerdictDigest();
  // Through JSON, so what is checked here is what the host will read.
  const record = parseRecord(
    JSON.stringify({
      format: "source-taster-qualification/1",
      verdictDigest: digest,
      configuration: selected.configuration,
      summary: selected.summary,
    }),
  );
  assertRunnable(record, codeVersion(), digest);
  return record;
}

function parseRecord(text: string) {
  const value: unknown = JSON.parse(text);
  if (!RecordFile.safeParse(value).success)
    throw new Error("it is not a qualification record of this version");
  // The value as written: identities hash the exact order of its keys.
  return value as QualificationRecord;
}

/**
 * Reads the deployment's record once and returns it only if this program may
 * serve users with it; null when the deployment names none.
 */
export function loadQualification(
  environment: Environment,
): QualificationRecord | null {
  const path = environment[recordSetting];
  const pinned = environment[recordDigestSetting];
  if (!path && !pinned) return null;
  if (!path || !isAbsolute(path) || !/^[a-f0-9]{64}$/.test(pinned ?? ""))
    throw new Error(
      `${recordSetting} (an absolute path) and ${recordDigestSetting} are required together`,
    );
  let bytes: Buffer;
  try {
    bytes = readFileSync(path);
  } catch (error) {
    throw new Error("it cannot be read", { cause: error });
  }
  if (createHash("sha256").update(bytes).digest("hex") !== pinned)
    throw new Error("its bytes differ from the pinned digest");
  const record = parseRecord(bytes.toString("utf8"));
  assertRunnable(record, codeVersion(), runningVerdictDigest());
  const [conflict] = conflictingSettings(record.configuration, environment);
  if (conflict) throw new Error(`${conflict} differs from it: unset it`);
  const sources = record.configuration.enabledSources;
  if (
    (sources.includes("openlibrary") &&
      !contactValid(environment.SOURCE_TASTER_OPENLIBRARY_CONTACT)) ||
    contactRefused(environment)
  )
    throw new Error("its Data sources need the Operator's real contact");
  // Without the key no book catalog search completes, which the Quality gate
  // measurement refuses as well.
  if (
    sources.includes("googlebooks") &&
    !environment.SOURCE_TASTER_GOOGLEBOOKS_API_KEY?.trim()
  )
    throw new Error("Google Books needs SOURCE_TASTER_GOOGLEBOOKS_API_KEY");
  return record;
}

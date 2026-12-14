// SPDX-License-Identifier: AGPL-3.0-or-later
// #94 Quality gate runner (ADR-0006). Measures one configuration on the
// frozen Reference test set: the real web and worker processes run against
// replayed or live Data sources, the parser path runs once and AI extraction
// runs live three times, and a write-once measurement log is kept in the
// private location. Nothing is published.
import { createHash, randomUUID } from "node:crypto";
import { createParser, type StructuredReference } from "@source-taster/core";
import { extractText } from "../../src/ai/structuring.ts";
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { textStructuringClient } from "@source-taster/contract-verification/document-client";
import { verificationClient } from "@source-taster/contract-verification/client";
import type {
  Check,
  ReferenceOutcome,
  StructuredCsl,
} from "@source-taster/contract-verification";
import { startTestService } from "../../test/support/service.ts";
import { codeVersion } from "./code-version.ts";
import {
  expandGrid,
  selectPoint,
  type CalibrationGrid,
} from "./calibration.ts";
import {
  diagnosticRoot,
  loadDataset,
  liveOnlyFixtureSource,
  privateLocation,
  type Dataset,
} from "./dataset.ts";
import { resolveConfiguration } from "./configuration.ts";
import { verdictPatterns } from "./diagnostics.ts";
import {
  LiveMeasurement,
  recordingStatus,
} from "../../src/quality/live-measurement.ts";
import { startReplay, type ReplayMiss } from "./replay.ts";
import { measureStructuring } from "./structuring.ts";
import { qualifiedAi } from "./extraction.ts";
import {
  checkComposition,
  decideRelease,
  evaluatePath,
  invalidOutcome,
  isFalseAlarm,
  normalizeIdentifier,
  regressionChecks,
  strata,
  type StratumValue,
  type GateMeasurement,
  type GateRecord,
  type PathRun,
  type RecordOutcome,
  type StructuringPath,
} from "./targets.ts";

export type { ExtractionPort } from "../../src/ai/port.ts";
import type { ExtractionPort } from "../../src/ai/port.ts";
export {
  optionalSources,
  type OptionalSource,
  type GateConfiguration,
} from "../../src/quality/configuration-types.ts";
import {
  optionalSources,
  type GateConfiguration,
} from "../../src/quality/configuration-types.ts";
export interface ServiceDatabase {
  adminUrl: string;
  appUrl: string;
}

function serviceEnvironment(
  configuration: GateConfiguration,
  replay: Record<string, string>,
) {
  const bibliographic =
    configuration.enabledSources.length > 0 ||
    configuration.searchSettings !== undefined;
  const env: Record<string, string> = {
    ...replay,
    SOURCE_TASTER_DOI_PREVIEW: "uncalibrated",
    SOURCE_TASTER_PLACEHOLDER_DELAY_MS: "0",
  };
  // Web fixture replacement exists only in the bibliographic preview.
  if (bibliographic) env.SOURCE_TASTER_BIBLIOGRAPHIC_PREVIEW = "uncalibrated";
  else delete env.SOURCE_TASTER_WEB_FIXTURE_BASE_URL;
  for (const source of optionalSources)
    env[`SOURCE_TASTER_${source.toUpperCase()}_ENABLED`] = String(
      configuration.enabledSources.includes(source),
    );
  if (configuration.comparisonParameters)
    env.SOURCE_TASTER_COMPARISON_PARAMETERS = JSON.stringify(
      configuration.comparisonParameters,
    );
  if (configuration.searchSettings)
    env.SOURCE_TASTER_SEARCH_SETTINGS = JSON.stringify(
      configuration.searchSettings,
    );
  return env;
}

type VerdictOutcome = Extract<ReferenceOutcome, { kind: "verdict" }>;
function toRecordOutcome(outcome: ReferenceOutcome): RecordOutcome {
  if (outcome.kind === "status")
    return { kind: "status", status: outcome.status };
  const best = outcome.candidates.find((c) => c.id === outcome.bestMatchId);
  const identifiers: string[] = [];
  if (best) {
    const add = (type: "doi" | "isbn" | "url", value?: string) => {
      const id = value && normalizeIdentifier(type, value);
      if (id) identifiers.push(id);
    };
    add("doi", best.csl.DOI);
    add("isbn", best.csl.ISBN);
    add("url", best.csl.URL);
    for (const id of best.identifiers ?? []) {
      const match = /^(doi|isbn|url):(.*)$/su.exec(id);
      if (match) add(match[1] as "doi" | "isbn" | "url", match[2]);
    }
  }
  // A web Correct identifies the cited page itself.
  if (
    outcome.identity.kind === "web-url" ||
    outcome.identity.kind === "web-archive"
  ) {
    const url = outcome.reference.csl.URL;
    const id = url && normalizeIdentifier("url", url);
    if (id) identifiers.push(id);
  }
  return {
    kind: "verdict",
    verdict: outcome.verdict,
    identifiers,
    failedSources: [...outcome.failedSources],
    reasons: [...outcome.reasons],
  };
}

type StructuringFields = Pick<
  StructuredReference,
  "originalText" | "csl" | "authorsTruncated"
>;
interface Submission {
  record: GateRecord;
  reference: StructuringFields;
}
const chunkSize = 200;
async function verify(apiUrl: string, submissions: Submission[]) {
  const client = verificationClient({
    baseUrl: apiUrl,
    client: "quality-gate",
  });
  const results = new Map<string, VerdictOutcome | ReferenceOutcome>();
  for (let i = 0; i < submissions.length; i += chunkSize) {
    const chunk = submissions.slice(i, i + chunkSize);
    let check: Check = await client.createCheck({
      references: chunk.map(({ reference }) => ({
        originalText: reference.originalText,
        fields: reference.csl,
        authorsTruncated: reference.authorsTruncated,
      })),
    });
    let renewAt = Date.now() + check.leaseRenewAfterMs;
    while (check.state !== "ended") {
      await sleep(200);
      if (Date.now() >= renewAt) {
        await client.renewCheckLease(check.id);
        renewAt = Date.now() + check.leaseRenewAfterMs;
      }
      check = await client.getCheck(check.id);
    }
    const slots = [...check.references].sort((a, b) => a.slot - b.slot);
    if (slots.length !== chunk.length)
      throw new Error(
        `Check ${check.id} returned ${slots.length} References for ${chunk.length} submitted.`,
      );
    slots.forEach((slot, index) =>
      results.set(chunk[index]!.record.id, slot.outcome),
    );
  }
  return results;
}

async function structure(
  apiUrl: string,
  path: StructuringPath,
  records: GateRecord[],
  extraction?: ExtractionPort,
) {
  if (
    path === "ai" &&
    extraction?.configuration?.mode === "live" &&
    !extraction.monthlyBudgeted
  )
    throw new Error("ai-monthly-budget-unavailable");
  const structureText = textStructuringClient({
    baseUrl: apiUrl,
    client: "quality-gate",
  });
  const parser = createParser();
  const submissions: Submission[] = [];
  const unstructured = new Map<string, RecordOutcome>();
  const structuredFields: Record<string, StructuredCsl[]> = {};
  for (const record of records) {
    let references: StructuringFields[] | undefined;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        references =
          path === "parser"
            ? (await structureText({ text: record.input })).structuring
                .references
            : extraction!.monthlyBudgeted
              ? (
                  await extractText({
                    text: record.input,
                    parser,
                    limit: 1000,
                    port: extraction!,
                    authorize: async () => {},
                    signal: AbortSignal.timeout(60_000),
                  })
                ).references
              : (await extraction!.extract(record.input)).map((csl) => ({
                  originalText: record.input,
                  csl,
                }));
        break;
      } catch {
        // A technical extraction failure must not erase a record or pass as
        // a successful empty extraction. Preserve it without provider secrets.
      }
    }
    if (!references) {
      structuredFields[record.id] = [];
      unstructured.set(record.id, {
        kind: "status",
        status: "structuring-failed",
      });
      continue;
    }
    structuredFields[record.id] = references.map((reference) => reference.csl);
    if (references.length === 1)
      submissions.push({ record, reference: references[0]! });
    else
      unstructured.set(record.id, {
        kind: "unstructured",
        references: references.length,
      });
  }
  return { submissions, unstructured, structuredFields };
}

type Structured = Awaited<ReturnType<typeof structure>> & {
  path: StructuringPath;
};
interface Session {
  apiUrl: string;
  replay: Awaited<ReturnType<typeof startReplay>>;
  restart: (changes: Record<string, string>) => Promise<void>;
}
type LoggedRun = PathRun & {
  strata: StratumValue[];
  regressions: ReturnType<typeof regressionChecks>;
  reruns: string[];
  misses: ReplayMiss[];
  outcomes: Record<string, RecordOutcome>;
  structuredFields: Record<string, StructuredCsl[]>;
  structuring: ReturnType<typeof measureStructuring>;
};

/** Reference measurements replace only recorded Data sources with replay. */
async function withSession<T>(
  dataset: Dataset,
  configuration: GateConfiguration,
  port: number,
  work: (session: Session) => Promise<T>,
  quiet = false,
  workerEnv?: Record<string, string>,
) {
  const referenceMeasurement = dataset.kind === "reference-test-set";
  const replay = await startReplay(
    dataset.fixtures,
    referenceMeasurement ? liveOnlyFixtureSource : undefined,
  );
  try {
    const service = await startTestService(
      port,
      0,
      serviceEnvironment(configuration, replay.env),
      { quiet, workerEnv },
    );
    try {
      return await work({
        apiUrl: service.apiUrl,
        replay,
        restart: service.restart,
      });
    } finally {
      await service.stop();
    }
  } finally {
    await replay.stop();
  }
}

/** The parser path once and, with a model, AI extraction three times. */
async function structureAll(
  apiUrl: string,
  records: GateRecord[],
  extraction?: ExtractionPort,
): Promise<Structured[]> {
  const plan: StructuringPath[] = [
    "parser",
    ...(extraction ? (["ai", "ai", "ai"] as const) : []),
  ];
  const structured: Structured[] = [];
  for (const path of plan)
    structured.push({
      path,
      ...(await structure(apiUrl, path, records, extraction)),
    });
  return structured;
}

async function verifyAll(
  session: Session,
  records: GateRecord[],
  structured: Structured[],
) {
  const runs: LoggedRun[] = [];
  let observed: VerdictOutcome | undefined;
  for (const {
    path,
    submissions,
    unstructured,
    structuredFields,
  } of structured) {
    const missesBefore = session.replay.misses().length;
    const outcomes = new Map<string, RecordOutcome>(unstructured);
    const record = async (batch: Submission[]) => {
      for (const [id, outcome] of await verify(session.apiUrl, batch)) {
        if (outcome.kind === "verdict") observed ??= outcome;
        outcomes.set(id, toRecordOutcome(outcome));
      }
    };
    await record(submissions);
    // ADR-0006 validity: a record that ended in a Status or in Not verifiable
    // because sources failed is rerun once; if that persists the run is
    // invalid. No record is excluded from any denominator.
    const failed = () =>
      submissions.filter((s) => invalidOutcome(outcomes.get(s.record.id)));
    const reruns = failed();
    if (reruns.length) await record(reruns);
    const invalidRecords = records
      .filter((r) => invalidOutcome(outcomes.get(r.id)))
      .map((r) => r.id);
    const misses = session.replay.misses().slice(missesBefore);
    runs.push({
      path,
      run: runs.filter((r) => r.path === path).length + 1,
      valid: invalidRecords.length === 0 && misses.length === 0,
      invalidRecords,
      reruns: reruns.map((s) => s.record.id),
      replayMisses: misses.length,
      misses,
      targets: evaluatePath(records, outcomes, path).targets,
      strata: strata(records, outcomes, path),
      regressions: regressionChecks(records, outcomes),
      outcomes: Object.fromEntries(outcomes),
      structuredFields,
      structuring: measureStructuring(records, structuredFields),
    });
  }
  return { runs, observed };
}
const gateRun = ({
  outcomes: _o,
  misses: _m,
  reruns: _r,
  strata: _s,
  regressions: _g,
  ...run
}: LoggedRun): PathRun => run;
const scoringRulesOf = (observed?: VerdictOutcome) =>
  observed
    ? {
        version: observed.scoringRules.version,
        calibration: observed.scoringRules.calibration,
        unicode: observed.scoringRules.unicode,
        icu: observed.scoringRules.icu,
        profile: observed.scoringRules.profile,
      }
    : null;

/** Write-once: a log or record is never replaced (FA-UEB-31 hook). */
async function writeOnce(directory: string, name: string, content: unknown) {
  await mkdir(directory, { recursive: true });
  await privateLocation(directory);
  const path = join(directory, name);
  try {
    await writeFile(path, `${JSON.stringify(content, null, 2)}\n`, {
      flag: "wx",
    });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST")
      throw new Error(
        `${path} already exists; measurement records are never replaced.`,
        {
          cause: error,
        },
      );
    throw error;
  }
  return path;
}
/** Refuses before any work when the record for this identity exists. */
async function refuseExisting(directory: string, name: string) {
  const path = join(directory, name);
  if (
    await stat(path).then(
      () => true,
      () => false,
    )
  )
    throw new Error(
      `${path} already exists; measurement records are never replaced.`,
    );
}
const digest = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 16);

/** One parser pass over Development recordings, retaining only labels and counts. */
export async function diagnoseDevelopment(options: {
  root: string;
  configurationFile: string;
  port: number;
}) {
  const root = await diagnosticRoot(options.root);
  const dataset = await loadDataset(root, "development-set");
  const configuration = await resolveConfiguration(
    options.configurationFile,
    null,
  );
  const { outcomes, verified, replayMisses } = await withSession(
    dataset,
    configuration,
    options.port,
    async (session) => {
      const { submissions, unstructured } = await structure(
        session.apiUrl,
        "parser",
        dataset.records,
      );
      const verified = await verify(session.apiUrl, submissions);
      const outcomes = new Map(unstructured);
      for (const [id, outcome] of verified)
        outcomes.set(id, toRecordOutcome(outcome));
      return {
        outcomes,
        verified,
        replayMisses: session.replay.misses().length,
      };
    },
    true,
  );
  const counts = {
    invented: { total: 0, notFound: 0, red: 0 },
    realCorrect: { total: 0, falseAlarms: 0 },
    falsified: { total: 0, correct: 0 },
  };
  const references = [];
  type Bucket = ReturnType<typeof verdictPatterns>[number] & {
    class: GateRecord["class"];
    verdict: string;
    count: number;
  };
  const buckets = new Map<string, Bucket>();
  const inventedDetection = evaluatePath(
    dataset.records,
    outcomes,
    "parser",
  ).targets.find((value) => value.target === "invented-detection");
  counts.invented.red = inventedDetection?.hits ?? 0;
  let invalidRecords = 0;
  for (const record of dataset.records) {
    const outcome = outcomes.get(record.id);
    if (invalidOutcome(outcome)) invalidRecords++;
    const verdict =
      outcome?.kind === "verdict"
        ? outcome.verdict
        : (outcome?.kind ?? "missing-outcome");
    if (record.class === "invented") {
      counts.invented.total++;
      if (verdict === "not-found") {
        counts.invented.notFound++;
        continue;
      }
    } else if (record.class === "real-correct") {
      counts.realCorrect.total++;
      if (!isFalseAlarm(outcome)) continue;
      counts.realCorrect.falseAlarms++;
    } else if (record.class === "falsified") {
      counts.falsified.total++;
      if (verdict !== "correct") continue;
      counts.falsified.correct++;
    } else continue;

    const evidence = verified.get(record.id);
    const patterns =
      evidence?.kind === "verdict"
        ? verdictPatterns(evidence)
        : [{ source: null, pattern: verdict }];
    const unique = new Map(
      patterns.map((pattern) => [JSON.stringify(pattern), pattern]),
    );
    for (const entry of unique.values()) {
      const key = JSON.stringify([
        record.class,
        verdict,
        entry.source,
        entry.pattern,
      ]);
      const bucket = buckets.get(key);
      if (bucket) bucket.count++;
      else
        buckets.set(key, { class: record.class, verdict, ...entry, count: 1 });
    }
    references.push({
      id: record.id,
      class: record.class,
      verdict,
      patterns: [...unique.values()],
    });
  }
  const bySourceAndPattern = [...buckets.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([, bucket]) => bucket);
  await writeFile(
    join(root, `lookalike-diagnostics-${randomUUID()}.json`),
    `${JSON.stringify(
      {
        format: "source-taster-lookalike-diagnostics/1",
        codeVersion: codeVersion(),
        datasetState: dataset.datasetState,
        fixtureState: dataset.fixtureState,
        configurationDigest: digest(configuration),
        references,
      },
      null,
      2,
    )}\n`,
    { flag: "wx", mode: 0o600 },
  );
  return { counts, bySourceAndPattern, replayMisses, invalidRecords };
}

export interface MeasureOptions {
  /** Private dataset location (ADR-0006); refused inside this repository. */
  root: string;
  configuration: GateConfiguration;
  /** Absent: the parser path alone is measured. */
  extraction?: ExtractionPort;
  port: number;
}

async function measureRuns(options: MeasureOptions, dataset: Dataset) {
  const liveRoutes = [...new Set(options.configuration.enabledSources)].filter(
    (source) => recordingStatus(source) === "live-only",
  );
  const directory = liveRoutes.length
    ? await mkdtemp(join(tmpdir(), "st-quality-live-"))
    : undefined;
  const countsPath = directory && join(directory, "counts.json");
  const measuredOn = new Date().toISOString().slice(0, 10);
  const workerEnv = countsPath
    ? {
        NODE_OPTIONS: `--import=${new URL("./live-requests.ts", import.meta.url).href}`,
        SOURCE_TASTER_QUALITY_LIVE_COUNTS: countsPath,
        SOURCE_TASTER_QUALITY_LIVE_ROUTES: liveRoutes.join(","),
        ...Object.fromEntries(
          [
            "SOURCE_TASTER_USER_AGENT_CONTACT",
            "SOURCE_TASTER_OPENLIBRARY_CONTACT",
            "SOURCE_TASTER_GOOGLEBOOKS_API_KEY",
            "SOURCE_TASTER_COMMERCE_ORIGIN",
          ].flatMap((key) =>
            process.env[key] ? [[key, process.env[key]]] : [],
          ),
        ),
      }
    : undefined;
  try {
    const verification = await withSession(
      dataset,
      options.configuration,
      options.port,
      async (session) =>
        verifyAll(
          session,
          dataset.records,
          await structureAll(
            session.apiUrl,
            dataset.records,
            options.extraction,
          ),
        ),
      false,
      workerEnv,
    );
    const liveMeasurement = countsPath
      ? LiveMeasurement.parse({
          measuredOn,
          responsesStored: false,
          sources: JSON.parse(await readFile(countsPath, "utf8")) as unknown,
        })
      : undefined;
    return { ...verification, liveMeasurement };
  } finally {
    if (directory) await rm(directory, { recursive: true, force: true });
  }
}

export async function measureConfiguration(options: MeasureOptions) {
  const root = await privateLocation(options.root);
  const dataset = await loadDataset(root, "reference-test-set");
  // ADR-0006 Measured configuration identity. Scoring rules and the Search
  // strategy version follow from the code version and are logged as observed.
  const identity = {
    testSetVersion: dataset.version,
    datasetState: dataset.datasetState,
    fixtureState: dataset.fixtureState,
    codeVersion: codeVersion(),
    extractionCodeDigest: options.extraction?.codeDigest ?? null,
    aiModel: options.extraction?.model ?? null,
    aiConfiguration: options.extraction?.configuration ?? null,
    enabledSources: [...options.configuration.enabledSources].sort(),
    comparisonParameters: options.configuration.comparisonParameters ?? {},
    searchSettings: options.configuration.searchSettings ?? null,
    calibration: options.configuration.calibration ?? null,
  };
  const configurationId = digest(identity);
  const logDirectory = join(root, "measurement-logs", dataset.version);
  await refuseExisting(logDirectory, `${configurationId}.json`);
  const { runs, observed, liveMeasurement } = await measureRuns(
    options,
    dataset,
  );
  const measured = {
    ...identity,
    scoringRules: scoringRulesOf(observed),
    searchStrategyVersion: observed?.searchStrategyVersion ?? null,
  };
  const measurement: GateMeasurement = {
    configuration: {
      aiModel: measured.aiModel,
      aiQualified: qualifiedAi(measured.aiModel, measured.aiConfiguration),
      calibration: measured.calibration,
      runtimeCalibration: observed?.scoringRules.calibration ?? "unobserved",
      codeVersion: measured.codeVersion,
    },
    composition: checkComposition(dataset.records),
    runs: runs.map(gateRun),
  };
  const decision = decideRelease(measurement);
  const logPath = await writeOnce(logDirectory, `${configurationId}.json`, {
    format: "source-taster-quality-gate/1",
    configurationId,
    configuration: measured,
    liveMeasurement,
    composition: measurement.composition,
    runs,
    decision,
  });
  return {
    logPath,
    decision,
    configurationId,
    ...(liveMeasurement && {
      liveMeasurement,
      measurementLog: `sha256:${createHash("sha256")
        .update(await readFile(logPath))
        .digest("hex")}`,
    }),
  };
}

export interface CalibrateOptions {
  root: string;
  grid: CalibrationGrid;
  /** Fixed for the whole search; only comparison parameters vary. */
  configuration?: Omit<
    GateConfiguration,
    "comparisonParameters" | "calibration"
  >;
  extraction?: ExtractionPort;
  port: number;
}

/**
 * ADR-0025 search. Reads only the Development set; the Reference test set is
 * never opened. Structuring runs once and every grid point verifies the same
 * structured fields, so the search is deterministic over replayed sources.
 */
export async function calibrate(options: CalibrateOptions) {
  const points = expandGrid(options.grid);
  const root = await privateLocation(options.root);
  const dataset = await loadDataset(root, "development-set");
  const configuration = options.configuration ?? { enabledSources: [] };
  const identity = {
    developmentSetVersion: dataset.version,
    datasetState: dataset.datasetState,
    fixtureState: dataset.fixtureState,
    codeVersion: codeVersion(),
    aiModel: options.extraction?.model ?? null,
    aiConfiguration: options.extraction?.configuration ?? null,
    enabledSources: [...configuration.enabledSources].sort(),
    searchSettings: configuration.searchSettings ?? null,
    grid: options.grid,
  };
  const recordName = `${digest(identity)}.json`;
  const recordDirectory = join(root, "calibration", dataset.version);
  await refuseExisting(recordDirectory, recordName);
  const results = await withSession(
    dataset,
    configuration,
    options.port,
    async (session) => {
      const structured = await structureAll(
        session.apiUrl,
        dataset.records,
        options.extraction,
      );
      const results = [];
      for (const parameters of points) {
        await session.restart({
          SOURCE_TASTER_COMPARISON_PARAMETERS: JSON.stringify(parameters),
        });
        const { runs, observed } = await verifyAll(
          session,
          dataset.records,
          structured,
        );
        results.push({
          parameters,
          observedProfile: observed?.scoringRules.profile ?? null,
          scoringRules: scoringRulesOf(observed),
          searchStrategyVersion: observed?.searchStrategyVersion ?? null,
          runs,
        });
      }
      return results;
    },
  );
  const selection = selectPoint(results.map((r) => r.runs.map(gateRun)));
  const scoringRules =
    results.find((r) => r.scoringRules)?.scoringRules ?? null;
  const record = {
    format: "source-taster-calibration/1",
    ...identity,
    scoringRules: scoringRules && { ...scoringRules, profile: undefined },
    searchStrategyVersion: results[0]?.searchStrategyVersion ?? null,
    results,
    // No point meets every target: nothing is calibrated, nothing released.
    selected: selection && {
      index: selection.index,
      parameters: points[selection.index]!,
      minimumMargin: selection.minimumMargin,
    },
  };
  const recordPath = await writeOnce(recordDirectory, recordName, record);
  return { recordPath, selected: record.selected };
}

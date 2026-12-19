// SPDX-License-Identifier: AGPL-3.0-or-later
// #94 Quality gate runner (ADR-0006). Measures one configuration on the
// frozen Reference test set: the real web and worker processes run against
// replayed or live Data sources, the parser path runs once (three times with
// a live-only Data source) and AI extraction runs live three times, and a
// write-once measurement log per attempt is kept in the private location.
// Nothing is published.
import { createHash, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { once } from "node:events";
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
import pg from "pg";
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
  type ReplaySource,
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
  attemptLogNames,
  attemptState,
  checkComposition,
  decideRelease,
  requiredParserRuns,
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

/**
 * The OpenAlex daily search cap guards the live allowance (#390); replayed
 * OpenAlex costs nothing. In the session's own database the counter stays at
 * zero, so a positive cap never binds across Checks, grid points or runs and
 * every Reference is measured with OpenAlex. A cap of 0 switches OpenAlex
 * searches off before the counter is read and still applies.
 */
async function uncountReplayedOpenAlexSearches(appUrl: string) {
  const client = new pg.Client({ connectionString: appUrl });
  await client.connect();
  try {
    // The counter's CHECK (searches > 0) would refuse the zeroed row.
    await client.query(`
      ALTER TABLE verification.openalex_search_days
        DROP CONSTRAINT openalex_search_days_searches_check;
      CREATE FUNCTION verification.quality_gate_uncounted_search()
        RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN NEW.searches := 0; RETURN NEW; END $$;
      CREATE TRIGGER quality_gate_uncounted_search
        BEFORE INSERT OR UPDATE ON verification.openalex_search_days
        FOR EACH ROW EXECUTE FUNCTION verification.quality_gate_uncounted_search();`);
  } finally {
    await client.end();
  }
}

/**
 * Reference measurements replace only recorded Data sources with replay.
 * Enabled live-only Data sources are never replayed, on any dataset.
 */
async function withSession<T>(
  dataset: Dataset,
  configuration: GateConfiguration,
  port: number,
  work: (session: Session) => Promise<T>,
  options: {
    quiet?: boolean;
    workerEnv?: Record<string, string>;
    liveRoutes?: readonly string[];
  } = {},
) {
  const { quiet = false, workerEnv, liveRoutes = [] } = options;
  const referenceMeasurement = dataset.kind === "reference-test-set";
  const live = (source: ReplaySource) =>
    (source === "web" ? ["url", "internetarchive"] : [source]).some((route) =>
      liveRoutes.includes(route),
    );
  const replay = await startReplay(
    dataset.fixtures,
    (source) =>
      live(source) || (referenceMeasurement && liveOnlyFixtureSource(source)),
  );
  try {
    const service = await startTestService(
      port,
      0,
      serviceEnvironment(configuration, replay.env),
      { quiet, workerEnv },
    );
    try {
      if (!live("openalex"))
        await uncountReplayedOpenAlexSearches(service.appUrl);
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

/** The parser path `parserRuns` times and, with a model, AI extraction three times. */
async function structureAll(
  apiUrl: string,
  records: GateRecord[],
  extraction?: ExtractionPort,
  parserRuns = 1,
): Promise<Structured[]> {
  const plan: StructuringPath[] = [
    ...Array.from({ length: parserRuns }, () => "parser" as const),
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
/**
 * ADR-0006 attempt rule (amendment of 19 December 2026): the name of the next
 * measurement log, or a refusal before any work. A configuration is measured
 * again only after attempts that were invalid only, at most three times.
 */
async function nextAttempt(directory: string, configurationId: string) {
  for (const name of attemptLogNames(configurationId)) {
    const path = join(directory, name);
    let text: string;
    try {
      text = await readFile(path, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return name;
      throw error;
    }
    let state: ReturnType<typeof attemptState> | "unreadable";
    try {
      state = attemptState((JSON.parse(text) as { runs: PathRun[] }).runs);
    } catch {
      state = "unreadable";
    }
    if (state !== "invalid-only")
      throw new Error(
        `${path} already exists and ${
          state === "target-missed"
            ? "missed a target in a valid run"
            : state === "valid"
              ? "has no invalid run"
              : "cannot be read"
        }; measurement records are never replaced, and a configuration is measured again only after attempts made invalid by Data source failures or replay misses.`,
      );
  }
  throw new Error(
    `${configurationId} already has three attempts; measurement records are never replaced.`,
  );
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
    { quiet: true },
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
  /**
   * Tests only, never set by the CLI: loopback stand-ins for the origins of
   * enabled live-only Data sources, so no test reaches the real network.
   */
  liveOrigins?: Partial<Record<string, string>>;
}

const liveRoutesOf = (
  configuration: Pick<GateConfiguration, "enabledSources">,
) =>
  [...new Set(configuration.enabledSources)].filter(
    (source) => recordingStatus(source) === "live-only",
  );

/** An enabled live-only Data source that would be skipped silently refuses. */
function refuseUnusableLiveSources(
  configuration: Pick<GateConfiguration, "enabledSources">,
) {
  if (
    configuration.enabledSources.includes("googlebooks") &&
    !process.env.SOURCE_TASTER_GOOGLEBOOKS_API_KEY?.trim()
  )
    throw new Error(
      "Google Books is enabled but SOURCE_TASTER_GOOGLEBOOKS_API_KEY is not set; the measurement would skip it.",
    );
}

/**
 * Google Books runs only while the commerce catalog sells nothing. Without an
 * operator-supplied origin, a loopback catalog answers that it is empty.
 */
async function startEmptyCommerceCatalog() {
  const body = JSON.stringify({
    quota: null,
    data: {
      packs: [],
      pro: [],
      legal: { version: "", terms: "", consent: "", withdrawal: "" },
    },
  });
  const server = createServer((request, response) => {
    const found =
      request.method === "GET" && request.url === "/v1/commerce/catalog";
    response.writeHead(found ? 200 : 404, {
      "content-type": "application/json",
    });
    response.end(found ? body : "{}");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("Commerce catalog listener has no port.");
  return {
    origin: `http://127.0.0.1:${address.port}`,
    stop: async () => {
      server.closeAllConnections();
      server.close();
      await once(server, "close");
    },
  };
}

/**
 * One session in which enabled live-only Data sources are queried live, never
 * replayed, and only their per-source request and status counts are kept
 * (ADR-0006 amendment of 13 December 2026). Shared by measure and calibrate.
 */
async function withLiveSources<T>(
  dataset: Dataset,
  configuration: GateConfiguration,
  port: number,
  work: (session: Session, parserRuns: number) => Promise<T>,
  liveOrigins: MeasureOptions["liveOrigins"] = {},
) {
  const liveRoutes = liveRoutesOf(configuration);
  if (!liveRoutes.length)
    return {
      result: await withSession(dataset, configuration, port, (session) =>
        work(session, requiredParserRuns(false)),
      ),
      liveMeasurement: undefined,
    };
  const directory = await mkdtemp(join(tmpdir(), "st-quality-live-"));
  const countsPath = join(directory, "counts.json");
  const measuredOn = new Date().toISOString().slice(0, 10);
  const commerce =
    liveRoutes.includes("googlebooks") &&
    !process.env.SOURCE_TASTER_COMMERCE_ORIGIN
      ? await startEmptyCommerceCatalog()
      : undefined;
  try {
    const workerEnv: Record<string, string> = {
      NODE_OPTIONS: `--import=${new URL("./live-requests.ts", import.meta.url).href}`,
      SOURCE_TASTER_QUALITY_LIVE_COUNTS: countsPath,
      SOURCE_TASTER_QUALITY_LIVE_ROUTES: liveRoutes.join(","),
      ...Object.fromEntries(
        [
          "SOURCE_TASTER_USER_AGENT_CONTACT",
          "SOURCE_TASTER_OPENLIBRARY_CONTACT",
          "SOURCE_TASTER_GOOGLEBOOKS_API_KEY",
          "SOURCE_TASTER_COMMERCE_ORIGIN",
        ].flatMap((key) => (process.env[key] ? [[key, process.env[key]]] : [])),
      ),
      ...(commerce && { SOURCE_TASTER_COMMERCE_ORIGIN: commerce.origin }),
      ...Object.fromEntries(
        liveRoutes.flatMap((source) =>
          liveOrigins[source]
            ? [
                [
                  `SOURCE_TASTER_${source.toUpperCase()}_BASE_URL`,
                  liveOrigins[source],
                ],
              ]
            : [],
        ),
      ),
    };
    const result = await withSession(
      dataset,
      configuration,
      port,
      (session) => work(session, requiredParserRuns(true)),
      { workerEnv, liveRoutes },
    );
    const liveMeasurement = LiveMeasurement.parse({
      measuredOn,
      responsesStored: false,
      sources: JSON.parse(await readFile(countsPath, "utf8")) as unknown,
    });
    return { result, liveMeasurement };
  } finally {
    await commerce?.stop();
    await rm(directory, { recursive: true, force: true });
  }
}

async function measureRuns(options: MeasureOptions, dataset: Dataset) {
  const { result, liveMeasurement } = await withLiveSources(
    dataset,
    options.configuration,
    options.port,
    async (session, parserRuns) =>
      verifyAll(
        session,
        dataset.records,
        await structureAll(
          session.apiUrl,
          dataset.records,
          options.extraction,
          parserRuns,
        ),
      ),
    options.liveOrigins,
  );
  return { ...result, liveMeasurement };
}

export async function measureConfiguration(options: MeasureOptions) {
  refuseUnusableLiveSources(options.configuration);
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
  const logName = await nextAttempt(logDirectory, configurationId);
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
      liveOnlySources: liveRoutesOf(options.configuration).length > 0,
    },
    composition: checkComposition(dataset.records),
    runs: runs.map(gateRun),
  };
  const decision = decideRelease(measurement);
  const logPath = await writeOnce(logDirectory, logName, {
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
  /** Tests only; see {@link MeasureOptions.liveOrigins}. */
  liveOrigins?: MeasureOptions["liveOrigins"];
}

/**
 * ADR-0025 search. Reads only the Development set; the Reference test set is
 * never opened. Structuring runs once and every grid point verifies the same
 * structured fields, so the search is deterministic over replayed sources.
 */
export async function calibrate(options: CalibrateOptions) {
  const points = expandGrid(options.grid);
  const configuration = options.configuration ?? { enabledSources: [] };
  refuseUnusableLiveSources(configuration);
  const root = await privateLocation(options.root);
  const dataset = await loadDataset(root, "development-set");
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
  // Live-only Data sources are queried live, as in the measurement, with one
  // parser run and one verification pass per grid point.
  const { result: results, liveMeasurement } = await withLiveSources(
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
    options.liveOrigins,
  );
  const selection = selectPoint(results.map((r) => r.runs.map(gateRun)));
  const scoringRules =
    results.find((r) => r.scoringRules)?.scoringRules ?? null;
  const record = {
    format: "source-taster-calibration/1",
    ...identity,
    scoringRules: scoringRules && { ...scoringRules, profile: undefined },
    searchStrategyVersion: results[0]?.searchStrategyVersion ?? null,
    liveMeasurement,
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

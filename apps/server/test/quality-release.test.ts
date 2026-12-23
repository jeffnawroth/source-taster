// SPDX-License-Identifier: AGPL-3.0-or-later
// #94 release refusal. The release check derives the code version and the
// Scoring rules calibration from the code, recomputes every target from the
// logged outcomes and the private Reference test set, and never trusts what a
// measurement log says about itself. Synthetic, generated population only.
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, it } from "vitest";
import { measuredConfigurationId } from "../src/quality/configuration.ts";
import { evidenceDigest } from "../src/quality/evidence.ts";
import { checkRelease } from "../scripts/quality/release.ts";
import type { OptionalSource } from "../src/quality/configuration-types.ts";
import type { GateRecord, RecordOutcome } from "../scripts/quality/targets.ts";
import {
  launchSizedRecords,
  syntheticAiConfiguration,
} from "./support/quality-records.ts";
import { passingReport } from "./support/load-reports.ts";

const sha = "a".repeat(40);
const verdictDigest = `sha256:${"c".repeat(64)}`;
let root: string;
beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "st-94-release-")));
  // ADR-0007: every release needs a passing fifty-Check replay (#117) of the
  // same configuration; this one measures the all-sources-disabled test set.
  calibratedCode.loadReport = join(root, "load-report.json");
  await writeFile(
    calibratedCode.loadReport,
    JSON.stringify(
      passingReport({
        enabledSources: [],
        reviewedConfiguration: { digest: `sha256:${"d".repeat(64)}` },
      }),
    ),
  );
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const records = launchSizedRecords();
function passingOutcome(r: GateRecord): RecordOutcome {
  const verdict =
    r.class === "real-correct"
      ? "correct"
      : r.class === "real-deviating"
        ? "exists-with-deviations"
        : "not-found";
  return {
    kind: "verdict",
    verdict,
    identifiers: verdict === "correct" ? [`doi:10.5555/${r.id}`] : [],
    failedSources: [],
    reasons: [],
  };
}
async function writeMeasured(
  options: {
    logSha?: string;
    /** `null`: a log from before the verdict digest (#514). */
    logDigest?: string | null;
    outcomes?: (run: string, r: GateRecord) => RecordOutcome;
    fixtureState?: string;
    fields?: (run: string, r: GateRecord) => unknown[];
    aiConfiguration?: unknown;
    logDirty?: boolean;
    parserOnly?: boolean;
    enabledSources?: OptionalSource[];
    replayMisses?: number;
    liveMeasurement?: unknown;
    parserRuns?: number;
    file?: string;
  } = {},
) {
  // Controlled source-only evidence for validator regressions; no qualification.
  const approvalBytes = Buffer.from(
    "CONTROLLED TEST ONLY: no real provider approval",
  );
  const approvalDigest = `sha256:${createHash("sha256").update(approvalBytes).digest("hex")}`;
  await mkdir(join(root, "qualification-artifacts"), { recursive: true });
  await writeFile(
    join(root, "qualification-artifacts", approvalDigest.slice(7)),
    approvalBytes,
  );
  await mkdir(join(root, "qualifications", "d".repeat(64)), {
    recursive: true,
  });
  await writeFile(
    join(root, "qualifications", "d".repeat(64), "provider-approval.json"),
    JSON.stringify({
      format: "source-taster-provider-approval/1",
      configurationDigest: `sha256:${"d".repeat(64)}`,
      measuredConfigurationId: measuredConfigurationId(
        calibratedCode.code,
        calibratedCode.configurationDigest,
        calibratedCode.expected.configuration,
        calibratedCode.expected.aiModel,
        calibratedCode.expected.aiConfiguration,
      ),
      aiConfigurationDigest: `sha256:${createHash("sha256").update(JSON.stringify(syntheticAiConfiguration)).digest("hex")}`,
      codeVersion: sha,
      reviewedBy: "controlled-test-only",
      contractRecord: approvalDigest,
      processingAndStorage: "EU-only",
      retention: "zero",
      expiresAt: "2099-01-01T00:00:00.000Z",
    }),
  );
  const directory = join(root, "reference-test-set");
  await mkdir(directory, { recursive: true });
  await writeFile(
    join(directory, "manifest.json"),
    JSON.stringify({ kind: "reference-test-set", version: "synthetic-rts-1" }),
  );
  await writeFile(
    join(directory, "records.json"),
    JSON.stringify(
      records.map((r) => ({
        ...r,
        provenance: { reviewedBy: "synthetic", reviewedAt: "2026-10-31" },
      })),
    ),
  );
  await writeFile(
    join(directory, "fixtures.json"),
    JSON.stringify({ recordedAt: "2026-10-31", entries: [] }),
  );
  const { loadDataset } = await import("../scripts/quality/dataset.ts");
  const dataset = await loadDataset(root, "reference-test-set");
  const outcomes =
    options.outcomes ?? ((_: string, r: GateRecord) => passingOutcome(r));
  const parser = Array.from(
    { length: options.parserRuns ?? 1 },
    (_, i) => `parser-${i + 1}`,
  );
  const labels = options.parserOnly
    ? parser
    : [...parser, "ai-1", "ai-2", "ai-3"];
  const runs = labels.map((label) => {
    const [path, run] = label.split("-");
    return {
      path,
      run: Number(run),
      valid: true,
      invalidRecords: [],
      replayMisses: options.replayMisses ?? 0,
      // A log's own target claims are ignored: they say everything passed.
      targets: [{ target: "correctness", met: true, hits: 1, n: 1 }],
      outcomes: Object.fromEntries(
        records.map((r) => [r.id, outcomes(label, r)]),
      ),
      structuredFields: Object.fromEntries(
        records.map((r) => [
          r.id,
          options.fields ? options.fields(label, r) : [r.expectedFields],
        ]),
      ),
    };
  });
  await mkdir(join(root, "measurement-logs", "synthetic-rts-1"), {
    recursive: true,
  });
  await writeFile(
    join(
      root,
      "measurement-logs",
      "synthetic-rts-1",
      options.file ?? "synthetic-configuration.json",
    ),
    JSON.stringify({
      format: "source-taster-quality-gate/1",
      configurationId: "synthetic-configuration",
      configuration: {
        testSetVersion: "synthetic-rts-1",
        fixtureState: options.fixtureState ?? dataset.fixtureState,
        datasetState: dataset.datasetState,
        codeVersion: {
          sha: options.logSha ?? sha,
          dirty: options.logDirty ?? false,
        },
        verdictDigest:
          options.logDigest === null
            ? undefined
            : (options.logDigest ?? verdictDigest),
        aiModel: options.parserOnly ? null : "synthetic-model",
        aiConfiguration: options.parserOnly
          ? null
          : options.aiConfiguration === undefined
            ? syntheticAiConfiguration
            : options.aiConfiguration,
        enabledSources: options.enabledSources ?? [],
        comparisonParameters: { lead: 1 },
        searchSettings: null,
        calibration: { record: "synthetic-calibration", selected: { lead: 1 } },
        scoringRules: { calibration: "calibrated" },
      },
      runs,
      liveMeasurement: options.liveMeasurement,
      decision: { releasable: true, reasons: [] },
    }),
  );
}
const calibratedCode = {
  env: {
    SOURCE_TASTER_USER_AGENT_CONTACT: "operator@source-taster.org",
  } as NodeJS.ProcessEnv,
  loadReport: undefined as string | undefined,
  configurationDigest: `sha256:${"d".repeat(64)}`,
  code: { sha, dirty: false, verdictDigest },
  runtimeCalibration: "synthetic-calibrated",
  expected: {
    configuration: {
      enabledSources: [] as [],
      comparisonParameters: { lead: 1 },
      calibration: { record: "synthetic-calibration", selected: { lead: 1 } },
    },
    aiModel: "synthetic-model",
    aiConfiguration: syntheticAiConfiguration,
  },
};

it("refuses a public release until the exact parser-only Measured configuration passes", async () => {
  const { reasons } = await checkRelease({
    root,
    ...calibratedCode,
    expected: undefined,
  });
  expect(reasons).toContain("no-measured-configuration");
  await writeMeasured({ parserOnly: true });
  await expect(
    checkRelease({
      root,
      ...calibratedCode,
      expected: {
        ...calibratedCode.expected,
        aiModel: null,
        aiConfiguration: null,
      },
    }),
  ).resolves.toMatchObject({ releasable: true, reasons: [] });
});

it("refuses AI selected through a measured configuration until the provider has a rights record", async () => {
  await writeMeasured();
  await expect(
    checkRelease({ root, ...calibratedCode }),
  ).resolves.toMatchObject({
    releasable: false,
    reasons: ["route-without-rights:ai-extraction:configuration"],
    measurements: [{ releasable: true }],
  });
});

it("refuses while the code reports uncalibrated Scoring rules, whatever the log claims", async () => {
  await writeMeasured();
  const result = await checkRelease({
    root,
    ...calibratedCode,
    runtimeCalibration: "uncalibrated",
  });
  expect(result.releasable).toBe(false);
  expect(result.reasons).toContain("uncalibrated");
});

it("refuses a dirty working tree even when the log records a clean one", async () => {
  await writeMeasured();
  const result = await checkRelease({
    root,
    ...calibratedCode,
    code: { sha, dirty: true, verdictDigest },
  });
  expect(result.reasons).toContain("code-version-dirty");
});

it("refuses a measurement made from a dirty code version even after the working tree becomes clean", async () => {
  await writeMeasured({ logDirty: true });
  const result = await checkRelease({ root, ...calibratedCode });
  expect(result.releasable).toBe(false);
  expect(result.reasons).toContain("code-version-dirty");
});

it("recomputes targets from logged outcomes instead of the log's own claims", async () => {
  // AI run 2 raises ten red Verdicts on correctly cited records: 10/330 > 1 %.
  await writeMeasured({
    outcomes: (run, r) =>
      run === "ai-2" && /^apa-[0-9]$/.test(r.id)
        ? {
            kind: "verdict",
            verdict: "not-found",
            identifiers: [],
            failedSources: [],
            reasons: [],
          }
        : passingOutcome(r),
  });
  const result = await checkRelease({ root, ...calibratedCode });
  expect(result.releasable).toBe(false);
  expect(result.reasons).toContain("target-missed:ai-2:false-alarms");
});

it("accepts a measurement from another commit with the same verdict digest", async () => {
  await writeMeasured({ parserOnly: true, logSha: "b".repeat(40) });
  expect(await checkRelease({ root, ...parserOnlyCode() })).toMatchObject({
    releasable: true,
    reasons: [],
  });
});

it("never counts a measurement log without a verdict digest, even from the same commit", async () => {
  await writeMeasured({ parserOnly: true, logDigest: null });
  const result = await checkRelease({ root, ...parserOnlyCode() });
  expect(result).toMatchObject({
    releasable: false,
    reasons: ["no-measurement-log"],
  });
});

it("keeps a target miss final across a commit that leaves the verdict digest alone", async () => {
  await writeMeasured({
    parserOnly: true,
    logSha: "b".repeat(40),
    file: "synthetic-configuration.json",
    outcomes: missingCorrect,
  });
  await writeMeasured({
    parserOnly: true,
    file: "synthetic-configuration.attempt-2.json",
  });
  const result = await checkRelease({ root, ...parserOnlyCode() });
  expect(result.releasable).toBe(false);
  expect(result.reasons).toContain(
    "target-missed-attempt:synthetic-configuration.json",
  );
});

it("never qualifies a dirty measurement from another commit with the same verdict digest", async () => {
  await writeMeasured({
    parserOnly: true,
    logSha: "b".repeat(40),
    logDirty: true,
  });
  const result = await checkRelease({ root, ...parserOnlyCode() });
  expect(result.releasable).toBe(false);
  expect(result.reasons).toContain("code-version-dirty");
});

it("lets a target miss of a dirty measurement refuse the release too", async () => {
  await writeMeasured({
    parserOnly: true,
    logSha: "b".repeat(40),
    logDirty: true,
    file: "dirty.json",
    outcomes: missingCorrect,
  });
  await writeMeasured({ parserOnly: true });
  const result = await checkRelease({ root, ...parserOnlyCode() });
  expect(result.releasable).toBe(false);
  expect(result.reasons).toContain("target-missed-attempt:dirty.json");
});

it("binds the evidence fingerprint to exactly the logs the release check counts", async () => {
  const input = { root, ...parserOnlyCode() };
  await writeMeasured({ parserOnly: true });
  const before = await evidenceDigest(input);
  // Not counted: other deciding code, or a log from before the digest.
  await writeMeasured({
    parserOnly: true,
    logDigest: `sha256:${"e".repeat(64)}`,
    file: "other-code.json",
  });
  await writeMeasured({
    parserOnly: true,
    logDigest: null,
    file: "without-digest.json",
  });
  expect(await evidenceDigest(input)).toBe(before);
  expect((await checkRelease(input)).measurements).toHaveLength(1);
  // Counted, whatever its commit or working tree.
  for (const logDirty of [false, true]) {
    await writeMeasured({
      parserOnly: true,
      logSha: "b".repeat(40),
      logDirty,
      file: "other-commit.json",
    });
    expect(await evidenceDigest(input)).not.toBe(before);
    expect((await checkRelease(input)).measurements).toHaveLength(2);
  }
});

it("keeps the Measured configuration ID bound to the commit, not to the verdict digest", () => {
  const { configurationDigest, expected } = calibratedCode;
  const id = (code: { sha: string; dirty: boolean }) =>
    measuredConfigurationId(
      code,
      configurationDigest,
      expected.configuration,
      null,
      null,
    );
  expect(id(calibratedCode.code)).toBe(id({ sha, dirty: false }));
  expect(id({ sha: "b".repeat(40), dirty: false })).not.toBe(
    id({ sha, dirty: false }),
  );
});

it("refuses without a measurement for this verdict digest and fixture state", async () => {
  await writeMeasured({ logDigest: `sha256:${"e".repeat(64)}` });
  expect((await checkRelease({ root, ...calibratedCode })).reasons).toContain(
    "no-measurement-log",
  );
  await rm(join(root, "measurement-logs"), { recursive: true });
  await writeMeasured({ fixtureState: "sha256:stale" });
  expect((await checkRelease({ root, ...calibratedCode })).reasons).toContain(
    "no-measurement-log",
  );
});

it("refuses without a private measurement location", async () => {
  const result = await checkRelease({ root: undefined, ...calibratedCode });
  expect(result).toEqual({
    releasable: false,
    reasons: [
      "provider-approval-missing",
      "route-without-rights:ai-extraction:configuration",
      "no-measurement-location",
    ],
  });
});

it("refuses when Reference test set bytes change without a new version", async () => {
  await writeMeasured();
  const file = join(root, "reference-test-set", "records.json");
  const changed = JSON.parse(await readFile(file, "utf8")) as GateRecord[];
  changed[0]!.input = "Changed synthetic input under the same version";
  await writeFile(file, JSON.stringify(changed));
  const result = await checkRelease({ root, ...calibratedCode });
  expect(result.releasable).toBe(false);
  expect(result.reasons).toContain("no-measurement-log");
});

it("does not reuse a measurement for different active sources or thresholds", async () => {
  await writeMeasured();
  const result = await checkRelease({
    root,
    ...calibratedCode,
    expected: {
      ...calibratedCode.expected,
      configuration: {
        ...calibratedCode.expected.configuration,
        comparisonParameters: { lead: 2 },
      },
    },
  });
  expect(result.releasable).toBe(false);
  expect(result.reasons).toContain("no-measurement-log");
});

it("refuses AI measurements without the live EU-only configuration declaration", async () => {
  await writeMeasured({ aiConfiguration: null });
  const result = await checkRelease({
    root,
    ...calibratedCode,
    expected: { ...calibratedCode.expected, aiConfiguration: null },
  });
  expect(result.releasable).toBe(false);
  expect(result.reasons).toContain("ai-evidence-unqualified");
});

it("refuses malformed measurement JSON with a release decision instead of crashing", async () => {
  await writeMeasured();
  await writeFile(
    join(
      root,
      "measurement-logs",
      "synthetic-rts-1",
      "synthetic-configuration.json",
    ),
    "{broken",
  );
  await expect(
    checkRelease({ root, ...calibratedCode }),
  ).resolves.toMatchObject({
    releasable: false,
    reasons: [
      "route-without-rights:ai-extraction:configuration",
      "invalid-log",
    ],
  });
});

const parserOnlyCode = () => ({
  ...calibratedCode,
  expected: {
    ...calibratedCode.expected,
    aiModel: null,
    aiConfiguration: null,
  },
});
const missingCorrect = (_: string, r: GateRecord): RecordOutcome =>
  r.class === "real-correct"
    ? {
        kind: "verdict",
        verdict: "not-found",
        identifiers: [],
        failedSources: [],
        reasons: [],
      }
    : passingOutcome(r);

it("never releases a configuration once one of its attempts missed a target in a valid run", async () => {
  await writeMeasured({
    parserOnly: true,
    file: "synthetic-configuration.json",
    outcomes: missingCorrect,
  });
  await writeMeasured({
    parserOnly: true,
    file: "synthetic-configuration.attempt-2.json",
  });
  const result = await checkRelease({ root, ...parserOnlyCode() });
  expect(result.releasable).toBe(false);
  expect(result.reasons).toContain(
    "target-missed-attempt:synthetic-configuration.json",
  );
  expect(result.measurements).toContainEqual(
    expect.objectContaining({
      log: "synthetic-configuration.attempt-2.json",
      releasable: true,
    }),
  );
});

it("releases a later attempt after an attempt that was invalid only", async () => {
  await writeMeasured({
    parserOnly: true,
    file: "synthetic-configuration.json",
    outcomes: (label, r) =>
      r.id === records[0]!.id
        ? { kind: "status", status: "failed" }
        : missingCorrect(label, r),
  });
  await writeMeasured({
    parserOnly: true,
    file: "synthetic-configuration.attempt-2.json",
  });
  expect(await checkRelease({ root, ...parserOnlyCode() })).toMatchObject({
    releasable: true,
    reasons: [],
  });
});

it("recomputes per-style AI Structuring quality and rejects invented fields despite passing Verdicts", async () => {
  await writeMeasured({
    fields: (run, r) => [
      run === "ai-2" && r.style === "apa"
        ? {
            ...r.expectedFields,
            publisher: "Invented by the synthetic adapter",
          }
        : r.expectedFields,
    ],
  });
  const result = await checkRelease({ root, ...calibratedCode });
  expect(result.releasable).toBe(false);
  expect(result.reasons).toContain("structuring-missed:ai-2:apa");
});

it("recomputes validity from every outcome even when a log claims the run was valid", async () => {
  const failedId = records.find((r) => r.class === "real-deviating")!.id;
  await writeMeasured({
    outcomes: (_, r) =>
      r.id === failedId
        ? { kind: "status", status: "failed" }
        : passingOutcome(r),
  });
  const result = await checkRelease({ root, ...calibratedCode });
  expect(result.releasable).toBe(false);
  expect(result.reasons).toContain("invalid-run:parser-1");
});

it("exits 78 from the release check and names every blocking reason", async () => {
  await writeMeasured();
  const server = fileURLToPath(new URL("..", import.meta.url));
  for (const env of [{}, { SOURCE_TASTER_QUALITY_ROOT: root }]) {
    const result = spawnSync(process.execPath, ["scripts/release-check.ts"], {
      cwd: server,
      env: { PATH: process.env.PATH, ...env },
      encoding: "utf8",
    });
    expect(result.status).toBe(78);
    expect(result.stderr).toMatch(/^Release refused/m);
    expect(result.stderr).toMatch(/^- no-measured-configuration$/m);
    expect(result.stderr).not.toMatch(/^- uncalibrated$/m);
    if (!("SOURCE_TASTER_QUALITY_ROOT" in env))
      expect(result.stderr).toMatch(/^- no-measurement-location$/m);
    else expect(result.stderr).toMatch(/^- no-measurement-log$/m);
  }
});

it("refuses a release without a passing fifty-Check replay of the exact configuration", async () => {
  await writeMeasured();
  const withoutReport = await checkRelease({
    root,
    ...calibratedCode,
    loadReport: undefined,
  });
  expect(withoutReport.releasable).toBe(false);
  expect(withoutReport.reasons).toContain("no-load-report");

  const synthetic = join(root, "synthetic.json");
  await writeFile(
    synthetic,
    JSON.stringify(
      passingReport({
        enabledSources: [],
        evidence: {
          provenance: "synthetic-witness",
          unmatchedRequests: 0,
          requests: {},
        },
      }),
    ),
  );
  const refused = await checkRelease({
    root,
    ...calibratedCode,
    loadReport: synthetic,
  });
  expect(refused.releasable).toBe(false);
  expect(refused.reasons).toContain("load-synthetic-evidence");

  // A passing replay of a different configuration is not this release's replay.
  const other = join(root, "other.json");
  await writeFile(
    other,
    JSON.stringify(passingReport({ enabledSources: ["openalex"] })),
  );
  const mismatched = await checkRelease({
    root,
    ...calibratedCode,
    loadReport: other,
  });
  expect(mismatched.releasable).toBe(false);
  expect(mismatched.reasons).toContain("load-sources-mismatch");
  // The Quality gate's own reasons are still all reported.
  const uncalibrated = await checkRelease({
    root,
    ...calibratedCode,
    runtimeCalibration: "uncalibrated",
    loadReport: other,
  });
  expect(uncalibrated.reasons).toEqual(
    expect.arrayContaining(["uncalibrated", "load-sources-mismatch"]),
  );
});

it("names the missing replay when the release check runs without it", () => {
  const server = fileURLToPath(new URL("..", import.meta.url));
  const result = spawnSync(process.execPath, ["scripts/release-check.ts"], {
    cwd: server,
    env: { PATH: process.env.PATH, SOURCE_TASTER_QUALITY_ROOT: root },
    encoding: "utf8",
  });
  expect(result.status).toBe(78);
  expect(result.stderr).toMatch(/^- no-load-report$/m);
  const unreadable = spawnSync(process.execPath, ["scripts/release-check.ts"], {
    cwd: server,
    env: {
      PATH: process.env.PATH,
      SOURCE_TASTER_LOAD_REPORT: join(root, "absent.json"),
    },
    encoding: "utf8",
  });
  expect(unreadable.status).toBe(78);
  expect(unreadable.stderr).toMatch(/^- load-report-unreadable$/m);
});

it("refuses live-only and deferred source activation without the applicable source receipt", async () => {
  await writeMeasured();
  for (const source of [
    "openlibrary",
    "googlebooks",
    "url",
    "internetarchive",
    "semanticscholar",
  ] as const) {
    const result = await checkRelease({
      root,
      ...calibratedCode,
      expected: {
        ...calibratedCode.expected,
        configuration: {
          ...calibratedCode.expected.configuration,
          enabledSources: [source],
        },
      },
    });
    expect(result.releasable).toBe(false);
    expect(result.reasons).toContain(`source-qualification-missing:${source}`);
  }
});

const measurementDate = "2026-12-13";
const counts = { requests: 2, statusCodes: { "200": 2 } };
const liveMeasurement = {
  measuredOn: measurementDate,
  responsesStored: false,
};
const artifactHash = (bytes: string | Buffer) =>
  `sha256:${createHash("sha256").update(bytes).digest("hex")}`;

async function measuredSource(source: OptionalSource, replayMisses = 0) {
  await writeMeasured({
    parserOnly: true,
    enabledSources: [source],
    replayMisses,
    // ADR-0006 amendment of 19 December 2026: three parser runs with a
    // live-only Data source enabled.
    parserRuns: source === "googlebooks" || source === "openlibrary" ? 3 : 1,
    liveMeasurement:
      source === "googlebooks" || source === "openlibrary"
        ? { ...liveMeasurement, sources: { [source]: counts } }
        : undefined,
  });
  const expected = {
    configuration: {
      ...calibratedCode.expected.configuration,
      enabledSources: [source],
    },
    aiModel: null,
    aiConfiguration: null,
  };
  await writeFile(
    calibratedCode.loadReport!,
    JSON.stringify(
      passingReport({
        enabledSources: [source],
        reviewedConfiguration: { digest: calibratedCode.configurationDigest },
      }),
    ),
  );
  return {
    root,
    ...calibratedCode,
    expected,
    paidPlansActive: false,
    env: {
      ...calibratedCode.env,
      SOURCE_TASTER_OPENLIBRARY_CONTACT: "operator@source-taster.org",
    },
    now: Date.parse("2026-12-14T00:00:00Z"),
  };
}

async function liveReceipt(input: Awaited<ReturnType<typeof measuredSource>>) {
  const { code, configurationDigest, expected } = input;
  const rights = "CONTROLLED TEST ONLY: live use approval";
  const rightsRecord = artifactHash(rights);
  await writeFile(
    join(root, "qualification-artifacts", rightsRecord.slice(7)),
    rights,
  );
  const log = await readFile(
    join(
      root,
      "measurement-logs",
      "synthetic-rts-1",
      "synthetic-configuration.json",
    ),
  );
  return {
    format: "source-taster-source-qualification/1",
    source: expected.configuration.enabledSources[0],
    codeVersion: sha,
    configurationDigest,
    measuredConfigurationId: measuredConfigurationId(
      code,
      configurationDigest,
      expected.configuration,
      null,
      null,
    ),
    reviewedBy: "controlled-test-only",
    rightsRecord,
    serviceUse: "approved",
    expiresAt: "2099-01-01T00:00:00.000Z",
    live: {
      measuredOn: measurementDate,
      responsesStored: false,
      ...counts,
      measurementLog: artifactHash(log),
      cases: ["isbn", "bibliographic-search"].map((kind) => ({
        kind,
        expected: { identifier: "9780140328721", title: "Synthetic book" },
        verdict: "correct",
        matched: true,
      })),
    },
  };
}

async function writeLiveReceipt(receipt: unknown, source = "googlebooks") {
  await writeFile(
    join(root, "qualifications", "d".repeat(64), `${source}.json`),
    JSON.stringify(receipt),
  );
}

it.each(["googlebooks", "openlibrary"] as const)(
  "allows a Measured configuration with live-only %s and reviewed live evidence",
  async (source) => {
    const input = await measuredSource(source);
    await writeLiveReceipt(await liveReceipt(input), source);
    expect(await checkRelease(input)).toMatchObject({
      releasable: true,
      reasons: [],
    });
  },
);

it("refuses a live-only configuration measured with a single parser run", async () => {
  const input = await measuredSource("googlebooks");
  await writeLiveReceipt(await liveReceipt(input));
  await writeMeasured({
    parserOnly: true,
    enabledSources: ["googlebooks"],
    parserRuns: 1,
    liveMeasurement: {
      ...liveMeasurement,
      sources: { googlebooks: counts },
    },
  });
  expect((await checkRelease(input)).reasons).toContain("parser-runs:1-of-3");
});

it("refuses a live-only receipt without live evidence", async () => {
  const input = await measuredSource("googlebooks");
  const { live: _live, ...receipt } = await liveReceipt(input);
  await writeLiveReceipt(receipt);
  expect((await checkRelease(input)).reasons).toContain(
    "source-qualification-invalid:googlebooks",
  );
});

it("refuses recording claims even alongside valid live evidence", async () => {
  const input = await measuredSource("googlebooks");
  const receipt = await liveReceipt(input);
  await writeLiveReceipt({
    ...receipt,
    storage: "approved",
    replay: {
      recordings: `sha256:${"a".repeat(64)}`,
    },
  });
  expect((await checkRelease(input)).reasons).toContain(
    "source-qualification-invalid:googlebooks",
  );
});

it("requires the live counts, no-storage marker and reviewed cases to agree with the receipt format and log", async () => {
  const input = await measuredSource("googlebooks");
  const receipt = await liveReceipt(input);
  for (const change of [
    { measuredOn: "2026-12-12" },
    { requests: 3 },
    { statusCodes: { "404": 2 } },
    { responsesStored: true },
    { measurementLog: `sha256:${"0".repeat(64)}` },
    { cases: receipt.live.cases.slice(0, 1) },
  ]) {
    await writeLiveReceipt({
      ...receipt,
      live: { ...receipt.live, ...change },
    });
    expect((await checkRelease(input)).reasons).toContain(
      "source-qualification-invalid:googlebooks",
    );
  }
});

it("keeps doi.org, Crossref and OpenAlex on replay without a live source receipt", async () => {
  const input = await measuredSource("openalex");
  expect(await checkRelease(input)).toMatchObject({
    releasable: true,
    reasons: [],
  });
});

it("still refuses when the recorded OpenAlex route has a replay miss", async () => {
  const input = await measuredSource("openalex", 1);
  const result = await checkRelease(input);
  expect(result.releasable).toBe(false);
  expect(result.reasons).toContain("invalid-run:parser-1");
});

it("requires current provider approval beyond an adapter's EU and zero-retention declaration", async () => {
  await writeMeasured();
  await rm(
    join(root, "qualifications", "d".repeat(64), "provider-approval.json"),
    { force: true },
  );
  const result = await checkRelease({ root, ...calibratedCode });
  expect(result.releasable).toBe(false);
  expect(result.reasons).toContain("provider-approval-missing");
});

it("rejects self-reported source replay success without the actual approved recording and API-result artifacts", async () => {
  await writeMeasured();
  const directory = join(root, "qualifications", "d".repeat(64));
  for (const source of [
    "openlibrary",
    "googlebooks",
    "url",
    "internetarchive",
    "semanticscholar",
  ] as const) {
    await writeFile(
      join(directory, `${source}.json`),
      JSON.stringify({
        format: "source-taster-source-qualification/1",
        source,
        codeVersion: sha,
        configurationDigest: calibratedCode.configurationDigest,
        measuredConfigurationId: measuredConfigurationId(
          calibratedCode.code,
          calibratedCode.configurationDigest,
          {
            ...calibratedCode.expected.configuration,
            enabledSources: [source],
          },
          calibratedCode.expected.aiModel,
          calibratedCode.expected.aiConfiguration,
        ),
        reviewedBy: "controlled-test-only",
        rightsRecord: `sha256:${"1".repeat(64)}`,
        serviceUse: "approved",
        storage: "approved",
        expiresAt: "2099-01-01T00:00:00.000Z",
        replay: {
          provenance: "rights-cleared-private-recordings",
          recordings: `sha256:${"2".repeat(64)}`,
          report: `sha256:${"3".repeat(64)}`,
          adapterVersion: "controlled-test-only",
          cases: [
            "isbn",
            "bibliographic-search",
            "original-page",
            "availability",
            "capture",
            "batch",
            "search",
          ].map((kind) => ({
            kind,
            requests: 1,
            matched: 1,
            schemaErrors: 0,
            identityErrors: 0,
          })),
        },
      }),
    );
    const result = await checkRelease({
      root,
      ...calibratedCode,
      expected: {
        ...calibratedCode.expected,
        configuration: {
          ...calibratedCode.expected.configuration,
          enabledSources: [source],
        },
      },
    });
    expect(result.releasable).toBe(false);
    expect(result.reasons).toContain(`source-qualification-invalid:${source}`);
  }
});

it("refuses withdrawn, expired, mismatched and invented provider approval artifacts", async () => {
  await writeMeasured();
  const path = join(
    root,
    "qualifications",
    "d".repeat(64),
    "provider-approval.json",
  );
  const original = JSON.parse(await readFile(path, "utf8")) as Record<
    string,
    unknown
  >;
  for (const change of [
    { expiresAt: "2000-01-01T00:00:00.000Z" },
    { codeVersion: "b".repeat(40) },
    { configurationDigest: `sha256:${"a".repeat(64)}` },
    { contractRecord: `sha256:${"e".repeat(64)}` },
    { measuredConfigurationId: `sha256:${"0".repeat(64)}` },
    { processingAndStorage: "US" },
  ]) {
    await writeFile(path, JSON.stringify({ ...original, ...change }));
    expect((await checkRelease({ root, ...calibratedCode })).reasons).toContain(
      "provider-approval-invalid",
    );
  }
});

// SPDX-License-Identifier: AGPL-3.0-or-later
// #94 Quality gate end to end: the real web and worker processes measure a
// synthetic Reference test set generated into a temporary private location.
// Data sources answer only from replay entries; the AI extraction port is a
// fake at the edge. No dataset content, recording or provider call is used.
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { bedrockExtraction } from "../src/ai/bedrock.ts";
import {
  calibrate,
  measureConfiguration,
  type ExtractionPort,
} from "../scripts/quality/runner.ts";
import { verdictDigest } from "../src/quality/verdict-digest.ts";
import { withOrphanGuard } from "./support/orphan-guard.ts";
import { startDoiFixtures } from "./support/doi-fixtures.ts";

const port = Number(
  process.env.SOURCE_TASTER_TEST_SERVICE_PORT ??
    process.env.SOURCE_TASTER_TEST_QUALITY_PORT ??
    4202,
);
let root: string;
beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "st-94-gate-")));
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await chmod(join(root, "reference-test-set"), 0o755).catch(() => {});
  await rm(root, { recursive: true, force: true });
});

const correct = {
  id: "synthetic-correct",
  input:
    "Alpha, A. (2021). Synthetic witness of a correct citation. Journal of Synthetic Tests, 7, 11–12. https://doi.org/10.5555/st94-correct",
  fields: {
    type: "article-journal",
    author: [{ family: "Alpha", given: "A." }],
    issued: { literal: "2021" },
    title: "Synthetic witness of a correct citation",
    "container-title": "Journal of Synthetic Tests",
    volume: "7",
    page: "11–12",
    DOI: "10.5555/st94-correct",
  },
};
const invented = {
  id: "synthetic-invented",
  input:
    "Omega, O. (2022). An entirely invented work. Journal of Synthetic Tests, 8, 1–9. https://doi.org/10.5555/st94-invented",
  fields: {
    type: "article-journal",
    author: [{ family: "Omega", given: "O." }],
    issued: { literal: "2022" },
    title: "An entirely invented work",
    "container-title": "Journal of Synthetic Tests",
    volume: "8",
    page: "1–9",
    DOI: "10.5555/st94-invented",
  },
};
const json = (value: unknown) => JSON.stringify(value);
const fixtures = [
  {
    source: "doi.org",
    path: "/api/handles/10.5555%2Fst94-correct",
    status: 200,
    body: json({ responseCode: 1, handle: "10.5555/st94-correct" }),
    license: "synthetic",
  },
  {
    source: "crossref",
    path: "/works/10.5555%2Fst94-correct",
    status: 200,
    body: json({
      message: {
        DOI: "10.5555/st94-correct",
        type: "journal-article",
        title: ["Synthetic witness of a correct citation"],
        author: [{ family: "Alpha", given: "A." }],
        "container-title": ["Journal of Synthetic Tests"],
        published: { "date-parts": [[2021]] },
        volume: "7",
        page: "11-12",
      },
    }),
    license: "synthetic",
  },
  {
    source: "doi.org",
    path: "/api/handles/10.5555%2Fst94-invented",
    status: 404,
    body: json({ responseCode: 100, handle: "10.5555/st94-invented" }),
    license: "synthetic",
  },
  {
    source: "crossref",
    path: "/works/10.5555%2Fst94-invented",
    status: 404,
    body: "Resource not found.",
    license: "synthetic",
  },
];

const provenance = { reviewedBy: "synthetic", reviewedAt: "2026-10-31" };
async function writeReferenceTestSet(
  extraRecords: object[] = [],
  extraFixtures: object[] = [],
  kind: "reference-test-set" | "development-set" = "reference-test-set",
) {
  const directory = join(root, kind);
  await mkdir(directory, { recursive: true });
  await writeFile(
    join(directory, "manifest.json"),
    json({
      kind,
      version:
        kind === "reference-test-set" ? "synthetic-rts-1" : "synthetic-dev-1",
    }),
  );
  await writeFile(
    join(directory, "records.json"),
    json([
      {
        id: correct.id,
        input: correct.input,
        style: "apa",
        language: "en",
        sourceType: "article",
        class: "real-correct",
        acceptedIdentifiers: [{ type: "doi", value: "10.5555/ST94-CORRECT" }],
        expectedFields: correct.fields,
        provenance,
      },
      {
        id: invented.id,
        input: invented.input,
        style: "apa",
        language: "en",
        sourceType: "article",
        class: "invented",
        generator: { model: "synthetic-generator", provider: "synthetic" },
        provenance,
      },
      ...extraRecords,
    ]),
  );
  await writeFile(
    join(directory, "fixtures.json"),
    json({
      recordedAt: "2026-10-31",
      entries: [...fixtures, ...extraFixtures],
    }),
  );
}

interface LogFile {
  configuration: {
    fixtureState: string;
    codeVersion: { sha: string };
    verdictDigest: string;
  };
  runs: {
    path: string;
    run: number;
    valid: boolean;
    misses: unknown[];
    replayMisses: number;
    reruns: string[];
    invalidRecords: string[];
    targets: { target: string; hits: number; n: number }[];
    strata: unknown[];
    regressions: unknown[];
    structuredFields: Record<string, unknown[]>;
    structuring: {
      style: string;
      hits: number;
      n: number;
      met: boolean | null;
    }[];
  }[];
  decision: { releasable: boolean; reasons: string[] };
}
it("reports live-only request counts and stores no responses in the measurement log", async () => {
  await writeReferenceTestSet();
  const result = await measureConfiguration({
    root,
    configuration: { enabledSources: ["openlibrary"] },
    port,
  });
  const log = await readJson<{ liveMeasurement: { measuredOn: string } }>(
    result.logPath,
  );
  expect(log.liveMeasurement?.measuredOn).toMatch(/^\d{4}-\d{2}-\d{2}$/u);
  expect(log.liveMeasurement).toMatchObject({
    responsesStored: false,
    sources: { openlibrary: { requests: 0, statusCodes: {} } },
  });
  expect(result.measurementLog).toMatch(/^sha256:[a-f0-9]{64}$/u);
}, 120_000);

it("counts individual HTTP statuses without writing response content", async () => {
  const countsPath = join(root, "counts.json");
  execFileSync(
    process.execPath,
    [
      "--import",
      new URL("../scripts/quality/live-requests.ts", import.meta.url).href,
      "--input-type=module",
      "--eval",
      `
        import { createServer, get } from "node:http";
        import { once } from "node:events";
        const statuses = [503, 200];
        const server = createServer((request, response) => {
          response.writeHead(statuses.shift(), { "x-test": "private header" });
          response.end("private response");
        });
        server.listen(0, "127.0.0.1");
        await once(server, "listening");
        for (let i = 0; i < 2; i++) {
          const request = get(\`http://127.0.0.1:\${server.address().port}/private-path\`);
          const [response] = await once(request, "response");
          response.resume();
          await once(response, "end");
        }
        server.close();
      `,
    ],
    {
      env: {
        SOURCE_TASTER_QUALITY_LIVE_COUNTS: countsPath,
        SOURCE_TASTER_QUALITY_LIVE_ROUTES: "url",
      },
      timeout: 5000,
    },
  );
  expect(await readJson(countsPath)).toEqual({
    url: { requests: 2, statusCodes: { "200": 1, "503": 1 } },
  });
});

it("refuses an older Reference test set with recordings for a live-only route", async () => {
  await writeReferenceTestSet(
    [],
    [
      {
        source: "openlibrary",
        path: "/search.json",
        status: 200,
        body: "{}",
        license: "synthetic",
      },
    ],
  );
  await expect(
    measureConfiguration({
      root,
      configuration: { enabledSources: ["openlibrary"] },
      port,
    }),
  ).rejects.toThrow("live-only-recording:openlibrary");
});

// A book found only through its ISBN, answered by a local Google Books stand-in.
const book = {
  id: "synthetic-book",
  input:
    "Example, A., & Witness, B. (1988). Catalog routing witness. Fixture Press. ISBN 978-0-00-000001-9",
  style: "apa",
  language: "en",
  sourceType: "book",
  class: "real-correct",
  acceptedIdentifiers: [{ type: "isbn", value: "9780000000019" }],
  provenance,
};
async function googleBooksStandIn() {
  const books = await startDoiFixtures();
  books.respond("/books/v1/volumes", 200, {
    totalItems: 1,
    items: [
      {
        id: "book79",
        volumeInfo: {
          title: "Catalog routing witness",
          authors: ["A. Example", "B. Witness"],
          publishedDate: "1988",
          publisher: "Fixture Press",
          industryIdentifiers: [
            { type: "ISBN_13", identifier: "9780000000019" },
          ],
        },
      },
    ],
  });
  return books;
}
const liveOnlyGoogleBooks = () => {
  vi.stubEnv("SOURCE_TASTER_GOOGLEBOOKS_API_KEY", "synthetic-books-key");
  vi.stubEnv("SOURCE_TASTER_COMMERCE_ORIGIN", "");
};

it("runs the parser path three times with live-only Google Books, reached through a loopback commerce catalog", async () => {
  await writeReferenceTestSet([book]);
  liveOnlyGoogleBooks();
  const books = await googleBooksStandIn();
  try {
    const result = await measureConfiguration({
      root,
      configuration: { enabledSources: ["googlebooks"] },
      port,
      liveOrigins: { googlebooks: books.env.SOURCE_TASTER_CROSSREF_BASE_URL },
    });
    const log = await readJson<
      LogFile & {
        liveMeasurement: { sources: { googlebooks: { requests: number } } };
      }
    >(result.logPath);
    expect(log.runs.map((r) => `${r.path}-${r.run}`)).toEqual([
      "parser-1",
      "parser-2",
      "parser-3",
    ]);
    expect(books.requests.length).toBeGreaterThan(0);
    expect(books.requests[0]!.headers["x-goog-api-key"]).toBe(
      "synthetic-books-key",
    );
    expect(log.liveMeasurement.sources.googlebooks.requests).toBe(
      books.requests.length,
    );
    expect(JSON.stringify(log)).not.toContain("synthetic-books-key");
    expect(result.decision.reasons).not.toContainEqual(
      expect.stringMatching(/^parser-runs:/u),
    );
  } finally {
    await books.stop();
  }
}, 180_000);

it("refuses Google Books without an API key before any work", async () => {
  await writeReferenceTestSet([book]);
  vi.stubEnv("SOURCE_TASTER_GOOGLEBOOKS_API_KEY", "");
  await expect(
    measureConfiguration({
      root,
      configuration: { enabledSources: ["googlebooks"] },
      port,
    }),
  ).rejects.toThrow(/SOURCE_TASTER_GOOGLEBOOKS_API_KEY/);
  await expect(
    calibrate({
      root,
      grid: { axes: { overallScore: [85000000] } },
      configuration: { enabledSources: ["googlebooks"] },
      port,
    }),
  ).rejects.toThrow(/SOURCE_TASTER_GOOGLEBOOKS_API_KEY/);
  await expect(readdir(join(root, "measurement-logs"))).rejects.toThrow(
    /ENOENT/,
  );
});

interface CalibrationFile {
  grid: unknown;
  developmentSetVersion: string;
  codeVersion: { sha: string };
  verdictDigest: string;
  scoringRules: { version: string };
  results: {
    parameters: object;
    observedProfile: { overallScore: number };
    runs: { path: string }[];
  }[];
  selected: unknown;
}
const readJson = async <T>(path: string) =>
  JSON.parse(await readFile(path, "utf8")) as T;

/** Fake AI extraction at the edge: fixed fields per input, calls counted. */
function fakeExtraction() {
  const calls: string[] = [];
  const port: ExtractionPort = {
    model: "synthetic-model",
    extract: (input) => {
      calls.push(input);
      return Promise.resolve([
        input === correct.input ? correct.fields : invented.fields,
      ]);
    },
  };
  return { port, calls };
}

it("measures the parser path once and AI extraction three times, logs the configuration and refuses release while uncalibrated", async () => {
  await writeReferenceTestSet();
  const extraction = fakeExtraction();
  const result = await measureConfiguration({
    root,
    configuration: { enabledSources: [] },
    extraction: extraction.port,
    port,
  });

  expect(extraction.calls).toHaveLength(6);
  const logs = await readdir(join(root, "measurement-logs", "synthetic-rts-1"));
  expect(logs).toHaveLength(1);
  const log = await readJson<LogFile>(
    join(root, "measurement-logs", "synthetic-rts-1", logs[0]!),
  );
  expect(result.logPath).toBe(
    join(root, "measurement-logs", "synthetic-rts-1", logs[0]!),
  );
  expect(log.configuration).toMatchObject({
    aiModel: "synthetic-model",
    testSetVersion: "synthetic-rts-1",
    enabledSources: [],
    scoringRules: { calibration: "uncalibrated" },
  });
  expect(log.configuration.fixtureState).toMatch(/^sha256:/);
  expect(log.configuration.codeVersion.sha).toMatch(/^[0-9a-f]{40}$/);
  expect(log.configuration.verdictDigest).toBe(verdictDigest());
  expect(log.runs.map((r) => `${r.path}-${r.run}`)).toEqual([
    "parser-1",
    "ai-1",
    "ai-2",
    "ai-3",
  ]);
  for (const run of log.runs) {
    expect(run.valid).toBe(true);
    expect(run.misses).toEqual([]);
    expect(run.replayMisses).toBe(0);
    expect(
      Object.fromEntries(run.targets.map((t) => [t.target, [t.hits, t.n]])),
    ).toEqual({
      correctness: [1, 1],
      "false-alarms": [0, 1],
      detection: [1, 1],
      "invented-detection": [1, 1],
    });
  }
  // Informational per-stratum values; strata below 30 are too small.
  expect(log.runs[0]!.strata).toContainEqual(
    expect.objectContaining({
      dimension: "language",
      value: "en",
      target: "detection",
      status: "too-small",
    }),
  );
  expect(log.runs[0]!.regressions).toEqual([]);
  expect(log.runs[1]!.structuredFields[correct.id]).toEqual([correct.fields]);
  expect(log.runs[1]!.structuring).toContainEqual({
    style: "apa",
    hits: 1,
    n: 1,
    met: true,
  });
  expect(log.decision.releasable).toBe(false);
  expect(log.decision.reasons).toContain("uncalibrated");
  expect(result.decision).toEqual(log.decision);
  // Write-once (FA-UEB-31 hook): the same configuration is refused before
  // any work, and the preserved log stays untouched.
  await expect(
    measureConfiguration({
      root,
      configuration: { enabledSources: [] },
      extraction: extraction.port,
      port,
    }),
  ).rejects.toThrow(/already exists/);
  expect(extraction.calls).toHaveLength(6);
  expect(await readJson<LogFile>(result.logPath)).toEqual(log);
}, 120_000);

const withDoi = (id: string, doi: string) => ({
  id,
  input: `Beta, B. (2020). Synthetic reference ${id}. Journal of Synthetic Tests, 3, 5–6. https://doi.org/${doi}`,
  style: "apa",
  language: "en",
  sourceType: "article",
  class: "real-correct",
  acceptedIdentifiers: [{ type: "doi", value: doi }],
  provenance,
});

it("reruns a record whose Data source failed and marks the run invalid when the failure persists", async () => {
  await writeReferenceTestSet(
    [withDoi("synthetic-unavailable", "10.5555/st94-unavailable")],
    [
      {
        source: "doi.org",
        path: "/api/handles/10.5555%2Fst94-unavailable",
        status: 200,
        body: json({ responseCode: 1, handle: "10.5555/st94-unavailable" }),
        license: "synthetic",
      },
      {
        source: "crossref",
        path: "/works/10.5555%2Fst94-unavailable",
        status: 503,
        body: "",
        license: "synthetic",
      },
    ],
  );
  const result = await measureConfiguration({
    root,
    configuration: { enabledSources: [] },
    port,
  });
  const log = await readJson<LogFile>(result.logPath);
  expect(log.runs).toHaveLength(1);
  const run = log.runs[0]!;
  expect(run.misses).toEqual([]);
  expect(run.reruns).toEqual(["synthetic-unavailable"]);
  expect(run.invalidRecords).toEqual(["synthetic-unavailable"]);
  expect(run.valid).toBe(false);
  expect(result.decision.reasons).toContain("invalid-run:parser-1");
  // No record is excluded: the failed record stays in the denominator.
  expect(run.targets.find((t) => t.target === "false-alarms")!.n).toBe(2);
}, 120_000);

it("allows at most three attempts, and only after attempts that were invalid only", async () => {
  await writeReferenceTestSet(
    [withDoi("synthetic-unavailable", "10.5555/st94-unavailable")],
    [
      {
        source: "doi.org",
        path: "/api/handles/10.5555%2Fst94-unavailable",
        status: 200,
        body: json({ responseCode: 1, handle: "10.5555/st94-unavailable" }),
        license: "synthetic",
      },
      {
        source: "crossref",
        path: "/works/10.5555%2Fst94-unavailable",
        status: 503,
        body: "",
        license: "synthetic",
      },
    ],
  );
  const measure = () =>
    measureConfiguration({ root, configuration: { enabledSources: [] }, port });
  const first = await measure();
  const second = await measure();
  const third = await measure();
  expect(
    [first, second, third].map((r) => r.logPath.split("/").at(-1)),
  ).toEqual([
    `${first.configurationId}.json`,
    `${first.configurationId}.attempt-2.json`,
    `${first.configurationId}.attempt-3.json`,
  ]);
  const directory = join(root, "measurement-logs", "synthetic-rts-1");
  const preserved = await readdir(directory);
  await expect(measure()).rejects.toThrow(/three attempts/);
  // A target miss in a valid run is never retried away.
  const log = await readJson<LogFile>(first.logPath);
  const run = log.runs[0]!;
  run.valid = true;
  run.targets[0] = { ...run.targets[0]!, met: false } as never;
  await writeFile(first.logPath, json(log));
  await expect(measure()).rejects.toThrow(/missed a target/);
  expect(await readdir(directory)).toEqual(preserved);
}, 240_000);

it("marks a run invalid when a Data source request has no recorded response", async () => {
  await writeReferenceTestSet([
    withDoi("synthetic-unrecorded", "10.5555/st94-unrecorded"),
  ]);
  const result = await measureConfiguration({
    root,
    configuration: { enabledSources: [] },
    port,
  });
  const log = await readJson<LogFile>(result.logPath);
  const run = log.runs[0]!;
  expect(run.replayMisses).toBeGreaterThan(0);
  expect(run.misses[0]).toMatchObject({
    source: "doi.org",
    path: "/api/handles/10.5555%2Fst94-unrecorded",
  });
  expect(run.valid).toBe(false);
  expect(result.decision.reasons).toContain("invalid-run:parser-1");
}, 120_000);

it("calibrates on the Development set over the declared grid only, without reading the Reference test set", async () => {
  await writeReferenceTestSet([], [], "development-set");
  await mkdir(join(root, "reference-test-set"));
  await chmod(join(root, "reference-test-set"), 0o000);
  const extraction = fakeExtraction();
  const grid = { axes: { overallScore: [85000000, 90000000] } };
  const result = await calibrate({
    root,
    grid,
    extraction: extraction.port,
    port,
  });

  // AI extraction runs three times once; every grid point reuses it.
  expect(extraction.calls).toHaveLength(6);
  const record = await readJson<CalibrationFile>(result.recordPath);
  expect(
    result.recordPath.startsWith(join(root, "calibration", "synthetic-dev-1")),
  ).toBe(true);
  expect(record.grid).toEqual(grid);
  expect(record.developmentSetVersion).toBe("synthetic-dev-1");
  expect(record.codeVersion.sha).toMatch(/^[0-9a-f]{40}$/);
  expect(record.verdictDigest).toBe(verdictDigest());
  expect(record.scoringRules.version).toEqual(expect.any(String));
  expect(record.results.map((r) => r.parameters)).toEqual([
    { overallScore: 85000000 },
    { overallScore: 90000000 },
  ]);
  // Each point was measured by a service restarted with that point.
  expect(record.results.map((r) => r.observedProfile.overallScore)).toEqual([
    85000000, 90000000,
  ]);
  for (const point of record.results)
    expect(point.runs.map((r) => r.path)).toEqual(["parser", "ai", "ai", "ai"]);
  // Both points meet every target with equal margins: the first one wins.
  // Smallest margin: AI false alarms 0/1 against <= 1 %, i.e. 1/100.
  expect(record.selected).toEqual({
    index: 0,
    parameters: { overallScore: 85000000 },
    minimumMargin: { numerator: 1, denominator: 100 },
  });
  await expect(
    calibrate({ root, grid, extraction: extraction.port, port }),
  ).rejects.toThrow(/already exists/);
  expect(extraction.calls).toHaveLength(6);
}, 180_000);

it("calibrates with live-only Google Books queried live at every grid point and logs only counts", async () => {
  await writeReferenceTestSet([book], [], "development-set");
  liveOnlyGoogleBooks();
  const books = await googleBooksStandIn();
  try {
    const result = await calibrate({
      root,
      grid: { axes: { overallScore: [85000000, 90000000] } },
      configuration: { enabledSources: ["googlebooks"] },
      port,
      liveOrigins: { googlebooks: books.env.SOURCE_TASTER_CROSSREF_BASE_URL },
    });
    const record = await readJson<
      CalibrationFile & {
        liveMeasurement: {
          responsesStored: boolean;
          sources: { googlebooks: { requests: number } };
        };
      }
    >(result.recordPath);
    // One verification pass per grid point, each reaching Google Books.
    for (const point of record.results)
      expect(point.runs.map((r) => r.path)).toEqual(["parser"]);
    // Both points reach the stand-in; counts survive each point's restart.
    expect(books.requests.length).toBeGreaterThanOrEqual(2);
    expect(record.liveMeasurement).toMatchObject({
      responsesStored: false,
      sources: { googlebooks: { requests: books.requests.length } },
    });
    expect(JSON.stringify(record)).not.toContain("synthetic-books-key");
  } finally {
    await books.stop();
  }
}, 180_000);

it("refuses an undeclared grid parameter before any service starts", async () => {
  await writeReferenceTestSet([], [], "development-set");
  await expect(
    calibrate({ root, grid: { axes: { yearWeight: [1] } }, port }),
  ).rejects.toThrow(/yearWeight is not a free ADR-0025 parameter/);
  await expect(readdir(join(root, "calibration"))).rejects.toThrow(/ENOENT/);
});

it("preserves three invalid AI runs when live extraction repeatedly fails for a record", async () => {
  await writeReferenceTestSet();
  const extraction: ExtractionPort = {
    model: "synthetic-failure",
    extract: () => Promise.reject(new Error("synthetic provider failure")),
  };
  const result = await measureConfiguration({
    root,
    configuration: { enabledSources: [] },
    extraction,
    port,
  });
  const log = await readJson<LogFile>(result.logPath);
  expect(log.runs.filter((r) => r.path === "ai")).toHaveLength(3);
  for (const run of log.runs.filter((r) => r.path === "ai")) {
    expect(run.valid).toBe(false);
    expect(run.invalidRecords).toEqual([correct.id, invented.id]);
    expect(run.targets.find((t) => t.target === "correctness")).toMatchObject({
      hits: 0,
      n: 1,
    });
  }
  expect(result.decision.releasable).toBe(false);
}, 120_000);

async function cli(args: string[]) {
  const child = spawn(
    process.execPath,
    [
      "scripts/quality-gate.ts",
      ...args,
      "--root",
      root,
      "--port",
      String(port),
    ],
    {
      cwd: fileURLToPath(new URL("..", import.meta.url)),
      env: withOrphanGuard({
        PATH: process.env.PATH,
        DATABASE_ADMIN_URL: process.env.DATABASE_ADMIN_URL,
        DATABASE_TEST_URL: process.env.DATABASE_TEST_URL,
      }),
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (chunk: Buffer) => {
    stdout += chunk.toString();
  });
  child.stderr.on("data", (chunk: Buffer) => {
    stderr += chunk.toString();
  });
  const status = await new Promise<number | null>((resolve, reject) => {
    child.on("error", reject);
    child.on("exit", resolve);
  });
  return { status, stdout, stderr };
}

it("reports Development lookalikes and both safety counters without printing Reference details", async () => {
  const lookalike = {
    ...withDoi("lookalike-private", "10.5555/st94-correct"),
    input: correct.input,
    class: "invented",
  };
  const falseAlarm = {
    ...withDoi("false-alarm-private", "10.5555/st94-invented"),
    input: invented.input,
  };
  const falsified = {
    ...lookalike,
    id: "falsified-private",
    class: "falsified",
  };
  await writeReferenceTestSet(
    [lookalike, falseAlarm, falsified],
    [],
    "development-set",
  );
  await mkdir(join(root, "reference-test-set"));
  const configuration = join(root, "configuration.json");
  await writeFile(configuration, json({ enabledSources: [] }));

  const { status, stdout, stderr } = await cli([
    "diagnose",
    "--configuration",
    configuration,
  ]);
  expect(status, stderr).toBe(0);
  const summary = JSON.parse(stdout) as { bySourceAndPattern: unknown[] };
  expect(summary).toMatchObject({
    counts: {
      invented: { total: 2, notFound: 0, red: 1 },
      realCorrect: { total: 2, falseAlarms: 1 },
      falsified: { total: 1, correct: 1 },
    },
  });
  expect(summary.bySourceAndPattern).toEqual(
    expect.arrayContaining([
      {
        class: "invented",
        verdict: "correct",
        source: "crossref",
        pattern: "title-year-author-match",
        count: 1,
      },
      {
        class: "real-correct",
        verdict: "doi-conflict",
        source: "doi.org",
        pattern: "doi-nonexistent",
        count: 1,
      },
      {
        class: "falsified",
        verdict: "correct",
        source: "crossref",
        pattern: "title-year-author-match",
        count: 1,
      },
    ]),
  );
  expect(summary).toMatchObject({ replayMisses: 0 });
  const details = (await readdir(root)).filter((file) =>
    file.startsWith("lookalike-diagnostics-"),
  );
  expect(details).toHaveLength(1);
  const detail = await readFile(join(root, details[0]!), "utf8");
  const privateReport = JSON.parse(detail) as { references: unknown[] };
  expect(privateReport.references).toContainEqual({
    id: lookalike.id,
    class: "invented",
    verdict: "correct",
    patterns: [{ source: "crossref", pattern: "title-year-author-match" }],
  });
  expect(stdout + stderr).not.toMatch(
    /private|st94-|Synthetic witness|lookalike-diagnostics-/,
  );
  expect(detail).not.toMatch(/st94-|Synthetic witness/);
}, 120_000);

it("reports missing metadata, a recorded outage and an exhausted search cap as distinct Development patterns", async () => {
  const missingYear = {
    ...withDoi("missing-year", "10.5555/unused"),
    input:
      "Alpha, A. (n.d.). Synthetic witness without year. Journal of Synthetic Tests, 7, 11–12.",
    class: "invented",
  };
  const missingCreator = {
    ...withDoi("missing-creator", "10.5555/unused"),
    input:
      "Alpha, A. (2021). Synthetic witness without creator. Journal of Synthetic Tests, 7, 11–12.",
    class: "invented",
  };
  const crossrefSearch = (
    params: Record<string, string>,
    items: object[] = [],
    status = 200,
  ) => ({
    source: "crossref",
    path: `/works?${new URLSearchParams({ ...params, rows: "5" })}`,
    status,
    body: json({ message: { items } }),
    license: "synthetic",
  });
  await writeReferenceTestSet(
    [missingYear, missingCreator],
    [
      crossrefSearch({
        "query.bibliographic": "Synthetic witness without year A. Alpha n.d.",
      }),
      crossrefSearch(
        { "query.title": "Synthetic witness without year" },
        [],
        503,
      ),
      crossrefSearch({ "query.author": "A. Alpha" }),
      crossrefSearch(
        {
          "query.bibliographic":
            "Synthetic witness without creator A. Alpha 2021",
        },
        [
          {
            DOI: "10.5555/st484-no-creator",
            type: "journal-article",
            title: ["Synthetic witness without creator"],
            published: { "date-parts": [[2021]] },
          },
        ],
      ),
      crossrefSearch({ "query.title": "Synthetic witness without creator" }),
      crossrefSearch({
        "query.author": "A. Alpha",
        filter: "from-pub-date:2021-01-01,until-pub-date:2021-12-31",
      }),
    ],
    "development-set",
  );
  const records = join(root, "development-set", "records.json");
  await writeFile(
    records,
    json(
      (await readJson<{ id: string }[]>(records)).filter((record) =>
        record.id.startsWith("missing-"),
      ),
    ),
  );
  const configuration = join(root, "configuration.json");
  await writeFile(
    configuration,
    json({
      enabledSources: ["openalex"],
      searchSettings: { openalexDailySearchCap: 0 },
    }),
  );
  const { status, stdout, stderr } = await cli([
    "diagnose",
    "--configuration",
    configuration,
  ]);
  expect(status, stderr).toBe(78);
  const summary = JSON.parse(stdout) as { bySourceAndPattern: unknown[] };
  expect(summary).toMatchObject({
    replayMisses: 0,
    invalidRecords: 2,
  });
  expect(summary.bySourceAndPattern).toEqual(
    expect.arrayContaining([
      {
        class: "invented",
        verdict: "not-verifiable",
        source: null,
        pattern: "missing-year-for-negative-coverage",
        count: 1,
      },
      {
        class: "invented",
        verdict: "not-verifiable",
        source: "crossref",
        pattern: "missing-creator",
        count: 1,
      },
      {
        class: "invented",
        verdict: "not-verifiable",
        source: "crossref",
        pattern: "source-unavailable",
        count: 1,
      },
      {
        class: "invented",
        verdict: "not-verifiable",
        source: "openalex",
        pattern: "cap-reached",
        count: 2,
      },
    ]),
  );
}, 120_000);

it("never lets the OpenAlex daily search cap bind on replayed OpenAlex, so a whole set is measured with OpenAlex", async () => {
  const witness = (id: string, title: string) => ({
    ...withDoi(id, "10.5555/unused"),
    input: `Gamma, G. (2019). ${title}. Journal of Synthetic Tests, 4, 1–2.`,
    class: "invented",
  });
  const titles = {
    "cap-one": "Synthetic cap witness one",
    "cap-two": "Synthetic cap witness two",
  };
  const empty = (
    source: "crossref" | "openalex",
    params: Record<string, string>,
  ) =>
    source === "crossref"
      ? {
          source,
          path: `/works?${new URLSearchParams({ ...params, rows: "5" })}`,
          status: 200,
          body: json({ message: { items: [] } }),
          license: "synthetic",
        }
      : {
          source,
          path: `/works?${new URLSearchParams({ ...params, per_page: "5" })}`,
          status: 200,
          body: json({ results: [] }),
          license: "synthetic",
        };
  // Every search either Source sends for both records, each answered empty.
  const fixtures = Object.values(titles).flatMap((title) => [
    empty("crossref", { "query.bibliographic": `${title} G. Gamma 2019` }),
    empty("crossref", { "query.title": title }),
    empty("crossref", {
      "query.author": "G. Gamma",
      filter: "from-pub-date:2019-01-01,until-pub-date:2019-12-31",
    }),
    empty("openalex", {
      filter: `title.search:${title},raw_author_name.search:G Gamma,publication_year:2019`,
    }),
    empty("openalex", { filter: `title.search:${title}` }),
    empty("openalex", {
      filter: "raw_author_name.search:G Gamma,publication_year:2019",
    }),
  ]);
  await writeReferenceTestSet(
    Object.entries(titles).map(([id, title]) => witness(id, title)),
    fixtures,
    "development-set",
  );
  const records = join(root, "development-set", "records.json");
  await writeFile(
    records,
    json(
      (await readJson<{ id: string }[]>(records)).filter((record) =>
        record.id.startsWith("cap-"),
      ),
    ),
  );
  const configuration = join(root, "configuration.json");
  // Six OpenAlex searches in one Check against a cap of one.
  await writeFile(
    configuration,
    json({
      enabledSources: ["openalex"],
      searchSettings: { openalexDailySearchCap: 1 },
    }),
  );
  const { stdout, stderr } = await cli([
    "diagnose",
    "--configuration",
    configuration,
  ]);
  const summary = JSON.parse(stdout) as {
    counts: { invented: { total: number; notFound: number } };
    replayMisses: number;
    invalidRecords: number;
    bySourceAndPattern: unknown[];
  };
  // Both records end in Not found: OpenAlex answered every search.
  expect(summary, stderr).toMatchObject({
    counts: { invented: { total: 2, notFound: 2 } },
    replayMisses: 0,
    invalidRecords: 0,
    bySourceAndPattern: [],
  });
}, 120_000);

it("exits 78 from the measurement CLI when the measured configuration is non-releasable, preserving its log", async () => {
  await writeReferenceTestSet();
  const configuration = join(root, "configuration.json");
  await writeFile(configuration, json({ enabledSources: [] }));
  const { status, stdout, stderr } = await cli([
    "measure",
    "--configuration",
    configuration,
  ]);
  expect(status, stderr).toBe(78);
  const result = JSON.parse(stdout.slice(stdout.indexOf('{\n  "logPath"'))) as {
    logPath: string;
    decision: { releasable: boolean };
  };
  expect(result.decision.releasable).toBe(false);
  expect(await readJson<LogFile>(result.logPath)).toMatchObject({
    decision: result.decision,
  });
}, 120_000);

it("exits 78 from the calibration CLI when no grid point qualifies and preserves the private record", async () => {
  await writeReferenceTestSet([], [], "development-set");
  const file = join(root, "development-set", "records.json");
  const records = await readJson<{ class: string }[]>(file);
  await writeFile(file, json(records.filter((r) => r.class === "invented")));
  const grid = join(root, "grid.json");
  await writeFile(grid, json({ axes: { overallScore: [85000000] } }));
  const { status, stdout, stderr } = await cli(["calibrate", "--grid", grid]);
  expect(status, stderr).toBe(78);
  const result = JSON.parse(
    stdout.slice(stdout.indexOf('{\n  "recordPath"')),
  ) as { recordPath: string; selected: unknown };
  expect(result.selected).toBeNull();
  expect(await readJson<CalibrationFile>(result.recordPath)).toMatchObject({
    developmentSetVersion: "synthetic-dev-1",
    selected: null,
  });
}, 120_000);

const syntheticBedrockConfiguration = {
  mode: "synthetic",
  providerPath: "amazon-bedrock-eu",
  modelId: "eu.anthropic.synthetic-20261031-v1:0",
  region: "eu-central-1",
  promptVersion: "bedrock-exact-spans/1",
  schemaVersion: "exact-spans/1",
  sampling: { temperature: 0, maxTokens: 8192 },
  determinism: "synthetic protocol witness only",
  chunkSize: 4096,
  processingAndStorageCountries: ["DE", "FR"],
  zeroRetention: true,
  qualificationRecord: "synthetic-not-provider-evidence",
} as const;

it("submits the parsed Reference text and author truncation on the parser and grounded AI paths", async () => {
  const originalText = correct.input.replace("Alpha, A.", "Alpha, A. et al.");
  await writeReferenceTestSet([
    {
      id: "synthetic-truncated",
      input: `  ${originalText}  `,
      style: "apa",
      language: "en",
      sourceType: "article",
      class: "real-correct",
      acceptedIdentifiers: [{ type: "doi", value: correct.fields.DOI }],
      expectedFields: correct.fields,
      provenance,
    },
  ]);
  const noInference = () => Promise.reject(new Error("unexpected inference"));
  const extraction: ExtractionPort = {
    model: "synthetic-model",
    configuration: {
      ...syntheticBedrockConfiguration,
      processingAndStorageCountries: [
        ...syntheticBedrockConfiguration.processingAndStorageCountries,
      ],
    },
    monthlyBudgeted: true,
    extract: noInference,
    extractSpans: noInference,
  };
  using fetchRequests = vi.spyOn(globalThis, "fetch");
  await measureConfiguration({
    root,
    configuration: { enabledSources: [] },
    extraction,
    port,
  });

  const checks = fetchRequests.mock.calls.flatMap(([url, init]) =>
    typeof url === "string" &&
    url.endsWith("/v1/checks") &&
    init?.method === "POST" &&
    typeof init.body === "string"
      ? [JSON.parse(init.body) as { references: { originalText: string }[] }]
      : [],
  );
  expect(checks).toHaveLength(4);
  for (const { references } of checks) {
    expect(
      references.find(
        (reference) => reference.originalText.trim() === originalText,
      ),
    ).toEqual({
      originalText,
      fields: correct.fields,
      authorsTruncated: true,
    });
  }
});

it("measures the grounded Bedrock adapter projection and never promotes a synthetic provider witness", async () => {
  await writeReferenceTestSet();
  const requests: { url: string; body: Record<string, unknown> }[] = [];
  const extraction = bedrockExtraction({
    configuration: {
      ...syntheticBedrockConfiguration,
      processingAndStorageCountries: ["DE", "FR"],
    },
    bearerToken: () => Promise.resolve("synthetic-token"),
    fetch: (url, options) => {
      if (typeof url !== "string") throw new Error("synthetic-url-required");
      if (url.endsWith("/data-retention"))
        return Promise.resolve(Response.json({ mode: "none" }));
      if (typeof options?.body !== "string")
        throw new Error("synthetic-body-required");
      const body = JSON.parse(options.body) as {
        messages: { content: { text: string }[] }[];
      };
      requests.push({ url, body });
      const input = body.messages[0]!.content[0]!.text;
      const doi =
        input === correct.input
          ? "10.5555/st94-correct"
          : "10.5555/st94-invented";
      const output = {
        references: [
          {
            originalText: input,
            start: 0,
            end: input.length,
            cslType: "",
            fields: [
              {
                path: "DOI",
                value: doi,
                start: input.indexOf(doi),
                end: input.indexOf(doi) + doi.length,
              },
              {
                path: "title",
                value: "Fabricated AI title",
                start: -1,
                end: -1,
              },
            ],
          },
        ],
      };
      return Promise.resolve(
        Response.json({
          stop_reason: "end_turn",
          content: [{ type: "text", text: JSON.stringify(output) }],
        }),
      );
    },
  });
  const result = await measureConfiguration({
    root,
    configuration: { enabledSources: [] },
    extraction,
    port,
  });
  const log = await readJson<LogFile>(result.logPath);
  expect(requests).toHaveLength(6);
  expect(requests[0]?.url).toBe(
    "https://bedrock-runtime.eu-central-1.amazonaws.com/model/eu.anthropic.synthetic-20261031-v1%3A0/invoke",
  );
  expect(requests[0]?.body).toMatchObject({
    max_tokens: 8192,
    temperature: 0,
    output_config: {
      format: {
        schema: {
          properties: {
            references: {
              items: {
                properties: {
                  fields: {
                    items: {
                      properties: {
                        path: { type: "string" },
                        value: { type: "string" },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
  });
  for (const run of log.runs.filter((run) => run.path === "ai")) {
    expect(run.structuredFields["synthetic-correct"]).toEqual([
      { DOI: "10.5555/st94-correct" },
    ]);
    expect(run.structuredFields["synthetic-invented"]).toEqual([
      { DOI: "10.5555/st94-invented" },
    ]);
  }
  expect(log.decision.releasable).toBe(false);
});

it("refuses every AI measurement input before inference when Bedrock retention is not none", async () => {
  await writeReferenceTestSet();
  let inferenceRequests = 0;
  const extraction = bedrockExtraction({
    configuration: {
      ...syntheticBedrockConfiguration,
      processingAndStorageCountries: ["DE", "FR"],
    },
    bearerToken: () => Promise.resolve("synthetic-token"),
    fetch: (url) => {
      if (typeof url !== "string") throw new Error("synthetic-url-required");
      if (url.endsWith("/invoke")) inferenceRequests++;
      return Promise.resolve(Response.json({ mode: "default" }));
    },
  });
  const result = await measureConfiguration({
    root,
    configuration: { enabledSources: [] },
    extraction,
    port,
  });
  const log = await readJson<LogFile>(result.logPath);
  expect(inferenceRequests).toBe(0);
  expect(
    log.runs.filter((run) => run.path === "ai").map((run) => run.valid),
  ).toEqual([false, false, false]);
  expect(log.decision.releasable).toBe(false);
});

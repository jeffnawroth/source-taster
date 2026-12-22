// SPDX-License-Identifier: AGPL-3.0-or-later
// #515: hosted mode takes its routes, comparison parameters and search settings
// from a qualification record and refuses to start on anything else.
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { serviceEnvironment } from "../scripts/quality/runner.ts";
import { loadConfig } from "../src/config.ts";
import { resolveConfiguration } from "../src/quality/configuration.ts";
import { imageTree, syntheticRecord } from "../test/support/image-tree.ts";

const image = imageTree();
const directory = mkdtempSync(join(tmpdir(), "st515-hosted-"));
after(() => {
  image.remove();
  rmSync(directory, { recursive: true, force: true });
});
const auth = join(directory, "auth.json");
const own = generateKeyPairSync("ed25519");
const peer = generateKeyPairSync("ed25519");
writeFileSync(
  auth,
  JSON.stringify({
    serviceOrigin: "https://service.example.invalid",
    serviceIssuer: "https://service.example.invalid",
    verificationAudience: "https://api.example.invalid",
    assertionIssuer: "https://api.example.invalid",
    internalKey: {
      kid: "verification",
      pem: own.privateKey.export({ format: "pem", type: "pkcs8" }).toString(),
    },
    serviceInternalJwks: {
      keys: [
        {
          ...peer.publicKey.export({ format: "jwk" }),
          kid: "service",
          alg: "EdDSA",
          use: "sig",
        },
      ],
    },
  }),
  { mode: 0o600 },
);
const process = { DATABASE_URL: "postgres://user:pass@127.0.0.1:1/db" };
const hosted = {
  ...process,
  NODE_ENV: "production",
  SOURCE_TASTER_MODE: "hosted",
  SOURCE_TASTER_AUTH_CONFIG: auth,
  SOURCE_TASTER_PAID_PLANS_ACTIVE: "false",
  SOURCE_TASTER_OPENLIBRARY_CONTACT: "operator@source-taster.test",
  SOURCE_TASTER_USER_AGENT_CONTACT: "operator@source-taster.test",
  SOURCE_TASTER_GOOGLEBOOKS_API_KEY: "synthetic-books-key",
};
const launch = {
  enabledSources: ["openalex", "openlibrary", "googlebooks"] as const,
};
const launchRecord = () =>
  syntheticRecord({ enabledSources: [...launch.enabledSources] });

/** Everything the verification of a Reference reads from the configuration. */
const effective = (config: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries(JSON.parse(JSON.stringify(config)) as object).filter(
      ([name]) =>
        !["mode", "hosted", "commerceOrigin", "qualification"].includes(name),
    ),
  );

for (const [name, file] of [
  ["neither sources nor settings", { enabledSources: [] }],
  ["the launch sources and default settings", launch],
  [
    "explicit search settings and calibrated comparison parameters",
    {
      ...launch,
      searchSettings: {
        workerConcurrency: 40,
        openalexDailySearchCap: 700,
        sources: { crossref: { intervalMs: 150 } },
      },
      calibrationRecord: "calibration.json",
    },
  ],
] as const)
  void test(`the hosted runtime and the Quality gate derive the same effective configuration from ${name}`, async () => {
    const path = join(directory, "configuration.json");
    writeFileSync(path, JSON.stringify(file));
    if ("calibrationRecord" in file)
      writeFileSync(
        join(directory, file.calibrationRecord),
        JSON.stringify({
          format: "source-taster-calibration/1",
          aiModel: null,
          aiConfiguration: null,
          enabledSources: [...file.enabledSources].sort(),
          searchSettings: file.searchSettings,
          selected: { parameters: { overallScore: 86000000 } },
        }),
      );
    const configuration = await resolveConfiguration(path, null);
    const operator = {
      SOURCE_TASTER_OPENLIBRARY_CONTACT:
        hosted.SOURCE_TASTER_OPENLIBRARY_CONTACT,
      SOURCE_TASTER_USER_AGENT_CONTACT: hosted.SOURCE_TASTER_USER_AGENT_CONTACT,
      SOURCE_TASTER_GOOGLEBOOKS_API_KEY:
        hosted.SOURCE_TASTER_GOOGLEBOOKS_API_KEY,
    };
    const measured = loadConfig({
      ...process,
      ...operator,
      SOURCE_TASTER_MODE: "standalone",
      ...serviceEnvironment(configuration, {}),
    });
    const { config, refused } = image.loadConfig({
      ...hosted,
      ...image.record(syntheticRecord(configuration)),
    });
    assert.equal(refused, undefined);
    assert.deepEqual(effective(config!), effective({ ...measured }));
  });

void test("a hosted production process starts with the launch sources of its record and HSTS", () => {
  const { config } = image.loadConfig({
    ...hosted,
    SOURCE_TASTER_HSTS: "enabled",
    ...image.record(launchRecord()),
  });
  assert.partialDeepStrictEqual(config, {
    mode: "hosted",
    hsts: true,
    doiPreview: true,
    bibliographicPreview: true,
    openalexEnabled: true,
    openlibraryEnabled: true,
    googlebooksEnabled: true,
    europepmcEnabled: false,
    arxivEnabled: false,
    urlEnabled: false,
    internetarchiveEnabled: false,
    semanticscholarEnabled: false,
  });
  assert.equal(config!.launchProfile, undefined);
});

void test("settings that repeat the record are accepted", () => {
  const { refused } = image.loadConfig({
    ...hosted,
    SOURCE_TASTER_OPENALEX_ENABLED: "true",
    SOURCE_TASTER_ARXIV_ENABLED: "false",
    ...image.record(launchRecord()),
  });
  assert.equal(refused, undefined);
});

for (const [name, change, reason] of [
  [
    "no record",
    { SOURCE_TASTER_QUALIFICATION_RECORD: undefined },
    /required together/,
  ],
  [
    "no pinned digest",
    { SOURCE_TASTER_QUALIFICATION_SHA256: undefined },
    /required together/,
  ],
  [
    "a missing file",
    { SOURCE_TASTER_QUALIFICATION_RECORD: "/nonexistent/record.json" },
    /cannot be read/,
  ],
  [
    "another pinned digest",
    { SOURCE_TASTER_QUALIFICATION_SHA256: "0".repeat(64) },
    /pinned digest/,
  ],
  [
    "a route the record leaves off",
    { SOURCE_TASTER_EUROPEPMC_ENABLED: "true" },
    /EUROPEPMC_ENABLED differs/,
  ],
  [
    "a route the record turns on",
    { SOURCE_TASTER_OPENALEX_ENABLED: "false" },
    /OPENALEX_ENABLED differs/,
  ],
  [
    "other search settings",
    { SOURCE_TASTER_SEARCH_SETTINGS: '{"workerConcurrency":7}' },
    /SEARCH_SETTINGS differs/,
  ],
  [
    "other comparison parameters",
    { SOURCE_TASTER_COMPARISON_PARAMETERS: '{"lead":1}' },
    /COMPARISON_PARAMETERS differs/,
  ],
  [
    "a scheduling delay that was not measured",
    { SOURCE_TASTER_PLACEHOLDER_DELAY_MS: "500" },
    /PLACEHOLDER_DELAY_MS differs/,
  ],
  [
    "a development preview setting",
    { SOURCE_TASTER_DOI_PREVIEW: "uncalibrated" },
    /DOI_PREVIEW differs/,
  ],
  [
    "a path to private evidence",
    { SOURCE_TASTER_QUALITY_ROOT: "/private" },
    /QUALITY_ROOT differs/,
  ],
  [
    "an AI route",
    { SOURCE_TASTER_AI_EXTRACTION: "adapter.ts" },
    /ai-extraction has no rights record/,
  ],
  [
    "paid Plans",
    { SOURCE_TASTER_PAID_PLANS_ACTIVE: "true" },
    /Google Books is allowed only/,
  ],
  [
    "a placeholder Open Library contact",
    { SOURCE_TASTER_OPENLIBRARY_CONTACT: "contact@example.invalid" },
    /real contact/,
  ],
  [
    "a placeholder User-Agent contact",
    { SOURCE_TASTER_USER_AGENT_CONTACT: "contact@example.invalid" },
    /real contact/,
  ],
  [
    "Google Books and no key",
    { SOURCE_TASTER_GOOGLEBOOKS_API_KEY: " " },
    /needs SOURCE_TASTER_GOOGLEBOOKS_API_KEY/,
  ],
  [
    "a fixture endpoint in production",
    { SOURCE_TASTER_CROSSREF_BASE_URL: "http://127.0.0.1:1" },
    /loopback-only/,
  ],
] as const)
  void test(`hosted startup is refused with ${name}`, () => {
    const { refused } = image.loadConfig({
      ...hosted,
      ...image.record(launchRecord()),
      ...change,
    });
    assert.match(refused ?? "started", /^ConfigError: /);
    assert.match(refused!, reason);
  });

const other = `sha256:${"0".repeat(64)}`;
for (const [name, alter, reason] of [
  [
    "is ineligible",
    (r) => {
      r.summary.eligible = false;
      r.summary.reasons = ["uncalibrated"];
    },
    /not eligible/,
  ],
  [
    "belongs to another commit",
    (r) => {
      r.summary.codeVersion = "d".repeat(40);
    },
    /another commit/,
  ],
  [
    "belongs to another verdict digest",
    (r) => {
      r.verdictDigest = other;
    },
    /another verdict digest/,
  ],
  [
    "names another configuration file",
    (r) => {
      r.summary.configurationDigest = other;
    },
    /match its identity/,
  ],
  [
    "runs other sources than it was measured with",
    (r) => {
      r.configuration.enabledSources = ["openalex"];
    },
    /match its identity/,
  ],
  [
    "was written under other scoring rules",
    (r) => {
      r.summary.rulesVersion = "comparison-1";
    },
    /match its identity/,
  ],
  [
    "names an AI model",
    (r) => {
      r.summary.model = "model";
    },
    /AI model/,
  ],
  [
    "has another format",
    (r) => {
      r.format = "source-taster-qualification/2";
    },
    /not a qualification record/,
  ],
  [
    "carries anything else",
    (r) => {
      Object.assign(r, { records: [] });
    },
    /not a qualification record/,
  ],
] as [string, (record: ReturnType<typeof launchRecord>) => void, RegExp][])
  void test(`hosted startup is refused when the record ${name}`, () => {
    const record = launchRecord();
    alter(record);
    const { refused } = image.loadConfig({
      ...hosted,
      ...image.record(record),
    });
    assert.match(refused ?? "started", /^ConfigError: /);
    assert.match(refused!, reason);
  });

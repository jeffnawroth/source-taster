// SPDX-License-Identifier: AGPL-3.0-or-later
// Process configuration. Both processes refuse to start unless the deployment
// mode is chosen explicitly: standalone mode grants every permission, so it
// must never be the result of a missing setting.

import {
  defaultExtractionLimits,
  type ExtractionLimits,
} from "./documents/extraction.ts";
import { loadHostedSettings, type HostedSettings } from "./authority/crypto.ts";
import {
  createDevelopmentProfile,
  defaultSearchSettings,
  ownCheckPermitWaitMs,
  referenceDeadlineMs,
  selfContendedSources,
  type ComparisonProfile,
  type SearchSettings,
} from "@source-taster/core";
import { z } from "zod";
import { previewProfile } from "./quality/public-preview.ts";
import { effectiveSettings } from "./quality/effective-configuration.ts";
import {
  loadQualification,
  type QualificationRecord,
} from "./quality/qualification-record.ts";
import {
  contactPlaceholder,
  contactValid,
  enabledRoutes,
  paidPlansFromEnvironment,
  freeLaunchRouteNames,
  paidPlansRefused,
  routesWithoutRights,
} from "../ops/route-rights.mjs";
import { openalexOrigin } from "./sources/openalex.ts";
import { isAbsolute, resolve } from "node:path";
import {
  assertPreviewAllowed,
  type WebsiteMode,
} from "@source-taster/website/metadata";

export interface Config {
  /** ADR-0030 runtime opt-in; absence retains all Measured activation guards. */
  launchProfile?: typeof previewProfile;
  /** The validated record of the hosted Measured configuration (#515). */
  qualification?: QualificationRecord;
  documentImage?: string;
  /** Absolute path of the seccomp profile every extraction task runs under. */
  documentSeccomp?: string;
  /** Absolute path of the Unix socket on which web accepts proxied connections
   * (#473). Each must open with a PROXY v2 header; the TCP port then listens on
   * loopback only. */
  proxySocket?: string;
  documentLimits: ExtractionLimits;
  website?: { mode: WebsiteMode; directory: string };
  mode: "standalone" | "hosted";
  /** SOURCE_TASTER_HSTS=enabled: only behind the hosted HTTPS edge (#264). */
  hsts: boolean;
  hosted?: HostedSettings;
  referenceLimit: number;
  databaseUrl: string;
  port: number;
  /** Interval of SSE comment frames that keep idle connections open. */
  sseHeartbeatMs: number;
  doiPreview: boolean;
  bibliographicPreview?: boolean;
  /** Tests of the Data source edge only: search by parsed fields. */
  fieldSearch?: boolean;
  urlEnabled?: boolean;
  internetarchiveEnabled?: boolean;
  webFixtureBase?: string;
  openalexEnabled?: boolean;
  openalexBase?: string;
  openalexApiKey?: string;
  europepmcEnabled?: boolean;
  europepmcBase?: string;
  semanticscholarEnabled?: boolean;
  semanticscholarBase?: string;
  arxivEnabled?: boolean;
  arxivBase?: string;
  /** Operator contact in the User-Agent to Crossref and the routes that ask for it (#299, #481). */
  userAgentContact?: string;
  openlibraryEnabled?: boolean;
  openlibraryBase?: string;
  openlibraryContact?: string;
  googlebooksEnabled?: boolean;
  googlebooksBase?: string;
  googlebooksApiKey?: string;
  commerceOrigin?: string;
  /** Operator-changeable search operating settings (spec #70, ADR-0007). */
  searchSettings: SearchSettings;
  comparisonProfile: ComparisonProfile;
  resolverBase: string;
  crossrefBase: string;
  /**
   * Development/test scheduling delay before every Reference run; never a
   * source timeout. Off unless set: a service must not slow its own Checks.
   */
  placeholderDelayMs: number;
  contentRetentionMs: number;
  clientLeaseMs: number;
  workerClaimMs: number;
}

export class ConfigError extends Error {
  override name = "ConfigError";
}

export function loadConfig(
  environment: NodeJS.ProcessEnv = process.env,
): Config {
  let env = environment;
  const publicPreview = env.SOURCE_TASTER_LAUNCH_PROFILE === previewProfile;
  const mode = env.SOURCE_TASTER_MODE;
  if (!mode) {
    throw new ConfigError(
      'SOURCE_TASTER_MODE is not set. Set it to "standalone" to run with one local Owner.',
    );
  }
  let hosted: HostedSettings | undefined;
  let qualification: QualificationRecord | undefined;
  if (mode === "hosted") {
    try {
      hosted = loadHostedSettings(env.SOURCE_TASTER_AUTH_CONFIG);
    } catch {
      throw new ConfigError(
        "Hosted mode needs a valid SOURCE_TASTER_AUTH_CONFIG with distinct internal signing and service public keys.",
      );
    }
    if (!publicPreview) {
      try {
        qualification = loadQualification(env) ?? undefined;
      } catch (error) {
        throw new ConfigError(
          `The qualification record cannot be used: ${(error as Error).message} (#515).`,
        );
      }
      if (!qualification)
        throw new ConfigError(
          "Hosted activation requires an eligible exact Measured configuration (#94). Uncalibrated or absent measurements cannot serve users.",
        );
      // From here on the measured settings are read like deployed ones, so
      // every following check judges what will run.
      env = { ...env, ...effectiveSettings(qualification.configuration) };
    }
  }
  if (mode !== "standalone" && mode !== "hosted") {
    throw new ConfigError(
      `SOURCE_TASTER_MODE="${mode}" is unknown. Use "standalone".`,
    );
  }
  if (env.SOURCE_TASTER_LAUNCH_PROFILE !== undefined && !publicPreview)
    throw new ConfigError(
      "SOURCE_TASTER_LAUNCH_PROFILE must be public-preview or unset.",
    );
  if (publicPreview) {
    // The profile never selects a Measured configuration; a registry or quality
    // extraction module set next to it would be read as active but be ignored.
    for (const name of [
      "SOURCE_TASTER_MEASURED_CONFIGURATIONS",
      "SOURCE_TASTER_QUALITY_EXTRACTION",
    ])
      if (env[name] !== undefined)
        throw new ConfigError(
          `Public preview runs without a Measured configuration: unset ${name} (ADR-0030).`,
        );
  }
  if (mode === "hosted") {
    // ADR-0030 as amended by #480: a hosted route needs a rights record, and
    // Google Books and the Internet Archive need paid Plans to be explicitly
    // inactive (#140). Standalone installations run under their own Operator's
    // terms.
    const routes = enabledRoutes(env);
    const [paidRoute] = paidPlansRefused(routes, paidPlansFromEnvironment(env));
    if (paidRoute)
      throw new ConfigError(
        `${freeLaunchRouteNames[paidRoute]} is allowed only while no paid Plan is active: set SOURCE_TASTER_PAID_PLANS_ACTIVE=false (ADR-0030).`,
      );
    const [route] = routesWithoutRights(routes);
    if (route)
      throw new ConfigError(
        `Route ${route} has no rights record and cannot be enabled (ADR-0030).`,
      );
  }
  if (
    env.SOURCE_TASTER_PAID_PLANS_ACTIVE !== undefined &&
    !["true", "false"].includes(env.SOURCE_TASTER_PAID_PLANS_ACTIVE)
  )
    throw new ConfigError(
      "SOURCE_TASTER_PAID_PLANS_ACTIVE must be true or false.",
    );
  const databaseUrl = env.DATABASE_URL;
  if (!databaseUrl) throw new ConfigError("DATABASE_URL is not set.");
  const websiteMode = env.SOURCE_TASTER_WEBSITE_MODE;
  let website: Config["website"];
  if (websiteMode) {
    if (websiteMode !== "preview" && websiteMode !== "publication")
      throw new ConfigError("Choose website preview or publication explicitly");
    try {
      assertPreviewAllowed(websiteMode, env.NODE_ENV);
    } catch (error) {
      throw new ConfigError((error as Error).message);
    }
    website = {
      mode: websiteMode,
      directory: resolve(
        env.SOURCE_TASTER_WEBSITE_DIRECTORY ??
          `../website/${websiteMode === "preview" ? "dist-preview" : "dist"}`,
      ),
    };
  }
  const doiPreview = env.SOURCE_TASTER_DOI_PREVIEW === "uncalibrated";
  if (env.SOURCE_TASTER_DOI_PREVIEW && !doiPreview)
    throw new ConfigError(
      "Only the uncalibrated DOI development preview exists.",
    );
  if (doiPreview && env.NODE_ENV === "production" && mode !== "hosted")
    throw new ConfigError(
      "Uncalibrated DOI rules cannot be released or activated. #94 qualification is required.",
    );
  const bibliographicPreview =
    env.SOURCE_TASTER_BIBLIOGRAPHIC_PREVIEW === "uncalibrated";
  if (env.SOURCE_TASTER_BIBLIOGRAPHIC_PREVIEW && !bibliographicPreview)
    throw new ConfigError(
      "Only the uncalibrated bibliographic development preview exists.",
    );
  if (
    bibliographicPreview &&
    (!doiPreview || (env.NODE_ENV === "production" && mode !== "hosted"))
  )
    throw new ConfigError(
      "Bibliographic search requires the uncalibrated development profile.",
    );
  const fieldSearch = env.SOURCE_TASTER_TEST_FIELD_SEARCH === "true";
  if (
    fieldSearch &&
    (!bibliographicPreview ||
      mode === "hosted" ||
      env.NODE_ENV === "production")
  )
    throw new ConfigError(
      "The field search exists only for tests of the Data source edge.",
    );
  for (const [name, label] of [
    ["URL", "URL reachability"],
    ["INTERNETARCHIVE", "Internet Archive"],
    ["OPENALEX", "OpenAlex"],
    ["EUROPEPMC", "Europe PMC"],
    ["SEMANTICSCHOLAR", "Semantic Scholar"],
    ["ARXIV", "arXiv"],
    ["OPENLIBRARY", "Open Library"],
    ["GOOGLEBOOKS", "Google Books"],
  ] as const) {
    const value = env[`SOURCE_TASTER_${name}_ENABLED`];
    if (value && !["true", "false"].includes(value))
      throw new ConfigError(`${label} enablement must be true or false.`);
  }
  const hstsSetting = env.SOURCE_TASTER_HSTS ?? "disabled";
  if (hstsSetting !== "enabled" && hstsSetting !== "disabled")
    throw new ConfigError(
      'SOURCE_TASTER_HSTS must be "enabled" or "disabled".',
    );
  const hsts = hstsSetting === "enabled";
  // Only a hosted deployment has an HTTPS edge. Local DOI and website
  // previews still run without TLS and must never install an HSTS policy.
  if (
    hsts &&
    ((doiPreview && mode !== "hosted") || website?.mode === "preview")
  )
    throw new ConfigError(
      "HSTS belongs to the hosted HTTPS edge, not to a loopback preview.",
    );
  let searchSettings: SearchSettings;
  try {
    searchSettings = parseSearchSettings(env.SOURCE_TASTER_SEARCH_SETTINGS);
  } catch (error) {
    throw new ConfigError(
      error instanceof SelfContentionError
        ? error.message
        : "Invalid ADR-0007 search operating settings.",
    );
  }
  if (env.SOURCE_TASTER_SEARCH_SETTINGS && !bibliographicPreview)
    throw new ConfigError(
      "Search operating settings require the bibliographic development preview.",
    );
  // The catalog rates are search operating settings; a separate rate variable
  // would be a second, silently ignored mechanism.
  for (const name of ["OPENLIBRARY", "GOOGLEBOOKS"])
    if (env[`SOURCE_TASTER_${name}_REQUESTS_PER_SECOND`] !== undefined)
      throw new ConfigError(
        `SOURCE_TASTER_${name}_REQUESTS_PER_SECOND is replaced by intervalMs in SOURCE_TASTER_SEARCH_SETTINGS.`,
      );
  let comparisonProfile: ComparisonProfile;
  try {
    comparisonProfile = createDevelopmentProfile(
      env.SOURCE_TASTER_COMPARISON_PARAMETERS
        ? (JSON.parse(env.SOURCE_TASTER_COMPARISON_PARAMETERS) as unknown)
        : {},
    );
  } catch {
    throw new ConfigError(
      "Invalid ADR-0025 development comparison parameters.",
    );
  }
  function endpoint(name: string, fallback: string) {
    const value = env[name] ?? fallback;
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      throw new ConfigError("Data source base is not a valid origin.");
    }
    if (
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      url.pathname !== "/"
    )
      throw new ConfigError(
        "Data source base must be an origin without credentials.",
      );
    if (
      value !== fallback &&
      (!doiPreview ||
        env.NODE_ENV === "production" ||
        !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname))
    )
      throw new ConfigError(
        "Fixture endpoint overrides are loopback-only in the development preview.",
      );
    return url.origin;
  }
  let documentLimits: ExtractionLimits;
  try {
    documentLimits = z
      .strictObject({
        inputBytes: z.number().int().positive(),
        pages: z.number().int().positive(),
        expandedBytes: z.number().int().positive(),
        timeoutMs: z.number().int().positive(),
        cpuSeconds: z.number().int().positive(),
        outputBytes: z.number().int().positive(),
        memoryBytes: z
          .number()
          .int()
          .min(32 * 1024 * 1024),
        concurrency: z.number().int().positive(),
      })
      .parse({
        ...defaultExtractionLimits,
        ...JSON.parse(env.SOURCE_TASTER_DOCUMENT_LIMITS ?? "{}"),
      });
  } catch {
    throw new ConfigError("Invalid document extraction resource limits.");
  }
  if (
    env.SOURCE_TASTER_DOCUMENT_IMAGE &&
    !/^sha256:[a-f0-9]{64}$/.test(env.SOURCE_TASTER_DOCUMENT_IMAGE)
  )
    throw new ConfigError(
      "Document extraction requires an immutable local image ID.",
    );
  if (
    env.SOURCE_TASTER_DOCUMENT_SECCOMP !== undefined &&
    !isAbsolute(env.SOURCE_TASTER_DOCUMENT_SECCOMP)
  )
    throw new ConfigError(
      "Document extraction seccomp profile must be an absolute path.",
    );
  if (
    env.SOURCE_TASTER_PROXY_SOCKET !== undefined &&
    !isAbsolute(env.SOURCE_TASTER_PROXY_SOCKET)
  )
    throw new ConfigError("Proxied ingress socket must be an absolute path.");

  let webFixtureBase: string | undefined;
  if (env.SOURCE_TASTER_WEB_FIXTURE_BASE_URL) {
    webFixtureBase = endpoint(
      "SOURCE_TASTER_WEB_FIXTURE_BASE_URL",
      "https://fixture.invalid",
    );
    const fixture = new URL(webFixtureBase);
    if (
      !bibliographicPreview ||
      env.NODE_ENV === "production" ||
      !["http:", "https:"].includes(fixture.protocol) ||
      !["127.0.0.1", "localhost", "[::1]"].includes(fixture.hostname)
    )
      throw new ConfigError(
        "Web fixture replacement is loopback-only in the bibliographic development preview.",
      );
  }
  // The placeholder stands for the contact the Owner has not chosen (#486):
  // no contact is sent, and a public release refuses it.
  const contact = env.SOURCE_TASTER_USER_AGENT_CONTACT?.trim() || undefined;
  if (contact && contact !== contactPlaceholder && !contactValid(contact))
    throw new ConfigError(
      "SOURCE_TASTER_USER_AGENT_CONTACT must be a contact email address.",
    );
  const openlibraryContact = env.SOURCE_TASTER_OPENLIBRARY_CONTACT?.trim();
  if (
    openlibraryContact &&
    openlibraryContact !== contactPlaceholder &&
    !contactValid(openlibraryContact)
  )
    throw new ConfigError(
      "SOURCE_TASTER_OPENLIBRARY_CONTACT must be a contact email.",
    );
  let commerceOrigin = hosted && new URL(hosted.serviceOrigin).origin;
  if (mode === "standalone" && env.SOURCE_TASTER_COMMERCE_ORIGIN) {
    const origin = z
      .url()
      .transform((value) => new URL(value))
      .safeParse(env.SOURCE_TASTER_COMMERCE_ORIGIN);
    if (
      !origin.success ||
      ![origin.data.origin, origin.data.origin + "/"].includes(
        env.SOURCE_TASTER_COMMERCE_ORIGIN,
      ) ||
      (origin.data.protocol !== "https:" &&
        !(
          env.NODE_ENV !== "production" &&
          origin.data.protocol === "http:" &&
          ["localhost", "127.0.0.1", "[::1]"].includes(origin.data.hostname)
        ))
    )
      throw new ConfigError(
        "Commerce requires a trusted HTTPS origin (loopback only in development).",
      );
    commerceOrigin = origin.data.origin;
  }
  return {
    launchProfile: publicPreview ? previewProfile : undefined,
    qualification,
    userAgentContact: contact === contactPlaceholder ? undefined : contact,
    hosted,
    commerceOrigin,
    documentImage: env.SOURCE_TASTER_DOCUMENT_IMAGE,
    documentSeccomp: env.SOURCE_TASTER_DOCUMENT_SECCOMP,
    proxySocket: env.SOURCE_TASTER_PROXY_SOCKET,
    documentLimits,
    mode,
    hsts,
    urlEnabled:
      bibliographicPreview && env.SOURCE_TASTER_URL_ENABLED === "true",
    internetarchiveEnabled:
      bibliographicPreview &&
      env.SOURCE_TASTER_INTERNETARCHIVE_ENABLED === "true",
    webFixtureBase,
    doiPreview,
    bibliographicPreview,
    fieldSearch,
    openalexEnabled:
      bibliographicPreview && env.SOURCE_TASTER_OPENALEX_ENABLED === "true",
    openalexBase: endpoint("SOURCE_TASTER_OPENALEX_BASE_URL", openalexOrigin),
    openalexApiKey: env.SOURCE_TASTER_OPENALEX_API_KEY?.trim() || undefined,
    europepmcEnabled:
      bibliographicPreview && env.SOURCE_TASTER_EUROPEPMC_ENABLED === "true",
    europepmcBase: endpoint(
      "SOURCE_TASTER_EUROPEPMC_BASE_URL",
      "https://www.ebi.ac.uk",
    ),
    semanticscholarEnabled:
      bibliographicPreview &&
      env.SOURCE_TASTER_SEMANTICSCHOLAR_ENABLED === "true",
    semanticscholarBase: endpoint(
      "SOURCE_TASTER_SEMANTICSCHOLAR_BASE_URL",
      "https://api.semanticscholar.org",
    ),
    arxivEnabled:
      bibliographicPreview && env.SOURCE_TASTER_ARXIV_ENABLED === "true",
    arxivBase: endpoint(
      "SOURCE_TASTER_ARXIV_BASE_URL",
      "https://export.arxiv.org",
    ),
    openlibraryEnabled:
      bibliographicPreview && env.SOURCE_TASTER_OPENLIBRARY_ENABLED === "true",
    openlibraryContact: openlibraryContact || contactPlaceholder,
    openlibraryBase: endpoint(
      "SOURCE_TASTER_OPENLIBRARY_BASE_URL",
      "https://openlibrary.org",
    ),
    googlebooksEnabled:
      bibliographicPreview && env.SOURCE_TASTER_GOOGLEBOOKS_ENABLED === "true",
    googlebooksApiKey:
      env.SOURCE_TASTER_GOOGLEBOOKS_API_KEY?.trim() || undefined,
    googlebooksBase: endpoint(
      "SOURCE_TASTER_GOOGLEBOOKS_BASE_URL",
      "https://www.googleapis.com",
    ),
    searchSettings,
    comparisonProfile,
    resolverBase: endpoint(
      "SOURCE_TASTER_DOI_RESOLVER_BASE_URL",
      "https://doi.org",
    ),
    crossrefBase: endpoint(
      "SOURCE_TASTER_CROSSREF_BASE_URL",
      "https://api.crossref.org",
    ),
    website,
    referenceLimit: integer(env, "SOURCE_TASTER_REFERENCE_LIMIT", 1000, 1),
    databaseUrl,
    port: integer(
      env,
      "SOURCE_TASTER_PORT",
      env.NODE_ENV === "production" ? integer(env, "PORT", 3100) : 3100,
    ),
    sseHeartbeatMs: integer(env, "SOURCE_TASTER_SSE_HEARTBEAT_MS", 25_000),
    placeholderDelayMs: integer(env, "SOURCE_TASTER_PLACEHOLDER_DELAY_MS", 0),
    contentRetentionMs: integer(
      env,
      "SOURCE_TASTER_CONTENT_RETENTION_MS",
      86_400_000,
      1000,
    ),
    clientLeaseMs: integer(env, "SOURCE_TASTER_CLIENT_LEASE_MS", 75_000, 1000),
    workerClaimMs: integer(
      env,
      "SOURCE_TASTER_WORKER_CLAIM_MS",
      // A claim is not renewed, so it must outlast one Reference's deadline.
      referenceDeadlineMs + 15_000,
      referenceDeadlineMs + 1000,
    ),
  };
}

// A request and a permit wait both stay within the Reference deadline.
const sourceSettings = z.strictObject({
  requestTimeoutMs: z
    .number()
    .int()
    .min(100)
    .max(referenceDeadlineMs)
    .optional(),
  intervalMs: z.number().int().min(0).max(60000).optional(),
  searchIntervalMs: z.number().int().min(0).max(60000).optional(),
  concurrency: z.number().int().min(1).max(100).optional(),
  maxWaitMs: z.number().int().min(0).max(referenceDeadlineMs).optional(),
});
// Identifier batching only exists for the sources that batch (ADR-0007);
// providers' terms set floors on some sources' rate settings.
const extendedSourceSettings = {
  // #524: only Crossref separates its searches from its identifier lookups.
  crossref: sourceSettings.extend({
    searchTimeoutMs: z
      .number()
      .int()
      .min(100)
      .max(referenceDeadlineMs)
      .optional(),
    searchConcurrency: z.number().int().min(1).max(99).optional(),
    rateLimitRetries: z.number().int().min(0).max(4).optional(),
  }),
  semanticscholar: sourceSettings.extend({
    // API bound: 500 identifiers; ADR-0007: collect for at most 200 ms.
    batchSize: z.number().int().min(1).max(500).optional(),
    batchWindowMs: z.number().int().min(0).max(200).optional(),
  }),
  arxiv: sourceSettings.extend({
    // #481 arXiv API terms: one request every 3 s, on a single connection.
    intervalMs: z.number().int().min(3000).max(60000).optional(),
    concurrency: z.number().int().min(1).max(1).optional(),
    // API bound: at most 2000 results per request.
    batchSize: z.number().int().min(1).max(2000).optional(),
    batchWindowMs: z.number().int().min(0).max(3000).optional(),
  }),
  // #481 Europe PMC terms (ADR-0007 cap): at most 10 requests per second.
  europepmc: sourceSettings.extend({
    intervalMs: z.number().int().min(100).max(60000).optional(),
  }),
} as Record<string, typeof sourceSettings>;
const searchSettingsPatch = z.strictObject({
  // ADR-0007 bounds: at most one retry, after a Retry-After of at most 2 s.
  maxRetries: z.number().int().min(0).max(1).optional(),
  retryAfterMaxMs: z.number().int().min(0).max(2000).optional(),
  activeReferencesPerCheck: z.number().int().min(1).max(1000).optional(),
  workerConcurrency: z.number().int().min(1).max(1000).optional(),
  openalexDailySearchCap: z.number().int().min(0).max(1000).optional(),
  sources: z
    .strictObject(
      Object.fromEntries(
        Object.keys(defaultSearchSettings.sources).map((name) => [
          name,
          (extendedSourceSettings[name] ?? sourceSettings).optional(),
        ]),
      ),
    )
    .optional(),
});
/** ADR-0029: settings under which one Check can exhaust its own permit wait. */
export class SelfContentionError extends Error {
  override name = "SelfContentionError";
}
/** Partial JSON overrides merged over the default search settings. */
export function parseSearchSettings(raw: string | undefined): SearchSettings {
  const patch = searchSettingsPatch.parse(raw ? JSON.parse(raw) : {});
  const { sources = {}, ...rest } = patch;
  const merged = Object.fromEntries(
    Object.entries(defaultSearchSettings.sources).map(([name, values]) => [
      name,
      {
        ...values,
        ...Object.fromEntries(
          Object.entries(sources[name] ?? {}).filter(
            ([, v]) => v !== undefined,
          ),
        ),
      },
    ]),
  ) as SearchSettings["sources"];
  const settings: SearchSettings = {
    ...defaultSearchSettings,
    ...Object.fromEntries(
      Object.entries(rest).filter(([, v]) => v !== undefined),
    ),
    sources: merged,
  };
  const { concurrency, searchConcurrency } = settings.sources.crossref;
  if (
    searchConcurrency !== undefined &&
    (concurrency === undefined || searchConcurrency >= concurrency)
  )
    throw new Error(
      `crossref searchConcurrency ${searchConcurrency} leaves no connection for DOI lookups; concurrency must be larger.`,
    );
  // ADR-0029: one Check's own References must never exhaust a permit wait.
  const contended = selfContendedSources(settings);
  if (contended.length)
    throw new SelfContentionError(
      `activeReferencesPerCheck ${settings.activeReferencesPerCheck} lets one Check exhaust its own permit wait (ADR-0029): ${contended
        .map(
          (name) =>
            `${name} needs ${ownCheckPermitWaitMs(settings, settings.sources[name])} ms, maxWaitMs is ${settings.sources[name].maxWaitMs} ms`,
        )
        .join("; ")}.`,
    );
  return settings;
}

function integer(
  env: NodeJS.ProcessEnv,
  name: string,
  fallback: number,
  minimum = 0,
): number {
  const raw = env[name];
  if (raw === undefined || raw === "") return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < minimum) {
    throw new ConfigError(
      `${name} must be an integer of at least ${minimum}, got "${raw}".`,
    );
  }
  return value;
}

/** Runs an entrypoint, turning configuration errors into a clean non-zero exit. */
export async function runMain(
  main: (config: Config) => void | Promise<void>,
): Promise<void> {
  let config: Config;
  try {
    config = loadConfig();
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    console.error(`Configuration error: ${error.message}`);
    process.exit(78); // EX_CONFIG
  }
  await main(config);
}

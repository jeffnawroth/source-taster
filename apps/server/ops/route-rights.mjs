// SPDX-License-Identifier: AGPL-3.0-or-later
// Rights records for the optional Data sources and the AI route (ADR-0030 as
// amended by #480). The one list that the release guard
// (`apps/server/ops/deployment.mjs`, `apps/server/src/quality/preview-release.ts`,
// `apps/server/src/quality/release.ts`) and the runtime (`apps/server/src/config.ts`)
// read. It imports nothing, so the deployment guard can load it on every path.
//
// A route may be enabled only while it has a rights record. A route gains one
// through its own issue, by a reviewed change to this file, never through an
// environment setting or a file named by one. Crossref and doi.org are not
// optional routes and are not listed here.

/**
 * @typedef {object} RightsRecord
 * @property {string} terms     Link to the terms, licence or contract.
 * @property {string} read      Date (YYYY-MM-DD) the terms were read.
 * @property {string} scope     What the record permits this service to do.
 * @property {string} attribution  What the terms require us to credit.
 * @property {string} rateLimit What the terms or provider documentation limit.
 * @property {string} recordingPermission  Whether recordings for the Quality gate (ADR-0006) are permitted.
 * @property {true} [userAgentContact]  Requests must carry the Operator's contact in the User-Agent.
 * @property {RightsStatus} status  What the guards read. The prose above is for humans.
 */

/**
 * The reviewed state of a record. Only `"confirmed"` counts; anything else,
 * including a missing field, fails closed.
 * @typedef {object} RightsStatus
 * @property {"confirmed" | "unconfirmed"} use        The scope is confirmed for public use.
 * @property {"confirmed" | "unconfirmed"} recording  Private recordings for the Quality gate are permitted.
 */

/**
 * Every optional route, the issue through which it joins, and its rights
 * record, or `null` while it has none.
 * @type {readonly {route: string, kind: "source" | "ai", provider?: string, issue: number, rights: RightsRecord | null}[]}
 */
export const routeRights = Object.freeze([
  {
    route: "europepmc",
    kind: "source",
    issue: 481,
    rights: {
      terms: "https://www.ebi.ac.uk/about/terms-of-use/",
      read: "2026-12-12",
      scope:
        "Metadata lookups for the article route of a free service, within the EMBL-EBI terms of use.",
      attribution: "Name Europe PMC as the Data source of its evidence.",
      rateLimit:
        "At most 10 requests per second (ADR-0007 cap); no bulk harvesting.",
      userAgentContact: true,
      recordingPermission:
        "Unconfirmed: #481 records whether private recordings for the Quality gate are permitted before a Measured configuration uses them.",
      status: { use: "confirmed", recording: "unconfirmed" },
    },
  },
  {
    route: "arxiv",
    kind: "source",
    issue: 481,
    rights: {
      terms: "https://info.arxiv.org/help/api/tou.html",
      read: "2026-12-12",
      scope:
        "Identifier lookups on the article route (ADR-0007) of a free service; arXiv metadata is CC0.",
      attribution:
        "Credit arXiv as the Data source; never imply endorsement by arXiv.",
      rateLimit: "One request every 3 seconds, on a single connection.",
      userAgentContact: true,
      recordingPermission:
        "Metadata is CC0; #481 confirms recordings for the Quality gate before a Measured configuration uses them.",
      status: { use: "confirmed", recording: "unconfirmed" },
    },
  },
  // Deferred by an explicit change request (ADR-0030, #480). Trigger: a
  // written AI2 answer that permits the use (#136).
  { route: "semanticscholar", kind: "source", issue: 136, rights: null },
  {
    route: "openlibrary",
    kind: "source",
    issue: 483,
    rights: {
      terms: "https://openlibrary.org/developers/api",
      read: "2026-12-12",
      scope:
        "Low-volume ISBN and bibliographic lookups for the free service. Unconfirmed: the Owner files the provider's email answer on #138 before public use.",
      attribution:
        "Name Open Library as the Data source. Provider-specific requirements await the #138 email answer.",
      rateLimit:
        "At most 3 identified requests per second, with application name and contact email. No bulk or high-traffic use.",
      recordingPermission:
        "Unconfirmed: the Open Library email answer filed on #138 must cover private recordings for the Quality gate (ADR-0006).",
      status: { use: "unconfirmed", recording: "unconfirmed" },
    },
  },
  {
    route: "googlebooks",
    kind: "source",
    issue: 483,
    rights: {
      terms: "https://developers.google.com/books/terms",
      read: "2026-12-12",
      scope:
        "ISBN and bibliographic lookups only while no paid Plans or Check packs are offered. Response caching is bounded by the response cache headers.",
      attribution:
        "Display the Powered by Google graphic alongside results and link each result to its Google Books page: https://developers.google.com/books/branding",
      rateLimit:
        "ADR-0007 cap of 1 request per second and the Books API key quota, whichever is stricter.",
      recordingPermission:
        "Unconfirmed: the cache header does not grant durable private replay. The Owner asks Google via #486 and files the answer on #138.",
      status: { use: "confirmed", recording: "unconfirmed" },
    },
  },
  { route: "url", kind: "source", issue: 140, rights: null },
  { route: "internetarchive", kind: "source", issue: 140, rights: null },
  { route: "openalex", kind: "source", issue: 390, rights: null },
  // IONOS AI Model Hub is unconfirmed until the contract and provider
  // answers are recorded through #159 and #486.
  {
    route: "ai-extraction",
    kind: "ai",
    provider: "IONOS AI Model Hub",
    issue: 482,
    rights: null,
  },
]);

/** Environment settings that switch the AI route on (activation, release check). */
export const aiEnvironment = Object.freeze([
  "SOURCE_TASTER_AI_EXTRACTION",
  "SOURCE_TASTER_QUALITY_EXTRACTION",
]);

const text = (value) => typeof value === "string" && value.trim() !== "";

const statusValues = ["confirmed", "unconfirmed"];

/** True only for a complete record: every field filled, a status, an https link and a real date. */
export function completeRights(rights) {
  if (!rights || typeof rights !== "object") return false;
  if (
    !statusValues.includes(rights.status?.use) ||
    !statusValues.includes(rights.status?.recording)
  )
    return false;
  const fields = [
    "terms",
    "read",
    "scope",
    "attribution",
    "rateLimit",
    "recordingPermission",
  ];
  if (!fields.every((field) => text(rights[field]))) return false;
  let link;
  try {
    link = new URL(rights.terms);
  } catch {
    return false;
  }
  return (
    link.protocol === "https:" &&
    /^\d{4}-\d{2}-\d{2}$/.test(rights.read) &&
    Number.isFinite(Date.parse(`${rights.read}T00:00:00Z`))
  );
}

/** The environment variable that enables a source route. */
export const sourceSetting = (route) =>
  `SOURCE_TASTER_${route.toUpperCase()}_ENABLED`;

/**
 * Routes this environment enables. A source is enabled by `true`; the AI
 * route by any AI setting, even an empty one.
 */
export function enabledRoutes(environment) {
  return routeRights
    .filter(({ route, kind }) =>
      kind === "source"
        ? environment[sourceSetting(route)] === "true"
        : aiEnvironment.some((name) => environment[name] !== undefined),
    )
    .map(({ route }) => route);
}

/**
 * The listed routes among `routes` that lack a complete rights record.
 * Names that are not optional routes (crossref, doi) are ignored.
 */
export function routesWithoutRights(routes) {
  return routeRights
    .filter(
      ({ route, rights }) => routes.includes(route) && !completeRights(rights),
    )
    .map(({ route }) => route);
}

/**
 * Google Books' terms forbid charging for the application without Google's
 * written permission. It is allowed only while paid Plans are explicitly
 * inactive; anything but an explicit `false` counts as active.
 */
export const googleBooksRefused = (routes, paidPlansActive) =>
  routes.includes("googlebooks") && paidPlansActive !== false;

/** Reads the runtime paid Plans signal: only the literal "false" means inactive. */
export const paidPlansFromEnvironment = (environment) =>
  environment.SOURCE_TASTER_PAID_PLANS_ACTIVE !== "false";

// The SHA-bound paid Plans status governs preflight. A runtime that enables
// Google Books must also receive the explicit inactive status at startup.
export const googleBooksDeploymentRefused = (
  routes,
  paidPlansActive,
  environment,
) =>
  googleBooksRefused(routes, paidPlansActive) ||
  googleBooksRefused(routes, paidPlansFromEnvironment(environment));

// The Operator's contact in the User-Agent (#481, #483, #486), shared by
// Open Library (SOURCE_TASTER_OPENLIBRARY_CONTACT) and the routes whose
// record sets `userAgentContact` (SOURCE_TASTER_USER_AGENT_CONTACT). Until the
// Owner chooses it, configurations carry this placeholder: non-public runs
// accept it; a public release refuses it.
export const contactPlaceholder = "contact@example.invalid";
/** True only for a real contact address, never a reserved example domain. */
export const contactValid = (contact) =>
  typeof contact === "string" &&
  /^[A-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Z0-9-]+(?:\.[A-Z0-9-]+)+$/iu.test(
    contact,
  ) &&
  !/@(?:example\.(?:com|net|org)|.+\.invalid)$/iu.test(contact);

export function openLibraryUseUnconfirmed(routes) {
  return (
    routes.includes("openlibrary") &&
    routeRights.some(
      ({ route, rights }) =>
        route === "openlibrary" && rights?.status?.use !== "confirmed",
    )
  );
}

/** The two book catalogs still need confirmation for a public configuration. */
export function catalogRecordingUnconfirmed(routes) {
  return routeRights
    .filter(
      ({ route, rights }) =>
        (route === "openlibrary" || route === "googlebooks") &&
        routes.includes(route) &&
        rights?.status?.recording !== "confirmed",
    )
    .map(({ route }) => route);
}

/** The routes among `routes` whose rights record asks for the contact. */
export const routesNeedingContact = (routes) =>
  routeRights
    .filter(
      ({ route, rights }) => rights?.userAgentContact && routes.includes(route),
    )
    .map(({ route }) => route);

/** A public release enabling such a route needs a real contact. */
export const contactRefused = (routes, environment) =>
  routesNeedingContact(routes).length > 0 &&
  !contactValid(environment.SOURCE_TASTER_USER_AGENT_CONTACT);

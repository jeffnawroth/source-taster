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
 * @property {"confirmed" | "unconfirmed" | "live-only"} recording  Private recordings for the Quality gate are permitted, or the route is queried live and never recorded.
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
        "Live-only (ADR-0006 amendment of 2026-12-13): the Quality gate queries this route live at measurement time and stores none of its responses; the measurement log keeps only per-source request and status-code counts.",
      status: { use: "confirmed", recording: "live-only" },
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
        "Confirmed: the metadata is CC0, so private recordings for the Quality gate (ADR-0006) are permitted.",
      status: { use: "confirmed", recording: "confirmed" },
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
      read: "2026-12-13",
      scope:
        "Low-volume ISBN and bibliographic lookups for the free service, identified by application name and contact email. No bulk download and no use as a high-traffic commercial backend.",
      attribution: "Name Open Library as the Data source.",
      rateLimit:
        "At most 3 identified requests per second, with application name and contact email. No bulk or high-traffic use.",
      recordingPermission:
        "Live-only (ADR-0006 amendment of 2026-12-13): the Quality gate queries this route live at measurement time and stores none of its responses; the measurement log keeps only per-source request and status-code counts.",
      status: { use: "confirmed", recording: "live-only" },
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
        "Live-only (ADR-0006 amendment of 2026-12-13): the Quality gate queries this route live at measurement time and stores none of its responses; the measurement log keeps only per-source request and status-code counts.",
      status: { use: "confirmed", recording: "live-only" },
    },
  },
  {
    route: "url",
    kind: "source",
    issue: 140,
    rights: {
      terms: "https://github.com/jeffnawroth/source-taster/issues/140",
      read: "2026-12-13",
      scope:
        "Fetch the original web page a Reference names, live and through the safe-HTTP proxy, to confirm it exists and compare its title. Page bodies are never recorded.",
      attribution: "Link the original page as the Data source of its evidence.",
      rateLimit:
        "One request per cited page within the ADR-0007 timeout and retry budget; no crawling.",
      recordingPermission:
        "Live-only (ADR-0006 amendment of 2026-12-13): the Quality gate queries this route live at measurement time and stores none of its responses; the measurement log keeps only per-source request and status-code counts.",
      status: { use: "confirmed", recording: "live-only" },
    },
  },
  {
    route: "internetarchive",
    kind: "source",
    issue: 140,
    rights: {
      terms: "https://archive.org/about/terms.php",
      read: "2026-12-13",
      scope:
        "Wayback Machine availability and capture lookups for reference checking, a scholarship and research use under the Terms of Use of 31 December 2014. Only while no paid Plans or Check packs are offered; commercial permission is the paid-Plans Trigger item (#140). No personal data is collected or stored; use stays noninfringing or fair use.",
      attribution:
        "Name the Internet Archive Wayback Machine as the Data source and link the capture.",
      rateLimit: "ADR-0007 interval of 200 ms per request; no bulk download.",
      recordingPermission:
        "Live-only (ADR-0006 amendment of 2026-12-13): the Quality gate queries this route live at measurement time and stores none of its responses; the measurement log keeps only per-source request and status-code counts.",
      status: { use: "confirmed", recording: "live-only" },
    },
  },
  {
    route: "openalex",
    kind: "source",
    issue: 390,
    rights: {
      terms: "https://help.openalex.org/access/pricing/",
      read: "2026-12-13",
      scope:
        "Metadata lookups for a free service. The data is CC0, commercial reuse included; the service terms (https://openalex.org/OpenAlex_termsofservice.pdf) govern the API. One free API key per app with $1 of usage per day; we buy nothing. The key stays server-side in SOURCE_TASTER_OPENALEX_API_KEY.",
      attribution:
        'Welcome, not required; we credit "Data from OpenAlex (openalex.org), CC0" as recommended.',
      rateLimit:
        "30 requests per second with a free key and the $1 daily budget; the launch settings send one request per second and cap searches at 900 per day.",
      recordingPermission:
        "Confirmed: the metadata is CC0, so private recordings for the Quality gate (ADR-0006) are permitted.",
      status: { use: "confirmed", recording: "confirmed" },
    },
  },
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
// A live-only route is queried live at measurement time and never recorded
// (ADR-0006 amendment of 2026-12-13), so it needs no recording permission.
const recordingValues = [...statusValues, "live-only"];

/** True only for a complete record: every field filled, a status, an https link and a real date. */
export function completeRights(rights) {
  if (!rights || typeof rights !== "object") return false;
  if (
    !statusValues.includes(rights.status?.use) ||
    !recordingValues.includes(rights.status?.recording)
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
 * Routes allowed only while no paid Plans or Check packs are offered: Google
 * Books' terms forbid charging without Google's written permission, and the
 * Internet Archive grants access for scholarship and research only (#140).
 */
export const freeLaunchRoutes = Object.freeze([
  "googlebooks",
  "internetarchive",
]);

/**
 * The free-launch routes among `routes` while paid Plans are not explicitly
 * inactive; anything but an explicit `false` counts as active.
 */
export const paidPlansRefused = (routes, paidPlansActive) =>
  paidPlansActive === false
    ? []
    : freeLaunchRoutes.filter((route) => routes.includes(route));

/** Reads the runtime paid Plans signal: only the literal "false" means inactive. */
export const paidPlansFromEnvironment = (environment) =>
  environment.SOURCE_TASTER_PAID_PLANS_ACTIVE !== "false";

// The SHA-bound paid Plans status governs preflight. A runtime that enables a
// free-launch route must also receive the explicit inactive status at startup.
export const paidPlansDeploymentRefused = (
  routes,
  paidPlansActive,
  environment,
) => [
  ...new Set([
    ...paidPlansRefused(routes, paidPlansActive),
    ...paidPlansRefused(routes, paidPlansFromEnvironment(environment)),
  ]),
];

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

/**
 * The enabled routes that would be replayed without recording permission. A
 * `live-only` route is never recorded, so only `"confirmed"` or `"live-only"`
 * passes; anything else fails closed.
 */
export function catalogRecordingUnconfirmed(routes) {
  return routeRights
    .filter(
      ({ route, rights }) =>
        rights &&
        routes.includes(route) &&
        !["confirmed", "live-only"].includes(rights.status?.recording),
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

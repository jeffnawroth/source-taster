// SPDX-License-Identifier: AGPL-3.0-or-later
// One per-source allocator and the existing exact comparison engine. No I/O here.
import { normalizeIsbn } from "./isbn.ts";
import {
  compare,
  comparisonLimits,
  normalizeDoi,
  type ComparisonProfile,
  type FieldComparison,
} from "./comparison.ts";
import type { StructuredReference, Csl } from "./structuring.ts";
import {
  doiTracerLimits,
  outside,
  type Candidate,
  type DoiResolver,
  type Evidence,
  type CandidateDataSource,
  type TransportFailure,
  type RetrievedCandidate,
  type ScoringRules,
  type VerdictResult,
} from "./verification.ts";
import {
  flattenSearchSettings,
  type SearchSettings,
} from "./search-settings.ts";
const bookTypes = new Set([
  "book",
  "chapter",
  "entry-dictionary",
  "entry-encyclopedia",
  "entry",
  "classic",
  "pamphlet",
]);
export const isBookReference = (type?: string) => bookTypes.has(type ?? "");
/** One answered or failed search of a Data source. */
export type SourcePage = Promise<{
  candidates: RetrievedCandidate[];
  evidence: Evidence;
}>;
export type QueryKind = "combined" | "title" | "authors-year";
export type IdentifierKind = "doi" | "pmid" | "pmcid" | "arxiv" | "isbn";
export interface BibliographicSource {
  name: CandidateDataSource;
  identifiers: readonly IdentifierKind[];
  lookup(
    kind: IdentifierKind,
    value: string,
    deadline: number,
  ): Promise<{ candidate?: RetrievedCandidate; evidence: Evidence }>;
  /** Absent for identifier-only access such as direct arXiv. */
  search?(
    reference: Csl,
    kind: QueryKind,
    deadline: number,
  ): Promise<{ candidates: RetrievedCandidate[]; evidence: Evidence }>;
  /** One search with the whole printed Reference (#535). */
  searchText?(
    text: string,
    deadline: number,
  ): Promise<{ candidates: RetrievedCandidate[]; evidence: Evidence }>;
}
// ADR-0007 identifier routes. Ask the responsible Data sources in order.
export const identifierRoutes: Readonly<
  Record<IdentifierKind, readonly CandidateDataSource[]>
> = Object.freeze({
  doi: ["crossref", "openalex"],
  pmid: ["openalex", "europepmc"],
  pmcid: ["openalex", "europepmc"],
  arxiv: ["semanticscholar", "arxiv"],
  isbn: ["openlibrary", "googlebooks"],
});
export const searchOrder: readonly CandidateDataSource[] = [
  "openalex",
  "crossref",
  "europepmc",
  "semanticscholar",
];
/** ADR-0007 book route: bibliographic searches after DOI and ISBN lookup. */
export const bookSearchOrder: readonly CandidateDataSource[] = [
  "openalex",
  "crossref",
  "openlibrary",
  "googlebooks",
];
const articleSources: readonly CandidateDataSource[] = [
  ...searchOrder,
  "arxiv",
];
const articleAbsenceSources: readonly CandidateDataSource[] = [
  "openalex",
  "crossref",
];
export const articleSearchConfiguration = Object.freeze({
  referenceDeadlineMs: doiTracerLimits.referenceDeadlineMs,
  maxResponseBytes: doiTracerLimits.maxResponseBytes,
  candidateBudget: doiTracerLimits.candidateBudget,
  ...comparisonLimits,
  openalexPool: "unauthenticated-development",
  semanticscholarPool: "unauthenticated-development",
  providerOrder: searchOrder.join(","),
  candidateAllocation:
    "identifier(0-3),combined,title,authors-year,title,authors-year;carry-forward-received-only",
  identifierOrder: "DOI,PMID,PMCID,arXiv",
  identifierRoutes: `DOI:${identifierRoutes.doi.join(",")};PMID:openalex,europepmc;PMCID:openalex,europepmc;arXiv:semanticscholar,arxiv`,
  implementedIdentifierRoutes:
    "openalex:DOI,PMID;crossref:DOI;europepmc:PMID,PMCID;semanticscholar:arXiv;arxiv:arXiv",
  unimplementedCapabilities: "ISBN,book,web,cross-process-identifier-batching",
  identifierBatching:
    "process-local;semanticscholar-window-then-permit;arxiv-until-permit-latest-deadline-carrier;arxiv-record-form-only;entry-demultiplexed-2",
  negativeCoverage:
    "openalex-and-crossref-complete-title-author-year;optional-outages-recorded",
  failureHandling:
    "continue-and-name-transport-failed;http-error-per-call;timeout-or-rate-budget-skips-remaining-source-calls;data-findings-not-failed;all-applicable-transport-failed-not-verifiable",
  nameProjection: "openalex-display-name-last-token-family-1",
  receivedEvidence: "normalized-pmcid-arxiv-affirmative-retraction-2",
  identityEvidence:
    "consistent-connected-groups-inclusive-title-counterevidence-391-5;creatorless-partial-title-contradicted-container-lookalike-484-1",
  secondRecordCheck:
    "same-doi-route-lookup-for-missing-or-undeterminable-cited-fields-484-2",
});
// Article Verdict derivation (identity groups, missing comparisons and
// counterevidence, tie and Mixed citation precedence) beyond the shared #75
// comparison rules. Every outcome-changing edit needs a new value.
export const articleVerdictRules = "article-verdict-484-2";
// Candidates kept per Data source and Reference; the recorded `candidateBudget`.
const candidateBudget = doiTracerLimits.candidateBudget;
// ADR-0007 per-call rule: an HTTP error or unreachable source is retried at
// most once per call, and later operations of that source still run. Only a
// timeout or an exhausted rate budget makes a Data source unavailable for the
// rest of the Reference, so one slow source cannot spend the whole deadline.
export const sourceExhausted = new Set(["timeout", "rate-budget"]);
// Only transport failures make a Data source failed. A data finding such as
// identifier-mismatch or invalid-metadata still blocks Not found, but the
// source answered and is never named as failed (ADR-0007).
export const transportFailures: ReadonlySet<string> = new Set<TransportFailure>(
  [
    "timeout",
    "rate-budget",
    "http-error",
    "request-unavailable",
    "deadline",
    "after-source-failure",
  ],
);
export const failed = (e: Evidence) =>
  e.outcome === "unavailable" && transportFailures.has(e.reason ?? "");
export const bookSearchConfiguration = Object.freeze({
  route: "book",
  identifierOrder: "DOI,ISBN",
  identifierRoutes: `DOI:${identifierRoutes.doi.join(",")};ISBN:openlibrary,googlebooks`,
  identifierSources: "openlibrary,googlebooks",
  providerOrder: bookSearchOrder.join(","),
  implementedIdentifierRoutes:
    "openalex:DOI;crossref:DOI;openlibrary:ISBN;googlebooks:ISBN",
  unimplementedCapabilities:
    "PMID,PMCID,arXiv,web,Europe-PMC,Semantic-Scholar,cross-process-identifier-batching",
  identifierBatching: "none",
  negativeCoverage: "all-four-book-sources-complete-title-author-year",
  isbnNormalization: "validated-isbn13-1",
});
// Book Verdict derivation (ISBN/edition identity) beyond the article rules.
export const bookVerdictRules = "book-verdict-79-3-isbn-edition";
const valueOf = (c: Candidate) => c.score?.value ?? -1;
/** A four-digit publication year in the issued date, if any. */
export const issuedYear = (csl: Csl) =>
  csl.issued?.literal.match(/\b[12]\d{3}\b/u)?.[0];
export const normalizePmid = (value: string) =>
  value
    .trim()
    .replace(/\/+$/u, "")
    .replace(/^(?:https?:\/\/pubmed\.ncbi\.nlm\.nih\.gov\/|pmid:\s*)/iu, "");
export const normalizePmcid = (value: string) =>
  value
    .trim()
    .replace(/\/+$/u, "")
    .replace(
      /^(?:https?:\/\/(?:(?:www\.)?ncbi\.nlm\.nih\.gov\/pmc|pmc\.ncbi\.nlm\.nih\.gov)\/articles\/|pmcid:\s*)/iu,
      "",
    )
    .toUpperCase();
/** Version-free native arXiv identifier (new and old schemes). */
export const normalizeArxiv = (value: string) =>
  value
    .trim()
    .replace(/\/+$/u, "")
    .replace(
      /^(?:https?:\/\/(?:www\.|export\.)?arxiv\.org\/(?:abs|pdf)\/|arxiv:\s*)/iu,
      "",
    )
    .replace(/\.pdf$/iu, "")
    .replace(/v\d+$/u, "");
export const identifierKeys = {
  doi: "DOI",
  pmid: "PMID",
  pmcid: "PMCID",
  arxiv: "arXiv",
  isbn: "ISBN",
} as const;
export const normalizers = {
  DOI: normalizeDoi,
  PMID: normalizePmid,
  PMCID: normalizePmcid,
  arXiv: normalizeArxiv,
  // Canonical ISBN-13; an invalid checksum normalizes to no identifier.
  ISBN: (value: string) => normalizeIsbn(value) ?? "",
} as const;
function sourceRelation(a: RetrievedCandidate, b: RetrievedCandidate) {
  let shared = a.source === b.source && a.id === b.id;
  let conflicting = false;
  for (const key of ["DOI", "PMID", "PMCID", "arXiv"] as const) {
    if (!a.csl[key] || !b.csl[key]) continue;
    const normalize = normalizers[key];
    if (normalize(a.csl[key]) !== normalize(b.csl[key])) conflicting = true;
    else shared = true;
  }
  if (a.csl.type === "book" && b.csl.type === "book") {
    const aIsbn = normalizeIsbn(a.csl.ISBN ?? ""),
      bIsbn = normalizeIsbn(b.csl.ISBN ?? "");
    if (aIsbn && bIsbn) {
      if (aIsbn === bIsbn) shared = true;
      else conflicting = true;
    }
  }
  return { shared, conflicting };
}
export function identityGroup<T extends RetrievedCandidate>(
  candidate: T,
  records: readonly T[],
) {
  // Shared keys connect records, but a bridge cannot erase contradictions
  // elsewhere in the connected group. Only the given records enter this group.
  const members = new Set([candidate]);
  const pending = [candidate];
  while (pending.length) {
    const current = pending.pop()!;
    for (const record of records)
      if (!members.has(record) && sourceRelation(current, record).shared) {
        members.add(record);
        pending.push(record);
      }
  }
  const group = [...members];
  const conflicting = group.some((record, i) =>
    group
      .slice(i + 1)
      .some((other) => sourceRelation(record, other).conflicting),
  );
  return { members, conflicting };
}
const fieldScore = (c: Candidate, field: string) =>
  c.fields.find((f) => f.field === field)?.score?.value;
const incompleteIdentity = (c: Candidate) =>
  ["title", "author"].some((field) => fieldScore(c, field) === undefined);
// Cited fields a second record of the same DOI can confirm or contradict.
const secondRecordFields: ReadonlySet<string> = new Set([
  "title",
  "author",
  "issued",
  "container-title",
  "DOI",
  "volume",
  "page",
  "issue",
  "PMID",
  "PMCID",
]);
const unsafe = (c: Candidate) =>
  c.fields.some(
    (f) =>
      f.reason === "resource-limit" ||
      (f.field === "author" && f.reason === "not-determinable"),
  );
export function createBibliographicVerification(ports: {
  resolver: DoiResolver;
  sources: BibliographicSource[];
  now(): number;
  rules: ScoringRules;
  parameters: ComparisonProfile;
  settings: SearchSettings;
  /** Identity of the exact settings, computed by the composition root. */
  settingsVersion: string;
}) {
  return async (
    reference: StructuredReference,
    execution?: { startedAt: number },
  ): Promise<VerdictResult> => {
    const profile = ports.parameters;
    const deadline =
      (execution?.startedAt ?? ports.now()) +
      doiTracerLimits.referenceDeadlineMs;
    const book = isBookReference(reference.csl.type);
    const wholeBook = ["book", "classic", "pamphlet"].includes(
      reference.csl.type ?? "",
    );
    const web = ["webpage", "post-weblog", "post"].includes(
      reference.csl.type ?? "",
    );
    // ADR-0007 routes: each route only asks its own Data sources.
    const routeSources: readonly CandidateDataSource[] = book
      ? bookSearchOrder
      : web
        ? ["openalex", "crossref"]
        : articleSources;
    const sources = ports.sources.filter((s) => routeSources.includes(s.name));
    const absenceSources = book ? bookSearchOrder : articleAbsenceSources;
    const result: VerdictResult = {
      kind: "verdict",
      verdict: "not-verifiable",
      reference,
      scoringRules: {
        ...ports.rules,
        version: `${ports.rules.version}-${articleVerdictRules}`,
      },
      searchStrategyVersion: `article-search-394-4-${sources.map((s) => s.name).join("-")}-settings-${ports.settingsVersion}`,
      searchConfiguration: {
        ...articleSearchConfiguration,
        ...flattenSearchSettings(ports.settings),
        enabledSources: sources.map((s) => s.name).join(","),
      },
      identity: { kind: "unresolved" },
      bestMatchId: null,
      candidates: [],
      evidence: [],
      reasons: ["insufficient-search"],
      failedSources: [],
      retraction: "unknown",
    };
    const note = (
      source: Evidence["source"],
      operation: Evidence["operation"],
      outcome: Evidence["outcome"],
      reason: string,
    ): Evidence => ({
      source,
      operation,
      outcome,
      reason,
      attempts: 0,
      durationMs: 0,
      observedAt: new Date(ports.now()).toISOString(),
    });
    if (outside.has(reference.csl.type ?? "")) {
      result.reasons = ["outside-coverage"];
      return result;
    }
    if (book) {
      result.scoringRules.version += `-${bookVerdictRules}`;
      result.searchStrategyVersion = `book-search-79-8-${sources.map((s) => s.name).join("-")}-settings-${ports.settingsVersion}`;
      Object.assign(result.searchConfiguration, bookSearchConfiguration);
    }
    if (web && reference.csl.DOI) {
      result.searchStrategyVersion = `web-doi-search-80-4-${sources.map((s) => s.name).join("-")}-settings-${ports.settingsVersion}`;
      Object.assign(result.searchConfiguration, {
        route: "web-doi",
        providerOrder: "openalex,crossref",
        identifierOrder: "DOI",
        unimplementedCapabilities: "cross-process-identifier-batching",
      });
    }
    const doi = reference.csl.DOI ? normalizeDoi(reference.csl.DOI) : undefined;
    let resolution: Evidence | undefined;
    if (doi) {
      resolution = await ports.resolver.resolve(doi, deadline);
      result.evidence.push(resolution);
    }
    const mandatoryComplete = () =>
      !doi ||
      resolution?.outcome === "exists" ||
      resolution?.outcome === "nonexistent";
    const article = !book && (!web || !!doi);
    const states = new Map(
      sources.map((source) => [
        source.name,
        {
          source,
          candidates: [] as Candidate[],
          received: new Map<
            QueryKind,
            { candidates: RetrievedCandidate[]; evidence: Evidence }
          >(),
          offsets: new Map<QueryKind, number>(),
          blocksAbsence: false,
          requiredForAbsence: absenceSources.includes(source.name),
          // Set after a timeout or rate-budget failure: this source's
          // remaining calls are recorded as after-source-failure, not sent.
          exhausted: false,
        },
      ]),
    );
    const retractionCandidates = new Map<string, RetrievedCandidate>();
    function rememberRetractions(received: RetrievedCandidate[]) {
      for (const candidate of received)
        if (candidate.retractionEvidence) {
          const key = JSON.stringify([candidate.source, candidate.id]);
          if (!retractionCandidates.has(key))
            retractionCandidates.set(key, candidate);
        }
    }
    function add(retrieved: RetrievedCandidate, identifiers: string[] = []) {
      const state = states.get(retrieved.source)!;
      const existing = state.candidates.find((c) => c.id === retrieved.id);
      if (existing) {
        existing.identifiers = [
          ...new Set([...(existing.identifiers ?? []), ...identifiers]),
        ];
        return existing;
      }
      if (state.candidates.length >= candidateBudget) return;
      const candidate = {
        ...retrieved,
        identifiers,
        slot: state.candidates.length + 1,
        ...compare(reference, retrieved.csl, profile, retrieved),
      };
      if (book) {
        for (const field of [
          "edition",
          "publisher",
          "publisher-place",
        ] as const) {
          const referenceValue = reference.csl[field],
            candidateValue = retrieved.csl[field];
          if (!referenceValue && !candidateValue) continue;
          candidate.fields.push({
            field,
            reference: referenceValue ?? null,
            candidate: candidateValue ?? null,
            score: null,
            reason: !referenceValue
              ? "missing-reference"
              : !candidateValue
                ? "missing-candidate"
                : "unweighted",
            ...(referenceValue && candidateValue
              ? {
                  agreement:
                    referenceValue.normalize("NFKC").trim().toLowerCase() ===
                    candidateValue.normalize("NFKC").trim().toLowerCase(),
                }
              : {}),
          });
        }
        const isbn = candidate.fields.find((f) => f.field === "ISBN");
        if (
          isbn &&
          typeof isbn.reference === "string" &&
          typeof isbn.candidate === "string"
        ) {
          const confirmed = normalizeIsbn(isbn.candidate);
          if (confirmed)
            isbn.agreement = normalizeIsbn(isbn.reference) === confirmed;
        }
      }
      state.candidates.push(candidate);
      result.candidates.push(candidate);
      result.candidates.sort(
        (a, b) =>
          valueOf(b) - valueOf(a) ||
          a.source.localeCompare(b.source) ||
          a.id.localeCompare(b.id),
      );
      const best = result.candidates[0];
      result.bestMatchId = best?.score ? best.id : null;
      return candidate;
    }
    const incompatibleBookType = (c: Candidate) =>
      book &&
      c.csl.type !== undefined &&
      c.csl.type !== (wholeBook ? "book" : "chapter");
    const strong = (c: Candidate) =>
      !unsafe(c) &&
      !incompatibleBookType(c) &&
      !c.identityAmbiguous &&
      !!c.score &&
      c.score.value >= profile.overallScore &&
      ["title", "author"].every(
        (f) => (fieldScore(c, f) ?? -1) >= profile.strongField,
      );
    const hasCounterevidence = (c: Candidate) =>
      ["title", "author"].some((f) => {
        const score = fieldScore(c, f);
        // A half-matching title is not enough to leave identity open.
        // Half-matching creator lists can reflect omitted coauthors, so their
        // boundary remains non-negative evidence.
        return (
          score !== undefined &&
          (f === "title"
            ? score <= profile.counterevidence
            : score < profile.counterevidence)
        );
      });
    const matching = (c: Candidate) =>
      // A shared creator (or title) cannot revive contradicted identity.
      !hasCounterevidence(c) &&
      ((c.score?.value ?? -1) >= profile.overallScore ||
        strong(c) ||
        ["title", "author"].some(
          (f) => (fieldScore(c, f) ?? -1) >= profile.strongField,
        ));
    const topTie = () => {
      const top = result.candidates[0];
      return result.candidates.filter(
        (c) => top && valueOf(c) === valueOf(top),
      );
    };
    // Equal sufficiently matching top Scores across different Sources stay
    // ambiguous, independent of whether every tied comparison is complete.
    const matchingTopTieAcrossSources = () => {
      const [top, ...others] = topTie();
      if (!top || !matching(top)) return false;
      const group = identityGroup(top, result.candidates);
      return others.some((c) => !group.members.has(c));
    };
    // A different Source is settled by counterevidence or by complete title and
    // author comparisons; unavailable comparisons alone are never negative
    // evidence. Members of a conflicting group may be different Sources, so
    // each one must be settled on its own.
    const unsettled = (c: Candidate) =>
      !hasCounterevidence(c) && incompleteIdentity(c);
    const unresolvedBy =
      (open: (c: Candidate) => boolean) => (candidate: Candidate) => {
        const group = identityGroup(candidate, result.candidates);
        const members = [...group.members];
        return group.conflicting ? members.some(open) : members.every(open);
      };
    const unresolvedComparison = unresolvedBy(unsettled);
    const partialTitle = (c: Candidate) => {
      const title = fieldScore(c, "title");
      return title !== undefined && title < profile.strongField;
    };
    // ADR-0008 (#484): for absence only, a creator-less record whose title
    // matches only partly is a lookalike once its container contradicts the
    // citation, unless the Reference carries a URL this route never checks.
    // Competitor checks during identification keep the plain rule.
    const contradictedContainerLookalike = (c: Candidate) => {
      const container = fieldScore(c, "container-title");
      return (
        !reference.csl.URL &&
        c.fields.find((f) => f.field === "author")?.reason ===
          "missing-candidate" &&
        partialTitle(c) &&
        container !== undefined &&
        container < profile.counterevidence
      );
    };
    // A chapter's enclosing book can contradict a whole-book Reference.
    // Compare to the cited title only for the Not found decision.
    const contradictedChapterLookalike = (c: Candidate) => {
      const title = reference.csl.title;
      const container = c.csl["container-title"]?.trim();
      if (
        (c.csl.type !== "chapter" && c.csl.type !== "book-chapter") ||
        !partialTitle(c) ||
        !title ||
        !container
      )
        return false;
      const { score } = compare(
        { ...reference, csl: { title } },
        { title: container },
        profile,
      );
      return score !== null && score.value < profile.counterevidence;
    };
    const unsettledForAbsence = (c: Candidate) =>
      unsettled(c) && !contradictedContainerLookalike(c);
    const unresolvedForAbsence = unresolvedBy(unsettledForAbsence);
    function identity(): Candidate | undefined {
      const top = result.candidates[0];
      if (!top || result.candidates.some(unsafe) || ports.now() >= deadline)
        return;
      const tied = topTie();
      // Only supported supplied identifiers actually retrieved on their exact path count as proof.
      const proven = result.candidates.filter(
        (c) =>
          !unsafe(c) &&
          !c.identityAmbiguous &&
          !incompatibleBookType(c) &&
          !hasCounterevidence(c) &&
          c.identifiers?.some((id) =>
            id.startsWith("doi:") ? resolution?.outcome === "exists" : true,
          ),
      );
      const provedTop = proven.filter((c) => valueOf(c) === valueOf(top));
      if (provedTop.length) {
        const group = identityGroup(provedTop[0]!, result.candidates);
        if (provedTop.every((candidate) => group.members.has(candidate))) {
          if (group.conflicting) return;
          return provedTop[0];
        }
      }
      if (top.identityAmbiguous || incompatibleBookType(top)) return;
      const group = identityGroup(top, result.candidates);
      // Display order cannot hide sufficient evidence from a tied record of
      // this same Source. A lower-scoring record never supplies the Best match.
      const representative = tied.find(strong);
      if (
        group.conflicting ||
        tied.some((c) => !group.members.has(c)) ||
        !representative
      )
        return;
      const competitors = result.candidates.filter(
        (c) => !group.members.has(c),
      );
      // An unavailable comparison is not a low competing Score. Verified
      // identifier proof above remains separate from bibliographic lead evidence.
      if (competitors.some(unresolvedComparison)) return;
      const competitor = competitors[0];
      if (competitor && valueOf(top) - valueOf(competitor) < profile.lead)
        return;
      return representative;
    }
    const fieldDiffers = (f: FieldComparison) =>
      f.agreement === false ||
      (!!f.score && !f.score.fullAgreement) ||
      (f.reason === "unweighted" &&
        typeof f.reference === "string" &&
        typeof f.candidate === "string" &&
        (f.field === "PMID"
          ? normalizePmid(f.reference) !== normalizePmid(f.candidate)
          : f.field === "PMCID"
            ? normalizePmcid(f.reference) !== normalizePmcid(f.candidate)
            : book && f.field === "ISBN"
              ? (normalizeIsbn(f.reference) ?? f.reference) !==
                (normalizeIsbn(f.candidate) ?? f.candidate)
              : f.reference !== f.candidate));
    function identified(candidate: Candidate) {
      result.bestMatchId = candidate.id;
      result.identity = {
        kind: candidate.identifiers?.some((i) => i.startsWith("doi:"))
          ? "supplied-doi"
          : candidate.identifiers?.length
            ? "supplied-identifier"
            : "independent-bibliography",
        candidateId: candidate.id,
      };
      if (
        doi &&
        resolution?.outcome === "exists" &&
        candidate.csl.DOI &&
        normalizeDoi(candidate.csl.DOI) !== doi &&
        strong(candidate)
      ) {
        result.verdict = "doi-conflict";
        result.reasons = ["foreign-doi"];
        return;
      }
      if (reference.csl.URL && reference.csl.URL !== candidate.csl.URL) {
        result.reasons = ["url-verification-incomplete"];
        return;
      }
      const differs = candidate.fields.some(fieldDiffers);
      result.verdict = differs ? "exists-with-deviations" : "correct";
      result.reasons = [differs ? "fields-differ" : "identified"];
    }
    // ADR-0008 amendment (#484): before a Correct is final, compare cited
    // fields that are missing or undeterminable against a second record of
    // the same DOI, if one is at hand or one DOI lookup away.
    async function confirmCorrect(candidate: Candidate) {
      if (result.verdict !== "correct" || !candidate.csl.DOI) return;
      const unchecked = candidate.fields.filter(
        (f) =>
          secondRecordFields.has(f.field) &&
          f.reference !== null &&
          (f.reason === "missing-candidate" ||
            f.reason === "not-determinable" ||
            (f.reason === "unweighted" && f.candidate === null)),
      );
      if (!unchecked.length) return;
      const key = normalizeDoi(candidate.csl.DOI);
      // Only records of the DOI route count as a second record.
      const sameDoi = (c: RetrievedCandidate) =>
        c.source !== candidate.source &&
        identifierRoutes.doi.includes(c.source) &&
        !c.identityAmbiguous &&
        !!c.csl.DOI &&
        normalizeDoi(c.csl.DOI) === key;
      let second: RetrievedCandidate | undefined =
        result.candidates.find(sameDoi);
      if (!second) {
        // One lookup on the DOI route, never a search, and never a source
        // that already answered a DOI lookup, failed or spent its budget.
        const state = identifierRoutes.doi
          .map((name) => states.get(name))
          .find(
            (s) =>
              s &&
              s.source.name !== candidate.source &&
              s.source.identifiers.includes("doi") &&
              !s.exhausted &&
              s.candidates.length < candidateBudget &&
              !result.evidence.some(
                (e) => e.source === s.source.name && e.operation === "doi",
              ),
          );
        if (!state || ports.now() >= deadline) return;
        const response = await state.source.lookup("doi", key, deadline);
        attempted(state, response.evidence);
        if (response.candidate && sameDoi(response.candidate))
          second = response.candidate;
      }
      if (!second) return;
      const fields = compare(reference, second.csl, profile, second).fields;
      const contradicted = unchecked.filter((f) => {
        const other = fields.find((o) => o.field === f.field);
        return !!other && fieldDiffers(other);
      });
      if (!contradicted.length) return;
      // The contradicting record stays visible as evidence; the identifying
      // record remains the Best match and names the deviating field.
      if (!result.candidates.some((c) => c === second))
        add(second, key === doi ? [`doi:${key}`] : []);
      result.bestMatchId = candidate.id;
      for (const f of contradicted) f.agreement = false;
      result.verdict = "exists-with-deviations";
      result.reasons = ["fields-differ"];
    }
    const stop = async () => {
      const candidate = identity();
      if (!candidate || !mandatoryComplete() || !(article || book))
        return false;
      if (resolution?.outcome === "nonexistent") {
        result.verdict = "doi-conflict";
        result.reasons = ["doi-nonexistent"];
      } else {
        identified(candidate);
        await confirmCorrect(candidate);
      }
      return true;
    };
    function finish(early = false) {
      const best = result.candidates.find(
        (candidate) => candidate.id === result.bestMatchId,
      );
      // Reports reach the Best match through its consistent identity group;
      // a conflicting group only keeps the Best match record's own report.
      const records = [...result.candidates, ...retractionCandidates.values()];
      const group = best ? identityGroup(best, records) : undefined;
      const retractions = group
        ? [...retractionCandidates.values()].filter((candidate) =>
            group.conflicting
              ? candidate.source === best!.source && candidate.id === best!.id
              : [...group.members].some(
                  (member) =>
                    member.source === candidate.source &&
                    member.id === candidate.id,
                ),
          )
        : [];
      if (retractions.length) {
        result.retraction = "retracted";
        result.retractionEvidence = retractions.map(
          (candidate) => candidate.retractionEvidence!,
        );
      }
      if (early)
        for (const state of states.values())
          if (!result.evidence.some((e) => e.source === state.source.name))
            result.evidence.push(
              note(
                state.source.name,
                "combined",
                "skipped",
                "early-termination",
              ),
            );
      // Disabled is not failed: recorded, never part of the failure set.
      for (const name of book
        ? bookSearchOrder
        : web
          ? (["openalex", "crossref"] as const)
          : searchOrder)
        if (!states.has(name))
          result.evidence.push(
            note(name, "combined", "disabled", "operator-disabled"),
          );
      if (!book && !web && reference.csl.arXiv && !states.has("arxiv"))
        result.evidence.push(
          note("arxiv", "arxiv", "disabled", "operator-disabled"),
        );
      result.failedSources = [
        ...new Set(result.evidence.filter(failed).map((e) => e.source)),
      ];
      return result;
    }
    type State = NonNullable<ReturnType<typeof states.get>>;
    function attempted(state: State, evidence: Evidence) {
      result.evidence.push(evidence);
      const outage = failed(evidence);
      if (
        evidence.outcome === "unavailable" &&
        (state.requiredForAbsence || !outage)
      )
        state.blocksAbsence = true;
      // A source that timed out or was rate-limited is not asked again for
      // this Reference; the search continues with the other sources.
      if (outage && sourceExhausted.has(evidence.reason!))
        state.exhausted = true;
    }
    // DOI handling precedes the other identifiers (ADR-0007).
    const identifiers: [IdentifierKind, string | undefined][] = [
      ["doi", doi],
      ...(book
        ? ([["isbn", reference.csl.ISBN]] as [
            IdentifierKind,
            string | undefined,
          ][])
        : web
          ? []
          : ([
              ["pmid", reference.csl.PMID],
              ["pmcid", reference.csl.PMCID],
              ["arxiv", reference.csl.arXiv],
            ] as [IdentifierKind, string | undefined][])),
    ];
    let unsupportedIdentifier = false;
    for (const [kind, raw] of identifiers) {
      if (!raw) continue;
      const key = identifierKeys[kind];
      const value = kind === "doi" ? raw : normalizers[key](raw);
      // A malformed or checksum-invalid identifier cannot be looked up.
      if (!value) {
        unsupportedIdentifier = true;
        continue;
      }
      let routed = false;
      for (const name of identifierRoutes[kind]) {
        const state = states.get(name);
        // Operator-disabled sources are noted once by finish().
        if (!state) continue;
        if (!state.source.identifiers.includes(kind)) {
          result.evidence.push(
            note(
              name,
              kind,
              "unsupported",
              "identifier-capability-unavailable",
            ),
          );
          continue;
        }
        routed = true;
        if (state.candidates.length >= 3) continue;
        // A DOI record that failed to identify the work must not block fallback.
        const carried =
          kind === "doi"
            ? undefined
            : result.candidates.find(
                (c) => c.csl[key] && normalizers[key](c.csl[key]) === value,
              );
        if (carried) {
          carried.identifiers = [
            ...new Set([...(carried.identifiers ?? []), `${kind}:${value}`]),
          ];
          continue;
        }
        const response = state.exhausted
          ? {
              evidence: note(name, kind, "unavailable", "after-source-failure"),
            }
          : await state.source.lookup(kind, value, deadline);
        attempted(state, response.evidence);
        const retrieved = response.candidate;
        if (retrieved) {
          rememberRetractions([retrieved]);
          if (state.candidates.some((c) => c.id === retrieved.id))
            response.evidence.skippedDuplicates = [retrieved.id];
          add(retrieved, [`${kind}:${value}`]);
        }
        if (await stop()) return finish(true);
      }
      if (!routed) unsupportedIdentifier = true;
    }
    if (article || book)
      for (const state of states.values()) {
        if (!state.source.search) continue;
        let carry = 0;
        for (const kind of [
          "combined",
          "title",
          "authors-year",
          "title",
          "authors-year",
        ] as const) {
          if (state.candidates.length >= candidateBudget) break;
          const requested = Math.min(
            1 + carry,
            candidateBudget - state.candidates.length,
          );
          let received = state.received.get(kind);
          if (!received) {
            const usable =
              kind === "title"
                ? !!reference.csl.title
                : kind === "authors-year"
                  ? !!reference.csl.author?.length
                  : !!reference.csl.title || !!reference.csl.author?.length;
            received = !usable
              ? {
                  candidates: [],
                  evidence: note(
                    state.source.name,
                    kind,
                    "unsupported",
                    "missing-query-fields",
                  ),
                }
              : state.exhausted
                ? {
                    candidates: [],
                    evidence: note(
                      state.source.name,
                      kind,
                      "unavailable",
                      "after-source-failure",
                    ),
                  }
                : await state.source.search(reference.csl, kind, deadline);
            received.evidence.skippedDuplicates = [];
            rememberRetractions(received.candidates);
            received.evidence.unusedSlots = 0;
            attempted(state, received.evidence);
            state.received.set(kind, received);
            if (
              !["candidate", "no-record", "unavailable"].includes(
                received.evidence.outcome,
              )
            )
              state.blocksAbsence = true;
          }
          let filled = 0,
            offset = state.offsets.get(kind) ?? 0;
          while (offset < received.candidates.length && filled < requested) {
            const retrieved = received.candidates[offset++]!;
            if (state.candidates.some((c) => c.id === retrieved.id)) {
              received.evidence.skippedDuplicates!.push(retrieved.id);
              continue;
            }
            add(retrieved);
            filled++;
            if (await stop()) {
              received.evidence.unusedSlots = requested - filled;
              return finish(true);
            }
          }
          state.offsets.set(kind, offset);
          carry = requested - filled;
          received.evidence.unusedSlots = carry;
        }
        // Optional work can use the remaining deadline after required
        // searches have already completed.
        if (
          state.requiredForAbsence &&
          (state.received.size !== 3 || ports.now() >= deadline)
        )
          state.blocksAbsence = true;
      }
    if (resolution?.outcome === "nonexistent") {
      result.verdict = "doi-conflict";
      result.reasons = ["doi-nonexistent"];
      return finish();
    }
    // A total outage of every applicable enabled source is Not verifiable,
    // never Not found (ADR-0007/0008). Notes are not source responses.
    const contacted = [...states.values()].map((state) =>
      result.evidence.filter(
        (e) =>
          e.source === state.source.name &&
          !["skipped", "disabled", "unsupported"].includes(e.outcome),
      ),
    );
    const applicable = contacted.filter((evidence) => evidence.length);
    if (
      applicable.length &&
      applicable.every((evidence) => evidence.every(failed))
    ) {
      result.reasons = mandatoryComplete()
        ? ["sources-unavailable"]
        : ["sources-unavailable", "mandatory-resolution-incomplete"];
      return finish();
    }
    if (!mandatoryComplete()) {
      result.reasons = ["mandatory-resolution-incomplete"];
      return finish();
    }
    if (result.candidates.some(unsafe)) {
      result.reasons = ["development-route-incomplete"];
      return finish();
    }
    const chosen = identity();
    if (
      doi &&
      resolution?.outcome === "exists" &&
      chosen &&
      strong(chosen) &&
      chosen.csl.DOI &&
      normalizeDoi(chosen.csl.DOI) !== doi
    ) {
      identified(chosen);
      return finish();
    }
    if (
      topTie().some(
        (candidate) => identityGroup(candidate, result.candidates).conflicting,
      )
    ) {
      result.reasons = ["ambiguous-identity"];
      return finish();
    }
    // Mixed components must be distinct, consistently identified Sources.
    const consistent = (c: Candidate) =>
      !incompatibleBookType(c) &&
      !identityGroup(c, result.candidates).conflicting;
    const mixed = () =>
      result.candidates.some((a) =>
        result.candidates.some(
          (b) =>
            !identityGroup(a, result.candidates).members.has(b) &&
            consistent(a) &&
            consistent(b) &&
            !unsafe(a) &&
            !unsafe(b) &&
            (fieldScore(a, "title") ?? -1) >= profile.mixedComponent &&
            (fieldScore(b, "author") ?? -1) >= profile.mixedComponent &&
            fieldScore(a, "author") !== undefined &&
            fieldScore(a, "author")! < profile.contradiction &&
            fieldScore(b, "title") !== undefined &&
            fieldScore(b, "title")! < profile.contradiction,
        ),
      );
    const completedAbsenceSearch = () =>
      !unsupportedIdentifier &&
      absenceSources.every(
        (name) => typeof states.get(name)?.source.search === "function",
      ) &&
      ![...states.values()].some((state) => state.blocksAbsence) &&
      reference.csl.title &&
      reference.csl.author?.length &&
      issuedYear(reference.csl);
    const blocksAbsence = (c: Candidate) =>
      unsafe(c) || identityGroup(c, result.candidates).conflicting;
    const absentDespiteChapterLookalikes = () => {
      if (
        !wholeBook ||
        reference.csl.URL ||
        chosen ||
        (doi && resolution?.outcome === "exists") ||
        !completedAbsenceSearch()
      )
        return false;
      const lookalikes = new Set(
        result.candidates.filter(contradictedChapterLookalike),
      );
      return (
        lookalikes.size > 0 &&
        !matchingTopTieAcrossSources() &&
        !result.candidates.some(
          unresolvedBy((c) => unsettledForAbsence(c) && !lookalikes.has(c)),
        ) &&
        !result.candidates.some(
          (c) => blocksAbsence(c) || (!lookalikes.has(c) && matching(c)),
        ) &&
        !mixed()
      );
    };
    if (absentDespiteChapterLookalikes()) {
      result.verdict = "not-found";
      result.reasons = ["search-completed"];
      return finish();
    }
    if (
      !chosen &&
      !matchingTopTieAcrossSources() &&
      result.candidates.some(unresolvedForAbsence)
    ) {
      result.reasons = ["insufficient-search"];
      return finish();
    }
    if ((article || book) && mixed()) {
      result.verdict = "mixed-citation";
      result.reasons = ["mixed-components"];
    } else if ((article || book) && chosen) {
      identified(chosen);
      await confirmCorrect(chosen);
    } else if (doi && resolution?.outcome === "exists")
      result.reasons = ["identity-unresolved"];
    else if (!(article || book) || (!book && reference.csl.ISBN))
      result.reasons = ["development-route-incomplete"];
    else if (result.candidates.some((c) => matching(c) || blocksAbsence(c)))
      result.reasons = ["ambiguous-identity"];
    else if (completedAbsenceSearch()) {
      result.verdict = "not-found";
      result.reasons = ["search-completed"];
    }
    return finish();
  };
}

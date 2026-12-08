// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Csl, StructuredReference } from "./structuring.ts";
import { type FieldComparison, type Score } from "./comparison.ts";
import {
  defaultSearchSettings,
  referenceDeadlineMs,
} from "./search-settings.ts";
/** Data sources that return Candidates; doi.org only resolves existence. */
export type CandidateDataSource =
  | "crossref"
  | "openalex"
  | "europepmc"
  | "semanticscholar"
  | "arxiv"
  | "openlibrary"
  | "googlebooks"
  | "url"
  | "internetarchive";
export type SourceName = "doi.org" | CandidateDataSource;
/** Evidence reasons that make a Data source failed (ADR-0007). */
export type TransportFailure =
  | "timeout"
  | "rate-budget"
  | "http-error"
  | "request-unavailable"
  | "deadline"
  | "after-source-failure";
export interface WebObservation {
  originalUrl: string;
  finalUrl: string;
  status: number;
  title?: string;
  redirectTarget?: string;
  archiveUrl?: string;
  timestamp?: string;
}
export interface Evidence {
  source: SourceName;
  operation:
    | "doi"
    | "pmid"
    | "pmcid"
    | "arxiv"
    | "isbn"
    | "combined"
    | "title"
    | "authors-year"
    | "url"
    | "archive";
  outcome:
    | "exists"
    | "redirect"
    | "nonexistent"
    | "candidate"
    | "no-record"
    | "unavailable"
    | "disabled"
    | "skipped"
    | "unsupported";
  reason?: string;
  status?: number;
  durationMs: number;
  attempts: number;
  observedAt: string;
  raw?: unknown;
  web?: WebObservation;
  skippedDuplicates?: string[];
  unusedSlots?: number;
  identifierAmbiguity?: string[];
}
/** An affirmative report already received from a Data source, never a verified negative. */
export interface RetractionEvidence {
  source: "crossref" | "openalex" | "europepmc";
  candidateId: string;
  observedAt: string;
}
export interface RetrievedCandidate {
  id: string;
  source: CandidateDataSource;
  origin: Evidence["operation"];
  identifiers?: string[];
  identityAmbiguous?: boolean;
  retrievedAt: string;
  csl: Csl;
  raw: unknown;
  retractionEvidence?: RetractionEvidence;
}
export interface Candidate extends RetrievedCandidate {
  slot: number;
  fields: FieldComparison[];
  score: Score | null;
}
/** Agency-neutral existence evidence is deliberately separate from metadata. */
export interface DoiResolver {
  resolve(doi: string, deadline: number): Promise<Evidence>;
}
export interface DataSource {
  lookupDoi(
    doi: string,
    deadline: number,
  ): Promise<{ candidate?: RetrievedCandidate; evidence: Evidence }>;
  findIntended(
    reference: Csl,
    deadline: number,
  ): Promise<{ candidates: RetrievedCandidate[]; evidence: Evidence }>;
}
export interface ScoringRules {
  version: string;
  calibration: "uncalibrated";
  unicode: string;
  icu: string;
  profile: Record<string, number>;
}
const { "doi.org": doiOrg, crossref } = defaultSearchSettings.sources;
// Version 1 records these limits; they are derived from the search operating
// defaults that Version 1 actually runs, so both cannot drift apart.
export const doiTracerLimits = Object.freeze({
  requestTimeoutMs: doiOrg.requestTimeoutMs,
  referenceDeadlineMs,
  doiRequestsPerSecond: 1000 / doiOrg.intervalMs,
  crossrefSingleRequestsPerSecond: 1000 / crossref.intervalMs,
  crossrefSearchIntervalMs: crossref.searchIntervalMs!,
  crossrefConcurrency: crossref.concurrency!,
  maxResponseBytes: 5242880,
  maxRetries: defaultSearchSettings.maxRetries,
  pool: "public",
  candidateBudget: 5,
});
export interface VerdictResult {
  kind: "verdict";
  verdict:
    | "correct"
    | "exists-with-deviations"
    | "doi-conflict"
    | "not-verifiable"
    | "mixed-citation"
    | "not-found";
  reference: StructuredReference;
  scoringRules: ScoringRules;
  searchStrategyVersion: string;
  searchConfiguration: Record<string, string | number>;
  identity: {
    kind:
      | "supplied-doi"
      | "supplied-identifier"
      | "independent-bibliography"
      | "unresolved"
      | "web-url"
      | "web-archive";
    candidateId?: string;
  };
  bestMatchId: string | null;
  candidates: Candidate[];
  evidence: Evidence[];
  reasons: (
    | "outside-coverage"
    | "doi-nonexistent"
    | "foreign-doi"
    | "mandatory-resolution-incomplete"
    | "metadata-unavailable"
    | "url-verification-incomplete"
    | "identity-unresolved"
    | "development-route-incomplete"
    | "identified"
    | "fields-differ"
    | "mixed-components"
    | "search-completed"
    | "ambiguous-identity"
    | "insufficient-search"
    | "url-unavailable"
    | "web-original-unavailable"
    | "sources-unavailable"
  )[];
  failedSources: SourceName[];
  retraction: "unknown" | "retracted";
  retractionEvidence?: RetractionEvidence[];
}
export const outside = new Set([
  "legislation",
  "bill",
  "regulation",
  "treaty",
  "hearing",
  "legal_case",
  "standard",
  "patent",
  "manuscript",
  "collection",
  "personal_communication",
  "interview",
  "speech",
  "broadcast",
  "motion_picture",
  "song",
  "musical_score",
  "performance",
  "event",
  "graphic",
  "figure",
  "map",
]);

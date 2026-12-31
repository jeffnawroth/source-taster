// SPDX-License-Identifier: AGPL-3.0-or-later
import type {
  Candidate,
  SourceEvidence,
  VerdictResult,
} from "@source-taster/contract-verification";
import {
  bookSearchOrder,
  issuedYear,
  textSearchOrder,
  transportFailures,
} from "@source-taster/core";

type Source = SourceEvidence["source"];
interface Pattern {
  source: Source | null;
  pattern: string;
}

const identifierFields = ["DOI", "ISBN", "URL", "PMID", "PMCID", "arXiv"];

// Describe the published comparisons. The pattern does not select or reject a
// Candidate and is never fed back into verification.
function candidatePattern(candidate: Candidate, strongField: number) {
  const compared = (field: string) =>
    candidate.fields.find((evidence) => evidence.field === field);
  const agrees = (field: string) => {
    const evidence = compared(field);
    return evidence?.agreement === true || evidence?.score?.fullAgreement;
  };
  const author = compared("author");
  const strongTitle = (compared("title")?.score?.value ?? -1) >= strongField;
  const strongAuthor = (author?.score?.value ?? -1) >= strongField;

  if (
    author?.reason === "missing-reference" ||
    author?.reason === "missing-candidate"
  )
    return "missing-creator";
  if (strongTitle && strongAuthor && agrees("issued"))
    return "title-year-author-match";
  if (candidate.identifiers?.length || identifierFields.some(agrees))
    return "identifier-match";
  if (strongTitle && !strongAuthor) return "title-only-near-match";
  if (agrees("container-title")) return "container-match";
  if (strongTitle && strongAuthor) return "title-author-match";
  if (strongAuthor) return "author-match";
  return undefined;
}

function coveragePatterns(outcome: VerdictResult): Pattern[] {
  const reasons = outcome.reasons;
  const { negativeCoverage, route } = outcome.searchConfiguration;
  // The text search names every responsible Data source in its evidence.
  const byText = outcome.searchConfiguration.textMatchRules !== undefined;
  const required: readonly string[] = !negativeCoverage
    ? []
    : byText
      ? textSearchOrder.filter((name) =>
          outcome.evidence.some((e) => e.source === name),
        )
      : route === "book"
        ? bookSearchOrder
        : ["openalex", "crossref"];
  const absenceSearch = reasons.includes("insufficient-search");
  const webIncomplete = reasons.includes("url-verification-incomplete");
  const patterns: Pattern[] = [];
  if (absenceSearch && required.length && !byText) {
    const { csl } = outcome.reference;
    if (!csl.author?.length)
      patterns.push({ source: null, pattern: "missing-creator" });
    if (!issuedYear(csl))
      patterns.push({
        source: null,
        pattern: "missing-year-for-negative-coverage",
      });
    if (!csl.title)
      patterns.push({
        source: null,
        pattern: "missing-title-for-negative-coverage",
      });
  }
  for (const evidence of outcome.evidence) {
    const { source, operation, reason, reasonDetail } = evidence;
    const requiredSource = required.some((name) => name === source);
    if (evidence.outcome === "unavailable") {
      if (reason === "after-source-failure") continue;
      if (
        requiredSource ||
        source === "doi.org" ||
        source === "url" ||
        source === "internetarchive" ||
        reasons.includes("sources-unavailable") ||
        !transportFailures.has(reason ?? "")
      )
        patterns.push({
          source,
          pattern:
            reasonDetail === "daily-search-cap-reached"
              ? "cap-reached"
              : "source-unavailable",
        });
    } else if (
      (evidence.outcome === "disabled" || evidence.outcome === "unsupported") &&
      ((absenceSearch &&
        requiredSource &&
        ["combined", "title", "authors-year"].includes(operation)) ||
        (webIncomplete && (source === "url" || source === "internetarchive")))
    ) {
      patterns.push({ source, pattern: "coverage-gap" });
    }
  }
  return patterns;
}

export function verdictPatterns(outcome: VerdictResult): Pattern[] {
  const patterns: Pattern[] = [];
  const identified = outcome.candidates.find(
    (candidate) => candidate.id === outcome.identity.candidateId,
  );
  const unresolved = outcome.reasons.some((reason) =>
    [
      "ambiguous-identity",
      "insufficient-search",
      "identity-unresolved",
      "mixed-components",
      "development-route-incomplete",
    ].includes(reason),
  );
  for (const candidate of identified
    ? [identified]
    : unresolved
      ? outcome.candidates
      : []) {
    const pattern = candidatePattern(
      candidate,
      outcome.scoringRules.profile.strongField ?? Infinity,
    );
    if (
      pattern ||
      identified ||
      candidate.identityAmbiguous ||
      outcome.reasons.includes("ambiguous-identity")
    )
      patterns.push({
        source: candidate.source,
        pattern:
          pattern ??
          (identified
            ? "identified-candidate"
            : "candidate-identity-unresolved"),
      });
  }
  if (outcome.reasons.includes("doi-nonexistent"))
    patterns.push({ source: "doi.org", pattern: "doi-nonexistent" });
  if (outcome.verdict === "not-verifiable") {
    patterns.push(...coveragePatterns(outcome));
    if (
      outcome.reasons.includes("identity-unresolved") &&
      outcome.evidence.some(
        (evidence) =>
          evidence.source === "doi.org" && evidence.outcome === "exists",
      )
    )
      patterns.push({
        source: "doi.org",
        pattern: "doi-exists-identity-unresolved",
      });
  }
  if (!patterns.length)
    for (const reason of outcome.reasons)
      patterns.push({ source: null, pattern: reason });
  if (!patterns.length)
    patterns.push({ source: null, pattern: "unattributed" });
  return patterns;
}

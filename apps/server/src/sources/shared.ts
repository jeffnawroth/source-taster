// SPDX-License-Identifier: AGPL-3.0-or-later
// Response handling shared by the article Data source adapters. A completed
// response that cannot be read is a data finding (invalid-metadata); any other
// unavailable evidence keeps its transport reason.
import type { Evidence, RetrievedCandidate } from "@source-taster/core";
import type { BatchResponse } from "./batch.ts";
import type { SourceTarget } from "./doi.ts";
export type SourceRequest = (
  source: Evidence["source"],
  url: URL,
  deadline: number,
  operation?: Evidence["operation"],
  format?: "json" | "atom",
) => Promise<{ body?: unknown; evidence: Evidence; cacheUntil?: number }>;
/** An identifier lookup sent in a shared batch (sources/batch.ts). */
export type SourceBatch = (
  source: Evidence["source"],
  operation: Evidence["operation"],
  value: string,
  deadline: number,
  untilSend: boolean,
  target: (ids: string[]) => SourceTarget,
  format?: "json" | "atom",
) => Promise<BatchResponse>;
/** The archives of old-scheme arXiv identifiers (archive/YYMMNNN). */
const arxivArchives = [
  "acc-phys",
  "adap-org",
  "alg-geom",
  "ao-sci",
  "astro-ph",
  "atom-ph",
  "bayes-an",
  "chao-dyn",
  "chem-ph",
  "cmp-lg",
  "comp-gas",
  "cond-mat",
  "cs",
  "dg-ga",
  "funct-an",
  "gr-qc",
  "hep-ex",
  "hep-lat",
  "hep-ph",
  "hep-th",
  "math",
  "math-ph",
  "mtrl-th",
  "nlin",
  "nucl-ex",
  "nucl-th",
  "patt-sol",
  "physics",
  "plasm-ph",
  "q-alg",
  "q-bio",
  "quant-ph",
  "solv-int",
  "supr-con",
];
const oldScheme = new RegExp(
  `^(?:${arxivArchives.join("|")})/(?:91(?:0[89]|1[0-2])|9[2-9](?:0[1-9]|1[0-2])|0[0-6](?:0[1-9]|1[0-2])|070[1-3])\\d{3}$`,
  "u",
);
/**
 * A version-free arXiv identifier in the form arXiv returns as its record
 * identifier. An identifier with an unknown archive makes arXiv answer the
 * whole request with an error (HTTP 400), so only these are batched. Only
 * for these does a complete answer without the record mean no record: arXiv
 * silently omits an old-scheme identifier with a subject class
 * (math.GT/0309136) or in upper case, although the record exists.
 */
export const batchableArxiv = (value: string) =>
  /^(?:(?:07(?:0[4-9]|1[0-2])|(?:0[89]|1[0-4])(?:0[1-9]|1[0-2]))\.\d{4}|(?:1[5-9]|[2-9]\d)(?:0[1-9]|1[0-2])\.\d{5})$/u.test(
    value,
  ) || oldScheme.test(value);
/** The request completed with HTTP 200, so its body can supply records. */
export const answered = (evidence: Evidence) =>
  evidence.reason === "response" && evidence.status === 200;
export const unreadable = (evidence: Evidence): Evidence => ({
  ...evidence,
  reason: evidence.reason === "response" ? "invalid-metadata" : evidence.reason,
});
const completed = (
  evidence: Evidence,
  outcome: "candidate" | "no-record",
): Evidence => ({ ...evidence, outcome, reason: undefined });
/** A record carrying a different identifier is never a match. */
export const mismatch = (evidence: Evidence) => ({
  evidence: {
    ...evidence,
    outcome: "unavailable" as const,
    reason: "identifier-mismatch",
  },
});
/** A completed lookup without a record, such as a 404. */
export const noRecord = (evidence: Evidence) => ({
  evidence: completed(evidence, "no-record"),
});
/**
 * A search page. A row that names no readable work, such as one without a
 * title, is left out; a page without any readable row is no answer. An empty
 * page is a completed empty result.
 */
export function searchResult(
  evidence: Evidence,
  records: unknown[] | undefined,
  project: (record: unknown) => RetrievedCandidate | null | undefined,
): { candidates: RetrievedCandidate[]; evidence: Evidence } {
  const candidates = (records ?? []).map(project).filter((c) => !!c);
  if (!answered(evidence) || !records || (records.length && !candidates.length))
    return { candidates: [], evidence: unreadable(evidence) };
  return {
    candidates,
    evidence: completed(
      evidence,
      candidates.length ? "candidate" : "no-record",
    ),
  };
}
/** An identifier lookup's record from a completed response. */
export function lookupResult(
  evidence: Evidence,
  candidate: RetrievedCandidate | null | undefined,
  identifies: (candidate: RetrievedCandidate) => boolean,
): { candidate?: RetrievedCandidate; evidence: Evidence } {
  if (!answered(evidence) || !candidate)
    return { evidence: unreadable(evidence) };
  if (!identifies(candidate)) return mismatch(evidence);
  return { candidate, evidence: completed(evidence, "candidate") };
}
/** Query text without any provider's query operators, quotes or filters. */
export const queryTerms = (text: string) =>
  text
    .normalize("NFC")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
const commonWords = new Set(
  "the and for from with that this into their between using und der die das des von les dans para vol volume press university journal proceedings conference international edited editors edition retrieved available accessed http https www".split(
    " ",
  ),
);
/** The distinctive words of a printed Reference, for word-list searches. */
export const searchWords = (text: string) =>
  [
    ...new Set(
      queryTerms(text)
        .toLowerCase()
        .split(" ")
        .filter(
          (w) => w.length > 3 && !/\p{N}/u.test(w) && !commonWords.has(w),
        ),
    ),
  ].slice(0, 30);
/** No request was needed: the text has no word this source could search. */
export const nothingToSearch = (source: Evidence["source"]) => ({
  candidates: [],
  evidence: {
    source,
    operation: "combined" as const,
    outcome: "no-record" as const,
    reason: "no-search-words",
    attempts: 0,
    durationMs: 0,
    observedAt: new Date().toISOString(),
  },
});
/**
 * A display name split into family and given names, at its comma or else at
 * its last token (OpenAlex, Semantic Scholar and arXiv supply no structured
 * names).
 */
export function displayName(name: string) {
  // "Meiners, Anna-Lena", but neither "Roe, Jr." nor "Academies of Sciences,
  // Engineering, and Medicine".
  const [, family, given] =
    /^((?:[^\s,]+\s+){0,2}[^\s,]+),\s*(?!(?:[Jj]r|[Ss]r|I{2,3}|IV|M\.?\s?D|P[Hh]\.?\s?D)(?![\p{L}\d]))(\p{Lu}[^\s,]*(?:\s+[^\s,]+){0,2})$/u.exec(
      name.trim(),
    ) ?? [];
  if (family && given) return { family, given };
  const parts = name.trim().split(/\s+/u);
  // "Berta Alphason M.A.": a degree is no family name. Initials stay, because
  // "Zhang Wei M." does not tell which of its names is the family name.
  if (parts.length > 2 && /^[BM]\.(?:A|D|S|Sc|Eng)\.$/u.test(parts.at(-1)!))
    parts.push(...parts.splice(-2, 1));
  return {
    family: parts.pop()!,
    ...(parts.length ? { given: parts.join(" ") } : {}),
  };
}

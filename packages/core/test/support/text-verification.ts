// SPDX-License-Identifier: AGPL-3.0-or-later
// Synthetic Data sources for the text rules (#535): no qualification metadata.
import assert from "node:assert/strict";
import type { BibliographicSource } from "../../src/bibliographic.ts";
import { developmentProfile } from "../../src/comparison.ts";
import { defaultSearchSettings } from "../../src/search-settings.ts";
import {
  createParser,
  type Csl,
  type StructuredReference,
} from "../../src/structuring.ts";
import { createTextVerification } from "../../src/text-verification.ts";
import type {
  CandidateDataSource,
  Evidence,
  RetrievedCandidate,
} from "../../src/verification.ts";

export const parser = createParser();
export function parse(text: string): StructuredReference {
  const { references } = parser.structure(text);
  assert.equal(references.length, 1, text);
  return references[0]!;
}

export const article =
  "Alphason, B., & Betamann, C. (2019). Synthetic lattice growth under slow cooling. Journal of Invented Materials, 14(3), 201–219.";
export const articleRecord: Csl = {
  type: "article-journal",
  title: "Synthetic lattice growth under slow cooling",
  author: [
    { family: "Alphason", given: "Berta" },
    { family: "Betamann", given: "Carl" },
  ],
  issued: { literal: "2019" },
  "container-title": "Journal of Invented Materials",
  volume: "14",
  issue: "3",
  page: "201-219",
  DOI: "10.5555/lattice.1",
};
type Outage = "http-error" | "rate-budget" | "timeout" | "no-words";
/** A record as a Data source projects it, with its received response. */
export type Found = Csl & { raw?: Record<string, unknown> };
type Answer = Found[] | Outage;

export async function verify(
  reference: StructuredReference,
  answers: Partial<Record<CandidateDataSource, Answer>> = {},
  options: {
    /** The resolver's answer, for every DOI or by DOI. */
    doi?: Evidence["outcome"] | ((doi: string) => Evidence["outcome"]);
    lookups?: Partial<Record<CandidateDataSource, Found>>;
    /** Answers of the follow-up title or author search. */
    followUp?: Found[];
    /** The answer to a lookup was no readable record. */
    unreadableLookup?: boolean;
    /** Data sources that the operator switched off. */
    disabled?: readonly CandidateDataSource[];
  } = {},
) {
  const calls: string[] = [];
  const evidence = (
    source: Evidence["source"],
    operation: Evidence["operation"],
    outcome: Evidence["outcome"],
    reason?: string,
  ): Evidence => ({
    source,
    operation,
    outcome,
    ...(reason ? { reason } : {}),
    attempts: 1,
    durationMs: 0,
    observedAt: new Date(0).toISOString(),
  });
  const record = (
    source: CandidateDataSource,
    { raw = {}, ...csl }: Found,
    origin: RetrievedCandidate["origin"],
  ): RetrievedCandidate => ({
    id: `${source}:${csl.DOI ?? csl.title}`,
    source,
    origin,
    retrievedAt: new Date(0).toISOString(),
    raw,
    csl,
  });
  const names = (
    ["crossref", "openlibrary", "googlebooks", "openalex"] as const
  ).filter((name) => !options.disabled?.includes(name));
  const sources: BibliographicSource[] = names.map((name) => ({
    name,
    identifiers: name === "openlibrary" ? ["isbn"] : ["doi"],
    lookup: (kind) => {
      calls.push(`${name}:${kind}`);
      const csl = options.lookups?.[name];
      return Promise.resolve({
        ...(csl ? { candidate: record(name, csl, "doi") } : {}),
        evidence: options.unreadableLookup
          ? evidence(name, kind, "unavailable", "invalid-metadata")
          : evidence(name, kind, csl ? "candidate" : "no-record"),
      });
    },
    search: ({ title }, kind) => {
      calls.push(`${name}:${kind}:${title ?? ""}`);
      const found = options.followUp ?? [];
      return Promise.resolve({
        candidates: found.map((csl) => record(name, csl, kind)),
        evidence: evidence(
          name,
          kind,
          found.length ? "candidate" : "no-record",
        ),
      });
    },
    searchText: (text) => {
      calls.push(`${name}:text:${text}`);
      const answer = answers[name] ?? [];
      return Promise.resolve(
        answer === "no-words"
          ? {
              candidates: [],
              evidence: evidence(
                name,
                "combined",
                "no-record",
                "no-search-words",
              ),
            }
          : typeof answer === "string"
            ? {
                candidates: [],
                evidence: evidence(name, "combined", "unavailable", answer),
              }
            : {
                candidates: answer.map((csl) => record(name, csl, "combined")),
                evidence: evidence(
                  name,
                  "combined",
                  answer.length ? "candidate" : "no-record",
                ),
              },
      );
    },
  }));
  const result = await createTextVerification({
    sources,
    resolver: {
      resolve: (doi) => {
        const { doi: answer = "exists" } = options;
        return Promise.resolve(
          evidence(
            "doi.org",
            "doi",
            typeof answer === "function" ? answer(doi) : answer,
          ),
        );
      },
    },
    now: () => 0,
    rules: {
      version: "synthetic",
      calibration: "uncalibrated",
      unicode: "synthetic",
      icu: "synthetic",
      profile: { ...developmentProfile },
    },
    parameters: developmentProfile,
    settings: defaultSearchSettings,
    settingsVersion: "synthetic",
  })(reference);
  const best = result.candidates.find((c) => c.id === result.bestMatchId);
  return {
    result,
    asked: calls.map((c) => c.split(":", 2).join(":")),
    calls,
    deviating: (best?.fields ?? [])
      .filter(
        (f) =>
          f.agreement === false || (f.score && !f.score.fullAgreement) || false,
      )
      .map((f) => f.field),
  };
}

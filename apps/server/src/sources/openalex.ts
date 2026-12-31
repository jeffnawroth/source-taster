// SPDX-License-Identifier: AGPL-3.0-or-later
import { issuedYear, normalizePmcid, normalizePmid } from "@source-taster/core";
import type {
  BibliographicSource,
  Csl,
  RetrievedCandidate,
} from "@source-taster/core";
import { z } from "zod";
import {
  displayName,
  lookupResult,
  noRecord,
  nothingToSearch,
  queryTerms,
  searchResult,
  searchWords,
  type SourceRequest,
} from "./shared.ts";
export const openalexOrigin = "https://api.openalex.org";
const record = z.object({
  id: z.string().regex(/^https:\/\/openalex\.org\/W\d+$/u),
  title: z.string().nullable().optional(),
  type: z.string().optional(),
  doi: z.string().nullable().optional(),
  is_retracted: z.boolean().nullable().optional(),
  publication_year: z.number().int().nullable().optional(),
  publication_date: z.string().nullable().optional(),
  ids: z
    .object({
      pmid: z.string().nullable().optional(),
      pmcid: z.string().nullable().optional(),
    })
    .optional(),
  authorships: z
    .array(
      z.object({ author: z.object({ display_name: z.string().nullable() }) }),
    )
    .optional(),
  primary_location: z
    .object({
      source: z
        .object({
          display_name: z.string().nullable().optional(),
          type: z.string().nullable().optional(),
        })
        .nullable()
        .optional(),
    })
    .nullable()
    .optional(),
  biblio: z
    .object({
      volume: z.string().nullable().optional(),
      issue: z.string().nullable().optional(),
      first_page: z.string().nullable().optional(),
      last_page: z.string().nullable().optional(),
    })
    .nullable()
    .optional(),
});
function project(
  body: unknown,
  origin: RetrievedCandidate["origin"],
  retrievedAt: string,
  bookMetadata = false,
): RetrievedCandidate | undefined {
  const parsed = record.safeParse(body);
  if (!parsed.success) return;
  const m = parsed.data;
  const primary = m.primary_location?.source;
  // PubMed or a university's repository only keeps a copy of an article: its
  // name says nothing about where the work appeared. A preprint or a thesis
  // appears there.
  const copied =
    primary?.type === "repository" &&
    m.type !== "preprint" &&
    m.type !== "dissertation";
  const hostName = copied ? undefined : primary?.display_name;
  const ebookHost =
    (m.type === "book" || m.type === "book-chapter") &&
    /\s+ebooks\s*$/iu.test(hostName ?? "");
  return {
    id: m.id,
    source: "openalex",
    origin,
    retrievedAt,
    raw: body,
    ...(m.is_retracted === true
      ? {
          retractionEvidence: {
            source: "openalex" as const,
            candidateId: m.id,
            observedAt: retrievedAt,
          },
        }
      : {}),
    csl: {
      ...(bookMetadata && m.type
        ? {
            type:
              m.type === "book-chapter"
                ? "chapter"
                : m.type === "article"
                  ? "article-journal"
                  : m.type,
          }
        : {}),
      ...(m.title ? { title: m.title } : {}),
      ...(m.doi ? { DOI: m.doi.replace(/^https?:\/\/doi\.org\//iu, "") } : {}),
      ...(m.ids?.pmid ? { PMID: normalizePmid(m.ids.pmid) } : {}),
      ...(m.ids?.pmcid ? { PMCID: normalizePmcid(m.ids.pmcid) } : {}),
      ...(m.authorships
        ? {
            author: m.authorships.flatMap(({ author }) =>
              author.display_name ? [displayName(author.display_name)] : [],
            ),
          }
        : {}),
      ...(hostName && !ebookHost ? { "container-title": hostName } : {}),
      ...(m.publication_date || m.publication_year
        ? {
            issued: {
              literal: m.publication_date ?? String(m.publication_year),
            },
          }
        : {}),
      ...(m.biblio?.volume ? { volume: m.biblio.volume } : {}),
      ...(m.biblio?.issue ? { issue: m.biblio.issue } : {}),
      ...(m.biblio?.first_page
        ? {
            page: [m.biblio.first_page, m.biblio.last_page]
              .filter(Boolean)
              .join("–"),
          }
        : {}),
    },
  };
}
export function openalexAdapter(
  request: SourceRequest,
  base: string,
  bookMetadata = false,
  apiKey?: string,
): BibliographicSource {
  const endpoint = (path: string) => {
    const url = new URL(path, base);
    if (apiKey && url.origin === openalexOrigin)
      url.searchParams.set("api_key", apiKey);
    return url;
  };
  return {
    name: "openalex",
    identifiers: ["doi", "pmid"],
    async lookup(kind, value, deadline) {
      if (kind !== "doi" && kind !== "pmid")
        return {
          evidence: {
            source: "openalex",
            operation: kind,
            outcome: "unsupported",
            reason: "identifier-capability-unavailable",
            durationMs: 0,
            attempts: 0,
            observedAt: new Date().toISOString(),
          },
        };
      const { body, evidence } = await request(
        "openalex",
        endpoint(`/works/${encodeURIComponent(`${kind}:${value}`)}`),
        deadline,
        kind,
      );
      if (evidence.reason === "response" && evidence.status === 404)
        return noRecord(evidence);
      const key = kind === "doi" ? "DOI" : kind === "pmid" ? "PMID" : "PMCID";
      return lookupResult(
        evidence,
        project(body, kind, evidence.observedAt, bookMetadata),
        (c) => c.csl[key]?.toLowerCase() === value.toLowerCase(),
      );
    },
    // DOI first (#390) lives in core: a DOI lookup that identifies the cited
    // work ends the Reference before any search. An unidentified DOI still
    // needs this search to establish the intended Source (ADR-0008 rule 2).
    async search(reference: Csl, kind, deadline) {
      const url = endpoint("/works");
      // Filter values cannot inject OpenAlex's comma/pipe/colon operators.
      const filters = [];
      if (kind !== "authors-year" && reference.title)
        filters.push(`title.search:${queryTerms(reference.title)}`);
      if (kind !== "title" && reference.author?.length)
        filters.push(
          `raw_author_name.search:${queryTerms(reference.author.map((a) => a.literal ?? [a.given, a.family].filter(Boolean).join(" ")).join(" "))}`,
        );
      const year = issuedYear(reference);
      if (kind !== "title" && year) filters.push(`publication_year:${year}`);
      url.searchParams.set("filter", filters.join(","));
      url.searchParams.set("per_page", "5");
      const { body, evidence } = await request("openalex", url, deadline, kind);
      const parsed = z
        .object({ results: z.array(z.unknown()) })
        .safeParse(body);
      return searchResult(evidence, parsed.data?.results, (m) =>
        project(m, kind, evidence.observedAt, bookMetadata),
      );
    },
    async searchText(text, deadline) {
      const words = searchWords(text);
      if (!words.length) return nothingToSearch("openalex");
      const url = endpoint("/works");
      url.searchParams.set("filter", `title.search:${words.join("|")}`);
      url.searchParams.set("per_page", "10");
      const { body, evidence } = await request(
        "openalex",
        url,
        deadline,
        "combined",
      );
      const parsed = z
        .object({ results: z.array(z.unknown()) })
        .safeParse(body);
      return searchResult(evidence, parsed.data?.results, (m) =>
        project(m, "combined", evidence.observedAt, bookMetadata),
      );
    },
  };
}

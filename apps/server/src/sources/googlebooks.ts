// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  issuedYear,
  normalizeIsbn,
  type BibliographicSource,
  type Evidence,
  type RetrievedCandidate,
  type QueryKind,
  type Csl,
} from "@source-taster/core";
import { z } from "zod";
import {
  answered,
  displayName,
  mismatch,
  nothingToSearch,
  queryTerms,
  unreadable,
  type SourceRequest,
} from "./shared.ts";
const volume = z.object({
  id: z.string().regex(/^[\w-]+$/u),
  volumeInfo: z.object({
    title: z.string(),
    subtitle: z.string().optional(),
    authors: z.array(z.string()).optional(),
    publishedDate: z.string().optional(),
    publisher: z.string().optional(),
    industryIdentifiers: z
      .array(z.object({ type: z.string(), identifier: z.string() }))
      .optional(),
  }),
});
const response = z.object({
  totalItems: z.number().int().nonnegative(),
  items: z.array(volume).optional(),
});
function project(
  m: z.infer<typeof volume>,
  origin: RetrievedCandidate["origin"],
  retrievedAt: string,
  exactIsbn?: string,
): RetrievedCandidate {
  const v = m.volumeInfo;
  const isbns = (v.industryIdentifiers ?? [])
    .filter((i) => ["ISBN_10", "ISBN_13"].includes(i.type))
    .map((i) => normalizeIsbn(i.identifier))
    .filter((i): i is string => !!i);
  const isbn = exactIsbn ?? (new Set(isbns).size === 1 ? isbns[0] : undefined);
  return {
    id: `googlebooks:${m.id}`,
    source: "googlebooks",
    origin,
    retrievedAt,
    raw: null,
    csl: {
      type: "book",
      title: [v.title, v.subtitle].filter(Boolean).join(": "),
      ...(v.authors
        ? {
            author: v.authors.map(displayName),
          }
        : {}),
      ...(v.publishedDate ? { issued: { literal: v.publishedDate } } : {}),
      ...(v.publisher ? { publisher: v.publisher } : {}),
      ...(isbn ? { ISBN: isbn } : {}),
    },
  };
}
// Quoted Google terms cannot introduce another field/operator into the query.
const quoted = (value: string) => `"${value.replace(/["\\]/gu, " ")}"`;
// Keep only exact positive ISBN results, with no Check or Owner association.
const isbnCache = new Map<
  string,
  {
    items: z.infer<typeof volume>[];
    evidence: Evidence;
    until: number;
    timer: ReturnType<typeof setTimeout>;
  }
>();
function evict(key: string) {
  clearTimeout(isbnCache.get(key)?.timer);
  isbnCache.delete(key);
}
export function googlebooksAdapter(
  request: SourceRequest,
  base: string,
  allowed: (deadline: number) => Promise<boolean>,
  now: () => number,
): BibliographicSource {
  async function retrieve(
    query: string,
    kind: QueryKind | "isbn",
    deadline: number,
    limit = 5,
  ) {
    const url = new URL("/books/v1/volumes", base);
    url.searchParams.set("q", query);
    url.searchParams.set("maxResults", String(limit));
    url.searchParams.set("printType", "books");
    const { body, evidence, cacheUntil } = await request(
      "googlebooks",
      url,
      deadline,
      kind,
    );
    const parsed = response.safeParse(body);
    if (
      !answered(evidence) ||
      !parsed.success ||
      (parsed.data.totalItems > 0 && !parsed.data.items?.length)
    )
      return { items: [], evidence: unreadable(evidence) };
    return {
      items: (parsed.data.items ?? []).slice(0, limit),
      cacheUntil,
      evidence: {
        ...evidence,
        outcome: parsed.data.items?.length
          ? ("candidate" as const)
          : ("no-record" as const),
        reason: undefined,
      },
    };
  }
  return {
    name: "googlebooks",
    identifiers: ["isbn"],
    async lookup(_kind, value, deadline) {
      const key = `${base}/${value}`;
      const cached = isbnCache.get(key);
      let exact: z.infer<typeof volume>[];
      let evidence: Evidence;
      if (cached && cached.until > now()) {
        if (!(await allowed(deadline))) {
          evict(key);
          return {
            evidence: {
              source: "googlebooks",
              operation: "isbn",
              outcome: "unavailable",
              reason: "request-unavailable",
              attempts: 0,
              durationMs: 0,
              observedAt: new Date(now()).toISOString(),
            },
          };
        }
      }
      if (cached && cached.until > now()) {
        exact = cached.items;
        evidence = { ...cached.evidence, attempts: 0, durationMs: 0 };
      } else {
        const response = await retrieve(`isbn:${value}`, "isbn", deadline);
        evidence = response.evidence;
        if (evidence.outcome !== "candidate") return { evidence };
        exact = response.items.filter((m) =>
          m.volumeInfo.industryIdentifiers?.some(
            (i) =>
              ["ISBN_10", "ISBN_13"].includes(i.type) &&
              normalizeIsbn(i.identifier) === value,
          ),
        );
        if (!exact.length) return mismatch(evidence);
        const until = response.cacheUntil;
        if (until !== undefined && until > now()) {
          evict(key);
          if (isbnCache.size >= 32) evict(isbnCache.keys().next().value!);

          const timer = setTimeout(() => evict(key), until - now()).unref();
          isbnCache.set(key, { items: exact, evidence, until, timer });
        }
      }
      const candidate = project(exact[0]!, "isbn", evidence.observedAt, value);
      const alternatives = [...new Set(exact.map((m) => m.id))].slice(1);
      if (alternatives.length) candidate.identityAmbiguous = true;
      return {
        candidate,
        evidence: {
          ...evidence,
          ...(alternatives.length
            ? {
                identifierAmbiguity: alternatives.map(
                  (id) => `googlebooks:${id}`,
                ),
              }
            : {}),
        },
      };
    },
    async search(reference: Csl, kind, deadline) {
      const terms = [];
      if (kind !== "authors-year" && reference.title)
        terms.push(`intitle:${quoted(reference.title)}`);
      if (kind !== "title") {
        for (const a of reference.author ?? [])
          terms.push(
            `inauthor:${quoted(a.literal ?? [a.given, a.family].filter(Boolean).join(" "))}`,
          );
        // Google Books has no publication-year filter: include a plain query term.
        const year = issuedYear(reference);
        if (year) terms.push(year);
      }
      const { items, evidence } = await retrieve(
        terms.join(" "),
        kind,
        deadline,
      );
      return {
        candidates:
          evidence.outcome === "candidate"
            ? items.map((m) => project(m, kind, evidence.observedAt))
            : [],
        evidence,
      };
    },
    async searchText(text, deadline) {
      // Plain lower-case words cannot form an operator such as OR or intitle:.
      const query = queryTerms(text).toLowerCase().slice(0, 300).trim();
      if (!query) return nothingToSearch("googlebooks");
      const { items, evidence } = await retrieve(
        query,
        "combined",
        deadline,
        10,
      );
      return {
        candidates:
          evidence.outcome === "candidate"
            ? items.map((m) => project(m, "combined", evidence.observedAt))
            : [],
        evidence,
      };
    },
  };
}

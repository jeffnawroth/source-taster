// SPDX-License-Identifier: AGPL-3.0-or-later
import { issuedYear } from "@source-taster/core";
import type {
  BibliographicSource,
  DataSource,
  QueryKind,
  RetrievedCandidate,
  SourcePage,
} from "@source-taster/core";
import { searchResult, type SourceRequest } from "./shared.ts";
import { z } from "zod";
// Without the reference lists and licences a page is a tenth of the size.
const projectedFields = [
  "DOI",
  "URL",
  "ISBN",
  "type",
  "title",
  "subtitle",
  "author",
  "editor",
  "container-title",
  "short-container-title",
  "issued",
  "published",
  "published-print",
  "published-online",
  "volume",
  "issue",
  "page",
  "article-number",
  "publisher",
  "updated-by",
].join(",");
export function crossrefAdapter(
  request: SourceRequest,
  base: string,
  source: DataSource,
  project: (
    body: unknown,
    origin: RetrievedCandidate["origin"],
    observedAt: string,
  ) => RetrievedCandidate | null,
): BibliographicSource {
  const updates = z.object({
    "updated-by": z.array(z.object({ type: z.string() })).optional(),
  });
  const identified = (c: RetrievedCandidate): RetrievedCandidate => {
    const id = `crossref:${c.id}`;
    const parsed = updates.safeParse(c.raw);
    // updated-by describes notices about this Source. update-to describes
    // the Source a notice updates and does not retract the notice itself.
    const retracted =
      parsed.success &&
      parsed.data["updated-by"]?.some((update) => update.type === "retraction");
    return {
      ...c,
      id,
      ...(retracted
        ? {
            retractionEvidence: {
              source: "crossref",
              candidateId: id,
              observedAt: c.retrievedAt,
            },
          }
        : {}),
    };
  };
  async function page(url: URL, kind: QueryKind, deadline: number): SourcePage {
    const { body, evidence } = await request("crossref", url, deadline, kind);
    const parsed = z
      .object({ message: z.object({ items: z.array(z.unknown()) }) })
      .safeParse(body);
    const result = searchResult(evidence, parsed.data?.message.items, (m) =>
      project(m, kind, evidence.observedAt),
    );
    return { ...result, candidates: result.candidates.map(identified) };
  }
  return {
    name: "crossref",
    identifiers: ["doi"],
    async lookup(_kind, value, deadline) {
      const response = await source.lookupDoi(value, deadline);
      return {
        ...response,
        ...(response.candidate
          ? { candidate: identified(response.candidate) }
          : {}),
      };
    },
    async search(reference, kind, deadline) {
      const url = new URL("/works", base);
      const authors = (reference.author ?? [])
        .map((a) => a.literal ?? [a.given, a.family].filter(Boolean).join(" "))
        .join(" ");
      if (kind === "combined")
        url.searchParams.set(
          "query.bibliographic",
          [reference.title, authors, reference.issued?.literal]
            .filter(Boolean)
            .join(" "),
        );
      else if (kind === "title")
        url.searchParams.set("query.title", reference.title!);
      else {
        url.searchParams.set("query.author", authors);
        const year = issuedYear(reference);
        if (year)
          url.searchParams.set(
            "filter",
            `from-pub-date:${year}-01-01,until-pub-date:${year}-12-31`,
          );
      }
      url.searchParams.set("rows", "5");
      return page(url, kind, deadline);
    },
    searchText(text, deadline) {
      const url = new URL("/works", base);
      url.searchParams.set("query.bibliographic", text.slice(0, 1000));
      url.searchParams.set("rows", "10");
      url.searchParams.set("select", projectedFields);
      return page(url, "combined", deadline);
    },
  };
}

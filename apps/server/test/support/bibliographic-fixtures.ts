// SPDX-License-Identifier: AGPL-3.0-or-later
// Source HTTP edge only. Recorded metadata plus explicitly synthetic witnesses.
import { createServer } from "node:http";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
export async function startBibliographicFixtures() {
  const recorded: unknown = JSON.parse(
    await readFile(
      new URL(
        "../fixtures/bibliographic/openalex-nphys1170.json",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://fixture");
    res.setHeader("content-type", "application/json");
    // Europe PMC is asked only for a PMID; no witness has a record there.
    if (url.pathname === "/europepmc/webservices/rest/search") {
      res.end(JSON.stringify({ hitCount: 0, resultList: { result: [] } }));
      return;
    }
    if (url.pathname !== "/works") {
      res.writeHead(404);
      res.end("{}");
      return;
    }
    // The text search sends the words of the Reference joined by "|" (#535).
    const words = new Set(
      (url.searchParams.get("filter") ?? "")
        .replace(/^title\.search:/u, "")
        .split("|"),
    );
    const asks = (title: string) =>
      title
        .toLowerCase()
        .split(" ")
        .every((word) => words.has(word));
    const work = (
      id: number,
      title: string,
      author?: string,
      rest: Record<string, unknown> = {},
    ) => ({
      id: `https://openalex.org/W${id}`,
      title,
      publication_year: 2021,
      ...(author
        ? { authorships: [{ author: { display_name: author } }] }
        : {}),
      ...rest,
    });
    const inJournal = {
      primary_location: { source: { display_name: "Synthetic Journal" } },
      biblio: { volume: "1" },
    };
    // OpenAlex, a source required for absence (ADR-0007 #394 amendment),
    // fails for the synthetic required-outage witness.
    if (asks("Synthetic required outage article")) {
      res.writeHead(503);
      res.end("{}");
      return;
    }
    let results: unknown[] = [];
    if (asks("Measured measurement")) results = [recorded];
    // One work has the title, another the authors and numbers.
    if (asks("Synthetic mixed citation article"))
      results = [
        work(77001, "ZZZZZZZZZZZZZZZZZ", "B Beta", {
          ...inJournal,
          biblio: { volume: "1", first_page: "1", last_page: "2" },
        }),
        work(77004, "Synthetic mixed citation article", "G Gamma", {
          publication_year: 2015,
        }),
      ];
    // Two works of the printed author in the printed volume, neither of them
    // under the printed title.
    if (asks("Synthetic ambiguous article"))
      results = [
        work(77002, "Unclear first witness", "A Alpha", {
          ...inJournal,
          doi: "10.5555/ambiguous-one",
        }),
        work(77003, "Unclear second witness", "A Alpha", {
          ...inJournal,
          doi: "10.5555/ambiguous-two",
        }),
      ];
    if (asks("Synthetic retracted article"))
      results = [
        work(77901, "Synthetic retracted article", "A Alpha", {
          is_retracted: true,
        }),
      ];
    if (asks("Source link witness"))
      results = [work(77902, "Source link witness", "A Alpha")];
    if (asks("Workspace tied article"))
      results = [
        work(82001, "Workspace tied article", undefined, {
          doi: "10.5555/workspace-tied",
        }),
        work(82002, "Workspace tied article", "A WorkspaceTie", {
          doi: "10.5555/workspace-tied",
        }),
      ];
    if (asks("Workspace ranked article"))
      results = [
        work(82011, "ZZZZZZZZZZZZZZZZZZZZZZZZ", "Z Zed"),
        work(82012, "Workspace ranked article", "Z Zed"),
        work(82013, "Workspace ranked article", "R WorkspaceRanked"),
      ];
    res.end(JSON.stringify({ results }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("fixture-address");
  return {
    env: {
      SOURCE_TASTER_BIBLIOGRAPHIC_PREVIEW: "uncalibrated",
      SOURCE_TASTER_OPENALEX_ENABLED: "true",
      SOURCE_TASTER_OPENALEX_BASE_URL: `http://127.0.0.1:${address.port}`,
      SOURCE_TASTER_EUROPEPMC_ENABLED: "true",
      SOURCE_TASTER_EUROPEPMC_BASE_URL: `http://127.0.0.1:${address.port}`,
    },
    stop: () =>
      new Promise<void>((resolve, reject) => {
        server.close((e) => (e ? reject(e) : resolve()));
        server.closeAllConnections();
      }),
  };
}

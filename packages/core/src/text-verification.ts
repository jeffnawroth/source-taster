// SPDX-License-Identifier: AGPL-3.0-or-later
// Search with the whole printed Reference and derive the Verdict from the
// text (#535, ADR-0007, ADR-0008). No I/O here.
import {
  failed,
  identifierKeys,
  identifierRoutes,
  identityGroup,
  normalizers,
  normalizePmcid,
  normalizePmid,
  sourceExhausted,
  type BibliographicSource,
  type IdentifierKind,
} from "./bibliographic.ts";
import {
  compare,
  comparisonLimits,
  normalizeDoi,
  overallScore,
  type ComparisonProfile,
  type FieldComparison,
} from "./comparison.ts";
import { normalizeIsbn } from "./isbn.ts";
import {
  flattenSearchSettings,
  type SearchSettings,
} from "./search-settings.ts";
import { doiReadings, type StructuredReference } from "./structuring.ts";
import {
  authorsPrinted,
  blocksNotFound,
  joined,
  matchText,
  plain,
  nearMatchAgreement,
  printed,
  printsTitle,
  recordYears,
  textMatchRules,
  titleExplained,
  withoutAddresses,
  wordingOf,
  type Detail,
  type PrintedReference,
  type TextMatch,
} from "./text-match.ts";
import {
  doiTracerLimits,
  outside,
  type CandidateDataSource,
  type DoiResolver,
  type Evidence,
  type RetrievedCandidate,
  type ScoringRules,
  type VerdictResult,
} from "./verification.ts";

export const textVerdictRules = "text-verdict-535-4";
export const textSearchStrategy = "text-search-535-4";
const catalogues: readonly CandidateDataSource[] = [
  "openlibrary",
  "googlebooks",
];
// OpenAlex is asked last: its daily search allowance is the scarcest.
export const textSearchOrder: readonly CandidateDataSource[] = [
  "crossref",
  ...catalogues,
  "openalex",
];
export const textSearchConfiguration = Object.freeze({
  referenceDeadlineMs: doiTracerLimits.referenceDeadlineMs,
  maxResponseBytes: doiTracerLimits.maxResponseBytes,
  candidateBudget: doiTracerLimits.candidateBudget,
  ...comparisonLimits,
  query: "whole-reference-text",
  providerOrder: textSearchOrder.join(","),
  identifierOrder: "DOI,ISBN,PMID",
  titleQuery: "crossref-when-only-the-title-contradicts",
  negativeCoverage:
    "contribution-only;crossref-and-openalex;catalogues-unless-journal-article",
  nearMatchAgreement,
  textMatchRules,
});
interface Judged {
  candidate: RetrievedCandidate;
  match: TextMatch;
  identifiers: string[];
  /** Exact, and the record explains every word of the parsed title. */
  settles: boolean;
}
const rank = (j: Judged) =>
  (j.settles ? 16 : 0) +
  (j.match.exact ? 8 : 0) +
  (j.match.identified ? 4 : 0) +
  (j.match.near ? 2 : 0) +
  (j.match.title + j.match.agreeing / 4) / 2;
/** The parsed title and the record's title are parts of one printed title. */
const sameTitle = (
  { reference, candidate, score }: FieldComparison,
  record: RetrievedCandidate,
) => {
  const [a, b] = [reference, candidate].map((t) => joined(String(t)));
  return (
    b!.includes(a!) ||
    ((a!.includes(b!) || (score?.value ?? 0) >= 50000000) &&
      titleExplained(String(reference), record))
  );
};
/**
 * The year read as the publication year is one the record gives. A page
 * number or a year of the title that the parser took for it does not count.
 */
const yearAgrees = (
  { csl }: StructuredReference,
  print: PrintedReference,
  record: RetrievedCandidate,
) => {
  const year = /(?<!\d)[12]\d{3}(?!\d)/u.exec(csl.issued?.literal ?? "")?.[0];
  return (
    !year ||
    recordYears(record).includes(year) ||
    print.pages.has(year) ||
    !!record.csl.title?.includes(year)
  );
};
const differs = (f: FieldComparison) =>
  f.agreement === false ||
  (!!f.score && !f.score.fullAgreement) ||
  (f.reason === "unweighted" &&
    f.agreement !== true &&
    typeof f.reference === "string" &&
    typeof f.candidate === "string" &&
    (f.field === "PMID"
      ? normalizePmid(f.reference) !== normalizePmid(f.candidate)
      : f.field === "PMCID"
        ? normalizePmcid(f.reference) !== normalizePmcid(f.candidate)
        : f.field === "ISBN"
          ? (normalizeIsbn(f.reference) ?? f.reference) !==
            (normalizeIsbn(f.candidate) ?? f.candidate)
          : f.field !== "URL" && f.reference !== f.candidate));

export function createTextVerification(ports: {
  resolver: DoiResolver;
  sources: BibliographicSource[];
  now(): number;
  rules: ScoringRules;
  parameters: ComparisonProfile;
  settings: SearchSettings;
  settingsVersion: string;
}) {
  return async (
    reference: StructuredReference,
    execution?: { startedAt: number },
  ): Promise<VerdictResult> => {
    const deadline =
      (execution?.startedAt ?? ports.now()) +
      doiTracerLimits.referenceDeadlineMs;
    const {
      text,
      query,
      titleSearched,
      courtDecision,
      contribution,
      journalArticle,
    } = wordingOf(reference);
    const print = printed(text, reference.csl);
    const responsible = textSearchOrder.filter(
      (name) => !catalogues.includes(name) || !journalArticle,
    );
    const sources = new Map(
      ports.sources
        .filter((s) => responsible.includes(s.name))
        .map((s) => [s.name, s]),
    );
    const result: VerdictResult = {
      kind: "verdict",
      verdict: "not-verifiable",
      reference,
      scoringRules: {
        ...ports.rules,
        version: `${ports.rules.version}-${textVerdictRules}`,
      },
      searchStrategyVersion: `${textSearchStrategy}-${[...sources.keys()].join("-")}-settings-${ports.settingsVersion}`,
      searchConfiguration: {
        ...textSearchConfiguration,
        ...flattenSearchSettings(ports.settings),
        enabledSources: [...sources.keys()].join(","),
      },
      identity: { kind: "unresolved" },
      bestMatchId: null,
      candidates: [],
      evidence: [],
      reasons: ["insufficient-search"],
      failedSources: [],
      retraction: "unknown",
    };
    if (courtDecision || outside.has(reference.csl.type ?? "")) {
      result.reasons = ["outside-coverage"];
      return result;
    }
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
    const judged: Judged[] = [];
    const exhausted = new Set<CandidateDataSource>();
    /** Sources whose search completed for this Reference. */
    const searched = new Set<CandidateDataSource>();
    let findingOpen = false;
    function attempted(evidence: Evidence) {
      result.evidence.push(evidence);
      if (evidence.outcome !== "unavailable") return;
      if (!failed(evidence)) findingOpen = true;
      else if (sourceExhausted.has(evidence.reason!))
        exhausted.add(evidence.source as CandidateDataSource);
    }
    function add(candidate: RetrievedCandidate, identifier?: string) {
      const known = judged.find(
        (j) =>
          j.candidate.source === candidate.source &&
          j.candidate.id === candidate.id,
      );
      if (known) {
        if (identifier) known.identifiers.push(identifier);
        return known;
      }
      const match = matchText(print, candidate);
      const { title } = reference.csl;
      const entry = {
        candidate,
        match,
        settles: match.exact && (!title || titleExplained(title, candidate)),
        identifiers: identifier ? [identifier] : [],
      };
      judged.push(entry);
      return entry;
    }
    const best = (among = judged) =>
      among
        .filter((j) => j.match.identified)
        .sort((a, b) => rank(b) - rank(a))[0];
    const sameWork = (a: Judged, b: Judged) =>
      identityGroup(
        a.candidate,
        judged.map((j) => j.candidate),
      ).members.has(b.candidate);

    // A line break may cut a printed DOI. Where the text allows several forms,
    // the one that exists counts, and none of them proves a false DOI.
    let doi = reference.csl.DOI ? normalizeDoi(reference.csl.DOI) : undefined;
    const readings = doi
      ? doiReadings(reference.originalText).map(normalizeDoi)
      : [];
    const dois = doi && !readings.includes(doi) ? [doi] : readings;
    let resolution: Evidence | undefined;
    for (const reading of dois) {
      const answer = await ports.resolver.resolve(reading, deadline);
      result.evidence.push(answer);
      if (answer.outcome === "exists") doi = reading;
      if (answer.outcome !== "nonexistent" || !resolution) resolution = answer;
      if (answer.outcome === "exists") break;
    }
    const nonexistent =
      resolution?.outcome === "nonexistent" && dois.length === 1;
    if (resolution?.outcome === "nonexistent" && !nonexistent) doi = undefined;
    // No Data source of this search looks these identifiers up, so the work
    // they name stays open.
    let unsupportedIdentifier =
      !!(reference.csl.PMCID || reference.csl.arXiv) ||
      /\bPMC\d{4,}|\barXiv:?\s*(?:\d{4}\.\d{4,5}|[a-z-]+\/\d{7})/iu.test(text);
    async function lookup(kind: IdentifierKind, raw: string | undefined) {
      if (!raw) return;
      const value =
        kind === "doi" ? raw : normalizers[identifierKeys[kind]](raw);
      if (!value) {
        unsupportedIdentifier = true;
        return;
      }
      let routed = false;
      for (const name of identifierRoutes[kind]) {
        // An identifier may name a catalogue the text alone would not ask.
        const source = ports.sources.find((s) => s.name === name);
        if (!source?.identifiers.includes(kind)) continue;
        routed = true;
        if (exhausted.has(name)) {
          attempted(note(name, kind, "unavailable", "after-source-failure"));
          continue;
        }
        const response = await source.lookup(kind, value, deadline);
        attempted(response.evidence);
        if (!response.candidate) continue;
        if (add(response.candidate, `${kind}:${value}`).settles) return;
      }
      if (!routed) unsupportedIdentifier = true;
    }
    if (doi && !nonexistent) await lookup("doi", doi);
    if (!best()) await lookup("isbn", reference.csl.ISBN);
    if (!best()) await lookup("pmid", reference.csl.PMID);
    // The DOI's own record describes another work than the printed text.
    const supplied = judged.filter((j) =>
      j.identifiers.some((i) => i.startsWith("doi:")),
    );
    const foreignDoi =
      supplied.length > 0 &&
      supplied.every((j) => !j.match.identified && !j.match.near);

    async function search(name: CandidateDataSource) {
      const source = sources.get(name);
      if (!source?.searchText) return;
      if (exhausted.has(name)) {
        attempted(
          note(name, "combined", "unavailable", "after-source-failure"),
        );
        return;
      }
      const response = await source.searchText(query, deadline);
      attempted(response.evidence);
      for (const candidate of response.candidates) add(candidate);
      // A search without words to search for never ran.
      if (
        ["candidate", "no-record"].includes(response.evidence.outcome) &&
        response.evidence.reason !== "no-search-words"
      )
        searched.add(name);
    }
    if (!best() && text)
      for (const name of textSearchOrder) {
        const found = best();
        // A catalogue may still hold the subtitle that a record leaves out.
        // A record without the printed first author may be another work.
        if (
          found &&
          (found.settles ||
            // The surname alone may be another author's.
            (name === "openalex" &&
              found.match.firstAuthor &&
              found.match.agreeing > 1))
        )
          break;
        // A DOI that does not exist decides the Verdict; one search still
        // shows the work that was probably meant.
        if (nonexistent && name !== "crossref") break;
        await search(name);
      }

    // Mixed citation: one work's title with another work's authors. A record
    // whose title is only part of the printed one supplies no title.
    const wholeTitle = (j: Judged) =>
      j.match.titleWords >= 5 ||
      plain(reference.csl.title) === plain(j.candidate.csl.title);
    const mixedComponents = () => {
      const titles = judged.filter(
        (j) =>
          j.match.title >= 0.95 &&
          j.match.details.title === "agrees" &&
          j.match.titleWords >= 3 &&
          wholeTitle(j) &&
          j.match.named &&
          !j.match.anyAuthor &&
          // The same year, volume and page: the cited work, whose record
          // names its authors differently.
          j.match.agreeing < 3,
      );
      const others = judged.filter(
        (j) =>
          j.match.title < 0.5 &&
          j.match.firstAuthor &&
          j.match.everyAuthor &&
          j.match.agreeing >= 3,
      );
      for (const other of others)
        for (const title of titles)
          if (!sameWork(title, other)) return { title, other };
      return undefined;
    };
    /** The best record has both the printed title and its first author. */
    const settled = () => {
      const found = best()?.match;
      return !!found && found.title >= 0.9 && found.firstAuthor;
    };
    const missing =
      settled() || nonexistent || mixedComponents()
        ? undefined
        : judged.some(
              (j) =>
                j.match.title < 0.5 &&
                j.match.firstAuthor &&
                j.match.agreeing >= 3,
            ) && reference.csl.title
          ? ("title" as const)
          : judged.some(
                (j) =>
                  j.match.title >= 0.95 &&
                  j.match.details.title === "agrees" &&
                  j.match.titleWords >= 3 &&
                  j.match.named &&
                  !j.match.anyAuthor,
              ) && reference.csl.author?.length
            ? ("authors-year" as const)
            : undefined;
    const crossref = sources.get("crossref");
    if (missing && crossref?.search && !exhausted.has("crossref")) {
      const { title, author, ...rest } = reference.csl;
      const response = await crossref.search(
        {
          ...rest,
          ...(title ? { title: withoutAddresses(title) } : {}),
          ...(author
            ? {
                author: author.map((name) =>
                  Object.fromEntries(
                    Object.entries(name).map(
                      ([key, value]: [string, string]) => [
                        key,
                        withoutAddresses(value),
                      ],
                    ),
                  ),
                ),
              }
            : {}),
        },
        missing,
        deadline,
      );
      attempted(response.evidence);
      for (const candidate of response.candidates) add(candidate);
    }

    const mixed = mixedComponents();
    const chosen = best();
    const chosenFields = chosen && fieldsOf(chosen);
    const required = responsible.every((name) => searched.has(name));
    const openMatch = judged.some((j) => blocksNotFound(j.match));
    const mandatory = !doi || resolution!.outcome === "exists" || nonexistent;
    const attempts = result.evidence.filter(
      (e) => !["skipped", "disabled", "unsupported"].includes(e.outcome),
    );
    if (nonexistent) {
      result.verdict = "doi-conflict";
      result.reasons = ["doi-nonexistent"];
    } else if (
      foreignDoi &&
      chosen &&
      chosen.match.title >= 0.9 &&
      chosen.match.firstAuthor &&
      chosen.candidate.csl.DOI &&
      !dois.includes(normalizeDoi(chosen.candidate.csl.DOI))
    ) {
      result.verdict = "doi-conflict";
      result.reasons = ["foreign-doi"];
    } else if (!mandatory && !chosen)
      result.reasons = attempts.every(failed)
        ? ["sources-unavailable", "mandatory-resolution-incomplete"]
        : ["mandatory-resolution-incomplete"];
    else if (mixed && !settled()) {
      result.verdict = "mixed-citation";
      result.reasons = ["mixed-components"];
    } else if (chosen) {
      await confirm(chosen, chosenFields!);
      const deviates = chosenFields!.some(differs);
      result.verdict = deviates ? "exists-with-deviations" : "correct";
      result.reasons = [deviates ? "fields-differ" : "identified"];
    } else if (attempts.length && attempts.every(failed))
      result.reasons = ["sources-unavailable"];
    else if (doi) result.reasons = ["identity-unresolved"];
    else if (openMatch) result.reasons = ["ambiguous-identity"];
    else if (result.evidence.some(failed) || findingOpen)
      result.reasons = ["insufficient-search"];
    else if (!contribution) result.reasons = ["outside-coverage"];
    else if (required && titleSearched && !unsupportedIdentifier) {
      result.verdict = "not-found";
      result.reasons = ["search-completed"];
    }

    present();
    return result;

    /**
     * ADR-0008 amendment (#484): a cited detail the record lacks must not be
     * contradicted by the other DOI source's record of the same DOI.
     */
    async function confirm(entry: Judged, fields: FieldComparison[]) {
      const key =
        entry.candidate.csl.DOI && normalizeDoi(entry.candidate.csl.DOI);
      const author = fields.find((f) => f.field === "author");
      // A named author needs a record that names one (#535).
      const unnamed =
        !entry.match.named && author && author.reference !== null
          ? author
          : undefined;
      if (unnamed) unnamed.agreement = false;
      if (!key || fields.some((f) => f !== unnamed && differs(f))) return;
      const unchecked = fields.filter(
        (f) =>
          ["issued", "container-title", "volume", "issue", "page"].includes(
            f.field,
          ) &&
          f.reference !== null &&
          !f.score &&
          f.agreement === undefined,
      );
      if (!unchecked.length && !unnamed) return;
      const sameDoi = (c: RetrievedCandidate) =>
        c.source !== entry.candidate.source &&
        identifierRoutes.doi.includes(c.source) &&
        !c.identityAmbiguous &&
        !!c.csl.DOI &&
        normalizeDoi(c.csl.DOI) === key;
      let second = judged.find((j) => sameDoi(j.candidate));
      if (!second) {
        const source = ports.sources.find(
          (s) =>
            s.name !== entry.candidate.source &&
            identifierRoutes.doi.includes(s.name) &&
            s.identifiers.includes("doi") &&
            !exhausted.has(s.name) &&
            !result.evidence.some(
              (e) => e.source === s.name && e.operation === "doi",
            ),
        );
        if (!source || ports.now() >= deadline) return;
        const response = await source.lookup("doi", key, deadline);
        attempted(response.evidence);
        if (!response.candidate || !sameDoi(response.candidate)) return;
        second = add(
          response.candidate,
          key === doi ? `doi:${key}` : undefined,
        );
      }
      const others = fieldsOf(second);
      for (const f of unchecked)
        if (others.some((o) => o.field === f.field && differs(o)))
          f.agreement = false;
      if (unnamed && second.match.named) {
        const named = others.find((o) => o.field === "author");
        if (named && !differs(named)) delete unnamed.agreement;
      }
    }
    /** Keep the strongest records per source and show their fields. */
    function present() {
      const keep = new Set(
        [chosen, mixed?.title, mixed?.other].filter((j) => !!j),
      );
      const slots = new Map<string, number>();
      for (const entry of [...judged].sort(
        (a, b) =>
          Number(keep.has(b)) - Number(keep.has(a)) || rank(b) - rank(a),
      )) {
        const { source } = entry.candidate;
        const slot = (slots.get(source) ?? 0) + 1;
        if (slot > doiTracerLimits.candidateBudget) continue;
        slots.set(source, slot);
        const fields = entry === chosen ? chosenFields! : fieldsOf(entry);
        result.candidates.push({
          ...entry.candidate,
          ...(entry.identifiers.length
            ? { identifiers: entry.identifiers }
            : {}),
          slot,
          fields,
          score: overallScore(fields),
        });
      }
      result.candidates.sort(
        (a, b) =>
          (b.score?.value ?? -1) - (a.score?.value ?? -1) ||
          a.source.localeCompare(b.source) ||
          a.id.localeCompare(b.id),
      );
      const top = result.candidates[0];
      result.bestMatchId = chosen?.candidate.id ?? (top?.score ? top.id : null);
      if (chosen && result.verdict !== "mixed-citation") {
        result.identity = {
          kind: chosen.identifiers.some((i) => i.startsWith("doi:"))
            ? "supplied-doi"
            : chosen.identifiers.length
              ? "supplied-identifier"
              : "independent-bibliography",
          candidateId: chosen.candidate.id,
        };
      }
      retractions();
      for (const name of sources.keys())
        if (!result.evidence.some((e) => e.source === name))
          result.evidence.push(
            note(name, "combined", "skipped", "early-termination"),
          );
      for (const name of responsible)
        if (!sources.has(name))
          result.evidence.push(
            note(name, "combined", "disabled", "operator-disabled"),
          );
      result.failedSources = [
        ...new Set(result.evidence.filter(failed).map((e) => e.source)),
      ];
    }
    /** The Reference with the form of its DOI that the record confirms. */
    function citedAs({ csl }: RetrievedCandidate): StructuredReference {
      if (dois.length < 2) return reference;
      const { DOI: _, ...rest } = reference.csl;
      const recorded = csl.DOI && normalizeDoi(csl.DOI);
      const cited = recorded && dois.includes(recorded) ? recorded : doi;
      return {
        ...reference,
        csl: { ...rest, ...(cited ? { DOI: cited } : {}) },
      };
    }
    /** The compared fields, corrected by what the whole text prints. */
    function fieldsOf({ candidate, match }: Judged): FieldComparison[] {
      const { fields } = compare(
        citedAs(candidate),
        candidate.csl,
        ports.parameters,
        candidate,
      );
      for (const f of fields) {
        const detail = match.details[f.field as Detail];
        if (!detail || detail === "open" || f.score?.fullAgreement) continue;
        if (detail === "differs") {
          // A short citation such as "Fuel 86 (2007) 2159" prints no title.
          const omitted =
            f.field === "title" &&
            f.reference === null &&
            !printsTitle(print, candidate);
          if (!f.score && f.candidate !== null && !omitted) f.agreement = false;
          continue;
        }
        // The record is the containing work: its title is printed, but as the
        // container of another title.
        if (
          f.field === "title" &&
          f.reference !== null &&
          !sameTitle(f, candidate)
        )
          continue;
        // "(2012) … Retrieved March 3, 2019": the other year is no agreement.
        if (f.field === "issued" && !yearAgrees(reference, print, candidate))
          continue;
        if (
          f.field === "author" &&
          !authorsPrinted(print, candidate.csl, reference.csl.author)
        ) {
          // Nobody was parsed, so the text alone contradicts the record.
          if (!f.score && f.reference === null) f.agreement = false;
          continue;
        }
        if (typeof f.candidate === "string") {
          const printedValue = ` ${plain(f.candidate)} `;
          if (` ${print.plain} `.includes(printedValue))
            f.reference = f.candidate;
        }
        f.reference ??= f.candidate;
        if (f.reason === "unweighted") {
          f.agreement = true;
          continue;
        }
        f.score = { value: 100000000, fullAgreement: true };
        f.reason = "compared";
      }
      return fields;
    }
    function retractions() {
      const shown = result.candidates.find((c) => c.id === result.bestMatchId);
      if (!shown) return;
      const own = judged.find(
        (j) =>
          j.candidate.id === shown.id && j.candidate.source === shown.source,
      )!;
      const { members, conflicting } = identityGroup(
        own.candidate,
        judged.map((j) => j.candidate),
      );
      const reports = [...(conflicting ? [own.candidate] : members)].flatMap(
        (c) => c.retractionEvidence ?? [],
      );
      if (!reports.length) return;
      result.retraction = "retracted";
      result.retractionEvidence = reports;
    }
  };
}

// SPDX-License-Identifier: AGPL-3.0-or-later
// Pure owned rules. This module has no transport, persistence or network imports.
import {
  barePublisher,
  knownTail,
  unfinished,
  weakEvidence,
} from "./entry-evidence.ts";
import { layoutStarts } from "./entry-layout.ts";
export interface Span {
  start: number;
  end: number;
}
export interface FieldSource {
  provenance?: "parser" | "user" | "ai";
  raw: string;
  /** Grounded parser/AI fields have offsets in the exact original text. */
  span?: Span;
  normalized?: string;
}
export interface Name {
  family?: string;
  "non-dropping-particle"?: string;
  given?: string;
  literal?: string;
}
export interface Csl {
  type?: string;
  author?: Name[];
  editor?: Name[];
  issued?: { literal: string };
  title?: string;
  "container-title"?: string;
  "container-title-short"?: string;
  publisher?: string;
  "publisher-place"?: string;
  volume?: string;
  issue?: string;
  page?: string;
  "article-number"?: string;
  edition?: string;
  DOI?: string;
  URL?: string;
  ISBN?: string;
  ISSN?: string;
  PMID?: string;
  PMCID?: string;
  /** Native arXiv identifier; never inferred from an arXiv DOI (ADR-0011). */
  arXiv?: string;
}
export interface StructuredReference {
  originalText: string;
  /** Library import provenance; `fields` is the immutable import projection. */
  imported?: {
    format: "bibtex" | "ris";
    unsupported: { name: string; value: string }[];
    fields: Csl;
  };
  span: Span;
  csl: Csl;
  fieldSources: Record<string, FieldSource>;
  authorsTruncated?: boolean;
  ai?: {
    configuration: string;
    notice: "ai-can-be-wrong";
    proposals: { field: string; value: unknown; reason: "ungrounded" }[];
    changedFields: string[];
  };
  structuring: { path: "parser" | "user" | "ai"; version: string };
}
export interface StructuringResult {
  receipt?: { expiresAt: number; signature: string };
  ai?: {
    reason:
      "guest" | "feature-unavailable" | "configuration-unavailable" | null;
    upgrade: boolean;
    fallbacks: {
      span: Span;
      reason: "timeout" | "invalid-output" | "provider-unavailable";
    }[];
  };
  references: StructuredReference[];
  rejected: {
    originalText: string;
    span: Span;
    reason: "no-reference-features";
  }[];
  guidance: "no-references" | null;
  quotaConsumed: 0;
  referenceLimit: number;
}
/** Application-owned port; transport sees results, never rule internals. */
export interface Structuring {
  structure(text: string): StructuringResult;
}
export class ReferenceLimitExceeded extends Error {
  readonly limit: number;
  constructor(limit: number) {
    super("reference-limit");
    this.limit = limit;
  }
}

const monthName =
  "(?:January|February|March|April|May|June|July|August|September|October|November|December|Januar|Februar|März|Mai|Juni|Juli|Oktober|Dezember)";
const month =
  "(?:Jan(?:uary|uar)?|Feb(?:ruary|ruar)?|Mar(?:ch)?|März|Apr(?:il)?|May|Mai|Jun(?:e|i)?|Jul(?:y|i)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Okt(?:ober)?|Nov(?:ember)?|Dec(?:ember)?|Dez(?:ember)?)\\.?";
// A day before its month: "12. März", "3.–5. März", "12 March", "12th March",
// "12 Mar.". A full month name is preferred, so its sentence dot stays outside.
const dayFirst =
  "\\d{1,2}(?:\\.|st|nd|rd|th)?(?:\\s*[–-]\\s*\\d{1,2}(?:\\.|st|nd|rd|th)?)?\\s+" +
  `(?:${monthName}|${month})(?!\\p{L})`;
// "2021, March 12", "2021, March 12–14" or, day first, "2021, 12. März". A day
// is only read with a month name, and a word that only opens with one
// ("Maintenance") is no month.
const date = new RegExp(
  `(?<![\\d./])\\b(?:[12]\\d{3}[a-z]?(?!\\d)(?:,?\\s+${monthName}(?!\\p{L})(?:\\s+\\d{1,2}(?:[–-]\\d{1,2})?)?|,\\s+${dayFirst})?|n\\.d\\.|o\\.\\s*J\\.)`,
  "u",
);
const calendarDate =
  `(?:\\d{1,2}\\.?\\s+${month}\\s+[12]\\d{3}|${month}\\s+\\d{1,2},?\\s+[12]\\d{3}|` +
  "\\d{1,2}[./]\\d{1,2}[./][12]\\d{3}|[12]\\d{3}-\\d{2}-\\d{2})";
const accessDate = new RegExp(
  `\\b(?:accessed|retrieved|abgerufen(?:\\s+am)?|zuletzt\\s+aufgerufen(?:\\s+am)?|zugriff(?:\\s+am)?)\\s*:?\\s*${calendarDate}\\b`,
  "iu",
);
// APA "Retrieved [date, from] <link>": the retrieval phrase leads straight to the link.
const retrievedLink = new RegExp(
  `\\b(?:retrieved|abgerufen)(?:\\s+(?:am|on))?(?:\\s+${calendarDate},?)?(?:\\s+(?:from|von|unter):?)?\\s+(?=https?:\\/\\/|www\\.)`,
  "iu",
);
// A report names its genre next to its report number ("Tech. Rep. RI-19-04", "Report No.: 14").
const reportLabel =
  /\b(?:Techn?\.\s*(?:Rep\.|Bericht)|Technical\s+report|Report\s+No\.:?|(?:Arbeitspapier|Working\s+paper)\s+(?:Nr\.|No\.)|Werkstattbericht|Arbeitsbericht)\s+[\p{L}\d][\p{L}\d/.-]*\d/iu;
// A conference paper: a proceedings container after "In", a presentation note or a German
// proceedings volume. Journals named "Proceedings of ..." are never introduced by "In".
const conferenceCue =
  /\bin:?\s+(?:Proc\.|Proceedings\b)|\[(?:Paper|Poster|Conference)\s+presentation\]|\b(?:paper|abstract|poster)\s+presented\s+at\b|\bTagungsband\b/iu;
// A year after the title that no tail pattern placed: never part of a page
// range, a volume, issue or page label, a word or an identifier.
const freeYear =
  /(?<![\p{L}\d./–-])(?<!\b(?:vol|no|nr|bd|pp?|s|art)\.?\s*)(?:1[5-9]|20)\d{2}[a-z]?(?![\p{L}\d–-])(?!\s*[–-]\s*\d)/giu;
// A citation or update date, never the publication date: "[cited 2022 May 1]",
// "Updated May 3, 2022".
const laterDate = new RegExp(
  `\\[(?:cited|zitiert|accessed)\\b[^\\]]*\\]|\\b(?:updated|revised|aktualisiert)(?:\\s+(?:am|on))?:?\\s*(?:${calendarDate}|${month}\\s+[12]\\d{3}|[12]\\d{3})`,
  "giu",
);
const isbnOrIssn = /\bIS[BS]N(?:-1[03])?:?\s*[\dX][\dX -]*[\dX]/giu;
// A legal instrument's own designation: "Regulation (EU) 2016/679",
// "Council Directive 93/13/EEC", "Verordnung (EU) 2016/679".
const legalInstrument =
  /\b(?:(?:Regulation|Directive|Decision)\s+(?:\((?:EU|EC|EEC|Euratom)\)|(?:No\s+)?\d+\/\d+\/(?:EU|EC|EEC)\b)|(?:Verordnung|Richtlinie|Beschluss)\s+(?:\((?:EU|EG|EWG|Euratom)\)|(?:Nr\.\s*)?\d+\/\d+\/(?:EU|EG|EWG)\b))/u;
// Where a legal text is published or how it is cited (#479).
const officialJournal =
  /\bOfficial\s+Journal\s+of\s+the\s+European\s+(?:Union|Communities)\b|\bOJ\s+[LC]\s*\d|\bAmtsblatt\s+der\s+Europäischen\s+(?:Union|Gemeinschaften)\b|\bABl\.\s*(?:EU\s+)?[LC]\s*\d/u;
const eurLex =
  /\bCELEX(?::|\s+(?:number|no\.|Nr\.))?\s*\d{5}[A-Z]{1,2}\d{4}\b|\beur-lex\.europa\.eu\//u;
const federalLawGazette = /\bBGBl\.\s*(?:I{1,3}\b|\d)/u;
// "§ 823 Abs. 1 BGB": a section of a statute named by its abbreviation.
const statuteSection =
  /§§?\s*\d+[a-z]?(?:\s+(?:Abs\.|Satz|S\.|Nr\.)\s*\d+)*\s+\p{Lu}\p{L}*\p{Lu}\b/u;
const usCode =
  /\bU\.S\.C\.(?:A\.)?\s*(?:§|[Ss]ec\.)|\bPub\.\s*L\.\s*(?:No\.\s*)?\d+[–-]\d+/u;
// "Data Protection Act 2018, c. 12", "Companies Act 2006, chapter 46".
const ukAct = /\bAct\s+(?:1[5-9]|20)\d{2},?\s*\(?(?:c\.|chapter)\s*\d+/u;
const legalSource = new RegExp(
  [
    legalInstrument,
    officialJournal,
    eurLex,
    federalLawGazette,
    statuteSection,
    usCode,
    ukAct,
  ]
    .map((signal) => signal.source)
    .join("|"),
  "u",
);
// A European Case Law Identifier names a court decision and nothing else.
const courtDecision = /\bECLI:[A-Z]{2}:[A-Z\d.]+:\d{4}:[A-Z\d.]+/u;
// Numbers in a legal citation that look like years but never are: instrument
// numbers ("No 1907/2006"), sections ("§ 1030") and pages ("BGBl. I S. 2097").
const legalNumber = /\d+\/\d+|§§?\s*\d+|\b(?:S|p|pp)\.\s*\d+/gu;

/**
 * A legal text's signal: a court decision identifier anywhere, a legal signal
 * outside the title, or a title that is itself a legal instrument, from an
 * institution or nobody, with no journal or imprint. A title that only
 * mentions a law ("Consent under Regulation (EU) 2016/679") is no signal.
 */
function legalSignal(
  text: string,
  csl: Csl,
  titleStart: number | undefined,
): { type: "legal_case" | "legislation"; raw: string; index: number } | null {
  // An identifier, never title prose: it counts wherever it stands.
  const court = courtDecision.exec(text);
  if (court) return { type: "legal_case", raw: court[0], index: court.index };
  const title = titleStart === undefined ? undefined : csl.title;
  const untitled =
    title === undefined
      ? text
      : text.slice(0, titleStart) +
        " ".repeat(title.length) +
        text.slice(titleStart! + title.length);
  const source = legalSource.exec(untitled);
  if (source)
    return { type: "legislation", raw: source[0], index: source.index };
  const venue =
    csl["container-title"] ??
    csl["container-title-short"] ??
    csl.publisher ??
    csl.ISBN;
  const person = csl.author?.some((name) => name.family !== undefined);
  const instrument =
    title !== undefined && !venue && !person
      ? legalInstrument.exec(title)
      : null;
  return instrument?.index === 0
    ? { type: "legislation", raw: instrument[0], index: titleStart! }
    : null;
}
const entryMarker =
  /^(?:(?:\[\d+\]|\(\d+\)|\d+[.)])\s+|[¹²³⁴⁵⁶⁷⁸⁹⁰]+\s*|[*†‡]+\s*)/u;
// A name never begins with a space: otherwise the space after a comma has two
// readings and a long author list takes exponential time (#535).
// Initials may be hyphenated: "M.-G.", "M-G".
const ieeeAuthors =
  /^((?:\p{Lu}\.[\s‐-]*)+[\p{L}\p{M}’'-][\p{L}\p{M}’' -]*(?:(?:,\s*(?:(?:and|und|&)\s+)?|\s+(?:and|und|&)\s+)(?:\p{Lu}\.[\s‐-]*)+[\p{L}\p{M}’'-][\p{L}\p{M}’' -]*)*(?:,?\s+et al\.)?),\s+/du;
const acsAuthors =
  /^([\p{L}\p{M}’'-][\p{L}\p{M}’' -]*,\s*(?:\p{Lu}\.[\s‐-]*)*\p{Lu}\.(?:;\s*[\p{L}\p{M}’'-][\p{L}\p{M}’' -]*,\s*(?:\p{Lu}\.[\s‐-]*)*\p{Lu}\.)*)\s+/du;
const springerAuthors =
  /^([\p{L}\p{M}’'-][\p{L}\p{M}’' -]*,\s*(?:\p{Lu}\.[\s‐-]*)*\p{Lu}\.(?:,\s*[\p{L}\p{M}’'-][\p{L}\p{M}’' -]*,\s*(?:\p{Lu}\.[\s‐-]*)*\p{Lu}\.)*):\s+/du;
const compactAuthors =
  /^([\p{L}\p{M}’'-][\p{L}\p{M}’' -]*? \p{Lu}(?:[‐-]?\p{Lu}){0,3}(?:,\s*[\p{L}\p{M}’'-][\p{L}\p{M}’' -]*? \p{Lu}(?:[‐-]?\p{Lu}){0,3})*)(?:\.\s+|,\s*et al\.\s+)/du;
const mlaInitialsAuthors =
  /^([\p{L}\p{M}’' -]+,\s*(?:\p{Lu}\.[\s‐-]*)+,\s*and\s+(?:\p{Lu}\.[\s‐-]*)+[\p{L}\p{M}’' -]+)\.\s+(?=[“„"‘'])/du;
// "Family, Given, et al." before a quoted or one-sentence MLA title: "et al."
// ends the list and no further author is read (#479).
const mlaTruncatedAuthors =
  /^([\p{L}\p{M}’' -]+,\s*[\p{L}\p{M}.’' -]+?,\s+et al\.)\s+(?=[“„"‘']|[^,]+\.(?:\s|$))/du;
// An AMA/Vancouver organisation author: a first sentence of capitalised words
// (with lower-case joining words) that names an institution, before the title.
// The institution word heads the name: it ends it ("World Health Organization")
// or a prepositional phrase follows ("Department of Health"), so a title that
// merely opens with such a word ("Foundation Design Methods") is not a name.
const joiningWord = "(?:of|for|on|the|and|&|für|und|der|die|des|de|du|la|del)";
const capitalisedWord = "\\p{Lu}[\\p{L}\\p{M}’'&-]*";
// A German registered association ends on "e.V.", whose dot ends the sentence.
const organisationOpening = new RegExp(
  `^(${capitalisedWord}(?:\\s+(?:${capitalisedWord}|${joiningWord})){1,9}(?:\\s+e\\.\\s?V\\.(?=\\s)|(?=\\.)))\\.?\\s+(?=\\p{Lu})`,
  "du",
);
// Plural institutional nouns ("Ministries of …") name an organisation, never a person.
const institutionPlurals =
  "(?:Association|Ministrie|Institute|Council|Agencie|Federation|Commission|Committee|Universitie|Department)s";
const institutionHead = new RegExp(
  String.raw`\be\.\s?V\.$|\b(?:Organization|Organisation|Council|University|Universität|Institute|Institut|Association|Society|Gesellschaft|Agency|Agentur|Department|Ministry|Ministerium|Office|Commission|Committee|Foundation|Stiftung|Bureau|Centre|Center|Network|Authority|Behörde|Board|Federation|Consortium|Verband|Bundesamt|Landesamt|${institutionPlurals})(?=$|\s+(?:of|for|on|für|der|des|de|du|del)\s)`,
  "u",
);
// A name that holds an institutional keyword or "e.V." is one organisation.
const organisationName = new RegExp(
  String.raw`\b(?:Organization|Organisation|Council|University|Universität|Institute|Institut|Association|Society|Gesellschaft|GmbH|Inc|Ltd|${institutionPlurals})\b|\be\.\s?V\.`,
  "u",
);
// An APA title tries at most this many sentence breaks before its tail.
const maxTitleBreaks = 4;
// The title sentence after an organisation is followed by a date or an identifier.
const organisationTail =
  /^[^.\r\n]+\.\s+[^\r\n]*?(?:(?<!\d)(?:1[5-9]|20)\d{2}(?!\d)|https?:\/\/|10\.\d{4,9}\/)/u;
const heading =
  /^(?:references|bibliography|works cited|literatur(?:verzeichnis)?|quellen(?:verzeichnis)?)\s*:?$/iu;

type AuthorSyntax = "family-given" | "initial-first" | "compact" | "list";
const authorSyntaxes: Record<
  AuthorSyntax,
  {
    split: (raw: string) => string[];
    person: RegExp;
    familyGroup: 1 | 2;
    givenGroup: 1 | 2;
  }
> = {
  "family-given": {
    split: (raw) =>
      raw
        .split(/;\s*|,?\s+(?:&|and|und)\s+/u)
        .flatMap((part) => part.split(/,\s*(?=[\p{L} -]+,)/u)),
    person: /^([^,]+),\s*([^,]+)$/du,
    familyGroup: 1,
    givenGroup: 2,
  },
  "initial-first": {
    split: (raw) => raw.split(/,?\s+(?:and|und|&)\s+|,\s*/u),
    person: /^((?:\p{Lu}\.[\s‐-]*)+)([\p{L}\p{M}’' -]+)$/du,
    familyGroup: 2,
    givenGroup: 1,
  },
  // Given-first names in a list: each stays one literal name.
  list: {
    split: (raw) => raw.split(/,?\s+(?:and|und|&)\s+|,\s*/u),
    person: /(?!)/du,
    familyGroup: 1,
    givenGroup: 2,
  },
  compact: {
    split: (raw) => raw.split(/,\s*/u),
    person: /^(.+?) (\p{Lu}(?:[‐-]?\p{Lu}){0,3})$/du,
    familyGroup: 1,
    givenGroup: 2,
  },
};

// A given-first name of two to four capitalised words, with name particles.
const givenFirstName =
  "\\p{Lu}[\\p{L}\\p{M}.’'-]*(?:\\s+(?:(?:van|von|de|der|den|du|da|di|la|le|zu|zur)\\s+)*\\p{Lu}[\\p{L}\\p{M}.’'-]*){1,3}";
// Three or more given-first names, the last joined by "and" (#479).
const oxfordList = new RegExp(
  `^(${givenFirstName}(?:,\\s*${givenFirstName})+,?\\s+(?:and|und|&)\\s+${givenFirstName}),\\s+`,
  "du",
);
const oxfordNames =
  /^([\p{L}\p{M}.’' -]+(?:,\s*(?!(?:and|und|&)\s)[\p{L}\p{M}.’' -]+)?(?:,?\s+(?:and|und|&)\s+[\p{L}\p{M}.’' -]+)?(?:,?\s+et al\.)?),\s+/du;
/** An Oxford opening: its names, and whether they are a given-first list. */
function oxfordOpening(
  text: string,
): { match: RegExpExecArray; list: boolean } | null {
  // The names are followed by a quoted title or the entry has an Oxford imprint.
  const opensWithTitleOrImprint = (
    match: RegExpExecArray | null,
  ): match is RegExpExecArray =>
    !!match?.[1] &&
    (/^[“„"‘']/u.test(text.slice(match[0].length)) ||
      /\([^():]+:\s*[^()]+,\s*[12]\d{3}[a-z]?\)/u.test(text));
  const list = oxfordList.exec(text);
  if (opensWithTitleOrImprint(list)) return { match: list, list: true };
  const names = oxfordNames.exec(text);
  return opensWithTitleOrImprint(names) ? { match: names, list: false } : null;
}

const closingQuotes: Record<string, string> = {
  "“": "”",
  // German low-high quotes: „Titel“.
  "„": "“",
  '"': '"',
  "‘": "’",
  "'": "'",
};
function quotedTitle(
  body: string,
  allowQuotedLead: boolean,
): RegExpExecArray | null {
  const closing = closingQuotes[body[0] ?? ""];
  if (!closing) return null;
  if (allowQuotedLead) {
    const lead = new RegExp(
      `^(${body[0]}[^${closing}]+${closing}:\\s+.+?)\\.(?:\\s+|$)`,
      "du",
    ).exec(body);
    if (lead) return lead;
  }
  let boundary: number | undefined;
  for (
    let index = body.indexOf(closing, 1);
    index !== -1;
    index = body.indexOf(closing, index + 1)
  ) {
    const next = body[index + 1];
    // An apostrophe inside a word is not a closing title quote.
    if (next !== undefined && !/[,.\s]/u.test(next)) continue;
    if (boundary !== undefined) return null;
    boundary = index;
  }
  if (boundary === undefined) return null;
  return new RegExp(
    `^${body[0]}([\\s\\S]+?)[.,]?${closing}(?=[,.\\s]|$)[,.]?\\s*`,
    "du",
  ).exec(body);
}

type Layout =
  | "early-date"
  | "mla"
  | "ieee"
  | "medical"
  | "acs"
  | "springer"
  | "oxford"
  | "iso";

// Each layout names its fields so date position never shifts another field's capture.
const journalPatterns: Record<Layout, RegExp> = {
  "early-date":
    /^(?<container>[^,\r\n]+?),?\s+(?<volume>\d+)(?:\s*\((?<issue>[^)]+)\))?[:,]\s*(?:pp\.\s*)?(?<pages>\d+(?:[–-]\d+)?|e\d+)(?=[.,]?\s|[.,]?$)/du,
  mla: /^(?<container>.+?),\s*vol\.\s*(?<volume>\d+),\s*(?:no\.\s*(?<issue>[^,]+),\s*)?(?<issued>[12]\d{3}[a-z]?),\s*pp\.\s*(?<pages>\d+[–-]\d+|e\d+)/du,
  // IEEE may name the month before the year ("Jun. 2014").
  ieee: new RegExp(
    `^(?<container>.+?),\\s*vol\\.\\s*(?<volume>\\d+),\\s*(?:no\\.\\s*(?<issue>[^,]+),\\s*)?pp?\\.\\s*(?<pages>\\d+(?:[–-]\\d+)?|e\\d+),\\s*(?:${month}\\s+)?(?<issued>[12]\\d{3}[a-z]?)[.,](?:\\s|$)`,
    "du",
  ),
  medical:
    /^(?<container>.+?)\.\s*(?<issued>[12]\d{3}[a-z]?);\s*(?<volume>\d+)(?:\((?<issue>[^)]+)\))?:\s*(?<pages>\d+(?:[–-]\d+)?|e\d+)\.(?:\s|$)/du,
  acs: /^(?<container>.+?)\s+(?<issued>[12]\d{3}[a-z]?),\s*(?<volume>\d+)(?:\s*\((?<issue>[^)]+)\))?,\s*(?<pages>\d+(?:[–-]\d+)?|e\d+)\.(?:\s|$)/du,
  springer:
    /^(?<container>.+?)\s+(?<volume>\d+)(?:\((?<issue>[^)]+)\))?,\s*(?<pages>\d+(?:[–-]\d+)?|e\d+)\s+\((?<issued>[12]\d{3}[a-z]?)\)\.(?:\s|$)/du,
  oxford:
    /^(?<container>[^,\r\n]+),\s*(?<volume>\d+)(?:\/(?<issue>\d+))?\s+\((?<issued>[12]\d{3}[a-z]?)\),\s*(?<pages>\d+(?:[–-]\d+)?|e\d+)[.,](?:\s|$)/du,
  iso: /^In:\s*(?<container>.+?)\.\s*Bd\.\s*(?<volume>\d+),\s*(?:Nr\.\s*(?<issue>[^,]+),\s*)?S\.\s*(?<pages>\d+(?:[–-]\d+)?|e\d+)\.(?:\s|$)/du,
};
// Chicago journal: "Journal 61, no. 2 (2018): 22–29." after an MLA-style head.
const chicagoJournal = new RegExp(
  `^(?<container>[^,.\\r\\n][^\\r\\n]*?),?\\s+(?<volume>\\d+)(?:,\\s*(?:no|Nr|Heft)\\.?\\s*(?<issue>[^\\s(]+))?\\s+\\((?:${month}\\s+)?(?<issued>[12]\\d{3}[a-z]?)\\):\\s*(?<pages>\\d+(?:[–-]\\d+)?|e\\d+)\\.(?:\\s|$)`,
  "du",
);
// Web-link text ("Available at: https://…", "Retrieved from …") or a bare
// link is never a place and publisher (#479). A pattern source with top-level
// alternatives: only ever used inside a lookahead group.
const webLinkLabel =
  "(?:[Aa]vailable\\s+(?:at|from|online)|[Rr]etrieved\\s+from|[Aa]bgerufen\\s+(?:von|unter)|[Vv]erfügbar\\s+unter|[Oo]nline\\s+verfügbar|URL)(?=[\\s:])|https?:|www\\.";
const placePublisher = new RegExp(
  `^(?!${webLinkLabel})(?<place>[^.:\\r\\n]+):(?!\\/\\/)\\s*(?<publisher>(?:(?!:\\/\\/)[^\\r\\n])+?)\\.(?:\\s|$)`,
  "du",
);
// IEEE proceedings: "in Proc. ..., Place, [Mon.] YEAR, pp. X–Y". The place is
// not a publisher, so only the proceedings, year and pages are taken.
const ieeeProceedings = new RegExp(
  `^in:?\\s+(?<container>(?:Proc\\.|Proceedings\\b)[^,\\r\\n]*)(?:,\\s*[^,\\r\\n]+?){0,3},\\s*(?:${month}\\s+(?:\\d{1,2}(?:[–-]\\d{1,2})?,?\\s+)?)?(?<issued>[12]\\d{3}[a-z]?),\\s*pp?\\.\\s*(?<pages>\\d+(?:[–-]\\d+)?)[.,](?:\\s|$)`,
  "diu",
);
// ACS book imprint "; Publisher: Place[, ST], YEAR" ending the entry or
// followed by the chapter pages.
const acsImprint =
  /;\s*[^:;\r\n]+:\s*[^,;\r\n]+(?:,\s*\p{Lu}{2})?,\s*[12]\d{3}[a-z]?(?:\.|;\s*(?:(?:Vol|Bd)\.\s*\d+,?\s*)?(?:pp?|S)\.?\s*\d)/u;
// An ACS imprint may also name its publisher without a place: "; Wiley, 2018."
// Only read after ACS authors, so no other layout sees it (#479).
const acsPlacelessImprint =
  /;\s*\p{Lu}[^:;,\r\n]*,\s*[12]\d{3}[a-z]?(?:\.|;\s*(?:(?:Vol|Bd)\.\s*\d+,?\s*)?(?:pp?|S)\.?\s*\d)/u;
// ACS book after the title: "Publisher[: Place[, ST]], YEAR."
const acsBook =
  /^(?<publisher>\p{Lu}[^:;,\r\n]*)(?::\s*(?<place>[^,;\r\n]+(?:,\s*\p{Lu}{2})?))?,\s*(?<issued>[12]\d{3}[a-z]?)\.(?:\s|$)/du;
// ACS chapter: "In Book; Editor, E., Ed.; Publisher[: Place], YEAR; pp X–Y."
const acsChapter =
  /^In\s+(?<container>[^;\r\n]+);\s*(?:[^;\r\n]+?,\s*(?:Eds?\.|Hrsg\.);\s*)?(?:(?<publisher>[^:;\r\n]+):\s*(?<place>[^,;\r\n]+(?:,\s*\p{Lu}{2})?)|(?<placeless>\p{Lu}[^:;,\r\n]*)),\s*(?<issued>[12]\d{3}[a-z]?);\s*(?:(?:Vol|Bd)\.\s*\d+,?\s*)?(?:pp?|S)\.?\s*(?<pages>\d+(?:[–-]\d+)?)\.(?:\s|$)/du;
const ieeeChapter =
  /^in:?\s+(?<container>[^,\r\n]+),\s*(?<publisher>[^,\r\n]+),\s*(?<issued>[12]\d{3}[a-z]?),\s*pp?\.\s*(?<pages>\d+(?:[–-]\d+)?)[.,](?:\s|$)/diu;
const paginatedChapter =
  /^in:?\s+(?:[^\r\n]+?\((?:eds?\.|hrsg\.)\),\s*)?(?<container>[^\r\n]+?)\s+\((?:pp?\.|s\.)\s*(?<pages>\d+(?:[–-]\d+)?)\)\.(?:\s|$)/diu;
const markedChapter =
  /^(?:in:\s*|in\s+[^\r\n]+?\((?:eds?\.|hrsg\.)\),\s*)(?<container>[^.!?;\r\n]+)[.;](?:\s|$)/diu;
const bookPatterns: Record<Layout, RegExp> = {
  "early-date": placePublisher,
  mla: placePublisher,
  iso: placePublisher,
  ieee: /^(?<place>[^.:\r\n]+):\s*(?<publisher>[^\r\n]+?),\s*(?<issued>[12]\d{3}[a-z]?)\.(?:\s|$)/du,
  medical:
    /^(?:(?<place>[^:;\r\n]+):\s*)?(?<publisher>[^:;\r\n]+);\s*(?<issued>[12]\d{3}[a-z]?)\.(?:\s|$)/du,
  acs: /^(?<publisher>[^:;\r\n]+):\s*(?<place>[^,;\r\n]+),\s*(?<issued>[12]\d{3}[a-z]?)\.(?:\s|$)/du,
  springer:
    /^(?<publisher>[^,:\r\n]+),\s*(?<place>[^,:\r\n]+)\s+\((?<issued>[12]\d{3}[a-z]?)\)\.(?:\s|$)/du,
  oxford:
    /^\((?<place>[^():]+):\s*(?<publisher>[^()]+?),\s*(?<issued>[12]\d{3}[a-z]?)\)\.(?:\s|$)/du,
};

// A sentence ends inside a container or imprint: a lower-case word or a number
// before ". " and a capital ("urban memory. Journal", "1990. Journal").
// Abbreviated journal words ("J. Urban Hist.") are capitalised or short.
const sentenceBreak = /(?:(?<!\p{L})\p{Ll}{4,}|\d)\.\s+\p{Lu}/u;
// A bare publisher name ends on a capitalised word ("Oxford University Press").
const publisherName = (name: string) =>
  !sentenceBreak.test(name) && /(?:^|\s)\p{Lu}\S*$/u.test(name);
const editionStatement =
  /^(?:\d+(?:st|nd|rd|th|\.)?|\p{L}+)\s+(?:edn|ed|edition|Aufl|Auflage)$/iu;
const identifierStart = /^(?:https?:\/\/|doi:|10\.\d{4,9}\/)/iu;
// An APA journal whose name holds commas: "Name, VOLUME(ISSUE), PAGES".
const commaJournal =
  /^(?<container>[^\r\n]+?),\s+(?<volume>\d+)(?:\s*\((?<issue>[^)]+)\))?,\s*(?<pages>\d+(?:[–-]\d+)?|e\d+)(?=[.,]?\s|[.,]?$)/du;
/**
 * An APA journal at the start of a remainder, or null. Its name is one
 * sentence: no sentence break, no number or issue before ". " and no link.
 */
function apaJournal(rest: string): RegExpExecArray | null {
  const journal =
    journalPatterns["early-date"].exec(rest) ?? commaJournal.exec(rest);
  const container = journal?.groups?.container ?? "";
  return journal &&
    !sentenceBreak.test(container) &&
    !/[\d)]\.\s+\p{Lu}/u.test(container) &&
    !container.includes("://")
    ? journal
    : null;
}
// Journal syntax ("12(3)", ", 12, 45–67", a final ", 12") or a link: text
// past the first sentence break that holds it ends the title search unless a
// journal follows it (a numbered subtitle before its journal).
const journalOrLinkSyntax =
  /\d+\s*\([^)]*\)(?=[,.:]|$)|,\s*\d+,\s*\d+(?:[–-]\d+)?|,\s+\d+$|:\/\//u;
// A bare name ending the remainder, or one before a link (commas allowed).
const finalName = /^([^,:\r\n]+?)\.\s*$/u;
const nameBeforeLink = /^([^:\r\n]+?)\.\s+(?=https?:\/\/|doi:)/u;
/**
 * The remainder after an APA title (#479): a journal with volume, issue or
 * pages, an "In" chapter, a place and publisher, a bare publisher, a
 * publisher before a link, or a link alone. None of its names spans a sentence.
 */
function apaTail(rest: string): boolean {
  if (identifierStart.test(rest)) return true;
  // A journal-shaped remainder is a tail only as a one-sentence journal.
  if (journalPatterns["early-date"].test(rest) || commaJournal.test(rest))
    return apaJournal(rest) !== null;
  if (/^In\s/u.test(rest))
    return (paginatedChapter.exec(rest) ?? markedChapter.exec(rest)) !== null;
  const imprint = placePublisher.exec(rest)?.groups;
  if (imprint)
    return (
      imprint.place!.length <= 40 &&
      !sentenceBreak.test(imprint.place!) &&
      !sentenceBreak.test(imprint.publisher!)
    );
  // A name before a link may hold commas ("Journal of Law, Economics, and
  // Organization. https://…"); a final name may not.
  const publisher = finalName.exec(rest) ?? nameBeforeLink.exec(rest);
  return publisher !== null && publisherName(publisher[1]!);
}

/** A line that is only a publisher imprint: its place and publisher are short. */
function publisherTail(line: string): boolean {
  return Object.values(bookPatterns).some((pattern) => {
    const groups = pattern.exec(line)?.groups;
    return (
      groups !== undefined &&
      (groups.place?.length ?? 0) <= 40 &&
      (groups.publisher?.length ?? 0) <= 40
    );
  });
}

function styledOpening(text: string): boolean {
  return (
    ieeeAuthors.test(text) ||
    compactAuthors.test(text) ||
    springerAuthors.test(text) ||
    acsAuthors.test(text) ||
    oxfordOpening(text) !== null
  );
}

const identifierIn = (text: string) =>
  /\b10\.\d{4,9}\/|https?:\/\/|\bISBN\b/iu.test(text);

/** "Abendroth D, Fairweather I, ..." with or without spaces between initials. */
const vancouverAuthors =
  /^[\p{L}\p{M}’' -]+ \p{Lu}(?:\s?\p{Lu}){0,2}[,.]\s+[\p{L}\p{M}’' -]+ \p{Lu}/u;
/** Longest blank-line-separated block that is still read as one entry. */
const maxParagraphLines = 12;
const vancouverTail = /^(?:1[5-9]|20)\d{2};\s*\d+(?:\(\d+\))?:/u;

/** Preserve the original substring, including CRLF and continuation indentation. */
function split(text: string): Span[] {
  const spans: Span[] = [];
  let current: Span | undefined;
  // Hanging indent: the entry opened flush left and has indented tail lines.
  // The first line of the current entry looks like an entry opening.
  let headShaped = false;
  let flushHead = false;
  let indentedTail = false;
  // Blank lines separate entries only when every block is short enough to be one
  // entry; a long unbroken block is a list of adjacent entries (one per line).
  const paragraphs =
    /\r?\n[ \t]*\r?\n/u.test(text) &&
    text
      .split(/\r?\n[ \t]*\r?\n/u)
      .every((block) => block.split(/\r?\n/u).length <= maxParagraphLines);
  // The text from a line to the next blank line. Searched forward from the line,
  // not split off a copy of the rest of the text, so the scan stays linear.
  const blankLine = /\r?\n[ \t]*\r?\n/gu;
  const paragraphFrom = (start: number) => {
    blankLine.lastIndex = start;
    const next = blankLine.exec(text);
    return text.slice(start, next ? next.index : text.length);
  };
  // With no blank line at all, a numbered, hanging-indent or hard-wrapped
  // layout decides where entries start (#418).
  const layout = /\r?\n[ \t]*\r?\n/u.test(text)
    ? undefined
    : layoutStarts(
        [...text.matchAll(/[^\r\n]+/gu)]
          .map((m) => m[0].trimEnd())
          .filter((line) => line.trim()),
      );
  let lineIndex = -1;
  for (const match of text.matchAll(/[^\r\n]+/gu)) {
    const raw = match[0];
    const trimmed = raw.trim();
    if (!trimmed) {
      current = undefined;
      continue;
    }
    lineIndex++;
    const start = match.index + raw.indexOf(trimmed);
    const end = start + trimmed.length;
    if (layout) {
      if (current && !layout[lineIndex]) current.end = end;
      else spans.push((current = { start, end }));
      continue;
    }
    const adjacent =
      current && !/\r?\n\s*\r?\n/u.test(text.slice(current.end, start));
    const lineDate = date.exec(trimmed);
    // In blank-line text a year opening a wrapped tail ("(2009) ...", "2009. ...",
    // or a bare "1996") is a year, not an entry label or a page number.
    const yearLead = /^\(?(?:1[5-9]|20)\d{2}[a-z]?(?:[.);]|$)/u.test(trimmed);
    const tailYear = paragraphs && adjacent && yearLead;
    // A page range cut after its dash ("pp. 1262-") continues with its end page
    // ("1286. https://..."), which only looks like a label.
    const rangeEnd =
      adjacent === true &&
      /\d\s*[–-]$/u.test(text.slice(current!.start, current!.end)) &&
      /^\d+[.)]?(?:\s|$)/u.test(trimmed);
    const labelled = entryMarker.test(trimmed) && !tailYear && !rangeEnd;
    const prefix = lineDate ? trimmed.slice(0, lineDate.index) : "";
    const authorTitleStart = /^[\p{L}\p{M}'’ -]+,\s*[\p{L}\p{M}.'’ -]+?\.\s+/u;
    const entryStart =
      labelled ||
      styledOpening(trimmed) ||
      (authorTitleStart.test(trimmed) &&
        !/^[^,]+,\s*(?:vol|no|pp)\./iu.test(trimmed)) ||
      // With blank lines between entries, a date after the first line of a
      // paragraph is a wrapped tail, never a new entry.
      (lineDate &&
        !(paragraphs && adjacent) &&
        /(?:\(|\.|,)\s*$/u.test(prefix) &&
        !/\b(?:vol|no|pp)\./iu.test(prefix));
    const journalContinuation =
      /^.+\s+[12]\d{3}[a-z]?,\s*\d+(?:\s*\([^)]+\))?,\s*(?:\d|e\d)/u.test(
        trimmed,
      ) ||
      /^.+\.\s*[12]\d{3}[^;]*;/u.test(trimmed) ||
      /^.+\s+\d+(?:\([^)]+\))?,\s*(?:\d+(?:[–-]\d+)?|e\d+)\s+\([12]\d{3}[a-z]?\)\./u.test(
        trimmed,
      ) ||
      /^[^,]+,\s*\d+(?:\/\d+)?\s+\([12]\d{3}[a-z]?\),/u.test(trimmed);
    const bookContinuation = Object.values(bookPatterns).some((pattern) =>
      pattern.test(trimmed),
    );
    const previous = current
      ? text.slice(current.start, current.end).replace(entryMarker, "")
      : "";
    // A finished entry that already carries its evidence is followed by a new
    // entry, not a tail, when the next line opens with a capital and has its own
    // year, DOI or URL. This is how adjacent one-line entries (DOCX paragraphs)
    // in an author form no style recognises are kept apart.
    const currentText = current ? text.slice(current.start, current.end) : "";
    const indented = /^[ \t]+\S/u.test(raw);
    const hangingBreak =
      adjacent === true &&
      flushHead &&
      indentedTail &&
      !indented &&
      /^\p{L}/u.test(trimmed) &&
      !knownTail(trimmed) &&
      // A line set flush after a line that stops mid-sentence is a wrapped tail
      // unless it opens like an entry.
      (!unfinished(currentText) ||
        styledOpening(trimmed) ||
        authorTitleStart.test(trimmed) ||
        vancouverAuthors.test(trimmed));
    const startsNewEntry =
      !paragraphs &&
      current !== undefined &&
      // After a line that stops mid-sentence the next line may still be its tail
      // (a journal or publisher line), so only an unrecognised form opens an entry.
      (!unfinished(currentText) ||
        (!(journalContinuation && trimmed.search(/(?<!\d)[12]\d{3}/u) < 60) &&
          !publisherTail(trimmed))) &&
      weakEvidence(currentText) &&
      /^\p{L}/u.test(trimmed) &&
      !knownTail(trimmed) &&
      weakEvidence(trimmed);
    // A line that ends mid-sentence is wrapped: the next adjacent line is its tail.
    const wrappedTail =
      current &&
      adjacent &&
      !hangingBreak &&
      !startsNewEntry &&
      unfinished(currentText) &&
      // Plain lines with no bibliographic shape are not wrapped, each stands alone.
      (weakEvidence(currentText) ||
        headShaped ||
        // Text cannot end on a dash: the next line goes on.
        /[–—-]$/u.test(currentText)) &&
      !labelled &&
      !heading.test(trimmed) &&
      (tailYear || !/^\d+$/u.test(trimmed));
    // After a finished link line, a "Family, I." line opens the next entry.
    const afterLink =
      paragraphs &&
      /(?:10\.\d{4,9}\/\S+|https?:\/\/\S+)$/iu.test(currentText) &&
      /^[\p{L}\p{M}’' -]+,\s*\p{Lu}\./u.test(trimmed);
    const continuation =
      current &&
      adjacent &&
      !afterLink &&
      !hangingBreak &&
      (wrappedTail ||
        // "In O. de Name (ed.), ..." and links only ever continue an entry.
        (knownTail(trimmed) && !labelled) ||
        (!startsNewEntry &&
          !labelled &&
          !styledOpening(trimmed) &&
          !(entryStart && !journalContinuation && !bookContinuation) &&
          !heading.test(trimmed) &&
          (tailYear || !/^\d+$/u.test(trimmed)) &&
          // With blank lines between entries, a paragraph is one entry: its
          // unrecognised lines are wrapped tails, whatever the head looked like.
          (paragraphs ||
            styledOpening(previous) ||
            date.test(currentText) ||
            authorTitleStart.test(currentText) ||
            /https?:|10\.\d{4}/u.test(currentText))));
    //
    const detachedTail =
      current !== undefined &&
      !adjacent &&
      paragraphs &&
      (((weakEvidence(currentText) || headShaped) &&
        currentText.split(/\s+/u).length >= 4 &&
        ((/^(?:https?:\/\/\S+|doi:\s*\S+)$/iu.test(trimmed) &&
          !identifierIn(currentText)) ||
          /^(?:In:|In\s+(?:\p{Lu}\.\s*)+\p{L}|pp?\.\s*\d)/u.test(trimmed))) ||
        // "2003;4(12):756-770." after a page break that cut the journal line.
        ((unfinished(currentText) || !weakEvidence(currentText)) &&
          vancouverTail.test(trimmed)) ||
        barePublisher(currentText, trimmed) ||
        // "(8):1404-1427." only ever continues the journal line before it.
        /^\(\d+\)[:,]\s*\d/u.test(trimmed) ||
        // An entry that so far is only its head goes on after a page or column
        // break: an author-year head without a title ("Family G (2017)"), or an
        // author and title with no date yet, followed by a source line that
        // carries one ("An invented book, edited by ..., 2007").
        (headShaped &&
          !entryStart &&
          !styledOpening(trimmed) &&
          (/\((?:1[5-9]|20)\d{2}[a-z]?\)\.?$/u.test(currentText) ||
            (!weakEvidence(currentText) &&
              !date.test(currentText) &&
              weakEvidence(paragraphFrom(start))))));
    if ((detachedTail || continuation) && current) {
      current.end = end;
      if (indented) indentedTail = true;
    } else {
      current = { start, end };
      spans.push(current);
      // "Family, I." or "Family I, van den Other I": lower-case name particles
      // may follow the comma.
      headShaped =
        entryStart ||
        /^\p{L}[^,]{0,60},\s*(?:\p{Ll}{1,3}\s+){0,2}\p{Lu}/u.test(trimmed);
      flushHead = !indented;
      indentedTail = false;
    }
  }
  return spans;
}

/** ISBN-10/13 validation and conversion, without altering the supplied value. */
function normalizedIsbn(raw: string): string | undefined {
  const value = raw.replace(/[\s-]/gu, "");
  if (/^\d{9}[\dX]$/iu.test(value)) {
    const sum = [...value].reduce(
      (total, digit, index) =>
        total +
        (digit.toUpperCase() === "X" ? 10 : Number(digit)) * (10 - index),
      0,
    );
    if (sum % 11 !== 0) return undefined;
    const prefix = "978" + value.slice(0, 9);
    const check =
      (10 -
        ([...prefix].reduce(
          (total, digit, index) => total + Number(digit) * (index % 2 ? 3 : 1),
          0,
        ) %
          10)) %
      10;
    return prefix + String(check);
  }
  if (
    /^97[89]\d{10}$/u.test(value) &&
    [...value].reduce(
      (total, digit, index) => total + Number(digit) * (index % 2 ? 3 : 1),
      0,
    ) %
      10 ===
      0
  )
    return value;
  return undefined;
}

/**
 * A DOI without what the sentence or a web address puts behind it. A closing
 * bracket stays when it was opened in the DOI, as in "(SICI)…<1::AID>3.0.CO;2-#".
 */
function withoutDoiTail(text: string): string {
  let doi = text
    .replace(/\[(?:cross|pub|google|web|medline|links?\b).*$/isu, "")
    // The next identifier, address or note, printed without a space.
    .replace(
      /(?<=.{9})(?:https?:|www\.|doi:|pmc?id:|arxiv:|[[(.,;]\s*(?:accessed|retrieved|abgerufen)(?!\p{L})).*$/isu,
      "",
    )
    .replace(/[?&][\w.-]+=.*$/su, "")
    .replace(/#[a-z]\w+$/iu, "")
    .replace(/[\u200B-\u200D\u2060\uFEFF]+$/u, "");
  for (let before = ""; before !== doi;) {
    before = doi;
    doi = doi.replace(/[.,;:!?*|&…'"’‘”“»«/_\s\u00AD\u2010-\u2015-]+$/u, "");
    for (const [open, close] of ["()", "[]", "{}", "<>"].map((b) => [...b]))
      if (
        doi.endsWith(close!) &&
        doi.split(close!).length > doi.split(open!).length
      )
        doi = doi.slice(0, -1);
    doi = doi.replace(
      /(?:\/(?:e?pdf|full|fulltext|abstract|html)|\.pdf|\.full(?:-text)?|\/fulltext\.html)$/iu,
      "",
    );
  }
  // bioRxiv puts the version of the text behind the DOI of the work.
  doi = doi.replace(/^(10\.1101\/.*\d)v\d{1,2}$/iu, "$1");
  return /^10\.\d{4,9}(?:\/|%2F)./iu.test(doi) ? doi : "";
}
/** The printed characters as the DOI itself has them. */
const doiValue = (raw: string) =>
  raw
    .replace(/[\s\u00AD\u200B-\u200D\u2060\uFEFF]+/gu, "")
    .replace(/[\u2010-\u2015\u2212]/gu, "-")
    .replace(/&lt;/giu, "<")
    .replace(/&gt;/giu, ">")
    .replace(/%(?:2F|3[ABCE]|2[389]|5[BD])/giu, decodeURIComponent);
/** Words that follow a DOI and are no part of it. */
const behindDoi =
  /^(?:accessed|retrieved|available|abgerufen|zugriff|https?:|www\.|doi\b|pmc?id\b|pmc\d|arxiv\b|epub|and|und|in|at|on|pp?\b|vol\b|no\b)/iu;
/**
 * The printed DOI. A line break may cut it, so the words behind it may belong
 * to it. `readings` holds every form the text allows, the longest first.
 */
function printedDoi(text: string) {
  const index = /10\.\d{4,9}(?:\/|%2F)/iu.exec(text)?.index;
  if (index === undefined) return undefined;
  const pieces = [...text.slice(index).matchAll(/(\s*)(\S+)/gu)].slice(0, 5);
  let end = 0,
    raw = "",
    joins = true;
  const readings: string[] = [];
  for (const [i, [whole, space, piece]] of pieces.slice(0, 4).entries()) {
    if (i) {
      const before = text.slice(index, index + end);
      const open = /[-‐-―/_]$/u.test(before);
      const wrapped = space!.includes("\n");
      if (
        behindDoi.test(piece!) ||
        !(open || wrapped || before.endsWith(".")) ||
        !(/^[\p{Ll}\d(<]/u.test(piece!) || (open && /\d/u.test(piece!)))
      )
        break;
      const last = !pieces[i + 1];
      joins &&=
        !/^(?:1[5-9]|20)\d{2}\P{N}*$/u.test(piece!) &&
        (open ||
          (last && (wrapped || /\d/u.test(piece!))) ||
          (wrapped && /^\d+(?:[-./]\w|\d{4})/u.test(piece!)));
    }
    end += whole.length;
    const reading = withoutDoiTail(text.slice(index, index + end));
    if (!reading) continue;
    if (joins || !raw) raw = reading;
    if (!readings.includes(doiValue(reading)))
      readings.unshift(doiValue(reading));
  }
  // "10.1016/S0140-6736(19)30212-": its last line was taken for a page number.
  const rest = text.slice(index, index + end);
  if (raw && end === text.length - index && /[-_]\s*$/u.test(rest))
    readings.unshift(doiValue(rest));
  return raw ? { index, raw, value: doiValue(raw), readings } : undefined;
}
/**
 * Every DOI that the printed text may mean, the longest first. More than one
 * says that nobody can tell where the DOI ends.
 */
export const doiReadings = (text: string): readonly string[] =>
  printedDoi(text)?.readings ?? [];

function parse(text: string, span: Span): StructuredReference | null {
  const originalInput = text.slice(span.start, span.end);
  const contentOffset = entryMarker.exec(originalInput)?.[0].length ?? 0;
  const originalText = originalInput.slice(contentOffset);
  const csl: Csl = {};
  const fieldSources: Record<string, FieldSource> = {};
  function evidence(
    key: string,
    raw: string,
    offset: number,
    normalized?: string,
  ) {
    fieldSources[key] = {
      raw,
      span: {
        start: span.start + contentOffset + offset,
        end: span.start + contentOffset + offset + raw.length,
      },
      ...(normalized === undefined ? {} : { normalized }),
    };
  }
  function field(
    key: Exclude<keyof Csl, "author" | "editor" | "issued">,
    raw: string,
    offset: number,
    normalized?: string,
  ) {
    csl[key] = raw;
    evidence(key, raw, offset, normalized);
  }
  function typeFrom(type: "article-journal" | "book", key: string) {
    const source = fieldSources[key];
    if (source) {
      csl.type = type;
      fieldSources.type = { ...source, normalized: type };
    }
  }
  const doi = printedDoi(originalText);
  if (doi) {
    csl.DOI = doi.value;
    evidence("DOI", doi.raw, doi.index, doi.value.toLowerCase());
  }
  const url = /https?:\/\/[^\s]+/du.exec(originalText);
  if (url && !/^https?:\/\/(?:dx\.)?doi\.org\//iu.test(url[0])) {
    const value = url[0].replace(/[.,;]$/u, "");
    field("URL", value, url.index);
  }
  const isbn = /\bISBN(?:-1[03])?:?\s*([\dX][\dX -]+[\dX])/diu.exec(
    originalText,
  );
  if (isbn?.[1]) {
    const normalized = normalizedIsbn(isbn[1]);
    if (normalized) field("ISBN", isbn[1], isbn.indices![1]![0], normalized);
  }
  const issn = /\bISSN:?\s*(\d{4}-?\d{3}[\dX])/diu.exec(originalText);
  if (issn?.[1]) {
    const value = issn[1].replace("-", "");
    const sum = [...value].reduce(
      (total, digit, index) =>
        total +
        (digit.toUpperCase() === "X" ? 10 : Number(digit)) * (8 - index),
      0,
    );
    if (sum % 11 === 0) field("ISSN", issn[1], issn.indices![1]![0], value);
  }
  const pmid = /\bPMID:\s*(\d+)\b/diu.exec(originalText);
  if (pmid?.[1]) field("PMID", pmid[1], pmid.indices![1]![0]);
  const pmcid = /\bPMCID:\s*(PMC\d+)\b/diu.exec(originalText);
  if (pmcid?.[1]) field("PMCID", pmcid[1], pmcid.indices![1]![0]);
  const mask = (value: string) => " ".repeat(value.length);
  const yearText = originalText.replace(
    /https?:\/\/[^\s]+|10\.\d{4,9}\/[^\s]+/gu,
    mask,
  );
  // Web page cues: an access date, an APA retrieval phrase or the NLM medium.
  const webCue =
    accessDate.exec(yearText) ??
    retrievedLink.exec(originalText) ??
    /\[Internet\]/u.exec(originalText);
  const datedText = yearText.replace(accessDate, mask);
  const year = date.exec(datedText);
  if (year) {
    csl.issued = { literal: year[0] };
    evidence("issued", year[0], year.index);
  }
  let authorsTruncated: boolean | undefined;
  function authors(
    raw: string,
    offset: number,
    syntax: AuthorSyntax = "family-given",
  ) {
    const truncation = /(?:et al\.|u\.\s*a\.)/du.exec(raw);
    if (truncation) {
      authorsTruncated = true;
      evidence("authorsTruncated", truncation[0], offset + truncation.index);
      raw = raw.slice(0, truncation.index).replace(/[,\s]+$/u, "");
    }
    // Initial punctuation can also delimit the author sentence in Chicago/MLA.
    if (
      /,(?:\s*[\p{Lu}]\.)*\s*[\p{Lu}]$/u.test(raw) &&
      originalText[offset + raw.length] === "."
    )
      raw += ".";
    if (!raw.trim()) return;
    // An all-caps acronym alone ("WHO."): its sentence dot is no part of it.
    const acronym = /^\p{Lu}{2,6}(?=\.?$)/u.exec(raw);
    if (acronym) {
      csl.author = [{ literal: acronym[0] }];
      evidence("author", acronym[0], offset);
      evidence("author.0.literal", acronym[0], offset);
      return;
    }
    evidence("author", raw, offset);
    if (organisationName.test(raw)) {
      csl.author = [{ literal: raw }];
      evidence("author.0.literal", raw, offset);
      return;
    }
    const names: Name[] = [];
    let cursor = 0;
    const authorSyntax = authorSyntaxes[syntax];
    for (const part of authorSyntax.split(raw)) {
      const clean = part.trim().replace(/,$/u, "");
      if (!clean) continue;
      const position = raw.indexOf(clean, cursor);
      cursor = position + clean.length;
      const nameSyntax =
        syntax === "family-given" &&
        authorSyntaxes["initial-first"].person.test(clean)
          ? authorSyntaxes["initial-first"]
          : authorSyntax;
      const person = nameSyntax.person.exec(clean);
      const index = names.length;
      if (person?.[1] && person[2]) {
        const { familyGroup, givenGroup } = nameSyntax;
        const family = person[familyGroup]!;
        const given = person[givenGroup]!.trimEnd();
        names.push({ family, given });
        evidence(
          `author.${index}.family`,
          family,
          offset + position + person.indices![familyGroup]![0],
        );
        evidence(
          `author.${index}.given`,
          given,
          offset + position + person.indices![givenGroup]![0],
        );
      } else {
        // Unmarked names are retained literally; never invent family/given parts.
        names.push({ literal: clean });
        evidence(`author.${index}.literal`, clean, offset + position);
      }
    }
    if (names.length) csl.author = names;
  }
  function take(
    key: Exclude<keyof Csl, "author" | "editor" | "issued">,
    match: RegExpExecArray,
    group: number | string,
    base: number,
  ) {
    const value =
      typeof group === "number" ? match[group] : match.groups?.[group];
    const indices =
      typeof group === "number"
        ? match.indices?.[group]
        : match.indices?.groups?.[group];
    if (value && indices) field(key, value, base + indices[0]);
  }
  // Recognize numeric/note openings before scanning early author-date layouts.
  // A late publication date must not turn a title or container into authors.
  let bodyOffset: number | undefined;
  let layout: Layout | undefined;
  const ieee = ieeeAuthors.exec(originalText);
  if (ieee?.[1]) {
    authors(ieee[1], 0, "initial-first");
    bodyOffset = ieee[0].length;
    layout = "ieee";
  }
  const medical = compactAuthors.exec(originalText);
  if (medical?.[1]) {
    const rawAuthors = medical[0].trimEnd();
    authors(
      rawAuthors.endsWith("et al.") ? rawAuthors : medical[1],
      0,
      "compact",
    );
    bodyOffset = medical[0].length;
    layout = "medical";
  }
  const acs = acsAuthors.exec(originalText);
  if (
    acs?.[1] &&
    (/\b[12]\d{3}[a-z]?,\s*\d+(?:\s*\([^)]+\))?,\s*(?:\d|e\d)/u.test(
      originalText,
    ) ||
      acsImprint.test(originalText) ||
      acsPlacelessImprint.test(originalText))
  ) {
    authors(acs[1], 0);
    bodyOffset = acs[0].length;
    layout = "acs";
  }
  const springer = springerAuthors.exec(originalText);
  if (springer?.[1]) {
    authors(springer[1], 0);
    bodyOffset = springer[0].length;
    layout = "springer";
  }
  const oxford = oxfordOpening(originalText);
  if (bodyOffset === undefined && oxford) {
    authors(oxford.match[1]!, 0, oxford.list ? "list" : undefined);
    bodyOffset = oxford.match[0].length;
    layout = "oxford";
  }
  // An organisation sentence before a title sentence opens the entry even when
  // the date follows the title: the organisation is never read with the title.
  const organisation = organisationOpening.exec(originalText);
  const organisationAuthor =
    organisation?.[1] &&
    institutionHead.test(organisation[1]) &&
    organisationTail.test(originalText.slice(organisation[0].length))
      ? organisation
      : null;
  if (
    bodyOffset === undefined &&
    year &&
    !(organisationAuthor && organisationAuthor[0].length <= year.index)
  ) {
    const prefix = originalText.slice(0, year.index);
    const suffix = originalText.slice(year.index + year[0].length);
    const authorLike = /^[\p{L}\p{M}\s.,’'&-]+$/u.test(
      prefix.replace(/\s*\(\s*$/u, ""),
    );
    if (authorLike && /\(\s*$/u.test(prefix) && /^\)\.?\s+/u.test(suffix)) {
      const authorText = prefix.replace(/\s*\(\s*$/u, "");
      authors(authorText, 0);
      bodyOffset =
        year.index + year[0].length + /^\)\.?\s+/u.exec(suffix)![0].length;
      layout = "early-date";
    } else if (
      authorLike &&
      /,\s+$/u.test(prefix) &&
      /^\.\s+/u.test(suffix) &&
      /^[\p{L}\p{M}’' -]+,\s*[\p{L}\p{M}’' -]+/u.test(prefix)
    ) {
      authors(prefix.replace(/,\s+$/u, ""), 0);
      bodyOffset =
        year.index + year[0].length + /^\.\s+/u.exec(suffix)![0].length;
      layout = "iso";
    } else if (
      authorLike &&
      // "Family, I. 2020." or an acronym author with no dot: "OECD 2019." Two
      // capitals may be a surname ("LI 2019."), so an acronym needs three.
      (/\.\s+$/u.test(prefix) || /^\p{Lu}{3,6}\s+$/u.test(prefix)) &&
      /^\.\s+/u.test(suffix)
    ) {
      authors(prefix.replace(/\.?\s+$/u, ""), 0);
      bodyOffset =
        year.index + year[0].length + /^\.\s+/u.exec(suffix)![0].length;
      layout = "early-date";
    }
  }
  if (bodyOffset === undefined) {
    const opening =
      mlaInitialsAuthors.exec(originalText) ??
      mlaTruncatedAuthors.exec(originalText) ??
      /^([\p{L}\p{M}'’ -]+,\s*[\p{L}\p{M}.'’ -]+?(?:,\s+(?:and|und)\s+\p{Lu}[\p{L}\p{M}.'’-]*(?:\s+\p{Lu}[\p{L}\p{M}.'’-]*){0,3})?)\.\s+(?=[“„"‘']|[^,]+\.(?:\s|$))/du.exec(
        originalText,
      );
    if (opening?.[1]) {
      authors(opening[1], 0);
      bodyOffset = opening[0].length;
      layout = "mla";
    }
  }
  if (bodyOffset === undefined) {
    const organisation = organisationAuthor;
    if (organisation?.[1]) {
      // One literal name: "and" inside it never splits it into persons.
      csl.author = [{ literal: organisation[1] }];
      evidence("author", organisation[1], 0);
      evidence("author.0.literal", organisation[1], 0);
      bodyOffset = organisation[0].length;
      layout = "medical";
    }
  }
  function publicationDate(match: RegExpExecArray, base: number) {
    const value = match.groups?.issued;
    const indices = match.indices?.groups?.issued;
    if (value && indices) {
      csl.issued = { literal: value };
      evidence("issued", value, base + indices[0]);
    }
  }
  // Dates in a title are not publication dates. Only the text after the title
  // supplies one: a matched tail, or else its only free year.
  const tailDated =
    layout !== undefined && !["early-date", "iso", "mla"].includes(layout);
  if (tailDated) {
    delete csl.issued;
    delete fieldSources.issued;
  }
  let tailOffset: number | undefined;
  if (bodyOffset !== undefined) {
    const body = originalText.slice(bodyOffset);
    const quoted = quotedTitle(body, layout === "medical");
    const plain =
      layout === "oxford"
        ? /^(.+?)\s+(?=\([^():]+:\s*[^()]+,\s*[12]\d{3}[a-z]?\))/du.exec(body)
        : layout === "acs"
          ? /^(.+?)[.;](?:\s+|$)/du.exec(body)
          : /^(.+?)\.(?:\s+|$)/du.exec(body);
    // A known abbreviation or an initial is not a safe sentence delimiter.
    const abbreviated = (title: string) =>
      /(?:^|\s)(?:Dr|Prof|Mr|Mrs|Ms|St|Sr|Jr|\p{Lu})$/u.test(title);
    const ambiguous = plain?.[1] && abbreviated(plain[1]);
    // An APA title may hold a subtitle or an abbreviation after a period: the
    // first of up to four sentence breaks whose remainder is a known tail
    // ends it. With none, the first break ends it as before (#479).
    let apaTitle: RegExpExecArray | null = null;
    if (layout === "early-date" && !closingQuotes[body[0] ?? ""]) {
      const breaks = [...body.matchAll(/\.(?:\s+|$)/gu)].slice(
        0,
        maxTitleBreaks,
      );
      let sentenceStart = 0;
      for (const boundary of breaks) {
        const candidate = body.slice(0, boundary.index);
        // An edition statement ("3rd edn.") follows the title, never is it.
        if (editionStatement.test(candidate.slice(sentenceStart))) break;
        sentenceStart = boundary.index + boundary[0].length;
        if (!candidate || abbreviated(candidate)) continue;
        const rest = body.slice(boundary.index + boundary[0].length);
        // Text past the first break with journal syntax or a link is a tail
        // the title must not swallow, unless a journal follows it: the first
        // break ends the title as before.
        if (
          boundary !== breaks[0] &&
          journalOrLinkSyntax.test(
            body.slice(breaks[0]!.index, boundary.index),
          ) &&
          !apaJournal(rest)
        )
          break;
        if (!apaTail(rest)) continue;
        apaTitle = new RegExp(
          `^([\\s\\S]{${candidate.length}})\\.(?:\\s+|$)`,
          "du",
        ).exec(body);
        break;
      }
    }
    const title = closingQuotes[body[0] ?? ""]
      ? quoted
      : (apaTitle ?? (ambiguous ? null : plain));
    if (title?.[1]) {
      take("title", title, 1, bodyOffset);
      const restOffset = bodyOffset + title[0].length;
      tailOffset = restOffset;
      const rest = originalText.slice(restOffset);
      const journal =
        journalPatterns[layout ?? "early-date"].exec(rest) ??
        (layout === "mla" ? chicagoJournal.exec(rest) : null) ??
        (layout === "early-date" && !quoted ? apaJournal(rest) : null);
      const chapter =
        (layout === "ieee"
          ? (ieeeProceedings.exec(rest) ?? ieeeChapter.exec(rest))
          : null) ??
        (layout === "acs" ? acsChapter.exec(rest) : null) ??
        paginatedChapter.exec(rest) ??
        markedChapter.exec(rest);
      if (journal) {
        publicationDate(journal, restOffset);
        take(
          (layout === "medical" &&
            /\b(?:J|Int|Arch|Med|Nat|Sci|Res|Am|Br|Eur)\b/u.test(
              journal.groups?.container ?? "",
            )) ||
            /\b(?:J|Int|Proc|Rev|Sci|Res|Med|Nat|Soc|Am|Br|Eur|Trans)\./u.test(
              journal.groups?.container ?? "",
            )
            ? "container-title-short"
            : "container-title",
          journal,
          "container",
          restOffset,
        );
        take("volume", journal, "volume", restOffset);
        take("issue", journal, "issue", restOffset);
        take(
          journal.groups?.pages?.startsWith("e") ? "article-number" : "page",
          journal,
          "pages",
          restOffset,
        );
      } else if (chapter) {
        publicationDate(chapter, restOffset);
        take("container-title", chapter, "container", restOffset);
        take("publisher", chapter, "publisher", restOffset);
        take("publisher", chapter, "placeless", restOffset);
        take("publisher-place", chapter, "place", restOffset);
        take("page", chapter, "pages", restOffset);
        csl.type = "chapter";
        const containerEnd = chapter.indices?.groups?.container?.[1];
        if (containerEnd !== undefined)
          evidence("type", rest.slice(0, containerEnd), restOffset, csl.type);
      } else {
        const book = /^(?:https?:\/\/|doi:)/iu.test(rest)
          ? null
          : (bookPatterns[layout ?? "early-date"].exec(rest) ??
            (layout === "acs" ? acsBook.exec(rest) : null));
        const mlaPublisher =
          layout === "mla"
            ? /^(.+?),\s*[12]\d{3}[a-z]?\.(?:\s|$)/du.exec(rest)
            : null;
        if (book && !/^https?:\/\//iu.test(book.groups?.publisher ?? "")) {
          publicationDate(book, restOffset);
          take("publisher-place", book, "place", restOffset);
          take("publisher", book, "publisher", restOffset);
        } else if (mlaPublisher) take("publisher", mlaPublisher, 1, restOffset);
        else if (layout === "early-date" && !quoted) {
          // APA book publisher: a single final sentence, with no journal or identifier syntax.
          const publisher = /^([^,:\r\n]+)\.\s*$/du.exec(rest);
          if (
            publisher &&
            !/https?:|doi:|ISBN|ISSN|PMID|PMCID|10\.\d{4}|\d+\s*\(/u.test(rest)
          )
            take("publisher", publisher, 1, restOffset);
        }
      }
    }
  }
  if (tailDated && tailOffset !== undefined && !csl.issued) {
    const tail = datedText
      .slice(tailOffset)
      .replace(isbnOrIssn, mask)
      .replace(laterDate, mask);
    const freeYears = [...tail.matchAll(freeYear)];
    // Two different years ("2020 or 2021", a reprint year) are a guess: none.
    const [only] = freeYears;
    if (only && new Set(freeYears.map((match) => match[0])).size === 1) {
      csl.issued = { literal: only[0] };
      evidence("issued", only[0], tailOffset + only.index);
    }
  }
  const titleStart =
    fieldSources.title?.span &&
    fieldSources.title.span.start - span.start - contentOffset;
  const legal = legalSignal(originalText, csl, titleStart);
  if (
    !year &&
    !doi &&
    !url &&
    !isbn &&
    !issn &&
    !pmid &&
    !pmcid &&
    !csl.author &&
    !legal
  )
    return null;
  if (legal) {
    // Outside every Data source's coverage (ADR-0011): Not verifiable.
    csl.type = legal.type;
    evidence("type", legal.raw, legal.index, csl.type);
    // An instrument, section or page number read as the year is replaced by
    // the first real year, or by none.
    const issued = fieldSources.issued?.span;
    const legalDated = datedText.replace(legalNumber, mask);
    if (issued) {
      const start = issued.start - span.start - contentOffset;
      const end = issued.end - span.start - contentOffset;
      if (legalDated.slice(start, end) !== datedText.slice(start, end)) {
        delete csl.issued;
        delete fieldSources.issued;
        const year = date.exec(legalDated);
        if (year) {
          csl.issued = { literal: year[0] };
          evidence("issued", year[0], year.index);
        }
      }
    }
  }
  const conference = legal ? null : conferenceCue.exec(originalText);
  if (conference && (!csl.type || csl.type === "chapter")) {
    csl.type = "paper-conference";
    evidence("type", conference[0], conference.index, csl.type);
  }
  if (!csl.type) {
    // A web page has a link it was retrieved from and no container or imprint.
    const imprint =
      csl["container-title"] ||
      csl["container-title-short"] ||
      csl.publisher ||
      csl.ISBN;
    const report = reportLabel.exec(originalText);
    if (report && !csl["container-title"] && !csl["container-title-short"]) {
      csl.type = "report";
      evidence("type", report[0], report.index, csl.type);
    } else if (csl.URL && webCue && !imprint) {
      csl.type = "webpage";
      evidence("type", webCue[0].trimEnd(), webCue.index, csl.type);
    } else if (csl["container-title"] || csl["container-title-short"])
      // A container is a journal: CSL "article" is the preprint type, which
      // citation styles render without the container.
      typeFrom(
        "article-journal",
        csl["container-title"] ? "container-title" : "container-title-short",
      );
    else if (csl.ISBN || csl.publisher)
      typeFrom("book", csl.ISBN ? "ISBN" : "publisher");
  }
  return {
    originalText: originalInput,
    span,
    csl,
    fieldSources,
    ...(authorsTruncated ? { authorsTruncated } : {}),
    structuring: { path: "parser", version: "citation-styles/11" },
  };
}

export function createParser({
  referenceLimit = 1000,
}: { referenceLimit?: number } = {}): Structuring {
  return {
    structure(text) {
      const references: StructuredReference[] = [];
      const rejected: StructuringResult["rejected"] = [];
      for (const span of split(text)) {
        const reference = parse(text, span);
        if (reference) {
          references.push(reference);
          if (references.length > referenceLimit)
            throw new ReferenceLimitExceeded(referenceLimit);
        } else
          rejected.push({
            originalText: text.slice(span.start, span.end),
            span,
            reason: "no-reference-features",
          });
      }
      return {
        references,
        rejected,
        guidance: references.length ? null : "no-references",
        quotaConsumed: 0,
        referenceLimit,
      };
    },
  };
}

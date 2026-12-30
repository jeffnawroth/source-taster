// SPDX-License-Identifier: AGPL-3.0-or-later
// Identity by text (#535, ADR-0008): a Candidate is compared with the whole
// printed Reference instead of its parsed fields. Pure rules, no I/O.
import { clean } from "./comparison-normalization.ts";
import {
  createParser,
  type Csl,
  type Name,
  type StructuredReference,
} from "./structuring.ts";
import type { RetrievedCandidate } from "./verification.ts";

/** Every outcome-changing edit of this module needs a new value. */
export const textMatchRules = "text-match-535-2";
/**
 * Which similar but unidentified records keep a Reference from being Not
 * found: every one, or only those that agree in this many of first author,
 * year, volume and first page. Chosen on half A of the fresh sample and
 * confirmed on half B (docs/implementation/535-rebuild-analysis.md).
 */
export const nearMatchAgreement = 2;
const maximumText = 5000;
const maximumTitle = 500;

const names = (list?: Name[]) =>
  (list ?? [])
    .map((n) => n.literal ?? [n.family, n.given].filter(Boolean).join(", "))
    .join("; ");
/** The Reference as one printed line, for fields a person entered or edited. */
function printedFields(csl: Csl): string {
  const volume = [csl.volume, csl.issue ? `(${csl.issue})` : ""].join("");
  const container = csl["container-title"] ?? csl["container-title-short"];
  return [
    names(csl.author),
    csl.issued ? `(${csl.issued.literal})` : "",
    csl.title,
    [
      container && csl.type === "chapter" ? `In ${container}` : container,
      volume,
      csl["article-number"] ?? csl.page,
    ]
      .filter(Boolean)
      .join(", "),
    names(csl.editor),
    [csl["publisher-place"], csl.publisher].filter(Boolean).join(": "),
  ]
    .filter(Boolean)
    .join(". ");
}
const sorted = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(sorted)
    : value && typeof value === "object"
      ? Object.fromEntries(
          Object.entries(value)
            .filter(([, v]) => v !== undefined)
            .sort(([x], [y]) => (x < y ? -1 : 1))
            .map(([k, v]) => [k, sorted(v)]),
        )
      : value;
const parser = createParser();
/**
 * The original text still says what the fields say: the parser made them, or
 * they arrived unchanged with their text (API, re-submission). Fields that a
 * person edited or a library import supplied replace the text.
 */
function unedited(reference: StructuredReference): boolean {
  if (reference.imported) return false;
  if (reference.structuring.path !== "user") return true;
  const { references } = parser.structure(reference.originalText);
  return (
    references.length === 1 &&
    JSON.stringify(sorted(references[0]!.csl)) ===
      JSON.stringify(sorted(reference.csl))
  );
}
const at = String.raw`(?:@|[([{]\s*(?:at|ät)\s*[)\]}])`;
const dot = String.raw`(?:\.|\s*[([{]\s*(?:dot|punkt)\s*[)\]}]\s*)`;
const domain =
  "com|org|net|edu|gov|mil|int|info|io|eu|de|at|ch|uk|fr|nl|it|es|us";
/** Web addresses, DOIs and e-mail addresses, also incomplete or wrapped ones. */
const addresses = [
  // The rest of an address that a line break cut follows as its own word.
  /(?:\b[a-z][a-z\d+.-]*:\s*\/\s?\/\s*|\bwww\.)\S*(?:(?<=[/\-_=?&%#~+])\s+\S+|\s+(?=\S*[?=&%#_])\S+)*/giu,
  /\bdoi:?\s*10\.\d{4,}\/\s?\S+|\b10\.\d{4,}\/\s?\S+/giu,
  new RegExp(
    String.raw`[^\s@<>()]+\s*${at}\s*(?:[\p{L}\d-]+${dot})+\p{L}{2,}`,
    "giu",
  ),
  /[^\s@<>()]+@[^\s@<>()]+/gu,
  // Without a scheme: a host with a path, or a plain host name.
  new RegExp(
    String.raw`(?<![\p{L}\d.-])(?:[\p{L}\d-]+\.)+(?:[a-z]{2,24}|(?:${domain.toUpperCase()}))(?::\d+)?[/?#]\S*(?:\s+(?=\S*[?=&%#_])\S+)*`,
    "gu",
  ),
  new RegExp(
    String.raw`(?<![\p{L}\d.-])(?:[a-z\d-]+\.)+(?:${domain})(?![\p{L}\d-]|\.\p{L})`,
    "gu",
  ),
];
/** Text as it may leave the server: no address in it (privacy text, #535). */
export const withoutAddresses = (text: string) =>
  addresses
    .reduce((value, address) => value.replace(address, " "), text)
    .replace(/\s+/gu, " ")
    .trim();
export interface ReferenceWording {
  /** The text that is compared, without addresses. */
  text: string;
  /**
   * The text that is searched for. The Data sources read only its first part,
   * so a title behind a long author list comes first.
   */
  query: string;
  /** The searched part holds the title as far as anyone can tell. */
  titleSearched: boolean;
  /** A court decision, which no Data source of this search lists. */
  courtDecision: boolean;
  /** Only these References can be Not found (Owner decision, #535). */
  contribution: boolean;
  /** Clearly a journal article, so no book catalogue is responsible. */
  journalArticle: boolean;
}
export function wordingOf(reference: StructuredReference): ReferenceWording {
  const printed = unedited(reference);
  const whole = printed ? reference.originalText : printedFields(reference.csl);
  // Cut first, at a word: the rules below read the text more than once.
  const full =
    whole.length > maximumText
      ? whole.slice(0, maximumText).replace(/(?<!\S)\S*$/u, "")
      : whole;
  const text = withoutAddresses(full)
    // The number of the entry in its list is no detail of the work.
    .replace(/^(?:\[\d{1,4}\]|\(?\d{1,3}[.)])\s*(?=\D)/u, "");
  const { type, title: parsedTitle } = reference.csl;
  const title = parsedTitle ? withoutAddresses(parsedTitle) : "";
  const at = title ? text.indexOf(title) : -1;
  const late = at > longOpening;
  // Numbers in a title such as "Lanterns 1914-1918" are no volume or page.
  // The parser may have taken "In …" for a part of the title.
  const [ownTitle = ""] = title.split(/(?<=[.?!]\s+)(?=In:?\s)/u);
  const shape = undated(at < 0 ? text : text.replace(ownTitle, " "));
  return {
    text,
    query: late ? `${title} ${text.replace(title, " ")}` : text,
    titleSearched: at >= 0 || text.length <= searchedText,
    courtDecision: courtDecision.test(text),
    contribution:
      hasContributionShape(full, shape) &&
      (printed || !type || enteredContributions.has(type)),
    journalArticle:
      (volumeAndPage.test(shape) || volumeAndIssue.test(shape)) &&
      !inVolume(shape),
  };
}
/** Google Books reads 300 characters of the text, OpenAlex 30 words. */
const searchedText = 300;
const longOpening = 150;

const outOfScopeCue =
  /https?:|www\.|\bthes[ie]s\b|dissertation|habilitation|\breport\b|working paper|white ?paper|technical note|discussion paper|policy brief|\bpatent\b|retrieved|accessed|available (?:at|from|online)|\w+arbeit\b(?=[^\p{L}]*(?:,|\)|\]|\.|$))|\w*bericht\b(?=[^\p{L}]*(?:,|\)|\]|\.|$))|abgerufen|zugriff am|\b(?:urteil|beschluss)\b/iu;
/** "BGH, Urteil vom …" and "… v. …, 410 U.S. 113". */
const courtDecision =
  /^(?:BGH|BVerfG|BVerwG|BAG|BFH|BSG|BPatG|BayObLG|EuGH|EuG|EGMR|OLG|LG|AG|KG|OVG|VGH|VG|LAG|ArbG|LSG|SG|FG)\b[^.]{0,60}?(?:Urteil|Urt\.|Beschluss|Beschl\.|Az\.)|\b(?:Urteil|Urt\.|Beschluss|Beschl\.)\s+v(?:om|\.)\s+\d{1,2}\.|\sv\.?\s+\p{Lu}.*\b\d+\s+(?:U\.\s?S\.|S\.\s?Ct\.|F\.\s?(?:2d|3d|4th|Supp))/u;
const month =
  "(?:jan|feb|mar|mär|apr|may|mai|jun|jul|aug|sep|oct|okt|nov|dec|dez)\\p{L}*\\.?";
const datesAndIdentifiers = [
  new RegExp(
    String.raw`\b${month}\s+\d{1,2}(?:st|nd|rd|th)?(?!\d)(?:,?\s+\d{4})?|\b\d{1,2}(?:\.|st|nd|rd|th)?\s+${month}(?:,?\s+\d{4})?`,
    "giu",
  ),
  /\b\d{1,2}[:.]\d{2}(?::\d{2})?\s*(?:Uhr|h|[ap]\.?m\.?|GMT|UTC|CES?T)(?!\p{L})/giu,
  /\b(?:ISBN|ISSN)(?:-1[03])?:?\s*[\d\s-]+X?/giu,
  /\barXiv:?\s*\S+/giu,
];
/** Dates, times and identifiers hold numbers that look like volume and page. */
const undated = (text: string) =>
  datesAndIdentifiers.reduce((value, part) => value.replace(part, " "), text);
/** Citation styles whose shapes these rules do not know. */
const foreignStyle = /(?<!:)\/\/|№|\[[A-Z]\]/u;
const year = String.raw`(?:1[5-9]|20)\d{2}(?!\d)`;
const pageCount = String.raw`(?!\d|\s*(?:pp?|S|pages|Seiten)\b)`;
// "12(3), 101", "12: 101" and "12, 2019, 101", but neither "2015, 320" nor
// "2, 2015", "10,000" or "320 pp.".
const volumeAndPage = new RegExp(
  String.raw`(?<![\d,.])(?!${year})(?!\d{1,3},\d{3}(?!\d))\d+\s*(?:\([^)]{1,12}\))?\s*(?:[:,]\s*${year}\s*)?[:,]\s*(?:pp?\.?\s*)?[A-Za-z]{0,3}(?!${year}(?!\s*[-–—]))\d+${pageCount}`,
  "u",
);
const volumeWord = /\b(?:vol(?:ume)?|bd|band|jg)\b\.?\s*\d+/iu;
const issueWord = /\b(?:no|nr|issue|iss|pp?|s|h|heft)\b\.?\s*\d+/iu;
const volumeAndIssue = new RegExp(
  String.raw`\b(?!${year})\d{1,4}\s*\(\s*\d{1,3}(?:[-–/]\d{1,3})?\s*\)`,
  "u",
);
const inContainer = /(?:^|[.,;:?!"”’)\s])In:?\s+\p{Lu}/u;
const pageRange = new RegExp(
  String.raw`(?<![\d-])(?!${year}\s*[-–])\d{1,5}\s*[-–]\s*\d{1,5}\b(?!-)`,
  "u",
);
const printedPages = /\b(?:pp?|S)\.\s*\d+\s*[-–]\s*\d+/u;
const proceedings =
  /\b(?:proceedings|proc\.|conference|symposium|workshop|Tagungsband|Konferenz)/iu;
const editors = /\b(?:eds?|hrsg|hg)\b/iu;
const enteredContributions = new Set([
  "article",
  "article-journal",
  "article-magazine",
  "article-newspaper",
  "chapter",
  "paper-conference",
]);
const inVolume = (text: string) =>
  (inContainer.test(text) && pageRange.test(text)) || editors.test(text);
/** Volume, issue and page as only an article prints them: 12(3), 101. */
const articleNumbers = new RegExp(
  String.raw`\b\d{1,4}\s*\(\s*\d{1,3}(?:[-–/]\d{1,3})?\s*\)\s*[:,]\s*(?:pp?\.?\s*)?[A-Za-z]{0,3}\d+${pageCount}`,
  "u",
);
/** "(3rd ed., Vol. 2, pp. 1-450)" of a work that appeared in no other one. */
const edition = /\b\d+(?:st|nd|rd|th)\s+ed\b|\b(?:Aufl|Auflage|edition)\b/iu;
/** A journal article, chapter or conference paper by the shape of its text. */
function hasContributionShape(full: string, text: string): boolean {
  const letters = text.match(/\p{L}/gu)?.length ?? 0;
  const latin = text.match(/\p{Script=Latin}/gu)?.length ?? 0;
  if (latin <= 0.8 * letters || foreignStyle.test(full)) return false;
  // "A case report" in an article's title says nothing about its kind.
  if (articleNumbers.test(text)) return true;
  if (outOfScopeCue.test(full)) return false;
  const container = inContainer.test(text);
  if (edition.test(text) && !container) return false;
  return (
    volumeAndPage.test(text) ||
    (volumeWord.test(text) && issueWord.test(text)) ||
    volumeAndIssue.test(text) ||
    (container && pageRange.test(text)) ||
    printedPages.test(text) ||
    (proceedings.test(text) && (container || pageRange.test(text)))
  );
}

const folded: Record<string, string> = {
  ß: "ss",
  ø: "o",
  ł: "l",
  ı: "i",
  æ: "ae",
  œ: "oe",
  đ: "d",
};
export const plain = (value: string | undefined) =>
  clean(value ?? "")
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[ßøłıæœđ]/gu, (c) => folded[c]!)
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
const expanded: Record<string, string> = {
  ä: "ae",
  ö: "oe",
  ü: "ue",
  ø: "oe",
  å: "aa",
};
/** A name as printed with and without its umlauts written out. */
const spellings = (value: string | undefined) => [
  ...new Set([
    plain(value),
    plain(
      (value ?? "")
        .normalize("NFC")
        .replace(/[äöüøå]/giu, (c) => expanded[c.toLowerCase()]!),
    ),
  ]),
];
const particles =
  /^(?:(?:van|von|der|den|de|del|della|di|da|dos|du|la|le|ter|ten|zu|zur|al|el) )+/u;
/** Edits needed to find `part` anywhere in `text`. */
function editsWithin(part: string, text: string): number {
  let previous = new Array<number>(text.length + 1).fill(0);
  for (let i = 1; i <= part.length; i++) {
    const row = [i];
    for (let j = 1; j <= text.length; j++)
      row[j] = Math.min(
        previous[j]! + 1,
        row[j - 1]! + 1,
        previous[j - 1]! + (part[i - 1] === text[j - 1] ? 0 : 1),
      );
    previous = row;
  }
  return Math.min(...previous);
}
const similarity = (part: string, text: string) =>
  part ? 1 - editsWithin(part, text) / part.length : 0;
const functionWord = /^(?:of|the|and|in|for|on|de|der|la|et|und|a|an)$/u;
const abbreviates = (short: string, word: string) => {
  if (short[0] !== word[0]) return false;
  if (word.startsWith(short)) return true;
  if (short.length < 3) return false;
  let at = 0;
  for (const c of short) {
    at = word.indexOf(c, at) + 1;
    if (!at) return false;
  }
  return true;
};
/** The words of a journal title appear in order, possibly abbreviated. */
function abbreviatedIn(journal: string, words: readonly string[]): boolean {
  const title = journal.split(" ").filter((w) => w && !functionWord.test(w));
  if (!title.length) return false;
  return words.some((_, start) => {
    let at = start,
      agreed = 0;
    for (const word of title) {
      if (at < words.length && functionWord.test(words[at]!)) at++;
      if (at >= words.length || !abbreviates(words[at]!, word)) break;
      agreed++;
      at++;
    }
    return (
      agreed === title.length ||
      (title.length >= 4 && agreed >= title.length - 1)
    );
  });
}
const volumePositions = [
  /\b(\d{1,4})\s*\(\s*(?:\d|[A-Za-z])/gu,
  /\b(\d{1,4})\s*\/\s*\d/gu,
  /\b(?:vol(?:ume)?|bd|band|jg|jahrgang)\b\.?\s*(\d+)/giu,
  /\b(\d{1,4})\.\s*(?:jg|jahrgang|bd|band)\b/giu,
  // Looks ahead: "2021, 29: 31" prints volume 29 as well.
  // "no. 3, 2019" prints an issue and a year.
  new RegExp(
    String.raw`(?<!\b(?:no|nr|issue|iss|h|heft|pp?|s)\b\.?\s*)(?<!\d)(\d{1,4})(?=\s*[:,]\s*(?:pp?\.?\s*)?[A-Za-z]{0,5}(?!${year}(?!\s*[-–—]))\d)`,
    "giu",
  ),
];
const issuePositions = [
  /\d\s*\(\s*(\d{1,3})(?:[-–/]\d{1,3})?\s*\)/gu,
  /\d\s*\/\s*(\d{1,3})\b/gu,
  /\b(?:no|nr|issue|iss|h|heft)\b\.?\s*(\d+)/giu,
];
const pagePositions = [
  /\b(?:pp?|s|seiten?|pages?|art(?:icle)?|no)\b\.?\s*[A-Za-z]{0,5}(\d+)/giu,
  /(?<=\d\s*(?:\([^)]{1,12}\))?\s*[:,]\s*(?:pp?\.?\s*)?[A-Za-z]{0,5})(?<!\d)(\d+)/gu,
  /(\d+)\s*[-–—]+\s*[A-Za-z]{0,3}\d+/gu,
];
const positions = (text: string, patterns: readonly RegExp[]) =>
  new Set(patterns.flatMap((p) => [...text.matchAll(p)].map((m) => m[1]!)));
const occurrences = (list: readonly string[], value: string) =>
  list.filter((v) => v === value).length;
const digits = (value: string | undefined) => value?.match(/\d+/u)?.[0];

export interface PrintedReference {
  text: string;
  plain: string;
  /** The plain text, also with umlauts written out, between spaces. */
  spelled: readonly string[];
  compact: string;
  words: readonly string[];
  vocabulary: ReadonlySet<string>;
  numbers: ReadonlySet<string>;
  numberList: readonly string[];
  /** Numbers printed where a volume or a first page stands. */
  volumes: ReadonlySet<string>;
  issues: ReadonlySet<string>;
  pages: ReadonlySet<string>;
  /** Volume and page are printed as in an article. */
  article: boolean;
  /** The text says that the work appeared in another one. */
  container: boolean;
}
export function printed(text: string): PrintedReference {
  const value = plain(text);
  const words = value.split(" ").filter(Boolean);
  return {
    text,
    plain: value,
    spelled: spellings(text).map((t) => ` ${t} `),
    compact: value.replace(/ /gu, ""),
    words,
    vocabulary: new Set(words),
    numbers: new Set(text.match(/\d+/gu) ?? []),
    numberList: text.match(/\d+/gu) ?? [],
    volumes: positions(text, volumePositions),
    issues: positions(text, issuePositions),
    pages: positions(text, pagePositions),
    article: volumeAndPage.test(undated(text)) && !outOfScopeCue.test(text),
    container:
      volumeAndPage.test(undated(text)) ||
      volumeAndIssue.test(text) ||
      inVolume(text),
  };
}

interface PrintedRecord {
  title: string;
  /** Each author's family name in every spelling that names them. */
  authors: string[][];
  years: string[];
  volume?: string;
  pages: string[];
  lastPage?: string;
  journals: string[];
  book: boolean;
}
const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" ? (value as Record<string, unknown>) : {};
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
/** Every year the record gives: print, online, or of any edition. */
export function recordYears({
  csl,
  source,
  raw: received,
}: RetrievedCandidate): string[] {
  const raw = object(received);
  const years =
    source === "crossref"
      ? ["issued", "published-print", "published-online"].flatMap((key) =>
          list(list(object(raw[key])["date-parts"])[0]).slice(0, 1),
        )
      : source === "openlibrary"
        ? list(raw["publish_year"])
        : [];
  return [
    ...new Set(
      [csl.issued?.literal.match(/\b[12]\d{3}\b/u)?.[0], ...years]
        .filter((y) => typeof y === "string" || typeof y === "number")
        .map(String),
    ),
  ];
}
/** "van der Berghuis" is also cited as "Berghuis, E. van der". */
const familyNames = (family: string | undefined) => [
  ...new Set(
    spellings(family).flatMap((name) => [name, name.replace(particles, "")]),
  ),
];
/**
 * What the record prints. Print and online years and every journal title are
 * read from the received response, because CSL holds only one of each.
 */
function recordOf(candidate: RetrievedCandidate): PrintedRecord {
  const { csl } = candidate,
    raw = object(candidate.raw);
  const crossref = candidate.source === "crossref";
  const journals = crossref
    ? [...list(raw["container-title"]), ...list(raw["short-container-title"])]
    : [];
  const type = crossref ? raw["type"] : csl.type;
  return {
    title: plain(csl.title).slice(0, maximumTitle),
    authors: (csl.author?.length ? csl.author : (csl.editor ?? [])).map((a) =>
      familyNames(a.family ?? a.literal),
    ),
    years: recordYears(candidate),
    volume: digits(csl.volume),
    pages: [csl.page?.split(/[-–]/u)[0], csl["article-number"]]
      .map(digits)
      .filter((p): p is string => !!p),
    lastPage: digits(csl.page?.split(/[-–]+/u)[1]),
    journals: [
      ...new Set([
        csl["container-title"],
        ...journals.filter((j): j is string => typeof j === "string"),
      ]),
    ]
      .map(plain)
      .filter(Boolean),
    book:
      typeof type === "string" &&
      /book|monograph/u.test(type) &&
      type !== "book-chapter",
  };
}
/** The printed page range that starts here ends on another page. */
function endsElsewhere(text: string, first?: string, last?: string): boolean {
  if (!first || !last) return false;
  const ends = [
    ...text.matchAll(new RegExp(`(?<!\\d)${first}\\s*[-–—]+\\s*(\\d+)`, "gu")),
  ].map(([, end]) =>
    end!.length < first.length
      ? first.slice(0, first.length - end!.length) + end
      : end!,
  );
  const full =
    last.length < first.length
      ? first.slice(0, first.length - last.length) + last
      : last;
  return ends.length > 0 && !ends.includes(full);
}
const shortenedAuthors = /\bet\.? al\b|\bu\. ?a\.|\band others\b|…|\.{3}/iu;
/**
 * The text prints every author of the record in the record's order with fitting
 * initials, and the parsed author list names nobody else.
 */
export function authorsPrinted(
  reference: PrintedReference,
  record: Csl,
  parsed: readonly Name[] = [],
): boolean {
  const authors = record.author?.length ? record.author : (record.editor ?? []);
  const known = authors.flatMap((a) =>
    spellings([a.family, a.given, a.literal].filter(Boolean).join(" ")).flatMap(
      (name) => name.split(" "),
    ),
  );
  const nobodyElse = parsed.every((a) =>
    [a.family, a.given, a.literal]
      .flatMap((part) => (part ?? "").split(/[\s.\-‐–]+/u))
      // Initials are checked beside their family name.
      .filter((word) => word.length > 2 && word !== word.toUpperCase())
      .concat(a.family && a.family.length > 2 ? [a.family] : [])
      .every((word) =>
        spellings(word).some((spelling) =>
          spelling
            .split(" ")
            .every((part) =>
              known.some((k) => k === part || k.startsWith(part)),
            ),
        ),
      ),
  );
  const texts = reference.spelled.map((t) => t.trim().split(" "));
  /** Where the text first prints this author; -1 if it does not. */
  const position = ({ family, given, literal }: Name): number => {
    const initial = plain(given)[0];
    const found = familyNames(family ?? literal)
      .map((name) => name.split(" "))
      .flatMap((name) =>
        texts.map((words) =>
          words.findIndex(
            (_, at) =>
              name.every((word, i) => words[at + i] === word) &&
              (!initial ||
                [
                  ...words.slice(Math.max(0, at - 3), at),
                  words[at + name.length],
                ].some((word) => word?.[0] === initial)),
          ),
        ),
      )
      .filter((at) => at >= 0);
    return found.length ? Math.min(...found) : -1;
  };
  const places = authors.map(position);
  // "et al." stands for everyone after the last printed name.
  const omitted = shortenedAuthors.test(reference.text)
    ? places.indexOf(-1)
    : -1;
  const cited = omitted > 0 ? places.slice(0, omitted) : places;
  return (
    authors.length > 0 &&
    nobodyElse &&
    omitted !== 0 &&
    cited.every((at, i) => at >= 0 && at >= (cited[i - 1] ?? 0))
  );
}
/** The text has room for a title besides the names and the numbers. */
export const printsTitle = (reference: PrintedReference, record: Csl) => {
  const known = new Set(
    names(record.author ?? record.editor)
      .split(/[\s,;]+/u)
      .map(plain),
  );
  return (
    reference.words.filter((w) => /^\p{L}{4,}$/u.test(w) && !known.has(w))
      .length > 3
  );
};
/**
 * The parsed title has no word that the record cannot explain. Parts of other
 * details that the parser took for title words do no harm; an added "no" or a
 * replaced subtitle does.
 */
export function titleExplained(
  title: string,
  candidate: RetrievedCandidate,
): boolean {
  const { csl } = candidate,
    raw = object(candidate.raw);
  const texts = [
    csl.title,
    csl["container-title"],
    csl.publisher,
    csl["publisher-place"],
    csl.volume,
    csl.issue,
    csl.page,
    csl.issued?.literal,
    names(csl.author),
    names(csl.editor),
    ...["title", "subtitle", "container-title", "short-container-title"]
      .flatMap((key) =>
        typeof raw[key] === "string" ? raw[key] : list(raw[key]),
      )
      .filter((v): v is string => typeof v === "string"),
  ];
  const known = new Set(
    texts.flatMap((t) => spellings(t).flatMap((s) => s.split(" "))),
  );
  const together = [...known].join(" ");
  return plain(title.replace(/\bno\.?\s*(?=\d)/giu, " "))
    .split(" ")
    .every(
      (word) =>
        !word ||
        residue.test(word) ||
        known.has(word) ||
        functionWord.test(word) ||
        // A word that the record writes in two, or the text hyphenates.
        (word.length > 5 &&
          plain(csl.title).replace(/ /gu, "").includes(word)) ||
        (word.length > 5 && misprint(word, together.split(" "))),
    );
}
/** Words around a title that say nothing about the work. */
const residue =
  /^(?:\p{L}|\d+(?:[a-z]|pp|st|nd|rd|th)?|proc|proceedings|pp|vol|al|others|preprint|eds?|edition|aufl|auflage|trans)$/u;
const misprint = (word: string, words: Iterable<string>) =>
  word.length > 5 &&
  [...words].some(
    (other) =>
      Math.abs(other.length - word.length) <= 1 &&
      similarity(word, other) >= 0.84 &&
      similarity(other, word) >= 0.84,
  );
/** What the text says about one detail of the record. */
export type DetailAgreement =
  | "agrees"
  | "differs"
  /** The record or the Reference does not state it. */
  | "open";
export type Detail =
  | "title"
  | "author"
  | "issued"
  | "container-title"
  | "volume"
  | "issue"
  | "page";
export interface TextMatch {
  /** Share of the record's title found in the text, 0 to 1. */
  title: number;
  titleWords: number;
  /** The record names an author or editor. */
  named: boolean;
  firstAuthor: boolean;
  anyAuthor: boolean;
  everyAuthor: boolean;
  /** Agreeing evidence among first author, year (±1), volume, first page. */
  agreeing: number;
  details: Readonly<Record<Detail, DetailAgreement>>;
  /** The record is the cited work. */
  identified: boolean;
  /** Identified, and no detail differs. */
  exact: boolean;
  /** Similar, but not identified. */
  near: boolean;
  /**
   * All authors, year and journal agree under another title, such as a
   * translated one.
   */
  sameContext: boolean;
}
/** Every place that prints these words goes on with the same sentence. */
function partOfSentence(title: readonly string[], text: string): boolean {
  const line = text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[ßøłıæœđ]/gu, (c) => folded[c]!);
  const words = title.join(String.raw`[^\p{L}\p{N}]+`);
  const places = (edges: [string, string]) =>
    new RegExp(edges[0] + words + edges[1], "u").test(line);
  return (
    places([String.raw`(?<![\p{L}\p{N}])`, String.raw`(?![\p{L}\p{N}])`]) &&
    !places([
      String.raw`(?:^|[^\p{L}\p{N}\s]\s*|\d\s+)`,
      String.raw`\s*(?:$|[^\p{L}\p{N}\s])`,
    ])
  );
}
export function matchText(
  reference: PrintedReference,
  candidate: RetrievedCandidate,
): TextMatch {
  const record = recordOf(candidate);
  const { numbers, vocabulary, words } = reference;
  const found = (spelled: readonly string[] | undefined) =>
    !!spelled?.some(
      (name) => name && reference.spelled.some((t) => t.includes(` ${name} `)),
    );
  const titleWords = record.title.split(" ").filter(Boolean);
  const title = similarity(record.title, reference.plain);
  const compactTitle = record.title.replace(/ /gu, "");
  const together = !!compactTitle && reference.compact.includes(compactTitle);
  const printedWord = (word: string) => word.length < 4 || vocabulary.has(word);
  const strictTitle =
    title >= 0.9 &&
    (together ||
      titleWords.every((w) => printedWord(w) || misprint(w, vocabulary)));
  const exactTitle = together || titleWords.every(printedWord);
  const [first] = record.authors;
  // A whole book must not be taken for an article that merely names its title.
  const bookForArticle = record.book && reference.article;
  const firstAuthor =
    !!first &&
    found(first) &&
    (!bookForArticle || first.some((name) => words.slice(0, 5).includes(name)));
  const anyAuthor = record.authors.some(found);
  const everyAuthor = record.authors.length > 0 && record.authors.every(found);
  const nearYear = record.years.some((y) =>
    [-1, 0, 1].some((step) => numbers.has(String(Number(y) + step))),
  );
  const volume = !!record.volume && numbers.has(record.volume);
  const page = record.pages.some((p) => numbers.has(p));
  const journal = record.journals.some(
    (j) => reference.plain.includes(j) || abbreviatedIn(j, words),
  );
  const agreeing = [firstAuthor, nearYear, volume, page].filter(Boolean).length;
  const admissible = !bookForArticle || firstAuthor;
  // "Machine learning" is not the work "Machine learning for lanterns".
  const partOfTitle =
    titleWords.length < 3 && partOfSentence(titleWords, reference.text);
  const identified =
    admissible &&
    ((titleWords.length >= 3 &&
      title >= 0.9 &&
      (firstAuthor || agreeing >= 2)) ||
      (titleWords.length >= 1 &&
        strictTitle &&
        !partOfTitle &&
        firstAuthor &&
        nearYear) ||
      agreeing === 4 ||
      (titleWords.length >= 4 && title >= 0.75 && agreeing >= 3));
  const state = (stated: boolean, agrees: boolean): DetailAgreement =>
    !stated ? "open" : agrees ? "agrees" : "differs";
  // A number counts only where it can mean the detail: "13(12)" does not
  // print volume 12, and "the 2020 election" no year of publication. A detail
  // the Reference does not print at all is no deviation (FA-ABG-02).
  const titleNumbers = record.title.match(/\d+/gu) ?? [];
  const issue = digits(candidate.csl.issue);
  const details = {
    title: together
      ? ("agrees" as const)
      : !titleWords.length || (strictTitle && exactTitle)
        ? ("open" as const)
        : ("differs" as const),
    author: state(
      record.authors.length > 0,
      everyAuthor || (firstAuthor && shortenedAuthors.test(reference.text)),
    ),
    issued: state(
      record.years.length > 0 &&
        reference.numberList.some((n) => /^[12]\d{3}$/u.test(n)),
      record.years.some(
        (y) =>
          occurrences(reference.numberList, y) > occurrences(titleNumbers, y),
      ),
    ),
    "container-title": state(
      record.journals.length > 0 && (journal || reference.container),
      journal,
    ),
    volume: state(
      !!record.volume && reference.volumes.size > 0,
      reference.volumes.has(record.volume ?? ""),
    ),
    issue: state(
      !!issue && reference.issues.size > 0,
      reference.issues.has(issue ?? ""),
    ),
    page: state(
      record.pages.length > 0 && reference.pages.size > 0,
      record.pages.some((p) => reference.pages.has(p)) &&
        !endsElsewhere(reference.text, record.pages[0], record.lastPage),
    ),
  };
  return {
    title,
    titleWords: titleWords.length,
    named: record.authors.length > 0,
    firstAuthor,
    anyAuthor,
    everyAuthor,
    agreeing,
    details,
    identified,
    exact:
      identified &&
      firstAuthor &&
      details.issued === "agrees" &&
      !Object.values(details).includes("differs"),
    near:
      !identified &&
      ((titleWords.length >= 4 &&
        title >= 0.75 &&
        (anyAuthor || agreeing >= 1)) ||
        (agreeing >= 3 && volume && page)),
    sameContext:
      !identified &&
      everyAuthor &&
      nearYear &&
      journal &&
      (volume || page || record.authors.length > 1),
  };
}
/** A similar record that leaves open whether the cited work exists. */
export const blocksNotFound = (match: TextMatch) =>
  (match.near && match.agreeing >= nearMatchAgreement) || match.sameContext;

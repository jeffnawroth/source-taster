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
export const textMatchRules = "text-match-535-1";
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
export interface ReferenceWording {
  /** The text that is searched for and compared, without links. */
  text: string;
  /** Only these References can be Not found (Owner decision, #535). */
  contribution: boolean;
  /** Clearly a journal article, so no book catalogue is responsible. */
  journalArticle: boolean;
}
export function wordingOf(reference: StructuredReference): ReferenceWording {
  const printed = unedited(reference);
  const full = printed ? reference.originalText : printedFields(reference.csl);
  const text = full
    .replace(/(?:https?:\/\/|www\.)\S+/giu, " ")
    .replace(/\bdoi:?\s*10\.\d{4,}\/\S+|\b10\.\d{4,}\/\S+/giu, " ")
    .replace(/[^\s@<>()]+@[^\s@<>()]+/gu, " ")
    .replace(/\s+/gu, " ")
    .trim()
    // The number of the entry in its list is no detail of the work.
    .replace(/^(?:\[\d{1,4}\]|\(?\d{1,3}[.)])\s*(?=\D)/u, "")
    .slice(0, maximumText);
  const type = reference.csl.type;
  return {
    text,
    contribution:
      hasContributionShape(full) &&
      (printed || !type || enteredContributions.has(type)),
    journalArticle:
      (volumeAndPage.test(text) || volumeAndIssue.test(text)) &&
      !inVolume(text),
  };
}

const outOfScopeCue =
  /https?:|www\.|\bthes[ie]s\b|dissertation|habilitation|\breport\b|working paper|white ?paper|technical note|discussion paper|policy brief|\bpatent\b|retrieved|accessed|available (?:at|from|online)/iu;
/** Citation styles whose shapes these rules do not know. */
const foreignStyle = /(?<!:)\/\/|№|\[[A-Z]\]/u;
const volumeAndPage =
  /\d+\s*(?:\([^)]{1,12}\))?\s*[:,]\s*(?:pp?\.?\s*)?[A-Za-z]{0,3}\d+/u;
const volumeWord = /\b(?:vol(?:ume)?|bd|band|jg)\b\.?\s*\d+/iu;
const issueWord = /\b(?:no|nr|issue|iss|pp?|s|h|heft)\b\.?\s*\d+/iu;
const volumeAndIssue = /\b\d{1,4}\s*\(\s*\d{1,3}(?:[-–/]\d{1,3})?\s*\)/u;
const inContainer = /(?:^|[.,;:?!"”’)\s])In:?\s+\p{Lu}/u;
const pageRange = /\b\d{1,5}\s*[-–]\s*\d{1,5}\b/u;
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
const articleNumbers =
  /\b\d{1,4}\s*\(\s*\d{1,3}(?:[-–/]\d{1,3})?\s*\)\s*[:,]\s*(?:pp?\.?\s*)?[A-Za-z]{0,3}\d+/u;
/** A journal article, chapter or conference paper by the shape of its text. */
function hasContributionShape(text: string): boolean {
  const letters = text.match(/\p{L}/gu)?.length ?? 0;
  const latin = text.match(/\p{Script=Latin}/gu)?.length ?? 0;
  if (latin <= 0.8 * letters || foreignStyle.test(text)) return false;
  // "A case report" in an article's title says nothing about its kind.
  if (articleNumbers.test(text)) return true;
  if (outOfScopeCue.test(text)) return false;
  return (
    volumeAndPage.test(text) ||
    (volumeWord.test(text) && issueWord.test(text)) ||
    volumeAndIssue.test(text) ||
    (inContainer.test(text) && pageRange.test(text)) ||
    printedPages.test(text) ||
    proceedings.test(text)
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
  /\b(\d{1,4})(?=\s*[:,]\s*(?:pp?\.?\s*)?[A-Za-z]{0,5}\d)/gu,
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
    compact: value.replace(/ /gu, ""),
    words,
    vocabulary: new Set(words),
    numbers: new Set(text.match(/\d+/gu) ?? []),
    numberList: text.match(/\d+/gu) ?? [],
    volumes: positions(text, volumePositions),
    issues: positions(text, issuePositions),
    pages: positions(text, pagePositions),
    article: volumeAndPage.test(text) && !outOfScopeCue.test(text),
    container:
      volumeAndPage.test(text) || volumeAndIssue.test(text) || inVolume(text),
  };
}

interface PrintedRecord {
  title: string;
  authors: string[];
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
/**
 * What the record prints. Print and online years and every journal title are
 * read from the received response, because CSL holds only one of each.
 */
function recordOf(candidate: RetrievedCandidate): PrintedRecord {
  const { csl } = candidate,
    raw = object(candidate.raw);
  const crossref = candidate.source === "crossref";
  const year = csl.issued?.literal.match(/\b[12]\d{3}\b/u)?.[0];
  const received = crossref
    ? ["issued", "published-print", "published-online"].flatMap((key) =>
        list(list(object(raw[key])["date-parts"])[0]).slice(0, 1),
      )
    : candidate.source === "openlibrary"
      ? list(raw["publish_year"])
      : [];
  const journals = crossref
    ? [...list(raw["container-title"]), ...list(raw["short-container-title"])]
    : [];
  const type = crossref ? raw["type"] : csl.type;
  return {
    title: plain(csl.title).slice(0, maximumTitle),
    authors: (csl.author?.length ? csl.author : (csl.editor ?? [])).map((a) =>
      plain(a.family ?? a.literal),
    ),
    years: [
      ...new Set(
        [year, ...received]
          .filter((y) => typeof y === "string" || typeof y === "number")
          .map(String),
      ),
    ],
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
 * The text prints every author of the record with fitting initials, and the
 * parsed author list names nobody else.
 */
export function authorsPrinted(
  reference: PrintedReference,
  record: Csl,
  parsed: readonly Name[] = [],
): boolean {
  const authors = record.author?.length ? record.author : (record.editor ?? []);
  const known = authors.flatMap((a) =>
    plain([a.family, a.given, a.literal].filter(Boolean).join(" ")).split(" "),
  );
  const nobodyElse = parsed.every((a) =>
    [a.family, a.given, a.literal]
      .flatMap((part) => (part ?? "").split(/[\s.\-‐–]+/u))
      // Initials are checked beside their family name.
      .filter((word) => word.length > 2 && word !== word.toUpperCase())
      .concat(a.family && a.family.length > 2 ? [a.family] : [])
      .flatMap((word) => plain(word).split(" "))
      .every((word) => known.some((k) => k === word || k.startsWith(word))),
  );
  const isPrinted = ({ family, given, literal }: Name) => {
    const name = plain(family ?? literal).split(" ");
    const initial = plain(given)[0];
    return reference.words.some(
      (_, at) =>
        name.every((word, i) => reference.words[at + i] === word) &&
        (!initial ||
          [
            ...reference.words.slice(Math.max(0, at - 3), at),
            reference.words[at + name.length],
          ].some((word) => word?.[0] === initial)),
    );
  };
  // "et al." stands for everyone after the last printed name.
  const omitted = shortenedAuthors.test(reference.text)
    ? authors.findIndex((a) => !isPrinted(a))
    : -1;
  return (
    authors.length > 0 &&
    nobodyElse &&
    omitted !== 0 &&
    (omitted > 0 ? authors.slice(0, omitted) : authors).every(isPrinted)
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
}
export function matchText(
  reference: PrintedReference,
  candidate: RetrievedCandidate,
): TextMatch {
  const record = recordOf(candidate);
  const { numbers, vocabulary, words } = reference;
  const found = (name: string) =>
    !!name && ` ${reference.plain} `.includes(` ${name} `);
  const titleWords = record.title.split(" ").filter(Boolean);
  const title = similarity(record.title, reference.plain);
  const compactTitle = record.title.replace(/ /gu, "");
  const together = !!compactTitle && reference.compact.includes(compactTitle);
  const misprinted = (word: string) =>
    word.length > 5 &&
    [...vocabulary].some(
      (other) =>
        Math.abs(other.length - word.length) <= 1 &&
        similarity(word, other) >= 0.84 &&
        similarity(other, word) >= 0.84,
    );
  const printedWord = (word: string) => word.length < 4 || vocabulary.has(word);
  const strictTitle =
    title >= 0.9 &&
    (together || titleWords.every((w) => printedWord(w) || misprinted(w)));
  const exactTitle = together || titleWords.every(printedWord);
  const [first] = record.authors;
  // A whole book must not be taken for an article that merely names its title.
  const bookForArticle = record.book && reference.article;
  const firstAuthor =
    !!first &&
    found(first) &&
    (!bookForArticle || words.slice(0, 5).includes(first));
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
  const identified =
    admissible &&
    ((titleWords.length >= 3 &&
      title >= 0.9 &&
      (firstAuthor || agreeing >= 2)) ||
      (titleWords.length >= 1 && strictTitle && firstAuthor && nearYear) ||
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
  };
}
/** A similar record that leaves open whether the cited work exists. */
export const blocksNotFound = (match: TextMatch) =>
  match.near && match.agreeing >= nearMatchAgreement;

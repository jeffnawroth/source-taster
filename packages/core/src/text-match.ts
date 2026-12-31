// SPDX-License-Identifier: AGPL-3.0-or-later
// Identity by text (#535, ADR-0008): a Candidate is compared with the whole
// printed Reference instead of its parsed fields. Pure rules, no I/O.
import { clean, repaired } from "./comparison-normalization.ts";
import {
  createParser,
  type Csl,
  type Name,
  type StructuredReference,
} from "./structuring.ts";
import type { RetrievedCandidate } from "./verification.ts";

/** Every outcome-changing edit of this module needs a new value. */
export const textMatchRules = "text-match-535-9";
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
const anyCase = domain.replace(/[a-z]/gu, (c) => `[${c}${c.toUpperCase()}]`);
/** Web addresses, DOIs and e-mail addresses, also incomplete or wrapped ones. */
const addresses = [
  // The rest of an address that a line break cut follows as its own word. A
  // capital or a quotation mark behind a complete "…org/" starts other text.
  /(?:\b[A-Za-z][A-Za-z\d+.-]*:\s*\/\s?\/\s*|\b[Ww]{3}\.)\S*(?:(?<=[-_=?&%#~+])\s+\S+|\s*\n\s*[^\s/]*\/\S*|\s+\/\s?\S+|(?<=\/)(?:[^\S\n]*\n\s*|\s+(?![\p{Lu}([{"'“„‘‚«»]))\S+|\s+(?=\S*[?=&%#_])\S+)*/gu,
  /\b(?:doi:?\s*)?10\.\d{4,}\/\s?\S+(?:(?<=[-_/])\s+\S+)?/giu,
  // Paths of a computer.
  /(?<![\p{L}\p{N}])(?:[A-Za-z]:\\|file:)\S*|\\\\\S+|(?<!\S)[~.]{0,2}\/[\p{L}\p{N}._~-]+(?:\/\S*)?/gu,
  /\b(?:hdl:\s?\d|urn:[a-z]|ark:\s?\/?\d)\S*/giu,
  /(?<![\p{L}\d.])(?:localhost|\d{1,3}(?:\.\d{1,3}){3})(?::\d+)?\/\S*/giu,
  new RegExp(
    String.raw`[^\s@<>()]+\s*${at}\s*(?:[\p{L}\d-]+${dot})+\p{L}{2,}`,
    "giu",
  ),
  /[^\s@<>()]+@[^\s@<>()]+/gu,
  // "jane.roe at example.org"
  new RegExp(
    String.raw`[^\s@<>()]+\s+at\s+(?:[\p{L}\d-]+\.)+(?:${domain})(?![\p{L}\d-])`,
    "giu",
  ),
  /(?<!\p{L})(?:tel|telefon|phone|fax|mobil|mobile)\b[.:]?\s*\+?[\d(][\d\s()/-]{5,}\d|(?<![\p{L}\d])\+\d{1,3}[\s(/-][\d\s()/-]{5,}\d/giu,
  /\bORCID\b:?(?:\s*iD)?:?\s*(?:\d{4}-){3}\d{3}[\dX]/giu,
  // Without a scheme: a host with a path, or a plain host name.
  new RegExp(
    String.raw`(?<![\p{L}\d.-])(?:[\p{L}\d-]+\.)+(?:[a-z]{2,24}|(?:${anyCase}))(?::\d+)?[/?#]\S*(?:\s+(?=\S*[?=&%#_])\S+)*`,
    "gu",
  ),
  new RegExp(
    String.raw`(?<![\p{L}\d.-])(?:[a-z\d-]+\.)+(?:${domain})(?![\p{L}\d-]|\.\p{L})`,
    "gu",
  ),
];
/**
 * Text as a person reads it. A PDF copy holds ligatures, soft hyphens, umlauts
 * as two characters and words that a line break cut.
 */
const readable = (text: string) =>
  text
    .replace(/([aouAOU])\s?¨/gu, "$1\u0308")
    .replace(/¨\s?([aouAOU])/gu, "$1\u0308")
    .replace(/(?<=\p{L}) (?=\p{M})/gu, "")
    .replace(/[\u00AD\u200B-\u200D\u2060\uFEFF]/gu, "")
    .normalize("NFKC")
    .replace(/(\p{Ll})[-‐]\s*\n\s*(?=\p{Ll})/gu, "$1")
    // "andR. Roe"
    .replace(/(?<=[\s,])(and|und)(?=\p{Lu}\.)/gu, "$1 ");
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
  const received = printed
    ? reference.originalText
    : printedFields(reference.csl);
  const whole = readable(received);
  // Cut first, at a word: the rules below read the text more than once.
  const full =
    whole.length > maximumText
      ? whole.slice(0, maximumText).replace(/(?<!\S)\S*$/u, "")
      : whole;
  const text = withoutAddresses(full)
    // The number of the entry in its list is no detail of the work.
    .replace(/^(?:\[\d{1,4}\]|\(?\d{1,3}[.)])\s*(?=\D)/u, "");
  const { type, title: parsedTitle } = reference.csl;
  const title = parsedTitle ? withoutAddresses(readable(parsedTitle)) : "";
  const at = title ? text.indexOf(title) : -1;
  const late = at > longOpening;
  // Numbers in a title such as "Lanterns 1914-1918" are no volume or page.
  // The parser may have taken "In …" for a part of the title.
  const [ownTitle = ""] = title.split(containing);
  const shape = undated(at < 0 ? text : text.replace(ownTitle, " "));
  return {
    text,
    query: late ? `${title} ${text.replace(title, " ")}` : text,
    titleSearched: at >= 0 || text.length <= searchedText,
    courtDecision:
      !reference.csl.DOI &&
      courtDecision.test(text) &&
      !opensWithAuthor.test(text),
    contribution:
      !foreignStyle.test(received) &&
      hasContributionShape(full, shape) &&
      (printed || !type || enteredContributions.has(type)),
    journalArticle:
      (articleNumbers.test(shape) ||
        ((volumeAndPage.test(shape) || volumeAndIssue.test(shape)) &&
          !publisher.test(shape))) &&
      !inVolume(shape) &&
      !standard.test(text),
  };
}
/** Between a title and the "In …" that names the containing work. */
const containing = /(?<=[.?!]\s+)(?=In:?\s)/u;
/** Google Books reads 300 characters of the text, OpenAlex 30 words. */
const searchedText = 300;
const longOpening = 150;

const outOfScopeCue =
  /https?:|www\.|\bthes[ie]s\b|dissertation|habilitation|\b(?:diss|habil)\b\.?|\bph\.?\s?d\b|(?:bachelor|master|diplom|magister|haus|seminar|doktor|examens|studien)arbeit\b|\bSSRN\b|\bNBER\b|\b(?:DP|WP)\s*(?:no|nr|#)?\.?\s*\d|\[(?:video|film|podcast|audio|song|album|tv|blog|post|tweet|photograph|software|computer|mobile|data ?set)[^\]]*\]|\breport\b|working paper|white ?paper|technical note|discussion paper|policy brief|\bpatent\b|retrieved|accessed|available (?:at|from|online)|\w+arbeit\b(?=[^\p{L}]*(?:,|\)|\]|\.|$))|\w*bericht\b(?=[^\p{L}]*(?:,|\)|\]|\.|$))|abgerufen|zugriff am|\b(?:urteil|beschluss)\b/iu;
/** "arXiv preprint, vol. 7, no. 5" claims the numbers of a journal. */
const preprint = /preprint/iu;
const courts =
  "BGH|BVerfG|BVerwG|BAG|BFH|BSG|BPatG|BayObLG|EuGH|EuG|EGMR|OLG|LG|AG|KG|OVG|VGH|VG|LAG|ArbG|LSG|SG|FG";
/** "BGH, Urteil vom …" and "… v. …, 410 U.S. 113". */
const courtDecision = new RegExp(
  String.raw`^(?:${courts})\b[^.]{0,60}?(?:Urteil|Urt\.|Beschluss|Beschl\.|Az\.)|\b(?:Urteil|Urt\.|Beschluss|Beschl\.)\s+v(?:om|\.)\s+\d{1,2}\.|\sv\.?\s+\p{Lu}.*\b\d+\s+(?:U\.\s?S\.|S\.\s?Ct\.|F\.\s?(?:2d|3d|4th|Supp))`,
  "u",
);
/** "Roe, M." or "Roe, Mary (": a work about a decision, not the decision. */
const opensWithAuthor = new RegExp(
  String.raw`^(?!(?:${courts})\b)\p{Lu}[\p{L}'’-]+(?:\s\p{Lu}[\p{L}'’-]+)?,\s+(?!Urt|Beschl|Az\b)(?:\p{Lu}\.|\p{Lu}[\p{Ll}-]+(?:\s\p{Lu}\.)?(?:[,.]|\s[(:"“„]))`,
  "u",
);
/** Collections of decisions and laws, whose volume and page look alike. */
const legalReporter =
  /\[(?:1[89]|20)\d{2}\]\s+(?:\d+\s+)?(?:AC|QB|KB|Ch|WLR|All ER|EWCA|EWHC|UKHL|UKSC|SCR)\b|\b[PFA]\.\s?[23]d\b|\bCal\.\s?(?:App|Rptr)|\bF\.\s?Supp|\d\s+U\.\s?S\.(?:\s?C\.)?\s+\d|\d\s+S\.\s?Ct\.|\b(?:BVerfGE|BGHZ|BGHSt|BVerwGE|BAGE|BFHE|BSGE)\s+\d|\b(?:R?GBl|BGBl|ABl)\.|§/u;
const standard =
  /\b(?:DIN|ISO|IEC|VDI|VDE|ÖNORM|ASTM|ANSI|NIST|IEEE Std)\b[\p{L}\s/.-]{0,16}\d|\bRFC\s?\d/u;
/** "Berlin: Springer, 2019" and well-known publishers. */
const publisher =
  /\b(?:Verlag|Press|Publish(?:er|ers|ing)|Wiley|Springer|Elsevier|Routledge|Pearson|McGraw|Penguin|O['’]Reilly|Addison|Hanser|Vieweg|Gruyter|Siebeck|Suhrkamp|Books)\b|\p{Lu}[\p{L}.-]+:\s+\p{Lu}[\p{L}&-]*(?:\s[\p{L}&-]+){0,3},?\s+(?:1[5-9]|20)\d{2}(?!\d|\s*[;,(]\s*\d)/u;
const month =
  "(?:jan(?:uary?|uar)?|jän(?:ner)?|feb(?:ruary?|ruar)?|mar(?:ch|s)?|märz?|mrz|apr(?:il)?|may|mai|june?|juni?|july?|juli|aug(?:ust)?|sept?(?:ember)?|o[ck]t(?:ober)?|nov(?:ember)?|de[cz](?:ember)?)(?!\\p{L})\\.?";
const datesAndIdentifiers = [
  new RegExp(
    String.raw`\b${month}\s+\d{1,2}(?:st|nd|rd|th)?(?!\d)(?:,?\s+\d{4})?|\b\d{1,2}(?:\.|st|nd|rd|th)?\s+${month}(?:,?\s+\d{4})?`,
    "giu",
  ),
  /\b\d{1,2}[:.]\d{2}(?::\d{2})?\s*(?:Uhr|h|[ap]\.?m\.?|GMT|UTC|CES?T)(?!\p{L})/giu,
  /\b(?:ISBN|ISSN)(?:-1[03])?:?\s*[\d\s-]+X?/giu,
  /\barXiv:?\s*\S+/giu,
];
/** A newspaper or magazine is cited by its day or as "12/2019". */
const appearedOn = new RegExp(
  String.raw`\b${month}\s+\d{1,2}(?!\d)|\b\d{1,2}(?:\.|st|nd|rd|th)?\s+${month}|\b\d{1,2}\.\s?\d{1,2}\.\s?(?:19|20)\d{2}\b|(?<![\d/])\d{1,2}\/(?:19|20)\d{2}\b`,
  "iu",
);
const magazine = new RegExp(
  String.raw`\((?:19|20)\d{2},\s*${month}\s+\d{1,2}(?!\d)`,
  "iu",
);
/** "(2019, March)" is a meeting or a magazine, never a journal. */
const monthly = new RegExp(String.raw`\((?:19|20)\d{2},\s*${month}\s*\)`, "iu");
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
/**
 * A chapter whose "in" is no sentence of its own: “Title,” in Book, pp. 3–9.
 * An "in" without the closing quote is part of a title: "Migration in Europe".
 */
const quotedPart = /(?:["“”»«]\s*,?|['’],)\s*in:?\s+\p{Lu}/u;
/** MLA names the book without "in": “Title.” Book, edited by A. Roe, pp. 3–9. */
const editedBy =
  /\b(?:edited by|herausgegeben von|(?:hrsg|hg)\.? von)\s+\p{Lu}/iu;
const chapterPages = (text: string) =>
  printedPages.test(text) && (quotedPart.test(text) || editedBy.test(text));
const inVolume = (text: string) =>
  (inContainer.test(text) && pageRange.test(text)) ||
  editors.test(text) ||
  chapterPages(text);
/** Volume, issue and page as only an article prints them: 12(3), 101. */
const articleNumbers = new RegExp(
  String.raw`\b\d{1,4}\s*\(\s*\d{1,3}(?:[-–/]\d{1,3})?\s*\)\s*[:,]\s*(?:pp?\.?\s*)?[A-Za-z]{0,3}\d+${pageCount}`,
  "u",
);
/** "(3rd ed., Vol. 2, pp. 1-450)" of a work that appeared in no other one. */
const edition = /\b\d+(?:st|nd|rd|th)\s+ed\b|\b(?:Aufl|Auflage|edition)\b/iu;
/** "2019 Mar 12;45:101" of the medical styles, which print the day. */
const medicalNumbers =
  /;\s*\d{1,4}\s*(?:\([^)]{1,12}\))?\s*:\s*[A-Za-z]{0,3}\d/u;
/** Fewer letters than an author, a title and a journal need. */
const fewestLetters = 25;
/** A journal article, chapter or conference paper by the shape of its text. */
function hasContributionShape(full: string, text: string): boolean {
  const letters = full.match(/\p{L}/gu)?.length ?? 0;
  const latin = full.match(/\p{Script=Latin}/gu)?.length ?? 0;
  if (letters < fewestLetters || latin <= 0.8 * letters) return false;
  if (
    magazine.test(full) ||
    (monthly.test(full) && !proceedings.test(text) && !inContainer.test(text))
  )
    return false;
  // "A case report" in an article's title says nothing about its kind.
  if (articleNumbers.test(text)) return true;
  if ([outOfScopeCue, legalReporter, standard].some((c) => c.test(full)))
    return false;
  const numbered = volumeWord.test(text) && issueWord.test(text);
  if (preprint.test(full) && !numbered) return false;
  const container = inContainer.test(text) || chapterPages(text);
  const conference = proceedings.test(text);
  if (
    !conference &&
    appearedOn.test(full) &&
    !medicalNumbers.test(text) &&
    !volumeWord.test(text)
  )
    return false;
  if ((edition.test(text) || publisher.test(text)) && !container && !conference)
    return false;
  return (
    volumeAndPage.test(text) ||
    numbered ||
    volumeAndIssue.test(text) ||
    (container && pageRange.test(text)) ||
    printedPages.test(text) ||
    (conference && (container || pageRange.test(text)))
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
/** Letters and digits only, for words that the text or a record cuts. */
export const joined = (value: string | undefined) =>
  plain(value).replace(/ /gu, "");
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
const functionWord =
  /^(?:of|the|and|in|for|on|de|der|die|das|dem|den|la|et|und|a|an|fur|fuer|des|du|les|zur)$/u;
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
/** One word of the printed text and what stands before it. */
interface Token {
  word: string;
  raw: string;
  before: string;
}
/** "Lamps & Lanterns" is "Lamps and Lanterns". */
const spelledOut = (text: string | undefined) =>
  repaired(text ?? "").replace(/&/gu, " and ");
function tokensOf(text: string): Token[] {
  const line = spelledOut(text)
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    // "Fuel86(2007) 2159"
    .replace(/(\p{L}{3})(?=\d{1,4}\s*\((?:19|20)\d{2})/gu, "$1 ");
  const tokens: Token[] = [];
  let at = 0;
  for (const found of line.matchAll(/[\p{L}\p{N}]+/gu)) {
    const [raw] = found;
    const word = raw.toLowerCase().replace(/[ßøłıæœđ]/gu, (c) => folded[c]!);
    tokens.push({ word, raw, before: line.slice(at, found.index) });
    at = found.index + raw.length;
  }
  return tokens;
}
/** Every place where these words follow each other. */
const placesOf = (words: readonly string[], tokens: readonly Token[]) =>
  words.length
    ? tokens.flatMap((_, at) =>
        words.every((w, i) => tokens[at + i]?.word === w) ? [at] : [],
      )
    : [];
const separates = /[,;:()[\]"“”„«»‹›!?–—|/]|\s-+\s/u;
/** Words that lead to a journal's name or follow it. */
const leadIn = /^(?:in|im|the|see|proc|proceedings|annual)$/u;
const followUp =
  /^(?:vol(?:ume)?|bd|band|jg|jahrgang|no|nr|issue|iss|heft|h|pp?|s|seiten?|pages?|art(?:icle)?|suppl(?:ement)?|advance|epub|online|published|publication|ahead|early|in|forthcoming|print)$/u;
const leadsToName = /^(?:the|of|proc|proceedings|annual|\d+\p{L}*)$/u;
const editorWord = /^(?:eds?|editors?|hrsg|hg|herausgeber)$/u;
/** Whether a name that starts or ends at a word is printed as its own part. */
function edges(
  tokens: readonly Token[],
  covered: ReadonlySet<number>,
  dotSeparates: boolean,
) {
  const opens = (start: number): boolean => {
    const token = tokens[start]!;
    let before = start - 1;
    // "Proceedings of the 2019 …"
    while (/^(?:of|the)$/u.test(tokens[before]?.word ?? "")) before--;
    const previous = /^proc(?:eedings)?$/u.test(tokens[before]?.word ?? "")
      ? tokens[before]
      : tokens[start - 1];
    return (
      !previous ||
      covered.has(start - 1) ||
      separates.test(token.before) ||
      // "In: Roe M, editor. Handbook of Lanterns"
      ((dotSeparates || editorWord.test(previous.word)) &&
        token.before.includes(".")) ||
      /\d/u.test(previous.word) ||
      leadIn.test(previous.word)
    );
  };
  /** `whole`: the full name is printed, so a point behind it ends it. */
  const closes = (last: number, whole = false): boolean => {
    const next = tokens[last + 1];
    if (!next) return true;
    return (
      covered.has(last + 1) ||
      separates.test(next.before) ||
      ((dotSeparates || whole) && next.before.includes(".")) ||
      /\d/u.test(next.word) ||
      followUp.test(next.word) ||
      // PNAS
      /^(?:usa|of the united states)/u.test(
        tokens
          .slice(last + 1, last + 5)
          .map((t) => t.word)
          .join(" "),
      )
    );
  };
  return { opens, closes };
}
interface JournalName {
  name: string;
  /** The record gives it as the short form of the journal's name. */
  short: boolean;
}
/**
 * The name of a journal is printed, possibly abbreviated, and nothing around
 * it makes it another one: "Science Advances" does not print "Science".
 */
function printsJournal(
  { name, short }: JournalName,
  tokens: readonly Token[],
  {
    covered = new Set(),
    dotSeparates = false,
    first = tokens.length,
  }: {
    covered?: ReadonlySet<number>;
    dotSeparates?: boolean;
    /** The last word at which the name may start. */
    first?: number;
  } = {},
): boolean {
  const { opens, closes } = edges(tokens, covered, dotSeparates);
  const all = plain(name).split(" ").filter(Boolean);
  const title = all.filter(
    (w, i) =>
      !functionWord.test(w) || (w === "a" && i > 0 && i === all.length - 1),
  );
  if (!title.length) return false;
  const initials = title.map((w) => w[0]).join(""),
    compact = all.join("");
  return tokens.some((token, start) => {
    if (start > first || covered.has(start) || !opens(start)) return false;
    // PNAS, JAMA
    if (
      /^\p{Lu}{3,}$/u.test(token.raw) &&
      title.length >= 3 &&
      initials.startsWith(token.word) &&
      closes(start)
    )
      return true;
    // "Bio-Lamps" and "BioLamps"
    let joined = "";
    for (let i = start; i < tokens.length && joined.length < compact.length;) {
      joined += tokens[i++]!.word;
      if (
        joined === compact &&
        joined.length >= 4 &&
        // "J. Inv. Mater. Lett." goes on behind the point.
        closes(i - 1, !short && title.length > 1)
      )
        return true;
    }
    let at = start,
      agreed = 0,
      letters = 0,
      // "Gut", "BMJ"
      whole = true;
    for (const word of title) {
      const from = at;
      while (
        at < tokens.length &&
        at < from + 3 &&
        !covered.has(at) &&
        functionWord.test(tokens[at]!.word) &&
        !(
          tokens[at]!.word[0] === word[0] && abbreviates(tokens[at]!.word, word)
        )
      )
        at++;
      const printed = tokens[at];
      if (!printed || covered.has(at) || !abbreviates(printed.word, word)) {
        // "Nucl. Instr. and Meth. B" leaves out what stands before the "B".
        if (
          printed &&
          agreed > 1 &&
          !covered.has(at) &&
          printed.word.length === 1 &&
          printed.word === title.at(-1)
        ) {
          agreed = title.length;
          whole = false;
          at++;
          break;
        }
        // "Trans. R. Soc. A" is not "Transactions of the Royal Society B".
        at = from;
        break;
      }
      agreed++;
      whole &&= printed.word === word;
      letters += printed.word.length;
      at++;
    }
    return (
      (letters >= 4 || (whole && agreed === title.length)) &&
      closes(
        at - 1,
        !short && whole && agreed === title.length && agreed > 1,
      ) &&
      // "Proceedings of the National Academy of Sciences" names the journal
      // without "of the United States of America".
      (agreed === title.length || agreed >= 4)
    );
  });
}
const notIssue = String.raw`(?<!\b(?:no|nr|issue|iss|h|heft|suppl|pp?|s)\b\.?\s*)`;
const volumePositions = [
  // "12(3)", but not "12, no. 2 (2019)", which prints 12 before the issue.
  new RegExp(
    String.raw`${notIssue}(?<!\d)(\d{1,4})\s*\(\s*(?:\d|[A-Za-z])`,
    "giu",
  ),
  new RegExp(
    String.raw`${notIssue}(?<![\d.])(?!${year})(\d{1,4})(?=\s*,?\s*(?:no|nr|issue|iss|heft|suppl(?:ement)?)\b\.?\s*\d)`,
    "giu",
  ),
  /\b(\d{1,4})\s*\/\s*\d/gu,
  /\b(?:vol(?:ume)?|bd|band|jg|jahrgang)\b\.?\s*(\d+)/giu,
  /\b(\d{1,4})\.\s*(?:jg|jahrgang|bd|band)\b/giu,
  // Looks ahead: "2021, 29: 31" prints volume 29 as well.
  // "no. 3, 2019" prints an issue and a year.
  new RegExp(
    String.raw`${notIssue}(?<!\d)(\d{1,4})(?=\s*[:,]\s*(?:pp?\.?\s*)?[A-Za-z]{0,5}(?!${year}(?!\s*[-–—]))\d)`,
    "giu",
  ),
];
const issuePositions = [
  /\d\s*\(\s*(?:[A-Za-z]{1,10}\.?\s*)?(\d{1,3})(?:[-–/]\d{1,3})?\s*\)/gu,
  /\bsuppl(?:ement)?\b\.?\s*(\d+)/giu,
  /\d\s*\/\s*(\d{1,3})\b/gu,
  /\b(?:no|nr|issue|iss|h|heft)\b\.?\s*(\d+)/giu,
];
const pagePositions = [
  /\b(?:pp?|s|seiten?|pages?|art(?:icle)?(?:\b\.?\s*no)?)\b\.?\s*[A-Za-z]{0,5}(\d+)/giu,
  // "no. 2" is an issue, "no. 10452" an article.
  /\bno\b\.?\s*[A-Za-z]{0,5}(\d{4,})/giu,
  /(?<=\d\s*(?:\([^)]{1,12}\))?\s*[:,]\s*(?:pp?\.?\s*)?[A-Za-z]{0,5})(?<!\d)(\d+)/gu,
  /(\d+)\s*[-–—]+\s*[A-Za-z]{0,3}\d+/gu,
];
/** The first number, without the zeros that some records put before "06". */
const digits = (value: string | undefined) =>
  value?.match(/\d+/u)?.[0].replace(/^0+(?=\d)/u, "");
const positions = (text: string, patterns: readonly RegExp[]) =>
  new Set(
    patterns.flatMap((p) => [...text.matchAll(p)].map((m) => digits(m[1])!)),
  );
const occurrences = (list: readonly string[], value: string) =>
  list.filter((v) => v === value).length;

export interface PrintedReference {
  text: string;
  plain: string;
  /** The plain text, also with umlauts written out, between spaces. */
  spelled: readonly string[];
  compact: string;
  words: readonly string[];
  tokens: readonly Token[];
  /** What the parser read, where it read anything. */
  fields: Csl;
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
export function printed(text: string, fields: Csl = {}): PrintedReference {
  const value = plain(spelledOut(text));
  const words = value.split(" ").filter(Boolean);
  const volumes = positions(text, volumePositions);
  return {
    text,
    plain: value,
    spelled: spellings(text).map((t) => ` ${t} `),
    compact: value.replace(/ /gu, ""),
    words,
    tokens: tokensOf(text),
    fields,
    vocabulary: new Set(words),
    numbers: positions(text, [/(\d+)/gu]),
    numberList: text.match(/\d+/gu) ?? [],
    volumes,
    issues: positions(text, issuePositions),
    pages: positions(text, pagePositions),
    article: volumeAndPage.test(undated(text)) && !outOfScopeCue.test(text),
    container:
      volumes.size > 0 ||
      printedPages.test(text) ||
      volumeAndPage.test(undated(text)) ||
      volumeAndIssue.test(text) ||
      inVolume(text),
  };
}

interface PrintedRecord {
  title: string;
  /** Each author's family name in every spelling that names them. */
  authors: string[][];
  /** Given names, for records that swap them with the family names. */
  given: string[];
  years: string[];
  volume?: string;
  pages: string[];
  lastPage?: string;
  journals: JournalName[];
  subtitled: boolean;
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
    spellings(family).flatMap((spelled) => {
      const name = spelled.replace(/ (?:jr|sr|ii|iii)$/u, "");
      return [
        name,
        name.replace(particles, ""),
        // "McLampson" and "O'Brien" are also written in one word or two.
        name.replace(/^(mc|mac|o|d) (?=\p{L}{3})/u, "$1"),
        name.replace(/^(mc)(?=\p{L}{3})/u, "$1 "),
      ];
    }),
  ),
];
const meeting = /\b(?:conference|symposium|workshop|congress|meeting)\b/iu;
/** "Proceedings of the 12th …" and "2019 …" before the name of a meeting. */
const meetingNumber =
  /^(?:(?:proceedings|of|the|annual|(?:19|20)\d{2}|\d+(?:st|nd|rd|th))\s+)+/iu;
const partOfBook = /^book-(?:section|part)$/u;
const yearAsVolume =
  /\b(?:vol(?:ume)?|bd|band|jg|jahrgang)\b\.?\s*(?:1[5-9]|20)\d{2}\b/iu;
/** "DDS – Die Deutsche Schule": references print the name without the "DDS". */
const namedAfter = /^(?=\S*\p{Lu}\S*\p{Lu})[^\s\-–—]+\s+[-–—]\s+(?=\S+\s+\S)/u;
/** "146. Use of …" and "1 Inhalt und Zweck": the number of a paper or chapter. */
const contributionNumber = /^\d{1,4}\.\s+(?=\p{L})/u;
const chapterNumber = /^\d{1,3}(?:\.\d{1,2})*\.?\s+(?=\p{Lu})/u;
/**
 * The record's title without the number of the paper or chapter, where the
 * text prints the title without it. "147. Lamps" does not print "146. Lamps".
 */
function numberless(title: string, chapter: boolean, tokens: readonly Token[]) {
  const line = repaired(title).trim();
  const own = line.replace(chapter ? chapterNumber : contributionNumber, "");
  if (own === line) return title;
  const words = plain(spelledOut(own)).split(" ");
  if (words.length < 3) return title;
  if (placesOf(plain(spelledOut(line)).split(" "), tokens).length) return title;
  const places = placesOf(words, tokens);
  return places.length &&
    places.every(
      (at) =>
        !/\d/u.test(tokens[at - 1]?.word ?? "") ||
        // "2019. Lamps" and "(12) Lamps", but not "147. Lamps"
        /^(?:1[5-9]|20)\d{2}$/u.test(tokens[at - 1]!.word) ||
        /[^\s.]/u.test(tokens[at]!.before),
    )
    ? own
    : title;
}
/**
 * What the record prints. Print and online years and every journal title are
 * read from the received response, because CSL holds only one of each.
 */
function recordOf(
  candidate: RetrievedCandidate,
  tokens: readonly Token[],
): PrintedRecord {
  const { csl } = candidate,
    raw = object(candidate.raw);
  const crossref = candidate.source === "crossref";
  const texts = (value: unknown) =>
    list(value).filter((j): j is string => typeof j === "string" && !!plain(j));
  const journals = [
    ...new Set([
      ...texts([csl["container-title"]]),
      ...(crossref ? texts(raw["container-title"]) : []),
    ]),
  ];
  const shortened = crossref
    ? texts(raw["short-container-title"]).filter((j) => !journals.includes(j))
    : [];
  const type = crossref ? raw["type"] : csl.type;
  const people = csl.author?.length ? csl.author : (csl.editor ?? []);
  return {
    title: plain(
      spelledOut(
        numberless(
          csl.title ?? "",
          type === "book-chapter" || type === "chapter",
          tokens,
        ),
      ),
    ).slice(0, maximumTitle),
    authors: people.map((a) => familyNames(a.family ?? a.literal)),
    given: people.map((a) => plain(a.given)),
    years: recordYears(candidate),
    volume: digits(csl.volume),
    pages: [csl.page?.split(/[-–]/u)[0], csl["article-number"]]
      .map(digits)
      .filter((p): p is string => !!p),
    lastPage: digits(csl.page?.split(/[-–]+/u)[1]),
    journals: [
      ...journals.map((name) => ({ name, short: false })),
      ...shortened.map((name) => ({ name, short: true })),
    ]
      .flatMap((j) =>
        namedAfter.test(j.name)
          ? [j, { ...j, name: j.name.replace(namedAfter, "") }]
          : [j],
      )
      // "Journal of Physics D: Applied Physics", "Nature (London)"
      .flatMap((j) => [
        j,
        { ...j, name: j.name.split(/\s*(?::|\(|\s[-–—]\s)/u)[0]! },
      ])
      .flatMap((j) =>
        meeting.test(j.name)
          ? [j, { ...j, name: j.name.replace(meetingNumber, "") }]
          : [j],
      )
      .filter((j) => !!plain(j.name)),
    subtitled: list(raw["subtitle"]).some((v) => typeof v === "string" && !!v),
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
    ...text.matchAll(
      new RegExp(`(?<!\\d)0*${first}\\s*[-–—]+\\s*0*(\\d+)`, "gu"),
    ),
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
const shortenedAuthors =
  /\bet\.? (?:al(?:ii|iae|ia)?|coll)\b|\bu\. ?a\.|(?:\band|&) (?:others|colleagues)\b|…|(?:\.\s?){3}/iu;
const notAName =
  /^(?:and|und|et|al|alii|coll|colleagues|others|eds?|editors?|hrsg|hg|herausgeber|jr|sr|ii|iii|in|van|von|der|den|de|del|della|di|da|dos|du|la|le|ter|ten|zu|zur|el|dr|prof)$/u;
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
  /** "Mary" for a record that gives "M."; the surname stands beside it. */
  const expands = (word: string) =>
    known.some((k) => k.length === 1 && word.startsWith(k));
  const initials = new Set(
    authors.map((a) =>
      plain(a.given)
        .split(" ")
        .map((w) => w[0])
        .join(""),
    ),
  );
  const recorded = new Set(
    authors.flatMap((a) => familyNames(a.family ?? a.literal)),
  );
  const explains = (word: string, given: boolean) =>
    spellings(word).some((spelling) =>
      spelling
        .split(" ")
        .every(
          (part) =>
            known.some((k) => k === part || k.startsWith(part)) ||
            (given && expands(part)),
        ),
    );
  // Initials are checked beside their family name.
  const nameParts = (part: string | undefined) =>
    (part ?? "")
      .split(/[\s.\-‐–]+/u)
      .filter(
        (word) =>
          word.length > 1 &&
          word !== word.toUpperCase() &&
          !notAName.test(plain(word)),
      );
  const nobodyElse = parsed.every(({ family, given, literal }) => {
    const others = recorded.has(plain(family)) ? [] : nameParts(family);
    if (family && family.length > 1 && !recorded.has(plain(family)))
      others.push(family);
    // "Mary Roe" read in one piece ends with the family name.
    const whole = nameParts(literal),
      last = recorded.has(plain(whole.at(-1)));
    return (
      others.every((word) => explains(word, false)) &&
      nameParts(given).every((word) => explains(word, true)) &&
      whole.every((word) => explains(word, last))
    );
  });
  const texts = reference.spelled.map((t) => t.trim().split(" "));
  const families = authors.map(({ family, literal }) =>
    familyNames(family ?? literal).map((name) => name.split(" ")),
  );
  const familyWords = new Set(families.flat(2));
  const initialLike = (word: string | undefined) =>
    !!word && /^\p{L}{1,3}$/u.test(word) && !familyWords.has(word);
  /** The words that can hold the given name of the name printed at `at`. */
  const givenAt = (words: readonly string[], at: number, length: number) => {
    const first = words.findIndex((w) => familyWords.has(w));
    const givenFirst = first > 0 && initialLike(words[first - 1]);
    const before: string[] = [];
    for (let i = at - 1; i >= 0 && i >= at - 3; i--) {
      if (familyWords.has(words[i]!)) {
        // "Roe A, Doe B": the "A" belongs to Roe.
        if (!givenFirst)
          while (initialLike(before[0]) && before[0]!.length < 3)
            before.shift();
        break;
      }
      before.unshift(words[i]!);
    }
    const next = words[at + length];
    return givenFirst && before.length ? before : [...before, next];
  };
  /** Where the text first prints this author; -1 if it does not. */
  const position = ({ given }: Name, index: number): number => {
    const initial = plain(given)[0];
    const found = families[index]!.flatMap((name) =>
      texts.map((words) =>
        words.findIndex(
          (_, at) =>
            name.every((word, i) => words[at + i] === word) &&
            (!initial ||
              givenAt(words, at, name.length).some(
                // "J. Roe and X. Doe": the "and" is no name with an "A".
                (word) =>
                  word?.[0] === initial && !/^(?:and|und|et)$/u.test(word),
              )),
        ),
      ),
    ).filter((at) => at >= 0);
    return found.length ? Math.min(...found) : -1;
  };
  /** Without parsed names, the words before the title must be the record's. */
  const [title] = placesOf(
    plain(spelledOut(record.title)).split(" ").filter(Boolean),
    reference.tokens,
  );
  const nobodyBefore =
    parsed.length > 0 ||
    title === undefined ||
    reference.tokens.slice(0, title).every(
      ({ word }, at, before) =>
        word.length < 2 ||
        // "Lampson Dimitri" for a record that gives "Lampson, D."
        (initials.has(word[0]!) &&
          [before[at - 1], before[at + 1]].some(
            (beside) => !!beside && familyWords.has(beside.word),
          )) ||
        /\d/u.test(word) ||
        notAName.test(word) ||
        known.some((k) => k === word || k.startsWith(word)) ||
        // Initials without points: "Roe MA".
        (word.length < 4 && familyWords.size > 0 && initials.has(word)),
    );
  const places = authors.map(position);
  // "et al." stands for everyone after the last printed name.
  const omitted = shortenedAuthors.test(reference.text)
    ? places.indexOf(-1)
    : -1;
  const cited = omitted > 0 ? places.slice(0, omitted) : places;
  return (
    authors.length > 0 &&
    nobodyElse &&
    nobodyBefore &&
    cited.every((at, i) => at >= 0 && at >= (cited[i - 1] ?? 0))
  );
}
/**
 * The text prints a title: words that are no name, no journal and nothing that
 * leads to a number. "Fuel 86 (2007) 2159" prints none.
 */
export const printsTitle = (
  reference: PrintedReference,
  candidate: RetrievedCandidate,
) => {
  const { csl } = candidate;
  const { journals, title } = recordOf(candidate, reference.tokens);
  const known = new Set(
    names(csl.author ?? csl.editor)
      .split(/[\s,;]+/u)
      .map(plain),
  );
  const journalWords = journals.flatMap((j) => plain(j.name).split(" "));
  const inTitle = new Set(title.split(" "));
  const rest = reference.words.filter(
    (word) =>
      /^\p{L}{4,}$/u.test(word) &&
      !known.has(word) &&
      !followUp.test(word) &&
      !residue.test(word) &&
      !journalWords.some((j) => abbreviates(word, j)),
  );
  const journal = journals.some((j) =>
    printsJournal(j, reference.tokens, { dotSeparates: true }),
  );
  return rest.some((w) => inTitle.has(w)) || rest.length > (journal ? 1 : 3);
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
  // The parser may have taken "In A. Roe (Ed.), Lamps" for a part of the
  // title. The containing work is a detail of its own.
  const [own = ""] = title.split(containing);
  // "un- der": a line break cut the word.
  if (joined(csl.title).includes(joined(own))) return true;
  // "…Chaos? Z Theor Prax 6:1–26": the parser joined the journal to the title.
  // "Lamps in men" does not name the "Journal of Mental Health".
  const behind = joined(own).startsWith(joined(csl.title))
    ? tokensOf(own).slice(plain(spelledOut(csl.title)).split(" ").length)
    : [];
  const journalWords = [
    csl["container-title"],
    ...list(raw["short-container-title"]),
  ]
    .filter((v): v is string => typeof v === "string")
    .filter((name) =>
      printsJournal({ name, short: false }, behind, { first: 0 }),
    )
    .flatMap((name) => plain(name).split(" "));
  return plain(own.replace(/\bno\.?\s*(?=\d)/giu, " "))
    .split(" ")
    .every(
      (word) =>
        !word ||
        residue.test(word) ||
        known.has(word) ||
        functionWord.test(word) ||
        journalWords.some((other) => other.startsWith(word)) ||
        // A word that the record writes in two, or the text hyphenates.
        (word.length > 5 && joined(csl.title).includes(word)) ||
        (word.length > 5 && misprint(word, together.split(" "))),
    );
}
/** Words around a title that say nothing about the work. */
const residue =
  /^(?:\p{L}|\d+(?:[a-z]|pp|st|nd|rd|th)?|proc|proceedings|pp|vol|al|others|preprint|advance|online|publication|epub|ahead|print|eds?|edition|aufl|auflage|trans)$/u;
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
  /** The record names an author or editor in a script the text can show. */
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
  /** The text prints a title, and the record has a comparable, different one. */
  otherTitle: boolean;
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
  const record = recordOf(candidate, reference.tokens);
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
  // "Zhang, W." for a record that takes "Zhang" for the given name.
  const swapped = (index: number) => {
    const given = record.given[index]?.split(" ") ?? [];
    return (
      (given[0]?.length ?? 0) >= 3 &&
      placesOf(given, reference.tokens).some((at) =>
        record.authors[index]!.some(
          (name) =>
            words[at + given.length]?.[0] === name[0] ||
            (at > 0 && words[at - 1]?.[0] === name[0]),
        ),
      )
    );
  };
  const firstAuthor =
    !!first &&
    (found(first) || swapped(0)) &&
    (!bookForArticle || first.some((name) => words.slice(0, 5).includes(name)));
  const anyAuthor = record.authors.some((a, i) => found(a) || swapped(i));
  const everyAuthor = record.authors.length > 0 && record.authors.every(found);
  const nearYear = record.years.some((y) =>
    [-1, 0, 1].some((step) => numbers.has(String(Number(y) + step))),
  );
  const volume = !!record.volume && numbers.has(record.volume);
  const page = record.pages.some((p) => numbers.has(p));
  const { tokens } = reference;
  const titleAt = placesOf(titleWords, tokens);
  const covered = new Set(
    titleAt.flatMap((at) => titleWords.map((_, i) => at + i)),
  );
  // The initials of "C. Roe" are no journal "C".
  record.authors.forEach((spelled, index) => {
    // "Betamann, C. J. Lamp Res.": the "J." opens the journal.
    const most = record.given[index]?.split(" ").length || 1;
    for (const name of spelled) {
      const parts = name.split(" ").filter(Boolean);
      for (const at of placesOf(parts, tokens)) {
        const beside = (step: 1 | -1, from: number) => {
          let i = from;
          while (
            Math.abs(i - from) < most &&
            tokens[i] &&
            /^\p{Lu}{1,2}$/u.test(tokens[i]!.raw)
          )
            i += step;
          return i;
        };
        // "C. Betamann, J. Lamp Res.": her initial stands before the name.
        const start = /[,;]/u.test(tokens[at]!.before)
          ? at - 1
          : beside(-1, at - 1);
        const end =
          start < at - 1 ? at + parts.length : beside(1, at + parts.length);
        if (end > at + parts.length || start < at - 1)
          for (let i = start + 1; i < end; i++) covered.add(i);
      }
    }
  });
  const container =
    reference.fields["container-title"] ??
    reference.fields["container-title-short"];
  const containerTokens = container ? tokensOf(container) : undefined;
  const journal = record.journals.some(
    (j) =>
      printsJournal(j, tokens, { covered, dotSeparates: !titleAt.length }) ||
      (!!containerTokens && printsJournal(j, containerTokens)),
  );
  const agreeing = [firstAuthor, nearYear, volume, page].filter(Boolean).length;
  // Without the first author a number counts only where the text prints a
  // volume or a page, and the title must be printed whole.
  const placed = (printedAt: ReadonlySet<string>, values: string[]) =>
    values.some((v) => (printedAt.size ? printedAt : numbers).has(v));
  const placedVolume = placed(
    reference.volumes,
    record.volume ? [record.volume] : [],
  );
  const placedPage = placed(reference.pages, record.pages);
  const located = [nearYear, placedVolume, placedPage].filter(Boolean).length;
  const admissible = !bookForArticle || firstAuthor;
  // "Machine learning" is not the work "Machine learning for lanterns".
  const partOfTitle =
    titleWords.length < 3 && partOfSentence(titleWords, reference.text);
  const identified =
    admissible &&
    ((titleWords.length >= 3 &&
      title >= 0.9 &&
      (firstAuthor ||
        (strictTitle &&
          located >= (titleWords.length >= 5 && !partOfTitle ? 2 : 3)))) ||
      (titleWords.length >= 1 &&
        strictTitle &&
        !partOfTitle &&
        firstAuthor &&
        nearYear) ||
      (firstAuthor && located === 3) ||
      (titleWords.length >= 4 &&
        title >= 0.75 &&
        located + Number(firstAuthor) >= 3));
  // Where the parser read no title, "No …" before the title or a subtitle
  // behind it that the record lacks makes it another title.
  const wholeTitle =
    !!reference.fields.title ||
    !titleAt.length ||
    titleAt.some((at) => {
      const behind = tokens.slice(at + titleWords.length),
        [next] = behind,
        before = tokens[at]!.before;
      const opens =
        at === 0 ||
        covered.has(at - 1) ||
        /[^\p{L}\p{N}\s&'’-]/u.test(before) ||
        /\d/u.test(tokens[at - 1]!.word) ||
        notAName.test(tokens[at - 1]!.word);
      const closes =
        !next ||
        /\d/u.test(next.word) ||
        (/^\s*[:–—]|\s-+\s/u.test(next.before)
          ? record.subtitled
          : /[^\p{L}\p{N}\s&'’-]/u.test(next.before) ||
            (next.word === "in"
              ? // "in rural mice" belongs to the title, "in Bone" does not.
                record.journals.some((j) =>
                  printsJournal(j, behind, {
                    first: behind.findIndex(
                      ({ word }, i) => i > 0 && !leadsToName.test(word),
                    ),
                  }),
                )
              : followUp.test(next.word)) ||
            /^(?:ph|phd|doctoral|dissertation|diss|thesis)$/u.test(next.word) ||
            record.journals.some((j) =>
              abbreviates(next.word, plain(j.name).split(" ")[0]!),
            ));
      return opens && closes;
    });
  // The series of a book is a detail that most references leave out. A
  // printed containing work is none.
  const series =
    record.book &&
    !bookForArticle &&
    !container &&
    !partOfBook.test(String(object(candidate.raw)["type"])) &&
    !reference.issues.size &&
    ![inContainer, quotedPart, editedBy].some((c) => c.test(reference.text));
  // "SPIE, 2000, p. 351": the year stands where a volume could. "Bd. 2000"
  // prints one.
  const volumes = yearAsVolume.test(reference.text)
    ? [...reference.volumes]
    : [...reference.volumes].filter(
        (v) => v === record.volume || !record.years.includes(v),
      );
  const state = (stated: boolean, agrees: boolean): DetailAgreement =>
    !stated ? "open" : agrees ? "agrees" : "differs";
  // A number counts only where it can mean the detail: "13(12)" does not
  // print volume 12, and "the 2020 election" no year of publication. A detail
  // the Reference does not print at all is no deviation (FA-ABG-02).
  const titleNumbers = record.title.match(/\d+/gu) ?? [];
  const issue = digits(candidate.csl.issue);
  const details = {
    title: together
      ? wholeTitle
        ? ("agrees" as const)
        : ("differs" as const)
      : !titleWords.length ||
          // All words are there, but others may stand between them.
          (strictTitle && exactTitle && !!reference.fields.title)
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
      record.journals.length > 0 &&
        (journal || (reference.container && !series)),
      journal,
    ),
    volume: state(
      !!record.volume && volumes.length > 0,
      volumes.includes(record.volume ?? ""),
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
    named:
      anyAuthor ||
      record.authors.some((a) => a.some((n) => /\p{Script=Latin}/u.test(n))),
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
    // Physics often prints no title, and "Correspondence" names no work.
    otherTitle:
      title < 0.75 &&
      titleWords.length >= 4 &&
      /\p{Script=Latin}/u.test(record.title) &&
      (reference.fields.title?.match(/\p{L}+/gu)?.length ?? 0) >= 3,
  };
}
/** Another title by other authors at the same place speaks against the work. */
const otherWork = (match: TextMatch) =>
  match.otherTitle && match.named && !match.anyAuthor;
/** A similar record that leaves open whether the cited work exists. */
export const blocksNotFound = (match: TextMatch) =>
  (match.near && match.agreeing >= nearMatchAgreement && !otherWork(match)) ||
  match.sameContext;

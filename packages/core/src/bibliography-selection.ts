// SPDX-License-Identifier: AGPL-3.0-or-later
// Owned deterministic detection; never consults a model or provider.
import {
  ReferenceLimitExceeded,
  type Span,
  type Structuring,
  type StructuringResult,
} from "./structuring.ts";
import {
  barePublisher,
  knownTail,
  strongEvidence,
  unfinished,
  weakEvidence,
} from "./entry-evidence.ts";
export const bibliographyRulesVersion = "bibliography-rules/3";
export interface BibliographySelection {
  version: string;
  regions: Span[];
}
export interface BibliographyDocument {
  text: string;
  selection: BibliographySelection;
}
const bibliographyHeading =
  /^(?:(?:\d+(?:\.\d+)*[.)]?|[IVX]+[.)]?)\s+)?(?:references|bibliography|works cited|literatur(?:verzeichnis)?|quellen(?:verzeichnis)?|bibliographie)\s*:?$/iu;
const sectionHeading =
  /^(?:(?:\d+(?:\.\d+)*[.)]?|[IVX]+[.)]?)\s+)?(?:chapter|kapitel|appendix|appendices|anhang|acknowledg(?:e)?ments|danksagung|conclusion|discussion|summary|abstract|introduction|contents|inhaltsverzeichnis|footnotes|endnotes|fußnoten|anmerkungen|notes)\b/iu;
/** A line that opens an entry by its author, label or corporate-author form. */
function entryStart(line: string) {
  // "Annals of Invented Studies, vol. 6, ..." is a journal line, not an author.
  if (/^[^,]+,\s*(?:vol|no|pp)\./iu.test(line)) return false;
  return (
    /^(?:\[\d+\]|\(\d+\)|\d+[.)])\s+\S/u.test(line) ||
    /^[\p{L}\p{M}’' -]+,\s*(?:\p{Lu}\.|[\p{L}\p{M}’' -]+[,.])/u.test(line) ||
    // IEEE-like: "A. B. Family," / "A. B. Family et al.," / "A. Family and B. Other,"
    /^(?:\p{Lu}\.\s*)+[\p{L}\p{M}’' -]+?(?:,|\s+et al\.|\s+(?:and|&|und)\s+\p{Lu}\.)/u.test(
      line,
    ) ||
    // Vancouver-like: "Family AB," / "Family AB."
    /^[\p{L}\p{M}’' -]+ \p{Lu}{1,4}[.,]/u.test(line) ||
    // Author-year without punctuation after the initials: "Family AB (2019)".
    /^[\p{L}\p{M}’' -]+ \p{Lu}{1,4}(?:,\s*[\p{L}\p{M}’' -]+ \p{Lu}{1,4})*\s+\((?:[12]\d{3}|n\.d\.)/u.test(
      line,
    ) ||
    // Corporate author in capitals followed by the year.
    /^\p{Lu}[\p{Lu}\p{M}’' &.-]{3,},\s*\(?[12]\d{3}/u.test(line)
  );
}
type Line = {
  text: string;
  start: number;
  end: number;
  indented: boolean;
  /** A blank line precedes this line (a paragraph break). */
  gap: boolean;
};
/** The line plus the tail lines that follow it without a break and do not open an entry. */
function blockFrom(lines: Line[], index: number) {
  let block = lines[index]!.text;
  for (
    let next = index + 1;
    next < lines.length && next < index + 6 && !lines[next]!.gap;
    next++
  ) {
    // A line after an unfinished one is wrapped, however much it looks like an
    // author form ("Signal Studies, vol. 22, ..."); so is an indented line or a
    // tail that only ever continues an entry ("In P. A. Name (eds.), ...").
    const line = lines[next]!;
    if (
      entryStart(line.text) &&
      !line.indented &&
      !knownTail(line.text) &&
      !unfinished(lines[next - 1]!.text)
    )
      break;
    block += ` ${lines[next]!.text}`;
  }
  return block;
}
/**
 * Whether a line that opens no recognisable entry still belongs to the run: it
 * is indented, a known tail, a wrapped tail of the previous line, or a whole
 * entry whose author form is unfamiliar but which carries bibliographic evidence.
 */
function continues(lines: Line[], index: number, entry: string) {
  const line = lines[index]!;
  if (line.indented || knownTail(line.text) || barePublisher(entry, line.text))
    return true;
  const wrapped = unfinished(lines[index - 1]!.text);
  if (wrapped && (!line.gap || /^[\p{Ll}\d]/u.test(line.text))) return true;
  // An entry with no second marker yet (only a year) is still waiting for its title,
  // and a bare author-year head ("Family G (2017)") waits for it even after a
  // page or column break.
  if (!line.gap && !strongEvidence(entry)) return true;
  if (/\((?:1[5-9]|20)\d{2}[a-z]?\)\.?$/u.test(entry)) return true;
  return weakEvidence(blockFrom(lines, index));
}
/**
 * A section heading ends the run. A long line that follows an entry without a
 * paragraph break is a wrapped title that merely begins with a section word
 * ("Notes on ..."), not a heading.
 */
function endsRun(line: Line, previous?: Line) {
  if (!sectionHeading.test(line.text)) return false;
  // Right after a line that stops mid-sentence it is that entry's wrapped tail.
  if (previous && !line.gap && unfinished(previous.text)) return false;
  const words = line.text.replace(/^\d+(?:\.\d+)*[.)]?\s+/u, "").split(/\s+/u);
  return line.gap || words.length <= 3;
}
/** Entry lines from `from`, until the first line that neither starts nor continues an entry. */
function entryRun(lines: Line[], from: number) {
  let region: Span | undefined;
  let next = from;
  let entry = "";
  for (; next < lines.length; next++) {
    const line = lines[next]!;
    if (bibliographyHeading.test(line.text) || endsRun(line, lines[next - 1]))
      break;
    const opens =
      entryStart(line.text) ||
      (!region && strongEvidence(blockFrom(lines, next)));
    if (!opens && !(region && continues(lines, next, entry))) break;
    entry = opens ? line.text : `${entry} ${line.text}`;
    region ??= { start: line.start, end: line.end };
    region.end = line.end;
  }
  return { region, next };
}
/**
 * Headed bibliographies in any chapter. With `list`, an uploaded document
 * that consists only of entries is itself the bibliography.
 */
export function detectBibliography(
  text: string,
  options: { list?: boolean } = {},
): BibliographySelection {
  const lines: Line[] = [];
  let previousEnd = 0;
  let blank = true;
  for (const m of text.matchAll(/[^\r\n]+/gu)) {
    const breaks = text.slice(previousEnd, m.index).match(/\r\n|\r|\n/gu) ?? [];
    previousEnd = m.index + m[0].length;
    if (!m[0].trim()) {
      blank = true;
      continue;
    }
    lines.push({
      text: m[0].trim(),
      start: m.index + m[0].search(/\S/u),
      end: m.index + m[0].trimEnd().length,
      indented: /^\s+\S/u.test(m[0]),
      gap: blank || breaks.length > 1,
    });
    blank = false;
  }
  const regions: Span[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (!bibliographyHeading.test(lines[i]!.text)) continue;
    const { region } = entryRun(lines, i + 1);
    if (region) regions.push(region);
  }
  if (!regions.length && options.list) {
    const { region, next } = entryRun(lines, 0);
    if (region && next === lines.length) regions.push(region);
  }
  return { version: bibliographyRulesVersion, regions };
}
export class InvalidBibliographySelection extends Error {}
/** Canonical disjoint regions. Adjacent regions merge so a boundary cannot split one entry twice. */
export function selectionRegions(text: string, regions: Span[]): Span[] {
  if (
    regions.length > 1000 ||
    regions.some(
      (r) =>
        !Number.isInteger(r.start) ||
        !Number.isInteger(r.end) ||
        r.start < 0 ||
        r.end <= r.start ||
        r.end > text.length,
    )
  )
    throw new InvalidBibliographySelection();
  const sorted = regions
    .map((r) => ({ ...r }))
    .sort((a, b) => a.start - b.start);
  const result: Span[] = [];
  for (const span of sorted) {
    const previous = result.at(-1);
    if (previous && previous.end > span.start)
      throw new InvalidBibliographySelection();
    if (previous && previous.end === span.start) previous.end = span.end;
    else result.push(span);
  }
  return result;
}
export function structureSelection(
  parser: Structuring,
  text: string,
  regions: Span[],
  referenceLimit: number,
): StructuringResult {
  const result: StructuringResult = {
    references: [],
    rejected: [],
    guidance: "no-references",
    quotaConsumed: 0,
    referenceLimit,
  };
  for (const region of selectionRegions(text, regions)) {
    const parsed = parser.structure(text.slice(region.start, region.end));
    for (const reference of parsed.references) {
      reference.span = {
        start: reference.span.start + region.start,
        end: reference.span.end + region.start,
      };
      for (const field of Object.values(reference.fieldSources))
        if (field.span)
          field.span = {
            start: field.span.start + region.start,
            end: field.span.end + region.start,
          };
      result.references.push(reference);
      if (result.references.length > referenceLimit)
        throw new ReferenceLimitExceeded(referenceLimit);
    }
    result.rejected.push(
      ...parsed.rejected.map((r) => ({
        ...r,
        span: {
          start: r.span.start + region.start,
          end: r.span.end + region.start,
        },
      })),
    );
  }
  result.guidance = result.references.length ? null : "no-references";
  return result;
}

/** Newly selected text plus the selected remnants of cut entries. */
export function selectionWork(
  regions: Span[],
  oldRegions: Span[],
  cut: Span[],
): Span[] {
  const subtract = (input: Span[], excluded: Span[]) =>
    input.flatMap((region) => {
      let pieces = [region];
      for (const span of excluded)
        pieces = pieces.flatMap((piece) => {
          if (span.end <= piece.start || span.start >= piece.end)
            return [piece];
          return [
            ...(piece.start < span.start
              ? [{ start: piece.start, end: span.start }]
              : []),
            ...(piece.end > span.end
              ? [{ start: span.end, end: piece.end }]
              : []),
          ];
        });
      return pieces;
    });
  const pieces = [
    ...subtract(regions, oldRegions),
    ...regions.flatMap((region) =>
      cut.flatMap((span) => {
        const start = Math.max(region.start, span.start),
          end = Math.min(region.end, span.end);
        return start < end ? [{ start, end }] : [];
      }),
    ),
  ].sort((a, b) => a.start - b.start);
  const merged: Span[] = [];
  for (const span of pieces) {
    const previous = merged.at(-1);
    if (previous && previous.end >= span.start)
      previous.end = Math.max(previous.end, span.end);
    else merged.push({ ...span });
  }
  return merged;
}

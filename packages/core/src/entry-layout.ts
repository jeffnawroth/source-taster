// SPDX-License-Identifier: AGPL-3.0-or-later
// Deterministic entry starts in a block of adjacent lines with no blank line
// between entries (#418): pasted bibliographies that are numbered, set in a
// hanging indent, or hard-wrapped. Shared by bibliography detection and entry
// splitting so both read the layout the same way.
import {
  barePublisher,
  entryStart,
  knownTail,
  strongEvidence,
  unfinished,
  weakEvidence,
} from "./entry-evidence.ts";

const listLabel = /^(?:\[(\d+)\]|\((\d+)\)|(\d+)[.)])\s+\S/u;

/** The number and form of a leading list label ("[3] ", "(3) ", "3. ", "3) "). */
function label(line: string) {
  const m = listLabel.exec(line.trim());
  if (!m) return undefined;
  const form = m[1] ? "[]" : m[2] ? "()" : "n";
  return { number: Number(m[1] ?? m[2] ?? m[3]), form };
}

/**
 * Numbered list: the block opens on a label and later lines carry the next
 * numbers in sequence, all in the same form. Only the next expected number
 * opens an entry, so a wrapped "1286." or "12." inside an entry is never read
 * as a label. A list that mixes label forms or unnumbered entries ("[1] ...",
 * "2. ...", "Doe, J.: ...") is left to the entry forms.
 */
function labelStarts(lines: string[]): boolean[] | undefined {
  const first = label(lines[0] ?? "");
  if (!first) return undefined;
  let expected = first.number;
  let mixed = false;
  const starts = lines.map((line) => {
    const current = label(line);
    if (current?.number !== expected) return false;
    if (current.form !== first.form) mixed = true;
    expected++;
    return true;
  });
  return !mixed && starts.filter(Boolean).length >= 2 ? starts : undefined;
}

const indented = (line: string) => /^(?: {2,}|\t)\S/u.test(line);

/**
 * Hanging indent: the block opens flush left and its wrapped tails are
 * indented, so every flush line opens an entry, including one-line entries
 * that have no indented tail.
 */
function hangingStarts(lines: string[]): boolean[] | undefined {
  if (!lines.length || indented(lines[0]!) || /^\s/u.test(lines[0]!))
    return undefined;
  const starts = lines.map((line) => !/^\s/u.test(line));
  const tails = lines.filter(indented).length;
  return tails >= 1 && starts.filter(Boolean).length >= 2 ? starts : undefined;
}

/**
 * An entry that ends the way entries end: a page range, a DOI or link, or a
 * closing year after a comma or a day ("Accessed: September 10, 2021).") in an
 * entry that already carries its evidence. "Family, A., 2006." alone is only
 * the head of its entry.
 */
const closed = (entry: string) =>
  (weakEvidence(entry) &&
    /(?:\d\s*[–-]\s*\d+|10\.\d{4,9}\/\S+|https?:\/\/\S+)[.>]?$/u.test(entry)) ||
  (strongEvidence(entry) &&
    /[,\d]\s(?:1[5-9]|20)\d{2}[a-z]?[)\]]?\.?$/u.test(entry));

/** A tail that only ever follows its entry, also after a closing line. */
const tail = (entry: string, line: string) =>
  knownTail(line) ||
  barePublisher(entry, line) ||
  /^(?:Available|Retrieved|Abgerufen|Accessed|DOI\b|URL\b|ISBN\b)/iu.test(line);

/**
 * A short line with no year right before an entry start is the last line of
 * the entry before it: its publisher or edition ("Lindenhof.").
 */
const closer = (lines: string[], i: number) =>
  !weakEvidence(lines[i]!) &&
  !unfinished(lines[i]!.trim()) &&
  lines[i + 1] !== undefined &&
  entryStart(lines[i + 1]!.trim());

const yearEnd = /(?<![\d./])(?:1[5-9]|20)\d{2}[a-z]?\)?\.$/u;

const firstWord = (line: string) => line.trim().split(/\s/u)[0]!.length;

// A line ending on a separator or a function word stops mid-sentence.
const midSentence =
  /[,;:&]$|\b(?:and|und|of|in|the|for|on|der|die|des|zur|zum|von|im|am)$/u;

/**
 * Hard wrapping: lines were broken because the next word did not fit, so the
 * wrap width is the longest line (less the slack that proportional or ragged
 * wrapping shows), and several full lines stop mid-sentence
 * before a line that has no entry form. A line the next word would still
 * have fitted on was ended on purpose: the next line opens an entry, unless
 * the line stops mid-sentence and the next one has no entry form. A full line
 * is followed by its wrapped tail, unless it finishes an entry that already
 * carries its evidence and the next line has an entry form that is not a
 * yearless last line.
 */
function wrapStarts(lines: string[]): boolean[] | undefined {
  if (lines.length < 3) return undefined;
  const width = Math.max(...lines.map((line) => line.length));
  // How far short of the width the next word may fall and the line still be
  // full: lines that certainly wrap (they stop mid-sentence, or the next line
  // goes on in lower case) show how ragged the wrapping is. Fixed-width text
  // gives no slack; proportional or ragged text gives some.
  const over = (i: number) =>
    lines[i]!.length + 1 + firstWord(lines[i + 1]!) - width;
  const certain = lines
    .slice(0, -1)
    .map((_, i) => i)
    .filter((i) => {
      const next = lines[i + 1]!.trim();
      return (
        !entryStart(next) &&
        (midSentence.test(lines[i]!.trim()) || /^\p{Ll}/u.test(next))
      );
    })
    .map(over);
  const slack = certain.length >= 4 ? Math.max(0, -Math.min(...certain)) : 0;
  const full = lines.map((line, i) => i + 1 < lines.length && over(i) > -slack);
  // Wrapped, not one entry per line: several full lines of a bibliographic
  // block stop mid-sentence before a line with no entry form.
  const cut = full.filter(
    (f, i) =>
      f &&
      !entryStart(lines[i + 1]!.trim()) &&
      (unfinished(lines[i]!.trim()) || /^[a-z\d(]/u.test(lines[i + 1]!.trim())),
  ).length;
  if (
    cut < Math.max(2, 0.25 * (lines.length - 1)) ||
    !weakEvidence(lines.join(" "))
  )
    return undefined;
  let entry = "";
  return lines.map((raw, i) => {
    const line = raw.trim();
    const previous = lines[i - 1]?.trim();
    const opens =
      previous === undefined ||
      (!/[–—-]$/u.test(previous) &&
        (full[i - 1]
          ? !unfinished(previous) &&
            ((entryStart(line) && strongEvidence(entry)) ||
              (closed(entry) && /^\p{Lu}/u.test(line) && !tail(entry, line))) &&
            // A short last line with no year of its own is the tail of the
            // entry before ("Ravensworth Books, Bergen, pp 221–230").
            (full[i] || weakEvidence(line))
          : // An entry with no year yet keeps its next line unless that line
            // has an entry form ("... im Rheindelta." / "Archivwiss Mitt 2010"),
            // and so does an entry followed by its yearless closing line.
            (!unfinished(previous) &&
              !tail(entry, line) &&
              weakEvidence(entry) &&
              // An opening line that ends on its year is a head still waiting
              // for its title ("MARLOWE, Quentin; ODUYA, Rahel, 2001.").
              !(entry === previous && yearEnd.test(entry)) &&
              !closer(lines, i)) ||
            entryStart(line)));
    entry = opens ? line : `${entry} ${line}`;
    return opens;
  });
}

/**
 * Entry starts for adjacent lines (raw, including leading indentation), or
 * undefined when the block shows none of these layouts.
 */
export function layoutStarts(lines: string[]): boolean[] | undefined {
  return labelStarts(lines) ?? hangingStarts(lines) ?? wrapStarts(lines);
}

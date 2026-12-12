// SPDX-License-Identifier: AGPL-3.0-or-later
// Turns positioned PDF text runs into text lines. Pure and free of PDF.js, so the
// layout rules are testable with invented geometry.

export interface PdfRun {
  str: string;
  /** Horizontal and vertical origin in PDF user space (y grows upward). */
  x: number;
  y: number;
  hasEOL?: boolean;
  /** Advance width and font height, when the extractor knows them. */
  width?: number;
  height?: number;
  /** The baseline does not run left to right (a stamp set up the margin). */
  rotated?: boolean;
}
export interface PdfPageLines {
  /** Body text: lines joined by "\n", paragraph gaps as a blank line. */
  body: string;
  /** Header, footer and footnote-zone lines other than bare page numbers. */
  furniture: string[];
  /** The gutter between two columns, when the page is set in two. */
  gutter?: number;
}

interface Line {
  text: string;
  x: number;
  y: number;
  /** Font height of the line's tallest run, when known. */
  size?: number;
  /** Right edge of the line's last run, when run widths are known. */
  end?: number;
}
/** Lines this close to the bottom or top edge are page furniture, not body. */
const bottomZone = 0.055;
const topZone = 0.04;
const lineTolerance = 2;
const indentTolerance = 4;
const paragraphGapRatio = 1.3;
/**
 * A line that stops mid-sentence: its entry continues on the next page or column.
 * That includes a line ending on a dash or on an author's initials after a comma
 * ("Second, P.", "Family, A. B."), but not "Washington, D.C." or "Appendix A.".
 */
const open = /[\p{L},;:(&–—-]$|[,;:]["”'’]$|,(?:\s+\p{Lu}\.)+$/u;
const bareNumber = /^(?:[-–—]\s*)?\d{1,4}(?:\s*[-–—])?$/u;
/** Narrowest empty strip between two columns: wider than a stretched word space. */
const minGutter = 6;
/** Fewest lines on each side before a strip counts as a gutter: one or two can line up by chance. */
const minColumnRows = 3;
/** A footnote opens with a note mark: superscript digits, or a symbol used in turn. */
const noteDigits = /^[\u00b9\u00b2\u00b3\u2070\u2074-\u2079]+/u;
const noteSymbol = /^[*†‡]+/u;
/** Note type (8 on 10, 9 on 11 points) is clearly below this share of the body size. */
const noteSizeRatio = 0.85;
/**
 * Running text fills its measure: at least `fillShare` of a column's lines, and
 * never fewer than `minColumnRows` (or half the lines of a shorter column), end
 * in the last third (`fillReach`) of the column's width. A bibliography entry may end in two short tails (a year, a
 * DOI pushed onto its own line), so the share is low; the floor keeps a short
 * table, whose longest left cell is often alone in reaching, from passing.
 */
const fillShare = 0.25;
const fillReach = 2 / 3;
/**
 * A baseline that leans by no more than this slope (about 3 degrees) is read
 * as horizontal: a deskewed or OCR-layered scan keeps a slight tilt.
 */
const maxBaselineSlope = 0.05;
/** Letters of the right-to-left scripts. */
const rightToLeftLetter =
  /[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}]/gu;

function rawLines(runs: PdfRun[]): Line[] {
  const lines: Line[] = [];
  let text = "";
  let x: number | undefined;
  let y = 0;
  let size = 0;
  let end: number | undefined;
  let previousY: number | undefined;
  const flush = () => {
    if (text.trim())
      lines.push({
        text: text.trimEnd(),
        x: x ?? 0,
        y,
        ...(size ? { size } : {}),
        ...(end === undefined ? {} : { end }),
      });
    text = "";
    x = undefined;
    size = 0;
    end = undefined;
  };
  for (const run of runs) {
    if (previousY !== undefined && Math.abs(run.y - previousY) > lineTolerance)
      flush();
    if (x === undefined && run.str.trim()) {
      x = run.x;
      y = run.y;
    }
    text += run.str;
    if (run.str.trim()) {
      size = Math.max(size, run.height ?? 0);
      if (run.width !== undefined)
        end = Math.max(end ?? -Infinity, run.x + run.width);
    }
    if (run.hasEOL) flush();
    previousY = run.y;
  }
  flush();
  return lines;
}

type Measured = PdfRun & { width: number; end: number };
interface Row {
  y: number;
  runs: Measured[];
}

/** Runs grouped by baseline, whatever their order in the content stream. */
function rows(runs: Measured[]): Row[] {
  const result: Row[] = [];
  for (const run of [...runs].sort((a, b) => b.y - a.y || a.x - b.x)) {
    const row = result.at(-1);
    if (row && row.runs[0]!.y - run.y <= rowTolerance(row, run))
      row.runs.push(run);
    else result.push({ y: run.y, runs: [run] });
  }
  for (const row of result) {
    row.y = baseline(row.runs);
    row.runs.sort((a, b) => a.x - b.x);
  }
  return result;
}

/**
 * How far below a row's first run another run may sit and still be on its line.
 * Up to 0.4 of the larger size keeps a raised or lowered note mark on its line.
 * No more than 0.7 of the smaller size: the line under a large heading sits a
 * whole line step of its own size below, so the heading does not swallow it.
 */
function rowTolerance(row: Row, run: Measured): number {
  let rowSize = 0;
  for (const r of row.runs) rowSize = Math.max(rowSize, r.height ?? 0);
  const larger = Math.max(rowSize, run.height ?? 0);
  const smaller = Math.min(rowSize, run.height ?? 0);
  const size =
    smaller > 0 ? Math.min(0.4 * larger, 0.7 * smaller) : 0.4 * larger;
  return Math.max(lineTolerance, size);
}

/** The baseline of a line is that of its widest run, not of a note mark. */
function baseline(runs: Measured[]): number {
  return runs.reduce((a, b) =>
    b.str.trim() && (!a.str.trim() || b.width > a.width) ? b : a,
  ).y;
}

/**
 * The centre of the empty vertical strip between two columns, or undefined for a
 * page without one. Only rows inside the body zone are measured. The strip must
 * lie in the middle half of the text, be at least `minGutter` wide, have enough
 * lines on both sides, and be crossed by fewer lines than it separates (full-width
 * titles, abstracts and captions cross it). The lines right of it must share a
 * left edge, so a single-column page with a few short or split lines never
 * qualifies, and the lines left of it must be running text, so the whitespace
 * column of a table does not either. A page with two such strips is set in three
 * or more columns: undefined, and the stream order stands. Failing all that,
 * `hint` (the gutter of the page before) is kept when a strip around it is clear
 * and has a line on each side.
 */
function gutter(body: Row[], hint?: number): number | undefined {
  let left = Infinity;
  let right = -Infinity;
  for (const row of body)
    for (const r of row.runs)
      if (r.str.trim()) {
        left = Math.min(left, r.x);
        right = Math.max(right, r.end);
      }
  if (left === Infinity) return undefined;
  const crossing = (x: number) =>
    body.filter((row) =>
      row.runs.some((r) => r.str.trim() && r.x < x && r.end > x),
    ).length;
  // A gutter lies in the middle half of the text; a strip nearer an edge is an
  // indent or the ragged end of short lines.
  const from = Math.ceil(left + (right - left) / 4);
  const to = Math.floor(left + ((right - left) * 3) / 4);
  const counts: number[] = [];
  for (let x = from; x <= to; x++) counts.push(crossing(x));
  // Every stretch crossed by at most `limit` lines.
  const stretches = (limit: number) => {
    const found: Array<[number, number]> = [];
    for (let i = 0; i < counts.length; i++) {
      if (counts[i]! > limit) continue;
      let j = i;
      while (j + 1 < counts.length && counts[j + 1]! <= limit) j++;
      found.push([from + i, from + j]);
      i = j;
    }
    return found;
  };
  // The candidates are the stretches wide enough for a gutter at the lowest
  // limit that gives one.
  let strips: Array<[number, number]> = [];
  for (const limit of [...new Set(counts)].sort((a, b) => a - b)) {
    strips = stretches(limit).filter(([a, b]) => b - a >= minGutter);
    if (strips.length) break;
  }
  const found: number[] = [];
  // Left to right: a candidate is a gutter when the text left of it, back to
  // the gutter before, is running text.
  let since = -Infinity;
  for (const [a, b] of strips) {
    const centre = (a + b) / 2;
    if (
      separates(body, centre, 0, minColumnRows) &&
      runningText(body, since, centre)
    ) {
      found.push(centre);
      since = centre;
    }
  }
  if (found.length > 1) return undefined;
  if (found.length) return found[0];
  // The last page of a list may hold only a line or two in its right column: the
  // gutter of the page before still stands when the strip around it is clear.
  if (hint !== undefined && separates(body, hint, minGutter / 2, 1))
    return hint;
  return undefined;
}

const crosses = (row: Row, centre: number, half: number) =>
  row.runs.some(
    (r) => r.str.trim() && r.x < centre + half && r.end > centre - half,
  );

/**
 * Whether the strip `half` either side of `centre` separates two columns: at
 * least `rows` lines on each side, the right-hand lines sharing a left edge, and
 * fewer full-width lines across it than lines it separates.
 */
function separates(body: Row[], centre: number, half: number, rows: number) {
  const split = body.filter((row) => !crosses(row, centre, half));
  const leftRows = split.filter((row) =>
    row.runs.some((r) => r.str.trim() && r.end <= centre),
  );
  const rightStarts = split.flatMap((row) => {
    const first = row.runs.find((r) => r.str.trim() && r.x >= centre);
    return first ? [Math.round(first.x)] : [];
  });
  const edge = rightStarts.reduce((a, b) => Math.min(a, b), Infinity);
  const full = body.length - split.length;
  return (
    leftRows.length >= rows &&
    rightStarts.length >= rows &&
    rightStarts.filter((x) => x - edge <= 1).length >= rows &&
    full < leftRows.length + rightStarts.length
  );
}

/**
 * Whether the lines between `since` and the strip at `centre` are running text:
 * at least `fillShare` of them, and at least `minColumnRows` or half of them,
 * end in the last third of the block they form.
 * Text set to a measure runs out to the gutter; the cells before a table's
 * whitespace column stop wherever their content does. A table whose left-hand
 * cells are all about as long as each other still passes, and is then read as
 * two columns.
 */
function runningText(body: Row[], since: number, centre: number) {
  const ends: number[] = [];
  let start = Infinity;
  let end = -Infinity;
  for (const row of body) {
    if (crosses(row, centre, 0)) continue;
    let cell = -Infinity;
    for (const r of row.runs)
      if (r.str.trim() && r.x >= since && r.end <= centre) {
        start = Math.min(start, r.x);
        cell = Math.max(cell, r.end);
      }
    if (cell > -Infinity) {
      ends.push(cell);
      end = Math.max(end, cell);
    }
  }
  const reach = start + (end - start) * fillReach;
  const reaching = ends.filter((cell) => cell >= reach).length;
  // The floor never asks more than half the lines, so a short column of ragged
  // lines (the end of a list) is judged as before.
  return (
    reaching >=
    Math.max(ends.length * fillShare, Math.min(minColumnRows, ends.length / 2))
  );
}

/**
 * Whether a text run's matrix `[a, b, …]` turns its baseline away from left to
 * right: a turn of more than a few degrees, a quarter or half turn, or a mirror.
 * A slanted (oblique) font keeps a horizontal baseline.
 */
export function rotated([a = 0, b = 0]: readonly number[]): boolean {
  return !(a > 0 && Math.abs(b) <= a * maxBaselineSlope);
}

/**
 * One line from the runs of a row or of one column's cell in it. A cell keeps its
 * own baseline: the other column's line in the same row may sit a little higher
 * or lower.
 */
function lineOf(runs: Measured[]): Line | undefined {
  const text = runs
    .map((r) => r.str)
    .join("")
    .trimEnd();
  if (!text.trim()) return undefined;
  let x = Infinity;
  let size = 0;
  let end = -Infinity;
  for (const r of runs)
    if (r.str.trim()) {
      x = Math.min(x, r.x);
      size = Math.max(size, r.height ?? 0);
      end = Math.max(end, r.end);
    }
  return { text, x, y: baseline(runs), size, end };
}

/**
 * Takes the footnotes off the foot of a column: the trailing lines from the first
 * one that opens with a note mark, when all of them are set clearly smaller than
 * the body text. Plain digits do not count as a mark, so a numbered list set in
 * small type stays in place. Notes take the symbols in turn (*, †, ‡), so a
 * symbol that opens several of the small lines marks the entries of a list
 * (starred studies in a reference list), not notes.
 */
function footnote(group: Line[], body: number): Line[] {
  // A page number set below the note does not end the run of small print.
  const small = (line: Line) =>
    (line.size ?? body) < body * noteSizeRatio ||
    bareNumber.test(line.text.trim());
  let from = group.length;
  while (from > 0 && small(group[from - 1]!)) from--;
  const symbols = group
    .slice(from)
    .flatMap((line) => noteSymbol.exec(line.text.trimStart()) ?? []);
  const listMarks = new Set(symbols).size < symbols.length;
  const start = group.findIndex((line, index) => {
    const text = line.text.trimStart();
    return (
      index >= from &&
      (noteDigits.test(text) || (!listMarks && noteSymbol.test(text)))
    );
  });
  return start < 0 ? [] : group.splice(start);
}

/** Numbers that small marks call from the body: the notes a page carries. */
function noteCalls(runs: PdfRun[], body: number): Set<string> {
  return new Set(
    runs
      .filter(
        (run) =>
          (run.height ?? 0) > 0 &&
          run.height! < body * noteSizeRatio &&
          /^\d{1,3}$/u.test(run.str.trim()),
      )
      .map((run) => run.str.trim()),
  );
}

/**
 * A note set in body type with a plain number: the last line that opens with a
 * number the body calls by a small mark, set off from the lines above by more
 * than two line steps, and every line under it. A numbered entry stays in
 * place when nothing calls its number, when a heading sits right above it (the
 * first entry of a list), or when a line above opens with the number before it
 * (a later entry of a list that numeric citations call by the same marks).
 */
function calledNote(lines: Line[], called: Set<string>): Line[] {
  if (!called.size) return [];
  const step = lowerMedian(
    lines
      .slice(1)
      .map((line, index) => lines[index]!.y - line.y)
      .filter((value) => value > lineTolerance),
  );
  for (let index = lines.length - 1; index > 0 && step; index--) {
    const mark = /^(\d{1,3})\s+\S/u.exec(lines[index]!.text.trimStart());
    if (
      mark &&
      called.has(mark[1]!) &&
      lines[index - 1]!.y - lines[index]!.y > step * 2 &&
      !headingShaped(lines[index - 1]!.text) &&
      !lines
        .slice(0, index)
        .some((line) =>
          line.text.trimStart().startsWith(`${Number(mark[1]) - 1} `),
        )
    )
      return lines.splice(index);
  }
  return [];
}

/** A short line without closing punctuation: a heading, not running text. */
function headingShaped(text: string) {
  const trimmed = text.trim();
  return (
    trimmed.split(/\s+/u).length <= 4 &&
    !/[.,;:)\]]$/u.test(trimmed) &&
    !bareNumber.test(trimmed)
  );
}

/** Whether most of the letters on a page belong to right-to-left scripts. */
function rightToLeft(runs: PdfRun[]): boolean {
  let letters = 0;
  let rightToLeft = 0;
  for (const run of runs) {
    letters += run.str.match(/\p{L}/gu)?.length ?? 0;
    rightToLeft += run.str.match(rightToLeftLetter)?.length ?? 0;
  }
  return rightToLeft * 2 > letters;
}

/**
 * Reading order for a page set in two columns, as groups of lines: each column of
 * a band, and each run of full-width lines, is one group. Lines are rebuilt from
 * geometry, so columns that share a baseline in the content stream are not joined
 * and a heading drawn after the body is read in its place. Bands are read top to
 * bottom, the left column before the right one. Undefined when the page has no
 * gutter, a run has no width, or the text is mostly in a right-to-left script
 * (whose columns are read right first); the stream order then stands. Rotated
 * runs (a stamp up the margin) have no horizontal extent to place: they never
 * decide the columns and leave the page as furniture.
 */
function columnGroups(
  runs: PdfRun[],
  height: number,
  bottom: number,
  hint?: number,
): { centre: number; groups: Line[][]; notes: Line[] } | undefined {
  if (runs.some((r) => r.str.trim() && r.width === undefined)) return undefined;
  if (rightToLeft(runs)) return undefined;
  // Blank runs (word spaces, gutter fillers) keep their text but never decide
  // the geometry.
  const measured = runs
    .filter((r) => r.str && !r.rotated)
    .map((r) => ({ ...r, width: r.width ?? 0, end: r.x + (r.width ?? 0) }));
  const all = rows(measured);
  const inBody = (y: number) =>
    y - bottom >= height * bottomZone && y - bottom <= height * (1 - topZone);
  const centre = gutter(
    all.filter((row) => inBody(row.y)),
    hint,
  );
  if (centre === undefined) return undefined;
  const groups: Line[][] = [];
  let band: { left: Line[]; right: Line[] } | undefined;
  let full: Line[] | undefined;
  const closeBand = () => {
    if (band) groups.push(...[band.left, band.right].filter((g) => g.length));
    band = undefined;
  };
  for (const row of all) {
    if (row.runs.some((r) => r.str.trim() && r.x < centre && r.end > centre)) {
      closeBand();
      const line = lineOf(row.runs);
      if (!line) continue;
      if (!full) groups.push((full = []));
      full.push(line);
      continue;
    }
    full = undefined;
    band ??= { left: [], right: [] };
    const left = lineOf(row.runs.filter((r) => r.end <= centre));
    const right = lineOf(row.runs.filter((r) => r.x >= centre));
    if (left) band.left.push(left);
    if (right) band.right.push(right);
  }
  closeBand();
  const body = bodySize(groups.flat());
  const notes = body ? groups.flatMap((group) => footnote(group, body)) : [];
  notes.push(...rawLines(runs.filter((r) => r.rotated)));
  return { centre, groups: groups.filter((group) => group.length), notes };
}

/** A line that ends inside a link: no closing punctuation after it. */
const openLink = /(?:https?:\/\/|\b10\.\d{4,9}\/)\S*[\p{L}\p{N}/_=&#%~]$/u;
/** A fragment of a link: link characters only, not a capitalised word or an access note. */
const linkFragment =
  /^(?!\p{Lu}\p{Ll}+\b|(?:accessed|retrieved|viewed|available|abgerufen|zugegriffen)\b)[\p{L}\p{N}\-._~%/?#=&+]+?[.,;]?(?=\s|$)/u;

/** A line that opens an entry: a list label, or a family name after lowercase particles. */
const entryOpening = /^(?:\d{1,3}[.)]\s|(?:\p{Ll}+\s+)+\p{Lu}[\p{L}'’-]*,)/u;

/**
 * The start of `line` that finishes a link cut without a hyphen at the end of
 * `previous`: the fragment would not have fitted on that line before the
 * column's right edge, so the line broke inside the link, not after it.
 */
function linkTail(previous: Line, line: Line, right: number) {
  if (previous.end === undefined || line.end === undefined) return undefined;
  if (!openLink.test(previous.text)) return undefined;
  const text = line.text.trimStart();
  const fragment = linkFragment.exec(text)?.[0];
  if (!fragment || entryOpening.test(text)) return undefined;
  const width = ((line.end - line.x) * fragment.length) / text.length;
  return previous.end + width > right ? fragment : undefined;
}

/** The usual font height of a page's lines, or 0 when the runs carry none. */
const bodySize = (lines: Line[]) =>
  lowerMedian(lines.map((line) => line.size ?? 0).filter((size) => size > 0));

/** The lower median: with alternating line and paragraph steps, the line step. */
const lowerMedian = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor((sorted.length - 1) / 2)] ?? 0;
};

/**
 * One page. A downward gap clearly wider than the usual line step becomes a blank
 * line (a paragraph break). A line set in from the left edge of its own column
 * keeps two leading spaces, so hanging indents survive extraction. Page numbers
 * on the page edge are dropped; other edge lines are returned as furniture so a
 * footnote or running head cannot interrupt an entry that spans pages.
 */
export function pageLines(
  runs: PdfRun[],
  height: number,
  bottom = 0,
  /** The gutter of the page before, kept when this page has room for no other. */
  gutterHint?: number,
): PdfPageLines {
  const geometry = columnGroups(runs, height, bottom, gutterHint);
  const groups = geometry?.groups;
  const all = groups ? groups.flat() : rawLines(runs);
  const edge = (line: Line) =>
    line.y - bottom < height * bottomZone ||
    line.y - bottom > height * (1 - topZone);
  const body = all.filter((line) => !edge(line));
  // A single-column page sheds the notes at its foot as #383 does for columns.
  const size = groups ? 0 : bodySize(body);
  const pageNotes = size ? footnote(body, size) : [];
  if (size && !pageNotes.length)
    pageNotes.push(...calledNote(body, noteCalls(runs, size)));
  // A page that is entirely edge text keeps it as its body.
  const bodyLines = body.length ? body : all;
  const furniture = body.length
    ? [...all.filter(edge), ...(geometry?.notes ?? []), ...pageNotes]
        .map((line) => line.text.trim())
        .filter((text) => !bareNumber.test(text))
    : [];
  // A column starts wherever the text jumps back up the page. On a two-column
  // page the groups found from geometry are the columns.
  const columns: Line[][] = groups
    ? groups
        .map((group) => group.filter((line) => !edge(line)))
        .filter((group) => group.length)
    : [];
  if (!groups)
    for (const line of bodyLines) {
      const column = columns.at(-1);
      const previous = column?.at(-1);
      if (!column || !previous || line.y > previous.y + lineTolerance)
        columns.push([line]);
      else column.push(line);
    }
  const steps = columns.flatMap((column) =>
    column.slice(1).map((line, index) => column[index]!.y - line.y),
  );
  const step = lowerMedian(steps.filter((value) => value > lineTolerance));
  const out: string[] = [];
  let last: Line | undefined;
  for (const column of columns) {
    const first = column[0]!;
    // A group set below the previous one (a full-width band, or the columns
    // under it) follows it down the page: the usual gap rule applies.
    if (last && first.y < last.y) {
      if (step && last.y - first.y > step * paragraphGapRatio) out.push("");
    }
    // A column that follows a finished line starts a new paragraph.
    else if (out.length && out.at(-1) && !open.test(out.at(-1)!.trimEnd()))
      out.push("");
    last = column.at(-1);
    const left = column.reduce((x, line) => Math.min(x, line.x), Infinity);
    const right = column.reduce(
      (end, line) => Math.max(end, line.end ?? -Infinity),
      -Infinity,
    );
    column.forEach((line, index) => {
      const previous = column[index - 1];
      if (previous && step && previous.y - line.y > step * paragraphGapRatio)
        out.push("");
      let text = line.text.trimStart();
      const tail = previous && out.at(-1) && linkTail(previous, line, right);
      if (tail) {
        out[out.length - 1] += tail;
        text = text.slice(tail.length).trimStart();
        if (!text) return;
      }
      out.push((line.x - left > indentTolerance ? "  " : "") + text);
    });
  }
  return { body: out.join("\n").trim(), furniture, gutter: geometry?.centre };
}

/**
 * Pages joined as text. A page break is a paragraph break unless the page ends
 * mid-sentence, where the next page continues the same entry; a blank line
 * there would cut the entry in two.
 */
export function joinPages(bodies: string[]): string {
  let text = "";
  for (const body of bodies) {
    if (!body) continue;
    text += text ? (open.test(text.trimEnd()) ? "\n" : "\n\n") + body : body;
  }
  return text;
}

// Running heads, footers and footnotes follow the body as a block of their own.
export function documentText(pages: string[], furniture: string[]): string {
  return [joinPages(pages), furniture.join("\n")].filter(Boolean).join("\n\n");
}

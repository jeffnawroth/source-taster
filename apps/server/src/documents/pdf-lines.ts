// SPDX-License-Identifier: AGPL-3.0-or-later
// Turns positioned PDF text runs into text lines. Pure and free of PDF.js, so the
// layout rules are testable with invented geometry.

export interface PdfRun {
  str: string;
  /** Horizontal and vertical origin in PDF user space (y grows upward). */
  x: number;
  y: number;
  hasEOL?: boolean;
}
export interface PdfPageLines {
  /** Body text: lines joined by "\n", paragraph gaps as a blank line. */
  body: string;
  /** Header, footer and footnote-zone lines other than bare page numbers. */
  furniture: string[];
}

interface Line {
  text: string;
  x: number;
  y: number;
}
/** Lines this close to the bottom or top edge are page furniture, not body. */
const bottomZone = 0.055;
const topZone = 0.04;
const lineTolerance = 2;
const indentTolerance = 4;
const paragraphGapRatio = 1.3;
/** A line that stops mid-sentence: its entry continues on the next page or column. */
const open = /[\p{L},;:(&-]$|[,;:]["”'’]$/u;
const bareNumber = /^(?:[-–—]\s*)?\d{1,4}(?:\s*[-–—])?$/u;

function rawLines(runs: PdfRun[]): Line[] {
  const lines: Line[] = [];
  let text = "";
  let x: number | undefined;
  let y = 0;
  let previousY: number | undefined;
  const flush = () => {
    if (text.trim()) lines.push({ text: text.trimEnd(), x: x ?? 0, y });
    text = "";
    x = undefined;
  };
  for (const run of runs) {
    if (previousY !== undefined && Math.abs(run.y - previousY) > lineTolerance)
      flush();
    if (x === undefined && run.str.trim()) {
      x = run.x;
      y = run.y;
    }
    text += run.str;
    if (run.hasEOL) flush();
    previousY = run.y;
  }
  flush();
  return lines;
}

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
): PdfPageLines {
  const all = rawLines(runs);
  const edge = (line: Line) =>
    line.y - bottom < height * bottomZone ||
    line.y - bottom > height * (1 - topZone);
  const body = all.filter((line) => !edge(line));
  // A page that is entirely edge text keeps it as its body.
  const bodyLines = body.length ? body : all;
  const furniture = body.length
    ? all
        .filter(edge)
        .map((line) => line.text.trim())
        .filter((text) => !bareNumber.test(text))
    : [];
  // A column starts wherever the text jumps back up the page.
  const columns: Line[][] = [];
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
  for (const column of columns) {
    // A column that follows a finished line starts a new paragraph.
    if (out.length && out.at(-1) && !open.test(out.at(-1)!.trimEnd()))
      out.push("");
    const left = Math.min(...column.map((line) => line.x));
    column.forEach((line, index) => {
      const previous = column[index - 1];
      if (previous && step && previous.y - line.y > step * paragraphGapRatio)
        out.push("");
      out.push(
        (line.x - left > indentTolerance ? "  " : "") + line.text.trimStart(),
      );
    });
  }
  return { body: out.join("\n").trim(), furniture };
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

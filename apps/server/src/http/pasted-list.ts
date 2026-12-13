// SPDX-License-Identifier: AGPL-3.0-or-later
// #429/#487: the paste shapes offered at launch. A pasted Reference list is
// structured only when
//   (A) every non-empty line is one Reference or one rejected item, or
//   (B) blank lines separate the References and a block that wraps over
//       several lines is exactly one Reference.
// Any other paste whose parser Structuring joined lines is refused with
// guidance, never processed silently and never hinted (ADR-0030).
import type { Structuring } from "@source-taster/core";

interface Span {
  start: number;
  end: number;
}
interface Line extends Span {
  block: number;
}

/** Non-empty lines with their offsets and the blank-separated block they sit in. */
function linesOf(text: string): Line[] {
  const lines: Line[] = [];
  let block = 0;
  let blank = false;
  let start = 0;
  for (const raw of text.split("\n")) {
    const end = start + raw.length;
    if (raw.trim()) {
      if (blank && lines.length) block++;
      blank = false;
      lines.push({ start, end, block });
    } else blank = true;
    start = end + 1;
  }
  return lines;
}

/** The span without its leading and trailing whitespace. */
function trimmed(text: string, span: Span): Span {
  const slice = text.slice(span.start, span.end);
  const start = span.start + (slice.length - slice.trimStart().length);
  return { start, end: Math.max(start, span.start + slice.trimEnd().length) };
}

/**
 * True when the parser Structuring of a pasted Reference list joined lines
 * outside the offered shapes. A result with an AI extraction `receipt` reads
 * running text and is exempt. Items map to lines through their source spans.
 */
export function pastedLinesJoined(
  text: string,
  result: {
    receipt?: unknown;
    references: { span: Span }[];
    rejected: { span: Span }[];
  },
  parser: Pick<Structuring, "structure">,
): boolean {
  if (result.receipt) return false;
  const lines = linesOf(text);
  const items = [...result.references, ...result.rejected].map((item) => {
    const span = trimmed(text, item.span);
    return lines.filter((l) => l.start < span.end && span.start < l.end);
  });
  for (const covered of items) {
    if (covered.length < 2) continue;
    const block = covered[0]!.block;
    // Joined across a blank line.
    if (covered.some((line) => line.block !== block)) return true;
    // A wrapped block must be exactly one item.
    const shared = items.filter((other) =>
      other.some((line) => line.block === block),
    );
    if (shared.length > 1) return true;
    // A block of stand-alone References that the parser joined into one is
    // not a wrapped entry: only its first line starts a Reference. A line
    // starts one when, structured alone, it names an author or a title; a
    // continuation carrying only identifiers, a date or a publisher does not.
    const starts = lines
      .filter((line) => line.block === block)
      .filter((line) =>
        parser
          .structure(text.slice(line.start, line.end))
          .references.some(({ csl }) => csl.author || csl.title),
      );
    if (starts.length > 1) return true;
  }
  return false;
}

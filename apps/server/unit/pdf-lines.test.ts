// SPDX-License-Identifier: AGPL-3.0-or-later
// Invented geometry only (#383): A4-like page of 842 units, 14-unit line step.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  documentText,
  joinPages,
  pageLines,
  rotated,
  type PdfRun,
} from "../src/documents/pdf-lines.ts";

const run = (str: string, x: number, y: number): PdfRun => ({ str, x, y });
const lines = (rows: Array<[string, number, number]>) =>
  pageLines(
    rows.map(([s, x, y]) => run(s, x, y)),
    842,
  );

test("lines at the same height are joined, lower ones start a new line", () => {
  const { body } = lines([
    ["Hello ", 45, 700],
    ["world", 90, 700],
    ["Next line", 45, 686],
  ]);
  assert.equal(body, "Hello world\nNext line");
});

test("a gap wider than the usual line step becomes a blank line", () => {
  const { body } = lines([
    ["First entry line one", 45, 700],
    ["first entry line two", 45, 686],
    ["Second entry", 45, 664],
    ["second entry tail", 45, 650],
    ["Third entry", 45, 628],
  ]);
  assert.equal(
    body,
    "First entry line one\nfirst entry line two\n\nSecond entry\nsecond entry tail\n\nThird entry",
  );
});

test("a line set in from its column edge keeps a leading indent", () => {
  const { body } = lines([
    ["Entry first line", 45, 700],
    ["wrapped tail", 63, 686],
    ["Next entry", 45, 664],
  ]);
  assert.equal(body, "Entry first line\n  wrapped tail\n\nNext entry");
});

test("each column is measured against its own left edge", () => {
  const { body } = lines([
    ["Left one", 45, 700],
    ["Left two", 45, 686],
    ["Right one", 320, 700],
    ["Right two", 320, 686],
  ]);
  assert.equal(body, "Left one\nLeft two\nRight one\nRight two");
});

test("a column break is not a paragraph gap", () => {
  const { body } = lines([
    ["Left last line", 45, 80],
    ["Right first line", 320, 780],
    ["Right second line", 320, 766],
  ]);
  assert.equal(body, "Left last line\nRight first line\nRight second line");
});

test("a bare page number on the page edge is dropped", () => {
  const { body, furniture } = lines([
    ["12", 295, 27],
    ["Body line", 45, 700],
    ["Body line two", 45, 686],
  ]);
  assert.equal(body, "Body line\nBody line two");
  assert.deepEqual(furniture, []);
});

test("other edge lines are returned as furniture instead of body", () => {
  const { body, furniture } = lines([
    ["2", 295, 27],
    ["2 Footnote text near the bottom", 45, 40],
    ["Body line", 45, 700],
  ]);
  assert.equal(body, "Body line");
  assert.deepEqual(furniture, ["2 Footnote text near the bottom"]);
});

test("a page that consists only of edge text keeps it as the body", () => {
  const { body } = lines([["Only line", 45, 20]]);
  assert.equal(body, "Only line");
});

test("an end-of-line mark ends the line even without a height change", () => {
  const { body } = pageLines(
    [
      { str: "One", x: 45, y: 700, hasEOL: true },
      { str: "Two", x: 45, y: 700 },
    ],
    842,
  );
  assert.equal(body, "One\nTwo");
});

test("a page that ends mid-sentence continues on the next page without a blank line", () => {
  assert.equal(
    joinPages(["First part of an entry,", "second part."]),
    "First part of an entry,\nsecond part.",
  );
  assert.equal(
    joinPages(["A finished entry.", "Next entry"]),
    "A finished entry.\n\nNext entry",
  );
  assert.equal(
    joinPages(["Ends at a link https://example.org/p1", "Next entry"]),
    "Ends at a link https://example.org/p1\n\nNext entry",
  );
});

test("page furniture never continues the last line of the body", () => {
  assert.equal(
    documentText(
      ["Last entry. Lindau, Turku"],
      ["Running head", "Running head"],
    ),
    "Last entry. Lindau, Turku\n\nRunning head\nRunning head",
  );
  assert.equal(documentText(["Body only,"], []), "Body only,");
  assert.equal(documentText([], ["Head"]), "Head");
});

test("a column that follows a finished line starts a new paragraph", () => {
  const { body } = lines([
    ["Left entry ends here.", 45, 80],
    ["Right entry starts here", 320, 780],
    ["and runs on", 320, 766],
  ]);
  assert.equal(
    body,
    "Left entry ends here.\n\nRight entry starts here\nand runs on",
  );
});

// Two-column pages (#383). Runs carry a width (5 units per character, height 9):
// left column from 45 to about 290, right column from 320, gutter in between.
const wide = (str: string, x: number, y: number): PdfRun => ({
  str,
  x,
  y,
  width: str.length * 5,
  height: 9,
});
const columnPage = (rows: Array<[string, number, number]>) =>
  pageLines(
    rows.map(([s, x, y]) => wide(s, x, y)),
    842,
  ).body;

test("columns that share baselines in the stream are read left column first", () => {
  const body = columnPage([
    ["Left column opens the text", 45, 700],
    ["Right column opens here", 320, 700],
    ["and the left one runs on", 45, 686],
    ["and the right one too", 320, 686],
    ["with a third left line", 45, 672],
    ["with a third right line", 320, 672],
    ["closing the left column.", 45, 658],
    ["closing the right column.", 320, 658],
  ]);
  assert.equal(
    body,
    [
      "Left column opens the text",
      "and the left one runs on",
      "with a third left line",
      "closing the left column.",
      "",
      "Right column opens here",
      "and the right one too",
      "with a third right line",
      "closing the right column.",
    ].join("\n"),
  );
});

test("an entry that leaves the left column mid-sentence continues in the right column", () => {
  const body = columnPage([
    ["Firstname, A. (2001). A made-up", 45, 700],
    ["title. Journal, 1, 2-3.", 45, 686],
    ["", 45, 686],
    ["Secondname, B. (2002). Another", 45, 664],
    ["made-up title about tidal", 45, 650],
    ["flats in the north and", 45, 636],
    ["the south. Journal, 4, 5-6.", 320, 700],
    ["", 320, 700],
    ["Thirdname, C. (2003). A third", 320, 678],
    ["title. Journal, 7, 8-9.", 320, 664],
  ]);
  assert.equal(
    body,
    [
      "Firstname, A. (2001). A made-up",
      "title. Journal, 1, 2-3.",
      "",
      "Secondname, B. (2002). Another",
      "made-up title about tidal",
      "flats in the north and",
      "the south. Journal, 4, 5-6.",
      "",
      "Thirdname, C. (2003). A third",
      "title. Journal, 7, 8-9.",
    ].join("\n"),
  );
});

test("a full-width block above the columns is read before them", () => {
  const body = columnPage([
    ["A full-width title that runs across both of the columns below", 45, 780],
    ["Left one", 45, 700],
    ["Right one", 320, 700],
    ["Left two", 45, 686],
    ["Right two", 320, 686],
    ["Left three", 45, 672],
    ["Right three", 320, 672],
  ]);
  assert.equal(
    body,
    "A full-width title that runs across both of the columns below\n\nLeft one\nLeft two\nLeft three\nRight one\nRight two\nRight three",
  );
});

test("a heading drawn after the column text is read in its place", () => {
  const body = columnPage([
    ["Left one", 45, 700],
    ["Left two", 45, 686],
    ["Left three", 45, 672],
    ["Right one", 320, 672],
    ["Right two", 320, 658],
    ["Right three", 320, 644],
    ["References", 320, 700],
  ]);
  assert.equal(
    body,
    "Left one\nLeft two\nLeft three\nReferences\n\nRight one\nRight two\nRight three",
  );
});

test("a full-width row between two column bands is read between them", () => {
  const body = columnPage([
    ["Upper left one", 45, 760],
    ["Upper right one", 320, 760],
    ["Upper left two", 45, 746],
    ["Upper right two", 320, 746],
    ["Upper left three", 45, 732],
    ["Upper right three", 320, 732],
    ["A full-width caption between the two bands of columns", 45, 700],
    ["Lower left one", 45, 668],
    ["Lower right one", 320, 668],
    ["Lower left two", 45, 654],
    ["Lower right two", 320, 654],
    ["Lower left three", 45, 640],
    ["Lower right three", 320, 640],
  ]);
  assert.deepEqual(body.split("\n").filter(Boolean), [
    "Upper left one",
    "Upper left two",
    "Upper left three",
    "Upper right one",
    "Upper right two",
    "Upper right three",
    "A full-width caption between the two bands of columns",
    "Lower left one",
    "Lower left two",
    "Lower left three",
    "Lower right one",
    "Lower right two",
    "Lower right three",
  ]);
});

test("a superscript note mark stays on its line", () => {
  const body = columnPage([
    ["Left one runs on", 45, 700],
    ["Left two with a mark", 45, 686],
    ["1", 145, 689],
    ["Left three runs on", 45, 672],
    ["Right one", 320, 700],
    ["Right two", 320, 686],
    ["Right three", 320, 672],
  ]);
  assert.equal(
    body,
    "Left one runs on\nLeft two with a mark1\nLeft three runs on\nRight one\nRight two\nRight three",
  );
});

test("a single-column page reads the same with run widths as without", () => {
  const rows: Array<[string, number, number]> = [
    [
      "A single-column paragraph that fills the whole measure of the page",
      45,
      700,
    ],
    ["and wraps onto a second line that is", 45, 686],
    ["short.", 45, 672],
    [
      "Family, A. (2004). An invented entry with a long title that wraps",
      45,
      650,
    ],
    ["onto an indented tail line.", 63, 636],
    ["Family, B. (2005). ", 45, 614],
    ["Journal Name", 140, 614],
    [", 3, 4-5.", 200, 614],
    ["7", 295, 27],
  ];
  const plain = pageLines(
    rows.map(([s, x, y]) => run(s, x, y)),
    842,
  );
  const measured = pageLines(
    rows.map(([s, x, y]) => wide(s, x, y)),
    842,
  );
  assert.deepEqual(measured, plain);
});

test("word spaces given as separate blank runs survive on a two-column page", () => {
  const body = columnPage([
    ["Left", 45, 700],
    [" ", 65, 700],
    ["one", 70, 700],
    ["Left two", 45, 686],
    ["Left three", 45, 672],
    ["Right one", 320, 700],
    ["Right two", 320, 686],
    ["Right three", 320, 672],
  ]);
  assert.equal(
    body,
    "Left one\nLeft two\nLeft three\nRight one\nRight two\nRight three",
  );
});

test("a footnote at the foot of a column is furniture, not part of the column", () => {
  const small = (str: string, x: number, y: number): PdfRun => ({
    ...wide(str, x, y),
    width: str.length * 4,
    height: 7,
  });
  const page = pageLines(
    [
      wide("Firstname, A. (2001). A made-up", 45, 700),
      wide("title. Journal, 1, 2-3.", 45, 686),
      wide("Secondname, B. (2002). Another", 45, 664),
      wide("made-up title about tidal", 45, 650),
      small("¹ Field notes were kept with the", 45, 620),
      small("station records.", 45, 611),
      wide("flats. Journal, 4, 5-6.", 320, 700),
      wide("Thirdname, C. (2003). A third", 320, 678),
      wide("title. Journal, 7, 8-9.", 320, 664),
    ],
    842,
  );
  assert.equal(
    page.body,
    [
      "Firstname, A. (2001). A made-up",
      "title. Journal, 1, 2-3.",
      "",
      "Secondname, B. (2002). Another",
      "made-up title about tidal",
      "flats. Journal, 4, 5-6.",
      "",
      "Thirdname, C. (2003). A third",
      "title. Journal, 7, 8-9.",
    ].join("\n"),
  );
  assert.deepEqual(page.furniture, [
    "¹ Field notes were kept with the",
    "station records.",
  ]);
});

test("a column footnote leaves even when its first line sits level with the other column and a page number follows it", () => {
  const small = (str: string, x: number, y: number): PdfRun => ({
    ...wide(str, x, y),
    width: str.length * 4,
    height: 7,
  });
  const page = pageLines(
    [
      wide("Firstname, A. (2001). A made-up", 45, 700),
      wide("title. Journal, 1, 2-3.", 45, 686),
      wide("Secondname, B. (2002). Another", 45, 664),
      wide("made-up title about tidal", 45, 650),
      small("¹ Field notes were kept with the", 45, 621),
      small("station records.", 45, 612),
      wide("flats. Journal, 4, 5-6.", 320, 700),
      wide("Thirdname, C. (2003). A third", 320, 678),
      wide("title about the long tidal", 320, 664),
      wide("flats of the coast and their", 320, 650),
      wide("records. Journal, 7, 8-9.", 320, 636),
      wide("Fourthname, D. (2004). Notes.", 320, 620),
      wide("7", 150, 27),
    ],
    842,
  );
  assert.deepEqual(page.furniture, [
    "¹ Field notes were kept with the",
    "station records.",
  ]);
  assert.match(page.body, /tidal\nflats\. Journal, 4, 5-6\./u);
  assert.doesNotMatch(page.body, /Field notes/u);
});

test("small print without a note mark stays in its column", () => {
  const small = (str: string, x: number, y: number): PdfRun => ({
    ...wide(str, x, y),
    width: str.length * 4,
    height: 7,
  });
  const body = columnPage([
    ["Left one", 45, 700],
    ["Left two", 45, 686],
    ["Left three", 45, 672],
    ["Right one", 320, 700],
    ["Right two", 320, 686],
    ["Right three", 320, 672],
  ]);
  const withCaption = pageLines(
    [
      ...[
        ["Left one", 45, 700],
        ["Left two", 45, 686],
        ["Left three", 45, 672],
        ["Right one", 320, 700],
        ["Right two", 320, 686],
        ["Right three", 320, 672],
      ].map(([s, x, y]) => wide(s as string, x as number, y as number)),
      small("A small caption", 45, 660),
    ],
    842,
  ).body;
  assert.equal(
    body,
    "Left one\nLeft two\nLeft three\nRight one\nRight two\nRight three",
  );
  assert.equal(
    withCaption,
    "Left one\nLeft two\nLeft three\nA small caption\nRight one\nRight two\nRight three",
  );
});

test("several footnotes at the foot of a column leave it together", () => {
  const small = (str: string, x: number, y: number): PdfRun => ({
    ...wide(str, x, y),
    width: str.length * 4,
    height: 7,
  });
  const page = pageLines(
    [
      wide("Left one", 45, 700),
      wide("Left two", 45, 686),
      wide("Left three", 45, 672),
      small("¹ A first note", 45, 640),
      small("on two lines.", 45, 631),
      small("² A second note.", 45, 622),
      wide("Right one", 320, 700),
      wide("Right two", 320, 686),
      wide("Right three", 320, 672),
    ],
    842,
  );
  assert.equal(
    page.body,
    "Left one\nLeft two\nLeft three\nRight one\nRight two\nRight three",
  );
  assert.deepEqual(page.furniture, [
    "¹ A first note",
    "on two lines.",
    "² A second note.",
  ]);
});

test("a numbered list in small type at the foot of a column stays in place", () => {
  const small = (str: string, x: number, y: number): PdfRun => ({
    ...wide(str, x, y),
    width: str.length * 4,
    height: 7,
  });
  const page = pageLines(
    [
      wide("Left one runs on to the gutter", 45, 700),
      wide("Left two runs on to the gutter", 45, 686),
      wide("Left three runs to the gutter", 45, 672),
      wide("Left four runs on to the gutter", 45, 658),
      small("1 Firstname A. A title. 2001.", 45, 640),
      small("2 Secondname B. A title. 2002.", 45, 631),
      wide("Right one", 320, 700),
      wide("Right two", 320, 686),
      wide("Right three", 320, 672),
    ],
    842,
  );
  assert.notEqual(page.gutter, undefined);
  assert.deepEqual(page.furniture, []);
  assert.match(
    page.body,
    /Left four runs on to the gutter\n1 Firstname A\. A title\. 2001\.\n2 Secondname/,
  );
});

test("a column whose baselines sit a little off the other column's keeps its own line steps", () => {
  const body = columnPage([
    ["A long left line that nearly fills it", 45, 700],
    ["A long left line that ends a paragraph", 45, 686],
    ["A long left line after a paragraph gap", 45, 666],
    ["A long left line that closes the column", 45, 652],
    ["Right one", 320, 697.5],
    ["Right two", 320, 683.5],
    ["Right three", 320, 669.5],
    ["Right four", 320, 655.5],
  ]);
  assert.equal(
    body,
    [
      "A long left line that nearly fills it",
      "A long left line that ends a paragraph",
      "",
      "A long left line after a paragraph gap",
      "A long left line that closes the column",
      "Right one",
      "Right two",
      "Right three",
      "Right four",
    ].join("\n"),
  );
});

test("a column that ends on an initial or a dash goes on in the next column", () => {
  const body = (last: string) => {
    const page = pageLines(
      [
        wide("Left one runs on to the gutter", 45, 700),
        wide("Left two runs on to the gutter", 45, 686),
        wide(last, 45, 672),
        wide("Right one", 320, 700),
        wide("Right two", 320, 686),
        wide("Right three", 320, 672),
      ],
      842,
    );
    assert.notEqual(page.gutter, undefined);
    return page.body;
  };
  const left = "Left one runs on to the gutter\nLeft two runs on to the gutter";
  assert.equal(
    body("Firstname, A. and Second, P."),
    `${left}\nFirstname, A. and Second, P.\nRight one\nRight two\nRight three`,
  );
  assert.equal(
    body("A title on lamp glass –"),
    `${left}\nA title on lamp glass –\nRight one\nRight two\nRight three`,
  );
  assert.equal(
    body("A finished sentence."),
    `${left}\nA finished sentence.\n\nRight one\nRight two\nRight three`,
  );
});

test("a page whose right column holds only a line or two keeps the gutter of the page before", () => {
  const full = pageLines(
    [
      wide("Left one", 45, 700),
      wide("Right one", 320, 700),
      wide("Left two", 45, 686),
      wide("Right two", 320, 686),
      wide("Left three", 45, 672),
      wide("Right three", 320, 672),
    ],
    842,
  );
  assert.notEqual(full.gutter, undefined);
  const last = [
    wide("https://example.org/entry", 45, 700),
    wide("tail of the left column. Journal", 320, 700),
    wide("Left two", 45, 686),
    wide("2001;4:5-6.", 320, 686),
    wide("Left three", 45, 672),
    wide("Left four", 45, 658),
  ];
  assert.equal(
    pageLines(last, 842, 0, full.gutter).body,
    "https://example.org/entry\nLeft two\nLeft three\nLeft four\ntail of the left column. Journal\n2001;4:5-6.",
  );
  // Without a page before it, such a page is not taken for two columns.
  assert.equal(pageLines(last, 842).gutter, undefined);
});

test("the gutter of the page before is not forced on a page set in one column", () => {
  const one = pageLines(
    [
      wide(
        "A single-column line that runs right across the page width",
        45,
        700,
      ),
      wide(
        "and another one that crosses the middle of the page as well",
        45,
        686,
      ),
      wide("and a third.", 45, 672),
    ],
    842,
    0,
    300,
  );
  assert.equal(one.gutter, undefined);
  assert.equal(
    one.body,
    "A single-column line that runs right across the page width\nand another one that crosses the middle of the page as well\nand a third.",
  );
});

// Review findings on #411. Each fixture is invented text and geometry.
const plainOrder = (runs: PdfRun[]) =>
  pageLines(
    runs.map(({ str, x, y, hasEOL }) => ({ str, x, y, hasEOL })),
    842,
  ).body;

test("a page set in three columns falls back to stream order", () => {
  // Three columns of 30 characters (150 units) with 30-unit gutters, drawn
  // column by column as a typesetter would.
  const runs: PdfRun[] = [];
  for (const [column, x] of [45, 225, 405].entries())
    for (let line = 0; line < 4; line++)
      runs.push(
        wide(
          `c${column + 1} line ${line} running text fills`,
          x,
          700 - line * 14,
        ),
      );
  const page = pageLines(runs, 842);
  assert.equal(page.gutter, undefined);
  assert.equal(page.body, plainOrder(runs));
  assert.doesNotMatch(page.body, /fillsc\d/u);
});

test("a table set under single-column prose keeps its rows whole", () => {
  const prose = [
    "Single-column running text that fills the whole measure of the page wid",
    "and goes on for a few more lines of an invented paragraph about a coast",
    "before it introduces a small table of the instruments that were used at",
    "the invented station, which follows directly under the paragraph here.",
  ];
  const runs: PdfRun[] = [
    ...prose.map((text, index) => wide(text, 45, 700 - index * 14)),
    ...[
      ["Year ", "2001"],
      ["Instrument ", "A tide gauge on the pier"],
      ["Site ", "North harbour"],
      ["Method ", "Daily reading at noon"],
    ].flatMap(([term, value], index) => [
      wide(term!, 45, 630 - index * 14),
      wide(value!, 300, 630 - index * 14),
    ]),
  ];
  const page = pageLines(runs, 842);
  assert.equal(page.gutter, undefined);
  assert.equal(page.body, plainOrder(runs));
  assert.match(page.body, /\nInstrument A tide gauge on the pier\n/u);
});

test("a table in the right column beside prose in the left one is read column by column, rows whole", () => {
  const prose = [
    "Left column prose that runs out to the gutter at",
    "the end of nearly every one of its lines, as any",
    "running text set to a narrow measure does in an",
    "invented two-column paper about a tidal station.",
  ];
  const table = [
    ["Year ", "2001"],
    ["Instrument ", "A tide gauge on the pier"],
    ["Site ", "North harbour wall"],
    ["Method ", "Daily reading at noon"],
  ];
  // Drawn row by row, so stream order would interleave prose and table.
  const runs = prose.flatMap((text, index) => [
    wide(text, 45, 700 - index * 14),
    wide(table[index]![0]!, 320, 700 - index * 14),
    // The table's own whitespace column is wider than the gutter.
    wide(table[index]![1]!, 420, 700 - index * 14),
  ]);
  const page = pageLines(runs, 842);
  assert.equal(
    page.body,
    [
      ...prose,
      "",
      "Year 2001",
      "Instrument A tide gauge on the pier",
      "Site North harbour wall",
      "Method Daily reading at noon",
    ].join("\n"),
  );
});

test("rotated margin text is never read between the columns", () => {
  const stamp: PdfRun = {
    ...wide("arXiv:0000.00000v1 [invented] 1 Jan 2001", 20, 300),
    rotated: true,
  };
  const page = pageLines(
    [
      stamp,
      wide("Firstname, A. (2001). A made-up", 45, 700),
      wide("title. Journal, 1, 2-3.", 45, 686),
      wide("Secondname, B. (2002). Another", 45, 664),
      wide("made-up title about tidal", 45, 650),
      wide("flats in the north and", 45, 636),
      wide("the south. Journal, 4, 5-6.", 320, 700),
      wide("Thirdname, C. (2003). A third", 320, 678),
      wide("title. Journal, 7, 8-9.", 320, 664),
    ],
    842,
  );
  assert.match(page.body, /flats in the north and\nthe south\. Journal/u);
  assert.doesNotMatch(page.body, /arXiv/u);
  assert.deepEqual(page.furniture, [
    "arXiv:0000.00000v1 [invented] 1 Jan 2001",
  ]);
});

test("a page set entirely in rotated text keeps its text in stream order", () => {
  // A landscape page: every run is rotated, and the page before had a gutter.
  const runs = [
    wide("Firstname, A. (2001). A made-up title.", 45, 700),
    wide("Secondname, B. (2002). Another title.", 45, 686),
    wide("Thirdname, C. (2003). A third title.", 320, 700),
  ].map((run): PdfRun => ({ ...run, rotated: true }));
  const page = pageLines(runs, 842, 0, 300);
  assert.equal(page.gutter, undefined);
  assert.equal(page.body, plainOrder(runs));
});

test("a two-column page of right-to-left text keeps stream order", () => {
  const runs = [
    wide("שורה ראשונה בטור הימני של הדף", 320, 700),
    wide("שורה שנייה בטור הימני של הדף", 320, 686),
    wide("שורה שלישית בטור הימני של הדף", 320, 672),
    wide("שורה ראשונה בטור השמאלי של הדף", 45, 700),
    wide("שורה שנייה בטור השמאלי של הדף", 45, 686),
    wide("שורה שלישית בטור השמאלי של הדף", 45, 672),
  ];
  const page = pageLines(runs, 842);
  assert.equal(page.gutter, undefined);
  assert.equal(page.body, plainOrder(runs));
});

test("a large heading does not swallow the body line under it", () => {
  const heading: PdfRun = {
    str: "Invented Title",
    x: 45,
    y: 714,
    width: 14 * 20,
    height: 36,
  };
  const body = pageLines(
    [
      heading,
      wide("Left one", 45, 700),
      wide("Right one", 320, 700),
      wide("Left two", 45, 686),
      wide("Right two", 320, 686),
      wide("Left three", 45, 672),
      wide("Right three", 320, 672),
    ],
    842,
  ).body;
  assert.deepEqual(body.split("\n").filter(Boolean), [
    "Invented Title",
    "Left one",
    "Left two",
    "Left three",
    "Right one",
    "Right two",
    "Right three",
  ]);
});

test("a small raised note mark stays on its line", () => {
  const line = (str: string, x: number, y: number): PdfRun => ({
    ...wide(str, x, y),
    height: 10,
  });
  const body = pageLines(
    [
      line("Left one runs on", 45, 700),
      line("Left two with a mark", 45, 686),
      { str: "2", x: 145, y: 689.5, width: 3, height: 6 },
      line("Left three runs on", 45, 672),
      line("Right one", 320, 700),
      line("Right two", 320, 686),
      line("Right three", 320, 672),
    ],
    842,
  ).body;
  assert.equal(
    body,
    "Left one runs on\nLeft two with a mark2\nLeft three runs on\nRight one\nRight two\nRight three",
  );
});

test("only an author initial after a comma leaves a line open", () => {
  assert.equal(
    joinPages(["Firstname, A. and Second, P.", "Next part"]),
    "Firstname, A. and Second, P.\nNext part",
  );
  assert.equal(
    joinPages(["Firstname, A. B.", "Next part"]),
    "Firstname, A. B.\nNext part",
  );
  for (const closed of [
    "Printed in Washington, D.C.",
    "Funded in the U.S.",
    "See Appendix A.",
    "Low in Vitamin D.",
  ])
    assert.equal(joinPages([closed, "Next entry"]), `${closed}\n\nNext entry`);
});

test("a small-type list whose entries open with an asterisk stays in its column", () => {
  const small = (str: string, x: number, y: number): PdfRun => ({
    ...wide(str, x, y),
    width: str.length * 4,
    height: 7,
  });
  const page = pageLines(
    [
      wide("Left one runs on to the gutter", 45, 700),
      wide("Left two runs on to the gutter", 45, 686),
      wide("Left three runs on to the gut", 45, 672),
      small("*Adams, A. (2001). An invented study.", 45, 650),
      small("*Baker, B. (2002). A second invented one.", 45, 641),
      small("*Clark, C. (2003). A third.", 45, 632),
      wide("Right one", 320, 700),
      wide("Right two", 320, 686),
      wide("Right three", 320, 672),
    ],
    842,
  );
  assert.deepEqual(page.furniture, []);
  assert.match(page.body, /\*Adams.*\n\*Baker.*\n\*Clark/u);
});

test("a single symbol-marked note at the foot of a column is still furniture", () => {
  const small = (str: string, x: number, y: number): PdfRun => ({
    ...wide(str, x, y),
    width: str.length * 4,
    height: 7,
  });
  const page = pageLines(
    [
      wide("Left one runs on to the gutter", 45, 700),
      wide("Left two runs on to the gutter", 45, 686),
      wide("Left three runs on to the gut", 45, 672),
      small("* Corresponding author, invented.", 45, 641),
      wide("Right one", 320, 700),
      wide("Right two", 320, 686),
      wide("Right three", 320, 672),
    ],
    842,
  );
  assert.deepEqual(page.furniture, ["* Corresponding author, invented."]);
  assert.doesNotMatch(page.body, /Corresponding/u);
});

test("a two-column bibliography whose entries end in short tails keeps its gutter", () => {
  // Each entry: one line set to the full measure, then two short tails (a
  // year and a DOI pushed onto lines of their own). Only a third of the lines
  // run out to the gutter. Drawn row by row, so stream order would interleave.
  const entry = (name: string) => [
    `${name}, A. (2001). An invented study on the`.slice(0, 40),
    "tides.",
    "doi:1.",
  ];
  const left = [
    "Adams",
    "Baker",
    "Clark",
    "Dixon",
    "Evans",
    "Fox",
    "Grant",
    "Hayes",
  ].flatMap(entry);
  const right = [
    "Irwin",
    "Jones",
    "Klein",
    "Lewis",
    "Moore",
    "Nash",
    "Owens",
    "Price",
  ].flatMap(entry);
  const runs = left.flatMap((text, index) => [
    wide(text, 45, 780 - index * 14),
    wide(right[index]!, 320, 780 - index * 14),
  ]);
  const page = pageLines(runs, 842);
  assert.notEqual(page.gutter, undefined);
  assert.equal(
    page.body.split("\n").filter(Boolean).join("\n"),
    [...left, ...right].join("\n"),
  );
});

test("a table whose left cells reach the gutter in only two of six rows keeps its rows whole", () => {
  const runs = [
    ["Year ", "2001"],
    ["Instrument ", "A tide gauge on the pier"],
    ["Site ", "North harbour wall"],
    ["Keeper ", "An invented keeper"],
    ["Method ", "Daily reading at noon"],
    ["Interval ", "Twelve hours"],
  ].flatMap(([term, value], index) => [
    wide(term!, 45, 700 - index * 14),
    wide(value!, 300, 700 - index * 14),
  ]);
  const page = pageLines(runs, 842);
  assert.equal(page.gutter, undefined);
  assert.match(page.body, /\nInstrument A tide gauge on the pier\n/u);
});

test("a run is rotated only when its baseline leans more than a few degrees", () => {
  const turn = (degrees: number, scale = 10) => {
    const angle = (degrees * Math.PI) / 180;
    return [scale * Math.cos(angle), scale * Math.sin(angle)];
  };
  assert.equal(rotated(turn(0)), false);
  assert.equal(rotated(turn(0.2)), false);
  assert.equal(rotated(turn(-1.5)), false);
  assert.equal(rotated(turn(45)), true);
  assert.equal(rotated(turn(90)), true);
  assert.equal(rotated(turn(180)), true);
  assert.equal(rotated([0, 0]), true);
  assert.equal(rotated([-10, 0]), true);
});

test("a three-line left column with a ragged edge keeps its gutter", () => {
  const left = [
    "Lastname, A. (2001). A made-up one",
    "title. J.",
    "Othername, B. (2002). Two",
  ];
  const right = ["Right one", "Right two", "Right three"];
  const runs = left.flatMap((text, index) => [
    wide(text, 45, 700 - index * 14),
    wide(right[index]!, 330, 700 - index * 14),
  ]);
  const page = pageLines(runs, 842);
  assert.notEqual(page.gutter, undefined);
  assert.equal(
    page.body.split("\n").filter(Boolean).join("\n"),
    [...left, ...right].join("\n"),
  );
});

// #410: invented single-column pages whose foot carries a note.
const note = (str: string, x: number, y: number): PdfRun => ({
  ...wide(str, x, y),
  width: str.length * 4,
  height: 7,
});

test("a footnote at the foot of a single-column page is furniture, so the entry it interrupts continues on the next page", () => {
  const first = pageLines(
    [
      wide("Firstname, A. (2001). A made-up title.", 45, 714),
      wide("Journal, 1, 2-3.", 45, 700),
      wide("Secondname, B.; Thirdname, C.; Fourthname, D.;", 45, 678),
      note("¹ Field notes were kept with the station records.", 45, 120),
      wide("7", 295, 27),
    ],
    842,
  );
  assert.equal(
    first.body,
    "Firstname, A. (2001). A made-up title.\nJournal, 1, 2-3.\n\nSecondname, B.; Thirdname, C.; Fourthname, D.;",
  );
  assert.deepEqual(first.furniture, [
    "¹ Field notes were kept with the station records.",
  ]);
  assert.equal(
    joinPages([first.body, "Fifthname, E. A made-up title. Journal, 4, 5-6."]),
    "Firstname, A. (2001). A made-up title.\nJournal, 1, 2-3.\n\nSecondname, B.; Thirdname, C.; Fourthname, D.;\nFifthname, E. A made-up title. Journal, 4, 5-6.",
  );
});

test("a note set in body type at the foot of a single-column page is furniture when a small raised mark calls its number", () => {
  const page = pageLines(
    [
      wide("Station visits followed the protocol.", 45, 760),
      { ...wide("1", 230, 764), width: 3, height: 5 },
      wide("References", 45, 736),
      wide("Firstname, A. (2001). A made-up title.", 45, 714),
      wide("Journal, 1, 2-3.", 45, 700),
      wide("Secondname, B. (2002). Another title.", 45, 678),
      wide("Journal, 4, 5-6.", 45, 664),
      wide("1 Field notes were kept with the station records.", 45, 120),
    ],
    842,
  );
  assert.deepEqual(page.furniture, [
    "1 Field notes were kept with the station records.",
  ]);
  assert.ok(
    page.body.endsWith(
      "Secondname, B. (2002). Another title.\nJournal, 4, 5-6.",
    ),
  );
});

test("a numbered entry at the foot of a single-column page stays when nothing calls its number", () => {
  const page = pageLines(
    [
      wide("Station visits followed the protocol.", 45, 760),
      wide("Some prose that fills a second line.", 45, 746),
      wide("Some prose that fills a third line.", 45, 732),
      wide("References", 45, 160),
      wide(
        "1 Firstname, A. (2001). A made-up title. Journal, 1, 2-3.",
        45,
        120,
      ),
    ],
    842,
  );
  assert.deepEqual(page.furniture, []);
  assert.ok(
    page.body.endsWith(
      "1 Firstname, A. (2001). A made-up title. Journal, 1, 2-3.",
    ),
  );
});

test("a link cut at the right edge of its column runs on into the fragment under it", () => {
  const page = pageLines(
    [
      wide("Family, A. (2008). A made-up title in a notebook.", 45, 700),
      wide("Notebook. https://notebook.example.com/abc/entry7", 45, 686),
      wide("6", 45, 672),
      wide("Next, B. (2009). Another made-up title in a book.", 45, 650),
    ],
    842,
  );
  assert.equal(
    page.body,
    "Family, A. (2008). A made-up title in a notebook.\nNotebook. https://notebook.example.com/abc/entry76\n\nNext, B. (2009). Another made-up title in a book.",
  );
});

test("a short link line keeps the line under it apart, since that line would have fit", () => {
  const page = pageLines(
    [
      wide("Family, A. (2008). A made-up title in a notebook.", 45, 700),
      wide("Notebook. https://notebook.example.com/a", 45, 686),
      wide("2009", 45, 672),
      wide("Next, B. (2009). Another made-up title in a book.", 45, 650),
    ],
    842,
  );
  assert.ok(page.body.includes("https://notebook.example.com/a\n2009"));
});

test("a numbered list under its heading stays in the body although the prose calls its numbers by small marks", () => {
  const sup = (str: string, x: number, y: number): PdfRun => ({
    ...wide(str, x, y),
    width: 3,
    height: 5,
  });
  const page = pageLines(
    [
      wide("Station visits followed the protocol.", 45, 760),
      sup("1", 230, 764),
      wide("Gaps were checked before any comparison.", 45, 746),
      sup("2", 250, 750),
      wide("References", 45, 700),
      wide("1 Firstname A. A made-up title. Journal. 2001;1:2-3.", 45, 660),
      wide("2 Secondname B. Another title. Journal. 2002;4:5-6.", 45, 646),
    ],
    842,
  );
  assert.deepEqual(page.furniture, []);
  assert.ok(
    page.body.endsWith("2 Secondname B. Another title. Journal. 2002;4:5-6."),
  );
});

test("the last entry of a numbered list stays after a wide gap when the entry above it carries the number before", () => {
  const page = pageLines(
    [
      wide("Station visits followed the protocol.", 45, 760),
      { ...wide("2", 230, 764), width: 3, height: 5 },
      wide("Gaps were checked before any comparison.", 45, 746),
      wide("Where stations disagreed, the longer record was kept.", 45, 732),
      wide("References", 45, 700),
      wide("1 Firstname A. A made-up title. Journal. 2001;1:2-3.", 45, 686),
      wide("2 Secondname B. Another title. Journal. 2002;4:5-6.", 45, 630),
    ],
    842,
  );
  assert.deepEqual(page.furniture, []);
  assert.ok(
    page.body.endsWith("2 Secondname B. Another title. Journal. 2002;4:5-6."),
  );
});

test("a list label under a link that ends at the column edge opens the next entry", () => {
  const page = pageLines(
    [
      wide("1. Family, A. (2008). A made-up title.", 45, 700),
      wide("Notebook. https://notebook.example.com/abc/entry7", 45, 686),
      wide("2. Next, B. (2009). Another made-up title.", 45, 672),
    ],
    842,
  );
  assert.ok(page.body.includes("abc/entry7\n2. Next, B."));
});

test("a surname with a lowercase particle under a link that ends at the column edge opens the next entry", () => {
  const page = pageLines(
    [
      wide("Family, A. (2008). A made-up title.", 45, 700),
      wide("Notebook. https://notebook.example.com/abc/entry7", 45, 686),
      wide("van den Next, B. (2009). Another made-up title.", 45, 672),
    ],
    842,
  );
  assert.ok(page.body.includes("abc/entry7\nvan den Next, B."));
});

test("references set in small type at the foot of a single-column page stay in the body", () => {
  const page = pageLines(
    [
      wide("Station visits followed the protocol.", 45, 760),
      wide("Gaps were checked before any comparison.", 45, 746),
      wide("References", 45, 720),
      note("Firstname, A. (2001). A made-up title. Journal, 1, 2-3.", 45, 700),
      note("Secondname, B. (2002). Another title. Journal, 4, 5-6.", 45, 690),
    ],
    842,
  );
  assert.deepEqual(page.furniture, []);
  assert.ok(
    page.body.endsWith(
      "Secondname, B. (2002). Another title. Journal, 4, 5-6.",
    ),
  );
});

// SPDX-License-Identifier: AGPL-3.0-or-later
// Synthetic text only (#383): invented authors and titles, no corpus content.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  bibliographyRulesVersion,
  createParser,
  detectBibliography,
  structureSelection,
} from "../src/index.ts";

const parser = createParser();
const emitted = (text: string, list = false) => {
  const selection = detectBibliography(text, { list });
  return structureSelection(
    parser,
    text,
    selection.regions,
    1000,
  ).references.map((reference) =>
    reference.originalText.replace(/\s+/gu, " ").trim(),
  );
};
const regionText = (text: string, list = false) =>
  detectBibliography(text, { list }).regions.map((r) =>
    text.slice(r.start, r.end),
  );

test("rules version is bibliography-rules/3", () => {
  assert.equal(bibliographyRulesVersion, "bibliography-rules/3");
  assert.equal(detectBibliography("x").version, "bibliography-rules/3");
});

test("author-year entries without punctuation after the initials start an entry", () => {
  const text = [
    "Intro prose.",
    "References",
    "Marlowe QT (2019) Weather stations on the plateau. J Test Res 12(3):45-60. https://doi.org/10.1000/abc.1",
    "van Eyck RS, Oduya LM (2020) Another invented title about nothing. Ann Test 4(1):1-9.",
  ].join("\n");
  assert.equal(regionText(text).length, 1);
  assert.equal(emitted(text).length, 2);
});

test("an author list that is not punctuated after initials is accepted", () => {
  const text = [
    "Bibliography",
    "Marlowe QT, Oduya LM, Falk NR. Invented title one. J Test Res. 2019;12(3):45-60. doi:10.1000/abc.2",
    "Falk NR, Marlowe QT. Invented title two. Ann Test. 2020;4(1):1-9. doi:10.1000/abc.3",
  ].join("\n");
  assert.equal(emitted(text).length, 2);
});

test("a run continues past an entry whose author form is not recognised", () => {
  // Corporate and all-caps authors are entries too; they must not end the run.
  const text = [
    "References",
    "Marlowe, Q. (2019) First invented title. Testville: Press of Nowhere.",
    "ACME TESTING INSTITUTE, 2015. Second invented title. Testville: Press of Nowhere.",
    "Falk, N. (2021) Third invented title. Testville: Press of Nowhere.",
  ].join("\n");
  assert.equal(emitted(text).length, 3);
  assert.equal(regionText(text).length, 1);
});

test("flush wrapped lines continue the entry they belong to", () => {
  const text = [
    "References",
    "",
    "Marlowe QT, Oduya LM. Invented title that wraps across several physical lines in",
    "the printed page and keeps going. J Test Res. 2019;12(3):45-60.",
    "",
    "Falk NR. A second title that also wraps over two lines of the page and",
    "ends here. Ann Test. 2020;4(1):1-9.",
  ].join("\n");
  assert.equal(emitted(text).length, 2);
  assert.equal(regionText(text).length, 1);
});

test("wrapped lines keep the entry whole when they start with a capital letter", () => {
  const text = [
    "References",
    "Marlowe, Q., & Oduya, L. (2019). Invented title about the surveys of tidal flats in the",
    "Testland estuary. Journal of Imaginary Research, 12(3), 45-60.",
    "Falk, N. (2020). Second title. Ann Test, 4(1), 1-9.",
  ].join("\n");
  assert.equal(emitted(text).length, 2);
});

test("the region ends before prose that carries no bibliographic signal", () => {
  const text = [
    "References",
    "",
    "Marlowe QT. Invented title. J Test Res. 2019;12(3):45-60.",
    "",
    "Falk NR. Another title. Ann Test. 2020;4(1):1-9.",
    "",
    "This closing paragraph is ordinary prose and must not be treated as an entry.",
  ].join("\n");
  assert.equal(emitted(text).length, 2);
  assert.ok(!regionText(text).join("\n").includes("closing paragraph"));
});

test("a section heading still ends the region", () => {
  const text = [
    "Literatur",
    "Marlowe, Q.: Erfundener Titel. Testhausen: Nirgendwo-Verlag, 2019.",
    "Falk, N.: Zweiter Titel. Testhausen: Nirgendwo-Verlag, 2020.",
    "Anhang",
    "Marlowe, Q.: Not part of the list. Testhausen: Nirgendwo-Verlag, 2021.",
  ].join("\n");
  assert.equal(emitted(text).length, 2);
});

test("a hanging indent still continues an entry", () => {
  const text = [
    "References",
    "Marlowe, Q. (2019). Invented title.",
    "    Journal of Imaginary Research, 12(3), 45-60.",
    "Falk, N. (2020). Second title. Ann Test, 4(1), 1-9.",
  ].join("\n");
  assert.equal(emitted(text).length, 2);
});

test("prose directly after the heading does not open a region", () => {
  const text = [
    "References",
    "This section simply explains how the list below was assembled and nothing more.",
    "It has no entries at all.",
  ].join("\n");
  assert.equal(detectBibliography(text).regions.length, 0);
});

test("a document that is only entries is accepted as a list, including unrecognised author forms", () => {
  const text = [
    "Marlowe, Q. (2019) First invented title. Testville: Press of Nowhere.",
    "ACME TESTING INSTITUTE, 2015. Second invented title. Testville: Press of Nowhere.",
    "Falk NR (2021) Third invented title. Ann Test 4(1):1-9.",
  ].join("\n");
  assert.equal(emitted(text, true).length, 3);
});

test("a wrapped title line that begins like a section word does not end the run", () => {
  const text = [
    "References",
    "",
    "1. Quillfeather, A. and Brandt, C. (2006)",
    "Notes on invented lighthouse keeping in",
    "the northern isles. Available at:",
    "https://example.org/page1",
    "",
    "2. Marrow, B. (2010) Another invented title. J Test 3(2):1-9.",
  ].join("\n");
  assert.equal(regionText(text).length, 1);
  assert.equal(emitted(text).length, 2);
});

test("a short section heading directly after the entries still ends the run", () => {
  const text = [
    "References",
    "Marlowe, Q. (2019) Weather stations. J Test 12(3):45-60.",
    "Notes",
    "Prose that follows the notes heading.",
  ].join("\n");
  assert.equal(regionText(text)[0]?.includes("Prose"), false);
});

test("a flush publisher line after a finished sentence stays with its entry", () => {
  const text = [
    "References",
    "",
    "1. Ibsen, Quentin. 2004. Measuring invented drift in the tidal flats:",
    "results of a long observation programme and their limits.",
    "Leipzig: Harbourline Press.",
    "",
    "2. Marrow, B. (2010) Another invented title. J Test 3(2):1-9.",
  ].join("\n");
  assert.equal(regionText(text)[0]?.includes("Marrow"), true);
  assert.equal(emitted(text).length, 2);
});

test("a wrapped line that looks like an author form does not hide the evidence of its entry", () => {
  const text = [
    "References",
    "",
    "Marlowe, Q. (2019). Invented first title. Testville: Press of Nowhere.",
    "https://example.org/page1",
    "",
    'Open Invented Consortium. "Lamp',
    'chemistry of invented glass: a comparison in the isles." Journal of Applied',
    "Signal Studies, vol. 22, no. 1, 2008, pp.",
    "30-55.",
    "",
    "Falk, N. (2021) Third invented title. Testville: Press of Nowhere.",
  ].join("\n");
  assert.equal(emitted(text).length, 3);
});

test("a title on the line after an entry that so far has only its year stays with that entry", () => {
  const text = [
    "References",
    "",
    "[1] Thornbury, W.D. and Lindqvist, T. (2024)",
    "Invented title about lighthouse keeping.",
    "Bergen: Harbourline Press.",
    "",
    "[2] Marrow, B. (2010) Another invented title. J Test 3(2):1-9.",
  ].join("\n");
  assert.equal(emitted(text).length, 2);
  assert.equal(regionText(text)[0]?.includes("Marrow"), true);
});

test("a wrapped tail that begins with a year and a section word is not a heading", () => {
  const text = [
    "References",
    "",
    "KÖSTLIN, Hannes S. und ALDERMANN, Elsa,",
    "2009. Anmerkungen zu invented lighthouses in",
    "northern isles. Cork: Harbourline Press.",
    "",
    "Marrow, B. (2010) Another invented title. J Test 3(2):1-9.",
  ].join("\n");
  assert.equal(regionText(text)[0]?.includes("Marrow"), true);
});

test("a title line closed by a comma inside the quotation marks is unfinished", () => {
  const text = [
    "References",
    "",
    "Marlowe, Q. (2019). Invented first title. Testville: Press of Nowhere.",
    "https://example.org/page1",
    "",
    'Council of Invented Archivists, "Measuring tariff design in the district,"',
    "Trans Rural Technol, vol. 3, no. 2, pp. 293-312, 2011.",
    "",
    "Falk, N. (2021) Third invented title. Testville: Press of Nowhere.",
  ].join("\n");
  assert.equal(emitted(text).length, 3);
});

test("a flush place, publisher and page range line stays with its entry", () => {
  const text = [
    "References",
    "",
    "[1] Sandvik, V. (2002) Invented title. In: Sandvik V (ed.): A study of light.",
    "Bergen: Orchard Lane Publishing, pp. 356–365.",
    "",
    "[2] Marrow, B. (2010) Another invented title. J Test 3(2):1-9.",
  ].join("\n");
  assert.equal(emitted(text).length, 2);
});

test("a section word after a line that stops mid-sentence is a wrapped tail", () => {
  const text = [
    "References",
    "",
    "Köstlin, Hannes S. und Aldermann, Elsa,",
    "Notes",
    "Invented title. Cork: Harbourline Press, 2009.",
    "",
    "Marrow, B. (2010) Another invented title. J Test 3(2):1-9.",
  ].join("\n");
  assert.equal(regionText(text)[0]?.includes("Marrow"), true);
});

test("an initial P. is not a page marker: the title after an author-year head stays", () => {
  const text = [
    "References",
    "",
    "Marlowe, Q., Oduya, R. P., & Falk, N. (2003).",
    "Invented title about tidal flats.",
    "In P. A. Thornbury, Q. Marrow (eds.), An invented",
    "book about harbours (pp.",
    "12–30). Harbourline Press.",
    "",
    "Falk, N. (2021) Third invented title. Testville: Press of Nowhere.",
  ].join("\n");
  assert.equal(emitted(text).length, 2);
  assert.equal(regionText(text)[0]?.includes("Falk, N. (2021)"), true);
});

test("an indented tail shaped like an author form does not hide the year of its entry", () => {
  const text = [
    "References",
    "",
    "Marlowe, Q. (2019). Invented first title. Testville: Press of Nowhere.",
    "",
    'Open Invented Consortium. "An invented',
    "  title on lamp glass – instruments, archives",
    '  and open questions."',
    "  Annual of Invented Studies, vol. 4, no. 1, 2006,",
    "  pp. 10-19.",
    "",
    "Falk, N. (2021) Third invented title. Testville: Press of Nowhere.",
  ].join("\n");
  assert.equal(emitted(text).length, 3);
});

test("a page range cut after its dash is not split at the next line's number", () => {
  const text = [
    "References",
    "",
    'Marlowe, Q. "Invented title on harbours." Annual of Invented Studies, vol. 2, 2019, pp. 1262-',
    "1286. https://doi.org/10.1000/abc.9",
    "",
    "Falk, N. (2021) Third invented title. Testville: Press of Nowhere.",
  ].join("\n");
  assert.equal(emitted(text).length, 2);
  assert.match(emitted(text)[0]!, /1262- 1286\. https/u);
});

test("an author line whose names carry lower-case particles is the head of its wrapped entry", () => {
  const text = [
    "References",
    "",
    "Marlowe, Q. (2019). Invented first title. Testville: Press of Nowhere.",
    "",
    "van den Oduya R, zur Falk E C, von",
    "der Marrow V G. Invented title about harbours. Ann Test.",
    "2010;28(2):1249-1268.",
    "",
    "Falk, N. (2021) Third invented title. Testville: Press of Nowhere.",
  ].join("\n");
  assert.equal(emitted(text).length, 3);
  assert.match(emitted(text)[1]!, /^van den Oduya R/u);
});

test("a line that ends on a dash is continued by the next line", () => {
  const text = [
    "References",
    "",
    "Marlowe, Q. (2019). Invented first title. Testville: Press of Nowhere.",
    "",
    "Invented Institute of Lamps. A study of lamp glass –",
    "Instruments, archives and open questions. Lamp",
    "Atlas. Published 1992. https://example.org/entry31",
    "",
    "Falk, N. (2021) Third invented title. Testville: Press of Nowhere.",
  ].join("\n");
  assert.equal(emitted(text).length, 3);
  assert.match(emitted(text)[1]!, /^Invented Institute of Lamps/u);
});

test("a link cut after a hyphen continues on the next line", () => {
  const text = [
    "References",
    "",
    "Marlowe, Q. (2019). Invented first title. Lamp Atlas. https://lamp-",
    "atlas.example.org/entry19",
    "",
    "Falk, N. (2021) Third invented title. Testville: Press of Nowhere.",
  ].join("\n");
  assert.equal(emitted(text).length, 2);
  assert.equal(regionText(text)[0]?.includes("Falk, N. (2021)"), true);
});

test("a journal line with a volume does not open an entry and hide its year", () => {
  const text = [
    "References",
    "",
    "Marlowe, Q. (2019). Invented first title. Testville: Press of Nowhere.",
    "",
    'Open Invented Consortium. "An invented title',
    'about lamp glass in the isles."',
    "Annals of Invented Studies, vol. 6, no. 10,",
    "2005, pp. 136-173.",
    "",
    "Falk, N. (2021) Third invented title. Testville: Press of Nowhere.",
  ].join("\n");
  assert.equal(emitted(text).length, 3);
});

test("a container line after a paragraph break stays with a head that has no year yet", () => {
  const text = [
    "References",
    "",
    "Marlowe, Q. (2019). Invented first title. Testville: Press of Nowhere.",
    "",
    "O'Oduya J T, ter Falk F. Invented title about hay",
    "drying in the isles.",
    "",
    "In: Marrow YN, Thornbury OG, eds. An invented book.",
    "Bristol: Harbourline Press; 2000:113-122.",
    "",
    'Falk, Nora, and Quentin Marlowe. "An invented chapter',
    'title."',
    "",
    "An invented book about harbours, edited by Rose",
    "Thornbury, Harbourline Press, 2007, pp. 56-73.",
    "",
    "Marrow, B. (2010) Another invented title. J Test 3(2):1-9.",
  ].join("\n");
  assert.deepEqual(
    emitted(text).map((entry) => entry.slice(0, 16)),
    [
      "Marlowe, Q. (201",
      "O'Oduya J T, ter",
      "Falk, Nora, and ",
      "Marrow, B. (2010",
    ],
  );
});

test("an author-year head set apart from its title by a break still takes the title", () => {
  const text = [
    "References",
    "",
    "Marlowe, Q. (2019). Invented first title. Testville: Press of Nowhere.",
    "",
    "Oduya G, Falk-Reich H, Marrow F (2017)",
    "",
    "An invented title about shade trees. Harbourline",
    "Press, Turku",
  ].join("\n");
  assert.deepEqual(
    emitted(text).map((entry) => entry.slice(0, 16)),
    ["Marlowe, Q. (201", "Oduya G, Falk-Re"],
  );
  assert.match(emitted(text)[1]!, /Press, Turku$/u);
});

test("a head and title with no year yet take the source line after a break", () => {
  const text = [
    "References",
    "",
    "Marlowe, Q. (2019). Invented first title. Testville: Press of Nowhere.",
    "",
    "Oduya MR. Field data on invented harbours from four sites.",
    "",
    "Lamp Atlas. Published 2022. Accessed June 8, 2022. https://example.org/entry65",
    "",
    "Falk, N. (2021) Third invented title. Testville: Press of Nowhere.",
  ].join("\n");
  assert.equal(emitted(text).length, 3);
  assert.match(emitted(text)[1]!, /sites\. Lamp Atlas/u);
});

test("an issue and page tail after a break stays with its entry", () => {
  const text = [
    "References",
    "",
    'Oduya, Gesa, et al. 2011. "An invented title." Bulletin of Invented Acoustics 8',
    "",
    "(8):1404-1427. https://doi.org/10.1000/abc.7",
    "",
    "Falk, N. (2021) Third invented title. Testville: Press of Nowhere.",
  ].join("\n");
  assert.equal(emitted(text).length, 2);
  assert.match(emitted(text)[0]!, /Acoustics 8 \(8\):1404/u);
});

// #418: pasted bibliographies hard-wrapped with no blank line between entries.
// Each entry is broken where a wrapped tail looks like a new entry: a journal
// line with its own year and link, an author-like word before a comma, a
// title sentence that ends at the line end.
const wrappedEntries = [
  [
    "Marlowe, Q., Oduya, R. and zu Falk, E. (1995) 'Measuring invented harbours', Journal of Invented Signal",
    "Studies, 44(9), pp. 861-878. doi:10.1000/abc.1995.41434.",
  ],
  [
    'Thornbury, Yusuf B., et al. 2002. "Notes on invented lamp glass."',
    "Archive Portal North. December 10, 2002. https://archive.example.net/page23.",
  ],
  [
    "Falk N, Thornbury Q. An invented study of lamp glass. Ann Test. 2010;28(2):49-68.",
    "doi:10.1000/abc.19",
  ],
  [
    'Q. Marrow and E. C. zur Falk, "Notes on invented bridges," Invented Review, vol. 7, no. 2,',
    "pp. 15–21, 2019.",
  ],
  [
    "Oduya, R. (2021) Third invented title on quiet harbours. Testville: Press of Nowhere.",
  ],
];
const pasted = (block: string[]) =>
  [
    "Some invented prose before the list.",
    "",
    "References",
    "",
    ...block,
    "",
    "Appendix A",
    "",
    "More prose.",
  ].join("\n");
const joined = (entry: string[]) => entry.join(" ");

test("a numbered list wrapped without blank lines opens an entry only at the next label", () => {
  for (const label of [(n: number) => `[${n}] `, (n: number) => `${n}. `]) {
    const text = pasted(
      wrappedEntries.flatMap(([head, ...tail], i) => [
        `${label(i + 1)}${head}`,
        ...tail,
      ]),
    );
    assert.deepEqual(
      emitted(text).map((e) => e.replace(/^(?:\[\d+\]|\d+\.) /u, "")),
      wrappedEntries.map(joined),
    );
  }
});

test("a hanging indent without blank lines opens an entry at every flush line", () => {
  const text = pasted(
    wrappedEntries.flatMap(([head, ...tail]) => [
      head!,
      ...tail.map((line) => `    ${line}`),
    ]),
  );
  assert.deepEqual(emitted(text), wrappedEntries.map(joined));
});

const fill = (entry: string, width: number) => {
  const lines: string[] = [];
  let line = "";
  for (const word of entry.split(" ")) {
    if (line && line.length + 1 + word.length > width) {
      lines.push(line);
      line = word;
    } else line = line ? `${line} ${word}` : word;
  }
  return [...lines, line];
};

test("a flush list hard-wrapped without blank lines breaks where the next word would have fitted", () => {
  for (const width of [56, 64, 72]) {
    const text = pasted(
      wrappedEntries.flatMap((entry) => fill(joined(entry), width)),
    );
    assert.deepEqual(
      emitted(text),
      wrappedEntries.map(joined),
      `width ${width}`,
    );
  }
});

test("in a hard-wrapped list a corporate author opens an entry after a full line that closes its entry", () => {
  const entries = [
    [
      "Marlowe, Q. and Oduya, R. (1995) 'Measuring invented harbours', Journal",
      "of Invented Signal Studies on the Quiet Coast, 44(9), pp. 861-878.",
    ],
    [
      "Office of Invented Harbour Records (2004) Lamp glass in practice on the",
      "harbour coast: methods. Testville: Press of Nowhere North, pp. 12-19.",
    ],
    [
      "Guild of Imaginary Lighthouse Keepers (2010) Notes on lamp glass and",
      "wicks. https://guild.example.org/page4 (Accessed: September 10, 2010).",
    ],
    ["Council of Fictional Archivists. 2012. Notes on harbours. Testville."],
  ];
  const width = Math.max(...entries.flat().map((line) => line.length));
  for (const [i, entry] of entries.slice(0, -1).entries())
    assert.ok(
      entry.at(-1)!.length + 1 + entries[i + 1]![0]!.split(" ")[0]!.length >
        width,
    );
  assert.deepEqual(emitted(pasted(entries.flat())), entries.map(joined));
});

test("in a raggedly wrapped list a tail after a finished line stays with its entry", () => {
  const entries = [
    [
      "Marlowe, Q. and Oduya, R. (1995) 'Measuring invented harbours',",
      "Journal of Invented Signal Studies, 44(9), pp. 861-878.",
      "https://doi.org/10.1000/abc.1995.41434",
    ],
    [
      "Oduya, R. & Falk, N. (2004). A study of lamp glass on the quiet coast:",
      "methods. In Q. Marlowe (ed.), Invented harbours (pp. 232–247).",
      "Lindenhof.",
    ],
    [
      "Abendroth, E.; van der Falk, B. P. Notes on lamp glass and wicks on",
      "the quiet coast.",
      "Invented Signal Studies 2010, 18 (6), 194–213.",
    ],
    ["Falk N, Thornbury Q. An invented study. Ann Test. 2010;28(2):49-68."],
  ];
  const wrapped = wrappedEntries.map((entry) => fill(joined(entry), 72));
  assert.deepEqual(
    emitted(pasted([...wrapped, ...entries].flat())),
    [...wrappedEntries, ...entries].map(joined),
  );
});

test("a list without blank lines runs on past a yearless publisher line and a capitalised family name", () => {
  const entries = [
    [
      "Oduya, R. & Falk, N. (2021). A study of lamp glass on the quiet coast:",
      "methods, data and open questions (3rd ed.).",
      "Lindenhof.",
    ],
    [
      "MARLOWE, Quentin; ODUYA, Rahel, 2001.",
      "Notes on quiet harbours across three regions.",
      "Testville: Press of Nowhere.",
    ],
    [
      "Falk N, Thornbury Q. An invented study of lamp glass. Ann Test.",
      "2010;28(2):49-68. doi:10.1000/abc.19",
    ],
    [
      "Thornbury, Q. et al. (2017) Measuring invented harbours: results of a",
      "long observation.",
      "3rd edn. Testville: Press of Nowhere.",
    ],
    ['Q. Marrow, "Notes on invented bridges," Invented Review, vol. 7, 2019.'],
  ];
  // Among hard-wrapped entries, as the dev corpora paste them.
  const wrapped = wrappedEntries.map((entry) => fill(joined(entry), 72));
  assert.deepEqual(
    emitted(pasted([...wrapped, ...entries].flat())),
    [...wrappedEntries, ...entries].map(joined),
  );
  assert.deepEqual(emitted(pasted(entries.map(joined))), entries.map(joined));
});

// Wrapped in a proportional font and pasted as plain text: the wrap width is
// measured in glyph widths, so full lines differ in their character counts.
const glyphs = (text: string) =>
  [...text].reduce(
    (sum, c) =>
      sum + (/[ijlt.,;:'()| ]/u.test(c) ? 0.5 : /[A-Zmw]/u.test(c) ? 1.4 : 1),
    0,
  );
const fillProportional = (entry: string, width: number) => {
  const lines: string[] = [];
  let line = "";
  for (const word of entry.split(" ")) {
    if (line && glyphs(`${line} ${word}`) > width) {
      lines.push(line);
      line = word;
    } else line = line ? `${line} ${word}` : word;
  }
  return [...lines, line];
};

test("a flush list wrapped in a proportional font without blank lines breaks where the next word would have fitted", () => {
  const entries = [
    ...wrappedEntries.map(joined),
    "Marlowe, Q. and Oduya, R. (1995) 'Measuring invented harbours', Journal of Invented Signal Studies on the Quiet Coast, 44(9), pp. 861-878.",
    "Oduya, R. & Falk, N. (2004). A study of lamp glass on the quiet coast: methods. In Q. Marlowe (ed.), Invented harbours (pp. 232–247). Lindenhof.",
    "Abendroth, E.; van der Falk, B. P. Notes on lamp glass and wicks on the quiet coast. Invented Signal Studies 2010, 18 (6), 194–213.",
    "Thornbury, Q. et al. (2017) Measuring invented harbours: results of a long observation. 3rd edn. Testville: Press of Nowhere.",
    "Falk, N. (2021) Third invented title. Testville: Press of Nowhere.",
    "Marrow, Q., Oduya, R. and Thornbury, Y. (2008) 'Quiet water in invented ports', Bulletin of Invented Acoustics, 12(3), pp. 101-119. doi:10.1000/abc.2008.3.",
    'Oduya, Gesa, et al. 2011. "An invented title on harbour lamps." Bulletin of Invented Acoustics 8 (8):1404-1427. https://doi.org/10.1000/abc.7',
  ];
  for (const width of [44, 55, 62]) {
    const text = pasted(
      entries.flatMap((entry) => fillProportional(entry, width)),
    );
    assert.deepEqual(emitted(text), entries, `width ${width}`);
  }
});

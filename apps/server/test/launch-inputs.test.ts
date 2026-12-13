// SPDX-License-Identifier: AGPL-3.0-or-later
// Public HTTP seam for the inputs offered at launch (#429): DOCX and pasted
// Reference lists. PDF upload and full-text Bibliography detection on pasted
// text are withdrawn explicitly, never silently (ADR-0011, ADR-0030).
// Synthetic inputs only; no gate data.
import pg from "pg";
import { expect, inject, it } from "vitest";
import {
  CheckResponse,
  ProblemDetails,
} from "@source-taster/contract-verification";
import { TextStructuringResponse } from "@source-taster/contract-verification/document";
import { pdf, upload } from "./support/documents.ts";

const api = inject("apiUrl");

async function checkRows() {
  const client = new pg.Client({ connectionString: inject("appUrl") });
  await client.connect();
  try {
    const { rows } = await client.query<{ count: string }>(
      "SELECT count(*) FROM checks",
    );
    return Number(rows[0]!.count);
  } finally {
    await client.end();
  }
}

it("refuses a PDF upload with its own translated reason, not as an unsupported file", async () => {
  const response = await upload(
    api,
    pdf([["Doe, J. (2020). Signal maps. Example Press."]]),
    "paper.pdf",
  );
  expect(response.status).toBe(415);
  const problem = ProblemDetails.parse(await response.json());
  expect(problem).toMatchObject({
    code: "document-pdf-withdrawn",
    i18nKey: "problem_document_pdf_withdrawn",
  });
  expect(problem.title).toBe(
    "PDF is not offered at launch. Upload a DOCX or paste the reference list.",
  );
});

async function structure(input: unknown) {
  return fetch(`${api}/v1/structurings`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
  });
}
async function structured(input: unknown) {
  const response = await structure(input);
  expect(response.status).toBe(200);
  return TextStructuringResponse.parse(await response.json()).data;
}
const first = "Doe, J. (2020). Signal maps. Example Press.";
const second = "Roe, A. (2021). Careful systems. Example Press.";
const fullText = `Chapter 1\nRunning text (2018) must not be checked.\nReferences\n${first}\nChapter 2\nMore running text (2019).\nLiteraturverzeichnis\n${second}\nAppendix\nOutside (2022).`;

// One Reference per line, adjacent, with the shapes that a list paste must
// not merge: a yearless web page, an n.d. entry, a corporate author and an
// entry without a closing period.
const listed = [
  "Doe, J. (2020). Signal maps. Example Press.",
  "World Health Organization. (2021). Global report on signal safety. World Health Organization.",
  "Example Foundation. Signal safety guide. https://example.org/signal-guide",
  "Roe, A. (n.d.). Careful systems. Retrieved from https://example.org/careful",
  "Poe, P. (2022). Third source without a closing period. Example Press",
];

function originals(data: {
  structuring: { references: { originalText: string }[] };
}) {
  return data.structuring.references.map((r) => r.originalText);
}

it("keeps a pasted list with one Reference per line, one Reference each", async () => {
  const data = await structured({ text: listed.join("\n") });
  expect(data.document).toBeNull();
  expect(originals(data)).toEqual(listed);
});

it("keeps a headed list with one Reference per line, one Reference each", async () => {
  const data = await structured({
    text: ["References", ...listed].join("\n"),
  });
  expect(originals(data)).toEqual(listed);
});

it("keeps a pasted list that separates one-line References by blank lines", async () => {
  const data = await structured({ text: listed.join("\n\n") });
  expect(data.document).toBeNull();
  expect(originals(data)).toEqual(listed);
});

it("creates a Check from a pasted list without a Bibliography selection", async () => {
  const response = await fetch(`${api}/v1/checks`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text: listed.join("\n") }),
  });
  expect(response.status).toBe(201);
  const check = CheckResponse.parse(await response.json()).data;
  expect(check.document).toBeNull();
  expect(check.references).toHaveLength(listed.length);
});

// Hard-wrapped entries: each Reference continues over several lines.
const wrapped = [
  "Doe, J. (2020). Signal maps for careful readers of very long\ntitles. Example Press.",
  "Roe, A. (2021). Careful systems for the long run of\nexperiments. Journal of Testing, 12(3), 45–67.",
  "Poe, P. (2022). Third source on\nmany lines and\nmore. Example Press.",
];

it("keeps a pasted list that separates wrapped References by blank lines, one Reference per block", async () => {
  const data = await structured({ text: wrapped.join("\n\n") });
  expect(originals(data)).toEqual(wrapped);
});

// A continuation line that carries only identifiers, a date or a publisher
// parses alone into a Reference too, but it starts no entry.
const wrappedWithIdentifiers = [
  "Doe, J. (2020). A study of things.\nJournal of Studies, 12(3), 45–67. https://doi.org/10.1234/EXAMPLE",
  "1. García EL, de Vries AB. Coastal records.\n  J Test Med. 2020;12(3):45-67. PMID: 12345678",
  "[1] A. Roe, Careful Systems.\n  Berlin: Example Press, 2019.",
];

it.each(wrappedWithIdentifiers)(
  "keeps a wrapped Reference whose continuation line carries only identifiers or a date: %s",
  async (entry) => {
    const data = await structured({ text: entry });
    expect(originals(data)).toEqual([entry]);
  },
);

async function expectLinesJoined(response: Response) {
  expect(response.status).toBe(422);
  const problem = ProblemDetails.parse(await response.json());
  expect(problem).toMatchObject({
    code: "structuring-lines-joined",
    i18nKey: "problem_structuring_lines_joined",
  });
  expect(problem.title).toBe(
    "Some lines were joined. Put one reference per line, or a blank line between references.",
  );
}

it("refuses a hard-wrapped list without blank lines", async () => {
  await expectLinesJoined(await structure({ text: wrapped.join("\n") }));
});

it("refuses a heading, a blank line, then hard-wrapped entries", async () => {
  await expectLinesJoined(
    await structure({ text: `References\n\n${wrapped.join("\n")}` }),
  );
});

// #487 reproducer: ten one-per-line References with one stray blank line in
// the middle. Without the refusal the parser silently merged neighbours.
const ten = [
  ...listed,
  "Smith, K., & Jones, L. (2019). Measuring things. Journal of Testing, 12(3), 45–67. https://doi.org/10.1000/xyz",
  "Müller, H. (2018). Ein Buch über Signale. Beispielverlag.",
  "Lee, C. 2017. Unparenthesised years in references. Example Journal 4: 1-9.",
  "Example Lab. Signal notes. https://example.org/notes",
  "Garcia, M. (2016). Notes on systems. In A. Editor (Ed.), Edited volume (pp. 1–20). Example Press.",
];
const stray = [...ten.slice(0, 5), "", ...ten.slice(5)].join("\n");

it("never silently merges a one-per-line list with one stray blank line", async () => {
  const response = await structure({ text: stray });
  if (response.status === 422) return expectLinesJoined(response);
  expect(response.status).toBe(200);
  const data = TextStructuringResponse.parse(await response.json()).data;
  expect(originals(data)).toEqual(ten);
});

// Full text joins running text and headings into References: refused, and
// Bibliography detection never runs on it (#429).
it.each([{ text: fullText }, { text: fullText, document: true }])(
  "refuses pasted full text instead of detecting a Bibliography: %j",
  async (input) => {
    await expectLinesJoined(await structure(input));
  },
);

// Every block one Reference is not enough: here each block holds two
// stand-alone References that the parser joins into one.
it("refuses a stray blank line that leaves stand-alone References joined per block", async () => {
  await expectLinesJoined(
    await structure({
      text: [ten[0], ten[1], "", ten[7], ten[8]].join("\n"),
    }),
  );
});

it("refuses the same paste on Check creation without creating a Check", async () => {
  const before = await checkRows();
  await expectLinesJoined(
    await fetch(`${api}/v1/checks`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: wrapped.join("\n") }),
    }),
  );
  expect(await checkRows()).toBe(before);
});

it("refuses pasted full text on Check creation without creating a Check", async () => {
  const before = await checkRows();
  await expectLinesJoined(
    await fetch(`${api}/v1/checks`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: fullText }),
    }),
  );
  expect(await checkRows()).toBe(before);
});

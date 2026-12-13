// SPDX-License-Identifier: AGPL-3.0-or-later
// Public HTTP seam for the inputs offered at launch (#429): DOCX and pasted
// Reference lists. PDF upload and full-text Bibliography detection on pasted
// text are withdrawn explicitly, never silently (ADR-0011, ADR-0030).
// Synthetic inputs only; no gate data.
import { expect, inject, it } from "vitest";
import {
  CheckResponse,
  ProblemDetails,
} from "@source-taster/contract-verification";
import { TextStructuringResponse } from "@source-taster/contract-verification/document";
import { pdf, upload } from "./support/documents.ts";

const api = inject("apiUrl");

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

it.each([{ text: fullText }, { text: fullText, document: true }])(
  "never runs Bibliography detection on pasted full text: %j",
  async (input) => {
    const data = await structured(input);
    expect(data.document).toBeNull();
  },
);

it("creates a Check from pasted full text as a list, without a Bibliography selection", async () => {
  const response = await fetch(`${api}/v1/checks`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text: fullText }),
  });
  expect(response.status).toBe(201);
  const check = CheckResponse.parse(await response.json()).data;
  expect(check.document).toBeNull();
});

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

it("keeps a pasted list with one Reference per line, one Reference each", async () => {
  const data = await structured({ text: listed.join("\n") });
  expect(data.document).toBeNull();
  expect(data.notice).toBeNull();
  expect(
    data.structuring.references.map(
      (r: { originalText: string }) => r.originalText,
    ),
  ).toEqual(listed);
});

it("keeps a pasted list that separates Reference by blank lines", async () => {
  const data = await structured({ text: listed.join("\n\n") });
  expect(data.document).toBeNull();
  expect(data.notice).toBeNull();
  expect(
    data.structuring.references.map(
      (r: { originalText: string }) => r.originalText,
    ),
  ).toEqual(listed);
});

it("shows a hint when a hard-wrapped paste without blank lines had lines joined", async () => {
  const wrapped = [
    "Doe, J. (2020). Signal maps for careful readers of very long",
    "titles. Example Press.",
    "Roe, A. (2021). Careful systems. Example Press.",
  ].join("\n");
  const data = await structured({ text: wrapped });
  expect(data.document).toBeNull();
  expect(data.structuring.references.length).toBeLessThan(3);
  expect(data.notice).toBe("lines-joined");
});

it("shows no hint for a headed list with one Reference per line", async () => {
  const data = await structured({
    text: ["References", ...listed].join("\n"),
  });
  expect(data.notice).toBeNull();
  expect(data.structuring.references).toHaveLength(listed.length);
});

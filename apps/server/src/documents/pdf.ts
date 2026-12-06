// SPDX-License-Identifier: AGPL-3.0-or-later
// PDF.js is used only for text extraction, never rendering, scripting or OCR.

import { documentText, pageLines, type PdfRun } from "./pdf-lines.ts";
import { Rejected } from "./rejected.ts";
export async function extractPdf(
  bytes: Uint8Array,
  pages: number,
): Promise<{ text: string; partialNoText: boolean }> {
  const { getDocument, PasswordException } =
    await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = getDocument({
    data: bytes,
    useSystemFonts: false,
    disableFontFace: true,
    useWorkerFetch: false,
    verbosity: 0,
  });
  try {
    const document = await task.promise;
    if (document.numPages > pages) throw new Rejected("page-limit");
    const textPages: string[] = [];
    // Running heads, footers and footnotes follow the body of the whole document.
    const furniture: string[] = [];
    let empty = 0;
    // A page with too little text to show its own gutter keeps the one before.
    let gutter: number | undefined;
    for (let number = 1; number <= document.numPages; number++) {
      const page = await document.getPage(number);
      const content = await page.getTextContent();
      const runs: PdfRun[] = [];
      for (const item of content.items) {
        if (!("str" in item)) continue;
        // The baseline runs left to right when the text matrix has no rotation
        // part; a slanted (oblique) font keeps a horizontal baseline.
        const [a = 0, b = 0] = item.transform as number[];
        runs.push({
          str: item.str,
          x: item.transform[4] as number,
          y: item.transform[5] as number,
          hasEOL: item.hasEOL,
          width: item.width,
          height: item.height,
          ...(a > 0 && Math.abs(b) <= a * 1e-3 ? {} : { rotated: true }),
        });
      }
      const [, bottom = 0, , top = 0] = page.view;
      const lines = pageLines(runs, top - bottom, bottom, gutter);
      const { body, furniture: edge } = lines;
      gutter = lines.gutter;
      if (!body) empty++;
      else textPages.push(body);
      furniture.push(...edge);
      page.cleanup();
    }
    const text = documentText(textPages, furniture);
    if (!text.trim()) throw new Rejected("no-text");
    return { text, partialNoText: empty > 0 };
  } catch (error) {
    if (error instanceof Rejected) throw error;
    if (error instanceof PasswordException) throw new Rejected("encrypted");
    throw new Rejected("unreadable");
  } finally {
    await task.destroy();
  }
}

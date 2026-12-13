// SPDX-License-Identifier: AGPL-3.0-or-later OR MIT
// Transport only. Text extraction and its restricted execution area belong to
// the server (ADR-0011, ADR-0015).
import { z } from "zod";
import { envelope } from "../../contract-common/src/index.ts";
import { SourceSpan } from "./structuring.ts";
import { AiStructuringResult as StructuringResult } from "./ai.ts";

export const BibliographySelection = z.object({
  version: z.string(),
  regions: z.array(SourceSpan).max(1000),
});
export const BibliographyDocument = z.object({
  text: z.string(),
  selection: BibliographySelection,
});
export type BibliographyDocument = z.infer<typeof BibliographyDocument>;

/** ADR-0011: "20 MB" means 20 MiB; the message states "20 MB". */
export const documentSizeLimit = 20_971_520;
/** "pdf" stays in the enum for compatibility; PDF is withdrawn at launch (#429). */
export const DocumentFormat = z.enum(["pdf", "docx"]);
export type DocumentFormat = z.infer<typeof DocumentFormat>;
export const DocumentStructuringRequest = z.object({
  file: z
    .any()
    .meta({ type: "string", format: "binary" })
    .describe(
      "One DOCX file within the current configured limit (initially 20 MB / 20,971,520 bytes).",
    ),
});
export const ExtractedDocument = z
  .object({
    format: DocumentFormat,
    /** The extracted text exactly as it was structured. */
    text: z.string(),
    /** ADR-0011: some PDF pages contain no text. */
    notice: z.literal("partial-no-text").nullable(),
  })
  .meta({ id: "ExtractedDocument" });
export const DocumentStructuringResult = z
  .object({
    document: ExtractedDocument,
    /** The same parser result as for pasted text; never reserves Quota. */
    structuring: StructuringResult,
    selection: BibliographySelection,
    referenceLimitExceeded: z.boolean(),
  })
  .meta({ id: "DocumentStructuringResult" });
export type DocumentStructuringResult = z.infer<
  typeof DocumentStructuringResult
>;
export const DocumentStructuringResponse = envelope(
  DocumentStructuringResult,
).meta({ id: "DocumentStructuringResponse" });

/** Current Operator-configured upload limit, shared by web and extension. */
export const DocumentSettingsResponse = envelope(
  z.object({ inputBytes: z.number().int().positive() }),
).meta({ id: "DocumentSettingsResponse" });

export const TextStructuringRequest = z.strictObject({
  text: z.string().min(1),
  /**
   * Accepted and ignored (#429): pasted text is always a Reference list.
   * Only `regions`, from an uploaded DOCX, keep the document path.
   */
  document: z.boolean().optional(),
  regions: z.array(SourceSpan).max(1000).optional(),
});
export type TextStructuringRequest = z.infer<typeof TextStructuringRequest>;
export const TextStructuringResponse = envelope(
  z.object({
    document: BibliographyDocument.nullable(),
    structuring: StructuringResult,
    referenceLimitExceeded: z.boolean(),
    /**
     * #429: a pasted list without blank lines whose parser Structuring joined
     * lines. Clients show a hint to put one Reference per line or separate
     * References with blank lines; the result is still returned.
     */
    notice: z.literal("lines-joined").nullable(),
  }),
);

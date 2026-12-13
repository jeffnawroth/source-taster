// SPDX-License-Identifier: AGPL-3.0-or-later OR MIT
import { TextStructuringRequest, TextStructuringResponse } from "./document.js";
import { entranceLimitResponse } from "../../contract-common/src/index.js";
import { createRoute } from "@hono/zod-openapi";
import { ProblemDetails, PROBLEM_CONTENT_TYPE } from "./index.js";
import { DocumentSettingsResponse, DocumentStructuringRequest, DocumentStructuringResponse, } from "./document.js";
const problem = (description) => ({
    description,
    content: { [PROBLEM_CONTENT_TYPE]: { schema: ProblemDetails } },
});
export const structureDocument = createRoute({
    method: "post",
    path: "/v1/document-structurings",
    summary: "Extract the text of a DOCX and structure it with the parser",
    description: "PDF is withdrawn at launch (#429) and refused with `document-pdf-withdrawn`. The file is read in an isolated, restricted extraction area and is not stored. Only the detected Bibliography selection is structured. No detection leaves an empty selection for manual marking. Structuring never reserves or consumes Quota.",
    request: {
        body: {
            required: true,
            content: {
                "multipart/form-data": { schema: DocumentStructuringRequest },
            },
        },
    },
    responses: {
        429: entranceLimitResponse,
        200: {
            description: "Extracted text and its parser Structuring",
            content: { "application/json": { schema: DocumentStructuringResponse } },
        },
        400: problem("Invalid upload, or the Reference limit was exceeded after Structuring."),
        401: problem("A valid verification access token is required."),
        403: problem("Current authority denies Structuring."),
        413: problem("The file exceeds the configured limit (initially 20 MB; limit in bytes)."),
        415: problem("The file is not a DOCX document, or it is a PDF, which is withdrawn at launch (#429)."),
        422: problem("No extractable text, an encrypted or broken file, or an exceeded expansion, time or resource ceiling."),
        503: problem("Document extraction or current authority is unavailable."),
    },
});
export const getDocumentSettings = createRoute({
    method: "get",
    path: "/v1/document-settings",
    summary: "Read the current document upload limit",
    responses: {
        429: entranceLimitResponse,
        200: {
            description: "Operator-configured document input limit in bytes",
            content: { "application/json": { schema: DocumentSettingsResponse } },
        },
        401: problem("A valid verification access token is required."),
        403: problem("Current authority denies Structuring."),
        503: problem("Current authority is unavailable."),
    },
});
export const structureText = createRoute({
    method: "post",
    path: "/v1/structurings",
    summary: "Structure a pasted Reference list; explicit regions from an uploaded DOCX structure only selected text",
    request: {
        body: {
            required: true,
            content: { "application/json": { schema: TextStructuringRequest } },
        },
    },
    responses: {
        429: entranceLimitResponse,
        200: {
            description: "Selected document text or list; over-limit documents retain movable regions without truncated References.",
            content: { "application/json": { schema: TextStructuringResponse } },
        },
        400: problem("Invalid selection or Reference limit."),
        401: problem("Authentication required."),
        403: problem("Current authority denied."),
        422: problem("`structuring-lines-joined`: a pasted list whose lines were joined outside the offered shapes (one Reference per line, or a blank line between References). Nothing is structured."),
    },
});

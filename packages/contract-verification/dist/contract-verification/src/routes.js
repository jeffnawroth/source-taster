// SPDX-License-Identifier: AGPL-3.0-or-later OR MIT
// Same lifecycle/authority protocol, with an explicitly versioned result schema.
import { HistoryResponse, HistoryConsent, HistoryConsentResponse, } from "./index.js";
import { LibraryInput, ImportResponse } from "./import.js";
import { z } from "zod";
import { SetManualOverrideRequest, SaveFieldsRequest, RecheckRequest, EditReferenceListRequest, EditSelectionRequest, SelectionPreviewResponse, } from "./index.js";
import { ProblemDetails, PROBLEM_CONTENT_TYPE } from "./index.js";
import { entranceLimitResponse } from "../../contract-common/src/index.js";
import { createRoute } from "@hono/zod-openapi";
import { CheckResponse, CreateCheckRequest, MaxReferences, QuotaResponse, } from "./index.js";
import { CheckId } from "./index.js";
const problem = (description) => ({
    description,
    content: { [PROBLEM_CONTENT_TYPE]: { schema: ProblemDetails } },
});
const authorityProblems = {
    401: problem("A valid, unexpired verification access token is required."),
    403: problem("Current service authority denies the named permission."),
    503: problem("Current authority or signing-key refresh is unavailable; no fallback."),
};
const CheckParams = z.object({ checkId: CheckId });
const expiredResponse = {
    description: "The Check's fixed content deadline has passed.",
    content: { [PROBLEM_CONTENT_TYPE]: { schema: ProblemDetails } },
};
const insufficientResponse = {
    description: "Not enough Quota for the new work; the problem names the available and required slots so the client can offer the first N or an upgrade.",
    content: { [PROBLEM_CONTENT_TYPE]: { schema: ProblemDetails } },
};
export const createCheck = createRoute({
    method: "post",
    path: "/v1/checks",
    summary: "Start a Check from pasted or explicitly structured References",
    request: {
        query: z.object({
            maxReferences: MaxReferences.optional().meta({
                description: "Start only the first N References in input order; the rest end as not-checked. Hosted Quota only.",
            }),
        }),
        body: {
            required: true,
            content: {
                "application/json": {
                    schema: CreateCheckRequest,
                },
            },
        },
    },
    responses: {
        429: entranceLimitResponse,
        ...authorityProblems,
        201: {
            description: "Check created. Article search covers those of OpenAlex, Crossref, Europe PMC and Semantic Scholar, with identifier-only arXiv access, that the Operator enabled. Operator-disabled sources are recorded, never reported as failed.",
            content: {
                "application/json": {
                    schema: CheckResponse,
                },
            },
        },
        400: problem("The input is empty, malformed, or exceeds the configured Reference limit."),
        402: insufficientResponse,
        422: problem("`structuring-lines-joined`: pasted text whose lines were joined outside the offered shapes (one Reference per line, or a blank line between References). No Check is created and no Quota is used."),
    },
});
export const getQuota = createRoute({
    method: "get",
    path: "/v1/quota",
    summary: "Current Quota of the acting Owner: balance, consumption, grants and warning level",
    responses: {
        429: entranceLimitResponse,
        200: {
            description: "Current Quota; null when no Quota applies.",
            content: {
                "application/json": {
                    schema: QuotaResponse,
                },
            },
        },
        401: {
            429: entranceLimitResponse,
            ...authorityProblems,
            201: {
                description: "Check created; one stable slot per recognized Reference. Explicit fields have user provenance. Each result states its Scoring rules and whether they are calibrated.",
                content: {
                    "application/json": {
                        schema: CheckResponse,
                    },
                },
            },
            400: problem("The input is empty, malformed, or exceeds the configured Reference limit."),
        }[401],
        403: {
            429: entranceLimitResponse,
            ...authorityProblems,
            201: {
                description: "Check created; one stable slot per recognized Reference. Explicit fields have user provenance. Each result states its Scoring rules and whether they are calibrated.",
                content: {
                    "application/json": {
                        schema: CheckResponse,
                    },
                },
            },
            400: problem("The input is empty, malformed, or exceeds the configured Reference limit."),
        }[403],
        503: {
            429: entranceLimitResponse,
            ...authorityProblems,
            201: {
                description: "Check created; one stable slot per recognized Reference. Explicit fields have user provenance. Each result states its Scoring rules and whether they are calibrated.",
                content: {
                    "application/json": {
                        schema: CheckResponse,
                    },
                },
            },
            400: problem("The input is empty, malformed, or exceeds the configured Reference limit."),
        }[503],
    },
});
export const getCheck = createRoute({
    method: "get",
    path: "/v1/checks/{checkId}",
    summary: "Read the current snapshot of a Check",
    request: {
        params: CheckParams,
    },
    responses: {
        429: entranceLimitResponse,
        ...authorityProblems,
        200: {
            description: "Current snapshot, including the newest event sequence.",
            content: {
                "application/json": {
                    schema: CheckResponse,
                },
            },
        },
        400: problem("The Check id is malformed."),
        404: problem("No such Check for this Owner."),
        410: expiredResponse,
    },
});
export const cancelCheck = createRoute({
    method: "post",
    path: "/v1/checks/{checkId}/cancel",
    summary: "Idempotently cancel a whole Check, retaining finished Verdicts",
    request: {
        params: CheckParams,
    },
    responses: {
        429: entranceLimitResponse,
        ...authorityProblems,
        200: {
            description: "Authoritative snapshot after cancellation",
            content: {
                "application/json": {
                    schema: CheckResponse,
                },
            },
        },
        400: problem("Invalid Check id"),
        401: problem("Sign-in required"),
        403: problem("Not permitted"),
        404: problem("No such Check for this Owner"),
        410: expiredResponse,
    },
});
export const renewCheckLease = createRoute({
    method: "post",
    path: "/v1/checks/{checkId}/lease",
    summary: "Renew the whole Check client lease; never revive ended work",
    request: {
        params: CheckParams,
    },
    responses: {
        429: entranceLimitResponse,
        ...authorityProblems,
        200: {
            description: "Authoritative snapshot; an expired lease ends the Check",
            content: {
                "application/json": {
                    schema: CheckResponse,
                },
            },
        },
        400: problem("Invalid Check id"),
        401: problem("Sign-in required"),
        403: problem("Not permitted"),
        404: problem("No such Check for this Owner"),
        410: expiredResponse,
    },
});
export const streamCheckEvents = createRoute({
    method: "get",
    path: "/v1/checks/{checkId}/events",
    summary: "Stream Check events (Server-Sent Events)",
    description: "The X-Source-Taster-Replay-Through header gives the snapshot cursor: historical ended events below it do not finish a client replay. Ordered, replayable Check and Reference events. Ended Checks can have active slot-only Re-checks; the stream stays open until all current Reference runs finish. Last-Event-ID and current-authority rules are unchanged. Reference events include immutable revisions/results; removed=true removes that slot from the visible list.",
    request: {
        params: CheckParams,
        headers: z.object({
            "last-event-id": z.string().optional(),
        }),
    },
    responses: {
        429: entranceLimitResponse,
        ...authorityProblems,
        200: {
            description: "text/event-stream of CheckEvent",
            content: {
                "text/event-stream": {
                    schema: z.string(),
                },
            },
        },
        400: problem("The Check id or Last-Event-ID is malformed."),
        404: problem("No such Check for this Owner."),
        410: expiredResponse,
    },
});
const referenceParams = z.object({
    checkId: z.uuid(),
    slot: z.coerce.number().int().positive(),
});
const mutationResponses = {
    ...getCheck.responses,
    402: insufficientResponse,
    409: {
        description: "Stale revision or active Reference work; refresh before retrying.",
        content: { [PROBLEM_CONTENT_TYPE]: { schema: ProblemDetails } },
    },
    410: {
        description: "The Check expired.",
        content: { [PROBLEM_CONTENT_TYPE]: { schema: ProblemDetails } },
    },
};
export const saveFields = createRoute({
    method: "post",
    path: "/v1/checks/{checkId}/references/{slot}/revisions",
    summary: "Append a user field revision, optionally re-checking only this slot",
    request: {
        params: referenceParams,
        body: {
            required: true,
            content: { "application/json": { schema: SaveFieldsRequest } },
        },
    },
    responses: mutationResponses,
});
export const recheckReference = createRoute({
    method: "post",
    path: "/v1/checks/{checkId}/references/{slot}/recheck",
    summary: "Run only this Reference; already billed slots are free, first Verdicts are new work",
    request: {
        params: referenceParams,
        body: {
            required: true,
            content: { "application/json": { schema: RecheckRequest } },
        },
    },
    responses: mutationResponses,
});
export const editReferenceList = createRoute({
    method: "post",
    path: "/v1/checks/{checkId}/references",
    summary: "Apply a previewed Reference list change while all slots are idle; new slots start as new work",
    request: {
        params: z.object({ checkId: z.uuid() }),
        body: {
            required: true,
            content: { "application/json": { schema: EditReferenceListRequest } },
        },
    },
    responses: mutationResponses,
});
export const setManualOverride = createRoute({
    method: "post",
    path: "/v1/checks/{checkId}/references/{slot}/manual-override",
    summary: "Confirm or choose a manual Verdict for exactly the current immutable result",
    description: "Requires the current field revision, result ID and previous override ID (null for first judgment). Stale, running or unverified fields reject with 409. System evidence and suggestion eligibility stay unchanged.",
    request: {
        params: referenceParams,
        body: {
            required: true,
            content: { "application/json": { schema: SetManualOverrideRequest } },
        },
    },
    responses: mutationResponses,
});
export const importReferences = createRoute({
    method: "post",
    path: "/v1/imports",
    summary: "Import BibTeX or RIS without consuming Quota",
    request: {
        body: {
            required: true,
            content: {
                "application/json": {
                    schema: LibraryInput,
                },
            },
        },
    },
    responses: {
        429: entranceLimitResponse,
        200: {
            description: "Recognized References and separately rejected records; unchanged raw input is retained.",
            content: {
                "application/json": {
                    schema: ImportResponse,
                },
            },
        },
        400: problem("The input is empty, malformed, or exceeds the configured Reference limit."),
        401: {
            429: entranceLimitResponse,
            ...authorityProblems,
            201: {
                description: "Check created; one stable slot per recognized Reference. Explicit fields have user provenance. Each result states its Scoring rules and whether they are calibrated.",
                content: {
                    "application/json": {
                        schema: CheckResponse,
                    },
                },
            },
            400: problem("The input is empty, malformed, or exceeds the configured Reference limit."),
        }[401],
        403: {
            429: entranceLimitResponse,
            ...authorityProblems,
            201: {
                description: "Check created; one stable slot per recognized Reference. Explicit fields have user provenance. Each result states its Scoring rules and whether they are calibrated.",
                content: {
                    "application/json": {
                        schema: CheckResponse,
                    },
                },
            },
            400: problem("The input is empty, malformed, or exceeds the configured Reference limit."),
        }[403],
    },
});
export const editSelection = createRoute({
    method: "post",
    path: "/v1/checks/{checkId}/selection",
    summary: "Apply a previewed Bibliography selection difference, preserving unchanged slots and the fixed deadline",
    request: {
        params: z.object({ checkId: z.uuid() }),
        body: {
            required: true,
            content: { "application/json": { schema: EditSelectionRequest } },
        },
    },
    responses: mutationResponses,
});
export const previewSelection = createRoute({
    ...editSelection,
    path: "/v1/checks/{checkId}/selection/preview",
    summary: "Preview added, cut and dropped References and additional Quota without running work",
    responses: {
        ...mutationResponses,
        200: {
            description: "Selection difference; no work started and no Quota consumed.",
            content: { "application/json": { schema: SelectionPreviewResponse } },
        },
    },
});
const historyResponses = {
    ...getCheck.responses,
    200: {
        description: "Account History, including locked entries without their content.",
        content: { "application/json": { schema: HistoryResponse } },
    },
};
const historyConsentResponses = {
    ...getCheck.responses,
    200: {
        description: "Current Account History consent only. Withdrawal completes retained History deletion before success; no entries, labels or Check metadata are returned.",
        content: { "application/json": { schema: HistoryConsentResponse } },
    },
};
export const getHistoryConsent = createRoute({
    method: "get",
    path: "/v1/history/consent",
    responses: historyConsentResponses,
});
export const setHistoryConsent = createRoute({
    method: "put",
    path: "/v1/history/consent",
    request: {
        body: {
            required: true,
            content: { "application/json": { schema: HistoryConsent } },
        },
    },
    responses: historyConsentResponses,
});
export const getHistory = createRoute({
    method: "get",
    path: "/v1/history",
    responses: historyResponses,
});
export const setHistory = createRoute({
    method: "put",
    path: "/v1/history",
    request: {
        body: {
            required: true,
            content: {
                "application/json": {
                    schema: z.object({ enabled: z.boolean() }).strict(),
                },
            },
        },
    },
    responses: historyResponses,
});
export const deleteHistory = createRoute({
    method: "delete",
    path: "/v1/history/{checkId}",
    request: { params: z.object({ checkId: z.uuid() }) },
    responses: historyResponses,
});
export const restartHistory = createRoute({
    method: "post",
    path: "/v1/history/{checkId}/restart",
    request: {
        params: z.object({ checkId: z.uuid() }),
        query: z.object({ maxReferences: MaxReferences.optional() }),
    },
    // A restart replays stored References; it never structures pasted text.
    responses: (({ 422: _joined, ...responses }) => responses)(createCheck.responses),
});

// SPDX-License-Identifier: AGPL-3.0-or-later OR MIT
import { CheckResponse, CheckEvent, isFinalEvent, ProblemDetails, SelectionPreviewResponse, QuotaResponse, HistoryResponse, HistoryConsentResponse, } from "./index.js";
import { ApiError, createVerificationClient, watchContractEvents, } from "./transport.js";
import { ImportResponse } from "./import.js";
export { ApiError, CheckStreamError, readSseFrames, } from "./transport.js";
export function verificationClient(options = {}) {
    const base = createVerificationClient(options, "/v1", CheckResponse);
    async function send(path, input) {
        const response = await (options.fetch ?? globalThis.fetch)(`${options.baseUrl ?? ""}/v1/checks${path}`, {
            method: "POST",
            headers: {
                "content-type": "application/json",
                ...(options.client ? { "Source-Taster-Client": options.client } : {}),
                ...(options.credentials
                    ? { Authorization: `Bearer ${await options.credentials()}` }
                    : {}),
            },
            body: JSON.stringify(input),
        });
        const body = await response.json().catch(() => undefined);
        if (!response.ok)
            throw new ApiError(response.status, ProblemDetails.safeParse(body).data);
        return body;
    }
    const mutate = async (checkId, path, input) => CheckResponse.parse(await send(`/${encodeURIComponent(checkId)}/${path}`, input)).data;
    const headers = async () => ({
        ...(options.client ? { "Source-Taster-Client": options.client } : {}),
        ...(options.credentials
            ? { Authorization: `Bearer ${await options.credentials()}` }
            : {}),
    });
    async function historyRequest(path = "", method = "GET", body) {
        const response = await (options.fetch ?? globalThis.fetch)(`${options.baseUrl ?? ""}/v1/history${path}`, {
            method,
            headers: {
                ...(await headers()),
                ...(body ? { "content-type": "application/json" } : {}),
            },
            ...(body ? { body: JSON.stringify(body) } : {}),
        });
        const result = await response.json().catch(() => undefined);
        if (!response.ok)
            throw new ApiError(response.status, ProblemDetails.safeParse(result).data);
        return result;
    }
    return {
        ...base,
        getHistoryConsent: async () => HistoryConsentResponse.parse(await historyRequest("/consent")).data,
        setHistoryConsent: async (enabled) => HistoryConsentResponse.parse(await historyRequest("/consent", "PUT", { enabled })).data,
        getHistory: async () => HistoryResponse.parse(await historyRequest()).data,
        setHistory: async (enabled) => HistoryResponse.parse(await historyRequest("", "PUT", { enabled })).data,
        deleteHistory: async (id) => HistoryResponse.parse(await historyRequest(`/${encodeURIComponent(id)}`, "DELETE")).data,
        restartHistory: async (id, maxReferences) => CheckResponse.parse(await historyRequest(`/${encodeURIComponent(id)}/restart${maxReferences === undefined ? "" : `?maxReferences=${maxReferences}`}`, "POST")).data,
        /** `maxReferences` starts only the first N References in input order (Quota choice). */
        createCheck: async (input, choice = {}) => CheckResponse.parse(await send(choice.maxReferences === undefined
            ? ""
            : `?maxReferences=${choice.maxReferences}`, typeof input === "string" ? { text: input } : input)).data,
        /** The acting Owner's Quota; `null` when no Quota applies. */
        getQuota: async () => {
            const response = await (options.fetch ?? globalThis.fetch)(`${options.baseUrl ?? ""}/v1/quota`, { headers: await headers() });
            const body = await response.json().catch(() => undefined);
            if (!response.ok)
                throw new ApiError(response.status, ProblemDetails.safeParse(body).data);
            return QuotaResponse.parse(body).data;
        },
        setManualOverride: (id, slot, input) => mutate(id, `references/${slot}/manual-override`, input),
        importLibrary: async (input) => {
            const response = await (options.fetch ?? globalThis.fetch)(`${options.baseUrl ?? ""}/v1/imports`, {
                method: "POST",
                headers: {
                    "content-type": "application/json",
                    ...(options.client
                        ? { "Source-Taster-Client": options.client }
                        : {}),
                    ...(options.credentials
                        ? { Authorization: `Bearer ${await options.credentials()}` }
                        : {}),
                },
                body: JSON.stringify(input),
            });
            const body = await response.json().catch(() => undefined);
            if (!response.ok)
                throw new ApiError(response.status, ProblemDetails.safeParse(body).data);
            return ImportResponse.parse(body).data;
        },
        editSelection: (checkId, input) => mutate(checkId, "selection", input),
        previewSelection: async (checkId, input) => SelectionPreviewResponse.parse(await send(`/${encodeURIComponent(checkId)}/selection/preview`, input)).data,
        saveFields: (id, slot, input) => mutate(id, `references/${slot}/revisions`, input),
        recheckReference: (id, slot, input) => mutate(id, `references/${slot}/recheck`, input),
        editReferenceList: (id, input) => mutate(id, "references", input),
    };
}
export function watchCheckEvents(checkId, options) {
    return watchContractEvents(checkId, options, "/v1", CheckEvent, isFinalEvent);
}

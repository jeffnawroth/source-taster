import { ProblemDetails, type CreateCheckRequest } from "./index.ts";
export interface SseFrame {
    id?: string;
    event?: string;
    data: string;
}
/** Splits a text/event-stream body into frames (WHATWG HTML §9.2). */
export declare function readSseFrames(body: ReadableStream<Uint8Array>): AsyncGenerator<SseFrame>;
/** A response the server will not change its mind about; do not retry. */
export declare class CheckStreamError extends Error {
    readonly status: number;
    readonly problem: ProblemDetails | undefined;
    constructor(status: number, problem: ProblemDetails | undefined);
}
/** Failed HTTP response, including a parsed Problem when the server supplied one. */
export declare class ApiError extends Error {
    readonly status: number;
    readonly problem: ProblemDetails | undefined;
    constructor(status: number, problem: ProblemDetails | undefined);
}
/** Called for every fetch/reconnect. Tokens must stay in memory. */
export type CredentialSupplier = () => Promise<string>;
export interface VerificationClientOptions {
    credentials?: CredentialSupplier;
    baseUrl?: string;
    client?: string;
    fetch?: typeof globalThis.fetch;
}
/** Transport-only API client: schemas and Problems are shared by clients. */
/** Shared fetch transport; policies and verification remain server-owned. */
export declare function createVerificationClient<T, Input = CreateCheckRequest>(options: VerificationClientOptions, prefix: string, responseSchema: {
    parse(input: unknown): {
        data: T;
    };
}): {
    createCheck: (input: string | Input) => Promise<T>;
    cancelCheck: (checkId: string) => Promise<T>;
    renewCheckLease: (checkId: string) => Promise<T>;
    getCheck: (checkId: string) => Promise<T>;
};
export interface WatchOptions<Event> {
    credentials?: CredentialSupplier;
    client?: string;
    /** Called once per event, in sequence order, without duplicates. */
    onEvent: (event: Event) => void;
    /** Origin of the API; defaults to same-origin relative URLs. */
    baseUrl?: string;
    /** Resume after this sequence number, e.g. a snapshot's lastEventSeq. */
    lastEventSeq?: number;
    signal?: AbortSignal;
    /** Delay before reconnecting after a dropped connection. */
    retryDelayMs?: number;
    fetch?: typeof globalThis.fetch;
}
/** Shared cursor/reconnect transport, with a major-specific event schema. */
export declare function watchContractEvents<Event extends {
    checkId: string;
    seq: number;
}>(checkId: string, options: WatchOptions<Event>, prefix: string, schema: {
    parse(input: unknown): Event;
}, final: (event: Event) => boolean): Promise<void>;

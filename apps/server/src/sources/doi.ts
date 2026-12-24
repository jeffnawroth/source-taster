// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  defaultSearchSettings,
  doiTracerLimits,
  normalizeIsbn,
} from "@source-taster/core";
import type {
  DataSource,
  DoiResolver,
  Evidence,
  RetrievedCandidate,
  SearchSettings,
  SourceName,
  TransportFailure,
} from "@source-taster/core";
import { z } from "zod";
import { identifierBatches, type IdentifierBatches } from "./batch.ts";
import { routesNeedingContact } from "../../ops/route-rights.mjs";
/** A request target; a JSON body makes it a POST. */
export interface SourceTarget {
  url: URL;
  json?: unknown;
}
type DailyCapReached = "daily-search-cap-reached";
export type SourceDispatch =
  { pending: Promise<Response> } | { blocked: DailyCapReached };
export interface SourcePermit {
  dispatch(
    send: (timeoutMs: number) => Promise<Response>,
  ): Promise<SourceDispatch | null>;
  release(): Promise<void>;
}
/**
 * Which bound ended a permit wait without a grant (#356): the source's own
 * wait budget (`maxWaitMs`, reported as `rate-budget`) or the Reference
 * deadline (reported as `deadline` with the bibliographic preview). The daily
 * search cap can refuse a permit before the caller enters the queue.
 */
export type PermitWaitEnd = "wait-budget" | "deadline" | DailyCapReached;
export type PermitWait =
  { permit: SourcePermit } | { permit: null; ended: PermitWaitEnd };
export interface SourceBudget {
  acquire: (
    source: SourceName,
    operation: Evidence["operation"],
    deadline: number,
    /** Ends the permit wait early (a batch handing its send to another run). */
    handover?: AbortSignal,
  ) => Promise<PermitWait>;
  defer: (source: SourceName, delayMs: number) => Promise<void>;
}
const crossrefRecord = z.object({
  DOI: z.string(),
  title: z.array(z.string()).optional(),
  author: z
    .array(
      z.object({
        family: z.string().optional(),
        given: z.string().optional(),
        name: z.string().optional(),
      }),
    )
    .optional(),
  editor: z
    .array(
      z.object({
        family: z.string().optional(),
        given: z.string().optional(),
        name: z.string().optional(),
      }),
    )
    .optional(),
  "container-title": z.array(z.string()).optional(),
  "short-container-title": z.array(z.string()).optional(),
  published: z
    .object({ "date-parts": z.array(z.array(z.number().int())) })
    .optional(),
  volume: z.string().optional(),
  issue: z.string().optional(),
  page: z.string().optional(),
  "article-number": z.string().optional(),
  type: z.string().optional(),
  ISBN: z.array(z.string()).optional(),
  publisher: z.string().optional(),
  edition: z.string().optional(),
  URL: z.string().optional(),
});
/** First pause after a 429 without Retry-After; each further one doubles. */
const rateLimitPauseMs = 1000;
export interface SourceClock {
  now: () => number;
  sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
}
export const systemSourceClock: SourceClock = {
  now: Date.now,
  sleep: (ms, signal) =>
    new Promise((resolve, reject) => {
      signal?.throwIfAborted();
      const timer = setTimeout(() => {
        signal?.removeEventListener("abort", abort);
        resolve();
      }, ms);
      function abort() {
        clearTimeout(timer);
        reject(new Error("source-operation-aborted"));
      }
      signal?.addEventListener("abort", abort, { once: true });
    }),
};
/** Shared, positive ISBN cache only. Other directives can narrow reuse or
 * require revalidation, which this cache does not perform. */
function isbnCacheUntil(headers: Headers, sentAt: number, now: number) {
  const control = headers.get("cache-control") ?? "";
  if (control.includes('"') || headers.has("vary")) return;
  const directives = control
    .toLowerCase()
    .split(",")
    .map((value) => value.trim());
  if (
    directives.some((value) =>
      /^(?:no-store|no-cache|private|s-maxage)\b/u.test(value),
    )
  )
    return;
  const ages = directives.filter((value) => /^max-age\b/u.test(value));
  const maxAge = ages.length === 1 && /^max-age=(\d+)$/u.exec(ages[0]!);
  const age = headers.get("age") ?? "0";
  const date = headers.get("date");
  if (!maxAge || !/^\d+$/u.test(age)) return;
  const freshFor = 1000 * (Number(maxAge[1]) - Number(age));
  if (!Number.isFinite(freshFor) || freshFor <= 0) return;
  const expires = Math.min(
    sentAt + freshFor,
    date === null ? Infinity : Date.parse(date) + Number(maxAge[1]) * 1000,
    now + 5 * 60 * 1000,
  );
  return expires > now ? expires : undefined;
}
export function createDoiAdapters(options: {
  bookMetadata?: boolean;
  resolverBase: string;
  crossrefBase: string;
  openalexBase?: string;
  budget: SourceBudget;
  /** The DOI tracer keeps the defaults; bibliographic search passes Operator settings. */
  settings?: SearchSettings;
  /** The DOI tracer reports a timeout as request-unavailable; search names it. */
  timeoutReason?: TransportFailure;
  /**
   * How a permit wait cut by the Reference deadline is reported. The DOI
   * tracer keeps `rate-budget`; bibliographic search names it `deadline` (#356).
   */
  permitDeadlineReason?: "rate-budget" | "deadline";
  clock?: SourceClock;
  signal?: AbortSignal;
  dispatch?: (
    send: () => Promise<SourceDispatch | null>,
  ) => Promise<SourceDispatch | null>;
  /** Operator contact in the User-Agent to Crossref and the routes that ask for it (#299, #481). */
  userAgentContact?: string;
  googleBooksAllowed?: (deadline: number) => Promise<boolean>;
  googlebooksApiKey?: string;
  openlibraryContact?: string;
  beforeRequest?: (source: SourceName) => Promise<void>;
  /** Process-wide identifier batches shared by concurrent runs. */
  batches?: IdentifierBatches;
}) {
  const clock = options.clock ?? systemSourceClock;
  const settings = options.settings ?? defaultSearchSettings;
  const batches = options.batches ?? identifierBatches();
  /**
   * One source call. A target function is evaluated once, when the first
   * attempt is sent, so a batch chooses its identifiers at permit grant; a
   * retry sends the same target. A handover ends the call with its reason
   * until the target is sent, never after.
   */
  async function request(
    source: SourceName,
    to: URL | (() => SourceTarget),
    deadline: number,
    operation: Evidence["operation"] = "doi",
    format: "json" | "atom" = "json",
    handover?: AbortSignal,
  ): Promise<{ body?: unknown; evidence: Evidence; cacheUntil?: number }> {
    const began = clock.now();
    let target: SourceTarget | undefined;
    const handedOver = () => target === undefined && !!handover?.aborted;
    let attempts = 0,
      status: number | undefined,
      body: unknown,
      cacheUntil: number | undefined,
      reasonDetail: DailyCapReached | undefined,
      reason = "deadline";
    // Counted apart: a 429 without Retry-After says the shared rate was too
    // high, not that this request failed (#524).
    const rateLimitRetries = settings.sources[source].rateLimitRetries ?? 0;
    let failures = 0,
      rateLimited = 0;
    while (failures <= settings.maxRetries) {
      options.signal?.throwIfAborted();
      if (handedOver()) handover!.throwIfAborted();
      if (clock.now() >= deadline) break;
      await options.beforeRequest?.(source);
      options.signal?.throwIfAborted();
      const wait = await options.budget.acquire(
        source,
        operation,
        deadline,
        target === undefined ? handover : undefined,
      );
      if (!wait.permit) {
        if (wait.ended === "daily-search-cap-reached")
          reasonDetail = wait.ended;
        reason =
          wait.ended === "deadline"
            ? (options.permitDeadlineReason ?? "rate-budget")
            : "rate-budget";
        break;
      }
      const permit = wait.permit;
      let sentAt = began;
      let retry = false,
        delay = 0,
        backedOff = false;
      const requestAbort = new AbortController();
      let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
      let requestTimer: ReturnType<typeof setTimeout> | undefined;
      const cancelRequest = () => {
        requestAbort.abort(options.signal?.reason);
        void reader?.cancel(requestAbort.signal.reason).catch(() => {});
      };

      try {
        if (clock.now() >= deadline) {
          reason = "deadline";
          break;
        }
        options.signal?.throwIfAborted();
        await options.beforeRequest?.(source);
        if (
          source === "googlebooks" &&
          !(await options.googleBooksAllowed?.(deadline))
        ) {
          options.signal?.throwIfAborted();
          reason = "request-unavailable";
          break;
        }
        // The last point to hand over: dispatch consumes the permit's slot.
        if (handedOver()) handover!.throwIfAborted();
        const send = (timeoutMs: number) => {
          attempts++;
          sentAt = clock.now();
          status = undefined;
          options.signal?.throwIfAborted();
          options.signal?.addEventListener("abort", cancelRequest, {
            once: true,
          });
          // Own the timeout until body completion, rather than relying on a
          // fetch/timeout signal whose lifetime can end with response headers.
          requestTimer = setTimeout(
            () => {
              requestAbort.abort(
                new DOMException("Source request timed out", "TimeoutError"),
              );
              // Also cancel the owned reader: fetch's signal alone may no longer
              // interrupt a body after headers/Request collection in Node.
              void reader?.cancel(requestAbort.signal.reason).catch(() => {});
            },
            Math.max(1, timeoutMs),
          );
          target ??= typeof to === "function" ? to() : { url: to };
          const pending = fetch(target.url, {
            ...(target.json === undefined
              ? {}
              : { method: "POST", body: JSON.stringify(target.json) }),
            headers: {
              accept:
                format === "atom" ? "application/atom+xml" : "application/json",
              ...(target.json === undefined
                ? {}
                : { "content-type": "application/json" }),
              ...(source === "googlebooks" && options.googlebooksApiKey
                ? { "x-goog-api-key": options.googlebooksApiKey }
                : {}),
              "user-agent": `Source-Taster/0.0.0 (${
                source === "openlibrary" && options.openlibraryContact
                  ? options.openlibraryContact
                  : options.userAgentContact && source === "crossref"
                    ? // Crossref's polite pool (ADR-0007) asks for a mailto.
                      `mailto:${options.userAgentContact}`
                    : options.userAgentContact &&
                        routesNeedingContact([source]).length
                      ? options.userAgentContact
                      : "citation verification"
              })`,
            },
            redirect: "error",
            signal: requestAbort.signal,
          }).then((response) => {
            // Own the reader as soon as headers arrive, even if releasing the
            // invocation guard is delayed. The timer can then cancel body I/O.
            reader = response.body?.getReader();
            if (requestAbort.signal.aborted) {
              void reader?.cancel(requestAbort.signal.reason).catch(() => {});
              requestAbort.signal.throwIfAborted();
            }
            return response;
          });
          // A response can fail while the short invocation guard is releasing.
          // Keep the rejection observed; the adapter still classifies it below.
          void pending.catch(() => {});
          return pending;
        };
        const invoke = () => permit.dispatch(send);
        const dispatched = await (options.dispatch
          ? options.dispatch(invoke)
          : invoke());
        if (!dispatched) {
          // Pacing/cooldown can change during authority checks. Reacquire
          // outside the Owner guard; no HTTP attempt has been consumed.
          attempt--;
          continue;
        }
        if ("blocked" in dispatched) {
          reason = "rate-budget";
          reasonDetail = dispatched.blocked;
          break;
        }
        const response = await dispatched.pending;
        status = response.status;
        // Bound streaming bytes after decompression as well as the declared wire size.
        if (
          Number(response.headers.get("content-length") ?? 0) >
          doiTracerLimits.maxResponseBytes
        ) {
          await reader?.cancel();
          reason = "response-size";
          break;
        }
        requestAbort.signal.throwIfAborted();
        const chunks: Uint8Array[] = [];
        let length = 0;
        if (reader)
          for (;;) {
            const next = await reader.read();
            if (next.done) break;
            length += next.value.length;
            if (length > doiTracerLimits.maxResponseBytes) {
              await reader.cancel();
              throw new Error("response-size");
            }
            chunks.push(next.value);
          }
        requestAbort.signal.throwIfAborted();
        const bytes = new Uint8Array(length);
        let offset = 0;
        for (const chunk of chunks) {
          bytes.set(chunk, offset);
          offset += chunk.length;
        }
        if (clock.now() >= deadline) {
          body = undefined;
          reason = "deadline";
          break;
        }
        options.signal?.throwIfAborted();
        let responseBody: unknown;
        try {
          const text = new TextDecoder().decode(bytes);
          responseBody = format === "atom" ? text : JSON.parse(text);
        } catch {
          responseBody = undefined;
        }
        if (response.ok || response.status === 404) {
          // Only a completed response from this attempt can supply evidence.
          // Error-response payloads must not survive into a later retry.
          body = responseBody;
          if (
            source === "googlebooks" &&
            operation === "isbn" &&
            status === 200
          )
            cacheUntil = isbnCacheUntil(response.headers, sentAt, clock.now());
          reason = "response";
          break;
        }
        const after = response.headers.get("retry-after");
        if ((response.status === 429 || response.status >= 500) && after) {
          const seconds = Number(after);
          delay = /^\d+(?:\.\d+)?$/u.test(after)
            ? Math.ceil(seconds * 1000)
            : Math.max(0, Date.parse(after) - clock.now());
          if (Number.isFinite(delay)) await options.budget.defer(source, delay);
          retry = Number.isFinite(delay) && delay <= settings.retryAfterMaxMs;
        } else if (response.status >= 500) retry = true;
        else if (response.status === 429 && rateLimitRetries > 0) {
          // The pause holds back every worker's calls to this source, also
          // after the last retry.
          backedOff = true;
          retry = rateLimited < rateLimitRetries;
          delay =
            rateLimitPauseMs *
            2 ** Math.min(rateLimited++, rateLimitRetries - 1);
          await options.budget.defer(source, delay);
        }
        reason = response.status === 429 ? "rate-budget" : "http-error";
      } catch (error) {
        options.signal?.throwIfAborted();
        if (handedOver()) throw error;
        retry =
          (error instanceof Error && error.name === "TimeoutError") ||
          (requestAbort.signal.reason instanceof DOMException &&
            requestAbort.signal.reason.name === "TimeoutError");
        reason =
          error instanceof Error && error.message === "response-size"
            ? "response-size"
            : retry
              ? (options.timeoutReason ?? "request-unavailable")
              : "request-unavailable";
      } finally {
        clearTimeout(requestTimer);
        options.signal?.removeEventListener("abort", cancelRequest);
        requestAbort.abort();
        await reader?.cancel().catch(() => {});
        await permit.release();
      }
      if (!backedOff) failures++;
      if (!retry || clock.now() + delay >= deadline) break;
      if (delay && failures <= settings.maxRetries) {
        await clock.sleep(delay, options.signal);
      }
    }
    return {
      body,
      ...(cacheUntil === undefined ? {} : { cacheUntil }),
      evidence: {
        source,
        operation,
        outcome: "unavailable",
        reason,
        ...(reasonDetail ? { reasonDetail } : {}),
        ...(status === undefined ? {} : { status }),
        durationMs: clock.now() - began,
        attempts,
        observedAt: new Date(clock.now()).toISOString(),
        ...(body === undefined || source === "googlebooks"
          ? {}
          : { raw: body }),
      },
    };
  }
  const resolver: DoiResolver = {
    resolve: async (doi, deadline) => {
      const { body, evidence } = await request(
        "doi.org",
        new URL(
          `/api/handles/${encodeURIComponent(doi)}`,
          options.resolverBase,
        ),
        deadline,
      );
      const parsed = z
        .object({
          responseCode: z.number().int(),
          handle: z.string().optional(),
        })
        .safeParse(body);
      if (
        parsed.success &&
        evidence.reason === "response" &&
        parsed.data.responseCode === 1 &&
        evidence.status === 200 &&
        parsed.data.handle?.toLowerCase() === doi
      )
        return { ...evidence, outcome: "exists", reason: undefined };
      if (
        parsed.success &&
        evidence.reason === "response" &&
        parsed.data.responseCode === 100 &&
        parsed.data.handle?.toLowerCase() === doi &&
        (evidence.status === 200 || evidence.status === 404)
      )
        return { ...evidence, outcome: "nonexistent", reason: undefined };
      return {
        ...evidence,
        reason:
          evidence.reason === "response"
            ? "invalid-resolver-response"
            : evidence.reason,
      };
    },
  };
  function project(
    body: unknown,
    origin: RetrievedCandidate["origin"],
    observedAt: string,
  ): RetrievedCandidate | null {
    const parsed = crossrefRecord.safeParse(body);
    if (!parsed.success) return null;
    const m = parsed.data;
    const date = m.published?.["date-parts"][0];
    const isbns = [
      ...new Set(
        (m.ISBN ?? []).map(normalizeIsbn).filter((v): v is string => !!v),
      ),
    ];
    return {
      id: m.DOI.toLowerCase(),
      source: "crossref",
      origin,
      retrievedAt: observedAt,
      raw: body,
      csl: {
        ...(options.bookMetadata
          ? {
              ...(m.type
                ? {
                    type:
                      (
                        {
                          "book-chapter": "chapter",
                          "book-section": "chapter",
                          "book-part": "chapter",
                          "reference-entry": "chapter",
                          "reference-book": "book",
                          "edited-book": "book",
                          monograph: "book",
                          "book-set": "book",
                          "book-series": "book",
                          "journal-article": "article-journal",
                        } as Record<string, string>
                      )[m.type] ?? m.type,
                  }
                : {}),
              ...(isbns.length === 1 ? { ISBN: isbns[0] } : {}),
              ...(m.publisher ? { publisher: m.publisher } : {}),
              ...(m.edition ? { edition: m.edition } : {}),
            }
          : {}),
        ...(m.type === "edited-book" ? { type: "book" } : {}),
        DOI: m.DOI,
        ...(m.title?.[0] ? { title: m.title[0] } : {}),
        ...(m.author
          ? {
              author: m.author.map((a) =>
                a.name
                  ? { literal: a.name }
                  : { family: a.family, given: a.given },
              ),
            }
          : {}),
        ...(m.editor
          ? {
              editor: m.editor.map((a) =>
                a.name
                  ? { literal: a.name }
                  : { family: a.family, given: a.given },
              ),
            }
          : {}),
        ...(m["container-title"]?.[0]
          ? { "container-title": m["container-title"][0] }
          : {}),
        ...(m["short-container-title"]?.[0]
          ? { "container-title-short": m["short-container-title"][0] }
          : {}),
        ...(date?.[0]
          ? {
              issued: {
                literal: date
                  .map((p, i) => (i ? String(p).padStart(2, "0") : String(p)))
                  .join("-"),
              },
            }
          : {}),
        ...(m.volume ? { volume: m.volume } : {}),
        ...(m.issue ? { issue: m.issue } : {}),
        ...(m.page ? { page: m.page } : {}),
        ...(m["article-number"]
          ? { "article-number": m["article-number"] }
          : {}),
        ...(m.URL ? { URL: m.URL } : {}),
      },
    };
  }
  const source: DataSource = {
    lookupDoi: async (doi, deadline) => {
      const { body, evidence } = await request(
        "crossref",
        new URL(`/works/${encodeURIComponent(doi)}`, options.crossrefBase),
        deadline,
      );
      if (evidence.status === 404 && evidence.reason === "response")
        return {
          evidence: {
            ...evidence,
            outcome: "no-record",
            reason: "not-in-crossref",
          },
        };
      const parsed = z.object({ message: z.unknown() }).safeParse(body);
      const candidate = parsed.success
        ? project(parsed.data.message, "doi", evidence.observedAt)
        : null;
      if (
        evidence.status !== 200 ||
        evidence.reason !== "response" ||
        !candidate
      )
        return {
          evidence: {
            ...evidence,
            reason:
              evidence.reason === "response"
                ? "invalid-metadata"
                : evidence.reason,
          },
        };
      if (candidate.id !== doi)
        return {
          evidence: {
            ...evidence,
            outcome: "unavailable",
            reason: "identifier-mismatch",
          },
        };
      return {
        candidate,
        evidence: { ...evidence, outcome: "candidate", reason: undefined },
      };
    },
    findIntended: async (reference, deadline) => {
      const url = new URL("/works", options.crossrefBase);
      url.searchParams.set(
        "query.bibliographic",
        [
          reference.title,
          ...(reference.author ?? []).map(
            (a) => a.literal ?? [a.given, a.family].filter(Boolean).join(" "),
          ),
          reference.issued?.literal,
        ]
          .filter(Boolean)
          .join(" "),
      );
      url.searchParams.set("rows", "5");
      const { body, evidence } = await request(
        "crossref",
        url,
        deadline,
        "combined",
      );
      const parsed = z
        .object({ message: z.object({ items: z.array(z.unknown()) }) })
        .safeParse(body);
      if (
        evidence.status !== 200 ||
        evidence.reason !== "response" ||
        !parsed.success
      )
        return {
          candidates: [],
          evidence: { ...evidence, reason: "probe-unavailable" },
        };
      // Exactly the first provider-ranked combined Candidate is evaluated. No
      // pagination, refill request or unbounded search in the DOI tracer.
      const first = parsed.data.message.items[0];
      const candidate =
        first === undefined
          ? null
          : project(first, "combined", evidence.observedAt);
      if (first !== undefined && !candidate)
        return {
          candidates: [],
          evidence: { ...evidence, reason: "invalid-metadata" },
        };
      return {
        candidates: candidate ? [candidate] : [],
        evidence: {
          ...evidence,
          outcome: candidate ? "candidate" : "no-record",
          reason: undefined,
        },
      };
    },
  };
  /**
   * An identifier lookup sent in a shared batch (ADR-0007). The run records
   * its own source progress before joining; the batch is sent by one member.
   */
  async function batched(
    source: SourceName,
    operation: Evidence["operation"],
    value: string,
    deadline: number,
    untilSend: boolean,
    target: (ids: string[]) => SourceTarget,
    format: "json" | "atom" = "json",
  ) {
    const { batchSize = 1, batchWindowMs = 0 } = settings.sources[source];
    options.signal?.throwIfAborted();
    await options.beforeRequest?.(source);
    return batches.join(
      source,
      { size: batchSize, windowMs: batchWindowMs, untilSend },
      {
        value,
        operation,
        deadline,
        clock,
        ...(options.signal ? { signal: options.signal } : {}),
        carry: (ids, carrierDeadline, handover) =>
          request(
            source,
            () => target(ids()),
            carrierDeadline,
            operation,
            format,
            handover,
          ),
      },
    );
  }
  return { resolver, source, request, batched, project };
}

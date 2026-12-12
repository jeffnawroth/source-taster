// SPDX-License-Identifier: AGPL-3.0-or-later
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { AiOutput as Output } from "@source-taster/contract-verification/ai";
import {
  structureSelection,
  ReferenceLimitExceeded,
  type Csl,
  type Span,
  type StructuredReference,
  type Structuring,
  type StructuringResult,
} from "@source-taster/core";
import type { ExtractionPort } from "./port.ts";
import { MonthlyAiCapReached } from "./budget.ts";

export class InvalidAiOutput extends Error {}
export const aiRoutingVersion = "parser-first-482-1";
const monthlyCapReason = "monthly-cap-reached" as const;
type FailureReason = NonNullable<
  StructuringResult["ai"]
>["fallbacks"][number]["reason"];
export function configurationId(port: ExtractionPort) {
  return `ai-sha256:${createHash("sha256").update(JSON.stringify(port.configuration)).digest("hex")}`;
}
function validSpan(span: Span, start: number, end: number) {
  return (
    Number.isSafeInteger(span.start) &&
    Number.isSafeInteger(span.end) &&
    span.start >= start &&
    span.end > span.start &&
    span.end <= end
  );
}
/** Never normalize or substitute AI text: accept exact UTF-16 spans only. */
export function ground(
  input: string,
  output: unknown,
  parser: Structuring,
  configuration: string,
): StructuredReference[] {
  if (JSON.stringify(output)?.length > 1_048_576) throw new InvalidAiOutput();
  const parsed = Output.safeParse(output);
  if (!parsed.success) throw new InvalidAiOutput();
  const ordered = [...parsed.data.references].sort(
    (a, b) => a.span.start - b.span.start || a.span.end - b.span.end,
  );
  for (let i = 1; i < ordered.length; i++)
    if (ordered[i]!.span.start < ordered[i - 1]!.span.end)
      throw new InvalidAiOutput();
  return ordered.flatMap((item) => {
    if (
      !validSpan(item.span, 0, input.length) ||
      input.slice(item.span.start, item.span.end) !== item.originalText
    )
      throw new InvalidAiOutput();
    // Supplied offsets must be in the Reference, even for rejected fields.
    for (const span of Object.values(item.spans))
      if (!validSpan(span, item.span.start, item.span.end))
        throw new InvalidAiOutput();
    const baseline = parser.structure(item.originalText);
    const csl: Csl = {};
    const fieldSources: StructuredReference["fieldSources"] = {};
    const proposals: NonNullable<StructuredReference["ai"]>["proposals"] = [];
    const changedFields: string[] = [];
    const leaves = (key: string, value: unknown): [string, string][] => {
      if (typeof value === "string") return [[key, value]];
      if (Array.isArray(value))
        return value.flatMap((v, i) => leaves(`${key}.${i}`, v));
      if (value && typeof value === "object")
        return Object.entries(value).flatMap(([k, v]) =>
          leaves(key === "issued" ? key : `${key}.${k}`, v),
        );
      return [];
    };
    for (const [field, value] of Object.entries(item.csl)) {
      const parts = leaves(field, value);
      if (
        field !== "type" &&
        (!parts.length ||
          parts.some(([key, raw]) => {
            const span = item.spans[key];
            return !span || input.slice(span.start, span.end) !== raw;
          }))
      ) {
        proposals.push({ field, value, reason: "ungrounded" });
        continue;
      }
      Object.assign(csl, { [field]: value });
      for (const [key, raw] of parts)
        fieldSources[key] = {
          raw,
          provenance: "ai",
          ...(item.spans[key] ? { span: item.spans[key] } : {}),
        };
      // Composite display sources are exact only where the provider supplied one.
      if (!(field in fieldSources))
        fieldSources[field] = {
          provenance: "ai",
          raw: parts.map(([, raw]) => raw).join("; "),
        };
      if (
        !isDeepStrictEqual(
          baseline.references[0]?.csl[field as keyof Csl],
          value,
        )
      )
        changedFields.push(field);
    }
    return [
      {
        originalText: item.originalText,
        span: item.span,
        csl,
        fieldSources,
        structuring: { path: "ai" as const, version: configuration },
        ai: {
          configuration,
          notice: "ai-can-be-wrong" as const,
          proposals,
          changedFields,
        },
      },
    ];
  });
}
function shift(
  reference: StructuredReference,
  offset: number,
): StructuredReference {
  const span = (s: Span) => ({ start: s.start + offset, end: s.end + offset });
  return {
    ...reference,
    span: span(reference.span),
    fieldSources: Object.fromEntries(
      Object.entries(reference.fieldSources).map(([key, source]) => [
        key,
        { ...source, ...(source.span ? { span: span(source.span) } : {}) },
      ]),
    ),
  };
}
export async function extractText(options: {
  text: string;
  regions?: Span[];
  parser: Structuring;
  limit: number;
  port: ExtractionPort;
  signal: AbortSignal;
  authorize(this: void): Promise<void>;
}): Promise<StructuringResult> {
  const { text, regions, parser, limit, port, signal, authorize } = options;
  const size = port.configuration?.chunkSize ?? 0;
  if (!port.extractSpans || size < 64 || size > 65_536)
    throw new InvalidAiOutput();
  const baseline = regions
    ? structureSelection(parser, text, regions, limit)
    : parser.structure(text);
  if (baseline.references.length > limit)
    throw new ReferenceLimitExceeded(limit);

  const references = baseline.references.map((reference) => ({
    ...reference,
    structuring: {
      ...reference.structuring,
      version: `${reference.structuring.version}/${aiRoutingVersion}`,
    },
  }));
  const needsExtraction = ({ csl }: StructuredReference) =>
    !csl.title?.trim() ||
    (!csl.author?.some((name) => name.family?.trim()) &&
      !csl["container-title"]?.trim() &&
      !csl["container-title-short"]?.trim());
  const candidates = [
    ...references.filter(needsExtraction).map((reference) => ({
      span: reference.span,
      reference,
    })),
    ...baseline.rejected.map(({ span }) => ({ span, reference: undefined })),
  ].sort((a, b) => a.span.start - b.span.start);
  const patches = new Map<Span, StructuredReference[]>();
  const capped = new Set<Span>();
  const failures = new Map<Span, FailureReason>();
  const oversized = text.length > 20_971_520 || candidates.length > 2048;
  const stop = new AbortController();
  const requestTimeout = AbortSignal.timeout(60_000);
  const deadline = AbortSignal.any([signal, stop.signal, requestTimeout]);
  const version = `${configurationId(port)}/${aiRoutingVersion}`;
  let cursor = 0;
  let count = references.length;
  let outputBytes = 0;
  async function extractCandidate({
    span,
    reference,
  }: (typeof candidates)[number]) {
    const input = text.slice(span.start, span.end);
    let reason: FailureReason = "invalid-output";
    for (
      let attempt = 0;
      attempt < 2 && !oversized && input.length <= size;
      attempt++
    ) {
      signal.throwIfAborted();
      stop.signal.throwIfAborted();
      await authorize();
      if (requestTimeout.aborted) {
        reason = "timeout";
        break;
      }
      const abort = AbortSignal.any([deadline, AbortSignal.timeout(15_000)]);
      let remove = () => {};
      try {
        const stopped = new Promise<never>((_, reject) => {
          const onAbort = () => reject(new Error("ai-request-aborted"));
          abort.addEventListener("abort", onAbort, { once: true });
          remove = () => abort.removeEventListener("abort", onAbort);
        });
        const output = await Promise.race([
          port.extractSpans!(input, abort),
          stopped,
        ]);
        outputBytes += Buffer.byteLength(JSON.stringify(output) ?? "");
        if (outputBytes > 16_777_216) throw new InvalidAiOutput();
        const grounded = ground(input, output, parser, version).map((r) =>
          shift(r, span.start),
        );
        if (reference) {
          // A parser Reference keeps its passage and original boundaries.
          if (grounded.length !== 1) throw new InvalidAiOutput();
          const extracted = grounded[0]!;
          const { authorsTruncated, ...accepted } = reference;
          const replacedFields = Object.keys(extracted.csl);
          const retainedSources = Object.fromEntries(
            Object.entries(reference.fieldSources).filter(
              ([path]) => !replacedFields.includes(path.split(".")[0]!),
            ),
          );
          patches.set(span, [
            {
              ...accepted,
              ...(authorsTruncated && !replacedFields.includes("author")
                ? { authorsTruncated }
                : {}),
              csl: { ...reference.csl, ...extracted.csl },
              fieldSources: { ...retainedSources, ...extracted.fieldSources },
              structuring: extracted.structuring,
              ai: extracted.ai,
            },
          ]);
        } else if (grounded.length) {
          count += grounded.length;
          if (count > limit) throw new ReferenceLimitExceeded(limit);
          patches.set(span, grounded);
        }
        return;
      } catch (error) {
        signal.throwIfAborted();
        stop.signal.throwIfAborted();
        if (error instanceof ReferenceLimitExceeded) throw error;
        if (error instanceof MonthlyAiCapReached) {
          capped.add(span);
          return;
        }
        reason =
          abort.aborted ||
          (error instanceof Error && error.name === "TimeoutError")
            ? "timeout"
            : error instanceof InvalidAiOutput
              ? "invalid-output"
              : "provider-unavailable";
      } finally {
        remove();
      }
    }
    failures.set(span, reason);
  }
  await Promise.all(
    Array.from({ length: Math.min(3, candidates.length) }, async () => {
      for (;;) {
        const candidate = candidates[cursor++];
        if (!candidate) return;
        await extractCandidate(candidate);
      }
    }),
  ).catch((error: unknown) => {
    stop.abort();
    throw error;
  });
  signal.throwIfAborted();
  stop.signal.throwIfAborted();
  await authorize();
  const accepted = [
    ...references.flatMap((reference) => {
      if (capped.has(reference.span)) {
        const structuring = {
          ...reference.structuring,
          fallbackReason: monthlyCapReason,
        };
        return [{ ...reference, structuring }];
      }
      return patches.get(reference.span) ?? [reference];
    }),
    ...baseline.rejected.flatMap(({ span }) => patches.get(span) ?? []),
  ].sort((a, b) => a.span.start - b.span.start);
  return {
    ...baseline,
    references: accepted,
    rejected: baseline.rejected
      .filter(({ span }) => !patches.has(span))
      .map((item) =>
        capped.has(item.span)
          ? { ...item, aiFallbackReason: monthlyCapReason }
          : item,
      ),
    guidance: accepted.length ? null : "no-references",
    ai: {
      reason: null,
      upgrade: false,
      fallbacks: candidates.flatMap(({ span }) => {
        const reason = failures.get(span);
        return reason ? [{ span, reason }] : [];
      }),
    },
  };
}

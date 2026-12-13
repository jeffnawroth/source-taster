// SPDX-License-Identifier: AGPL-3.0-or-later
import { z } from "zod";
import type { Db } from "../db/prisma.ts";
import { budgetExtraction } from "./budget.ts";
import { createParser } from "@source-taster/core";
import { AiConfiguration } from "../quality/extraction.ts";
import {
  boundedJson,
  outputSchema,
  projection,
  prompt,
} from "./exact-spans.ts";
import type { ExtractionPort } from "./port.ts";
import { configurationId, ground, InvalidAiOutput } from "./structuring.ts";

export const ionosPromptVersion = "ionos-exact-spans/1";
export const ionosSchemaVersion = "exact-spans/1";
export const ionosBerlinBaseUrl =
  "https://openai.inference.de-txl.ionos.com/v1";
const maxTokens = 4096;
const timeoutMs = 15_000;
const defaultSpend = {
  monthlyCapCents: 500,
  // Published net rates (€0.10 / €0.15 per million) including 19% German VAT.
  inputMicroEurosPerMillion: 119_000,
  outputMicroEurosPerMillion: 178_500,
};
const Usage = z.object({
  prompt_tokens: z.number().int().nonnegative(),
  completion_tokens: z.number().int().nonnegative(),
  total_tokens: z.number().int().nonnegative(),
});
const Envelope = z.object({ usage: Usage });
const Completion = z.object({
  model: z.string(),
  choices: z
    .array(
      z.object({
        finish_reason: z.literal("stop"),
        message: z.object({
          role: z.literal("assistant"),
          content: z.string(),
          refusal: z.null().optional(),
          tool_calls: z.union([z.null(), z.tuple([])]).optional(),
        }),
      }),
    )
    .length(1),
});
function chatEndpoint(baseUrl: string, mode: AiConfiguration["mode"]) {
  const url = URL.parse(baseUrl);
  if (
    !url ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !["/v1", "/v1/"].includes(url.pathname) ||
    (mode === "live"
      ? url.origin !== new URL(ionosBerlinBaseUrl).origin
      : !(url.protocol === "http:" && url.hostname === "127.0.0.1"))
  )
    throw new Error("ineligible-ionos-endpoint");
  return new URL("/v1/chat/completions", url);
}
export function ionosExtraction(options: {
  configuration: AiConfiguration;
  baseUrl: string;
  db?: Db;
  environment?: NodeJS.ProcessEnv;
}): ExtractionPort {
  if (options.configuration.mode === "live" && !options.db)
    throw new Error("ai-spend-configuration-unavailable");
  const configuration = AiConfiguration.parse({
    ...options.configuration,
    ...(options.db
      ? { spend: options.configuration.spend ?? defaultSpend }
      : {}),
  });
  if (
    configuration.providerPath !== "ionos-ai-model-hub" ||
    // Refused in live mode on purpose: the served ID is undated until IONOS
    // confirms a dated pin (docs/research/482-ai-provider-eligibility.md, item 4).
    (configuration.mode === "live" &&
      configuration.modelId === "Qwen/Qwen3.5-9B") ||
    configuration.region !== "de-txl" ||
    configuration.processingAndStorageCountries.some(
      (country) => country !== "DE",
    ) ||
    configuration.promptVersion !== ionosPromptVersion ||
    configuration.schemaVersion !== ionosSchemaVersion ||
    configuration.chunkSize < 64 ||
    configuration.chunkSize > 65_536 ||
    configuration.sampling.maxTokens !== maxTokens ||
    configuration.sampling.temperature !== 0 ||
    configuration.sampling.reasoningEffort !== "none" ||
    Object.keys(configuration.sampling).length !== 3
  )
    throw new Error("ineligible-ionos-configuration");

  const endpoint = chatEndpoint(options.baseUrl, configuration.mode);
  const environment = options.environment ?? process.env;
  const port: ExtractionPort = {
    configuration,
    model: configuration.modelId,
    async extractSpans(input, signal, report) {
      if (input.length > configuration.chunkSize) throw new InvalidAiOutput();
      const token = environment.SOURCE_TASTER_IONOS_API_TOKEN;
      if (!token || !/^[\x21-\x7e]+$/u.test(token))
        throw new Error("ionos-credential-unavailable");
      const bounded = AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]);
      let body: unknown;
      try {
        const response = await fetch(endpoint, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            accept: "application/json",
            authorization: `Bearer ${token}`,
          },
          cache: "no-store",
          redirect: "error",
          signal: bounded,
          body: JSON.stringify({
            model: configuration.modelId,
            stream: false,
            n: 1,
            temperature: 0,
            max_tokens: maxTokens,
            reasoning_effort: "none",
            messages: [
              { role: "system", content: prompt },
              { role: "user", content: input },
            ],
            response_format: {
              type: "json_schema",
              json_schema: {
                name: "exact_reference_spans",
                strict: true,
                schema: outputSchema,
              },
            },
          }),
        });
        body = await boundedJson(response, 1_048_576, bounded);
      } catch (error) {
        const abortReason: unknown = bounded.reason;
        if (
          abortReason instanceof DOMException &&
          abortReason.name === "TimeoutError"
        )
          throw new DOMException("ionos-timeout", "TimeoutError");
        if (error instanceof InvalidAiOutput) throw error;
        // The original transport exception may contain provider or credential data.
        // eslint-disable-next-line preserve-caught-error
        throw new Error("ionos-unavailable");
      }
      const reported = Envelope.safeParse(body);
      if (!reported.success) throw new InvalidAiOutput();
      const { prompt_tokens, completion_tokens, total_tokens } =
        reported.data.usage;
      if (prompt_tokens + completion_tokens !== total_tokens)
        throw new InvalidAiOutput();
      report?.usage({
        inputTokens: prompt_tokens,
        outputTokens: completion_tokens,
      });
      const completion = Completion.safeParse(body);
      if (
        !completion.success ||
        completion.data.model !== configuration.modelId
      )
        throw new InvalidAiOutput();
      const content = completion.data.choices[0]!.message.content;
      let output: unknown;
      try {
        output = JSON.parse(content);
        if (JSON.stringify(output).includes(token)) throw new InvalidAiOutput();
      } catch {
        throw new InvalidAiOutput();
      }
      return projection(output);
    },
    async extract(input, signal = AbortSignal.timeout(timeoutMs)) {
      return ground(
        input,
        await port.extractSpans!(input, signal),
        createParser(),
        configurationId(port),
      ).map((r) => r.csl);
    },
  };
  if (options.db)
    budgetExtraction(port, options.db, {
      // The documented maximum context of the Qwen3.5-9B model card, including
      // overhead. No dated checkpoint is pinned yet (see the live-mode refusal above).
      inputTokens: 262_144,
      outputTokens: maxTokens,
      timeoutMs,
    });
  return port;
}

// SPDX-License-Identifier: AGPL-3.0-or-later
// Provider transport, not model selection or legal/provider qualification.
import { z } from "zod";
import type { Db } from "../db/prisma.ts";
import { budgetExtraction } from "./budget.ts";
import { createParser } from "@source-taster/core";
import {
  boundedJson,
  outputSchema,
  projection,
  prompt,
} from "./exact-spans.ts";
import { AiConfiguration } from "../quality/extraction.ts";
import { configurationId, ground, InvalidAiOutput } from "./structuring.ts";
import type { ExtractionPort } from "./port.ts";

export const bedrockPromptVersion = "bedrock-exact-spans/1";
export const bedrockSchemaVersion = "exact-spans/1";
export function bedrockExtraction(options: {
  configuration: AiConfiguration;
  db?: Db;
  /** Server-held, short-lived AWS bearer credential; never a client/BYOK secret. */
  bearerToken(): Promise<string>;
  /** External HTTP edge only; production uses native fetch and fixed origins. */
  fetch?: typeof fetch;
}): ExtractionPort {
  const configuration = AiConfiguration.parse(options.configuration);
  if (
    configuration.providerPath !== "amazon-bedrock-eu" ||
    configuration.region !== "eu-central-1" ||
    !/^eu\.anthropic\.[a-z0-9.-]+-20\d{6}-v\d+:\d+$/u.test(
      configuration.modelId,
    ) ||
    configuration.promptVersion !== bedrockPromptVersion ||
    configuration.schemaVersion !== bedrockSchemaVersion ||
    configuration.chunkSize < 64 ||
    configuration.chunkSize > 65_536 ||
    configuration.sampling.temperature !== 0 ||
    configuration.sampling.maxTokens !== 8192 ||
    Object.keys(configuration.sampling).length !== 2
  )
    throw new Error("ineligible-bedrock-configuration");
  const send = options.fetch ?? fetch;
  const port: ExtractionPort = {
    model: configuration.modelId,
    configuration,
    async extractSpans(input, signal, report) {
      if (input.length > configuration.chunkSize) throw new InvalidAiOutput();
      const bounded = AbortSignal.any([signal, AbortSignal.timeout(180_000)]);
      bounded.throwIfAborted();
      const token = await options.bearerToken();
      if (!token || /[\r\n]/u.test(token))
        throw new Error("bedrock-credential-unavailable");
      const headers = {
        "content-type": "application/json",
        accept: "application/json",
        authorization: `Bearer ${token}`,
      };
      // Retention is account/Region configuration, not an InvokeModel body
      // property. Re-read it before every dispatch; never write provider policy.
      // Qualification must additionally prove an SCP preventing policy drift.
      const retention = await boundedJson(
        await send(
          "https://bedrock.eu-central-1.amazonaws.com/data-retention",
          { headers, redirect: "error", cache: "no-store", signal: bounded },
        ),
        4096,
        bounded,
      );
      if (
        !retention ||
        typeof retention !== "object" ||
        !("mode" in retention) ||
        retention.mode !== "none"
      )
        throw new Error("bedrock-zero-retention-unavailable");
      const response = await send(
        `https://bedrock-runtime.eu-central-1.amazonaws.com/model/${encodeURIComponent(configuration.modelId)}/invoke`,
        {
          method: "POST",
          headers,
          redirect: "error",
          cache: "no-store",
          signal: bounded,
          body: JSON.stringify({
            anthropic_version: "bedrock-2023-05-31",
            max_tokens: 8192,
            temperature: 0,
            system: prompt,
            messages: [
              { role: "user", content: [{ type: "text", text: input }] },
            ],
            output_config: {
              format: { type: "json_schema", schema: outputSchema },
            },
          }),
        },
      );
      const wireResponse = await boundedJson(response, 1_048_576, bounded);
      if (report) {
        const billed = z
          .object({
            usage: z.object({
              input_tokens: z.number().int().nonnegative(),
              output_tokens: z.number().int().nonnegative(),
            }),
          })
          .safeParse(wireResponse);
        if (!billed.success) throw new InvalidAiOutput();
        report.usage({
          inputTokens: billed.data.usage.input_tokens,
          outputTokens: billed.data.usage.output_tokens,
        });
      }
      const Body = z.object({
        stop_reason: z.literal("end_turn"),
        content: z
          .array(z.object({ type: z.literal("text"), text: z.string() }))
          .length(1),
      });
      const body = Body.safeParse(wireResponse);
      if (!body.success) throw new InvalidAiOutput();
      let wire: unknown;
      try {
        wire = JSON.parse(body.data.content[0]!.text) as unknown;
      } catch {
        throw new InvalidAiOutput();
      }
      return projection(wire);
    },
    async extract(input, signal = AbortSignal.timeout(15_000)) {
      const output = await port.extractSpans!(input, signal);
      return ground(input, output, createParser(), configurationId(port)).map(
        (r) => r.csl,
      );
    },
    async warmup() {
      await port.extractSpans!(
        "No bibliographic References.",
        AbortSignal.timeout(180_000),
      );
    },
  };
  if (options.db)
    budgetExtraction(port, options.db, {
      // Bound the supported Anthropic models' input context conservatively.
      inputTokens: 1_048_576,
      outputTokens: 8192,
      timeoutMs: 180_000,
    });
  return port;
}

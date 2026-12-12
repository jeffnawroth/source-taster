// SPDX-License-Identifier: AGPL-3.0-or-later
import { once } from "node:events";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import { expect, it } from "vitest";
import { ionosExtraction } from "../src/ai/ionos.ts";

const configuration = {
  mode: "synthetic" as const,
  providerPath: "ionos-ai-model-hub",
  modelId: "Qwen/Qwen3.5-9B",
  region: "de-txl",
  promptVersion: "ionos-exact-spans/1",
  schemaVersion: "exact-spans/1",
  sampling: { temperature: 0, maxTokens: 4096, reasoningEffort: "none" },
  determinism: "synthetic fixture",
  chunkSize: 2048,
  processingAndStorageCountries: ["DE" as const],
  zeroRetention: true as const,
  qualificationRecord: "synthetic",
};
const input = "Title of a map";
const token = "synthetic-ionos-secret";
const usage = { prompt_tokens: 123, completion_tokens: 45, total_tokens: 168 };
const content = JSON.stringify({
  references: [
    {
      originalText: input,
      start: 0,
      end: 14,
      cslType: "book",
      fields: [{ path: "title", value: input, start: 0, end: 14 }],
    },
  ],
});
async function fixture(
  send: (response: ServerResponse) => void,
  run: (
    baseUrl: string,
    request: Promise<{ url?: string; bearer?: string; payload: unknown }>,
  ) => Promise<void>,
) {
  let capture!: (value: {
    url?: string;
    bearer?: string;
    payload: unknown;
  }) => void;
  const request = new Promise<Parameters<typeof capture>[0]>((resolve) => {
    capture = resolve;
  });
  const server = createServer((incoming: IncomingMessage, response) => {
    let body = "";
    incoming.setEncoding("utf8").on("data", (chunk: string) => {
      body += chunk;
    });
    incoming.on("end", () => {
      capture({
        url: incoming.url,
        bearer: incoming.headers.authorization,
        payload: JSON.parse(body),
      });
      send(response);
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    await run(
      `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`,
      request,
    );
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}
function completion(
  message = { role: "assistant", content, refusal: null as string | null },
  tokens = usage,
) {
  return JSON.stringify({
    model: configuration.modelId,
    usage: tokens,
    choices: [{ finish_reason: "stop", message }],
  });
}

it("sends a single text input and the strict schema, returning grounded spans and billed token usage", async () => {
  await fixture(
    (response) => response.end(completion()),
    async (baseUrl, request) => {
      const port = ionosExtraction({
        configuration,
        baseUrl,
        environment: { SOURCE_TASTER_IONOS_API_TOKEN: token },
      });
      const report = {
        usage: (value: unknown) => {
          reported = value;
        },
      };
      let reported: unknown;
      await expect(
        port.extractSpans!(input, AbortSignal.timeout(2000), report),
      ).resolves.toMatchObject({
        references: [
          { originalText: input, csl: { type: "book", title: input } },
        ],
      });
      expect(reported).toEqual({ inputTokens: 123, outputTokens: 45 });
      const sent = await request;
      expect(sent).toMatchObject({
        url: "/v1/chat/completions",
        bearer: `Bearer ${token}`,
        payload: {
          model: configuration.modelId,
          max_tokens: 4096,
          response_format: {
            type: "json_schema",
            json_schema: {
              strict: true,
              schema: { additionalProperties: false },
            },
          },
        },
      });
      expect(sent.payload).toHaveProperty("messages.0.role", "system");
      expect(sent.payload).toHaveProperty(
        "messages.0.content",
        expect.any(String),
      );
      expect(sent.payload).toHaveProperty("messages.1", {
        role: "user",
        content: input,
      });
      expect(sent.payload).not.toHaveProperty("user");
      expect(JSON.stringify(sent.payload)).not.toContain(token);
    },
  );
});

it.each([
  {
    name: "malformed JSON",
    message: { role: "assistant", content: "{", refusal: null },
  },
  {
    name: "refusal",
    message: { role: "assistant", content: "", refusal: "declined" },
  },
])("rejects $name while reporting billable usage", async ({ message }) => {
  await fixture(
    (response) => response.end(completion(message)),
    async (baseUrl) => {
      const port = ionosExtraction({
        configuration,
        baseUrl,
        environment: { SOURCE_TASTER_IONOS_API_TOKEN: token },
      });
      let reported: unknown;
      await expect(
        port.extractSpans!(input, AbortSignal.timeout(2000), {
          usage: (value) => {
            reported = value;
          },
        }),
      ).rejects.toThrow();
      expect(reported).toEqual({ inputTokens: 123, outputTokens: 45 });
    },
  );
});

it("rejects a completion with no trustworthy usage", async () => {
  await fixture(
    (response) =>
      response.end(completion(undefined, { ...usage, total_tokens: 1 })),
    async (baseUrl) => {
      const port = ionosExtraction({
        configuration,
        baseUrl,
        environment: { SOURCE_TASTER_IONOS_API_TOKEN: token },
      });
      await expect(
        port.extractSpans!(input, AbortSignal.timeout(2000)),
      ).rejects.toThrow();
    },
  );
});

it("cancels a slow HTTP response with a content-free timeout", async () => {
  await fixture(
    () => {},
    async (baseUrl) => {
      const port = ionosExtraction({
        configuration,
        baseUrl,
        environment: { SOURCE_TASTER_IONOS_API_TOKEN: token },
      });
      await expect(
        port.extractSpans!(input, AbortSignal.timeout(100)),
      ).rejects.toMatchObject({
        name: "TimeoutError",
        message: "ionos-timeout",
      });
    },
  );
});

it("reports a fixed HTTP error even if the provider echoes the credential", async () => {
  await fixture(
    (response) => {
      response.writeHead(401);
      response.end(token);
    },
    async (baseUrl) => {
      const port = ionosExtraction({
        configuration,
        baseUrl,
        environment: { SOURCE_TASTER_IONOS_API_TOKEN: token },
      });
      await expect(
        port.extractSpans!(input, AbortSignal.timeout(2000)),
      ).rejects.toEqual(new Error("ionos-unavailable"));
    },
  );
});

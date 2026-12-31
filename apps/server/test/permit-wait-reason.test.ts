// SPDX-License-Identifier: AGPL-3.0-or-later
// #356: a permit wait cut by the Reference deadline is reported as `deadline`;
// only a wait that spends the source's own wait budget (maxWaitMs) is
// `rate-budget`. Without the bibliographic preview, the DOI tracer keeps
// `rate-budget` for both (ADR-0029). Fake
// budget and clock; no request leaves the process.
import { describe, expect, it } from "vitest";
import {
  defaultSearchSettings,
  type StructuredReference,
} from "@source-taster/core";
import { loadConfig } from "../src/config.ts";
import { referenceExecution } from "../src/checks/verification-runtime.ts";
import {
  createDoiAdapters,
  type PermitWaitEnd,
  type SourceBudget,
} from "../src/sources/doi.ts";
import { createWebSources } from "../src/sources/web.ts";

const base = "http://127.0.0.1:9";
const clock = { now: () => 1_000, sleep: () => Promise.resolve() };
const deadline = 31_000;
/** A budget whose every permit wait ends without a grant, by `ended`. */
const ending = (ended: PermitWaitEnd): SourceBudget => ({
  acquire: () => Promise.resolve({ permit: null, ended }),
  defer: () => Promise.resolve(),
});

describe("the reason a permit wait without a grant reports (#356)", () => {
  it.each([
    ["wait-budget", "rate-budget"],
    ["deadline", "deadline"],
  ] as const)(
    "Bibliographic article search: a wait ended by %s reports %s",
    async (ended, reason) => {
      const adapters = createDoiAdapters({
        resolverBase: base,
        crossrefBase: base,
        budget: ending(ended),
        settings: defaultSearchSettings,
        timeoutReason: "timeout",
        permitDeadlineReason: "deadline",
        clock,
      });
      const { evidence } = await adapters.request(
        "crossref",
        new URL("/works", base),
        deadline,
        "title",
      );
      expect(evidence).toMatchObject({
        source: "crossref",
        outcome: "unavailable",
        reason,
        attempts: 0,
      });
    },
  );

  it.each(["wait-budget", "deadline"] as const)(
    "The DOI tracer keeps its pacing: a wait ended by %s reports rate-budget",
    async (ended) => {
      const adapters = createDoiAdapters({
        resolverBase: base,
        crossrefBase: base,
        budget: ending(ended),
        clock,
      });
      const { evidence } = await adapters.request(
        "doi.org",
        new URL("/api/handles/10.5555/x", base),
        deadline,
      );
      expect(evidence).toMatchObject({ reason: "rate-budget", attempts: 0 });
    },
  );

  it.each([
    ["wait-budget", "rate-budget"],
    ["deadline", "deadline"],
  ] as const)(
    "web sources: a wait ended by %s reports %s",
    async (ended, reason) => {
      const web = createWebSources({
        budget: ending(ended),
        clock,
        settings: defaultSearchSettings,
        urlEnabled: true,
        archiveEnabled: true,
      });
      const { evidence } = await web.archive("https://example.org/", deadline);
      expect(evidence).toEqual([
        expect.objectContaining({
          source: "internetarchive",
          outcome: "unavailable",
          reason,
          attempts: 0,
        }),
      ]);
    },
  );

  it.each([
    [true, "deadline"],
    [false, "rate-budget"],
  ] as const)(
    "the runtime with bibliographic preview %s reports a deadline-cut wait as %s",
    async (preview, reason) => {
      const config = loadConfig({
        SOURCE_TASTER_MODE: "standalone",
        DATABASE_URL: "postgres://unused@127.0.0.1:9/unused",
        SOURCE_TASTER_DOI_PREVIEW: "uncalibrated",
        ...(preview
          ? {
              SOURCE_TASTER_BIBLIOGRAPHIC_PREVIEW: "uncalibrated",
              SOURCE_TASTER_TEST_FIELD_SEARCH: "true",
            }
          : {}),
        SOURCE_TASTER_DOI_RESOLVER_BASE_URL: base,
        SOURCE_TASTER_CROSSREF_BASE_URL: base,
      });
      const verify = referenceExecution(config, undefined as never, {
        clock: { now: Date.now, sleep: () => Promise.resolve() },
        budget: () => ending("deadline"),
      });
      const text = "Synthetic. doi:10.5555/permit-wait";
      const reference: StructuredReference = {
        originalText: text,
        span: { start: 0, end: text.length },
        csl: {
          type: "article-journal",
          DOI: "10.5555/permit-wait",
          title: "Synthetic permit wait",
        },
        fieldSources: {},
        structuring: { path: "user", version: "permit-wait" },
      };
      const outcome = await verify(reference, { startedAt: Date.now() });
      expect(outcome.kind).toBe("verdict");
      const evidence = outcome.kind === "verdict" ? outcome.evidence : [];
      const waited = evidence.filter((e) => e.attempts === 0);
      expect(waited.length).toBeGreaterThan(0);
      // The first unanswered call of each source names the permit wait.
      expect(waited[0]).toMatchObject({ outcome: "unavailable", reason });
      expect(evidence.map((e) => e.reason)).not.toContain(
        reason === "deadline" ? "rate-budget" : "deadline",
      );
    },
  );
});

// SPDX-License-Identifier: AGPL-3.0-or-later
// Synthetic witnesses: no qualification-set metadata.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createBibliographicVerification,
  type BibliographicSource,
} from "../src/bibliographic.ts";
import { developmentProfile } from "../src/comparison.ts";
import { defaultSearchSettings } from "../src/search-settings.ts";
import type { StructuredReference } from "../src/structuring.ts";
import type { Evidence } from "../src/verification.ts";

const reference: StructuredReference = {
  originalText: "Synthetic reference",
  span: { start: 0, end: 19 },
  fieldSources: {},
  structuring: { path: "user", version: "synthetic" },
  csl: {
    type: "article-journal",
    title: "Synthetic article",
    author: [{ family: "Alpha" }],
    issued: { literal: "2020" },
  },
};

function verifyWithOutage(
  unavailable: BibliographicSource["name"],
  reason: "http-error" | "timeout" | "rate-budget",
  type = reference.csl.type,
) {
  let now = 0;
  const names =
    type === "book"
      ? (["openalex", "crossref", "openlibrary", "googlebooks"] as const)
      : (["openalex", "crossref", "europepmc", "semanticscholar"] as const);
  const sources: BibliographicSource[] = names.map((name) => ({
    name,
    identifiers: [],
    lookup: () => Promise.reject(new Error("No identifier supplied")),
    search: (_reference, operation, deadline) => {
      const outage = name === unavailable;
      if (outage && reason === "timeout") now = deadline;
      const evidence: Evidence = {
        source: name,
        operation,
        outcome: outage ? "unavailable" : "no-record",
        ...(outage && { reason }),
        attempts: 1,
        durationMs: now,
        observedAt: new Date(now).toISOString(),
      };
      return Promise.resolve({ candidates: [], evidence });
    },
  }));
  return createBibliographicVerification({
    sources,
    resolver: { resolve: () => Promise.reject(new Error("No DOI supplied")) },
    now: () => now,
    rules: {
      version: "synthetic",
      calibration: "uncalibrated",
      unicode: "synthetic",
      icu: "synthetic",
      profile: { ...developmentProfile },
    },
    parameters: developmentProfile,
    settings: defaultSearchSettings,
    settingsVersion: "synthetic",
  })({ ...reference, csl: { ...reference.csl, type } });
}

await test("an optional outage leaves completed article absence evidence intact", async () => {
  for (const [source, reason] of [
    ["europepmc", "http-error"],
    ["semanticscholar", "timeout"],
  ] as const) {
    const result = await verifyWithOutage(source, reason);
    assert.equal(result.verdict, "not-found", source);
    assert.deepEqual(result.failedSources, [source]);
    assert.ok(
      result.evidence.some(
        (e) =>
          e.source === source &&
          e.outcome === "unavailable" &&
          e.reason === reason,
      ),
    );
  }
});

await test("an outage of a source required for absence leaves a Reference Not verifiable", async () => {
  for (const [type, source, reason] of [
    ["article-journal", "openalex", "rate-budget"],
    ["article-journal", "crossref", "http-error"],
    ["book", "openlibrary", "http-error"],
    ["book", "googlebooks", "rate-budget"],
  ] as const) {
    const result = await verifyWithOutage(source, reason, type);
    assert.equal(result.verdict, "not-verifiable", source);
    assert.deepEqual(result.reasons, ["insufficient-search"]);
    assert.deepEqual(result.failedSources, [source]);
    assert.ok(
      result.evidence.some(
        (e) =>
          e.source === source &&
          e.outcome === "unavailable" &&
          e.reason === reason,
      ),
    );
  }
});

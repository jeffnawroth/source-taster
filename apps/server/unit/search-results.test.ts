// SPDX-License-Identifier: AGPL-3.0-or-later
// Synthetic answers: what one unreadable row does to a search page (#535).
import { test } from "node:test";
import assert from "node:assert/strict";
import type {
  Evidence,
  RetrievedCandidate,
} from "@source-taster/core/verification";
import { queryTerms, searchResult } from "../src/sources/shared.ts";

const evidence: Evidence = {
  source: "crossref",
  operation: "combined",
  outcome: "unavailable",
  reason: "response",
  status: 200,
  attempts: 1,
  durationMs: 0,
  observedAt: new Date(0).toISOString(),
};
const project = (row: unknown): RetrievedCandidate | null =>
  typeof row === "string"
    ? {
        id: row,
        source: "crossref",
        origin: "combined",
        retrievedAt: "",
        raw: {},
        csl: { type: "book", title: row },
      }
    : null;
const page = (rows: unknown[] | undefined, answer = evidence) => {
  const result = searchResult(answer, rows, project);
  return {
    found: result.candidates.map((c) => c.id),
    outcome: result.evidence.outcome,
    reason: result.evidence.reason,
  };
};

test("a row without a readable work does not discard the others", () => {
  assert.deepEqual(page(["lamps", null, "lanterns"]), {
    found: ["lamps", "lanterns"],
    outcome: "candidate",
    reason: undefined,
  });
});

test("a page without any readable row is no completed search", () => {
  const unreadable = {
    found: [],
    outcome: "unavailable",
    reason: "invalid-metadata",
  };
  assert.deepEqual(page([null, null]), unreadable);
  assert.deepEqual(page(undefined), unreadable);
  assert.deepEqual(page(["lamps"], { ...evidence, reason: "timeout" }), {
    ...unreadable,
    reason: "timeout",
  });
  assert.deepEqual(page([]), {
    found: [],
    outcome: "no-record",
    reason: undefined,
  });
});

test("a decomposed umlaut stays inside its search word", () => {
  assert.equal(queryTerms("Mu\u0308ller Lampen"), "Müller Lampen");
});

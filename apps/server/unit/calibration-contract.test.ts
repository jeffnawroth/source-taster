// SPDX-License-Identifier: AGPL-3.0-or-later
// #515: the contract can report calibrated Scoring rules, and results stored
// while they were uncalibrated still parse.
import assert from "node:assert/strict";
import { test } from "node:test";
import { VerdictResult } from "@source-taster/contract-verification";

const stored = (calibration: string) => ({
  kind: "verdict",
  verdict: "not-verifiable",
  reference: {
    originalText: "Synthetic Reference",
    span: { start: 0, end: 19 },
    csl: {},
    fieldSources: {},
    structuring: { path: "parser", version: "sample" },
  },
  scoringRules: {
    version: "sample",
    calibration,
    unicode: "17.0",
    icu: "78.1",
    profile: {},
  },
  searchStrategyVersion: "sample",
  searchConfiguration: {},
  identity: { kind: "unresolved" },
  bestMatchId: null,
  candidates: [],
  evidence: [],
  reasons: ["identity-unresolved"],
  failedSources: [],
  retraction: "unknown",
});

test("a stored result parses with either calibration and with no other", () => {
  for (const calibration of ["uncalibrated", "calibrated"])
    assert.equal(
      VerdictResult.parse(stored(calibration)).scoringRules.calibration,
      calibration,
    );
  assert.equal(VerdictResult.safeParse(stored("measured")).success, false);
});

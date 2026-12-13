// SPDX-License-Identifier: AGPL-3.0-or-later
import type { VerdictResult } from "@source-taster/contract-verification";
import { z } from "zod";
import { routeRights } from "../../ops/route-rights.mjs";

export const recordingStatus = (source: string) =>
  routeRights.find(({ route, kind }) => route === source && kind === "source")
    ?.rights?.status.recording;

export const LiveMeasurementCounts = z.strictObject({
  requests: z.number().int().nonnegative(),
  statusCodes: z.record(
    z.string().regex(/^[1-5]\d{2}$/u),
    z.number().int().positive(),
  ),
});
export const LiveMeasurement = z.strictObject({
  measuredOn: z.iso.date(),
  responsesStored: z.literal(false),
  sources: z.record(
    z.string(),
    LiveMeasurementCounts.refine(
      ({ requests, statusCodes }) =>
        Object.values(statusCodes).reduce((total, count) => total + count, 0) <=
        requests,
    ),
  ),
});

// Persist our Verdict, comparisons and observations in the disposable worker
// database without retaining the source payloads attached to the result.
export function omitLiveResponseData(outcome: VerdictResult): VerdictResult {
  return {
    ...outcome,
    candidates: outcome.candidates.map((candidate) =>
      recordingStatus(candidate.source) === "live-only"
        ? { ...candidate, raw: null }
        : candidate,
    ),
    evidence: outcome.evidence.map((entry) =>
      recordingStatus(entry.source) === "live-only"
        ? { ...entry, raw: undefined }
        : entry,
    ),
  };
}

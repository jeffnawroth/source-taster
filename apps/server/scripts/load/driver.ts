// SPDX-License-Identifier: AGPL-3.0-or-later
// Client side of the load harness (#117): starts Checks over the public
// verification HTTP API, follows each one with the published event client (the
// one the web app uses, so a server error is retried the same way), keeps its
// lease alive and records monotonic observation times. Timestamps are client
// receipt times (`performance.now()`); on loopback the delivery latency is part
// of what a client sees and is not subtracted.
import type { CheckEvent } from "@source-taster/contract-verification";
import {
  CheckStreamError,
  watchCheckEvents,
} from "@source-taster/contract-verification/client";
import type {
  CheckObservation,
  ReferenceObservation,
  ReferenceOutcome,
} from "../../src/load/analysis.ts";
import type { WorkloadReference } from "./replay.ts";

export interface DriveOptions {
  apiUrl: string;
  /** One list per Check; all Checks are started together. */
  workload: WorkloadReference[][];
  /** The run is abandoned (and reported invalid) after this long. */
  maxRunMs: number;
}

type WatchedReference = Extract<
  CheckEvent,
  { type: "reference.updated" }
>["reference"];

export function outcomeOf(
  outcome: WatchedReference["outcome"],
): ReferenceOutcome {
  if (outcome.kind === "status")
    return { kind: "status", status: outcome.status, unavailable: [] };
  return {
    kind: "verdict",
    verdict: outcome.verdict,
    unavailable: outcome.evidence
      .filter((e) => e.outcome === "unavailable")
      // The daily OpenAlex cap (#390) is a rate-budget with its own detail.
      .map((e) => e.reasonDetail ?? e.reason ?? "unknown"),
    reasons: outcome.reasons,
    // Core names a responsible Data source that was not asked as `disabled` or
    // `skipped`, and a search it could not form as `no-search-words`.
    searchCompleted:
      outcome.evidence.length > 0 &&
      outcome.evidence.every(
        (e) =>
          ["candidate", "no-record"].includes(e.outcome) &&
          e.reason !== "no-search-words",
      ),
  };
}

async function driveCheck(
  index: number,
  list: WorkloadReference[],
  options: DriveOptions,
  origin: number,
  signal: AbortSignal,
): Promise<CheckObservation> {
  const references: ReferenceObservation[] = list.map((r, i) => ({
    slot: i + 1,
    id: r.id,
    category: r.category,
  }));
  const observation: CheckObservation = {
    index,
    sentAtMs: 0,
    reconnects: 0,
    leaseRenewals: 0,
    failedRequests: 0,
    references,
  };
  const now = () => performance.now() - origin;
  const fail = (reason: string) => {
    observation.failure ??= reason;
    return observation;
  };
  let renewal: NodeJS.Timeout | undefined;
  try {
    observation.sentAtMs = now();
    const created = await fetch(`${options.apiUrl}/v1/checks`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        references: list.map((r) => ({
          originalText: r.originalText,
          fields: r.fields,
        })),
      }),
      signal,
    });
    observation.createdAtMs = now();
    if (created.status !== 201) return fail(`create-failed-${created.status}`);
    const { data } = (await created.json()) as {
      data: { id: string; leaseRenewAfterMs: number };
    };
    observation.checkId = data.id;
    const renewEvery = Math.max(1000, Math.floor(data.leaseRenewAfterMs / 2));
    renewal = setInterval(() => {
      void fetch(`${options.apiUrl}/v1/checks/${data.id}/lease`, {
        method: "POST",
        signal,
      })
        .then((response) => {
          if (response.ok) observation.leaseRenewals += 1;
          // The next renewal falls well inside the lease that is left. A lease
          // that is lost all the same ends the Check, and the report says so.
          else if (response.status >= 500) observation.failedRequests += 1;
          else fail(`lease-renewal-${response.status}`);
        })
        .catch(() => {
          if (!signal.aborted) observation.failedRequests += 1;
        });
    }, renewEvery);

    let connections = 0;
    await watchCheckEvents(data.id, {
      baseUrl: options.apiUrl,
      signal,
      fetch: async (input, init) => {
        if (connections++ > 0) observation.reconnects += 1;
        try {
          const response = await fetch(input, init);
          if (response.status >= 500) observation.failedRequests += 1;
          return response;
        } catch (error) {
          if (!signal.aborted) observation.failedRequests += 1;
          throw error;
        }
      },
      onEvent: (event) => {
        const at = now();
        if (event.type === "reference.updated") {
          const target = references[event.reference.slot - 1];
          if (!target) return;
          if (event.reference.progress !== "queued")
            target.firstActiveAtMs ??= at;
          if (event.reference.progress === "ended") {
            target.endedAtMs ??= at;
            target.outcome = outcomeOf(event.reference.outcome);
          }
        } else if (event.type === "check.updated" && event.state === "ended") {
          observation.endedAtMs = at;
          observation.endReason = event.endReason ?? undefined;
        }
      },
    });
    return observation;
  } catch (error) {
    return fail(
      signal.aborted
        ? "run-deadline"
        : error instanceof CheckStreamError
          ? `stream-failed-${error.status}`
          : `client-error-${(error as Error).name}`,
    );
  } finally {
    if (renewal) clearInterval(renewal);
  }
}

/** Starts every Check at once and resolves when all have ended or the run ends. */
export async function driveChecks(
  options: DriveOptions,
): Promise<CheckObservation[]> {
  const origin = performance.now();
  const abort = new AbortController();
  const deadline = setTimeout(() => abort.abort(), options.maxRunMs);
  try {
    return await Promise.all(
      options.workload.map((list, index) =>
        driveCheck(index, list, options, origin, abort.signal),
      ),
    );
  } finally {
    clearTimeout(deadline);
  }
}

// SPDX-License-Identifier: AGPL-3.0-or-later
// The load driver behaves like the web client on a server error: it keeps
// following the Check, and the report shows that it had to (#117).
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, expect, it } from "vitest";
import { driveChecks, outcomeOf } from "../scripts/load/driver.ts";

const checkId = "11111111-1111-4111-8111-111111111111";
let server: Server | undefined;
afterEach(async () => {
  server?.closeAllConnections();
  await new Promise((resolve) => (server ? server.close(resolve) : resolve(0)));
  server = undefined;
});

const reference = {
  slot: 1,
  outcome: { kind: "status", status: "failed" },
  progress: "ended",
};
const events = [
  { checkId, seq: 1, type: "reference.updated", reference },
  {
    checkId,
    seq: 2,
    type: "check.updated",
    state: "ended",
    endReason: "completed",
  },
];

/** A service whose stream and lease answer `failures` times with `status`. */
async function service(options: {
  status: number;
  streamFailures?: number;
  /** Streams opened with 200 that then break without an event. */
  brokenStreams?: { count: number; how: "reset" | "early end" };
  leaseFailures?: number;
  /** The stream stays open until the lease was renewed this often. */
  renewalsBeforeEnd?: number;
}) {
  let streamFailures = options.streamFailures ?? 0;
  let broken = options.brokenStreams?.count ?? 0;
  let leaseFailures = options.leaseFailures ?? 0;
  let renewals = 0;
  let onRenewal = () => {};
  server = createServer((request, response) => {
    request.resume();
    const problem = () =>
      response
        .writeHead(options.status, {
          "content-type": "application/problem+json",
        })
        .end("{}");
    if (request.url === "/v1/checks") {
      response.writeHead(201, { "content-type": "application/json" });
      response.end(
        JSON.stringify({ data: { id: checkId, leaseRenewAfterMs: 1000 } }),
      );
    } else if (request.url?.endsWith("/lease")) {
      if (leaseFailures-- > 0) return void problem();
      renewals += 1;
      response.writeHead(200, { "content-type": "application/json" });
      response.end("{}");
      onRenewal();
    } else {
      if (streamFailures-- > 0) return void problem();
      response.writeHead(200, { "content-type": "text/event-stream" });
      if (broken-- > 0) {
        if (options.brokenStreams!.how === "early end")
          return void response.end();
        response.write(": open\n\n", () => response.destroy());
        return;
      }
      const finish = () => {
        if (renewals < (options.renewalsBeforeEnd ?? 0)) return;
        for (const event of events)
          response.write(
            `id: ${checkId}:${event.seq}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`,
          );
        response.end();
      };
      onRenewal = finish;
      finish();
    }
  });
  await new Promise<void>((resolve) =>
    server!.listen(0, "127.0.0.1", () => resolve()),
  );
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

const workload = [
  [
    {
      id: "ref",
      category: "findable" as const,
      originalText: "Synthetic Reference",
      fields: { title: "Synthetic" },
    },
  ],
];

it("follows a Check through failing streams and lease renewals", async () => {
  const apiUrl = await service({
    status: 500,
    streamFailures: 2,
    leaseFailures: 1,
    renewalsBeforeEnd: 1,
  });
  const [check] = await driveChecks({ apiUrl, workload, maxRunMs: 20_000 });
  expect(check).toMatchObject({
    endReason: "completed",
    reconnects: 2,
    failedRequests: 3,
  });
  expect(check!.leaseRenewals).toBeGreaterThan(0);
  expect(check!.failure).toBeUndefined();
  expect(check!.references[0]!.outcome).toMatchObject({ status: "failed" });
}, 30_000);

it.each(["reset", "early end"] as const)(
  "counts a stream that breaks after it opened (%s)",
  async (how) => {
    const apiUrl = await service({
      status: 500,
      brokenStreams: { count: 1, how },
    });
    const [check] = await driveChecks({ apiUrl, workload, maxRunMs: 20_000 });
    expect(check).toMatchObject({ endReason: "completed", reconnects: 1 });
  },
  30_000,
);

it("gives up on an answer the service will not change", async () => {
  const apiUrl = await service({ status: 410, streamFailures: 1 });
  const [check] = await driveChecks({ apiUrl, workload, maxRunMs: 20_000 });
  expect(check!.failure).toBe("stream-failed-410");
  expect(check!.endedAtMs).toBeUndefined();
}, 30_000);

it("reports a Check that is still unfinished when the run ends", async () => {
  const apiUrl = await service({ status: 500, streamFailures: 1_000 });
  const [check] = await driveChecks({ apiUrl, workload, maxRunMs: 1_500 });
  expect(check!.failure).toBe("run-deadline");
}, 30_000);

type Outcome = Parameters<typeof outcomeOf>[0];
type Evidence = Extract<Outcome, { kind: "verdict" }>["evidence"][number];
/** An absent book as the API returns it, with this evidence. */
const absentBook = (...evidence: Partial<Evidence>[]) =>
  outcomeOf({
    kind: "verdict",
    verdict: "not-verifiable",
    reasons: ["outside-coverage"],
    evidence,
  } as Outcome);
const answered = { source: "crossref", outcome: "no-record" } as const;

it("reports a search as completed when every Data source answered", () => {
  expect(
    absentBook(answered, { source: "openlibrary", outcome: "candidate" }),
  ).toEqual({
    kind: "verdict",
    verdict: "not-verifiable",
    reasons: ["outside-coverage"],
    searchCompleted: true,
    unavailable: [],
  });
});

it.each<[string, Partial<Evidence>[]]>([
  ["no Data source was asked", []],
  ["one is disabled", [answered, { outcome: "disabled" }]],
  ["one was skipped", [answered, { outcome: "skipped" }]],
  ["one is unavailable", [answered, { outcome: "unavailable" }]],
  [
    "the text had no words to search for",
    [answered, { outcome: "no-record", reason: "no-search-words" }],
  ],
])("does not report a completed search when %s", (_, evidence) => {
  expect(absentBook(...evidence).searchCompleted).toBe(false);
});

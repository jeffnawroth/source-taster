// SPDX-License-Identifier: AGPL-3.0-or-later
// Preloaded in the Quality gate's disposable worker. Observe HTTP at the edge
// so retries count individually, without recording paths, headers or bodies.
import { channel } from "node:diagnostics_channel";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import type { ClientRequest, IncomingMessage } from "node:http";
import type { z } from "zod";
import type { LiveMeasurement } from "../../src/quality/live-measurement.ts";

const output = process.env.SOURCE_TASTER_QUALITY_LIVE_COUNTS;
if (!output) throw new Error("Missing Quality gate request-count path.");

const routes = (process.env.SOURCE_TASTER_QUALITY_LIVE_ROUTES ?? "")
  .split(",")
  .filter(Boolean);
// A worker restarted within one session (calibration grid points) continues
// the counts its predecessor wrote at exit.
const previous = (
  existsSync(output) ? JSON.parse(readFileSync(output, "utf8")) : {}
) as z.infer<typeof LiveMeasurement>["sources"];
const sources: z.infer<typeof LiveMeasurement>["sources"] = Object.fromEntries(
  routes.map((source) => [
    source,
    previous[source] ?? { requests: 0, statusCodes: {} },
  ]),
);
const tracked = new WeakMap<object, (typeof sources)[string]>();
function requestStarted(request: object, source: string) {
  if (!Object.hasOwn(sources, source)) return;
  const counts = sources[source]!;
  counts.requests++;
  tracked.set(request, counts);
}
function responseReceived(request: object, status: number | undefined) {
  const counts = tracked.get(request);
  if (!counts || status === undefined) return;
  counts.statusCodes[status] = (counts.statusCodes[status] ?? 0) + 1;
}

// Catalog adapters use fetch with their canonical origins and redirects disabled.
// A configured base URL (a loopback stand-in in tests) replaces the canonical
// origin of a live route.
const catalogOrigins = new Map(
  (
    [
      ["https://openlibrary.org", "openlibrary"],
      ["https://www.googleapis.com", "googlebooks"],
      ["https://www.ebi.ac.uk", "europepmc"],
    ] as const
  ).map(([origin, source]) => {
    const configured =
      routes.includes(source) &&
      process.env[`SOURCE_TASTER_${source.toUpperCase()}_BASE_URL`];
    return [configured ? new URL(configured).origin : origin, source];
  }),
);
// Keep each live Books lookup independent across measurement runs, even
// when Google permits an in-memory ISBN cache in the product.
if (Object.hasOwn(sources, "googlebooks")) {
  const fetchUpstream = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const response = await fetchUpstream(input, init);
    if (response.status !== 200 || !response.url) return response;
    const url = new URL(response.url);
    if (
      catalogOrigins.get(url.origin) !== "googlebooks" ||
      url.pathname !== "/books/v1/volumes"
    )
      return response;
    const headers = new Headers(response.headers);
    headers.set("cache-control", "no-store");
    return new Response(response.body, { status: 200, headers });
  };
}
type FetchRequest = { origin: string };
channel("undici:request:create").subscribe((message) => {
  const { request } = message as { request: FetchRequest };
  const source = catalogOrigins.get(request.origin);
  if (source) requestStarted(request, source);
});
channel("undici:request:headers").subscribe((message) => {
  const { request, response } = message as {
    request: FetchRequest;
    response: { statusCode: number };
  };
  responseReceived(request, response.statusCode);
});
// The safe HTTP client uses node:http and node:https. Only the Wayback
// availability endpoint and capture paths on the archive hosts count as
// Internet Archive traffic. Other safe HTTP requests are original pages.
channel("http.client.request.start").subscribe((message) => {
  const { request } = message as { request: ClientRequest };
  const archive =
    (request.host === "archive.org" &&
      request.path.startsWith("/wayback/available?")) ||
    (request.host === "web.archive.org" && request.path.startsWith("/web/"));
  requestStarted(
    request,
    archive && Object.hasOwn(sources, "internetarchive")
      ? "internetarchive"
      : "url",
  );
});
channel("http.client.response.finish").subscribe((message) => {
  const { request, response } = message as {
    request: ClientRequest;
    response: IncomingMessage;
  };
  responseReceived(request, response.statusCode);
});
process.once("exit", () =>
  writeFileSync(output, JSON.stringify(sources), { mode: 0o600 }),
);

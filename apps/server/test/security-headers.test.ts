// SPDX-License-Identifier: AGPL-3.0-or-later
// #265 (ASVS 5.0.0 V3.2.1), #264 (V3.4.1) and #334: every response of the web
// process carries the baseline browser security headers, including problem
// responses and Check event streams; HSTS only where it is configured.
import { CheckResponse } from "@source-taster/contract-verification";
import { openWebsite } from "@source-taster/website/hosting";
import { Hono } from "hono";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.ts";
import {
  apiContentSecurityPolicy,
  permissionsPolicy,
  securityHeaders,
  strictTransportSecurity,
} from "../src/http/security-headers.ts";
import { assetCacheControl, shellPolicy } from "../src/http/web-shell.ts";
import { api, twoReferences } from "./support/api.ts";
import { startTestService } from "./support/service.ts";

const missingCheck = "00000000-0000-4000-8000-000000000000";

function expectBaseline(response: Response, label: string) {
  const headers = response.headers;
  expect(headers.get("x-content-type-options"), label).toBe("nosniff");
  expect(headers.get("referrer-policy"), label).toBe("no-referrer");
  expect(headers.get("x-frame-options"), label).toBe("DENY");
  expect(headers.get("permissions-policy"), label).toBe(permissionsPolicy);
  expect(headers.get("cross-origin-opener-policy"), label).toBe("same-origin");
  expect(headers.get("cross-origin-embedder-policy"), label).toBe(
    "require-corp",
  );
  expect(headers.get("cross-origin-resource-policy"), label).toBe(
    "same-origin",
  );
  expect(headers.get("content-security-policy"), label).toContain(
    "frame-ancestors 'none'",
  );
}

async function createCheck(base: string) {
  const response = await fetch(`${base}/v1/checks`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text: twoReferences }),
  });
  expect(response.status).toBe(201);
  expectBaseline(response, "POST /v1/checks");
  return CheckResponse.parse(await response.json()).data;
}

/** Representative API, problem, stream and health responses of one service. */
async function apiResponses(base: string) {
  const check = await createCheck(base);
  const responses: [string, Response][] = [];
  const get = async (path: string, init?: RequestInit) => {
    const response = await fetch(`${base}${path}`, init);
    responses.push([path, response]);
    return response;
  };
  expect((await get(`/v1/checks/${check.id}`)).status).toBe(200);
  const invalid = await fetch(`${base}/v1/checks`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  });
  expect(invalid.status).toBe(400);
  responses.push(["POST /v1/checks (invalid)", invalid]);
  expect((await get(`/v1/checks/${missingCheck}`)).status).toBe(404);
  expect((await get("/v1/unknown")).status).toBe(404);
  expect((await get("/v2/unknown")).status).toBe(404);
  // The stream answers before its first frame; headers are already final.
  const controller = new AbortController();
  const stream = await get(`/v1/checks/${check.id}/events`, {
    headers: { accept: "text/event-stream" },
    signal: controller.signal,
  });
  expect(stream.status).toBe(200);
  expect(stream.headers.get("content-type")).toContain("text/event-stream");
  controller.abort();
  expect(
    (
      await get(`/v1/checks/${missingCheck}/events`, {
        headers: { accept: "text/event-stream" },
      })
    ).status,
  ).toBe(404);
  for (const path of [
    "/health",
    "/health/live",
    "/health/ready",
    "/health/maintenance",
  ])
    await get(path);
  return responses;
}

describe("baseline headers without HSTS (standalone default)", () => {
  it("covers API successes, problems, streams and health", async () => {
    for (const [label, response] of await apiResponses(api)) {
      expectBaseline(response, label);
      expect(response.headers.get("content-security-policy"), label).toBe(
        apiContentSecurityPolicy,
      );
      expect(response.headers.get("strict-transport-security"), label).toBe(
        null,
      );
    }
  });
});

describe("hosted HTTPS configuration with HSTS and the built shell", () => {
  let service: Awaited<ReturnType<typeof startTestService>>;
  let directory: string;
  const meta =
    "default-src &#39;none&#39;; script-src &#39;self&#39;; connect-src &#39;self&#39;";
  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), "st265-shell-"));
    await mkdir(join(directory, "assets"));
    await writeFile(
      join(directory, "index.html"),
      `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="${meta}"><script type="module" src="/assets/app-abc123.js"></script></head><body></body></html>`,
    );
    await writeFile(
      join(directory, "assets", "app-abc123.js"),
      "export const ready = true;\n",
    );
    service = await startTestService(
      Number(process.env.SOURCE_TASTER_TEST_HEADERS_PORT ?? 3191),
      50,
      { SOURCE_TASTER_HSTS: "enabled", SOURCE_TASTER_WEB_DIRECTORY: directory },
    );
  });
  afterAll(async () => {
    await service?.stop();
    if (directory) await rm(directory, { recursive: true, force: true });
  });

  it("sends one-year HSTS without includeSubDomains on API, problems, streams and health", async () => {
    for (const [label, response] of await apiResponses(service.apiUrl)) {
      expectBaseline(response, label);
      expect(response.headers.get("strict-transport-security"), label).toBe(
        strictTransportSecurity,
      );
    }
    expect(strictTransportSecurity).toBe("max-age=31536000");
  });

  it("serves the shell with its build policy as a header", async () => {
    const shell = await fetch(`${service.apiUrl}/`);
    expect(shell.status).toBe(200);
    expectBaseline(shell, "/");
    expect(shell.headers.get("content-security-policy")).toBe(
      "default-src 'none'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'",
    );
    expect(shell.headers.get("cache-control")).toBe("no-cache");
    expect(shell.headers.get("strict-transport-security")).toBe(
      strictTransportSecurity,
    );
    expect(await shell.text()).toContain(meta);
  });

  it("keeps hashed assets cacheable and typed", async () => {
    const asset = await fetch(`${service.apiUrl}/assets/app-abc123.js`);
    expect(asset.status).toBe(200);
    expectBaseline(asset, "asset");
    expect(asset.headers.get("content-type")).toContain("javascript");
    expect(asset.headers.get("cache-control")).toBe(assetCacheControl);
    expect(asset.headers.get("cache-control")).not.toContain("no-store");
    expect(asset.headers.get("strict-transport-security")).toBe(
      strictTransportSecurity,
    );
    const missing = await fetch(`${service.apiUrl}/assets/missing-000.js`);
    expect(missing.status).toBe(404);
    expectBaseline(missing, "missing asset");
    expect(missing.headers.get("cache-control") ?? "").not.toContain(
      "immutable",
    );
  });
});

describe("the mounted website behind the same headers", () => {
  it("keeps the website's own policy and adds HSTS when configured", async () => {
    const serveWebsite = await openWebsite(
      fileURLToPath(new URL("../../website/dist-preview", import.meta.url)),
      "preview",
    );
    const app = new Hono();
    app.use("*", securityHeaders({ hsts: true }));
    app.get("*", (c) => serveWebsite(c.req.raw));
    const page = await app.request("/en/");
    expect(page.status).toBe(200);
    expect(page.headers.get("strict-transport-security")).toBe(
      strictTransportSecurity,
    );
    expect(page.headers.get("x-content-type-options")).toBe("nosniff");
    expect(page.headers.get("x-frame-options")).toBe("DENY");
    expect(page.headers.get("content-security-policy")).toContain(
      "script-src 'self' 'wasm-unsafe-eval'",
    );
    expect(page.headers.get("permissions-policy")).toBe(permissionsPolicy);
    expect(page.headers.get("cross-origin-opener-policy")).toBe("same-origin");
    expect(page.headers.get("cross-origin-embedder-policy")).toBe(
      "require-corp",
    );
    // Sibling hosted origins may embed the Website's brand files.
    expect(page.headers.get("cross-origin-resource-policy")).toBe("same-site");
  });
});

describe("Permissions-Policy (#334)", () => {
  it("denies every listed powerful feature and keeps only clipboard writes", () => {
    const entries = permissionsPolicy.split(", ");
    expect(new Set(entries).size).toBe(entries.length);
    for (const entry of entries)
      expect(entry).toMatch(/^[a-z-]+=\((?:self)?\)$/);
    expect(entries.filter((entry) => !entry.endsWith("=()"))).toEqual([
      "clipboard-write=(self)",
    ]);
    for (const feature of [
      "camera",
      "microphone",
      "geolocation",
      "payment",
      "usb",
      "serial",
      "hid",
      "display-capture",
      "publickey-credentials-get",
    ])
      expect(entries).toContain(`${feature}=()`);
  });
});

describe("HSTS configuration", () => {
  const base = {
    NODE_ENV: "test",
    SOURCE_TASTER_MODE: "standalone",
    DATABASE_URL: "postgres://user:pass@127.0.0.1:1/db",
  };
  it("is disabled unless enabled explicitly", () => {
    expect(loadConfig(base).hsts).toBe(false);
    expect(loadConfig({ ...base, SOURCE_TASTER_HSTS: "disabled" }).hsts).toBe(
      false,
    );
    expect(loadConfig({ ...base, SOURCE_TASTER_HSTS: "enabled" }).hsts).toBe(
      true,
    );
  });
  it("refuses unknown values and the loopback previews", () => {
    expect(() => loadConfig({ ...base, SOURCE_TASTER_HSTS: "true" })).toThrow(
      /SOURCE_TASTER_HSTS/,
    );
    for (const preview of [
      { SOURCE_TASTER_DOI_PREVIEW: "uncalibrated" },
      { SOURCE_TASTER_WEBSITE_MODE: "preview" },
    ])
      expect(() =>
        loadConfig({ ...base, ...preview, SOURCE_TASTER_HSTS: "enabled" }),
      ).toThrow(/HSTS/);
  });
});

describe("shell policy from the build", () => {
  it("refuses a shell without a policy or with inline or remote scripts", () => {
    expect(() => shellPolicy("<html><head></head></html>")).toThrow(
      /Content-Security-Policy/,
    );
    for (const script of [
      "script-src &#39;self&#39; &#39;unsafe-inline&#39;",
      "script-src &#39;self&#39; https://cdn.example.test",
      "default-src &#39;self&#39;",
    ])
      expect(() =>
        shellPolicy(
          `<meta http-equiv="Content-Security-Policy" content="${script}">`,
        ),
      ).toThrow(/script-src/);
  });
});

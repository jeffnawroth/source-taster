// SPDX-License-Identifier: AGPL-3.0-or-later
// #265 (ASVS 5.0.0 V3.2.1, ADR-0015): the production build of the web app,
// served by the verification web process, loads, signs in and runs a Check
// under its Content Security Policy with zero violations in Chromium. The
// hosted client talks to the Account HTTP-edge fixture at its own origin; the
// standalone client only to its own origin.
// #334: the same page is cross-origin isolated (COOP same-origin, COEP
// require-corp) and its Permissions-Policy raises no console error, while the
// hosted client still reaches the Account edge at its other origin.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { openWebSignIn } from "../../extension/e2e/support/account-entry.ts";
import {
  apiPort,
  newAccount,
  newGuest,
  servicePort,
  startAccountApi,
  type GuestIdentity,
} from "../../server/test/support/account-api.ts";
import { startDoiFixtures } from "../../server/test/support/doi-fixtures.ts";
import { withOrphanGuard } from "../../server/test/support/orphan-guard.ts";
import { permissionsPolicy } from "../../server/src/http/security-headers.ts";
import { startTestService } from "../../server/test/support/service.ts";

const reference =
  "Aspelmeyer, M. (2009). Measured measurement. Nature Physics, 5, 11–12. https://doi.org/10.1038/nphys1170";

/** Builds the app with its real Vite config, as the release does. */
async function build(env: Record<string, string>) {
  const outDir = await mkdtemp(join(tmpdir(), "st265-web-"));
  const child = spawn(
    process.execPath,
    ["node_modules/vite/bin/vite.js", "build", "--outDir", outDir],
    {
      cwd: new URL("..", import.meta.url),
      env: withOrphanGuard({ PATH: process.env.PATH, ...env }),
      stdio: "pipe",
    },
  );
  let output = "";
  child.stdout.on("data", (b) => (output += String(b)));
  child.stderr.on("data", (b) => (output += String(b)));
  const [code] = (await once(child, "exit")) as [number | null];
  if (code !== 0) throw new Error(`web build failed:\n${output}`);
  return outDir;
}

interface Violation {
  directive: string;
  blocked: string;
  /** Where the violation came from, for diagnosis. */
  source: string;
  /** The enforcing policy: the header's or the meta element's. */
  policy: string;
}
declare global {
  interface Window {
    cspViolations: Violation[];
  }
}

/** Every reported violation, from the DOM event and from the console. */
async function watchViolations(page: Page) {
  await page.addInitScript(() => {
    window.cspViolations = [];
    document.addEventListener("securitypolicyviolation", (event) => {
      window.cspViolations.push({
        directive: event.effectiveDirective,
        blocked: event.blockedURI,
        source: `${event.sourceFile}:${event.lineNumber}:${event.columnNumber}`,
        policy: event.originalPolicy,
      });
    });
  });
  const console: string[] = [];
  page.on("console", (message) => {
    if (
      /Content Security Policy|Refused to|Permissions-Policy|Permissions policy|Cross-Origin-(?:Opener|Embedder|Resource)-Policy/i.test(
        message.text(),
      )
    )
      console.push(message.text());
  });
  return {
    console,
    reported: () => page.evaluate(() => window.cspViolations),
  };
}

/**
 * The policy reaches the browser as a header and as the build's meta. Returns
 * both, as the browser enforces both.
 */
async function openShell(page: Page, url: string, connect: string) {
  const response = await page.goto(url);
  expect(response?.status()).toBe(200);
  const header = response!.headers()["content-security-policy"] ?? "";
  expect(header).toContain("script-src 'self';");
  expect(header).toContain(`connect-src ${connect};`);
  expect(header).toContain("frame-ancestors 'none'");
  expect(header).not.toContain("unsafe");
  const headers = response!.headers();
  expect(headers["permissions-policy"]).toBe(permissionsPolicy);
  expect(headers["cross-origin-opener-policy"]).toBe("same-origin");
  expect(headers["cross-origin-embedder-policy"]).toBe("require-corp");
  expect(headers["cross-origin-resource-policy"]).toBe("same-origin");
  const meta = header.replace("; frame-ancestors 'none'", "");
  await expect(
    page.locator('meta[http-equiv="Content-Security-Policy"]'),
  ).toHaveAttribute("content", meta);
  return [header, meta];
}

/** COOP and COEP both took effect, so the page is cross-origin isolated. */
async function expectIsolated(page: Page) {
  expect(await page.evaluate(() => window.crossOriginIsolated)).toBe(true);
}

async function runCheck(page: Page) {
  const input = page.getByRole("textbox", { name: "Reference", exact: true });
  await input.fill(reference);
  await page
    .getByRole("button", { name: "Check reference", exact: true })
    .click();
  await expect(page.getByRole("grid")).toContainText("Correct", {
    timeout: 15000,
  });
}

/**
 * An inline script is refused and reported once by each policy: the watch
 * works, and both the header and the meta are enforced.
 */
async function expectInlineScriptRefused(
  page: Page,
  watch: Awaited<ReturnType<typeof watchViolations>>,
  policies: string[],
) {
  await page.evaluate(() => {
    const script = document.createElement("script");
    script.textContent = "document.body.dataset.inline = 'ran'";
    document.head.append(script);
  });
  await expect
    .poll(async () =>
      (await watch.reported())
        .map(({ directive, blocked, policy }) => ({
          directive,
          blocked,
          policy,
        }))
        .sort((a, b) => a.policy.localeCompare(b.policy)),
    )
    .toEqual(
      policies.toSorted().map((policy) => ({
        directive: "script-src-elem",
        blocked: "inline",
        policy,
      })),
    );
  await expect(page.locator("body")).not.toHaveAttribute("data-inline", "ran");
}

test.describe("hosted client build", () => {
  const appUrl = `http://127.0.0.1:${apiPort}`;
  const account = { ...newAccount(), email: "csp-contract@example.invalid" };
  const guests = new Map<string, GuestIdentity>();
  let signedIn = false;
  let api: Awaited<ReturnType<typeof startAccountApi>>;
  let webDirectory: string;
  test.beforeAll(async () => {
    test.setTimeout(180000);
    const serviceUrl = `http://127.0.0.1:${servicePort}`;
    webDirectory = await build({
      VITE_SOURCE_TASTER_MODE: "hosted",
      VITE_SOURCE_TASTER_SERVICE_URL: serviceUrl,
    });
    api = await startAccountApi({
      worker: true,
      webDirectory,
      service: (request, tokens) => {
        if (request.url === "/internal/guest-authority")
          return { status: 200, body: { allowed: true, version: 1 } };
        if (!request.url.startsWith("/v1/")) return undefined;
        const headers = {
          "content-type": "application/json",
          "access-control-allow-origin": appUrl,
          "access-control-allow-credentials": "true",
          "access-control-allow-headers": "content-type",
          "access-control-allow-methods": "GET, POST, PATCH, OPTIONS",
        };
        const ok = (data: unknown) => ({
          status: 200,
          headers,
          body: { data, quota: { status: "not-implemented" } },
        });
        if (request.method === "OPTIONS") return { status: 204, headers };
        const session = {
          accountId: account.accountId,
          ownerId: account.ownerId,
          email: account.email,
        };
        if (request.url === "/v1/guest-tokens") {
          const guestId = String(request.body.guestId);
          const guest = guests.get(guestId) ?? newGuest(guestId);
          guests.set(guestId, guest);
          return ok({
            accessToken: tokens.guestToken(guest),
            tokenType: "Bearer",
            expiresIn: 300,
            expiresAt: new Date(api.now() + 300_000).toISOString(),
          });
        }
        if (request.url === "/v1/sign-in/challenges")
          return ok({
            challengeId: randomUUID(),
            expiresIn: 300,
            resendAfter: 60,
          });
        if (request.url === "/v1/sign-in/confirm") {
          signedIn = true;
          return ok(session);
        }
        if (!signedIn)
          return {
            status: 401,
            headers,
            body: {
              type: "about:blank",
              status: 401,
              title: "Sign in required",
              code: "unauthenticated",
              i18nKey: "problem_unauthenticated",
            },
          };
        if (
          request.url === "/v1/session" ||
          request.url === "/v1/session/activity"
        )
          return ok(session);
        if (request.url === "/v1/preferences")
          return ok({ language: "en", citationStyle: "apa" });
        if (request.url === "/v1/account-tokens")
          return ok({
            accessToken: tokens.token(account),
            tokenType: "Bearer",
            expiresIn: 300,
            expiresAt: new Date(api.now() + 300_000).toISOString(),
          });
        return undefined;
      },
    });
  });
  test.afterAll(async () => {
    await api?.stop();
    if (webDirectory) await rm(webDirectory, { recursive: true, force: true });
  });

  test("loads, signs in and checks isolated without a CSP violation", async ({
    page,
  }) => {
    const watch = await watchViolations(page);
    const policies = await openShell(page, appUrl, `'self' ${api.serviceUrl}`);
    await expect(
      page.getByRole("textbox", { name: "Reference", exact: true }),
    ).toBeVisible();
    await openWebSignIn(page);
    await page.getByLabel("Email address", { exact: true }).fill(account.email);
    await page.getByRole("button", { name: "Send code", exact: true }).click();
    await page.getByLabel("Six-digit code").fill("123456");
    await page
      .getByRole("button", { name: "Confirm code", exact: true })
      .click();
    await expect(
      page.getByRole("button", {
        name: `Account: ${account.email}`,
        exact: true,
      }),
    ).toBeVisible();
    await runCheck(page);
    await expectIsolated(page);
    expect(await watch.reported()).toEqual([]);
    expect(watch.console).toEqual([]);
    await expectInlineScriptRefused(page, watch, policies);
  });
});

test.describe("standalone build", () => {
  let edge: Awaited<ReturnType<typeof startDoiFixtures>>;
  let service: Awaited<ReturnType<typeof startTestService>>;
  let webDirectory: string;
  test.beforeAll(async () => {
    test.setTimeout(180000);
    webDirectory = await build({});
    edge = await startDoiFixtures();
    service = await startTestService(
      Number(process.env.SOURCE_TASTER_CSP_STANDALONE_PORT ?? 3197),
      0,
      { ...edge.env, SOURCE_TASTER_WEB_DIRECTORY: webDirectory },
    );
  });
  test.afterAll(async () => {
    await service?.stop();
    await edge?.stop();
    if (webDirectory) await rm(webDirectory, { recursive: true, force: true });
  });

  test("loads and checks isolated without a CSP violation", async ({
    page,
  }) => {
    const watch = await watchViolations(page);
    const policies = await openShell(page, service.apiUrl, "'self'");
    await runCheck(page);
    await expectIsolated(page);
    expect(await watch.reported()).toEqual([]);
    expect(watch.console).toEqual([]);
    await expectInlineScriptRefused(page, watch, policies);
  });
});

// SPDX-License-Identifier: AGPL-3.0-or-later
import { spawn, type ChildProcess } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { once } from "node:events";
import { test, expect, type Request } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { openWebSignIn } from "../../extension/e2e/support/account-entry.ts";
import {
  bothPrograms,
  eventually,
} from "../../server/test/support/both-programs.ts";
import { physicsReference } from "../../server/test/support/doi-fixtures.ts";
import { withOrphanGuard } from "../../server/test/support/orphan-guard.ts";
import { wcagTags } from "../e2e/support/axe.ts";
let both: Awaited<ReturnType<typeof bothPrograms>>, vite: ChildProcess;
const port = process.env.SOURCE_TASTER_ACCOUNT_TEST_WEB_PORT ?? "5274";
const url = `http://127.0.0.1:${port}`;
test.beforeAll(async () => {
  both = await bothPrograms({ accounts: true });
  both.serviceConfig.allowedOrigins = [url, "https://web.test.invalid"];
  await writeFile(both.serviceConfigPath, JSON.stringify(both.serviceConfig));
  await both.restartService();
  vite = spawn(
    process.execPath,
    [
      new URL("../node_modules/vite/bin/vite.js", import.meta.url).pathname,
      "--host",
      "127.0.0.1",
      "--port",
      port,
      "--strictPort",
    ],
    {
      cwd: new URL("..", import.meta.url),
      env: withOrphanGuard({
        PATH: process.env.PATH,
        NODE_ENV: "test",
        SOURCE_TASTER_API_URL: both.apiUrl,
        VITE_SOURCE_TASTER_MODE: "hosted",
        VITE_SOURCE_TASTER_SERVICE_URL: both.serviceUrl,
      }),
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  let output = "";
  vite.stderr!.on("data", (b) => {
    output += String(b);
  });
  await eventually(async () => {
    if (vite.exitCode !== null) throw new Error(output);
    return fetch(url).then(
      (r) => r.ok,
      () => false,
    );
  });
});
test.afterAll(async () => {
  if (vite && vite.exitCode === null) {
    const exited = once(vite, "exit");
    vite.kill("SIGTERM");
    await exited;
  }
  await both?.stop();
});
for (const language of ["en", "de"] as const)
  test(`email-code sign-in, keyboard confirmation, restart and logout in ${language}`, async ({
    browser,
  }, testInfo) => {
    const context = await browser.newContext({ locale: language });
    const page = await context.newPage();
    try {
      await page.goto(url);
      await page
        .getByRole("button", {
          name: language === "de" ? "Anmelden" : "Sign in",
          exact: true,
        })
        .click();
      await expect(
        page
          .getByRole("dialog", { name: /^(Sign in|Anmelden)$/ })
          .getByText(
            language === "de"
              ? "Gast-Prüfungen und Gast-Kontingent werden bei der Registrierung nicht übertragen."
              : "Guest checks and guest quota are not transferred when you register.",
          ),
      ).toBeVisible();
      await page
        .getByLabel(language === "de" ? "E-Mail-Adresse" : "Email address", {
          exact: true,
        })
        .fill(
          `browser-${language}-${testInfo.repeatEachIndex}@example.invalid`,
        );
      await page
        .getByRole("button", {
          name: language === "de" ? "Code senden" : "Send code",
          exact: true,
        })
        .click();
      const label =
        language === "de" ? "Sechsstelliger Code" : "Six-digit code";
      await expect(page.getByLabel(label)).toBeVisible();
      const mail = (await both.mail()).at(-1)!;
      expect(mail.subject).toBe(
        language === "de"
          ? "Ihr Anmeldecode für Source Taster"
          : "Your Source Taster sign-in code",
      );
      const code = mail.text.match(/\b[0-9]{6}\b/)![0];
      await page.getByLabel(label).fill(code);
      // A real server-issued challenge survives modal dismissal without a new mail.
      const mailCount = (await both.mail()).length;
      await page.keyboard.press("Escape");
      await expect(
        page.getByRole("dialog", { name: /^(Sign in|Anmelden)$/ }),
      ).toBeHidden();
      await openWebSignIn(page);
      await expect(page.getByLabel(label)).toHaveValue(code);
      expect((await both.mail()).length).toBe(mailCount);
      await page.getByLabel(label).press("Enter");
      await expect(
        page.getByRole("button", {
          name: language === "de" ? "Verlauf" : "History",
          exact: true,
        }),
      ).toBeVisible();
      await page
        .getByRole("button", {
          name: language === "de" ? /^Konto:/ : /^Account:/,
        })
        .click();
      // #194 D: the Account entry opens the Account dialog.
      await page
        .locator(".account-entry")
        .getByRole("button", {
          name: language === "de" ? "Konto" : "Account",
          exact: true,
        })
        .click();
      await expect(
        page
          .getByRole("dialog", {
            name: language === "de" ? /^Konto: / : /^Account: /,
          })
          .getByText(
            `browser-${language}-${testInfo.repeatEachIndex}@example.invalid`,
            { exact: true },
          ),
      ).toBeVisible();
      const states = await context.storageState();
      expect(JSON.stringify(states.origins)).not.toMatch(
        /accessToken|eyJ|__Host-st-session/,
      );
      expect(
        states.cookies.find((c) => c.name === "__Host-st-session"),
      ).toMatchObject({ secure: true, httpOnly: true, sameSite: "Strict" });
      await page.reload();
      await page
        .getByRole("button", {
          name: language === "de" ? /^Konto:/ : /^Account:/,
        })
        .click();
      // #194 D: the Account entry opens the Account dialog.
      await page
        .locator(".account-entry")
        .getByRole("button", {
          name: language === "de" ? "Konto" : "Account",
          exact: true,
        })
        .click();
      await expect(
        page
          .getByRole("dialog", {
            name: language === "de" ? /^Konto: / : /^Account: /,
          })
          .getByText(
            `browser-${language}-${testInfo.repeatEachIndex}@example.invalid`,
            { exact: true },
          ),
      ).toBeVisible();
      await page.keyboard.press("Escape");
      const tokens: string[] = [];
      page.on("request", (request) => {
        const value = request.headers()["authorization"];
        if (value) tokens.push(value);
      });
      await page.locator("textarea").fill(physicsReference);
      await page
        .getByRole("button", {
          name: language === "de" ? "Referenz prüfen" : "Check reference",
          exact: true,
        })
        .click();
      await expect(page.locator("#results-title")).toBeVisible();
      expect(
        tokens.some(
          (token) =>
            (
              JSON.parse(
                Buffer.from(token.split(".")[1]!, "base64url").toString(),
              ) as { purpose?: string }
            ).purpose === "account-access",
        ),
      ).toBe(true);
      expect(
        (await new AxeBuilder({ page }).withTags(wcagTags).analyze())
          .violations,
      ).toEqual([]);
      await page
        .getByRole("button", {
          name: language === "de" ? /^Konto:/ : /^Account:/,
        })
        .click();
      await page
        .getByRole("button", {
          name: language === "de" ? "Überall abmelden" : "Sign out everywhere",
          exact: true,
        })
        .click();
      await expect(
        page.getByRole("button", {
          name: language === "de" ? "Verlauf" : "History",
          exact: true,
        }),
      ).toHaveCount(0);
      await page
        .getByRole("button", {
          name: language === "de" ? /^Konto:/ : /^Account:/,
        })
        .click();
      // #194 D: the Guest chip opens the Account dialog with its Sign in action.
      await expect(
        page
          .getByRole("dialog", {
            name: language === "de" ? "Konto" : "Account",
          })
          .getByRole("button", {
            name: language === "de" ? "Anmelden" : "Sign in",
            exact: true,
          }),
      ).toBeVisible();
      await expect(page.locator("#results-title")).toHaveCount(0);
    } finally {
      await context.close();
    }
  });

// ASVS 5.0.0 V14.3.1 (#267): ending the session on the client does not wait for
// the service. Results leave the DOM and no Account token is asked for again,
// whether the sign-out request never arrives or the service refuses it. Only
// the service can clear the HttpOnly session cookie, so the next page load
// retries the sign-out before it would restore a session (#359).
for (const failure of ["unreachable", "unavailable", "denied"] as const)
  test(`a sign-out the service never confirms (${failure}) still clears Check results and Account access`, async ({
    browser,
  }, testInfo) => {
    const context = await browser.newContext({ locale: "en" });
    const page = await context.newPage();
    try {
      await page.goto(url);
      await openWebSignIn(page);
      const email = `sign-out-${failure}-${testInfo.repeatEachIndex}@example.invalid`;
      await page.getByLabel("Email address", { exact: true }).fill(email);
      await page
        .getByRole("button", { name: "Send code", exact: true })
        .click();
      await expect(page.getByLabel("Six-digit code")).toBeVisible();
      const code = (await both.mail()).at(-1)!.text.match(/\b[0-9]{6}\b/)![0];
      await page.getByLabel("Six-digit code").fill(code);
      await page.getByLabel("Six-digit code").press("Enter");
      await expect(
        page.getByRole("button", { name: `Account: ${email}`, exact: true }),
      ).toBeVisible();
      // The Check's event stream is held until the sign-out is sent, so the
      // Check ends, and wants its follow-up requests, while the sign-out is
      // still unanswered. That is when an old token could still be used.
      let eventsRequest: Request | undefined;
      let releaseEvents = () => {};
      const eventsHeld = new Promise<void>((resolve) => {
        releaseEvents = resolve;
      });
      await page.route(
        (address) => /^\/v2\/checks\/[^/]+\/events$/.test(address.pathname),
        async (route) => {
          eventsRequest ??= route.request();
          await eventsHeld;
          await route.continue();
        },
      );
      await page.locator("textarea").fill(physicsReference);
      await page
        .getByRole("button", { name: "Check reference", exact: true })
        .click();
      await expect(page.locator("#results-title")).toBeVisible();

      // Requests already in flight before the click may carry Account access;
      // every request started after it must not (ASVS V14.3.1). Recording
      // starts when the click's sign-out request arrives.
      const accountAccess: string[] = [];
      const tokenRequests: string[] = [];
      let afterClick = false;
      page.on("request", (request) => {
        if (!afterClick) return;
        if (request.url().endsWith("/account-tokens"))
          tokenRequests.push(request.url());
        const value = request.headers()["authorization"];
        if (value?.startsWith("Bearer ey")) accountAccess.push(value);
      });
      let streamHeldAtSignOut = false;
      let streamEnded = false;
      await page.route(`${both.serviceUrl}/v1/sign-out`, async (route) => {
        afterClick = true;
        streamHeldAtSignOut = eventsRequest !== undefined;
        releaseEvents();
        streamEnded =
          (await (await eventsRequest?.response())?.finished()) === null;
        // A Check that still had Account access would send its follow-ups
        // right after its final event; give them the time to appear.
        await page
          .waitForRequest(
            (request) =>
              request.headers()["authorization"]?.startsWith("Bearer ey") ??
              false,
            { timeout: 2000 },
          )
          .catch(() => undefined);
        await (failure === "unreachable"
          ? route.abort("connectionrefused")
          : route.fulfill({
              status: failure === "denied" ? 401 : 503,
              contentType: "application/problem+json",
              body: JSON.stringify({
                type: "about:blank",
                title: failure,
                status: failure === "denied" ? 401 : 503,
              }),
            }));
      });
      await page
        .getByRole("button", { name: `Account: ${email}`, exact: true })
        .click();
      await page
        .getByRole("button", { name: "Sign out here", exact: true })
        .click();

      await expect(page.locator("#results-title")).toHaveCount(0);
      await expect(
        page.getByRole("button", { name: "History", exact: true }),
      ).toHaveCount(0);
      await expect(
        page.getByRole("alert").filter({ hasText: /session has expired/ }),
      ).toBeVisible();
      // The Check was still streaming when the sign-out was sent, and its stream
      // ended while the sign-out was unanswered.
      expect(streamHeldAtSignOut).toBe(true);
      expect(streamEnded).toBe(true);
      await expect(
        page.getByRole("button", { name: `Account: ${email}`, exact: true }),
      ).toHaveCount(0);
      // Nothing authenticated is left in script-readable storage either.
      const states = await context.storageState();
      expect(JSON.stringify(states.origins)).not.toMatch(
        /accessToken|eyJ|__Host-st-session|example\.invalid/,
      );
      expect(
        states.cookies.find((c) => c.name === "__Host-st-session"),
      ).toMatchObject({ httpOnly: true });
      // A new Check neither renews Account access nor falls back to Guest.
      await page.locator("textarea").fill(physicsReference);
      await page
        .getByRole("button", { name: "Check reference", exact: true })
        .click();
      await expect(page.getByRole("alert").first()).toBeVisible();
      await expect(page.locator("#results-title")).toHaveCount(0);
      expect(tokenRequests).toEqual([]);
      expect(accountAccess).toEqual([]);

      // The service is back. A reload retries the unconfirmed sign-out before
      // it would restore anything, so the left-behind cookie signs no one in.
      await page.unroute(`${both.serviceUrl}/v1/sign-out`);
      const retried = page.waitForResponse(
        (response) =>
          response.url() === `${both.serviceUrl}/v1/sign-out` &&
          response.request().method() === "POST",
        { timeout: 10000 },
      );
      await page.reload();
      expect((await retried).status()).toBe(200);
      await expect(
        page.getByRole("button", { name: "Account: Guest", exact: true }),
      ).toBeVisible();
      await expect(
        page.getByRole("button", { name: `Account: ${email}`, exact: true }),
      ).toHaveCount(0);
      expect(
        (await context.cookies()).find((c) => c.name === "__Host-st-session"),
      ).toBeUndefined();
      // A second reload is a plain Guest page: nothing is retried again.
      await page.reload();
      await expect(
        page.getByRole("button", { name: "Account: Guest", exact: true }),
      ).toBeVisible();
      expect(
        JSON.stringify((await context.storageState()).origins),
      ).not.toMatch(/sign-out-pending/);
    } finally {
      await context.close();
    }
  });

for (const language of ["en", "de"] as const)
  for (const width of [1280, 360])
    test(`Account action stays under a held pointer when delayed Quota arrives: ${language}, ${width}px`, async ({
      browser,
    }, testInfo) => {
      const context = await browser.newContext({
        locale: language,
        viewport: { width, height: 800 },
      });
      const page = await context.newPage();
      let releaseQuota = () => {};
      try {
        await page.goto(url);
        await openWebSignIn(page);
        const email = `quota-layout-${language}-${width}-${testInfo.repeatEachIndex}@example.invalid`;
        await page
          .getByLabel(language === "en" ? "Email address" : "E-Mail-Adresse", {
            exact: true,
          })
          .fill(email);
        await page
          .getByRole("button", {
            name: language === "en" ? "Send code" : "Code senden",
            exact: true,
          })
          .click();
        await expect(
          page.getByLabel(
            language === "en" ? "Six-digit code" : "Sechsstelliger Code",
          ),
        ).toBeVisible();
        const code = (await both.mail()).at(-1)!.text.match(/\b[0-9]{6}\b/)![0];
        await page
          .getByLabel(
            language === "en" ? "Six-digit code" : "Sechsstelliger Code",
          )
          .fill(code);
        await page
          .getByRole("button", {
            name: language === "en" ? "Confirm code" : "Code bestätigen",
            exact: true,
          })
          .click();
        const chip = page.getByRole("button", {
          name: `${language === "en" ? "Account" : "Konto"}: ${email}`,
          exact: true,
        });
        await expect(chip).toBeVisible();
        const quotaReady = new Promise<void>((resolve) => {
          releaseQuota = resolve;
        });
        let quotaStarted = () => {};
        const quotaRequest = new Promise<void>((resolve) => {
          quotaStarted = resolve;
        });
        await page.route("**/v2/quota", async (route) => {
          quotaStarted();
          await quotaReady;
          await route.continue();
        });
        await page.reload();
        await quotaRequest;
        await chip.click();
        const entry = page.locator(".account-entry");
        await expect(entry.getByRole("meter")).toHaveCount(0);
        await expect(entry.getByText("Free", { exact: true })).toHaveCount(0);
        const action = entry.getByRole("button", {
          name: language === "en" ? "Account" : "Konto",
          exact: true,
        });
        await page.screenshot({
          path: testInfo.outputPath("quota-pending.png"),
          fullPage: true,
        });
        const box = await action.boundingBox();
        expect(box).not.toBeNull();
        await page.mouse.move(
          box!.x + box!.width / 2,
          box!.y + box!.height / 2,
        );
        await page.mouse.down();
        releaseQuota();
        await expect(entry.getByRole("meter")).toBeVisible();
        await page.screenshot({
          path: testInfo.outputPath("quota-ready.png"),
          fullPage: true,
        });
        await page.mouse.up();
        await expect(
          page.getByRole("dialog", {
            name: `${language === "en" ? "Account" : "Konto"}: ${email}`,
            exact: true,
          }),
        ).toBeVisible();
      } finally {
        releaseQuota();
        await context.close();
      }
    });

// SPDX-License-Identifier: AGPL-3.0-or-later
// Public-client contract evidence: real verification API/worker/PostgreSQL. The
// established Account HTTP-edge fixture signs the test identity; it does not
// qualify the independently implemented private service or change product gates.
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { CheckResponse } from "@source-taster/contract-verification";
import { expect, test } from "@playwright/test";
import { newCheck } from "../e2e/support/workspace.ts";
import AxeBuilder from "@axe-core/playwright";
import {
  startAccountApi,
  newAccount,
} from "../../server/test/support/account-api.ts";
import { withOrphanGuard } from "../../server/test/support/orphan-guard.ts";
import { wcagTags } from "../e2e/support/axe.ts";
let api: Awaited<ReturnType<typeof startAccountApi>>, vite: ChildProcess;
const identity = { ...newAccount(), email: "shell-contract@example.invalid" };
const port = process.env.SOURCE_TASTER_SHELL_WEB_PORT ?? "5616";
const url = `http://127.0.0.1:${port}`;
let language: "en" | "de" = "en",
  unavailable = false;
const reference =
  "Aspelmeyer, M. (2009). Measured measurement. Nature Physics, 5, 11–12. https://doi.org/10.1038/nphys1170";
let serviceCalls: string[] = [];
let catalogCookies: unknown[] = [];
let catalog: "selling" | "empty" | "failing" = "selling";
const commerceCatalog = {
  packs: [
    {
      version: "1",
      quota: 100,
      validityDays: 365,
      grossCents: 990,
      currency: "EUR",
      vatBps: 1900,
    },
  ],
  pro: [],
  legal: { version: "1", terms: "", consent: "", withdrawal: "" },
};
test.beforeAll(async () => {
  api = await startAccountApi({
    worker: true,
    service: (request, tokens) => {
      if (!request.url.startsWith("/v1/")) return Promise.resolve(undefined);
      serviceCalls.push(request.url);
      const headers = {
        "content-type": "application/json",
        "access-control-allow-origin": url,
        "access-control-allow-credentials": "true",
        "access-control-allow-headers": "content-type",
        "access-control-allow-methods": "GET, POST, PATCH, OPTIONS",
      };
      const ok = (data: unknown) => ({
        status: 200,
        headers,
        body: { data, quota: { status: "not-implemented" } },
      });
      if (request.method === "OPTIONS")
        return Promise.resolve({ status: 204, headers });
      // #431: the hosted shell offers Plans while the catalog sells something.
      if (request.url === "/v1/commerce/catalog") {
        catalogCookies.push(request.headers.cookie);
        if (catalog === "failing")
          return Promise.resolve({ status: 503, headers, body: {} });
        return Promise.resolve(
          ok(
            catalog === "empty"
              ? { ...commerceCatalog, packs: [], pro: [] }
              : commerceCatalog,
          ),
        );
      }
      if (request.url === "/v1/session" && unavailable)
        return Promise.resolve({
          status: 503,
          headers,
          body: {
            type: "about:blank",
            title: "Unavailable",
            status: 503,
            code: "internal",
            i18nKey: "problem_internal",
          },
        });
      if (
        (request.url === "/v1/session" ||
          request.url === "/v1/session/activity" ||
          request.url === "/v1/account-tokens") &&
        !String(request.headers.cookie ?? "").includes(
          "st-shell-contract=existing-account-test-session",
        )
      )
        return Promise.resolve({
          status: 401,
          headers,
          body: {
            type: "about:blank",
            status: 401,
            title: "Sign in required",
            code: "unauthenticated",
            i18nKey: "problem_unauthenticated",
          },
        });
      if (
        request.url === "/v1/session" ||
        request.url === "/v1/session/activity"
      )
        return Promise.resolve(
          ok({
            accountId: identity.accountId,
            ownerId: identity.ownerId,
            email: identity.email,
          }),
        );
      if (request.url === "/v1/preferences")
        return Promise.resolve(ok({ language, citationStyle: "apa" }));
      if (request.url === "/v1/account-tokens")
        return Promise.resolve(
          ok({
            accessToken: tokens.token(identity),
            tokenType: "Bearer",
            expiresIn: 300,
            expiresAt: new Date(Date.now() + 300000).toISOString(),
          }),
        );
      return Promise.resolve(undefined);
    },
  });
  vite = spawn(
    process.execPath,
    [
      "node_modules/vite/bin/vite.js",
      "--config",
      "e2e-sensitive/vite.config.ts",
      "--port",
      port,
      "--strictPort",
    ],
    {
      cwd: new URL("..", import.meta.url),
      env: withOrphanGuard({
        PATH: process.env.PATH,
        SOURCE_TASTER_API_URL: api.apiUrl,
        VITE_SOURCE_TASTER_MODE: "hosted",
        VITE_SOURCE_TASTER_SERVICE_URL: api.serviceUrl,
        VITE_SOURCE_TASTER_SENSITIVE_ACCOUNT_ACTIONS: "enabled",
      }),
      stdio: "pipe",
    },
  );
  await expect
    .poll(
      () =>
        fetch(url).then(
          (r) => r.ok,
          () => false,
        ),
      { timeout: 30000 },
    )
    .toBe(true);
});
test.afterAll(async () => {
  if (vite?.exitCode === null) {
    const done = once(vite, "exit");
    vite.kill();
    await done;
  }
  await api?.stop();
});
test.beforeEach(async ({ page }) => {
  await page.context().addCookies([
    {
      name: "st-shell-contract",
      value: "existing-account-test-session",
      url: api.serviceUrl,
      httpOnly: true,
      sameSite: "Strict",
    },
  ]);
  identity.accountId = newAccount().accountId;
  identity.ownerId = newAccount().ownerId;
  unavailable = false;
  serviceCalls = [];
  catalogCookies = [];
  catalog = "selling";
});
for (const locale of ["en", "de"] as const) {
  test(`History is modal, restores focus and confirms restart safely (${locale})`, async ({
    page,
  }) => {
    language = locale;
    const en = locale === "en";
    await page.goto(url);
    const trigger = page.getByRole("button", {
      name: en ? "History" : "Verlauf",
      exact: true,
    });
    await expect(trigger).toBeVisible();
    await trigger.focus();
    await page.keyboard.press("Enter");
    const drawer = page.getByRole("dialog", {
      name: en ? "History" : "Verlauf",
      exact: true,
    });
    await expect(drawer).toHaveAttribute("aria-modal", "true");
    await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden();
    await expect(trigger).toBeFocused();
    await trigger.click();
    await page
      .getByRole("button", {
        name: en ? "Turn on history" : "Verlauf aktivieren",
        exact: true,
      })
      .click();
    await expect(
      drawer.getByRole("button", {
        name: en ? "Revoke history" : "Verlauf widerrufen",
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      drawer.getByRole("button", {
        name: en ? "Revoke history" : "Verlauf widerrufen",
        exact: true,
      }),
    ).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden();
    const input = page.getByRole("textbox", {
      name: en ? "Reference" : "Referenz",
      exact: true,
    });
    await input.fill(reference);
    await expect(input).toHaveValue(reference);
    await page
      .getByRole("button", {
        name: en ? "Check reference" : "Referenz prüfen",
        exact: true,
      })
      .click();
    await expect(page.getByRole("grid")).toContainText(
      en ? "Correct" : "Korrekt",
      { timeout: 15000 },
    );
    await trigger.click();
    const beforeOpen = api.state.quotaCalls.filter((c) =>
      c.path.endsWith("/reserve"),
    ).length;
    await page
      .getByRole("button", {
        name: en ? "Open check" : "Prüfung öffnen",
        exact: true,
      })
      .click();
    await expect(drawer).toBeHidden();
    await expect(page.getByRole("grid")).toContainText("Measured measurement");
    expect(
      api.state.quotaCalls.filter((c) => c.path.endsWith("/reserve")),
    ).toHaveLength(beforeOpen);
    await trigger.click();
    const restart = page.getByRole("button", {
      name: en ? "Start as a new check" : "Als neue Prüfung starten",
      exact: true,
    });
    await expect(restart).toBeEnabled({ timeout: 15000 });
    await restart.click();
    const confirm = page.getByRole("alertdialog");
    await expect(confirm).toBeVisible();
    await expect(
      confirm.getByRole("button", {
        name: en ? "Back" : "Zurück",
        exact: true,
      }),
    ).toBeFocused();
    const reservations = api.state.quotaCalls.filter((c) =>
      c.path.endsWith("/reserve"),
    ).length;
    await page.keyboard.press("Escape");
    await expect(confirm).toBeHidden();
    expect(
      api.state.quotaCalls.filter((c) => c.path.endsWith("/reserve")),
    ).toHaveLength(reservations);
    await restart.click();
    await confirm
      .getByRole("button", {
        name: en
          ? "Start new check (uses quota)"
          : "Neue Prüfung starten (verbraucht Kontingent)",
        exact: true,
      })
      .click();
    await expect(drawer).toBeHidden();
    await expect(page.getByRole("grid")).toContainText(
      en ? "Correct" : "Korrekt",
      { timeout: 15000 },
    );
    expect(
      api.state.quotaCalls.filter((c) => c.path.endsWith("/reserve")),
    ).toHaveLength(reservations + 1);
    expect(
      await page.evaluate(() => JSON.stringify([localStorage, sessionStorage])),
    ).not.toContain("Aspelmeyer");
  });
  test(`account entry and order links preserve content-free handoff (${locale})`, async ({
    page,
  }) => {
    language = locale;
    const en = locale === "en";
    await page.goto(url);
    await page
      .getByRole("textbox", {
        name: en ? "Reference" : "Referenz",
        exact: true,
      })
      .fill("Private draft must stay in the checking client");
    await page
      .getByRole("button", { name: en ? /^Account:/ : /^Konto:/ })
      .click();
    const entry = page.getByRole("dialog", {
      name: en ? "Account" : "Konto",
      exact: true,
    });
    await expect(entry).not.toHaveAttribute("aria-modal", "true");
    // The Plan link waits on the catalog read.
    await expect(
      entry.locator(`a[href="${api.serviceUrl}/plan?language=${locale}"]`),
    ).toHaveCount(1);
    const links = await entry
      .getByRole("link")
      .evaluateAll((elements) =>
        elements.map((e) => (e as HTMLAnchorElement).href),
      );
    expect(links).toContain(`${api.serviceUrl}/account?language=${locale}`);
    expect(links).toContain(`${api.serviceUrl}/plan?language=${locale}`);
    // #431: the offer follows the anonymous public catalog read.
    expect(catalogCookies.length).toBeGreaterThan(0);
    expect(catalogCookies.every((cookie) => cookie === undefined)).toBe(true);
    expect(links.join(" ")).not.toMatch(/Private|draft|Reference|checkId/);
    await page.keyboard.press("Escape");
    await expect(entry).toBeHidden();
    await expect(
      page.getByRole("textbox", {
        name: en ? "Reference" : "Referenz",
        exact: true,
      }),
    ).toHaveValue("Private draft must stay in the checking client");
    expect(
      (await new AxeBuilder({ page }).withTags(wcagTags).analyze()).violations,
    ).toEqual([]);
  });
}
for (const locale of ["en", "de"] as const)
  for (const state of ["empty", "failing"] as const)
    test(`a catalog that sells nothing offers no Plan (${state}, ${locale})`, async ({
      page,
    }) => {
      // #431: the hosted shell fails closed when nothing is sold.
      catalog = state;
      language = locale;
      const en = locale === "en";
      const read = page.waitForResponse((r) =>
        r.url().endsWith("/v1/commerce/catalog"),
      );
      await page.goto(url);
      await read;
      await page
        .getByRole("button", { name: en ? /^Account:/ : /^Konto:/ })
        .click();
      const entry = page.getByRole("dialog", {
        name: en ? "Account" : "Konto",
        exact: true,
      });
      await expect(
        entry.locator(`a[href="${api.serviceUrl}/account?language=${locale}"]`),
      ).toHaveCount(1);
      await expect(page.locator(`a[href*="/plan"]`)).toHaveCount(0);
      expect(catalogCookies.length).toBeGreaterThan(0);
      expect(catalogCookies.every((cookie) => cookie === undefined)).toBe(true);
    });
test("hosted session failure stays closed and never requests a guest token", async ({
  page,
}) => {
  unavailable = true;
  language = "en";
  await page.goto(url);
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(
    page.getByRole("textbox", { name: "Reference", exact: true }),
  ).toHaveCount(0);
  expect(serviceCalls).not.toContain("/v1/guest-tokens");
  await expect(page.locator('a[href*="/cancel?language="]')).toBeVisible();
});

for (const locale of ["en", "de"] as const)
  test(`count precedes automatic search and partial start keeps the first slots (${locale})`, async ({
    page,
  }) => {
    language = locale;
    const en = locale === "en";
    await page.goto(url);
    const input = page.getByRole("textbox", {
      name: en ? "Reference" : "Referenz",
      exact: true,
    });
    const start = page.getByRole("button", {
      name: en ? "Check reference" : "Referenz prüfen",
      exact: true,
    });
    let beforeSearch = "";
    await page.route("**/v1/checks", async (route) => {
      if (route.request().method() === "POST")
        beforeSearch = await page.getByTestId("quota-note").innerText();
      await route.continue();
    });
    await input.fill(reference);
    await start.click();
    await expect(page.getByRole("grid")).toContainText(
      en ? "Correct" : "Korrekt",
      { timeout: 15000 },
    );
    expect(beforeSearch).toContain(
      en
        ? "This check uses 1 of your 20 remaining references"
        : "Diese Prüfung verbraucht 1 von 20 verbleibenden Referenzen",
    );
    await page.unroute("**/v1/checks");
    await newCheck(page);
    await input.fill(
      Array(20)
        .fill(reference)
        .concat("Darwin, C. (1859). On the Origin of Species.")
        .join("\n"),
    );
    await start.click();
    const choice = page.getByTestId("quota-choice");
    await expect(choice).toBeVisible();
    await expect(page.getByRole("grid")).toHaveCount(0);
    const created = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === "/v1/checks" &&
        response.request().method() === "POST",
    );
    await choice
      .getByRole("button", {
        name: en ? "Check the first 20" : "Die ersten 20 prüfen",
        exact: true,
      })
      .click();
    const snapshot = CheckResponse.parse(await (await created).json()).data;
    expect(snapshot.references.map((r) => r.slot)).toEqual(
      Array.from({ length: 21 }, (_, index) => index + 1),
    );
    expect(snapshot.references[20]!.outcome).toEqual({
      kind: "status",
      status: "not-checked",
    });
    const feed = page.getByRole("grid");
    await expect(feed.getByRole("row")).toHaveCount(21);
    await expect(feed.getByRole("row").first()).toContainText(
      "Measured measurement",
    );
    await expect(feed.getByRole("row").last()).toContainText(
      "On the Origin of Species",
    );
    await expect(feed.getByRole("row").last()).toContainText(
      en ? "Not checked" : "Nicht geprüft",
    );
    // Finish the real selected work before closing its streaming client and
    // changing the HTTP-edge Account identity for the next journey.
    await expect(
      page.getByRole("button", {
        name: en ? "Correct: 20" : "Korrekt: 20",
        exact: true,
      }),
    ).toBeVisible({ timeout: 30000 });
  });

test("explicit standalone mode exposes no private service UI even when a service URL is configured", async ({
  page,
}) => {
  const standalonePort =
    process.env.SOURCE_TASTER_SHELL_STANDALONE_WEB_PORT ?? "5620";
  const standaloneUrl = `http://127.0.0.1:${standalonePort}`;
  const standalone = spawn(
    process.execPath,
    [
      "node_modules/vite/bin/vite.js",
      "--config",
      "e2e-sensitive/vite.config.ts",
      "--port",
      standalonePort,
      "--strictPort",
    ],
    {
      cwd: new URL("..", import.meta.url),
      env: withOrphanGuard({
        PATH: process.env.PATH,
        SOURCE_TASTER_API_URL: api.apiUrl,
        VITE_SOURCE_TASTER_MODE: "standalone",
        VITE_SOURCE_TASTER_SERVICE_URL: api.serviceUrl,
      }),
      stdio: "pipe",
    },
  );
  try {
    await expect
      .poll(
        () =>
          fetch(standaloneUrl).then(
            (r) => r.ok,
            () => false,
          ),
        { timeout: 30000 },
      )
      .toBe(true);
    await page.goto(standaloneUrl);
    await expect(
      page.getByRole("textbox", { name: "Reference", exact: true }),
    ).toBeVisible();
    await expect(page.getByTestId("quota-meter")).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: /^(Account|Sign in|History)/ }),
    ).toHaveCount(0);
    const privateLinks = await page
      .getByRole("link")
      .evaluateAll(
        (elements, origin) =>
          elements
            .filter(
              (e) => new URL((e as HTMLAnchorElement).href).origin === origin,
            )
            .map((e) => (e as HTMLAnchorElement).href),
        api.serviceUrl,
      );
    expect(privateLinks).toEqual([]);
    expect(serviceCalls).toEqual([]);
  } finally {
    if (standalone.exitCode === null) {
      const done = once(standalone, "exit");
      standalone.kill();
      await done;
    }
  }
});

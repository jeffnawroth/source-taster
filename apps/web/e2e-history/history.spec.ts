// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  CheckResponse,
  HistoryResponse,
} from "@source-taster/contract-verification";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import {
  startAccountApi,
  newAccount,
} from "../../server/test/support/account-api.ts";
import { sensitiveService } from "../../server/test/support/sensitive-service.ts";
import { withOrphanGuard } from "../../server/test/support/orphan-guard.ts";
import { wcagTags } from "../e2e/support/axe.ts";
let api: Awaited<ReturnType<typeof startAccountApi>>;
let vite: ChildProcess;
const identity = { ...newAccount(), email: "history@example.org" };
const secret = "history-fixture-session";
const webPort = process.env.SOURCE_TASTER_ACCOUNT_TEST_WEB_PORT ?? "5441";
const webUrl = `http://127.0.0.1:${webPort}`;
let fake: Awaited<ReturnType<typeof sensitiveService>>;
test.beforeAll(async () => {
  fake = await sensitiveService({
    prefix: "/v1",
    account: identity,
    secret,
    deleteOwner: () => Promise.resolve({ status: 200 }),
    revoke: () => {},
  });
  api = await startAccountApi({
    worker: true,
    service: (request, tokens) => fake.handle(request, tokens),
  });
  vite = spawn(
    process.execPath,
    [
      "node_modules/vite/bin/vite.js",
      "--config",
      "e2e-sensitive/vite.config.ts",
      "--host",
      "127.0.0.1",
      "--port",
      webPort,
      "--strictPort",
    ],
    {
      cwd: new URL("..", import.meta.url),
      env: withOrphanGuard({
        PATH: process.env.PATH,
        SOURCE_TASTER_API_URL: api.apiUrl,
        VITE_SOURCE_TASTER_MODE: "hosted",
        VITE_SOURCE_TASTER_SERVICE_URL: api.serviceUrl,
      }),
      stdio: "pipe",
    },
  );
  await expect
    .poll(
      () =>
        fetch(webUrl).then(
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
  await fake?.stop();
});
for (const language of ["en", "de"] as const) {
  test(`Account opts in, finds, opens, restarts and revokes History (${language})`, async ({
    page,
  }) => {
    Object.assign(identity, newAccount());
    fake.reset();
    await fake.setPreferences({ language, citationStyle: "apa" });
    await page.context().addCookies([
      {
        name: "st-fake",
        value: secret,
        url: api.serviceUrl,
        httpOnly: true,
        sameSite: "Strict",
      },
    ]);
    await page.goto(webUrl);
    const historyTrigger = page.getByRole("button", {
      name: language === "en" ? "History" : "Verlauf",
      exact: true,
    });
    await historyTrigger.focus();
    await page.keyboard.press("Enter");
    const historyDialog = page.getByRole("dialog", {
      name: language === "en" ? "History" : "Verlauf",
      exact: true,
    });
    await expect(historyDialog).toHaveAttribute("aria-modal", "true");
    await page.keyboard.press("Escape");
    await expect(historyDialog).toBeHidden();
    await expect(historyTrigger).toBeFocused();
    await historyTrigger.click();
    const t =
      language === "en"
        ? {
            enable: "Turn on history",
            refresh: "Refresh history",
            open: "Open check",
            restart: "Start as a new check",
            confirm: "Start new check (uses quota)",
            revoke: "Revoke history",
            remove: "Delete all history",
            search: "Find an earlier check",
          }
        : {
            enable: "Verlauf aktivieren",
            refresh: "Verlauf aktualisieren",
            open: "Prüfung öffnen",
            restart: "Als neue Prüfung starten",
            confirm: "Neue Prüfung starten (verbraucht Kontingent)",
            revoke: "Verlauf widerrufen",
            remove: "Gesamten Verlauf löschen",
            search: "Frühere Prüfung finden",
          };
    await expect(
      page.getByRole("button", { name: t.enable, exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: t.enable, exact: true }).click();
    // Revoke appears once the service has stored the opt-in. A Check created
    // before that is not kept in History.
    await expect(
      page.getByRole("button", { name: t.revoke, exact: true }),
    ).toBeVisible();
    const created = await fetch(`${api.apiUrl}/v1/checks`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${api.token(identity)}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        references: [
          {
            originalText: "History searchable original",
            fields: { DOI: "10.1038/nphys1170", title: "Find this History" },
          },
        ],
      }),
    });
    expect(created.status).toBe(201);
    const id = CheckResponse.parse(await created.json()).data.id;
    await expect
      .poll(
        async () =>
          HistoryResponse.parse(
            await (
              await fetch(`${api.apiUrl}/v1/history`, {
                headers: { authorization: `Bearer ${api.token(identity)}` },
              })
            ).json(),
          ).data.entries.length,
      )
      .toBe(1);
    // #194 D: History reads afresh each time it opens; Refresh is only the error retry.
    await page.keyboard.press("Escape");
    await expect(historyDialog).toBeHidden();
    await historyTrigger.click();
    await page.getByLabel(t.search, { exact: true }).fill("Find this");
    await page.getByRole("button", { name: t.open, exact: true }).click();
    await expect(page.locator("#results-title")).toBeVisible();
    expect(
      api.state.quotaCalls.filter(
        (c) => c.path.endsWith("/reserve") && c.body.checkId === id,
      ),
    ).toHaveLength(1);
    await expect(historyDialog).toBeHidden();
    await historyTrigger.click();
    await page.getByRole("button", { name: t.restart, exact: true }).click();
    await page.getByRole("button", { name: t.confirm, exact: true }).click();
    await expect
      .poll(
        () =>
          api.state.quotaCalls.filter((c) => c.path.endsWith("/reserve"))
            .length,
      )
      .toBeGreaterThanOrEqual(2);
    await historyTrigger.click();
    await page.getByRole("button", { name: t.revoke, exact: true }).click();
    await expect(
      page.getByRole("button", { name: t.remove, exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: t.remove, exact: true }).click();
    await expect(
      page.getByRole("button", { name: t.enable, exact: true }),
    ).toBeVisible();
    await expect(page.locator("#results-title")).toHaveCount(0);
    expect(
      await page.evaluate(() => JSON.stringify(localStorage)),
    ).not.toContain("History searchable original");
    expect(
      (
        await new AxeBuilder({ page })
          .withTags(wcagTags)
          // React Aria's off-screen announcer still names the pending Button
          // that Delete History just removed.
          .exclude("[data-live-announcer]")
          .analyze()
      ).violations,
    ).toEqual([]);
  });
}

test("locked entries explain the Plan rule and remain deletable", async ({
  page,
}) => {
  Object.assign(identity, newAccount());
  fake.reset();
  await fake.setPreferences({ language: "en", citationStyle: "apa" });
  api.state.quota.features = ["check", "extended-history"];
  api.state.quota.history.extendedUntil = new Date(
    api.now() + 60 * 86_400_000,
  ).toISOString();
  const auth = {
    authorization: `Bearer ${api.token(identity)}`,
    "content-type": "application/json",
  };
  await fetch(`${api.apiUrl}/v1/history`, {
    method: "PUT",
    headers: auth,
    body: JSON.stringify({ enabled: true }),
  });
  const created = await fetch(`${api.apiUrl}/v1/checks`, {
    method: "POST",
    headers: auth,
    body: JSON.stringify({
      references: [
        {
          originalText: "Locked History",
          fields: { DOI: "10.1038/nphys1170" },
        },
      ],
    }),
  });
  const id = CheckResponse.parse(await created.json()).data.id;
  await expect
    .poll(
      async () =>
        HistoryResponse.parse(
          await (
            await fetch(`${api.apiUrl}/v1/history`, { headers: auth })
          ).json(),
        ).data.entries.length,
    )
    .toBe(1);
  await api.advance(31 * 86_400_000);
  api.state.quota.features = ["check"];
  api.state.quota.history.extendedUntil = null;
  await page.context().addCookies([
    {
      name: "st-fake",
      value: secret,
      url: api.serviceUrl,
      httpOnly: true,
      sameSite: "Strict",
    },
  ]);
  await page.goto(webUrl);
  await page.getByRole("button", { name: "History", exact: true }).click();
  await expect(
    page.getByText(/This entry is locked under the Free rules/),
  ).toBeVisible();
  // #194 D: a locked entry offers only Delete.
  await expect(
    page.getByRole("button", { name: "Open check", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Start as a new check", exact: true }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Delete entry", exact: true }).click();
  await page
    .getByRole("button", { name: "Delete check permanently", exact: true })
    .click();
  await expect(
    page.getByText("No earlier checks yet. Checks are kept when they end."),
  ).toBeVisible();
  expect(
    (
      await fetch(`${api.apiUrl}/v1/checks/${id}`, {
        headers: { authorization: `Bearer ${api.token(identity)}` },
      })
    ).status,
  ).toBe(410);
});

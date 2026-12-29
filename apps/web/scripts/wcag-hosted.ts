// SPDX-License-Identifier: AGPL-3.0-or-later
// #317: the Q08 (#256) browser passes for the hosted-only screens of the web
// app: sign-in with a one-time code, History, Quota, invoices, the processing
// agreement (DPA), rights (History delete and revoke) and the maintenance
// banner. It runs the probes of the standalone pass (wcag-probes.ts) against
// the hosted composition with its fake mail and payments; nothing external is
// called. Its output is evidence for
// docs/implementation/256-wcag-22-aa-self-assessment.md; it is not a
// conformance claim and replaces no human review.
//
//   pnpm dev:local:hosted                                # in another terminal
//   pnpm --filter @source-taster/web exec node scripts/wcag-assessment.ts --hosted \
//     [--url http://127.0.0.1:5493] [--mail http://127.0.0.1:5496/mail.json] [--idle 330]
//     [--only account-dpa]   # a partial run; writes to .tmp/wcag-hosted/ instead
//
// Three pieces of the run are faked in the browser, because the composition
// has no source for them or not always one: the maintenance notice
// (`/health/maintenance` answers "announced" in every cell, so every cell also
// carries the banner), the invoice list (two archived invoices) and the
// catalog, which sells one check pack because invoices appear only where
// something is sold. Every address it signs in is new.
//
// Writes docs/evidence/256-wcag/web-hosted-browser-passes.json.
import {
  chromium,
  type Browser,
  type BrowserContext,
  type Page,
} from "@playwright/test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  axe,
  keyboardSummary,
  overflow,
  structure,
  tabPass,
  textSpacing,
  wcagTags as tags,
} from "./wcag-probes.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const messages = {
  en: JSON.parse(
    readFileSync(resolve(root, "packages/i18n/messages/en.json"), "utf8"),
  ) as Record<string, string>,
  de: JSON.parse(
    readFileSync(resolve(root, "packages/i18n/messages/de.json"), "utf8"),
  ) as Record<string, string>,
};
type Language = keyof typeof messages;
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
const exact = (language: Language, key: string) =>
  new RegExp(`^${escape(messages[language][key]!)}$`, "u");
const desktop = { width: 1280, height: 800 };
const reflow = { width: 320, height: 256 };
/** References are separated by blank lines (docs/local-preview.md). */
const beyond = (n: number) =>
  Array.from(
    { length: n },
    (_, i) =>
      `Aspelmeyer, M. (${2000 + (i % 20)}). Measured measurement ${i + 1}. Nature Physics, 5, 11–12. https://doi.org/10.1038/nphys1170`,
  ).join("\n\n");
const two = [
  "Aspelmeyer, M. (2009). Measured measurement. Nature Physics, 5, 11–12. https://doi.org/10.1038/nphys1170",
  "Doe, J. (2020). A reference whose DOI does not exist. Journal of Examples, 1, 1–2. https://doi.org/10.5555/workspace-nonexistent",
].join("\n\n");
const notice = {
  state: "announced",
  startsAt: "2026-12-05T20:00:00Z",
  endsAt: "2026-12-05T22:00:00Z",
  timeZone: "Europe/Berlin",
};
const catalog = {
  data: {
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
  },
  quota: null,
};
const invoices = {
  data: [
    {
      id: "ST-2026-000123",
      orderId: "6f1c1d4e-2b9a-4c11-9a55-0d1b2c3d4e5f",
      issuedAt: "2026-11-02T09:00:00Z",
      grossCents: 1190,
      currency: "EUR",
      formats: ["pdf", "ubl"],
      structuredSha256: null,
    },
    {
      id: "ST-2026-000124",
      orderId: "6f1c1d4e-2b9a-4c11-9a55-0d1b2c3d4e60",
      issuedAt: "2026-11-20T09:00:00Z",
      grossCents: 4760,
      currency: "EUR",
      formats: ["pdf", "ubl"],
      structuredSha256: null,
    },
  ],
  quota: null,
  nextCursor: null,
};

export async function runHosted(argv: string[]) {
  const option = (flag: string, fallback: string) => {
    const index = argv.indexOf(flag);
    return index >= 0 && argv[index + 1] ? argv[index + 1]! : fallback;
  };
  const base = option("--url", "http://127.0.0.1:5493").replace(/\/$/u, "");
  const mailUrl = option("--mail", "http://127.0.0.1:5496/mail.json");
  const idleSeconds = Number(option("--idle", "330"));
  const only = option("--only", "");
  const selected = (name: string) => !only || name.includes(only);
  let counter = 0;
  const address = (role: string) =>
    `wcag-${role}-${Date.now()}-${++counter}@example.invalid`;

  async function code(email: string) {
    for (let attempt = 0; attempt < 120; attempt++) {
      const mail = (await (await fetch(mailUrl)).json()) as {
        to: string;
        code?: string;
        text: string;
      }[];
      const hit = mail.filter((entry) => entry.to.includes(email)).at(-1);
      const value = hit?.code ?? hit?.text.match(/\b[0-9]{6}\b/u)?.[0];
      if (value) return value;
      await new Promise((done) => setTimeout(done, 500));
    }
    throw new Error(`No sign-in code for ${email} at ${mailUrl}.`);
  }

  const topbar = (page: Page) => page.locator(".checking-topbar");
  const accountButton = (page: Page) =>
    topbar(page).getByRole("button", { name: /^(Account|Konto): / });
  /** The innermost open dialog: React Aria keeps the opener's dialog mounted. */
  const topDialog = (page: Page) =>
    page.locator("[role=dialog],[role=alertdialog]").last();
  async function settled(page: Page) {
    await page.waitForTimeout(450);
  }
  async function openEntry(page: Page) {
    await accountButton(page).click();
    await page.locator(".account-entry").waitFor();
    await settled(page);
  }
  async function openSignIn(page: Page, language: Language) {
    await openEntry(page);
    await page
      .locator(".account-entry")
      .getByRole("button", { name: exact(language, "auth_sign_in") })
      .click();
    await page
      .getByRole("dialog", { name: exact(language, "auth_sign_in") })
      .waitFor();
    await settled(page);
  }
  async function requestCode(page: Page, language: Language, email: string) {
    await page.getByLabel(exact(language, "auth_email")).fill(email);
    await page
      .getByRole("button", { name: exact(language, "auth_send_code") })
      .click();
    await page.getByLabel(exact(language, "auth_code")).waitFor();
    await settled(page);
  }
  async function signIn(page: Page, email: string) {
    await page.goto(`${base}/`);
    await page.waitForLoadState("networkidle");
    await openSignIn(page, "en");
    await requestCode(page, "en", email);
    await page.getByLabel(exact("en", "auth_code")).fill(await code(email));
    await page
      .getByRole("button", { name: exact("en", "auth_confirm") })
      .click();
    await page.getByText(email, { exact: true }).first().waitFor();
  }
  async function openAccount(page: Page, language: Language) {
    await openEntry(page);
    await page
      .locator(".account-entry")
      .getByRole("button", { name: exact(language, "shell_account") })
      .click();
    await page.getByRole("dialog", { name: /^(Account|Konto): / }).waitFor();
    await settled(page);
  }
  async function openHistory(page: Page, language: Language) {
    await page
      .getByRole("button", { name: exact(language, "history_heading") })
      .first()
      .click();
    await page
      .getByRole("dialog", { name: exact(language, "history_heading") })
      .waitFor();
    await settled(page);
  }
  async function quotaShort(page: Page, count: number) {
    await page.getByRole("textbox").first().fill(beyond(count));
    await page
      .getByRole("button", { name: /^Check\b|prüfen$/u })
      .first()
      .click();
    await page.getByTestId("quota-choice").waitFor({ timeout: 30_000 });
    await settled(page);
  }
  async function runCheck(page: Page, text: string) {
    await page.getByRole("textbox").first().fill(text);
    await page
      .getByRole("button", { name: /^Check\b|prüfen$/u })
      .first()
      .click();
    await page.locator("#results-title").waitFor({ timeout: 30_000 });
    await page.waitForFunction(
      () =>
        !document.body.innerText.includes("Running") &&
        !document.body.innerText.includes("Läuft"),
      undefined,
      { timeout: 60_000 },
    );
  }
  async function chooseLanguage(page: Page, language: Language) {
    const current = await page.evaluate(() => document.documentElement.lang);
    if (current.startsWith(language)) return;
    for (const from of ["en", "de"] as const) {
      const hint = page.getByRole("button", {
        name: new RegExp(`^${escape(messages[from].shell_command_hint!)}`, "u"),
      });
      if (!(await hint.count())) continue;
      await hint.first().click();
      await page
        .getByRole("dialog", { name: exact(from, "shell_commands") })
        .getByRole("menuitem", { name: exact(from, "shell_preferences") })
        .click();
      const dialog = page.getByRole("dialog", {
        name: exact(from, "shell_preferences"),
      });
      await dialog
        .getByRole("combobox", { name: /^(Language|Sprache)$/u })
        .selectOption(language);
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
      await page.waitForTimeout(300);
      return;
    }
    throw new Error(`Could not switch the language to ${language}.`);
  }
  async function newPage(
    browser: Browser,
    options: {
      language: Language;
      scheme?: "light" | "dark";
      viewport?: { width: number; height: number };
      storageState?: string;
    },
  ): Promise<{ context: BrowserContext; page: Page }> {
    const context = await browser.newContext({
      viewport: options.viewport ?? desktop,
      colorScheme: options.scheme ?? "light",
      locale: options.language === "de" ? "de-DE" : "en-US",
      // The 1.4.12 and 1.4.4 probes inject a stylesheet; the CSP is not under test.
      bypassCSP: true,
      ...(options.storageState ? { storageState: options.storageState } : {}),
    });
    await context.route("**/health/maintenance", (route) =>
      route.fulfill({ json: notice, headers: { "cache-control": "no-store" } }),
    );
    await context.route("**/commerce/invoices", (route) =>
      route.fulfill({
        json: invoices,
        headers: {
          "access-control-allow-origin": base,
          "access-control-allow-credentials": "true",
          "cache-control": "no-store",
        },
      }),
    );
    // An anonymous read, so no credentials are allowed (plan-catalog.ts).
    await context.route("**/commerce/catalog", (route) =>
      route.fulfill({
        json: catalog,
        headers: {
          "access-control-allow-origin": base,
          "cache-control": "no-store",
        },
      }),
    );
    const page = await context.newPage();
    await page.goto(`${base}/`);
    await page.waitForLoadState("networkidle");
    await chooseLanguage(page, options.language);
    await page.locator("aside[role=status]").first().waitFor();
    return { context, page };
  }

  /** 1.4.4: text-only enlargement to 200 %, as a user stylesheet does it. */
  async function textZoom(page: Page) {
    const handle = await page.addStyleTag({
      content: "html{font-size:200% !important}",
    });
    await page.waitForTimeout(250);
    const wide = await overflow(page);
    const dialogFits = await page.evaluate(() => {
      const dialog = [
        ...document.querySelectorAll<HTMLElement>(
          "[role=dialog],[role=alertdialog]",
        ),
      ].at(-1);
      if (!dialog) return null;
      // Content that grows past its dialog must be reachable by scrolling.
      let reachable = true;
      for (
        let node: HTMLElement | null = dialog;
        node;
        node = node.parentElement
      ) {
        const style = getComputedStyle(node);
        if (
          node.scrollHeight > node.clientHeight + 1 &&
          style.overflowY === "hidden"
        )
          reachable = false;
        if (node === document.body) break;
      }
      return reachable;
    });
    await handle.evaluate((node: Element) => node.remove());
    return { ...wide, dialogContentReachable: dialogFits };
  }

  type Builder = (page: Page, language: Language) => Promise<void>;
  const guestStates: Record<string, Builder> = {
    "guest-intake-banner": async () => {},
    "guest-entry": async (page) => openEntry(page),
    "guest-signin-email": async (page, language) => openSignIn(page, language),
    "guest-signin-code": async (page, language) => {
      await openSignIn(page, language);
      await requestCode(page, language, address("code"));
    },
    "guest-quota-short": async (page) => quotaShort(page, 23),
  };
  const accountStates: Record<string, Builder> = {
    "account-intake-banner": async () => {},
    "account-entry": async (page) => openEntry(page),
    "account-dialog": async (page, language) => openAccount(page, language),
    "account-invoices": async (page, language) => {
      await openAccount(page, language);
      await page
        .getByRole("button", { name: exact(language, "invoices_load") })
        .click();
      await page.getByText("ST-2026-000124").waitFor();
      await settled(page);
    },
    "account-dpa": async (page, language) => {
      await openAccount(page, language);
      await page
        .getByRole("button", { name: exact(language, "dpa_title") })
        .click();
      await page
        .getByRole("region", { name: exact(language, "dpa_title") })
        .waitFor();
      await settled(page);
    },
    "account-history": async (page, language) => openHistory(page, language),
    "account-history-delete": async (page, language) => {
      await openHistory(page, language);
      await page
        .getByRole("button", { name: exact(language, "history_delete") })
        .first()
        .click();
      await page.getByRole("alertdialog").waitFor();
      await settled(page);
    },
    "account-history-revoke": async (page, language) => {
      await openHistory(page, language);
      await page
        .getByRole("button", { name: exact(language, "history_revoke") })
        .click();
      await page.getByRole("alertdialog").waitFor();
      await settled(page);
    },
    "account-quota-short": async (page) => quotaShort(page, 103),
  };

  const results: Record<string, unknown> = {
    generated: new Date().toISOString().slice(0, 10),
    composition:
      "apps/server/scripts/e2e-serve-hosted.ts (hosted local composition: real API, worker and private service; fake mail and payments; local fixtures)",
    tags,
    faked: {
      maintenance: notice,
      invoices: invoices.data.map((row) => row.id),
    },
  };
  const browser = await chromium.launch();
  const stateDir = resolve(root, ".tmp/wcag-hosted");
  mkdirSync(stateDir, { recursive: true });
  const storageState = resolve(stateDir, "account-state.json");
  try {
    // One new Free Account with History on and three ended Checks, so the
    // History list, its confirmations and revoke have something to act on.
    {
      const context = await browser.newContext({
        viewport: desktop,
        locale: "en-US",
      });
      const page = await context.newPage();
      await signIn(page, address("account"));
      await openHistory(page, "en");
      await page
        .getByRole("button", { name: exact("en", "history_enable") })
        .click();
      await page
        .getByRole("button", { name: exact("en", "history_revoke") })
        .waitFor();
      await page.keyboard.press("Escape");
      for (let index = 0; index < 3; index++) {
        await page.goto(`${base}/`);
        await page.waitForLoadState("networkidle");
        await runCheck(page, two);
      }
      await page.goto(`${base}/`);
      await page.waitForLoadState("networkidle");
      await openHistory(page, "en");
      await page
        .getByRole("button", { name: exact("en", "history_delete") })
        .first()
        .waitFor({ timeout: 30_000 });
      results.historyEntries = await page
        .getByRole("button", { name: exact("en", "history_delete") })
        .count();
      await context.storageState({ path: storageState });
      await context.close();
    }

    // 2.2.1: two sessions that go idle for longer than the five-minute token
    // lifetime while the rest of the pass runs; they act at the end.
    const idle: {
      name: string;
      context: BrowserContext;
      page: Page;
      started: number;
      requests: string[];
      unauthorized: string[];
    }[] = [];
    for (const name of ["guest", "account"] as const) {
      const context = await browser.newContext({
        viewport: desktop,
        locale: "en-US",
        ...(name === "account" ? { storageState } : {}),
      });
      const page = await context.newPage();
      const entry = {
        name,
        context,
        page,
        started: 0,
        requests: [] as string[],
        unauthorized: [] as string[],
      };
      page.on("request", (request) => {
        const path = new URL(request.url()).pathname;
        if (/^\/v1\/.*(token|session|activity)/u.test(path))
          entry.requests.push(`${request.method()} ${path}`);
      });
      page.on("response", (response) => {
        if (response.status() === 401)
          entry.unauthorized.push(new URL(response.url()).pathname);
      });
      await page.goto(`${base}/`);
      await page.waitForLoadState("networkidle");
      // Loading the page reads the Quota, which mints the first token.
      if (name === "account") {
        await openHistory(page, "en");
        await page.keyboard.press("Escape");
      }
      entry.started = Date.now();
      entry.requests.length = 0;
      idle.push(entry);
    }

    const matrix: Record<string, unknown> = {};
    for (const [group, list] of [
      ["guest", guestStates],
      ["account", accountStates],
    ] as const)
      for (const language of ["en", "de"] as const)
        for (const scheme of ["light", "dark"] as const)
          for (const [viewportName, viewport] of [
            ["desktop", desktop],
            ["reflow-320", reflow],
          ] as const)
            for (const [state, build] of Object.entries(list)) {
              if (!selected(state)) continue;
              const key = `${state}|${language}|${scheme}|${viewportName}`;
              const { context, page } = await newPage(browser, {
                language,
                scheme,
                viewport,
                ...(group === "account" ? { storageState } : {}),
              });
              try {
                await build(page, language);
                matrix[key] = {
                  axe: await axe(page),
                  overflow: await overflow(page),
                  textSpacing: await textSpacing(page),
                  ...(viewportName === "desktop"
                    ? { textZoom200: await textZoom(page) }
                    : {}),
                  structure: await structure(page),
                };
              } catch (error) {
                matrix[key] = { error: String(error).slice(0, 300) };
              }
              const outcome = matrix[key] as {
                axe?: { violations: unknown };
                error?: string;
              };
              console.log(
                key,
                JSON.stringify(
                  outcome.axe?.violations ?? outcome.error ?? "",
                ).slice(0, 160),
              );
              await context.close();
            }
    results.matrix = matrix;

    // Keyboard, focus visibility, obscuring, target size and spacing: English,
    // light, at the desktop size with pixel comparison and at 320 x 256.
    const keyboard: Record<string, unknown> = {};
    for (const [viewportName, viewport] of [
      ["desktop", desktop],
      ["reflow-320", reflow],
    ] as const)
      for (const [group, list] of [
        ["guest", guestStates],
        ["account", accountStates],
      ] as const)
        for (const [state, build] of Object.entries(list)) {
          if (!selected(state)) continue;
          const key = `${state}|${viewportName}`;
          const { context, page } = await newPage(browser, {
            language: "en",
            viewport,
            ...(group === "account" ? { storageState } : {}),
          });
          try {
            await build(page, "en");
            const stops = await tabPass(
              page,
              150,
              viewportName === "desktop",
              resolve(root, ".tmp/focus-shots-hosted", state),
            );
            keyboard[key] = keyboardSummary(stops);
          } catch (error) {
            keyboard[key] = { error: String(error).slice(0, 300) };
          }
          console.log(key, JSON.stringify(keyboard[key]).slice(0, 160));
          await context.close();
        }
    results.keyboard = keyboard;

    // Dialog focus: each dialog opens from the keyboard, keeps Tab inside, closes
    // on Escape and returns focus to the control that opened it.
    const dialogs: Record<string, unknown> = {};
    const dialogCases: {
      name: string;
      account: boolean;
      before?: (page: Page) => Promise<void>;
      trigger: (page: Page) => ReturnType<Page["locator"]>;
    }[] = [
      {
        name: "guest-entry",
        account: false,
        trigger: (page) => accountButton(page),
      },
      {
        name: "sign-in",
        account: false,
        before: (page) => openEntry(page),
        trigger: (page) =>
          page
            .locator(".account-entry")
            .getByRole("button", { name: exact("en", "auth_sign_in") }),
      },
      {
        name: "sign-in-code-step",
        account: false,
        before: async (page) => {
          await openSignIn(page, "en");
          await requestCode(page, "en", address("dialog"));
        },
        trigger: (page) => page.getByLabel(exact("en", "auth_code")),
      },
      {
        name: "account-entry",
        account: true,
        trigger: (page) => accountButton(page),
      },
      {
        name: "account-dialog",
        account: true,
        before: (page) => openEntry(page),
        trigger: (page) =>
          page
            .locator(".account-entry")
            .getByRole("button", { name: exact("en", "shell_account") }),
      },
      {
        name: "history",
        account: true,
        trigger: (page) =>
          page
            .getByRole("button", { name: exact("en", "history_heading") })
            .first(),
      },
      {
        name: "history-delete-confirm",
        account: true,
        before: (page) => openHistory(page, "en"),
        trigger: (page) =>
          page
            .getByRole("button", { name: exact("en", "history_delete") })
            .first(),
      },
      {
        name: "history-restart-confirm",
        account: true,
        before: (page) => openHistory(page, "en"),
        trigger: (page) =>
          page
            .getByRole("button", { name: exact("en", "history_restart") })
            .first(),
      },
      {
        name: "history-revoke-confirm",
        account: true,
        before: (page) => openHistory(page, "en"),
        trigger: (page) =>
          page.getByRole("button", { name: exact("en", "history_revoke") }),
      },
    ];
    for (const dialogCase of dialogCases) {
      if (!selected(dialogCase.name)) continue;
      const { context, page } = await newPage(browser, {
        language: "en",
        ...(dialogCase.account ? { storageState } : {}),
      });
      try {
        await dialogCase.before?.(page);
        const layers = () =>
          page.locator("[role=dialog],[role=alertdialog]").count();
        const before = await layers();
        const trigger = dialogCase.trigger(page);
        // The code step is not opened by a control; it replaces the email step
        // inside the open dialog. It is checked for its trap and Escape only.
        const opened = dialogCase.name !== "sign-in-code-step";
        if (opened) {
          await trigger.focus();
          await page.keyboard.press("Enter");
          await page.waitForFunction(
            (count) =>
              document.querySelectorAll("[role=dialog],[role=alertdialog]")
                .length > count,
            before,
          );
          await settled(page);
        }
        const focusOnOpen = await page.evaluate(() => {
          const dialog = [
            ...document.querySelectorAll("[role=dialog],[role=alertdialog]"),
          ].at(-1);
          return !!dialog?.contains(document.activeElement);
        });
        let escaped = 0;
        const names: string[] = [];
        for (let index = 0; index < 40; index++) {
          await page.keyboard.press("Tab");
          const step = await page.evaluate(() => {
            const dialog = [
              ...document.querySelectorAll("[role=dialog],[role=alertdialog]"),
            ].at(-1);
            const element = document.activeElement as HTMLElement | null;
            return {
              inside: !!dialog?.contains(element),
              name: (
                element?.getAttribute("aria-label") ??
                element?.innerText ??
                ""
              )
                .trim()
                .slice(0, 40),
            };
          });
          if (!step.inside) escaped++;
          if (index < 20) names.push(step.name);
        }
        const shiftOk = await (async () => {
          for (let index = 0; index < 20; index++)
            await page.keyboard.press("Shift+Tab");
          return page.evaluate(() => {
            const dialog = [
              ...document.querySelectorAll("[role=dialog],[role=alertdialog]"),
            ].at(-1);
            return !!dialog?.contains(document.activeElement);
          });
        })();
        const open = await layers();
        const role = await topDialog(page).getAttribute("role");
        await page.keyboard.press("Escape");
        await page.waitForTimeout(500);
        dialogs[dialogCase.name] = {
          role,
          focusOnOpen,
          tabsOutsideDialog: escaped,
          shiftTabStaysInside: shiftOk,
          order: names,
          closedByEscape: (await layers()) === open - 1,
          focusReturnedToTrigger: opened
            ? await trigger
                .evaluate((node) => node === document.activeElement)
                .catch(() => false)
            : null,
          focusAfterClose: await page.evaluate(() => {
            const element = document.activeElement as HTMLElement | null;
            return element === document.body
              ? "body"
              : `${element?.tagName.toLowerCase()}:${(element?.getAttribute("aria-label") ?? element?.innerText ?? "").trim().slice(0, 40)}`;
          }),
        };
      } catch (error) {
        dialogs[dialogCase.name] = { error: String(error).slice(0, 300) };
      }
      console.log(
        dialogCase.name,
        JSON.stringify(dialogs[dialogCase.name]).slice(0, 200),
      );
      await context.close();
    }
    results.dialogs = dialogs;

    // Quota choice is an inline alertdialog, not a modal: focus moves into it
    // when it appears, and Cancel returns focus to the reference input.
    {
      const { context, page } = await newPage(browser, { language: "en" });
      await page.getByRole("textbox").first().fill(beyond(23));
      const check = page
        .getByRole("button", { name: /^Check\b|prüfen$/u })
        .first();
      await check.focus();
      await page.keyboard.press("Enter");
      await page.getByTestId("quota-choice").waitFor({ timeout: 30_000 });
      await settled(page);
      const focusInside = await page
        .getByTestId("quota-choice")
        .evaluate((node) => node.contains(document.activeElement));
      const describe = () =>
        page.evaluate(() => {
          const element = document.activeElement as HTMLElement | null;
          return element
            ? `${element.tagName.toLowerCase()}${element.id ? `#${element.id}` : ""}${[
                ...element.classList,
              ]
                .slice(0, 2)
                .map((name) => `.${name}`)
                .join(
                  "",
                )}${element.getAttribute("aria-label") || element.innerText ? `:${(element.getAttribute("aria-label") ?? element.innerText).trim().slice(0, 40)}` : ""}`
            : null;
        });
      const focused = await describe();
      await page
        .getByTestId("quota-choice")
        .getByRole("button", { name: exact("en", "quota_choice_dismiss") })
        .focus();
      await page.keyboard.press("Enter");
      await page
        .getByTestId("quota-choice")
        .waitFor({ state: "detached", timeout: 10_000 });
      await settled(page);
      const focusAfterDismiss = await describe();
      const dismissReturnsToInput = await page.evaluate(
        () => document.activeElement?.tagName === "TEXTAREA",
      );
      results.quotaChoice = {
        focusInside,
        focused,
        focusAfterDismiss,
        dismissReturnsToInput,
      };
      await context.close();
    }

    // The same choice for a History restart: the balance is shown as one
    // check (a faked /v1/quota read; the API stays the billing authority), so
    // restarting a two-Reference entry asks first. Cancel returns focus to the
    // Restart button that led there.
    if (selected("history-quota-choice")) {
      const { context, page } = await newPage(browser, {
        language: "en",
        storageState,
      });
      await context.route("**/v1/quota", async (route) => {
        const response = await route.fetch();
        const lower = (value: unknown): unknown =>
          Array.isArray(value)
            ? value.map(lower)
            : value && typeof value === "object"
              ? Object.fromEntries(
                  Object.entries(value).map(([key, inner]) => [
                    key,
                    key === "remaining" && typeof inner === "number"
                      ? Math.min(inner, 1)
                      : lower(inner),
                  ]),
                )
              : value;
        await route.fulfill({ response, json: lower(await response.json()) });
      });
      await openHistory(page, "en");
      const restart = page
        .getByRole("button", { name: exact("en", "history_restart") })
        .first();
      await restart.focus();
      await page.keyboard.press("Enter");
      await page
        .getByRole("alertdialog")
        .getByRole("button", { name: exact("en", "history_restart_confirm") })
        .click();
      const choice = page.getByTestId("quota-choice");
      await choice.waitFor({ timeout: 30_000 });
      await settled(page);
      const focusInside = await choice.evaluate((node) =>
        node.contains(document.activeElement),
      );
      await choice
        .getByRole("button", { name: exact("en", "quota_choice_dismiss") })
        .focus();
      await page.keyboard.press("Enter");
      await choice.waitFor({ state: "detached", timeout: 10_000 });
      await settled(page);
      results.historyQuotaChoice = {
        focusInside,
        dismissReturnsToRestart: await restart.evaluate(
          (node) => node === document.activeElement,
        ),
      };
      await context.close();
    }

    // 2.2.1, one-time code: the expiry is stated at the code step, and a new
    // code can be requested once the resend wait ends; the address is kept.
    {
      const { context, page } = await newPage(browser, { language: "en" });
      await openSignIn(page, "en");
      const email = address("resend");
      await requestCode(page, "en", email);
      const resend = page.getByRole("button", {
        name: exact("en", "auth_resend"),
      });
      const started = Date.now();
      const disabledAtFirst = await resend.isDisabled();
      const statusText = await page
        .getByRole("dialog")
        .getByRole("status")
        .first()
        .innerText()
        .catch(() => null);
      await page.waitForFunction(
        (name) =>
          [...document.querySelectorAll("button")].some(
            (button) => button.innerText.trim() === name && !button.disabled,
          ),
        messages.en.auth_resend!,
        { timeout: 120_000 },
      );
      const waitedSeconds = Math.round((Date.now() - started) / 1000);
      await resend.click();
      await settled(page);
      results.oneTimeCode = {
        statusText,
        resendDisabledAtFirst: disabledAtFirst,
        resendEnabledAfterSeconds: waitedSeconds,
        addressKeptAfterResend:
          (await page.getByLabel(exact("en", "auth_email")).inputValue()) ===
          email,
        codeFieldStillOffered: await page
          .getByLabel(exact("en", "auth_code"))
          .isVisible(),
      };
      await context.close();
    }

    // 2.2.1, idle sessions: wait out the rest of the idle time, then act.
    const timing: Record<string, unknown> = {};
    for (const entry of idle) {
      const remaining = entry.started + idleSeconds * 1000 - Date.now();
      if (remaining > 0)
        await new Promise((done) => setTimeout(done, remaining));
      const idleFor = Math.round((Date.now() - entry.started) / 1000);
      const { page } = entry;
      let succeeded = false;
      try {
        if (entry.name === "account") {
          await openHistory(page, "en");
          await page
            .getByRole("button", { name: exact("en", "history_delete") })
            .first()
            .waitFor({ timeout: 20_000 });
          await page.keyboard.press("Escape");
        }
        // In place, without a reload: the page must renew its own token.
        await runCheck(page, two);
        succeeded = true;
      } catch {
        succeeded = false;
      }
      timing[entry.name] = {
        idleSeconds: idleFor,
        actedAfterIdle: succeeded,
        tokenAndSessionRequestsAfterIdle: [...new Set(entry.requests)],
        unauthorizedResponses: entry.unauthorized,
        signInPromptShown:
          (await page
            .getByRole("dialog", { name: exact("en", "auth_sign_in") })
            .count()) > 0,
        sessionExpiredShown:
          (await page.getByText(messages.en.auth_expired!).count()) > 0,
      };
      console.log(entry.name, JSON.stringify(timing[entry.name]));
      await entry.context.close();
    }
    results.timing = timing;
  } finally {
    await browser.close();
  }
  const output = only
    ? resolve(stateDir, `partial-${only}.json`)
    : resolve(root, "docs/evidence/256-wcag/web-hosted-browser-passes.json");
  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(output, `${JSON.stringify(results, null, 2)}\n`);
  console.log(`wrote ${output}`);
}

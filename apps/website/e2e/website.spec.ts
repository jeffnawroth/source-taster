// SPDX-License-Identifier: AGPL-3.0-or-later
import { test, expect } from "@playwright/test";
import { openDocumentationSearch } from "./search.ts";
import publication from "../publication.json" with { type: "json" };
const websiteOrigin = `http://127.0.0.1:${process.env.SOURCE_TASTER_WEBSITE_E2E_PORT ?? "53115"}`;
import { informationLinks } from "@source-taster/ui/information";

test("reader opens a documentation deep link and switches to its counterpart", async ({
  page,
  request,
}) => {
  const response = await request.get("/docs/en/how-the-check-works/");
  expect(response.status()).toBe(200);
  expect(response.headers()["set-cookie"]).toBeUndefined();
  expect(response.headers()["x-robots-tag"]).toContain("noindex");
  await page.goto("/docs/en/how-the-check-works/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "How the check works",
  );
  await expect(
    page.getByText("A verdict is not proof of deception.", { exact: false }),
  ).toBeVisible();
  await page.getByRole("link", { name: "DE Deutsch", exact: true }).click();
  await expect(page).toHaveURL(/\/docs\/de\/how-the-check-works\/$/);
  await expect(page.locator("html")).toHaveAttribute("lang", "de");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "So funktioniert die Prüfung",
  );
});

test("bare entry follows browser language without changing explicit language URLs or storing Preferences", async ({
  browser,
  request,
}) => {
  for (const [locale, target] of [
    ["de-AT", "de"],
    ["fr-FR", "en"],
  ]) {
    // Negotiation is server-side: it must work without client scripts.
    const context = await browser.newContext({
      locale,
      javaScriptEnabled: false,
    });
    const page = await context.newPage();
    await page.goto("/?private-query=do-not-forward");
    await expect(page).toHaveURL(`${websiteOrigin}/${target}/`);
    await page.goto("/en/faq/");
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    expect(await context.cookies()).toEqual([]);
    expect(
      await page.evaluate(() => ({
        local: Object.keys(localStorage),
        session: Object.keys(sessionStorage),
      })),
    ).toEqual({ local: [], session: [] });
    await context.close();
  }
  for (const [acceptLanguage, target] of [
    ["de-AT,de;q=0.9,en;q=0.8", "de"],
    ["fr-FR,en;q=0.5,de;q=0.4", "en"],
    ["fr-CH,de-CH;q=0.7,en;q=0.3", "de"],
    ["en;q=0,de;q=0.1", "de"],
    ["DE", "de"],
    ["fr", "en"],
    ["", "en"],
  ] as const) {
    const entry = await request.get("/?private-query=do-not-forward", {
      headers: { "accept-language": acceptLanguage },
      maxRedirects: 0,
    });
    expect(entry.status(), acceptLanguage).toBe(302);
    expect(entry.headers().location, acceptLanguage).toBe(`/${target}/`);
    expect(entry.headers().vary).toContain("Accept-Language");
    expect(entry.headers()["cache-control"]).toBe("no-store");
    expect(entry.headers()["set-cookie"]).toBeUndefined();
  }
  const canonical = await request.get("/de/faq", { maxRedirects: 0 });
  expect(canonical.status()).toBe(308);
  expect(canonical.headers().location).toBe("/de/faq/");
  expect((await request.get("/docs/en/missing/")).status()).toBe(404);
});

test("documentation search stays local, language-scoped and keyboard accessible", async ({
  page,
  context,
}) => {
  const requests: string[] = [];
  page.on("request", (req) => requests.push(req.url()));
  await page.goto("/docs/en/");
  await openDocumentationSearch(page);
  const query = page.getByRole("searchbox", {
    name: "Search documentation",
    exact: true,
  });
  await query.fill("citation style");
  await query.press("Enter");
  const result = page.getByRole("link", {
    name: "Language and citation style",
    exact: true,
  });
  await expect(result).toHaveCount(1);
  const results = page.getByRole("region", {
    name: "Search results",
    exact: true,
  });
  await expect(
    results.getByRole("link", { name: "Language and citation style" }),
  ).toHaveAttribute("href", "/docs/en/preferences/");
  await query.fill("zzzzuniquenomatch");
  await query.press("Enter");
  await expect(page.getByRole("status")).toHaveText(
    "No matching pages. Try another word.",
  );
  await query.press("Escape");
  await page.getByRole("link", { name: "DE Deutsch", exact: true }).click();
  await expect(
    page.getByRole("link", {
      name: "Wie ändere ich Sprache und Stil?",
    }),
  ).toHaveAttribute("href", "/docs/de/preferences/");
  await openDocumentationSearch(page);
  await page.getByRole("searchbox").fill("Zitierstil");
  await page.getByRole("searchbox").press("Enter");
  await expect(
    page
      .getByRole("region", { name: "Suchergebnisse" })
      .getByRole("link", { name: "Sprache und Zitierstil" }),
  ).toHaveAttribute("href", "/docs/de/preferences/");
  expect(requests.every((url) => new URL(url).origin === websiteOrigin)).toBe(
    true,
  );
  expect(
    requests.some((url) => /citation|zzzzunique|Zitierstil/.test(url)),
  ).toBe(false);
  expect(await context.cookies()).toEqual([]);
  expect(
    await page.evaluate(() => ({
      local: Object.keys(localStorage),
      session: Object.keys(sessionStorage),
    })),
  ).toEqual({ local: [], session: [] });
});

test("every information page has a translated counterpart and versioned legal drafts", async ({
  page,
  request,
}) => {
  for (const language of ["en", "de"] as const) {
    for (const route of [
      "",
      "faq/",
      "contact/",
      "accessibility/",
      "legal-notice/",
      "terms/",
      "privacy/",
      "withdrawal/",
    ]) {
      await page.goto(`/${language}/${route}`);
      await expect(page.locator("html")).toHaveAttribute("lang", language);
      await expect(page.getByRole("heading", { level: 1 })).not.toBeEmpty();
      for (const legal of [
        "legal-notice",
        "terms",
        "privacy",
        "withdrawal",
      ] as const) {
        const link = page.locator(`footer a[href='/${language}/${legal}/']`);
        await expect(link).toHaveCount(1);
        const response = await request.get(
          (await link.getAttribute("href")) ?? "",
        );
        expect(response.status()).toBe(200);
        expect(await response.text()).toContain(
          publication.legalVersions[language][legal],
        );
      }
      const other = language === "en" ? "de" : "en";
      await expect(
        page.getByRole("link", {
          name: other === "de" ? "DE Deutsch" : "EN English",
          exact: true,
        }),
      ).toHaveAttribute("href", `/${other}/${route}`);
    }
  }
});

test("publication commands reject incomplete drafts and production cannot serve the preview", async () => {
  const { spawnSync } = await import("node:child_process");
  for (const args of [
    ["scripts/build.ts", "--publication"],
    ["scripts/serve.ts", "--publication", "--directory", "dist-preview"],
  ]) {
    const result = spawnSync(process.execPath, args, { encoding: "utf8" });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("real HTTPS domain");
    expect(result.stderr).toContain("monitored support address");
    expect(result.stderr).toContain("seller name");
    expect(result.stderr).toContain(
      "de/terms: approved legal version required",
    );
    expect(result.stderr).toContain(
      "en/terms: approved legal version required",
    );
    expect(result.stderr).toContain("claims: current release review required");
  }
  const productionPreview = spawnSync(
    process.execPath,
    ["scripts/serve.ts", "--preview"],
    { encoding: "utf8", env: { ...process.env, NODE_ENV: "production" } },
  );
  expect(productionPreview.status).not.toBe(0);
  expect(productionPreview.stderr).toContain("local-only");
});

test("every link the clients share through the UI seam opens its page in the same language", async ({
  page,
}) => {
  for (const language of ["de", "en"] as const) {
    const links = informationLinks(language);
    expect(links.map((link) => link.id)).toEqual([
      "help",
      "contact",
      "legal-notice",
      "terms",
      "privacy",
      "withdrawal",
    ]);
    for (const link of links) {
      const response = await page.goto(link.href);
      expect(response?.status(), link.href).toBe(200);
      await expect(page.locator("html")).toHaveAttribute("lang", language);
      await expect(page.getByRole("heading", { level: 1 })).not.toBeEmpty();
    }
  }
});

test("the Structuring preview is documented in both languages and found by search", async ({
  page,
}) => {
  for (const [language, query, title, searchbox] of [
    ["en", "Harvard", "Structuring references", "Search documentation"],
    ["de", "Harvard", "Referenzen strukturieren", "Dokumentation durchsuchen"],
  ] as const) {
    await page.goto(`/docs/${language}/`);
    await openDocumentationSearch(page);
    const box = page.getByRole("searchbox", { name: searchbox, exact: true });
    await box.fill(query);
    await box.press("Enter");
    await page
      .locator("#search-results")
      .getByRole("link", { name: title, exact: true })
      .click();
    await expect(page).toHaveURL(new RegExp(`/docs/${language}/structuring/$`));
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(title);
    await expect(page.locator("article")).toContainText(
      language === "en" ? "not been verified" : "nicht geprüft",
    );
  }
});

test("FAQ and documentation explain the same public-preview limits without a quality claim", async ({
  page,
}) => {
  for (const [language, limits, human] of [
    [
      "en",
      [
        "uncalibrated",
        "accuracy has not been measured",
        "Not checked",
        "Not verifiable",
        "not qualified for decisions",
      ],
      "A verdict is not proof of deception",
    ],
    [
      "de",
      [
        "nicht kalibriert",
        "Genauigkeit wurde nicht gemessen",
        "Nicht geprüft",
        "Nicht verifizierbar",
        "nicht für Entscheidungen qualifiziert",
      ],
      "Ein Befund ist kein Beweis für Täuschung",
    ],
  ] as const) {
    await page.goto(`/${language}/faq/`);
    const article = page.locator("main");
    for (const fact of limits) await expect(article).toContainText(fact);
    await expect(article).toContainText(human);
    // Search the actual local index and follow its result to the explanation.
    await page.goto(`/docs/${language}/`);
    await openDocumentationSearch(page);
    await page.getByRole("searchbox").fill("doi.org");
    await page.getByRole("searchbox").press("Enter");
    await page
      .getByRole("region", {
        name: language === "en" ? "Search results" : "Suchergebnisse",
        exact: true,
      })
      .getByRole("link", {
        name:
          language === "en"
            ? "How the check works"
            : "So funktioniert die Prüfung",
        exact: true,
      })
      .click();
    for (const fact of limits) await expect(article).toContainText(fact);
    await expect(article).toContainText(human);
  }
});

test("retry help describes automatic progress reconnection in both languages", async ({
  page,
}) => {
  await page.goto("/docs/en/errors-and-retry/");
  await expect(page.locator("article")).toContainText(
    "automatically reconnects",
  );
  await expect(page.locator("article")).toContainText("last received event");
  await page.getByRole("link", { name: "DE Deutsch", exact: true }).click();
  await expect(page.locator("article")).toContainText("automatisch erneut");
  await expect(page.locator("article")).toContainText(
    "zuletzt empfangenen Ereignis",
  );
});

test("readers can download licenses and Corresponding Source bound to the served search WASM", async ({
  page,
  request,
}) => {
  const { createHash } = await import("node:crypto");
  await page.goto("/docs/en/");
  await page
    .getByRole("link", { name: "Search licenses and source", exact: true })
    .click();
  await expect(page).toHaveURL(/\/third-party\/pagefind\/en\/$/);
  await expect(
    page.getByRole("link", {
      name: "Copyright and third-party notices",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "GNU GPL version 3" }),
  ).toHaveCount(0);
  const source = await request.get(
    "/third-party/pagefind/corresponding-source.tar.gz",
  );
  expect(source.status()).toBe(200);
  expect((await source.body()).length).toBeGreaterThan(100_000);
  const response = await request.get("/third-party/pagefind/manifest.json");
  expect(response.status()).toBe(200);
  const manifest = (await response.json()) as {
    version: string;
    licenses: Record<string, string>;
    source: { sha256: string };
    objects: Record<string, string>;
  };
  expect(manifest.version).toBe("1.6.0");
  expect(manifest.licenses).toEqual({ pagefind: "MIT", gzJs: "MIT" });
  expect(manifest.source.sha256).toBe(
    createHash("sha256")
      .update(await source.body())
      .digest("hex"),
  );
  for (const path of [
    "pagefind/de/wasm.de.pagefind",
    "pagefind/en/wasm.en.pagefind",
    "pagefind/en/wasm.unknown.pagefind",
  ]) {
    const object = await request.get(`/${path}`);
    expect(object.status()).toBe(200);
    expect(manifest.objects[path]).toBe(
      createHash("sha256")
        .update(await object.body())
        .digest("hex"),
    );
  }
  for (const path of ["/third-party/pagefind/NOTICE.txt"]) {
    const text = await request.get(path);
    expect(text.status()).toBe(200);
    expect((await text.text()).length).toBeGreaterThan(100);
  }
});

test("source-access pages follow footer language, switch counterparts and serve every download", async ({
  page,
  request,
}) => {
  for (const [language, title, other, counterpart] of [
    ["de", "Suchlizenzen und Quellcode", "en", "EN English"],
    ["en", "Search licenses and source", "de", "DE Deutsch"],
  ] as const) {
    await page.goto(`/docs/${language}/`);
    await page.getByRole("link", { name: title, exact: true }).click();
    await expect(page).toHaveURL(
      new RegExp(`/third-party/pagefind/${language}/$`),
    );
    await expect(page.locator("html")).toHaveAttribute("lang", language);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(title);
    await expect(page).toHaveTitle(`${title} · Source Taster`);
    await expect(page.locator('meta[name="description"]')).toHaveAttribute(
      "content",
      /.+/,
    );
    for (const link of await page.locator("main ul a").all()) {
      const response = await request.get((await link.getAttribute("href"))!);
      expect(response.status()).toBe(200);
      expect((await response.body()).length).toBeGreaterThan(100);
    }
    await page.getByRole("link", { name: counterpart, exact: true }).click();
    await expect(page).toHaveURL(
      new RegExp(`/third-party/pagefind/${other}/$`),
    );
    await expect(page.locator("html")).toHaveAttribute("lang", other);
  }
});

test("the footer's source page names the build's commit and serves its notices (#270)", async ({
  page,
  request,
}) => {
  for (const [language, title, legal] of [
    ["de", "Quellcode und Lizenzen", "Rechtliche Informationen"],
    ["en", "Source and licenses", "Legal information"],
  ] as const) {
    await page.goto(`/${language}/`);
    const link = page
      .getByRole("navigation", { name: legal })
      .getByRole("link", { name: title, exact: true });
    await link.focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(new RegExp(`/${language}/source/$`));
    await expect(page.locator("html")).toHaveAttribute("lang", language);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(title);
    await expect(page.getByText("AGPL-3.0-or-later").first()).toBeVisible();
    // The tree is the build's own commit, never a moving branch.
    await expect(page.locator("main [data-source-tree]")).toHaveAttribute(
      "href",
      /^https:\/\/github\.com\/jeffnawroth\/source-taster\/tree\/[0-9a-f]{40}$/,
    );
    for (const notice of await page
      .locator("main ul.source-downloads a:not([data-source-tree])")
      .all()) {
      const response = await request.get((await notice.getAttribute("href"))!);
      expect(response.status()).toBe(200);
      expect((await response.body()).length).toBeGreaterThan(100);
    }
  }
});

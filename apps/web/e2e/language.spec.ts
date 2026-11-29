// SPDX-License-Identifier: AGPL-3.0-or-later
// WCAG 3.1.2 Language of Parts (#316): Reference text and source fields in
// another language than the interface say so. Real browser, real shared UI and
// a real server whose Crossref fixture states the record's language.
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { wcagTags } from "./support/axe.ts";
import {
  choosePreferences,
  newCheck,
  openEvidence,
  openReference,
} from "./support/workspace.ts";

const cyrillic =
  "Иванов, И. (2020). Проверка источников. Вестник науки, 5, 11–12. https://doi.org/10.5555/browser-language";
const latin =
  "Aspelmeyer, M. (2009). Measured measurement. Nature Physics, 5, 11–12. https://doi.org/10.1038/nphys1170";

for (const language of ["en", "de"] as const)
  test(`marks the language of a Cyrillic Reference and its source record in ${language}`, async ({
    page,
  }) => {
    await page.goto("/");
    await choosePreferences(page, { language });
    await expect(page.locator("html")).toHaveAttribute("lang", language);
    await page.getByRole("textbox").fill(cyrillic);
    await page
      .getByRole("button", {
        name: language === "en" ? "Check reference" : "Referenz prüfen",
        exact: true,
      })
      .click();
    await openReference(page, 1);
    const detail = page.getByRole("region", {
      name: /^(Reference detail|Referenzdetails)$/,
      exact: true,
    });
    // The user's own text: a script finding only, never a named language.
    await expect(detail.getByRole("heading", { level: 2 })).toHaveAttribute(
      "lang",
      "und-Cyrl",
    );
    await expect(
      detail.getByText("Иванов, И. (2020).", { exact: false }).first(),
    ).toBeVisible();
    await expect(
      detail.locator("p.detail-original, .detail-original"),
    ).toHaveAttribute("lang", "und-Cyrl");
    await expect(
      page.getByRole("grid").locator(".card-title span[lang]"),
    ).toHaveAttribute("lang", "und-Cyrl");
    // The record states Russian and its title is Cyrillic: its own language.
    await openEvidence(detail);
    await expect(
      detail.locator(".detail-cand-title [lang]").first(),
    ).toHaveAttribute("lang", "ru");
    await expect(
      detail.locator(".detail-compare [data-field=title] td span[lang]").last(),
    ).toHaveAttribute("lang", "ru");
    // The interface text around them keeps the interface language.
    await expect(detail.locator(".detail-eyebrow").first()).not.toHaveAttribute(
      "lang",
      /./,
    );
    expect(
      (await new AxeBuilder({ page }).withTags(wcagTags).analyze()).violations,
    ).toEqual([]);
  });

test("leaves a Latin-script Reference unmarked so it inherits the interface language", async ({
  page,
}) => {
  await page.goto("/");
  await choosePreferences(page, { language: "de" });
  await page.getByRole("textbox").fill(latin);
  await page
    .getByRole("button", { name: "Referenz prüfen", exact: true })
    .click();
  await openReference(page, 1);
  const detail = page.getByRole("region", {
    name: "Referenzdetails",
    exact: true,
  });
  await expect(detail.getByRole("heading", { level: 2 })).not.toHaveAttribute(
    "lang",
    /./,
  );
  await expect(detail.locator(".detail-original")).not.toHaveAttribute(
    "lang",
    /./,
  );
  // Nothing inside the result claims a language the product does not know.
  await openEvidence(detail);
  await expect(detail.locator("[lang]")).toHaveCount(0);
  await newCheck(page);
});

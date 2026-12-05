// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, test } from "@playwright/test";
import { buildExtension } from "../e2e/support/build.ts";
import { launchFirefox } from "../e2e/support/firefox.ts";
import {
  qualificationApiUrl,
  qualificationWebUrl,
} from "../e2e/support/qualification-ports.ts";

for (const [languages, label] of [
  ["fr,de,en", "Referenz"],
  ["fr,es", "Reference"],
]) {
  test(`native Firefox selects the first supported browser language from ${languages}`, async () => {
    const build = await buildExtension("firefox", {
      SOURCE_TASTER_EXTENSION_API_URL: qualificationApiUrl,
      SOURCE_TASTER_EXTENSION_WEBSITE_URL: qualificationWebUrl,
    });
    const browser = await launchFirefox(build.outDir, languages);
    try {
      await browser.clickToolbarButton();
      expect((await browser.find("entry", label!)).value).toBe("");
    } finally {
      await browser.close();
      await build.remove();
    }
  });
}

test("native Firefox persists a Guest language switch without changing input or citation style", async () => {
  const build = await buildExtension("firefox", {
    SOURCE_TASTER_EXTENSION_API_URL: qualificationApiUrl,
    SOURCE_TASTER_EXTENSION_WEBSITE_URL: qualificationWebUrl,
  });
  const browser = await launchFirefox(build.outDir);
  try {
    await browser.clickToolbarButton();
    await browser.click(await browser.find("entry", "Reference"));
    await browser.type("Unfinished reference");
    await browser.click(
      await browser.find("pushbutton", "Search or command …"),
    );
    await browser.click(await browser.find("menuitem", "Preferences"));
    const before = (await browser.find("combobox", "Preferred citation style"))
      .value;
    await browser.click(await browser.find("combobox", "Language"));
    await browser.chooseOption("Deutsch");
    await browser.find("combobox", "Sprache");
    expect(
      (await browser.find("combobox", "Bevorzugter Zitierstil")).value,
    ).toBe(before);
    await browser.click(await browser.find("pushbutton", "Schließen"));
    expect((await browser.find("entry", "Referenz")).value).toBe(
      "Unfinished reference",
    );
    await browser.clickToolbarButton();
    await browser.clickToolbarButton();
    await browser.find("entry", "Referenz");
  } finally {
    await browser.close();
    await build.remove();
  }
});

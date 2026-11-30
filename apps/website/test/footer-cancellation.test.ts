// SPDX-License-Identifier: AGPL-3.0-or-later
// #323: with a configured cancellation service, every page's legal footer
// links "{origin}/cancel?language={lang}" without a referrer. The preview build
// the browser suites serve has no origin (see e2e/page-chrome.spec.ts), so this
// renders the real Page.astro through Astro's in-process dev server instead: no
// second website build, no Pagefind, and the preview build stays unchanged.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { dev } from "astro";

const variable = "SOURCE_TASTER_CANCELLATION_SERVICE_ORIGIN";
const origin = "https://cancel.example.test";
const copy = {
  en: { legal: "Legal information", cancellation: "Cancel contracts here" },
  de: {
    legal: "Rechtliche Informationen",
    cancellation: "Verträge hier kündigen",
  },
} as const;
const environment = {
  [variable]: origin,
  ASTRO_TELEMETRY_DISABLED: "1",
  DO_NOT_TRACK: "1",
};
const previous = Object.fromEntries(
  Object.keys(environment).map((key) => [key, process.env[key]]),
);

let server: Awaited<ReturnType<typeof dev>>;
before(async () => {
  Object.assign(process.env, environment);
  server = await dev({
    root: fileURLToPath(new URL("..", import.meta.url)),
    logLevel: "warn",
    server: { host: "127.0.0.1", port: 0 },
    devToolbar: { enabled: false },
  });
});
after(async () => {
  await server?.stop();
  for (const [key, value] of Object.entries(previous))
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
});

const attributes = (tag: string) =>
  new Map(
    [...tag.matchAll(/\s([a-z-]+)="([^"]*)"/gu)].map(
      ([, name = "", value = ""]) => [name, value],
    ),
  );
const anchors = (html: string) =>
  [...html.matchAll(/<a\b([^>]*)>([^]*?)<\/a>/gu)].map(
    ([, tag = "", text = ""]) => ({
      attributes: attributes(tag),
      text: text.trim(),
    }),
  );

for (const language of ["en", "de"] as const) {
  const t = copy[language];
  for (const path of [`/${language}/`, `/docs/${language}/`]) {
    void test(`the legal footer links the configured cancellation service without a referrer (${path})`, async () => {
      const response = await fetch(
        `http://127.0.0.1:${server.address.port}${path}`,
      );
      assert.equal(response.status, 200);
      const html = await response.text();
      const legal = [...html.matchAll(/<nav\b([^>]*)>([^]*?)<\/nav>/gu)].filter(
        ([, tag = ""]) => attributes(tag).get("aria-label") === t.legal,
      );
      assert.equal(legal.length, 1, "one legal footer navigation");
      const links = anchors(legal[0]?.[2] ?? "").filter(
        (link) => link.text === t.cancellation,
      );
      assert.equal(links.length, 1, `one "${t.cancellation}" link`);
      const [link] = links;
      assert.ok(link);
      assert.equal(
        link.attributes.get("href"),
        `${origin}/cancel?language=${language}`,
      );
      assert.equal(link.attributes.get("referrerpolicy"), "no-referrer");
      // No other link on the page leads to the cancellation service.
      assert.equal(
        anchors(html).filter((a) =>
          a.attributes.get("href")?.startsWith(origin),
        ).length,
        1,
      );
    });
  }
}

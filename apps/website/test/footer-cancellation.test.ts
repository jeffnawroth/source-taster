// SPDX-License-Identifier: AGPL-3.0-or-later
// #323: with a configured cancellation service, every page's legal footer
// links "{origin}/cancel?language={lang}" without a referrer. The preview build
// the browser suites serve has no origin (see e2e/page-chrome.spec.ts), so this
// renders the real Page.astro through Astro's in-process dev server instead: no
// second website build, no Pagefind, and the preview build stays unchanged.
// #110: it also shows that the Verdict glyphs fit the hosting policy.
// #223: the same server renders the page head in publication mode, which the
// browser suites cannot reach, to check the Open Graph and X image tags.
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

// The hosting policy (hosting.ts, "style-src 'self'") refuses style attributes:
// a Verdict glyph that needs one is a black disc on the released site.
for (const language of ["en", "de"] as const)
  void test(`the Verdict glyphs need no style attribute (/${language}/)`, async () => {
    const html = await render(`/${language}/`, {});
    assert.doesNotMatch(html, /<[^>]*\sstyle=/u);
    const glyphs = [
      ...html.matchAll(/<svg\b[^>]*data-verdict="[^"]+"[^>]*>[^]*?<\/svg>/gu),
    ].map(([glyph]) => glyph);
    assert.equal(glyphs.length, 4);
    for (const glyph of glyphs) {
      assert.match(glyph, /\sfill="/u);
      assert.match(glyph, /\sstroke-width="/u);
    }
  });

const metaTags = (html: string) =>
  [
    ...(html.match(/<head>([^]*?)<\/head>/u)?.[1] ?? "").matchAll(
      /<meta\b([^>]*)>/gu,
    ),
  ]
    .map(([, tag = ""]) => attributes(tag))
    .filter((tag) =>
      /^(og|twitter):/u.test(tag.get("property") ?? tag.get("name") ?? ""),
    )
    .map((tag) => Object.fromEntries(tag));
async function render(path: string, variables: Record<string, string>) {
  const saved = Object.fromEntries(
    Object.keys(variables).map((key) => [key, process.env[key]]),
  );
  Object.assign(process.env, variables);
  try {
    const response = await fetch(
      `http://127.0.0.1:${server.address.port}${path}`,
    );
    assert.equal(response.status, 200);
    return await response.text();
  } finally {
    for (const [key, value] of Object.entries(saved))
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
  }
}
const alt = {
  en: "Source Taster. Check references against sources. Source Taster compares each reference with public sources and shows the evidence. The decision stays with you.",
  de: "Source Taster. Referenzen mit Quellen abgleichen. Source Taster gleicht jede Referenz mit öffentlichen Quellen ab und zeigt die Belege. Entscheiden Sie selbst.",
} as const;

for (const language of ["en", "de"] as const)
  for (const path of [`/${language}/`, `/docs/${language}/`]) {
    void test(`a publication head carries absolute Open Graph and X image tags in its language (${path})`, async () => {
      const html = await render(path, {
        SOURCE_TASTER_WEBSITE_PREVIEW: "0",
        SOURCE_TASTER_WEBSITE_DOMAIN: "https://sourcetaster.com",
        [variable]: origin,
      });
      assert.deepEqual(metaTags(html), [
        {
          property: "og:image",
          content: `https://sourcetaster.com/social-${language}-1200x630.png`,
        },
        { property: "og:image:width", content: "1200" },
        { property: "og:image:height", content: "630" },
        { property: "og:image:alt", content: alt[language] },
        { name: "twitter:card", content: "summary_large_image" },
        {
          name: "twitter:image",
          content: `https://sourcetaster.com/x-${language}-1200x600.png`,
        },
        { name: "twitter:image:alt", content: alt[language] },
      ]);
    });

    void test(`a draft head has no image tags even when a domain is in the environment (${path})`, async () => {
      const html = await render(path, {
        SOURCE_TASTER_WEBSITE_PREVIEW: "1",
        SOURCE_TASTER_WEBSITE_DOMAIN: "https://sourcetaster.com",
      });
      assert.deepEqual(metaTags(html), []);
    });
  }

void test("the free withdrawal page says that the preview sells nothing", async () => {
  const english = await render("/en/withdrawal/", {
    [variable]: "",
    SOURCE_TASTER_WEBSITE_PREVIEW: "1",
  });
  assert.match(
    english,
    /The public preview is free\. Nothing is sold during the preview\./u,
  );
  const german = await render("/de/withdrawal/", {
    [variable]: "",
    SOURCE_TASTER_WEBSITE_PREVIEW: "1",
  });
  assert.match(
    german,
    /Die öffentliche Vorschau ist kostenlos\. Während der Vorschau wird nichts verkauft\./u,
  );
});

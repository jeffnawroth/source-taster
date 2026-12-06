// SPDX-License-Identifier: AGPL-3.0-or-later
// #223: publication pages carry absolute Open Graph and X card image tags built
// from publication.json's domain; draft (preview) builds have no domain and
// carry none, since ogp.me defines `og:image` as an absolute URL. Alt text,
// width and height come from the committed release imagery manifest.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { socialImageTags, type SocialImage } from "../src/metadata.ts";

const { images } = JSON.parse(
  await readFile(
    new URL(
      "../../../packages/release-imagery/exports/manifest.json",
      import.meta.url,
    ),
    "utf8",
  ),
) as { images: SocialImage[] };

const alt = {
  en: "Source Taster. Check references against sources. Source Taster compares each reference with public sources and shows the evidence. The decision stays with you.",
  de: "Source Taster. Referenzen mit Quellen abgleichen. Source Taster gleicht jede Referenz mit öffentlichen Quellen ab und zeigt die Belege. Entscheiden Sie selbst.",
} as const;

for (const language of ["en", "de"] as const) {
  void test(`a domain gives absolute Open Graph and X image tags (${language})`, () => {
    assert.deepEqual(
      socialImageTags("https://sourcetaster.com", language, images),
      [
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
      ],
    );
  });

  void test(`no domain gives no image tags (${language})`, () => {
    assert.deepEqual(socialImageTags(null, language, images), []);
  });
}

void test("the domain's trailing slash does not change the image URL", () => {
  const [image] = socialImageTags("https://sourcetaster.com/", "en", images);
  assert.equal(
    image?.content,
    "https://sourcetaster.com/social-en-1200x630.png",
  );
});

void test("a missing image or alt text fails instead of emitting partial tags", () => {
  assert.throws(
    () =>
      socialImageTags(
        "https://sourcetaster.com",
        "de",
        images.filter((image) => image.file !== "x-de-1200x600.png"),
      ),
    /x-de-1200x600\.png/,
  );
  assert.throws(
    () =>
      socialImageTags(
        "https://sourcetaster.com",
        "en",
        images.map((image) => ({ ...image, alt: { ...image.alt, en: " " } })),
      ),
    /alt/,
  );
});

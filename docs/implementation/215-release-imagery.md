# #215 — Truthful store and social release imagery

Public implementation completed on 12 November 2026 under the TDD workflow, on
`implement/215-release-imagery`. The branch contains the integration tip
`59f4f85` and the final-capture gate commit `b588c9c`. A second fetch, after the final capture and
before the report, found `implement/design-remaining` at `aada5ed`, already contained, so
no further merge was needed. Scope follows the owner's decision: public
preparation only. Nothing was uploaded, published or registered, no domain was
bought, and no rating, metric, price or certification appears in any image.

Amended on 12 November 2026 on `feat/215-x-card-amo-en` after two owner decisions:
dedicated 2:1 X card files (the X ratio is now resolved from a primary source)
and English as the one AMO screenshot set. Both are described where they apply
below. The final set was captured again from code commit `f90512f` (the manifest's
`commit` field), which adds the tiled-capture check described under Checks.

## Delivered

- **`packages/release-imagery`** (`@source-taster/release-imagery`, private):
  - `src/specs.ts`: the 18-file image set (see below).
  - `src/fixtures.ts`: three invented References and `fixtureSha256`, the hash
    of exactly the input the capture pastes.
  - `src/claims.ts`: every claim the images picture or state, each tied to an
    implementation record, a spec file and a literal test title.
  - `src/copy.ts`: DE/EN headlines, captions and alt text; the claims of every
    image.
  - `src/manifest.ts`, `src/validate.ts`: manifest builder, an IHDR reader and
    structural checks (exact size, 8-bit RGB PNG, hashes, no missing or
    unlisted file; for X cards also ratio 2:1, the 300×157 and 4096×4096 limits
    and less than 5 MB; the `amoUpload` mark of every AMO image against the spec).
  - `src/gate.ts`: `finalCaptureGate`. `--final` is refused unless `0a1c6ac`
    (the D Reference detail, #243; before the D rebuild `b588c9c`) is an
    ancestor of `HEAD`; a git error closes the gate.
  - `scripts/capture.ts`: drives the real native Chromium side panel through
    the repository's CDP `Panel` driver against the real server and worker.
  - `scripts/compose.ts`: lays out the store, promo and social images in
    Playwright HTML with Atkinson Hyperlegible Next and the brand mark.
  - `scripts/run.ts`: the manual entry point `imagery:capture`.
    Without `--final` it is a dry run into `--out` (default `.dry-run`,
    git-ignored). With `--final` it writes `exports/`.
  - `exports/`: the committed final set, `captures/` (the raw panel
    captures) and `manifest.json`.
- The script is named `imagery:capture`, never `build` or `test`, so no
  product build, turbo task or `pnpm test` starts a browser or a server.

### Image set

| Files                                              | Size       | Notes                               |
| -------------------------------------------------- | ---------- | ----------------------------------- |
| `cws-{en,de}-{1-workspace,2-overview,3-evidence}`  | 1280×800   | Chrome Web Store screenshots        |
| `amo-{en,de}-{1-workspace,2-overview,3-evidence}`  | 1280×960   | AMO 4:3 candidates (conditional); `amo-en-*` is the set to upload, `amo-de-*` is not uploaded to AMO |
| `promo-small-440x280`, `promo-marquee-1400x560`    | as named   | language-neutral, mark and name only |
| `social-{en,de}-1200x630`                          | 1200×630   | Open Graph (1.91:1), typographic, no product capture |
| `x-{en,de}-1200x600`                               | 1200×600   | X card (2:1), same typographic design as `social-*`, no product capture |

The store story is workspace → overview → evidence. All files are opaque
8-bit RGB PNG.

The `x-*` files share the `social-*` composition and copy and differ only in
height (600 instead of 630); the 1200×630 files stay for Open Graph. Both carry
the notice and the same claims and alt text.

The manifest field `amoUpload` is present on the `amo-*` images only: `true` for
`amo-en-*`, `false` for `amo-de-*`. The value comes from `amoUploadLocale` in
`src/specs.ts`, and `manifestProblems` fails when an image differs from it.
`amo-de-*` stays in the repository, because regenerating it costs nothing and
the mark keeps it from being uploaded by mistake; it is not a second AMO set.

### Development-preview notice on every image

The product's own notice (`skeleton_notice` in `packages/i18n/messages/*.json`,
read by `productNotice(locale)` in `src/copy.ts`, never retyped) is composed
verbatim, in the image's language, below the copy of every store screenshot
and every social and X preview. The composed notice stays visible regardless
of the panel's scroll position. The manifest records it per image in
`devPreviewNotice` (`carried`, `locale`, `text`). `manifestProblems` fails
when the text differs from the product's own string.

The two promo tiles do not carry it. The recorded reason (also in the
manifest): "mark and name only: the tile pictures and states no product
behaviour, the Chrome Web Store advises against text in promo tiles, and the
four-sentence notice cannot be read at 440×280". The check requires a
non-empty reason for every promo tile.

## Requirements versus recommendations

Re-checked on 12 November 2026 from primary sources. Requirements and
recommendations are kept apart on purpose.

| Source                                                                | Requirement (stated as such)                                                 | Recommendation / not stated                                                                                                   |
| --------------------------------------------------------------------- | ---------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Chrome Web Store, `developer.chrome.com/docs/webstore/images`         | At least 1 screenshot; 1280×800 or 640×400; square corners, full bleed       | Up to 5; prefer 1280×800; show the real experience. Promos: small 440×280, marquee 1400×560 (both optional); avoid text, test at half size, promos are not locale-specific. Format and alpha are **not stated**. |
| AMO, Extension Workshop "Create an appealing listing"                 | Nothing mandatory is stated                                                  | Capture at 1280×800; other sizes at 1.6:1; no practical limit on count; one screenshot set only, descriptions can be localized; avoid text inside images. |
| AMO, addons-server `master` `efa5ee3` (implementation evidence)       | Only when the `content-optimization` waffle switch is on: minimum 1000×750, ratio 4:3 | The switch state on production is **unverified**. The 4:3 files are candidates that satisfy it if it is on; the CWS 1280×800 set also satisfies the 1.6:1 recommendation. |
| Meta sharing docs `developers.facebook.com/docs/sharing/webmasters/images` | Minimum image dimension 200×200; file at most 8 MB                      | At least 1200×630 for high-resolution; at least 600×315 for large link posts; ratio close to 1.91:1; `og:image:width`/`height`. Formats and `og:image:alt` are **not covered** by that page. |
| X cards, `developer.x.com` "Summary card with large image" (Wayback snapshot 2026-02-04, `https://web.archive.org/web/20260204074639/https://developer.x.com/en/docs/x-for-websites/cards/overview/summary-card-with-large-image`) | "Images for this Card support an aspect ratio of 2:1 with minimum dimensions of 300x157 or maximum of 4096x4096 pixels. Images must be less than 5MB in size. JPG, PNG, WEBP and GIF formats are supported. Only the first frame of an animated GIF will be used. SVG is not supported." | The live page now answers 402 and `docs.x.com` has no cards page, so the snapshot is the source. The `x-*` files are 2:1 at 1200×600; the 1200×630 Open Graph files are not used for X. |

The opaque RGB PNG policy is this repository's own recommendation. No checked
source states a no-alpha or 24-bit rule for the Chrome Web Store.

The store guidance was rechecked on 6 December 2026.

- **Decision under the owner's delegation (2026-12-06) — CWS promos.** Keep
  the mark and product name on the calm canvas. Google recommends saturated
  colour where possible, little white or light grey, full use of the region,
  defined edges and a half-size check. The pale canvas can blend into the
  store background, and the centred lockup uses only part of the tile. The
  brand rule reserves colour for meaning and rules out decorative colour fields
  and background gradients. The current lockup preserves that hierarchy and remains
  legible at half size. [Chrome Web Store image guidance](https://developer.chrome.com/docs/webstore/images#promo)
- **Decision under the owner's delegation (2026-12-06) — AMO screenshots.**
  Keep the headline, caption and notice alongside the panel in the English
  upload candidates. Mozilla advises highlighting key features and putting
  explanatory text in localizable screenshot descriptions, with minimal text
  in the images themselves. The composed notice keeps the public-preview
  limitation attached to each image when the panel is scrolled or the image
  is seen on its own. The concise headline and caption identify what the panel
  shows, and the quiet canvas distinguishes them from the product UI. The
  same decision covers the English 1280×800 fallback.
  [Mozilla Extension Workshop screenshot guidance](https://extensionworkshop.com/documentation/develop/create-an-appealing-listing/#focus-on-key-features-in-your-screenshots)

## Copy and alt text

DE and EN copy, with exact Verdict labels and the comma in "Exists, with
deviations" / "Existiert, mit Abweichungen", lives in `src/copy.ts`. It uses no
exclamation mark and no hype word; German is formal ("Sie"). Every image has
alt text in both languages in `manifest.json`.

| Image                 | EN alt (excerpt)                                                                                     |
| --------------------- | ---------------------------------------------------------------------------------------------------- |
| `*-1-workspace`       | A capture of the Source Taster side panel with three pasted References in the input field …          |
| `*-2-overview`        | The Source Taster summary with one count for each Verdict … Correct, Exists, with deviations and DOI conflict … |
| `*-3-evidence`        | The detail of one reference, scrolled to its sources. The section Data sources queried lists each source asked with its outcome … the opened list More Candidates shows each candidate with its source, score and title. |
| `social-en`, `x-en`   | Source Taster. Check References against sources. …                                                   |

## Claim evidence

Every pictured claim maps to an implementation record, a spec file and a
literal test title that must exist as the first argument of `test(` (checked in
`test/claims.test.ts`). `qualified` is `null` for all of them: the behaviour
is implemented and tested, but not release-qualified. The product's own
notice says so, and the workspace capture keeps that notice in view.

| Claim                      | Implementation record       | Spec                              | Test title                                                                       |
| -------------------------- | --------------------------- | --------------------------------- | -------------------------------------------------------------------------------- |
| `side-panel`               | 92-extension-skeleton.md    | `apps/extension/e2e/panel.spec.ts` | the toolbar action opens the real native side panel with the shared Check workspace |
| `verdict-per-reference`    | 92-extension-skeleton.md    | `apps/extension/e2e/panel.spec.ts` | native panel and web keep identical server outcomes for the synthetic witnesses   |
| `summary-counts`           | 82-check-workspace.md       | `apps/web/e2e/workspace.spec.ts`   | summary filters current Verdicts separately from technical Statuses               |
| `doi-conflict`             | 82-check-workspace.md       | `apps/web/e2e/workspace.spec.ts`   | DOI conflict has its own current count and filter                                 |
| `detail-leads-with-verdict`| 212-reference-detail.md     | `apps/web/e2e/reference-detail.spec.ts` | detail leads with the effective Verdict in the documented section order      |
| `german-and-english`       | 92-extension-skeleton.md    | `apps/extension/e2e/panel.spec.ts` | native panel and web keep identical server outcomes for the synthetic witnesses in … |
| `source-evidence-disclosure` | 74-doi-tracer.md          | `apps/web/e2e/doi.spec.ts`         | shows the DOI Verdict with icon, text, field values and evidence in … |

The evidence story pictures the section "Data sources queried" and the
opened list "More Candidates" of the reference detail: the sources asked and the
candidates they returned, not the verdict (the overview image shows that). The
capture fails closed unless the candidate list is open, the source that
retrieved a candidate and the first candidate are both inside the viewport, and
the sources section is not covered by a sticky layer of the panel (the top bar,
the summary strip or the detail head; `stickyOverlap`). The overview capture
runs the same overlap check for its first reference.

Deliberately not pictured: a Correction suggestion (the evidence capture does
not show one) and local apply. Both claims were removed.

## Fixture provenance

- Crossref test prefix `10.5555`. Invented author "Nordmark, E. K." and
  invented "Journal of Synthetic Examples". No real customer document, no
  private UI data and no labelled prototype PNG is used.
- Three References: `imagery-correct` (Correct), `imagery-deviating` (input
  year 2019, work year 2021: Exists, with deviations) and `imagery-conflict`
  (no work served: DOI conflict).
- Served by a loopback HTTP edge started by the capture. No network access
  to a real registry. `fixtureSha256` in the manifest equals the hash of the
  pasted input.
- The capture reads each rendered row and fails unless its Verdict label
  equals the fixture's expected label in that language.
- German is chosen in the panel's own Language control, as a person would.
  The headless browser locale does not reach the panel.

## Website metadata mapping

`apps/website` wires these images since #223. The website build copies the
four files below byte for byte from `exports/` to the site root, in draft and
publication builds alike. The store screenshots, promo tiles and
`manifest.json` stay unpublished. `socialImageTags` in
`apps/website/src/metadata.ts` builds the head tags; `Page.astro` renders them
for every page in the page language:

| Page language | Open Graph image (1200×630) | X card image (1200×600) | Alt (from the manifest) |
| ------------- | --------------------------- | ----------------------- | ----------------------- |
| `/en/`        | `social-en-1200x630.png`    | `x-en-1200x600.png`     | `images[].alt.en`       |
| `/de/`        | `social-de-1200x630.png`    | `x-de-1200x600.png`     | `images[].alt.de`       |

A publication build emits `og:image`, `og:image:width`, `og:image:height` and
`og:image:alt`, then `twitter:card` (`summary_large_image`), `twitter:image`
and `twitter:image:alt`. Width and height come from the manifest entry.
ogp.me defines all three `og:image:*` properties and says a page that
specifies `og:image` should specify `og:image:alt`.

Image URLs are absolute, built from the gate-checked `domain` in
`apps/website/publication.json`. The production domain is `sourcetaster.com`
(ADR-0020); the field stays `null` until the publication inputs are filled
after the legal review (#257). A draft build has no domain and emits no image
tags, since a relative `og:image` is wrong per ogp.me. The publication review
fingerprint covers the four images and `manifest.json`, so changed images or
alt text need a new review.

## Tests

- `test/specs.test.ts`: the exact file list, sizes and PNG format per role; X
  cards are 2:1 within X's limits, the Open Graph files stay 1200×630; only the
  English AMO set is marked for upload.
- `test/validate.test.ts`: IHDR reading; a wrong size, colour type, hash,
  missing or unlisted file is reported; an X card that is not 2:1, is outside
  300×157 to 4096×4096 or reaches 5 MB is reported.
- `test/gate.test.ts`: the gate opens only on an ancestor, closes on false and
  on a git error; no live git check runs in `pnpm test`.
- `test/claims.test.ts`: every claim names an existing doc and spec and a
  literal test title; no unknown claim ids; no hype words.
- `test/copy.test.ts`: exact Verdict labels with the comma; no exclamation
  mark; alt text for every image; every claim of an image exists.
- `test/manifest.test.ts`: the builder lists the image set with claims, alt
  text, the per-image notice record and provenance; a final manifest needs an open gate and
  `releaseQualified: false`; the X cards carry the notice; an `amoUpload` that
  differs from the spec is reported.
- `test/tiling.test.ts`: a panel repeated as a grid at the glitch's period is
  detected as tiled; a clean panel is not.
- `test/exports.test.ts` (no red run while no `exports/` existed; it was
  checked afterwards by changing one recorded hash in `exports/manifest.json`,
  which failed the test, and restoring the file): when `exports/manifest.json` exists, it is final and
  every PNG matches its recorded hash and size. It is skipped when no final
  capture is committed.

## Checks

Run on 12 November 2026 on macOS (aarch64):

| Check                                                      | Result                  |
| ---------------------------------------------------------- | ----------------------- |
| `pnpm --filter @source-taster/release-imagery test`        | 33 / 33 passed          |
| `node scripts/run.ts --final` (ports 7892 / 7874)          | exit 0; 18 images, manifest valid, X cards 2:1, opaque RGB, well under 5 MB |
| `pnpm --filter @source-taster/release-imagery typecheck`   | passed                  |
| `pnpm --filter @source-taster/release-imagery lint`        | passed                  |
| `prettier --check packages/release-imagery`                | clean                   |
| `pnpm typecheck` (workspace)                               | 24 / 24 tasks           |
| `pnpm lint` (ESLint, turbo lint, `prettier --check .`)     | 24 / 24 tasks; Prettier clean |

The two `x-*` PNGs were also opened and inspected: 2:1, nothing clipped, the
notice complete in both languages. The `x-de` headline wraps to two lines and
stays clear of the brand row. Nothing was uploaded.

The capture ran in a fresh worktree, which needed `pnpm install`, `pnpm generate`
in `apps/server` (the git-ignored Prisma client) and a turbo build of the
server's dependencies first. The workspace `typecheck` and `lint` also needed the
controlled Pagefind source build (`pnpm pagefind:fetch && pnpm pagefind:build`)
that the website build requires on a clean checkout.

**Tiled panel capture.** While re-capturing, the raw `*-workspace` panel capture
intermittently came back as a repeating grid of the panel (a period of 3/8 of the
width) instead of one panel. The six workspace images committed before this
amendment showed it: the raw `captures/en-workspace.png` and
`captures/de-workspace.png` (the new check flags both at the previous HEAD) and the
store images composed from them, `cws-en-1`, `cws-de-1`, `amo-en-1` and
`amo-de-1` (seen tiled by eye earlier in this work, not re-run through the check). The overview and evidence captures were not inspected for a prior
defect. The cause was not diagnosed beyond the screenshot being taken right after
the viewport override and a scroll. `scripts/capture.ts` now waits two animation
frames and a growing delay before each shot, and keeps a shot only if
`src/tiling.ts` finds that its top-left strip does not repeat at that period;
otherwise it shoots again, up to five times, and then fails. A wait of two frames
alone was not enough (one of six test captures was still tiled), which is why the
check exists. In the final run all six raw captures pass it, and the four
workspace store images and both X cards were opened and inspected.

**#223 capture investigation (6 December 2026).** The detector flagged both
960×1800 archived workspace PNGs from `50b7b23a` and passed all six committed
public-preview panel PNGs. A complete current dry run passed. A temporary
probe drove the same native Chromium panel and screenshot call, resetting
and reapplying the metrics before each shot. Across both languages and all
three stories it found zero matches in 192 shots (48 per configuration):
480×900 at 2× and 1×, 480×600 at 2×, and 480×900 at 2× with an explicit
`document.fonts.ready` wait. The immediate 2× shots removed the usual settle
delay to exercise the viewport transition. The symptom was reproduced from
the archived pixels, but no fresh tiled frame was captured to isolate the
cause. The results leave compositor timing, font readiness and raster size
unconfirmed. The five-attempt guard remains sufficient for this observed
pattern because it rejects a match against the archived grid signature and
aborts if all attempts match. It provides no guarantee against different
image defects, so recaptured exports also receive a visual check.

The X-card size limit is read as "less than 5 MB" = fewer than 5,000,000 bytes,
the stricter of the two readings of MB.

## Decided

- **AMO screenshot set (owner decision, 12 November 2026):** AMO takes one
  screenshot set (Extension Workshop), and the owner chose English. `amo-en-*`
  is the set to upload; `amo-de-*` is not uploaded to AMO. The manifest records
  this per image in `amoUpload`. The `amo-de-*` files are kept rather than
  deleted: the capture and composition regenerate them at no cost, the manifest
  marks them `amoUpload: false`, and they stay available if the owner later
  wants a German AMO set. German is still used on the product, the
  Chrome Web Store sets and the listing text, which AMO can localise.
- **X card (12 November 2026):** `x-{en,de}-1200x600` meet the 2:1 large-image
  card from the primary source in the requirements table.
- **Decision under the owner's delegation (2026-12-06) — framing.** Use a
  960 CSS px viewport for overview so both footer rows fit. Use 940 CSS px
  for evidence so the action row clears the sticky header and the notice,
  Data sources, Candidate and evidence trail are visible in full. The
  workspace uses 900 CSS px. Store export dimensions stay fixed. The taller
  viewports make the panel slightly smaller on the composed canvas.
  The final recapture from `ce7aec9e` passed manifest validation. All 18 exports
  were inspected at half size and all six raw panels at CSS size in both
  languages. The two promo tiles remain legible at half size.

## Tracked gates

Nothing is release-qualified, and nothing was uploaded or published.
Publication readiness is explicitly not claimed. Every remaining point is
tracked in an issue:

- [#223](https://github.com/jeffnawroth/source-taster/issues/223), publication
  of this imagery: recapture once the notice is gone, claims and
  `releaseQualified`, and the AMO `content-optimization` check at upload.
- [#222](https://github.com/jeffnawroth/source-taster/issues/222), the
  development-preview notice: it stays on every image until the rules it
  describes are qualified; every capture is redone afterwards.
- [#217](https://github.com/jeffnawroth/source-taster/issues/217), manual
  acceptance: full-size and thumbnail inspection of every image and the
  half-size check of the promo tiles. The author only looked at a sample.
- [#207](https://github.com/jeffnawroth/source-taster/issues/207), the brand
  notice: it stays a draft that is not legally reviewed, a hard gate before
  private consumption, brand distribution, store publication and launch.

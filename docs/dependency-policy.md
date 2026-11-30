# Walking-skeleton dependency gate (#71)

Direct dependencies are exact-pinned on the ADR-0002 lines. The pnpm lockfile records transitive, peer, optional/native, and package-manager dependencies. Node 24.14 LTS is the validated fallback; Node 26 must be qualified after its 2026-10-28 LTS transition. Prisma CLI, client and adapter stay together on 7.10.1; Dependabot excludes the 8.0 prerelease line.

## Vulnerability inventory

OSV-Scanner **2.7.0**, installed from checksum-pinned upstream release binaries, scans `pnpm-lock.yaml` using `--offline --all-packages`. An independent refresh downloads the public npm advisory database, without sending project data. Its response headers supply the database's last-modified date. The initial CI freshness ceiling is 48 hours, configurable with `OSV_DB_MAX_AGE_HOURS`; missing/empty/stale data fails. The crates.io database (native Rust components of the website build) is downloaded in the same refresh. Its download must be within the same 48 hours (response `date`), and its export may be up to 168 hours old (`last-modified`, `OSV_CRATES_DB_MAX_AGE_HOURS`): RustSec often publishes nothing for two days, while the npm ceiling already proves the OSV exporter is alive. This operational gate is not launch security-profile qualification.

pnpm 12 emits a YAML stream containing both package-manager and application inventories. The gate unions the package keys from **every** document and reconciles each name/version against OSV's actual output. Empty, incomplete, malformed or failed scans fail. The initial locked graph has **522** OSV packages, including optional platform binaries and the package-manager graph. All advisory findings block this gate, which includes every critical finding. JSON inventory and summary are retained as CI artifacts. No suppression or critical-risk waiver exists.

## License inventory

The selected scanner is **pnpm's native `licenses list`**, recursively including the root and workspace projects. `scripts/licenses.ts` separately inventories runtime and development dependencies, rejects empty inventories and unknown license expressions, and writes a content-free package/version/license/scope report. It scans packages installed for the current platform; the Linux CI inventory and local macOS inventory cover their respective native packages. The OSV lockfile scan independently covers all locked platforms. This does not claim license qualification of every foreign-platform binary.

Permissive MIT, Apache-2.0 (including LLVM exception), ISC, BSD, 0BSD, Unlicense, BlueOak, CC-BY-4.0 and the observed MIT/CC0 alternatives are allowed with their notices. The limited development-only allowlist is:

- `@axe-core/playwright`, `axe-core`: MPL-2.0 accessibility tools, never in the application runtime.
- `lightningcss` and the explicitly named macOS/Linux native variants in the script: MPL-2.0 CSS build tooling, never in the runtime.
- `elkjs`: EPL-2.0, pulled into Paraglide's build tools; never combined into the distributed runtime.
- `mdn-data`: CC0-1.0 CSS reference data used by the Astro website build (#115); never in the application runtime.

The website build excludes Astro's optional `sharp` image service (`ignoredOptionalDependencies`), so the LGPL-3.0 libvips binaries are not installed. The site ships no raster images. Native Rust and bundled WASM components of Astro/Pagefind are not npm packages and are inventoried separately in `apps/website/qualification/` (see `docs/validation-115.md`).

The gate fails if any exception becomes a runtime dependency. These are tool-use scope decisions, not relicensing or a legal-review receipt. Distribution still requires retaining upstream notices and the launch legal/license review of ADR-0002.

### Client bundle notices (#271)

The web app and extension builds emit `notices/THIRD-PARTY-NOTICES.txt` (full licence texts) and `notices/third-party-notices.json` (name, version, licence, inclusion kind, files) at a stable path; the extension zips carry both. The package set comes from the bundler's module graph plus the Tailwind stylesheet packages and the bundler runtime, not from the lockfile. A bundled package fails the build when it has no SPDX expression, no licence text, or a licence outside this policy. In a client bundle only the permissive set above and the exact `jszip` 3.10.2 (MIT elected) and `pako` 1.0.11 grants apply; the development-only and server-only exceptions do not. The allowlist lives in `scripts/license-policy.ts`, shared with `scripts/licenses.ts`. The web host serves the web build's `notices/*` files at `/notices/*` with fixed content types (plain text or JSON, no directory listing), and the "Source and licenses" dialog of the web app and the extension links `notices/THIRD-PARTY-NOTICES.txt` beside the source tree of the build's commit (#270). A notice file of any other type fails the web host's start.

### Exact controlled website source qualifications (#115)

The native gate additionally uses
[`qualification/licenses/policy.json`](../apps/website/qualification/licenses/policy.json)
for these **19 exact registry identities**, after inspection of their immutable
crate archives, original/normalized manifests, license files and source headers.
This records technical compatibility within the already selected ADR-0020 build,
not a blanket license exception or a legal opinion. The primary texts, obligations
and compatibility reasoning are in
[`115-native-license-terms.md`](research/115-native-license-terms.md).

- **Zlib:** `const_format@0.2.35`, `const_format_proc_macros@0.2.34`,
  `foldhash@0.1.5`, `foldhash@0.2.0`, `zlib-rs@0.6.6`.
- **MIT AND Unicode-3.0:** `unicode-ident@1.0.24`, `unicode-id-start@1.4.0`.
  Their declared `(MIT OR Apache-2.0) AND Unicode-3.0` permits electing MIT
  instead of Apache; Unicode remains mandatory. Preserve both complete notices,
  including in Pagefind's browser source/notices where `unicode-ident` appears
  in the selected normal/build closure.
- **CC0-1.0:** `rolldown-notify@11.0.0`; preserve the actual upstream text,
  including its formatting markers. No patent/trademark grant is inferred.
- **BSL-1.0:** `xxhash-rust@0.8.19`; this is the Boost Software License.
- **MPL-2.0 build tooling:** `cssparser@0.36.0` / `0.37.0`,
  `cssparser-macros@0.6.1` / `0.7.0`, `cssparser-color@0.5.0`,
  `dtoa-short@0.3.5`, `selectors@0.33.0`, `parcel_selectors@0.28.3`,
  `static-self@0.1.2`, `static-self-derive@0.1.1`.
  These are selected Pagefind native or Astro compiler dependencies. None is
  in the selected browser graphs. No MPL secondary-license election is used.

Every entry binds the exact crates.io source/checksum, manifest and license/source
file hashes, upstream repository/VCS identity, elected expression, permitted graph,
host target, feature selection and normal/build edges. Only macOS arm64 and Linux
amd64 GNU host builds qualify; browser build scopes are separately named and permit
only the exact Unicode entry above. A changed expression, source/checksum, feature
scope or target fails closed. Unknown identities receive no additional permission.
This adds no runtime MPL acceptance, private-service permission or use in
verification/domain programs, and changes no maturity, prerelease or advisory rule.

`website-native-licenses.ts` retains the complete, unmodified 19 crate archives,
full notices, exact per-scope evidence and supplemental MPL text in
`.tmp/pagefind/license-sources/`. CI includes these in `dependency-evidence`.
The `selectors`, `static-self` and `static-self-derive` crates omit a standalone license file; their
immutable manifests declare MPL-2.0, source headers are retained where present,
and the full MPL text is supplied separately without altering upstream archives.
Retain source notices and mark any future modifications. Any distribution of a
covered native build executable must include the corresponding covered source,
MPL terms and source-access information under MPL 3.1/3.2/3.4; the source archive
and notice package is for those build-tool recipients. It is not served as a
new website runtime. Changed covered sources require renewed qualification.
The browser delivery independently retains the conjunctive Unicode texts in
`NOTICE.txt` and complete vendored source. Missing Unicode text fails the gate.

Human legal review of actual program/distribution boundaries, GPL/AGPL source
delivery and market-launch publication remains required. A passing technical
license/advisory gate cannot satisfy or bypass those separate approvals.

## Accessible PDF report engine (#105, ADR-0017)

The server exact-pins `pdfkit` **0.20.2** (which brings `fontkit` 2.0.4, `@swc/helpers` 0.5.23 and `base64-js` 0.0.8 as executed pre-1.0 packages; `fflate` 0.8.3 and `pako` 0.2.9 are installed but not reached). This is the narrow ADR-0017 exception and covers only `apps/server/src/reports/pdf.ts`, the single importer. The inventory, the three open notice items and the Noto Sans (OFL-1.1) font notice are in [`apps/server/src/reports/NOTICE.md`](../apps/server/src/reports/NOTICE.md).

Gate status recorded for #105 (local macOS arm64 run, no release or qualification claim):

- `pnpm audit:licenses` passes with no new exception (561 installed, 105 runtime).
- The lockfile resolves exactly the ADR-0017 graph.
- `pnpm audit --prod` for the server reports no known vulnerabilities. This is a supplementary registry query, **not** the ADR-0015 OSV scan: the checksum-pinned OSV-Scanner and its refreshed database exist only in CI, so `pnpm audit:dependencies` could not complete the advisory step locally (the website qualification step of that script passed). The full OSV scan therefore remains to be observed in CI before the exception takes effect.
- The brotli Apache headers, missing standalone license files (fontkit, brotli, dfa), the unattributed base64 decoder in fontkit's published `dist` builds and the HarfBuzz-derived shapers are inventoried but still need the human license review.

### PDF/UA validation tool: veraPDF (#105)

The product owner approved **veraPDF** as a **CI-only check tool** on 5 Nov 2026. This is a tool-use scope decision of the kind listed above, not a relicensing or a legal-review receipt.

- **Release:** veraPDF greenfield **1.30.3** (CLI pack only), run as `verapdf --flavour ua1` by `pnpm reports:pdfua`.
- **Boundary:** an external process that reads generated PDF files in CI and (optionally) on a developer machine. It is not an npm package, is not linked into, imported by or bundled with the application, and is never distributed with a build. `pnpm audit:licenses` does not see it by design; it must not appear in any `package.json`, lockfile, Docker image or release artifact. The `pdfua` job and `apps/server/test/operations/ci-workflow.test.mjs` hold the install as CI-only.
- **License (read from primary sources):** the installer's launcher script header and `verapdf --version` banner state "GNU General Public License v3 and the Mozilla Public License v2 or later"; the upstream repository `veraPDF/veraPDF-apps` ships `LICENSE.GPL` (GPL v3) and `LICENSE.MPL` (MPL 2.0). Dual-licensed GPL-3.0-or-later OR MPL-2.0. Using it as a separate tool on our output creates no combined work; if it were ever distributed, the MPL-2.0 terms (or GPL-3.0-or-later) and notices would apply and need renewed review.
- **Integrity:** the installer zip `verapdf-greenfield-1.30.3-installer.zip` (32,971,125 bytes, `https://software.verapdf.org/releases/1.30/`) is pinned by sha256 `b512bf24945503a33fc10738ecffc1f2dccaaf8593a448e94ee9ac86a9559a59`, checked with `sha256sum --check` before it is unpacked. **veraPDF publishes no checksum file; this value was computed from the downloaded bytes.** An upstream detached PGP signature (`.asc`) is published next to the zip; it was **not verified** (no gpg available when this was pinned), so the pin proves a stable artifact, not upstream authenticity.
- **Runtime:** Java 21 (Temurin via a commit-SHA-pinned `actions/setup-java`); veraPDF-apps lists Java 11, 17, 21 and 25 as supported. The installer is run headlessly with a generated IzPack auto-install file selecting the CLI pack only.
- **Claims:** a passing run states only "veraPDF 1.30.3 PDF/UA-1 validation of the DE and EN samples passes every rule except the deliberately unset PDF/UA identification (5-1)"; the reports do not declare PDF/UA (product-owner decision, 5 November 2026). It is not a conformance claim, certification or release qualification; screen-reader review stays a human task (ADR-0017, `docs/implementation/105-accessible-pdf-report.md`).

## Further launch qualification

Dependabot is configured daily, but its pnpm 12 update behavior still needs live evidence; lockfile recognition alone is not proof. ADR-0015's full ASVS assessment, deployed-version inventory/alert ownership, scanner failure controls, Semgrep, Gitleaks, ZAP and parser isolation are release work beyond #71. Stable selected libraries include pinned 0.x transitive dependencies (for example the Hono validator, React store, React Aria helpers and Paraglide SDK tooling); this gate inventories them and does not silently declare the unresolved maturity-rule interpretation approved. No excluded pre-1.0 library takes a new application core role here.

## Value-only design tokens (#208, ADR-0027)

`@source-taster/design-tokens` has no runtime, peer or optional dependencies. Its
open-repository generator exact-pins **Culori 4.0.2** (MIT), with
`@types/culori` **4.0.1** (MIT), Prettier **3.9.10** and Tailwind CSS **4.3.4**
as development-only generation/type/integration tools. The existing pnpm licence
inventory and all-packages lockfile advisory scan include them without a new
licence exception. Nothing from those tools is bundled into the packed outputs.

The packed-file allowlist and isolated import test enforce the value/CSS boundary;
CI also checks committed output drift, sRGB gamut and the accepted 158 WCAG pairs.
The dual-licence notice is limited to token values/CSS/constants, not generators,
components, behaviour, brand/glyph artwork or fonts. #207 remains the separate
rights gate for private consumption and affected brand distribution. No private
consumer or public Git pin is updated by this package implementation.

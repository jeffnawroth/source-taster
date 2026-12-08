# #452: fixed serde_json in the controlled website build

The four controlled native Cargo locks now select stable `serde_json`
**1.0.157** instead of **1.0.149** (Pagefind native), **1.0.151** (Astro
compiler, Sätteri) and **1.0.154** (Rolldown). The Sätteri lock also gains
`foldhash 0.2.0`, which `serde_json`'s `preserve_order` feature has required
since 1.0.154. No application code, npm dependency, target, feature selection,
qualification assertion, font or contract changes. No advisory is suppressed or
given a disposition.

## Advisories and fixed release

- [RUSTSEC-2026-0649](https://rustsec.org/advisories/RUSTSEC-2026-0649.html)
  ([report](https://github.com/serde-rs/json/issues/1382)): deserializing
  `serde_json::value::RawValue` from a `Map<String, Value>` skips JSON
  validation, so a `RawValue` can hold more than one JSON value. Affected
  `>=1.0.131, <1.0.157`.
- [RUSTSEC-2026-0650](https://rustsec.org/advisories/RUSTSEC-2026-0650.html)
  ([report](https://github.com/serde-rs/json/issues/1383), category
  denial-of-service): input with nested `"$serde_json::private::RawValue"` keys
  bypasses the depth limit of 128 and can overflow the stack while parsing a
  `Value`. Affected `>=1.0.29, <1.0.157`.
- Both are fixed by [serde-rs/json#1384](https://github.com/serde-rs/json/pull/1384)
  (merge commit `06c23ad3`), released as
  [v1.0.157](https://github.com/serde-rs/json/releases/tag/v1.0.157) on
  2026-12-07. The tag points to `fb0e0849`, which is the commit named in the
  crate's `.cargo_vcs_info.json`. GitHub's comparison puts it one commit ahead
  of the fix and zero behind.
- Crate SHA-256: `debc07d7854b58dfc9e9b75c1ed833dbc8fa7e5a1458fc0c7e33d217567eb9cc`.
  The Cargo registry checksum and an independently downloaded archive agree. The
  manifest license stays `MIT OR Apache-2.0`.

### Reachability (context only, not used as a waiver)

In serde_json, all `RawValue` handling is compiled only with the `raw_value`
feature: `mod raw`, the `crate::raw::TOKEN` branches in `de.rs` and
`value/de.rs`, and `KeyClass::RawValue`. No controlled graph enables
`raw_value`. The selected features are `default`, `std`, `alloc`,
`preserve_order`, `indexmap` and `arbitrary_precision`. So neither code path was
compiled into the executed native, WASM or build-time artifacts. The audit still
correctly blocks any selected affected version, so the versions are replaced
rather than dispositioned.

## Lock changes

| Controlled lock | Before   | After    | Other change                    |
| --------------- | -------- | -------- | ------------------------------- |
| `native`        | 1.0.149  | 1.0.157  | none                            |
| `compiler`      | 1.0.151  | 1.0.157  | none                            |
| `rolldown`      | 1.0.154  | 1.0.157  | none (already had `foldhash`)   |
| `satteri`       | 1.0.151  | 1.0.157  | adds `foldhash 0.2.0` (`77ce24cb…`) |
| `web`           | none     | none     | unchanged                       |

The dependency requirements of serde_json 1.0.157 (`itoa`, `memchr`, `serde`,
`serde_core ^1.0.220`, `zmij`, optional `indexmap ^2.2.3` and `foldhash ^0.2`)
match versions already in each lock. In 1.0.154 and later, `preserve_order`
also enables `dep:foldhash`. Sätteri selects `preserve_order`, so its lock gains
the same registry-checksummed `foldhash 0.2.0` that the native and Rolldown
graphs already select. Its Zlib license entry in
`apps/website/qualification/licenses/policy.json` now lists the `satteri`
graph too. Without that, license qualification refuses the graph with
`Native license scope mismatch`.

`pagefind:fetch` accepts all four locks under `--locked`. The regenerated
`controlled/lock-changes.diff` keeps each section's existing diff style. Applying
it with `patch -p0` to a copy of `qualification/upstream/` reproduces all five
`controlled/locks/*.Cargo.lock` byte for byte (`cmp`). Raw upstream locks and
historical evidence are unchanged.

Graph comparison, before (CI 47875299925, Linux amd64) against after (this
branch, macOS arm64). Every graph keeps its target and feature selection:

| Graph              | Packages before → after | Identity change                                  |
| ------------------ | ----------------------- | ------------------------------------------------ |
| native             | 151 → 151               | `serde_json` 1.0.149 → 1.0.157                   |
| compiler           | 156 → 156               | `serde_json` 1.0.151 → 1.0.157                   |
| rolldown           | 291 → 286               | `serde_json` 1.0.154 → 1.0.157, plus host-target differences |
| satteri            | 127 → 128               | `serde_json` 1.0.151 → 1.0.157, `+foldhash 0.2.0` |
| web-de/en/unknown  | 19 → 19                 | none                                             |

The Rolldown count differs because of host-specific platform crates (inotify/mio
on Linux, objc2 on macOS), not because of this change.

## Before and after

| Scan                    | Host        | Packages | Findings | Blocking |
| ----------------------- | ----------- | -------- | -------- | -------- |
| CI 47875299925 (before) | Linux amd64 | 2,744    | 86       | 14       |
| This branch (after)     | macOS arm64 | 2,738    | 80       | 0        |

Before: the 14 blocking findings were RUSTSEC-2026-0649 and -0650 on the selected
`serde_json` 1.0.149, 1.0.151 and 1.0.154 (6), plus their raw upstream-lock
appearances in Pagefind native, Astro compiler, Rolldown and Sätteri (8).
After: the 8 raw upstream findings are still kept with `blocks: false`, because
those versions are absent from the controlled closure. The selected
`serde_json@1.0.157` matches no advisory. Counts differ across hosts, and the
advisory database is newer, so only the blocking count is comparable.

## Validation

Branch `t3/fix-serde-json-advisories`, based on `b4292957`. Host: macOS 27.2
arm64, Node 24.14.0, pnpm 12.15.0, OSV-Scanner v2.7.0 `darwin_arm64` (SHA-256
`d4926ef8…f70b`, matching the release `SHA256SUMS`). Only
`.tmp/pagefind/downloads/` was reused, and `fetch` re-hashes it against
`inputs.json`.

| Command                                                                         | Result                                                                                     |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `pnpm install --frozen-lockfile`                                                | exit 0                                                                                     |
| `pnpm pagefind:fetch`                                                           | exit 0; `Pinned source fetch complete: aarch64-apple-darwin`                               |
| `pnpm pagefind:build`                                                           | exit 0; frozen offline build                                                               |
| `pnpm pagefind:verify`                                                          | exit 0; `Verified controlled Pagefind 1.6.0: aarch64-apple-darwin`                         |
| `pnpm build`                                                                    | exit 0                                                                                     |
| `pnpm audit:licenses`                                                           | exit 0; 567 installed package licenses, 105 runtime packages                               |
| `bash scripts/refresh-advisories.sh`                                            | exit 0; npm DB 2026-12-08 00:48:32 GMT, crates.io 2026-12-07 19:03:29 GMT                  |
| `OSV_SCANNER_BIN=.tmp/audit/osv-scanner pnpm audit:dependencies`                | exit 0; 2,738 packages, 80 findings, **0 blocking**, 80 raw findings kept, 0 license issues |
| `OSV_SCANNER_BIN=.tmp/audit/osv-scanner node scripts/qualification-controls.ts` | exit 0; all 25 result entries pass, including the refusal of an actual selected advisory and reproduction of all three shipped WASM objects ||
| `pnpm lint`, `pnpm typecheck`                                                   | exit 0 ||

## Relation to #444

#444 (Astro 7.4.14, Rolldown 1.3) requalifies the compiler, Rolldown and Sätteri
inputs and regenerates their locks. Those new locks must keep
`serde_json >= 1.0.157`, and keep `foldhash` wherever `preserve_order` is
selected, as #293 carried earlier fixes forward. The controlled README records
this.

## Limitations

This is macOS arm64 evidence. The Linux amd64 GNU result is the `checks` and
`dependencies` CI run on the PR. Human native-license, legal and publication
gates remain in force.

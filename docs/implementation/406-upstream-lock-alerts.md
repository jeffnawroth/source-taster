# #406: dispositions for raw upstream lockfile alerts

## Decision and scope

On 6 December 2026, the live Dependabot API returned 21 open alerts: 17 for
`tar`, two for `glob`, one for `minimatch` and one for the Rust `cookie` crate.
All alert paths are below `apps/website/qualification/upstream/`. The table
records every alert returned by:

```sh
gh api 'repos/jeffnawroth/source-taster/dependabot/alerts?state=open&per_page=100'
```

All 21 are planned dismissals with GitHub's reason **"vulnerable code is not
actually used"** (API value `not_used`). No alert was dismissed by this change.
The parent reviews and merges the PR, then executes its per-alert dismissal
commands. Re-list open alerts afterwards; any newly opened alert needs its own
identity/closure check before dismissal.

This follows [#225's Dependabot precedent](225-pagefind-1-6.md#dependabot-alerts)
and [#221's selected-closure rule](221-rustix-advisory.md). No affected identity
is in the installed npm lock or in a selected native/WASM normal/build closure.
No controlled lock, recipe, raw provenance snapshot, license policy or advisory
exception changes. Existing raw advisory findings remain recorded by the audit.

## Per-alert disposition

Paths in the table are relative to `apps/website/qualification/upstream/`.
The controlled-lock column covers all five locks in
`apps/website/qualification/controlled/locks/`; the installed-lock column covers
the root `pnpm-lock.yaml`, installed frozen by CI. Rust and npm packages with
the same name are separate identities. Cargo `glob@0.3.4` exists in the
controlled Rolldown and Sätteri locks; it is unrelated to npm `glob@13.0.6`.

| Alert | Package and affected version | Advisory | Alert path | Controlled-lock presence | CI-installed pnpm lock | Action |
| --- | --- | --- | --- | --- | --- | --- |
| #43 | `glob@13.0.6` | `GHSA-qxr8-q827-836c` | `pagefind-js/package-lock.json` | No | Absent | Plan dismissal (`not_used`) |
| #47 | `cookie@0.16.2` | `GHSA-8wcq-xq25-7fhm` | `pagefind-native/Cargo.lock` | Yes: `native.Cargo.lock`; absent from all selected graphs | Different ecosystem: npm `cookie@2.0.1` | Plan dismissal (`not_used`) |
| #48 | `tar@7.5.22` | `GHSA-25mm-r35j-6hgm` | `pagefind-js/package-lock.json` | No | Absent | Plan dismissal (`not_used`) |
| #49 | `tar@7.5.22` | `GHSA-98v3-7xjr-fg83` | `pagefind-js/package-lock.json` | No | Absent | Plan dismissal (`not_used`) |
| #50 | `tar@7.5.22` | `GHSA-6wwr-g865-f46r` | `pagefind-js/package-lock.json` | No | Absent | Plan dismissal (`not_used`) |
| #52 | `tar@7.5.22` | `GHSA-4pf9-5fpx-xmr6` | `pagefind-js/package-lock.json` | No | Absent | Plan dismissal (`not_used`) |
| #53 | `tar@7.5.22` | `GHSA-3wwj-8j6r-q339` | `pagefind-js/package-lock.json` | No | Absent | Plan dismissal (`not_used`) |
| #54 | `tar@7.5.22` | `GHSA-jmj2-9c5q-vw73` | `pagefind-js/package-lock.json` | No | Absent | Plan dismissal (`not_used`) |
| #55 | `tar@7.5.22` | `GHSA-rgjp-p5j7-w36x` | `pagefind-js/package-lock.json` | No | Absent | Plan dismissal (`not_used`) |
| #56 | `tar@7.5.22` | `GHSA-ph3c-p786-j4rp` | `pagefind-js/package-lock.json` | No | Absent | Plan dismissal (`not_used`) |
| #57 | `tar@7.5.22` | `GHSA-p96f-8xj2-g85p` | `pagefind-js/package-lock.json` | No | Absent | Plan dismissal (`not_used`) |
| #58 | `minimatch@10.2.6` | `GHSA-c859-jr93-m5j4` | `pagefind-js/package-lock.json` | No | Patched `minimatch@11.0.10` only | Plan dismissal (`not_used`) |
| #59 | `tar@7.5.22` | `GHSA-gvrf-jx37-rjv5` | `pagefind-js/package-lock.json` | No | Absent | Plan dismissal (`not_used`) |
| #60 | `tar@7.5.22` | `GHSA-hqgx-p3r3-2cfg` | `pagefind-js/package-lock.json` | No | Absent | Plan dismissal (`not_used`) |
| #61 | `tar@7.5.22` | `GHSA-mhqm-9wj8-w7r4` | `pagefind-js/package-lock.json` | No | Absent | Plan dismissal (`not_used`) |
| #62 | `tar@7.5.22` | `GHSA-7c32-79xj-j3jp` | `pagefind-js/package-lock.json` | No | Absent | Plan dismissal (`not_used`) |
| #63 | `tar@7.5.22` | `GHSA-ffhw-4r4q-5cwv` | `pagefind-js/package-lock.json` | No | Absent | Plan dismissal (`not_used`) |
| #64 | `tar@7.5.22` | `GHSA-mpg7-vg3p-wc3m` | `pagefind-js/package-lock.json` | No | Absent | Plan dismissal (`not_used`) |
| #65 | `tar@7.5.22` | `GHSA-qv2w-fc3h-pm27` | `pagefind-js/package-lock.json` | No | Absent | Plan dismissal (`not_used`) |
| #66 | `tar@7.5.22` | `GHSA-wpwg-r92p-fjjh` | `pagefind-js/package-lock.json` | No | Absent | Plan dismissal (`not_used`) |
| #69 | `glob@13.0.6` | `GHSA-c6wh-w8c3-cv3g` | `pagefind-js/package-lock.json` | No | Absent | Plan dismissal (`not_used`) |

The raw JavaScript package lock is never installed or executed. Browser bundles
come from pinned Pagefind JavaScript sources, bundled by controlled Rolldown;
`bundle.json` records those modules. There is no npm `tar` or `glob` package in
`pnpm-lock.yaml`. Its only `minimatch` version, 11.0.10, is outside alert #58's
range `>=7.4.0, <=11.0.7`.

## Cookie: lock presence is not graph selection

`cookie@0.16.2` **is present** in
`apps/website/qualification/controlled/locks/native.Cargo.lock`, under the
optional `actix-web@4.13.0` dependency. It is not a patched version. Updating the
raw snapshot would destroy provenance; substituting cookie 0.18.3 in that lock
would not satisfy Actix's 0.16 requirement.

The controlled patch sets Pagefind's default features to `[]`; `serve` is the
optional feature enabling `actix-web`, `actix-files` and `portpicker`.
`scripts/pagefind-source.ts` builds the CLI with
`--package pagefind --no-default-features`, obtains each selected graph with
`cargo tree --frozen --offline --target <target> --edges normal,build` and the
actual package/feature flags, and rejects selected identities matching `^actix`.
It also rejects service/playground mode in the controlled runner. Thus the
optional Actix/cookie entries retained in the resolution lock are outside the
executed closure, rather than a severity or exploitability exception.

Evidence is the successful Linux amd64 GNU
[CI run 47594722141](https://github.com/jeffnawroth/source-taster/actions/runs/47594722141),
for base commit `453f2f730ad42a1076e1a8330e02c623b033bfc8`, downloaded as the
`dependency-evidence` artifact. The evidence files are:

- `.tmp/pagefind/graphs.json`: **no `cookie` or `actix*` package in any of the
  seven selected/built graphs**, checked by the command below.
- `.tmp/audit/website-dispositions.json`: `crates.io:cookie@0.16.2`, advisory
  `GHSA-8wcq-xq25-7fhm` (also `RUSTSEC-2026-0594`), has `blocks: false` and
  disposition "absent version/component from the frozen controlled normal+build
  target/feature closure of the executed native/WASM artifacts".
- `.tmp/audit/summary.json`: 2,744 package occurrences, 70 retained raw findings,
  **zero blocking findings**, zero license issues.

To reproduce the graph exclusion check after downloading that artifact:

```sh
gh run download 47594722141 --name dependency-evidence --dir /tmp/406-main-evidence
node --input-type=module <<'JS'
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const graphs = JSON.parse(readFileSync("/tmp/406-main-evidence/.tmp/pagefind/graphs.json", "utf8"));
assert.deepEqual(Object.keys(graphs).sort(), ["compiler", "native", "rolldown", "satteri", "web-de", "web-en", "web-unknown"]);
for (const [name, graph] of Object.entries(graphs)) {
  assert.ok(graph.packages.length > 0);
  assert.equal(graph.packages.filter(p => p.name === "cookie" || p.name.startsWith("actix")).length, 0, name);
  console.log(`${name}: ${graph.packages.length} packages; cookie/actix absent`);
}
JS
```

Output: native 151, compiler 156, Rolldown 291, Sätteri 127 and each WASM graph
19 packages; cookie/Actix absent from all seven. Graph SHA-256:
`cd5b5411daaba28016fa8abf3f62a22b9831baef830e34884ea0a990a113bf36`.
Receipt recipe SHA-256:
`cb71efbd31926736de8d80a5c79e379738446d30d00be931d0f3840a941e21cb`.
These are base-commit evidence, not a claim that the PR CI has already passed.
The PR's `dependencies` job rebuilds and checks the same unchanged recipe.

**Follow-up trigger:** if `serve` is ever enabled, upgrade Rust `cookie` to
**≥0.18.3** first (including compatible parent dependencies), then requalify.

## Validation and handoff

- `pnpm install --frozen-lockfile`: passed locally (Node 24.14.0, pnpm 12.15.0).
- Parsed every controlled Cargo lock and the installed pnpm package identities;
  compared every alert's ecosystem/name/version, including the cookie exception
  above. Verified each reported identity in its raw alert path.
- Downloaded and inspected the successful base CI dependency evidence, including
  all seven actual selected graphs and the retained cookie disposition.
- The PR must pass required `checks` and `dependencies` before merge. The parent
  owns CI monitoring, review, merge and subsequent alert dismissals. A branch
  that falls behind `origin/main` must merge `origin/main` and rerun checks.

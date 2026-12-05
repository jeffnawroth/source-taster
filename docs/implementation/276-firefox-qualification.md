# Q01 Firefox qualification — 5 December 2026

Part of [#276](https://github.com/jeffnawroth/source-taster/issues/276), after its
5 December split. This is §14.6 browser evidence, not release authorization.
Safari acceptance belongs to the owner in #217. Private qualification records,
fixtures and per-record results remain in the private qualification repository;
this document contains aggregate results only.

## Host and browser provenance

macOS 27.2 (26B123), Apple arm64; Node 24.14.0, pnpm 12.15.0,
Playwright 1.64.1. Every native Firefox launch uses a disposable profile and a
real target build installed through WebDriver BiDi. Native tests drive the
sidebar through its accessibility tree and trusted browser input.

| Browser | Source | Result |
| --- | --- | --- |
| Firefox 157.0, Playwright revision 1555 | Playwright, force reinstalled | Tooling limitation before product code: profile error or launch timeout |
| Firefox 162.0b3 Developer Edition | Installed application | Selection/PDF/cap and consent/focus tests pass |
| Firefox 161.0.1 | Mozilla current release DMG, copied to temporary directory | Selection 1/1; Preferences 7/7; native sidebar/Check 2/2 pass |
| Firefox 160.0 | Mozilla release archive DMG, copied to temporary directory | Selection 1/1; Preferences 7/7; native sidebar/Check 2/2 pass |
| Firefox 153.8.0esr | Mozilla current ESR DMG, copied to temporary directory | Selection 1/1; Preferences 7/7; native sidebar/Check 2/2 pass after harness fixes |
| Brave 158.1.100.58 | Installed application | Native toolbar/panel 1/1 and selection-boundary panel opening 1/1 pass |
| Edge / Opera | Not installed | Not run; neither installed for this task. Edge is tracked by #321 |
| Safari | Owner acceptance | Outside this agent run; #217 |

Mozilla's `product-details.mozilla.org/1.0/firefox_versions.json` reported
161.0.1 as release and 153.8.0esr as current ESR. The previous major was obtained
from `archive.mozilla.org/pub/firefox/releases/160.0/mac/en-US/`. Version numbers
above were also read from each executable. Developer Edition is supplementary
and does not stand in for either release major or ESR.

## Failure triage

### Playwright Firefox: tooling, no product result

The launch probe, after `playwright install firefox`, failed with:

```text
browserType.launch: Failed to launch the browser process.
*** You are running in headless mode.
Could not find profile folder.
process did exit: exitCode=1, signal=null
```

`playwright install --force firefox` downloaded revision 1555 again. A new
headless launch timed out; a persistent profile created under `/tmp` failed
with the same profile error. Disabling accelerated graphics also produced the
same profile error. A headed probe never established the Playwright connection
and was terminated. No application request occurred. The failing component is
the patched Playwright Firefox launch/protocol on this macOS host: the exact
internal upstream cause is not established. The sandbox is not implicated by
this run. Native Firefox on the same host launches and runs the extension.
These probes do not count as passing web acceptance tests.

### ESR chrome input: test harness, fixed here

Before the fix, all three native consent/focus tests failed at the toolbar
press with:

```text
input.performActions: unsupported operation
The command does not support browsing contexts in privileged (chrome) scope
```

ESR supports BiDi content input and chrome evaluation, but predates chrome-scope
BiDi input. The harness now catches only that specific unsupported-operation
error and uses Gecko's bundled WebDriver Event module for trusted pointer and
key input. Native popup activation uses XUL's `activateItem` on the real,
visible context-menu entry; no extension callback is invoked directly.
The ordinary path remains BiDi input. All existing assertions remain in place.
The three original consent/focus tests then pass on ESR, as does selection.
The Account style/sign-out test uses the supported keyboard launcher shortcut; the ESR fallback pointer could not reliably open the launcher immediately after the native permission prompt. This does not qualify that pointer path or establish a product defect. The same stored-Preference assertions run on all versions. This changes test code only and adds no product popup exception.

ESR also rejects chrome-scope BiDi screenshot capture. A privileged remote-window snapshot now captures the actual sidebar surface; a chrome-only canvas capture had omitted it and was rejected as evidence. The final ESR native Check suite passes 2/2, including a real Check, Candidate Scores, close/reopen and screenshot. The [ESR sidebar capture](276-evidence/firefox-esr-sidebar.png) was visually inspected. Protocol calls now time out and reject when the socket closes; owned Firefox shutdown escalates to SIGKILL after five seconds, so a failed automation call cannot strand cleanup indefinitely.

### Preparation failures: local setup, corrected

The clean checkout initially lacked server dependencies and the controlled
website preview. The selection suite first failed while importing `jszip`;
the native Check suite could not start Vite because `apps/website/dist-preview`
was absent. Frozen workspace installation, the repository's controlled
`pagefind:fetch`, `pagefind:build`, `pagefind:verify`, and website preview build
are the required preparation. These are not product failures.

## ADR-0026 selection evidence

The expanded native Firefox test uses the browser's real context menu and
asserts exact input text without starting a Check. It passes on release 161.0.1,
160.0 and ESR 153.8.0:

- Ordinary page, textarea, contenteditable, same-origin frame and cross-origin
  frame selection all arrive unchanged.
- Two lines in a textarea preserve the newline.
- A 16,385-character selection arrives at the Firefox limit of 16,384 characters,
  with the required truncation warning.
- Selected text from the built-in Firefox PDF viewer arrives unchanged.
- The extension selection entry is absent on password and canvas surfaces.

The expanded selection test also passed on supplementary Developer Edition
162.0b3; it does not replace release-major or ESR qualification. Reader View, browser pages, web stores, file URLs and private
windows remain separate acceptance surfaces; they are not inferred from these
passes. The Chromium PDF viewer, Chromium line-break contingency and Brave
context-menu opening are not qualified by Firefox evidence.

## ADR-0023 Preferences evidence

The three original native tests pass on Developer Edition, 161.0.1, 160.0 and
153.8.0esr: a fresh profile sends no Account Preferences without the optional
grant, denial keeps them local, granting starts Account reads, withdrawing the
grant stops reads/writes across panel reopening, and first activation does not
move the Sign in control. Withdrawal is exercised through Firefox's permission
store, not the browser add-on settings UI.

On 161.0.1, new browser-language tests pass for `fr,de,en` → German and
`fr,es` → English. An Account transition test verifies that the granted Account's
Chicago style replaces the Guest default and remains after sign-out and panel
reopening. The Guest language switch is immediate, preserves unfinished input and citation style, and persists across closing/reopening the sidebar. The final seven-case suite passes on ESR (7/7); 160 and 161 each pass 7/7, with the final keyboard-based Account transition rechecked separately (1/1 each). Browser process restart is not covered by sidebar reopening. The new language cases are included in the existing native Firefox CI job.

RTF bibliography interoperability in Word and LibreOffice is not established
by browser tests. Registration, session expiry, Account deletion, concurrent
writes and cross-client Account refocus need their own complete acceptance
coverage; consent smoke tests do not imply those cases passed.

## Shared-input diagnostic parity

The private `parity-v1` set contains 50 frozen Reference records, both languages,
all eleven styles and at least five records for each expected Verdict. Its
working-tree bytes were checked against the tag without printing record data.
The available configuration is `diagnostic-cc0-parser-only`: parser, Crossref
and doi.org CC0 replay, optional arXiv, one active Reference per Check.

`test:qualify-firefox-parity` reads private inputs from
`SOURCE_TASTER_QUALIFICATION_ROOT`, forwards real client requests to the actual
API/worker, and writes full results only into that private repository. It
compares parsed fields, Verdicts, Candidate Scores and Field comparisons at
stored precision. It rejects replay misses and a recognized count other than
50. Browser stdout is limited to aggregate counts. Input is installed as a test-owned textarea fixture and checked byte for byte before a trusted submit press; this is not native clipboard qualification. The runner now retains per-client checkpoints and failure metadata privately as well as paired results; the recorded 160/ESR attempts predate those checkpoint additions.

| Diagnostic browser | Web / extension References | Stored equality | Replay misses | Result |
| --- | --- | --- | --- | --- |
| Firefox 161.0.1 | 50 / 50 | identical parsed fields, Verdicts, Candidate Scores and Field comparisons; zero unfinished status outcomes | 0 | pass |
| Firefox 160.0 | 50 / no extension result | no paired result | not qualified | web Check ended; extension-tab intake did not render within the harness wait |
| Firefox 153.8.0esr | no completed pair | no paired result | not qualified | the web Check exceeded the runner's 600-second limit during overlapping native probes |

The 160 and ESR attempts are incomplete diagnostics, not parity failures or passes. The source fixture bytes and recorded delays were unchanged. The 161 paired pass does not imply a paired pass on those versions. No wrong Verdict, wrong Quota or lost data was established by these incomplete runs. The runner's tab-readiness and elapsed-time limits are harness/environment findings; a quieter-host rerun and investigation of the 160 extension-tab readiness remain open.

The extension parity UI is hosted in an extension tab, with native sidebar
operation tested separately. The diagnostic runner does not replay AI, does not
qualify restricted Data sources, and does not by itself qualify the native
sidebar across every setting. Full FA-GLE-03 remains open pending #159, #136,
#138 and #140, plus complete settings/presentation coverage. No exception to
mandatory parity has been accepted.

## Reproduction

Use disposable PostgreSQL admin/test URLs. Each service fixture creates and
drops its own database and role. Build the controlled preview first:

```sh
pnpm install --frozen-lockfile
pnpm pagefind:fetch
pnpm pagefind:build
pnpm pagefind:verify
pnpm build
pnpm --filter @source-taster/web exec playwright install --force firefox
```

For each native executable, set `SOURCE_TASTER_FIREFOX_BINARY` and run:

```sh
pnpm --filter @source-taster/extension test:native-firefox
pnpm --filter @source-taster/extension exec playwright test --config selection.playwright.config.ts --grep Firefox
pnpm --filter @source-taster/extension exec playwright test --config account.playwright.config.ts consent-native.spec.ts sidebar-focus-native.spec.ts language-native.spec.ts
```

The diagnostic parity command additionally needs a private qualification root;
redirect its log to that private repository too. Never upload traces, record
content, fixtures or full per-record output to the public repository.

## Run output summary and remaining gate

- Native Firefox selection: 1/1 each on 160.0, 161.0.1, 153.8.0esr and supplementary Developer Edition 162.0b3. The test contains page/frames/fields/newlines/cap/PDF/password/canvas assertions.
- Native Preferences: seven cases pass on 160, 161 and ESR; the final Account shortcut route was separately rechecked on both release majors.
- Native sidebar/Check: 2/2 each on 160, 161 and ESR. ESR capture shows the remote sidebar, rather than a blank chrome-only image.
- Brave: toolbar/panel 1/1; selection-boundary panel 1/1. The latter forwards the browser API and injects its menu-click boundary, so it does not qualify native context-menu payload fidelity or Chromium line breaks.
- Web Firefox default project: first launch fails, 232 tests did not run (233 discovered). Bibliographic project: first launch fails, 23 did not run (24 discovered). Both stopped after the first launch failure; zero product acceptance results.
- Extension unit suite: 56 passed, one pre-existing skip, zero failures. Extension typecheck and lint pass; controlled website preview build/verification pass.
- No new product defect was established. Fixed failures are in the harness; initial missing dependencies/preview, launch incompatibility, and overlapping-run timeouts are setup/tooling/environment findings. Overlapping failed probes were stopped and only their owned orphan processes removed before serial confirmation; those abandoned runs are not counted as passes.

Q01 remains open: real Safari (#217), Edge (#321), Opera, the complete browser/version acceptance suites on a host where the tooling works, the unresolved native selection surfaces/Chromium contingency, complete ADR-0023 lifecycle and office interoperability, and full AI/restricted-source 50-Reference parity. The diagnostic runner's 160/ESR gaps also remain explicit. No mandatory behavior is waived and no unapproved exception is adopted.

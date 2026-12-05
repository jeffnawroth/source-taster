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

| Browser                                 | Source                                                     | Result                                                                                                                        |
| --------------------------------------- | ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Firefox 157.0, Playwright revision 1555 | Playwright, force reinstalled                              | Tooling limitation before product code: profile error or launch timeout                                                       |
| Firefox 162.0b3 Developer Edition       | Installed application                                      | Supplementary. Selection/PDF/cap and consent/focus tests passed on an earlier, unattributed run; not part of the final re-run |
| Firefox 161.0.1                         | Mozilla current release DMG, copied to temporary directory | Final run on `a965015e`: selection 1/1; Preferences 7/7; native sidebar/Check 2/2 pass                                        |
| Firefox 160.0                           | Mozilla release archive DMG, copied to temporary directory | Final run on `a965015e`: selection 1/1; Preferences 7/7; native sidebar/Check 2/2 pass                                        |
| Firefox 153.8.0esr                      | Mozilla current ESR DMG, copied to temporary directory     | Final run on `a965015e`: selection 1/1; Preferences 7/7; native sidebar/Check 2/2 pass (after the harness fixes below)        |
| Brave 158.1.100.58                      | Installed application                                      | Run on `a965015e`: native toolbar/panel 1/1 and selection-boundary panel opening 1/1 pass                                     |
| Edge / Opera                            | Not installed                                              | Not run; neither installed for this task. Edge is tracked by #321                                                             |
| Safari                                  | Owner acceptance                                           | Outside this agent run; #217                                                                                                  |

Mozilla's `product-details.mozilla.org/1.0/firefox_versions.json` reported
161.0.1 as release and 153.8.0esr as current ESR. The previous major was obtained
from `archive.mozilla.org/pub/firefox/releases/160.0/mac/en-US/`. Version numbers
above were also read from each executable. Developer Edition is supplementary
and does not stand in for either release major or ESR.

## Run provenance

Every row names the public head the run used and the date (UTC, 5 December 2026).
The final re-runs were made from `a965015e`, the head that follows the review of
`2d8808e5`. A run that cannot be attributed to a commit is marked as such.

| Run                                                                                                                  | Public head      | Date                  | Notes                                                                                                                                                                                                                                                                                                                                             |
| -------------------------------------------------------------------------------------------------------------------- | ---------------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Firefox 160.0, 161.0.1, 153.8.0esr: selection, native sidebar/Check; Preferences (7 cases)                           | `a965015e`       | 11:39–11:45           | Final suite, run serially on a clean working tree. Later commits change only the non-macOS branch of one Account spec and the parity runner shutdown, so the macOS results stand for the head. Supersedes the earlier composite Preferences result (6/7 on pre-final code plus a separate 1/1 keyboard-route recheck), which is no longer claimed |
| Brave 158.1.100.58: toolbar/panel and selection-boundary panel                                                       | `a965015e`       | 11:44                 | Command under Reproduction                                                                                                                                                                                                                                                                                                                        |
| Extension unit suite                                                                                                 | `a965015e`       | 11:45                 | 57 tests, 57 pass, 0 fail, 0 skipped                                                                                                                                                                                                                                                                                                              |
| Diagnostic parity, Firefox 161.0.1                                                                                   | `a965015e`       | 11:45–11:50           | Re-run from the committed runner: 50 / 50, equal, 0 replay misses, 0 unfinished. Diagnostic only; private result reference below                                                                                                                                                                                                                  |
| Earlier 160.0, 161.0.1, ESR runs, Developer Edition 162.0b3, the first parity result and the 160/ESR parity attempts | not attributable | earlier on 5 December | Made from an uncommitted working tree on base `00163a0f`, before `2d8808e5` existed. Their results are kept only as history; none is cited for a claim above                                                                                                                                                                                      |
| Playwright Firefox 157 revision 1555 probes                                                                          | not attributable | earlier on 5 December | Tooling probes before the harness changes; they ran no product code                                                                                                                                                                                                                                                                               |

The web Firefox projects were last attempted from the uncommitted tree and are
not attributable either. They count for nothing beyond the recorded launch failure.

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
headless launch timed out; a persistent profile created in a temporary directory failed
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

ESR also rejects chrome-scope BiDi screenshot capture. A privileged remote-window snapshot now captures the actual sidebar surface; a chrome-only canvas capture had omitted it and was rejected as evidence. The final ESR native Check suite passes 2/2, including a real Check, Candidate Scores, close/reopen and screenshot. The [ESR sidebar capture](276-evidence/firefox-esr-sidebar.png) was visually inspected. Its content comes from the public development fixture: the Check is the first synthetic witness from `apps/server/test/fixtures/comparison/ten-cases.json` (the 89.29 % Score is that file's `scoreDisplay`), read through the public e2e service, so the image shows only interface labels, a fixture Score and a Crossref/doi.org Candidate, never private Reference text. It was captured by the earlier, unattributed ESR run, so it is illustrative; it is not regenerated by the `a965015e` runs. Protocol calls now time out and reject when the socket closes; owned Firefox shutdown escalates to SIGKILL after five seconds, so a failed automation call cannot strand cleanup indefinitely.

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
- The extension selection entry is absent on password and canvas surfaces. The
  check has a positive control: on the same page, with the same real right-click
  path, an ordinary text selection must offer the entry. Both the control and the
  excluded surfaces are read only after the native menu has opened and its list of
  visible entries is unchanged across three consecutive polls, and each probe
  starts from a closed menu and ends with a closed menu.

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

On 160.0, 161.0.1 and 153.8.0esr, the browser-language tests pass for `fr,de,en` → German and
`fr,es` → English. An Account transition test verifies that the granted Account's
Chicago style replaces the Guest default and remains after sign-out and panel
reopening. The Guest language switch is immediate, preserves unfinished input and citation style, and persists across closing/reopening the sidebar. The final seven-case suite (three consent cases including the Account transition, three language cases and the sidebar-focus case) passes 7/7 on 160.0, 161.0.1 and 153.8.0esr, each run in one invocation on `a965015e`. An earlier record of "7/7" on 160 and 161 combined 6/7 on pre-final code with a separate 1/1 recheck; that composite is superseded by these runs. Browser process restart is not covered by sidebar reopening. The new language cases are included in the existing native Firefox CI job; see "Continuous integration" below for what that job does and does not qualify.

RTF bibliography interoperability in Word and LibreOffice is not established
by browser tests. Registration, session expiry, Account deletion, concurrent
writes and cross-client Account refocus need their own complete acceptance
coverage; consent smoke tests do not imply those cases passed.

## Shared-input diagnostic parity

This is a diagnostic, not release parity: Firefox 161.0.1 only, the extension UI
hosted in an extension tab rather than the native sidebar, and parser-only replay
(no AI, no restricted Data sources).

The private `parity-v1` set contains 50 frozen Reference records, both languages,
all eleven styles and at least five records for each expected Verdict. Its
working-tree bytes were checked against the tag without printing record data.
The available configuration is `diagnostic-cc0-parser-only`: parser, Crossref
and doi.org CC0 replay, optional arXiv, one active Reference per Check.

`test:qualify-firefox-parity` reads private inputs from
`SOURCE_TASTER_QUALIFICATION_ROOT`, forwards real client requests to the actual
API/worker, and writes full results only into that private repository. It
compares parsed fields, Verdicts, Candidate Scores and Field comparisons at
stored precision. It rejects replay misses and a recognized count other than 50. Browser stdout is limited to aggregate counts. Input is installed as a test-owned textarea fixture and checked byte for byte before a trusted submit press; this is not native clipboard qualification. The runner now retains per-client checkpoints and failure metadata privately as well as paired results; the recorded 160/ESR attempts predate those checkpoint additions.

| Diagnostic browser | Web / extension References | Stored equality                                                                                            | Replay misses | Result                                                                                |
| ------------------ | -------------------------- | ---------------------------------------------------------------------------------------------------------- | ------------- | ------------------------------------------------------------------------------------- |
| Firefox 161.0.1    | 50 / 50                    | identical parsed fields, Verdicts, Candidate Scores and Field comparisons; zero unfinished status outcomes | 0             | diagnostic match (tab-hosted UI, parser-only)                                         |
| Firefox 160.0      | 50 / no extension result   | no paired result                                                                                           | not qualified | web Check ended; extension-tab intake did not render within the harness wait          |
| Firefox 153.8.0esr | no completed pair          | no paired result                                                                                           | not qualified | the web Check exceeded the runner's 600-second limit during overlapping native probes |

**Private reference (no private content).** The Firefox 161.0.1 result was produced
by the committed runner at public head `a965015e` on 5 December 2026 and is held in
the private qualification repository (`jeffnawroth/source-taster-qualification`)
in the result directory `browser-parity/2026-12-05T11-45-52.650Z`, committed
there in `0579f1b9f1c3ef30e074804d453d3632bfae43ab` (compressed, with SHA-256 of the
uncompressed runner output). The frozen input is the private `parity-v1` tag, which resolves to
commit `adb1b4b0eb17ba9c018a325be6cbe525144912a8`; the private repository's HEAD
when this was recorded was `b1f4f1137dc731d89d8bbc67dec093c3d4c21a0d`. An
earlier 161.0.1 run (result directory `browser-parity/2026-12-05T11-10-43.685Z`,
same aggregate result) came from the uncommitted tree and is not attributable to a
public head; the run on `a965015e` replaces it, and the runner changes since then
(path check, Vite process-group cleanup, shared ports) do not touch the comparison.

The 160 and ESR attempts are incomplete diagnostics, not parity failures or passes. The source fixture bytes and recorded delays were unchanged. The 161 paired pass does not imply a paired pass on those versions. No wrong Verdict, wrong Quota or lost data was established by these incomplete runs. The runner's tab-readiness and elapsed-time limits are harness/environment findings; a quieter-host rerun and investigation of the 160 extension-tab readiness remain open.

The extension parity UI is hosted in an extension tab, with native sidebar
operation tested separately. The diagnostic runner does not replay AI, does not
qualify restricted Data sources, and does not by itself qualify the native
sidebar across every setting. Full FA-GLE-03 remains open pending #159, #136,
#138 and #140, plus complete settings/presentation coverage. No exception to
mandatory parity has been accepted.

## Continuous integration

CI runs the native Firefox specs on Linux with the checksum-pinned Firefox
Developer Edition 160.0b4 (`.github/workflows/ci.yml`, "Install checksum-pinned
Firefox Developer Edition"). That binary is none of the browsers qualified here:
it is neither release 160.0, release 161.0.1 nor ESR 153.8.0, and it runs on Linux,
not macOS. **The macOS-qualified Firefox matrix (160.0, 161.0.1, ESR 153.8.0, Brave)
is local-only.** CI is a regression guard for the specs on one Linux browser;
it does not qualify any release major, ESR or macOS.

**Linux result for the new native cases.** The first CI run on `a965015e`
(Account suite step, 11:52–11:54 UTC) ran `consent-native`, `sidebar-focus-native`
and `language-native` together with the other Account specs: 46 passed, 1 failed.
No test in that step was reported skipped. The failure was the Account-transition
case in `consent-native`, at its third launcher opening, after the sidebar had been
closed and reopened with the toolbar button: the first two keyboard-shortcut
openings in the same test had passed, and the third timed out looking for the
Preferences menu item. A key press that did not reach the sidebar after reopening
would fit, but the cause is not established (#389). The selection and sidebar-smoke steps were skipped after the failure,
so they have no Linux result from that run.
Commit `fdaef596` changes the test only for non-macOS platforms: macOS keeps the
Cmd+K shortcut, other platforms press the visible launcher button. CI run
47517193396 on `1483cce5` (Linux Developer Edition 160.0b4) passed with that
branch: Account step 47/47, selection 14/14, native sidebar smoke 2/2, none
skipped. The keyboard-shortcut path is therefore qualified on macOS only; the
Linux/Windows shortcut after a sidebar reopen is tracked in #389.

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

For Brave, or any other Chromium-based browser installed on the host, set
`SOURCE_TASTER_CHROMIUM_BINARY` to the browser executable. The Chromium launcher
(`apps/extension/e2e/support/chromium.ts`) passes it to Playwright as
`executablePath`; when it is unset, Playwright's own `chromium` channel is used,
and a path that does not exist fails the launch. The Brave runs recorded above:

```sh
BRAVE="/Applications/Brave Browser.app/Contents/MacOS/Brave Browser"
SOURCE_TASTER_CHROMIUM_BINARY="$BRAVE" pnpm --filter @source-taster/extension exec playwright test e2e/panel.spec.ts --grep "toolbar action opens"
SOURCE_TASTER_CHROMIUM_BINARY="$BRAVE" pnpm --filter @source-taster/extension exec playwright test --config selection.playwright.config.ts --grep "ordinary-page selection opens"
```

The diagnostic parity command additionally needs a private qualification root
(`SOURCE_TASTER_QUALIFICATION_ROOT`, outside this checkout); its API and web ports
come from `SOURCE_TASTER_Q01_API_PORT` and `SOURCE_TASTER_Q01_WEB_PORT`
(defaults 3392 and 5392), shared with the native language specs. Redirect its log
to that private repository too. Never upload traces, record
content, fixtures or full per-record output to the public repository.

## Run output summary and remaining gate

- Native Firefox selection: 1/1 each on 160.0, 161.0.1 and 153.8.0esr (`a965015e`). The test contains page/frames/fields/newlines/cap/PDF assertions and the password/canvas exclusion check with its same-page positive control. Supplementary Developer Edition 162.0b3 passed an earlier, unattributed run.
- Native Preferences: the seven cases pass 7/7 on 160.0, 161.0.1 and 153.8.0esr (`a965015e`).
- Native sidebar/Check: 2/2 each on 160, 161 and ESR (`a965015e`). ESR capture shows the remote sidebar, rather than a blank chrome-only image.
- Brave 158.1.100.58 (`a965015e`): toolbar/panel 1/1; selection-boundary panel 1/1. The latter forwards the browser API and injects its menu-click boundary, so it does not qualify native context-menu payload fidelity or Chromium line breaks.
- Web Firefox default project: first launch fails, 232 tests did not run (233 discovered). Bibliographic project: first launch fails, 23 did not run (24 discovered). Both stopped after the first launch failure; zero product acceptance results.
- Extension unit suite (`a965015e`): 57 tests, 57 passed, 0 failed, 0 skipped. Extension typecheck, ESLint and Prettier pass on the changed files; the controlled website preview build/verification passed on the earlier, unattributed tree.
- No new product defect was established. Fixed failures are in the harness; initial missing dependencies/preview, launch incompatibility, and overlapping-run timeouts are setup/tooling/environment findings. Overlapping failed probes were stopped and only their owned orphan processes removed before serial confirmation; those abandoned runs are not counted as passes.

Q01 remains open: real Safari (#217), Edge (#321), Opera, the complete browser/version acceptance suites on a host where the tooling works, the unresolved native selection surfaces/Chromium contingency, complete ADR-0023 lifecycle and office interoperability, and full AI/restricted-source 50-Reference parity. The diagnostic runner's 160/ESR gaps also remain explicit. No mandatory behavior is waived and no unapproved exception is adopted.

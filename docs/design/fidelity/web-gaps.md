# Web and side-panel fidelity gaps against #194 D

Scope: #211 (feed, compact strip, checking shell) and #212 (Reference detail).
Visual spec: `prototype-194.html` at `f6db1f5`, `?variant=D&calm=1&strip=a&still=1`.
Behavioural spec: `components.md` (3.1–3.7), `reconciliations.md`, ADR-0003, ADR-0016, ADR-0023 and ADR-0027.
Oracle: `pnpm --filter @source-taster/web fidelity --only app-` against `pnpm dev:local`.

Each row gives the current state, the D target and the files to change. "Moves to" names the new place of every function that leaves the main column. The last section lists the differences that remain on purpose.

## 1. Primitives

| Element | Current | Target | Files |
|---|---|---|---|
| Button icon slot | Every Button renders an empty 20 px `.st-loading-slot`. Buttons without an icon show a blank gap before the label. | Button takes an optional `icon`. The slot holds that icon and the Spinner replaces it while pending. Without an icon there is no idle slot; while pending, the Spinner overlays the label, so the width stays stable. | `packages/ui/src/primitives/actions.tsx`, `primitives.css` |
| Disabled reason | `.st-disabled-control` stacks the button and its reason. Two disabled controls on one row print two reasons with no spacing. The intake prints "Enter references…" under both Structure and Check. | The reason renders once, beside its control. Button accepts `reasonPlacement="external"` with a `reasonId` so a view can render the single reason itself (the intake action row). | `primitives/actions.tsx`, `primitives.css` |
| Progress | Native `<progress>` without `role`, so assistive tech and the harness see no `progressbar`. | RAC `ProgressBar` (role `progressbar`, `aria-valuenow`/`aria-valuemax` in References), drawn as D's 6 px bar (wide) or 2 px edge bar (compact). It never takes a verdict colour (1.7). | `check-summary.tsx`, `workspace.css` |
| Icons | Lucide is mixed with empty slots. | Lucide at 16 px (`sm`) and 20 px (`md`). Every icon button has a name and a Tooltip. | all touched components |

## 2. Shell (TopBar)

| Element | Current | Target | Files |
|---|---|---|---|
| Bar | Glass bar with History, an `h1` title, a "Commands" button and the Account popover. | D `top`: History (hosted only) on the left, logo mark + "Source Taster", a centred launcher pill "Search or command …" with `⌘K`, and the AccountChip on the right. 60 px web, 54 px below 700 px; the brand text, History label and `⌘K` hint hide below 700 px. | `checking-top-bar.tsx`, `workspace.css` |
| Launcher | Button "Commands" opening the palette. | The pill opens the same `CommandPalette` (Autocomplete + Menu) with D's groups Navigation / Actions / Filter / References and D's search field ("Command, filter or reference …", UA placeholder colour, D's search glyph). Actions follow D: in the intake Check (disabled with its reason as D's `small` hint), Structure and Structuring preview when offered, New check once text, a file or a pending request exists (D's empty intake has none), How the check works; while running Cancel check; after a Check New check, Export, PDF report, How the check works, Edit reference list (disabled with its reason while busy). Preferences closes Actions. After a Check, Filter lists each Verdict as "Label (count)" with its glyph, one row per present technical status, and Clear filter; References lists "slot · title" and opens the detail. Accessible name of the pill "Search or command …" / "Suchen oder Befehl …". | `checking-top-bar.tsx`, `check-workspace.tsx`, `check-results.tsx`, i18n |
| AccountChip | Popover trigger in hosted. | Unchanged in function (#229). Restyled as D's chip. Standalone has no AccountChip, Guest, Plan or purchase UI (ADR-0003). | `checking-top-bar.tsx` |
| Preferences | Native Language and Citation-style selects float above the intake (`.workspace-preferences`). | **Moves to** a Preferences Dialog (Dialog/Card recipe). It is reached from the launcher command "Preferences", from the AccountPopover's Preferences button (hosted), and in standalone from a Preferences IconButton at the TopBar end, where the AccountChip would sit. The citation-style reset notice moves into the dialog and into SessionNotices. | new `preferences-dialog.tsx`, `check-workspace.tsx`, `checking-top-bar.tsx` |
| Maintenance notice | Above the TopBar content. | Unchanged in place (it is a service-wide banner, not a session notice). It renders only while a maintenance window is announced. | `maintenance.tsx` |

## 3. Intake (no Check yet)

| Element | Current | Target | Files |
|---|---|---|---|
| Heading and lead | None; the field is labelled "Reference". | Centred column (max 720 px). `h1` "Paste your reference list" and a one-sentence lead. The textarea keeps its accessible name "Reference" / "Referenz", because many tests and the extension selection flow use it. | `intake-card.tsx` (new), i18n |
| Field | RAC TextField with a visible label and hint above, and a separate DropZone below. | D `cmdbar`: glass card, search glyph, auto-growing textarea, focus ring on the card. The DropZone covers the card while a file is dragged over it. | `intake-card.tsx`, `workspace.css` |
| Primary action | Structure (secondary), Check (primary) and Reset sit in a row, each with its own disabled reason. | One inline primary Check at the card's bottom right. The disabled reason sits once to its left ("Paste References first."); when enabled, the slot shows `⌘↵ to check`. Reset leaves the intake: it lives in the ⋯ Menu and the launcher once a Check exists. | `intake-card.tsx` |
| Structuring preview | Secondary button "Structure references" beside Check; the preview renders inline under the form. | **Moves to** the launcher command "Structure references" (D shows no structuring control in the intake). The result opens in a "Recognized references" Dialog; after structuring, the card's action row shows "n References recognised". Nothing structures while typing. | `intake-card.tsx`, `structuring-results.tsx`, `check-workspace.tsx` |
| Source segment | "Files and selection" toggle plus a source Tag. | D `seg` (Text / File, plus Selection in the panel when selection intake exists). File shows the document upload ("PDF or Word document" + "Upload and structure") and the library import ("Import BibTeX or RIS") in a card below. Selection shows the selection help and the undo action. The native inputs keep their labels and ids (`#document-file`). | `intake-card.tsx` |
| Insert example | None. | Ghost button "Insert example" fills the textarea with `input_example` and focuses it. | `intake-card.tsx`, i18n |
| Info lines | Hint above the field; Quota meter, notices and selects above. | `hint` line under the source row ("One Reference per paragraph. Or drop …"), then `nrow` info lines: the development-preview notice; in hosted also the storage/temporary-content line and the Quota line. | `intake-card.tsx` |
| Bibliography selection / RegionPicker | Inline under the field after a document upload. | Unchanged in function, inside the File card under the field. | `bibliography-selection.tsx` |
| Errors before a Check | Alerts between the form and the results. | One alert directly under the intake card (request errors, document notices, Quota denials). | `check-workspace.tsx` |

## 4. Counted state

D's counted stage is post-structuring: the strip head "n References recognised", the Quota preview, and cards with empty tracks.

| Element | Current | Target | Files |
|---|---|---|---|
| Counted strip | No counted phase; Check jumps from the form to the results. | While a Check is being created after structuring (`pending === "create"` with a known count), and while the first-N choice is open, the workspace shows the strip head "n References recognised" with the Quota sentence. `QuotaChoice` (Check the first N / Change plan / Cancel) **moves to** that strip head; it no longer sits under the form. The cards show empty, dashed tracks. | `check-workspace.tsx`, `summary-strip.tsx` |
| Harness pairing | The harness pairs the prototype's `counted` with the built `filled` state (text typed, nothing structured). | **Driver mismatch, not fixture data.** Built `filled` shows the intake with text and an enabled inline Check. The prototype counted strip has no stable built twin, because a standalone Check starts right after structuring. The counted strip is covered by an e2e test instead. | — |

## 5. Strip (running and done)

| Element | Current | Target | Files |
|---|---|---|---|
| Wide head (≥ 700 px) | Glass strip with a sentence, counters, a "Summary options" ⋯ and a native progress. | Running: spinner "Check running", "x of n checked", the 6 px `progressbar`, Stop (secondary, sm), ⋯. Done: check icon "Check complete", the summary sentence "x of n References check out.", spacer, ⋯. | `summary-strip.tsx` (renamed from `check-summary.tsx`) |
| Counters | ToggleButtons with glyph, label and count in one row. | D `cnt` tiles in a 3/6 grid: glyph + large count + short label. Zero is disabled. Pressed shows an accent outline and dot. | `summary-strip.tsx`, `workspace.css` |
| Status group | Status menu and buttons. | Separate dashed "Technical status" ToggleButton group listing each present Status with icon and count; it filters to Statuses. It is absent when no Status is present (so no "Running" leaf remains when done). | `summary-strip.tsx` |
| ⋯ Menu | "Summary options" with Show labels / All. | IconButton "More actions" / "Weitere Aktionen" (Menu): Stop (disabled with "Only while a Check is running." when idle), Reset, Export, PDF report, Formatted bibliography, How the check works, Edit list (disabled while busy), and Show/Hide labels in compact. It is the first "More actions" in DOM order. | `summary-strip.tsx`, `check-workspace.tsx` |
| Filter row | Chip. | Wide: "Filter on: x" + "Clear filter". Compact: `fchip` with glyph, full label and ×. | `summary-strip.tsx` |
| Compact (< 700 px, strip "a") | Wraps the wide strip with smaller counters. | One row: six glyph + count counters (name = full label + count, Tooltip = label), one dashed Status counter when Statuses exist, ⋯; a 2 px progress edge while running. "Show all labels" in the ⋯ Menu switches to the wide layout. | `summary-strip.tsx`, `workspace.css` |
| Lede (compact) | None. | Above the feed: running "Check running · x of n done" + Stop; done the summary sentence. | `check-feed.tsx` |

## 6. Feed

| Element | Current | Target | Files |
|---|---|---|---|
| Echo line | None. | "Text · n References recognised" (or the file name / page selection) with the source icon. While running: "The order stays as in your list." | `check-feed.tsx` |
| SessionNotices | Notices sit above the intake and between form and results. | **Move to** one Banner stack between the echo line and the cards: the development-preview notice, the AI-extraction notice, the document notice, the citation-style reset, the lease-expired note, cleanup-pending, stream errors with Reconnect, and the partial-start note. Connection text stays in the polite live region. | `session-notices.tsx` (new), `check-workspace.tsx` |
| FeedCard | Card with number, title, verdict and reason. | D `card`: mono number; title (2-line clamp) + "Author · Year"; VerdictBadge/StatusBadge right (below the meta under 540 px); EvidenceTrack + step text; one-line reason; "Unsaved draft" tag; Retry for Technical error. Selected: accent outline. Border takes the verdict border token. | `check-results.tsx` → `feed-card.tsx` |
| EvidenceTrack | Current step text only while running. | `ol.track` of 24 px nodes. Finished: one node per `outcome.evidence` entry, mapped ✓ (exists/redirect), ≠ (candidate whose fields differ), × (nonexistent/no-record), dashed (disabled/skipped/unsupported) and warn (unavailable). Running: a spinner node plus "Checking with X" from the progress events, which name only the current source. No invented step counts. | `evidence-track.tsx` (new) |
| Footer | Information links under the results. | D `foot`: the same `nrow` lines as under the intake (the development-preview notice; in hosted also the Quota line), the disclaimer with "How the check works", then a quiet link row (Help, Contact, Legal notice, Terms, Privacy policy, Withdrawal instructions) that D does not have: the product keeps them reachable, so this row is a product addition closing both the intake notes and the feed `foot`. D's storage line is hosted only (section 13). The legal links stay visible on every screen (they are not only in the launcher). | `check-feed.tsx`, `information.tsx` |

## 7. Dialogs reached from the ⋯ Menu and the launcher

| Function | Current place | Moves to | Files |
|---|---|---|---|
| Export references | Inline region "Export references" under "Your check". | ExportDialog (menuitem "Export …" / "Exportieren …"), same region content and download. | `reference-exports.tsx`, `check-results.tsx` |
| PDF report | Inline region. | ReportDialog (menuitem "PDF report"). In standalone without entitlement, it shows the disabled reason, never an upgrade offer. | `report-download.tsx` |
| Formatted bibliography | Inline region. | Dialog (menuitem "Formatted bibliography"). | `correction-suggestions.tsx` |
| How the check works | Inline toggle. | Dialog (menuitem and footer link). | `check-results.tsx` |
| Edit list | Inline region. | Dialog (menuitem "Edit Reference list", disabled while busy with "Only possible while no Check is running."). | `reference-list-actions.tsx` |
| Structuring preview | Inline. | Dialog from the intake (section 3). | `structuring-results.tsx` |
| Preferences | Floating selects. | Dialog (section 2). | `preferences-dialog.tsx` |
| Reset | Inline button. | Menuitem "Reset" plus the launcher's "New check". | `summary-strip.tsx` |
| Stop / Cancel check | Inline button in the results status box. | Strip head (running, wide), lede (compact), menuitem and launcher command. | `summary-strip.tsx`, `check-feed.tsx` |

## 8. Detail (#212)

| Element | Current | Target | Files |
|---|---|---|---|
| Layout | Inline pane inside `.check-panes`; at 360 px a stacked view. | Web: push drawer (`clamp(380px, 38cqw, 520px)`) beside the feed column, opaque `surface`, left border, own scroll. Below 700 px: full view over the feed with Back. It keeps `section#reference-detail` named "Reference detail" (stable role and name). | `reference-detail.tsx` (new), `check-results.tsx`, `workspace.css` |
| Header | Back button and `h2` "Reference detail" in a glass header. | Glass sticky `dhead`: "Close" (×) on web / "Back" (←) below 700 px. The prev/next Pager and its "Reference n of N" position are dropped (reconciliations.md); the harness removes D's `.pos`/`.pg` before comparing. Esc closes and returns focus to the card's row. | `reference-detail.tsx` |
| Title | None. | `h2` with the reference title (tabindex −1, focused on open) + "Author · Year". | `reference-detail.tsx` |
| Verdict header card | `h3` badge and reasons. | `vblock` card on the verdict tint/border: `h3` with the large VerdictBadge, ManualTag and system verdict when overridden, the plain-language reason; Status variant with StatusBadge and Retry. | `reference-outcome.tsx` |
| Original input | Sunken box with heading. | Section "Original text" with the mono `orig` block. | `reference-outcome.tsx` |
| Field table | Paired rows table "Reference and best match". | D `cmp`: Field / Your Reference / Best match columns with ✓ or "≠ deviates", unknown in italics, "Backed by: source" under the best value. Below 470 px the header hides and cells stack with labels. Table name stays "Reference and best match". The section header carries "Edit fields" and "Re-check". As in D `compareBlock`, editing happens inside the table: each Your Reference cell holds its input (named by the row header), the Best match side stays, and the draft note with Save and re-check, Save and Discard sits under the table. Structured author names (Author n, family, given, literal, particle, Add/Remove author, "Author list is abbreviated") sit in the Authors cell. Without a field table the editor keeps its labelled list. | `reference-outcome.tsx`, `reference-actions.tsx` |
| Correction suggestion, Apply to fields | TrackedChange + actions. | D `suggestBlock`: section "Correction suggestion" with the sunken `tc` box, the mono line "style · source" under it, and a row of small (34 px) Buttons with icons: Copy suggestion, Apply to fields. The "Apply for export only" checkbox follows. Behaviour unchanged (ADR-0027). | `correction-suggestions.tsx` |
| Manual judgment | Section. | D `judgeBlock`: note, then Confirm verdict and Judge manually as small Buttons with icons. | `manual-verdict.tsx` |
| Data sources queried | Inside the `details` "Explanation and source evidence". | D `srcs`: a bordered, rounded list, one row per queried Data source with its state mark, mono name and outcome text. Failed Data sources follow as their own section. | `reference-outcome.tsx`, `evidence-steps.tsx` |
| Candidates | Inside the same `details`. | D `candBlock`: eyebrow "More Candidates" / "Weitere Kandidaten" (built English "More candidates", voice rule 5), then the toggle pill "More Candidates (n)" / "Weitere Kandidaten (n)" (+ closed, × open) over a bordered list. Each row: mono "Source · Score", title (year), the Best match note; record, origin, identifiers, "Open source" and the field comparison sit in a quiet nested Disclosure. | `reference-outcome.tsx` |
| Evidence trail | Inside the same `details`. | D `trail`: a bordered ordered list, one row per evidence step: state mark, mono source, muted "· operation · outcome", the local observation time on the right (full timestamp in `datetime` and `title`), web evidence and limitations under it. | `reference-outcome.tsx` |
| Rules and identity provenance | Inside the same `details`. | The rest (scoring rules and search strategy versions, Unicode/ICU, retraction provenance, identity evidence) stays behind the quiet Disclosure "Explanation and source evidence". | `reference-outcome.tsx` |
| Revision history | `details`. | Kept at the end, as the same quiet Disclosure. | `reference-actions.tsx` |

The documented section order in `reference-detail.spec.ts` changes accordingly: verdict, Original text, table, Edit fields, Correction suggestion, Manual judgment, Data sources queried, Candidates, Evidence trail, then the "Explanation and source evidence" Disclosure.

## 9. Standalone versus hosted

| Item | Current | Target |
|---|---|---|
| Quota meter, Quota note, upgrade copy | Rendered whenever `quota` is readable. `dev:local` grants a fake 1000 Quota, so standalone shows a meter. | Shown only when `hostedQuota` (credentials present). Standalone keeps reading Quota internally for planStart and report entitlement, but shows no meter, Plan or upgrade text. |
| "Upgrade to a paid plan" (AI notice, structuring) | Shown in standalone. | Standalone shows only the parser fallback sentence; the upgrade clause is hosted-only. |
| History, AccountChip | Hosted only. | Unchanged (#229). |

## 10. Extension side panel

`apps/extension/src/panel.tsx` renders the same `CheckWorkspace`. The panel width is below 700 px, so it uses the compact strip, the lede and the full-view detail. The Selection segment appears only when `selectionIntake` is passed.

A selection that arrives while a Check exists keeps the Check, its stream and its original input untouched (`receiveSelection`). Results replace the intake, so the selection waits as the next draft, and a Banner says so (`shell_selection_after_check`: "The page selection is waiting for your next check. Choose New check to use it."). "New check" (launcher or ⋯ Menu) then opens the intake with the latest waiting selection as its draft. The selection is never discarded silently. An empty selection also shows the copy-and-paste help (`selection_intake_help`) next to its notice.

## 11. Test paths that change

| Function | Old path | New path |
|---|---|---|
| Language / citation style | `combobox "Language"` on the page | `e2e/support/workspace.ts` → `choosePreferences(page, …)`: opens Preferences, selects, closes. |
| Export, report, bibliography, edit list | Inline regions | ⋯ "More actions" → menuitem → dialog (same region names inside the dialog). |
| Reset, Cancel check | Inline buttons | ⋯ Menu, strip head or launcher. |
| Structure references | Secondary button beside Check | Launcher command "Structure references" → preview Dialog (`structureReferences`, `Panel.structure`). |
| Files | "Files and selection" toggle | Segment "File". |
| Detail heading | `heading "Reference detail"` | `region "Reference detail"` (unchanged) and the title `h2`. |
| Detail order | Edit fields after the suggestion | Edit fields in the table header, before the suggestion; the inputs open inside the table. |

## 12. Mixed citation and Technical failure

The fixtures cannot reach Mixed citation or Technical failure. Both render through the same FeedCard, VerdictBadge, counter and detail components. They are covered by route-mocked e2e tests that inject a Check snapshot with those outcomes, not by the fidelity sheets.

## 13. Differences that remain on purpose

The `fidelity --only app-` sheets cover every app stage and interaction at web and 360 width, light and dark, en and de. Each sheet compares the product with D as amended below. Apart from those amendments, the sheets match D in layout, order, controls, type and colour, and only the differences in the table remain.

The harness amends D before it compares. Each run lists every amendment in `results.json` (`normalizations`, with before and after):

- **Owner amendments (17 November 2026, measured-gate.md):**
  - The top-bar utility cluster: a localized Help link (FA-UEB-02), the website's 36 px theme toggle (with #198 S's 3 px focus ring at 3 px offset, measured by the theme-focus sheets), and Preferences in standalone (in hosted, the Account chip).
  - The launcher on the content centre line.
  - Round Quota-meter fill ends.
- **Settled voice (voice-and-tone.md):**
  - The disclaimer's "Befund" (rule 3).
  - Lower-case glossary terms in English (rule 5).
  - The truthful intake lead (ADR-0003): "the enabled data sources" in place of D's "Crossref, OpenAlex, DNB and more", because the enabled set depends on configuration.
- **Mode absence (ADR-0003):**
  - In standalone, History, the Account chip, the Guest and Quota lines and Selection are removed.
  - The storage line becomes the development-preview notice.
- **Product additions projected in D's own recipes:**
  - The quiet link row.
  - The development-preview notice in hosted.
- **Identical input data:**
  - Input text, Quota balance, textarea scroll position and the palette's empty-query text.
  - The palette rows. In standalone the harness leaves out D's History and Account rows; every other row is compared as drawn, and the product's own palette rows differ only as the palette rows below say.
- **Latest full standalone run (`node scripts/design-fidelity.ts`):** 366 sheets, 322 pass. The 44 others are the detail, detail-end, detail-edit and detail-manual sheets (32, the detail rows below), the intake palette sheets (8) and the 360 px palette-done sheets (4); the palette sheets differ only by the documented rows "Enter references", "New check" and "Preferences" and the rows they move down. The palette-done sheets at web width pass (0.51–0.61 %).

| Difference | Sheets | Reason |
|---|---|---|
| D shows History, the Guest AccountChip and the Guest notice above the feed. The built sheets show neither. | all | Mode absence: `dev:local` is standalone, and ADR-0003 forbids Guest, Account, Plan and purchase UI there. The hosted parts are unchanged (#229). |
| D's strip has a "Technical status" row, a Mixed citation count and 10 References. The built strip has 8 References and no Technical failure. | done, menu, detail, export | Fixture data: the local fixtures cannot reach Mixed citation or Technical failure (section 12). |
| D opens Reference 3 and shows its prev/next Pager with "Reference 3 of 10". The built detail opens Reference 1 and has no Pager or position. | detail | Owner decision (reconciliations.md): the Pager and its position are dropped, so the harness removes D's `.pos`/`.pg`; the feed opens the next Reference. The harness opens the first card. |
| The built intake notes and feed foot end in a quiet link row (Help, Contact, Legal notice, Terms, Privacy policy, Withdrawal instructions). D has no such row. | intake, done, detail, end slices | Product addition, not masked: Help and the legal pages stay reachable on every screen (feature inventory, `information.spec.ts`). It uses D's `foot` type (sm, secondary) and sits below the last D line, so the slices above it are unchanged. |
| D's Stop item reads "Stop Check" / "Prüfung stoppen". The built item reads "Cancel check" / "Prüfung abbrechen". | running, menu | **Proposed — owner acceptance needed.** Settled voice: voice-and-tone.md says "use the same verb for the same action everywhere: … abbrechen / cancel", and the resulting Status is "Cancelled". The prototype predates that rule; the existing string `check_cancel` follows it. |
| A running FeedCard in D reads "Step 3 of 3 · Scoring …". The built card reads "Checking with OpenAlex" (the current Data source), without a step count. | running | Data: the progress events name only the current source, not a step index or total. Section 6 forbids invented step counts, so the unused `shell_step_of` string is removed. The spinner node and track layout follow D. |
| In the field table D puts "Backed by: DNB, OpenAlex" under each best value. The built table puts the field Score ("100.00 %", or "Excluded from score · …") there, and above the table a line "Best match by score; identity is assessed separately · Crossref", the Data source record id and "Open source". | detail | Data and feature inventory: a best match comes from one Candidate record, so per-field corroboration by several sources does not exist; the source is named once in the line above. Field Scores, the record id and the source link are existing features (SU-RE rows) that D does not draw; dropping them is not a D decision. |
| D's intake and `foot` show a storage line ("Not saved to History. Content is deleted at most 24 hours after the Check ends.", or "Saved to History · deleted on …"); the intake also shows the Guest and AI-extraction lines, and both show the Quota line. The built standalone intake and footer show the development-preview notice instead. | intake, footer | Mode absence: Guest, History retention and Quota exist only in hosted mode (#229). Standalone keeps no History and makes no retention promise, so there is no storage text to show. The hosted Quota line is built and shows when hosted Quota is on. |
| D's echo line reads "10 References recognised". The built line reads "8 references recognised". | done, running, detail, menu, export | Settled voice: voice-and-tone.md rule 5 keeps glossary terms lower-case in English UI copy. The same rule makes the 360 px palette placeholder "Command, filter or reference …" clip one glyph later than D's, so the first dot of its "…" shows; D's input clips the same way without an ellipsis rule. |
| The built ⋯ Menu has one more item, "Formatted bibliography". | menu | Feature inventory: the formatted bibliography (EX row) moves into the Menu. D has no slot for it, and removing it is not a D decision. |
| D's Export dialog has a "Citation style" select and a "0 Correction suggestions selected" line. The built dialog has an "Export content" select and a longer explanation. | export | Behaviour: the citation style lives in Preferences (`choosePreferences`). Export content (original or suggested fields) is an existing export choice D does not model. |
| The built "How the check works" dialog has D's three points and bold disclaimer, then one more line, "Development preview: uncalibrated rules. Not qualified for decisions or release." In standalone the first point names only the count; D's also names the expected Quota use. | How the check works (dialog, not a harness stage) | Product rules: no release is qualified (`releaseQualified` false), so the uncalibrated-rules note stays wherever the method is explained (SU-RE-01). Standalone has no Quota (ADR-0003); hosted shows D's sentence. English keeps glossary terms lower-case (voice-and-tone.md rule 5). |
| The built sheets run to full page length and show the D footer (disclaimer, then the product's quiet link row, section 6). The prototype sheets stop at the viewport height. | all | Driver mismatch: the built page scrolls, while the prototype captures one viewport. The footer order follows D `foot` (section 6). |
| The built detail shows more sections below the suggestion (field revision, manual judgment, revision history, failed data sources). | detail | Fixture data: Reference 1 carries a revision and a source failure. The section order follows section 8. |
| The built detail field column wraps long German labels ("Veröffentlichungs-datum", "Zeitschrift oder Sammelband"). | detail web | Content: D's fixture uses short labels ("Jahr", "Zeitschrift"), and its 84 px label column has no wrap rule, so a long word would overflow into the next column. The field names come from the Glossary. The built label column hyphenates (`hyphens: auto`, as D's counter labels `.cnt .l`), so a long word breaks at a syllable, not at an arbitrary letter. |
| The intake lead reads "Each reference is matched against the enabled data sources, with traceable evidence." D names "Crossref, OpenAlex, DNB and more". | intake, filled | Truthful copy (ADR-0003): which Data sources are enabled depends on configuration, so the product cannot name them in a fixed sentence. The harness projects the product sentence into D (amendments above) and compares type and wrapping. |
| "Insert example" fills one real reference (`input_example`, Darwin 1859). D's demo inserts ten synthetic References. Checked locally, the Darwin example ends as Not found. | intake (after the action) | Content: D's ten References are fixture data written for the prototype, not real works, and the product does not ship invented References. In the local preview, the enabled Data sources lack a matching 1859 monograph record, so Not found is the honest result. |
| The palette's Navigation row reads "Enter references"; D's reads "Check". | palette, palette-done | **Proposed — owner acceptance needed.** Product rule: in the intake D's Actions also hold a "Check" row that starts the Check. Two menu items with one name and different actions break the unique-name rule for commands, so the navigation row keeps its existing name. |
| After a Check the palette's first action is "New check" (one step, no dialog); D's is "Reset" with a dialog. | palette-done | **Proposed — owner acceptance needed.** Behaviour: New check is the existing one-step command (SU-SH-05) that the e2e and regression suites drive; the palette is not where its confirmation is decided. It sits in D's slot with D's icon. |
| The palette has one more action, "Preferences", at the end of Actions. | palette, palette-done | **Proposed — owner acceptance needed.** Product addition (§2): Preferences are reachable from the launcher in both modes. |
| D's Filter group has one aggregate "Technical status" row; the built group has one row per present technical status ("Timed out (1)"), with D's filter icon. | palette-done (when a technical status is present) | Behaviour: the product filters per technical status (strip menu, SU-FI rows); an aggregate filter does not exist. The local fixtures reach no technical status, so the sheets show none. |
| At 360 px the launcher pill reads "Search or com…". | all 360 | Owner amendment: Help, the theme toggle and Preferences take the room at the bar end. The amended D truncates identically (pixel-identical top bar in the 360 sheets). The full name stays the accessible name, and ⌘K opens the palette. |
| The evidence trail repeats the same observation time on every row of one Check, and the time makes long rows wrap onto a second line. | detail | Data, with a UX cost: one Check observes its sources within a second, so the times rarely differ. The full timestamp stays in `datetime` and `title`. Dropping the column is not a D decision, since D shows a per-row value (its duration) in the same slot. |
| D's 360 sheets show a fake browser panel next to a page. The built 360 sheets show the panel width alone, at full page length. | all 360 | Driver mismatch: the prototype frames the side panel. The harness captures the built page at 360 px. |
| With entered text but without focus, the built intake field keeps at least 96 px. D sizes it to its content and grows to 96 px only on focus. | none (counted is captured focused) | Behaviour: if the field grew only on focus, pressing Check after typing would focus the field first and move Check under the pointer, and the click would be lost (found by the regression suite's retry path). Both builds size the field to its content beyond that. |
| D's counted stage comes after Check: the strip says "10 References recognised", previews the Quota ("… use 10 of your 47 remaining checks … The Check starts automatically.") and shows the feed with empty EvidenceTracks. The built counted sheet is the intake card with "8 references recognized", the ⌘↵ hint and an enabled Check. | counted | Mode absence and driver pairing: the harness pairs the built "filled" state with D's counted stage. The counted stage exists in D to show the Quota preview and the partial-Check offer before the Check starts (prototype stage list: "count + Quota shown; auto-start, or the partial-Check offer"). Standalone has no Quota (ADR-0003), so its Check starts at once and the count is shown where the text was entered. The hosted Quota choice is unchanged (SU-QU rows, #229). |
| D's running sheet shows 4 of 10 References done and the rest waiting. The built running sheet can show 0 of n done, with every card "Running". | running | Fixture timing: the local fixtures answer at their own pace, and the driver captures after a fixed 3 s. Done cards in the running layout use the same FeedCard as the done sheet. |
| Between sheets of one run, single fixture References can end with a different Verdict (for example "A title nobody has written anywhere" as Not found or Not verifiable). | done, menu, detail, export | Fixture data: that fixture depends on how far the local search got before its deadline. The counters and cards show whatever the Check returned. |
| D's Data sources list shows a duration ("312 ms") per source. The built list shows none. | detail | Data: evidence records an observation time, not a duration. The evidence trail shows that time in the same right-hand slot. |
| Both sides read "More candidates" / "Weitere Kandidaten" (eyebrow and toggle; D's English capital C is lower-cased by the settled voice amendment) and list every Candidate by descending Score. D's rows carry no Best match note; the built list marks the Best match with its note. | detail | Feature inventory: server Candidate order with every Score and exactly one Best match label is an existing, tested feature (SU-RE rows). |
| D's suggestion actions are Copy and a primary "Use for export". The built row has Copy suggestion and Apply to fields, then the "Apply for export only" checkbox. | detail | Behaviour (ADR-0027): applying to the fields and using the suggestion for export only are two existing features; export-only is a per-Reference choice that lasts, so it stays a checkbox rather than a one-shot action. |
| D shows no notice between Manual judgment and the sources. The built detail shows the "Development preview: uncalibrated rules" line there, as D's `nrow` (info icon, secondary text). | detail | Release gate: the rules are uncalibrated, so the notice must stay visible (`releaseQualified` is false). |
| Built candidate rows open a nested "Details and field comparison" Disclosure; D's rows have none. | detail (open) | Feature inventory: record id, origin, identifiers, source link and per-field Scores are existing features (SU-RE rows). They sit closed so each row reads as D's two lines. |
| While editing, the built table also holds input rows for editable fields the Best match never compared (Source type, arXiv ID, Journal abbreviation …); D's draft rows are only the compared fields. Their Best match side reads "Unknown / not supplied" without a score note. The Authors cell holds the structured author inputs and the "Author list is abbreviated" checkbox; D's draft has flat fields only. | detail edit | Feature inventory: every editable CSL field and structured author names are existing revision features (SU-RA rows, "users never edit transport JSON"). The harness projects the same API inventory through D's own `.cmp-r`/`.lab`/`.fld` and `label.row.note` recipes. |
| The edit sheets' scroll slices differ by 2–17 %. | detail edit | Content shift: the documented extra detail sections and the extra editable rows above move later content down; the first viewport passes. |
| The first viewport of every detail sheet passes (detail 0.10–0.95 %, edit 0.59–0.70 %, detail-manual web en 0.59 %). Below it the detail slices differ by 1.2–5.0 % at web width and 1.2–10.9 % at 360 px; the detail-end sheets are the last of these slices (3.3–3.5 % web, 10.2–10.8 % at 360 px). | detail, detail end | Measured content, nothing masked. Notice, Data sources list, More candidates and the evidence trail use D's `.nrow`, `.srcs`, `candBlock` and `trailBlock` recipes, and the trail closes with D's flagged Verdict row ("Correct · confirmed"). Three documented differences remain in those slices: the observation time in the trail's right-hand slot, which makes trail rows wrap (row "Data sources … duration" above); the duration missing from the Data sources rows (same row); and the "Explanation and source evidence" and "Field revisions and provenance" Disclosures that close the built detail. D has no Disclosure recipe for them, so the harness projects their summaries as plain D `.note` rows (`manual-fixture.ts`). |
| The detail-manual sheets differ by 1.17–1.35 % at 360 px and 1.61–1.63 % at web width in German; the slices below the form differ by 1.4–10.8 %. The German web run captures one built slice more ("missing prototype slice"). | detail manual | Both sides put the manual-judgment grid's top on the same viewport line (`interactions.ts` `centre`), because D re-renders after the click and restores its remembered `[data-scroll]` offset. The form uses D's `.jg`/`.jb` grid and small `.btn.sm` Save and Discard. What remains: at 360 px the Data sources rows in view lack D's duration (row above); in German the text above the grid sits sub-pixel lower (about 0.75 px), which anti-aliases every line of the right column. The lower slices carry the same content differences as the detail row above. |
| "Unknown / not supplied" in the field table is drawn with Atkinson Hyperlegible Next Italic. D draws a slanted upright face. | detail | Font loading: D's Google Fonts request asks for no italic face (`wght@400;500;700;800`), so the browser synthesises the slant. The product ships the real italic face of the same family; colour and style follow D `.unk`. |
| At 360 px the built Export dialog's "Export content" select cuts off its option text ("Original references (current saved fie…"). | export 360 | Platform control: the closed native select shows one line. The full text is in the open list and in the explanation below it. The control is an existing export choice D does not model (row above). |

### 13a. Extension side panel (native harness)

The current #361 classification, measurements and pending owner decisions are in [361-regression.md](361-regression.md). The measurements below describe the earlier baseline.

`apps/extension`: `node scripts/design-fidelity.ts` builds the extension, opens the real side panel against the `dev:local` API and pairs 25 stages × light/dark × en/de (100 sheets) with D's 360 px panel. Historical result before #361 (palette stages rerun after the D palette change): 48 of 100 sheets pass, with no driver errors. Intake, filled, palette query, input focus, command hover/focus, theme hover/focus, export, report, reset and edit list pass in all four variants. As on the web, the palette projection only removes D's History and Account rows (mode absence); every other row is D's own. The other sheets differ only as below; nothing is masked.

| Difference | Sheets | Reason |
|---|---|---|
| Below the first viewport, the feed foot differs: D shows its storage, Verdict and Quota lines; the panel shows the development-preview notice, "verdict" and "data sources" lower-case and the quiet link row. Counted feed 8–10 %, running 8–16 %, done and menu 1.0–5.9 %, filter 7.4–14.3 %, labels in the lowest slices. The done-end and detail-end sheets are that slice (done-end 13–15.6 %, detail-end 9.0–9.3 %), and the last card sits 12–13 px higher because the built foot is shorter. | counted, running, done, done-end, detail-end, menu, menu-hover, filter, labels | Mode absence and settled voice: the footer rows of section 13 (storage line, Quota, link row, lower-case glossary terms). |
| In the labels sheets (en) the settled lower-case sentence wraps onto its own row, so the strip-head icons sit sub-pixel lower and anti-alias greyer (1.48 %). | labels en | Settled voice (section 13, rule 5). |
| The running Stop item reads "Prüfung abbrechen" (running dark de, 1.01 %). | running de | Settled voice (section 13, "Cancel check"). |
| The running card names the current Data source ("Checking with Crossref" / "Europe PMC"); it can advance between the harness's projection of D and the capture. | running | Fixture timing (section 13). The harness checks four References plus the held DOI, so four settle well before the product's 30 s Reference deadline, like D's four done References. |
| Detail slices 10–14 and an extra built slice ("missing prototype slice"); detail edit slices 2–23; detail manual likewise. | detail, detail-edit, detail-manual | The product-only lower detail sections and the extra editable rows and author parts (section 13 detail rows). |
| The intake palette shows "Enter references" for D's "Check", the added Preferences row below How the check works, and D's hint reads "Paste References first." against the settled "Paste references first." (6.6–10.6 %). | palette | Product rules of the palette (section 13 palette rows) and settled voice (rule 5). |
| "Unbekannt / nicht angegeben" and "Unknown / not supplied" (detail de slices 5–7, detail dark en slice 6, about 1.0 %). | detail | Font loading: real italic versus D's synthesised slant (section 13). |

Two harness rules keep the sheets comparable. The pointer is parked at (1, 1) before each capture, because a click leaves it over a FeedCard and D's `.card:hover` lifts that card; hover stages set their own pointer. An open modal (the command palette is an `Aria.Modal`) blocks page scrolling, as D's palette makes its feed inert, so the page behind it is no scroll root (`scroll-coverage.ts`, shared with the web harness).

The web harness also swaps D's copy (the settled disclaimer) before a top-bar hover or focus, not only after it. The swap re-renders D, and a re-render while focus sits on the command field resizes D's intake field to its empty height. Measured on D itself, moving focus from the field to the command field keeps the field at 96 px, as the product does. Behind D's open command palette, the prototype sheets show the field at its empty height; the product closes the field for a dialog that takes focus and opens it again when focus comes back (`use-open-on-focus.ts`, #361).


## 14. Feature inventory mapping

Every row of `feature-inventory.md` (web app, extension and shared UI) and where it lives after #211/#212. "Unchanged" means same function in the same component, at most restyled. No row is removed; SU-RE-09 drops only its pre-selection prompt.

| Rows | Mapping |
|---|---|
| WA-01 | Unchanged. Standalone has no sign-in, History, Quota meter or upgrade UI (section 9). |
| WA-02, WA-03, WA-04 | Unchanged (hosted, #229). |
| WA-05 | Unchanged. The links render in the D footer row (section 6). |
| WA-06 | Unchanged. |
| EX-01 … EX-02, EX-04 … EX-14 | Unchanged. The panel renders the compact strip, lede and full-view detail (section 10). |
| EX-03 | Unchanged while no Check exists: the selection fills the intake and the Selection segment. With an open Check the selection waits as the next draft, the panel says so (`shell_selection_after_check`), and New check (launcher or ⋯ Menu) opens it (section 10). |
| SU-SH-01 | Unchanged: brand and document name in the TopBar. |
| SU-SH-02, SU-SH-03 | Moved to the launcher pill "Search or command …" (same palette, ⌘K, Escape, close, filter, clear). |
| SU-SH-04, SU-SH-05 | Unchanged commands in the launcher ("Enter references", "New check"), now inside D's Navigation and Actions groups, with D's Filter and References groups after a Check (section 2). |
| SU-SH-06 | Moved to the Preferences Dialog, which the command opens. |
| SU-SH-07 | Unchanged command, label "Cancel check" (section 13). Also in the strip head, the compact lede and the ⋯ Menu. |
| SU-SH-08, SU-SH-09 | Unchanged (hosted, #229). |
| SU-SH-10 | Unchanged. |
| SU-SH-11 | Moved to the D footer row under the disclaimer. |
| SU-PR-01, SU-PR-02, SU-PR-03 | Moved to the Preferences Dialog (TopBar Preferences button, launcher command, AccountPopover in hosted). The reset notice is in the Dialog and the notice stack. |
| SU-PR-04, SU-PR-05 | Unchanged (hosted), now inside the Preferences Dialog. |
| SU-IN-01 | Moved to the D intake card: label "Reference" kept, hint line under the source row, placeholder "Paste your reference list here …". |
| SU-IN-02, SU-IN-03 | Unchanged, inside the File segment card. |
| SU-IN-04 | Moved to the source segment (Text / File / Selection) and the feed echo line (text, file name or page selection). |
| SU-IN-05 | Moved to the File segment (formerly the files disclosure). |
| SU-IN-06, SU-IN-07, SU-IN-08, SU-IN-09, SU-IN-10 | Unchanged, inside the File segment card. |
| SU-ER-D-unsupported, SU-ER-D-no_text, SU-ER-D-encrypted, SU-ER-D-unreadable, SU-ER-D-page_limit, SU-ER-D-expansion_limit, SU-ER-D-time_limit, SU-ER-D-resource_limit, SU-ER-D-aborted, SU-ER-D-unavailable | Unchanged: the error alert under the intake card. |
| SU-IN-11, SU-IN-12 | Moved to the Selection segment and the notice stack. |
| SU-IN-13, SU-IN-14 | Unchanged, inside the File card under the field. |
| SU-ST-01 | Moved to the launcher command "Structure references"; the result opens in the "Recognized references" Dialog. D shows no structuring control in the intake. |
| SU-ST-02, SU-ST-05, SU-ST-06, SU-ST-07 | Moved to the "Recognized references" Dialog, which also has Check. |
| SU-ST-03, SU-ST-04 | Unchanged notices, in the structuring Dialog and the notice stack. |
| SU-QU-01 | Moved to one inline Check at the intake card's bottom right, with the disabled reason beside it. |
| SU-QU-02 | Moved to the ⋯ Menu ("Reset") and the launcher ("New check"). |
| SU-QU-03 | Moved to the info line under the intake and the feed footer. |
| SU-QU-04, SU-QU-05, SU-QU-06, SU-QU-08 | Unchanged in hosted. Standalone shows no meter, note or upgrade (section 9, ADR-0003). |
| SU-QU-07 | Moved to the notice stack above the feed. |
| SU-QU-09 | Unchanged (server). |
| SU-RU-01 | Moved to the strip head: "Check running", "x of n checked", progressbar; done "Check complete" with the summary sentence. |
| SU-RU-02, SU-RU-03 | Unchanged: polite live region, and the stream error with Reconnect in the notice stack. |
| SU-RU-04 | Moved to the strip head, compact lede, ⋯ Menu and launcher, label "Cancel check". |
| SU-RU-05, SU-RU-06 | Moved to the notice stack. |
| SU-RU-07 | Moved to the FeedCard EvidenceTrack: a spinner node and "Checking with {source}" (section 13). |
| SU-RU-08 | Unchanged: the done sentence in the strip and the compact lede. |
| SU-ER-01 … SU-ER-11 | Unchanged: the error alert under the intake card or in the notice stack. |
| SU-RE-01 | Moved to the "How the check works" Dialog (⋯ Menu, launcher and footer link). |
| SU-RE-02 | Moved to the feed echo line ("n references recognized"). |
| SU-RE-03 | Moved to the D counter tiles (wide) and glyph counters (compact). Names carry the full Verdict and the manual count. |
| SU-RE-04 | Moved to the dashed "Technical status" counter group in the strip. |
| SU-RE-05 | Moved to the compact ⋯ Menu ("Show all labels" / "Hide labels", D's copy), plus D's "Hide labels" toggle beside ⋯ while the labels show. "Show all" is "Clear filter" and the empty-filter button. |
| SU-RE-06 | Moved to the filter row (wide) and the filter chip with × (compact). |
| SU-RE-07 | Moved to D FeedCards in the same GridList. |
| SU-RE-08 | Unchanged. |
| SU-RE-09 | Moved to the detail header: Close (web) / Back (narrow), Escape. Removed: the pre-selection prompt (`workspace_select`), D: "Detail: web = push drawer from the right (feed stays visible, narrowed); 360 px = full view with Back." The detail exists only for an opened card. |
| SU-RE-10, SU-RE-11, SU-RE-12 | Unchanged badges and glyphs, in the FeedCard and the verdict card. |
| SU-RE-13 … SU-RE-21, SU-RE-23 | Unchanged in behaviour, now in D's lower detail: Data sources queried and failed Data sources, the Candidates toggle (each Candidate's record, origin, identifiers, source link and field comparison in its nested Disclosure), the evidence trail, and the "Explanation and source evidence" Disclosure for rules and identity provenance (section 8). |
| SU-RE-22 | Moved to the D field table ("Field / Your reference / Best match"). |
| SU-RA-01, SU-RA-03 | Moved to the field-table header ("Edit fields", re-check) and the revision line; the draft is edited inside the field table (section 8). |
| SU-RA-02, SU-RA-04 | Unchanged editor, opened under the table. |
| SU-RA-05 … SU-RA-09 | Unchanged (ADR-0027), after the table. |
| SU-RA-10, SU-RA-11 | Unchanged, restyled sections. |
| SU-RL-01 … SU-RL-07 | Moved to the "Edit reference list" Dialog (⋯ Menu, launcher). |
| SU-OU-01, SU-OU-02 | Moved to the Export Dialog (⋯ Menu, launcher). |
| SU-OU-03, SU-OU-04, SU-OU-05 | Moved to the "Formatted bibliography" Dialog (⋯ Menu). |
| SU-OU-06 … SU-OU-11 | Moved to the PDF report Dialog (⋯ Menu, launcher). |
| SU-OU-12 | Unchanged (server). |
| SU-HI-01 … SU-HI-10 | Unchanged (hosted, #229). |
| SU-AC-01 … SU-AC-13 | Unchanged (hosted, #229). |
| SU-DP-01 … SU-DP-10 | Unchanged (hosted). |

### i18n keys removed

| Key | Reason |
|---|---|
| `workspace_select` | The pre-selection prompt is gone with the empty detail pane (SU-RE-09). |
| `shell_status_count` | The status menu became the "Technical status" counter group (SU-RE-04). |
| `shell_summary_options` | The "Summary options" menu became the ⋯ "More actions" Menu (SU-RE-05). |
| `shell_files` | The "Files and selection" toggle became the File segment (SU-IN-05). |
| `shell_file_source` | The echo line shows the file name itself (SU-IN-04). |

### i18n keys added

Each key has an English and a German message; `pnpm i18n:check` passes.

- Shell and strip: `shell_back`, `shell_cancel`, `shell_check_complete`, `shell_check_in_progress`, `shell_check_short`, `shell_checked`, `shell_command_hint`, `shell_edit_list_reason`, `shell_export`, `shell_kbd_submit`, `shell_keep`, `shell_more_actions`, `shell_outcome_filters`, `shell_report`, `shell_reset_confirm`, `shell_run_lede`, `shell_stop_reason`, `shell_structuring_preview`, `shell_verdicts`.
- Intake: `shell_intake_heading`, `shell_intake_lead`, `shell_intake_placeholder`, `shell_insert_example`, `shell_formats`, `shell_remove_file`, `shell_source`, `shell_source_text`, `shell_source_file`, `shell_source_selection`, `shell_selection_after_check`, `shell_order_note`.
- Feed: `shell_feed_disclaimer`, `verdict_short_correct`, `verdict_short_doi_conflict`, `verdict_short_exists`, `verdict_short_mixed`, `verdict_short_not_found`, `verdict_short_not_verifiable`.
- Detail: `shell_your_reference`, `shell_field`, `shell_field_by_field`, `shell_original_input`, `shell_evidence_steps`, `shell_evidence_track`, `shell_sources_queried`, `shell_candidates_heading`, `shell_candidates_toggle`, `shell_evidence_trail`, `shell_candidate_fields`.
- How the check works: `workspace_how_recognise`, `workspace_how_recognise_quota`, `workspace_how_match`, `workspace_how_unknown` (D's three points; `workspace_method` and `workspace_limits` are removed). The pager keys are removed with the Pager.
- Counts: `workspace_recognized_one` and `structuring_summary_one`, the singular forms ("1 reference recognized"); `ai_upgrade_hint`.

`ai_feature_unavailable`, `ai_guest`, `input_hint`, `shell_empty_input`, `shell_feed_done`, `workspace_recognized` and `workspace_statuses` keep their keys with new text.

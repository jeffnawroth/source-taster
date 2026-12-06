# Design fidelity regression #361

Target: the accepted sheets pinned in `apps/web/design-sources.ts`, with the
existing mode and voice amendments recorded in `web-gaps.md`. The fixed 1%
pixel threshold, geometry/style tolerances, state matrix and captured regions
are unchanged. Fidelity in CI remains outside this change (#363).

## Classification and fixes

- **Legal pages:** the website prototype contains an earlier legal draft. The
  harness now reads the current version from `apps/website/publication.json`
  and projects its title, version, summary and every paragraph into the
  prototype's original elements and styles. The product's legal text is
  unchanged. A browser check verified the title, summary and complete ordered
  paragraph list against the publication content for all four documents in
  both languages (13 terms, 16 privacy, 8 withdrawal and 7 legal-notice
  paragraphs per language). Draft status and legal-review caveats remain.
- **Intake focus:** real drift. The intake stays expanded when focus moves to
  another page control, as D does, and closes when an external modal takes
  focus. Pointer presses retain their target. Three browser regression tests
  cover focus moving during a press, window blur and palette close/reopen.
- **Detail scroll:** real drift. At the end of the document, fractional page
  height could move the sticky detail slot by less than a pixel and blur all
  its text. A 1 px bottom allowance holds the slot in place.
- **Native feed/footer and focus:** harness mismatch. Native now uses the same
  existing standalone footer, settled disclaimer and lower-case English term
  projections as web. Disclaimer projection precedes stage interaction because
  the prototype re-render otherwise resets the expanded intake.
- **Native detail/edit/manual:** environment artifact. Both drivers park the
  pointer after non-hover stage clicks; otherwise scrolling can put a different
  control under the pointer and capture a hover on only one side. Hover states
  still explicitly set their own pointer.
- **Long preview runs:** the preview's deliberately short e2e lease can expire
  during a delayed browser renewal. The standalone preview accepts
  `SOURCE_TASTER_E2E_CLIENT_LEASE_MS=75000` to use the production lease during
  fidelity runs. Default test timing and hosted composition are unchanged.

- **Fixture outcome variation (#395):** a fresh isolated web run produced
  first-attempt Technical error on ordinary fixture slots in light/de, while
  other combinations of the same References completed with verdicts. The
  longer lease did not eliminate this variation. The underlying exception is
  unproven; there were no lease cancellations, claim-recovery attempts or
  database deadlocks. These outcomes alter feed height because D includes a
  zero-step row and Retry for a failed result while the built failed card is
  shorter. A separate post-launch issue tracks the investigation; the final
  PR counts retain these failures.

## Accepted deviations

Accepted on #361 on 2026-12-06, under the owner's delegation. Each follows a
product requirement where sheet D differs, and none changes meaning,
accessibility or legal text. The oracle still reports all differences and
retains all palette states; thresholds and pinned sheets are unchanged.

1. Palette Navigation says **Enter references**, while D says **Check**. The
   existing navigation action focuses intake (SU-SH-04); the separate Check
   action starts a check. Both names remain accessible and unique.
2. The palette's **New check** uses the existing SU-SH-05 one-step command;
   D shows **Reset** with a confirmation dialog, which contradicts the
   specified one-step command (SU-SH-05, `feature-inventory.md`). The product
   follows the requirement; the sheet difference is accepted.
3. **Preferences** remains the last palette action, making the existing
   preferences dialog reachable there in both modes (SU-SH-06). D has no
   such row.
4. **Cancel check / Prüfung abbrechen** follows the settled voice and the
   resulting Cancelled status; D says **Stop Check / Prüfung stoppen**.
   The command and its effect are the same (SU-SH-07; `voice-and-tone.md`,
   consistent verbs for actions).

## Verification

The PR's Evidence section records the complete fresh web/native run counts by
family and the five-run outcomes for `native-detail-edit-dark-de`,
`app-detail-web-light-en` and `app-detail-edit-web-light-en`. Earlier runs that
overlapped another agent's preview stack are excluded from that evidence.

Reproduce the standalone preview with the production-length lease:

```sh
SOURCE_TASTER_E2E_CLIENT_LEASE_MS=75000 pnpm dev:local
pnpm --filter @source-taster/web fidelity
pnpm --filter @source-taster/extension fidelity
```

Run the oracles sequentially against that service. The validation for this PR
also uses a separately owned native fixture service/database on ports 5592/5593
so its source queues cannot contend with the web run; the fixture configuration
is otherwise identical. Each oracle's output retains its complete
`results.json`, prototype/built/diff images and scroll comparisons.

Local validation: `pnpm lint`, `pnpm typecheck`, root script tests, web, extension
and UI unit tests, and all three intake browser regression tests pass. The
legal-content browser comparison covers every published paragraph in both
languages, as described above.

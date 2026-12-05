# #114 next measurement: identity rules (#391)

Pre-registration created 5 December 2026. No existing #114 pre-registration was found in the public implementation documents; the configuration-activation handoff is not a measurement protocol. These changes were selected and evaluated on the Development set. Freeze them, the exact code/configuration identity and the calibrated profile before the next independent #114 measurement. They are in-sample evidence, not a passed quality gate or authority to activate a configuration.

## Rules and bibliographic rationale

1. **Creators of edited books.** Preserve Crossref editors separately from authors and recognize `edited-book` as a whole book even outside the typed book route. When a whole-book Candidate has no authors, compare its editors in the existing weighted creator/author comparison. Keep the original Candidate metadata and the actual names compared in field evidence. Authors take precedence. Never substitute volume editors for missing chapter authors: they identify a different level of the bibliography. No names are inferred when both lists are absent.
2. **Counterevidence outranks shared components.** A Candidate with title or author counterevidence cannot count as `matching()`, even if its overall score or an individual title/author field passes a positive threshold. A prolific author can produce many unrelated Sources; shared names do not establish the cited title. Existing Mixed citation evidence still runs separately before the final no-match outcome. A group with contradictory identifiers continues to block Not found, even when no individual component passes `matching()`.
3. **Inclusive title boundary.** Title scores at or below `counterevidence` are negative identity evidence; creator-list scores remain negative only below it. A half-matching title is insufficient to keep identity open. Half-matching creator lists can reflect omitted coauthors, so the boundary has a different bibliographic meaning. No numeric parameter changes: the replay profile uses 50,000,000 counterevidence and 95,000,000 strong-field agreement. The rule applies at the declared profile boundary, not a record-specific score.

Scoring identity changes to `comparison-391-4-edited-book-creators`; article Verdict rules change to `article-verdict-391-3`. The search configuration also versions the inclusive title rule. The configuration remains uncalibrated. All changes need the existing release/activation quality gate.

## Development evidence (aggregates only)

The existing offline replay/simulation tool runs the product verification code over all 267 Development records. The baseline reproduces all 267 existing measured replay Verdicts. Baseline, final and individual-rule ablations each have **zero replay misses**. There are no live Data source calls. Missing Data sources answer completed/no-record in oracle scenarios; their success does not measure real coverage, reliability or lookalikes.

| Scenario | Invented red before → after (83) | Invented Verdict changes | Real-correct Verdict changes (96) | Falsified Verdict changes (82) | Outside-coverage changes (6) |
| --- | --- | --- | --- | --- | --- |
| S0: measured Crossref configuration | 21 → 21 | 0 | 0 | 0 | 0 |
| S1: S0 + empty OpenAlex oracle, parser routing | 59 → 63 | 4 | 0 | 0 | 0 |
| S4: typed routing + all bibliographic source oracles | 58 → 63 | 5 | 0 | 0 | 0 |

Red means Not found, DOI conflict or Mixed citation. In S4, invented Verdicts move from 21 DOI conflict / 37 Not found / 25 Not verifiable to 21 / 42 / 20. The five changes resolve **5 of the 8** comparison/identity blockers. Invented detection becomes **63/83 (75.9%)** in that oracle, not the required 79/83.

For every scenario, real-correct Correct remains 67/96. S0/S1 retain 10 Exists, with deviations, 18 Not verifiable and one Mixed citation (one existing false alarm); S4 retains 10 Exists, with deviations and 19 Not verifiable (zero false alarms). **New real-correct false alarms: 0/96.** Every real-correct Verdict remains identical, not merely its alarm classification. Falsified Correct remains 7/82; S0 retains 25 Exists, with deviations / 22 Not verifiable / 21 DOI conflict / 7 Mixed citation; S1/S4 retain 25 / 21 / 21 / 7 plus one Not found. All six outside-coverage records remain Not verifiable.

Individual rules against the same baseline (not additive): editor handling resolves two blockers in S4, counterevidence precedence resolves two, and the inclusive title boundary resolves two. Editor handling and the title boundary overlap on one record, giving five distinct resolutions. S1 gains one/two/two respectively; S0 gains zero for every rule. No individual rule changes any other class.

Three blockers remain: two have genuinely missing chapter creators, and one lacks a Reference year needed for sufficient negative search coverage. Unknown metadata stays unknown. The previously estimated optimistic ceiling of 75/83 could rise by five to 80/83 only if the other assumed source, structuring and web repairs all succeed; this replay neither implements nor measures those repairs.

A rejected experiment made the boundary inclusive for author scores too. It changed five real-correct Verdicts from Exists, with deviations to Not verifiable and generated 90 replay misses through new follow-up searches. Those incomplete results do not establish safety and are excluded from the final evidence. The title/creator distinction was selected after observing Development results and therefore needs independent confirmation.

## Frozen checks for the next measurement

- Include the three rules above unchanged, with the exact source enablement, structuring, profile, code and search identities recorded. Do not silently add the separate Correct-field rule or parser repairs under #392/#393.
- Retain all class denominators; report invented red detection, every class's full Verdict distribution and transitions, real-correct false alarms and correctness, and failures/incomplete coverage. An oracle is never a measured source response.
- Re-run the independent #114 quality gate under its existing protocol. These Development results do not qualify a release and must not be used to adjust rules during that measurement.
- Regression witnesses cover title contradiction with a perfect author match, equality at the title boundary, editor-only whole books, author precedence, missing chapter authors, and a title above the boundary. Crossref projection tests preserve editor roles and raw metadata.

Private per-record evidence and machine-readable before/after, ablation and rejected-experiment results: `source-taster-qualification`, branch `analysis/391-identity-rules`, `analysis/391-identity-rules.md` and `analysis/391-identity-rules-results.json`. This document contains no private Reference metadata.

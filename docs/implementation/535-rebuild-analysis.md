# Rebuild analysis: search and identify by the original text (#535)

Status: analysis of 30 December 2026, code read at `ba131212`. The rebuild itself is in #536; where it was built differently from the first plan, this document now describes what was built. The Owner gave the go for the rebuild and set the launch scope the same day ([decision on #535](https://github.com/jeffnawroth/source-taster/issues/535#issuecomment-8212278487)); section 5 follows it.

How to read the evidence marks:

- **[code]** read in this repository at the given line.
- **[in-sample]** counted on the cached samples of #535. These samples shaped the rule, so the numbers cannot confirm it.
- **[product]** counted with the code of #536 on the same cached samples. Also in-sample.
- **[assumed]** reasoned, not tested.

Percentages without a mark are targets or quoted from the named issue or document.

## 1. Result in short

1. The new search and its rules are a module of their own, `packages/core/src/text-verification.ts`, next to the old `bibliographic.ts`. The parser, the Score, the Verdict names, the contract, the database and the clients can stay.
2. Not found is given only to articles and similarly built contributions (chapters, conference papers). Everything else without a match ends as Not verifiable (section 5, accepted).
3. Under this scope a rule exists that looks good enough **on the samples that shaped it**: 0 of 96 real References red and 81 of 83 invented ones right in the Development set. In the natural sample it is 13 of 261 (5.0 %) real red and 95 of 100 invented red (section 6.1). Whether it holds on unseen References is the main risk.
4. Saturday 2 January, midday, is possible with no slack (section 8).
5. Develop offline against the cached responses first, test the rule on a fresh sample, and **do not spend the one-shot measurement if the fresh sample misses**. In that case the Owner sees the numbers and decides.

## 2. Today's path from text to Verdict

All positions **[code]**.

| Step | Where | What matters for #535 |
| --- | --- | --- |
| 1. Detection, splitting, Structuring | `packages/core/src/structuring.ts` `createParser` L1329, one Reference from L802 | Every Reference already carries `originalText` (L52) next to the parsed `csl`. |
| 2. Execution of one Reference | `apps/server/src/checks/verification-runtime.ts` | Builds the adapters and calls the matching code. A web Reference without a DOI skips it (L199–203) and goes to `createWebVerification`. |
| 3. Coverage | `bibliographic.ts`, `outside.has(...)`; set in `verification.ts` L188 | Laws, patents, manuscripts and others return Not verifiable **before** the DOI is resolved. Reports, theses and web pages are not in the set. |
| 4. DOI resolution, identifier lookups | `bibliographic.ts`, before the search loop | Unchanged by #535. |
| 5. Search loop | `bibliographic.ts`, `for (const kind of ["combined", "title", "authors-year", …])` | Up to three queries per Data source, built from **parsed** fields. The port `search?(reference: Csl, kind, deadline)` (L49) never sees the original text. |
| 6. Comparison | `add()` calls `compare(reference, …)` from `comparison.ts` | Compares **parsed** fields. A wrong title boundary lowers the title Field score of the right Candidate. |
| 7. Identity | `strong()`, `hasCounterevidence()`, `identity()`, `identified()` | Needs a strong title **and** author Field score. |
| 8. Not found | `completedAbsenceSearch()` | Needs a parsed title, author and year, and all three queries completed at each required Data source. |

**Where the new parts enter**

- New search: step 5 and the four adapters behind it.
- New identity by text: step 6, between receiving a Candidate and `compare()`.
- New rule for Not found: step 8.

Two behaviours found on the way:

- `identified()` ends as Not verifiable (`url-verification-incomplete`) whenever the Reference prints a URL that differs from the Candidate's. A real article with a publisher link is therefore grey today, however well it matches.
- `sources/doi.ts` L75 and L500 read only Crossref's `published` date. Print and online year can differ, so an exact year check without both dates would turn correctly cited articles into deviations.

## 3. Inventory

### 3.1 Is the parser still needed?

Confirmed: the parser stays. **[code]** It still provides detection and splitting, displayed fields, deviations, Correction suggestions, citation exports and the Reference type.

What becomes unnecessary is its role as gatekeeper: its title and author boundaries no longer decide which Data source answer is found or whether the work is recognised. No parser function can be deleted for that reason, because each one also feeds the display.

Its type recognition is weak and must not carry Verdicts alone. Of 261 natural real References it gave 170 no type at all, and only 10 of 64 outside articles, books and conference papers were recognised as web pages **[in-sample]**.

### 3.2 Launch slice

| Part | Action | Reason |
| --- | --- | --- |
| New `core/text-verification.ts` | add | Search order, identity, Verdict and reasons for the text search. `bibliographic.ts` stays as it was for the tests of the Data source edge and is not reachable in production. |
| New `core/text-match.ts` | add | Pure functions: what is searched (`wordingOf`), what the text prints (`printed`), whether a record is the cited work (`matchText`), what blocks Not found (`blocksNotFound`). |
| `core/bibliographic.ts` | change (small) | The port gets `searchText`; shared types are exported. |
| `core/comparison.ts` | change (small) | A Reference year that equals the print **or** the online year of the record agrees exactly. Any other year is a deviation, also one year off. |
| `checks/verification-runtime.ts`, `config.ts` | change | Choose the text search. `SOURCE_TASTER_TEST_FIELD_SEARCH` selects the old search in tests and is refused in production. |
| `sources/crossref.ts` L57–85 | change | `query.bibliographic` with the query text, 10 rows instead of 5. |
| `sources/googlebooks.ts` L189 | change | `q` with the query text instead of `intitle`/`inauthor`. |
| `sources/openalex.ts` L169, `sources/openlibrary.ts` L96 | change | Word list joined by OR, instead of the parsed title. |
| `sources/doi.ts` `project()` | change | Keep print and online year. |
| `scripts/quality/`, `scripts/load/replay.ts` | change | `load/replay.ts` classifies requests by URL form and must learn the new ones. Quality fixtures are keyed by exact request, so all search fixtures must be recorded again. |
| Tests in section 3.5 | change | They pin the three query kinds. |
| `sources/budget.ts`, `verification-contract`, database, clients | keep | Operation `combined` already counts against the OpenAlex cap and exists in the closed enum. |
| `core/structuring.ts` | keep | See 3.1. |

### 3.3 Deletions, with proof of use

Checked with `git grep` over `apps`, `packages`, `scripts` and `.github`, without built output and fixtures. **None of these is needed for the launch slice.** Each one lies in code covered by the verdict digest, so a later deletion needs a new measurement. Bundle them into one release.

| Candidate | Who uses it | When it can go |
| --- | --- | --- |
| `createDoiVerification` (`verification.ts` L212–378) | only `verification-runtime.ts`, when the bibliographic preview is off | After launch, with the preview switch in `config.ts` (15 places) and its two tests |
| `findIntended` (`sources/doi.ts` L631) | only `createDoiVerification` | Together with it |
| Query kind `authors-year` in core and adapters | core, seven server source files, four server test files, one core test, `diagnostics.ts`, result view, contract | The launch slice sends it only to Crossref, as the conditional second query of section 4.4. The branches of the other adapters go after launch. The **contract value and UI label must stay**, because stored results contain it. |
| `absentDespiteChapterLookalikes`, `contradictedChapterLookalike`, `contradictedContainerLookalike` | only `bibliographic.ts` | After launch, if the new Not found rule covers their cases (#484) in a measurement |
| Europe PMC and Semantic Scholar `search` | disabled at launch by ADR-0030; adapters, config, tests, load scripts, UI | Not part of #535. Keep: identifier lookups and return Triggers depend on them. |
| Europe PMC, Semantic Scholar, arXiv adapters as a whole | as above | Keep |

Not deletable, although it looks replaced: `strong()`, `hasCounterevidence()` and `mixed()`. They carry Mixed citation, DOI conflict and the tie rules.

### 3.4 Data, contract, UI

- **Database:** no migration. Results are stored as sealed JSON. There is no table of cached Data source responses. **[code]**
- **Stored Checks:** stored results keep the version strings they were made with. A Re-check of an older Check runs with the rules of the running release, so one Check can hold results of two rule versions. The service is not public yet, so this cannot happen to users before the next change of rules; the follow-up is #537.
- **Contract and extension:** no change if the slice reuses `combined`, the existing reason codes, identity kinds and at most five Candidates per Data source. Any new value breaks clients that are already installed, because the enums are closed (`packages/contract-verification/src/index.ts` L68–79 and the Verdict reasons).
- **Result view, PDF report, exports:** no structural change. The Best match is still the highest Score, but a value printed in the text counts as the Reference's value (section 4.3).

### 3.5 Tests that pin today's behaviour

`apps/server/test/`: `bibliographic`, `books`, `article-sources`, `bibliographic-lifecycle`, `article-fairness`, `comparison`, `doi`, `source-rate-limit`, `permit-queue`, `permit-self-contention`, `quality-gate`, `quality-replay`, `load-replay`. `packages/core/test/`: `identity-rules`, `second-record`, `source-outage`, `legal-texts`. Most need new stub requests rather than new expectations **[assumed]**.

## 4. Target design

### 4.1 Query text

- Use `originalText` when the Reference came from the parser unchanged.
- Build the text from the current fields when `structuring.path` is `user` or the Reference was imported. All three places that store user fields set this marker (`checks/store.ts` L1852, L2109, `http/app.ts` L913) **[code]**. Otherwise a Re-check would ignore the user's correction.
- Remove URLs and e-mail addresses before sending, and limit the length (prototype: 1,000 characters for Crossref, 300 for Google Books).

### 4.2 Query per Data source and order

| Order | Data source | Query | Asked for |
| --- | --- | --- | --- |
| 0 | doi.org, then DOI, ISBN lookups | unchanged | References with an identifier |
| 1 | Crossref | `query.bibliographic` = query text, 10 rows | every Reference that is searched |
| 2 | Open Library | `title:(words OR …) AND author_name:(words OR …)` | all but clear journal articles |
| 3 | Google Books | `q` = query text | all but clear journal articles |
| 4 | OpenAlex | `title.search:` words joined by OR | only when nothing was identified |

OpenAlex goes last because its budget is the scarcest and it is needed mainly to avoid false Not found results: without it the strict rule marked 17 instead of 8 real References red (#535). Today it is asked first.

The words for OpenAlex and Open Library come from the whole Reference text, not from a parsed title. They can therefore contain author names and any other word of the pasted text. This matters for the privacy text.

### 4.3 Identity by text

A Candidate is judged against the printed text, not against the parsed fields. `matchText` asks which parts of the record the text prints: title, authors, year (±1), volume, first page. From that it decides **identified**, **near** or neither. The parsed fields take no part in this decision.

`compare()` runs after it and only fills the Field scores and the deviations shown to the user. A parsed field that contradicts the record is no deviation when the record's own value is printed in the text; the parser then drew the boundary in the wrong place. Fields the user edited are the text that is searched and judged.

Known traps, each needs a test:

- An added or missing co-author must stay visible as a deviation. The text rule must not hide text in the author block that no Candidate author explains.
- A longer printed title that contains the Candidate's shorter one.
- Numbers that match by chance, such as a page number equal to a volume.
- An original work and its later edition or preprint with the same title.

### 4.4 Mixed citation

FA-ABG-13 asks for 18 of 20 Mixed citations. Today the separate title and authors-year queries supply the two contradicting Candidates. With one query they may be missing.

Built: Crossref keeps the `title` query as a second step, sent only when a Candidate agrees in authors and numbers but contradicts the title. The other way round, when a record has the printed title but none of the printed authors, the `authors-year` query is sent instead. All 13 Development records with a swapped title show the need: the prototype rule gave 8 deviations, 3 near matches, 1 nothing and 1 false confirmation, and has no Mixed citation at all **[in-sample]**.

### 4.5 Verdict rules

| Verdict | Rule |
| --- | --- |
| DOI conflict | Unchanged, for every type that reaches DOI resolution today |
| Mixed citation | Unchanged, with the conditional title query |
| Correct | Identified, and every printed field agrees exactly, including year, volume and first page |
| Exists, with deviations | Identified, at least one printed field differs |
| Not found | Section 6.1 |
| Not verifiable | Everything else, always when a required Data source did not answer |

## 5. Launch scope by Reference type (accepted 30 December 2026)

| Reference type | Found | Nothing found |
| --- | --- | --- |
| Articles and similarly built contributions: chapters, conference papers | Correct / Exists, with deviations | Not found, if the rule in 6.1 is met |
| Books, web pages, reports, theses, patents | judged where a Data source is asked today | Not verifiable, never red |
| Laws | as today | as today |

DOI conflict and Mixed citation stay for every type that reaches them today. There is no new Verdict. That chapters and conference papers count as "similarly built contributions" is this document's reading of the decision.

### 5.1 How to build it

- **Do not add reports, theses or web pages to the `outside` set.** That check returns before DOI resolution and would lose DOI conflict and found works. On 29 December, 37 of the 150 invented records were caught as DOI conflict. Patents are in the set today and stay there.
- Apply the scope only where Not found would be given. A wrong cue then costs nothing for found works.
- The decision rests on the shape of the original text, because the parser's type recognition is too weak (section 3.1).

### 5.2 What it touches

| Area | Change |
| --- | --- |
| Code | Contribution shape and out-of-scope cues in `text-match.ts`, used only in the Not found rule |
| UI text | Reuse the reason `outside-coverage` (`reason_outside_coverage` in `packages/i18n/messages/{en,de}.json`) and make its wording fit books, reports and web pages. "How it works" and the website name the types that can be Not found. |
| Requirements | FA-SUC-01 names a web page as a test case; section 7 data source inventory; section 8.4 "Outside coverage"; FA-ABG-14; section 14.4. A new row in "Free public preview change requests". |
| ADR-0006 | Class "invented": Not verifiable is also right for books, web pages, reports, theses and patents |
| ADR-0030 | Decision, and why the rejected option B was reopened |
| Tooling | `apps/server/src/quality/targets.ts` applies this by the **type label of the test set**, never by the product's own shape rule |

### 5.3 The changed Quality gate definition

- The Owner's answer was read this way; an objection by the Owner wins.
- It is a change **after a seen miss** (29 December). It contradicts the line in ADR-0006 that reaching a target is never a valid reason, and it reopens an option ADR-0030 had rejected. Both ADRs, the requirements and the pre-registration must say so openly.
- Reason: the product no longer claims to judge these types. The number of affected records is published next to the result.
- No record leaves the test set. The targets and the 3 % False-alarm limit do not change. An invented book that is confirmed as Correct still counts as wrong.
- Real books, reports and web pages that end grey still count against Correctness, as today.

## 6. Open design questions

### 6.1 When is nothing found Not found?

Counts from the cached responses. **[in-sample]**, chosen after seeing both samples.

**Contribution shape:** mostly Latin script, no out-of-scope cue (URL, thesis, dissertation, report, working paper, patent, "retrieved", "accessed", "available at" and similar), and at least one of: volume and page, volume and issue, "In …" with a page range, a page range with "pp.", or a word for proceedings, conference, symposium or workshop.

The prototype's narrower shape missed most chapters and conference papers. The wider one covers 58 of the 59 invented in-scope Development records.

**Near match:** a Candidate that is similar but not identified. The definition decides the trade:

| Near match blocks red when … | Real red, Development (96) | Invented right, Development (83) | Real red, natural (261) | Invented red, natural (100) |
| --- | --- | --- | --- | --- |
| always | 0 | 78 (94.0 %) | 8 (3.1 %) | 73 |
| title at least 90 % similar | 0 | 79 (95.2 %) | 11 (4.2 %) | 82 |
| **at least two of author, year, volume, page also agree** | 0 | 81 (97.6 %) | 13 (5.0 %) | 95 |
| never | 0 | 81 (97.6 %) | 14 (5.4 %) | 96 |

"Invented right" counts Not verifiable as right for the 24 invented books, reports and web pages. Of the 59 in-scope ones, 57 turn red under the marked rule.

This table comes from the prototype. The product code on the same responses **[product]**, where a missing cached answer counts as an outage and therefore never gives red:

| Group | Records | Right | Rest |
| --- | --- | --- | --- |
| Development, real | 96 | 0 red; 83 of 84 articles, books and chapters Correct | 12 web pages grey |
| Development, falsified detail | 34 | 34 Exists, with deviations | – |
| Development, swapped title | 13 | 9 Mixed citation | 2 deviations, 1 Not found, 1 grey |
| Development, invented contributions | 59 | 41 Not found | 17 grey for a missing answer, 1 outside coverage |
| Development, other invented | 24 | 22 grey | 2 invented reports Not found, also right |
| Natural, real | 261 | 170 Correct or with deviations | 13 red (5.0 %), 76 grey, 2 not recognised as a Reference |
| Natural, invented | 100 | 94 Not found | 4 grey, 2 deviations |

The 17 grey ones are the reason why only a live pass can show the detection rate for chapters and conference papers.

Reading it:

- The marked rule is built in (`nearMatchAgreement = 2`). The strictest one ("always") is the only alternative. Section 9 says how the choice is made. A near year counts as agreeing within ±1, and one near Candidate is enough to block.
- The natural sample holds References as printed, including works no Data source has and citations with errors. Not each red one there is a False alarm in the sense of the gate, but users will see them.
- The Development set failed to predict the last miss: 0 of 96 False alarms there, 32 of 449 in the test set. Only the fresh sample can tell.

**All four conditions for Not found:** contribution shape; every responsible Data source answered; no matching work; no near match by the marked rule. Responsible are Crossref and OpenAlex, and also Open Library and Google Books unless the text is clearly a journal article. A chapter can be listed only under its book, so an outage of either catalogue keeps a chapter or conference paper grey.

### 6.2 Web pages

| Option | Consequence |
| --- | --- |
| Leave the web route off | Real and invented web pages are both grey. No False alarm, no detection. |
| Turn on the existing URL check (`core/web.ts`) | Red only for a 404 or 410 page without an archive copy. It needs a parsed title and its own qualification (#140). An invented page on a real domain that answers 200 stays undetected. |

Recommendation: leave it off for launch.

### 6.3 Daily budgets

| Data source | Budget | Need |
| --- | --- | --- |
| OpenAlex | about 1,000 searches per day, product cap 900, new day at 00:00 UTC (`sources/budget.ts`) | At most one search per unresolved Reference, plus rare title queries. Today about 1.6 per Reference. |
| Google Books | about 1,000 requests per day, new day at 09:00 CET. **No daily cap in our code [code].** | At most one search per book- or chapter-shaped Reference that Crossref and Open Library did not resolve |

Rule: an exhausted or unavailable **required** Data source gives Not verifiable, never Not found. `blocksAbsence` already does this **[code]**. Google Books stays required for chapters and conference papers. Once it is used up, invented ones turn grey instead of Not found that day, and some real books turn grey instead of Correct. For journal articles nothing changes.

### 6.4 Duration

Assumptions: Crossref median 6.3 s (#535), two searches at a time (ADR-0029), no DOI in the list. **[assumed model]**

| 100 References | Crossref time |
| --- | --- |
| No DOI, one search each | 100 × 6.3 / 2 ≈ 315 s |
| Half of them with a DOI | about 160 s |
| Today, modelled with slow Crossref | 333 to 411 s (ADR-0007) |

- FA-UEB-42 allows 180 s. A list without DOIs misses it at this speed. The client decision of 24 December (ADR-0007) covers it only while Crossref counts as disturbed.
- FA-UEB-40 asks for a 3 s mean per findable Reference. One full-text search takes about twice that. If 6 s is Crossref's normal speed for this query, the requirement needs a change request.
- Three searches at a time are no way out: about 60 % were refused with 429 in that test.
- What helps: DOI and ISBN lookups skip the search, results appear one by one, and there is only one Crossref search per Reference. A shorter query might be faster. Open test, it needs live calls.

### 6.5 Exact year, volume and pages

- It is needed: without it 13 of 47 falsified Development records were confirmed, with it 1 (#535 reports 46 of 47 caught).
- Cost: all 84 real in-scope Development records stayed confirmed. In the natural sample 23 of 197 moved to deviations (#535); some of those citations really are wrong.
- Effect on Correctness: 122 of 150 on 29 December, 116 needed. If 12 % were lost, about 107 would remain, a miss. If the Development result holds, none are lost, and works found for the first time add to it. The fresh sample must decide this, with enough APA References.
- Needed with it: Crossref's print and online year.

## 7. Consequences outside the matching code

| Area | Change |
| --- | --- |
| ADR-0007 | Query forms, order of Data sources, searches required for absence |
| ADR-0008 | Identity by text, URL rule, Not found without parsed title, author and year |
| ADR-0024 | The 1 + 2 + 2 allocation becomes one query plus a conditional one |
| ADR-0025 | Exact year and fields read from the printed text; new Scoring rules version |
| ADR-0029 | Crossref searches per Reference and the deadline calculation |
| ADR-0011, ADR-0018 | Keep. Journal abbreviations are also used to recognise a printed journal. |
| ADR-0005 | Checked, no change |
| ADR-0006, ADR-0030 | Changed gate definition (section 5.3) |
| Requirements (amended in #536 with the ADRs above) | FA-SUC-01, 02, 03; FA-ABG-02, 04; sections 8.3, 8.4 and 14.4; possibly FA-UEB-40 |
| Privacy text | `apps/website/content/legal/{en,de}/privacy/draft-2026-12-29.1.json` says only details such as title, authors and DOI are sent. That becomes false. A **new version** is needed, since published versions are immutable, and the **Owner's approval**. The new version is `draft-2026-12-30.1`; it was sent to the Owner on 30 December. All four search services receive words of the pasted text, Crossref and Google Books nearly all of it. |
| Other statements | Store listing (`259-store-submission.md`), provider register (`253-provider-register.md`), lawyer packet and Owner approval (`257-*`), `README.md` |
| Website | "How it works" and the launch scope. No text promises a search by field **[assumed from a text search]**. |
| Extension | No contract change. Its store listing contains the data statement above. |

## 8. Launch slice and critical path

### 8.1 Smallest slice

1. Query text and the four query forms, new order, OpenAlex last.
2. Identity by the printed text, print and online year, exact comparison.
3. New Not found rule with contribution shape, conditional title query, gate definition in `targets.ts`.
4. URL rule for identified works.
5. New version strings, tests, replay classification, new fixtures.
6. New privacy text and the matching store and register statements.

### 8.2 Latest possible schedule

| When (CET) | Step | Depends on |
| --- | --- | --- |
| Wed 30 Dec | Owner's go and scope: done. Start the slice. Start the fresh sample **separately**, so that whoever writes the rule does not see it. | – |
| Wed to Thu | Reproduce the prototype counts offline, then finish the slice. Review and CI. | cached responses |
| Thu 31 Dec | From 01:00 record the Development set (267) and the fresh sample; both must fit into the 900 OpenAlex searches of the day, so the sample has at most about 600 records. From 09:00 one exact pass with Google Books, which is asked live. Then choose, confirm, apply the stop rule, freeze, merge, calibrate. Recording needs only the query forms to be final; the rules run on the recorded answers. | sample committed by 00:30 |
| Thu night | Pre-registration on `main`: names the miss of 29 December, the gate change, all hashes | calibration |
| Fri 1 Jan | From 01:00 record the test set without looking at Verdicts. After 09:00 one exact pass, then the three runs if the Google Books budget allows it. | fresh budgets |
| Sat 2 Jan, 09:00 | Last possible start of the measurement. No repeat fits before midday. | fresh Google Books day |
| Sat midday | Go or no-go | result |

After a pass still open: the load run with one 100-Reference Check, release evidence, activation, publication.

### 8.3 What cannot be shortened

- **OpenAlex:** on Thursday 267 Development records plus the fresh sample. On Friday the test set has 779 records, so one collecting pass can need up to 779 of the 900 searches, fewer if many are identified earlier. A second full pass on the same day does not fit.
- **Google Books:** the last measurement used 570 requests for three runs, 190 per run. One exact pass plus three runs is then about 760 of 1,000. A second exact pass would make about 950. More chapters reach Google Books with the text search, so the real number is known only after Thursday's exact pass; if one run then needs more than 240 requests, the exact pass and the three runs do not fit into one day and the third run moves to Saturday 09:00. The current pre-registration rule keeps a measurement day free of any other use, so the new one must allow this explicitly.
- **Crossref:** 779 searches × 6.3 s / 2 ≈ 41 minutes per pass. The delays are replayed, so three runs take at least about 2 hours. With DOI lookups it is less, with slow answers more.
- **One-shot measurement:** a valid miss is final for that configuration. Only an invalid run may be repeated.
- **Pre-registration before recording**, and the two-pass review of new ground truth (ADR-0028).

### 8.4 Is Saturday midday realistic?

Possible, without slack. It needs a correct first build, no invalid run, and a rule that holds on unseen References. The accepted scope makes the invented target reachable; False alarms and Correctness stay open. A passed gate by Saturday midday remains uncertain, and nothing measured so far allows a number.

Chance of passing a target for an assumed true rate (binomial, records treated as independent):

| Target | True rate | Chance |
| --- | --- | --- |
| False alarms, at most 13 of 449 | 1.9 % / 2.5 % / 3.1 % / 4 % | 95 % / 76 % / 47 % / 14 % |
| Invented, at least 143 of 150 | 92 % / 95 % / 96 % / 97 % / 98 % | 8 % / 52 % / 75 % / 92 % / 99 % |

A rule exactly at both limits would pass about one time in four. The fresh sample must therefore show clearly better values than the limits.

### 8.5 Pull requests and the freeze

Checked by file list on 30 December: #532 and #534 change no path covered by the verdict digest. #442 and #453 to #456 change the lockfile, which is covered. They must stay unmerged from the freeze until the measurement is done.

## 9. Proof

1. **Offline reproduction.** Done: section 6.1. The cached sample covers 226 of the 267 Development records; the other 41 are first seen in the recording of 31 December.
2. **Fresh sample.** Drawn independently, by someone who does not know the rule. Built like the test set: correctly cited real References, contributions as well as books, web pages and reports, at least 11 styles including enough APA, invented works by type, falsified details, Mixed citations. Ground truth by ADR-0028. **Not checked:** whether a work in it is also in the Reference test set, because nobody may read that set during development. The pre-registration says so.
3. **Size.** For real References, the one-sided 95 % upper bound stays below 3 % with at most 0 red in 100, 1 in 200, 2 in 250, 3 in 300, 6 in 400 or 8 in 500. At least 300 real and 100 invented are recommended; the order was for at least 200 real, 100 invented, 60 falsified and 12 Mixed citations.
4. **Split, fixed before any result was seen (30 December, 18:00).** Half A chooses between the two near-match rules: the built-in one stays unless it marks more than 2 % of the real References of half A red **and** "always" still gets at least 97 % of the invented ones right. Nothing else is tuned on half A except plain programming errors. Half B confirms the chosen rule once. Afterwards both halves join the Development set as a new version.
5. **Stop rule, fixed at the same time.** On half B: at most 1 real Reference red with up to 150 real ones in it, at most 2 with more; over both halves at most 2 %. At least 97 % of invented records right, no Correct for more than 2 % of invented or falsified records, Correctness at least 80 %. Otherwise no measurement: the Owner sees the numbers and decides. Even 0 red of 150 only shows an upper bound of 2 %.
6. **Tools before the freeze.** The private recording and measuring tools must know the new request forms and must have run once on the Development set before the pre-registration names their hashes.
7. **Pre-registration and one measurement** as in `485-launch-preregistration.md`, with the new configuration and the miss of 29 December named.

## 10. Work plan

### Before launch

| Slice | Product still works because | Risk |
| --- | --- | --- |
| 1. `text-match.ts` with tests, not yet used | nothing calls it | low |
| 2. Print and online year, exact comparison | old search stays | more deviations |
| 3. Query forms, order, identity by text, Not found rule, switched **in one merge** | all parts belong to one configuration | highest: Mixed citation, False alarms |
| 4. Replay and load tooling, new fixtures. The load replay answers its made-up findable References from the first Crossref text query, with delays the run chooses | tools only | wrong request classification makes runs invalid |
| 5. Privacy and scope texts | published together with activation | needs the Owner |
| 6. Fresh sample, calibration, pre-registration, measurement | old configuration stays inactive | one shot |

Every merge before activation is safe for users, because no configuration is active without a passed gate.

### After launch

- Delete the DOI tracer path, `findIntended` and the preview switch.
- Delete the field search (`bibliographic.ts`, the `search` of every adapter except Crossref, `SOURCE_TASTER_TEST_FIELD_SEARCH`) and move the tests that still use it: #538.
- Delete the unused adapter branches for `authors-year` and, if proven, the look-alike rules.
- Web route (#140), reports, theses and patents as judged types.
- Google Books daily cap in `sources/budget.ts`.
- Better type recognition in the parser.
- Shorter Crossref query, if a test shows it is faster.
- Clearer display of the Score for works identified by text.

The first two change covered code. Do them in one release with one new measurement.

## 11. Decisions

**Owner**

1. Approval of the new privacy text, before launch.
2. Only if the fresh sample or the measurement misses: what happens then. A launch after a miss is not covered by today's decision.

Answered on 30 December: go for the implementation, launch scope, reading of the gate (open to objection).

**Already decided here within the delegation, open to objection:** order of Data sources, reuse of `combined`, identity by the printed text, conditional title query, contribution shape and near-match rule, web route off, exact comparison, stop rule.

**Only a new test can answer:** speed of a shorter Crossref query, detection of Mixed citations, false red rate on correctly cited References, Correctness with exact comparison.

## 12. How the numbers in 6.1 were made

Offline on 30 December 2026 from the cached responses of #535 (Development set, 226 records; natural sample, 261 real and 100 invented). Matching and exact comparison: `natval5.mjs` without changes. Contribution shape and near-match variants were added for this analysis after the per-type counts were known. Types in the natural sample were assigned by hand for #535. No Data source was called, and nothing from the private qualification repository was read for it.

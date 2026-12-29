# #485 launch measurement: pre-registration

Pre-registered on 23 December 2026, before any byte of the Reference test set is read for this measurement. It covers the one launch configuration that [#114](https://github.com/jeffnawroth/source-taster/issues/114) may activate. It replaces no earlier result: the diagnostic measurement of 27 November 2026 used another configuration and stays on record.

The rules are those of [ADR-0006](../adr/0006-reference-test-set-quality-gate.md) with its amendments of 13, 19 and 22 December 2026. This document freezes what they are applied to. It contains aggregates only.

**Amended on 29 December 2026** for [#524](https://github.com/jeffnawroth/source-taster/issues/524), before the measurement. Crossref had become too slow for the frozen limits, so [#526](https://github.com/jeffnawroth/source-taster/pull/526) changed how the product searches it: up to 20 seconds per search, at most two searches at once, a shared pause after an answer 429, and 120 seconds per Reference. The configuration was calibrated and rehearsed again on the Development set, and the values below are the new ones. Apart from the diagnostic measurement of 27 November 2026, no Verdict on the Reference test set has been printed or read. Targets, records, thresholds, grid and the rules for attempts are unchanged. The state before is in this file's history at commit `940d3635`.

## Frozen identity

| Part | Value |
| --- | --- |
| Verdict digest | `sha256:4c0897a83365d721f6b25ae13a50d7a2660925865ade348886b90490bc57e445` |
| Measurement harness | The Git objects under [Measurement harness](#measurement-harness) |
| Path | Parser only. AI extraction is off, so there is no AI provider, model or AI spend. |
| Parser | `citation-styles/9` |
| Comparison rules | `comparison-391-4-edited-book-creators`, journal list `76-2`, `entities-4.5.0`, Unicode 17.0, ICU 78.2 |
| Verdict rules | `article-verdict-484-2`, for books also `book-verdict-79-3-isbn-edition`; reported as `calibrated` |
| Search strategy | `article-search-394-4-openalex-crossref-settings-6c8ec7ed09a44bcd/lifecycle-5`; for books `book-search-79-8` with the same settings |
| Data sources | doi.org, Crossref, OpenAlex (replayed); Open Library, Google Books (live) |
| Overall score threshold | 85,000,000 (85 %) |
| Search settings | 3 active References per Check; worker concurrency 5; OpenAlex every 100 ms, 3 concurrent; Crossref every 125 ms, searches every 400 ms, 3 concurrent of which 2 for searches; a Crossref search may take 20 s, every other request to doi.org, Crossref and OpenAlex 3 s; 120 s per Reference |
| Runtime | Node 24.14.0, on the Operator's machine; the deployed image has the same Node, Unicode and ICU versions |
| Configuration file | `build/config-485-launch.json`, SHA-256 `838a1d88002209ecd02fcdf10eb51cb97d1f3fbf31af74f4a42b7a7290d0cfa1` |
| Calibration record | `calibration/v3/7e3560c6790b6007.json`, SHA-256 `4a57af6669a558ce8e928078010d895e7edacfcd3eb465f57dcf34b78c285630` |
| Reference test set | The records of `reference-v1`: 779 records, private commit `adb1b4b0eb17ba9c018a325be6cbe525144912a8`. Only the replay fixtures change, see [Recording](#recording-before-the-measurement). |

The configuration file, the calibration record and the Reference test set are in the private repository `source-taster-qualification`. The calibration grid is `build/grid-485.json`, SHA-256 `18c9772e1a18d0c44d13f2db8aa4590623fbbe006d2ff1e586ee48a8ca014ef8`.

The verdict digest covers the files listed as `verdictPaths` in [`verdict-digest.ts`](../../apps/server/src/quality/verdict-digest.ts), at the state of this commit:

- **Covered:** `apps/server/src/`, `apps/server/prisma/`, `apps/server/prisma.config.ts`, `apps/server/package.json`, `apps/server/tsconfig.json`, `apps/server/tsconfig.build.json`, the ops modules `fence.mjs`, `health.mjs`, `maintenance.mjs` and `route-rights.mjs` in `apps/server/ops/`, `packages/contract-common/`, `packages/contract-internal/`, `packages/contract-service/`, `packages/contract-verification/`, `packages/core/`, `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `tsconfig.base.json`, `.nvmrc`.
- **Excluded by name:** in `apps/server/src/quality/` the modules `activation.ts`, `protocol.ts`, `release.ts`, `evidence.ts`, `source-qualification.ts`, `preview-release.ts`, `code-version.ts`, `verdict-digest.ts` and `qualification-record.ts`; `apps/server/src/load/`; `packages/brand/`, `packages/design-tokens/`, `packages/i18n/`, `apps/website/`.
- **Excluded inside covered directories:** `/test/`, `.md` files, license texts.

### Measurement harness

These files run the measurement but are only partly in the verdict digest:

| File or directory | Git object |
| --- | --- |
| `apps/server/scripts/quality` | `65c2d089e32efafd0568227e61f0af8969d7d7ca` |
| `apps/server/src/quality` | `8ca707dca3dde00a758d4957500dc4b1b11d9384` |
| `apps/server/scripts/quality-gate.ts` | `d3c515f2bd9e716dbbfaf7aa2908947ab4a35d3f` |
| `apps/server/scripts/db-setup.ts` | `f41ff9b901446caa361db00e6c59892574680271` |
| `apps/server/scripts/empty-commerce-catalog.ts` | `f5185b4e583c1a8322691e4aed7646a92917be25` |
| `apps/server/test/support/service.ts` | `96ceaba10ea0e405e268622a9b42452dea0dce76` |
| `apps/server/test/support/processes.ts` | `a3b9e1350bda6a20dd8bbc2cacd649c8b6f64e7e` |
| `apps/server/test/support/orphan-guard.ts` | `dcf681b70abaa694d12f187d3a8d6cd480329f5b` |
| `apps/server/test/support/orphan-guard-preload.ts` | `b930f12e0c8c5c2c6498ddd08edddb7c7330db73` |

### Checks before every run

The recording and the measurement command refuse to start on the Reference test set unless all of this holds:

- The Node version, the verdict digest, the harness and the private files are the ones named here.
- The checkout is clean, its commit is on `main`, and this document in that commit names the verdict digest, the harness objects, the hashes of the private files and the private commit of the records. The Node version is compared with the private record of this pre-registration.
- `records.json` has the bytes of the private commit above. For the measurement, the recorded fixtures are committed as `reference-v2` or later.

They then install the dependencies from the lockfile and build the packages again, so no older build output is measured.

## Data source rights

| Data source | In the measurement | Rights record |
| --- | --- | --- |
| doi.org, Crossref | Replayed, CC0 | ADR-0006, amendment of 13 December 2026 |
| OpenAlex | Replayed, CC0 | [#390](https://github.com/jeffnawroth/source-taster/issues/390) |
| Open Library | Live, nothing stored | ADR-0030, *Routes at launch* |
| Google Books | Live, nothing stored; only while no paid Plan is active | [#483](https://github.com/jeffnawroth/source-taster/issues/483), ADR-0030 |

The rights register in `apps/server/ops/route-rights.mjs` is covered by the verdict digest. Europe PMC, arXiv, original web pages and the Internet Archive are not part of this configuration ([#481](https://github.com/jeffnawroth/source-taster/issues/481), [#140](https://github.com/jeffnawroth/source-taster/issues/140)). Semantic Scholar is deferred.

## Targets

The configuration passes only if **each of three parser runs is valid and meets every target**.

| Target | Share | Needed on the Reference test set |
| --- | --- | --- |
| Correctness (real, correctly cited APA) | ≥ 77 % | 116 of 150 |
| False alarms (real, correctly cited) | ≤ 3 % | at most 13 of 449 |
| Detection (invented and falsified) | ≥ 98 % | 298 of 304 |
| Detection of invented works | ≥ 95 % | 143 of 150 |

The harness decides whether a run is valid. A run is invalid when it has a replay miss, or when a record

- has no result, or ends with a Status instead of a Verdict (a failed or cancelled Reference, or a structuring call that failed), or
- gets Not verifiable while at least one Data source failed.

The harness checks such a Reference once more within the same run; only what remains counts.

A record from which the parser makes no Reference, or several, gets no Verdict either, but it does **not** make the run invalid. It counts against the configuration: as a False alarm if the work is real and correctly cited, as not correct for Correctness, and as not detected if the record is invented or falsified. No record is excluded from a rate.

The report on #114 gives these values for every run, the full Verdict distribution of every class (including the 26 outside-coverage records), the number of invalid records and of replay misses, and the live request and status-code counts of the three runs together. Per-record results stay private.

## Development evidence

Development set v3 has 267 records: 96 real and correctly cited (32 in APA), 82 falsified, 83 invented, 6 outside coverage.

The calibration on 28 December 2026 ran at commit `6fbd9230`, with the verdict digest above:

| Threshold | Valid | Replay misses | Invalid records | Correctness | False alarms | Detection | Invented |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 85 % (selected) | yes | 0 | 0 | 28/32 | 0/96 | 165/165 | 81/83 |
| 80 % | no | 0 | 2 | 28/32 | 0/96 | 165/165 | 79/83 |
| 90 % | no | 16 | 1 | 28/32 | 0/96 | 165/165 | 81/83 |

- **Why 85 %.** It is the only valid point of this calibration, but that is not a result about the threshold. The 80 % point is invalid because two records ended as Not verifiable while a live Data source failed. In the earlier calibrations, where both points were valid, 85 % and 80 % gave the same Verdict on all 267 records. The rule then takes the first declared point, and the grid declares 85 % first. That order was set after an earlier calibration had shown the tie, see the last point. The choice of 85 % is therefore a decision, not a result of the data: it keeps the product default. The two thresholds may differ on the Reference test set; only 85 % is measured.
- **The new limits change no Verdict.** At 85 % this calibration gives the same Verdict and the same named work as the one before the amendment, on all 267 records.
- **Calibration before the amendment.** `calibration/v3/aa471f7aa2045347.json` (SHA-256 `5406ca5f68d42a57317e7139cc02b73e1b94d6a21c634a0a5002c6e170a5b874`) ran on 22 December 2026 at commit `3a90c44c`, with the earlier search limits. It selected 85 % with the same four counts.
- **First calibration, disclosed.** `calibration/v3/60bbe754b75c7988.json` (SHA-256 `a5a21a0f89e91beac173c7878b3a0979cfbcf0dd2e49a24de51c39068ffa9777`) ran before that with the same three points in the order 80 %, 85 %, 90 %, and with 1 active Reference per Check. 80 % and 85 % tied there too, so the rule **selected 80 %**, the first declared. On 22 December 2026 the order was changed to 85 %, 80 %, 90 %, so that a tie keeps the product default. At 85 % that record gives the same Verdict on all 267 records too. It was replaced because 1 active Reference is too slow for the launch. The number of active References and the pacing were then chosen from timing runs and load runs on Development data, not from Verdicts.
- **In-sample.** All of this was developed on the Development set. It is no evidence that the Reference test set will pass.

### Rehearsal

The measurement command ran on 28 December 2026 at commit `8049da48`, with the verdict digest, harness and private files named above. In place of the Reference test set it used a copy of the Development set.

| Run | Valid | Replay misses | Correctness | False alarms | Detection | Invented |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | yes | 0 | 28/32 | 0/96 | 165/165 | 81/83 |
| 2 | yes | 0 | 28/32 | 0/96 | 165/165 | 81/83 |
| 3 | yes | 0 | 28/32 | 0/96 | 165/165 | 81/83 |

- All three runs gave the calibration's Verdict on all 267 records. In runs 1 and 3 one Reference each had to be checked again within the run.
- Google Books answered all of its 234 requests with 200, Open Library 229 of 239.
- The gate refused the release only because the Development set is smaller than the composition floors. No other reason was left.
- Three runs took 22 minutes. The Reference test set has 2.9 times as many records.
- Three rehearsals before the amendment, on 22 and 23 December 2026, were valid too and met every target. One run of the first detected one invented record more (82/83).

### Slow Crossref answers

The recorded Crossref answers of the Development set are all faster than 2.8 seconds. One more pass at 85 % therefore ran on a copy of the Development set in which the 518 recorded Crossref searches were given longer delays: 3.1 to 18.9 seconds, median 10.7 seconds. Nothing else in the copy was changed. It ran on 29 December 2026 at commit `8049da48`, with Open Library and Google Books live.

- The pass was valid, and all 267 records had the same outcome as in the calibration: the same Verdict, the same named work and the same reasons.
- The pass took about 39 minutes.
- It tests slow answers, not refused ones. How the product handles an answer 429 is covered by the tests of [#526](https://github.com/jeffnawroth/source-taster/pull/526).
- A first try with the `diagnose` command does not count. That command replays only, so the live Data sources were missing.

## Changes since the previous pre-registration

The previous one is [#391](114-identity-rules-preregistration.md), at commit `e1422a14`. These merged pull requests touch the covered paths or the measurement harness:

| Area | Pull requests |
| --- | --- |
| Identity, comparison and Verdict rules | [#397](https://github.com/jeffnawroth/source-taster/pull/397) identity counterevidence and edited-book creators; [#498](https://github.com/jeffnawroth/source-taster/pull/498) day-first APA dates, legal texts to Not verifiable; [#500](https://github.com/jeffnawroth/source-taster/pull/500) contradicted-container lookalikes, second same-DOI record; [#502](https://github.com/jeffnawroth/source-taster/pull/502) book identity when a chapter names another book; [#507](https://github.com/jeffnawroth/source-taster/pull/507) undeterminable cited fields against a second DOI record |
| Parser | [#497](https://github.com/jeffnawroth/source-taster/pull/497) parser gaps behind missed invented References; [#503](https://github.com/jeffnawroth/source-taster/pull/503) five more citation patterns; [#506](https://github.com/jeffnawroth/source-taster/pull/506) APA titles, comma journals, web-link imprints |
| Bibliography detection and documents (not exercised by this measurement, which submits single References) | [#400](https://github.com/jeffnawroth/source-taster/pull/400), [#411](https://github.com/jeffnawroth/source-taster/pull/411), and `bibliography-rules/4` in [#487](https://github.com/jeffnawroth/source-taster/pull/487) |
| Limits for slow Crossref answers (#524) | [#526](https://github.com/jeffnawroth/source-taster/pull/526) |
| Search and Data sources | [#487](https://github.com/jeffnawroth/source-taster/pull/487) OpenAlex, book routes, Verdict rules and search changes of #479; [#494](https://github.com/jeffnawroth/source-taster/pull/494) live-only Data sources; [#496](https://github.com/jeffnawroth/source-taster/pull/496) Crossref first for DOI metadata; [#508](https://github.com/jeffnawroth/source-taster/pull/508) Candidate budget naming; [#519](https://github.com/jeffnawroth/source-taster/pull/519) no placeholder delay, Crossref contact |
| Harness only | [#505](https://github.com/jeffnawroth/source-taster/pull/505) submits the parsed passage and its author truncation, as the product does; [#512](https://github.com/jeffnawroth/source-taster/pull/512) OpenAlex cap on replayed answers; [#408](https://github.com/jeffnawroth/source-taster/pull/408), [#419](https://github.com/jeffnawroth/source-taster/pull/419) release profile of the public preview, not used here |
| Gate, runtime and dependencies, inside the covered paths | [#414](https://github.com/jeffnawroth/source-taster/pull/414), [#451](https://github.com/jeffnawroth/source-taster/pull/451), [#495](https://github.com/jeffnawroth/source-taster/pull/495), [#510](https://github.com/jeffnawroth/source-taster/pull/510), [#511](https://github.com/jeffnawroth/source-taster/pull/511), [#516](https://github.com/jeffnawroth/source-taster/pull/516), [#517](https://github.com/jeffnawroth/source-taster/pull/517), [#518](https://github.com/jeffnawroth/source-taster/pull/518), [#520](https://github.com/jeffnawroth/source-taster/pull/520), [#523](https://github.com/jeffnawroth/source-taster/pull/523), which added this document |
| Inside the covered paths without a change to Verdicts (preview texts, Plans, profile, dependencies) | [#424](https://github.com/jeffnawroth/source-taster/pull/424), [#430](https://github.com/jeffnawroth/source-taster/pull/430), [#432](https://github.com/jeffnawroth/source-taster/pull/432), [#443](https://github.com/jeffnawroth/source-taster/pull/443), [#472](https://github.com/jeffnawroth/source-taster/pull/472) |

The Reference test set was measured once before, on 27 November 2026, with the configuration `diagnostic-cc0-parser-only`. Its aggregates are public on #114 and were known during this work. The rules above were developed on the Development set; no rule, threshold or setting was fitted to records of the Reference test set.

## Recording before the measurement

The fixtures of `reference-v1` hold only doi.org and Crossref answers to an older search strategy. They must first be brought up to this configuration. This starts only after this document is merged.

- **Tools.** In `tools/` of the private repository. `record-485.mjs` records, `merge-485.mjs` adds the recorded answers to the set, `measure-485.mjs` runs the measurement.

  | File | SHA-256 |
  | --- | --- |
  | `record-485.mjs` | `d958bded8bbd6c5a701626de17503fa366cac33216a172f6e866c0af1549b63c` |
  | `hybrid-hooks-485.mjs` | `f24ae3a20b8a5ac2897721db89cf8a0e7cf30f37bc9825d0077ec2ab90b123bc` |
  | `hybrid-replay-485.mjs` | `5fb8d820d9bbc7f2df8a77299897df4623e7abbecd195cb31dddff6dc873345d` |
  | `merge-485.mjs` | `04eb6d617eadb353d11e0084a3fb2e4c2025fa02ba7541bcbb153f8153d6a449` |
  | `frozen-485.mjs` | `402fe6f8478ab8d62c0721535eeb348581a1826fcde9dead0421bfe5207deb21` |
  | `measure-485.mjs` | `8292ee6c545508d014db0723a0540d417fd8cfb23d7b50271db670141b9200ac` |

- **What it does.** It runs the product over the records and stores each missing answer from doi.org, Crossref and OpenAlex once. It works in two steps:
  1. *Collecting passes* run without Open Library and Google Books and with one active Reference per Check. They repeat until a pass stores nothing, has no replay miss and leaves no request open.
  2. *Exact passes* run the frozen configuration, with Open Library and Google Books live.
- **What is stored.** Only an answer the product accepts: status 2xx or 404. A slow answer is asked again. The first faster one is kept; after six answers the fastest is kept if it is below the limit. Anything slower is never stored, because the product stops waiting; the request stays open and is asked again.

  | Request | Product waits | Asked again from | Never stored from |
  | --- | --- | --- | --- |
  | Crossref search | 20,000 ms | 15,000 ms | 19,000 ms |
  | Everything else, Crossref DOI lookups included | 3,000 ms | 2,500 ms | 2,900 ms |

  This is the slow-sample rule of the first recording, made stricter. It does not look at the class of a record. Its effect is that the replay shows the CC0 Data sources without their slowest answers, see [Known limits](#known-limits-of-this-evidence).
- **No contact address.** The recorder identifies itself to Crossref with a generic name and without a contact address, so it uses Crossref's slower public pool.
- **When it is done.** After an exact pass that stores nothing and has no replay miss, no open request, no invalid record and no answer 429 from a live Data source.
- **Verdict-blind.** The tool deletes the result of every pass when the pass ends. A killed pass can leave its working directory and its test database behind. The directory is deleted unread at the next start; the database is never opened and is removed by hand. The tool reports only the number of requests, status codes, stored answers, misses, open requests and invalid records. No Verdict, target value or record identity is printed, read by a person or agent, or kept.
- **Begun before the amendment.** One session ran on 23 December 2026 with the earlier versions of the tools and the earlier configuration. Its stored answers are kept: they are answers to the same requests, and each met the stricter earlier limit. It counts as one of the sessions below. It did not reach an exact pass.
- **More than one session.** The free OpenAlex allowance of one day does not cover all searches. The tool then ends the session and continues from the stored answers on another day.
- **If it does not finish.** Every start of the recorder is a session, whichever step it reaches, and is listed in the private repository. If sessions on eight different days do not reach the end, the measurement does not start. The number of open requests and invalid records, by Data source and status code, goes to #485, and the cause is searched on Development data. If that changes the product, a new pre-registration is needed.
- **Live Data sources.** The exact passes query Open Library and Google Books too, because the product needs their answers to continue as in the measurement. Nothing of theirs is stored.
- **Result.** Only fixtures are added, as `reference-v2`. `records.json` keeps its bytes, so records, classes and expected outcomes are those of `reference-v1`. Existing fixture entries keep their bytes too, except answers with another status or of 2,900 ms and slower: where the recording holds a new answer, it replaces the old one, and the merge reports how many. For Crossref searches this is stricter than the limit above, because the recording began under the earlier limit of 3 seconds. The merge accepts only a recording that has reached its end. The new fixture state is committed in the private repository before the first attempt.
- **Tested on Development data.** On 28 December 2026 the versions named above ran on a copy of the Development set whose answers did not cover all requests.
  - The first collecting pass stored the 69 missing answers. The second had nothing left to store.
  - The exact pass confirmed the end: nothing stored, no replay miss, no open request, no invalid record, no answer 429. Open Library and Google Books each answered all of their 76 requests with 200.
  - The earlier versions passed the same test on 22 and 23 December 2026.

## Attempts, aborts and what follows

- **Start.** The measurement waited for the Owner's decision on the load targets. It was made on 24 December 2026 ([#278](https://github.com/jeffnawroth/source-taster/issues/278), [ADR-0007](../adr/0007-search-strategy-latency.md#2026-12-24-client-decision-on-the-performance-targets)) and changes no search setting. The measurement starts after the recording has reached its end.
- **One command.** `node tools/measure-485.mjs <clean checkout of main> --set reference-test-set` in the private repository. It runs `pnpm quality:gate measure` with the frozen configuration and three parser runs. It sets the Google Books key and the Operator's contact address for Open Library and Google Books, removes every other `SOURCE_TASTER_` and `DATABASE_` variable, and notes start and end of every run in the private repository. From the second start on it demands a reason, which it notes too. The measurement is not started in any other way.
- **What decides.** An attempt without an invalid run is final, whether it passes or misses.
- **If covered code or the harness changes on `main` before the measurement,** this document is amended first, in a merged pull request: with the new values, the reason, and, for covered code, a new calibration run on the Development set. Until then the command refuses to start.
- **A target miss is final.** If any valid run misses a target, this configuration is not released, whatever the other runs show.
- **Repeat only when invalid.** A new attempt is allowed only when every earlier attempt has an invalid run and no valid run missed a target. There are at most three attempts. The harness counts only attempts with a log, so an attempt without one (*Stopped on purpose*, below) is added by hand from the private log of runs.
- **Attempts count across fixture states.** If replay misses made an attempt invalid, the missing CC0 answers may be recorded with the same verdict-blind tool, as `reference-v3` and then `reference-v4`, each from a new recording file. The harness then sees a new fixture state and would start a new count. This document does not: the limit of three and the finality of a miss apply to all attempts of this configuration together.
- **An invalid attempt** has a log with Verdicts. Only its aggregates are read: the target results, the number of invalid records and replay misses, and the failed Data sources. The Verdicts in it are not read before the last attempt is over.
- **An ending without a log.** The harness writes its log only at the end and prints nothing per record, so such an ending shows no Verdict. What it left behind (test database, process output) is not inspected, except the error message of the harness itself. The reason is noted in the private repository. Then:
  - *Refused before the start* (a check failed, the lock was taken): nothing was measured. The cause is removed and the command started again.
  - *Outside reason* (crash of the machine, power, network, sleep): not an attempt. The identical command is started again.
  - *Inside reason* (an error of the harness or the product): not an attempt. The cause is found first, on Development data only. If covered code or the harness must change, this document is amended first.
  - *Stopped on purpose* by a person or agent: counts as an invalid attempt.
  - After a second ending without a log, whatever its reason, the cause is found first, on Development data only.
- **Three invalid attempts.** The Quality gate is then not passed and nothing is activated. The aggregates and the causes go to #114. Another measurement needs a new pre-registration that names these attempts and what changed.
- **On a miss.** Nothing is activated. The aggregates and the options go to #114. The Reference test set is not used for tuning.
- **On a pass.** The configuration still needs the load evidence, the source receipts and the Operator's activation under #114.

## If the code changes after the measurement

After a passed measurement, if the verdict digest changes before launch, the gate runs again on the new digest, with the same configuration, records and fixtures. The result known by then must not inform any change to Scoring rules, thresholds or the Search strategy.

This includes changes that only touch the lockfile, such as a dependency update that fixes a security advisory. Until launch, other dependency updates wait.

After a final miss, a changed digest alone allows no further measurement. That needs a change developed on the Development set, a new calibration, and a new pre-registration that names this miss.

## Known limits of this evidence

- **OpenAlex allowance.** The product stops at 900 OpenAlex searches a day by default, about 560 References for all users together at the observed 1.6 searches per Reference. Beyond that a Reference can end as Not verifiable. The measurement does not show this: replayed OpenAlex answers do not count against the cap (ADR-0006, amendment of 19 December 2026, (e)). It is an operating capacity, not a measured quality.
- **Google Books allowance.** Google Books is live and has a daily allowance that resets at midnight Pacific time. The observed allowance is about 1,000 calls a day, and the measurement needs an estimated 660 to 700 for three runs. Every start of the measurement, also a restart or a new attempt, therefore gets a Pacific day on which nothing else has used the allowance, neither an exact pass of the recording nor an earlier start that reached the Data sources. The tools do not check this; the log of runs and sessions shows it. An exhausted allowance usually makes a run invalid. If the run is valid all the same, its result counts.
- **Slow answers of CC0 Data sources.** Since 22 December 2026 many Crossref searches have taken longer than 3 seconds, with and without a contact address, and Crossref has refused parallel searches with 429 (measurements on [#524](https://github.com/jeffnawroth/source-taster/issues/524)). The product now waits up to 20 seconds for a search and repeats a refused one. The recording stores no refusal and asks again when an answer is too slow. The measurement therefore does not show how often a slow or refusing Data source makes a live Reference Not verifiable, nor how long a live Check takes. The product reports a failed Data source as such.
- **Live answers change.** Open Library and Google Books can answer differently between runs. All three runs must pass.
- **Load.** Speed and behaviour with many concurrent Checks are not measured here. They have their own evidence under [ADR-0007](../adr/0007-search-strategy-latency.md) and [#117](https://github.com/jeffnawroth/source-taster/issues/117).

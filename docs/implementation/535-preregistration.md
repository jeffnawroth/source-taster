# #535 launch measurement: pre-registration

Pre-registered on 31 December 2026, before any byte of the Reference test set is read for this measurement. It covers the one launch configuration that [#114](https://github.com/jeffnawroth/source-taster/issues/114) may activate. It contains aggregates only.

The rules are those of [ADR-0006](../adr/0006-reference-test-set-quality-gate.md), including its [amendment of 30 December 2026](../adr/0006-reference-test-set-quality-gate.md#amendment-30-december-2026-not-verifiable-for-invented-works-outside-not-found). The procedure is that of the [previous pre-registration](485-launch-preregistration.md) ("#485 document") wherever this document says so.

## The miss before this one

The previous launch configuration was measured on 29 December 2026. The run was valid and **missed**. That result is final, and its configuration cannot be released.

| Target | Needed | Result of 29 December 2026 |
| --- | --- | --- |
| Correctness | 116 of 150 | 122 of 150, met |
| False alarms | at most 13 of 449 | **32 of 449, missed** |
| Detection | 298 of 304 | 300 of 304, met |
| Detection of invented works | 143 of 150 | **138 of 150, missed** |

Three things follow from it. All were decided after the numbers above were known:

1. **The search and the comparison were rebuilt** ([#536](https://github.com/jeffnawroth/source-taster/pull/536)): the printed text is searched and compared, no longer the parsed fields.
2. **The product promises less.** Not found is given only for journal articles, chapters and conference papers. Books, web pages, reports, theses and patents without a match are Not verifiable ([Owner decision](https://github.com/jeffnawroth/source-taster/issues/535#issuecomment-8212278487)).
3. **The expected outcome changed with it, and this makes the missed target easier.** For invented books, reports, web pages, theses and patents, Not verifiable now counts as right. The type label of the test set decides, never the product's own reading. Targets, limits, records and denominators are unchanged.

The report gives _Detection of invented works_ under **both** definitions for every run, and the number of records the change affects. That number is not named here, because the test set stays unread until this document is merged.

What was seen of the test set and influenced this work:

- **Aggregates of the miss.** The four targets of every run, validity, and the count of each Verdict per class, as [published on #114](https://github.com/jeffnawroth/source-taster/issues/114#issuecomment-8180293526). They gave the direction: the rebuild, the smaller promise and the changed expected outcome. No single record and no count by type or style was read.
- **Composition by type.** The documented number of real References per type, from the description of the set, was read on 30 December 2026 while the smaller promise was being weighed.

The rules themselves were developed on the Development set, on natural samples of #535 and on made-up References. No rule, threshold or setting was fitted to records of the Reference test set. This is what the agents that did the work state; it was not checked independently.

## Frozen identity

| Part | Value |
| --- | --- |
| Verdict digest | `sha256:bb3dbfc1ebee7b9c46c6ed7747a54afd60673d30304bb8e73c0724c7595f794d` |
| Measurement harness | The Git objects under [Measurement harness](#measurement-harness) |
| Path | Parser only. AI extraction is off, so there is no AI provider, model or AI spend. |
| Parser | `citation-styles/11` |
| Comparison and identity rules | `text-match-535-9`, field comparison `comparison-391-4-edited-book-creators`, journal list `76-2`, `entities-4.5.0`, Unicode 17.0, ICU 78.2 |
| Verdict rules | `text-verdict-535-5` |
| Search strategy | `text-search-535-5` with the settings below |
| Data sources | doi.org, Crossref, OpenAlex (replayed); Open Library, Google Books (live) |
| Overall score threshold | 85,000,000 (85 %). It no longer decides a Verdict, see [Development evidence](#development-evidence). |
| Search settings | 3 active References per Check; worker concurrency 5; OpenAlex every 100 ms, 3 concurrent; Crossref every 125 ms, searches every 400 ms, 3 concurrent of which 2 for searches; a Crossref search may take 20 s, every other request to doi.org, Crossref and OpenAlex 3 s; 120 s per Reference |
| Runtime | Node 24.14.0, on the Operator's machine; the deployed image has the same Node, Unicode and ICU versions |
| Configuration file | `build/config-535-launch.json`, SHA-256 `71818f9268ac8e2278a3abf3a36196c5f1fc625e506629617dd5959ca9b72cf4` |
| Calibration record | `calibration/v4/120fae0389658e22.json`, SHA-256 `79971c8a676b67cd28c1bd520a0b56e583b227c0f8968fe99c1fcfe4a3b39ac9`; grid `build/grid-535.json`, SHA-256 `15316ac6579309630b1add65020115753e8329f6e6bed9f4b1fc3500b775ad2e` |
| Reference test set | The records of `reference-v1`: 779 records, private commit `adb1b4b0eb17ba9c018a325be6cbe525144912a8`. Only the replay fixtures change, see [Recording](#recording). |

The verdict digest covers the files listed as `verdictPaths` in [`verdict-digest.ts`](../../apps/server/src/quality/verdict-digest.ts), at the state of this commit.

### Measurement harness

| File or directory | Git object |
| --- | --- |
| `apps/server/scripts/quality` | `937a63ad5e1ef4409daf59a36aa985037e8aad66` |
| `apps/server/src/quality` | `99627617781f99210280398c1dbf29faf4061a83` |
| `apps/server/scripts/quality-gate.ts` | `d3c515f2bd9e716dbbfaf7aa2908947ab4a35d3f` |
| `apps/server/scripts/db-setup.ts` | `f41ff9b901446caa361db00e6c59892574680271` |
| `apps/server/scripts/empty-commerce-catalog.ts` | `f5185b4e583c1a8322691e4aed7646a92917be25` |
| `apps/server/test/support/service.ts` | `96ceaba10ea0e405e268622a9b42452dea0dce76` |
| `apps/server/test/support/processes.ts` | `a3b9e1350bda6a20dd8bbc2cacd649c8b6f64e7e` |
| `apps/server/test/support/orphan-guard.ts` | `dcf681b70abaa694d12f187d3a8d6cd480329f5b` |
| `apps/server/test/support/orphan-guard-preload.ts` | `b930f12e0c8c5c2c6498ddd08edddb7c7330db73` |

### Private tools

In `tools/` of the private repository `source-taster-qualification`. They are the tools of #485 with the names of this measurement and the request forms of the new search.

| File | SHA-256 |
| --- | --- |
| `record-535.mjs` | `4fa660939c5e4f5384f15fdb1e10c41923a292698edd3633f1f2ac9355285a6e` |
| `hybrid-hooks-535.mjs` | `0321fbd1c0325620f935c0cf0bb1020e25ae68c16d0d201033b4f391fb316585` |
| `hybrid-replay-535.mjs` | `4178f93e51d59e40801add2667d12c5358a4994e269241a1e4162e6ade062054` |
| `merge-535.mjs` | `1c9ed809335510f5e5e8d9deca3119798575bc3cd9d2fe528fa03779289b2426` |
| `frozen-535.mjs` | `8914b08b4423f4e62aa9edb356f9c9bab760d06549b090d34201c3bc403c85f5` |
| `measure-535.mjs` | `564873805c1b89e3189de82857c5d28ecb4ae8f135f72176f113b1904e7b7027` |

The checks before every run and the Data source rights are those of the #485 document. The measurement refuses fixtures older than `reference-v3`.

## Targets

The configuration passes only if **each of three parser runs is valid and meets every target**.

| Target | Share | Needed on the Reference test set |
| --- | --- | --- |
| Correctness (real, correctly cited APA) | ≥ 77 % | 116 of 150 |
| False alarms (real, correctly cited) | ≤ 3 % | at most 13 of 449 |
| Detection (invented and falsified) | ≥ 98 % | 298 of 304 |
| Detection of invented works | ≥ 95 % | 143 of 150, by the definition of 30 December 2026 |

What makes a run invalid is unchanged: a replay miss, a record without a Verdict after an error, or Not verifiable while a Data source failed. An outage is therefore never a hit, also not for the types whose expected outcome changed. A record whose Data source answered with something unreadable keeps the run valid; the report counts such records.

The report on #114 gives the values the #485 document lists, and in addition the red and grey invented works of every type.

## Development evidence

### Development set

The Development set has 267 records (`development-v3`; `development-v4` adds only the answers to the new search): 96 real and correctly cited (32 in APA), 82 falsified, 83 invented, 6 outside coverage.

The calibration on 31 December 2026 ran at commit `251d7144`, with the verdict digest above:

| Threshold | Valid | Replay misses | Invalid records | Correctness | False alarms | Detection | Invented |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 85 % (selected) | yes | 0 | 0 | 28/32 | 0/96 | 165/165 | 80/83 |

Of the 83 invented works, 56 got a red Verdict and 27 Not verifiable. Of those 27, 24 are reports, web pages and books, for which Not verifiable now counts as right. The other three are talks without proceedings.

- **One threshold.** The grid has one point, 85 %. The new rules establish identity from the text, not from the Score. Offline, 80 %, 85 % and 90 % gave the same Verdict and reason on 587 of 587 References (226 of the Development set, 361 of the natural samples).
- **In-sample.** The rules were developed on this set. It is no evidence that the Reference test set will pass.

### First fresh sample

560 References in two halves were drawn and frozen on 30 December 2026, before any of them was checked with the product. The agent that made the sample did not know the rules. Split, use and stop rule were [fixed the same day](535-rebuild-analysis.md#9-proof), before any result.

| | Half A | Half B |
| --- | --- | --- |
| Real, correctly cited | 160 | 160 |
| Invented | 60 | 60 |
| Falsified in one detail | 50 | 50 |
| Mixed citation | 10 | 10 |

**What was changed after half A was first seen**, at commit `4cd40a8c`:

- **Four programming errors, found on half A.** Leading zeros in printed numbers (`045` against `45`); hyphenated initials (`M.-G.`); German articles missing from the list of function words; "editors" and "Herausgeber" read as a name. The plan allows such fixes and nothing else on half A.
- **One rule, prompted by the Development set and not by half A.** The calibration needs every target on the Development set, and 77 of 83 invented works missed it. Three of the six grey ones were chapters in the forms of IEEE, Oxford and MLA, which print a small "in" after the quoted title, or "edited by" and no "in". They now count as chapters, as the same chapter in APA already did. The pattern was made on the Development set and the natural samples alone. The three others are talks without proceedings and stay Not verifiable.

Half A was then run again. It is therefore no fully independent evidence. Half B was not evaluated until all of this was fixed.

**Results**, each from an exact pass at its fixed point without an invalid record:

| | Half A, first look (`4cd40a8c`) | Half A, after the fixes (`797876a3`) | Half B, evaluated once (`797876a3`) | Stop rule |
| --- | --- | --- | --- | --- |
| Correctness (real, APA) | 42/53 (79.2 %) | 46/53 (86.8 %) | **43/57 (75.4 %)** | at least 80 %: **missed** |
| Real References marked Not found | 1/160 | 1/160 | 0/160 | at most 2: met |
| Invented works right | 59/60 (98.3 %) | 59/60 (98.3 %) | **58/60 (96.7 %)** | at least 97 %: **missed** |
| Correct for invented or falsified | 1/120 | 1/120 | 1/120 | at most 2 %: met |
| Detection (invented and falsified) | 119/120 | 119/120 | 119/120 | no limit set |

- **Near-match rule.** The built-in one stays: it marks 0.6 % of the real References of half A as Not found, below the limit of 2 %.
- **Half B misses the stop rule** in two of its conditions. By that rule this state is not measured. The Owner saw the numbers on 31 December 2026 and chose to [repair and test again](#second-fix-round-and-second-fresh-sample).
- **The halves are not pooled.** Half A was repaired after it was seen, so its second result flatters the product. The two first looks together give 85 of 110 (77.3 %) for Correctness, about the gate's target of 77 %.

What this sample does not show:

- **Overlap not checked.** Whether a work in it is also in the Reference test set is unknown, because nobody may read that set during development.
- **One family of models.** The invented References were written by three Claude models. The planned Codex models were not available. The reviewers of the sample were Claude models as well.
- **Non-existence is a strong indication, no proof.** It rests mainly on Crossref and one web search tool. DataCite was asked for 60 of the 120 invented References.
- **Some labels are weakly confirmed.** For 61 real, 10 falsified and 5 mixed References no second index confirmed the work.
- **Easier than pasted References.** It has no typing errors, broken lines or damage from a PDF. Changed years differ by at least two. Apart from web pages, no work has a corporate author only.
- **Not repeatable.** The draws cannot be repeated from a seed.
- **The Development set grows by it.** Both halves join the Development set afterwards. They cannot serve as fresh evidence again.

### Second fix round and second fresh sample

The Owner decided on 31 December 2026, after the miss of half B: only the plain errors found there are fixed, then one single check on a new sample under the same conditions. If it fails too, there is no measurement without a further decision of the Owner.

**What was changed**, at commit `cd9af023`. Every cause was read off the 36 correct References of half B that were reported with a deviation, so half B is no fresh evidence any more:

- OpenAlex named a repository, such as PubMed or a university server, as the place of the work. It was taken for the journal.
- OpenAlex delivered some names as "Family, Given" or with a degree at the end. They were split at the wrong place.
- The record's journal name starts with its acronym ("ABC – Journal of Lamps"), which references leave out.
- The number of a paper or chapter stood in front of the record's title.
- The record names the series of a book, which references leave out; or the year stood where a volume could.
- The parser joined the journal to a title that ends in a question mark. This cause was seen in both halves.

A separate agent reviewed the changes before the second sample was used. It named eight inputs or groups of inputs that the first version judged wrongly, and the rules were narrowed for them.

Left as they are: translated titles, names in another script, author lists in a form the parser cuts wrongly, and details in which the Data source really differs.

The fixes were tried on the stored answers of both halves, without Google Books. Correctness for real References in APA style was 47 of 53 for half A and 49 of 57 for half B. No further real Reference was marked Not found. These numbers only show that the fixes work. They are no evidence of quality.

**The second sample** has 280 References: 160 real and correctly cited (78 in APA), 60 invented, 50 falsified in one detail, 10 Mixed citations. A separate agent drew and froze it on 31 December 2026. No work of it is in the Development set or in the first sample. The agent that changed the rules did not see its records before the rules were fixed at the commit above. It was evaluated once:

| | Second sample, evaluated once (`cd9af023`) | Stop rule, unchanged |
| --- | --- | --- |
| Correctness (real, APA) | 66/78 (84.6 %) | at least 80 % (63 of 78): met |
| Real References marked Not found | 1/160 | at most 2 of 160: met |
| Invented works right | **57/60 (95.0 %)** | at least 97 % (59 of 60): **missed** |
| Correct for invented or falsified | 0/120 | at most 2 % (2 of 120): met |
| Detection (invented and falsified) | 120/120 | no limit set |

Its limits are those of the first sample, and also these:

- **The maker knew that half B had missed.** The drawing agent saw commit titles that said so. It did not know the rules or the causes.
- **Models.** Claude models wrote the invented References and reviewed the sample.
- **Weakly confirmed labels.** For 36 real References no second index confirmed the work.
- **Composition.** APA is over-represented on purpose. Works of the 2000s are rarer and works by a single author more common than in the first sample.
- **Second attempt.** A sample drawn after a miss passes by luck more easily than a first one. The first looks at all three samples together are the fairest estimate: 151 of 188 (80.3 %) for Correctness and 174 of 180 (96.7 %) for invented works. The rules changed between the three looks.

### Decision after the second sample

The stop rule was missed twice: by half B in two conditions, and by the second sample in one. The rule itself stays as it was written. The Owner saw the numbers of the second sample on 31 December 2026 and lifted the rule for this measurement. The choice was: correct one rule, then measure without another sample.

**The one correction**, at commit `251d7144`: a record that agrees only in year, volume and first page, under another title and with none of its authors in the text, no longer keeps a Reference open. It is a different work at the cited place. Such a Reference was Not verifiable and can now be Not found.

- **Narrowed after review.** A separate agent reviewed the first version, `e509288a`, before the calibration. That version also fired when the Reference prints no title, as is usual in physics, and could mark a real article as Not found. The rule now needs a title of at least three words that the parser finds in the text, and one of at least four words in Latin script in the record. In some styles, such as DIN ISO 690 and Nature, the parser often finds no title; these References stay Not verifiable.
- **Found after the second sample was seen.** Two of its three misses had this cause, and so had the two of half B.
- **Offline effect.** Across both halves and the second sample it changes three References, all invented. A fourth one, which the first version also changed, stays Not verifiable, because the title of its record is too short. In the last exact pass of each of the four sets, no real Reference had the outcome that the rule changes.
- **What it can harm.** It only turns grey results red, so it can raise False alarms. It cannot lower Correctness or Detection.
- **Not tested on fresh data.** The version that is measured has never been checked on References that nobody had seen. The result of the second sample stays 57 of 60; a corrected number would be no evidence.

The third miss, an invented book that was taken for a real work, has another cause and is left as it is.

### Rehearsal

The measurement command ran on 31 December 2026, from 20:07 to 20:27 CET, at commit `251d7144`, with the verdict digest, harness and private files named above. In place of the Reference test set it used a copy of the Development set.

| Run | Valid | Replay misses | Invalid records | Correctness | False alarms | Detection | Invented |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | **no** | 0 | 1 | 28/32 | 0/96 | 165/165 | 80/83 |
| 2 | yes | 0 | 0 | 28/32 | 0/96 | 165/165 | 80/83 |
| 3 | yes | 0 | 0 | 28/32 | 0/96 | 165/165 | 80/83 |

- **One run was invalid.** Open Library answered only 204 of 224 requests in time. In run 1 three References had to be checked again within the run, and one of them failed a second time. In run 3 four had to be checked again, and all four then succeeded. The [start condition](#when-the-measurement-may-start) below follows from this.
- All three runs gave the calibration's Verdict on all 267 records.
- Google Books answered all of its 212 requests with 200.
- The gate refused the release because of the invalid run and because the Development set is smaller than the composition floors. There was no other reason.
- The rehearsal was not repeated. It would have used up the Google Books allowance that the recording needs.

### When the measurement may start

Open Library is less reliable at some hours. The counts are requests answered with 200 in time:

| When (CET) | What ran | Answered |
| --- | --- | --- |
| 29 December, morning | Measurement of #485 | 570 of 570 |
| 30 December evening to 31 December 04:41 | Exact passes on samples | 605 of 733 |
| 31 December, 05:11 to 06:22 | Exact passes on samples | 275 of 292 |
| 31 December, 12:01 to 13:15 | Exact passes on samples | 138 of 138 |
| 31 December, 18:52 to 20:07 | Calibration | 68 of 71 |
| 31 December, 20:07 to 20:27 | Rehearsal | 204 of 224 |

An outage makes a run invalid and costs one of three attempts. So the measurement starts only under these conditions, fixed before the recording begins:

- **Time.** On 1 January 2027 between 09:00 and 18:00 CET, or on 2 January between 09:00 and 11:00 CET. Three runs take about an hour.
- **Probe.** Right before the start, `probe-openlibrary-535.mjs` (SHA-256 `2742c314d587dbb74fa58c29d83360bb9b7af91578ccdf7346aa5015b1615cc4`) sends 20 Open Library searches for well-known books that come from no sample and no test set. All 20 must be answered with 200 within the product's limit of 3 seconds. Otherwise the probe is repeated after at least 15 minutes.
- **If no probe passes.** Then there is no measurement on that day. After the window of 2 January the Owner is told that the configuration was not measured.
- **What it cannot do.** The probe sees no record and no Verdict. It decides only when an attempt starts. Once started, an attempt runs to its end and counts by the rules below.
- **Record.** Every probe is noted in the private repository with its time and counts.


## Changes since the previous pre-registration

The previous one is the #485 document. The measurement of 29 December ran at commit `dffff31f`. Merged since then and inside the covered paths or the harness:

- [#536](https://github.com/jeffnawroth/source-taster/pull/536): the rebuild. Search, comparison, identity, Verdict rules, the gate's expected outcome, and one update of a development dependency in the lockfile (`minimatch`, security advisory).
- Nothing else. The two other merged pull requests, #531 and #533, change no covered path.

## Recording

The fixtures of `reference-v2` answer the earlier search. The recording adds the answers to the new one, as `reference-v3`. It starts only after this document is merged. Steps, limits for stored answers, the deletion of every pass result unread, sessions, and what happens if it does not finish are those of the section _Recording before the measurement_ in the #485 document, with these differences:

- **Contact address.** The recorder names the support address of the product to Crossref, as the product does.
- **Sessions.** The new search needs about 0.6 OpenAlex searches per Reference, about 450 for the whole set, so one day's allowance is enough. An unreliable Open Library can still make a second session necessary, because an exact pass with an invalid record is not the end.
- **Exact pass on the day of the measurement.** The #485 document gives the measurement a day of its own for the Google Books allowance. Here one exact pass may use the same day, if none has reached the end before 09:00 CET. It needs about 210 calls, and the measurement about 620.
- **Tested on Development data.** The recorder brought the Development set from `development-v3` to `development-v4`. The first pass stored 233 new answers: 143 from Crossref, 89 from OpenAlex and 1 from doi.org. The second pass stored none. The exact passes after it had no replay miss and stored nothing. Both fresh samples were recorded with it as well.

## Attempts, aborts and what follows

The section of the same name in the #485 document applies in full, with `measure-535.mjs`, and with `reference-v3`, `reference-v4` and `reference-v5` in place of `reference-v2` to `reference-v4`. In particular:

- An attempt without an invalid run is final, whether it passes or misses.
- A target miss in any valid run is final. Nothing is activated, and the numbers go to the Owner.
- A new attempt is allowed only when every earlier attempt has an invalid run and no valid run missed a target. There are at most three.
- If covered code or the harness changes before the measurement, this document is amended first.

If the code changes after the measurement, the rules of the #485 document apply.

## Known limits of this evidence

- **Second look at the same set.** The Reference test set has now been measured three times: on 27 November 2026 for a diagnosis, on 29 December 2026, and with this one. Only aggregates influenced the work, but they did influence it: the known miss led to the rebuild and to the changed expected outcome.
- **Google Books allowance.** About 1,000 calls a day, new at 09:00 CET. The measurement needs an estimated 620 for three runs. The exact passes of the recording should end before 09:00 on the day of the measurement, so they use the allowance of the day before. At most one may run later, see [Recording](#recording). If that one does not reach the end either, the measurement waits for the next day. A second attempt does not fit into the same day.
- **Open Library at a good hour.** The start condition avoids the hours in which Open Library often fails. The measurement therefore does not show how often a user gets Not verifiable for a book because Open Library did not answer. The product names the failed Data source in such a result.
- **OpenAlex allowance, slow answers of CC0 Data sources, live answers, load.** As in the #485 document. The slow answers matter more now, because nearly every Reference without an identifier needs one long Crossref search.

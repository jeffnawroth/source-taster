# Gate every verdict-changing release and Operator change on a frozen, private Reference test set

The client accepted this decision on 24 October 2026 in [Reference test set and release quality gate](https://github.com/jeffnawroth/source-taster/issues/15). It defines the Reference test set and the 50-Reference parity set that [ADR-0003](0003-system-architecture.md) left to this ticket. It builds on the slot, result and Status model of [ADR-0005](0005-check-reference-lifecycle.md).

The quality targets of section 14.4 are measured on a frozen Reference test set. The set is never used to tune thresholds and is kept in a private, versioned dataset repository. In the gate, Data source responses are replayed, while AI extraction runs live three times. A configuration that has not passed cannot be released or activated, whether it is changed by a release or in the Operator area.

This makes the Data source side of every measurement reproducible and independent of drifting external metadata, and keeps the targets hard to game. The cost is a second, separately built Development set and a reviewed ground truth for every record ([ADR-0028](0028-agent-ground-truth-review.md) allows an agent to do the review).

This ADR fixes the protocol only. Two things are out of scope:

- assembling the corpus;
- building the measurement harness.

The spec minimums and target values of section 14.4 are frozen input. They are not restated here; this ADR adds floors and rules on top of them.

## Amendment (13 December 2026, live-only Data sources)

The Owner decided on 13 December 2026 that only Data sources with CC0 metadata are recorded. The rest are measured live. The sections below still say that every Data source response is recorded and replayed; where they differ from this amendment, the amendment wins.

- **Recorded Data sources.** doi.org, Crossref, OpenAlex and arXiv return CC0 metadata. Their responses are recorded privately and replayed in the Quality gate, as below.
- **Live-only Data sources.** Google Books, Open Library, Europe PMC, the Internet Archive and original web pages are queried live at measurement time.
  - None of their responses is stored. This replaces the private storage of Open Library and Google Books responses under _Storage and rights_.
  - The measurement log keeps only per-source request and status-code counts for them, next to our own results (Verdicts and aggregates).
  - They therefore need no recording permission. The rights register records them as live-only, and the release and deployment guards ask for recording permission only for recorded routes.
- **Variance.** A live-only Data source can change between runs. This narrows the rejected option _Gating against live Data sources_ for these sources only:
  - the gate result names its measurement date;
  - the three runs per gate already absorb run-to-run variance (for the parser path, see the amendment of 19 December 2026);
  - a change of the configuration requires a new measurement before launch anyway.
- **Activation evidence.** The #114 source receipts still ask for approved recordings of book and web routes. They must accept live measurement evidence for live-only routes instead ([#493](https://github.com/jeffnawroth/source-taster/issues/493)).
- **Semantic Scholar** stays deferred ([#136](https://github.com/jeffnawroth/source-taster/issues/136)); this amendment does not decide how it is measured.

## Amendment (19 December 2026, parser-only launch and live-only variance)

The Owner decided that launch is parser-only: AI extraction stays off at runtime ([#485](https://github.com/jeffnawroth/source-taster/issues/485)). Where the sections below differ from this amendment, the amendment wins.

- **(a) Parser-only launch.** The launch Measured configuration is measured on the parser path alone. _Both paths in every run_ applies only when AI extraction is part of the Measured configuration. Enabling AI extraction later is a new Measured configuration that needs its own passed measurement.
- **(b) Three parser runs with a live-only Data source.** When the Measured configuration enables at least one live-only Data source, the parser path runs three times, like the AI path under _Pass rule_. Every run must be valid and meet every target. Without a live-only Data source, the parser path runs once.
- **(c) Attempts.** Each attempt of a configuration has its own write-once measurement log. A new attempt is allowed only when every earlier attempt is invalid only: at least one run is invalid (see _Validity_, including replay misses) and no valid run missed a target. There are at most three attempts.
  - An attempt is never repeated because of a target miss. Once any attempt has a valid run that missed a target, the configuration cannot be released, whatever a later attempt shows.
  - The harness refuses a disallowed attempt before any work.
- **(d) Calibration.** Calibration on the Development set queries live-only Data sources live, as the measurement does, and logs only their per-source request and status-code counts.
- **(e) OpenAlex daily search cap.** The cap guards the live OpenAlex allowance ([#390](https://github.com/jeffnawroth/source-taster/issues/390)). Replayed OpenAlex costs nothing, so in a measurement or calibration session a positive cap never binds: every Reference across all Checks, grid points and runs is measured with OpenAlex. A cap of 0 still switches OpenAlex searches off. How many References a day OpenAlex can serve live is an operating capacity, not a measured quality.

## Amendment (22 December 2026, verdict digest)

A measurement was bound to one commit, so a corrected translation invalidated it as much as a changed Scoring rule did ([#514](https://github.com/jeffnawroth/source-taster/issues/514)). It is now bound to the code that decides Verdicts. Where the sections below or the amendments above differ from this amendment, the amendment wins.

- **(a) Verdict digest.** The verdict digest is a SHA-256 over the path, mode and Git blob of every committed file that can change a Verdict. The path list is exported as `verdictPaths` in `apps/server/src/quality/verdict-digest.ts`, and a pre-registration quotes it.
  - Covered are the server source, the ops modules it imports, the database schema and its migrations, `packages/core`, the contract packages, the package, workspace and TypeScript configuration, the lockfile and the Node version.
  - Excluded, each by name and with its reason, are the modules that judge or transport evidence, the load replay analysis, and the packages for translations, brand, design tokens and the website. Tests and documentation inside covered directories are excluded too.
  - A new file in a covered directory is covered until it is excluded by name. A test fails when the server imports a workspace package or ops module that is neither covered nor excluded.
  - The measurement harness (`apps/server/scripts/quality/`) is not covered: it measures the code and is not part of it. The logged commit still names the harness that was used.
- **(b) Matching.** The release check and the evidence fingerprint count a measurement log only if its verdict digest is the digest of the code being released. The commit is still logged, but does not decide. A log without a verdict digest never counts. A measurement from a dirty working tree, or a release from one, still never qualifies.
- **(c) Attempts.** The attempt rule of 19 December 2026 counts by the verdict digest in place of the commit. This is stricter: an unrelated commit no longer starts a new count and no longer hides a target miss.
  - A target miss measured on a dirty working tree also refuses the release until the verdict digest changes.
  - A new calibration record is a new Measured configuration with its own attempts, as before.
- **(d) Still bound to the exact commit.** The load replay, the source and provider receipts, the Measured configuration ID and the deployment guard do not change. Calibration records log the verdict digest next to the commit; a record from before this amendment stays usable.
- **(e) A changed digest before launch.** If the verdict digest changes before launch, the Quality gate runs again on the new digest. Nothing is tuned between the two measurements: the result on the Reference test set must not inform any change to Scoring rules, comparison parameters or the Search strategy.

## Amendment (30 December 2026, Not verifiable for invented works outside Not found)

The [Owner decided on 30 December 2026](https://github.com/jeffnawroth/source-taster/issues/535#issuecomment-8212278487) that the product gives Not found only for journal articles and similarly built contributions ([ADR-0008 amendment](0008-scoring-verdict-rules.md#amendment-30-december-2026-535)). Books, web pages, reports, theses and patents without a match are Not verifiable. Where the sections below differ from this amendment, the amendment wins.

**This changes the definition after a seen miss.** The parser-only configuration of [#535](https://github.com/jeffnawroth/source-taster/issues/535) was measured on 29 December 2026 and missed: 32 of 449 False alarms (at most 13 allowed), 138 of 150 invented works (143 needed) and 300 of 304 detected. The change below was decided the day after and makes the target for invented works easier to reach. It is a decision about what the product claims, not a finding that the earlier measurement was wrong: that miss stands, and its configuration cannot be released.

- **(a) New expected outcome.** For a record of class _entirely invented_ with the type label book, report, webpage, thesis or patent, Not verifiable is a right outcome next to a red Verdict, and counts as a hit for _Detection of entirely invented works_. Correct and Exists, with deviations stay misses.
- **(b) The label of the set decides.** The type is the label recorded in the test set before this change. What the product makes of the text never decides, so a wrong classification by the product cannot excuse itself. Invented articles, chapters and conference papers still need a red Verdict.
- **(c) Nothing else moves.** The targets (95 % invented, 98 % Detection), the 3 % False-alarm limit and the 77 % Correctness target stay. No record leaves the set and no denominator changes. A real book, report or web page that ends Not verifiable still counts against Correctness. A run in which Data sources failed is still invalid; an outage is never a hit. A Data source that answered with something the product cannot read (`invalid-metadata`) is a fault of the product, not an outage: the run stays valid, the record ends Not verifiable, and for the types in (a) that counts as a hit. The report gives the number of such records.
- **(d) Openness.** The pre-registration and the report name this change and the miss before it. The report also gives the number of affected records. The pre-registration cannot, because the test set stays unread until it is merged. The measurement log also gives the red and grey invented works of every source type (`inventedByType`), so the result under the old definition can be read next to the new one.

## Storage and rights

- **Private dataset repository.** The Reference test set, the Development set, the replay fixtures, the other fixture suites and the measurement logs live in their own private, versioned repository, outside the open-core repository (ADR-0001). This keeps the targets from being tuned against public answers and prevents third parties from optimizing against them.
- **License per fixture.** Every recorded Data source response carries the license of its Data source.
  - Crossref, OpenAlex and arXiv metadata is CC0 and may be published.
  - Semantic Scholar forbids redistribution, and Open Library and Google Books are commercially restricted. Their responses are stored privately and never published.
- **Publication hook (FA-UEB-31, FA-UEB-32).** Results may be published. At most a subset whose fixtures are all CC0 may be published with them. Before any publication, or once an organization makes a request, a test set version must reach the FA-UEB-32 size: 1,000 real References in 10 citation styles, and 300 invented or falsified References.
- **No user content.** A reported wrong Verdict (FA-ERG-15) is never copied into a set. The Operator may rebuild the case as a new record from public metadata of the affected Source, without the user's text. That record enters the Development set first.

## Record classes and expected outcomes

Every record has exactly one class:

| Class                                                                                         | Expected outcome                                                                                                                                                                                        | Counts toward                                      |
| --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| real, correctly cited                                                                         | Correct                                                                                                                                                                                                 | Correctness (APA only), False alarms (all styles)  |
| real, with deviations                                                                         | Exists, with deviations, with the deviating fields                                                                                                                                                      | no section 14.4 target; regression check           |
| falsified (with mutation type, such as swapped title, wrong DOI, invented author, wrong year) | one fixed Verdict per record                                                                                                                                                                            | Detection                                          |
| entirely invented                                                                             | a red Verdict; for books, reports, web pages, theses and patents also Not verifiable ([amendment of 30 December 2026](#amendment-30-december-2026-not-verifiable-for-invented-works-outside-not-found)) | Detection and Detection of entirely invented works |
| outside coverage (such as a law or an archival record)                                        | Not verifiable                                                                                                                                                                                          | regression check                                   |

- **Record content.**
  - The raw input string, citation style, language and source type.
  - The accepted identifiers of the expected Source (DOI, ISBN, URL or catalog ID). This is a list when the work exists in several versions, such as a preprint and the publisher version, or several editions.
  - For every real record, the expected CSL fields.
  - Provenance:
    - who reviewed the record and when;
    - for invented and falsified records, the generating model, date and prompt.
- **Correctness denominator.** "Real APA references" in section 14.4 means real, **correctly cited** APA References. A real Reference with deviations is rightly yellow and must not lower Correctness.
- **Identity.** A Correct counts as a hit only if the Best match is one of the record's accepted identifiers. A Correct for a different work is a miss.
- **Expected Verdict per slot.** The expected Verdict refers to the newest result of the record's Reference slot (ADR-0005).
- **Both paths in every run.** Every gate run checks each record once with parsing only and three times with AI extraction (see Pass rule). The parser targets apply to the parser run, the AI-path targets to each AI run. A parser-only Measured configuration, and the three parser runs with a live-only Data source, follow the amendment of 19 December 2026.

## Composition floors

On top of the section 14.4 launch minimums, the launch version of the Reference test set has:

- **Real References:**
  - at least 300 real, correctly cited References, of which at least 100 are in APA. Example: 300 means at most 3 red Verdicts at the 1 % False-alarm target.
  - Real References with deviations count toward the 400 real References.
  - At least 30 % of the real References are in German, so that the section 19 trigger can be measured.
- **Invented and falsified References:**
  - at least 75 entirely invented References among the at least 150 invented or falsified ones. Example: 75 means at most 3 misses at the 95 % target.
  - They come from at least 3 current AI models of at least 2 providers.
- **All 11 styles of FA-STR-02, with at least 20 real records each.** At 90 %, that allows at most 2 errors per style.
  - This goes beyond the five styles of section 14.4, because FA-STR-02 is accepted on the Reference test set itself.
  - A record counts as correctly structured when every expected CSL field matches after normalization and no invented field is added. Normalization covers Unicode NFC, whitespace and dash variants.
  - Expected CSL field values are the values as written in the Reference, as refined in [ADR-0010](0010-ai-provider-model.md).
  - FA-STR-02 is judged on the AI path; the parser path is measured for information.

## Development set and calibration

- **The Reference test set is entirely the evaluation set.** It is frozen per version, and its full size counts toward the minimums.
- **Thresholds are calibrated only on a separate Development set** built by the same rules (FA-ABG-15). Failures in the Reference test set may be analyzed, but no threshold is tuned on them.
- **One-way movement.** Records move from the Development set into the Reference test set only with a new test set version, never in the other direction.

## Ground truth

- **Real records.**
  - An agent may prepare a record.
  - A reviewer, human or agent under the method of [ADR-0028](0028-agent-ground-truth-review.md), checks the accepted identifiers and expected fields against the canonical entry before the record enters a set. The canonical entry is the DOI landing page, the publisher page or a library catalog.
  - The canonical entry proves identity and existence. Expected field values stay as written in the Reference ([ADR-0010](0010-ai-provider-model.md)).
- **Invented records.**
  - Before entering a set, each one is confirmed as non-existent against all Data sources and by web search, with the queries logged (ADR-0028).
  - If the work does exist, the record is reclassified: as falsified if the citation contains errors, otherwise as real.

## Pass rule

- **Exact share on the full set.** A target "≥ p" passes when the hits are at least ⌈p · n⌉. Example: 100 real, correctly cited APA References need at least 93 Correct results with the right identity.
- **Confidence intervals** (Wilson, 95 %) are logged for information only and never block.
- **Three AI runs.** The AI path runs three times, as deterministically as the provider allows; for example, with temperature 0 where offered. A configuration passes only if all three runs meet every target, and the log keeps all three.
- **Validity.** A run is invalid if any record ends with a Status (failed, cancelled), or gets Not verifiable because Data sources failed.
  - Such records are rerun.
  - If the problem persists, the run does not count and nothing is released.
  - No record is ever excluded from the rates.
  - Not verifiable as the _expected_ Verdict of an outside-coverage record is normal.

The expanded Not verifiable reasons in [ADR-0008](0008-scoring-verdict-rules.md) do not change expected record classes or denominators. Ambiguity and insufficient identity evidence are measured against the record's expected outcome; unavailable mandatory evidence caused by source failure retains the invalid-run/retry rule above. No grey result is dropped from the rates. The corresponding specification v3.2 was approved by the client on 24 October 2026.

## Gate triggers and Operator changes

- **Triggers.** The gate runs on every change that can alter a Verdict:
  - the Scoring rules and the AI model, as FA-UEB-30 requires;
  - a new Data source (section 7: new Data sources must not worsen existing Verdicts);
  - the parser, the search strategy and the extraction prompt;
  - outcome-affecting Data source budgets, timeouts, deadlines and concurrency settings, as refined by [ADR-0007](0007-search-strategy-latency.md).
- **Measured configuration.** A measured configuration combines:
  - the code version;
  - the AI model;
  - the thresholds, including the early-termination threshold;
  - the Search strategy version, enabled Data sources and an exact snapshot of outcome-affecting budget/timing/concurrency settings;
  - the test set version.
- **Timing-sensitive evidence.** For those settings, replay also exercises the clock, rate limiter, waiting and failure classification. Quality and rate-limited load checks must pass before activation; an Operator setting is not an exemption. Live load acceptance remains separate evidence under ADR-0007.
- **Activation in the Operator area.** FA-BTR-05 makes switching the AI model an Operator function, and FA-ABG-15 and FA-SUC-06 let the Operator set the thresholds. The Operator area therefore activates an AI model or a threshold set only if a passed measurement exists for exactly that measured configuration. Both stay Operator functions, and still no unmeasured configuration ever serves users.
- **Thresholds and Scoring rules version.** Every threshold change creates a new Scoring rules version.

## Clients (FA-GLE-01)

All verification runs on the server, including PDF and DOCX reading, bibliography detection and parsing (ADR-0003). The web app and the extension are thin clients. Therefore:

- **The release gate runs at API level**, where the Verdicts are produced.
- **The parity set proves client equivalence** on every release.
- **Formal acceptance (section 16, item 1).** For the acceptance log, every suite runs once through each client: the Reference test set, FA-STR-02, FA-ERF-05, the imports and the export.
- **Logic moving into a client.** If verification logic ever moves into a client, the affected suite runs through both clients on every release.

## Repeatability

- **Replay in the gate.**
  - Data source responses are recorded per test set version, and again when a Data source is added. The gate replays them.
  - AI extraction runs live, because it is under measurement. Its outputs are logged per run.
- **Live drift run.** A monthly live run against the real Data sources detects drift.
  - If it falls below a target, it opens a finding.
  - The finding blocks the next release until its cause is explained.

## Measurement log

- **One log per measured configuration**, versioned in the private dataset repository and free of user data. It records:
  - the code version, Scoring rules version, AI model, test set version and fixture state;
  - every target value per path and per run.
- **Per-stratum values.** The log also gives every target per language, source type and citation style. These values are informational and do not gate.
- **Section 19 trigger.** A stratum with at least 30 records that falls below a target fires the trigger for the deferred Data sources. Smaller strata are marked as too small. Example: 40 German-language books with 6 red Verdicts give a 15 % False-alarm rate and fire the trigger for the German National Library.
- **Acceptance evidence.** The release notes link the log of every released version. This is the FA-UEB-30 log and the section 16 quality measurement.

## Test set versions

- A new test set version re-measures the current release.
- Values are comparable only within a version.
- A record is removed only for a documented reason, such as wrong ground truth or a withdrawn work. Reaching a target is never a valid reason.

## FA-GLE-03 parity set

- **50 fixed records from the Reference test set:**
  - every expected Verdict at least 5 times, including Not verifiable;
  - both languages;
  - at least 5 citation styles.
- **Full replay.** The set runs through the web app and through the extension against the same API. Both Data source **and** AI responses are replayed, so the test checks the clients and not the model.
- **Pass.** Verdicts and Scores must be identical at stored precision. The parity run is part of every release.

## Performance sets (FA-UEB-40 to FA-UEB-42)

- **Live measurement.** Latency of the real Data sources is the point, so these sets run live.
- **Records may come from both sets.** Performance raises no leakage concern, so the Reference test set and the Development set may both be used.
  - 200 real, findable References;
  - 200 **entirely invented** References. The Development set must contain enough of them to reach 200 together with the Reference test set.
  - The 100-Reference test list of FA-UEB-42 is drawn from both, mixed.
- **Cadence.** When and how often performance is measured belongs to [Search strategy and latency budget](https://github.com/jeffnawroth/source-taster/issues/16) and [Hosting and operations](https://github.com/jeffnawroth/source-taster/issues/22).

## Other fixture suites

Separate suites live in the same private repository, each with its acceptance criterion from the specification. All of them run on every release:

- **FA-ERF-05 documents:** 20 test documents in PDF, DOCX and plain text, in both languages and mixed styles. They include hard layouts: two columns, footnotes, and a bibliography in mid-text.
- **Imports:** Zotero, Citavi and EndNote.
- **Export and reimport fidelity.**
- **CSL style and locale rendering.**
- **Unicode, names, dates and identifiers.**

## Considered options

- **Keeping the set in the open-core repository**, rejected because targets would be tuned against public answers, and because some Data source responses may not be redistributed.
- **Splitting one set 50/50 into calibration and evaluation**, rejected because the evaluation half would fall below the 400/150 minimum.
- **Passing on the lower confidence bound**, rejected because it is practically unreachable at launch sizes and not what the specification asks.
- **Gating against live Data sources**, rejected because external metadata drift would pass or fail a release without any code change.
- **A single AI run per gate**, rejected because a release could pass by chance.
- **Routing model and threshold changes through the release pipeline**, rejected because FA-BTR-05, FA-ABG-15 and FA-SUC-06 make the model and the thresholds Operator settings, not release content.
- **Counting any Correct as a hit**, rejected because a Correct for a different work would inflate Correctness.
- **Excluding failed records from the rates**, rejected because it would flatter every rate; an outage-grey run would trivially pass Detection.
- **Copying reported wrong Verdicts into the set**, rejected because it would store user content beyond its retention.

## Consequences

- **More corpus work.** A second, Development set of the same build quality is needed, together with reviewed ground truth for every record (ADR-0028) and 11 styles at launch.
- **Gate cost.** Each gate run makes three live AI passes over the full set.
- **Operator activation depends on measurement.** A model or threshold switch takes as long as a gate run.
- **Handed-off interfaces:**
  - [Scoring and verdict rules](https://github.com/jeffnawroth/source-taster/issues/17):
    - calibration on the Development set only;
    - every threshold change is a new Scoring rules version;
    - the expected-Verdict classes and the identity rule for Correct.
  - [Search strategy and latency budget](https://github.com/jeffnawroth/source-taster/issues/16):
    - recordable, replayable Data source responses;
    - the early-termination threshold is part of the measured configuration;
    - the performance measurement cadence.
  - [AI provider and model](https://github.com/jeffnawroth/source-taster/issues/19):
    - three gate runs per model;
    - deterministic settings where the provider offers them;
    - a replayable AI response for the parity run;
    - activation only after a passed measurement.
  - [Non-AI structuring approach](https://github.com/jeffnawroth/source-taster/issues/20):
    - the parser path measured on every gate run;
    - FA-ERF-05, import, export and rendering fixture suites.
  - [Hosting and operations](https://github.com/jeffnawroth/source-taster/issues/22):
    - the private dataset repository;
    - CI running the gate, parity and fixture suites;
    - the monthly live drift run;
    - performance measurement.
  - [Operator tools without a dedicated interface](https://github.com/jeffnawroth/source-taster/issues/24): activating a model or threshold set only for a passed measured configuration.

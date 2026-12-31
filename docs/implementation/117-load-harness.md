# #117: Performance and load harness for the launch targets

> **Changed by [#278](https://github.com/jeffnawroth/source-taster/issues/278) (28 December 2026).** For the free launch the targets apply to one Check of 100 References that runs alone, and FA-UEB-43 is Deferred ([ADR-0007](../adr/0007-search-strategy-latency.md#2026-12-24-client-decision-on-the-performance-targets)). The sections on targets, clock, qualification and release path describe the current state. The dated run records further down keep the scope and clock they were measured with.

Implements [#117](https://github.com/jeffnawroth/source-taster/issues/117), part
of #70, on `t3/public-program-load-harness` in
`/Users/jeffnawroth/.t3/worktrees/source-taster/t3-8ece6347`. Public program
only. No pushes, PRs, ticket mutations, live Data source requests, private
service edits or predecessor access were involved.

Read first: [ADR-0007](../adr/0007-search-strategy-latency.md) (replay must
exercise clock, waiting and limiter; replay every release, live
acceptance separate), [ADR-0012](../adr/0012-hosting-operations.md) and the
FA-UEB-40–42 rows in `docs/requirements-traceability.md`.

## What exists

```sh
DATABASE_ADMIN_URL=postgres://… pnpm --filter @source-taster/server load:test [options]
pnpm --filter @source-taster/server test:load      # harness regression tests
```

The CLI (`apps/server/scripts/load-test.ts`, library in `scripts/load/`)
provisions an owned database and role, starts a replay server on one loopback
port (default 4502), starts the real `src/web.ts` (default port 4501) and one or
more real `src/worker.ts` processes, and starts N Checks at once through
`POST /v1/checks`. Each Check is followed with the published event client
(`watchCheckEvents`, the one the web app uses), its lease is renewed, and every
time is a monotonic `performance.now()` receipt time. The client recovers from
server errors and broken streams as the web app does. The report counts them
(`diagnostics.failedRequests`, `diagnostics.reconnects`), and a run that needed
either is no release evidence (`load-service-interrupted`).
`--book-share` sets the share of books in the synthetic workload; only books are
searched in Open Library and Google Books. The report is JSON (`--report`, validated by
the `LoadReport` zod schema), and the exit code is:

| Code | Meaning |
| ---- | ------- |
| 0 | All four launch measurements taken and met |
| 1 | A target missed or evidence invalid (also a `--release` pass that cannot qualify) |
| 3 | Reduced scope, nothing missed (never a pass) |
| 78 | Configuration or usage error |

Only Data source answers and their latencies are replayed, at the adapters'
HTTP edge. Latency is waited for real, so the adapters' request timeouts, the PG
source budgets, retries, the Reference deadline and the Check round-robin
all run unmodified. Source base URLs must be bare origins, so one replay port
serves every source; requests are routed by path and query shape.

## Targets and measurements

The four targets are constants in `src/load/analysis.ts` (`TARGETS`) and no
option changes them: mean per findable Reference ≤ 3 s (FA-UEB-40), mean per
Reference that cannot be found ≤ 15 s (FA-UEB-41), longest first Verdict per
Check ≤ 10 s and longest 100-Reference list ≤ 180 s (FA-UEB-42). The worst Check
decides the FA-UEB-42 targets. The list target is measured only for lists of 100
References. Launch scope is exactly one Check with such a list, the default. Each
Reference must be findable or not findable, with at least 20 of each, so none
drops out of the two means. Several Checks are a diagnostic run: their shared
means could hide a slow Check. The
peak overlap of Checks is a diagnostic (`diagnostics.peakConcurrentChecks`),
because FA-UEB-43 is Deferred.

Evidence-validity gates fail the run instead of excluding data: unmatched
replay requests, a Check not ending `completed` (lease expiry, cancellation,
run deadline), an unfinished Reference, a findable Reference
without a `correct` or `exists-with-deviations` Verdict from complete evidence,
and a not-findable Reference without a completed negative search (FA-UEB-41).
A completed negative search ends `not-found`. For a type that is never Not found,
such as a book (ADR-0030), it ends `not-verifiable` with `outside-coverage` as the
only reason, and every source in the evidence was asked and answered. Any
`unavailable` source (a fast outage, `rate-budget`, `deadline` or `timeout`), a
disabled source and every other reason fail the run.

Since #356 a Version 2 permit wait reports `rate-budget` only when it spends the
source's `maxWaitMs`; a wait the Reference deadline ends first reports
`deadline`. The analysis counts reasons as recorded (`unavailableReasons`) and
needs no change for this, but `rate-budget` counts from runs before #356
(below) mix both causes.

A target missed at a reduced scope still fails (more load cannot make it
faster). A reduced scope can never pass; it reports `incomplete`.

### Duration basis (settled by #278)

`slot-eligible` is the default and the only basis that can qualify. A Reference
counts from the moment its turn in the Check comes: Check start for the first
three, afterwards the end of the Check's own earlier Reference that freed the
place. Every wait after that counts, for the worker as well as for a Data
source. The reasons are in
[ADR-0007](../adr/0007-search-strategy-latency.md#2026-12-28-the-clock-of-fa-ueb-40-and-fa-ueb-41).

`check-start` also counts the References in front. With three active References
per Check (ADR-0029), the mean of a 100-Reference list is then about 17 × the
duration per Reference. It is a diagnostic and never qualifies. Both means are
always in the report (`diagnostics.*.meanSlotEligibleMs`,
`meanFromCheckStartMs`) with the queue and execution split. FA-UEB-42 counts from
Check start on either basis.

## Qualification and provenance

`qualifying` is true only for a `passed` outcome with all of: authorized
recorded evidence (digest and authorization metadata), an identified clean code
version (`codeVersion` from git), operating settings that are either the shipped
defaults or taken from a named reviewed configuration file (see
[Release path](#release-path-and-configuration-binding-completion)), and the
`slot-eligible` basis. `--settings`, `--duration-basis` and more than one Check
exist for diagnosis; with `--release` they are refused
(exit 78), as is a recording with fewer different References than the list, synthetic evidence is refused, and a pass that cannot qualify exits 1.

Recorded replay reads one JSON file from a private location
(`--recording` or `SOURCE_TASTER_LOAD_RECORDING`): `authorization`, exact
request-keyed `entries` (status, headers, body, `latencyMs`) and a `workload`.
A live-only Data source (Open Library, Google Books, Europe PMC) may have no
stored response (ADR-0006, amendment of 13 December 2026). Its entry holds only
the request key, status 200 and the latency; the replay answers "no match", and
an entry with a body or headers is refused. A findable Reference of the workload
must therefore be found in a recorded source.
The report holds the file's sha256 digest, the authorization string, counts and
timings only, never Reference text or request URLs. Nothing private is
committed.

**No authorized load recordings exist in this environment.** I checked
`current.md`, `issue-117.json`, `issue-70.json`, issue #117's comments
(none) and the environment for `SOURCE_TASTER_LOAD_RECORDING`. Therefore every
run here uses the built-in synthetic latency witness (150 ms findable, 300 ms
not-findable, invented titles). Such a report is `synthetic-witness`,
`qualifying: false`, and says so in `limitations`. Replay is regression
evidence; the live run of one 100-Reference Check is separate and still open,
and so are the existing #140/#114, #138/#136/#116 and Better Auth release gates.

## Test-first evidence

TDD seams (already confirmed in #70): published `/v2` HTTP/SSE, real PostgreSQL,
real web/worker processes, replay only at the adapters' HTTP edge, and the pure
measurement seam. Logs are in
`/Users/jeffnawroth/Developer/Repositories/source-taster/.tmp/spec-70-orchestration/`.

1. Analysis: `test/load-analysis.test.ts` first failed at import
   (`117-analysis-red.log`), then passed (`117-analysis-green.log`). It covers
   each target's hand-worked threshold, the pass path, scope, the validity
   gates, provenance, configuration disclosure, queue/execution split, both
   duration bases, outcome counts and the exit codes.
2. Replay edge: `test/load-replay.test.ts` red (`117-replay-red.log`) then green
   (`117-replay-green.log`): real waited latency, a latency past the request
   timeout stays a timeout, 429/Retry-After and 503 replay, unmatched requests
   counted, request classification, key canonicalization, recording validation.
3. Qualification guards: the test that eased settings, delay or basis cannot
   qualify failed first (`117-qualifying-red.log`), then passed.
4. End to end: `test/load-run.load.ts` runs the real CLI. Six findable
   References against an OpenAlex budget of one send per 1.5 s give a mean of at
   least 3.75 s whatever else the system adds; the run exits 1, writes a valid
   report with FA-UEB-40 `missed`, no unmatched requests and no invalid
   evidence. It passed on its first run, so I proved it can fail with a
   mutation: `exitCodeFor` always returning 0 made it fail with
   `expected +0 to be 1` and 13 analysis tests fail
   (`117-e2e-mutation-red.log`), reverted afterwards (`117-e2e-green.log`).
   It is therefore a characterization test with mutation evidence, not a
   red-to-green slice.
5. Regression guards added after their implementation (passing first run, not
   red-to-green): a reduced-scope miss still fails; unfinished Checks count as
   concurrent at the run deadline (this one was red first, found by the
   aborted 50×100 run reporting a peak of 0).

Final load-harness suite on the merged tree: 3 files, 48 tests passed
(`117-merge-load-suite.log`), plus `tsc`, ESLint and Prettier on the touched
files (`117-merge-quality.log`).

## Bounded real runs (synthetic, shipped defaults)

Shipped defaults, `check-start` basis unless noted, one web and one worker
process (`workerConcurrency` 20), placeholder delay 500 ms, invented lists with
20 % not-findable, PostgreSQL 18 in an owned container.

**50 Checks × 3 References** (150 References, about 150 s;
`117-real-50x3-defaults.log`, slot-eligible basis, earlier build): 50 Checks
overlapped (FA-UEB-43 measured 50 and met), but findable mean 41.9 s, not-findable
mean 120.8 s and slowest first Verdict 59.2 s. Exit 1. Reasons recorded:
`rate-budget` 166, `deadline` 60, `after-source-failure` 250, `timeout` 2;
45 of 100 findable References ended Not verifiable.

**50 Checks × 100 References** (launch scope, bounded to 540 s;
`117-final-50x100-defaults.log` and `117-final-50x100-defaults-report.json`,
542 s wall time, exit 1): all 50 Checks overlapped (peak 50, met), but only 565
findable and 104 not-findable References finished before the harness stopped
(of 5000). Mean from Check start 268.9 s / 301.3 s (slot-eligible 242.0 s /
288.1 s); 3 Checks had no Verdict at all and the median first Verdict was 29.5 s.
`rate-budget` 624, `deadline` 205, `after-source-failure` 964, `timeout` 1. Of the finished
findable References, 240 ended Not verifiable and 100 of 104 not-findable ones
did not end Not found. Targets for the first Verdict and the list stayed
`not-measured` because Checks did not finish. Invalid evidence in the report:
`check-not-completed` 50, `reference-unfinished` 4331,
`findable-not-identified` 240, `not-findable-search-incomplete` 100,
`client-failure` 50 (the 50 Checks were cut off by the run deadline); both mean
targets were also missed.

An earlier build of the same run (`117-real-50x100-defaults.log`, slot-eligible
basis) failed the same way and reported peak concurrency 0 for Checks that were
still running; that was a harness bug, fixed with a test.

These results are an honest finding about the shipped development defaults, not
a regression: OpenAlex runs at 1 request/s with one connection, Crossref
searches at 1/s, and `maxWaitMs` is 10 s. 5000 References need at least ~5000
OpenAlex sends, so about 5000 s on OpenAlex alone, against a 180 s target (ADR-0007 puts the required completion rate for 50 × 100 References in 180 s at about 27.8 References/s). The
documented defaults deliberately keep the slower #74/#77 development values
(see `packages/core/src/search-settings.ts`). A launch run needs the
provider-compliant allowances ADR-0007 assumes, recorded latencies, and
configuration that the Operator sets and qualifies. I did not change any
default, budget or target to obtain a pass, and I did not run a loosened
configuration to produce a pass claim.

## Launch search settings (22 December 2026)

Synthetic latencies, one web and one worker process, on a development Mac. These
runs chose settings for the planned launch configuration (#485). They qualify
nothing. The shipped defaults are unchanged.

Chosen: 3 active References per Check, `workerConcurrency` 5, OpenAlex every
100 ms with 3 connections, Crossref every 125 ms (searches every 400 ms) with 3
connections, all within the ADR-0007 caps.

With the default `workerConcurrency` of 20, References compete for the same
source permits until their deadline (30 s at the time of these runs) passes. An invented book needs three
Google Books searches about 1.1 s apart, so a worker full of invented books
spends about 3 × N × 1.1 s there: 26 s at N = 8, 20 s at 6 and 16.5 s at 5,
before any other source. Runs with 800 ms latency and 10 References per Check:

| Run | N | Last Check done | First Verdict, median / max | Not findable: Not found / Not verifiable |
| --- | - | --- | --- | --- |
| 50 Checks | 20 | 283 s | 13 / 22 s | 31 / 69 |
| 50 Checks | 12 | 305 s | 10 / 18 s | 93 / 7 |
| 50 Checks | 8 | 287 s | 9 / 16 s | 100 / 0 |
| 50 Checks | 5 | 279 s | 8 / 15 s | 100 / 0 |
| 50 Checks, half books | 8 | 368 s | 9 / 16 s | 88 / 12 |
| 50 Checks, half books | 6 | 377 s | 9 / 15 s | 97 / 3 |
| 50 Checks, half books | 5 | 376 s | 8 / 15 s | 100 / 0 |
| 20 Checks, all books | 8 | 173 s | 4 / 7 s | 24 / 16 |
| 20 Checks, all books | 6 | 191 s | 4 / 7 s | 34 / 6 |
| 20 Checks, all books | 5 | 198 s | 4 / 7 s | 40 / 0 |

Every findable Reference was found in all of these runs. One Check of 100
References alone took 80 s at N = 5, with the first Verdict after 1 to 2 s.

- **One worker process.** `workerConcurrency` applies per process, and
  `deploy/single-host/compose.yaml` runs one worker. More workers change what
  was tested; measure again first.
- **Fifty Checks at once miss the targets.** The first Verdict takes up to 15 s
  (limit 10 s), and the daily OpenAlex cap of 900 searches covers about 560
  References. A run of 50 × 20 passed the cap: every Check still completed, and
  the References after it ended as Not verifiable, with the cap named as the
  reason.

### Slow and rate-limited Crossref (24 December 2026)

[#524](https://github.com/jeffnawroth/source-taster/issues/524) was tested in the
permit model of `apps/server/test/permit-self-contention.test.ts`: in memory,
with a fake clock and a synthetic Crossref. These are model results, not
measurements. The synthetic Crossref follows the live probes of 23 and 24
December: a search takes 2.6 to 20.8 s, and 5, 30 or 60 % of requests get a 429
without Retry-After when one, two, or three and more are in flight. One Check of
100 References at the launch pacing, 22 of which need Crossref to establish
absence, with the seeds 1 to 8:

| Settings | Last Verdict | Not verifiable, of 22 |
| --- | --- | --- |
| Crossref's settings before #524 | 49 to 66 s | 21 to 22 |
| Since #524 | 333 to 411 s | 0 to 2 |
| Since #524, if Crossref accepts requests but never answers | 464 s | 22 |

With 300 ms answers and no refusals, 100 not-findable References still finish
within 180 s. While Crossref is this slow, such a list therefore misses the 180 s
of FA-UEB-42, but almost all of its References are decided. The client accepted
this on 24 December 2026
([ADR-0007](../adr/0007-search-strategy-latency.md#2026-12-24-client-decision-on-the-performance-targets)). Without the second
attempt after a timed-out search, 5 to 9 of the 22 stay Not verifiable, so that
retry stays.

A Crossref that never answers is the costly case: each Reference that needs it
holds its slot for two attempts of 20 s. The References that do not need Crossref
keep their Verdicts, but other Checks wait longer for a slot.

### Database outage

The test database was paused for 12 s, five times in one run of 50 Checks with 5
References, 30 s apart. All 50 Checks completed. The clients retried 218 server
errors and reconnected 120 streams. Of 250 References, 245 ended correctly and 5
ended as failed, which the user sees and can check again.

An earlier run of the same kind reported 40 unfinished Checks. That was the
driver, not the service: it gave up on the first failed reconnect, and the
harness then stopped web and worker. The driver now uses the published client.

### Resolved by the completion: `--release` binds to the reviewed configuration

The source pinned `--release` to the shipped defaults, which cannot meet the
targets (arithmetic above). ADR-0007 answers the question: Operator budgets are
"part of the measured configuration" with "no blanket exemption", and changes
need the Quality gate and the rate-limited load checks before activation.
Option (b) is therefore the documented one; it is implemented below. No default,
budget or target was changed, and nothing here says that any configuration is
qualified.

### Exact limits

- CI: `pnpm test` runs the pure harness and guard tests (`test/load-*.test.ts`)
  and a bounded CI step runs `test/load-run.load.ts` against real processes with
  synthetic latency witnesses (see below). The fifty-Check recorded replay is not
  a CI job: it needs private recordings and runs in the guarded release flow.
  No release/publication workflow exists in the repository yet, so nothing
  automatically invokes `pnpm load:release` followed by `pnpm build:release`.
  All validation here is local, not CI evidence.
- Not run: a full 50×100 to completion (impossible within the budget above; the
  bounded run stops at 540 s), a recorded run, any live run, multi-worker runs,
  a run on the ADR-0012 single-container topology.
- Timing is client receipt time on loopback, including SSE delivery. Harness
  CPU shares the host with the services and database, so capacity is not
  measured.
- The synthetic witness resolves a findable Reference at the first OpenAlex
  query; other sources return empty shapes. A run enables OpenAlex and Europe
  PMC next to Crossref and doi.org by default, and exactly the configuration's
  sources with `--configuration` (since #485 also Open Library and Google
  Books).
- No source cache exists; nothing about cache effects is measured.
- The runs above included a development scheduling delay of 500 ms
  (`SOURCE_TASTER_PLACEHOLDER_DELAY_MS`). It is off by default since #299; a
  report discloses any delay that is set.

## Other notes for the integrator

- No public contract, OpenAPI or generated output changed, so there is nothing
  to regenerate and no private-repo repin. The only files outside
  `apps/server/scripts/load*`, `test/load-*` and `load.vitest.config.ts` are two
  scripts in `apps/server/package.json` and this document.
- `pnpm build` on the merged tree fails in `@source-taster/website` with "A
  current controlled Pagefind source build is required". That is an existing
  release gate from the website work, not from this ticket; CI runs
  `pnpm pagefind:build` and `pnpm pagefind:verify` before `pnpm build`, which I
  did not run or bypass; the contract and
  core packages build, and the server tests run.
- Pre-existing and unrelated: `test/article-fairness.test.ts` "caps running
  References per Check at the configured setting" failed intermittently on the
  starting HEAD with the dispatch order `[61, 51]` instead of `[51, 61]` (a race
  between workers); I did not change it.
- Ports used: 4501 (API), 4502 (replay edge); the browser port 5351 was not
  needed.

## Release path and configuration binding (completion)

Completes the "replay on every release" requirement (ADR-0007) on top of the committed `b56c757` harness (merged unchanged: its 48
regression cases and the failed synthetic launch-scale reports above stay as
evidence) and the [#94 exact-configuration guard](94-quality-measurement.md).

### Operator sequence

```sh
export SOURCE_TASTER_QUALITY_ROOT=/private/datasets
export SOURCE_TASTER_QUALITY_CONFIGURATION=/private/measured.json
export SOURCE_TASTER_QUALITY_EXTRACTION=/private/extraction.mjs
export SOURCE_TASTER_LOAD_RECORDING=/private/load-recording.json
export SOURCE_TASTER_LOAD_REPORT=/private/load-report.json
export DATABASE_ADMIN_URL=postgres://… # disposable PostgreSQL only

pnpm --filter @source-taster/server load:release   # replay, writes the report
pnpm --filter @source-taster/server build:release  # guard (exit 78) then build
```

- `load:release` is `load-test --release`. It requires authorized recordings, a
  reviewed configuration (`--configuration`, defaulting to the same
  `SOURCE_TASTER_QUALITY_CONFIGURATION` file the Quality gate receives) and a
  report location (`--report`, defaulting to `SOURCE_TASTER_LOAD_REPORT`);
  anything missing, any eased option (`--settings`,
  `--duration-basis`) or a configuration enabling a Data source
  the harness does not replay exits 78 before any process starts. A pass that
  cannot qualify (synthetic, unidentified or modified code) exits 1.
- The configuration file is the #94 format (`enabledSources`, optional
  `searchSettings` patch, optional `calibrationRecord`). The replay starts the
  real processes with exactly that patch and the calibrated comparison
  parameters (a file calibrated with AI is refused: the replay runs without AI),
  and the report records the effective settings, the optional
  sources, the file's SHA-256 (`configuration.reviewed.digest`) and the clean
  git `codeVersion`. A diagnostic `--configuration` run works without
  `--release`.
- `release:check` (so `build:release`, which stops at it before building) now
  requires the load report as well. `checkLoadReplay`
  (`src/load/release.ts`) refuses with exit 78 and a named reason when:
  the report is missing/unreadable/invalid (`no-load-report`,
  `load-report-unreadable`, `invalid-load-report`); evidence is synthetic or
  unauthorized (`load-synthetic-evidence`); evidence is invalid or a Check did
  not complete (`load-invalid-evidence`, `load-check-not-completed`); a client had
  to recover from a server error or a broken stream (`load-service-interrupted`);
  an enabled Data source received no request (`load-source-not-asked:<source>`); no
  Check or a list below 100 References (`load-scope-reduced`); the
  clock is not `slot-eligible` (`load-duration-basis`); a target limit was changed
  or removed (`load-target-changed:<id>`), a measurement misses its limit or
  disagrees with the report's own Checks/diagnostics
  (`load-target-missed:<id>`, `load-target-inconsistent:<id>`); the report is not
  for this exact clean code version (`load-code-version-mismatch`); or the
  effective settings or optional sources differ from the production
  configuration the Quality gate is measuring (`load-configuration-mismatch`,
  `load-sources-mismatch`, `load-configuration-invalid`). The report's own
  `qualifying`, `outcome` and target `status` are never read.
- A report for the shipped defaults only satisfies a release whose production
  configuration is exactly the defaults; a changed Operator budget needs its own
  replay (and its own Quality measurement). The guard does not make any
  configuration qualified; it makes the absence of a matching replay fatal.

### Decisions taken from accepted documents

- **Binding:** ADR-0007 (Shared budgets, scheduling and deadlines): budgets,
  timeouts, deadlines and concurrency that can affect evidence "are part of the
  measured configuration" and need the Quality gate and rate-limited load checks
  "before activating changes; there is no blanket exemption". ADR-0006/0025 and
  the #94 guard supply the exact-configuration mechanism, so the replay uses the
  same file and the guard compares effective settings and sources by value.
- **Clock:** settled by #278, see
  [Duration basis](#duration-basis-settled-by-278).
- **Targets, budgets, defaults:** untouched. The shipped defaults still differ
  from ADR-0007's initial caps (documented in
  `packages/core/src/search-settings.ts`); only a reviewed configuration file can
  qualify different values.

### Precise remaining ambiguities (for the requirements/operations owner)

1. **FA-UEB-40/41 clock with the active-References cap.** Settled by #278, see
   [Duration basis](#duration-basis-settled-by-278).
2. **Development scheduling delay.** Settled with #299: the delay is a
   development and test aid, off by default in the service and in the harness.
   A qualifying run no longer needs it; if it is set, the run is only slower.
3. **Source coverage.** Settled for the planned launch sources (#485): the
   harness replays OpenAlex, Europe PMC, Open Library and Google Books next to
   Crossref/doi.org, and a run enables exactly the configuration's sources. Of
   the live-only ones it replays the latency, never a response. A
   configuration that enables any other optional source (Semantic Scholar, arXiv,
   URL, Internet Archive) is still refused by the CLI, and a report for other
   sources by the guard (`load-sources-mismatch`), rather than measured
   partially.

### Tests (TDD record)

New logs under
`/Users/jeffnawroth/Developer/Repositories/source-taster/.tmp/spec-70-orchestration/`
(`117r-*`):

1. Report binding fields: red `117r-analysis-binding-red.log` (2 failing), green
   `117r-analysis-binding-green.log`. Existing `input()` helper now carries a
   clean code version and sources; two cases cover unidentified/dirty code and
   reviewed-versus-ad-hoc settings.
2. Release guard: `test/load-release.test.ts`, red at the missing module
   (`117r-release-guard-red.log`), green with 10 cases
   (`117r-release-guard-green.log`): pass path, missing/malformed report,
   synthetic or unauthorized evidence despite a `qualifying: true` claim, reduced
   scope, recomputed targets, loosened/removed targets, invalid evidence,
   unfinished Checks, eased clock/delay, code version, exact configuration and
   source set.
3. Composition with #94: red `117r-release-compose-red.log` (2 failing), green
   `117r-release-compose-green.log` (16/16 in `quality-release.test.ts`). Every
   existing release case now supplies a passing replay of the same configuration;
   a release without, with a synthetic or with a mismatched replay is refused
   while the Quality gate reasons are still reported; `release-check.ts` exits
   78 naming `no-load-report`/`load-report-unreadable`.
4. CLI binding: `test/load-run.load.ts` red `117r-cli-binding-red.log` (3
   failing, one by running an unbound `--release` for its 30 s timeout; its
   leftover processes were mine and were stopped), green
   `117r-cli-binding-green.log` (6/6): missing configuration/report, shared
   `SOURCE_TASTER_QUALITY_CONFIGURATION`, unreplayed sources, conflicting
   `--settings`, invalid patch, and a real-process run that applies the reviewed
   patch and records digest, sources, settings and git SHA.

Final checks (PostgreSQL 18 container `st117-release-pg`, owned, port 55117; API
4501 and replay edge 4502; the 5351 browser port was not needed): the load suite
**63/63** in 4 files (`117r-final-load-suite.log`; was 48 + 15 new), the
three quality suites using `checkRelease` or the CLI **30/30**
(`117r-final-quality.log`), server typecheck, ESLint and build, whole-repo
Prettier. `release-check.ts` and `build:release` with no inputs exit 78 and name
`no-load-report` (`117r-release-refusal.log`, `117r-build-release-refusal.log`);
the build step does not run. No 50×100 run was repeated: the code that decides
launch-scale performance did not change, so the earlier failed 50×3 and bounded
50×100 reports above stand as the only measured launch-scale evidence.

### CI

`ci.yml` gains one bounded step, `test/load-run.load.ts` against the job's
PostgreSQL service (about 20 s, synthetic latency witnesses only); the pure
tests already run in `pnpm test`. No release/publication workflow was invented.
A future release workflow must run `load:release` then `build:release` with the
private inputs from its protected environment.

### Still outstanding (not implemented here, not claimed)

- **Recorded launch qualification:** a rights-cleared latency recording and a
  `load:release` pass on it (#140/#114; no recording exists in this
  environment). Until then no report can qualify.
- **Live acceptance:** the live run of one 100-Reference Check on the release
  host (#278). The live fifty-Check test returns with FA-UEB-43.
- **Harness scope:** replay of the sources outside the launch scope (ambiguity 3), host
  CPU/memory/connection measurement and the ADR-0012 single-container topology,
  multi-worker runs.
- **Release automation:** a protected release workflow invoking the sequence.

### Integration merge validation

Merged `spec/70-launch-integration` at `56f251f` (which contains `512e457`)
without conflicts as `a032247`. After a frozen install, core/contract builds and
Prisma generation the tracked generated contract artifacts were unchanged. On the
merged tree: server typecheck, ESLint and build, the load suite **63/63** and the
three quality suites **30/30** (logs `117r-merge-*.log`), whole-repo Prettier and
`git diff --check` passed, and `release-check.ts` with no inputs still exits 78.
No browser, private-service or full server suites were run; this local evidence
is not CI. The owned PostgreSQL container `st117-release-pg` was stopped after
validation.

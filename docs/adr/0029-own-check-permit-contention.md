---
status: accepted
---

# Make one Check's own permit contention structurally bounded

[Issue #299](https://github.com/jeffnawroth/source-taster/issues/299) found that one Check at the shipped search settings could spend a Data source's permit wait (`maxWaitMs`) on its own References. In a private replay, a single Check with ten active References left 44 records grey after a rerun, every one failing on Crossref with `rate-budget`; with one active Reference there were none. No other Check was running. This ADR refines the scheduling and source budget sections of [ADR-0007](0007-search-strategy-latency.md). It becomes effective when the Operator merges it. ADR-0007's caps, retries, deadlines and source order are unchanged, and so is the Crossref rate policy: the development defaults keep the public-pool values (one search per second, one connection), below the documented polite and public pool limits ([data source APIs](../research/data-source-apis.md)).

## Why it happened

- A Reference asks its Data sources one after the other and has at most one call outstanding per source. Each search is a separate permit wait, bounded by `min(Reference deadline, now + maxWaitMs)`.
- A source with a connection bound (Crossref, OpenAlex, Europe PMC, Semantic Scholar, arXiv: one connection) holds the permit until the response ends, at most the request timeout plus the 100 ms dispatch margin. Crossref searches are also spaced one second apart.
- Permits went to whichever waiter polled first after the slot freed. Arrival order counted for nothing, so a waiting Reference could lose to its siblings again and again. No number of active References gave a bound.
- With ten active References, even a fair queue puts up to nine siblings ahead of a Reference. At Crossref's spacing and timeout that is about 30 s, three times the 10 s wait budget and the whole Reference deadline.

## Decision

1. **First come, first served per Data source.** The shared budget keeps a waiter queue in PostgreSQL (`verification.source_waiters`, ordered by a sequence). A waiter keeps its place from its first poll until its permit is dispatched, released or given up; only the head of a source's queue can be granted, so no later caller, in this process or another, overtakes it. A waiter left behind by a lost process expires with its wait budget plus one second, or after a grant with one request timeout plus the dispatch margin.
2. **Three active References per Check** (was ten). This is the largest value at which the bound below fits the 10 s wait budget of every single-connection source at a 3 s request timeout.
3. **Startup refusal.** `parseSearchSettings` refuses Operator settings under which any source's own-Check bound exceeds its `maxWaitMs`; the service exits with the configuration error code and names the source and both values.

## The bound

For a source with interval `i` (Crossref searches: `searchIntervalMs`), request timeout `t`, `N` active References and 100 ms dispatch margin and grant slack each:

- spacing `s = max(i, searchIntervalMs) + 100`
- step `k = max(s, t + 100)` with a connection bound, otherwise `k = s`
- own-Check wait `≤ s + (N − 1) · k + N · 100`

At most `N − 1` siblings are in flight or queued ahead, each holds the head for one step, and the source's last send adds one spacing. `ownCheckPermitWaitMs` in `@source-taster/core` computes it.

| Active References | Crossref (`i` = 1 s, `t` = 3 s, one connection) | Against `maxWaitMs` 10 s |
| ---: | --- | --- |
| 3 | 1.1 + 2 × 3.1 + 0.3 = **7.6 s** | fits |
| 4 | 1.1 + 3 × 3.1 + 0.4 = 10.8 s | exceeds |
| 10 | 1.1 + 9 × 3.1 + 1.0 = 30.0 s | exceeds, and equals the Reference deadline |

OpenAlex and Semantic Scholar give the same 7.6 s, Europe PMC 6.7 s and arXiv (one request per 3 s) 9.6 s, the closest to its budget. Sources without a connection bound need far less.

## Target size and throughput

The target bibliography is 100 References in one Check (FA-UEB-42: complete list within 180 s). Fewer active References do not lower a Check's throughput when its References all need the same paced source: 100 invented References with three Crossref searches each need about 300 s at one search per second, whatever the number of active References. A one-off run of the test harness on 30 November 2026 shows the trade. It used the in-memory permit model (`apps/server/test/support/permit-model.ts`, not the PostgreSQL budget), the synthetic load fixtures, 100 References, 300 ms answers and a fake clock. The numbers are model results, not measurements:

| Not-findable share | 3 active, first come | 10 active, first come | 10 active, first poll (before #299) |
| ---: | --- | --- | --- |
| 0 | 111 s, no failures | 104 s, 7 `rate-budget` | 77 s, 46 `rate-budget` |
| 0.2 | 158 s, no failures | 143 s, 25 `rate-budget`, 69 `deadline` | 98 s, 53 `rate-budget` |
| 1 | 341 s, no failures | 286 s, 92 `rate-budget`, 234 `deadline` | 198 s, 85 `rate-budget` |

The faster rows are faster only because they skip source calls. Three active References without first-come grants are not enough either: with every Reference found on its first OpenAlex search, the first-poll rule still let 14 waits run out in the model. Which poller wins depends on timer order, so that row shows a possibility, not a rate.

## Rejected alternatives

- **A longer `maxWaitMs`, or not counting own-Check waits.** With ten active References a Crossref wait needs about 30 s, so a `rate-budget` failure only becomes a `deadline` failure.
- **A faster Crossref pace or more connections.** Allowed in the polite pool (ADR-0007: 2.5 searches/s, three connections) but not with the public-pool development defaults, and it only moves the threshold.
- **Fewer active References without a fair queue.** No value gives a guarantee while grants go to the first poller (see the table).

## Consequences

- **Version.** The worker records `/lifecycle-3` and `sourceReservation: fifo-deadline-then-request-2`; the settings hash changes with `activeReferencesPerCheck`. Results before and after are different Search strategy versions. Since [#356](https://github.com/jeffnawroth/source-taster/issues/356) it records `/lifecycle-4` and `fifo-deadline-then-request-3` (see below).
- **Every Check, both API versions.** The active-References bound is process-wide, so version 1 DOI Checks also run three References at a time. Their permit wait stays bounded only by the Reference deadline.
- **Earlier per-Reference means.** Measured from Check start (FA-UEB-40/41), a 100-Reference list's mean is about 17 × the per-Reference duration instead of 5.5 ×. The duration-basis question in the [load harness notes](../implementation/117-load-harness.md) becomes sharper (settled on 28 December 2026: they count from the Reference's turn, see [ADR-0007](0007-search-strategy-latency.md#2026-12-28-the-clock-of-fa-ueb-40-and-fa-ueb-41)); the list duration (FA-UEB-42) is bounded by source pacing either way.
- **Operator settings.** Settings that were accepted before can be refused at startup, for example ten active References with the default timeouts. A slower or longer-timeout source needs fewer active References or a longer `maxWaitMs`.
- **Queue side effects.** A Crossref DOI lookup can wait behind a Crossref search waiter of the same source, about 1.1 s. A Reference whose dispatch is refused after its grant (pacing changed during the authority check) rejoins at the back.
- **Not covered.** Waits behind other Checks and provider Retry-After cooldowns are load, not own-Check contention. Whether 100-Reference lists meet FA-UEB-42 under live load and the polite pool stays with the load qualification ([#117](https://github.com/jeffnawroth/source-taster/issues/117)) and item 3 of #299.
- **Wait cut by the deadline.** When answers come close to the request timeout, a Reference can reach its 30 s deadline while waiting. That is source latency, not contention. Since [#356](https://github.com/jeffnawroth/source-taster/issues/356) the budget's `acquire` says which bound ended a wait without a grant (`wait-budget` or `deadline`; a tie is `deadline`). Version 2 evidence reports the first as `rate-budget` and the second as `deadline`, so load analysis (#117) and the #299 replay can count own-Check contention from the reason alone. Version 1 is frozen: its permit wait is bounded only by the Reference deadline, and it still reports `rate-budget`. At the launch settings and 2.9 s answers, the deterministic test now shows no `rate-budget` evidence; the waits the deadline ends say `deadline`. The `rate-budget` counts in the table above were taken before #356 and can include waits the deadline ended.

## Evidence

- `apps/server/test/permit-self-contention.test.ts`: one Check of 100 References through the real search composition on a fake clock, with fetch answered from the synthetic load fixtures. Green at the launch settings. The earlier settings are shown red in the in-memory permit model, which applies the earlier first-poll grant rule; the test does not run the earlier PostgreSQL code. The model is also red with three active References without first-come grants, and at ten with them.
- `apps/server/test/permit-queue.test.ts`: the PostgreSQL budget grants a freed permit to the earliest waiter and removes waiters that time out, are aborted or were left by a lost process. Under the earlier polling grants its ordering case would have failed only some of the time, so it guards the queue rather than reproducing #299.

## Note — 2026-12-08

[#450](https://github.com/jeffnawroth/source-taster/issues/450) removed the frozen Version 1 before launch. The former Version 2 contract is now the only public major and is served as `/v1` (ADR-0003, launch API amendment). The execution choice now depends on the bibliographic preview flag alone: with it, a permit wait the Reference deadline ends reports `deadline`; without it, the DOI tracer keeps its default pacing and reports `rate-budget`, as Version 1 did. The text above is kept as the record of the decision at the time.

## Note — 2026-12-22

The launch configuration keeps three active References per Check and paces its two CC0 search sources faster than the shipped defaults, inside ADR-0007's caps:

| Data source | Shipped default | Launch configuration | ADR-0007 cap |
| --- | --- | --- | --- |
| OpenAlex | 1 request/s, one connection | `intervalMs` 100, three connections | 25 requests/s |
| Crossref, single records | 5/s, one connection | `intervalMs` 125, three connections | 8/s, three concurrent |
| Crossref, searches | 1/s, one connection | `searchIntervalMs` 400, three connections | 2.5/s, three concurrent |

- **Why.** On the 267-record Development set with recorded latency, a run took about 1.6 s per Reference instead of about 2.9 s, and all 267 outcomes were identical. At the shipped defaults a list of 100 References would exceed the 180 s of FA-UEB-42. These are whole-run averages, not a measurement of one 100-Reference list; the load qualification ([#117](https://github.com/jeffnawroth/source-taster/issues/117)) measures that.
- **Bound.** One Check's own wait is at most 7.0 s on Crossref and 6.7 s on OpenAlex, below `maxWaitMs`. `permit-self-contention.test.ts` runs 100 not-findable References at this pacing without a `rate-budget` or `deadline` failure.
- **Crossref's polite pool.** The Crossref values exceed the public pool. The service therefore sends its contact (`SOURCE_TASTER_USER_AGENT_CONTACT`) to Crossref as a `mailto` in the User-Agent, and every public release is refused without a real contact.
- **Shipped defaults.** They stay at the public-pool values, because a self-hosted or development instance may have no contact.
- **Scheduling delay.** The service no longer waits 500 ms before each Reference by default (`SOURCE_TASTER_PLACEHOLDER_DELAY_MS`). The delay was a development aid.

## Note — 2026-12-24

[#524](https://github.com/jeffnawroth/source-taster/issues/524) gives a Crossref search a longer timeout than a DOI lookup and can give the two their own connections ([ADR-0007, amendment of 24 December 2026](0007-search-strategy-latency.md#2026-12-24-amendment-on-slow-and-rate-limited-crossref-searches)). The bound keeps its form with these changes:

- **Timeout.** `t` is the longest timeout of the source, for Crossref the 20 s of a search. Crossref's `maxWaitMs` is 45 s instead of 10 s.
- **Queue.** With `searchConcurrency`, Crossref has two lanes, one for searches and one for DOI lookups. Each has its own first-come queue and its own share of `concurrency`. Startup refuses a `searchConcurrency` that leaves no connection for DOI lookups. The rate-limit cooldown holds back both lanes. The consequence above that a DOI lookup can wait behind a search now applies only without `searchConcurrency`, and there the wait can last as long as the searches ahead of it.
- **Reservation.** A permit that is granted but not sent expires after at most 30 s, no longer after the whole Reference deadline. The reservation no longer shortens the request's own timeout.

| Active References | Crossref, shipped defaults (`t` = 20 s) | Against `maxWaitMs` 45 s |
| ---: | --- | --- |
| 3 | 1.1 + 2 × 20.1 + 0.3 = **41.6 s** | fits |
| 4 | 1.1 + 3 × 20.1 + 0.4 = 61.8 s | exceeds |
| 10 | 1.1 + 9 × 20.1 + 1.0 = 183.0 s | exceeds, and exceeds the Reference deadline of 120 s |

The launch configuration sets `searchConcurrency` 2 of its three Crossref connections. At its pacing the Crossref bound is 41.0 s, which replaces the 7.0 s in the note of 22 December. The bound assumes one connection, so it does not credit the second search connection. Cooldowns after a 429 stay outside it.

The worker records `/lifecycle-5` and `fifo-deadline-then-request-4`.

## Note — 2026-12-30

The [search by the whole Reference](0007-search-strategy-latency.md#2026-12-30-amendment-on-searching-with-the-whole-reference) ([#535](https://github.com/jeffnawroth/source-taster/issues/535)) lowers the Crossref searches per Reference from three to at most two, normally one. The bound above does not depend on that number: a Reference still has at most one call outstanding per Data source. Three active References and two concurrent Crossref searches stay.

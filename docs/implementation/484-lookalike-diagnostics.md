# Development replay diagnostics (#484)

Run inside `apps/server` with the same local PostgreSQL setup as the Quality gate. Use the private root that contains `development-set/{manifest,records,fixtures}.json` and the Quality gate configuration for the Data sources and search settings to replay.

```sh
pnpm --silent quality:gate diagnose \
  --root /absolute/path/to/private-root \
  --configuration /absolute/path/to/configuration.json
```

The command runs one parser pass through the verification service against the recorded responses. It reads a Development manifest and refuses held-out roots or aliases, including `reference-test-set`, `fa-erf-05-documents*`, `fa-erf-05-results` and `measurement-logs`. The Development directory and its three input files must reside directly under the private root.

Stdout contains JSON aggregates. The totals cover invented References that ended Not found and invented References with any red Verdict, real-correct false alarms as defined by the Quality gate, and falsified References that ended Correct. The source and pattern counts are broken down by truth class and observed Verdict. An invented DOI conflict or Mixed citation contributes to invented red detection and can also appear in the diagnostic because its Verdict differs from Not found.

Each Reference contributes at most one count to each source and pattern pair. Several pairs can apply to one Reference. A null source marks a Reference-level gap or a Verdict reason without source attribution. The report uses the chosen identity where available. For unresolved outcomes it uses the visible Candidate comparisons and Data source evidence. The verification outcome can leave several plausible Candidates without naming which one blocked absence, so treat unresolved rows as evidence to inspect.

Keep `lookalike-diagnostics-*.json` in the private root. It contains the dataset record IDs, Verdicts and pattern labels, with the run's code and input digests. Share only the aggregates. Exit 78 indicates a replay miss or an outcome that would invalidate a gate run, such as a persistent source failure. The diagnostic keeps those outcomes visible in the report. Resolve missing recordings before using the counts for a before-and-after comparison. Use the same Development data, recordings and configuration on both sides.

Real-response measurement still needs Development recordings for OpenAlex (key from #486) and arXiv. Under the [ADR-0006 amendment of 2026-12-13](../adr/0006-reference-test-set-quality-gate.md#amendment-13-december-2026-live-only-data-sources), Europe PMC, Google Books (key from #486) and Open Library are queried live and never recorded.

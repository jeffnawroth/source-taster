# Dependency review for the launch

Scope: everything that the website build uses and delivers, and the packages of the web app and the server that are released with it. The review was made by an agent. The Owner delegated technical decisions on 2026-12-06. It is not legal advice; the open legal questions below belong to the legal approval.

## Result

No known advisory affects a dependency that is delivered or that takes part in the build. No package has a licence that the repository does not allow. The review found no reason to hold back the publication.

| Check on `main` at `cc97bcd4`, 2026-12-29                       | Result                                                   |
| --------------------------------------------------------------- | -------------------------------------------------------- |
| Installed npm packages with a reviewed licence                  | 566, of them 105 at runtime                              |
| Selected native packages of the website build, x86_64 Linux     | 551, no licence issue                                    |
| Packages scanned with OSV-Scanner 2.7.0                         | 2,740                                                    |
| Advisories that affect a selected dependency                    | 0                                                        |
| Advisories in upstream lock files for code that is not selected | 84, all recorded                                         |
| Advisory databases                                              | npm 2026-12-29 01:04 UTC, crates.io 2026-12-28 22:48 UTC |
| Controls that must fail on a changed, missing or stale input    | all passed                                               |

Source: job `dependencies` of [CI run 52421952977](https://github.com/jeffnawroth/source-taster/actions/runs/52421952977). The job runs on every commit on `main` with a fresh database. A release needs a green run on its exact commit that is less than 24 hours old, so a new advisory stops it.

## Points looked at

- **Upstream findings.** The 84 occurrences come from complete upstream lock files that are scanned on purpose. The packages are not in the dependency selection for the build target. See [the consolidated qualification](../../../docs/implementation/115-consolidated-qualification.md).
- **Search.** Pagefind 1.6.0 replaced the GPL-3.0-only component of the browser WASM with an MIT one. See [the update](../../../docs/implementation/225-pagefind-1-6.md).
- **Source offer.** The website delivers the source and the notices of its native components, and the products link to the source of the running build (#270, #271).
- **Images of the host.** Every third-party image is pinned by digest and covered by the signed stack digest.
- **Frozen dependencies.** `main` takes no dependency update before the launch. An advisory that affects a selected dependency is the exception, and needs this review again.

## Left to the legal approval

Questions 1, 2, 4 and 5 in section 7 of [the licence inventory](../../../docs/implementation/254-licence-inventory.md): how prominent the source offer must be, the browser extension (not released at launch), the MIT branch of the contract packages, and the missing contributor agreement. They are part of the legal packet (#257).

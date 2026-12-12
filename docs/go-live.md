# Go-live boundary

Agreed with the owner on 2026-12-05 as part of the launch epic #70. This page says what must be done before go-live and what can wait. Without a fixed boundary, every round of implementing and testing would add new findings to the launch.

It does not replace #70. The epic's Further Notes already set the scope: must requirements are launch scope, should requirements get only their named hook, and deferred requirements are out. A failed qualification still never authorizes a silent fallback, a dropped mandatory Data source or a relaxed target. This page turns that scope into a yes/no test for each open issue and each new finding.

## Criteria

An issue is **go-live** when at least one answer is yes:

1. Does it trace to a **must** requirement in [`requirements-traceability.md`](requirements-traceability.md)?
2. Does it hold a mandatory **Q01–Q11 gate** that the release log ([#255](implementation/255-release-log.md)) has to record?
3. Would `apps/server/scripts/release-check.ts` still refuse without it?

The usual cases of these, each as a question. The G-IDs are shorthand: cite one when it fits, otherwise name the must requirement, Q gate or release check directly.

| ID | Criterion | Question |
| --- | --- | --- |
| G1 | Legal and tax | Do we need it to operate or sell lawfully? Apply the free-preview rules below to legal texts, withdrawal, cancellation (§312k BGB), e-invoicing, the AGPL source offer and Data source rights. |
| G2 | Security and data protection | Is an ASVS 5.0.0 L1 row not Pass? Is a retention period or GDPR duty of ADR-0005 or ADR-0012 broken? Is there an open runtime dependency alert of severity medium or higher? For launch this is stricter than ADR-0015, by owner decision. |
| G3 | Quality gate and activation | Is it needed so that #114 may activate a Measured configuration that passes the Quality gate? Since the [2026-12-12 Owner decision on #114](https://github.com/jeffnawroth/source-taster/issues/114#issuecomment-7656915395) this has no preview exemption: a remaining contract, right or key is a launch gate unless an explicit recorded decision drops the route ([ADR-0030](adr/0030-public-preview-launch.md)). |
| G4 | Payment and ordering | Would purchase, invoice, cancellation or Quota accounting be wrong without it? |
| G5 | Core flow | Does it reproducibly give users a wrong Verdict, a wrong Quota or lost data? Looks alone do not count. |
| G6 | Accessibility | Does a must surface miss WCAG 2.2 AA? Whether the BFSG applies is a question for #257, not for this test. |
| G7 | Release and operations | Is it needed for deploy, backup and restore, the status page, store submission, key custody or the release-order constraint recorded on #255? Is a required CI check on `main` permanently red? |

Two rules set with the owner on 2026-12-05:

- **Design fidelity.** For go-live, each failing state family is either fixed or recorded by the owner as an accepted deviation. Exceptions are deviations that change meaning, accessibility or legal text: those are fixed. Pixel accuracy beyond that, and running fidelity in CI (#363), are post-launch.
- **Flakes.** A flaky test is go-live only when a product defect may be behind it (then it is triaged under G2, G4 or G5), or when it keeps a required check from passing reliably enough to release. A failure that passes on rerun and shows no product defect is post-launch.

Everything else is **post-launch**: should features beyond their hook, convenience features, polishing, extra test coverage that proves no gate, and internal tooling.

## Labels and milestone

Both repositories (`source-taster` and `source-taster-service`) use the same labels:

| Label | Meaning |
| --- | --- |
| `go-live` | Meets a criterion above. Also in the **Go-Live** milestone. |
| `post-launch` | Meets none. Not in the milestone. |
| `ready-for-agent` with `go-live` | An agent can do the next step. |
| `ready-for-human` with `go-live` | The owner has to act next: a decision, an account, a contract, a signature or a human review. |

Every open issue except #70 carries exactly one of `go-live` and `post-launch`. The live list is the source of truth: filter by `label:go-live` or open the Go-Live milestone. This page records no counts, because they change with every closed issue.

When an issue is only partly launch-critical, split it: the go-live part gets its own issue, and the rest stays `post-launch`.

## New findings

A new finding is `post-launch` by default. It becomes `go-live` only when its issue names the criterion (G1–G7, or must requirement, Q gate or release check) and says in one line why it applies. This includes findings made while working on a go-live issue. The owner decides disputed cases. The agent rule is in [`agents/go-live.md`](agents/go-live.md).

## Private content

The private service and the qualification datasets stay private. Public issues and this page carry only aggregates and references such as `source-taster-service#72`. They never describe private gaps.

## Launch path: free launch after the Quality gate

Decided on #114 on 2026-12-06 as a public preview ([ADR-0030](adr/0030-public-preview-launch.md)) and amended by the [2026-12-12 Owner decision on #114](https://github.com/jeffnawroth/source-taster/issues/114#issuecomment-7656915395) ([#480](https://github.com/jeffnawroth/source-taster/issues/480)). The product launches free, on a single EU host ([#458](https://github.com/jeffnawroth/source-taster/issues/458)), only after #114 activates a Measured configuration that passes the Quality gate. The quality exemption of the preview is revoked; G3 applies in full.

Apply these free-launch rules to the must, qualification and release checks above:

- **Deferred until the Activate paid Plans Trigger:** G1 work required for selling (sales withdrawal and cancellation, specialist legal and tax review, e-invoicing and payment qualification) is `post-launch`, including related G4 and Q05 work. It becomes `go-live` again before activation. See the [payment change request](requirements-specification.md#free-public-preview-change-requests).
- **Still go-live:** legal notice, privacy notice and terms with generator-cross-checked Operator approval, the consumer-law check before omitting the withdrawal page, applicable privacy and licence duties, and the G7 single-host deployment and recovery evidence. Other agent-doable work stays `go-live` where a criterion applies.

The guards refuse a source or AI route without a rights record and refuse a public release without a passed Measured configuration. The `public-preview` profile remains only for non-public pre-launch runs on the real host.

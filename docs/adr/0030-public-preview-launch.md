---
status: accepted
---

# Launch as a public preview until a Measured configuration passes

[#114](https://github.com/jeffnawroth/source-taster/issues/114) found that no configuration that can be measured today passes the Quality gate. The one already measured reached 24.7 % invented-source detection (target 95 %) and 93.4 % detection (target 98 %). A Development-set counterfactual showed that even with OpenAlex and every structuring repair, invented detection stays below its target (ceiling 75/83, target 79/83). The remaining steps depend on third-party contracts, rights and keys whose lead time the project cannot shorten. #70 forbids a silent way out, so this ADR records a change request against requirements v3.4.

The owner delegated this decision to the agent on 2026-12-06. It was taken on #114 (path C, a public preview, with path A in parallel) and becomes effective when this ADR is merged.

## Decision

Amended by [#458](https://github.com/jeffnawroth/source-taster/issues/458). The free preview keeps running costs within €20 gross per month and makes the Owner’s decision to activate paid Plans a separate Trigger from the end of the quality preview.

1. **The product launches as a free public preview.** Verdicts are computed exactly as today. The development-preview notices (`skeleton_notice`, `doi_uncalibrated`) stay in both languages. `skeleton_notice` changes only where a public preview makes it untrue: it now opens "Public preview" instead of "Development preview" and ends "Accuracy has not been measured" instead of "No public service is available" ([#404](https://github.com/jeffnawroth/source-taster/issues/404)). `doi_uncalibrated` changes only its label, "Public preview:" instead of "Development preview:", so one screen names the product state once ([#416](https://github.com/jeffnawroth/source-taster/issues/416)).
2. **No quality claim.** No store listing, website page, sales copy or release image claims a detection rate, accuracy or quality certification. Every release imagery claim stays `qualified: null`.
3. **Deferred to the end of the preview:** every must requirement whose remaining step is a third-party contract, right or key, or the Quality gate itself:
   - AI extraction: FA-STR-02, FA-STR-03 and FA-UEB-12 ([#159](https://github.com/jeffnawroth/source-taster/issues/159));
   - the §7 sources that need rights or keys, with the book and web routes of FA-SUC-01: Semantic Scholar ([#136](https://github.com/jeffnawroth/source-taster/issues/136)), book catalogs ([#138](https://github.com/jeffnawroth/source-taster/issues/138)), web pages and Internet Archive ([#140](https://github.com/jeffnawroth/source-taster/issues/140)), OpenAlex ([#390](https://github.com/jeffnawroth/source-taster/issues/390));
   - the Measured configuration: FA-BTR-05, FA-UEB-30 and the release part of FA-ABG-15 ("uncalibrated configurations can be neither released nor activated"). The preview releases the current uncalibrated configuration, and the `doi_uncalibrated` notice says so. Activation stays forbidden: nothing is activated as a Measured configuration until it passes (#114).

   References these routes would cover end Not verifiable. That is truthful, not a wrong Verdict.
4. **Review before paid Plans.** The free preview requires the legal notice, privacy notice and terms with a dated Operator approval cross-checked against a named generator. Keep the withdrawal page and state that nothing is sold unless a recorded consumer-law check establishes that it can be omitted. Specialist legal and tax review must be complete before paid Plans. The other launch duties still apply, including accounts, accessibility, security, FA-ERF-05 and the live fifty-Check load report.
5. **Trigger: activate paid Plans.** The Trigger occurs when the Owner decides to begin offering paid Plans or Check packs. The payment musts in FA-KTO-20–28 (including the invoice and VAT provisions in FA-KTO-24) and FA-ERW-06 are Deferred until then. FA-KTO-25 keeps its existing organisation Trigger for domestic business e-invoicing operation. Before selling, complete lawyer-reviewed texts, tax-adviser review, trade registration, payment-provider and e-invoicing qualification, and name a deputy. See the [requirements change requests](../requirements-specification.md#free-public-preview-change-requests) and jeffnawroth/source-taster-service#101.
6. **The release guard enforces this.** The named preview profile (#404) enforces the Deferred route boundary and accepts the free-preview legal approval. It refuses when:
   - a notice is missing;
   - a claim is qualified;
   - a source or AI route is enabled without recorded rights or a contract;
   - the load report fails.

## How the preview ends

Path A continues in parallel. A Measured configuration that passes the Quality gate is activated through #114. Then [#222](https://github.com/jeffnawroth/source-taster/issues/222) retires the notices, [#223](https://github.com/jeffnawroth/source-taster/issues/223) qualifies the imagery claims, and the preview profile is removed. Each deferred source or AI route joins the preview only through its own issue, with its rights or contract recorded.

## Considered options

- **A. Complete and re-measure before launch.** Rejected for the launch date, kept as the parallel path. On today's evidence it cannot reach its invented-detection target, and its timing depends on third parties.
- **B. Reduce the declared scope to identifier-bearing articles.** Rejected. It needs a new scope, a new target and a new pre-registration, so it costs nearly as much as A. It also drops invented References without identifiers, the product's core case.

## Consequences

- Release and runtime opt in separately: `release-check --profile public-preview` reviews the release; `SOURCE_TASTER_LAUNCH_PROFILE=public-preview` permits the hosted web and worker to serve the uncalibrated configuration without selecting a Measured configuration (#409). Both guards share the deferred-route list. The runtime mode is removed with the release profile when #114 ends the preview.

- In [`go-live.md`](../go-live.md), items that are go-live only through G3 and fall under the boundary rule in decision 3 no longer block launch; they end the preview instead. Agent-doable work, and items another criterion marks go-live, still block launch.
- The Owner provisions the preview accounts and approves the free-preview texts. The sales contracts and adviser reviews belong to the paid Plans Trigger.
- The product claims less until A completes, and the notices say so in every surface.
- Plan and check-pack offers follow decision 5 at runtime ([#431](https://github.com/jeffnawroth/source-taster/issues/431)). The hosted web app and the hosted extension read the service's public commerce catalog (`GET /v1/commerce/catalog`) anonymously, once per page load or panel open. They offer Plans and check packs only while the catalog lists a check pack or a Pro offer. An empty catalog, unconfigured commerce or a failed read means the Quota and History copy states the fact and offers nothing. Going paid or free needs no client release. The service answers the catalog read to any origin without credentials, so no web or extension origin, including Firefox's per-install `moz-extension://` origins, needs to be on the commerce `allowedOrigins`.
- Bibliography detection (FA-ERF-05) is not deferred, but its held-out measurement passed only for DOCX ([#383](https://github.com/jeffnawroth/source-taster/issues/383)). The preview names that limitation where the user reviews the Bibliography selection: references are found less reliably in PDFs and pasted text than in DOCX. Accepted input is not narrowed.
- Reversible until launch: choosing A or B instead means reverting this ADR, #404 and the go-live boundary. No Verdict behaviour depends on it.

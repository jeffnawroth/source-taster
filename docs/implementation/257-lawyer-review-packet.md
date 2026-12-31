# #257 (Q05): lawyer review packet and the improved legal drafts

Part of #70. This is the agent part of the legal review that Q05 in the [technical concept](../technical-concept.md) requires. It does two things: it brings the eight legal drafts to a state a specialist can review, and it collects every question that only a lawyer can answer, with the withdrawal function first. The free public preview launches on an [Operator approval](257-owner-approval-de.md); the lawyer review comes before paid Plans ([ADR-0030](../adr/0030-public-preview-launch.md)). It is not legal advice. Every text stays `"status": "draft"` with `approval: null`, and no review in `apps/website/publication.json` is set.

## What changed in the repository

| Change                                                                                                                                  | Why                                                                                          |
| --------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| New version `draft-2026-12-29.1` for `legal-notice`, `privacy`, `terms` and `withdrawal`, in `de` and `en` (8 files). | The earlier drafts described paid Plans, the extension, AI extraction and a different host. The new ones describe only the free public preview. |
| New version `draft-2026-12-30.1` of `privacy` in `de` and `en` (#535). | A search now sends the text of the Reference instead of single fields. The data-source and transfer paragraphs say so, and ask people not to add personal notes to a Reference. |
| `apps/website/publication.json` points every document at its newest version. | Version files are immutable, so a new version is the only way to change the text. |
| All earlier versions are kept unchanged and stay addressable. | Earlier references to them must keep working. They are the starting point for the paid Plans texts. |

Not changed: `reviews.*` (all `null`), `domain`, `supportAddress` and the seller fields (all `null`). The publication gate (`pnpm --filter @source-taster/website publication:check`) therefore still refuses to publish, which is intended. No seller, address, price, register number or provider contract was invented. Every missing value is a bracketed placeholder in the text.

### Placeholders

The English legal notice and privacy policy carry the same placeholders in English words. The guard does not reject brackets, so search the final files for `[` before the approval.

| Placeholder | Documents | Who supplies it |
| --- | --- | --- |
| `[Vor- und Nachname]` | legal notice, privacy | Owner |
| `[Straße, Hausnummer, Postleitzahl, Ort, Land]` | the same | Owner |
| `[Name, Anschrift und Website der Aufsichtsbehörde]` | privacy | follows from the address; the agent looks it up |

## How the drafts answer the #253 findings

| Finding | Where it is answered                                                                                                      |
| ------- | ------------------------------------------------------------------------------------------------------------------------- |
| F-1     | Privacy covers controller, scope, page requests, abuse protection, Guest, Account, browser storage, Checks, History, data sources, hosting, backups, mail, support, transfers, retention and rights. |
| F-2     | A data-source paragraph names the recipients, what they receive, their country, and that they are independent recipients, not processors. |
| F-3     | The texts name Hetzner (server), Scaleway (backups, mail), Better Stack (monitoring, status page), Cloudflare (DNS) and Apple (support mailbox), and state the 24 h and 30 day periods. They say that technical logs can contain an IP address. |
| F-4     | Not in the text: AI extraction is not offered at launch.                                                                  |
| F-5     | Not in the text: nothing is sold at launch.                                                                               |
| F-6     | A backup paragraph states 6-hourly exports, 13 days of lock and 14 days at most, and says that deletions are repeated after a restore.          |
| F-7     | Each section states its period. A retention paragraph gives the criteria where no fixed period exists.                                                                         |
| F-8     | Site and web app storage are stated separately. The extension is not part of the launch.                                                                 |
| F-9     | Support keeps the 12 month rule and names Apple iCloud as the mailbox.                                                            |
| F-10    | Paragraphs on rights, objection and complaint, with placeholders for controller and authority. No data protection officer is named.                                                 |
| F-11    | The withdrawal page says that nothing is sold and that an informal e-mail is enough. It claims no withdrawal function.                         |

One fact from the code that the draft does not need to hedge: the abuse limiter in `apps/server/src/abuse/origin.ts` stores a keyed hash of a truncated address prefix per time window, not a raw IP address. The privacy text says so. This holds only while the deployed IPv4 prefix is shorter than 32 bits.

## Free public preview: basis of the texts

Collected on 2026-12-29. The texts contain no links to these sources. Not opened: the two Scaleway pages (HTTP 403), the Hetzner account page (needs a login) and the court cases on Decision (EU) 2023/1795, which are known only from search results. Of that decision only recitals were read, not Article 1. § 18 MStV and Article 13 GDPR ([gdpr-info.eu](https://gdpr-info.eu/art-13-gdpr/)) were read in copies, not at the official source.

### Withdrawal decision

**Decision: keep the page, sell nothing, and accept an informal withdrawal by e-mail.** This continues the [#466 decision](466-free-preview-withdrawal.md).

- [§ 312 (1a) BGB](https://www.gesetze-im-internet.de/bgb/__312.html) applies the consumer contract rules when a consumer provides personal data instead of a price. Its second sentence excepts data that the trader processes only to perform its obligations or to meet legal requirements.
- For the exception: the launch has no analytics, advertising, profiling, training use or sale of data. The Guest identifier, Account, Quota and Check data serve the Check itself.
- Against certainty: abuse counters, security events, monitoring and backups rest on legitimate interests. They protect the service, but a court could see a purpose beyond performance. History rests on consent, though it is a function the user asks for.
- So the texts do not say that no right of withdrawal exists. The page leaves statutory rights untouched. Not covered: if the exception fails, the statutory instructions and the [§ 356a BGB](https://www.gesetze-im-internet.de/bgb/__356a.html) function are missing. The Operator accepts that risk with the approval.

### Legal sources

| Topic | Source | Use in the texts |
| --- | --- | --- |
| Provider identification | [§ 5 DDG](https://www.gesetze-im-internet.de/ddg/__5.html) | Name, address, e-mail. VAT ID, business ID, register and licensing authority only if the Owner has them. |
| Editorial responsibility | [§ 18 MStV](https://lxgesetze.de/mstv/18) (secondary copy) | Paragraph 1 is covered by the legal notice. Paragraph 2 covers journalistic offers, which the site is not. |
| Consumer arbitration | [§ 36 VSBG](https://www.gesetze-im-internet.de/vsbg/__36.html) | Statement kept although traders with ten or fewer employees are exempt from it. |
| Information duties | [GDPR](https://eur-lex.europa.eu/eli/reg/2016/679/oj), Art. 13 and 14 | Structure of the privacy text. |
| Browser storage | [§ 25 TDDDG](https://www.gesetze-im-internet.de/ttdsg/__25.html) | Paragraph 2 no. 2, strictly necessary. |
| Digital products for data | [§ 327 BGB](https://www.gesetze-im-internet.de/bgb/__327.html) | Statutory rights stay untouched in the terms. |
| Liability | [§ 309 BGB](https://www.gesetze-im-internet.de/bgb/__309.html) no. 7 | Standard clause without further exclusions. |
| Transfers to the USA | [Decision (EU) 2023/1795](https://eur-lex.europa.eu/eli/dec_impl/2023/1795/oj) | In force. The General Court dismissed the challenge T-553/23 on 3 September 2025; the appeal C-703/25 P was pending when last checked. |

### Provider terms

| Provider | Contract and transfer source | Open |
| --- | --- | --- |
| Hetzner | [Contract in the customer account](https://accounts.hetzner.com/account/dpa), [data protection help](https://docs.hetzner.com/de/general/company-and-policy/data-protection-at-hetzner/) | Owner concludes it. The form first asks for the types of data and the groups of persons; the checklist has the answers. |
| Scaleway | [Contract download](https://www.scaleway.com/en/docs/account/how-to/download-scaleway-contracts/), [subprocessors](https://www.scaleway.com/en/subprocessorlist/) | Owner files it. |
| Better Stack | [DPA](https://betterstack.com/dpa) | Whether it binds free accounts without a further step; data location; DPF listing. |
| Cloudflare | [Customer DPA](https://www.cloudflare.com/cloudflare-customer-dpa/) | DPF listing. |
| Apple iCloud | [Terms](https://www.apple.com/legal/internet-services/icloud/de/terms.html), [privacy policy](https://www.apple.com/legal/privacy/de-ww/) | Terms describe private use. No Art. 28 GDPR contract found. The checklist recommends another mailbox. |
| Google Books | [Google transfer frameworks](https://policies.google.com/privacy/frameworks) | Independent recipient. |
| Crossref, OpenAlex | [Crossref privacy](https://www.crossref.org/operations-and-sustainability/privacy/), [OpenAlex privacy](https://openalex.org/OpenAlex_privacy_policy.pdf) | Independent recipients, no adequacy basis found. |
| Open Library, doi.org | Privacy pages were not retrievable | Independent recipients. |

### How the facts are recorded

- `domain` is the full HTTPS origin and `supportAddress` is `support@` plus its host name. Both are still `null` and belong to the facts.
- `seller.name`, `seller.address` and `seller.country` repeat the legal notice. `seller.legalDetails` must not be empty. Without a VAT ID, business ID or register entry it says so, for example "Natural person, no register entry, no VAT ID". The value is not shown on the site, but it is public in the repository.
- The setup assistant (#258) keeps the Owner's name and address on the Owner's computer. Putting them into the text files and `publication.json` publishes them in the git history for good. The Owner decides on the address before that.
- The version id is shown on the page. Give the approved text a final id without `draft-`.
- Order: facts, website copy, final id with `status: "approved"`, digest, approval, then the five reviews. The legal digest covers the status and the text.
- The review digest covers much more: `src`, `content`, `scripts`, `qualification` and `public` of the website, its `package.json`, `astro.config.mjs`, `hosting.ts`, `claims.json` and `publication.json` without the reviews, the website recipe, and shared design tokens, UI files, messages, brand files and release imagery (`reviewDigest` in `apps/website/scripts/publication.ts`). Any later change to these inputs closes the gate, also an unrelated merge. Freeze them from the reviews to the launch.
- Evidence files must lie inside `apps/website`. Put them outside the five digested directories, for example in a new `apps/website/evidence/`, or create them before the digest is computed.
- `reviews.legal` rests on the Operator approval. The agent prepares `claims`, `dependencies` and `accessibility` with evidence. A human does `translation`. `reviews.dependencies` was left open in [validation 115](../validation-115.md) because the dependency graph was not cleared.

### To confirm before the Operator approval

The agent confirms these. The first five concern `jeffnawroth/source-taster-service`, which was not read for the texts.

1. A session ends after 7 days without use and after 30 days at the latest. A sign-in code works once and for five minutes.
2. Security events there are deleted after 30 days and hold no full IP address.
3. No log there contains sign-in codes, e-mail addresses or message bodies.
4. People can delete their Account themselves on the Account page, which the web app links to, and the Operator can delete it on an e-mail request. Only the random Owner identifier, the deletion time and content-free entries remain.
5. How long Quota records of Guests and deleted Accounts are kept. The text gives criteria only.
6. The IPv4 prefix in `/etc/source-taster/abuse-origin.json` on the server is shorter than 32 bits, for example 24. The [abuse handoff](100-private-abuse-handoff.md) requires 1 to 31, but `apps/server/src/abuse/origin.ts` also accepts 32, and with 32 the privacy text is wrong. No launch value is in the repository.
7. The server is in Germany. The setup branch and the example configuration name different German locations.
8. All new DNS records are "DNS only": `app`, the private service host and the `mail` records, and the apex from launch day on. The name of the service host is not in this repository.
9. No monitoring, log or telemetry service beyond the named providers receives data.

### Legal points that stay uncertain

- The § 312 (1a) exception above, and whether the page title "Widerrufsbelehrung" fits a page without statutory instructions.
- Art. 49 (1)(b) GDPR for Crossref, OpenAlex and Open Library. The EDPB reads the derogation narrowly, for occasional transfers. It also does not cleanly cover the data of authors, who are not a party to the contract.
- Since #535 the whole Reference text goes to Crossref and Google Books, and its words go to OpenAlex and Open Library. Free text can hold more personal data than single fields.
- Art. 6 (1)(b) GDPR for queries and Art. 14 information to named authors through the website only.
- Content-free Check entries, deletion markers and Quota records have no fixed deletion period (Art. 5 (1)(e) GDPR).
- Apple as mailbox provider without an Art. 28 GDPR contract. The Owner decided on 29 December 2026 to keep this mailbox for the launch.
- E-mail as the only fast contact under § 5 DDG.
- Inclusion of the terms ([§ 305 BGB](https://www.gesetze-im-internet.de/bgb/__305.html)): the web app links them but does not point to them at the start of a Check or at sign-in.
- Business users: the terms offer no Art. 28 GDPR contract and ask users not to submit data that needs one.
- No minimum age, no precedence of one language, and a 14 day notice period for the Operator.

## Primary-source check

Checked on 2026-11-20.

| Statement relied on                                                                                                           | Source read                                                                  | Result                                                                                         |
| ----------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| § 356a BGB: a "Vertrag widerrufen" function (or an equally clear label) on the online interface, available through the whole withdrawal period; the consumer gives or confirms name, contract identification and the electronic means for the receipt; a second function (for example "Widerruf bestätigen") submits it; the trader sends a receipt on a durable medium without delay, with the content, date and time of receipt; a withdrawal sent through the function counts as received in time. | gesetze-im-internet.de, § 356a BGB (read as a summary of its five paragraphs) | Confirmed.                                                                                      |
| Art. 246a § 1 (2) EGBGB requires the withdrawal information to cover, where it applies, the existence and placement of the § 356a function. | gesetze-im-internet.de, EGBGB (text search of the full page)                | Confirmed. The withdrawal text must say so once the function exists.                           |
| § 312k BGB: button "Verträge hier kündigen", confirmation page, final button "jetzt kündigen", immediate text-form receipt with time and end date. | gesetze-im-internet.de, § 312k BGB                                           | Confirmed. This matches FA-KTO-27 in ADR-0009.                                                 |
| § 5 (1) DDG: items 1 to 8 (name and address, fast electronic contact, authority, register, profession, VAT ID, liquidation, media). | gesetze-im-internet.de, § 5 DDG                                              | Confirmed. The notice follows items 1 and 2.                                                   |
| § 36 VSBG: duty to state willingness to take part in consumer arbitration, with a size exemption for the first item only.      | gesetze-im-internet.de, § 36 VSBG                                            | Confirmed. The notice states that the Operator does not take part.                                             |
| The EU online dispute resolution platform was discontinued: Regulation (EU) 2024/3228 repeals Regulation (EU) No 524/2013 from 20 July 2025. | Search results summarising the regulation and Commission notices (secondary) | Consistent across sources. The EUR-Lex text was not retrievable with the tooling used, so the lawyer should confirm. The notice contains no link. |
| Directive (EU) 2023/2673 adds Article 11a to Directive 2011/83/EU, transposition by 19 December 2025, application from 19 June 2026. | Law-firm and compliance-vendor summaries (secondary). EUR-Lex was not retrievable. | Consistent across sources, not read in the primary text. § 356a BGB itself was read in the primary text. |

## Questions for the lawyer, in order

These questions prepare paid Plans. "Draft" in sections 2 to 6 means the paid Plans wording in `draft-2026-11-20.1`, not the launch texts.

### 1. The online withdrawal function (change-request candidate C05)

The facts. § 356a BGB is law since 19 June 2026 ([ADR-0019](../adr/0019-transactional-email-catalog.md#withdrawal-function-change-request-candidate)). The requirements specification v3.3 does not contain the function, so nothing implements it. [ADR-0019](../adr/0019-transactional-email-catalog.md) reserves only the receipt e-mail. The cancellation route of FA-KTO-27 (§ 312k BGB) is a different route and does not satisfy § 356a. Only the client can adopt the function, through a new specification version.

Questions:

1. Does § 356a BGB apply to each offering: Pro, a Check pack, and any contract where the consent at ordering later makes the right lapse? How long must the function stay available for a contract whose service has started with consent?
2. Is a function that lives in the private purchase service, reachable from the public site and from the signed-in web app, enough? Must it work without a login, as the cancellation route does?
3. Is the data the function may ask for limited to name, contract identification and the receipt channel, so that the Account e-mail and an Order number are the proper identifiers?
4. What must the receipt say beyond content, date and time, and may it be the e-mail reserved in ADR-0019?
5. Please confirm that the withdrawal text must mention the existence and placement of the function (Art. 246a § 1 (2) EGBGB) and give the wording.

Engineering position: adopt it before paid Plans. The agent does not decide this and the drafts do not claim the function exists.

### 2. Withdrawal instructions and model form

The draft follows the structure of the statutory model: the fourteen-day right, how to exercise it, consequences, the payment for a service that started during the period, and the model form. Questions: is the wording acceptable for a service contract with digital delivery, and which exact model text (Anlage 1 and Anlage 2 to Art. 246a EGBGB) must be copied? Which variant covers Pro that is charged only at activation (ADR-0009), and which covers a Check pack charged at ordering and refunded in full on withdrawal before activation?

### 3. Consent, early start and loss of the right

ADR-0004 and ADR-0009 make an immediate start depend on a separate, unticked consent with an acknowledgment of the effect on the withdrawal right. Is the planned consent text, which Source Taster stores as a versioned record bound to the Order, legally sufficient, and when exactly does the right lapse for a recurring Pro subscription, a Check pack and AI extraction that has been used? The draft terms and instructions leave the wording to the reviewer.

### 4. Legal notice

Is the e-mail address alone a sufficient fast electronic contact? Is there a supervisory authority or regulated profession? What is the right statement under § 36 VSBG, and does the size exemption apply? Does one notice serve the site, web app, extension, API and purchase pages?

### 5. Privacy information

- Roles and legal bases for each activity: Account and Quota (contract), security events and limiter counters (legitimate interest), invoices (legal obligation), support, and AI extraction.
- Are the independent data sources (table 4 of [#253](253-provider-register.md)) recipients that must be named, and what transfer safeguard applies to each in the United States and the United Kingdom?
- Is an AI provider that receives Reference text a processor, and what must its contract state?
- How does Art. 17 GDPR meet a 312 hour Object Lock export, and is a 14 day backup statement enough?
- Which statements are needed for the cookie, the Guest browser storage and the extension storage, and does the Firefox manifest declaration need to appear in the text?
- Is the keyed hash of a truncated address prefix in the abuse limiter personal data, and does the text need to say so?
- Does keeping invoices for 8 years after Account deletion need a separate legal basis statement?

### 6. Terms

Liability and warranty clauses, the clause on changing quotas and scope (ADR-0004 FA-KTO-10), the lapse of the paid remaining term on Account deletion without a pro-rata refund (marked "needs legal review" in ADR-0004), business customers if they are served, governing law, jurisdiction and the dispute-resolution statement.

### 7. Licences (from [#254](254-licence-inventory.md))

1. Does a server that combines AGPL-3.0-or-later citeproc-js with first-party code require an AGPL §13 offer to every remote user even though the owner holds the copyright in the first-party code? Is a link to the source of the running build, shown in the web app, the extension and the website, a sufficient "prominent offer" (#270)?
2. For the extension, which §6 route do the project and the browser stores allow? Is §6(d) together with the store listing text sufficient?
3. Resolved by #280 (2026-11-26), no longer a question. The website now ships Pagefind 1.6.0, whose browser WASM uses `hifijson` 0.5.0 (MIT) instead of the GPL-3.0 `pagefind_microjson`, so no GPL-3.0 §6 offer for the WASM is needed. The original question was whether the Pagefind source package was a sufficient GPL-3.0 §6 offer while Pagefind 1.5.2 was shipped, and whether the manifest-versus-header mismatch mattered (#225).
4. Is it correct that the private service, which depends only on the dual-licensed contract packages under MIT, is not a work based on the AGPL program?
5. Does the missing CLA make the MIT branch of the contract and token packages unsafe to rely on until #207 is resolved?

### 8. Paid public preview (from [#114](https://github.com/jeffnawroth/source-taster/issues/114), [ADR-0030](../adr/0030-public-preview-launch.md))

The product launches as a public preview. The development-preview notices stay in both clients, and no store listing, website page or sales copy claims a detection rate, accuracy or quality certification. Is selling paid Plans during that preview acceptable? If so, what must the terms, the order flow and the listings say about the preview status? The preview launches free, so this is a question for the Activate paid Plans Trigger.

## Materials to hand over

- This note, the eight launch texts (`draft-2026-12-30.1` for `privacy`, `draft-2026-12-29.1` for the others, or their approved successors) and the eight `draft-2026-11-20.1` files with the paid Plans wording.
- [#253 register](253-provider-register.md) of providers, locations and transfers, with findings F-1 to F-11.
- [#254 licence inventory](254-licence-inventory.md).
- [ADR-0004](../adr/0004-owner-plan-quota.md), [ADR-0009](../adr/0009-payment-provider-tax-model.md), [ADR-0012](../adr/0012-hosting-operations.md), [ADR-0019](../adr/0019-transactional-email-catalog.md) and [ADR-0020](../adr/0020-website-documentation-help.md).

## What stays with a human

- Choosing and instructing the lawyer, and receiving their answers. No provider, lawyer or person was contacted for this note.
- Supplying the seller identity, domain, support address, prices and provider contracts that the placeholders stand for.
- Deciding whether to adopt the withdrawal function (question 1) through a new specification version.
- Approving the launch texts. The agent records the approval as described in the [checklist](257-owner-approval-de.md). Until then the publication gate stays closed.
- A human translation review of the German and English drafts (`reviews.translation`).

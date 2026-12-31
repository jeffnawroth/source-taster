# #253 (Q09): provider, purpose, location and transfer register

Part of #70. This is the FA-UEB-13 register that [ADR-0012](../adr/0012-hosting-operations.md) requires, built from the accepted ADRs and from what the
code in this repository actually sends. It also lists where the current
privacy drafts disagree with that reality. It is an engineering input for the
legal review in #257, not legal advice and not a record of signed contracts.

The free public preview uses the infrastructure marked for preview below ([#458](https://github.com/jeffnawroth/source-taster/issues/458)). Commerce processors and the invoice archive are for the Activate paid Plans Trigger. Scalingo is for the managed-platform Trigger in [ADR-0012](../adr/0012-hosting-operations.md#amendment-458-free-public-preview).

## How to read this register

- **Status** says how firm a row is. `selected` means an accepted ADR names the
  provider. `candidate` means the provider is an ADR option, or the only
  option the ADR leaves open, and its contract is not signed. `implemented`
  means this repository contains the code that talks to it. `not selected`
  means the decision is still open.
- **Contract** is `none signed` for every row. No agent can sign, and every
  row stays an owner or lawyer gate until the DPA, the terms and the transfer
  mechanism have been read and accepted by a person. The register records
  what to ask for; it never claims a mechanism is in place.
- **Location** is what the ADR or the code states. A provider's corporate
  parent and support-access location can differ from the data location. FA-UEB-13 and ADR-0021 require both to be named before launch. Rows marked
  `confirm at signing` have not been checked against the provider's current
  published terms in this document.
- Private-service behaviour is cited by repository name and file path only
  (`jeffnawroth/source-taster-service`). Nothing from that repository is
  copied here.

## 1. Infrastructure and processors

| #   | Provider                                           | Role / purpose                                                                                                               | Personal data it can touch                                                                                                                                            | Location                                                                                            | Transfer basis to obtain                                                                                                         | Status                           | Gate                                                                       |
| --- | -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- | -------------------------------------------------------------------------- |
| 1 | Scalingo, `osc-fr1` | Managed hosting for both programs and PostgreSQL 18 (ADR-0012). | Account email, sessions, Owner, Quota, Orders when offered, History, transient Check content, abuse-limiter counters and security events. | Paris, France. | Confirm support or control-plane access from outside the EEA. | after Trigger (managed platform) | #116, Operator reviews DPA and access locations before activation. |
| 2   | Scaleway Object Storage (`fr-par`)                 | Encrypted 6-hourly database exports with Object Lock COMPLIANCE (312 h), plus a separate invoice-archive bucket (8 years) after the paid Plans Trigger.   | Encrypted database export from the active host. Invoice archive: invoice PDFs and e-invoices with buyer name, address and VAT ID.                                            | Paris, France (`https://s3.fr-par.scw.cloud`)                                                       | None for location. Backup content is encrypted to an offline RSA-3072 key, so the provider cannot read it.                       | selected, contract none signed   | #116, #258 wizard                                                          |
| 3   | Scaleway Transactional Email (TEM)                 | Sends the closed set of transactional e-mails (ADR-0019). Provider-neutral SMTP. Preview uses the free allowance.                                             | Recipient address, language, sign-in code (body only), order and invoice content after the paid Plans Trigger, DPA receipt and subprocessor notice. Never References or Check content.                | France (confirm sending infrastructure at signing)                                                  | None expected for location. Confirm.                                                                                             | selected, contract none signed   | #116, #258 wizard (sender subdomain, SPF, DKIM, DMARC)                     |
| 4   | Scaleway Cockpit | OpenTelemetry logs, traces and metrics (ADR-0012). Not used at launch: the launch code has no exporter. | Nothing at launch. If enabled later: content-free operational telemetry, no IP address beyond what the limiter design allows, no References, no tokens. | France | None expected for location. | not used at launch, contract none signed | Name it in the privacy text before it is enabled (#116) |
| 5   | Clever Cloud, Paris                                | Cold fallback only. PostgreSQL 18, deploy scripts, runbook. No resources run there until needed.                             | Nothing while idle. After a failover: the restored data from the active host.                                                                                                         | Paris, France                                                                                       | None for location.                                                                                                               | selected (fallback), none signed | #116, DPA before any failover use                                          |
| 6   | Better Stack, Inc. (free tier) | Availability probes of the deep-health endpoints every 3 minutes, and the public status page. ADR-0012. | Probes: content-free request metadata. Status page: IP address and browser details of its visitors. Alert contacts (e-mail, phone) of the Operator and, when appointed, the deputy. | Seat: Delaware, United States. Data location: confirm with the provider. | [DPA](https://betterstack.com/dpa) with standard contractual clauses; Data Privacy Framework. Confirm the listing and that the DPA binds a free account. | selected, contract none signed | Owner, see the [approval checklist](257-owner-approval-de.md) |
| 7   | GitHub (GitHub Actions, repository, GitHub Issues) | CI and the protected deploy environments. ADR-0012 states CI processes only test material.                                   | Repository content, workflow secrets, commit author metadata, issue text, deploy approval. No customer data.                                                          | confirm at signing                                                                                  | Transfer basis for GitHub account data of the owner and contributors. Not customer data.                                         | in use                           | Owner (contributor and owner data only)                                    |
| 8 | Apple iCloud Mail (Custom Email Domain) | Existing mailbox for `support@sourcetaster.com`, the monitored Reply-To for transactional email (ADR-0019, ADR-0020). | Support correspondence and sender/recipient metadata. Intended deletion 12 months after the last message. | Provider for the EEA: Apple Distribution International Limited, Ireland. Storage and access outside the EEA are possible. | Standard contractual clauses, according to [Apple](https://www.apple.com/legal/privacy/de-ww/). No Art. 28 GDPR contract was found, and the [iCloud terms](https://www.apple.com/legal/internet-services/icloud/de/terms.html) describe private use. | preview; `sourcetaster.com` MX records point to `mx01.mail.icloud.com` and `mx02.mail.icloud.com` (checked 2026-12-12) | Owner decides before the approval whether to move to an EU business mailbox, which ADR-0020 requires and the [checklist](257-owner-approval-de.md) recommends. |
| 9 | Namecheap (registrar) and Cloudflare (authoritative DNS) | Registration of `sourcetaster.com` (ADR-0020 amendment); authoritative DNS for the website, the web app, the service and the mail sender. New records are "DNS only": Cloudflare answers DNS queries and proxies no traffic of this product. | Namecheap: registrant data of the owner only. Cloudflare: DNS queries, which carry resolver addresses, and the owner's account data. | United States (both). Cloudflare answers DNS queries from a worldwide network. | Namecheap: none for user data. Cloudflare: confirm the data processing agreement and the transfer basis before launch. | registrar held; the zone is at Cloudflare and stays there for launch (28 December 2026, #258) | Owner: confirm the Cloudflare terms (#258). Scaleway Domains and DNS stays an option after launch. |
| 9a | Hetzner Online GmbH, Hetzner Cloud (CX23 class) | Single-host preview runs both programs, PostgreSQL 18 and the isolated extractor (ADR-0012). | IP address of each request, account email, sessions, Owner, Quota, History, transient Check content, abuse-limiter counters and security events. | Germany. Record the provisioned location; the texts name Germany, so another country needs a new text. | None for the location. Conclude the [DPA](https://accounts.hetzner.com/account/dpa) in the customer account. | selected for preview; provision through #116 and #258 | Operator concludes the DPA and records the qualified location. |

## 2. Commerce

| #   | Provider                                     | Role / purpose                                                                                                         | Personal data it can touch                                                                                                    | Location                                                          | Transfer basis to obtain                                                                                       | Status                         | Gate                                                  |
| --- | -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- | ------------------------------ | ----------------------------------------------------- |
| 10  | Stripe (direct merchant, ADR-0009)           | Payments, subscriptions, tax and invoice rendering. Customer e-mails are disabled; Source Taster sends its own e-mails. | Payer name, e-mail, billing address, VAT ID, card data (Stripe only; the Operator's systems store no card data, FA-UEB-16).    | confirm at signing: Stripe entity and processing locations        | Stripe states its own transfer mechanism. Read and record it at signing.                                       | after Trigger (paid Plans) | Owner: payment account. Lawyer: roles, DPA, SCC chain |
| 11  | Mollie                                       | ADR-0009's named fallback only.                                                                                        | As row 10 if ever used.                                                                                                       | confirm if activated                                              | Same.                                                                                                          | after Trigger (paid Plans fallback)           | Only if row 10 is rejected                            |
| 12  | E-invoicing integration (Billit is the ADR-0009 named Stripe partner) | EN 16931 e-invoices with a structured purchase-order field, sent or exchanged for non-Peppol recipients. | Buyer name, address, VAT ID, invoice content.                                                                                 | not established                                                   | Not established. Needs the supplier's DPA and data location.                                                   | after Trigger (paid Plans), see #160            | #160 research, #116, owner: contract                  |

## 3. AI extraction provider (ADR-0010)

AI extraction sends the text of References, and optionally the surrounding
running text, to the provider. That text is user-supplied content and can
include personal data (author names, and anything a user pastes). The code
adapter in `apps/server/src/ai/bedrock.ts` is the only adapter present and is
pinned to the `eu-central-1` Region, with a startup check that
`data_retention_mode` is `none` before any request.

| #   | Provider                             | ADR-0010 position                                                                                   | Location                                                                          | Status                         | Gate                                                                         |
| --- | ------------------------------------ | --------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- | ------------------------------ | ---------------------------------------------------------------------------- |
| 13  | IONOS AI Model Hub (open-weight)     | Eligible, first candidate                                                                           | Germany. confirm                                                                  | candidate                      | #159                                                                         |
| 14  | STACKIT AI Model Serving (open-weight) | Eligible, first candidate                                                                         | Germany and Austria. confirm                                                      | candidate                      | #159                                                                         |
| 15  | AWS Bedrock EU (Haiku 5.5, then Sonnet 5.5) | Eligible, second and third candidate. `eu.` inference profile, `data_retention_mode: none`, SCP, CloudTrail. | EU Regions. The adapter pins `eu-central-1`; the `eu.` profile may route to other EU Regions. Name each Region used. | candidate, adapter implemented | #159, owner: AWS account, quality gate (FA-UEB-30)                           |
| 16  | Azure OpenAI, OpenAI, Mistral, Vertex, Scaleway, Anthropic API, Gemini API | Excluded by ADR-0010 on the five criteria.                                       |                                                                                   | excluded                       | A recommendation to reopen must flag "Contradicts ADR-0010, but worth reopening because…" (#159). |

Reference text must never be used for training and never stored by the
provider. The register row stays a candidate until the provider contract
states both in writing (FA-UEB-12).

## 4. Data sources that receive query text from the verification program

At launch only OpenAlex, Crossref, doi.org, Open Library and Google Books are
queried (rows 17, 18, 22, 23 and 24). Rows 19, 20, 21, 25 and 26 are off
([ADR-0030](../adr/0030-public-preview-launch.md)). Switching one on needs a new privacy text first.

These are not processors. They are independent recipients that the program
queries on the user's behalf, so the privacy information has to name them as
recipients. ADR-0007 routes by reference type. Since #535 the query text is
the Reference as it was entered, without web addresses, e-mail addresses, DOIs
and the list number.

What each adapter sends, from `apps/server/src/sources/*.ts` and
`apps/server/src/config.ts`:

| #   | Data source                           | Host contacted                                    | Sent in the request                                                          | Reference types               | Operator location (public information, confirm)  | Rights state                             |
| --- | ------------------------------------- | ------------------------------------------------- | ---------------------------------------------------------------------------- | ----------------------------- | ------------------------------------------------ | ---------------------------------------- |
| 17  | OpenAlex                              | `api.openalex.org`                                | `title.search` with the words of the Reference text, DOI                     | Articles, books               | United States (non-profit)                       | Terms read 2026-12-13 (#390); see note   |
| 18  | Crossref                              | `api.crossref.org`                                | `query.bibliographic` with the Reference text (up to 1,000 characters), a second search with title and author, DOI | Articles, books               | United States (non-profit)                       | open metadata; usage terms to confirm    |
| 19  | Europe PMC                            | `www.ebi.ac.uk`                                   | Quoted title, author, year terms, identifiers                                | Articles                      | EMBL-EBI, United Kingdom                         | Terms read 2026-12-12 (#481); see note   |
| 20  | Semantic Scholar                      | `api.semanticscholar.org`                         | Title and author family names, identifiers                                   | Articles                      | United States (Allen Institute for AI)           | #136 open: commercial use and storage    |
| 21  | arXiv                                 | `export.arxiv.org`                                | Identifier only                                                              | Articles                      | United States                                    | Terms read 2026-12-12 (#481); see note   |
| 22  | doi.org                               | `doi.org`                                         | Identifier only                                                              | Any with DOI                  | DOI Foundation resolver                          | confirm terms                            |
| 23  | Open Library                          | `openlibrary.org`                                 | Words of the Reference text as title and author terms, ISBN                  | Books                         | Internet Archive, United States                  | Terms read 2026-12-13 (#138); see note   |
| 24  | Google Books                          | `www.googleapis.com`                              | `q` with the Reference text (up to 300 characters), ISBN                     | Books                         | Google, United States                            | Free launch only (#483); see note        |
| 25  | Web pages cited by a Reference        | The cited host, resolved and fetched server-side  | A GET request to the user's URL. User-Agent `Source-Taster/0.0.0 (citation verification)`. HTTP and HTTPS only, at most 5 redirects, 5 MiB. | Web references                | Any host in the world                            | Live-only, nothing stored (#140); note   |
| 26  | Internet Archive (Wayback)            | `archive.org` and `web.archive.org`               | The cited URL, for the availability lookup and the snapshot fetch            | Web references                | United States                                    | Free launch only (#140); see note        |
| 27  | NLM J_Medline list                    | none at run time                                  | Nothing. A dated snapshot is bundled with the core.                          | Journal abbreviations         | United States                                    | NLM terms honoured in `NOTICE.md`        |

The request is sent from the program's own server address. Some of these
services ask polite clients to identify a contact address, and rate limits
(ADR-0007) depend on a stable client identity. Crossref, Europe PMC and
arXiv requests carry the contact from `SOURCE_TASTER_USER_AGENT_CONTACT`. Until the Owner
names the real mailbox (#486), the configs hold the placeholder
`contact@example.invalid`: no contact is sent, and the deploy guard and the
release check refuse every public release, because Crossref is always queried. Open Library requests
carry `SOURCE_TASTER_OPENLIBRARY_CONTACT` (#483) under the same placeholder and
validation. Other requests carry no contact address. Choosing the mailbox
needs the real domain, so it is part of #258 and the Semantic Scholar rights
request #136.

Rows 19 and 21: the rights records live in `apps/server/ops/route-rights.mjs`
and are read by the deploy guard, the release check and the runtime.

- Europe PMC: [terms of use](https://www.ebi.ac.uk/about/terms-of-use/), read
  2026-12-12. At most 10 requests per second (ADR-0007 cap), no bulk
  harvesting; the search settings refuse anything faster. Name Europe PMC as
  the Data source. Live-only in the Quality gate (see below), so no
  recording permission is needed.
- arXiv: [API terms of use](https://info.arxiv.org/help/api/tou.html), read
  2026-12-12. Identifier lookups only, on the article route. One request every
  3 seconds on a single connection; the search settings refuse anything
  faster. Metadata is CC0. Credit only as data attribution, for example
  "Metadata from arXiv (CC0)", and never imply that arXiv endorses Source
  Taster.
- OpenAlex: [pricing](https://help.openalex.org/access/pricing/) and
  [terms of service](https://openalex.org/OpenAlex_termsofservice.pdf), read
  2026-12-13. Data is CC0. One free API key with a $1/day free allowance; we
  buy nothing. The key stays server-side in `SOURCE_TASTER_OPENALEX_API_KEY`.
  Attribution as recommended: "Data from OpenAlex (openalex.org), CC0". The
  launch settings send at most 1 request per second and 900 searches a day.
- Open Library: [developer API page](https://openlibrary.org/developers/api),
  read 2026-12-13. Free use with an identified User-Agent (application name
  and contact email), at most 3 requests per second, no bulk use. Name Open
  Library as the Data source.
- Google Books: allowed only while no paid Plan or Check pack is offered
  (#483, ADR-0030).
- Original web pages: fetched live through the safe-HTTP proxy, one request
  per cited page, no crawling; the body is never stored (#140).
- Internet Archive: [terms of use](https://archive.org/about/terms.php)
  (version of 31 December 2014), read 2026-12-13. Access is granted for
  scholarship and research purposes only, collects no personal data, and must
  be noninfringing or fair use. Reference checking for a free service is used
  under that grant, so the route closes with the same paid-Plans gate as
  Google Books. Asking the Internet Archive for commercial permission is part
  of the Activate paid Plans Trigger (#140).

Recording: under the [ADR-0006 amendment of 2026-12-13](../adr/0006-reference-test-set-quality-gate.md#amendment-13-december-2026-live-only-data-sources),
only CC0 sources (doi.org, Crossref, OpenAlex, arXiv) are recorded for the
Quality gate. Europe PMC, Open Library, Google Books, web pages and the
Internet Archive are queried live and nothing from their responses is stored,
so they need no recording permission.

## 5. Client-side storage (no processor, but required in the privacy text)

| Surface                                | What is stored                                                                                   | Where                                                                             | Evidence                                        |
| -------------------------------------- | ------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------- | ----------------------------------------------- |
| Information website                    | Nothing. No cookies, no analytics, no remote assets, no stored language or search query.         | The reader's browser                                                              | `apps/website/hosting.ts` headers, ADR-0020     |
| Web app, Guest | Guest Preferences (language, citation style, appearance), the random Guest identifier (`source-taster-guest-id-v1`) and a marker for a sign-out that is not confirmed yet. | Browser storage of the web workspace | `packages/ui/src/guest-identity.ts`, `packages/ui/src/preferences.ts` |
| Web app, signed in                     | Host-scoped Secure HttpOnly session cookie `__Host-st-session` (ADR-0013). Cookies never authenticate the content API (`apps/server/src/http/app.ts`). | Browser                                                | ADR-0013                                        |
| Extension                              | Session credential under `source-taster-extension-session-v1` and its random lineage UUID under `source-taster-extension-session-lineage-v1` (#358), selection held in memory for 30 s. | Extension-local storage (`apps/extension/src/account-session.ts`)                 | `apps/extension/src/background.ts`              |

## 6. Findings: where the privacy drafts and the implementation disagree

This table is historic. The launch texts are `draft-2026-12-29.1`,
for the privacy policy `draft-2026-12-30.1` (#535); the
[review packet](257-lawyer-review-packet.md) says how they answer each finding.

Compared against `apps/website/content/legal/en/privacy/draft-2026-10-26.1.json`
and its German twin. Each disposition points to the PR for #257, which is the
only place the draft text changes. Version files are immutable, so #257 adds a
new version and bumps `publication.json`.

| #   | Finding                                                                                                                                                                                                                                          | Draft says                                                                                                           | Disposition (#257 PR)                                                                                                                                             |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F-1 | The privacy text covers the information site only. It says nothing about Accounts, sign-in codes, sessions, History, Quota, Orders, DPA records, support, or the extension.                                                                       | ¶2 to ¶6 describe the site, Guest Preferences and a future support policy.                                           | Restructure into site, web app, extension, Account, purchase and support sections. Seller and controller stay placeholders.                                      |
| F-2 | References leave the program. Titles and author names reach up to six data sources in the United States and the United Kingdom (identifiers go to arXiv and doi.org), and any cited web host is contacted by the server. A reader of the draft would believe no data is sent anywhere. | Nothing. ¶2 says only that documentation search is local.                                                            | Add a recipients section from table 4, with purpose, categories and the fact that these are independent recipients. Flag third-country transfers for the lawyer.  |
| F-3 | Content-free telemetry and security events go to Scaleway Cockpit, probes go to Better Stack. The draft only declines to promise that no server processes an IP address, and names no recipient and no period.                                           | ¶3 mentions "the hosting provider" and asks for qualification.                                                       | Name the active host, Scaleway and Better Stack with verified locations. State limiter counters at most 24 h and security events 30 days (ADR-0015). Confirm the actual log content in #116. |
| F-4 | AI extraction (paid Plans) sends Reference text to an AI provider. The provider is not selected.                                                                                                                                                  | Nothing.                                                                                                             | Add an AI section that names the criteria (no training, no storage, EU only) and keeps the provider as a placeholder until #159 closes.                          |
| F-5 | Payments, e-invoicing and mail providers are missing, and so is the 8-year invoice archive that survives Account deletion.                                                                                                                         | ¶4: "Future Account, payment and verification processing needs its own accurate disclosures."                        | Add a purchase section (Stripe, e-invoicing integration, TEM) and the retention rule from FA-KTO-04.                                                              |
| F-6 | Backups. Database exports stay for 312 hours under Object Lock COMPLIANCE, and History and Account data stay in backups for at most 14 days. Deletion requests cannot reach into a locked export.                                                  | ¶3 and ¶5 say backup practice needs review.                                                                          | State both periods as facts from ADR-0012 and mark the interaction with erasure as a lawyer question (packet).                                                    |
| F-7 | Retention numbers are known and missing: no stored text for Guests without History after at most 24 hours (FA-UEB-10), 30 days Free and 90 days paid History (FA-UEB-11), Account deletion keeps billing data 8 years.                            | Nothing.                                                                                                             | Add a retention table.                                                                                                                                            |
| F-8 | Cookies and local storage. The site has none, but the web app uses a session cookie and the extension stores a credential. The Firefox manifest declares `authenticationInfo`, `personallyIdentifyingInfo` and `websiteContent`.                  | ¶2 "sets no cookies", ¶4 only Guest Preferences.                                                                     | Separate site and web app statements, and align the extension text with the manifest declarations.                                                                |
| F-9 | Support retention. The draft says 12 months after the last message, which matches ADR-0020. The preview uses the existing iCloud Mail mailbox.                                                                                                                  | ¶5 matches.                                                                                                          | Name the processor and applicable transfer safeguard after #258 verifies the account and terms.                                                                                                                       |
| F-10| Data subject rights, supervisory authority, controller, legal bases and Art. 13 details.                                                                                                                                                          | ¶6 asks for them.                                                                                                    | Add the headings and the facts the code supports (self-service deletion, History delete, DPA-covered return). Controller and authority stay placeholders.         |
| F-11| The withdrawal draft says the withdrawal function belongs to the private purchase service. The ADR records the § 356a BGB function as an unadopted change request (C05).                                                                         | `withdrawal` ¶4.                                                                                                     | Raise as the first question in the lawyer packet. Do not claim the function exists.                                                                              |

## 7. Rows that depend on unsigned contracts

The Operator verifies the preview accounts and terms (#116 and #258) and records the actual processors and locations in the privacy text. Verify the managed hosting and commerce entries when their respective Triggers apply.

## 8. What stays with a human

- Choose and contract every provider above (#116, #159 and #160 where they
  apply, #258 for the account steps).
- Read each provider's DPA and transfer mechanism and complete the `confirm at
signing` cells.
- Decide the AI provider (#159) and the e-invoicing supplier (#160).
- Operator approval of the preview privacy text (#257). Lawyer review of the findings in section 6 before paid Plans.

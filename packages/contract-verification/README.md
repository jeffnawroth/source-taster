# @source-taster/contract-verification

Public transport contracts of the verification API (`/v1`).

| Subpath    | Contents                                                       |
| ---------- | -------------------------------------------------------------- |
| `.`        | Zod schemas and types of requests, responses and Check events  |
| `./routes` | OpenAPI route definitions (`@hono/zod-openapi`); pulls in Hono |
| `./client` | Fetch-based client for the Check event stream with resume      |

The event stream sends every Check event as one SSE frame: `id` is the event's
Check-bound replay cursor, `event` its type and `data` the event as JSON. Reconnect with
`Last-Event-ID` to receive only the events after that sequence. The server
closes the stream after the Check ends and its current Reference runs finish.

## License

`AGPL-3.0-or-later OR MIT`, at your option (see `LICENSE-AGPL` and
`LICENSE-MIT`). This package must never import code from an AGPL-only
workspace package.

## Consume from another repository

Use pnpm's git-subdirectory dependency and pin the **full reviewed commit SHA**:

```json
{
  "dependencies": {
    "@source-taster/contract-verification": "github:jeffnawroth/source-taster#<full-reviewed-sha>&path:/packages/contract-verification"
  }
}
```

There is no registry publishing or service-side vendored copy. The package ships
committed JavaScript and declarations in `dist`, plus `openapi.json`. It has no
workspace-protocol dependencies: the build includes the dual-licensed common
transport module from its one shared source. The package never includes AGPL-only
server, UI or domain implementation. `./openapi.json` exports the document.

After editing schemas or the client, run the contract build and commit the updated
artifacts. CI rejects stale committed artifacts. The service may select MIT for
this transport package; that choice does not license the implementation under MIT.

## Structuring preview

`POST /v1/structurings` accepts text and optional bibliography regions and returns a `TextStructuringResponse`. It creates no Check and consumes no Quota. Each Reference preserves original text, CSL fields and field provenance. Source spans are half-open UTF-16 ranges into the exact submitted text. Rejected text has no Reference slot. The configured Reference limit is enforced before storing or enqueueing.

`verificationClient({ baseUrl?, client?, fetch? })` from `./client` supplies Check creation, snapshots, cancellation, lease renewal and History. `textStructuringClient` and `documentClient` from `./document-client` supply text and document Structuring. Clients validate success envelopes and throw `ApiError` for HTTP failures, carrying the status and optional validated Problem. Non-JSON error bodies never leak into user-facing copy.

## Launch bibliographic-search contract

The verification API launches with one public major, `/v1`. Use `.` schemas, `./client`, `./routes` and `./openapi.json`. The web app and extension share this contract. The six-month parallel-run rule applies to breaking changes from launch onward (ADR-0003).

`/v1/checks` and its snapshot, events, cancel and lease routes reuse the existing
Owner/current-authority, lifecycle and cursor protocol. Search includes OpenAlex,
Europe PMC, Semantic Scholar, arXiv, Open Library and Google Books, supported
identifier provenance, per-source slots, query evidence, additional reasons and
up to 25 scored Candidates (at most five per source, for the five article
sources). Supplied PMID, PMCID, arXiv and ISBN proof uses
`identity.kind: supplied-identifier`, separately from DOI proof and independent
bibliography. Similarity alone is never identity proof.

Book routes expose `isbn` origin/operation, catalog progress, optional
`identityAmbiguous` and `identifierAmbiguity` evidence, and the
`sources-unavailable` reason. Optional field `agreement` explains normalized
unweighted ISBN/edition deviations without changing weighted Scores. Fields,
source observations and immutable results retain their raw evidence.

Checks store no API major. The server's `SOURCE_TASTER_BIBLIOGRAPHIC_PREVIEW` flag selects execution: with it, bibliographic search; without it, the DOI tracer with its default pacing. Immutable results retain their own scoring and Search strategy versions and evidence.

The API accepts legacy numeric replay cursors and emits numeric SSE IDs for those requests. Check-bound cursors use `{checkId}:{seq}` IDs; clients check identity, sequence continuity and duplicates. The transport handles credentials, errors, lease calls and reconnects.
No scoring, authority policy, adapter, secret or AGPL implementation enters this
package. Production/hosted activation remains subject to the separate measured
configuration gate; these transport additions grant no activation permission.

## Citation downloads

`POST /v1/checks/{checkId}/export` accepts `ExportRequest` from `./export`.
Choose `format: "csl-json" | "bibtex"` and `mode: "original" | "selected-corrections"`.
Original mode exports current committed fields, including saved user edits; it
requires an empty `corrections` array (the default). Selected-corrections mode
accepts `{ slot, resultToken }` choices obtained from the authorized bibliography
preview. Tokens bind the immutable result as well as its evidence. Unknown,
ineligible, duplicate or stale choices return 400; they never silently select a
different result. A Re-check requires a new explicit selection.

The response is a UTF-8 attachment with `Cache-Control: no-store` and current
`check:read` authority checked through publication. Missing/foreign Checks return 404. CSL-JSON uses `application/vnd.citationstyles.csl+json`, standard date-parts
for ISO dates and `custom.originalText` for immutable provenance. BibTeX uses
`application/x-bibtex`, traditional entry/field names, unchanged imported citation
keys and UTF-8 with TeX-special-character escaping. Unsupported imported fields
remain in the original record, never in regenerated BibTeX fields.

`exportClient(options)` from `./export-client` forwards current credentials and
client identity and returns a Blob and filename. It accepts an AbortSignal and
throws the same validated ApiError as the other clients. No export is cached on
the server or in browser storage. Style selection affects rendered suggestions;
these machine-readable formats retain bibliographic fields. The server-owned
export port can accept a RIS adapter later; RIS has no launch route or control.

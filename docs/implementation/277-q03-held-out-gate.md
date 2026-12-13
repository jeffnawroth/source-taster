# Issue #277 — Q03 held-out gate and interchange suites

Measures Q03 of #277: the FA-ERF-05 detection-and-splitting gate and the
interchange suites, run against `main` at `00163a0f` with the repeatable runner
`apps/server/scripts/q03-gate.ts` (runner commit `0c4ac59b`, clean tree). The
runner holds no private content. Per-document and per-case results are in the
private qualification repository; this page holds counts and aggregate tables
only.

## Result

This section records the first run (`fa-erf-05-v1`). The current FA-ERF-05
outcome is the per-input [held-out run v3](#held-out-run-v3-per-input-429):
DOCX passes; PDF and full-text paste are withdrawn at launch.

| Check                                       | Result                  | Bound      |
| ------------------------------------------- | ----------------------- | ---------- |
| FA-ERF-05 gate (documents passed)           | **0 / 20, failed**      | at least 19 |
| Import (files, current criterion)           | 6 / 6 (90 records)      |            |
| Import (files, earlier count/title/DOI check) | 6 / 6                 |            |
| Export round trip (cases)                   | 2 / 5                   |            |
| CSL rendering (style × item renderings)     | 660 / 660               |            |
| Unicode (cases)                             | 26 / 75                 |            |

Rules measured: `bibliography-rules/1` and `citation-styles/2`. Renderer
`citeproc-2.4.63:styles-d2cc4207…:locales-8bef426f…:adapter-2`.

Frozen sets, all verified against their private manifest hashes before the
run: `fa-erf-05-v1`, `import-v1`, `export-roundtrip-v1`, `csl-rendering-v1` and
`unicode-v1`. The hashes are recorded with the private results.

## What the gate measures

FA-ERF-05 (ADR-0006, ADR-0011): at least 19 of 20 test documents with the
bibliography delimited correctly and split into individual references without
AI. A rendering passes only if the emitted References equal the supplied
sequence: same count, same order, same text after a fixed normalization (NFC,
dash and quote folding, whitespace removed). Any missing, extra, merged, split
or reordered entry fails it. A document passes only if its PDF, DOCX and
plain-text renderings all pass. The criteria were written down before the run
(private pre-registration) and not changed afterwards.

Intake follows the product: PDF and DOCX go through the product extractors and
`detectBibliography(text, {list: true})` as in the upload route; plain text is
pasted full text with `list: false`. Structuring is `structureSelection` with
the non-AI parser. When pasted text yields no region, the product parses the
whole text as a list (`structureCurrent` without AI); the registered run scored
that case as zero entries. The runner now follows the product here (see below). The Docker isolation of ADR-0015 is bypassed in the runner;
the adapter code is the same.

## FA-ERF-05 outcome

0 of 20 documents passed. Per rendering: PDF 0/20, DOCX 0/20, plain text 2/20
in the registered run. An independent review rescored plain text with the
product's no-region fallback: 6/20. The four extra plain-text passes still fail
as PDF and DOCX, so the document result stays 0/20.
By language: German 0/10, English 0/10. By layout (4 documents each): standard,
two-column, footnotes, bibliography in the middle of the text and hanging
indent all 0/4.

Failure categories, by what the rules did:

- **No region detected** after a matching heading, in some documents of every
  format.
- **The entry run ends before the last entry.** This is the dominant failure in
  every format and layout: `bibliography-rules/1` stops at the first line that
  neither starts nor continues an entry, so mixed citation styles in one list
  cut the region short.
- **Wrapped lines end the region** (PDF). The PDF extractor builds lines from
  text and vertical position only, so no PDF line is ever indented; the first
  ordinary wrap line then counts as neither an entry start nor a continuation,
  and the region stops after the first fragment.
- **Adjacent entries merge** (DOCX).

The gate does not narrow accepted input and does not add a low-confidence
Verdict (ADR-0008, ADR-0011). Per ADR-0011 a failed gate reopens the FA-ERF-05
target by change request, or the ADR-0002 constraint of no learned parsing
method, together with the four `bibliography-rules/1` behaviours above. No
parser rule was changed in this task.

## Held-out status

`fa-erf-05-v1` is held out for the parser: the structuring and detection code is
byte-identical to the last commit of `main` before the set existed; none of its
DOIs or reference text occurs anywhere in public history; no earlier
FA-ERF-05 run exists; and all hashes match.

Two qualifications:

- ADR-0011 calls for a separate 60-document development corpus for rule tuning.
  It was not built; the rules were written against synthetic public fixtures. The
  "separate development documents" step of #277 is only half met.
- The gate was run once as registered. Afterwards I re-ran extraction and
  detection on the gate documents and read content-free shape signatures to
  rule out a runner bug; nothing was changed or stored. The set has now been run
  once, so rule work on `bibliography-rules/1` must not consult the
  per-document results, or the next gate needs a fresh set.

## Interchange suites

- **Import.** 6/6 files (Zotero, Citavi, EndNote, each as BibTeX and RIS), 90
  records, on the current criterion (count, title, DOI, year, CSL type, source
  route, first author family, import provenance) and on the earlier count/title/DOI
  criterion.
- **Export round trip.** BibTeX 2/4, RIS 0/1. Imported-format byte
  preservation, the edit check and the CSL-JSON export passed on all five cases,
  including RIS. All three failures are one defect: the traditional BibTeX
  export writes an underscore in a DOI as `\_`, and BibTeX import does not
  unescape it, so the re-imported DOI differs. `%`, `#`, `&` and `$` in a DOI
  behave the same; the other escaped fields come back unescaped. Tracked in #384 (fix in #386). RIS
  export is a hook (ADR-0011); only imported-format byte preservation exists for
  RIS.
- **CSL rendering.** 660/660: 11 styles × 60 items, English 374 and German 286
  renderings. The snapshots were generated by the product renderer, so this is a
  regression check, not independent CSL conformance.
- **Unicode.** 26/75 by the product parser and the product's own text comparison
  (first definition of this criterion). By expectation: same as canonical 17/56,
  deviation kept 1/11, parse-only 8/8. By variant: NFD 10/10, no-break space
  1/1, script coverage 8/8, typographic quotes and dashes 3/9, soft hyphen in a
  title word 2/12, fullwidth digits in the year 1/12, Cyrillic homoglyph in the
  title 1/11, zero-width space in a title word 0/12. The homoglyph count is
  partly a criterion artifact: in most homoglyph cases the substitution sits in
  the author span, and the deviation check reads only the title. A field-aware
  deviation check would pass 9 of 11 (34/75 overall). Zero-width space, soft
  hyphen and fullwidth year digits are genuine product sensitivities. Failures: title differs 28,
  year differs 11, deviation lost 10, DOI not recovered 9, input not one
  reference 1, canonical not parsed 1.

The export defect and the unicode categories are separate from FA-ERF-05 and
are not part of its escalation.

## Second run: `bibliography-rules/2` (#383)

The four `bibliography-rules/1` behaviours were changed and the gate was re-run
once on the final rule state (commit `cb9c398d`, clean tree; runner and rules
as in that commit, `citation-styles/2` unchanged).

What changed, all deterministic and without AI:

- Entry starts and continuations read one shared set of cues (`entry-evidence.ts`)
  in both bibliography selection and entry splitting: author forms without a
  full stop after the initials, year and identifier evidence, wrapped lines,
  detached tails (link, publisher, volume line).
- The PDF extractor keeps line geometry: a vertical gap becomes a blank line, a
  line set in from its column's left edge keeps an indent, page-edge furniture
  is moved behind the body, and a page that ends mid-sentence continues on the
  next page without a blank line.
- A section-heading word at the start of a wrapped title no longer ends the
  region.
- Adjacent DOCX paragraphs in different author forms stay separate entries.
- Blank lines separate entries only when no block is longer than 12 lines.
- Accepted input is not narrowed and no low-confidence Verdict is added: the
  existing server structuring, document and bibliography-selection tests pass
  unchanged apart from the recorded rules version.

### Development corpus

`fa-erf-05-dev-v1`: 60 synthetic documents (30 German, 30 English; standard,
two-column, footnotes, bibliography in the middle of the text and hanging
indent, 12 each), each as PDF, DOCX and plain text. A hash-only overlap check
found no shared entry with `fa-erf-05-v1`. The same pass criterion as the gate;
the corpus was used for rule work, so its result is not a gate result.

| Documents passed (all three renderings) | `bibliography-rules/1` | `bibliography-rules/2` |
| --------------------------------------- | ---------------------- | ---------------------- |
| All renderings                          | 0 / 60                 | 60 / 60                |
| PDF                                     | 0 / 60                 | 60 / 60                |
| DOCX                                    | 21 / 60                | 60 / 60                |
| Plain text                              | 33 / 60                | 60 / 60                |

### FA-ERF-05 outcome

**14 of 20 documents passed. The gate (at least 19) failed.**

| Rendering  | Passed |
| ---------- | ------ |
| PDF        | 14 / 20 |
| DOCX       | 20 / 20 |
| Plain text | 20 / 20 |

| Language | Documents passed |
| -------- | ---------------- |
| English  | 8 / 10           |
| German   | 6 / 10           |

| Layout                           | Documents passed |
| -------------------------------- | ---------------- |
| Standard                         | 3 / 4            |
| Two columns                      | 0 / 4            |
| Footnotes                        | 4 / 4            |
| Bibliography in the middle       | 3 / 4            |
| Hanging indent                   | 4 / 4            |

Per ADR-0011 the rules were not iterated on the held-out result: no per-document
output was read, and none was used. The per-document results are stored only in
the private qualification repository. `fa-erf-05-v1` has now been run twice and
is spent for further rule work; the failed gate goes to the owner as an ADR-0011
change request.

## Rules state `bibliography-rules/3` (#383): development only

`bibliography-rules/2` failed only on PDF, and all four two-column documents
failed. `bibliography-rules/3` reads two-column PDFs in column order. No
held-out set was run for this state: neither `fa-erf-05-v1` (spent) nor
`fa-erf-05-v2`. The single run on `fa-erf-05-v2` is a separate step after the
merge.

What changed, all deterministic and without AI:

- **Two-column pages.** When a page shows a gutter, the PDF extractor rebuilds
  its lines from geometry. Columns that share a baseline in the content stream
  stay apart. Each band is read left column, then right column. Full-width rows,
  such as a title or an abstract, form their own groups. A column moves on to
  the next column without a blank line when it ends mid-entry. A footnote in a
  column, set in smaller type and starting with a note mark, leaves the body as
  furniture. A page with too little text to show its own gutter keeps the
  previous page's gutter. Text that is not set left to right on a horizontal
  baseline, such as a stamp up the margin, never joins a column and is placed
  with the furniture.
- **Pages kept in stream order.** A page keeps the stream order of
  `bibliography-rules/2` when it shows no gutter, more than one gutter (three or
  more columns), or a gap that only splits table cells rather than running text,
  or when most of its letters are in a right-to-left script.
- **Effect on other PDFs.** Single-column pages keep the stream order. On both
  development corpora the extracted text of every single-column document is
  identical to `bibliography-rules/2`. Two changes apply to every PDF and are
  intended:
  - running heads, footers and footnotes always follow the body after a blank
    line, so they cannot continue the last entry;
  - a line that ends on an en or em dash, or on an author initial after a comma
    ("Smith, J."), continues on the next line or page instead of closing the
    paragraph.
- **Shared entry cues** (`entry-evidence.ts`, used by selection and splitting)
  cover the shapes that a column break exposes:
  - a page range or link cut after its dash;
  - an author-year head set apart from its title;
  - a container line ("In:", MLA) or an issue-and-page tail after a break;
  - a journal line with a volume does not open an entry;
  - an initial "P." is not a page marker.

### Development corpora

`fa-erf-05-dev-v2` has 72 synthetic documents: 36 German and 36 English, 48 of
them in two columns from five PDF producer variants, and 6 in each of the other
layouts. Each document comes as PDF, DOCX and plain text. A hash-only overlap
check found no shared entry, DOI or word six-gram with `fa-erf-05-v1`,
`fa-erf-05-v2`, `fa-erf-05-dev-v1` or the Development pool.

dev-v2 was used for rule work document by document. Its figures are in-sample
development results, not a held-out estimate. The pass criterion is the same as
the gate's.

| Documents passed (all three renderings) | `bibliography-rules/2` | `bibliography-rules/3` |
| --------------------------------------- | ---------------------- | ---------------------- |
| dev-v1, all layouts                     | 60 / 60                | 60 / 60                |
| dev-v2, all layouts                     | 28 / 72                | 67 / 72                |
| dev-v2, two columns                     | 10 / 48                | 47 / 48                |
| dev-v2, footnotes                       | 1 / 6                  | 2 / 6                  |
| dev-v2, hanging indent                  | 5 / 6                  | 6 / 6                  |
| dev-v2, standard and mid-text           | 12 / 12                | 12 / 12                |

The `bibliography-rules/3` figures were measured again after the review fixes
(the stream-order fallbacks above, rotated text, row height, line-joining cues
and footnote marks). They are unchanged, and the extracted text of every
development document is identical before and after those fixes.

DOCX and plain text pass 72 / 72 in both states. All misses are PDF. No
document that passed under `bibliography-rules/2` fails under
`bibliography-rules/3`. The five remaining misses fall into two kinds, tracked
in #410:

- four single-column page footnotes inside an entry that spans a page break;
- one two-column link wrapped mid-token without a hyphen.

Per-document results are stored only in the private qualification repository.

## Held-out run: `bibliography-rules/3` on `fa-erf-05-v2` (#383)

Run once against `main` at `502d4436` (the merge of #411) without `--detail`.
The frozen set matched its aggregate SHA-256 (`a5a9f6b8…adba5a`). Nobody read
any per-document output. `fa-erf-05-v2` is now spent.

| Check                                       | Result             | Bound       |
| ------------------------------------------- | ------------------ | ----------- |
| FA-ERF-05 gate (documents passed)           | **0 / 20, failed** | at least 19 |
| PDF / DOCX / plain text                     | 0 / 20, 20 / 20, 0 / 20 |        |
| English / German                            | 0 / 10, 0 / 10     |             |
| Each layout (standard, two columns, footnotes, middle, hanging indent) | 0 / 4 |  |

**Decision under the owner's delegation (2026-12-06):** the plan recorded on
#383 before the run applies (A1), with no v3. The product launches with a named
limitation instead of a passed gate: the bibliography and its references are found
less reliably in PDFs and pasted text than in DOCX. The `selection_help` text
says so wherever the user reviews the Bibliography selection, and ADR-0030
records it. Accepted input is not narrowed, and no low-confidence Verdict is
added (ADR-0008, ADR-0011). Passing FA-ERF-05 needs a new rules state and a
fresh held-out set.

Superseded by the [held-out run v3](#held-out-run-v3-per-input-429) (#429): the
named limitation is replaced by withdrawing PDF upload and full-text paste
detection, and `selection_help` no longer states a limitation.

No cause is stated here, because a cause could only be inferred from the
held-out set. The aggregate result did guide one development-only probe: TXT
variants of both development corpora (132 documents) scored
`bibliography-rules/2` against `bibliography-rules/3`. The newer rules lose no
document that the older rules pass, so #411 is not a regression on paste. In
both states, entries hard-wrapped with no blank line between them fail
(5 / 132); this is tracked in #418.

## Rules state `bibliography-rules/4` (#418, #410): development only

No held-out set was run for this state. The single `fa-erf-05-v3` run (#429)
comes after this state is merged. All rules are deterministic, without AI.

- **Pasted lists without blank lines (#418).** Entry starts are found from
  list labels (`[n]`, `n.`), a hanging indent, or hard wrapping: a line that
  the next word would still have fitted on ends its entry. The width a line
  must reach to count as full is the longest line, less the slack that the
  certain wraps of the block show (lines stopping mid-sentence or followed by
  a lower-case line). That slack is zero for fixed-width text and covers
  proportional or ragged wrapping. The gate compares entries with their
  `[n]` / `n.` labels stripped.
- **Single-column footnotes (#410).** On a single-column page, a note in
  smaller type that starts with a note mark leaves the body as furniture.
  So does a note whose number matches a note call on the page, after a clear
  gap, unless the line above is heading-shaped or an earlier line opens with
  the previous number (a numbered list).
- **Links cut at the column edge (#410).** A line ending at the right edge
  inside a link runs on into the next line when that line continues the link
  and does not open an entry (a list label or an author form).

### Development corpora

Both development corpora (132 documents), scored with the gate's pass
criterion. Plain-text variants are re-renderings of each document's plain
text. The `tune-*` variants were added for this work, and the slack rule was
chosen on them alone. The `unseen-*` variants were scored at a few points
during the work but were not used to pick rules or parameters. The
`bibliography-rules/3` column comes from the same probe; its PDF, DOCX and
plain-text rows match the gate figures recorded above.

| Rendering                               | `bibliography-rules/3` | `bibliography-rules/4` |
| --------------------------------------- | ---------------------- | ---------------------- |
| PDF                                     | 127 / 132              | 132 / 132              |
| DOCX                                    | 132 / 132              | 132 / 132              |
| Plain text, as exported (also CRLF, BOM, single newlines) | 132 / 132 | 132 / 132     |
| Wrapped at 76, blank lines kept         | 125 / 132              | 130 / 132              |
| Hanging indent, blank lines kept        | 130 / 132              | 130 / 132              |
| Wrapped at 76, no blank lines           | 2 / 132                | 122 / 132              |
| Hanging indent, no blank lines          | 14 / 132               | 132 / 132              |
| `[n]` labels, wrapped at 72, no blank lines | 14 / 132           | 132 / 132              |
| `n.` labels, wrapped at 72, no blank lines  | 16 / 132           | 132 / 132              |
| Proportional font, 62 / 75, no blank lines (tuning) | 5 / 132, 2 / 132 | 79 / 132, 95 / 132 |
| Ragged wrap, no blank lines (tuning)    | 4 / 132                | 98 / 132               |
| Unseen: wrapped at 60 / 90 / 100, no blank lines | 1, 1, 0 / 132 | 118, 118, 122 / 132 |
| Unseen: ragged, no blank lines          | 5 / 132                | 95 / 132               |
| Unseen: wrapped at 90, blank lines kept | 129 / 132              | 131 / 132              |

No document and rendering that passes under `bibliography-rules/3` fails under
`bibliography-rules/4`. The gate itself (`q03-gate.ts documents`) passes
132 / 132 for PDF, DOCX and plain text on the development corpora.

Still unsolved in blank-free plain text, because a rule for it would also
join real separate entries:

- an entry whose last line carries no closing period or year, followed by an
  entry with a corporate author ("Council of …", "Office of …");
- a book entry with only a year as evidence, followed by an author line;
- an author list wrapped mid-list, where the second line looks like a new
  author head.

## Held-out run v3: per input (#429)

Run once at public commit `00bf8559` (`bibliography-rules/4`,
`citation-styles/4`) on the frozen set `fa-erf-05-v3` without `--detail`. The
set matched its aggregate SHA-256 (`c8d4d2e6…f5310`): 20 documents, 10 English
and 10 German. Dry runs before it: development corpora 60 / 60 (`dev-v1`) and
72 / 72 (`dev-v2`). `fa-erf-05-v3` is now spent. Only aggregates are published
here; no document id and no document text.

The code that ships differs from the measured commit in one Structuring
change only: `citation-styles/5` types a Reference with a journal container as
CSL `article-journal` instead of `article` (#392). The q03 gate reads no CSL
type, and Bibliography detection, entry splitting and DOCX extraction are
byte-identical to `00bf8559`; the development dry runs at the new code still
pass 60 / 60 and 72 / 72.

FA-ERF-05 is measured per input against the 19-of-20 bound:

| Input                   | Documents passed | Bound       | Outcome            |
| ----------------------- | ---------------- | ----------- | ------------------ |
| DOCX                    | **20 / 20**      | at least 19 | pass, offered      |
| PDF                     | 13 / 20          | at least 19 | miss, withdrawn    |
| Plain text (full paste) | 17 / 20          | at least 19 | miss, withdrawn    |

All three renderings pass on 11 / 20 documents. By layout (all three
renderings passing): standard 2 / 4, two columns 2 / 4, footnotes 0 / 4,
bibliography in mid-text 3 / 4, hanging indent 4 / 4.

| Input and layout           | Entry split | Entry missing | Entries merged |
| -------------------------- | ----------- | ------------- | -------------- |
| PDF, footnotes             | 2           | 1             |                |
| PDF, two columns           | 2           | 1             |                |
| PDF, standard              | 2           |               |                |
| PDF, bibliography mid-text | 1           |               |                |
| Plain text, footnotes      | 2           |               |                |
| Plain text, standard       |             |               | 1              |

**Consequences, registered before the run:** PDF upload and Bibliography
detection on pasted full text are withdrawn at launch, explicitly in the
product copy, in ADR-0030 and in the requirements change request; FA-ERF-05 is
read as a per-input bound of 19 of 20. The server refuses a PDF with its own
translated reason (`document-pdf-withdrawn`). A paste is structured as a
Reference list only: one Reference per line or blank lines between References.
A paste whose lines are joined outside those shapes is never structured
silently and never hinted: it is refused with guidance to put one Reference per
line or a blank line between References (`structuring-lines-joined`, #487), and
no Check is created. DOCX and pasted Reference lists stay offered. No rule is
retuned, and no v4 set is drawn without the Owner. #491 tracks bringing PDF and
full-text paste back.

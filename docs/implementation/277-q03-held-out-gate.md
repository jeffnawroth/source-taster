# Issue #277 — Q03 held-out gate and interchange suites

Measures Q03 of #277: the FA-ERF-05 detection-and-splitting gate and the
interchange suites, run against `main` at `00163a0f` with the repeatable runner
`apps/server/scripts/q03-gate.ts` (runner commit `0c4ac59b`, clean tree). The
runner holds no private content. Per-document and per-case results are in the
private qualification repository; this page holds counts and aggregate tables
only.

## Result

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

Frozen sets, all verified against their manifest hashes before the run:

| Set                  | Tag                   | Content hash (SHA-256)                                             |
| -------------------- | --------------------- | ------------------------------------------------------------------ |
| FA-ERF-05 documents  | `fa-erf-05-v1`        | `d66a9a5824307684a61149e713ab47d63062e152ca7fb6bd0ba820486acaef69` |
| Import               | `import-v1`           | `6114b432842ea78fc2305defbc362425c4a5be1415de3ff73b9487dffcc72bf6` |
| Export round trip    | `export-roundtrip-v1` | `2a8244e5564759eca7f8401ac6bdad36f753a806a07ad9df350ab3d5d1336450` |
| CSL rendering        | `csl-rendering-v1`    | `57f9cad71d5f7ac173f82af4cb88c7fa351ba7534a6731542c1baea30a9b0b1b` |
| Unicode              | `unicode-v1`          | `859aab0893350bb0d22d717810edbca1097c5f754d90c8d2038d1a81f75ba1de` |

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
the non-AI parser. The Docker isolation of ADR-0015 is bypassed in the runner;
the adapter code is the same.

## FA-ERF-05 outcome

0 of 20 documents passed. Per rendering: PDF 0/20, DOCX 0/20, plain text 2/20.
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
- **Wrapped lines become extra entries** (PDF).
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
  unescape it, so the re-imported DOI differs. Titles were unaffected. RIS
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
  title 1/11, zero-width space in a title word 0/12. Failures: title differs 28,
  year differs 11, deviation lost 10, DOI not recovered 9, input not one
  reference 1, canonical not parsed 1.

The export defect and the unicode categories are separate from FA-ERF-05 and
are not part of its escalation.

// SPDX-License-Identifier: AGPL-3.0-or-later
// Q03 qualification runner (#277). Reads the private qualification checkout,
// runs the owned non-AI detection/splitting and the interchange suites against
// this checkout, writes per-item results ONLY inside the private checkout
// (write-once) and prints aggregates only. It embeds no private content.
//
//   node scripts/q03-gate.ts documents --root <private> --out <dir-in-private>
//   node scripts/q03-gate.ts suites    --root <private> --out <dir-in-private>
//
// Development corpus (#383, ADR-0011): `documents --documents fa-erf-05-dev-documents`
// scores the same pass criterion on the separate 60-document development set;
// add `--detail` to print per-entry differences for rule work. `--detail` is
// refused for the held-out sets `fa-erf-05-v1`, `fa-erf-05-v2` and `fa-erf-05-v3`, so rule work
// stays blind to them.
//
// `--root` may be given as SOURCE_TASTER_QUALIFICATION_ROOT instead. `--out` is
// a directory inside `--root` and must not exist yet or must not contain the
// result file. `--documents <dir>` and `--suites <dir>` override the set
// directories (default names inside the private root) for synthetic debugging.
import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { isAbsolute, join, relative, resolve } from "node:path";
import { parseArgs } from "node:util";
import {
  bibliographyRulesVersion,
  createParser,
  detectBibliography,
  isBookReference,
  issuedYear,
  normalizeDoi,
  outside,
  structureSelection,
  type Csl,
} from "@source-taster/core";
// The product's own text comparison; core does not export it.
import { textScore } from "../../../packages/core/src/comparison.ts";
import { render } from "../src/citations/renderer.ts";
import { rendererVersion } from "../src/citations/renderer.ts";
import { defaultExtractionLimits } from "../src/documents/extraction.ts";
import { extractDocx } from "../src/documents/docx.ts";
import { extractPdf } from "../src/documents/pdf.ts";
import { referenceExporter } from "../src/exports/references.ts";
import { importLibrary, roundTrip } from "../src/imports/library.ts";
import { codeVersion } from "../src/quality/code-version.ts";

const usage =
  "Usage: node scripts/q03-gate.ts <documents|suites> --root <private-checkout> --out <directory-in-private-checkout> [--documents <dir>] [--suites <dir>] [--detail]";
function refuse(message: string): never {
  console.error(`${message}\n${usage}`);
  process.exit(64);
}
const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    root: { type: "string" },
    out: { type: "string" },
    documents: { type: "string" },
    suites: { type: "string" },
    detail: { type: "boolean" },
  },
});
const command = positionals[0];
if (
  positionals.length !== 1 ||
  (command !== "documents" && command !== "suites")
)
  refuse("Choose exactly one command.");
const rootArg = values.root ?? process.env.SOURCE_TASTER_QUALIFICATION_ROOT;
if (!rootArg) refuse("--root or SOURCE_TASTER_QUALIFICATION_ROOT is required.");
if (!values.out) refuse("--out is required.");
const root = resolve(rootArg);
const outDir = isAbsolute(values.out) ? values.out : join(root, values.out);
if (relative(root, outDir).startsWith("..") || relative(root, outDir) === "")
  refuse("--out must be a directory inside the private checkout.");

async function sha256(path: string) {
  return createHash("sha256")
    .update(await readFile(path))
    .digest("hex");
}
/** ADR-0006 / private README: SHA-256 over every file except manifest.json. */
async function contentHash(directory: string) {
  const files: string[] = [];
  async function walk(current: string) {
    for (const entry of await readdir(current, { withFileTypes: true })) {
      const path = join(current, entry.name);
      if (entry.isDirectory()) await walk(path);
      else files.push(relative(directory, path));
    }
  }
  await walk(directory);
  const lines = await Promise.all(
    files
      .filter((file) => file !== "manifest.json")
      .sort()
      .map(async (file) => `${file}\0${await sha256(join(directory, file))}\n`),
  );
  return createHash("sha256").update(lines.join("")).digest("hex");
}
async function setIdentity(directory: string) {
  const manifest = JSON.parse(
    await readFile(join(directory, "manifest.json"), "utf8"),
  ) as { tag: string; contentHash: string; status: string };
  const actual = await contentHash(directory);
  if (manifest.status !== "frozen" || actual !== manifest.contentHash)
    throw new Error("A frozen set must match its manifest hash.");
  return { tag: manifest.tag, contentHash: actual };
}
async function writeOnce(name: string, value: unknown) {
  await mkdir(outDir, { recursive: true });
  await writeFile(join(outDir, name), JSON.stringify(value, null, 1) + "\n", {
    flag: "wx",
  });
}
const program = () => {
  const code = codeVersion();
  return { ...code, runner: "apps/server/scripts/q03-gate.ts" };
};
async function json<T>(path: string) {
  return JSON.parse(await readFile(path, "utf8")) as T;
}

// Normalization of the document comparison, fixed before any gate outcome:
// NFC, every dash form to "-", typographic quotes to ASCII, all whitespace
// removed (line wrapping and hanging indent are layout, not content).
// A leading list label ("[3] ", "(3) ", "3. ", "3) ") is numbering, not the
// Reference: it is stripped on both sides, so a truth entry kept with its
// label and a rendering numbered differently compare equal (#418). Added
// before fa-erf-05-v3 was measured and blind to it.
const listLabel = /^(?:\[\d+\]|\(\d+\)|\d+[.)])\s+/u;
function normalizeText(value: string) {
  return value
    .normalize("NFC")
    .trim()
    .replace(listLabel, "")
    .replace(/[‐-―−]/gu, "-")
    .replace(/[‘’]/gu, "'")
    .replace(/[“”]/gu, '"')
    .replace(/\s+/gu, "");
}

// Held-out sets: rule work never sees their per-entry differences.
const heldOutTags = new Set(["fa-erf-05-v1", "fa-erf-05-v2", "fa-erf-05-v3"]);
type Format = "pdf" | "docx" | "txt";
interface TruthDocument {
  id: string;
  language: string;
  layout: string;
  files: Record<Format, string>;
  references: string[];
  referenceCount: number;
}
type Failure =
  | "extraction-failed"
  | "no-region-detected"
  | "entries-merged"
  | "entry-split"
  | "entry-missing"
  | "extra-entry"
  | "text-differs"
  | "order-differs";

function classify(emitted: string[], truth: string[]): Failure[] {
  const kinds = new Set<Failure>();
  if (!emitted.length) kinds.add("no-region-detected");
  const truthSet = new Set(truth);
  const emittedSet = new Set(emitted);
  for (const entry of emitted) {
    if (truthSet.has(entry)) continue;
    if (truth.filter((t) => entry.includes(t)).length > 1)
      kinds.add("entries-merged");
    else if (truth.some((t) => t.includes(entry) && t !== entry))
      kinds.add("entry-split");
    else if (truth.some((t) => entry.includes(t))) kinds.add("extra-entry");
    else kinds.add("extra-entry");
  }
  for (const entry of truth)
    if (
      !emittedSet.has(entry) &&
      !emitted.some((e) => e.includes(entry) || entry.includes(e))
    )
      kinds.add("entry-missing");
  if (
    !kinds.size &&
    (emitted.length !== truth.length || emitted.some((e, i) => e !== truth[i]))
  )
    kinds.add("order-differs");
  if (!kinds.size) kinds.add("text-differs");
  return [...kinds];
}

interface DocumentResult {
  id: string;
  language: string;
  layout: string;
  expected: number;
  formats: Record<
    string,
    { pass: boolean; emitted: number; failures: Failure[] }
  >;
  pass: boolean;
}

async function documents() {
  const directory = resolve(root, values.documents ?? "fa-erf-05-documents");
  const identity = await setIdentity(directory);
  // Held-out discipline: no per-entry output for the frozen gate set.
  if (values.detail && heldOutTags.has(identity.tag))
    refuse("--detail is refused for the held-out set.");
  const truth = await json<TruthDocument[]>(join(directory, "documents.json"));
  const parser = createParser();
  const results: DocumentResult[] = [];
  for (const document of truth) {
    const expected = document.references.map(normalizeText);
    if (expected.length !== document.referenceCount)
      throw new Error("Truth reference count is inconsistent.");
    const perFormat: Record<
      string,
      { pass: boolean; emitted: number; failures: Failure[] }
    > = {};
    for (const format of ["pdf", "docx", "txt"] as const) {
      const bytes = new Uint8Array(
        await readFile(join(directory, document.files[format])),
      );
      try {
        // PDF/DOCX follow the upload route (list mode); plain text follows
        // the pasted-document route. The Docker boundary is bypassed, the
        // adapter code is the same (ADR-0015).
        const text =
          format === "pdf"
            ? (await extractPdf(bytes, defaultExtractionLimits.pages)).text
            : format === "docx"
              ? (
                  await extractDocx(
                    bytes,
                    defaultExtractionLimits.expandedBytes,
                  )
                ).text
              : new TextDecoder().decode(bytes);
        const selection = detectBibliography(text, { list: format !== "txt" });
        // Pasted text without a detected region falls back to a list parse
        // of the whole text, as the product's structuring route does
        // (`structureCurrent` without AI); the upload route has no fallback.
        const structured =
          format === "txt" && selection.regions.length === 0
            ? parser.structure(text)
            : structureSelection(parser, text, selection.regions, 1000);
        const emitted = structured.references.map((r) =>
          normalizeText(r.originalText),
        );
        const pass =
          emitted.length === expected.length &&
          emitted.every((entry, index) => entry === expected[index]);
        perFormat[format] = {
          pass,
          emitted: emitted.length,
          failures: pass ? [] : classify(emitted, expected),
        };
        if (values.detail && !pass) {
          console.log(
            `${document.id} ${format} expected=${expected.length} emitted=${emitted.length}`,
          );
          for (const entry of emitted.filter((e) => !expected.includes(e)))
            console.log(`  extra   ${entry.slice(0, 160)}`);
          for (const entry of expected.filter((e) => !emitted.includes(e)))
            console.log(`  missing ${entry.slice(0, 160)}`);
        }
      } catch {
        perFormat[format] = {
          pass: false,
          emitted: 0,
          failures: ["extraction-failed"],
        };
      }
    }
    results.push({
      id: document.id,
      language: document.language,
      layout: document.layout,
      expected: expected.length,
      formats: perFormat,
      // The document passes only when all three renderings pass.
      pass: Object.values(perFormat).every((entry) => entry.pass),
    });
  }
  const passed = results.filter((r) => r.pass).length;
  const formatCounts = Object.fromEntries(
    (["pdf", "docx", "txt"] as const).map((format) => [
      format,
      results.filter((r) => r.formats[format]?.pass).length,
    ]),
  );
  const tally = <K extends string>(key: (r: DocumentResult) => K) => {
    const table: Record<string, { n: number; passed: number }> = {};
    for (const r of results) {
      const entry = (table[key(r)] ??= { n: 0, passed: 0 });
      entry.n++;
      if (r.pass) entry.passed++;
    }
    return table;
  };
  const failureKinds: Record<string, number> = {};
  for (const r of results)
    for (const [format, entry] of Object.entries(r.formats))
      for (const kind of entry.failures) {
        const key = `${format}:${r.layout}:${kind}`;
        failureKinds[key] = (failureKinds[key] ?? 0) + 1;
      }
  const aggregate = {
    documents: results.length,
    passed,
    bound: 19,
    // The 19/20 bound applies to the 20-document gate only; other sets
    // (the development corpus) report the same ratio as a rate.
    passRate: Number((passed / results.length).toFixed(3)),
    gate:
      results.length !== 20
        ? "not-applicable"
        : passed >= 19
          ? "passed"
          : "failed",
    formatCounts,
    byLanguage: tally((r) => r.language),
    byLayout: tally((r) => r.layout),
    failureKinds,
  };
  await writeOnce("documents.json", {
    kind: "q03-documents",
    set: identity,
    rules: { bibliography: bibliographyRulesVersion },
    code: program(),
    aggregate,
    results,
  });
  console.log(JSON.stringify({ set: identity, aggregate }, null, 1));
}

// ---- Interchange suites -------------------------------------------------

const routeOf = (type: string | undefined) =>
  outside.has(type ?? "")
    ? "outside-coverage"
    : isBookReference(type)
      ? "books"
      : ["webpage", "post-weblog", "post"].includes(type ?? "")
        ? "web"
        : "articles";
const normalizeField = (s?: string) =>
  (s ?? "")
    .normalize("NFC")
    .replace(/&amp;/gu, "&")
    .replace(/\s+/gu, " ")
    .trim();

interface ImportMeta {
  file: string;
  dialect: string;
  format: "bib" | "ris";
  recordCount: number;
  expectedReferences: {
    doi: string;
    title: string;
    year: string;
    type: string;
    firstAuthorFamily: string;
  }[];
}
interface RoundtripMeta {
  name: string;
  file: string;
  format: "bib" | "ris";
}
interface UnicodeCase {
  id: string;
  canonical: string;
  input: string;
  variant: string;
  expectation: "same-as-canonical" | "deviation" | "parse-only";
  style: string;
  language: string;
  sourceType: string;
  acceptedIdentifiers: { type: string; value: string }[];
}

async function suites() {
  const base = values.suites ? resolve(root, values.suites) : root;
  const identities = {
    import: await setIdentity(join(base, "import-suite")),
    exportRoundtrip: await setIdentity(join(base, "export-roundtrip-suite")),
    cslRendering: await setIdentity(join(base, "csl-rendering-suite")),
    unicode: await setIdentity(join(base, "unicode-suite")),
  };
  const items: Record<string, unknown[]> = {
    import: [],
    roundtrip: [],
    csl: [],
    unicode: [],
  };

  // Imports: the earlier verification checked count, title and DOI (legacy).
  // The current criterion adds year, CSL type, first author and source route.
  for (const meta of await json<ImportMeta[]>(
    join(base, "import-suite/imports.json"),
  )) {
    const text = await readFile(join(base, "import-suite", meta.file), "utf8");
    const format =
      meta.format === "bib" ? ("bibtex" as const) : ("ris" as const);
    const got = importLibrary({ format, text }, 300);
    const failures = new Set<string>();
    const legacy = new Set<string>();
    if (got.references.length !== meta.recordCount) {
      failures.add("count");
      legacy.add("count");
    }
    for (
      let n = 0;
      n < Math.min(got.references.length, meta.expectedReferences.length);
      n++
    ) {
      const csl = got.references[n]!.csl;
      const expected = meta.expectedReferences[n]!;
      if (normalizeField(csl.title) !== normalizeField(expected.title)) {
        failures.add("title");
        legacy.add("title");
      }
      if (csl.DOI?.toLowerCase() !== expected.doi.toLowerCase()) {
        failures.add("doi");
        legacy.add("doi");
      }
      if (issuedYear(csl) !== expected.year) failures.add("year");
      if (csl.type !== expected.type) failures.add("type");
      if (routeOf(csl.type) !== routeOf(expected.type)) failures.add("route");
      if (
        (csl.author?.[0]?.family ?? "").normalize("NFC") !==
        expected.firstAuthorFamily.normalize("NFC")
      )
        failures.add("first-author");
      if (!got.references[n]!.imported) failures.add("import-provenance");
    }
    items.import!.push({
      file: meta.file,
      dialect: meta.dialect,
      format: meta.format,
      records: got.references.length,
      pass: failures.size === 0,
      legacyPass: legacy.size === 0,
      failures: [...failures],
    });
  }

  // Byte-preserving round trips plus the CSL-JSON and BibTeX export paths.
  for (const meta of await json<RoundtripMeta[]>(
    join(base, "export-roundtrip-suite/cases.json"),
  )) {
    const text = await readFile(
      join(base, "export-roundtrip-suite", meta.file),
      "utf8",
    );
    const format =
      meta.format === "bib" ? ("bibtex" as const) : ("ris" as const);
    const got = importLibrary({ format, text }, 300);
    const failures = new Set<string>();
    const references = got.references.map((r, index) => ({
      id: `r${index}`,
      originalText: r.originalText,
      fields: r.csl,
      imported: { format, fields: r.csl },
    }));
    for (const r of references) {
      if (
        roundTrip({
          originalText: r.originalText,
          fields: r.fields,
          imported: r.imported,
        }) !== r.originalText
      )
        failures.add("unchanged-bytes");
      const changed = roundTrip({
        originalText: r.originalText,
        fields: { ...r.fields, title: "Qualification changed title" },
        imported: r.imported,
      });
      if (!changed.includes("Qualification changed title"))
        failures.add("edit-not-applied");
    }
    const imported = referenceExporter("imported-format", references).serialize(
      references,
    );
    if (imported !== references.map((r) => r.originalText).join(""))
      failures.add("imported-format-export");
    // CSL-JSON keeps the original text in `custom` and the fields intact.
    const cslJson = JSON.parse(
      referenceExporter("csl-json", references).serialize(references),
    ) as { title?: string; DOI?: string; custom?: { originalText?: string } }[];
    if (
      cslJson.length !== references.length ||
      cslJson.some(
        (item, i) =>
          item.custom?.originalText !== references[i]!.originalText ||
          item.title !== references[i]!.fields.title ||
          item.DOI !== references[i]!.fields.DOI,
      )
    )
      failures.add("csl-json");
    // Traditional BibTeX export re-imports with the same records.
    const bibtex = referenceExporter("bibtex", references).serialize(
      references,
    );
    const again = importLibrary({ format: "bibtex", text: bibtex }, 300);
    if (
      again.references.length !== references.length ||
      again.references.some(
        (r, i) =>
          normalizeField(r.csl.title) !==
            normalizeField(references[i]!.fields.title) ||
          r.csl.DOI?.toLowerCase() !== references[i]!.fields.DOI?.toLowerCase(),
      )
    )
      failures.add("bibtex-reimport");
    items.roundtrip!.push({
      name: meta.name,
      format: meta.format,
      records: references.length,
      pass: failures.size === 0,
      failures: [...failures],
    });
  }

  // CSL rendering: regression snapshots of the product renderer.
  const cslItems = await json<{ id: string; language: string; csl: Csl }[]>(
    join(base, "csl-rendering-suite/items.json"),
  );
  const snapshots = await json<{
    styles: string[];
    snapshots: Record<string, Record<string, string>>;
  }>(join(base, "csl-rendering-suite/snapshots.json"));
  for (const item of cslItems)
    for (const style of snapshots.styles) {
      let match: boolean;
      try {
        match =
          render([item.csl], style as never, true).entries[0]?.text ===
          snapshots.snapshots[item.id]?.[style];
      } catch {
        match = false;
      }
      items.csl!.push({
        item: item.id,
        style,
        language: item.language,
        pass: match,
      });
    }

  // Unicode: product parser plus the product's own text comparison.
  const parser = createParser();
  for (const c of await json<UnicodeCase[]>(
    join(base, "unicode-suite/cases.json"),
  )) {
    const failures = new Set<string>();
    try {
      const inputs = parser.structure(c.input).references;
      const canonical = parser.structure(c.canonical).references;
      if (inputs.length !== 1) failures.add("input-not-one-reference");
      if (c.expectation !== "parse-only") {
        const a = inputs[0]?.csl;
        const b = canonical[0]?.csl;
        if (!a || !b) failures.add("canonical-not-parsed");
        else {
          const title = textScore(a.title ?? "", b.title ?? "");
          if (c.expectation === "same-as-canonical") {
            if (!title.fullAgreement) failures.add("title-differs");
            if (issuedYear(a) !== issuedYear(b)) failures.add("year-differs");
          } else if (title.fullAgreement) failures.add("deviation-lost");
        }
        const expectedDoi = c.acceptedIdentifiers.find((i) => i.type === "doi");
        const got = inputs[0]?.csl.DOI;
        if (
          expectedDoi &&
          (!got || normalizeDoi(got) !== normalizeDoi(expectedDoi.value))
        )
          failures.add("identifier");
      }
    } catch {
      failures.add("threw");
    }
    items.unicode!.push({
      id: c.id,
      variant: c.variant,
      expectation: c.expectation,
      style: c.style,
      language: c.language,
      pass: failures.size === 0,
      failures: [...failures],
    });
  }

  const count = (list: unknown[], key = "pass") => ({
    n: list.length,
    passed: list.filter((x) => (x as Record<string, unknown>)[key]).length,
  });
  const by = (list: unknown[], field: string) => {
    const table: Record<string, { n: number; passed: number }> = {};
    for (const x of list as Record<string, unknown>[]) {
      const entry = (table[String(x[field])] ??= { n: 0, passed: 0 });
      entry.n++;
      if (x.pass) entry.passed++;
    }
    return table;
  };
  const failureTally = (list: unknown[]) => {
    const table: Record<string, number> = {};
    for (const x of list as { failures?: string[] }[])
      for (const f of x.failures ?? []) table[f] = (table[f] ?? 0) + 1;
    return table;
  };
  const aggregate = {
    import: {
      files: count(items.import!),
      filesLegacyCriterion: count(items.import!, "legacyPass"),
      records: (items.import as { records: number }[]).reduce(
        (sum, x) => sum + x.records,
        0,
      ),
      byDialectFormat: Object.fromEntries(
        Object.entries(
          by(
            (
              items.import as {
                dialect: string;
                format: string;
                pass: boolean;
              }[]
            ).map((x) => ({ ...x, key: `${x.dialect}/${x.format}` })),
            "key",
          ),
        ),
      ),
      failures: failureTally(items.import!),
    },
    roundtrip: {
      cases: count(items.roundtrip!),
      byFormat: by(items.roundtrip!, "format"),
      failures: failureTally(items.roundtrip!),
      risExport: "imported-format only; RIS export is a hook (ADR-0011)",
    },
    csl: {
      renderings: count(items.csl!),
      styles: snapshots.styles.length,
      byStyle: by(items.csl!, "style"),
      byLanguage: by(items.csl!, "language"),
      rendererVersion,
      note: "Regression snapshots generated by the product renderer; not an independent CSL conformance check.",
    },
    unicode: {
      cases: count(items.unicode!),
      byExpectation: by(items.unicode!, "expectation"),
      byVariant: by(items.unicode!, "variant"),
      failures: failureTally(items.unicode!),
    },
  };
  await writeOnce("suites.json", {
    kind: "q03-suites",
    sets: identities,
    code: program(),
    aggregate,
    items,
  });
  console.log(JSON.stringify({ sets: identities, aggregate }, null, 1));
}

await stat(root);
if (command === "documents") await documents();
else await suites();

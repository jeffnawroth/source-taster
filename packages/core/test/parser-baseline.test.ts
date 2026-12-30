// SPDX-License-Identifier: AGPL-3.0-or-later
// Regression guard for parser changes (#479). The fixture is every input the
// core and server parser tests handed to `structure()` (except the 1000-entry
// limit list), with the fields `citation-styles/7` read from it. It was frozen
// before the citation-styles/8 rules and is never regenerated: a newer parser
// may add grounded fields, but it never loses or changes one.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createParser, type Csl } from "../src/structuring.ts";

const baseline = JSON.parse(
  readFileSync(
    new URL("fixtures/parser-baseline.json", import.meta.url),
    "utf8",
  ),
) as { text: string; references: Csl[] }[];

// Fields a citation-styles/8 rule deliberately reads better, pinned to their
// new value. Every other field of every fixture is unchanged.
const improved: Record<string, Partial<Csl>> = {
  // Class 1: an abbreviation inside an APA title is no sentence break.
  "Moore, T. (2018). Reading 42 U.S.C. § 1983 after a decade. Civil Rights Review, 7(1), 33–58.":
    {
      title: "Reading 42 U.S.C. § 1983 after a decade",
      "container-title": "Civil Rights Review",
    },
  // Class 2: a date of access behind the DOI is no part of it (#535).
  "Flow over a shallow bed. https://doi.org/10.1234/river. Accessed May 12, 2024.":
    { DOI: "10.1234/river" },
};

test("every existing parser fixture keeps each field it had", () => {
  const parser = createParser();
  assert.ok(baseline.length > 200);
  for (const { text, references: before } of baseline) {
    const { references } = parser.structure(text);
    assert.equal(references.length, before.length, text);
    references.forEach((reference, index) => {
      const expected = { ...before[index]!, ...improved[text] };
      for (const [key, value] of Object.entries(expected))
        assert.deepEqual(
          reference.csl[key as keyof Csl],
          value,
          `${key} of entry ${index} in ${JSON.stringify(text)}`,
        );
      // Added fields are grounded in the text like every other field.
      for (const { raw, span } of Object.values(reference.fieldSources))
        if (span) assert.equal(text.slice(span.start, span.end), raw);
    });
  }
});

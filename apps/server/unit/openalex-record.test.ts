// SPDX-License-Identifier: AGPL-3.0-or-later
// Synthetic answers: names and journals as OpenAlex spells them (#535).
import { test } from "node:test";
import assert from "node:assert/strict";
import { openalexAdapter } from "../src/sources/openalex.ts";
import { displayName } from "../src/sources/shared.ts";

test("a display name is split into family and given names", () => {
  for (const [name, family, given] of [
    ["Berta Alphason", "Alphason", "Berta"],
    ["Alphason", "Alphason", undefined],
    // The family name first, as some publishers deliver it.
    ["Alphason, Berta", "Alphason", "Berta"],
    ["Alphason, Berta-Lena M.", "Alphason", "Berta-Lena M."],
    ["von der Alpha, Berta", "von der Alpha", "Berta"],
    // A degree at the end is no family name. Initials stay, because the first
    // name may be the family name.
    ["Berta Alphason M.A.", "Alphason", "Berta M.A."],
    ["Zhang Wei M.", "M.", "Zhang Wei"],
  ] as const)
    assert.deepEqual(
      displayName(name),
      { family, ...(given ? { given } : {}) },
      name,
    );
});

test("a comma before a suffix or inside a corporate name is no swapped name", () => {
  for (const name of [
    "Berta Alphason, Jr.",
    "Berta Alphason, III",
    "Berta Alphason, PhD",
    "Imaginary Academies of Lamps, Lanterns, and Paper",
  ])
    assert.equal(displayName(name).family, name.split(" ").at(-1), name);
});

const container = async (source: Record<string, unknown>, type = "article") => {
  const { candidate } = await openalexAdapter(
    (name, _url, _deadline, operation) =>
      Promise.resolve({
        body: {
          id: "https://openalex.org/W1",
          type,
          title: "Synthetic lattice growth",
          doi: "https://doi.org/10.5555/lattice.1",
          primary_location: { source },
        },
        evidence: {
          source: name,
          operation: operation ?? "doi",
          outcome: "unavailable",
          reason: "response",
          status: 200,
          attempts: 1,
          durationMs: 0,
          observedAt: new Date(0).toISOString(),
        },
      }),
    "https://api.openalex.org",
  ).lookup("doi", "10.5555/lattice.1", 0);
  assert.ok(candidate);
  return candidate.csl["container-title"];
};
test("a repository that keeps a copy is not the journal", async () => {
  assert.equal(
    await container({
      display_name: "University of Nowhere Repository",
      type: "repository",
    }),
    undefined,
  );
  // A preprint or a thesis appears there.
  for (const work of ["preprint", "dissertation"])
    assert.equal(
      await container({ display_name: "arXiv", type: "repository" }, work),
      "arXiv",
    );
  for (const type of ["journal", "conference", null])
    assert.equal(
      await container({ display_name: "Journal of Lamps", type }),
      "Journal of Lamps",
    );
});

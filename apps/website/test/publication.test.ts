// SPDX-License-Identifier: AGPL-3.0-or-later
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cp, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { test, type TestContext } from "node:test";

const website = resolve(import.meta.dirname, "..");
const project = resolve(website, "../..");
const review = {
  reviewer: "Fixture reviewer",
  date: "2026-12-10",
  evidence: "review.txt",
};
const lawyer = { kind: "lawyer-reviewed" };
const operator = {
  kind: "operator-approved",
  generator: "Fixture Generator",
  crossCheckDate: "2026-12-09",
};

async function fixture(
  t: TestContext,
  approval: Record<string, string>,
  paidPlansActive?: unknown,
  editAfterApproval = false,
) {
  const tree = await mkdtemp(resolve(tmpdir(), "website-publication-"));
  t.after(() => rm(tree, { recursive: true, force: true }));
  const root = resolve(tree, "apps/website");
  for (const path of [
    ".nvmrc",
    "package.json",
    "pnpm-lock.yaml",
    "pnpm-workspace.yaml",
    "docs/dependency-policy.md",
    "docs/research/115-native-license-terms.md",
    "scripts",
    "apps/website/src",
    "apps/website/content",
    "apps/website/scripts",
    "apps/website/qualification",
    "apps/website/public",
    "apps/website/astro.config.mjs",
    "apps/website/hosting.ts",
    "apps/website/package.json",
    "apps/website/claims.json",
    "packages/brand",
    "packages/design-tokens",
    "packages/i18n",
    "packages/release-imagery/exports",
    "packages/ui",
  ]) {
    await cp(resolve(project, path), resolve(tree, path), {
      recursive: true,
      filter: (path) => !path.split("/").includes("node_modules"),
    });
  }
  const check = (...args: string[]) =>
    spawnSync(
      process.execPath,
      [
        resolve(website, "scripts/publication-check.ts"),
        "--root",
        root,
        ...args,
      ],
      { encoding: "utf8" },
    );
  await writeFile(resolve(root, "review.txt"), "Test-only review evidence.");
  const legalVersions = { de: {}, en: {} };
  for (const language of ["de", "en"] as const) {
    for (const id of ["legal-notice", "terms", "privacy", "withdrawal"]) {
      const version = "fixture-v1";
      Object.assign(legalVersions[language], { [id]: version });
      const doc = {
        language,
        id,
        version,
        status: "approved",
        approval: null,
        title: "Test legal text",
        summary: "Fixture for publication tests",
        paragraphs: ["Fixture paragraph"],
      };
      const sha256 = createHash("sha256")
        .update(JSON.stringify(doc))
        .digest("hex");
      await writeFile(
        resolve(root, "content/legal", language, id, `${version}.json`),
        JSON.stringify({
          ...doc,
          paragraphs: editAfterApproval
            ? ["Edited after approval"]
            : doc.paragraphs,
          approval: { ...review, ...approval, sha256 },
        }),
      );
    }
  }
  const config = {
    schemaVersion: 1,
    paidPlansActive,
    domain: "https://fixture-publication.org",
    supportAddress: "support@fixture-publication.org",
    seller: {
      name: "Fixture Company",
      address: "100 Fixture Lane",
      country: "Germany",
      legalDetails: "Test-only seller identity",
    },
    legalVersions,
    reviews: {},
  };
  const path = resolve(root, "publication.json");
  await writeFile(path, JSON.stringify(config));
  const fingerprint = check("--digest");
  assert.equal(fingerprint.status, 0, fingerprint.stderr);
  const reviews = Object.fromEntries(
    ["legal", "claims", "dependencies", "accessibility", "translation"].map(
      (kind) => [kind, { ...review, sha256: fingerprint.stdout.trim() }],
    ),
  );
  await writeFile(path, JSON.stringify({ ...config, reviews }));
  return check();
}

void test("the publication gate accepts generator-cross-checked Operator approval for the default free preview", async (t) => {
  const result = await fixture(t, operator);
  assert.equal(result.status, 0, result.stderr);
});

void test("the publication gate requires lawyer review once paid Plans are active", async (t) => {
  const result = await fixture(t, operator, true);
  assert.equal(result.status, 1, result.stderr);
  assert.match(
    result.stderr,
    /en\/terms: lawyer-reviewed legal version required/,
  );
});

for (const paid of [false, true]) {
  const profile = paid ? "paid Plans" : "the free preview";
  void test(`lawyer-reviewed text publishes with ${profile}`, async (t) => {
    const result = await fixture(t, lawyer, paid);
    assert.equal(result.status, 0, result.stderr);
  });

  void test(`editing an approved text blocks publication with ${profile}`, async (t) => {
    const result = await fixture(t, lawyer, paid, true);
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /en\/terms: approved legal version required/);
  });
}

void test("the publication gate rejects ambiguous paid-Plan configuration", async (t) => {
  const result = await fixture(t, lawyer, "false");
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /paidPlansActive must be a boolean/);
});

void test("Operator approval requires the generator name and a valid cross-check date", async (t) => {
  const result = await fixture(t, {
    ...operator,
    crossCheckDate: "2026-02-30",
  });
  assert.equal(result.status, 1, result.stderr);
  assert.match(
    result.stderr,
    /en\/terms: valid legal approval kind and details required/,
  );
  const missingGenerator = await fixture(t, { ...operator, generator: "" });
  assert.equal(missingGenerator.status, 1, missingGenerator.stderr);
  assert.match(
    missingGenerator.stderr,
    /en\/terms: valid legal approval kind and details required/,
  );
});

void test("an approval without a kind cannot publish", async (t) => {
  const result = await fixture(t, {});
  assert.equal(result.status, 1, result.stderr);
  assert.match(
    result.stderr,
    /en\/terms: valid legal approval kind and details required/,
  );
});

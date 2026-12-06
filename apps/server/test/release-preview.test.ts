// SPDX-License-Identifier: AGPL-3.0-or-later
// #404 public-preview release profile (ADR-0030). The profile waives exactly
// one requirement, an eligible Measured configuration, and refuses unless the
// notices are shipped in both clients, no imagery claim is qualified, no
// deferred Data source or AI route is enabled, and the fifty-Check replay
// passes. Synthetic fixtures only; the repository files are built in a tmp dir.
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  checkPreviewRelease,
  deferredRoutes,
  type PreviewReleaseInput,
} from "../src/quality/preview-release.ts";
import { checkRelease } from "../src/quality/release.ts";
import { passingReport, syntheticSha } from "./support/load-reports.ts";

const repository = fileURLToPath(new URL("../../..", import.meta.url));
const server = fileURLToPath(new URL("..", import.meta.url));
const code = { sha: syntheticSha, dirty: false };

let root: string;
let loadReport: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "st-404-preview-"));
  loadReport = join(root, "load-report.json");
  await writeFile(
    loadReport,
    JSON.stringify(passingReport({ enabledSources: [] })),
  );
  await writeRepository();
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const repositoryRoot = () => join(root, "repository");
async function put(path: string, content: string) {
  const file = join(repositoryRoot(), path);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, content);
}
const messages = (extra: Record<string, string> = {}) =>
  JSON.stringify({
    skeleton_notice: "Development preview. This is a public preview.",
    doi_uncalibrated: "Development preview: uncalibrated rules.",
    ...extra,
  });
const claimsSource = (qualified = "null") => `
export const claims = [
  {
    id: "side-panel",
    text: { en: "a", de: "b" },
    qualified: ${qualified},
    evidence: { doc: "d", spec: "s", title: "t" },
  },
  {
    id: "verdict-per-reference",
    text: { en: "a", de: "b" },
    qualified: null,
    evidence: { doc: "d", spec: "s", title: "t" },
  },
];
`;
const manifest = (changes: Record<string, unknown> = {}) =>
  JSON.stringify({
    status: "final",
    releaseQualified: false,
    images: [
      { file: "a.png", claims: ["side-panel"] },
      { file: "b.png", claims: ["side-panel", "verdict-per-reference"] },
    ],
    ...changes,
  });
async function writeRepository() {
  await put("packages/i18n/messages/en.json", messages());
  await put("packages/i18n/messages/de.json", messages());
  await put(
    "packages/ui/src/check-workspace.tsx",
    "const a = <span>{m.skeleton_notice()}</span>;",
  );
  await put(
    "packages/ui/src/reference-outcome.tsx",
    "const a = <span>{m.doi_uncalibrated()}</span>;",
  );
  await put(
    "apps/web/src/main.tsx",
    'import { CheckWorkspace } from "@source-taster/ui/check-workspace";',
  );
  await put(
    "apps/extension/src/panel.tsx",
    'import { CheckWorkspace } from "@source-taster/ui/check-workspace";',
  );
  await put("packages/release-imagery/exports/manifest.json", manifest());
  await put("packages/release-imagery/src/claims.ts", claimsSource());
}
const preview = (changes: Partial<PreviewReleaseInput> = {}) =>
  checkPreviewRelease({
    repositoryRoot: repositoryRoot(),
    loadReport,
    code,
    env: {},
    ...changes,
  });

describe("public-preview profile", () => {
  it("passes a clean tree with notices, unqualified claims, no deferred route and a passing replay, and names itself", async () => {
    const result = await preview();
    expect(result).toEqual({
      profile: "public-preview",
      releasable: true,
      reasons: [],
    });
  });

  it("does not need a Measured configuration, a measurement root or calibrated rules", async () => {
    // The normal profile refuses this very input on all three counts.
    const normal = await checkRelease({
      root: undefined,
      loadReport,
      code,
      runtimeCalibration: "uncalibrated",
    });
    expect(normal.releasable).toBe(false);
    expect(normal.reasons).toEqual(
      expect.arrayContaining([
        "uncalibrated",
        "no-measured-configuration",
        "no-measurement-location",
      ]),
    );
    expect((await preview()).releasable).toBe(true);
  });

  it("keeps the replay requirement exactly as the normal profile has it", async () => {
    expect((await preview({ loadReport: undefined })).reasons).toEqual([
      "no-load-report",
    ]);
    expect(
      (await preview({ loadReport: join(root, "absent.json") })).reasons,
    ).toEqual(["load-report-unreadable"]);
    const synthetic = join(root, "synthetic.json");
    await writeFile(
      synthetic,
      JSON.stringify(
        passingReport({
          enabledSources: [],
          evidence: {
            provenance: "synthetic-witness",
            unmatchedRequests: 0,
            requests: {},
          },
        }),
      ),
    );
    expect((await preview({ loadReport: synthetic })).reasons).toContain(
      "load-synthetic-evidence",
    );
    const small = join(root, "small.json");
    const report = passingReport({ enabledSources: [] });
    report.checks = report.checks.slice(0, 10);
    await writeFile(small, JSON.stringify(report));
    expect((await preview({ loadReport: small })).reasons).toContain(
      "load-scope-reduced",
    );
  });

  it("refuses a replay of another code version and a dirty tree", async () => {
    const other = await preview({
      code: { sha: "b".repeat(40), dirty: false },
    });
    expect(other.reasons).toContain("load-code-version-mismatch");
    const dirty = await preview({ code: { ...code, dirty: true } });
    expect(dirty.reasons).toContain("code-version-dirty");
  });

  it("compares the replay with the reviewed configuration when one is given, as the normal profile does", async () => {
    const result = await preview({
      expected: { enabledSources: ["europepmc"], searchSettings: null },
    });
    expect(result.reasons).toContain("load-sources-mismatch");
  });

  describe("development-preview notices", () => {
    for (const locale of ["en", "de"]) {
      for (const key of ["skeleton_notice", "doi_uncalibrated"]) {
        it(`refuses without ${key} in ${locale}`, async () => {
          await put(
            `packages/i18n/messages/${locale}.json`,
            JSON.stringify({
              [key === "skeleton_notice"
                ? "doi_uncalibrated"
                : "skeleton_notice"]: "x",
            }),
          );
          const result = await preview();
          expect(result.releasable).toBe(false);
          expect(result.reasons).toEqual([`notice-missing:${key}:${locale}`]);
        });
      }
      it(`refuses an empty notice in ${locale}`, async () => {
        await put(
          `packages/i18n/messages/${locale}.json`,
          messages({ skeleton_notice: "  " }),
        );
        expect((await preview()).reasons).toEqual([
          `notice-missing:skeleton_notice:${locale}`,
        ]);
      });
    }

    it("refuses an unreadable catalogue", async () => {
      await put("packages/i18n/messages/de.json", "{ not json");
      expect((await preview()).reasons).toEqual([
        "notice-catalogue-unreadable:de",
      ]);
    });

    it("refuses when a notice is no longer rendered by the shared UI", async () => {
      await put("packages/ui/src/check-workspace.tsx", "const a = null;");
      expect((await preview()).reasons).toEqual([
        "notice-not-rendered:skeleton_notice",
      ]);
      await writeRepository();
      await put("packages/ui/src/reference-outcome.tsx", "const a = null;");
      expect((await preview()).reasons).toEqual([
        "notice-not-rendered:doi_uncalibrated",
      ]);
    });

    it("refuses when a client does not mount the shared workspace", async () => {
      await put("apps/extension/src/panel.tsx", "export {};");
      expect((await preview()).reasons).toEqual([
        "notice-client-missing:extension",
      ]);
      await writeRepository();
      await put("apps/web/src/main.tsx", "export {};");
      expect((await preview()).reasons).toEqual(["notice-client-missing:web"]);
    });
  });

  describe("release imagery", () => {
    it("refuses a manifest that says the release is qualified", async () => {
      await put(
        "packages/release-imagery/exports/manifest.json",
        manifest({ releaseQualified: true }),
      );
      expect((await preview()).reasons).toEqual(["imagery-release-qualified"]);
    });

    it("refuses a manifest without the flag, or an unreadable one", async () => {
      await put(
        "packages/release-imagery/exports/manifest.json",
        JSON.stringify({ images: [] }),
      );
      expect((await preview()).reasons).toEqual(["imagery-release-qualified"]);
      await put("packages/release-imagery/exports/manifest.json", "nope");
      expect((await preview()).reasons).toEqual([
        "imagery-manifest-unreadable",
      ]);
    });

    it("refuses a qualified claim, naming it", async () => {
      await put(
        "packages/release-imagery/src/claims.ts",
        claimsSource('"docs/qualification.md"'),
      );
      expect((await preview()).reasons).toEqual([
        "imagery-claim-qualified:side-panel",
      ]);
    });

    it("fails closed on a claim whose qualification it cannot read", async () => {
      await put(
        "packages/release-imagery/src/claims.ts",
        claimsSource("qualification()"),
      );
      expect((await preview()).releasable).toBe(false);
      await put(
        "packages/release-imagery/src/claims.ts",
        "export const claims = [];",
      );
      expect((await preview()).reasons).toEqual(["imagery-claims-unreadable"]);
    });

    it("refuses an image that states a claim the catalogue does not know", async () => {
      await put(
        "packages/release-imagery/exports/manifest.json",
        manifest({ images: [{ file: "a.png", claims: ["fastest"] }] }),
      );
      expect((await preview()).reasons).toEqual([
        "imagery-claim-unknown:fastest",
      ]);
    });
  });

  describe("deferred routes (ADR-0030)", () => {
    it("names each deferred Data source and the AI route once, with its issue", () => {
      expect(deferredRoutes.map((r) => r.route).sort()).toEqual([
        "ai-extraction",
        "googlebooks",
        "internetarchive",
        "openalex",
        "openlibrary",
        "semanticscholar",
        "url",
      ]);
      expect(
        Object.fromEntries(deferredRoutes.map((r) => [r.route, r.issue])),
      ).toEqual({
        semanticscholar: 136,
        openlibrary: 138,
        googlebooks: 138,
        url: 140,
        internetarchive: 140,
        openalex: 390,
        "ai-extraction": 159,
      });
    });

    for (const [name, route] of [
      ["SEMANTICSCHOLAR", "semanticscholar"],
      ["OPENLIBRARY", "openlibrary"],
      ["GOOGLEBOOKS", "googlebooks"],
      ["URL", "url"],
      ["INTERNETARCHIVE", "internetarchive"],
      ["OPENALEX", "openalex"],
    ] as const) {
      it(`refuses ${route} enabled in the environment`, async () => {
        const result = await preview({
          env: { [`SOURCE_TASTER_${name}_ENABLED`]: "true" },
        });
        expect(result.reasons).toEqual([
          `deferred-route-enabled:${route}:environment`,
        ]);
      });
    }

    it("accepts explicit false and the sources that need no contract", async () => {
      const result = await preview({
        env: {
          SOURCE_TASTER_OPENALEX_ENABLED: "false",
          SOURCE_TASTER_EUROPEPMC_ENABLED: "true",
          SOURCE_TASTER_ARXIV_ENABLED: "true",
        },
      });
      expect(result.releasable).toBe(true);
    });

    it("refuses AI extraction configured in the environment", async () => {
      for (const name of [
        "SOURCE_TASTER_AI_EXTRACTION",
        "SOURCE_TASTER_QUALITY_EXTRACTION",
      ]) {
        const result = await preview({ env: { [name]: "/some/adapter.ts" } });
        expect(result.reasons).toEqual([
          "deferred-route-enabled:ai-extraction:environment",
        ]);
      }
    });

    it("refuses a deferred source in the reviewed configuration", async () => {
      const result = await preview({
        expected: {
          enabledSources: ["openalex", "europepmc"],
          searchSettings: null,
        },
      });
      expect(result.reasons).toContain(
        "deferred-route-enabled:openalex:configuration",
      );
    });

    it("refuses a deferred source recorded in the replay report, whatever the environment says", async () => {
      await writeFile(
        loadReport,
        JSON.stringify(passingReport({ enabledSources: ["semanticscholar"] })),
      );
      const result = await preview();
      expect(result.reasons).toEqual([
        "deferred-route-enabled:semanticscholar:load-report",
      ]);
    });

    it("reports every blocking reason at once", async () => {
      await put("packages/ui/src/check-workspace.tsx", "");
      const result = await preview({
        loadReport: undefined,
        code: { ...code, dirty: true },
        env: { SOURCE_TASTER_OPENALEX_ENABLED: "true" },
      });
      expect(result.reasons).toEqual(
        expect.arrayContaining([
          "no-load-report",
          "code-version-dirty",
          "notice-not-rendered:skeleton_notice",
          "deferred-route-enabled:openalex:environment",
        ]),
      );
    });
  });

  it("is satisfied by the notices, clients and imagery claims in this repository", async () => {
    const result = await checkPreviewRelease({
      repositoryRoot: repository,
      loadReport,
      code,
      env: {},
    });
    expect(result.reasons).toEqual([]);
  });
});

describe("release-check command", () => {
  const run = (args: string[], env: Record<string, string> = {}) =>
    spawnSync(process.execPath, ["scripts/release-check.ts", ...args], {
      cwd: server,
      env: { PATH: process.env.PATH, ...env },
      encoding: "utf8",
    });

  it("leaves the normal profile unchanged: refuses with 78 and does not name a preview", () => {
    const result = run([]);
    expect(result.status).toBe(78);
    expect(result.stderr).toMatch(
      /^Release refused: no eligible Measured configuration/m,
    );
    expect(result.stderr).not.toMatch(/public-preview/);
  });

  it("refuses with 78 under the preview profile, names the profile and the reason", () => {
    const result = run(["--profile", "public-preview"]);
    expect(result.status).toBe(78);
    expect(result.stderr).toMatch(
      /^Release refused \(profile public-preview\)/m,
    );
    expect(result.stderr).toMatch(/^- no-load-report$/m);
    // The waived requirement is not reported as a reason.
    expect(result.stderr).not.toMatch(/no-measured-configuration|uncalibrated/);
  });

  it("refuses an unknown profile and a profile named only through the environment", () => {
    const unknown = run(["--profile", "preview"]);
    expect(unknown.status).toBe(78);
    expect(unknown.stderr).toMatch(/unknown release profile/i);
    const missing = run(["--profile"]);
    expect(missing.status).toBe(78);
    const envOnly = run([], {
      SOURCE_TASTER_RELEASE_PROFILE: "public-preview",
    });
    expect(envOnly.status).toBe(78);
    expect(envOnly.stderr).not.toMatch(/profile public-preview/);
  });

  it("accepts --profile=name and the explicit normal profile", () => {
    expect(run(["--profile=public-preview"]).stderr).toMatch(
      /profile public-preview/,
    );
    const normal = run(["--profile", "normal"]);
    expect(normal.status).toBe(78);
    expect(normal.stderr).toMatch(
      /^Release refused: no eligible Measured configuration/m,
    );
  });

  it("passes only on a clean tree and says that no quality claim is made", async () => {
    const dirty = spawnSync("git", ["status", "--porcelain"], {
      cwd: repository,
      encoding: "utf8",
    }).stdout.trim();
    if (dirty) return; // the pass output needs a clean, replayed code version
    const head = spawnSync("git", ["rev-parse", "HEAD"], {
      cwd: repository,
      encoding: "utf8",
    }).stdout.trim();
    const file = join(root, "head-report.json");
    await writeFile(
      file,
      JSON.stringify(
        passingReport({
          enabledSources: [],
          codeVersion: { sha: head, dirty: false },
        }),
      ),
    );
    const result = run(["--profile", "public-preview"], {
      SOURCE_TASTER_LOAD_REPORT: file,
    });
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    expect(result.stdout).toMatch(/profile public-preview/);
    expect(result.stdout).toMatch(/no quality claim/i);
    expect(await readFile(file, "utf8")).toContain(head);
  });
});

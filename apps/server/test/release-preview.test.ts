// SPDX-License-Identifier: AGPL-3.0-or-later
// #404 public-preview release profile (ADR-0030). The profile waives exactly
// one requirement, an eligible Measured configuration, and refuses unless the
// notices are shipped in both clients, no imagery claim is qualified, no
// deferred Data source or AI route is enabled, and the fifty-Check replay
// passes. Synthetic fixtures only; the repository files are built in a tmp dir.
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  checkPreviewRelease,
  type PreviewReleaseInput,
} from "../src/quality/preview-release.ts";
import { checkRelease } from "../src/quality/release.ts";
import { routeRightsReasons } from "../src/quality/route-rights.ts";
import { completeRights, routeRights } from "../ops/route-rights.mjs";
import { passingReport, syntheticSha } from "./support/load-reports.ts";

const repository = fileURLToPath(new URL("../../..", import.meta.url));
const server = fileURLToPath(new URL("..", import.meta.url));
const code = {
  sha: syntheticSha,
  dirty: false,
  verdictDigest: `sha256:${"c".repeat(64)}`,
};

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

  it("leaves the normal profile refusing without a passed Measured configuration, even with only rights-recorded routes", async () => {
    const normal = await checkRelease({
      root: undefined,
      loadReport,
      code,
      runtimeCalibration: "uncalibrated",
      env: {
        SOURCE_TASTER_EUROPEPMC_ENABLED: "true",
        SOURCE_TASTER_ARXIV_ENABLED: "true",
      },
    });
    expect(normal.releasable).toBe(false);
    expect(normal.reasons).toContain("no-measured-configuration");
    expect(normal.reasons.join()).not.toMatch(/route-without-rights/);
  });

  it("refuses a normal release until the User-Agent contact is real, whatever is enabled: Crossref is always queried (#299, #486)", async () => {
    const reasons = async (
      env: Record<string, string>,
      enabledSources: string[] = [],
    ) =>
      (
        await checkRelease({
          root: undefined,
          loadReport,
          code,
          runtimeCalibration: "uncalibrated",
          env,
          ...(enabledSources.length
            ? {
                expected: {
                  configuration: { enabledSources },
                  aiModel: null,
                  aiConfiguration: null,
                },
              }
            : {}),
        } as Parameters<typeof checkRelease>[0])
      ).reasons;
    for (const [env, sources] of [
      [{}, []],
      [{ SOURCE_TASTER_EUROPEPMC_ENABLED: "true" }, []],
      [
        {
          SOURCE_TASTER_ARXIV_ENABLED: "true",
          SOURCE_TASTER_USER_AGENT_CONTACT: "contact@example.invalid",
        },
        [],
      ],
      [{}, ["arxiv"]],
    ] as const)
      expect(await reasons({ ...env }, [...sources])).toContain(
        "user-agent-contact-unconfirmed",
      );
    expect(
      await reasons(
        {
          SOURCE_TASTER_EUROPEPMC_ENABLED: "true",
          SOURCE_TASTER_ARXIV_ENABLED: "true",
          SOURCE_TASTER_USER_AGENT_CONTACT: "operator@source-taster.test",
        },
        ["europepmc", "arxiv"],
      ),
    ).not.toContain("user-agent-contact-unconfirmed");
    expect(
      await reasons({
        SOURCE_TASTER_USER_AGENT_CONTACT: "operator@source-taster.test",
      }),
    ).not.toContain("user-agent-contact-unconfirmed");
  });

  it("checks the User-Agent contact in each deployment environment (#299, #486)", async () => {
    const reasons = async (
      env: Record<string, string>,
      ...deployments: Record<string, string>[]
    ) =>
      (
        await checkRelease({
          root: undefined,
          loadReport,
          code,
          runtimeCalibration: "uncalibrated",
          env,
          deploymentEnvironments: deployments,
          expected: {
            configuration: { enabledSources: ["europepmc"] },
            aiModel: null,
            aiConfiguration: null,
          },
        })
      ).reasons;
    expect(
      await reasons(
        { SOURCE_TASTER_USER_AGENT_CONTACT: "operator@source-taster.test" },
        {
          SOURCE_TASTER_EUROPEPMC_ENABLED: "true",
          SOURCE_TASTER_USER_AGENT_CONTACT: "contact@example.invalid",
        },
      ),
    ).toContain("user-agent-contact-unconfirmed");
    expect(
      await reasons(
        {},
        {
          SOURCE_TASTER_EUROPEPMC_ENABLED: "true",
          SOURCE_TASTER_USER_AGENT_CONTACT: "operator@source-taster.test",
        },
        { SOURCE_TASTER_USER_AGENT_CONTACT: "operator@source-taster.test" },
      ),
    ).not.toContain("user-agent-contact-unconfirmed");
    expect(
      await reasons(
        {},
        { SOURCE_TASTER_USER_AGENT_CONTACT: "operator@source-taster.test" },
        {},
      ),
    ).toContain("user-agent-contact-unconfirmed");
  });

  it("refuses a normal release with a route that has no rights record, or Google Books while paid Plans may be active", async () => {
    const normal = await checkRelease({
      root: undefined,
      loadReport,
      code,
      runtimeCalibration: "uncalibrated",
      env: {
        SOURCE_TASTER_SEMANTICSCHOLAR_ENABLED: "true",
        SOURCE_TASTER_GOOGLEBOOKS_ENABLED: "true",
      },
    });
    expect(normal.reasons).toEqual(
      expect.arrayContaining([
        "route-without-rights:semanticscholar:environment",
        "googlebooks-with-paid-plans",
      ]),
    );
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

  describe("route rights (ADR-0030, #480)", () => {
    it("names every optional Data source and the AI route once, with the issue it joins through", () => {
      expect(
        Object.fromEntries(routeRights.map((r) => [r.route, r.issue])),
      ).toEqual({
        europepmc: 481,
        arxiv: 481,
        semanticscholar: 136,
        openlibrary: 483,
        googlebooks: 483,
        url: 140,
        internetarchive: 140,
        openalex: 390,
        "ai-extraction": 482,
      });
    });

    it("keeps Semantic Scholar without a rights record until AI2 answers (#136)", () => {
      expect(
        routeRights.find((r) => r.route === "semanticscholar")?.rights,
      ).toBeNull();
    });

    it("counts only a complete record with an https terms link and a date read", () => {
      const record = routeRights.find((r) => r.route === "europepmc")!.rights;
      expect(completeRights(record)).toBe(true);
      for (const change of [
        { terms: "http://www.ebi.ac.uk/about/terms-of-use/" },
        { terms: "not a link" },
        { read: "12.12.2026" },
        { read: "2026-13-45" },
        { scope: " " },
        { attribution: "" },
        { rateLimit: undefined },
        { recordingPermission: null },
        { status: undefined },
        { status: { use: "confirmed" } },
        { status: { use: "Confirmed", recording: "unconfirmed" } },
        { status: { use: "live-only", recording: "confirmed" } },
      ])
        expect(completeRights({ ...record, ...change })).toBe(false);
      expect(completeRights(null)).toBe(false);
      for (const recording of ["confirmed", "unconfirmed", "live-only"])
        expect(
          completeRights({
            ...record,
            status: { use: "confirmed", recording },
          }),
        ).toBe(true);
    });

    it("requires recording permission only for a replayed route (ADR-0006 amendment)", () => {
      const input = {
        env: {
          SOURCE_TASTER_EUROPEPMC_ENABLED: "true",
          SOURCE_TASTER_USER_AGENT_CONTACT: "operator@source-taster.org",
        },
        publicRelease: true,
      };
      const record = routeRights.find((r) => r.route === "europepmc")!.rights!;
      const status = record.status;
      try {
        for (const [recording, reasons] of [
          ["unconfirmed", ["recording-permission-unconfirmed:europepmc"]],
          ["confirmed", []],
          ["live-only", []],
        ] as const) {
          record.status = { ...status, recording };
          expect(routeRightsReasons(input)).toEqual(reasons);
        }
      } finally {
        record.status = status;
      }
    });

    for (const [name, route] of [
      ["SEMANTICSCHOLAR", "semanticscholar"],
    ] as const) {
      it(`refuses ${route} enabled in the environment without a rights record`, async () => {
        const result = await preview({
          env: { [`SOURCE_TASTER_${name}_ENABLED`]: "true" },
        });
        expect(result.reasons).toEqual([
          `route-without-rights:${route}:environment`,
        ]);
      });
    }

    it("accepts Europe PMC and arXiv, which have rights records, and explicit false", async () => {
      await writeFile(
        loadReport,
        JSON.stringify(
          passingReport({ enabledSources: ["europepmc", "arxiv"] }),
        ),
      );
      const result = await preview({
        env: {
          SOURCE_TASTER_OPENALEX_ENABLED: "false",
          SOURCE_TASTER_EUROPEPMC_ENABLED: "true",
          SOURCE_TASTER_ARXIV_ENABLED: "true",
          // Non-public: the placeholder contact is accepted (#486).
          SOURCE_TASTER_USER_AGENT_CONTACT: "contact@example.invalid",
        },
        expected: {
          enabledSources: ["europepmc", "arxiv"],
          searchSettings: null,
        },
      });
      expect(result).toMatchObject({ releasable: true, reasons: [] });
    });

    it("refuses Google Books unless paid Plans are explicitly inactive", async () => {
      for (const paid of [undefined, "true"]) {
        const result = await preview({
          env: {
            SOURCE_TASTER_GOOGLEBOOKS_ENABLED: "true",
            ...(paid ? { SOURCE_TASTER_PAID_PLANS_ACTIVE: paid } : {}),
          },
        });
        expect(result.reasons).toContain("googlebooks-with-paid-plans");
      }
      const free = await preview({
        env: {
          SOURCE_TASTER_GOOGLEBOOKS_ENABLED: "true",
          SOURCE_TASTER_PAID_PLANS_ACTIVE: "false",
        },
      });
      expect(free.reasons).toEqual(["googlebooks-with-paid-plans"]);
    });

    it("closes the Internet Archive with the same paid Plans gate as Google Books (#140)", async () => {
      const env = { SOURCE_TASTER_INTERNETARCHIVE_ENABLED: "true" };
      for (const paidPlansActive of [undefined, true])
        expect((await preview({ env, paidPlansActive })).reasons).toEqual([
          "internetarchive-with-paid-plans",
        ]);
      expect((await preview({ env, paidPlansActive: false })).reasons).toEqual(
        [],
      );
    });

    it("uses reviewed paid Plans status regardless of the preflight flag", async () => {
      const env = { SOURCE_TASTER_GOOGLEBOOKS_ENABLED: "true" };
      expect((await preview({ env, paidPlansActive: false })).reasons).toEqual(
        [],
      );
      expect((await preview({ env, paidPlansActive: true })).reasons).toContain(
        "googlebooks-with-paid-plans",
      );
      expect(
        (
          await preview({
            env: { ...env, SOURCE_TASTER_PAID_PLANS_ACTIVE: "true" },
            paidPlansActive: false,
          })
        ).reasons,
      ).not.toContain("paid-plans-status-mismatch");
    });

    it("refuses a public catalog release only for its placeholder contact (#138)", async () => {
      const result = await checkRelease({
        root: undefined,
        loadReport,
        code,
        runtimeCalibration: "uncalibrated",
        paidPlansActive: false,
        env: {
          SOURCE_TASTER_GOOGLEBOOKS_ENABLED: "true",
          SOURCE_TASTER_OPENLIBRARY_ENABLED: "true",
          SOURCE_TASTER_OPENLIBRARY_CONTACT: "contact@example.invalid",
        },
      });
      expect(result.reasons).toContain("openlibrary-contact-unconfirmed");
      for (const reason of [
        "openlibrary-use-unconfirmed",
        "recording-permission-unconfirmed:openlibrary",
        "recording-permission-unconfirmed:googlebooks",
      ])
        expect(result.reasons).not.toContain(reason);
    });

    it("reads the release outcome from the record status, never from its prose (#487)", () => {
      const input = {
        env: {
          SOURCE_TASTER_EUROPEPMC_ENABLED: "true",
          SOURCE_TASTER_ARXIV_ENABLED: "true",
          SOURCE_TASTER_GOOGLEBOOKS_ENABLED: "true",
          SOURCE_TASTER_OPENLIBRARY_ENABLED: "true",
          SOURCE_TASTER_OPENLIBRARY_CONTACT: "operator@source-taster.org",
          SOURCE_TASTER_USER_AGENT_CONTACT: "operator@source-taster.org",
        },
        paidPlansActive: false,
        publicRelease: true,
      };
      const records = routeRights.flatMap(({ rights }) =>
        rights ? [rights] : [],
      );
      const prose = records.map(({ scope, recordingPermission, status }) => ({
        scope,
        recordingPermission,
        status,
      }));
      const rightsOf = (name: string) =>
        routeRights.find(({ route }) => route === name)!.rights!;
      try {
        // Force a refusing status, so the comparison has an outcome to keep.
        rightsOf("openlibrary").status = {
          use: "unconfirmed",
          recording: "live-only",
        };
        rightsOf("googlebooks").status = {
          use: "confirmed",
          recording: "unconfirmed",
        };
        const before = routeRightsReasons(input);
        expect(before).toEqual([
          "openlibrary-use-unconfirmed",
          "recording-permission-unconfirmed:googlebooks",
        ]);
        for (const [index, rights] of records.entries()) {
          // Swap the wording: confirmed prose reads unconfirmed and back.
          rights.scope = prose[index]!.scope.includes("Unconfirmed:")
            ? "Reworded scope."
            : "Unconfirmed: reworded scope.";
          rights.recordingPermission = prose[
            index
          ]!.recordingPermission.startsWith("Unconfirmed:")
            ? "Reworded recording permission."
            : "Unconfirmed: reworded recording permission.";
        }
        expect(routeRightsReasons(input)).toEqual(before);
      } finally {
        for (const [index, rights] of records.entries())
          Object.assign(rights, prose[index]);
      }
    });

    it("refuses AI extraction configured in the environment", async () => {
      for (const name of [
        "SOURCE_TASTER_AI_EXTRACTION",
        "SOURCE_TASTER_QUALITY_EXTRACTION",
      ]) {
        const result = await preview({ env: { [name]: "/some/adapter.ts" } });
        expect(result.reasons).toEqual([
          "route-without-rights:ai-extraction:environment",
        ]);
      }
    });

    it("refuses a source without rights in the reviewed configuration", async () => {
      const result = await preview({
        expected: {
          enabledSources: ["semanticscholar", "europepmc"],
          searchSettings: null,
        },
      });
      expect(result.reasons).toContain(
        "route-without-rights:semanticscholar:configuration",
      );
      expect(result.reasons).not.toContain(
        "route-without-rights:europepmc:configuration",
      );
    });

    it("refuses a source without rights recorded in the replay report, whatever the environment says", async () => {
      await writeFile(
        loadReport,
        JSON.stringify(passingReport({ enabledSources: ["semanticscholar"] })),
      );
      const result = await preview();
      expect(result.reasons).toEqual([
        "route-without-rights:semanticscholar:load-report",
      ]);
    });

    it("reports every blocking reason at once", async () => {
      await put("packages/ui/src/check-workspace.tsx", "");
      const result = await preview({
        loadReport: undefined,
        code: { ...code, dirty: true },
        env: { SOURCE_TASTER_SEMANTICSCHOLAR_ENABLED: "true" },
      });
      expect(result.reasons).toEqual(
        expect.arrayContaining([
          "no-load-report",
          "code-version-dirty",
          "notice-not-rendered:skeleton_notice",
          "route-without-rights:semanticscholar:environment",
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

  it("takes Google Books paid Plans status from the SHA-bound deployment file", async () => {
    const file = join(root, "deployment.json");
    const reviewed = JSON.stringify({ paidPlansActive: false });
    await writeFile(file, reviewed);
    const env = {
      OPS_DEPLOY_CONFIG: file,
      OPS_CONFIG_SHA256: createHash("sha256").update(reviewed).digest("hex"),
      SOURCE_TASTER_GOOGLEBOOKS_ENABLED: "true",
      SOURCE_TASTER_LOAD_REPORT: loadReport,
    };
    const args = ["--profile", "public-preview"];
    expect(run(args, env).stderr).not.toContain("googlebooks-with-paid-plans");
    expect(
      run(args, { ...env, SOURCE_TASTER_PAID_PLANS_ACTIVE: "true" }).stderr,
    ).not.toContain("paid-plans-status-mismatch");
    await writeFile(file, JSON.stringify({ paidPlansActive: true }));
    expect(run(args, env).stderr).toContain(
      "invalid reviewed deployment configuration",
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
    // #480: the profile survives only as a non-public pre-launch mode.
    expect(result.stdout).toMatch(/non-public/);
    expect(result.stdout).toMatch(/passed Measured configuration/);
    expect(await readFile(file, "utf8")).toContain(head);
  });
});

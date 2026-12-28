// SPDX-License-Identifier: AGPL-3.0-or-later
// #117/#278 release guard for the load replay (ADR-0007). The
// guard reads a private load report and recomputes qualification from its
// numbers; what the report says about itself (`qualifying`, `outcome`, target
// statuses) is never trusted. Reports are generated synthetic observations.
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaultSearchSettings } from "@source-taster/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type LoadReport } from "../src/load/analysis.ts";
import { checkLoadReplay } from "../src/load/release.ts";
import {
  launchObservations,
  passingReport,
  syntheticSha,
} from "./support/load-reports.ts";

let directory: string;
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "st-117-release-"));
});
afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
});

const code = { sha: syntheticSha, dirty: false };
const production = {
  enabledSources: ["europepmc", "openalex"],
  searchSettings: null,
};

async function check(
  report: unknown,
  overrides: Partial<Parameters<typeof checkLoadReplay>[0]> = {},
) {
  const path = join(directory, "load-report.json");
  await writeFile(
    path,
    typeof report === "string" ? report : JSON.stringify(report),
  );
  return checkLoadReplay({ path, code, expected: production, ...overrides });
}
const tamper = (report: LoadReport, change: (r: LoadReport) => void) => {
  const copy = structuredClone(report);
  change(copy);
  return copy;
};

describe("load replay release guard", () => {
  it("accepts a recorded, launch-scale, passing replay of the exact production configuration", async () => {
    await expect(check(passingReport())).resolves.toEqual({
      ok: true,
      reasons: [],
    });
  });

  it("refuses a missing, unreadable or malformed report", async () => {
    expect(
      await checkLoadReplay({ path: undefined, code, expected: production }),
    ).toEqual({ ok: false, reasons: ["no-load-report"] });
    expect(
      (
        await checkLoadReplay({
          path: join(directory, "absent.json"),
          code,
          expected: production,
        })
      ).reasons,
    ).toEqual(["load-report-unreadable"]);
    expect((await check("{not json")).reasons).toEqual(["invalid-load-report"]);
    expect((await check({ schemaVersion: 1 })).reasons).toEqual([
      "invalid-load-report",
    ]);
  });

  it("refuses synthetic witnesses even when the report claims to qualify", async () => {
    const report = tamper(
      passingReport({
        evidence: {
          provenance: "synthetic-witness",
          unmatchedRequests: 0,
          requests: {},
        },
      }),
      (r) => {
        r.qualifying = true;
      },
    );
    expect((await check(report)).reasons).toContain("load-synthetic-evidence");
    const unauthorized = tamper(passingReport(), (r) => {
      delete r.evidence.authorization;
    });
    expect((await check(unauthorized)).reasons).toContain(
      "load-synthetic-evidence",
    );
  });

  it("never lets a reduced scope pass, whatever the report claims", async () => {
    const claimed = (change: (r: LoadReport) => void) =>
      tamper(passingReport(), (r) => {
        change(r);
        r.outcome = "passed";
        r.qualifying = true;
        r.scope.launch = true;
      });
    const short = claimed((r) => {
      r.checks[0]!.references = 99;
    });
    expect((await check(short)).reasons).toEqual(["load-scope-reduced"]);
    const none = claimed((r) => {
      r.checks = [];
    });
    expect((await check(none)).reasons).toContain("load-scope-reduced");
  });

  it("refuses several Checks and References that count in neither mean", async () => {
    const several = passingReport({}, launchObservations(undefined, 5));
    expect((await check(several)).reasons).toEqual(["load-scope-reduced"]);
    const [observed] = launchObservations();
    for (const r of observed!.references.slice(2)) {
      r.category = "degraded";
      r.outcome = { kind: "status", status: "failed", unavailable: [] };
    }
    expect((await check(passingReport({}, [observed!]))).reasons).toEqual([
      "load-scope-reduced",
    ]);
  });

  it("recomputes each target from the report's own measurements", async () => {
    // Longest list 200 s on a report that still says "met" and "passed".
    const slow = tamper(passingReport(), (r) => {
      r.checks[0]!.durationMs = 200_000;
      r.targets.find((t) => t.id === "FA-UEB-42-list")!.measured = 200_000;
    });
    expect((await check(slow)).reasons).toContain(
      "load-target-missed:FA-UEB-42-list",
    );
    // A mean above 3 s that was edited to a passing number elsewhere.
    const mean = tamper(passingReport(), (r) => {
      r.diagnostics.findable.meanSlotEligibleMs = 3_500;
    });
    expect((await check(mean)).reasons).toContain(
      "load-target-missed:FA-UEB-40",
    );
  });

  it("refuses a report whose targets are loosened or incomplete", async () => {
    const loosened = tamper(passingReport(), (r) => {
      r.targets.find((t) => t.id === "FA-UEB-40")!.limit = 60_000;
    });
    expect((await check(loosened)).reasons).toContain(
      "load-target-changed:FA-UEB-40",
    );
    const incomplete = tamper(passingReport(), (r) => {
      r.targets = r.targets.filter((t) => t.id !== "FA-UEB-41");
    });
    expect((await check(incomplete)).reasons).toContain(
      "load-target-changed:FA-UEB-41",
    );
  });

  it("refuses invalid evidence, unfinished Checks and eased measurement", async () => {
    const invalid = tamper(passingReport(), (r) => {
      r.invalidEvidence = [
        { code: "reference-unfinished", count: 2, detail: "" },
      ];
    });
    expect((await check(invalid)).reasons).toContain("load-invalid-evidence");
    const unmatched = tamper(passingReport(), (r) => {
      r.evidence.unmatchedRequests = 1;
    });
    expect((await check(unmatched)).reasons).toContain("load-invalid-evidence");
    const unfinished = tamper(passingReport(), (r) => {
      r.checks[0]!.endReason = "lease-expired";
    });
    expect((await check(unfinished)).reasons).toContain(
      "load-check-not-completed",
    );
    // A stream can break without a failed request: a reset or an early end.
    for (const count of ["failedRequests", "reconnects"] as const) {
      const interrupted = tamper(passingReport(), (r) => {
        r.diagnostics[count] = 1;
      });
      expect((await check(interrupted)).reasons).toEqual([
        "load-service-interrupted",
      ]);
    }
    const unasked = tamper(passingReport(), (r) => {
      delete r.evidence.requests.europepmc;
    });
    expect((await check(unasked)).reasons).toEqual([
      "load-source-not-asked:europepmc",
    ]);
    const eased = tamper(passingReport(), (r) => {
      r.durationBasis = "check-start";
    });
    expect((await check(eased)).reasons).toContain("load-duration-basis");
  });

  it("binds the replay to this exact, clean code version", async () => {
    expect(
      (
        await check(passingReport(), {
          code: { sha: "b".repeat(40), dirty: false },
        })
      ).reasons,
    ).toContain("load-code-version-mismatch");
    expect(
      (
        await check(passingReport(), {
          code: { sha: syntheticSha, dirty: true },
        })
      ).reasons,
    ).toContain("load-code-version-mismatch");
    expect(
      (
        await check(
          passingReport({ codeVersion: { sha: syntheticSha, dirty: true } }),
        )
      ).reasons,
    ).toContain("load-code-version-mismatch");
    const unidentified = tamper(passingReport(), (r) => {
      delete r.codeVersion;
    });
    expect((await check(unidentified)).reasons).toContain(
      "load-code-version-mismatch",
    );
  });

  it("binds the replay to the exact production configuration, never to arbitrary settings", async () => {
    const faster = {
      ...defaultSearchSettings,
      sources: {
        ...defaultSearchSettings.sources,
        openalex: { ...defaultSearchSettings.sources.openalex, intervalMs: 40 },
      },
    };
    const reviewed = passingReport({
      searchSettings: faster,
      reviewedConfiguration: { digest: `sha256:${"c".repeat(64)}` },
    });
    // The same patch as the measured production configuration qualifies...
    const patch = { sources: { openalex: { intervalMs: 40 } } };
    expect(
      (
        await check(reviewed, {
          expected: { ...production, searchSettings: patch },
        })
      ).ok,
    ).toBe(true);
    // ...but not against shipped defaults, another patch, or an unequal operator budget.
    for (const searchSettings of [
      null,
      { sources: { openalex: { intervalMs: 41 } } },
      { sources: { openalex: { intervalMs: 40 } }, workerConcurrency: 21 },
    ]) {
      expect(
        (await check(reviewed, { expected: { ...production, searchSettings } }))
          .reasons,
      ).toContain("load-configuration-mismatch");
    }
    // Shipped-default measurements do not stand in for a changed production budget.
    expect(
      (
        await check(passingReport(), {
          expected: { ...production, searchSettings: patch },
        })
      ).reasons,
    ).toContain("load-configuration-mismatch");
    // An invalid production patch is a configuration error, not a pass.
    expect(
      (
        await check(passingReport(), {
          expected: { ...production, searchSettings: { maxRetries: 9 } },
        })
      ).reasons,
    ).toContain("load-configuration-invalid");
  });

  it("refuses a production source set the harness did not replay", async () => {
    const { reasons } = await check(passingReport(), {
      expected: {
        ...production,
        enabledSources: ["europepmc", "openalex", "semanticscholar"],
      },
    });
    expect(reasons).toContain("load-sources-mismatch");
    expect(
      (await check(passingReport(), { expected: undefined })).reasons,
    ).toEqual([]);
    // Without a reviewed configuration only the shipped settings are released.
    const eased = passingReport({
      searchSettings: { ...defaultSearchSettings, activeReferencesPerCheck: 2 },
    });
    expect((await check(eased, { expected: undefined })).reasons).toEqual([
      "load-configuration-mismatch",
    ]);
  });
});

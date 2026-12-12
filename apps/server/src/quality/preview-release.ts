// SPDX-License-Identifier: AGPL-3.0-or-later
// Public-preview release profile (#404, ADR-0030, decided on #114 as path C).
//
// The normal profile (`checkRelease`) refuses every release without an eligible
// Measured configuration. A public preview launches without one, and only
// while it claims nothing it has not measured. This profile waives exactly that
// requirement and refuses unless:
//   - both development-preview notices exist in both languages and the shared
//     workspace both clients mount renders them;
//   - no release imagery claim is qualified and the manifest says so too;
//   - no Data source or AI route without a rights record is enabled, and
//     Google Books only while paid Plans are explicitly inactive (ADR-0030,
//     as amended by #480);
//   - the fifty-Check replay passes, as in the normal profile (#117, ADR-0007).
//
// Calibration belongs to the waived requirement: the runtime Scoring rules
// report "uncalibrated" until #114 activates a Measured configuration, and the
// notices say so. The normal profile's `uncalibrated` and
// `no-measured-configuration` reasons are therefore not reported here. Nothing
// else is skipped: the code version must still be clean, and the private
// Reference test set and measurement logs are never read by this profile.
//
// Since #480 this profile is a non-public pre-launch mode (#278's live
// fifty-Check run, the restore drill). It never qualifies a public release:
// that needs a passed Measured configuration (#114).
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { checkLoadReplay, type LoadReplayInput } from "../load/release.ts";

import { previewProfile } from "./public-preview.ts";
import { routeRightsReasons } from "./route-rights.ts";

export const releaseProfiles = ["normal", previewProfile] as const;
export type ReleaseProfile = (typeof releaseProfiles)[number];
export { previewProfile } from "./public-preview.ts";

/** The preview notices of #222 (labelled "Public preview" by #404 and #416), which stay for the whole preview. */
export const previewNotices = ["skeleton_notice", "doi_uncalibrated"] as const;
const locales = ["en", "de"] as const;
const clients = [
  { name: "web", file: "apps/web/src/main.tsx" },
  { name: "extension", file: "apps/extension/src/panel.tsx" },
] as const;
const sharedWorkspace = "@source-taster/ui/check-workspace";

export interface PreviewReleaseInput {
  paidPlansActive?: boolean;
  deploymentEnvironments?: readonly Record<string, string | undefined>[];
  /** Root of the checked-out repository (notices, clients, imagery). */
  repositoryRoot: string;
  /** Private fifty-Check replay report; undefined refuses, as in the normal profile. */
  loadReport: string | undefined;
  /** Derived from git by the caller, never from a report. */
  code: { sha: string; dirty: boolean };
  /** The process environment the release is built with. */
  env: Record<string, string | undefined>;
  /** The reviewed configuration, when one is supplied; compared with the replay as in the normal profile. */
  expected?: LoadReplayInput["expected"];
}
export interface PreviewReleaseResult {
  profile: typeof previewProfile;
  releasable: boolean;
  reasons: string[];
}

const exists = (value: unknown): value is string =>
  typeof value === "string" && value.trim() !== "";

async function noticeReasons(root: string) {
  const reasons: string[] = [];
  for (const locale of locales) {
    let catalogue: Record<string, unknown>;
    try {
      catalogue = JSON.parse(
        await readFile(
          join(root, "packages/i18n/messages", `${locale}.json`),
          "utf8",
        ),
      ) as Record<string, unknown>;
    } catch {
      reasons.push(`notice-catalogue-unreadable:${locale}`);
      continue;
    }
    for (const key of previewNotices)
      if (!exists(catalogue?.[key]))
        reasons.push(`notice-missing:${key}:${locale}`);
  }
  // A notice nobody sees is no notice: the shared UI must render each, and
  // both clients must mount that shared workspace.
  const sources: string[] = [];
  const walk = async (directory: string): Promise<void> => {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) await walk(path);
      else if (/\.tsx?$/u.test(entry.name))
        sources.push(await readFile(path, "utf8"));
    }
  };
  await walk(join(root, "packages/ui/src")).catch(() => undefined);
  for (const key of previewNotices)
    if (
      !sources.some((source) =>
        new RegExp(`\\bm\\.${key}\\(`, "u").test(source),
      )
    )
      reasons.push(`notice-not-rendered:${key}`);
  for (const client of clients) {
    const source = await readFile(join(root, client.file), "utf8").catch(
      () => "",
    );
    if (!source.includes(sharedWorkspace))
      reasons.push(`notice-client-missing:${client.name}`);
  }
  return reasons;
}

async function imageryReasons(root: string) {
  const reasons: string[] = [];
  const directory = join(root, "packages/release-imagery");
  let manifest: { releaseQualified?: unknown; images?: unknown };
  try {
    manifest = JSON.parse(
      await readFile(join(directory, "exports/manifest.json"), "utf8"),
    ) as typeof manifest;
  } catch {
    return ["imagery-manifest-unreadable"];
  }
  if (manifest?.releaseQualified !== false)
    reasons.push("imagery-release-qualified");
  // The manifest lists claim ids; whether a claim is qualified is stated in the
  // catalogue (`qualified`), which the manifest is built from. Read it as text
  // and fail closed on anything that is not a literal null.
  let source: string;
  try {
    source = await readFile(join(directory, "src/claims.ts"), "utf8");
  } catch {
    return [...reasons, "imagery-claims-unreadable"];
  }
  const ids = [...source.matchAll(/^\s+id:\s*"([^"]+)"/gmu)].map((m) => m[1]!);
  const qualified = [...source.matchAll(/^\s+qualified:\s*(.+?),\s*$/gmu)].map(
    (m) => m[1]!,
  );
  if (!ids.length || ids.length !== qualified.length)
    return [...reasons, "imagery-claims-unreadable"];
  ids.forEach((id, index) => {
    if (qualified[index] !== "null")
      reasons.push(`imagery-claim-qualified:${id}`);
  });
  const stated = new Set<string>();
  if (Array.isArray(manifest.images))
    for (const image of manifest.images as { claims?: unknown }[])
      for (const claim of Array.isArray(image?.claims)
        ? (image.claims as unknown[])
        : [])
        stated.add(String(claim));
  for (const claim of stated)
    if (!ids.includes(claim)) reasons.push(`imagery-claim-unknown:${claim}`);
  return reasons;
}

/** Sources the replay report says it measured; unreadable reports are refused by the replay check. */
async function replayedSources(path: string | undefined) {
  if (!path) return [];
  try {
    const report = JSON.parse(await readFile(path, "utf8")) as {
      configuration?: { enabledSources?: unknown };
    };
    const sources = report?.configuration?.enabledSources;
    return Array.isArray(sources) ? sources.map(String) : [];
  } catch {
    return [];
  }
}

export async function checkPreviewRelease(
  input: PreviewReleaseInput,
): Promise<PreviewReleaseResult> {
  const replay = await checkLoadReplay({
    path: input.loadReport,
    code: input.code,
    expected: input.expected,
  });
  const reasons = [
    ...(input.code.dirty ? ["code-version-dirty"] : []),
    ...(await noticeReasons(input.repositoryRoot)),
    ...(await imageryReasons(input.repositoryRoot)),
    ...routeRightsReasons({
      paidPlansActive: input.paidPlansActive,
      deploymentEnvironments: input.deploymentEnvironments,
      env: input.env,
      configured: input.expected?.enabledSources ?? [],
      replayed: await replayedSources(input.loadReport),
    }),
    ...replay.reasons,
  ];
  const unique = [...new Set(reasons)];
  return {
    profile: previewProfile,
    releasable: unique.length === 0,
    reasons: unique,
  };
}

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
//   - no deferred Data source or AI route is enabled (ADR-0030);
//   - the fifty-Check replay passes, as in the normal profile (#117, ADR-0007).
//
// Calibration belongs to the waived requirement: the runtime Scoring rules
// report "uncalibrated" until #114 activates a Measured configuration, and the
// notices say so. The normal profile's `uncalibrated` and
// `no-measured-configuration` reasons are therefore not reported here. Nothing
// else is skipped: the code version must still be clean, and the private
// Reference test set and measurement logs are never read by this profile.
//
// Ending the preview (#114, #222, #223) removes this module and its profile.
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { checkLoadReplay, type LoadReplayInput } from "../load/release.ts";

export const releaseProfiles = ["normal", "public-preview"] as const;
export type ReleaseProfile = (typeof releaseProfiles)[number];
export const previewProfile = "public-preview" satisfies ReleaseProfile;

/**
 * The one place that names the routes ADR-0030 defers until their own issue
 * records the rights, key or contract. A route joins the preview by removing
 * its entry here in that issue's change, never by an environment setting.
 */
export const deferredRoutes = [
  { route: "semanticscholar", kind: "source", issue: 136 },
  { route: "openlibrary", kind: "source", issue: 138 },
  { route: "googlebooks", kind: "source", issue: 138 },
  { route: "url", kind: "source", issue: 140 },
  { route: "internetarchive", kind: "source", issue: 140 },
  { route: "openalex", kind: "source", issue: 390 },
  { route: "ai-extraction", kind: "ai", issue: 159 },
] as const;

/** The preview notices of #222 (labelled "Public preview" by #404 and #416), which stay for the whole preview. */
export const previewNotices = ["skeleton_notice", "doi_uncalibrated"] as const;
const locales = ["en", "de"] as const;
const clients = [
  { name: "web", file: "apps/web/src/main.tsx" },
  { name: "extension", file: "apps/extension/src/panel.tsx" },
] as const;
const sharedWorkspace = "@source-taster/ui/check-workspace";
/** Environment variables that switch AI extraction on (activation.ts, release-check.ts). */
const aiEnvironment = [
  "SOURCE_TASTER_AI_EXTRACTION",
  "SOURCE_TASTER_QUALITY_EXTRACTION",
] as const;

export interface PreviewReleaseInput {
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

function deferredReasons(
  env: PreviewReleaseInput["env"],
  configured: readonly string[],
  replayed: readonly string[],
) {
  const reasons: string[] = [];
  for (const { route, kind } of deferredRoutes) {
    if (kind === "source") {
      if (env[`SOURCE_TASTER_${route.toUpperCase()}_ENABLED`] === "true")
        reasons.push(`deferred-route-enabled:${route}:environment`);
      if (configured.includes(route))
        reasons.push(`deferred-route-enabled:${route}:configuration`);
      if (replayed.includes(route))
        reasons.push(`deferred-route-enabled:${route}:load-report`);
    } else if (aiEnvironment.some((name) => exists(env[name]))) {
      reasons.push(`deferred-route-enabled:${route}:environment`);
    }
  }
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
    ...deferredReasons(
      input.env,
      input.expected?.enabledSources ?? [],
      await replayedSources(input.loadReport),
    ),
    ...replay.reasons,
  ];
  const unique = [...new Set(reasons)];
  return {
    profile: previewProfile,
    releasable: unique.length === 0,
    reasons: unique,
  };
}

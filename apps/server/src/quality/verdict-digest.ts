// SPDX-License-Identifier: AGPL-3.0-or-later
// The identity of the code that decides Verdicts (#514, ADR-0006 amendment of
// 22 December 2026). A Quality gate measurement is bound to this digest, not
// to one commit, so a commit that cannot change a Verdict keeps it valid.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";

const repository = fileURLToPath(new URL("../../../../", import.meta.url));

/**
 * The path list, quoted by the pre-registration. A path that ends in "/" is a
 * directory with everything below it, any other path is one file. Inside a
 * covered directory a new file is covered until it is excluded here by name.
 */
export const verdictPaths = {
  covered: [
    "apps/server/src/",
    "apps/server/ops/fence.mjs",
    "apps/server/ops/health.mjs",
    "apps/server/ops/maintenance.mjs",
    "apps/server/ops/route-rights.mjs",
    "apps/server/prisma/",
    "apps/server/prisma.config.ts",
    "apps/server/package.json",
    "apps/server/tsconfig.json",
    "apps/server/tsconfig.build.json",
    "packages/contract-common/",
    "packages/contract-internal/",
    "packages/contract-service/",
    "packages/contract-verification/",
    "packages/core/",
    "package.json",
    "pnpm-lock.yaml",
    "pnpm-workspace.yaml",
    "tsconfig.base.json",
    ".nvmrc",
  ],
  excluded: [
    {
      path: "apps/server/src/quality/activation.ts",
      reason:
        "judges which Measured configuration may serve; not active in a measurement run",
    },
    {
      path: "apps/server/src/quality/protocol.ts",
      reason:
        "transports the active configuration between the programs; not active in a measurement run",
    },
    {
      path: "apps/server/src/quality/release.ts",
      reason: "judges measurement logs",
    },
    {
      path: "apps/server/src/quality/evidence.ts",
      reason: "fingerprints the evidence of a configuration",
    },
    {
      path: "apps/server/src/quality/source-qualification.ts",
      reason: "judges source and provider receipts",
    },
    {
      path: "apps/server/src/quality/preview-release.ts",
      reason: "judges the release conditions of the preview profile",
    },
    {
      path: "apps/server/src/quality/code-version.ts",
      reason: "reads the commit",
    },
    {
      path: "apps/server/src/quality/verdict-digest.ts",
      reason:
        "computes this digest; another path list covers other files and so changes the digest itself",
    },
    {
      path: "apps/server/src/quality/qualification-record.ts",
      reason: "transports the qualification result to the host (#515)",
    },
    {
      path: "apps/server/src/load/",
      reason: "analyzes and judges the fifty-Check load replay",
    },
    {
      path: "packages/brand/",
      reason: "logos and attribution marks in reports and exports",
    },
    {
      path: "packages/design-tokens/",
      reason: "colors in PDF reports",
    },
    {
      path: "packages/i18n/",
      reason: "translated labels in reports and exports",
    },
    {
      path: "apps/website/",
      reason:
        "the public website: the server hosts its built pages and refuses its draft mode in production",
    },
  ],
  /** Never code that runs, wherever they are inside a covered directory. */
  excludedInside: [
    { pattern: "/test/", reason: "tests" },
    { pattern: ".md", reason: "documentation" },
    { pattern: "/LICENSE-AGPL", reason: "license text" },
    { pattern: "/LICENSE-MIT", reason: "license text" },
  ],
} as const;

const within = (path: string, entry: string) =>
  entry.endsWith("/") ? path.startsWith(entry) : path === entry;

/** Whether a repository path belongs to the code that decides Verdicts. */
export function decidesVerdicts(path: string) {
  return (
    verdictPaths.covered.some((entry) => within(path, entry)) &&
    !verdictPaths.excluded.some((entry) => within(path, entry.path)) &&
    !verdictPaths.excludedInside.some(({ pattern }) =>
      pattern.endsWith("/") ? path.includes(pattern) : path.endsWith(pattern),
    )
  );
}

/**
 * Digest of the committed code that decides Verdicts. Uncommitted changes are
 * the business of `codeVersion().dirty`, which refuses them everywhere.
 */
export function verdictDigest(root = repository): string {
  // NUL-separated output: quoted paths would depend on local git settings.
  const entries = execFileSync(
    "git",
    ["ls-tree", "-r", "-z", "--full-tree", "HEAD"],
    { cwd: root, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 },
  )
    .split("\0")
    .flatMap((entry) => {
      // "<mode> <type> <object>\t<path>"
      const tab = entry.indexOf("\t");
      const path = entry.slice(tab + 1);
      return tab > 0 && decidesVerdicts(path)
        ? [[path, entry.slice(0, tab)] as const]
        : [];
    })
    // Code unit order: a locale must not change the digest.
    .sort(([a], [b]) => (a < b ? -1 : 1));
  if (!entries.length)
    throw new Error("The commit contains no code that decides Verdicts.");
  return `sha256:${createHash("sha256").update(JSON.stringify(entries)).digest("hex")}`;
}

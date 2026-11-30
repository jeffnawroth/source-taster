// SPDX-License-Identifier: AGPL-3.0-or-later
// #270: the build-time source revision of a client build. Read by the web,
// extension and website builds, never by browser code.
//
// SOURCE_TASTER_SOURCE_REVISION wins, so a build without `.git` (the AMO
// source package, see apps/extension/store/README-AMO-REVIEWERS.md) names the
// commit it was archived from. Otherwise the checkout's HEAD commit is used.
// Neither present fails the build: a build never falls back to a branch.
import { spawnSync } from "node:child_process";
import { assertSourceRevision } from "./src/source-offer.ts";

export const sourceRevisionVariable = "SOURCE_TASTER_SOURCE_REVISION";

export function gitHead(cwd: string): string | undefined {
  const result = spawnSync("git", ["rev-parse", "HEAD"], {
    cwd,
    encoding: "utf8",
  });
  return result.status === 0 ? result.stdout.trim() : undefined;
}

export function sourceRevision(
  env: Record<string, string | undefined> = process.env,
  cwd = process.cwd(),
): string {
  const given = env[sourceRevisionVariable];
  if (given) return assertSourceRevision(given);
  const head = gitHead(cwd);
  if (!head)
    throw new Error(
      `No source revision: set ${sourceRevisionVariable} to the full commit SHA of this source, or build from a git checkout.`,
    );
  return assertSourceRevision(head);
}

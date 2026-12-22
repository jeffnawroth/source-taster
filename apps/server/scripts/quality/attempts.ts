// SPDX-License-Identifier: AGPL-3.0-or-later
// ADR-0006 attempt rule: which measurement log a configuration may write next.
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { attemptLogNames, attemptState, type PathRun } from "./targets.ts";

export const digest = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 16);

/**
 * The identity whose attempts are counted. The verdict digest stands in for
 * the commit (#514), so an unrelated commit neither resets the count nor hides
 * a target miss. A dirty measurement is counted apart: it never qualifies and
 * must not use up an attempt of the clean code. Its target miss still refuses
 * the release, because the release check counts it.
 */
export function attemptId({
  codeVersion,
  ...identity
}: {
  codeVersion: { sha: string; dirty: boolean };
  verdictDigest: string;
  [key: string]: unknown;
}) {
  return digest({ ...identity, dirty: codeVersion.dirty });
}

/**
 * ADR-0006 attempt rule (amendment of 19 December 2026): the name of the next
 * measurement log, or a refusal before any work. A configuration is measured
 * again only after attempts that were invalid only, at most three times.
 */
export async function nextAttempt(directory: string, configurationId: string) {
  for (const name of attemptLogNames(configurationId)) {
    const path = join(directory, name);
    let text: string;
    try {
      text = await readFile(path, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return name;
      throw error;
    }
    let state: ReturnType<typeof attemptState> | "unreadable";
    try {
      state = attemptState((JSON.parse(text) as { runs: PathRun[] }).runs);
    } catch {
      state = "unreadable";
    }
    if (state !== "invalid-only")
      throw new Error(
        `${path} already exists and ${
          state === "target-missed"
            ? "missed a target in a valid run"
            : state === "valid"
              ? "has no invalid run"
              : "cannot be read"
        }; measurement records are never replaced, and a configuration is measured again only after attempts made invalid by Data source failures or replay misses.`,
      );
  }
  throw new Error(
    `${configurationId} already has three attempts; measurement records are never replaced.`,
  );
}

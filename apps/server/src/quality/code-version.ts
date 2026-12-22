// SPDX-License-Identifier: AGPL-3.0-or-later
// The code version of a Measured configuration: git in a checkout, the file
// written by the image build in an image (#515), never a log or a setting.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const repository = fileURLToPath(new URL("../../../../", import.meta.url));
/** Written into the image's build context only, never into a checkout. */
export const buildIdentityFile = "build-identity.json";
export const buildIdentityFormat = "source-taster-build/1";
export interface BuildIdentity {
  commit: string;
  verdictDigest: string;
}
/** A worktree has a `.git` file, a clone a `.git` directory. */
const checkout = () => existsSync(join(repository, ".git"));

/**
 * What the image build recorded, or null in a checkout. A checkout never reads
 * the file: a stale copy there must not stand in for the state of its source.
 */
export function buildIdentity(): BuildIdentity | null {
  if (checkout()) return null;
  let text: string;
  try {
    text = readFileSync(join(repository, buildIdentityFile), "utf8");
  } catch (error) {
    throw new Error(
      "This program has no build identity: it runs neither from a git checkout nor from a built image.",
      { cause: error },
    );
  }
  const { format, commit, verdictDigest, ...rest } = JSON.parse(text) as Record<
    string,
    unknown
  >;
  if (
    format !== buildIdentityFormat ||
    typeof commit !== "string" ||
    !/^[a-f0-9]{40}$/.test(commit) ||
    typeof verdictDigest !== "string" ||
    !/^sha256:[a-f0-9]{64}$/.test(verdictDigest) ||
    Object.keys(rest).length > 0
  )
    throw new Error("The build identity of this image is invalid.");
  return { commit, verdictDigest };
}

export function codeVersion() {
  const build = buildIdentity();
  if (build) return { sha: build.commit, dirty: false };
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd: repository, encoding: "utf8" }).trim();
  // Git searches upwards: a damaged checkout must not borrow a parent's commit.
  if (
    realpathSync(git("rev-parse", "--show-toplevel")) !==
    realpathSync(repository)
  )
    throw new Error("Git describes another checkout than this program's.");
  return {
    sha: git("rev-parse", "HEAD"),
    dirty: git("status", "--porcelain") !== "",
  };
}

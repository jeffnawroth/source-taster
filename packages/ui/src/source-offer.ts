// SPDX-License-Identifier: AGPL-3.0-or-later
// #270: what every client build links as its Corresponding Source. The value
// is the full commit SHA the build was made from, fixed at build time
// (packages/ui/source-revision.ts); a branch name, a short SHA or `HEAD`
// names a moving or ambiguous target and is refused.

/** The public repository of this project. */
export const projectSourceUrl = "https://github.com/jeffnawroth/source-taster";

/** The project licence every Source Taster program is published under. */
export const projectLicence = "AGPL-3.0-or-later";

const commitPattern = /^[0-9a-f]{40}$/;

/** The revision unchanged, or an error that names what a revision must be. */
export function assertSourceRevision(value: string): string {
  if (!commitPattern.test(value))
    throw new Error(
      `Source revision must be a full 40-character lowercase commit SHA, not ${JSON.stringify(value)}.`,
    );
  return value;
}

/** The source tree of exactly this revision. */
export function sourceTreeUrl(revision: string): string {
  return `${projectSourceUrl}/tree/${assertSourceRevision(revision)}`;
}

/** What a client passes to the workspace: its build revision and the URL of
 * the third-party notices inside the same build. */
export interface SourceOffer {
  revision: string;
  notices: string;
}

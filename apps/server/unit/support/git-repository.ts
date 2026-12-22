// SPDX-License-Identifier: AGPL-3.0-or-later
// A temporary git repository with the layout the verdict digest reads.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

export function gitRepository(files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), "st-514-"));
  const git = (...args: string[]) =>
    execFileSync(
      "git",
      [
        "-c",
        "user.name=Synthetic",
        "-c",
        "user.email=synthetic@example.invalid",
        "-c",
        "commit.gpgsign=false",
        "-c",
        "core.hooksPath=/dev/null",
        ...args,
      ],
      { cwd: root, encoding: "utf8" },
    ).trim();
  const write = (path: string, content: string) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  };
  const commit = (changes: Record<string, string>) => {
    for (const [path, content] of Object.entries(changes)) write(path, content);
    git("add", "--all");
    git("commit", "--quiet", "--message", "synthetic");
    return git("rev-parse", "HEAD");
  };
  git("init", "--quiet");
  commit(files);
  return {
    root,
    git,
    write,
    commit,
    remove: () => rmSync(root, { recursive: true, force: true }),
  };
}

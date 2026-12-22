// SPDX-License-Identifier: AGPL-3.0-or-later
// Build the application image of the single-host stack (#462) and print its
// local image ID. The build context is the committed tree (`git archive HEAD`)
// plus the build outputs the runtime needs; nothing else from the checkout,
// environment or secrets enters Docker. Refuses a dirty tree, so the image
// always corresponds to one commit, and states that commit and its verdict
// digest in the image's identity file (#515): the image holds no git.
import { cp, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { openWebsite } from "../../website/hosting.ts";
import {
  buildIdentityFile,
  buildIdentityFormat,
} from "../src/quality/code-version.ts";
import { verdictDigest } from "../src/quality/verdict-digest.ts";

const repository = fileURLToPath(new URL("../../../", import.meta.url));
const outputs = [
  "apps/server/dist",
  "apps/server/src/generated",
  "apps/web/dist",
  "packages/core/dist",
  "packages/i18n/src/paraglide",
];
function git(...args: string[]) {
  const result = spawnSync("git", args, {
    cwd: repository,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  });
  if (result.status !== 0) throw new Error(`git ${args[0]} failed`);
  return result.stdout.trim();
}

if (git("status", "--porcelain") !== "")
  throw new Error("The application image is built from a clean commit only");
if (process.argv.slice(2).some((arg) => arg !== "--publication"))
  throw new Error("The application image only accepts --publication");
if (process.argv.includes("--publication")) {
  const website = "apps/website/dist";
  await openWebsite(join(repository, website), "publication");
  outputs.push(website);
}
const commit = git("rev-parse", "HEAD");
const context = await mkdtemp(join(tmpdir(), "source-taster-app-build-"));
try {
  const archive = join(context, "..", `${context.split("/").pop()}.tar`);
  git("archive", "--format=tar", `--output=${archive}`, commit);
  const untar = spawnSync("tar", ["-xf", archive, "-C", context]);
  await rm(archive, { force: true });
  if (untar.status !== 0) throw new Error("Source extraction failed");
  for (const path of outputs) {
    if (!(await stat(join(repository, path))).isDirectory())
      throw new Error(`Build output ${path} is missing: run the build first`);
    await cp(join(repository, path), join(context, path), { recursive: true });
  }
  await writeFile(
    join(context, "Dockerfile"),
    await readFile(join(repository, "deploy/single-host/app.Dockerfile")),
  );
  await writeFile(
    join(context, buildIdentityFile),
    JSON.stringify({
      format: buildIdentityFormat,
      commit,
      verdictDigest: verdictDigest(),
    }),
  );
  const result = spawnSync(
    "docker",
    [
      "build",
      "--quiet",
      "--label",
      `org.opencontainers.image.revision=${commit}`,
      context,
    ],
    { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] },
  );
  if (result.status !== 0) throw new Error("Application image build failed");
  const image = result.stdout.trim();
  if (!/^sha256:[a-f0-9]{64}$/.test(image))
    throw new Error("No exact image identity returned");
  console.log(image);
} finally {
  await rm(context, { recursive: true, force: true });
}

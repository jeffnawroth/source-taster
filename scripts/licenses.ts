// SPDX-License-Identifier: AGPL-3.0-or-later
// pnpm's installed-package license inventory, with separate runtime scope.
import { spawnSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import {
  devExceptionLicences,
  devExceptions,
  permissiveLicences,
  pinnedExceptions,
} from "./license-policy.ts";
interface Package {
  name: string;
  versions: string[];
  license: string;
  paths: string[];
}
function inventory(prod: boolean): Record<string, Package[]> {
  const result = spawnSync(
    "pnpm",
    [
      "-r",
      "--include-workspace-root",
      "licenses",
      "list",
      "--json",
      ...(prod ? ["--prod"] : []),
    ],
    { encoding: "utf8" },
  );
  if (result.status !== 0)
    throw new Error(`License inventory failed: ${result.stderr}`);
  return JSON.parse(result.stdout) as Record<string, Package[]>;
}
const all = inventory(false);
const runtime = inventory(true);
const runtimeNames = new Set(
  Object.values(runtime)
    .flat()
    .map((pkg) => pkg.name),
);
const packages = Object.values(all).flat();
if (!packages.length || !runtimeNames.size)
  throw new Error("Empty license inventory");
for (const pkg of packages) {
  if (permissiveLicences.has(pkg.license)) continue;
  // Exact grants; their reasons are recorded in scripts/license-policy.ts.
  if (
    pinnedExceptions.some(
      (entry) =>
        entry.name === pkg.name &&
        entry.license === pkg.license &&
        pkg.versions.every((version) => version === entry.version),
    )
  )
    continue;
  if (
    devExceptions.has(pkg.name) &&
    !runtimeNames.has(pkg.name) &&
    devExceptionLicences.includes(pkg.license)
  )
    continue;
  throw new Error(`Unreviewed license: ${pkg.name} ${pkg.license}`);
}
await mkdir(".tmp/audit", { recursive: true });
const evidence = packages.map((pkg) => ({
  name: pkg.name,
  versions: pkg.versions,
  license: pkg.license,
  scope: runtimeNames.has(pkg.name) ? "runtime" : "development",
}));
await writeFile(
  ".tmp/audit/licenses.json",
  JSON.stringify(evidence, null, 2) + "\n",
);
console.log(
  `Reviewed ${packages.length} installed package licenses; ${runtimeNames.size} runtime packages`,
);

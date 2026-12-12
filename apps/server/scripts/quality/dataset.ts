// SPDX-License-Identifier: AGPL-3.0-or-later
// Shared runtime/measurement implementation; preserve the Operator import path.
import { lstat } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { privateLocation } from "../../src/quality/dataset.ts";

export * from "../../src/quality/dataset.ts";

export class HeldOutDiagnosticError extends Error {
  constructor() {
    super(
      "Development diagnostics are refused for held-out sets and logs (ADR-0006/0011).",
    );
  }
}

function refuseHeldOut(path: string) {
  if (
    path
      .split(sep)
      .some(
        (part) =>
          [
            "reference-test-set",
            "fa-erf-05-results",
            "measurement-logs",
          ].includes(part) || part.startsWith("fa-erf-05-documents"),
      )
  )
    throw new HeldOutDiagnosticError();
}

/** Require the Development inputs to live directly under the private root. */
export async function diagnosticRoot(path: string) {
  refuseHeldOut(resolve(path));
  const root = await privateLocation(path);
  refuseHeldOut(root);
  const development = join(root, "development-set");
  if (!(await lstat(development)).isDirectory())
    throw new HeldOutDiagnosticError();
  for (const name of ["manifest.json", "records.json", "fixtures.json"])
    if (!(await lstat(join(development, name))).isFile())
      throw new HeldOutDiagnosticError();
  return root;
}

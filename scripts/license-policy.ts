// SPDX-License-Identifier: AGPL-3.0-or-later
// The licence allowlist of docs/dependency-policy.md, shared by the installed
// inventory (scripts/licenses.ts) and the client bundle notices (#271,
// packages/ui/third-party-notices.ts). One list, so the two gates cannot drift.

/** Permissive notice licences, as pnpm and package.json spell them. */
export const permissiveLicences: ReadonlySet<string> = new Set([
  "MIT",
  "Apache-2.0",
  "ISC",
  "BSD-2-Clause",
  "BSD-3-Clause",
  "0BSD",
  "Unlicense",
  "BlueOak-1.0.0",
  "CC-BY-4.0",
  "MIT and ISC",
  "(MIT OR CC0-1.0)",
  "(Apache-2.0 WITH LLVM-exception)",
]);

export interface PinnedException {
  name: string;
  version: string;
  license: string;
  /** The alternative the project elects for a disjunctive expression. */
  elected?: string;
  /** Allowed in a shipped web app or extension bundle. */
  clientBundle: boolean;
}

/** Exact package/version/expression grants; anything else is unreviewed. */
export const pinnedExceptions: readonly PinnedException[] = [
  // ADR-0011 selects citeproc-js under AGPL-3.0-or-later. Its package metadata
  // incorrectly says AGPL-1.0; the pinned LICENSE explicitly grants 3 or later.
  // See apps/server/src/citations/assets/NOTICE.md; no CPAL option is used.
  {
    name: "citeproc",
    version: "2.4.63",
    license: "CPAL-1.0 OR AGPL-1.0",
    elected: "AGPL-3.0-or-later",
    clientBundle: false,
  },
  // ADR-0011 DOCX adapter (#89): JSZip is dual-licensed and MIT is elected;
  // its inflater pako combines MIT and Zlib, both permissive notice licenses.
  {
    name: "jszip",
    version: "3.10.2",
    license: "(MIT OR GPL-3.0-or-later)",
    elected: "MIT",
    clientBundle: true,
  },
  {
    name: "pako",
    version: "1.0.11",
    license: "(MIT AND Zlib)",
    clientBundle: true,
  },
  // ADR-0011 explicitly selects BiblioJSON for the server import adapter.
  // It remains a replaceable, unmodified LGPL library, outside transport.
  {
    name: "bibliojson",
    version: "4.1.0",
    license: "LGPL-3.0",
    clientBundle: false,
  },
];

/** Development-only tools under weak copyleft or public-domain dedications. */
export const devExceptions: ReadonlySet<string> = new Set([
  "@axe-core/playwright",
  "axe-core",
  "lightningcss",
  "lightningcss-linux-x64-gnu",
  "lightningcss-linux-x64-musl",
  "lightningcss-darwin-arm64",
  "elkjs",
  "mdn-data",
]);
export const devExceptionLicences: readonly string[] = [
  "MPL-2.0",
  "EPL-2.0",
  "CC0-1.0",
];

/**
 * The decision for one package in a shipped client bundle: `undefined` when
 * the expression is outside the policy, otherwise the elected alternative (if
 * any). Development exceptions and server-only grants never apply here.
 */
export function clientBundleLicence(
  name: string,
  version: string,
  license: string,
): { elected?: string } | undefined {
  if (permissiveLicences.has(license)) return {};
  const pinned = pinnedExceptions.find(
    (entry) =>
      entry.clientBundle &&
      entry.name === name &&
      entry.version === version &&
      entry.license === license,
  );
  return pinned ? { elected: pinned.elected } : undefined;
}

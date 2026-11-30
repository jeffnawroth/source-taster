// SPDX-License-Identifier: AGPL-3.0-or-later
// #271 test support: builds a client with its real Vite config plus a probe
// that records the emitted chunks' module ids, then derives the third-party
// package set from that graph independently of the notice plugin.
import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build, type Plugin } from "vite";
import { gitHead } from "../source-revision.ts";

export interface NoticeIndex {
  product: string;
  notices: string;
  packages: {
    name: string;
    version: string;
    license: string;
    elected?: string;
    inclusion: string[];
    files: string[];
  }[];
}

/** `name@version` of every package below node_modules among `ids`. */
async function graphPackages(ids: Iterable<string>) {
  const dirs = new Set<string>();
  for (const id of ids) {
    const match = /^(.*\/node_modules\/(?:@[^/]+\/)?[^/]+)\//.exec(id);
    if (match) dirs.add(match[1]!);
  }
  const keys = await Promise.all(
    [...dirs].map(async (dir) => {
      const { name, version } = JSON.parse(
        await readFile(join(dir, "package.json"), "utf8"),
      ) as { name: string; version: string };
      return `${name}@${version}`;
    }),
  );
  return [...new Set(keys)].sort();
}

export async function buildAndProbe(root: string, mode?: string) {
  const directory = await mkdtemp(join(tmpdir(), "st271-"));
  const outDir = join(directory, "out");
  const ids = new Set<string>();
  const probe: Plugin = {
    name: "st271-module-graph-probe",
    generateBundle(_, bundle) {
      for (const output of Object.values(bundle))
        if (output.type === "chunk")
          for (const id of output.moduleIds) ids.add(id);
    },
  };
  const previous = process.env.SOURCE_TASTER_EXTENSION_OUT_DIR;
  process.env.SOURCE_TASTER_EXTENSION_OUT_DIR = outDir;
  try {
    await build({
      root,
      configFile: join(root, "vite.config.ts"),
      mode,
      logLevel: "silent",
      build: { outDir, emptyOutDir: true },
      plugins: [probe],
    });
  } finally {
    if (previous === undefined)
      delete process.env.SOURCE_TASTER_EXTENSION_OUT_DIR;
    else process.env.SOURCE_TASTER_EXTENSION_OUT_DIR = previous;
  }
  const index = JSON.parse(
    await readFile(join(outDir, "notices/third-party-notices.json"), "utf8"),
  ) as NoticeIndex;
  const text = await readFile(
    join(outDir, "notices/THIRD-PARTY-NOTICES.txt"),
    "utf8",
  );
  return {
    outDir,
    index,
    text,
    graph: await graphPackages(ids),
    virtual: [...ids].filter((id) => id.startsWith("\0")).sort(),
    remove: () => rm(directory, { recursive: true, force: true }),
  };
}

/** The shared assertions for one built client. */
export function assertNoticesMatchGraph(
  built: Awaited<ReturnType<typeof buildAndProbe>>,
) {
  const { index, text, graph } = built;
  const noticed = index.packages
    .filter((pkg) => pkg.inclusion.includes("module"))
    .map((pkg) => `${pkg.name}@${pkg.version}`)
    .sort();
  // Exactly the graph: nothing bundled without a notice, nothing extra.
  assert.deepEqual(noticed, graph);
  assert.ok(graph.length > 10, "the probe saw the third-party graph");
  // The stylesheet and bundler runtime sit outside the chunk modules.
  const names = new Set(index.packages.map((pkg) => pkg.name));
  for (const name of ["tailwindcss", "tailwindcss-react-aria-components"])
    assert.ok(names.has(name), name);
  if (built.virtual.some((id) => id.startsWith("\0rolldown/")))
    assert.ok(names.has("rolldown"));
  if (built.virtual.some((id) => id.startsWith("\0vite/")))
    assert.ok(names.has("vite"));
  for (const pkg of index.packages) {
    assert.ok(pkg.files.length, `${pkg.name} has licence files`);
    assert.ok(
      text.includes(`\n${pkg.name}@${pkg.version}\nLicence: `),
      `${pkg.name} has a section`,
    );
  }
  // No machine paths: AMO reviewers rebuild the same bytes elsewhere.
  const repo = fileURLToPath(new URL("../../..", import.meta.url));
  assert.equal(text.includes(repo), false);
  assert.doesNotMatch(text, /\/Users\/|\/home\/|\.pnpm\//);
}

/** #270: the built code links the source tree of the checkout's commit, the
 * notices path inside the same build, and no branch. */
export async function assertSourceOffer(
  built: Awaited<ReturnType<typeof buildAndProbe>>,
  notices: string,
) {
  const files = await readdir(built.outDir, { recursive: true });
  const code = (
    await Promise.all(
      files
        .filter((file) => file.endsWith(".js"))
        .map((file) => readFile(join(built.outDir, file), "utf8")),
    )
  ).join("\n");
  const head = gitHead(fileURLToPath(new URL(".", import.meta.url)));
  assert.match(head ?? "", /^[0-9a-f]{40}$/);
  // The revision is a string literal of this build, not looked up at runtime.
  const literal = (value: string) =>
    ['"', "'", "`"].some((quote) => code.includes(`${quote}${value}${quote}`));
  assert.ok(literal(head!), "the build names HEAD");
  assert.ok(code.includes("https://github.com/jeffnawroth/source-taster"));
  for (const moving of ["main", "master", "HEAD", "develop", "latest"])
    assert.equal(
      code.includes(`source-taster/tree/${moving}`) ||
        code.includes(`source-taster/blob/${moving}`),
      false,
      moving,
    );
  assert.ok(literal(notices), notices);
  assert.ok(files.includes(notices.replace(/^\//, "")), `${notices} is built`);
}

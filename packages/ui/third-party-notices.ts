// SPDX-License-Identifier: AGPL-3.0-or-later
// #271: every client build (web app, extension) writes one generated notice
// file for the third-party packages actually in its output. The package set
// comes from the bundler's module graph of the emitted chunks, not from the
// lockfile, plus the stylesheet packages Tailwind compiles into the CSS and the
// bundler runtime. The build fails when a package has no licence text or an
// expression outside docs/dependency-policy.md.
import { existsSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin, ResolvedConfig } from "vite";
import { clientBundleLicence } from "../../scripts/license-policy.ts";

/** Stable output paths; the "Source and licences" page (#270) links the text. */
export const noticePath = "notices/THIRD-PARTY-NOTICES.txt";
export const noticeIndexPath = "notices/third-party-notices.json";

export type Inclusion = "module" | "stylesheet" | "runtime";

export interface PackageSource {
  /** The package directory (the one holding its package.json). */
  dir: string;
  inclusion: Inclusion;
}

export interface LicenceText {
  file: string;
  text: string;
}

export interface Notice {
  name: string;
  version: string;
  license: string;
  elected?: string;
  inclusion: Inclusion[];
  texts: LicenceText[];
}

const repoRoot = fileURLToPath(new URL("../../", import.meta.url));
const noticeFile = /^(licen[cs]e|copying|notice)([.-].*)?$/i;

/** Wording that identifies each licence's own text, so a package whose
 * licence file covers only part of a conjunctive expression is caught. */
const signatures: Record<string, RegExp> = {
  MIT: /Permission is hereby granted, free of charge/,
  ISC: /Permission to use, copy, modify, and\/or distribute this software/,
  "Apache-2.0": /Apache License/,
  "BSD-2-Clause": /Redistribution and use in source and binary forms/,
  "BSD-3-Clause": /Redistribution and use in source and binary forms/,
  "0BSD": /Permission to use, copy, modify, and\/or distribute this software/,
  Unlicense: /This is free and unencumbered software/,
  Zlib: /This notice may not be removed or altered from any source distribution/,
};

/** Upstream texts that sit outside the package's licence files. pako's
 * LICENSE is MIT only; its zlib port carries the Zlib grant in the source
 * headers of lib/zlib/. */
const supplements: Record<string, { file: string }> = {
  "pako@1.0.11": { file: "lib/zlib/deflate.js" },
};

function headerComment(source: string) {
  const lines: string[] = [];
  for (const line of source.split("\n")) {
    if (line.startsWith("//")) lines.push(line.replace(/^\/\/ ?/, ""));
    else if (lines.length) break;
  }
  return lines.join("\n").trim();
}

/** The directory of the package that owns a file below `node_modules`. */
export function packageDirOf(file: string): string | undefined {
  const marker = "/node_modules/";
  const index = file.lastIndexOf(marker);
  if (index < 0) return undefined;
  const [first, second] = file.slice(index + marker.length).split("/");
  if (!first) return undefined;
  const name = first.startsWith("@") ? `${first}/${second}` : first;
  return file.slice(0, index + marker.length) + name;
}

/** Plain node_modules lookup from `from` upwards, ignoring `exports`, so a
 * package without an exported package.json still resolves. */
export function resolvePackageDir(name: string, from: string): string {
  for (let dir = resolve(from); ; dir = dirname(dir)) {
    const candidate = join(dir, "node_modules", name);
    if (existsSync(join(candidate, "package.json")))
      return realpathSync(candidate);
    if (dirname(dir) === dir)
      throw new Error(`Cannot resolve ${name} from ${from}`);
  }
}

const bareName = (specifier: string) => {
  const parts = specifier.split("/");
  return specifier.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0]!;
};

/** A workspace package's exported file, e.g. `@source-taster/ui/fonts.css`. */
function exportedFile(dir: string, specifier: string) {
  const subpath = `.${specifier.slice(bareName(specifier).length)}`;
  const { exports } = JSON.parse(
    readFileSync(join(dir, "package.json"), "utf8"),
  ) as { exports?: Record<string, unknown> };
  const target = exports?.[subpath];
  if (typeof target !== "string")
    throw new Error(`${specifier} is not an exported file of ${dir}`);
  return join(dir, target);
}

/** Third-party packages that first-party stylesheets pull in through
 * `@import "<package>"` or `@plugin "<package>"`, following first-party
 * imports. Tailwind inlines and compiles these into the CSS asset, so they
 * never appear among the chunk modules. */
export function stylesheetPackages(
  file: string,
  seen = new Set<string>(),
): string[] {
  if (seen.has(file)) return [];
  seen.add(file);
  const dirs: string[] = [];
  for (const [, specifier] of readFileSync(file, "utf8").matchAll(
    /@(?:import|plugin)\s+(?:url\(\s*)?["']([^"']+)["']/g,
  )) {
    if (!specifier || /^([a-z]+:|\/)/i.test(specifier)) continue;
    if (specifier.startsWith(".")) {
      const target = resolve(dirname(file), specifier);
      if (target.endsWith(".css"))
        dirs.push(...stylesheetPackages(target, seen));
      continue;
    }
    const dir = resolvePackageDir(bareName(specifier), dirname(file));
    if (packageDirOf(`${dir}/`)) dirs.push(dir);
    else if (specifier !== bareName(specifier))
      dirs.push(...stylesheetPackages(exportedFile(dir, specifier), seen));
  }
  return dirs;
}

export interface Runtime {
  /** Virtual-module prefix (after `\0`) to the package that supplies it. */
  [prefix: string]: string;
}

/**
 * Splits the emitted module ids into third-party package sources and
 * first-party files. Unknown virtual ids and files outside the repository
 * fail closed rather than going unnoticed.
 */
export function sourcesFromModuleIds(
  ids: Iterable<string>,
  runtime: Runtime,
  root = repoRoot,
): { sources: PackageSource[]; firstPartyStylesheets: string[] } {
  const sources: PackageSource[] = [];
  const firstPartyStylesheets: string[] = [];
  for (const id of ids) {
    const path = id.replace(/^\0/, "").replace(/\?.*$/, "");
    if (!isAbsolute(path)) {
      const prefix = path.split("/")[0]!;
      const dir = runtime[prefix];
      if (!id.startsWith("\0") || !dir)
        throw new Error(`Unrecognised module in the bundle: ${id}`);
      sources.push({ dir, inclusion: "runtime" });
      continue;
    }
    const dir = packageDirOf(path);
    if (dir) {
      sources.push({ dir, inclusion: "module" });
      continue;
    }
    const inside = relative(root, path);
    if (inside.startsWith("..") || isAbsolute(inside))
      throw new Error(`Module outside the repository and node_modules: ${id}`);
    if (path.endsWith(".css")) firstPartyStylesheets.push(path);
  }
  return { sources, firstPartyStylesheets };
}

function signatureIds(license: string, elected: string | undefined) {
  if (elected) return { all: [elected], any: [] };
  const bare = license.replace(/[()]/g, "");
  if (/ OR /.test(bare)) return { all: [], any: bare.split(/ OR /) };
  return { all: bare.split(/ AND | and /), any: [] };
}

/** Reads each package's metadata and full licence texts and applies the
 * client-bundle policy. Sorted by name and version; no paths or dates, so
 * the same graph always gives the same bytes. */
export function noticesFor(sources: Iterable<PackageSource>): Notice[] {
  const byPackage = new Map<string, Notice>();
  for (const { dir, inclusion } of sources) {
    const manifest = JSON.parse(
      readFileSync(join(dir, "package.json"), "utf8"),
    ) as { name?: string; version?: string; license?: unknown };
    const { name, version, license } = manifest;
    if (!name || !version)
      throw new Error(`Package without name or version in ${dir}`);
    const key = `${name}@${version}`;
    const known = byPackage.get(key);
    if (known) {
      if (!known.inclusion.includes(inclusion)) known.inclusion.push(inclusion);
      continue;
    }
    if (typeof license !== "string")
      throw new Error(`${key} declares no SPDX licence expression`);
    const decision = clientBundleLicence(name, version, license);
    if (!decision)
      throw new Error(
        `${key} is licensed ${license}, outside the client-bundle policy in docs/dependency-policy.md`,
      );
    const texts: LicenceText[] = readdirSync(dir)
      .filter((file) => noticeFile.test(file))
      .sort()
      .map((file) => ({
        file,
        text: readFileSync(join(dir, file), "utf8").trimEnd(),
      }));
    const supplement = supplements[key];
    if (supplement)
      texts.push({
        file: `${supplement.file} (header)`,
        text: headerComment(readFileSync(join(dir, supplement.file), "utf8")),
      });
    if (!texts.some(({ text }) => text.length))
      throw new Error(`${key} ships no licence text`);
    const joined = texts.map(({ text }) => text).join("\n");
    const { all, any } = signatureIds(license, decision.elected);
    for (const id of all)
      if (signatures[id] && !signatures[id].test(joined))
        throw new Error(`${key} has no ${id} licence text`);
    if (
      any.length &&
      any.every((id) => signatures[id]) &&
      !any.some((id) => signatures[id]!.test(joined))
    )
      throw new Error(`${key} has no text for any of ${license}`);
    byPackage.set(key, {
      name,
      version,
      license,
      ...(decision.elected ? { elected: decision.elected } : {}),
      inclusion: [inclusion],
      texts,
    });
  }
  const order = ["module", "stylesheet", "runtime"];
  return [...byPackage.values()]
    .map((notice) => ({
      ...notice,
      inclusion: notice.inclusion.sort(
        (a, b) => order.indexOf(a) - order.indexOf(b),
      ),
    }))
    .sort((a, b) =>
      a.name === b.name
        ? a.version < b.version
          ? -1
          : 1
        : a.name < b.name
          ? -1
          : 1,
    );
}

const inclusionText: Record<Inclusion, string> = {
  module: "bundled JavaScript",
  stylesheet: "compiled into the CSS",
  runtime: "bundler runtime code",
};

const rule = (char: string) => char.repeat(72);
const expression = ({ license, elected }: Notice) =>
  elected ? `${license}, ${elected} elected` : license;

export function renderNotices(
  product: string,
  notices: Notice[],
  otherNotices: string[],
): string {
  const lines = [
    `${product}: third-party notices`,
    "",
    "Generated by the build from the bundler's module graph. It lists every",
    "third-party package whose code is in this build, with its licence and",
    "the full upstream licence texts.",
    "Project source: https://github.com/jeffnawroth/source-taster",
    "Project software: AGPL-3.0-or-later; the grants below keep their own scope.",
  ];
  if (otherNotices.length)
    lines.push(
      "Other notices in this build (fonts, adapted UI sources, brand artwork):",
      ...otherNotices.map((path) => `  ${path}`),
    );
  lines.push("", `Packages (${notices.length}):`);
  for (const notice of notices)
    lines.push(`  ${notice.name}@${notice.version}  ${expression(notice)}`);
  for (const notice of notices) {
    lines.push(
      "",
      rule("="),
      `${notice.name}@${notice.version}`,
      `Licence: ${expression(notice)}`,
      `Included as: ${notice.inclusion.map((kind) => inclusionText[kind]).join(", ")}`,
    );
    for (const { file, text } of notice.texts)
      lines.push(rule("-"), `${file}:`, "", text);
  }
  return `${lines.join("\n")}\n`;
}

export function noticeIndex(product: string, notices: Notice[]) {
  return `${JSON.stringify(
    {
      product,
      notices: noticePath,
      packages: notices.map(({ texts, ...notice }) => ({
        ...notice,
        files: texts.map(({ file }) => file),
      })),
    },
    null,
    2,
  )}\n`;
}

/** Place after every plugin that emits other `notices/*` files, so the
 * generated file can list them. */
export function thirdPartyNotices(options: { product: string }): Plugin {
  let config: ResolvedConfig;
  return {
    name: "source-taster-third-party-notices",
    apply: "build",
    configResolved(resolved) {
      config = resolved;
    },
    generateBundle(_, bundle) {
      try {
        const vite = resolvePackageDir("vite", config.root);
        const rolldown = resolvePackageDir("rolldown", vite);
        for (const [dir, expected] of [
          [vite, this.meta.viteVersion],
          [rolldown, this.meta.rolldownVersion],
        ] as const) {
          const { version } = JSON.parse(
            readFileSync(join(dir, "package.json"), "utf8"),
          ) as { version: string };
          if (version !== expected)
            throw new Error(
              `Resolved ${dir} is ${version}, but the running bundler is ${expected}`,
            );
        }
        const ids = Object.values(bundle).flatMap((output) =>
          output.type === "chunk" ? output.moduleIds : [],
        );
        const { sources, firstPartyStylesheets } = sourcesFromModuleIds(ids, {
          vite,
          rolldown,
        });
        for (const file of firstPartyStylesheets)
          for (const dir of stylesheetPackages(file))
            sources.push({ dir, inclusion: "stylesheet" });
        const emitsCss = Object.keys(bundle).some((file) =>
          file.endsWith(".css"),
        );
        // The utilities in the CSS come from the compiler that
        // @tailwindcss/vite itself depends on, which can differ in version
        // from the stylesheet package the app imports.
        if (
          emitsCss &&
          config.plugins.some((plugin) =>
            plugin.name.startsWith("@tailwindcss/vite"),
          )
        ) {
          const compiler = resolvePackageDir(
            "tailwindcss",
            resolvePackageDir(
              "@tailwindcss/node",
              resolvePackageDir("@tailwindcss/vite", config.root),
            ),
          );
          sources.push({ dir: compiler, inclusion: "stylesheet" });
        }
        const notices = noticesFor(sources);
        const otherNotices = Object.keys(bundle)
          .filter((file) => file.startsWith("notices/"))
          .sort();
        this.emitFile({
          type: "asset",
          fileName: noticePath,
          source: renderNotices(options.product, notices, otherNotices),
        });
        this.emitFile({
          type: "asset",
          fileName: noticeIndexPath,
          source: noticeIndex(options.product, notices),
        });
      } catch (error) {
        this.error(
          `Third-party notices: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    },
  };
}

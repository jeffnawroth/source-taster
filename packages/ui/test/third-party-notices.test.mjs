// SPDX-License-Identifier: AGPL-3.0-or-later
// #271: the client-bundle notice gate on synthetic packages. The real web and
// extension graphs are checked by apps/web/test/third-party-notices.test.ts
// and apps/extension/third-party-notices.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  noticesFor,
  renderNotices,
  sourcesFromModuleIds,
  stylesheetPackages,
} from "../third-party-notices.ts";

const MIT = `MIT License\n\nCopyright (c) Example\n\nPermission is hereby granted, free of charge, to any person obtaining a copy\n`;
const BSD2 = `Copyright (c) Felix Böhm\nAll rights reserved.\n\nRedistribution and use in source and binary forms, with or without modification, are permitted\n`;
const ZLIB_HEADER = `'use strict';\n\n// (C) 1995-2013 Jean-loup Gailly and Mark Adler\n//\n// 3. This notice may not be removed or altered from any source distribution.\n\nvar x = 1;\n`;

function fixture(packages) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "st271-unit-")));
  const dirs = {};
  for (const [name, { manifest, files = {} }] of Object.entries(packages)) {
    const dir = join(root, "node_modules", name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({ name, ...manifest }),
    );
    for (const [file, text] of Object.entries(files)) {
      mkdirSync(join(dir, file, ".."), { recursive: true });
      writeFileSync(join(dir, file), text);
    }
    dirs[name] = dir;
  }
  return { root, dirs, remove: () => rmSync(root, { recursive: true }) };
}

test("a bundled package without a licence text fails the build", () => {
  const { dirs, remove } = fixture({
    bare: { manifest: { version: "1.0.0", license: "MIT" } },
  });
  try {
    assert.throws(
      () => noticesFor([{ dir: dirs.bare, inclusion: "module" }]),
      /bare@1\.0\.0 ships no licence text/,
    );
  } finally {
    remove();
  }
});

test("a licence outside the client-bundle policy fails, including server-only grants", () => {
  const { dirs, remove } = fixture({
    copyleft: {
      manifest: { version: "2.0.0", license: "GPL-3.0-only" },
      files: { LICENSE: "GNU GENERAL PUBLIC LICENSE" },
    },
    bibliojson: {
      manifest: { version: "4.1.0", license: "LGPL-3.0" },
      files: { LICENSE: "GNU LESSER GENERAL PUBLIC LICENSE" },
    },
    nolicense: { manifest: { version: "1.0.0" }, files: { LICENSE: MIT } },
  });
  try {
    assert.throws(
      () => noticesFor([{ dir: dirs.copyleft, inclusion: "module" }]),
      /copyleft@2\.0\.0 is licensed GPL-3\.0-only, outside the client-bundle policy/,
    );
    assert.throws(
      () => noticesFor([{ dir: dirs.bibliojson, inclusion: "module" }]),
      /outside the client-bundle policy/,
    );
    assert.throws(
      () => noticesFor([{ dir: dirs.nolicense, inclusion: "module" }]),
      /declares no SPDX licence expression/,
    );
  } finally {
    remove();
  }
});

test("pako carries both its MIT LICENSE and the Zlib grant from its zlib port", () => {
  const { dirs, remove } = fixture({
    pako: {
      manifest: { version: "1.0.11", license: "(MIT AND Zlib)" },
      files: { LICENSE: MIT, "lib/zlib/deflate.js": ZLIB_HEADER },
    },
  });
  try {
    const [pako] = noticesFor([{ dir: dirs.pako, inclusion: "module" }]);
    assert.deepEqual(
      pako.texts.map(({ file }) => file),
      ["LICENSE", "lib/zlib/deflate.js (header)"],
    );
    const text = renderNotices("Test", [pako], []);
    assert.match(text, /Licence: \(MIT AND Zlib\)/);
    assert.match(text, /Permission is hereby granted, free of charge/);
    assert.match(text, /Jean-loup Gailly and Mark Adler/);
    assert.doesNotMatch(text, /var x/);
  } finally {
    remove();
  }
});

test("a conjunctive expression whose files lack one licence fails", () => {
  const { dirs, remove } = fixture({
    pako: {
      manifest: { version: "1.0.11", license: "(MIT AND Zlib)" },
      files: { LICENSE: MIT, "lib/zlib/deflate.js": "'use strict';\n" },
    },
  });
  try {
    assert.throws(
      () => noticesFor([{ dir: dirs.pako, inclusion: "module" }]),
      /pako@1\.0\.11 has no Zlib licence text/,
    );
  } finally {
    remove();
  }
});

test("entities carries its BSD-2-Clause text; output is sorted and path-free", () => {
  const { dirs, remove } = fixture({
    entities: {
      manifest: { version: "9.0.0", license: "BSD-2-Clause" },
      files: { LICENSE: BSD2 },
    },
    "@scope/alpha": {
      manifest: { version: "1.0.0", license: "MIT" },
      files: { "LICENSE.md": MIT, NOTICE: "Alpha notice" },
    },
  });
  try {
    const notices = noticesFor([
      { dir: dirs.entities, inclusion: "module" },
      { dir: dirs["@scope/alpha"], inclusion: "stylesheet" },
      { dir: dirs["@scope/alpha"], inclusion: "module" },
    ]);
    assert.deepEqual(
      notices.map(({ name, inclusion }) => [name, inclusion]),
      [
        ["@scope/alpha", ["module", "stylesheet"]],
        ["entities", ["module"]],
      ],
    );
    // Apache-2.0 §4(d) NOTICE files travel with the licence.
    assert.deepEqual(
      notices[0].texts.map(({ file }) => file),
      ["LICENSE.md", "NOTICE"],
    );
    const text = renderNotices("Test", notices, ["notices/fonts/x.txt"]);
    assert.match(text, /entities@9\.0\.0\nLicence: BSD-2-Clause/);
    assert.match(text, /Felix Böhm/);
    assert.match(text, /\n {2}notices\/fonts\/x\.txt\n/);
    assert.equal(text.includes(dirs.entities), false);
  } finally {
    remove();
  }
});

test("module ids map to packages, the bundler runtime and first-party files; unknown ids fail", () => {
  const { root, dirs, remove } = fixture({
    react: {
      manifest: { version: "19.3.1", license: "MIT" },
      files: { LICENSE: MIT },
    },
  });
  try {
    const app = join(root, "apps/web/src");
    const { sources, firstPartyStylesheets } = sourcesFromModuleIds(
      [
        join(dirs.react, "cjs/react.production.js"),
        "\0rolldown/runtime.js",
        join(app, "main.tsx"),
        `${join(app, "style.css")}?direct`,
      ],
      { rolldown: "/runtime/rolldown" },
      root,
    );
    assert.deepEqual(sources, [
      { dir: dirs.react, inclusion: "module" },
      { dir: "/runtime/rolldown", inclusion: "runtime" },
    ]);
    assert.deepEqual(firstPartyStylesheets, [join(app, "style.css")]);
    assert.throws(
      () => sourcesFromModuleIds(["\0unknown/helper.js"], {}, root),
      /Unrecognised module/,
    );
    assert.throws(
      () => sourcesFromModuleIds(["/elsewhere/file.js"], {}, root),
      /outside the repository/,
    );
  } finally {
    remove();
  }
});

test("stylesheet packages follow first-party @import chains to @plugin and @import packages", () => {
  const { root, dirs, remove } = fixture({
    tailwindcss: {
      manifest: { version: "4.3.4", license: "MIT" },
      files: { LICENSE: MIT },
    },
    "css-plugin": {
      manifest: { version: "1.0.0", license: "Apache-2.0" },
      files: { LICENSE: "Apache License" },
    },
  });
  try {
    mkdirSync(join(root, "src"));
    writeFileSync(
      join(root, "src/style.css"),
      '@import "tailwindcss";\n@import "./parts.css";\n@import url("https://example.invalid/x.css");\n',
    );
    writeFileSync(join(root, "src/parts.css"), '@plugin "css-plugin";\n');
    assert.deepEqual(stylesheetPackages(join(root, "src/style.css")), [
      dirs.tailwindcss,
      dirs["css-plugin"],
    ]);
  } finally {
    remove();
  }
});

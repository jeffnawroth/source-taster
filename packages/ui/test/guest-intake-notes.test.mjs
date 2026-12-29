// SPDX-License-Identifier: AGPL-3.0-or-later
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { rolldown } from "rolldown";

// #428, ADR-0030: the hosted Guest intake sells no Plan before anything is
// structured, and names no AI extraction, which an Account would not get
// either. #257: the terms stand beside the Check button. The preview notice
// names no deferred source route.
test("the hosted Guest intake names the terms and neither AI extraction nor a Plan", async () => {
  const ui = new URL("../", import.meta.url);
  const i18n = new URL("../../i18n/", import.meta.url).pathname;
  const work = await mkdtemp(join(tmpdir(), "st-guest-intake-"));
  // CI runs this suite before `pnpm build`: compile the catalogs here.
  const messages = join(work, "paraglide");
  await promisify(execFile)(
    join(i18n, "node_modules", ".bin", "paraglide-js"),
    [
      "compile",
      "--project",
      "./project.inlang",
      "--outdir",
      messages,
      "--strategy",
      "globalVariable",
      "baseLocale",
    ],
    { cwd: i18n },
  );
  const entry = join(work, "entry.tsx");
  await writeFile(
    entry,
    `import { renderToStaticMarkup } from "react-dom/server";
     import { createElement } from "react";
     import { CheckWorkspace } from ${JSON.stringify(new URL("src/check-workspace.tsx", ui).pathname)};
     export const render = () => renderToStaticMarkup(createElement(CheckWorkspace, {
       initial: {
         preferences: { language: "en", citationStyle: "apa", theme: "system" },
         citationStyleReset: false,
       },
       preferenceStorage: { read: async () => undefined, write: async () => {} },
       siteUrl: "https://site.example",
       transport: { baseUrl: "https://service.example", credentials: async () => ({}) },
       onSignIn: () => {},
       upgradeUrl: "https://service.example/plan",
       deferQuotaRead: true,
     }));`,
  );
  const bundle = await rolldown({
    input: entry,
    cwd: new URL(".", ui).pathname,
    resolve: {
      alias: {
        "@source-taster/i18n/runtime": join(messages, "runtime.js"),
        "@source-taster/i18n": join(messages, "messages.js"),
      },
    },
    // Workspace packages export `dist`, which CI has not built yet: bundle
    // their sources instead.
    plugins: [
      {
        name: "workspace-sources",
        resolveId(id) {
          const match = /^@source-taster\/([a-z-]+)(?:\/([a-z0-9-]+))?$/u.exec(
            id,
          );
          return match && match[1] !== "i18n"
            ? new URL(`../${match[1]}/src/${match[2] ?? "index"}.ts`, ui)
                .pathname
            : null;
        },
      },
    ],
    external: (id) => /^(react|react-dom)(\/|$)/u.test(id),
    moduleTypes: { ".css": "empty" },
    // A bundled CommonJS dependency requires the external React.
    platform: "node",
  });
  try {
    const { output } = await bundle.generate({ format: "esm" });
    const file = join(
      new URL(".", ui).pathname,
      "test",
      `.guest-intake-${process.pid}.mjs`,
    );
    await writeFile(file, output[0].code);
    try {
      const { render } = await import(pathToFileURL(file).href);
      // Server rendering has no window; the workspace reads one media query.
      globalThis.matchMedia ??= () => ({
        matches: false,
        addEventListener() {},
        removeEventListener() {},
      });
      const intake = render();
      assert.doesNotMatch(intake, /AI extraction/u);
      assert.match(
        intake.replace(/<[^>]+>/gu, ""),
        /Our terms apply when you start a check\. Our privacy policy explains how we process data\./u,
      );
      assert.match(intake, /href="https:\/\/site\.example\/en\/terms\/"/u);
      assert.match(intake, /href="https:\/\/site\.example\/en\/privacy\/"/u);
      assert.doesNotMatch(intake, /paid plan/iu);
      assert.doesNotMatch(intake, /service\.example\/plan/u);
      assert.match(
        intake,
        /When no data source covers a reference, the result says so\./u,
      );
      assert.doesNotMatch(intake, /OpenAlex/u);
    } finally {
      await rm(file, { force: true });
    }
  } finally {
    await bundle.close();
    await rm(work, { recursive: true, force: true });
  }
});

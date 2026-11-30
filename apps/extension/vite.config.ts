// SPDX-License-Identifier: AGPL-3.0-or-later
// One codebase, two explicit targets: `vite build --mode chromium|firefox`.
import { defineConfig, type Plugin } from "vite";
import { fontNotices } from "../../packages/ui/font-assets.ts";
import { thirdPartyNotices } from "../../packages/ui/third-party-notices.ts";
import { sourceRevision } from "../../packages/ui/source-revision.ts";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { readFileSync } from "node:fs";
import {
  assertStoreConfig,
  extensionConfig,
  extensionVersion,
  manifest,
  manifestIcons,
  parseChannel,
  parseTarget,
  storeMessages,
  type Channel,
  type ExtensionConfig,
  type Target,
} from "./extension-config.ts";

function extensionPackage(
  target: Target,
  config: ExtensionConfig,
  channel: Channel,
): Plugin {
  return {
    name: "source-taster-extension",
    generateBundle(_, bundle) {
      for (const output of Object.values(bundle)) {
        // The background must load alone; panel code never shares its chunk.
        if (
          output.type === "chunk" &&
          output.fileName === "background.js" &&
          (output.imports.length || output.dynamicImports.length)
        )
          throw new Error("The background script must not import chunks");
        // All executable code ships in the package; nothing is fetched at runtime.
        if (
          output.type === "chunk" &&
          /\bimport\(\s*["']https?:|<script[^>]+src=["']https?:/.test(
            output.code,
          )
        )
          throw new Error(`Remote code reference in ${output.fileName}`);
      }
      const generated = manifest(target, config, channel);
      this.emitFile({
        type: "asset",
        fileName: "manifest.json",
        source: `${JSON.stringify(generated, null, 2)}\n`,
      });
      // Icons keep fixed names and the committed brand export bytes; only the
      // files this manifest references are packaged, none of the store files.
      for (const path of manifestIcons(generated))
        this.emitFile({
          type: "asset",
          fileName: path,
          source: readFileSync(
            new URL(
              `../../packages/brand/exports/${path.slice("icons/".length)}`,
              import.meta.url,
            ),
          ),
        });
      // Draft, not legally reviewed (#207); its own scope beside the
      // unchanged font and UI notices.
      this.emitFile({
        type: "asset",
        fileName: "notices/brand/NOTICE.md",
        source: readFileSync(
          new URL("../../packages/brand/NOTICE.md", import.meta.url),
        ),
      });
      for (const locale of ["de", "en"]) {
        const catalog = JSON.parse(
          readFileSync(
            new URL(
              `../../packages/i18n/messages/${locale}.json`,
              import.meta.url,
            ),
            "utf8",
          ),
        ) as Record<string, string>;
        this.emitFile({
          type: "asset",
          fileName: `_locales/${locale}/messages.json`,
          source: JSON.stringify(
            channel === "store"
              ? storeMessages(locale as "de" | "en", catalog.selection_menu!)
              : { check_selected_text: { message: catalog.selection_menu } },
          ),
        });
      }
    },
  };
}

export default defineConfig(({ mode }) => {
  const target = parseTarget(mode);
  const config = extensionConfig(process.env);
  const channel = parseChannel(process.env);
  if (channel === "store") assertStoreConfig(process.env, config);
  return {
    base: "./",
    plugins: [
      fontNotices(),
      react(),
      tailwindcss(),
      extensionPackage(target, config, channel),
      // Last, so the generated file lists the font, UI and brand notices.
      thirdPartyNotices({ product: "Source Taster browser extension" }),
    ],
    define: {
      __SOURCE_TASTER_EXTENSION__: JSON.stringify(config),
      // A bare constant, so the other target's code is removed from the bundle.
      __SOURCE_TASTER_TARGET__: JSON.stringify(target),
      __SOURCE_TASTER_VERSION__: JSON.stringify(extensionVersion),
      // #270: the commit "Source and licenses" links. The AMO source package
      // has no .git and passes it in BUILD-INPUTS.env.
      __SOURCE_TASTER_SOURCE_REVISION__: JSON.stringify(
        sourceRevision(process.env, import.meta.dirname),
      ),
    },
    build: {
      outDir: process.env.SOURCE_TASTER_EXTENSION_OUT_DIR ?? `dist/${target}`,
      emptyOutDir: true,
      // Extension pages allow only packaged 'self' scripts, never inline ones.
      modulePreload: { polyfill: false },
      assetsInlineLimit: 0,
      rolldownOptions: {
        input: { panel: "panel.html", background: "src/background.ts" },
        output: {
          entryFileNames: (chunk) =>
            chunk.name === "background"
              ? "background.js"
              : "assets/[name]-[hash].js",
        },
      },
    },
  };
});

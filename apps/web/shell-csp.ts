// SPDX-License-Identifier: AGPL-3.0-or-later
// #265 / ADR-0015: the web-app shell's Content Security Policy, derived from
// what the production build loads. The build writes it into index.html as a
// meta element; the web process (apps/server/src/http/web-shell.ts) reads it
// back and sends it as a header with `frame-ancestors 'none'` added.
//
// - Scripts, styles, fonts, images and the manifest are the build's own hashed
//   files and the website's brand files, all same-origin.
// - React's `style={{…}}` props are applied through CSSOM, which `style-src`
//   does not restrict, so no `'unsafe-inline'` is needed for styles either.
//   React Aria inserts two fixed `<style>` elements at runtime; `style-src`
//   allows exactly their sha256 hashes (`reactAriaStyles`).
// - Zod runs jitless (`src/zod-jitless.ts`), so nothing calls `new Function`.
// - `connect-src`: the verification API is always same-origin; the hosted
//   client adds exactly the configured service origin.
// - Downloads are `blob:` anchors with `download`, which no fetch directive
//   covers; nothing else uses `blob:` or `data:`.
// The development server injects an inline React Refresh preamble, so the
// policy is applied to builds only.
import { createHash } from "node:crypto";
import type { Plugin } from "vite";

/**
 * The `<style>` texts React Aria inserts at runtime, byte for byte. A test
 * (test/shell-csp.test.ts) asserts the installed React Aria still contains
 * them, so an upgrade that changes one fails before the policy goes stale.
 */
export const reactAriaStyles = {
  /** usePress: once per document, in every browser. */
  pressable:
    "@layer {\n  [data-react-aria-pressable] {\n    touch-action: pan-x pan-y pinch-zoom;\n  }\n}",
  /** usePreventScroll: while a modal is open, on iOS and iPadOS WebKit only. */
  preventScroll: "@layer {\n  * {\n    overscroll-behavior: contain;\n  }\n}",
} as const;

const styleHash = (text: string) =>
  `'sha256-${createHash("sha256").update(text, "utf8").digest("base64")}'`;

export function shellPolicy(env: {
  VITE_SOURCE_TASTER_MODE?: string;
  VITE_SOURCE_TASTER_SERVICE_URL?: string;
}): string {
  const connect = ["'self'"];
  if (env.VITE_SOURCE_TASTER_MODE === "hosted") {
    if (!env.VITE_SOURCE_TASTER_SERVICE_URL)
      throw new Error("Hosted client requires a service URL");
    const service = new URL(env.VITE_SOURCE_TASTER_SERVICE_URL);
    if (service.protocol !== "https:" && service.protocol !== "http:")
      throw new Error("The service URL must be HTTP(S)");
    connect.push(service.origin);
  }
  return [
    "default-src 'none'",
    "script-src 'self'",
    `style-src 'self' ${Object.values(reactAriaStyles).map(styleHash).join(" ")}`,
    "font-src 'self'",
    "img-src 'self'",
    "manifest-src 'self'",
    `connect-src ${connect.join(" ")}`,
    "form-action 'self'",
    "base-uri 'none'",
    "object-src 'none'",
  ].join("; ");
}

/** Writes the policy as the first element of the built shell's `<head>`. */
export function shellCsp(): Plugin {
  let policy = "";
  return {
    name: "shell-csp",
    apply: "build",
    configResolved(config) {
      policy = shellPolicy(config.env);
    },
    transformIndexHtml: () => [
      {
        tag: "meta",
        attrs: { "http-equiv": "Content-Security-Policy", content: policy },
        injectTo: "head-prepend",
      },
    ],
  };
}

// SPDX-License-Identifier: AGPL-3.0-or-later
// Serves the built web app (`apps/web/dist`): the shell at `/` and its hashed
// `/assets/*`. The build writes the shell's Content Security Policy into
// index.html (apps/web/shell-csp.ts); this module sends the same policy as a
// response header and adds `frame-ancestors`, which a meta element cannot carry.

import { serveStatic } from "@hono/node-server/serve-static";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { MiddlewareHandler } from "hono";

interface Routes {
  get(path: string, handler: MiddlewareHandler): unknown;
}

const metaPattern =
  /<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]*)"\s*\/?>/i;

/** Hashed file names change with their content, so a year is safe. */
export const assetCacheControl = "public, max-age=31536000, immutable";

/**
 * The policy the build wrote into index.html. A shell without one, or with an
 * inline-script or remote-script exception, is refused rather than served
 * without protection.
 */
export function shellPolicy(html: string): string {
  const content = metaPattern.exec(html)?.[1];
  if (!content)
    throw new Error(
      "Web app shell has no Content-Security-Policy meta element; rebuild apps/web.",
    );
  const policy = content
    .replaceAll("&#39;", "'")
    .replaceAll("&quot;", '"')
    .replaceAll("&amp;", "&");
  const script = policy
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith("script-src "));
  if (script !== "script-src 'self'")
    throw new Error("Web app shell policy must be script-src 'self' only.");
  return `${policy}; frame-ancestors 'none'`;
}

export async function mountWebShell(app: Routes, directory: string) {
  const root = resolve(directory);
  const html = await readFile(resolve(root, "index.html"), "utf8");
  const policy = shellPolicy(html);
  const assets = serveStatic({ root });
  app.get("/assets/*", async (c, next) => {
    let missing = false;
    const response = await assets(c, () => {
      missing = true;
      return Promise.resolve();
    });
    if (missing || !response) return next();
    response.headers.set("Cache-Control", assetCacheControl);
    return response;
  });
  app.get("/", async (c) => {
    c.header("Content-Security-Policy", policy);
    // Revalidated on every load, so a new build's asset names take effect.
    c.header("Cache-Control", "no-cache");
    return await Promise.resolve(c.html(html));
  });
}

// SPDX-License-Identifier: AGPL-3.0-or-later
// Serves the built web app (`apps/web/dist`): the shell at `/`, its hashed
// `/assets/*` and the licence notices under `/notices/*` (#270). The build
// writes the shell's Content Security Policy into index.html
// (apps/web/shell-csp.ts); this module sends the same policy as a response
// header and adds `frame-ancestors`, which a meta element cannot carry.

import { serveStatic } from "@hono/node-server/serve-static";
import { readFile, readdir } from "node:fs/promises";
import { extname, resolve } from "node:path";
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

/** Notice files are plain text or JSON; nothing in `notices/` is ever
 * rendered as a document by the browser. */
const noticeTypes: Readonly<Record<string, string>> = {
  "": "text/plain; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/plain; charset=utf-8",
  ".json": "application/json; charset=utf-8",
};

export interface NoticeFile {
  type: string;
  body: Uint8Array;
}

/**
 * Every file below `<root>/notices`, keyed by its exact URL path. The set is
 * fixed when the process mounts the build, so a request can only name one of
 * these keys: no directory listing, no index file and no path resolution at
 * request time. A file type outside `noticeTypes` refuses the mount instead
 * of being served with a guessed type.
 */
export async function readNotices(
  root: string,
): Promise<Map<string, NoticeFile>> {
  const files = new Map<string, NoticeFile>();
  const walk = async (relative: string) => {
    const entries = await readdir(resolve(root, relative), {
      withFileTypes: true,
    }).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT" && relative === "notices") return [];
      throw error;
    });
    for (const entry of entries) {
      const path = `${relative}/${entry.name}`;
      if (entry.isDirectory()) await walk(path);
      else if (entry.isFile()) {
        const type = noticeTypes[extname(entry.name).toLowerCase()];
        if (!type)
          throw new Error(
            `Web app notice ${path} has no fixed content type; only .txt, .md, .json and extensionless licence files are served.`,
          );
        files.set(`/${path}`, {
          type,
          body: await readFile(resolve(root, path)),
        });
      } else throw new Error(`Web app notice ${path} is not a regular file.`);
    }
  };
  await walk("notices");
  return files;
}

export async function mountWebShell(
  app: Routes,
  directory: string,
  websiteHost?: string,
) {
  const root = resolve(directory);
  const html = await readFile(resolve(root, "index.html"), "utf8");
  const policy = shellPolicy(html);
  const notices = await readNotices(root);
  // Not hashed: revalidated like the shell. The baseline headers (including
  // `nosniff` and the document-less CSP) come from securityHeaders.
  app.get("/notices/*", async (c, next) => {
    const notice = notices.get(c.req.path);
    if (!notice) return next();
    return await Promise.resolve(
      c.body(new Uint8Array(notice.body), 200, {
        "Content-Type": notice.type,
        "Cache-Control": "no-cache",
      }),
    );
  });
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
  app.get("/", async (c, next) => {
    if (websiteHost && new URL(c.req.url).hostname === websiteHost)
      return next();
    c.header("Content-Security-Policy", policy);
    // Revalidated on every load, so a new build's asset names take effect.
    c.header("Cache-Control", "no-cache");
    return await Promise.resolve(c.html(html));
  });
}

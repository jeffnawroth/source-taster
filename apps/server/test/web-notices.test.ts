// SPDX-License-Identifier: AGPL-3.0-or-later
// #270: the web process serves the web build's `notices/` files (the #271
// bundle notices, the font and UI notices) with fixed content types, no
// directory listing and the baseline security headers.
import { Hono } from "hono";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  apiContentSecurityPolicy,
  permissionsPolicy,
  securityHeaders,
} from "../src/http/security-headers.ts";
import { mountWebShell, readNotices } from "../src/http/web-shell.ts";

const meta =
  "default-src &#39;none&#39;; script-src &#39;self&#39;; connect-src &#39;self&#39;";

async function shell(directory: string) {
  await mkdir(join(directory, "notices", "fonts"), { recursive: true });
  await mkdir(join(directory, "notices", "ui"), { recursive: true });
  await writeFile(
    join(directory, "index.html"),
    `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="${meta}"></head><body></body></html>`,
  );
  await writeFile(
    join(directory, "notices", "THIRD-PARTY-NOTICES.txt"),
    "Project source: https://github.com/jeffnawroth/source-taster\n",
  );
  await writeFile(
    join(directory, "notices", "third-party-notices.json"),
    '{"product":"Source Taster web app","packages":[]}\n',
  );
  await writeFile(
    join(directory, "notices", "fonts", "ibmplexmono-OFL.txt"),
    "SIL OPEN FONT LICENSE\n",
  );
  await writeFile(
    join(directory, "notices", "ui", "lucide-LICENSE"),
    "ISC License\n",
  );
}

describe("web app notices", () => {
  let directory: string;
  let outside: string;
  const app = new Hono();
  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), "st270-notices-"));
    outside = await mkdtemp(join(tmpdir(), "st270-outside-"));
    await writeFile(join(outside, "secret.txt"), "not a notice\n");
    await shell(directory);
    app.use("*", securityHeaders({ hsts: true }));
    await mountWebShell(app, directory);
  });
  afterAll(async () => {
    await rm(directory, { recursive: true, force: true });
    await rm(outside, { recursive: true, force: true });
  });

  function expectBaseline(response: Response, label: string) {
    const headers = response.headers;
    expect(headers.get("x-content-type-options"), label).toBe("nosniff");
    expect(headers.get("x-frame-options"), label).toBe("DENY");
    expect(headers.get("referrer-policy"), label).toBe("no-referrer");
    expect(headers.get("permissions-policy"), label).toBe(permissionsPolicy);
    expect(headers.get("cross-origin-resource-policy"), label).toBe(
      "same-origin",
    );
    expect(headers.get("content-security-policy"), label).toBe(
      apiContentSecurityPolicy,
    );
    expect(headers.get("strict-transport-security"), label).toBe(
      "max-age=31536000",
    );
  }

  it("lets the website handle its apex while serving the product shell on the app origin", async () => {
    const routed = new Hono();
    await mountWebShell(routed, directory, "preview.example.org");
    routed.get("*", (c) => c.redirect("/en/"));
    const website = await routed.request("https://preview.example.org/");
    expect(website.status).toBe(302);
    expect(website.headers.get("location")).toBe("/en/");
    const product = await routed.request("https://app.preview.example.org/");
    expect(product.status).toBe(200);
    expect(product.headers.get("content-security-policy")).toBeTruthy();
  });

  it("serves every notice file with a fixed type and the baseline headers", async () => {
    for (const [path, type, text] of [
      [
        "/notices/THIRD-PARTY-NOTICES.txt",
        "text/plain; charset=utf-8",
        "Project source",
      ],
      [
        "/notices/third-party-notices.json",
        "application/json; charset=utf-8",
        '"product"',
      ],
      [
        "/notices/fonts/ibmplexmono-OFL.txt",
        "text/plain; charset=utf-8",
        "OPEN FONT",
      ],
      ["/notices/ui/lucide-LICENSE", "text/plain; charset=utf-8", "ISC"],
    ] as const) {
      const response = await app.request(path);
      expect(response.status, path).toBe(200);
      expect(response.headers.get("content-type"), path).toBe(type);
      expect(response.headers.get("cache-control"), path).toBe("no-cache");
      expectBaseline(response, path);
      expect(await response.text(), path).toContain(text);
    }
  });

  it("lists no directory and resolves no path outside the fixed set", async () => {
    for (const path of [
      "/notices",
      "/notices/",
      "/notices/fonts",
      "/notices/fonts/",
      "/notices/index.html",
      "/notices/missing.txt",
      "/notices/../index.html",
      "/notices/%2e%2e/index.html",
      "/notices/fonts/%2e%2e/%2e%2e/index.html",
      "/notices/fonts%2fibmplexmono-OFL.txt",
      "/notices/%2e%2e/%2e%2e/etc/passwd",
      "/notices/third-party-notices.json/",
      "/notices/THIRD-PARTY-NOTICES.TXT",
    ]) {
      const response = await app.request(path);
      expect(response.status, path).toBe(404);
      expectBaseline(response, path);
    }
  });

  it("refuses a build whose notices hold a file without a fixed type", async () => {
    const odd = await mkdtemp(join(tmpdir(), "st270-odd-"));
    try {
      await shell(odd);
      await writeFile(join(odd, "notices", "page.html"), "<script></script>");
      await expect(readNotices(odd)).rejects.toThrow(/fixed content type/);
    } finally {
      await rm(odd, { recursive: true, force: true });
    }
  });

  it("refuses a symbolic link in the notices", async () => {
    const linked = await mkdtemp(join(tmpdir(), "st270-link-"));
    try {
      await shell(linked);
      await symlink(
        join(outside, "secret.txt"),
        join(linked, "notices", "secret.txt"),
      );
      await expect(readNotices(linked)).rejects.toThrow(/not a regular file/);
    } finally {
      await rm(linked, { recursive: true, force: true });
    }
  });

  it("mounts a shell without notices and serves none", async () => {
    const bare = await mkdtemp(join(tmpdir(), "st270-bare-"));
    try {
      await writeFile(
        join(bare, "index.html"),
        `<meta http-equiv="Content-Security-Policy" content="${meta}">`,
      );
      expect((await readNotices(bare)).size).toBe(0);
    } finally {
      await rm(bare, { recursive: true, force: true });
    }
  });
});

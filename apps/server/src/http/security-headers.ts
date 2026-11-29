// SPDX-License-Identifier: AGPL-3.0-or-later
// Baseline browser security headers for every response of the web process
// (ASVS 5.0.0 V3.2.1, V3.4.1; ADR-0015). Registered first, so API successes,
// problem responses, 404s, abuse refusals, Check event streams, health, the
// web-app shell and the mounted website all leave through it.

import type { MiddlewareHandler } from "hono";

/** One year, the ASVS V3.4.1 minimum. No `includeSubDomains` (#264). */
export const strictTransportSecurity = "max-age=31536000";

/**
 * The policy of responses that are not documents: JSON, problem details, SSE,
 * downloads. A page that sets its own policy (the shell, the website) keeps it.
 */
export const apiContentSecurityPolicy =
  "default-src 'none'; frame-ancestors 'none'";

const baseline: Readonly<Record<string, string>> = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
  // `same-site` rather than `same-origin`: CORS reads (Account's consent
  // surface, the extension) are unaffected either way, and sibling hosted
  // origins may still embed the website's brand files.
  "Cross-Origin-Resource-Policy": "same-site",
  "Content-Security-Policy": apiContentSecurityPolicy,
};

export function securityHeaders(options: { hsts: boolean }): MiddlewareHandler {
  return async (c, next) => {
    await next();
    let headers = c.res.headers;
    try {
      headers.set("X-Content-Type-Options", "nosniff");
    } catch {
      // A response with immutable headers (e.g. a proxied fetch) is copied.
      c.res = new Response(c.res.body, c.res);
      headers = c.res.headers;
    }
    for (const [name, value] of Object.entries(baseline))
      if (!headers.has(name)) headers.set(name, value);
    if (options.hsts)
      headers.set("Strict-Transport-Security", strictTransportSecurity);
  };
}

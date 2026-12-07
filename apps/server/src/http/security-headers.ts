// SPDX-License-Identifier: AGPL-3.0-or-later
// Baseline browser security headers for every response of the web process
// (ASVS 5.0.0 V3.2.1, V3.4.1; ADR-0015; #265, #334). Registered first, so API successes,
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

/**
 * #334: every powerful feature the web app does not use is denied to the page
 * and to any frame. The shell only writes to the clipboard (copying a
 * correction), which stays allowed for its own origin. Only features Chromium
 * recognizes are listed, so the header itself raises no console error
 * (`web-share` and the retired `browsing-topics` are left out for that reason;
 * the app calls neither).
 */
export const permissionsPolicy = [
  "accelerometer=()",
  "autoplay=()",
  "camera=()",
  "clipboard-read=()",
  "clipboard-write=(self)",
  "display-capture=()",
  "encrypted-media=()",
  "fullscreen=()",
  "gamepad=()",
  "geolocation=()",
  "gyroscope=()",
  "hid=()",
  "identity-credentials-get=()",
  "idle-detection=()",
  "local-fonts=()",
  "magnetometer=()",
  "microphone=()",
  "midi=()",
  "otp-credentials=()",
  "payment=()",
  "picture-in-picture=()",
  "publickey-credentials-create=()",
  "publickey-credentials-get=()",
  "screen-wake-lock=()",
  "serial=()",
  "storage-access=()",
  "usb=()",
  "window-management=()",
  "xr-spatial-tracking=()",
].join(", ");

const baseline: Readonly<Record<string, string>> = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
  "Permissions-Policy": permissionsPolicy,
  // #334: the shell opens no popup and is opened by none; every external link
  // is `noopener noreferrer`, and the Account and payment flows are top-level
  // navigations, which a new browsing context group does not affect.
  "Cross-Origin-Opener-Policy": "same-origin",
  // The shell loads only its own origin (CSP `default-src 'none'` plus
  // `'self'`) and reaches the service origin by CORS fetch, which
  // `require-corp` allows. It embeds no frame and no cross-origin resource.
  "Cross-Origin-Embedder-Policy": "require-corp",
  // Only no-CORS loads are refused. CORS reads (the extension, Account's
  // consent surface, the hosted client on the service origin) and top-level
  // navigations are not affected. The Website sets `same-site` itself so
  // sibling hosted origins may still embed its brand files.
  "Cross-Origin-Resource-Policy": "same-origin",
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

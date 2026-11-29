# Security headers and the web-app CSP (#265, #264)

ASVS 5.0.0 V3.2.1 and V3.4.1; ADR-0015 CSP evidence. This note covers the public verification web process (`apps/server/src/web.ts`): the API, the web-app shell at `/` and its `/assets/*`, health, and the mounted Website. The private service's own web process is tracked in `jeffnawroth/source-taster-service`#35.

## Headers on every response

`apps/server/src/http/security-headers.ts` is the first middleware of the app. It runs for API successes, problem responses (validation, `onError`, 404), abuse refusals, Check event streams, health, the shell, assets and the Website. It sets each header only if the response has not set it, so the shell and the Website keep their own policy.

| Header | Value | Why |
| --- | --- | --- |
| `X-Content-Type-Options` | `nosniff` | Responses are read only as their declared `Content-Type`. |
| `Referrer-Policy` | `no-referrer` | Same value the Website already sends. |
| `X-Frame-Options` | `DENY` | No surface is meant to be framed. `frame-ancestors 'none'` says the same in CSP. |
| `Permissions-Policy` | every powerful feature `()`, `clipboard-write=(self)` | #334. The app uses none of them; copying a correction keeps clipboard writes. |
| `Cross-Origin-Opener-Policy` | `same-origin` | #334. No popup, no opener; external links are `noopener noreferrer`. |
| `Cross-Origin-Embedder-Policy` | `require-corp` | #334. The shell loads only its own origin and the service origin by CORS. |
| `Cross-Origin-Resource-Policy` | `same-origin` | #334 (was `same-site`). Blocks no-CORS reads from any other origin. CORS reads (the extension, Account's consent surface, the hosted client) are not affected. The Website sends `same-site` itself, so sibling hosted origins may embed its brand files. |
| `Content-Security-Policy` | `default-src 'none'; frame-ancestors 'none'` | For responses that are not documents (JSON, problems, streams, downloads). |
| `Strict-Transport-Security` | `max-age=31536000` | Only with `SOURCE_TASTER_HSTS=enabled`. No `includeSubDomains` (#264). |

## HSTS configuration

- `SOURCE_TASTER_HSTS` is `enabled` or `disabled`; the default is `disabled`. Any other value stops start-up.
- It is refused together with the DOI preview or the Website preview. Both are loopback-only development surfaces without TLS.
- TLS ends at the Scalingo edge, so the program cannot see HTTPS on the request. The header therefore comes from configuration, not from `X-Forwarded-Proto` (ADR-0015: forwarded headers are not authority).
- The provider postbuild check (`apps/server/ops/platform-check.mjs`) refuses a production configuration without `SOURCE_TASTER_HSTS=enabled`.
- The header from the real hostname is still to be recorded under #116.

## Web-app shell CSP

The policy is derived from what the production build loads. `apps/web/shell-csp.ts` writes it into `dist/index.html` as the first `<head>` element:

```
default-src 'none'; script-src 'self';
style-src 'self' 'sha256-38RhXrc7EdReTKsOm23ZPOCUgniTUUcjky8QOOrQx6o=' 'sha256-gYiS/BvZvRcK27JIXTuwhZ3hs2+VJ1X+2gUlE+farlg=';
font-src 'self'; img-src 'self'; manifest-src 'self';
connect-src 'self' [service origin];
form-action 'self'; base-uri 'none'; object-src 'none'
```

- **`connect-src`:** the verification API is always same-origin. The hosted client adds exactly the origin of `VITE_SOURCE_TASTER_SERVICE_URL`. A hosted build without a valid service URL fails.
- **Header and meta:** the web process reads the meta back (`apps/server/src/http/web-shell.ts`) and sends the same policy as a header, adding `frame-ancestors 'none'`, which a meta element cannot carry. The policy therefore reaches the browser in every mode where the build is served, standalone or hosted. Even a static host that ignores headers serves the meta.
- **Refusal:** the web process refuses to start when the shell has no policy, or when its `script-src` is anything other than `'self'`.
- **Caching:** the shell is served with `Cache-Control: no-cache`. Hashed `/assets/*` are served with `public, max-age=31536000, immutable`, never `no-store`. A missing asset falls through to the normal 404.

### Exception: two React Aria style hashes

React Aria inserts two fixed `<style>` elements at runtime. `style-src` allows exactly their `sha256` hashes, not `'unsafe-inline'`:

- **`usePress`:** `[data-react-aria-pressable] { touch-action: pan-x pan-y pinch-zoom; }`, once per document in every browser. It avoids the double-tap-zoom click delay.
- **`usePreventScroll`:** `* { overscroll-behavior: contain; }`, while a modal is open, on iOS and iPadOS WebKit only. The Chromium e2e does not reach this branch; the hash is there for those users.

The texts live in `reactAriaStyles` in `apps/web/shell-csp.ts`. `apps/web/test/shell-csp.test.ts` asserts that the installed React Aria still inserts them byte for byte, so a React Aria upgrade that changes either text fails the unit test rather than breaking styles in production.

### Zod runs jitless

Zod probes `new Function` to decide whether to compile fast object parsers. Under `script-src 'self'` the probe throws and Zod catches it, but Chromium still reports a violation. `apps/web/src/zod-jitless.ts` sets `z.config({ jitless: true })` as the first import of `main.tsx`, before any contract schema is created, so the probe never runs. Parsing uses Zod's interpreted path, which it would have fallen back to under this policy anyway.

### What the policy does not need

None of these needs an exception in the policy:

- **Scripts:** no inline script, no `eval` and no remote origin.
- **Styles:** React `style={{…}}` props are applied through CSSOM, which CSP does not restrict. No inline `<style>` or `style` attribute is in the built HTML; the only runtime `<style>` elements are React Aria's two above.
- **Fonts:** the fonts are bundled `.ttf` files under `/assets`.
- **Brand files:** favicons and `manifest.webmanifest` come from the same origin, through the Website mount.
- **Downloads:** reports and exports are `blob:` URLs opened through `<a download>`. That is a navigation, which no fetch directive governs.
- **Links:** the cancellation, upgrade and Website links are navigations only.

### Exception: development server

The Vite development server injects an inline React Refresh preamble, so the plugin applies to `vite build` only. `pnpm dev` runs without a CSP. It is a loopback development surface and is never deployed.

## Tests

- `apps/server/test/security-headers.test.ts`:
  - The baseline headers on a JSON success, a validation problem, an `onError` problem, unknown v1 and v2 routes, a Check event stream, a stream problem and all four health routes.
  - No HSTS by default.
  - With HSTS enabled: the header on all of the above, on the shell (CSP header, `no-cache`), on a hashed asset (immutable cache, `nosniff`, typed) and on the mounted Website.
  - The configuration refusals, and the refusal of a shell without a valid policy.
- `apps/server/test/website.test.ts`: the Website keeps its own policy. Health and API 404s carry the API policy. There is no HSTS in the preview.
- `apps/web/test/shell-csp.test.ts`: the standalone and hosted policies, the refusal of a hosted build without a service URL, and the React Aria style texts against the installed package.
- `apps/web/e2e-shell-hosted/csp.spec.ts` (Chromium, `shell.playwright.config.ts`, CI `e2e` job; isolation added by #334, reasons in [the #266 note](266-security-scans.md)):
  - Builds the hosted and the standalone client with the real Vite config and serves each from the verification web process.
  - Checks the header and the meta.
  - Signs in through the Account dialog (hosted) and runs a Check against the real API and worker.
  - Asserts zero `securitypolicyviolation` events and zero CSP, Permissions-Policy or cross-origin policy console messages.
  - Asserts the Permissions-Policy, COOP, COEP and CORP headers and `crossOriginIsolated === true`.
  - As a control, an injected inline script is refused and reported once by the header policy and once by the meta policy, so both are enforced.

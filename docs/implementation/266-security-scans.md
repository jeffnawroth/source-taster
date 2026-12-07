# 266: Semgrep CE, Gitleaks and ZAP Baseline in CI

ADR-0015 requires three scanners next to OSV-Scanner. This note records what runs, what it covers, what it does not, and which findings were on main when the gates landed. It is the evidence the `security` release gate cites (see [the ASVS L1 assessment](252-asvs-l1-assessment.md) and the [release log](255-release-log.md), rows Q07 and T15). It does not mark any gate passed: a gate passes when the reports of the release commit's CI run say so.

## The three reports

Each scanner is a job in `.github/workflows/ci.yml`, runs on every pull request, every push to `main` and on the nightly schedule, and is part of the required `checks` aggregate. Each uploads its report as a CI artifact with a 14-day retention, even when the scan fails.

| Scanner | CI job | Artifact | Report files |
| --- | --- | --- | --- |
| Semgrep CE 1.187.0 | `semgrep` | `semgrep-evidence` | `semgrep.json`, `semgrep-summary.json`, `semgrep-selftest.json` |
| Gitleaks 8.30.1 | `gitleaks` | `gitleaks-evidence` | `gitleaks.json` (redacted), `gitleaks-summary.json`, self-test reports |
| ZAP Baseline 2.17.0 | `zap-baseline` | `zap-baseline-evidence` | `report.html`, `report.json`, `report.md`, `coverage.json`, `triage.md`, `triage.json` |

All three are driven by `scripts/security-scans.ts` (`node scripts/security-scans.ts <semgrep|gitleaks|zap|…>`), which does the version checks, deletes stale reports first, and exits non-zero when a scan is empty, stale, partial or failed. The reports are written to `.tmp/security/`.

## Pins

| Tool | Pin |
| --- | --- |
| Semgrep CE | image `semgrep/semgrep:1.187.0@sha256:0c8dfa7aa1ca8c50233ec9110e8cd88d139dedd603d56507493f74c6f4b3e062` |
| Gitleaks | release tarball `gitleaks_8.30.1_linux_x64.tar.gz`, SHA-256 `551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb`, verified with `sha256sum --check` before use |
| ZAP | image `zaproxy/zap-stable:2.17.0@sha256:c2d63bbb2d907a5c5257914fb20e26e969c92b25f265def7f89f08203f912882` |

The GitHub actions used by the new jobs are pinned to the same commit SHAs as the existing jobs. A test in `apps/server/test/operations/ci-workflow.test.mjs` fails when a pin, the redaction flags, the self-test-before-scan order or the `checks` dependency changes.

## Semgrep CE

- **Ruleset:** `security/semgrep/ts-security.yaml`, written for this repository and vendored. No registry config, no `auto`, telemetry and version checks off. Six rules (dynamic code, HTML sinks, shell execution, Prisma unsafe raw SQL, disabled TLS verification, MD5), each `severity: ERROR` with `confidence: HIGH` and an ASVS and CWE reference. Any finding fails the job. The policy is enforced by the script (`rulePolicyProblems`).
- **Scope:** every git-tracked JavaScript and TypeScript file, run with `--no-git-ignore`. The script refuses a scan that sees fewer than 200 files or misses the anchor files `apps/server/src/web.ts`, `apps/web/src/main.tsx` and `scripts/audit.ts`. Semgrep's default `.semgrepignore` still skips test directories and minified files; the real scan also excludes `security/semgrep` (the seeded fixtures). The one in-rule exclusion is `apps/*/scripts/design-fidelity/**` on the HTML-sink rule, a development harness that renders the repository's own prototype fixtures and never ships.
- **Fail-closed proof:** `security/semgrep/ts-security.ts` and `.tsx` carry a positive and a negative case for every rule (`semgrep --test`), and the self-test step also proves the real scan command exits non-zero on them. It runs before the scan.
- **Exceptions:** an inline `nosemgrep: <rule> -- <reason> (D-266-nn)` comment that must match an entry in `security/dispositions.json`, and the reverse.

## Gitleaks

- **Config:** `.gitleaks.toml` extends the default ruleset and adds two reviewed allowlists, each requiring both a path and an exact value shape.
- **Scopes:** every pull request scans the commit range `base..head`; pushes to `main` and the nightly schedule scan the full history (the checkout is a full clone and a shallow clone is refused). Reports are redacted (`--redact`), so a hit never prints the secret into the CI log or the artifact.
- **Fail-closed proof:** the self-test builds a throwaway git repository, plants a runtime-assembled fake AWS key in an allowlisted path and requires both the range and the full-history scan to fail with rule `aws-access-token` and a redacted report; it also requires an allowlisted hex digest to stay silent. No secret-shaped string is stored in this repository.
- **History result:** the full history has no real secret. The 85 matches of the default rules are 75 SHA-256/SHA-1 checksums in release evidence and qualification files (D-266-03) and 10 Crossref reference keys in a recorded DOI fixture (D-266-04). Both are allowlisted by path and exact shape.

## ZAP Baseline

- **Target:** the existing end-to-end topology (`startTestService`: web and worker processes, an owned Postgres database, the DOI fixtures and preview fixtures), with the built web app (`apps/web/dist`) served by the API process through `SOURCE_TASTER_WEB_DIRECTORY`, as in production. `apps/server/scripts/zap-serve.ts` starts it; no real data, no live provider, no credential.
- **Scan:** `zap-baseline.py` in the pinned image, passive only: it spiders the shell and, through `security/zap/hook.py`, imports `packages/contract-verification/openapi-v2.json` so every documented API operation is requested once without credentials. There is no active scan and no authenticated session.
- **Coverage guard:** the hook records every URL ZAP reached in `coverage.json`. The script fails the scan unless it reached `/`, `/assets/` and at least 15 `/v<n>/` API URLs. The first run reached 51 URLs, 33 of them under `/v<n>/` (imported operations and spidered URLs together).
- **Triage (ADR-0015):** High blocks and cannot be dispositioned. Medium and Low need a current entry in `security/dispositions.json` (owner, deadline, expiry) keyed by ZAP plugin id; an expired entry blocks. Informational alerts are listed in `triage.md` only.
- **Fail-closed proof:** the self-test runs the pinned image against a seeded fixture (`security/zap/selftest-fixture.mjs`: no CSP, a cookie without HttpOnly) that must raise alert 10038, be blocked, and be cleared only by a disposition. It also runs the triage logic on eight pure cases (stale, empty, expired, wrong version, no coverage).
- **Limits, stated honestly:** the baseline is passive, so it finds missing headers, cookie flags and information leaks, not injection or authorization flaws. The web app is a single-page application; the spider sees the shell and its assets, and the API surface comes from the contract import, not from driving the UI.

## Findings on main when the gates landed

| ID | Tool | Finding | Decision | Expires |
| --- | --- | --- | --- | --- |
| D-266-01 | Semgrep | `$executeRawUnsafe` in `exports/snapshot.ts` | False positive: interpolated fragments come from constants, request data is bound | 2027-02-28 |
| D-266-02 | Semgrep | MD5 for S3 `Content-MD5` in `ops/storage.mjs` | Protocol requirement, no security use | 2027-02-28 |
| D-266-03, -04 | Gitleaks | 85 hex checksums and Crossref keys | Real false positives, allowlisted narrowly | 2027-02-28 |
| D-266-05, -06, -07 | ZAP | No CSP (10038), anti-clickjacking (10020), nosniff (10021) | Real gap, fixed by [#265](https://github.com/jeffnawroth/source-taster/issues/265) (PR #331); entries removed, the scan now proves the headers | removed |
| D-266-08, -09 | ZAP | No Permissions-Policy (10063), COOP/COEP/CORP (90004) | Real gap, fixed by [#334](https://github.com/jeffnawroth/source-taster/issues/334); entries removed, the scan now proves the headers (see below) | removed |

Owner for every entry is `jeffnawroth`, deadline 2027-02-14. `node scripts/security-scans.ts dispositions` runs in each of the three jobs and fails once an entry expires.

### Permissions-Policy and cross-origin isolation (#334)

The web process now sends all four headers on every response (`apps/server/src/http/security-headers.ts`), in standalone and hosted mode alike. The ZAP target runs the standalone build, and the browser-visible behaviour is the same in both modes. Each header was checked against the shell, the Account origin flow, the extension and the assets:

| Header | Value | Why it is safe |
| --- | --- | --- |
| `Permissions-Policy` | every powerful feature `()`, `clipboard-write=(self)` | The built app calls no camera, microphone, geolocation, payment, USB, serial, HID, WebAuthn, FedCM, fullscreen or share API (grep of the hosted bundle). Copying a correction writes to the clipboard, which stays allowed for the page's own origin. Only features Chromium recognizes are listed; `web-share` and the retired `browsing-topics` (Topics API) are left out because Chromium reports them as unrecognized. |
| `Cross-Origin-Opener-Policy` | `same-origin` | The shell opens no popup, is opened by none and uses no cross-window `postMessage`. Every external link is `target="_blank"` with `noopener noreferrer`. Sign-in is an in-page dialog that calls the service origin by CORS. The Account, checkout and cancellation flows are top-level navigations, which a new browsing context group does not affect. |
| `Cross-Origin-Embedder-Policy` | `require-corp` | The shell's CSP already limits it to its own origin plus CORS `connect-src` to the service origin. `require-corp` allows CORS fetches, and the page embeds no frame, worker or cross-origin resource. |
| `Cross-Origin-Resource-Policy` | `same-origin`; `same-site` on Website files | CORP refuses only no-CORS loads. The extension, Account's consent surface and the hosted client read the API by CORS, and downloads are `blob:` URLs, so none is affected. The Website sets `same-site` itself (`apps/website/hosting.ts`), so sibling hosted origins may still embed its brand files. |

No header needed a narrowed disposition. Evidence:
- `apps/server/test/security-headers.test.ts` asserts all four on the shell, a hashed asset, JSON successes, problem responses, a stream, health and the mounted Website.
- `apps/web/e2e-shell-hosted/csp.spec.ts` loads the hosted build (signing in against the Account edge at its own origin) and the standalone build in Chromium. It asserts `crossOriginIsolated === true`, the four header values, and that the console shows no CSP, Permissions-Policy or cross-origin policy error.
- A local ZAP Baseline run (Docker Desktop, the same pinned image) reported no 10063 and no 90004 alert, with 51 URLs reached.

The mounted Website inherits COOP, COEP and Permissions-Policy from the same middleware. Its own CSP is `'self'`-only, with no frame and no cross-origin load, so the headers change nothing for it.

A ZAP disposition does not close the underlying ASVS row. V3.2.1 reached `Pass` only once the private service sent the same headers as well (`jeffnawroth/source-taster-service`#35, 2026-12-05).

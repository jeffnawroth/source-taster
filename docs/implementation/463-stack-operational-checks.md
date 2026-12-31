# Synthetic Check and sign-in against the single-host stack (#463)

Part of spec #458. Two operational checks run against the single-host stack from [#462](462-single-host-stack.md) once it has started. Both run in the `single-host-stack` CI job and fail it when they fail:

1. **Synthetic Check.** A Guest submits one Check through the TLS proxy. The worker picks it up and finishes it, and the result is read back from the event stream and from the stored Check. The two must agree.
2. **Sign-in with captured mail.** The sign-in code mail lands in a mail capture. The probe reads the code there, confirms the sign-in, gets an Account access token, and uses it through the proxy on the Account-only History consent API. A Guest token must be refused there, so the `200` can only come from the Account session.

## Pieces

- [`apps/server/test/single-host/operational-checks.mjs`](../../apps/server/test/single-host/operational-checks.mjs) holds the probes: `endpoint`, `guestToken`, `syntheticCheck`, `signIn` and `capturedMail`. They use public HTTP surfaces only and take every address and trust root as arguments. `registerOperationalChecks` adds the two cases to [`stack.test.mjs`](../../apps/server/test/single-host/stack.test.mjs).
- [`apps/server/test/single-host/checks.compose.yaml`](../../apps/server/test/single-host/checks.compose.yaml) is the CI-only Compose override. It is never deployed, and the stack digest does not cover it. It adds:
  - `service`, a stand-in for the private service at the configured service origin `https://service.example.invalid`. It runs [`service-stand-in.mjs`](../../apps/server/test/single-host/service-stand-in.mjs) from the app image and signs its own TLS certificate.
  - `mail`, the capture: Mailpit v1.34.0, pinned by digest. Its read API is published on `127.0.0.1:8025` only.
- `stack.test.mjs` loads the override in every run, so no environment variable selects it. The client-address checks of #473 need the stand-in as well. [`apps/server/test/operations/single-host-checks.test.mjs`](../../apps/server/test/operations/single-host-checks.test.mjs) checks the following without Docker:
  - production `compose.yaml` has neither a mail capture nor a stand-in;
  - the capture is pinned by digest;
  - the override adds only certificate trust to web and worker, and only moves the proxy's ports to `127.0.0.1`;
  - both new ports are loopback-only;
  - the stack test always loads the override and skips none of its cases;
  - the stand-in's origin limit leaves room for the test host's own requests.

## The synthetic Reference and its expected Verdict

The Reference is an invented court decision with a date in 2099. Court decisions are outside the coverage of every Data source, so the Check asks none of them (ADR-0008, coverage first). The Verdict is `not-verifiable` with the reason `outside-coverage`, and the evidence is empty. The test checks all three. A webpage no longer works here: since #535 every other Reference is searched by its text, which calls Crossref. The result does not depend on which Data sources or URL checks a host enables. The check stays deterministic in CI and costs nothing on a live host. It still covers the whole path:

- proxy, web, abuse entrance, Guest authority and Quota reservation;
- queue, worker and the work authority;
- the event stream through the proxy and the stored result.

## What the stand-in proves, and what it does not

Sign-in and mail delivery live in the private service, which public CI cannot run. The stand-in follows the pattern of `apps/server/test/support/abuse-service.ts` and fakes only that HTTP edge:

- it mints access tokens with the contract claims;
- it answers the internal authority and Quota calls with an always-allowing decision;
- it names no active configuration until a test places one in `/run/stand-in/active-configuration.json` (the qualified stack of #515, see [462-single-host-stack.md](462-single-host-stack.md#ci));
- it allows every abuse entrance, and its abuse policy has roomy budgets except the origin budget that web counts itself: `STAND_IN_ORIGIN_LIMIT` (20) entrances per client address and day. The #473 case exhausts that limit from fresh client containers. The test host sends its own nine `/v1` requests (three for the synthetic Check, two for the consent probes, four for the qualified stack of #515) from one other address, below the limit. So these cases pass in any order; only the qualified stack must come last, because it leaves the preview profile. Raise the limit if a probe adds host-side `/v1` requests;
- it implements the public sign-in API from `packages/contract-service`, and sends the six-digit code over plain SMTP to the capture.

So in CI the sign-in check proves three things:

- the capture plumbing works;
- the probe speaks the public sign-in contract;
- verification accepts the resulting Account session through the proxy.

It does **not** prove that the real service composes and sends its mail. That is covered when jeffnawroth/source-taster-service#103 replaces the stand-in with the real service and reuses `signIn` and the `mail` service unchanged.

The issue text says "following the captured link". The sign-in contract sends a six-digit code, not a link (`SignInConfirmRequest`), so the probe reads the code from the captured mail and confirms with it.

## The one change to production services

For web and worker the override adds three things:

- `NODE_EXTRA_CA_CERTS` pointing at the stand-in's certificate;
- the read-only volume that holds that certificate;
- a dependency on the healthy stand-in.

The added trust covers only a certificate for `service.example.invalid`, which exists only inside this override. The proxy publishes ports 80 and 443 on `127.0.0.1` only, because some GitHub runners keep their own proxy on `127.0.0.2:443`. Images, commands, networks and every other setting stay as in `compose.yaml`.

## Running it

Build the two images as described in [462-single-host-stack.md](462-single-host-stack.md), then run:

```sh
SOURCE_TASTER_APP_IMAGE=sha256:… SOURCE_TASTER_DOCUMENT_IMAGE=sha256:… \
node --test apps/server/test/single-host/stack.test.mjs
```

The test adds the override itself; the static test guards that. Ports 80, 443, 8443 and 8025 must be free. To run next to another stack, set `COMPOSE_PROJECT_NAME`, but do not run two stacks at the same time, because ports 80 and 443 are shared.

## Reuse

- **Deploy smoke (#465) and external monitoring (#468)**: run `syntheticCheck` and `signIn` against the real host. Pass the public site in place of `127.0.0.1:443` and the system trust store in place of the local CA. Before a real sign-in probe can run there, it needs a capture mailbox it can read, so it cannot use Mailpit.
- **Real service (jeffnawroth/source-taster-service#103)**: replace the `service` stand-in with the real service, point its SMTP relay at `mail:1025`, and keep the probes.

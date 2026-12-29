# #462 single-host stack

The public preview (#458) runs on one EU host as a Docker Compose stack under [`deploy/single-host/`](../../deploy/single-host/). This page explains how to build and start it, what the stack digest covers, and which risks remain. The deploy workflow (#465), the backup checks (#464) and the synthetic Check (#463) build on it.

## What runs

| Service      | Image                                             | Networks                             | Role                                                                                                                             |
| ------------ | ------------------------------------------------- | ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| `proxy`      | `caddy:2.11.9-alpine@sha256:…`                    | `public`                             | Terminates TLS on 80/443 and forwards to web over the PROXY v2 socket (see below). It sets no response headers; HSTS comes from web (`SOURCE_TASTER_HSTS=enabled`). |
| `web`        | app image                                         | `backend`, `egress`, `docker-api`    | API, web app and readiness. Runs the extraction supervisor.                                                                      |
| `worker`     | app image                                         | `backend`, `egress`                  | Background jobs and the worker pulse that readiness reads. Run exactly one: the search settings are per process and were chosen for one ([#117](117-load-harness.md#launch-search-settings-22-december-2026)).                                                                       |
| `backup`     | app image                                         | `backend`, `egress`                  | `apps/server/ops/scheduler.mjs`: encrypted export every six hours (UTC 00/06/12/18); configured through the program settings (#464). |
| `migrate`    | app image                                         | `backend`                            | One-shot `apps/server/scripts/db-setup.ts`: role, database, schemas and Prisma migrations. Web, worker and backup start after it succeeds. |
| `postgres`   | `postgres:18.7-bookworm@sha256:…`                 | `backend`                            | PostgreSQL 18 with its data in the `pgdata` volume.                                                                              |
| `docker-api` | `tecnativa/docker-socket-proxy:v0.5.0@sha256:…`   | `docker-api`                         | The only holder of the host Docker socket (read-only mount). Forwards container create/start/attach/remove only.                 |

`backend` and `docker-api` are internal networks without a route out. Only the proxy publishes ports. Web, worker, backup, migrate and docker-api run with a read-only root filesystem, all capabilities dropped and `no-new-privileges`; the proxy keeps only `NET_BIND_SERVICE`.

Both own images are named by image ID (`sha256:<64 hex>`), never by tag:

- the **app image** ([`deploy/single-host/app.Dockerfile`](../../deploy/single-host/app.Dockerfile)): the committed tree (`git archive HEAD`) plus the build outputs, Node 24.14.0, the pinned Docker CLI and `pg_dump` 18. [`apps/server/scripts/app-image.ts`](../../apps/server/scripts/app-image.ts) builds it from a clean commit only, labels it with the commit and writes `build-identity.json` (commit and verdict digest) into it, because the image has no git;
- the **extractor image** ([`apps/server/extractor.Dockerfile`](../../apps/server/extractor.Dockerfile)), unchanged from #89.

### Preview profile

Web and worker take their launch settings from the reviewed program environment. Leave `SOURCE_TASTER_LAUNCH_PROFILE` unset for a public release, which requires an activated, passed Measured configuration and its qualification record (`SOURCE_TASTER_QUALIFICATION_FILE` and `SOURCE_TASTER_QUALIFICATION_SHA256`, which the SSH release sets, [#515](https://github.com/jeffnawroth/source-taster/issues/515)). Compose mounts the record read-only into web and worker; it sets the routes and search settings, so leave those out of the program settings or state the same values. The program settings still carry the real Open Library and User-Agent contacts and, when the record enables Google Books, `SOURCE_TASTER_GOOGLEBOOKS_API_KEY` from the secret store; without them the program refuses to start. Every released commit is a new Measured configuration, so new Checks answer 503 after a deployment until the Operator activates it. For a non-public run on the real host, set `SOURCE_TASTER_LAUNCH_PROFILE=public-preview` and both `SOURCE_TASTER_DOI_PREVIEW` and `SOURCE_TASTER_BIBLIOGRAPHIC_PREVIEW` to `uncalibrated`. The [preview deployment example](../../deploy/single-host-preview.example.json) shows these settings. Enabled routes require rights records in both modes ([ADR-0030](../adr/0030-public-preview-launch.md)).

### Client address behind the proxy (#473)

The abuse limiter takes the origin abuse budget from the socket peer only; no `Forwarded` or `X-Forwarded-For` header ever selects it. Behind a TCP proxy every peer would be the proxy, so all Guests would share one budget. The stack therefore keeps the proxy's TCP view of the client:

- The proxy reaches web only over the Unix socket `/run/source-taster/edge/web.sock` in the `edge-socket` volume. Only `proxy` (read-only) and `web` mount it; the proxy shares no network with web.
- Caddy opens each upstream connection with a PROXY protocol v2 header carrying the address of the client connection it accepted (`transport http { proxy_protocol v2 }`). It trusts no forwarding header (no `trusted_proxies`), so a client cannot choose that address. Caddy pools upstream connections per client connection.
- Web listens on that socket because `SOURCE_TASTER_PROXY_SOCKET` names it ([`apps/server/src/http/proxy-peer.ts`](../../apps/server/src/http/proxy-peer.ts)). Every connection must open with a v2 PROXY header for TCP over IPv4 or IPv6, and its source address becomes the socket peer. A connection without one, with a v1, LOCAL, UDP or Unix header, or without a complete header within five seconds is closed without a response. An IPv4-mapped IPv6 source counts as IPv4.
- With the setting, web's TCP port listens on `127.0.0.1` only, for the container's own health check. Without it, web behaves as before (Scalingo and local runs).

### Document extraction

The supervisor in web keeps its per-task flags from #89 (no network, read-only rootfs, all capabilities dropped, `no-new-privileges`, user 65534, memory, CPU, PID and file limits). In the stack it also passes `--security-opt=seccomp=<profile>` from `SOURCE_TASTER_DOCUMENT_SECCOMP` (an absolute path). The profile, [`deploy/single-host/extractor-seccomp.json`](../../deploy/single-host/extractor-seccomp.json), is the verbatim Docker default profile from `github.com/moby/profiles/seccomp` v0.2.3 as vendored by Docker Engine 29.8.2 (SHA-256 `536529b665dd0972c37bfb569f5d4ac8a53592e7b00752bc39ff063ca9864c74`). Pinning it keeps the syscall allow-list fixed when the host's Docker is upgraded. The Docker CLI reads the file client-side, so the daemon never needs host access to it.

Web drives Docker through the CLI with a Docker context (`/home/node/.docker`) that points at `tcp://docker-api:2375`. It never sees the host socket.

## Start the stack

Requirements: a Linux host with Docker Engine and the Compose plugin, ports 80 and 443 free, and a DNS name pointing at the host. Publish only an A record. Do not publish an AAAA record while IPv6 reaches the proxy through Docker's userland proxy, because then all IPv6 clients share one origin abuse budget (see Residual risks).

1. On a clean checkout of the released commit, build and print both image IDs:

   ```sh
   pnpm install --frozen-lockfile
   pnpm --filter @source-taster/server generate
   pnpm --filter "@source-taster/server..." --filter "@source-taster/web..." --filter "!@source-taster/website" build
   node apps/server/scripts/extractor-image.ts   # sha256:… (extractor)
   node apps/server/scripts/app-image.ts         # sha256:… (app)
   ```

2. Write the host settings, outside the repository, mode 0600, from [`deploy/single-host/stack.example.env`](../../deploy/single-host/stack.example.env): both image IDs, `SOURCE_TASTER_SITE`, `SOURCE_TASTER_TLS` (the ACME account email in production, `internal` for a trial with Caddy's local CA), two hex database passwords, and the paths of the hosted authority file (`SOURCE_TASTER_AUTH_CONFIG`, #96) and the origin key file (`SOURCE_TASTER_ABUSE_ORIGIN_CONFIG`, #100). Both files are mounted as Compose secrets.
3. Optional program settings for web, worker and backup go into the file named by `SOURCE_TASTER_PROGRAM_ENV` (default `deploy/single-host/program.env`, ignored by Git). The [SSH release workflow](116-deployment-backup-status.md#single-host-ssh-release) writes a release-specific copy from the signed deployment configuration. Set `SOURCE_TASTER_BACKUP_DIR` to the separate [backup settings directory](116-deployment-backup-status.md#single-host-preview) and disable provider disk backups and snapshots.
4. Start and wait for health:

   ```sh
   docker compose --env-file /etc/source-taster/stack.env -f deploy/single-host/compose.yaml up --detach --wait
   curl --fail https://preview.example.org/health/ready   # {"status":"ready"}
   ```

5. Stop with `docker compose --env-file … -f deploy/single-host/compose.yaml down`. Add `--volumes` only to discard the database and the certificates.

These steps are for a trial by hand. On a release host, the SSH release sets both images, the program settings and the qualification record per release, and [`activate-release.sh compose`](116-deployment-backup-status.md#work-on-the-host) runs Compose with them. Steps 4 and 5 are also only for a stack without the service overlay. Once `/srv/source-taster/combined` exists, starting this Compose file alone recreates the proxy without the service. Use the [combined service release](116-deployment-backup-status.md#combined-service-release) instead.

For a local trial use `SOURCE_TASTER_SITE=localhost` and `SOURCE_TASTER_TLS=internal`, then trust Caddy's root for the request instead of disabling verification:

```sh
docker compose --project-name source-taster cp proxy:/data/caddy/pki/authorities/local/root.crt .tmp/caddy-root.crt
curl --fail --cacert .tmp/caddy-root.crt https://localhost/health/ready
```

## Stack digest

The stack digest is the identity a release packet pins (`stackDigest`, #461) and the host recomputes before it switches (#465). [`deploy/single-host/stack-digest.mjs`](../../deploy/single-host/stack-digest.mjs) prints it:

```sh
node deploy/single-host/stack-digest.mjs --app sha256:<app image> --extractor sha256:<extractor image>
# or with SOURCE_TASTER_APP_IMAGE and SOURCE_TASTER_DOCUMENT_IMAGE set
```

For a release, pass the **image identity** of both images instead of the ID that Docker prints:

```sh
bash deploy/single-host/image-identity.sh <local image ID>
```

The identity is the digest of the image configuration, read from `docker save`. The configuration names every layer by digest, so the identity covers the whole image. A local image ID depends on the image store. The classic store uses the configuration digest, so there the ID and the identity are equal. The containerd store, the default of new Docker 29 installations, uses the manifest digest, so the same image gets another ID after `docker load`. A release is built on a runner and started on a host that may use different stores. That is why the approval binds the identity, and why the host looks up its own local ID by identity after loading.

It is `sha256:` followed by the lowercase hex SHA-256 of this manifest, every line terminated by one LF and nothing else:

```text
source-taster-stack/1
file Caddyfile <sha256 hex of deploy/single-host/Caddyfile>
file compose.yaml <sha256 hex of deploy/single-host/compose.yaml>
file extractor-seccomp.json <sha256 hex of deploy/single-host/extractor-seccomp.json>
image app sha256:<64 hex>
image extractor sha256:<64 hex>
```

The app image is not reproducible across builds (package downloads and file times change it), so a host must not rebuild the images. Build them once from the released commit and move them to the host with `docker save` and `docker load`, which keep the image identity. Save each image into its own archive: the classic store lists only the last of several images without a name in the `index.json` of the archive, and the containerd store loads only what that file lists. The host then recomputes the same digest.

So it covers the exact bytes of the three stack files and the two images. Third-party images are covered through their digests inside `compose.yaml`. It does not cover the host settings, the secrets or the program settings; those are configuration, bound by the signed deployment configuration (`configSha256`). The script refuses (exit 64) an image reference that is not a `sha256:` digest, and (exit 65) a `compose.yaml` with a `build:` key or an `image:` that is neither digest-pinned nor one of the two own images. A host without Node can recompute the digest with coreutils:

```sh
cd deploy/single-host && {
  echo source-taster-stack/1
  for f in Caddyfile compose.yaml extractor-seccomp.json; do
    echo "file $f $(sha256sum "$f" | cut -d' ' -f1)"
  done
  echo "image app $APP_IMAGE"
  echo "image extractor $EXTRACTOR_IMAGE"
} | sha256sum | sed 's/^\([0-9a-f]*\).*/sha256:\1/'
```

`apps/server/test/operations/stack-digest.test.mjs` checks that the script and this recipe agree.

### Combined stack digest

A release that adds the service overlay pins a second digest on top of the stack digest, which itself stays unchanged. `--service-dir` names the directory with the overlay's `Caddyfile` and `compose.yaml`:

```sh
node deploy/single-host/stack-digest.mjs --stack sha256:<stack digest> --service sha256:<service image> --service-dir <overlay directory>
```

The manifest has the same form:

```text
source-taster-service-stack/1
stack sha256:<64 hex>
file Caddyfile <sha256 hex of the overlay Caddyfile>
file compose.yaml <sha256 hex of the overlay compose.yaml>
image service sha256:<64 hex>
```

The overlay may use `${SOURCE_TASTER_SERVICE_IMAGE:?}` and images pinned by digest; the script refuses anything else with the exit codes above. The [combined service release](116-deployment-backup-status.md#combined-service-release) describes how the host uses it.

## CI

The job sets `SOURCE_TASTER_STACK_BACKUP=1` for the backup drill. This loads [`compose.backup-ci.yaml`](../../deploy/single-host/compose.backup-ci.yaml), whose digest-pinned MinIO fixture has a versioned Object Lock bucket. The drill runs the stack scheduler once, restores the locked export into a fresh fenced database and checks a retained row and empty transient-key storage. The production Compose file is the stack digest input and the CI override lives outside that digest.

The `single-host-stack` job in `.github/workflows/ci.yml` builds both images from the commit, prints the stack digest, and runs [`apps/server/test/single-host/stack.test.mjs`](../../apps/server/test/single-host/stack.test.mjs). That test starts the stack with synthetic hosted authority and origin keys, then checks through the proxy with Caddy's local CA (never with verification switched off): readiness returns `200 {"status":"ready"}` with web's HSTS header; web extracts a PDF through the Docker API proxy under the pinned seccomp profile; web has no Docker socket and cannot list images or networks; the preview refuses a Deferred route. It also checks the client address through the proxy (#473): the CI-only service stand-in from [#463](463-stack-operational-checks.md) serves an abuse policy that lets web count a fixed number of entrances per origin and day (`STAND_IN_ORIGIN_LIMIT` in `checks.compose.yaml`), and web refuses the next one. Two client containers on the `public` network get separate budgets, `Forwarded`, `X-Forwarded-For` and `X-Real-IP` naming another client change nothing, another container cannot reach web's TCP port or socket, and the socket refuses a request without a PROXY header. The last case ([`qualified-stack.mjs`](../../apps/server/test/single-host/qualified-stack.mjs), #515) restarts web and worker without the preview profile, with a qualification record and the planned launch settings: a new Check answers `503` until the stand-in names the record's configuration as active, and then one Check completes and its result carries that configuration's ID. The record is synthetic, not a passed measurement. It is built on the host, as the deploy guard builds a real one, so a Node or ICU difference between host and image, which changes the rules version, fails here. The case calls no Data source. The job removes the stack, its volumes and its networks even when a step fails, and is part of the aggregate `checks` gate. The static shape (digest pins, published ports, internal networks, socket access, preview settings, HSTS, seccomp wiring) is checked by `apps/server/test/operations/single-host-stack.test.mjs` in the verify job.

To extend the check, add test cases to `stack.test.mjs`, or add services that exist only in CI through a Compose override file named in `SOURCE_TASTER_STACK_OVERRIDES` (colon-separated paths). The test always loads `apps/server/test/single-host/checks.compose.yaml` (service stand-in and mail capture, #463), because web's abuse entrance calls the service on every `/v1` request. Overrides add services and never change images, commands, ports or networks of the services above, so the digest still describes what runs in production. The one exception is the #463 override, which makes web and worker trust its service stand-in's certificate and publishes the proxy on `127.0.0.1` only; see [463-stack-operational-checks.md](463-stack-operational-checks.md).

## Residual risks

- **Docker API proxy.** `docker-api` filters by path and method only. With container create allowed, a compromised web process can create a container with any options (privileged, host mounts) and so become root on the host. The supervisor's per-task flags protect only while web itself is honest. The same access exposes other containers' settings, including the database passwords in their environment. Narrowing the API to the exact extraction task shape is tracked in #474.
- **Peer identity behind the proxy.** Solved by #473 (see above) for clients the proxy sees with their own address. That holds for IPv4 through Docker's published ports (the source address is kept by NAT). It does not hold for traffic that Docker's userland proxy forwards: requests to `127.0.0.1` on the host, and IPv6 clients when the `public` network has no IPv6, arrive from the bridge gateway and share one budget. So the preview publishes no AAAA record until IPv6 reaches the proxy natively (tracked in #476). The CI check uses client containers on the `public` network for this reason.
- **Certificates.** Production issuance needs outbound access from the proxy to the ACME CA and inbound port 80 or 443; the `public` network provides both. Certificates and the ACME account live in the `caddy-data` volume.

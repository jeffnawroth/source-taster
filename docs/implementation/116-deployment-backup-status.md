# #116 deployment, encrypted exports, restore and status preparation

This is CODE / WORKFLOWS / LOCAL TESTS / HUMAN HANDOFF preparation. It is not an active deployment, a provisioned account, a successful cloud restore, or Q01–Q11 acceptance. #116 remains human-driven. No real mail, alert, status announcement, DNS, secret, paid resource or scheduler was changed. The five-hour retry job is untouched. Do not close #116 from this receipt.

## Program and workflow boundaries

`Procfile` declares independent `web`, `worker`, and optional `backup` processes. The public and service repositories have separate manual `deploy-scalingo.yml` workflows, protected environments `scalingo-paris-verification` and `scalingo-paris-service`, independent artifacts, DB roles and credentials. No private implementation or data is included in the public artifact; the service imports only published dual-licensed transports. Existing CI, security, dependency, source, license, Selected, load and release gates remain. Under the normal profile, no approval packet can make uncalibrated code releasable; the ADR-0030 `public-preview` profile permits uncalibrated runs for a non-public audience (see [Publication shapes by profile](#publication-shapes-by-profile)). Current release exits 78; the known minimatch/Selected blocker remains a blocker, including Better Auth 1.7.14's reviewed graph.

The workflow accepts an exact source SHA and configuration SHA256, requires the latest exact-commit CI run to have succeeded within 24 hours, and consumes a short-lived Ed25519-signed Operator/deputy packet from a protected environment. The packet binds `commit`, `configSha256`, `hostingTarget`, `issuedAt`, `expiresAt`, and per-gate `status`/`evidenceSha256`. Every required gate must have real reviewed evidence. Do not construct a passing packet from local fixtures. Normal-profile gates: ci, security, licenses, source-publication, quality, calibration, load-replay, live-load, sources, providers, isolation, browser, legal-tax, selected-dependencies, hosting, recovery, active-configuration. The public preview requires all of them except quality, calibration and active-configuration. After a real successful normal-profile preflight, the public guard emits the content-free publication (exact commit/configuration/registry/evidence identities, recomputed release exit, reviewed gate hashes, activation evidence, issue/expiry times); the preview publication has the same fields with every Measured identity `null`. The manual workflow retains that exact JSON for one day only after deployment succeeds. The Operator/deputy signs those exact bytes offline with Ed25519 and supplies `VERIFICATION_RELEASE_JSON`/`VERIFICATION_RELEASE_SIGNATURE` to the private protected environment; never manufacture an equivalent-looking passing JSON. Under the normal profile, private additionally requires en16931 and this signed public release publication bound to the exact verification commit, Measured configuration, successful recomputed release, approval/artifact identities, and #114 activation evidence. For the public preview, the private requirements are defined in [service #88](https://github.com/jeffnawroth/source-taster-service/issues/88). The private pipeline never imports the public release implementation.

Under the normal profile, public `deployment.mjs` recomputes the ordinary release command and resolves the exact #114 configuration/evidence pair with `measuredConfigurations()`. It also binds the immutable registry bytes and reviewed quality-file digest to the signed deployment configuration. The public guard requires `MEASURED_CONFIGURATIONS_JSON` for the normal profile. Set `QUALITY_EXTRACTION` when the reviewed configuration uses an AI extraction adapter. The only path without a registry is the explicit `public-preview` profile, which reads no registry and resolves no Measured configuration. The #114 deployment-owned registry, exact configuration/adapter/code binding, frozen measurement, real scoped load, calibration, EU-only zero-retention provider, #138/#140/#136 rights and content-addressed recorded artifact replay must remain satisfied. `SOURCE_TASTER_MEASURED_CONFIGURATIONS` is an immutable deployment-owned registry, not editable Operator JSON. Approval files live in the exact configuration root documented by #114; missing/expired/withdrawn/mismatched evidence refuses. New Checks snapshot the active configuration; earlier results stay immutable. Neither a restored approval nor an old active pointer grants permission.

### Hosting target

The deployment configuration and the signed packet each name a hosting target with `hostingTarget` (#460, spec #458). There are two targets: `"scalingo"`, the managed platform and upgrade path, and `"single-host"`, one EU virtual server for the free preview (#461).

- A missing `hostingTarget` is treated as `"scalingo"`, in the configuration and in the packet. Configurations and packets signed before #460 therefore keep working unchanged. New configurations name the target explicitly, as both `deploy/scalingo*.example.json` do.
- Any other value is refused, including `null`, `""`, a different spelling, and a target the guard does not know yet.
- The configuration and the packet must name the same target; a packet signed for one target never deploys to another. The configuration's target is also bound by `configSha256`.
- Each target owns only its platform checks and its publication fields. For Scalingo these are region `osc-fr1`, the app UUID and runtime `node24-pg18`, published as `region` and `appId`; the publication shapes below are unchanged. Every other check is shared by all targets and both profiles: the packet signature, commit, configuration SHA and time window, program, mode, OS-enforced extraction and image, provider register digest, the launch profile and `audience` of the preview, the route rights records of both profiles ([ADR-0030](../adr/0030-public-preview-launch.md), #480), the Measured bindings of the normal profile, and the gate lists.
- `deploy-scalingo.yml` deploys only the Scalingo target. It refuses configuration bytes that name any other target before it loads further inputs.

#### Single-host target

`deploy/single-host-preview.example.json` shows a single-host preview configuration. It names `"hostingTarget": "single-host"` and has no `region`, `appId` or `runtime`; the guard refuses a single-host configuration that carries any of them, so a relabelled Scalingo configuration never passes. In their place:

- `sshHostKeyFingerprint`: the pinned fingerprint of the host's Ed25519 SSH host key, in OpenSSH form `SHA256:<43 base64 characters, no padding>`, as printed by `ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub`. MD5 forms, padding, other lengths and non-strings are refused.
- `location`: a Hetzner EU location code from the allow-list `fsn1` (Falkenstein), `nbg1` (Nuremberg) or `hel1` (Helsinki). Datacenter codes such as `fsn1-dc14`, other spellings and every non-EU location are refused.
- `stackDigest`: the digest of the deployed container stack, `sha256:<64 lowercase hex>`. #462 defines which bytes it hashes and ships the script that prints it.

The guard cannot reach the host. It checks the format of these three fields and binds their values through `configSha256` and the signed packet, so a different host key or stack than the signed one is refused. The single-host deploy workflow (#465) enforces the pinned key at SSH connect and recomputes the stack digest on the host before switching.

A single-host packet must name `"hostingTarget": "single-host"`. A packet without the key counts as Scalingo and is refused for a single-host configuration.

In both publication shapes below, a single-host publication replaces `region` and `appId` with these fields, in this order:

```json
{
  "hostingTarget": "single-host",
  "location": "fsn1",
  "sshHostKeyFingerprint": "SHA256:<43 base64>",
  "stackDigest": "sha256:<64-hex>"
}
```

The Scalingo publication stays unchanged and carries no `hostingTarget`.

Every guard refusal exits with code 78, prints nothing on stdout and prints one line on stderr: `{"code":"deployment-refused","reason":"<reason>"}`. The `code` stays the same for every refusal. The `reason` names the first failing check, in this order:

1. `unreadable`: the deployment configuration file is missing or is not JSON.
2. `hosting-target`: the configuration names an unknown or malformed `hostingTarget`.
3. `configuration`: a shared configuration check fails. These cover commit, `HEAD`, `OPS_COMMIT`, `OPS_CONFIG_SHA256`, program, mode, provider register and a non-boolean `paidPlansActive`.
4. `isolation`: extraction is not OS-enforced or the extraction image is not a digest.
5. The target's own checks. On Scalingo, a wrong region, app ID or runtime gives `target-configuration`. On single-host, Scalingo fields come first and give `target-configuration`, so a relabelled Scalingo configuration reports that. Then come `host-key-fingerprint`, `location` and `stack-digest`.
6. Profile checks on the configuration. In the public preview, `launch-profile` comes first: Measured fields in the configuration, or a web or worker process without the preview launch profile or with Measured environment. A preview configuration without `"audience": "non-public"` also gives `launch-profile`. Then, per process, comes `googlebooks-paid-plans` (Google Books enabled while the configuration or process does not set paid Plans explicitly inactive) and `route-without-rights` (a source or AI route enabled without a complete record in `apps/server/ops/route-rights.mjs`). On the normal path, a missing or malformed Measured configuration field, or an `audience` other than `"public"`, gives `configuration`; then, for the web and the worker process, the same two route checks follow, and `openlibrary-contact-unconfirmed` (Open Library enabled without the Operator's real contact) and `user-agent-contact-unconfirmed` (no real User-Agent contact, which every public release needs because Crossref is always queried). A configuration without `processes` therefore refuses.
7. The signed packet. A missing packet, signature or public key file, a packet that is not JSON or a key that cannot verify gives `unreadable`. A bad signature gives `packet`. A packet that names the other hosting target gives `hosting-target`. A commit, `configSha256` or time window that does not match gives `packet`.
8. `gates`: a required gate is missing, not passed or without evidence, or a public-preview packet carries a waived Measured gate. Then `legal-approval`: the legal and tax approval kind does not fit the paid-Plan state.
9. Then come the existing later checks: `preview-environment`, `measured-configuration`, `release-not-qualified`, `registry-binding`, `configuration-binding`, `runtime-settings` (web or worker states a setting that contradicts the Measured configuration, or a preview or evidence setting), `selected-configuration-not-qualified` and `qualification-record` (the record cannot be built or written, or its file already exists).

A passing run prints the publication below. On the normal path it also writes the qualification record to the file named by `OPS_QUALIFICATION_RECORD` and its SHA-256 to `<file>.sha256`, and names that digest as `qualificationSha256` in the publication. The signed configuration cannot name it, because the record is created after signing; it binds the commit, the Measured configuration, the configuration digest and the evidence digest that the record is built from. Without that variable the guard refuses with `measured-configuration`. The host needs both ([#515](https://github.com/jeffnawroth/source-taster/issues/515)). The [SSH release](#prepare-approve-and-release) sends the record with the verification release and sets both ([#488](https://github.com/jeffnawroth/source-taster/issues/488)). The Scalingo workflow does not deliver them. The regression tests change one input of a passing packet per case and assert the exact reason.

### Legal and tax gate

The top-level deployment configuration field `paidPlansActive` mirrors the website publication setting. An omitted field or `false` means the free preview. Set it to `true` when paid Plans are active. The guard refuses non-boolean values, and the signed packet's `configSha256` binds the setting. The release and deploy preflights both read this field. Google Books and the Internet Archive require it to be explicitly `false` and require `SOURCE_TASTER_PAID_PLANS_ACTIVE=false` in each reviewed process environment that enables them.

The signed packet's `gates["legal-tax"].approvalKind` records the approval alongside the required `status: "passed"` and `evidenceSha256`. During the free preview, the guard accepts `operator-approved` (Operator approval cross-checked against a named generator) or `lawyer-reviewed`. When paid Plans are active, it requires `lawyer-reviewed`. A missing or unrecognized kind is refused. Both deployment profiles and all hosting targets use this rule. The publication carries the signed gate entry, including its approval kind.

### Publication shapes by profile

The signed deployment configuration selects the profile with its `profile` field. Only the exact string `"public-preview"` selects the public preview ([ADR-0030](../adr/0030-public-preview-launch.md), #421). Since #480 the preview is a non-public pre-launch mode: its configuration must declare `"audience": "non-public"`. A public deploy uses the normal profile and may declare `"audience": "public"`; `deploy/single-host.example.json` shows that launch shape. A missing, misspelled or other value follows the normal path unchanged.

**Normal** (`deploy/scalingo.example.json`). Every check above applies. The publication is:

```json
{
  "version": 1,
  "program": "verification",
  "profile": "normal",
  "commit": "<40-hex>",
  "configSha256": "<64-hex>",
  "region": "osc-fr1",
  "appId": "<uuid>",
  "configuration": "sha256:<Measured configuration>",
  "measuredConfiguration": "sha256:<Measured configuration>",
  "registrySha256": "<64-hex>",
  "releaseCheckExitCode": 0,
  "issuedAt": "<ISO time>",
  "expiresAt": "<ISO time>",
  "gates": { "<every gate in the signed packet>": { "status": "passed", "evidenceSha256": "<64-hex>" } },
  "activationEvidenceSha256": "<active-configuration evidence>",
  "configurationDigest": "sha256:<64-hex>",
  "evidenceDigest": "sha256:<64-hex>",
  "qualificationSha256": "<64-hex>",
  "audience": "public",
  "complete": true
}
```

**Public preview** (`deploy/scalingo-preview.example.json`). The guard never resolves, creates or activates a Measured configuration and imports no quality module. It keeps the commit, configuration SHA, program, mode, extraction and provider-register checks, the checks of its [hosting target](#hosting-target) (region, app and runtime for Scalingo), and the packet signature, commit, configuration SHA, hosting target and time checks. It additionally refuses when:

- the configuration names `measuredConfiguration`, `configurationDigest`, `measuredConfigurationEvidence` or `registrySha256`, even as `null`;
- `processes.web.environment` or `processes.worker.environment` lacks `SOURCE_TASTER_LAUNCH_PROFILE=public-preview`, sets `SOURCE_TASTER_MEASURED_CONFIGURATIONS` or `SOURCE_TASTER_QUALITY_EXTRACTION`, or enables a route without a complete rights record (`SOURCE_TASTER_<ROUTE>_ENABLED=true` for a source, or any `SOURCE_TASTER_AI_EXTRACTION`; today Semantic Scholar and AI extraction), or enables Google Books or the Internet Archive unless paid Plans are explicitly inactive. This block is the reviewed runtime configuration of both verification processes; the Operator sets the same values on the Scalingo app, where the preview launch profile (#409, implemented in #414) refuses them at startup. The deploy workflow sets no app environment;
- the signed packet lacks real reviewed evidence for any remaining gate: ci, security, licenses, source-publication, load-replay, live-load, sources, providers, isolation, browser, legal-tax, selected-dependencies, hosting, recovery;
- the signed packet carries a `quality`, `calibration` or `active-configuration` gate, which means it was signed for the wrong profile;
- the preflight environment lacks `SOURCE_TASTER_LOAD_REPORT` or sets `SOURCE_TASTER_MEASURED_CONFIGURATIONS` or `SOURCE_TASTER_QUALITY_EXTRACTION`;
- the recomputed `release-check --profile public-preview` exits non-zero.

The publication is:

```json
{
  "version": 1,
  "program": "verification",
  "profile": "public-preview",
  "commit": "<40-hex>",
  "configSha256": "<64-hex>",
  "region": "osc-fr1",
  "appId": "<uuid>",
  "configuration": null,
  "measuredConfiguration": null,
  "registrySha256": null,
  "releaseCheckExitCode": 0,
  "issuedAt": "<ISO time>",
  "expiresAt": "<ISO time>",
  "gates": { "<exactly the fourteen remaining gates>": { "status": "passed", "evidenceSha256": "<64-hex>" } },
  "activationEvidenceSha256": null,
  "configurationDigest": null,
  "evidenceDigest": null,
  "audience": "non-public",
  "complete": true
}
```

Field names are identical in both shapes; `audience` is `"public"` on the normal path and `"non-public"` in the preview (#480); the private service verifies them (service #88). `apps/server/test/operations/deploy.test.mjs` covers the preview publication and each refusal with keys and packets generated inside the test and a stub release check; none of it is release evidence.

The manual workflow reads the profile from the protected `DEPLOY_CONFIGURATION_JSON` bytes, after checking that their SHA-256 equals the `config_sha256` input, never from a separate input (#422). It loads these inputs per profile:

| Input | Normal | Public preview |
| --- | --- | --- |
| `LOAD_REPORT` → `SOURCE_TASTER_LOAD_REPORT` | required | required |
| `MEASURED_CONFIGURATIONS_JSON` → `SOURCE_TASTER_MEASURED_CONFIGURATIONS` | required | not read, not exported |
| `QUALITY_EXTRACTION` → `SOURCE_TASTER_QUALITY_EXTRACTION` | reviewed adapter file when used | not read, not exported |
| `QUALITY_CONFIGURATION_FILE` → `SOURCE_TASTER_QUALITY_CONFIGURATION` | required, inside `.qualification/` | optional; when set, inside `.qualification/` and compared with the replay |
| `QUALITY_ROOT` → `SOURCE_TASTER_QUALITY_ROOT` | required directory | not read, not exported |

`apps/server/test/operations/deploy-workflow.test.mjs` runs that workflow step for both profiles.

`deploy/*.example.json` are deliberately invalid provisioning templates, never fallback production settings. Exact reviewed config bytes are protected `DEPLOY_CONFIGURATION_JSON`; its SHA is supplied to the workflow. Protected `DEPLOY_APPROVAL_JSON`, `DEPLOY_APPROVAL_SIGNATURE`, and `DEPLOY_APPROVAL_PUBLIC_KEY` supply the signed review. Store the signing private key offline. `QUALIFICATION_REPOSITORY`, exact `QUALIFICATION_COMMIT`, and read-only `QUALIFICATION_READ_TOKEN` mount private test/qualification material at `.qualification`; `QUALITY_ROOT`, `LOAD_REPORT`, and `QUALITY_CONFIGURATION_FILE` must refer to the actual reviewed files. The configuration file stays inside the immutable `.qualification/` checkout so relative calibration/adapter paths and exact reviewed bytes remain intact; it is not rewritten into another directory. This is test material only, never customer content. Restricted files are removed and never uploaded as public CI artifacts.

The provider CLI has no default download/version/hash: `SCALINGO_CLI_URL` must be a reviewed Scalingo release URL and `SCALINGO_CLI_SHA256` its independently checked archive hash. `SCALINGO_API_TOKEN` is a protected environment secret. Provision the existing app UUID in `osc-fr1`; the workflow has no app/database creation, DNS, secret-setting or process-scaling command. Pin/qualify the provider Node/pnpm buildpack and archive layout before first use. The supplied postbuild check requires the already built independent artifact and preserves Git identity instead of substituting an environment SHA. The public artifact additionally requires the real website publication build, native Pagefind source/trace/license gates and `website-artifact.json` publication mode; it never deploys the preview as publication. Runtime still refuses hosted unqualified execution. The provider postbuild also refuses missing hosted authority/abuse/registry/document-image/product/publication configuration; the service independently refuses incomplete production auth/commerce/Operator configuration or rehearsal/fixture mode before connecting. Set `SOURCE_TASTER_WEB_DIRECTORY=apps/web/dist` in the reviewed runtime configuration to serve the built product at `/` and its `/assets` alongside the separate documentation/legal website routes; it is never guessed from missing configuration. Set `SOURCE_TASTER_HSTS=enabled` as well: TLS ends at the provider edge, so the web process itself sends `Strict-Transport-Security: max-age=31536000` (no `includeSubDomains`, #264) on every response, and the postbuild check refuses a production configuration without it; local and preview runs leave it disabled. The built shell's Content Security Policy is written into `index.html` at build time and repeated as a header by the web process (#265, `docs/implementation/265-security-headers.md`). The local Vite proxy also forwards content-free health/maintenance.

### Single-host SSH release

The Owner provisions the Hetzner account and preview host through [#258](https://github.com/jeffnawroth/source-taster/issues/258). Follow the [host hardening and emergency recovery runbook](468-single-operator-runbook.md). These steps use the existing preview services within the €20 gross monthly ceiling.

#### Protected GitHub environment

Create the `single-host-preview` environment for verification. Restrict deployments to protected `main`, require approval by the Operator, and disable bypass of environment protection. In the single-Operator preview, allow the configured reviewer to approve their own dispatch. Dispatch both jobs from `main` and choose the reviewed 40-character source commit as the `commit` input. The workflow accepts CI evidence only from `main` in this repository.

Set these environment secrets.

| Secret | Value |
| --- | --- |
| `SINGLE_HOST_SSH_PRIVATE_KEY` | Dedicated deployment client's OpenSSH private key. Install its public half for the host deployment user. |
| `SINGLE_HOST_SSH_HOST_KEY` | Host Ed25519 public key, exactly `ssh-ed25519 <base64-key>`, with no host name or comment. |
| `HCLOUD_DEPLOY_TOKEN` | Hetzner API token with the permission "Read & Write", created in the preview project. Only for the [route of the deploy job](#route-of-the-deploy-job). |
| `DEPLOY_CONFIGURATION_JSON` | Exact reviewed bytes of the verification configuration, based on `deploy/single-host.example.json` for public launch or `deploy/single-host-preview.example.json` for non-public pre-launch runs. |
| `DEPLOY_APPROVAL_JSON`, `DEPLOY_APPROVAL_SIGNATURE` | Exact short-lived Operator packet bytes and its base64 Ed25519 signature. |
| `QUALIFICATION_READ_TOKEN` | Read-only token scoped to the private qualification repository. |
| `MEASURED_CONFIGURATIONS_JSON` | Exact immutable registry bytes for the normal profile. Pin their SHA-256 in `registrySha256`. |

Set the environment variables `SINGLE_HOST_SSH_HOST` (DNS name or IPv4 address, SSH port 22), `SINGLE_HOST_SSH_USER`, `DEPLOY_APPROVAL_PUBLIC_KEY` (PEM), `QUALIFICATION_REPOSITORY`, `QUALIFICATION_COMMIT` (exact 40-hex commit), and `LOAD_REPORT` (path inside `.qualification/`). For a public release, set `QUALITY_CONFIGURATION_FILE` and `QUALITY_ROOT` to the reviewed file and evidence directory under `.qualification/`. Set `QUALITY_EXTRACTION` to the reviewed adapter file in the same checkout when the configuration uses one. A non-public pre-launch run may supply a reviewed configuration file for comparison with the replay. Keep the approval signing key offline.

#### Host deployment files

Use an unprivileged dedicated login with Bash, key-only SSH and access to the local Docker daemon. Docker daemon access confers host administrator privileges. Install Docker Engine with Compose v2, Node.js 24.14.0, GNU tar, `flock`, and curl with the public CA trust store. Use an x86-64 Linux host to match the release runner. Restrict the deployment key in `authorized_keys` with `restrict` to disable forwarding and terminal allocation while allowing the release command.

Allow SSH port 22 only from the Operator and the protected Actions deploy job over the route below.

##### Route of the deploy job

A GitHub-hosted runner has another address in every run. [`release-route.mjs`](../../deploy/single-host/release-route.mjs) therefore keeps a second Hetzner firewall, `source-taster-preview-deploy`, on the server. The deploy job sets its only rule to port 22 from its own address, connects, and removes the rule when it ends, also after a failure. The firewall with the Operator's rule never changes. Key-only login and the pinned host key apply as before.

- If a runner disappears before it closes the route, one address stays admitted until the next run or the next route check. A cancelled or timed-out job closes the route in its last step. The job reports `The deploy route may still be open` if closing failed; the last step then tries once more.
- Run the workflow `check-release-route.yml` from `main` after the host is set up, after a change of the host key or the token, and after a run that did not close the route. It proves that port 22 does not answer the runner, opens the route, logs in with the pinned host key, closes the route and proves again that the port does not answer. It changes nothing on the host and needs no approved release.
- Without `HCLOUD_DEPLOY_TOKEN`, a release job stops with `ssh-route` before it connects. It also does so if Hetzner refuses the change five times.
- A Hetzner token covers its whole project and can also delete the server. The Owner accepts this for the preview: only jobs that the Operator approves in the protected environment can read it, the same jobs already hold host administrator rights through SSH, and the backups are at another provider. Give the project no other resources. Use a token of its own for this purpose. After a release, revoke it if no further release is planned, and store a new one before the next release.
- Do not run the verification and the service deploy at the same time. The one that ends first closes the route of the other.

Through the provider console or an already authenticated administrative session, read the host's public key and record its SHA-256 fingerprint.

```sh
awk '{print $1, $2}' /etc/ssh/ssh_host_ed25519_key.pub
ssh-keygen -l -E sha256 -f /etc/ssh/ssh_host_ed25519_key.pub
```

Record the first command's output in the protected host-key secret and the second command's `SHA256:…` field as `sshHostKeyFingerprint` in the signed deployment configuration. After a rebuild or host-key rotation, authenticate the replacement key through the console and sign a fresh packet with the replacement fingerprint.

- Create `/srv/source-taster/` and `/srv/source-taster/releases/` for the deployment user with mode 0700. Store `/srv/source-taster/stack.env` with mode 0600, readable by that user. Use `deploy/single-host/stack.example.env` for the app and website DNS names, ACME email, database credentials and absolute paths to the auth and abuse-origin files. Set `SOURCE_TASTER_SITE="app.sourcetaster.com, sourcetaster.com"` and point both A records at the host. Make the mounted config files readable by container UID 1000 and restrict other access.
- Point `SOURCE_TASTER_BACKUP_DIR` at the absolute host path, for example `/etc/source-taster/backup`, and provision it as described under [Single-host preview](#single-host-preview). Compose reads `writer.env` as the deployment user. The running backup container needs read access to the mounted config and public key.
- Each release directory contains the stack files, a mode-0600 `program.env` generated from the signed configuration and, for the normal profile, the `qualification.json` that the guard built. Set identical web and worker environment maps, including `SOURCE_TASTER_WEBSITE_MODE=publication`, `SOURCE_TASTER_WEBSITE_DIRECTORY=/app/apps/website/dist` and `SOURCE_TASTER_WEBSITE_HOST=sourcetaster.com`. Match the website host and `paidPlansActive` to the publication configuration at that commit. Compose reads the profile from this generated file. Public deployment leaves the runtime launch-profile setting unset. Non-public pre-launch runs set the preview profile and its two uncalibrated opt-ins as shown in the preview example. Environment values must be single-line strings without single quotes, backslashes or control characters. Set `SOURCE_TASTER_OPENALEX_API_KEY` and `SOURCE_TASTER_GOOGLEBOOKS_API_KEY` in both maps. A key in `stack.env` does not reach the programs, and the release stops with `source-key` if an enabled source has none. Keep all other credentials in the host files. The release writes every value that belongs to it to its own `release.env`: the images, the `program.env` path, and the path and SHA-256 of the qualification record. That file wins over `stack.env`, so no release needs an edit of `stack.env`. The `/srv/source-taster/current` link points to the last release that passed the probes.
- Leave room for three releases with their images. The host keeps the last two verified releases and deletes older ones with their images.

#### Prepare, approve and release

1. Dispatch `deploy-single-host.yml` with `commit` and leave `prepared_run` blank. The preparation job checks CI for that commit, runs the approved website publication build and packages it in the application image. It builds the web app in hosted mode for the service at `https://account.sourcetaster.com`, with the link to the Account page there (email change and Account deletion, #102); these values are fixed in the workflow, because the web app takes them at build time. The website build takes the same address for the cancellation link on every page (#108). The job publishes the [identity](462-single-host-stack.md#stack-digest) of both images and the stack digest and saves both images in the one-day `single-host-stack-<commit>` artifact. Keep the successful run ID.
2. Review the identities and exact qualification evidence. Set `extraction.image` to the prepared `extractor` value and `stackDigest` to the reported digest. Record the pinned host fingerprint and actual EU location. Compute the lowercase SHA-256 of the exact config bytes, sign the packet, and update the protected secrets. Keep the preparation artifact available while obtaining approval.
3. Dispatch again with the same `commit`, the preparation run ID as `prepared_run`, and `config_sha256`. After environment approval the job checks that the latest exact-commit CI run passed within 24 hours, then runs the deploy guard. It compares the protected SSH key's fingerprint to the signed fingerprint and uses strict host-key checking against that key for the SSH connection.
4. The job sends the images, the stack files, the program settings and the qualification record. It takes the SHA-256 of the record from the guard's receipt. The host loads the images, reads their identities, and recomputes the stack digest and the SHA-256 of the settings and the record. Any difference ends the release before a running service changes.
5. A release in the normal profile is now staged: the host reports `deployment-staged` and starts nothing, because the public program cannot admit a Check without the service. The [combined service release](#combined-service-release) starts both. A `public-preview` release on a host without a combined release starts at once and runs the probes below.
6. The successful workflow keeps the guard's unmodified release publication JSON for one day for offline signing.

#### Combined service release

A service overlay with its own image is released on top of a verification release that is already on the host. Its source, image archive and release workflow stay in the service repository. That workflow checks out these scripts at the signed verification commit and runs `release-over-ssh.sh service` with `SERVICE_STACK_DIR` set to the overlay directory. The same SSH checks apply.

1. The job sends the service image and the two overlay files. The host copies everything else from the release that `/srv/source-taster/verification` names, so the new directory is complete. The host refuses the release if the SHA-256 of the public configuration, the public stack digest or the [combined stack digest](462-single-host-stack.md#combined-stack-digest) differs from the signed one, or if the app, website and service names are not distinct.
2. Every backup service of the running release takes a fresh off-site backup, because the next step may migrate the databases. The release stops with `backup` if that fails. Only a host without the file `/srv/source-taster/served` and without the link `current` continues without one and reports `backup-skipped`. `served` appears when a combined release first waits for its activation, because from then on an Operator and Accounts can exist. If the first release has a broken backup and was never confirmed, every later release stops with `backup`. Then export both databases by hand, check the exports, remove `served` and release the corrected version.
3. Compose starts both programs and waits until they are healthy. From the first combined start, the file `/srv/source-taster/combined` makes every later verification release stage only. To return to a stack without the service, remove that file first.
4. The host probes app readiness, the website and its legal pages through the local proxy. It then waits 40 seconds and refuses with `container-state` if a long-running container is not running or has restarted. A program that restarts in a loop can answer the probes, because a worker counts as ready for 30 seconds after its last sign of life.
5. The host probes service readiness, repeats the three names through public DNS and runs [`operational-probe.mjs`](../../deploy/single-host/operational-probe.mjs), which gets a Guest token and follows one synthetic Check to its Verdict. It waits up to two minutes for a new abuse authority.
6. `/srv/source-taster/current` moves to the release, and `previous` to the one before it. The result is `deployment-verified` with `"signIn":"not-run"`, because the host has no readable mailbox. Check a sign-in by hand.

Every new public commit is a new Measured configuration, and the app admits no Check until the Operator has activated it. So step 5 normally ends at the Check, with status 503 and the code `authority-unavailable`. This is expected and no failure: the release ends with exit code 0 and `deployment-activation-pending`, and `current` does not move yet. Activate the Measured configuration in the Operator area of the service, then run `confirm` as described below. The app gives the same answer if it cannot reach the service. If `confirm` still reports `configuration-not-active` after the activation, check that connection.

The `active-configuration` gate of the approval cannot attest to the activation itself, because the activation needs the running release. Its evidence is the digest of the Measured configuration evidence, `measuredConfigurationEvidence` in the signed configuration. The Operator confirms the same digest during the activation. `confirm` then proves on the host that the configuration is active.

#### Work on the host

Log in as the administrator `stadmin`, become the deployment user, and run the script of the release that was started last. `stadmin` itself can neither read `/srv/source-taster` nor use Docker:

```sh
sudo -iu stdeploy
cd /srv/source-taster
bash started/activate-release.sh confirm "$PWD"
bash started/activate-release.sh recover "$PWD" current
bash started/activate-release.sh recover "$PWD" previous
bash started/activate-release.sh compose "$PWD" started ps
```

- `confirm` repeats the checks of digests, containers and probes for the started release and moves `current`. It changes no container, so it can run as often as needed. It is only complete with a Verdict from the synthetic Check.
- `recover` starts a verified release again. `current` is the last release that passed every probe. Use it after a failed release. `previous` is the one before it. Use it if a verified release turns out to be bad. The host recomputes every digest from the stored files and images first. A release with another Measured configuration then ends with `deployment-activation-pending` until the Operator activates the configuration of that release.
- `compose` runs Docker Compose with the files and the settings of the release that a link names: `verification`, `started`, `current` or `previous`. Never call Compose by hand without them.

An older program never runs on a newer schema, because migrations have no way back and nothing tests that combination. Each verified release therefore stores the migrations that were applied when it passed. The version of each queue schema counts too, because pg-boss migrates it when a program starts. `recover` compares them with the databases and refuses with `schema-changed` if they differ. Then release a corrected version, or restore the backup from step 2 with the [isolated restore](#isolated-restore-and-traffic-fence) before you recover the old release.

A migration that fails partway blocks every later start, also of a corrected release, because Prisma refuses a database with a failed migration. The next release and `recover` then stop with `migration-failed` and print `unfinished <name>|<checksum>`. The command below needs only the name. Read in the database what the migration has already changed, and undo that. Then mark it as rolled back with the program that failed, and continue with `recover` or a corrected release:

```sh
cd /srv/source-taster && bash started/activate-release.sh compose "$PWD" started \
  run --rm --no-deps --workdir /app/apps/server migrate \
  sh -c 'DATABASE_URL="$DATABASE_URL?schema=verification" pnpm exec prisma migrate resolve --rolled-back "$1"' sh <migration>
```

The release and `recover` start PostgreSQL themselves if it is stopped, and stop with `database` if it does not come up. If the disk is full, free space first.

If the SSH connection drops during a release, the script on the host may still run. Then `confirm` stops with `host-busy`: wait and repeat it. Compare the `combined` line of `started/identity` with `serviceStackDigest` of the signed configuration. If they are equal and all containers run, the new release has started and `confirm` finishes it. `configuration-not-active` then only means that the activation is still open. If they differ, or a container does not run, run the deploy job again with the same documents.

A release that fails after step 3 leaves its containers running, reports `deployment-left-running` and prints the `recover` command. The host does not go back on its own, because the failed release may have migrated a database. Keep the failed release only as long as you need it to find the cause; the next verified release deletes it. Follow the [Operator runbook](468-single-operator-runbook.md) if recovery needs a replacement host.

## Encrypted export operation

After provisioning, supply a mode-0600 file through `OPS_CONFIG` using `deploy/backup.example.json`, this program's restricted `DATABASE_URL`, and dedicated `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY`. The DB role must own only its program schemas, never be a superuser/role creator/bypass-RLS role. Keep the export writer unable to delete objects, change retention, or administer the bucket. It holds only an RSA public key (minimum 3072 bits); the private key is offline, with password-manager/deputy recovery and paper custody. Do not put it in the app, S3, DB, logs, command arguments or backup config.

### Single-host preview

The Owner provisions the existing [Scaleway Paris Object Storage target](253-provider-register.md) in a separate account or credential boundary from the host, with a dedicated bucket for each program. Enable versioning and Object Lock, set 13-day current and 1-day noncurrent expiration, and provision a restricted writer able to read bucket policy and write and verify locked object versions. Keep read-only restore credentials in the offline vault. Confirm actual retention and the cleanup tail with the provider before launch. The total running cost stays within €20 gross per month.

On the host, point `SOURCE_TASTER_BACKUP_DIR` at a restricted directory outside the checkout, such as `/etc/source-taster/backup`. The directory contains three files.

- `config.json` from `deploy/backup.example.json`, with the actual bucket, `"hostingTarget": "single-host"` and `"publicKey": "/run/source-taster/backup/public.pem"`.
- `public.pem`, the RSA public key. The config and public key must be readable by the app container's `node` user (UID 1000).
- `writer.env`, mode 0600, with `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY`. Compose loads it for the backup service. Keep it with the Operator's host settings and out of shared program settings.

Disable provider disk backups and snapshots on the preview host so unlogged key material never enters a provider image. The lock-secured export bucket is off-host. The recovery point is the newest complete export that predates disruption. The six-hour RPO requires a fresh completed export. Monitor missing or late receipts and record a missed RPO when the age of the recovery point exceeds six hours.

### Export command

```sh
node apps/server/ops/backup.mjs export
```

The command uses real `pg_dump` 18 with a bounded five-minute process and 1 GiB plaintext limit. libpq credentials travel in child environment fields, never argv. It selects only `verification`/`verification_boss`; the service independently selects `service`/`service_boss`. It encrypts while streaming with random AES-256-GCM and an RSA-OAEP-SHA256 wrapped data key, authenticating format/program/schema/time/schema-version metadata. Plaintext is never spooled during export. Private temporary directories contain bounded ciphertext and receipts and are cleaned on completion/failure. Crash-killed temporary directories require the host's private ephemeral-directory cleanup; do not snapshot them.

`--no-unlogged-table-data` excludes daily transient keys. Public abuse counters/origin pins, ephemeral export members/snapshots and worker pulses are excluded. The service additionally excludes purpose-limited abuse accounting, session/challenge/fresh-proof material, Operator grants and delivery cursors/snapshots. Retained Account/Owner blocks, tombstones, legitimate Quota grants, immutable legal records, History and their original deadlines remain. The private service's existing external authority epoch invalidates retained DSR grant verifiers; no raw grant is backed up. Losing counters never resets admission allowance: the existing restore epoch/window fence drains up to 24 hours.

Scaleway Paris S3 is the only production endpoint. Each dedicated program bucket must have versioning, Object Lock enabled, COMPLIANCE retention and the reviewed lifecycle. Uploads specify 312 hours (13 days) of immutable retention; lifecycle expiration is 13 days with noncurrent expiration 1 day, leaving the bounded cleanup tail inside the approved 14-day envelope **subject to actual provider qualification**. Object Lock is not a deletion guarantee; human Q06/Q09 must prove physical/policy backup-tail behavior, including versions/delete markers and interrupted-upload orphans. Missing or incompatible bucket policy refuses before dump/upload. HEAD readback verifies version, mode and retention; GET readback verifies SHA256 of every encrypted byte. Only after that does a separately locked/read-back `.complete` record publish completion. An interrupted upload, missing completion part, wrong version, retention downgrade, tamper, decryption failure or schema mismatch refuses with a content-free failure receipt. No plaintext or retention downgrade is possible through an alternate flag.

A complete receipt identifies backup key/version/hash/time/retention and completion-object version. Retain it separately in restricted operations evidence. It contains no Reference, email, Owner ID, IP, credential or daily key. Key-custody/rotation/recovery receipts are separate from backup receipts. Key rotation needs an offline recovery test of old and new public-key generations before retiring the old private key after its last retained export expires.

`ops/scheduler.mjs` runs in the single-host backup service at UTC 00/06/12/18. It never overlaps its scheduled exports and emits failures. `node apps/server/ops/scheduler.mjs --once` runs one immediate export and returns its exit status. CI uses that invocation in the stack's backup service, waits for the locked completion record and restores the versioned export into a fresh fenced database. `deploy/backup.cron` is an alternative scheduler for deployments outside the stack. Provision independent missing-success monitoring for the six-hour receipt before serving preview traffic.

## Isolated restore and traffic fence

The only executable restore profile is `restore-isolated`. A human first creates an empty dedicated DB and owner both named `st_restore_<24 lowercase hex>` with no superuser/create-role/create-DB privileges. The command refuses other names, owner mismatches, any existing application schema or public relation, unknown program/schema, incomplete/corrupt bytes, and nonempty unlogged material. It never overwrites an unknown DB or runs `--clean`. Use a separate local disposable target for regression; cloud provisioning remains human.

Pass `OPS_BACKUP_RECEIPT`, `OPS_PRIVATE_KEY`, `OPS_RESTORE_TARGET_URL` and `OPS_DRILL_DISRUPTION_AT` through the private environment. The service also needs private external Account/abuse configuration files and a **new** `SERVICE_OPERATOR_SESSION_EPOCH_FILE`. Its restore executes the existing `rotate-auth-epoch.ts` and `rotate-abuse-epoch.ts`; it writes a fresh Operator epoch for password-manager transfer. No actual provider secret is changed by a local drill.

```sh
node apps/server/ops/backup.mjs restore-isolated
# In the separate service checkout:
node apps/server/ops/recovery.mjs restore-isolated
```

Authenticated decryption completes before `pg_restore --single-transaction --exit-on-error` receives the bounded private dump. Schema-version readback, role/program separation and empty unlogged material are checked. Both restored web and worker entrypoints refuse `public.ops_recovery_fence`; the isolated profile has no traffic-release shortcut. A local timing receipt always says `cloudQualified:false` and identifies disruption, restore and source-backup times. With `"hostingTarget": "single-host"` it checks the six-hour preview RPO when reporting `timingWithinTargets`. Managed hosting retains the 24-hour RPO. Both use the eight-hour RTO as a timing target. The Operator records actual cloud qualification separately.

Before any human-reviewed release, recover **newer-than-backup** deletion/tombstone and Account/Owner block evidence from the separately protected reconciliation record. Reapply both programs' tombstones, then run both startup expiry/deletion sweeps. Do not rewrite legal records or immutable result/configuration snapshots. Reconcile grants, reservations, payments against Stripe and mail-outbox idempotency. Rotate external auth authority, abuse and Operator epochs, verify old web/extension sessions, sign-in challenges, JWT current authority, DSR grants and saved #113 cursors are refused. The private existing auth prepare drains Owner fences before serving; after a loss of the counters, admission stays closed for the admission horizon of the new abuse authority: at least one hour, or the longer recorded value ([runbook, step 5](468-single-operator-runbook.md#recover-after-host-loss)). A changed counter layout still closes admission for 24 hours. If the recovery then cannot meet 8 hours, Q06 fails. Do not weaken the counter fence.

#114's external reviewed registry/artifacts must be restored independently and revalidated for exact current source/configuration. A restored active pointer must catch up to the verifier's durable monotonic fence; stale versions/bindings/expired approvals remain refusals. A fresh eligible activation is required if the exact binding cannot be recovered. Preserve Check snapshots and old result identities. Review all of this before a separately controlled removal of the isolated traffic fence; this CLI intentionally does not provide an all-purpose unblock command.

## Human cold-Clever-Cloud / platform-loss drill

1. Record actual disruption time, detection and restore start in UTC. Name the Operator and, for the managed route, the deputy. Keep the primary host or managed region/account unavailable for the independent-path test. Select the newest *complete verified* backup whose snapshot start predates disruption and retain key/version/hash/source timestamp.
2. The Operator provisions the cold EU PostgreSQL 18 target and independent applications, confirms runtime/isolation support, and obtains DPA/location/cost evidence. Recover secrets from the offline vault and the paper export key for the preview. Keep public traffic and outbound mail/payment actions closed. Execute the isolated profile with matching program roles and approved source/migration versions, using a distinct role for each program.
3. Perform the tombstone/expiry/auth/configuration/counter/reconciliation steps above. Prove no transient keys remain, unreadable no-History content cannot reappear, consented History/legal/grants retain original deadlines, and old grants/cursors/active-configuration approvals are not permission. Retain content-free pass/fail evidence; never attach customer dump bytes to GitHub/CI.
4. Verify readiness for both processes, actual synthetic start/queue/SSE/result/cancel, sign-in/mail acceptance/session verification and necessary purchase behavior. This preparation sends none of those real messages. A human decides when to release traffic and records its exact time. Preserve any read-only paid-action closure in the report; do not count it as full restoration.
5. Compute RPO as `disruptionAt - sourceBackupSnapshotAt` (0–6 h in the preview, 0–24 h on managed hosting). Compute RTO as `trafficReleasedAt - disruptionAt` (0–8 h, with the preview target applying while the Operator is reachable). Record detection delay, decrypt/restore/sweeps/reconciliation/startup/validation durations separately. Report pass only if both timing targets and every privacy/authority/accounting/configuration check passed. Failure or unknown fails qualification.
6. Retain the independent path report in the pre-launch Q06/Q09 issue packet and repeat export recovery at least annually. Before moving to managed hosting, also run the Scalingo PITR path and prove daily-key absence there. Managed WAL/PITR, replicas and disk snapshot behavior require separate evidence. Disable scheduled platform logical backups per ADR-0012. Destroy only explicitly owned drill targets after human review, retain receipts, and return the fallback to cold.

## Content-free external status and maintenance

During the free preview, configure the [single-Operator notice](468-single-operator-runbook.md#publish-status-independently-of-the-preview-host) on the independent public status page. The external status process serves the notice at `/status` when `launchProfile` is `public-preview`.

Run `node apps/server/ops/status.mjs serve` with a private `OPS_STATUS_CONFIG` on an independent monitor, outside Scalingo/Scaleway failure domains. `deploy/status.example.json` shows the schema. `/status.json` exposes fixed component health, time and validated DE/EN maintenance only; `/health` is 503 for outage/unknown, and `/metrics` has one unlabelled availability gauge for the qualified Cockpit scrape path. There are no reference/input/account/IP/credential labels, bodies or log records. Target response bodies are discarded. API liveness is `/health/live`; `/health/ready` requires live DB and a fresh real worker pulse and does not claim complete product availability. The mandatory independent synthetic and sign-in probes remain separate. Do not replace them with a constant 200, readiness alone, fake recorded success or real mail during local regression.

The Better Stack heartbeat adapter sends content-free success and `/fail` to its provisioned monitor; failure transitions are durable/idempotent, operational heartbeats continue to detect process loss, failed transport yields honest unknown and retries, recovery is visible. The Better Stack public status page must be configured to show the corresponding monitor and maintenance; the local JSON feed is also suitable for its independent content-free probe. Provision alert recipients/notification routes and verify actual synthetic outage propagation as a human acceptance step. No actual alert, external status update or announcement was sent here. TEM stays behind the service's existing required-TLS SMTP/outbox adapter; real sender/DNS/deliverability and Cockpit tokens/scrape remain human provisioning and Q06/Q08/Q09.

For maintenance, write only `startsAt` and `endsAt` ISO times into the configured private maintenance file, with the configured IANA `timeZone` (UTC timestamps are authoritative). Then:

```sh
node apps/server/ops/status.mjs announce
node apps/server/ops/status.mjs withdraw
```

`announce` enforces at least 48 elapsed hours and a positive interval, records UTC announcement time and fixed DE/EN messages; `withdraw` preserves the audited schedule with a withdrawal message. These local commands never post an external announcement. The verification runtime's `SOURCE_TASTER_MAINTENANCE_FILE` exposes validated content-free `/health/maintenance`, and the shared web/extension workspace displays the notice in the user's language with localised dates/timezone. Atomically distribute the same reviewed announcement artifact to the product and independent monitor, then have the human publish the matching Better Stack maintenance. Maintenance downtime still counts in availability. Do not silently relax the 48-hour rule for ordinary work; emergency/provider exceptions need the actual incident record.

## Pins, validation and final source handoff

Local operations use explicit owned PG `st116-owned-pg` on 55421 and assigned public/status/private ports 5501/5502/5503; browser slot 5442 is reserved. Only external S3/status edges are loopback fixtures. Source106's original #113 workspace/lock overrides and patch were backed up byte-for-byte before branching from published private `773fccf3`; history is preserved. Effective local overrides point only to this #116 public checkout and are never committed. There is no new cross-program transport for #116, so #116 itself needs no pin change. The final #114 pair is merged: public `28056f575cb165f7d511c268a5d16036c98b3efd`, private `13021cdd52342a24f0b3ff414a1991f266e99889`. All five canonical private references/lock/evidence pins retain reachable published `d50b0ac24273515e5f291de58aa29d7856f99475`; #116 adds no package transport requiring another pin.

Exact final commands, pass counts, failed-run history, published-pair ancestry, source heads, override hashes, cleanup and the remaining human matrix are recorded in the final receipt below and private `docs/validation-116.md`. Any checkpoint preceding that receipt is incomplete. Whole-#70 final review remains separate.

## Final #116 source acceptance receipt — 4 November 2026

CODE / WORKFLOWS / LOCAL TESTS / HUMAN HANDOFF preparation is complete against the notified integration pair. Implementation heads before this receipt commit are public `3389023179499606aa421f14f3e2a2a5c16fccb7` and private `32976d660869c0aa76deb9fb4d769801603f91ac`. Both include the published pair above (`git merge-base --is-ancestor` passed). The one public `web.ts` import conflict retained both #114 protocol mounts and #116 health/maintenance/recovery guards. Generated transports/Prisma/i18n were rebuilt from source; no generated conflict was hand-edited. The other CI implementer's WIP was not read or merged.

The machine-readable, content-free receipt is `docs/evidence/116-preparation.json`. Full logs remain in the parent's ignored `.tmp/spec-70-orchestration/116-*`. All DB runs used the owned loopback PG18 on 55421 and assigned ports; external S3/status/mail transports were fixtures. Common test environment: explicit `DATABASE_ADMIN_URL` and `DATABASE_TEST_URL` for that owned instance; `SOURCE_TASTER_TEST_API_PORT=5501`; fake-service slot 5502, or actual `SOURCE_TASTER_TEST_SERVICE_PORT=5503` for paired programs; `SOURCE_TASTER_SERVICE_WORKTREE=/Users/jeffnawroth/Developer/st-worktrees/source-taster-service-106`. No customer data or real provider action was used.

Commands and acceptance evidence:

- Public `node --test --test-concurrency=1 apps/server/test/operations/*.test.mjs`: **5 passed**, `116-final-public-operations.log`. The encrypted CLI now exports actual HTTP-created consented History and transient Check content. Source transient keys exist before export; after isolated restore they are empty, History remains readable through the explicitly source-only observation fixture, transient content is unreadable, original History expiry still deletes it, and ordinary production entrypoints still refuse the untouched recovery fence. Raw retained fixture records/deadlines, counter exclusion, ciphertext integrity, GCM tamper even with an edited storage receipt, interrupted upload, missing completion and retention downgrade are covered.
- Private counterpart: **5 passed**, `116-final-private-operations.log`, including role-limited encrypted bytes, legal/grant/tombstone preservation, secret/cursor exclusions, external epoch rotation, empty-target refusal, real worker readiness and production-config refusal before connection.
- Private `pnpm --filter @source-taster-service/server exec vitest run`: **128 passed**, `116-final-private-tests.log`.
- Public `pnpm --filter @source-taster/server exec vitest run test/quality-cli.test.ts test/quality-release.test.ts test/load-release.test.ts test/quality-gate.test.ts test/revision-lifecycle.test.ts test/lifecycle.test.ts test/ai-activation.test.ts test/ai-extraction.test.ts`: **79 passed**, `116-final-public-regressions.log`.
- Public `... vitest run --config history.vitest.config.ts`: **21 passed**, `116-final-history.log`; `... --config configuration.vitest.config.ts`: **2 passed** against the actual paired programs, `116-final-configurations.log`; `... --config rights.vitest.config.ts`: **7 passed**, `116-final-rights-configured.log`. DSR additionally requires `SOURCE_TASTER_113_EVIDENCE` set to the owned `.tmp/116-dsr` fixture directory. The initial missing-variable run failed before setup and is retained as `116-final-rights.log`; no fixture or gate was weakened to pass it.
- `SOURCE_TASTER_E2E_API_PORT=5501 SOURCE_TASTER_E2E_WEB_PORT=5442 pnpm --filter @source-taster/web exec playwright test maintenance.spec.ts`: **2 passed**, `116-maintenance-browser.log`, DE/EN schedule, timezone and withdrawal. This is client rendering evidence, not an external announcement or accessibility qualification.
- Both repositories' `pnpm typecheck`, `pnpm lint`, `pnpm i18n:check`, `pnpm build`: passed (`116-final-{public,private}-{typecheck,lint,i18n,build}.log`). Final ops/browser ESLint, Prettier and `git diff --check` passed. Existing bundle-size warnings were retained. Controlled `pnpm pagefind:fetch`, `pagefind:build`, `pagefind:verify` passed after the postbuild-script change invalidated the first recipe receipt; no source/license exception was introduced.
- Rebuilt all four contract packages and compared **78 tracked generated transport/OpenAPI files** byte for byte; rebuilt the private server/web and compared **102 compiled files** byte for byte. Scope includes common/service as well as internal/verification artifacts, hence differs from #114's narrower count. Receipts: `116-contract-reproduction.log`, `116-private-build-reproduction.log` and the hashed manifests retained locally.
- With canonical private metadata temporarily restored, `node apps/server/ops/package.mjs <owned local archive>` succeeded; extracting the archive preserved real Git HEAD, a clean source index and its compiled artifacts, and the packaged `platform-check.mjs` passed. The archive was deleted after this local test. It is **not** a Linux/cloud-qualified release artifact. Effective overrides were then restored/reinstalled and typechecked. `116-private-artifact-receipt.json` records the exact result and archive hash.
- Ordinary `node apps/server/scripts/release-check.ts`, unconfigured deployment preflight, and public publication packaging each still exit **78**. No positive production receipt was fabricated. Fresh public OSV matching examined 2,783 packages, retaining 84 raw findings and zero currently policy-blocking findings; legal/source publication remains blocked. Fresh canonical private matching covers 522 locked packages and refuses the one `GHSA-g3hv-75wg-m249` advisory. Earlier scans with absent caches/local overrides refused incomplete evidence; none was counted as a pass. Package license checks and hash-pinned external EN16931 preparation passed locally without granting supplier/tax/legal qualification.

The retained red/green receipts also cover initial missing backup/status/deployment tools, missing production configuration and missing built-product HTTP serving. Additional diagnostic history includes stale inherited Prisma/contract links, cold core build ordering, PG client fixture framing/database selection, private public-schema USAGE refusal (fixed by catalog inspection, without granting access), and an initial backup made before consented History finished (the test now waits on the real History HTTP observation). None authorizes a fallback or release.

| Area | Local result | Remaining human acceptance |
| --- | --- | --- |
| CI/deployment | Exact commit/config/registry/evidence guards, protected manual definitions, independent package checks | Provision apps, protected environments, runtime/buildpack/CLI pins; real qualified artifacts and CI |
| Export | Real PG bytes, encryption, exclusions, Object Lock/version/hash edge verification | Buckets/credentials/custody, physical ≤14-day tail, six-hour monitoring and provider behavior |
| Restore | Isolated executable profile, fences/epochs, History/privacy/grants/legal regression | Preview export recovery with full reconciliation, ≤6 h RPO and ≤8 h RTO from disruption. Counter loss closes admission for the admission horizon ([#475](https://github.com/jeffnawroth/source-taster/issues/475)). Managed hosting also qualifies PITR and uses ≤24 h RPO. |
| Status/maintenance | Fake external outage/recovery/idempotency, validated 48 h notice, DE/EN UI | Better Stack page/recipients, real synthetic/sign-in propagation, actual announcement |
| Runtime/companions | Fail-closed configuration, worker readiness, existing isolation/SMTP/toolchain boundaries | Actual Scalingo isolation/PG18/cost, TEM/DNS/deliverability, Cockpit, EN16931/provider/legal qualification |

Final cleanup stopped and removed only owned container `77694f1a956e7f8b47e34310d622221c06075e5d11f3b10ec1c6ce90bef647ca` (`st116-owned-pg`, PG18.6), including its anonymous volume and failed-run fixture databases. Assigned ports 5501/5502/5503/5442 have no listeners; the owned DSR fixture directory and local test archive were removed. Original/effective override backups and controlled build/advisory caches remain. Automatic review rejected a forced cleanup command before execution; normal stop plus non-forced removal succeeded. Unknown resources, root/private integration, other sources and the five-hour job were untouched.

The private checkout intentionally retains only its workspace/lock overrides. Original saved hashes and effective final hashes are in the JSON receipt and private handoff. Canonical five pins remain published `d50b0ac`; no #116 transport repin is required. Actual provisioning, live status/mail, isolation/provider/legal acceptance and real cloud recovery qualification remain human work. Do not mark #116 or #70 qualified from this preparation.


## Final integration acceptance — 4 November 2026

This section covers code, normal local tests and the human handoff only. Actual
cloud acceptance for #116 remains incomplete. It does not qualify #70, activate a
Measured configuration, close an issue, change a job or authorize a deployment. The
parent owns the subsequent whole-spec two-axis review, fixes and launch acceptance.
Earlier override receipts above describe the separate source workspace only.

### Exact ancestry and transport

History-preserving merges integrated public #116
`0571e2cc412b2a063c3824debada26f0a4886ad8`, private #116
`8b19c7e626f49eb682f082b0901e1f783c74ac0f`, then the completed public CI source
`577ea841c29cffbafcc8f854c876436a6447aa2e`. Both previously published bases remain
ancestors: public `28056f575cb165f7d511c268a5d16036c98b3efd`, private
`13021cdd52342a24f0b3ff414a1991f266e99889`. The #113/#114 pair is preserved.

Tested implementation heads are public `4db04c2a368f4ddb29100e88ac00a215bc774c2d`
and private `ea944c642c392be9124d6b9539426a4e8669f3f1`; the final commits add
handoff evidence only. Both PRs remain drafts (public PR #139 / the private
draft PR #9).

#116 and the CI source add no shared transport. All four complete contract package
trees match published `d50b0ac24273515e5f291de58aa29d7856f99475`; all **78 tracked
generated transport/OpenAPI outputs** reproduce unchanged. All **five** canonical
private references, their lock resolutions and `scripts/evidence.ts` retain that
pin. All **106 installed package files** across the four consumer instances match
the pin byte for byte, including package/license assets. The private lock, workspace
policy and dependency graph remain unchanged from the published integration base;
Better Auth stays 1.7.14. There are no local overrides or workspace links.

### Combined local verification

Both repositories passed normal `pnpm install` and `pnpm install --frozen-lockfile`
without overrides, then Prisma/catalog generation, aggregate `pnpm typecheck`,
`pnpm lint`, `pnpm i18n:check` and `pnpm build`. Controlled `pnpm pagefind:fetch`,
`pagefind:build`, `pagefind:verify` and both installed-package license checks
passed. The external hash-pinned EN16931 JVM/rules setup passed locally with Java
27.0.1; supplier, runtime, tax and legal qualification remain human.

| Actual command group                                                                                         | Result                                              |
| ------------------------------------------------------------------------------------------------------------ | --------------------------------------------------- |
| Both programs, `node --test --test-concurrency=1 apps/server/test/operations/*.test.mjs`                    | 5 public + 5 private passed                         |
| CI cancellation/report/lifecycle/retention/revision/events/fairness complete files                           | 45 passed, 10 files, no skips                       |
| Quality CLI/release/gate/load-release, AI activation/extraction, revision/lifecycle complete files           | 79 passed, 8 files, no skips; overlaps the previous |
| Full v1/v2 runtime OpenAPI document comparison                                                               | 1 passed; other cases unselected by `-t`, none disabled |
| Private complete server suite                                                                                | 128 passed, 19 files, no skips                      |
| Actual paired configuration HTTP                                                                             | 2 passed                                            |
| Actual paired recipient DSR/privacy/streaming HTTP                                                           | 7 passed                                            |
| Actual retained History/expiry HTTP                                                                          | 21 passed                                           |
| Chromium DE/EN maintenance display and withdrawal                                                            | 2 passed                                            |

The CI source's 93 distinct focused cases are covered by the 45-case group, the 47
quality/load guards within the 79-case group, and the OpenAPI comparison. Do not add
overlapping groups into an inflated distinct total. Maximum cancellation still
exercises 1,000 References, v1/v2 ordered SSE and idempotency over controlled
PostgreSQL latency under the unchanged five-second transaction deadline. Slow-report
cases still invoke the real bounded renderer after a 1,500 ms composition delay and
observe within the existing ten-second report window. No blanket skip, retry,
production timeout, fairness assertion or qualification gate changed. This is local
validation; the older hosted fairness-order failure remains unreproduced and new
hosted CI is not inferred from local passes.

The normal regeneration comparison covers **1,903 identical files**: both Prisma
clients and full message trees, all four contract dist/OpenAPI trees and **102
private compiled server/web files**. The first comparison differed only in the public
generated Paraglide README's cached absolute project path. Normal generation
refreshed that ignored metadata; a complete repeated comparison, including the
README, matched without exclusions or hand edits.

Canonical private packaging and extraction passed, preserving real Git identity
`ea944c642c392be9124d6b9539426a4e8669f3f1`, a clean index and the built platform
check (archive SHA-256
`28aaae99a85fb0e34df6da149eda0ce135aa1b372240738f997a3c8cd264f837`). This is a local
artifact regression, not Linux/Scalingo qualification. The public publication package
still refuses with **78**. Ordinary release and each unconfigured deployment
preflight also refuse with **78**. No successful release/publication/approval receipt
was synthesized.

The fresh canonical private dependency scan covers **519 npm + 3 Git = 522** locked
packages and still refuses on exactly **GHSA-g3hv-75wg-m249**. An earlier scan
correctly refused stale evidence; it is retained as a failure, not counted as a
pass. Fresh public/production eligibility is not implied by installed license
checks. Selected/minimatch, Better Auth, source rights, #138/#140/#136 recorded
replay, calibrated frozen Quality/live load, provider/EU zero-retention, isolation,
browser, security, legal and tax gates all remain mandatory.

### Workflow audit before push

Both deployment YAML files expose **only `workflow_dispatch`**, name the independent
`scalingo-paris-verification` / `scalingo-paris-service` environments, require fresh
successful exact-SHA CI including dependencies, signed exact-code/config approvals
and existing release/registry/provider/source/load gates, and refuse missing inputs
before any provider command. Ordinary CI has no real cloud deployment command. The
GitHub environment APIs returned **no provisioned environments in either
repository**; declared environment names are not evidence of configured protection
rules. The human must create/restrict/review them and provision missing
secrets/variables before any manual dispatch. No environment, secret or workflow was
dispatched or configured here. Existing cron triggers are unchanged. Ordinary CI
contains only the incoming #116 operations-test addition.

### Retained operations and human ownership

| Area                    | Integrated local preparation                                                                                                                                                                                   | Remaining human acceptance / owner                                                                                                                                                                                                                                                                                                                                                                                                           |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Runtime/deployment      | Separate program artifacts and web/worker entrypoints; exact code/config/source/registry approval refusals                                                                                                      | Operator + deputy: Scalingo/Clever Cloud Paris apps, PG18 roles/schemas, buildpack/CLI hashes, actual OS-enforced extraction and cost qualification; protected environments and real qualified deployment                                                                                                                                                                                                                                      |
| Encrypted exports       | Bounded six-hour-ready PG export, AES-GCM + offline RSA-3072 public-key custody; daily keys, abuse/session/DSR snapshot material excluded; versioned COMPLIANCE Object Lock, encrypted-byte readback and complete marker | Operator + deputy: actual Scaleway buckets/writer permissions, physical/policy lifecycle tail at most 14 days including orphan/version/delete-marker tails, offline custody/rotation and six-hour missing-success monitoring; managed WAL/PITR/key absence remains unqualified                                                                                                                                                                  |
| Isolated restore        | Empty named targets only, refusal/non-overwrite and traffic fences; auth/abuse/Operator/DSR/configuration epochs, retained History/legal/grants/deadlines and newer tombstone/block reconciliation handoff        | Operator qualifies preview export recovery with ≤6 h RPO and ≤8 h RTO from disruption, deletion/expiry replay and applicable reconciliation before traffic. Managed hosting adds a deputy, PITR, the ≤24 h RPO and exact #114 registry/evidence revalidation. A counter loss closes admission for the admission horizon, at least one hour. Keep the fence, and report a failed qualification if the recovery takes longer than 8 h. |
| Status/mail/maintenance | Loopback-only content-free outage/recovery/heartbeat adapter, readiness, validated >=48 h DE/EN notice and withdrawal                                                                                           | Operator + deputy: independent Better Stack page/recipients/actual synthetic queue/SSE/result/cancel and sign-in/mail probes, TEM sender/DNS/deliverability, Cockpit, matching product/status distribution and actual public maintenance announcement                                                                                                                                                                                          |
| Launch acceptance       | All gates preserved; restored active pointers/approvals never grant eligibility                                                                                                                                 | Human reviewers + parent merger: current hosted CI and advisory remediation, exact quality/calibration/load/source/provider/browser/security/legal/tax acceptance, then whole-spec two-axis review/fixes/cleanup and final launch decision                                                                                                                                                                                                      |

No actual Scalingo/Clever Cloud deploy/provision, S3, SMTP, alert, public status
update, DNS, secret change, paid resource, live calibration/load qualification or
RPO/RTO qualification occurred. The independent export tests replace only external
S3/status edges with loopback fixtures. The proprietary service receives no
verification payload or AGPL implementation import.

### Retained failures

The initial concurrent run mistakenly assigned public lifecycle and private Account
fixtures to the same port. It produced two public HTTP 404s and one private setup
`EADDRINUSE`, not a journal mutation failure. Isolated diagnostics passed; the runner
was corrected to give the public lifecycle its own port, and both full affected
groups passed again. These failures are retained. No production or test source
changed to repair this orchestration error. Two failed-run fixture databases and
roles remained in the owned PostgreSQL instance and were removed with its volume.

The machine-readable [integration evidence](../evidence/116-integrated-preparation.json)
retains exact command arrays, log hashes, source ancestry, pin bytes, workflow
audit, artifact identity, refusal/failure evidence and owned cleanup. #116 human
cloud acceptance and the parent's whole-spec final review/fixes/cleanup remain
downstream; neither is marked complete by this section.

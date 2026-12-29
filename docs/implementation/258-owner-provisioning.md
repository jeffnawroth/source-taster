# #258: owner provisioning wizard

Part of #70. One interactive script, [`scripts/owner-setup.sh`](../../scripts/owner-setup.sh), walks the Owner through the steps that need their person, payment or accounts, and does the rest itself. The default path provisions the free single-host preview (ADR-0012). The Owner follows the [German walkthrough](258-owner-provisioning-de.md).

No account was opened, no provider was contacted beyond public pages, and nothing was written to GitHub while this was built.

## Run it

```text
scripts/owner-setup.sh --dry-run   # rehearse: example values, no browser, no network, nothing ordered
scripts/owner-setup.sh             # part 1, stages 1-9: accounts, server, storage, mail, DNS
scripts/owner-setup.sh --part2     # part 2, stages 10-14: host, monitoring, GitHub
scripts/owner-setup.sh --managed   # the managed platform, after the paid Plans Trigger
```

It needs `node`, `curl` and `ssh`, and for stage 13 `gh` signed in as a repository admin. Stop with Ctrl-C and run it again: Enter keeps a saved value, and existing keys, servers and buckets are reused.

A delay at Hetzner, such as an identity check or a sold-out server type, does not block part 1. The Owner goes on with storage, mail and DNS, and runs the same command again later to order the server. This matters because Scaleway can need 48 hours to verify the mail domain. Once both halves of the temporary Scaleway key are entered, the wizard deletes that key after creating the storage, or when it stops before that. If the deletion fails, it says so.

Everything it captures goes to `$HOME/source-taster-owner-setup` (mode 0700, outside the repository): `owner-values.env` (mode 0600), `offline-keys/`, `ssh/` and `sign-approval.mjs`.

## Single-host stages

| #   | Stage              | The Owner does                                                | The wizard does                                                                                                      |
| --- | ------------------ | ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| 1   | Preflight          | Reads what will happen.                                       | Checks tools and the `gh` sign-in.                                                                                   |
| 2   | Operator details   | Types name and address for the legal notice.                  | Saves `SELLER_*`. A human copies them into `apps/website/publication.json` after the legal review.                   |
| 3   | Offline keys       | Stores the private keys on a USB stick, and the backup key also in the password manager. | Creates the approval, backup and two SSH keys. Reads both copies back before it offers to delete the originals. |
| 4   | Hetzner account    | Account, payment, two-factor sign-in, project, API token.     | Saves the token until stage 14.                                                                                      |
| 5   | Hetzner server     | Confirms the price it shows. Checks that backups are off.     | Orders CX23, or CX33 if CX23 is sold out, in `nbg1` or `fsn1`, IPv4 only, with a firewall. Each offer needs its own confirmation. |
| 6   | Scaleway account   | Account, payment, two-factor sign-in, project, temporary key. | Keeps the temporary key in memory only.                                                                              |
| 7   | Scaleway storage   | Chooses a bucket name. Stores the restore key in the vault.   | Creates two buckets (`<name>` and `<name>-service`) with Object Lock and lifecycle, and three keys. Runs the backup job's own check on both, deletes the temporary key. |
| 8   | Sending domain     | Adds `mail.<domain>` in the console.                          | Nothing.                                                                                                             |
| 9   | Cloudflare DNS     | Adds the new records, starts the verification at Scaleway.    | Checks them at the zone's own name servers, also without a server, and that the mailbox's root records are intact.   |
| 10  | Host               | Waits.                                                        | Runs [`bootstrap-host.sh`](../../deploy/single-host/bootstrap-host.sh): `prepare`, `rotate`, `lockdown`, `configure`, `check`. |
| 11  | Google Books       | Creates a key restricted to the host's address.               | Saves it.                                                                                                            |
| 12  | Better Stack       | Account, heartbeat, monitor, status page with both notices.   | Saves the two addresses.                                                                                             |
| 13  | GitHub environment | Turns off the administrator bypass, creates a read token.     | Creates `single-host-preview` with its secrets and variables.                                                        |
| 14  | Final checks       | Deletes the Hetzner token.                                    | Checks DNS again and lists what is still open.                                                                       |

## Host bootstrap

[`deploy/single-host/bootstrap-host.sh`](../../deploy/single-host/bootstrap-host.sh) implements the hardening of the [runbook](468-single-operator-runbook.md) on Ubuntu 24.04 LTS x86-64. Every phase can be run again.

- `prepare` removes the stock `ubuntu` account if it holds UID 1000, installs Docker and Node.js, turns on automatic security updates and the host firewall, and creates two users and the directories. `stadmin` is the Operator with sudo. `stdeploy` (UID 1000, the UID in the app image) is the release user in the Docker group, without sudo. Docker group membership is equivalent to root, so the deploy key needs the same care as a root key.
- `rotate` replaces the first SSH host key with the one that `prepare` announced.
- `lockdown` closes root login. It refuses to run before `rotate`, and unless it is called through sudo from a `stadmin` login.
- `configure` writes the backup files and `stack.env`. It never overwrites an existing `stack.env` or a different backup public key.
- `check` reports the state and changes nothing.

Each SSH change is checked with `sshd -t` and `sshd -T` before the reload. If a check fails, the previous file returns and nothing is reloaded.

The first login needs no fingerprint comparison: the wizard generates the first host key locally and passes it to the server at creation. `prepare` announces the next key over the authenticated connection, the wizard stores it, and only then `rotate` puts it into effect. A dropped connection therefore never leaves a host the wizard does not know. The new key goes to `SINGLE_HOST_SSH_HOST_KEY`; its fingerprint belongs in `sshHostKeyFingerprint` of the signed configuration.

Ports that Docker publishes bypass `ufw`. The Hetzner firewall is therefore the outer boundary, and it limits port 22 to the Operator's address. A running deploy job opens its own [short-lived route](116-deployment-backup-status.md#route-of-the-deploy-job) with a separate token, which is stored before the first release. If that address changes after the API token is deleted, the Owner edits the firewall in the Hetzner console.

Routine work on the host:

- Ubuntu's security updates install themselves. The host never reboots by itself, so reboot it when `/var/run/reboot-required` exists.
- Docker's own repository is not part of the automatic updates. Update Docker by hand.
- On launch day, restart Caddy after the DNS change, so that it asks for the website's certificate at once.
- The backup writer key can lengthen a retention period but never shorten one. A stolen key could therefore run up storage costs, not delete an export.

## GitHub names it sets

All are set on the environment `single-host-preview`, never at repository level. The names come from [`deploy-single-host.yml`](../../.github/workflows/deploy-single-host.yml).

| Name                         | Kind     | Value                                 |
| ---------------------------- | -------- | ------------------------------------- |
| `SINGLE_HOST_SSH_PRIVATE_KEY` | secret   | private key of `stdeploy`             |
| `SINGLE_HOST_SSH_HOST_KEY`   | secret   | `ssh-ed25519 <base64>`                |
| `QUALIFICATION_READ_TOKEN`   | secret   | read-only token for one repository    |
| `SINGLE_HOST_SSH_HOST`       | variable | the server's IPv4 address             |
| `SINGLE_HOST_SSH_USER`       | variable | `stdeploy`                            |
| `DEPLOY_APPROVAL_PUBLIC_KEY` | variable | Ed25519 public PEM                    |
| `QUALIFICATION_REPOSITORY`   | variable | `owner/name`                          |
| `QUALIFICATION_COMMIT`       | variable | 40 lowercase hex characters           |

Each release produces the others, so the wizard does not set them: the secrets `DEPLOY_CONFIGURATION_JSON`, `DEPLOY_APPROVAL_JSON`, `DEPLOY_APPROVAL_SIGNATURE` and `MEASURED_CONFIGURATIONS_JSON`, and the variables `QUALITY_EXTRACTION`, `QUALITY_CONFIGURATION_FILE`, `QUALITY_ROOT` and `LOAD_REPORT`. [#116](116-deployment-backup-status.md) describes them.

## DNS

The zone stays at Cloudflare for launch. Nothing in the code, the deployment files or the workflows needs Scaleway DNS. The predecessor product still uses the domain, so moving the nameservers would put it at risk.

- Leave `api`, `www`, `docs`, the MX records, `apple-domain`, `google-site-verification`, `sig1._domainkey` and the root SPF record untouched.
- Add only new records, as "DNS only". Caddy on the host obtains the certificates.
- Mail is sent from `mail.<domain>`, the dedicated subdomain that ADR-0019 asks for. It has its own SPF record. If a sender ever needs the root domain, extend the one existing SPF record; a second one breaks both.
- The website record changes on launch day: an A record to the host, "DNS only", with the AAAA record removed. The first full activation needs this, because it checks valid certificates for both the app and the website name.
- The private service gets the new name `account.<domain>` on the same host. It does not touch `api.<domain>`, which the predecessor still uses.

## Keys

| Key                | Algorithm | Why this shape                                                                                                                                            |
| ------------------ | --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Deployment approval | Ed25519   | `apps/server/ops/deployment.mjs` verifies the signature with `verify(null, …)` and a base64 signature file, which is what `sign-approval.mjs` writes.      |
| Backup             | RSA-3072  | `apps/server/ops/backup.mjs` refuses a public key below 3072 bits and wraps with OAEP SHA-256.                                                            |

The wizard sends only the approval public key to GitHub. Neither private key is sent anywhere. Losing `backup-private.pem` makes every export unreadable, so the wizard reads back two copies, one on the stick and one in the password manager, and keeps an open item until both are right.

## Managed path

`--managed` keeps the original 13 stages for the environment `scalingo-paris-verification`. They matter again after the paid Plans Trigger. Their only changes are the DNS steps, which now name Cloudflare, and that a dry run opens no browser. [`deploy-scalingo.yml`](../../.github/workflows/deploy-scalingo.yml) reads the names that stage 10 sets.

| #   | Stage                    | The owner does                                                                                                   | Lands in                                                                 |
| --- | ------------------------ | ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| 1   | Preflight                | Checks tools and `gh` sign-in.                                                                                   | Nothing.                                                                 |
| 2 | Domain | Keeps `sourcetaster.com` (ADR-0020 amendment) in their own name, locks it. Renewed on 6 December 2026. | `DOMAIN` in the values file. |
| 3   | Support mailbox          | Creates a real mailbox for the legal notice.                                                                     | `SUPPORT_ADDRESS`.                                                       |
| 4   | Seller identity          | Types name, address, country, register and VAT details.                                                          | `SELLER_*`. They fill `apps/website/publication.json` later, by a human. |
| 5   | Scalingo                 | Creates the account, a Paris (`osc-fr1`) app and a deploy token.                                                 | `SCALINGO_APP_ID`, `SCALINGO_API_TOKEN`.                                 |
| 6   | Scalingo CLI pin         | Picks a release asset; the script downloads it, shows the SHA-256, and the owner compares it with the published checksum. | `SCALINGO_CLI_URL`, `SCALINGO_CLI_SHA256`.                               |
| 7   | Scaleway storage         | Creates a Paris bucket with versioning and Object Lock, and a narrowly scoped access key.                        | `BACKUP_BUCKET`, `BACKUP_ACCESS_KEY`, `BACKUP_SECRET_KEY`.               |
| 8   | Scaleway mail            | Adds the sending domain and its SPF, DKIM and DMARC records in the Cloudflare zone, creates SMTP credentials.                                          | `SMTP_USER`, `SMTP_PASSWORD`.                                            |
| 9   | Offline keys             | Moves the generated private keys to offline storage.                                                             | `offline-keys/`, `sign-approval.mjs`.                                    |
| 10  | GitHub environment       | Confirms; the script creates the environment and sets its secrets and variables.                                 | See the next table.                                                      |
| 11  | Stripe                   | Registers and verifies the account for the seller, copies the test key.                                          | `STRIPE_TEST_SECRET_KEY` (values file only).                             |
| 12  | Better Stack             | Creates the heartbeat monitor and status page.                                                                   | `HEARTBEAT_URL` (values file only).                                      |
| 13  | Browser developer stores | Registers the Chrome, Edge and Firefox developer accounts.                                                       | Nothing; unconfirmed ones are listed at the end.                         |

## The account service

The private service runs on the same host, so stages 7 and 9 also prepare its backup bucket (`SERVICE_BACKUP_BUCKET`) and its DNS record. The writer and restore keys cover both buckets: a Scaleway policy applies to a whole project, so separate keys in the same project would not separate anything. The service's own configuration files and signing keys are created with a script of the private repository.

## What was verified, and what was not

Checked on 28 December 2026:

- `bash -n` with macOS Bash 3.2, and ShellCheck on both scripts (again on 29 December). The remaining error, SC1087, is a false positive in the wizard library, which is byte-identical to the template.
- `--dry-run` of all three paths, with stubs in place of `gh`, `open` and `curl`. The single-host path called none of them.
- Part 1 against simulated endpoints: rerun after completion, Hetzner deferred, no server type available, a type that sells out during the order, a storage permission that applies late, failed key creation, failed storage check and Ctrl-C. Each rerun finished without a second server or bucket.
- `prepare` on an Ubuntu 24.04 image that still has the stock `ubuntu` account.
- Both parts as a real run against simulated Hetzner, Scaleway and GitHub endpoints, with a real SSH login to an Ubuntu 24.04 x86-64 container. A second `prepare` changed nothing. A connection lost during `rotate` was recovered by running part 2 again. An invalid SSH configuration was refused, and a conflicting one was rolled back.
- The bucket set-up and the backup job's own policy check against a local MinIO server.
- The first-boot data against the cloud-init schema.

Not verified:

- Every provider dashboard, and every call to the real Hetzner, Scaleway and GitHub APIs.
- The running firewall, the update timer, the Docker daemon and the SSH reload. They need systemd, which the container did not have. The `check` phase tests the first three on the real host.
- Whether the permission set `TransactionalEmailEmailSmtpCreate` is enough to send mail. If it is not, use `TransactionalEmailEmailFullAccess`.
- Scaleway prices on its own page, which refused automated access.

## What only the Owner can do

- Open and pay for the accounts, and keep the domain registered.
- Keep the offline keys and sign each release with the approval key.
- Sign the provider contracts and data processing agreements ([register](253-provider-register.md)).
- Approve the legal texts ([#257](257-lawyer-review-packet.md)). Until then `reviews.*` in `publication.json` stay null and the publication gate stays closed.
- For the managed path: pass Stripe verification, connect the bank account and register the browser developer accounts.

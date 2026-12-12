#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
set -euo pipefail

refuse() {
  printf '{"code":"deployment-refused","reason":"%s"}\n' "$1" >&2
  exit 78
}

[[ "${SSH_HOST:-}" =~ ^[a-zA-Z0-9][a-zA-Z0-9.-]*$ ]] || refuse ssh-configuration
[[ "${SSH_USER:-}" =~ ^[a-z_][a-z0-9_-]*$ ]] || refuse ssh-configuration
[[ -n "${SSH_PRIVATE_KEY:-}" ]] || refuse ssh-configuration
[[ "${SSH_HOST_KEY:-}" =~ ^ssh-ed25519\ [A-Za-z0-9+/]+={0,2}$ ]] || refuse host-key-fingerprint

umask 077
work=$(mktemp -d "$RUNNER_TEMP/single-host-ssh.XXXXXXXX")
trap 'rm -rf "$work"' EXIT
printf 'source-taster-preview %s\n' "$SSH_HOST_KEY" > "$work/known_hosts"
pinned=$(ssh-keygen -l -E sha256 -f "$work/known_hosts") || refuse host-key-fingerprint
approved=$(node -p 'JSON.parse(require("node:fs").readFileSync(process.env.OPS_DEPLOY_CONFIG)).sshHostKeyFingerprint')
read -r _ fingerprint _ <<< "$pinned"
[[ "$fingerprint" == "$approved" ]] || refuse host-key-fingerprint
printf '%s\n' "$SSH_PRIVATE_KEY" > "$work/identity"
unset SSH_PRIVATE_KEY

release=$(node --input-type=module - "$work" <<'JS'
import { readFileSync, writeFileSync } from "node:fs";

function refuse(reason) {
  console.error(JSON.stringify({code: "deployment-refused", reason}));
  process.exit(78);
}

const config = JSON.parse(readFileSync(process.env.OPS_DEPLOY_CONFIG));
const images = JSON.parse(readFileSync(process.env.RUNNER_TEMP + "/prepared/stack.json"));
const imageId = /^sha256:[a-f0-9]{64}$/;
if (!imageId.test(images.extractor) || images.extractor !== config.extraction.image) refuse("isolation");
if (!imageId.test(images.app) || config.stackDigest !== images.stackDigest) refuse("stack-digest");

const web = config.processes.web.environment;
const worker = config.processes.worker.environment;
const publication = JSON.parse(readFileSync("apps/website/publication.json"));
const websiteHost = publication.domain ? new URL(publication.domain).hostname : null;
if (web.SOURCE_TASTER_WEBSITE_MODE !== "publication" ||
    web.SOURCE_TASTER_WEBSITE_DIRECTORY !== "/app/apps/website/dist" ||
    web.SOURCE_TASTER_WEBSITE_HOST !== websiteHost ||
    (publication.paidPlansActive === true) !== (config.paidPlansActive === true))
  refuse("website-publication");
const keys = Object.keys(web).sort();
if (keys.length !== Object.keys(worker).length ||
    keys.some((key) => !Object.hasOwn(worker, key) || web[key] !== worker[key]))
  refuse("program-environment");

let programEnv = "";
for (const key of keys) {
  const value = web[key];
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) ||
      typeof value !== "string" || value.includes("'") || value.includes("\\") ||
      [...value].some((char) => char.charCodeAt(0) < 32))
    refuse("program-environment");
  programEnv += `${key}='${value}'\n`;
}
writeFileSync(process.argv[2] + "/program.env", programEnv);
console.log(images.app, images.extractor, config.stackDigest);
JS
)
read -r app extractor digest <<< "$release"
actual=$(node deploy/single-host/stack-digest.mjs --app "$app" --extractor "$extractor") || refuse stack-digest
[[ "$actual" == "$digest" ]] || refuse stack-digest

remote_script=$(cat deploy/single-host/activate-release.sh)
printf -v remote_command 'bash -c %q -- %q %q %q %q' \
  "$remote_script" /srv/source-taster "$app" "$extractor" "$digest"
tar -cf - \
  -C "$RUNNER_TEMP/prepared" images.tar \
  -C "$PWD/deploy/single-host" Caddyfile compose.yaml extractor-seccomp.json stack-digest.mjs \
  -C "$work" program.env |
  ssh -F /dev/null -T -i "$work/identity" \
    -o BatchMode=yes -o IdentitiesOnly=yes -o ForwardAgent=no \
    -o StrictHostKeyChecking=yes -o UpdateHostKeys=no -o HostKeyAlgorithms=ssh-ed25519 \
    -o HostKeyAlias=source-taster-preview -o GlobalKnownHostsFile=/dev/null \
    -o UserKnownHostsFile="$work/known_hosts" \
    -l "$SSH_USER" "$SSH_HOST" "$remote_command"

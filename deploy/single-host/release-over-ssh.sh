#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
set -euo pipefail

refuse() {
  printf '{"code":"deployment-refused","reason":"%s"}\n' "$1" >&2
  exit 78
}

# Without an argument: a verification release from this checkout. `service`: the
# combined release of an overlay in SERVICE_STACK_DIR (absolute path) on top of
# the verification release that the signed service configuration names. `route`:
# only prove that this machine reaches the host, and that nobody does afterwards.
mode=${1:-verification}
[[ "$mode" == verification || "$mode" == service || "$mode" == route ]] || refuse mode

[[ "${SSH_HOST:-}" =~ ^[a-zA-Z0-9][a-zA-Z0-9.-]*$ ]] || refuse ssh-configuration
[[ "${SSH_USER:-}" =~ ^[a-z_][a-z0-9_-]*$ ]] || refuse ssh-configuration
[[ -n "${SSH_PRIVATE_KEY:-}" ]] || refuse ssh-configuration
[[ "${SSH_HOST_KEY:-}" =~ ^ssh-ed25519\ [A-Za-z0-9+/]+={0,2}$ ]] || refuse host-key-fingerprint
# A job of GitHub Actions has no other route than the one it opens itself.
[[ -n "${HCLOUD_TOKEN:-}" || "${GITHUB_ACTIONS:-}" != true ]] || refuse ssh-route

umask 077
work=$(mktemp -d "$RUNNER_TEMP/single-host-ssh.XXXXXXXX")
scripts=$PWD/deploy/single-host
# With HCLOUD_TOKEN, port 22 is open to this machine only while the script runs
# (#477). Without it, the caller already has a route to the host.
opened=false
route() { node "$scripts/release-route.mjs" "$1" || return 1; }
clean_up() {
  rm -rf "$work"
  if [[ "$opened" == true ]] && ! route close; then
    # The outcome of the release stands, but somebody has to look at the firewall.
    echo '::error::The deploy route may still be open. Run the route check, or empty the deploy firewall by hand.' >&2
  fi
}
trap clean_up EXIT
open_route() {
  if [[ -n "${HCLOUD_TOKEN:-}" ]]; then
    opened=true
    route open || refuse ssh-route
  fi
}
printf 'source-taster-preview %s\n' "$SSH_HOST_KEY" > "$work/known_hosts"
pinned=$(ssh-keygen -l -E sha256 -f "$work/known_hosts") || refuse host-key-fingerprint
read -r _ fingerprint _ <<< "$pinned"
if [[ "$mode" != route ]]; then
  approved=$(node -p 'JSON.parse(require("node:fs").readFileSync(process.env.OPS_DEPLOY_CONFIG)).sshHostKeyFingerprint')
  [[ "$fingerprint" == "$approved" ]] || refuse host-key-fingerprint
fi
printf '%s\n' "$SSH_PRIVATE_KEY" > "$work/identity"
unset SSH_PRIVATE_KEY

on_host() {
  ssh -F /dev/null -T -i "$work/identity" \
    -o BatchMode=yes -o IdentitiesOnly=yes -o ForwardAgent=no \
    -o ConnectTimeout=30 -o ServerAliveInterval=15 -o ServerAliveCountMax=8 \
    -o StrictHostKeyChecking=yes -o UpdateHostKeys=no -o HostKeyAlgorithms=ssh-ed25519 \
    -o HostKeyAlias=source-taster-preview -o GlobalKnownHostsFile=/dev/null \
    -o UserKnownHostsFile="$work/known_hosts" \
    -l "$SSH_USER" "$SSH_HOST" "$1"
}

if [[ "$mode" == route ]]; then
  [[ -n "${HCLOUD_TOKEN:-}" ]] || refuse ssh-route
  # Also ends a route that a stopped job left open.
  route close && route closed || refuse ssh-route-open
  open_route
  on_host true </dev/null || refuse ssh-login
  route close && opened=false && route closed || refuse ssh-route-open
  printf '{"code":"deployment-route-verified","hostKey":"%s"}\n' "$fingerprint"
  exit
fi

if [[ "$mode" == service ]]; then
  release=$(node --input-type=module <<'JS'
import { readFileSync } from "node:fs";
const config = JSON.parse(readFileSync(process.env.OPS_DEPLOY_CONFIG));
const prepared = JSON.parse(readFileSync(process.env.RUNNER_TEMP + "/prepared/release.json"));
const digest = /^sha256:[a-f0-9]{64}$/;
if (!digest.test(config.stackDigest) || !digest.test(config.serviceImage) || !digest.test(config.serviceStackDigest) ||
    !/^[a-f0-9]{64}$/.test(config.verificationConfigSha256) ||
    prepared.service !== config.serviceImage || prepared.serviceStackDigest !== config.serviceStackDigest) {
  console.error(JSON.stringify({code: "deployment-refused", reason: "service-stack-digest"}));
  process.exit(78);
}
console.log(config.stackDigest, config.verificationConfigSha256, config.serviceImage, config.serviceStackDigest);
JS
)
  read -r -a arguments <<< "$release"
  actual=$(node "$scripts/stack-digest.mjs" --stack "${arguments[0]}" --service "${arguments[2]}" \
    --service-dir "$SERVICE_STACK_DIR") || refuse service-stack-digest
  [[ "$actual" == "${arguments[3]}" ]] || refuse service-stack-digest
  mkdir "$work/service"
  cp "$SERVICE_STACK_DIR/Caddyfile" "$SERVICE_STACK_DIR/compose.yaml" "$work/service/"
  archive=(-C "$RUNNER_TEMP/prepared" service.tar
    -C "$work" service/Caddyfile service/compose.yaml)
else
  release=$(node --input-type=module - "$work" <<'JS'
import { createHash } from "node:crypto";
import { copyFileSync, readFileSync, writeFileSync } from "node:fs";

function refuse(reason) {
  console.error(JSON.stringify({code: "deployment-refused", reason}));
  process.exit(78);
}

const configBytes = readFileSync(process.env.OPS_DEPLOY_CONFIG);
const config = JSON.parse(configBytes);
const configSha256 = createHash("sha256").update(configBytes).digest("hex");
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
// Without its key, OpenAlex runs on a far smaller allowance and nothing says so.
for (const source of ["OPENALEX", "GOOGLEBOOKS"]) {
  const apiKey = web[`SOURCE_TASTER_${source}_API_KEY`]?.trim();
  if (web[`SOURCE_TASTER_${source}_ENABLED`] === "true" && (!apiKey || apiKey.startsWith("REQUIRES_")))
    refuse("source-key");
}
writeFileSync(process.argv[2] + "/program.env", programEnv);

// The guard recomputed the qualification record from the signed configuration.
// Its receipt, not the file next to it, says which bytes the host must hold.
const receipt = JSON.parse(readFileSync(process.env.RUNNER_TEMP + "/deployment-receipt.json"));
if (receipt.complete !== true || receipt.configSha256 !== configSha256) refuse("receipt");
let qualification = "-";
if (receipt.profile !== "public-preview") {
  qualification = receipt.qualificationSha256;
  const record = process.env.RUNNER_TEMP + "/qualification.json";
  if (!/^[a-f0-9]{64}$/.test(qualification) ||
      createHash("sha256").update(readFileSync(record)).digest("hex") !== qualification)
    refuse("qualification-record");
  copyFileSync(record, process.argv[2] + "/qualification.json");
}
console.log(config.stackDigest, configSha256, images.app, images.extractor, qualification);
JS
)
  read -r -a arguments <<< "$release"
  actual=$(node "$scripts/stack-digest.mjs" --app "${arguments[2]}" --extractor "${arguments[3]}") || refuse stack-digest
  [[ "$actual" == "${arguments[0]}" ]] || refuse stack-digest
  archive=(-C "$RUNNER_TEMP/prepared" app.tar extractor.tar
    -C "$scripts" Caddyfile compose.yaml extractor-seccomp.json stack-digest.mjs
    image-identity.sh operational-probe.mjs activate-release.sh
    -C "$work" program.env)
  if [[ "${arguments[4]}" != - ]]; then archive+=(qualification.json); fi
fi

remote_script=$(cat "$scripts/activate-release.sh")
printf -v remote_command '%q ' bash -c "$remote_script" -- "$mode" /srv/source-taster "${arguments[@]}"
open_route
tar -cf - "${archive[@]}" | on_host "$remote_command"

#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
set -euo pipefail

refuse() {
  printf '{"code":"deployment-refused","reason":"%s"}\n' "$1" >&2
  exit 78
}

# verification <root> <stack digest> <config SHA-256> <app ID> <extractor ID>
# service      <root> <stack digest> <config SHA-256> <service ID> <combined digest>
#
# The first two values identify the signed verification release in both modes. A
# service release adds its overlay and image to that release, which is already
# on the host, and activates both together.
mode=$1
root=$2
expected_digest=$3
config_sha256=$4
umask 077
exec 9>"$root/releases/.deploy.lock"
flock -n 9 || refuse host-busy
test -r "$root/stack.env"

release=$(mktemp -d "$root/releases/release.XXXXXXXX")
retain=false
trap 'if [[ "$retain" == false ]]; then rm -rf "$release"; fi' EXIT
if [[ "$mode" == service ]]; then
  service=$5
  expected_service_digest=$6
  base="$root/verification"
  read -r app extractor base_config_sha256 < "$base/identity" || refuse verification-release
  [[ "$base_config_sha256" == "$config_sha256" ]] || refuse verification-release
  tar -xf - -C "$release" images.tar service/Caddyfile service/compose.yaml operational-probe.mjs
  cp "$base"/{Caddyfile,compose.yaml,extractor-seccomp.json,stack-digest.mjs,program.env,identity} "$release/"
  chmod 0644 "$release/service/Caddyfile"
else
  app=$5
  extractor=$6
  tar -xf - -C "$release" images.tar Caddyfile compose.yaml extractor-seccomp.json stack-digest.mjs program.env
  printf '%s %s %s\n' "$app" "$extractor" "$config_sha256" > "$release/identity"
fi
# These public files are bind-mounted into containers with different UIDs.
chmod 0644 "$release/Caddyfile" "$release/extractor-seccomp.json"

docker load -i "$release/images.tar" >&2
rm "$release/images.tar"
loaded_app=$(docker image inspect --format '{{.Id}}' "$app") || refuse stack-digest
loaded_extractor=$(docker image inspect --format '{{.Id}}' "$extractor") || refuse isolation
[[ "$loaded_extractor" == "$extractor" ]] || refuse isolation
actual=$(node "$release/stack-digest.mjs" --app "$loaded_app" --extractor "$loaded_extractor") || refuse stack-digest
[[ "$actual" == "$expected_digest" ]] || refuse stack-digest

compose_environment=(
  "PATH=$PATH" "HOME=$HOME"
  "SOURCE_TASTER_APP_IMAGE=$loaded_app"
  "SOURCE_TASTER_DOCUMENT_IMAGE=$loaded_extractor"
  "SOURCE_TASTER_PROGRAM_ENV=$release/program.env"
)
compose_files=(-f "$release/compose.yaml")
if [[ "$mode" == service ]]; then
  loaded_service=$(docker image inspect --format '{{.Id}}' "$service") || refuse service-stack-digest
  actual=$(node "$release/stack-digest.mjs" --stack "$expected_digest" \
    --service "$loaded_service" --service-dir "$release/service") || refuse service-stack-digest
  [[ "$actual" == "$expected_service_digest" ]] || refuse service-stack-digest
  website=$(sed -n "s/^SOURCE_TASTER_WEBSITE_HOST='\(.*\)'\$/\1/p" "$release/program.env")
  compose_environment+=(
    "SOURCE_TASTER_SERVICE_IMAGE=$loaded_service"
    "SOURCE_TASTER_SERVICE_STACK_DIR=$release/service"
    "SOURCE_TASTER_APP_SITE=app.$website"
  )
  compose_files+=(-f "$release/service/compose.yaml")
fi
compose() {
  env -i "${compose_environment[@]}" \
    docker compose --project-name source-taster --env-file "$root/stack.env" "${compose_files[@]}" "$@"
}

# Read only the website name from rendered Compose and confirm the signed program
# values, including those also fixed in the Compose file. A combined stack also
# needs a third, distinct service name, and uses each single name as the
# internal alias of the proxy. Never log the render.
sites=$(compose config --format json | node --input-type=module -e '
  import { readFileSync } from "node:fs";
  const { services } = JSON.parse(readFileSync(0));
  for (const line of readFileSync(process.argv[1], "utf8").trimEnd().split("\n")) {
    const equals = line.indexOf("=");
    const key = line.slice(0, equals);
    const value = line.slice(equals + 2, -1);
    for (const service of [services.web, services.worker]) {
      // Compose escapes dollar signs when rendering a model for reuse.
      if (service.environment[key]?.replaceAll("$$", () => "$") !== value)
        process.exit(78);
    }
  }
  const website = services.web.environment.SOURCE_TASTER_WEBSITE_HOST;
  const sites = services.proxy.environment.SOURCE_TASTER_SITE.split(",").map((site) => site.trim());
  if (!website || sites.length !== 2 || !sites.includes(website) || !sites.includes(`app.${website}`))
    process.exit(78);
  if (process.argv[2] === "service") {
    const app = `app.${website}`;
    const service = services.proxy.environment.SOURCE_TASTER_SERVICE_SITE;
    const aliases = Object.values(services.proxy.networks ?? {}).flatMap((network) => network?.aliases ?? []);
    if (!service || [app, website].includes(service.toLowerCase()) ||
        ![app, service].every((name) => aliases.includes(name)) ||
        !aliases.every((name) => [app, website, service].includes(name)))
      process.exit(78);
    console.log(website, service);
  } else console.log(website);
' "$release/program.env" "$mode") || refuse program-environment
read -r site service_site <<< "$sites"
for name in "$site" ${service_site:+"$service_site"}; do
  [[ "$name" =~ ^[a-zA-Z0-9][a-zA-Z0-9.-]*$ ]] || refuse proxy-configuration
done

point() {
  node -e 'const fs = require("node:fs"); const [release, link] = process.argv.slice(1); fs.symlinkSync(release, release + "/link"); fs.renameSync(release + "/link", link);' "$release" "$1"
}

# Once a combined release has started, applying the public files alone would stop
# the service. A verification release is then only made available, verified, to
# the service release that activates both.
if [[ "$mode" == verification && -e "$root/combined" ]]; then
  retain=true
  point "$root/verification"
  echo '{"code":"deployment-staged","next":"service-release"}'
  exit 0
fi

# Compose may already have mounted these files if it fails partway through.
retain=true
if [[ "$mode" == service ]]; then touch "$root/combined"; fi
compose up --detach --wait --wait-timeout 180 --no-build >&2
resolve_locally=true
probe() {
  local status resolve=()
  if [[ "$resolve_locally" == true ]]; then resolve=(--resolve "$1:443:127.0.0.1"); fi
  status=$(curl --fail --silent --show-error --noproxy '*' \
    --retry 12 --retry-all-errors --retry-max-time 120 --max-time 10 \
    ${resolve[@]+"${resolve[@]}"} --output /dev/null --write-out '%{http_code}' \
    "https://$1$2") || refuse "$4"
  [[ "$status" == "$3" ]] || refuse "$4"
}
probe "app.$site" /health/ready 200 readiness
probe "app.$site" / 200 readiness
probe "$site" / 302 website-publication
for language in en de; do
  for document in legal-notice privacy terms withdrawal; do
    probe "$site" "/$language/$document/" 200 website-publication
  done
done
if [[ "$mode" == service ]]; then
  probe "$service_site" /health/ready 200 service-readiness
  # Again through public DNS, as a visitor reaches the three names.
  resolve_locally=false
  probe "app.$site" /health/ready 200 public-tls
  probe "$site" / 302 public-tls
  probe "$service_site" /health/ready 200 public-tls
  node "$release/operational-probe.mjs" "https://app.$site" "https://$service_site" >&2 ||
    refuse operational-probe
  # A sign-in needs a readable mailbox, which the host does not have.
  echo '{"code":"deployment-verified","signIn":"not-run"}'
else
  point "$root/verification"
fi
point "$root/current"

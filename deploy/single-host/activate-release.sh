#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
set -euo pipefail

refuse() {
  printf '{"code":"deployment-refused","reason":"%s"}\n' "$1" >&2
  exit 78
}

root=$1
app=$2
extractor=$3
expected_digest=$4
umask 077
exec 9>"$root/releases/.deploy.lock"
flock -n 9 || refuse host-busy
test -r "$root/stack.env"

release=$(mktemp -d "$root/releases/release.XXXXXXXX")
retain=false
trap 'if [[ "$retain" == false ]]; then rm -rf "$release"; fi' EXIT
tar -xf - -C "$release" images.tar Caddyfile compose.yaml extractor-seccomp.json stack-digest.mjs program.env
# These public files are bind-mounted into containers with different UIDs.
chmod 0644 "$release/Caddyfile" "$release/extractor-seccomp.json"

docker load -i "$release/images.tar" >&2
rm "$release/images.tar"
loaded_app=$(docker image inspect --format '{{.Id}}' "$app") || refuse stack-digest
loaded_extractor=$(docker image inspect --format '{{.Id}}' "$extractor") || refuse isolation
[[ "$loaded_extractor" == "$extractor" ]] || refuse isolation
actual=$(node "$release/stack-digest.mjs" --app "$loaded_app" --extractor "$loaded_extractor") || refuse stack-digest
[[ "$actual" == "$expected_digest" ]] || refuse stack-digest

compose() {
  env -i PATH="$PATH" HOME="$HOME" \
    SOURCE_TASTER_APP_IMAGE="$loaded_app" \
    SOURCE_TASTER_DOCUMENT_IMAGE="$loaded_extractor" \
    SOURCE_TASTER_PROGRAM_ENV="$release/program.env" \
    docker compose --project-name source-taster --env-file "$root/stack.env" -f "$release/compose.yaml" "$@"
}

# Read only the website name from rendered Compose and confirm the signed program
# values, including those also fixed in the Compose file. Never log the render.
site=$(compose config --format json | node --input-type=module -e '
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
  console.log(website);
' "$release/program.env") || refuse program-environment
[[ "$site" =~ ^[a-zA-Z0-9][a-zA-Z0-9.-]*$ ]] || refuse proxy-configuration

# Compose may already have mounted these files if it fails partway through.
retain=true
compose up --detach --wait --wait-timeout 180 --no-build >&2
probe() {
  local status
  status=$(curl --fail --silent --show-error --noproxy '*' \
    --retry 12 --retry-all-errors --retry-max-time 120 --max-time 10 \
    --resolve "$1:443:127.0.0.1" --output /dev/null --write-out '%{http_code}' \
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
node -e 'const fs = require("node:fs"); const [release, root] = process.argv.slice(1); fs.symlinkSync(release, release + "/current-link"); fs.renameSync(release + "/current-link", root + "/current");' "$release" "$root"

#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# Runs on the single host. See docs/implementation/116-deployment-backup-status.md.
#
# Over SSH, with the release archive on standard input:
#   verification <root> <stack digest> <config SHA-256> <app> <extractor> <qualification SHA-256 or ->
#   service      <root> <stack digest> <config SHA-256> <service> <combined digest>
#
# By the Operator on the host, from the directory of the started release:
#   confirm <root>                    probe the started release and promote it
#   recover <root> current|previous   start that verified release again
#   compose <root> <pointer> <arg>... run Docker Compose for the release a pointer names
#
# Images are named by their identity (image-identity.sh). In service mode the
# first two values name the signed verification release that is already on the
# host; the service release adds its overlay and image and starts both together.
#
# Pointers below <root>:
#   verification  the last verification release that passed its checks
#   started       the release whose containers were started last
#   current       the last release that passed every probe
#   previous      the release that was current before it
set -euo pipefail

started=false
refuse() {
  printf '{"code":"deployment-refused","reason":"%s"}\n' "$1" >&2
  if [[ "$started" == true ]]; then
    printf '{"code":"deployment-left-running","release":"%s"}\n' "${release##*/}" >&2
    if [[ -e "$root/current" ]]; then
      echo "Return to the last verified release: bash $root/started/activate-release.sh recover $root current" >&2
    fi
  fi
  exit 78
}

mode=$1
root=$2
shift 2
umask 077
test -r "$root/stack.env"

pointer() { readlink "$root/$1" 2>/dev/null; }
point() {
  node -e 'const fs = require("node:fs"); const [target, link] = process.argv.slice(1); const next = link + ".next"; fs.rmSync(next, { force: true }); fs.symlinkSync(target, next); fs.renameSync(next, link);' "$2" "$root/$1"
}

# Every value that belongs to one release comes from its own release.env, which
# is read after the shared stack.env and therefore wins over it.
compose() {
  local dir=$1 files
  shift
  files=(-f "$dir/compose.yaml")
  if [[ -d "$dir/service" ]]; then files+=(-f "$dir/service/compose.yaml"); fi
  env -i "PATH=$PATH" "HOME=$HOME" docker compose --project-name source-taster \
    --env-file "$root/stack.env" --env-file "$dir/release.env" "${files[@]}" "$@"
}

if [[ "$mode" == compose ]]; then
  release=$(pointer "$1") || refuse release
  shift
  compose "$release" "$@"
  exit
fi

exec 9>"$root/releases/.deploy.lock"
flock -n 9 || refuse host-busy

# A value of the identity or release.env file of a release.
identity() { sed -n "s/^$2 //p" "$1/identity"; }
setting() { sed -n "s/^$2=//p" "$1/release.env"; }
sha256() {
  node -e 'console.log(require("node:crypto").createHash("sha256").update(require("node:fs").readFileSync(process.argv[1])).digest("hex"))' "$1"
}

# Recomputes everything the approval bound, from the files and the images that
# Compose will use.
verify_release() {
  local dir=$1 app extractor service stack
  [[ "$(sha256 "$dir/program.env")" == "$(identity "$dir" program)" ]] || refuse program-environment
  if [[ "$(identity "$dir" qualification)" != - ]]; then
    [[ "$(sha256 "$dir/qualification.json")" == "$(identity "$dir" qualification)" ]] || refuse qualification-record
  fi
  app=$(bash "$dir/image-identity.sh" "$(setting "$dir" SOURCE_TASTER_APP_IMAGE)") || refuse stack-digest
  extractor=$(bash "$dir/image-identity.sh" "$(setting "$dir" SOURCE_TASTER_DOCUMENT_IMAGE)") || refuse isolation
  [[ "$extractor" == "$(identity "$dir" extractor)" ]] || refuse isolation
  stack=$(node "$dir/stack-digest.mjs" --dir "$dir" --app "$app" --extractor "$extractor") || refuse stack-digest
  [[ "$stack" == "$(identity "$dir" stack)" ]] || refuse stack-digest
  if [[ -d "$dir/service" ]]; then
    service=$(bash "$dir/image-identity.sh" "$(setting "$dir" SOURCE_TASTER_SERVICE_IMAGE)") || refuse service-stack-digest
    stack=$(node "$dir/stack-digest.mjs" --stack "$stack" --service "$service" --service-dir "$dir/service") || refuse service-stack-digest
    [[ "$stack" == "$(identity "$dir" combined)" ]] || refuse service-stack-digest
  fi
}

# Reads names and commands from rendered Compose and confirms the signed program
# values, including those also fixed in the Compose file. A combined stack also
# needs a third, distinct service name, and uses each single name as the
# internal alias of the proxy. Never log the render: it holds the passwords.
describe() {
  compose "$1" config --format json | node --input-type=module -e '
  import { existsSync, readFileSync } from "node:fs";
  const dir = process.argv[1];
  const { services } = JSON.parse(readFileSync(0));
  for (const line of readFileSync(`${dir}/program.env`, "utf8").trimEnd().split("\n")) {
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
  console.log(`site ${website}`);
  if (existsSync(`${dir}/service`)) {
    const app = `app.${website}`;
    const service = services.proxy.environment.SOURCE_TASTER_SERVICE_SITE;
    const aliases = Object.values(services.proxy.networks ?? {}).flatMap((network) => network?.aliases ?? []);
    if (!service || [app, website].includes(service.toLowerCase()) ||
        ![app, service].every((name) => aliases.includes(name)) ||
        !aliases.every((name) => [app, website, service].includes(name)))
      process.exit(78);
    console.log(`service ${service}`);
  }
  const databases = new Set();
  for (const [name, { command, environment, restart }] of Object.entries(services)) {
    if (restart === "unless-stopped") console.log(`running ${name}`);
    if (environment?.DATABASE_URL) databases.add(new URL(environment.DATABASE_URL).pathname.slice(1));
    // By convention the command of a backup service accepts --once.
    if (/(^|-)backup$/.test(name)) console.log(`backup ${[name, ...(command ?? []), "--once"].join(" ")}`);
  }
  for (const name of databases) console.log(`database ${name}`);
' "$1"
}
fact() { sed -n "s/^$1 //p" <<< "$2"; }

# A failed release or a full disk can leave PostgreSQL stopped. Everything below
# asks it, with the files that it was started with last.
database_up() {
  local dir
  dir=$(pointer started) || return 0
  compose "$dir" up --detach --wait --wait-timeout 60 --no-build postgres </dev/null >&2
}

# The applied migrations of every database of a release, and the version of each
# queue schema, which pg-boss migrates itself when a program starts. A migration
# that failed partway appears as "unfinished".
schema() {
  local dir=$1 database
  for database in $(fact database "$2"); do
    echo "database $database"
    compose "$dir" exec -T postgres psql --username postgres --dbname "$database" \
      --no-psqlrc --tuples-only --no-align --set ON_ERROR_STOP=1 <<'SQL' || return 1
SELECT format($q$SELECT CASE WHEN finished_at IS NULL THEN 'unfinished ' ELSE '' END || migration_name, checksum FROM %I._prisma_migrations WHERE rolled_back_at IS NULL ORDER BY migration_name$q$, table_schema)
FROM information_schema.tables WHERE table_name = '_prisma_migrations' ORDER BY table_schema \gexec
SELECT format('SELECT %L, version FROM %I.version', table_schema, table_schema)
FROM information_schema.tables WHERE table_name = 'version' AND table_schema LIKE '%\_boss' ORDER BY table_schema \gexec
SQL
  done
}

# Prisma applies nothing to a database with a failed migration, so neither an
# old nor a corrected release can start before the Operator has settled it.
refuse_failed_migration() {
  if grep '^unfinished ' <<< "$1" >&2; then refuse migration-failed; fi
}

# Migrations have no way back, so a verified release may be replaced only after
# a fresh off-site backup of each database, taken by its own running program.
back_up() {
  local dir=$1 facts name command
  facts=$(describe "$dir") || return 1
  while read -r name command; do
    [[ -n "$name" ]] || continue
    # shellcheck disable=SC2086 # the command is a word list
    compose "$dir" run --rm --no-deps -T "$name" $command </dev/null >&2 || return 1
  done <<< "$(fact backup "$facts")"
}
back_up_before_migrations() {
  local current running live
  running=$(pointer started) || return 0
  database_up || refuse database
  # An unreadable schema is no reason to stop a release that may repair it, but
  # a failed migration in the part that was read is.
  live=$(schema "$running" "$(describe "$running")") || true
  refuse_failed_migration "$live"
  if back_up "$running"; then return; fi
  if ! current=$(pointer current); then
    # Before the first release passed its probes, nobody had an Account here.
    [[ ! -e "$root/served" ]] || refuse backup
    echo '{"code":"backup-skipped","reason":"no-verified-release"}' >&2
    return
  fi
  # The running release failed its own backup; the last verified one may not.
  if [[ "$current" == "$running" ]] || ! back_up "$current"; then refuse backup; fi
}

containers() {
  local ids
  ids=$(docker ps --all --quiet --no-trunc --filter label=com.docker.compose.project=source-taster) || return 1
  # shellcheck disable=SC2086 # one argument per container
  docker inspect --format '{{index .Config.Labels "com.docker.compose.service"}} {{.State.Status}} {{.RestartCount}} {{.State.StartedAt}}' $ids | sort
}
# Every long-running service runs, and none restarted since the first look.
steady() {
  local name now
  now=$(containers) || refuse container-state
  for name in $(fact running "$facts"); do
    if ! grep -q "^$name running " <<< "$now" ||
      [[ "$(grep "^$name " <<< "$now")" != "$(grep "^$name " <<< "$1")" ]]; then
      printf '{"code":"container-unsteady","service":"%s"}\n' "$name" >&2
      refuse container-state
    fi
  done
}

probe() {
  local status resolve=()
  if [[ "$resolve_locally" == true ]]; then resolve=(--resolve "$1:443:127.0.0.1"); fi
  status=$(curl --fail --silent --show-error --noproxy '*' \
    --retry 12 --retry-all-errors --retry-max-time 120 --max-time 10 \
    ${resolve[@]+"${resolve[@]}"} --output /dev/null --write-out '%{http_code}' \
    "https://$1$2") || refuse "$4"
  [[ "$status" == "$3" ]] || refuse "$4"
}

# Deletes releases that no pointer names, and images that no kept release uses.
# Only images this script loaded are considered.
prune() {
  local dir keep="" image images
  for dir in verification started current previous; do keep+=" $(pointer "$dir" || true)"; done
  for dir in "$root"/releases/release.*; do
    if [[ -d "$dir" && " $keep " != *" $dir "* ]]; then rm -rf "$dir"; fi
  done
  test -e "$root/releases/images" || return 0
  images=$(sort -u "$root/releases/images")
  for image in $images; do
    if grep -qsF "=$image" "$root"/releases/release.*/release.env ||
      { docker image inspect "$image" >/dev/null 2>&1 && ! docker image rm "$image" >/dev/null 2>&1; }; then
      echo "$image"
    fi
  done > "$root/releases/images.next"
  mv "$root/releases/images.next" "$root/releases/images"
}

outcome() {
  printf '{"code":"%s","release":"%s","stack":"%s","combined":"%s"%s}\n' "$1" "${release##*/}" \
    "$(identity "$release" stack)" "$(identity "$release" combined)" "${2:-}"
}

# Probes the started release and promotes it. The configuration of a normal
# release may still wait for its activation; only `confirm` insists on it.
finish() {
  local before site service_site status old now
  before=$(containers) || refuse container-state
  site=$(fact site "$facts")
  service_site=$(fact service "$facts")
  resolve_locally=true
  probe "app.$site" /health/ready 200 readiness
  probe "app.$site" / 200 readiness
  probe "$site" / 302 website-publication
  for language in en de; do
    for document in legal-notice privacy terms withdrawal; do
      probe "$site" "/$language/$document/" 200 website-publication
    done
  done
  # A worker reports itself for up to 30 seconds after it died, so a program
  # that restarts in a loop can answer every probe. Look again after that time.
  sleep 40
  steady "$before"
  if [[ -n "$service_site" ]]; then
    probe "$service_site" /health/ready 200 service-readiness
    # Again through public DNS, as a visitor reaches the three names.
    resolve_locally=false
    probe "app.$site" /health/ready 200 public-tls
    probe "$site" / 302 public-tls
    probe "$service_site" /health/ready 200 public-tls
    status=0
    node "$release/operational-probe.mjs" "https://app.$site" "https://$service_site" >&2 || status=$?
    steady "$before"
    if [[ "$status" == 3 && "$(identity "$release" qualification)" != - ]]; then
      # New Checks wait for the Measured configuration of this release. From here
      # on an Operator can exist, whichever command got this far.
      touch "$root/served"
      [[ "$1" != confirm ]] || refuse configuration-not-active
      outcome deployment-activation-pending ',"next":"activate-configuration-then-confirm"'
      return
    fi
    [[ "$status" == 0 ]] || refuse operational-probe
  fi
  schema "$release" "$facts" > "$release/schema.next" || refuse schema
  mv "$release/schema.next" "$release/schema"
  if [[ ! -d "$release/service" ]]; then point verification "$release"; fi
  old=$(pointer current || true)
  if [[ "$old" != "$release" ]]; then
    if [[ -n "$old" ]]; then point previous "$old"; fi
    point current "$release"
  fi
  prune
  # A sign-in needs a readable mailbox, which the host does not have.
  outcome deployment-verified ',"signIn":"not-run"'
}

start() {
  started=true
  if [[ -d "$release/service" ]]; then touch "$root/combined"; fi
  point started "$release"
  compose "$release" up --detach --wait --wait-timeout 180 --no-build </dev/null >&2 || refuse start
}

case "$mode" in
  confirm | recover)
    target=started
    if [[ "$mode" == recover ]]; then
      target=${1:-}
      [[ "$target" == current || "$target" == previous ]] || refuse mode
    fi
    release=$(pointer "$target") && [[ -d "$release" ]] || refuse release
    if [[ -e "$root/combined" && ! -d "$release/service" ]]; then refuse release; fi
    verify_release "$release"
    facts=$(describe "$release") || refuse program-environment
    if [[ "$mode" == recover ]]; then
      # An older program never runs on a newer schema: nothing proves that it can.
      database_up || refuse database
      live=$(schema "$release" "$facts") || refuse schema
      refuse_failed_migration "$live"
      [[ "$live" == "$(cat "$release/schema")" ]] || refuse schema-changed
      start
    else
      started=true
    fi
    finish "$mode"
    exit
    ;;
  verification | service) ;;
  *) refuse mode ;;
esac

stack=$1
config=$2
release=$(mktemp -d "$root/releases/release.XXXXXXXX")
retain=false
trap 'if [[ "$retain" == false ]]; then rm -rf "$release"; fi' EXIT
if [[ "$mode" == service ]]; then
  base=$(pointer verification) || refuse verification-release
  [[ "$(identity "$base" config)" == "$config" && "$(identity "$base" stack)" == "$stack" ]] || refuse verification-release
  tar -xf - -C "$release" service.tar service/Caddyfile service/compose.yaml
  cp "$base"/{Caddyfile,compose.yaml,extractor-seccomp.json,stack-digest.mjs,image-identity.sh,operational-probe.mjs,activate-release.sh,program.env} "$release/"
  if [[ "$(identity "$base" qualification)" != - ]]; then cp "$base/qualification.json" "$release/"; fi
  grep -Ev '^(service|combined) ' "$base/identity" > "$release/identity"
  printf 'service %s\ncombined %s\n' "$3" "$4" >> "$release/identity"
  chmod 0644 "$release/service/Caddyfile"
else
  files=(app.tar extractor.tar Caddyfile compose.yaml extractor-seccomp.json stack-digest.mjs image-identity.sh operational-probe.mjs activate-release.sh program.env)
  if [[ "$5" != - ]]; then files+=(qualification.json); fi
  tar -xf - -C "$release" "${files[@]}"
  printf 'config %s\nstack %s\napp %s\nextractor %s\nqualification %s\nprogram %s\n' \
    "$config" "$stack" "$3" "$4" "$5" "$(sha256 "$release/program.env")" > "$release/identity"
fi
# These public files are bind-mounted into containers with different UIDs.
chmod 0644 "$release/Caddyfile" "$release/extractor-seccomp.json"
if [[ -e "$release/qualification.json" ]]; then chmod 0644 "$release/qualification.json"; fi

# The ID of a loaded image depends on the image store of this host. Find each
# image by its approved identity and use the local ID from here on.
# Each archive holds one image: the classic store lists only the last one of
# several images without a name in the index that the containerd store reads.
images=""
for archive in "$release"/*.tar; do
  loaded=$(docker load -i "$archive") || refuse images
  rm "$archive"
  reference=$(sed -nE 's/^Loaded image( ID)?: //p' <<< "$loaded")
  image=$(docker image inspect --format '{{.Id}}' "$reference") || refuse images
  echo "$image" >> "$root/releases/images"
  name=$(bash "$release/image-identity.sh" "$image") || refuse images
  images+="$name $image"$'\n'
done
local_image() { awk -v identity="$1" '$1 == identity { print $2; found = 1; exit } END { exit !found }' <<< "$images"; }

if [[ "$mode" == service ]]; then
  website=$(sed -n "s/^SOURCE_TASTER_WEBSITE_HOST='\(.*\)'\$/\1/p" "$release/program.env")
  [[ "$website" =~ ^[a-zA-Z0-9][a-zA-Z0-9.-]*$ ]] || refuse proxy-configuration
  app=$(setting "$base" SOURCE_TASTER_APP_IMAGE)
  extractor=$(setting "$base" SOURCE_TASTER_DOCUMENT_IMAGE)
  service=$(local_image "$3") || refuse service-stack-digest
else
  app=$(local_image "$3") || refuse stack-digest
  extractor=$(local_image "$4") || refuse isolation
fi
# An empty value matters: it switches off a value left in the shared stack.env.
qualification=$(identity "$release" qualification)
{
  echo "SOURCE_TASTER_APP_IMAGE=$app"
  echo "SOURCE_TASTER_DOCUMENT_IMAGE=$extractor"
  echo "SOURCE_TASTER_PROGRAM_ENV=$release/program.env"
  if [[ "$qualification" == - ]]; then
    printf 'SOURCE_TASTER_QUALIFICATION_FILE=\nSOURCE_TASTER_QUALIFICATION_SHA256=\n'
  else
    printf 'SOURCE_TASTER_QUALIFICATION_FILE=%s\nSOURCE_TASTER_QUALIFICATION_SHA256=%s\n' \
      "$release/qualification.json" "$qualification"
  fi
  if [[ "$mode" == service ]]; then
    echo "SOURCE_TASTER_SERVICE_IMAGE=$service"
    echo "SOURCE_TASTER_SERVICE_STACK_DIR=$release/service"
    echo "SOURCE_TASTER_APP_SITE=app.$website"
  fi
} > "$release/release.env"

verify_release "$release"
facts=$(describe "$release") || refuse program-environment
for name in $(fact site "$facts") $(fact service "$facts"); do
  [[ "$name" =~ ^[a-zA-Z0-9][a-zA-Z0-9.-]*$ ]] || refuse proxy-configuration
done

# The public program of the normal profile cannot serve a Check without the
# service, and once a combined release has started, the public files alone would
# stop the service. Such a verification release is only made available, verified,
# to the service release that starts both.
if [[ "$mode" == verification && ( "$qualification" != - || -e "$root/combined" ) ]]; then
  retain=true
  point verification "$release"
  prune
  outcome deployment-staged ',"next":"service-release"'
  exit
fi

back_up_before_migrations
# Compose may already have mounted these files if it fails partway through.
retain=true
start
finish "$mode"

#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# Hardens a fresh Ubuntu 24.04 LTS x86-64 server for the single-host stack
# (#258), following docs/implementation/468-single-operator-runbook.md.
# Every phase can be run again. scripts/owner-setup.sh pipes this file over SSH;
# by hand, copy it to the host and run it as root:
#
#   OPERATOR_KEY='ssh-ed25519 …' DEPLOY_KEY='ssh-ed25519 …' ./bootstrap-host.sh prepare
#   ./bootstrap-host.sh rotate      # after you noted the HOST_KEY that prepare prints
#   ./bootstrap-host.sh lockdown    # through sudo, from a new `stadmin` login
#   ./bootstrap-host.sh configure   # host files; see the variables in configure()
#   ./bootstrap-host.sh check       # read-only report, exit 1 on a failed check
#
# prepare keeps root's key login open. Only lockdown closes it, and lockdown
# refuses to run until it is called from a working operator login.
# shellcheck disable=SC1091,SC2329 # os-release is on the host; phases run by name
set -euo pipefail

ADMIN_USER=stadmin   # the Operator: sudo, no Docker group
DEPLOY_USER=stdeploy # the release workflow: Docker group, no sudo
# The app containers run as UID 1000 and read the mode-0600 host files, and
# Compose reads the same files as the deployment user. One UID serves both.
DEPLOY_UID=1000
NODE_VERSION=24.14.0
NODE_SHA256=41cd79bb7877c81605a9e68ec4c91547774f46a40c67a17e34d7179ef11729df
DOCKER_KEY_FINGERPRINT=9DC858229FC7DD38854AE2D88D81803C0EBFCD88
SSHD_DROPIN=/etc/ssh/sshd_config.d/00-source-taster.conf # first match wins in sshd
STATE=/var/lib/source-taster
NEXT_HOST_KEY=/etc/ssh/.source-taster-next

log() { printf '[bootstrap] %s\n' "$*"; }
die() { printf '[bootstrap] ERROR: %s\n' "$*" >&2; exit 1; }
has_systemd() { [[ -d /run/systemd/system ]]; }

require_host() {
  [[ $EUID -eq 0 ]] || die "run as root"
  local id version
  id=$(. /etc/os-release && printf '%s' "$ID")
  version=$(. /etc/os-release && printf '%s' "$VERSION_ID")
  [[ "$id $version" == "ubuntu 24.04" ]] || die "expected Ubuntu 24.04 LTS, found $id $version"
  [[ $(uname -m) == x86_64 ]] || die "expected an x86-64 host, found $(uname -m)"
}

require_public_key() {
  [[ "$2" =~ ^ssh-ed25519\ [A-Za-z0-9+/]+=*(\ [A-Za-z0-9@._-]+)?$ ]] ||
    die "$1 must be one ssh-ed25519 public key"
}

# put_file PATH MODE OWNER < content: atomic, and silent when nothing changes.
put_file() {
  local path="$1" mode="$2" owner="$3" tmp
  tmp=$(mktemp "$(dirname "$path")/.bootstrap.XXXXXX")
  cat > "$tmp"
  chown "$owner" "$tmp"
  chmod "$mode" "$tmp"
  if [[ -f "$path" ]] && cmp -s "$tmp" "$path"; then
    chown "$owner" "$path"; chmod "$mode" "$path"
    rm -f "$tmp"
  else
    mv -f "$tmp" "$path"
    log "wrote $path"
  fi
}

apt_get() {
  DEBIAN_FRONTEND=noninteractive apt-get -y -q -o DPkg::Lock::Timeout=300 \
    -o Dpkg::Options::=--force-confold "$@"
}

install_packages() {
  apt_get update
  apt_get install ca-certificates curl gnupg openssh-server openssl sudo tar \
    ufw unattended-upgrades util-linux xz-utils
}

install_docker() {
  # Bound container logs before the daemon first starts.
  install -d -m 0755 /etc/docker /etc/apt/keyrings
  if [[ ! -e /etc/docker/daemon.json ]]; then
    printf '%s\n' '{"log-driver":"json-file","log-opts":{"max-size":"10m","max-file":"5"}}' |
      put_file /etc/docker/daemon.json 0644 root:root
  fi
  local key found
  key=$(mktemp)
  curl -fsSL --retry 3 https://download.docker.com/linux/ubuntu/gpg -o "$key"
  found=$(gpg --batch --show-keys --with-colons "$key" 2>/dev/null | awk -F: '$1=="fpr"{print $10; exit}')
  [[ "$found" == "$DOCKER_KEY_FINGERPRINT" ]] || die "unexpected Docker signing key: ${found:-none}"
  put_file /etc/apt/keyrings/docker.asc 0644 root:root < "$key"
  rm -f "$key"
  printf 'Types: deb\nURIs: https://download.docker.com/linux/ubuntu\nSuites: noble\nComponents: stable\nArchitectures: amd64\nSigned-By: /etc/apt/keyrings/docker.asc\n' |
    put_file /etc/apt/sources.list.d/docker.sources 0644 root:root
  apt_get update
  apt_get install docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
  if has_systemd; then systemctl enable --now docker.service containerd.service; fi
}

install_node() {
  if [[ $(/usr/local/bin/node --version 2>/dev/null || true) == "v$NODE_VERSION" ]]; then return; fi
  local archive="node-v$NODE_VERSION-linux-x64" tmp
  tmp=$(mktemp -d)
  curl -fsSL --retry 3 "https://nodejs.org/dist/v$NODE_VERSION/$archive.tar.xz" -o "$tmp/node.tar.xz"
  printf '%s  %s\n' "$NODE_SHA256" "$tmp/node.tar.xz" | sha256sum -c --quiet - || die "Node.js archive hash mismatch"
  tar -xJf "$tmp/node.tar.xz" -C /usr/local/lib --no-same-owner
  ln -sfn "/usr/local/lib/$archive/bin/node" /usr/local/bin/node
  rm -rf "$tmp"
  log "installed Node.js $NODE_VERSION"
}

authorize() { # USER LINE: exactly one key, so a rerun with a new key rotates it.
  local home
  home=$(getent passwd "$1" | cut -d: -f6)
  install -d -m 0700 -o "$1" -g "$1" "$home/.ssh"
  printf '%s\n' "$2" | put_file "$home/.ssh/authorized_keys" 0600 "$1:$1"
}

create_users() {
  local holder
  holder=$(getent passwd "$DEPLOY_UID" | cut -d: -f1 || true)
  # Ubuntu images can ship an unused default account on this UID.
  if [[ "$holder" == ubuntu ]]; then
    userdel --remove ubuntu 2>/dev/null || die "could not remove the image's default account ubuntu"
    log "removed the image's default account ubuntu"
    holder=""
  fi
  [[ -z "$holder" || "$holder" == "$DEPLOY_USER" ]] ||
    die "UID $DEPLOY_UID belongs to $holder, but the containers need it for $DEPLOY_USER; start from a fresh Ubuntu image"
  id "$DEPLOY_USER" >/dev/null 2>&1 || useradd --create-home --shell /bin/bash --uid "$DEPLOY_UID" --user-group "$DEPLOY_USER"
  [[ $(id -u "$DEPLOY_USER") == "$DEPLOY_UID" ]] || die "$DEPLOY_USER must have UID $DEPLOY_UID"
  id "$ADMIN_USER" >/dev/null 2>&1 || useradd --create-home --shell /bin/bash --user-group "$ADMIN_USER"
  # `*` disables the password without locking the account for key logins.
  usermod --password '*' "$DEPLOY_USER"
  usermod --password '*' "$ADMIN_USER"
  usermod --append --groups docker "$DEPLOY_USER"
  authorize "$ADMIN_USER" "$OPERATOR_KEY"
  authorize "$DEPLOY_USER" "restrict $DEPLOY_KEY"
  # The operator has no password, so sudo relies on the SSH key.
  printf '%s ALL=(ALL) NOPASSWD:ALL\n' "$ADMIN_USER" | put_file /etc/sudoers.d/90-source-taster 0440 root:root
  visudo -cq || die "sudoers check failed"
}

create_directories() {
  install -d -m 0700 -o "$DEPLOY_USER" -g "$DEPLOY_USER" /srv/source-taster /srv/source-taster/releases
  install -d -m 0750 -o root -g "$DEPLOY_USER" /etc/source-taster
  install -d -m 0700 -o "$DEPLOY_USER" -g "$DEPLOY_USER" /etc/source-taster/backup
}

configure_updates() {
  printf '%s\n' 'APT::Periodic::Update-Package-Lists "1";' 'APT::Periodic::Unattended-Upgrade "1";' |
    put_file /etc/apt/apt.conf.d/20auto-upgrades 0644 root:root
  # Reboots are scheduled by the Operator against the status page (runbook).
  printf '%s\n' 'Unattended-Upgrade::Automatic-Reboot "false";' |
    put_file /etc/apt/apt.conf.d/52source-taster 0644 root:root
  if has_systemd; then systemctl enable --now apt-daily.timer apt-daily-upgrade.timer; fi
}

configure_firewall() {
  # Rules first, then enable: port 22 is never closed in between. Docker
  # publishes 80/443 past ufw, so the provider firewall is the outer boundary
  # and also holds the source restriction for port 22.
  local port
  for port in 22 80 443; do ufw allow "$port/tcp" >/dev/null; done
  ufw default deny incoming >/dev/null
  ufw default allow outgoing >/dev/null
  if has_systemd; then ufw --force enable >/dev/null; else log "no systemd: firewall rules stored, not enabled"; fi
}

sshd_effective() { # USER KEYWORD
  sshd -T -C "user=$1,host=client.invalid,addr=192.0.2.1" | awk -v key="$2" '$1==key{$1=""; sub(/^ /,""); print; exit}'
}

expect_sshd() { # USER KEYWORD VALUE
  local actual
  actual=$(sshd_effective "$1" "$2")
  [[ "$actual" == "$3" ]] || { log "sshd: $2 for $1 is '$actual', expected '$3'"; return 1; }
}

sshd_is_hardened() { # ROOT_LOGIN
  local user
  sshd -t || return 1
  for user in root "$ADMIN_USER" "$DEPLOY_USER"; do
    expect_sshd "$user" passwordauthentication no || return 1
    expect_sshd "$user" kbdinteractiveauthentication no || return 1
    expect_sshd "$user" pubkeyauthentication yes || return 1
    expect_sshd "$user" permitrootlogin "$1" || return 1
  done
}

reload_sshd() {
  # Ubuntu starts sshd from ssh.socket; an inactive service reads the new
  # files on its first connection. Existing sessions survive a reload.
  if has_systemd; then systemctl try-reload-or-restart ssh.service; fi
}

# configure_sshd ROOT_LOGIN: nothing is reloaded unless the whole configuration
# parses and the effective values are right. Otherwise the old file returns.
configure_sshd() {
  local backup="" root_value="$1"
  install -d -m 0755 /run/sshd
  sshd -t || die "the existing sshd configuration is invalid; nothing changed"
  if [[ -f "$SSHD_DROPIN" ]]; then backup=$(mktemp); cp -p "$SSHD_DROPIN" "$backup"; fi
  {
    printf '# Written by bootstrap-host.sh (#258).\n'
    printf 'PubkeyAuthentication yes\nPasswordAuthentication no\nKbdInteractiveAuthentication no\n'
    printf 'PermitRootLogin %s\nX11Forwarding no\n' "$root_value"
    if [[ "$root_value" == no ]]; then printf 'AllowUsers %s %s\n' "$ADMIN_USER" "$DEPLOY_USER"; fi
  } | put_file "$SSHD_DROPIN" 0644 root:root
  # sshd -T prints the old spelling of prohibit-password.
  if sshd_is_hardened "${root_value/prohibit-password/without-password}"; then
    [[ -z "$backup" ]] || rm -f "$backup"
    reload_sshd
  else
    if [[ -n "$backup" ]]; then mv -f "$backup" "$SSHD_DROPIN"; else rm -f "$SSHD_DROPIN"; fi
    die "sshd validation failed; the previous configuration is back and nothing was reloaded"
  fi
}

# The first host key arrives in the server's user data, which any process on the
# host can read back. It only authenticates the first login; replace it once.
# prepare announces the next key and rotate puts it into effect, so the caller
# can store it first: a dropped session then never leaves an unknown key.
announce_host_key() {
  install -d -m 0700 "$STATE"
  local public=/etc/ssh/ssh_host_ed25519_key.pub
  if [[ ! -e "$STATE/host-key-rotated" ]]; then
    if [[ ! -e "$NEXT_HOST_KEY/key.pub" ]]; then
      local dir
      dir=$(mktemp -d /etc/ssh/.next.XXXXXX)
      ssh-keygen -q -t ed25519 -N '' -C '' -f "$dir/key"
      rm -rf "$NEXT_HOST_KEY"
      mv "$dir" "$NEXT_HOST_KEY"
    fi
    public="$NEXT_HOST_KEY/key.pub"
  fi
  printf 'HOST_KEY=%s\n' "$(cut -d' ' -f1,2 "$public")"
}

rotate() {
  if [[ ! -e "$STATE/host-key-rotated" ]]; then
    [[ -e "$NEXT_HOST_KEY/key.pub" ]] || die "run prepare first; it announces the next host key"
    put_file /etc/ssh/ssh_host_ed25519_key 0600 root:root < "$NEXT_HOST_KEY/key"
    put_file /etc/ssh/ssh_host_ed25519_key.pub 0644 root:root < "$NEXT_HOST_KEY/key.pub"
    rm -f /etc/ssh/ssh_host_{rsa,ecdsa}_key{,.pub}
    touch "$STATE/host-key-rotated"
    log "replaced the SSH host keys"
  fi
  rm -rf "$NEXT_HOST_KEY"
  reload_sshd
}

prepare() {
  require_public_key OPERATOR_KEY "${OPERATOR_KEY:-}"
  require_public_key DEPLOY_KEY "${DEPLOY_KEY:-}"
  [[ $(cut -d' ' -f2 <<<"$OPERATOR_KEY") != $(cut -d' ' -f2 <<<"$DEPLOY_KEY") ]] || die "OPERATOR_KEY and DEPLOY_KEY must differ"
  if command -v cloud-init >/dev/null 2>&1; then timeout 300 cloud-init status --wait >/dev/null 2>&1 || true; fi
  install_packages
  install_docker
  install_node
  create_users
  create_directories
  configure_updates
  configure_firewall
  # A rerun after lockdown must not reopen root's login.
  local root_login=prohibit-password
  if [[ -e "$STATE/locked-down" ]]; then root_login=no; fi
  configure_sshd "$root_login"
  announce_host_key
  log "prepare finished"
}

lockdown() {
  [[ "${SUDO_USER:-}" == "$ADMIN_USER" ]] ||
    die "run lockdown with sudo from a new $ADMIN_USER login; that login proves you keep access when root is closed"
  [[ -e "$STATE/host-key-rotated" ]] || die "run rotate first; the host still uses its first key"
  configure_sshd no
  touch "$STATE/locked-down"
  log "root login is closed"
}

# configure: host files whose values are already known. Inputs: SITE, ACME_EMAIL,
# BACKUP_BUCKET, BACKUP_PUBLIC_KEY (PEM), BACKUP_ACCESS_KEY, BACKUP_SECRET_KEY.
configure() {
  local name owner="$DEPLOY_USER:$DEPLOY_USER" env_file=/srv/source-taster/stack.env dir=/etc/source-taster/backup
  for name in SITE ACME_EMAIL BACKUP_BUCKET BACKUP_PUBLIC_KEY BACKUP_ACCESS_KEY BACKUP_SECRET_KEY; do
    [[ -n "${!name:-}" ]] || die "$name is required"
  done
  [[ "$SITE" =~ ^[a-z0-9.-]+,\ [a-z0-9.-]+$ ]] || die "SITE must be 'app.<domain>, <domain>'"
  [[ "$ACME_EMAIL" =~ ^[A-Za-z0-9._%+-]+@[a-z0-9.-]+$ ]] || die "ACME_EMAIL is not an address"
  [[ "$BACKUP_BUCKET" =~ ^[a-z0-9][a-z0-9-]{2,62}$ ]] || die "BACKUP_BUCKET is not a valid name"
  [[ "$BACKUP_ACCESS_KEY$BACKUP_SECRET_KEY" =~ ^[A-Za-z0-9-]+$ ]] || die "unexpected characters in the backup key"
  [[ $(openssl pkey -pubin -noout -text <<<"$BACKUP_PUBLIC_KEY" 2>/dev/null) == *'(3072 bit)'* ]] ||
    die "BACKUP_PUBLIC_KEY must be a 3072-bit RSA public key"
  if [[ -f "$dir/public.pem" ]] && ! cmp -s "$dir/public.pem" <(printf '%s\n' "$BACKUP_PUBLIC_KEY"); then
    die "$dir/public.pem holds another key; rotate it by hand after a recovery test (#116)"
  fi
  create_directories
  printf '%s\n' "$BACKUP_PUBLIC_KEY" | put_file "$dir/public.pem" 0600 "$owner"
  printf '{\n  "program": "verification",\n  "endpoint": "https://s3.fr-par.scw.cloud",\n  "bucket": "%s",\n  "publicKey": "/run/source-taster/backup/public.pem",\n  "retentionHours": 312,\n  "hostingTarget": "single-host"\n}\n' "$BACKUP_BUCKET" |
    put_file "$dir/config.json" 0600 "$owner"
  printf 'AWS_ACCESS_KEY_ID=%s\nAWS_SECRET_ACCESS_KEY=%s\n' "$BACKUP_ACCESS_KEY" "$BACKUP_SECRET_KEY" |
    put_file "$dir/writer.env" 0600 "$owner"
  if [[ -e "$env_file" ]]; then
    log "kept the existing $env_file (it holds the database passwords)"
  else
    {
      printf 'SOURCE_TASTER_SITE="%s"\nSOURCE_TASTER_TLS=%s\n' "$SITE" "$ACME_EMAIL"
      printf 'SOURCE_TASTER_DB_PASSWORD=%s\n' "$(openssl rand -hex 24)"
      printf 'SOURCE_TASTER_DB_ADMIN_PASSWORD=%s\n' "$(openssl rand -hex 24)"
      printf 'SOURCE_TASTER_AUTH_CONFIG_FILE=/etc/source-taster/auth.json\n'
      printf 'SOURCE_TASTER_ABUSE_ORIGIN_CONFIG_FILE=/etc/source-taster/abuse-origin.json\n'
      printf 'SOURCE_TASTER_BACKUP_DIR=%s\n' "$dir"
    } | put_file "$env_file" 0600 "$owner"
  fi
  log "configure finished"
}

FAILED=0
report() { # LABEL COMMAND…
  local label="$1"; shift
  if "$@" >/dev/null 2>&1; then printf '  ok    %s\n' "$label"; else printf '  FAIL  %s\n' "$label"; FAILED=1; fi
}
mode_is() { [[ $(stat -c '%a %U' "$1") == "$2" ]]; }
ufw_active() { [[ $(ufw status) == 'Status: active'* ]]; }
in_docker_group() { [[ " $(id -nG "$DEPLOY_USER") " == *' docker '* ]]; }
node_is_pinned() { [[ $(/usr/local/bin/node --version) == "v$NODE_VERSION" ]]; }

check() {
  install -d -m 0755 /run/sshd
  report "sshd: keys only, root login closed" sshd_is_hardened no
  report "host firewall is active" ufw_active
  report "security update timer is active" systemctl is-active apt-daily-upgrade.timer
  report "unattended-upgrade dry run" unattended-upgrade --dry-run
  report "Docker answers the deployment user" runuser -u "$DEPLOY_USER" -- docker info
  report "Compose v2 is installed" docker compose version
  report "deployment user is in the docker group" in_docker_group
  report "Node.js $NODE_VERSION" node_is_pinned
  report "/srv/source-taster is private" mode_is /srv/source-taster "700 $DEPLOY_USER"
  report "/srv/source-taster/releases is private" mode_is /srv/source-taster/releases "700 $DEPLOY_USER"
  report "stack.env is private" mode_is /srv/source-taster/stack.env "600 $DEPLOY_USER"
  report "backup writer.env is private" mode_is /etc/source-taster/backup/writer.env "600 $DEPLOY_USER"
  if [[ -e /run/reboot-required ]]; then printf '  note  a reboot is pending\n'; fi
  return "$FAILED"
}

main() {
  umask 022
  case "${1:-}" in
    prepare | rotate | lockdown | configure | check) require_host; "$1" ;;
    *) die "usage: bootstrap-host.sh prepare|rotate|lockdown|configure|check" ;;
  esac
}

# Read completely before anything runs, so the script can arrive on stdin.
main "$@" </dev/null
exit

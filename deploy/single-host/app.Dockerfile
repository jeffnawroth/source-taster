# SPDX-License-Identifier: AGPL-3.0-or-later
# Application image of the single-host stack (#462): web, worker, backup
# scheduler and the migration one-shot. Built only by
# apps/server/scripts/app-image.ts from a clean commit plus its build outputs;
# the stack pins the resulting local image ID, never a tag.
FROM docker:29.10.2-cli@sha256:7033d6e9290fd5ef08d3844decb87257ec87670a62865d5be57f8fa10bbb3a08 AS docker-cli

FROM node:24.14.0-bookworm-slim@sha256:d8e448a56fc63242f70026718378bd4b00f8c82e78d20eefb199224a4d8e33d8

# pg_dump 18 for the backup export (PGDG; key pinned by fingerprint).
RUN set -eux; \
  apt-get update; \
  apt-get install -y --no-install-recommends ca-certificates curl gnupg; \
  curl -fsSL https://www.postgresql.org/media/keys/ACCC4CF8.asc \
    | gpg --dearmor -o /usr/share/keyrings/pgdg.gpg; \
  gpg --show-keys --with-colons /usr/share/keyrings/pgdg.gpg \
    | grep -q '^fpr:::::::::B97B0AFCAA1A47F044F244A07FCC7D46ACCC4CF8:$'; \
  echo "deb [signed-by=/usr/share/keyrings/pgdg.gpg] https://apt.postgresql.org/pub/repos/apt bookworm-pgdg main" \
    > /etc/apt/sources.list.d/pgdg.list; \
  apt-get update; \
  apt-get install -y --no-install-recommends postgresql-client-18; \
  apt-get purge -y --auto-remove curl gnupg; \
  rm -rf /var/lib/apt/lists/*

# The extraction supervisor drives Docker through the CLI. It reaches only the
# restricted API proxy of the stack (service docker-api), never a host socket.
COPY --from=docker-cli /usr/local/bin/docker /usr/local/bin/docker
RUN set -eux; \
  meta="/home/node/.docker/contexts/meta/$(printf %s source-taster | sha256sum | cut -d' ' -f1)"; \
  mkdir -p "$meta"; \
  printf '%s' '{"Name":"source-taster","Metadata":{},"Endpoints":{"docker":{"Host":"tcp://docker-api:2375","SkipTLSVerify":false}}}' > "$meta/meta.json"; \
  printf '%s' '{"currentContext":"source-taster"}' > /home/node/.docker/config.json; \
  chown -R node:node /home/node/.docker

# Mount point of the edge-socket volume (#473). A fresh named volume copies this
# ownership, so web (user node) can create its socket under a read-only rootfs.
RUN install -d -o node -g node -m 0755 /run/source-taster/edge

RUN npm install --global pnpm@12.15.0

WORKDIR /app
COPY . .
RUN pnpm install --frozen-lockfile --filter "@source-taster/server..." \
  && pnpm store prune

USER node
ENV NODE_ENV=production
CMD ["node", "apps/server/dist/web.js"]

#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# Prints the identity of one local image that does not depend on the image store
# of this Docker host: the digest of the image configuration, which names every
# layer by its content.
#
#   bash deploy/single-host/image-identity.sh <local image ID>
#
# `docker image inspect` cannot answer this. The classic store uses the
# configuration digest as the image ID, but the containerd store (the default
# since Docker 29) uses the manifest digest, so the same saved image has another
# ID after `docker load` on another host. `docker save` names the configuration
# in both stores.
set -euo pipefail

docker save "$1" | tar -xOf - manifest.json | node -e '
  const images = JSON.parse(require("node:fs").readFileSync(0));
  const digest = /^(?:blobs\/sha256\/([a-f0-9]{64})|([a-f0-9]{64})\.json)$/.exec(images[0]?.Config ?? "");
  if (images.length !== 1 || !digest) {
    console.error("image-identity: not exactly one image");
    process.exit(65);
  }
  console.log(`sha256:${digest[1] ?? digest[2]}`);
'

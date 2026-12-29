#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-or-later
// Prints the stack digest of the single-host stack (#462): the identity a
// release packet pins (#461) and the host recomputes before start (#465).
//
//   node deploy/single-host/stack-digest.mjs [--dir <stack dir>] [--app <identity>] [--extractor <identity>]
//
// An image is named by its configuration digest, which image-identity.sh prints.
// It equals the local image ID only in Docker's classic image store. The names
// default to SOURCE_TASTER_APP_IMAGE and SOURCE_TASTER_DOCUMENT_IMAGE.
// The digest is sha256 over this manifest, every line LF-terminated:
//
//   source-taster-stack/1
//   file Caddyfile <sha256 hex of the file bytes>
//   file compose.yaml <sha256 hex>
//   file extractor-seccomp.json <sha256 hex>
//   image app sha256:<64 hex>
//   image extractor sha256:<64 hex>
//
// With --stack the script prints the digest of the combined stack instead: the
// signed digest above plus an overlay of one service image and its two files.
// The overlay's source stays outside this repository.
//
//   node deploy/single-host/stack-digest.mjs --stack <stack digest> --service <identity> --service-dir <overlay dir>
//
//   source-taster-service-stack/1
//   stack sha256:<64 hex>
//   file Caddyfile <sha256 hex of the overlay file bytes>
//   file compose.yaml <sha256 hex>
//   image service sha256:<64 hex>
//
// Exit 64: missing or mutable image reference. Exit 65: the stack builds on the
// host or runs an image that is not pinned by digest. No dependencies, so the
// host can run it with the Node of the app image or replace it by the coreutils
// recipe in docs/implementation/462-single-host-stack.md.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";

export const STACK_FILES = [
  "Caddyfile",
  "compose.yaml",
  "extractor-seccomp.json",
];
const imageId = /^sha256:[a-f0-9]{64}$/;
const pinned = /^[a-z0-9./-]+:[\w.-]+@sha256:[a-f0-9]{64}$/;
const ownImages = new Set([
  "${SOURCE_TASTER_APP_IMAGE:?}",
  "${SOURCE_TASTER_DOCUMENT_IMAGE:?}",
]);
const serviceImage = "${SOURCE_TASTER_SERVICE_IMAGE:?}";
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

export function stackManifest(dir, images) {
  const lines = ["source-taster-stack/1"];
  for (const file of STACK_FILES)
    lines.push(`file ${file} ${sha256(readFileSync(join(dir, file)))}`);
  lines.push(`image app ${images.app}`, `image extractor ${images.extractor}`);
  return lines.map((line) => `${line}\n`).join("");
}

export function serviceStackManifest(dir, { stack, service }) {
  const lines = ["source-taster-service-stack/1", `stack ${stack}`];
  for (const file of ["Caddyfile", "compose.yaml"])
    lines.push(`file ${file} ${sha256(readFileSync(join(dir, file)))}`);
  lines.push(`image service ${service}`);
  return lines.map((line) => `${line}\n`).join("");
}

/** Image references and build keys, read line by line: the stack file keeps
 * one `image:` per line and no flow-style service definitions. */
export function unpinned(compose, own = ownImages) {
  const problems = [];
  for (const line of compose.split("\n")) {
    if (/^\s*build\s*:/.test(line)) problems.push(line.trim());
    const image = line.match(/^\s*image\s*:\s*(\S+)\s*$/)?.[1];
    if (image && !pinned.test(image) && !own.has(image))
      problems.push(line.trim());
  }
  return problems;
}

if (import.meta.main) {
  const { values } = parseArgs({
    options: {
      dir: { type: "string", default: import.meta.dirname },
      app: { type: "string", default: process.env.SOURCE_TASTER_APP_IMAGE },
      extractor: {
        type: "string",
        default: process.env.SOURCE_TASTER_DOCUMENT_IMAGE,
      },
      stack: { type: "string" },
      service: { type: "string" },
      "service-dir": { type: "string" },
    },
  });
  const combined = ["stack", "service", "service-dir"].some(
    (name) => values[name] !== undefined,
  );
  for (const name of combined ? ["stack", "service"] : ["app", "extractor"])
    if (!imageId.test(values[name] ?? "")) {
      console.error(
        name === "stack"
          ? "stack-digest: --stack must be a stack digest (sha256:<64 hex>)"
          : `stack-digest: the ${name} image must be an image identity (sha256:<64 hex>)`,
      );
      process.exit(64);
    }
  const dir = combined ? values["service-dir"] : values.dir;
  if (!dir) {
    console.error("stack-digest: --service-dir is required");
    process.exit(64);
  }
  const problems = unpinned(
    readFileSync(join(dir, "compose.yaml"), "utf8"),
    combined ? new Set([serviceImage]) : ownImages,
  );
  if (problems.length) {
    console.error(`stack-digest: not pinned: ${problems.join("; ")}`);
    process.exit(65);
  }
  const manifest = combined
    ? serviceStackManifest(dir, values)
    : stackManifest(dir, values);
  process.stdout.write(`sha256:${sha256(manifest)}\n`);
}

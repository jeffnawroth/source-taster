#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
set -euo pipefail
umask 077

test -n "$CONFIG"
test -n "$APPROVAL"
test -n "$APPROVAL_SIGNATURE"
test -n "$APPROVAL_KEY"
printf '%s' "$CONFIG" > "$RUNNER_TEMP/deploy.json"

# Select which inputs to forward using only the reviewed configuration bytes.
# deployment.mjs decides whether the configuration and evidence qualify.
profile=$(node --input-type=module - "$1" <<'JS'
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";

function refuse(reason) {
  console.error(JSON.stringify({code: "deployment-refused", reason}));
  process.exit(78);
}

const bytes = readFileSync(process.env.RUNNER_TEMP + "/deploy.json");
if (createHash("sha256").update(bytes).digest("hex") !== process.env.OPS_CONFIG_SHA256) refuse("configuration");
let config;
try { config = JSON.parse(bytes); } catch { refuse("unreadable"); }
if (!config || typeof config !== "object" || Array.isArray(config)) refuse("configuration");
const target = Object.hasOwn(config, "hostingTarget") ? config.hostingTarget : "scalingo";
if (target !== process.argv[2]) refuse("hosting-target");
console.log(config.profile === "public-preview" ? "public-preview" : "normal");
JS
)

qualification_path() {
  local path=$1
  [[ "$path" == .qualification/* && "$path" != *$'\n'* && "$path" != *$'\r'* ]]
  [[ "$(realpath "$path")" == "$PWD/.qualification/"* ]]
}

qualification_path "$LOAD_REPORT"
test -f "$LOAD_REPORT"
if [[ -n "$QUALITY_CONFIGURATION_FILE" ]]; then
  qualification_path "$QUALITY_CONFIGURATION_FILE"
  test -f "$QUALITY_CONFIGURATION_FILE"
  echo "SOURCE_TASTER_QUALITY_CONFIGURATION=$QUALITY_CONFIGURATION_FILE" >> "$GITHUB_ENV"
fi
if [[ "$profile" == normal ]]; then
  if [[ -n "$MEASURED_REGISTRY" ]]; then
    printf '%s' "$MEASURED_REGISTRY" > "$RUNNER_TEMP/registry.json"
    echo "SOURCE_TASTER_MEASURED_CONFIGURATIONS=$RUNNER_TEMP/registry.json" >> "$GITHUB_ENV"
  fi
  if [[ -n "$QUALITY_EXTRACTION" ]]; then
    qualification_path "$QUALITY_EXTRACTION"
    test -f "$QUALITY_EXTRACTION"
    echo "SOURCE_TASTER_QUALITY_EXTRACTION=$QUALITY_EXTRACTION" >> "$GITHUB_ENV"
  fi
  if [[ -n "$QUALITY_ROOT" ]]; then
    qualification_path "$QUALITY_ROOT"
    test -d "$QUALITY_ROOT"
    echo "SOURCE_TASTER_QUALITY_ROOT=$QUALITY_ROOT" >> "$GITHUB_ENV"
  fi
fi
printf '%s' "$APPROVAL" > "$RUNNER_TEMP/approval.json"
printf '%s' "$APPROVAL_SIGNATURE" > "$RUNNER_TEMP/approval.sig"
printf '%s' "$APPROVAL_KEY" > "$RUNNER_TEMP/approval.pem"
{
  echo "OPS_DEPLOY_CONFIG=$RUNNER_TEMP/deploy.json"
  echo "OPS_APPROVAL_PACKET=$RUNNER_TEMP/approval.json"
  echo "OPS_APPROVAL_SIGNATURE=$RUNNER_TEMP/approval.sig"
  echo "OPS_APPROVAL_PUBLIC_KEY=$RUNNER_TEMP/approval.pem"
  echo "SOURCE_TASTER_LOAD_REPORT=$LOAD_REPORT"
} >> "$GITHUB_ENV"

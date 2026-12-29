#!/usr/bin/env bash
# Pre-bridge clients only know latest.json. It must keep the bridge's own
# version and signatures for every platform, including after skipped releases.
set -euo pipefail

if [[ "$GITHUB_REF_NAME" == "$MACOS_BRIDGE_TAG" ]]; then
  cp latest-v2.json latest.json
else
  # Never fall back to the current release if the old feed cannot be read.
  gh release download "$MACOS_BRIDGE_TAG" --pattern latest-v2.json --output - > latest.json
fi
jq -e --arg version "${MACOS_BRIDGE_TAG#v}" '.version == $version' latest.json >/dev/null

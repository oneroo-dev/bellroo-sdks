#!/usr/bin/env bash
# Copies the API description from a checkout of the Bellroo server repo (path as the first argument).
set -euo pipefail
cp "${1:?path to the server repo}/docs/api/openapi.json" "$(dirname "$0")/../docs/api/openapi.json"
echo "Synced docs/api/openapi.json. Commit it, and regenerate the SDKs if operations changed."

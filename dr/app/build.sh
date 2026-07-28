#!/usr/bin/env bash
# Stage the Lambda deployment bundle into dr/app/dist/.
# Terraform's archive_file zips dist/ and deploys the identical artifact to
# both regions — the standby must never drift from the primary.
set -euo pipefail
cd "$(dirname "$0")"

rm -rf dist
mkdir -p dist
cp -r src/* dist/
mkdir -p dist/prompts
cp ../../prompts/system.txt ../../prompts/user.txt dist/prompts/

echo "Staged Lambda bundle in $(pwd)/dist"

#!/bin/bash
set -euo pipefail

mkdir -p "$PWD/../../.artifacts"
output=$(mktemp -d "$PWD/../../.artifacts/pi-max.XXXXXX")
pnpm run build
CSC_IDENTITY_AUTO_DISCOVERY=false pnpm exec electron-builder --mac dmg --arm64 --publish never \
  -c.directories.output="$output" \
  -c.productName=Pi-Max -c.appId=com.maxhastings.pimax \
  -c.extraMetadata.productName=Pi-Max -c.extraMetadata.version=1.0.2-preview.14 \
  -c.mac.identity=- -c.mac.type=development -c.mac.notarize=false -c.dmg.sign=false
codesign --verify --deep --strict "$output/mac-arm64/Pi-Max.app"
PI_APP_TEST_RELEASE_DIR="$output" pnpm run verify:packaged-runtime-deps
echo "Preview output: $output"

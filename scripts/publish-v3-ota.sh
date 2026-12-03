#!/usr/bin/env bash
# Publish an already verified public release APK without touching the active checkout.
set -euo pipefail

apk="${1:?Usage: publish-v3-ota.sh ABSOLUTE_APK_PATH VERSION_CODE VERSION_NAME}"
code="${2:?Missing Android versionCode}"
name="${3:?Missing Android versionName}"
[[ "$apk" = /* && -f "$apk" && "$code" =~ ^[1-9][0-9]*$ && "$name" =~ ^[A-Za-z0-9._-]+$ ]]
repo=CastaliaInstitute/atelier-mynah
tag="v3-ota-$code"
asset="mynah-v3-$code.apk"
work="$(mktemp -d)"
trap 'git worktree remove --force "$work/checkout" 2>/dev/null || true; rm -f "$work/$asset"; rmdir "$work" 2>/dev/null || true' EXIT
cp "$apk" "$work/$asset"
git fetch origin main
git worktree add --detach "$work/checkout" origin/main
manifest="$work/checkout/docs/ota/mynah-update.json"
mkdir -p "$(dirname "$manifest")"
python3 - "$manifest" "$repo" "$tag" "$asset" "$code" "$name" <<'PY'
import json
from pathlib import Path
import sys
path, repo, tag, asset, code, name = sys.argv[1:]
path = Path(path)
code = int(code)
if path.exists() and int(json.loads(path.read_text()).get("versionCode", 0)) >= code:
    raise SystemExit("OTA version must increase.")
path.write_text(json.dumps({
    "versionCode": code,
    "versionName": name,
    "apkUrl": f"https://github.com/{repo}/releases/download/{tag}/{asset}",
}, indent=2) + "\n")
PY
if gh release view "$tag" --repo "$repo" >/dev/null 2>&1; then
  gh release download "$tag" --repo "$repo" --pattern "$asset" --output "$work/existing.apk"
  cmp "$work/$asset" "$work/existing.apk"
  rm "$work/existing.apk"
else
  gh release create "$tag" "$work/$asset" --repo "$repo" --target main \
    --title "Mynah V3 $name" --notes "V3 Android OTA release." --latest=false
fi
mkdir -p "$work/checkout/scripts"
cp "${BASH_SOURCE[0]}" "$work/checkout/scripts/publish-v3-ota.sh"
git -C "$work/checkout" add docs/ota/mynah-update.json scripts/publish-v3-ota.sh
git -C "$work/checkout" commit -m "Publish Mynah V3 OTA $name"
git -C "$work/checkout" push origin HEAD:main

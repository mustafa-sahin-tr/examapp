#!/usr/bin/env bash
# Render the subject covers with Blender and copy them into the UI as 768x480 webp.
# Usage: tools/subject-covers/build.sh [key ...]   (no keys = all scenes)
set -euo pipefail
cd "$(dirname "$0")/../.."
tmp="$(mktemp -d)"
blender -b --factory-startup -P tools/subject-covers/render.py -- "$tmp" "$@" | grep '^rendered'
dest=ui/public/assets/images/covers
mkdir -p "$dest"
for f in "$tmp"/*.png; do
  cwebp -quiet -q 78 -resize 768 480 "$f" -o "$dest/$(basename "${f%.png}").webp"
done
rm -rf "$tmp"
du -sh "$dest"

#!/usr/bin/env bash
# Regenerates the tablet app icon and splash images (issue #1379) from the brand mark used in the web layout:
# white Material "school" glyph on the #667eea → #764ba2 gradient. Needs rsvg-convert (brew install librsvg).
# Every existing native image is redrawn at its current size, so Capacitor's file layout stays as is.
set -euo pipefail
cd "$(dirname "$0")/.."

GLYPH='<path fill="#fff" d="M5 13.18v4L12 21l7-3.82v-4L12 17l-7-3.82zM12 3L1 9l11 6 9-4.91V17h2V9L12 3z"/>'
GRADIENT='<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#667eea"/><stop offset="1" stop-color="#764ba2"/></linearGradient></defs>'
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

# svg <file> <w> <h> <glyph size as share of the short side> <background: full|round|none>
svg() {
  local file=$1 w=$2 h=$3 share=$4 bg=$5 short side scale tx ty shape=''
  short=$(( w < h ? w : h ))
  side=$(echo "$short * $share" | bc -l)
  scale=$(echo "$side / 24" | bc -l)
  tx=$(echo "($w - $side) / 2" | bc -l)
  ty=$(echo "($h - $side) / 2" | bc -l)
  case $bg in
    full) shape="<rect width=\"$w\" height=\"$h\" fill=\"url(#g)\"/>" ;;
    round) shape="<circle cx=\"$(( w / 2 ))\" cy=\"$(( h / 2 ))\" r=\"$(( short / 2 ))\" fill=\"url(#g)\"/>" ;;
  esac
  printf '<svg xmlns="http://www.w3.org/2000/svg" width="%s" height="%s" viewBox="0 0 %s %s">%s%s<g transform="translate(%s %s) scale(%s)">%s</g></svg>' \
    "$w" "$h" "$w" "$h" "$GRADIENT" "$shape" "$tx" "$ty" "$scale" "$GLYPH" > "$file"
}

# render <png target> <share> <bg>: redraw at the target's current size
render() {
  local target=$1 share=$2 bg=$3 w h
  w=$(sips -g pixelWidth "$target" | awk '/pixelWidth/{print $2}')
  h=$(sips -g pixelHeight "$target" | awk '/pixelHeight/{print $2}')
  svg "$TMP/a.svg" "$w" "$h" "$share" "$bg"
  rsvg-convert -w "$w" -h "$h" "$TMP/a.svg" -o "$target"
}

svg resources/icon.svg 1024 1024 0.62 full

# iOS: one 1024 icon (no transparency) and the splash image set.
render ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png 0.62 full
# App Store rejects icons with an alpha channel: round-trip through JPEG to drop it.
ICON=ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png
sips -s format jpeg "$ICON" --out "$TMP/icon.jpg" >/dev/null && sips -s format png "$TMP/icon.jpg" --out "$ICON" >/dev/null
for f in ios/App/App/Assets.xcassets/Splash.imageset/*.png; do render "$f" 0.18 full; done

# Android: legacy + round launcher, adaptive foreground (glyph inside the 66% safe zone), splash.
RES=android/app/src/main/res
for f in "$RES"/mipmap-*/ic_launcher.png; do render "$f" 0.62 full; done
for f in "$RES"/mipmap-*/ic_launcher_round.png; do render "$f" 0.56 round; done
for f in "$RES"/mipmap-*/ic_launcher_foreground.png; do render "$f" 0.40 none; done
for f in "$RES"/drawable*/splash.png; do render "$f" 0.22 full; done
sed -i '' 's#<color name="ic_launcher_background">[^<]*</color>#<color name="ic_launcher_background">\#6E5FC6</color>#' \
  "$RES/values/ic_launcher_background.xml"
echo "Tablet app icons and splash images regenerated."

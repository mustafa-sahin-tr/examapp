#!/usr/bin/env bash
# Signed Android App Bundle of the tablet app for Play (#1382). Builds the `tablet` web bundle, syncs Capacitor and
# signs the release AAB with the portfolio's shared Play upload key (~/Unity/keystores, password from the macOS
# keychain item `dailydrop-upload-keystore`). Output goes to the external disk:
#   /Volumes/Mustafas HDD/Builds/examapp/tablet/android/hedefokul-<versionName>-<versionCode>.aab
# Uses the Unity Android SDK read-only (see docs/tablet-app.md); bump versionCode in android/app/build.gradle first.
set -euo pipefail
UI="$(cd "$(dirname "$0")/.." && pwd)"
KEYSTORE="${TABLET_KEYSTORE_PATH:-$HOME/Unity/keystores/blockioblast-release.jks}"
ALIAS="${TABLET_KEY_ALIAS:-blockioblast-release}"
OUT_DIR="${TABLET_OUT_DIR:-/Volumes/Mustafas HDD/Builds/examapp/tablet/android}"
export ANDROID_HOME="${ANDROID_HOME:-/Applications/Unity/Hub/Editor/6000.6.0f1/PlaybackEngines/AndroidPlayer/SDK}"
export JAVA_HOME="${JAVA_HOME:-$(/usr/libexec/java_home -v 24)}"
test -f "$KEYSTORE" || { echo "upload key not found: $KEYSTORE"; exit 1; }
STORE_PASS="$(security find-generic-password -s dailydrop-upload-keystore -w)" || { echo "keychain item missing"; exit 1; }
export STORE_PASS

cd "$UI"
npm run tablet:build
npx cap sync android
(cd android && ./gradlew -q bundleRelease)

AAB=android/app/build/outputs/bundle/release/app-release.aab
VERSION="$(sed -n 's/.*versionName "\(.*\)".*/\1/p' android/app/build.gradle)"
CODE="$(sed -n 's/.*versionCode \([0-9]*\).*/\1/p' android/app/build.gradle)"
jarsigner -sigalg SHA256withRSA -digestalg SHA-256 -storepass:env STORE_PASS -keystore "$KEYSTORE" "$AAB" "$ALIAS" >/dev/null
jarsigner -verify "$AAB" >/dev/null
mkdir -p "$OUT_DIR"
TARGET="$OUT_DIR/hedefokul-$VERSION-$CODE.aab"
rsync -a "$AAB" "$TARGET" && cmp -s "$AAB" "$TARGET" && rm -f "$AAB"
echo "Signed bundle: $TARGET"

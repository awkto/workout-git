#!/bin/sh
# Makes the signing key for your Android app and stores it as secrets of your GitHub repo. Run it once.
# Android only installs an update that is signed with the same key, so keep the backup file it leaves you.
# Needs: keytool (comes with Java) and gh, signed in. Usage: scripts/make-android-key.sh [owner/repo]
set -eu
repo=${1:-$(gh repo view --json nameWithOwner -q .nameWithOwner)}
if gh secret list -R "$repo" | grep -q ANDROID_KEYSTORE_B64; then echo "$repo already has a key. A new one would make updates impossible."; exit 1; fi
umask 077
out=${KEY_DIR:-$HOME}/workout-android-key-$(printf %s "$repo" | tr / -)
[ ! -e "$out.p12" ] || { echo "$out.p12 already exists"; exit 1; }
KP=$(od -An -N24 -tx1 /dev/urandom | tr -d ' \n'); export KP
keytool -genkeypair -storetype PKCS12 -keystore "$out.p12" -alias workout -keyalg RSA -keysize 3072 -validity 20000 -storepass:env KP -keypass:env KP -dname "CN=$repo" 2>/dev/null
printf '%s\n' "$KP" > "$out.password"
base64 < "$out.p12" | tr -d '\n' | gh secret set ANDROID_KEYSTORE_B64 -R "$repo"
printf %s "$KP" | gh secret set ANDROID_KEYSTORE_PASSWORD -R "$repo"
echo "Done. Back up these two files somewhere safe, never in a repo:"; echo "  $out.p12"; echo "  $out.password"

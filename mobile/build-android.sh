#!/usr/bin/env bash
# Builds the Android app in Docker (nothing to install on the host).
#   ./build-android.sh debug      -> android/app/build/outputs/apk/debug/app-debug.apk (test on a phone)
#   ./build-android.sh release    -> signed .aab for Google Play (needs android/keystore.properties, never committed)
# Test build against another server (sandbox): APP_URL=https://padel-trainer-tracker-sandbox.mehdi-saas.duckdns.org ./build-android.sh debug
set -euo pipefail
cd "$(dirname "$0")"
mode="${1:-debug}"
docker build -q -t padelboost-android -f docker/Dockerfile.android docker >/dev/null
npx cap sync android
task=assembleDebug; [ "$mode" = release ] && task=bundleRelease
docker run --rm -v "$PWD":/work -v padelboost-gradle:/root/.gradle -w /work/android padelboost-android ./gradlew --no-daemon "$task"

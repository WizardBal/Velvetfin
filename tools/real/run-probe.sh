#!/bin/bash
# Runs one probe on a real Jellyfin 12.4 server with the 2,900-item library.
# usage: tools/real/run-probe.sh <stock|path-to-zip-or-build-dir> <probe.js> <output-dir>
# stock runs the same server with no plugin installed.
# Optional env: VF_HIDDEN="Name,Name" (libraries off in feeds) VF_SMALL=1 (all card sizes Small) VF_W VF_H VF_LAYOUT=mobile
# VF_ACCOUNT=admin signs in as that rig person VF_TIMEOUT=<seconds> replaces the 900-second limit
# VF_LIBRARY=<fixture folder> replaces compare-library
# First time only: python tools/rig/make_library.py .test-results/compare-library --tier medium --ffmpeg <jellyfin>/ffmpeg.exe
set -u
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
case "$1" in
  stock) ZIP="$ROOT/plugin/src/Jellyfin.Plugin.Velvetfin/bin/Release/net10.0"; STOCK=--stock-control ;;
  *) ZIP="$1" ;;
esac
mkdir -p "$3"
cd "$ROOT" || exit 2
VF_E2E="$ROOT/plugin/tools/rig/e2e" VF_LABEL="$1" VF_PROBE="$2" VF_PROBE_OUT="$3" VF_TIMEOUT="${VF_TIMEOUT:-900}" timeout "${VF_TIMEOUT:-900}" python tools/rig/rig.py ${STOCK:-} \
  --jellyfin "$ROOT/.test-results/rig-runtime-12.4-full/rig-runtime-12.4/jellyfin" --plugin "$ZIP" --library medium \
  --library-root "${VF_LIBRARY:-$ROOT/.test-results/compare-library}" --journeys J-01 --lane journeys --runner-dir "$ROOT/tools/real" --browser-entry probe-run.js > "$3/rig.log" 2>&1
status=$?
echo "rig exit $status"
exit "$status"

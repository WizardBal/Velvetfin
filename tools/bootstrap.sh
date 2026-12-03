#!/bin/sh
set -eu
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
cd "$root"
case "${1-}" in
 --help|-h)
    printf '%s\n' 'Usage: sh tools/bootstrap.sh [--check|--help]' \
      'Set VELVETFIN_RIG_FIXTURES to a prepared .test-results folder to copy Jellyfin 12.0–12.4 web fixtures.' \
      'Alternatively, set VELVETFIN_RIG_RUNTIME to an existing Jellyfin 12.2 runtime to copy the pinned subset.' \
      'Default installs dependencies, browsers and Coverlet. --check inspects unit and browser inputs.'
    exit 0;;
 --check) exec node tools/bootstrap-check.cjs;;
 '') ;;
 *) printf '%s\n' 'Unknown option; use --help.' >&2; exit 2;;
esac
npm ci
npm ci --prefix tools/test-deps
export PLAYWRIGHT_BROWSERS_PATH="$root/.test-results/playwright-browsers"
node tools/test-deps/node_modules/playwright/cli.js install chromium firefox webkit
python3 tools/bootstrap_runtime.py --install-coverlet
node tools/bootstrap-check.cjs

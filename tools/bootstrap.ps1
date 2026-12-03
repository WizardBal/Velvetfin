param([switch]$Check, [switch]$Help)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
if ($Help) {
    Write-Host 'Usage: ./tools/bootstrap.ps1 [-Check] [-Help]'
    Write-Host 'Set VELVETFIN_RIG_FIXTURES to a prepared .test-results folder to copy Jellyfin 12.0–12.4 web fixtures.'
    Write-Host 'Alternatively, set VELVETFIN_RIG_RUNTIME to an existing Jellyfin 12.2 runtime to copy the pinned subset.'
    Write-Host 'Default installs dependencies, browsers and Coverlet. -Check inspects unit and browser inputs.'
    exit 0
}
Push-Location $root
try {
    if ($Check) { node tools/bootstrap-check.cjs; exit $LASTEXITCODE }
    npm ci
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    npm ci --prefix tools/test-deps
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    $env:PLAYWRIGHT_BROWSERS_PATH = Join-Path $root '.test-results/playwright-browsers'
    node tools/test-deps/node_modules/playwright/cli.js install chromium firefox webkit
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    python tools/bootstrap_runtime.py --install-coverlet
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    node tools/bootstrap-check.cjs
    exit $LASTEXITCODE
} finally { Pop-Location }

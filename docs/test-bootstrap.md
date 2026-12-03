# Test setup

Install Node.js satisfying `package.json`, Python 3 and the .NET 10 SDK. Linux may also require Playwright system libraries.

Supply the official Jellyfin web fixtures before running bootstrap. Run `python tools/bootstrap_runtime.py --official-web` on Windows or `python3 tools/bootstrap_runtime.py --official-web` on Linux. The command follows the official HTTPS mirror for each pinned Jellyfin 12.0–12.4 archive, verifies its SHA-256 and stages all five versions before copying their `jellyfin-web` files into `.test-results`.

Then run `./tools/bootstrap.ps1` in PowerShell on Windows or `sh tools/bootstrap.sh` on Linux. Bootstrap replaces the two `node_modules` directories with locked dependencies, installs the pinned Playwright browsers and Coverlet CLI, and checks the installed inputs.

To reuse local fixtures, set `VELVETFIN_RIG_FIXTURES` to the `.test-results` directory of a prepared checkout before running bootstrap. Keep the source and destination in separate directory trees. Bootstrap verifies the required fixture names and the existing exact 12.2 hashes in `tools/controls/run_controls.py`. It accepts matching destination files and refuses conflicting files or redirected paths. Use a prepared checkout whose runtime archives you trust.

For the pinned 12.2 subset only, set `VELVETFIN_RIG_RUNTIME` to a Jellyfin 12.2 runtime containing `jellyfin-web`. Bootstrap verifies and copies the ten pinned files into `.test-results/rig-runtime-12.2/jellyfin-web`. Restore the additional native web files separately when using this option. Choose one of `--official-web`, `VELVETFIN_RIG_FIXTURES` and `VELVETFIN_RIG_RUNTIME`.

Native journeys need complete runtimes. Use the runtime locations in `tools/rig/runtime-registry.json`.

The disposable rig uses fixed synthetic accounts from `plugin/tests/rig/seeded-people.json`. Keep its generated account and session receipts in local test output. The source hygiene check binds the reviewed synthetic fixture used by the repository’s single-file secret scanning exception.

Use `./tools/bootstrap.ps1 -Check` or `sh tools/bootstrap.sh --check` to inspect unit inputs and browser executables without downloads or writes. `-Help` or `--help` prints usage. The check does not run tests, verify browser system libraries, or certify a full rig runtime. Run `npm run test:unit` or `npm run test:browser` after setup. A setup failure produces a failed gate receipt; it is not a test pass.

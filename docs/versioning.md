# Versioning and delivery

Every delivered build has its own strictly increasing four-part version
(`major.minor.patch.revision`, starting at `1.0.0.0`). Never reuse a delivered
version for different code, and never lower the version: Jellyfin retains the
higher version and the plugin catalog only offers upgrades.

## Before any release

1. Set `<Version>`, `<AssemblyVersion>`, and `<FileVersion>` together in
   `plugin/src/Jellyfin.Plugin.Velvetfin/Jellyfin.Plugin.Velvetfin.csproj`.
2. Add user-facing release notes under `## What's new in <version>` in
   `plugin/CHANGELOG.md`.
3. Run the verification gates (`npm run check` / `tools/check_server.py` /
   `tools/check_bindings.py` / `tools/check_packaging.py` /
   `tools/test_release_hygiene.py`).
4. Package with `tools/package.py --candidate-only --flat` and
   `tools/source_zip.py` so the binary and source archives share the exact
   version and verified assembly hash.

Keep the exact archive that was tested: never rebuild or replace a published
archive under the same version number. If any change is needed after packaging,
increment the version and re-run verification.

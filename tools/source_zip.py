"""Zip the Velvetfin source (plugin, tests, tools) without generated artifacts."""
import shutil, sys, tempfile, zipfile
import xml.etree.ElementTree as ET
from pathlib import Path
from immutable_artifact import publish_immutable
from release_evidence import SOURCE_ARCHIVE_REPOSITORY_FILES, generated_source_path, private_source_path, source_archive_path

ROOT = Path(__file__).resolve().parents[1]  # repository root
VERSION = ET.parse(ROOT / "plugin/src/Jellyfin.Plugin.Velvetfin/Jellyfin.Plugin.Velvetfin.csproj").findtext(".//Version")
INCLUDE = [
    ".gitattributes", ".editorconfig", ".prettierrc.json", "package.json", "package-lock.json", "eslint.config.js", "stylelint.config.js", "tsconfig.json", "LICENSE", "THIRD_PARTY_NOTICES.md", "plugin/LICENSE", "README.md", "docs/versioning.md", "docs/clients.md", "docs/test-bootstrap.md", "tools/bootstrap.ps1", "tools/bootstrap.sh", "plugin/NuGet.config", "plugin/src", "plugin/harness",
    "CONTRIBUTING.md", "SECURITY.md", "Velvetfin.slnx", "docs/architecture.md", "plugin/bindtest", "plugin/tests", "plugin/tools", "plugin/package/README.md", "plugin/package/install-velvetfin.sh", "plugin/package/logo.png",
    *SOURCE_ARCHIVE_REPOSITORY_FILES,
    "tools/rig", "tools/quality-fixtures", "tools/controls", "tools/perf", "tools/mutation",
    "tools/build_dev.py", "tools/build_cfg_dev.py", "tools/package.py", "tools/source_zip.py",
    "tools/native_dispatch.cjs", "tools/native_scrollers.cjs", "tools/fixtures/jellyfin", "tools/browser",
    "tools/fixtures/performance/native-loaderless-worker-run250.json",
    "tools/fixtures/performance/native-loaderless-worker-run251.json",
    "tools/real/compare-run.js", "tools/real/probe-hover.js", "tools/real/probe-lcp.js", "tools/real/probe-library.js",
    "tools/real/probe-press.js", "tools/real/probe-routes.js", "tools/real/probe-rows.js", "tools/real/probe-run.js", "tools/real/run-probe.sh",
    "tests/browser", "tests/unit", "tests/rig", "tests/perf", "tests/server", "docs/screenshots",
    "tools/test_support.cjs", "tools/dom_runtime.cjs", "tools/check_all.cjs",
    "tools/report_coverage.cjs", "tools/instrument.cjs", "tools/admin_source.cjs", "tools/coverage-baseline.json", "tools/test-deps/package.json", "tools/test-deps/package-lock.json", "tools/test-deps/tools.json",
    "tools/build_browser_tests.py", "tools/build_verification.py", "tools/loading_diagnostics.js", "tools/check_server.py", "tools/check_bindings.py", "tools/check_packaging.py", "tools/check_installer.py", "tools/verify_release.py", "tools/check_hygiene.py", "tools/TESTING.md", "plugin/CHANGELOG.md",
]

(ROOT / "deliver").mkdir(parents=True, exist_ok=True)
out = ROOT / "deliver" / f"Velvetfin-source-{VERSION}.zip"
INCLUDE += [p.relative_to(ROOT).as_posix() for p in (ROOT / "tools").iterdir() if p.is_file() and p.suffix in {".cjs", ".mjs", ".py", ".md", ".json", ".js"}]
count = 0
files = {}
try:
    for name in INCLUDE:
        if generated_source_path(name) or private_source_path(name):
            continue
        path = source_archive_path(ROOT, name)
        for file in ([path] if path.is_file() else path.rglob('*')):
            relative = file.relative_to(ROOT)
            member = relative.as_posix()
            if generated_source_path(member) or private_source_path(member):
                continue
            if source_archive_path(ROOT, member).is_file():
                files[member] = file
except ValueError as error:
    raise SystemExit(str(error)) from None
with tempfile.TemporaryDirectory(prefix='.source-', dir=out.parent) as temp_dir:
    temporary = Path(temp_dir) / out.name
    with zipfile.ZipFile(temporary, "w", zipfile.ZIP_DEFLATED) as z:
        for relative, f in sorted(files.items()):
            # ZIP metadata must not depend on checkout timestamps or platform
            # permissions. Shell scripts remain executable when extracted.
            entry = zipfile.ZipInfo(relative, (1980, 1, 1, 0, 0, 0))
            entry.create_system = 3
            entry.external_attr = (0o100755 if f.suffix == '.sh' else 0o100644) << 16
            entry.compress_type = zipfile.ZIP_DEFLATED
            with f.open('rb') as source, z.open(entry, 'w') as target:
                shutil.copyfileobj(source, target)
            count += 1
        forbidden = [name for name in z.namelist() if any(
            part in {".test-results", ".artifacts", "__pycache__", "bin", "obj", "node_modules", "dotnet-tools"}
            for part in Path(name).parts
        )]
        if forbidden:
            raise SystemExit("Forbidden generated paths in source ZIP: " + ", ".join(forbidden))
    try:
        publish_immutable(temporary, out)
    except FileExistsError as error:
        raise SystemExit(str(error)) from error
print(out, count, "files", out.stat().st_size, "bytes")

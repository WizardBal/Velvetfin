"""Package the tested Velvetfin assembly for manual install on Jellyfin 12.x.

Usage (from the repository root): python tools/package.py
Writes deliver/Velvetfin-<version>.zip and copies install-velvetfin.sh next to it.
Use --candidate-only --flat with SOURCE_DATE_EPOCH for an isolated reproducible
flat catalog candidate. Use --release to write the catalog and checksums after public gates.
"""
import argparse
import json, os, shutil, subprocess, zipfile, sys, hashlib
import tempfile
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from pathlib import Path

parser = argparse.ArgumentParser(description='Build or promote a verified Velvetfin package.', allow_abbrev=False)
parser.add_argument('--candidate-only', action='store_true', help='Build an isolated candidate without promoting it.')
parser.add_argument('--flat', action='store_true', help='Use the flat catalog layout for an isolated candidate.')
parser.add_argument('--public', action='store_true', help='Require public release checks when promoting a candidate.')
parser.add_argument('--release', action='store_true', help='Write the catalog and checksums for the publicly verified flat candidate.')
options = parser.parse_args()
if options.release and (options.candidate_only or options.flat or options.public):
    parser.error('--release must be used alone')

from check_hygiene import changelog_entry as validate_changelog, check_guid_sources, assert_installer_lf
from immutable_artifact import publish_immutable
from flat_package import CATALOG_TARGET_ABI, flat_catalog_candidate, merge_catalog_history, release_checksum_text, write_flat_archive

ROOT = Path(__file__).resolve().parents[1]  # repository root
PLUGIN = ROOT / "plugin"
SRC = PLUGIN / "src" / "Jellyfin.Plugin.Velvetfin"
PKG = PLUGIN / "package"
OUT = ROOT / "deliver"
MANIFEST = ROOT / "manifest.json"
CHECKSUMS = ROOT / "SHA256SUMS"
VERSION = ET.parse(ROOT / "plugin/src/Jellyfin.Plugin.Velvetfin/Jellyfin.Plugin.Velvetfin.csproj").findtext(".//Version")
GUID = "7ec9b8b8-51c5-4462-bad0-63ba142c905e"

flat = options.flat
if flat and (not options.candidate_only or options.public):
    raise SystemExit('Use --flat with --candidate-only to build an isolated catalog archive')
if flat:
    try:
        source_epoch = int(os.environ['SOURCE_DATE_EPOCH'])
        if source_epoch < 0:
            raise ValueError('negative epoch')
        timestamp = datetime.fromtimestamp(source_epoch, timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')
    except (KeyError, ValueError, OverflowError, OSError) as error:
        raise SystemExit('Flat candidates require a valid non-negative SOURCE_DATE_EPOCH') from error

def published_file_bytes(path):
    if path.is_symlink() or (path.exists() and not path.is_file()):
        raise ValueError(f'Published {path.name} must be a regular file')
    try:
        return path.read_bytes()
    except FileNotFoundError:
        return None


def write_release_manifest():
    from release_evidence import freshness, sha256

    directory = ROOT / '.test-results/candidate-flat'
    archive = directory / f'Velvetfin-{VERSION}.zip'
    receipt_path = directory / 'candidate-verification.json'
    if any(not path.is_file() or path.resolve() != path for path in (archive, receipt_path)):
        raise ValueError('A passing flat candidate and its local verification receipt are required')
    receipt_bytes = receipt_path.read_bytes()
    receipt = json.loads(receipt_bytes)
    if (not isinstance(receipt, dict) or receipt.get('schema_version') != 2 or receipt.get('passed') is not True
            or receipt.get('candidate_only') is not True or receipt.get('archive') != archive.relative_to(ROOT).as_posix()):
        raise ValueError('A passing flat candidate and its local verification receipt are required')
    if issues := freshness(receipt, ROOT, archive, require_zip=True):
        raise ValueError('Flat candidate verification is stale: ' + ', '.join(issues))
    identity = receipt['identity']
    catalog = flat_catalog_candidate(archive, VERSION, identity['dllSha256'])
    recorded = receipt.get('catalog')
    if (receipt.get('dllSha256') != identity['dllSha256'] or catalog['zipSha256'] != identity['zipSha256']
            or not isinstance(recorded, dict)
            or any(recorded.get(key) != catalog[key] for key in ('tag', 'filename', 'zipSha256', 'version'))):
        raise ValueError('Flat candidate catalog metadata differs from the verified archive')

    published = published_file_bytes(MANIFEST)
    previous_checksums = published_file_bytes(CHECKSUMS)
    manifest = merge_catalog_history(catalog['manifest'], published)
    source = OUT / f'Velvetfin-source-{VERSION}.zip'
    installer = PKG / 'install-velvetfin.sh'
    if source.resolve() != source or installer.resolve() != installer:
        raise ValueError('Release checksums require regular source and installer files')
    asset_hashes = {archive: catalog['zipSha256'], source: sha256(source), installer: sha256(installer)}
    subprocess.run([sys.executable, str(ROOT / 'tools/verify_release.py'), '--zip', str(archive), '--public'],
                   check=True, cwd=ROOT)
    with tempfile.TemporaryDirectory(prefix='.manifest-', suffix='.tmp', dir=ROOT) as temporary:
        pending_manifest = Path(temporary) / MANIFEST.name
        pending_checksums = Path(temporary) / CHECKSUMS.name
        pending_manifest.write_text(json.dumps(manifest, ensure_ascii=False, indent=2, allow_nan=False) + '\n',
                                    encoding='utf-8', newline='\n')
        pending_checksums.write_text(release_checksum_text(asset_hashes), encoding='ascii', newline='\n')
        if (archive.resolve() != archive or receipt_path.resolve() != receipt_path
                or receipt_path.read_bytes() != receipt_bytes or freshness(receipt, ROOT, archive, require_zip=True)
                or any(path.resolve() != path or sha256(path) != digest for path, digest in asset_hashes.items())
                or published_file_bytes(MANIFEST) != published or published_file_bytes(CHECKSUMS) != previous_checksums):
            raise ValueError('Release artifacts or catalog history changed during public verification')
        pending_checksums.replace(CHECKSUMS)
        pending_manifest.replace(MANIFEST)
    print(MANIFEST, 'and', CHECKSUMS, 'updated from', archive.name, 'SHA-256', catalog['zipSha256'])


if options.release:
    try:
        write_release_manifest()
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        raise SystemExit(str(error)) from error
    raise SystemExit(0)


check_guid_sources(ROOT, GUID)
change_entry = validate_changelog(ROOT, VERSION)
assert_installer_lf(PKG / "install-velvetfin.sh")
subprocess.run([sys.executable,str(ROOT/'tools/verify_release.py'), '--candidate'],check=True,cwd=ROOT)

public_promotion = options.public and not options.candidate_only
candidate_dir = ROOT / '.test-results' / ('candidate-flat' if flat or public_promotion else 'candidate')
candidate_zip = candidate_dir / f'Velvetfin-{VERSION}.zip'
if not options.candidate_only:
    if not candidate_zip.is_file():
        build_hint = 'python tools/package.py --candidate-only'
        if public_promotion:
            build_hint += ' --flat'
        raise SystemExit('Build an isolated candidate first: ' + build_hint)
    # Verification runs before a byte reaches deliver/. Promotion copies the very
    # archive tested by the rig; it never rebuilds the timestamp or the DLL.
    archive_bytes = candidate_zip.read_bytes()
    command = [sys.executable, str(ROOT/'tools/verify_release.py'), '--zip', str(candidate_zip)]
    if public_promotion:
        try:
            if candidate_zip.resolve() != candidate_zip:
                raise ValueError('Public promotion requires a regular flat candidate archive')
            tested = json.loads((ROOT / '.test-results/server-verification.json').read_text(encoding='utf-8'))
            catalog = flat_catalog_candidate(candidate_zip, VERSION, tested['assemblySha256'])
            if catalog['zipSha256'] != hashlib.sha256(archive_bytes).hexdigest():
                raise ValueError('Flat candidate changed during promotion')
        except (OSError, ValueError, KeyError) as error:
            raise SystemExit(str(error)) from error
        command.append('--public')
    subprocess.run(command,check=True,cwd=ROOT)
    if candidate_zip.read_bytes() != archive_bytes:
        raise SystemExit('Candidate ZIP changed during release verification')
    promoted = OUT / candidate_zip.name
    try:
        with tempfile.TemporaryDirectory(prefix='verified-promotion-', dir=ROOT / '.test-results') as directory:
            snapshot = Path(directory) / candidate_zip.name
            snapshot.write_bytes(archive_bytes)
            publish_immutable(snapshot, promoted)
    except FileExistsError as error:
        raise SystemExit(str(error)) from error
    shutil.copy2(PKG/'install-velvetfin.sh',OUT/'install-velvetfin.sh')
    if promoted.read_bytes() != archive_bytes:
        raise SystemExit('Promoted ZIP differs from the tested candidate')
    print(promoted, promoted.stat().st_size, 'bytes; promoted exact tested archive')
    raise SystemExit(0)
dll = SRC / "bin" / "Release" / "net10.0" / "Jellyfin.Plugin.Velvetfin.dll"
tested=json.loads((ROOT/'.test-results/server-verification.json').read_text(encoding='utf-8'))
# A rebuild can change the embedded source revision even if the plugin source is identical.
dll_bytes = dll.read_bytes()
dll_digest = hashlib.sha256(dll_bytes).hexdigest()
assert dll_digest == tested['assemblySha256'], 'Build differs from the tested server assembly'
assert tested['assemblyVersion'] == VERSION, 'Assembly version differs from csproj'
outputs = sorted(p.name for p in dll.parent.iterdir())
assert outputs == ["Jellyfin.Plugin.Velvetfin.dll"], outputs  # nothing else may ship

meta = {
    "category": "General",
    "changelog": change_entry,
    "description": "A cinematic home screen and personal theme for Jellyfin.",
    "guid": GUID,
    "name": "Velvetfin",
    "overview": "A cinematic home screen and personal theme for Jellyfin.",
    "owner": "WizardBal",
    "targetAbi": CATALOG_TARGET_ABI,
    "timestamp": timestamp if flat else datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
    "version": VERSION,
    "status": "Active",
    "autoUpdate": False,
    "imagePath": "logo.png",
    "assemblies": [],
}

stage = (candidate_dir if flat else PKG) / 'stage'
assert stage.resolve().parent == (candidate_dir if flat else PKG).resolve() and stage.name == 'stage'
if stage.exists():
    shutil.rmtree(stage)
folder = stage / f"Velvetfin_{VERSION}"
folder.mkdir(parents=True)
(folder / dll.name).write_bytes(dll_bytes)
shutil.copy2(PKG / "logo.png", folder)
shutil.copy2(ROOT / "LICENSE", folder / "LICENSE")
shutil.copy2(SRC / "Assets" / "inter-OFL.txt", folder / "Inter-font-license.txt")
(folder / "meta.json").write_text(json.dumps(meta, indent=2) + "\n", encoding="utf-8", newline="\n")

candidate_dir.mkdir(parents=True, exist_ok=True)
zpath = candidate_zip
receipt_path = candidate_dir / 'candidate-verification.json'
if flat:
    receipt_path.unlink(missing_ok=True)
    write_flat_archive(folder, zpath, VERSION)
else:
    with zipfile.ZipFile(zpath, "w", zipfile.ZIP_DEFLATED) as z:
        for f in sorted(folder.rglob("*")):
            z.write(f, f.relative_to(stage).as_posix())
subprocess.run([sys.executable, str(ROOT / "tools/check_bindings.py"), str(zpath)], check=True, cwd=ROOT)
from release_evidence import write_receipt
receipt = {'passed': True, 'candidate_only': True, 'archive': zpath.relative_to(ROOT).as_posix(),
           'dllSha256': dll_digest}
if flat:
    catalog = flat_catalog_candidate(zpath, VERSION, tested['assemblySha256'])
    binding = json.loads((ROOT / '.test-results/release-package-verification.json').read_text(encoding='utf-8'))
    expected = {'version': VERSION, 'dllSha256': tested['assemblySha256'], 'zipSha256': catalog['zipSha256']}
    if binding != expected or receipt['dllSha256'] != tested['assemblySha256']:
        raise SystemExit('Flat catalog candidate does not match the ABI binding receipt')
    try:
        published = published_file_bytes(MANIFEST)
        catalog['manifest'] = merge_catalog_history(catalog['manifest'], published)
    except (OSError, ValueError) as error:
        raise SystemExit(f'Invalid published catalog history: {error}') from error
    receipt['catalog'] = catalog
    with tempfile.NamedTemporaryFile(prefix='.candidate-verification-', suffix='.tmp', dir=candidate_dir, delete=False) as pending:
        pending_path = Path(pending.name)
    try:
        write_receipt(pending_path, receipt, archive=zpath)
        recorded = json.loads(pending_path.read_text(encoding='utf-8'))
        if recorded['catalog'] != catalog or any(recorded['identity'].get(key) != value for key, value in expected.items()):
            raise SystemExit('Flat catalog candidate changed before publishing its verification receipt')
        if published_file_bytes(MANIFEST) != published:
            raise SystemExit('Flat catalog history changed before publishing its verification receipt')
        pending_path.replace(receipt_path)
    finally:
        pending_path.unlink(missing_ok=True)
else:
    write_receipt(receipt_path, receipt, archive=zpath)
print(zpath, zpath.stat().st_size, "bytes; candidate only, delivery gates remain required")
if flat:
    print('Run the public release gates before using --release to write the catalog and checksums.')
with zipfile.ZipFile(zpath) as z:
    for i in z.infolist():
        print("  ", i.filename, i.file_size)

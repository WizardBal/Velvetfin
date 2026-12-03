"""Deterministic flat catalog archive construction for isolated candidates."""
from datetime import datetime
from io import BytesIO
import json
import hashlib
import re
import stat
import sys
import zipfile
import xml.etree.ElementTree as ET
from pathlib import Path
from urllib.parse import urlsplit

GUID = '7ec9b8b8-51c5-4462-bad0-63ba142c905e'
CATALOG_TARGET_ABI = '12.0.0.0'
CATALOG_RELEASE_URL = 'https://github.com/WizardBal/Velvetfin/releases/download'
CATALOG_IMAGE_URL = 'https://raw.githubusercontent.com/WizardBal/Velvetfin/main/plugin/package/logo.png'
FILES = frozenset({'Jellyfin.Plugin.Velvetfin.dll', 'meta.json', 'logo.png',
                   'LICENSE', 'Inter-font-license.txt'})


def validate_meta(meta, version):
    if (not isinstance(version, str) or not re.fullmatch(r'[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+', version)
            or any(int(part) > 65535 for part in version.split('.'))):
        raise ValueError('Invalid four-part plugin version')
    if (not isinstance(meta, dict) or meta.get('name') != 'Velvetfin'
            or str(meta.get('guid', '')).lower() != GUID or meta.get('version') != version
            or meta.get('imagePath') != 'logo.png'):
        raise ValueError('Flat package metadata does not match Velvetfin identity and version')


def archive_plugin_paths(archive):
    """Identify a single DLL and its colocated metadata without extracting."""
    if any(info.orig_filename != info.filename for info in archive.infolist()):
        raise ValueError('Archive contains a truncated member name')
    members = archive.namelist()
    if len({name.casefold() for name in members}) != len(members):
        raise ValueError('Duplicate archive paths')
    if any(stat.S_ISLNK(info.external_attr >> 16) for info in archive.infolist()):
        raise ValueError('Archive contains a symbolic link')
    dll = 'Jellyfin.Plugin.Velvetfin.dll'
    names = [name for name in members if name == dll or name.endswith('/' + dll)]
    if len(names) != 1:
        raise ValueError('Archive must contain exactly one plugin DLL')
    prefix = names[0][:-len(dll)]
    if prefix and not re.fullmatch(r'Velvetfin_[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+/', prefix):
        raise ValueError('Invalid plugin archive folder')
    metadata = prefix + 'meta.json'
    if metadata not in members:
        raise ValueError('Plugin metadata must be alongside its DLL')
    return names[0], metadata


def plugin_file_data(path):
    """Read identity-checked package bytes in either supported layout."""
    with zipfile.ZipFile(path) as zipped:
        dll_name, meta_name = archive_plugin_paths(zipped)
        meta_bytes = zipped.read(meta_name)
        meta = json.loads(meta_bytes)
        if not isinstance(meta, dict):
            raise ValueError('Invalid package metadata')
        version = meta.get('version')
        validate_meta(meta, version)
        folder = 'Velvetfin_' + version
        if dll_name not in ('Jellyfin.Plugin.Velvetfin.dll', folder + '/Jellyfin.Plugin.Velvetfin.dll'):
            raise ValueError('Plugin folder and metadata version differ')
        return folder, zipped.read(dll_name), meta_bytes


def validate_release_archive(archive, version, dll_sha256):
    """Check the exact nested legacy or flat release layout and DLL identity."""
    with zipfile.ZipFile(archive) as zipped:
        entries = zipped.infolist()
        if any(info.orig_filename != info.filename for info in entries):
            raise ValueError('Release ZIP contains a truncated member name')
        members = zipped.namelist()
        names = set(members)
        if len({name.casefold() for name in members}) != len(members):
            raise ValueError('Release ZIP contains duplicate member paths')
        for entry in entries:
            file_type = stat.S_IFMT(entry.external_attr >> 16)
            if file_type == stat.S_IFLNK:
                raise ValueError('Release ZIP contains a symbolic link')
            if entry.is_dir() or file_type not in (0, stat.S_IFREG):
                raise ValueError(f'Release ZIP requires a regular file at {entry.filename}')
        flat = 'Jellyfin.Plugin.Velvetfin.dll' in names
        folder = '' if flat else f'Velvetfin_{version}/'
        required = {folder + name for name in ['Jellyfin.Plugin.Velvetfin.dll', 'LICENSE', 'Inter-font-license.txt']}
        if flat:
            required.update({'meta.json', 'logo.png'})
        if not required <= names:
            raise ValueError('Release ZIP missing required files: ' + ', '.join(sorted(required - names)))
        if hashlib.sha256(zipped.read(folder + 'Jellyfin.Plugin.Velvetfin.dll')).hexdigest() != dll_sha256:
            raise ValueError('Release ZIP DLL differs from the exercised server assembly')
        allowed = required | {folder + 'meta.json', folder + 'logo.png'}
        if names - allowed:
            raise ValueError('Release ZIP includes unexpected paths: ' + ', '.join(sorted(names - allowed)))
        if folder + 'meta.json' in names:
            manifest = json.loads(zipped.read(folder + 'meta.json'))
            if not isinstance(manifest, dict) or manifest.get('version') != version or manifest.get('guid') != GUID:
                raise ValueError('Release ZIP manifest identity disagrees with the project')
            if flat:
                validate_meta(manifest, version)


def _catalog_timestamp(timestamp):
    if not isinstance(timestamp, str) or not re.fullmatch(r'[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z', timestamp):
        raise ValueError('Flat catalog metadata requires a UTC timestamp')
    datetime.strptime(timestamp, '%Y-%m-%dT%H:%M:%SZ')


def flat_catalog_candidate(archive, version, dll_sha256):
    """Build the repository manifest from the same ZIP bytes used for both checksums."""
    archive = Path(archive)
    filename = f'Velvetfin-{version}.zip'
    if archive.name != filename:
        raise ValueError('Flat catalog candidate filename does not match the version')
    data = archive.read_bytes()
    snapshot = BytesIO(data)
    try:
        validate_release_archive(snapshot, version, dll_sha256)
        with zipfile.ZipFile(snapshot) as zipped:
            if set(zipped.namelist()) != FILES:
                raise ValueError('Catalog metadata requires the exact flat Velvetfin archive layout')
            if damaged := zipped.testzip():
                raise ValueError('Flat catalog archive contains a damaged file: ' + damaged)
            meta = json.loads(zipped.read('meta.json'))
    except zipfile.BadZipFile as error:
        raise ValueError('Invalid flat catalog candidate ZIP') from error

    changelog = meta.get('changelog')
    if not isinstance(changelog, str) or not changelog.strip() or meta.get('targetAbi') != CATALOG_TARGET_ABI:
        raise ValueError('Flat catalog metadata requires a changelog and the supported target ABI')
    timestamp = meta.get('timestamp')
    _catalog_timestamp(timestamp)

    package_entry = {'guid': meta['guid'], 'name': meta['name']}
    for field in ('description', 'overview', 'owner', 'category'):
        value = meta.get(field)
        if not isinstance(value, str) or not value.strip():
            raise ValueError(f'Flat catalog metadata requires a nonempty {field}')
        package_entry[field] = value

    tag = f'v{version}'
    version_record = {
        'version': meta['version'],
        'changelog': changelog,
        'targetAbi': meta['targetAbi'],
        'sourceUrl': f'{CATALOG_RELEASE_URL}/{tag}/{filename}',
        'checksum': hashlib.md5(data, usedforsecurity=False).hexdigest(),
        'timestamp': timestamp,
    }
    package_entry['imageUrl'] = CATALOG_IMAGE_URL
    package_entry['versions'] = [version_record.copy()]
    return {
        'tag': tag,
        'filename': filename,
        'zipSha256': hashlib.sha256(data).hexdigest(),
        'version': version_record,
        'manifest': [package_entry],
    }


def _catalog_version_parts(value, field):
    if not isinstance(value, str) or not re.fullmatch(r'(0|[1-9][0-9]{0,4})(\.(0|[1-9][0-9]{0,4})){3}', value):
        raise ValueError(f'Catalog {field} must be a canonical four-part version')
    parts = tuple(map(int, value.split('.')))
    if max(parts) > 65535:
        raise ValueError(f'Catalog {field} must be a canonical four-part version')
    return parts


def _validate_catalog_url(value, field):
    if isinstance(value, str) and not re.search(r'[\s\\#]', value):
        url = urlsplit(value)
        if url.scheme == 'https' and url.hostname and url.username is None and url.password is None and url.port != 0:
            return
    raise ValueError(f'Catalog {field} must be a public HTTPS URL')


def merge_catalog_history(current, published_bytes):
    """Keep the published versions and add a verified, strictly newer candidate."""
    if published_bytes is None:
        return current

    def unique_fields(pairs):
        if len({key.casefold() for key, _ in pairs}) != len(pairs):
            raise ValueError('Published catalog contains a duplicate field')
        return dict(pairs)

    published = json.loads(published_bytes, object_pairs_hook=unique_fields)
    json.dumps(published, allow_nan=False)
    if (not isinstance(published, list) or len(published) != 1 or not isinstance(published[0], dict)
            or published[0].get('guid') != GUID or published[0].get('name') != 'Velvetfin'):
        raise ValueError('Published catalog must contain exactly one Velvetfin package')
    old_package, = published
    for field in ('description', 'overview', 'owner', 'category'):
        value = old_package.get(field)
        if not isinstance(value, str) or not value.strip():
            raise ValueError(f'Published catalog requires a nonempty {field}')
    _validate_catalog_url(old_package.get('imageUrl'), 'imageUrl')

    history = old_package.get('versions')
    if not isinstance(history, list) or not history:
        raise ValueError('Published catalog requires a nonempty version history')
    releases = {}
    for release in history:
        if not isinstance(release, dict):
            raise ValueError('Published catalog version record must be an object')
        number = _catalog_version_parts(release.get('version'), 'version')
        if number in releases:
            raise ValueError('Published catalog contains a duplicate version')
        _catalog_version_parts(release.get('targetAbi'), 'targetAbi')
        _catalog_timestamp(release.get('timestamp'))
        _validate_catalog_url(release.get('sourceUrl'), 'sourceUrl')
        changelog, checksum = release.get('changelog'), release.get('checksum')
        if not isinstance(changelog, str) or not changelog.strip():
            raise ValueError('Published catalog requires a nonempty changelog')
        if not isinstance(checksum, str) or not re.fullmatch(r'[a-f0-9]{32}', checksum):
            raise ValueError('Published catalog requires a lowercase MD5 checksum')
        releases[number] = release

    package, = current
    release, = package['versions']
    number = _catalog_version_parts(release['version'], 'version')
    latest = max(releases)
    if number < latest:
        raise ValueError('Published catalog contains a version newer than the candidate')
    if number == latest:
        if history[0]['version'] != release['version']:
            raise ValueError('The matching candidate must be the first published version')
        if (releases[number] != release or
                any(old_package.get(key) != value for key, value in package.items() if key != 'versions')):
            raise ValueError('Candidate is already published with different archive bytes or metadata')
    else:
        releases[number] = release

    return [{**old_package, **package, 'versions': [releases[key] for key in sorted(releases, reverse=True)]}]


def write_flat_archive(folder, destination, version):
    """Write fixed-order, fixed-ZIP-metadata archive from exactly five files.

    Callers supply stable metadata bytes; this function makes no time-dependent
    changes and writes only the specified candidate destination.
    """
    folder, destination = Path(folder), Path(destination)
    entries = list(folder.iterdir())
    if {entry.name for entry in entries} != FILES or any(not entry.is_file() or entry.is_symlink() for entry in entries):
        raise ValueError('Flat package requires exactly the five regular plugin files')
    try:
        meta = json.loads((folder / 'meta.json').read_text(encoding='utf-8'))
    except (OSError, ValueError) as error:
        raise ValueError('Invalid flat package metadata') from error
    validate_meta(meta, version)
    with zipfile.ZipFile(destination, 'w', compression=zipfile.ZIP_DEFLATED) as archive:
        for name in sorted(FILES):
            info = zipfile.ZipInfo(name, (1980, 1, 1, 0, 0, 0))
            info.create_system = 3
            info.external_attr = 0o100644 << 16
            info.compress_type = zipfile.ZIP_DEFLATED
            archive.writestr(info, (folder / name).read_bytes())


def release_checksum_text(hashes):
    """Format the public checksum file in binary, source, installer order."""
    return ''.join(f'{digest}  {path.name}\n' for path, digest in hashes.items())


def verify_public_assets(root, tag, release, previous_catalog=None):
    """Match downloaded release files to the exact public tag and catalog."""
    from release_evidence import sha256, validate_source_archive

    project = root / 'plugin/src/Jellyfin.Plugin.Velvetfin/Jellyfin.Plugin.Velvetfin.csproj'
    version = ET.parse(project).findtext('.//Version')
    _catalog_version_parts(version, 'version')
    if tag != f'v{version}' or not isinstance(release, dict) or release.get('tagName') != tag:
        raise ValueError('The release tag must match the project version')
    if not isinstance(release.get('isDraft'), bool) or not isinstance(release.get('assets'), list):
        raise ValueError('Release metadata is incomplete')

    out = root / 'deliver'
    archive = out / f'Velvetfin-{version}.zip'
    files = (archive, out / f'Velvetfin-source-{version}.zip', out / 'install-velvetfin.sh')
    checksums = out / 'SHA256SUMS'
    expected = {path.name for path in (*files, checksums)}
    names = [asset.get('name') for asset in release['assets'] if isinstance(asset, dict)]
    if len(release['assets']) != len(expected) or sorted(map(str, names)) != sorted(expected):
        raise ValueError('The release must contain exactly the four public assets')
    if any(path.resolve() != path or not path.is_file() for path in (*files, checksums)):
        raise ValueError('A release asset is missing or not a regular file')
    recorded = (root / checksums.name).read_bytes()
    hashes = {path: sha256(path) for path in files}
    actual = release_checksum_text(hashes).encode('ascii')
    if checksums.read_bytes() != recorded or actual != recorded:
        raise ValueError('Release checksums differ from the prepared tag or asset bytes')

    hashes[checksums] = hashlib.sha256(recorded).hexdigest()
    by_name = {asset['name']: asset for asset in release['assets']}
    asset_ids = set()
    for path, digest in hashes.items():
        asset = by_name[path.name]
        asset_id = asset.get('id')
        size = asset.get('size')
        if (not isinstance(asset_id, str) or not asset_id.strip() or asset_id in asset_ids
                or asset.get('state') != 'uploaded' or type(size) is not int
                or size != path.stat().st_size or asset.get('digest') != 'sha256:' + digest):
            raise ValueError(f'GitHub uploaded asset metadata does not match the verified file: {path.name}')
        asset_ids.add(asset_id)

    _, dll, _ = plugin_file_data(archive)
    manifest = (root / 'manifest.json').read_bytes()
    candidate = flat_catalog_candidate(archive, version, hashlib.sha256(dll).hexdigest())
    current = json.loads(manifest)
    if (merge_catalog_history(candidate['manifest'], manifest) != current
            or merge_catalog_history(candidate['manifest'], previous_catalog) != current):
        raise ValueError('The tag catalog must include the verified release and preserve its history')
    validate_source_archive(root, version)
    if sha256(files[-1]) != sha256(root / 'plugin/package/install-velvetfin.sh'):
        raise ValueError('The release installer differs from the tagged source')
    return 'draft' if release['isDraft'] else 'published'


if __name__ == '__main__':
    if len(sys.argv) not in (3, 4):
        raise SystemExit('Usage: python tools/flat_package.py TAG RELEASE_METADATA_JSON [PREVIOUS_CATALOG]')
    try:
        metadata = json.loads(Path(sys.argv[2]).read_bytes())
        previous = Path(sys.argv[3]).read_bytes() if len(sys.argv) == 4 else None
        print(verify_public_assets(Path.cwd().resolve(), sys.argv[1], metadata, previous))
    except (OSError, ValueError, ET.ParseError, zipfile.BadZipFile) as error:
        raise SystemExit(str(error)) from error

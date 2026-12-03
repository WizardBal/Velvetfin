"""Provision Jellyfin web fixtures for development checks."""
import ast
from contextlib import closing
from fnmatch import fnmatchcase
import hashlib
from http.client import HTTPException, HTTPSConnection
import json
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import sys
import tempfile
from urllib.parse import urlsplit
import zipfile

ROOT = Path(__file__).resolve().parents[1]
VERSION_PREFIX = rb'console.info("[".concat("jellyfin-web","]\nversion: ").concat("'
OFFICIAL_WEB_HOST = 'repo.jellyfin.org'
OFFICIAL_WEB_ARCHIVES = {
    '12.0': '22a16178160c03f8c9d4bf4350449551b2f9901f708f41a632b2957ad5ae4a57',
    '12.1': 'e6290748a8674885865eb1f307161f8c455ae12a5cb5f9696e42a0162e182085',
    '12.2': 'ab247745b54cea9af2460c3d62622f5f30a323b02b92d11cea501b67b9a8d83f',
    '12.3': '64b81a7b01b4dfb4ad3380a367cdeaf59878d9070c0d5e0cf84025e58ed3e853',
    '12.4': 'd62b5b30390213680fd1fae5484082ae27b2a778cfd40a473ad7b1e4147d75a6',
}
OFFICIAL_WEB_PREFIX = 'jellyfin/jellyfin-web/'
WINDOWS_DEVICE_NAME = re.compile(r'CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|COM[1-9¹²³]|LPT[1-9¹²³]', re.IGNORECASE)

def provision_coverlet(root=ROOT):
    tools = root / 'tools/test-deps'
    tool_path = tools / 'dotnet'
    executable = tool_path / ('coverlet.exe' if os.name == 'nt' else 'coverlet')
    package = 'coverlet.console'
    version = json.loads((tools / 'tools.json').read_text(encoding='utf-8'))[package]
    path_option = ['--tool-path', str(tool_path)]

    def installed_version():
        if not tool_path.is_dir():
            return None
        result = subprocess.run(['dotnet', 'tool', 'list', package, *path_option, '--format', 'json'],
                                check=True, capture_output=True, text=True)
        return next((entry['version'] for entry in json.loads(result.stdout)['data']
                     if entry['packageId'].casefold() == package), None)

    installed = installed_version()
    if installed == version and executable.is_file():
        return version
    # Reinstall when the package record exists but its executable is missing.
    if installed and not executable.is_file():
        subprocess.run(['dotnet', 'tool', 'uninstall', package, *path_option], check=True)
        installed = None
    action = 'update' if installed else 'install'
    command = ['dotnet', 'tool', action, package, *path_option, '--version', version,
               '--add-source', 'https://api.nuget.org/v3/index.json']
    if installed:
        command.append('--allow-downgrade')
    subprocess.run(command, check=True)
    if not executable.is_file() or installed_version() != version:
        raise ValueError(f'Expected Coverlet {version} at {executable}')
    return version

def pins(root=ROOT):
    tree = ast.parse((root / 'tools/controls/run_controls.py').read_text(encoding='utf-8'))
    node = next(n for n in tree.body if isinstance(n, ast.Assign) and any(isinstance(t, ast.Name) and t.id == 'NATIVE_FILES' for t in n.targets))
    return ast.literal_eval(node.value)

def digest(data):
    return hashlib.sha256(data).hexdigest()

def redirected(info):
    return stat.S_ISLNK(info.st_mode) or getattr(info, 'st_file_attributes', 0) & 0x400

def reject_redirect(directory):
    try:
        info = directory.lstat()
    except FileNotFoundError:
        return
    # Windows junctions and other reparse points are not necessarily symlinks.
    if redirected(info):
        raise ValueError('Refusing symlink or reparse point in destination: ' + str(directory))
    if not stat.S_ISDIR(info.st_mode):
        raise ValueError('Destination component is not a directory: ' + str(directory))

def provision(source, root=ROOT, expected=None):
    expected = pins(root) if expected is None else expected
    source = Path(source).resolve(strict=True)
    web = source / 'jellyfin-web'
    if not web.is_dir():
        raise ValueError('Runtime must contain jellyfin-web/; provide the Jellyfin 12.2 runtime directory')
    files = {}
    for name, pin in expected.items():
        if Path(name).name != name or len(pin) != 64:
            raise ValueError('Invalid native fixture pin')
        data = (web / name).read_bytes()
        if digest(data) != pin:
            raise ValueError('Jellyfin 12.2 fixture differs from existing pin: ' + name)
        files[name] = data
    base = root.resolve()
    results = base / '.test-results'
    runtime = results / 'rig-runtime-12.2'
    destination = runtime / 'jellyfin-web'
    for directory in (results, runtime, destination):
        reject_redirect(directory)
        directory.mkdir(exist_ok=True)
        reject_redirect(directory)
        if directory.resolve().parent != directory.parent.resolve():
            raise ValueError('Destination escaped workspace: ' + str(directory))
    for name, data in files.items():
        target = destination / name
        if target.exists() or target.is_symlink():
            if target.is_symlink() or not target.is_file() or target.read_bytes() != data:
                raise ValueError('Refusing to overwrite conflicting fixture: ' + str(target))
    for name, data in files.items():
        target = destination / name
        if not target.exists():
            with target.open('xb') as stream:
                stream.write(data)
    return len(files)


def web_paths(root):
    registry = json.loads((root / 'tools/rig/runtime-registry.json').read_text(encoding='utf-8'))
    stable = [row for row in registry['servers'] if row['channel'] == 'stable' and row['required'] is True]
    if registry['schema_version'] != 1 or sorted(row['minor'] for row in stable) != ['12.0', '12.1', '12.2', '12.3']:
        raise ValueError('Required Jellyfin web fixture versions differ from the runtime registry')
    paths = {}
    for row in stable:
        path = Path(row['runtime'])
        if path.is_absolute() or path.anchor or '..' in path.parts or path.parts[:1] != ('.test-results',) or len(path.parts) < 2:
            raise ValueError('Invalid runtime registry path: ' + str(path))
        paths[row['minor']] = Path(*path.parts[1:]) / 'jellyfin-web'
    paths['12.4'] = Path('rig-runtime-12.4-full/rig-runtime-12.4/jellyfin/jellyfin-web')
    if len(set(paths.values())) != len(paths):
        raise ValueError('Multiple Jellyfin web fixtures share a runtime registry path')
    return paths


def check_directories(base, relative, create=False):
    directory = base
    for component in (None, *relative.parts):
        if component is not None:
            directory = directory / component
        reject_redirect(directory)
        if create:
            directory.mkdir(exist_ok=True)
            reject_redirect(directory)


def web_inventory(web):
    entries = {}

    def visit(directory):
        for child in directory.iterdir():
            info = child.lstat()
            if redirected(info):
                raise ValueError('Refusing symlink or reparse point in web fixtures: ' + str(child))
            relative = child.relative_to(web)
            if stat.S_ISREG(info.st_mode):
                entries[relative] = True
            elif stat.S_ISDIR(info.st_mode):
                entries[relative] = False
                visit(child)
            else:
                raise ValueError('Unexpected entry in web fixtures: ' + str(child))

    if web.exists():
        visit(web)
    return entries


def read_regular(file):
    info = file.lstat()
    if redirected(info) or not stat.S_ISREG(info.st_mode):
        raise ValueError('Expected a regular web fixture without a symlink or reparse point: ' + str(file))
    return file.read_bytes()


def validate_web(version, web, entries):
    patterns = ['index.html', 'main.jellyfin.bundle.js']
    if version == '12.2':
        patterns += ['main.jellyfin.*.css', 'themes/dark/theme.css', 'themes/purplehaze/theme.css',
                     'noto-sans-latin-400-normal.*.woff2',
                     'node_modules.@mui.icons-material.bundle.js']
    if version == '12.3':
        patterns += ['main.jellyfin.*.css', 'search.*.css', 'search.*.chunk.js']
    if version == '12.4':
        patterns += [language + '-json.*.js' for language in ('en-us', 'ar', 'ja', 'de')]
    for pattern in map(Path, patterns):
        matches = [file for file in entries if file.parent == pattern.parent and fnmatchcase(file.name, pattern.name)]
        if len(matches) != 1 or not entries[matches[0]]:
            raise ValueError(f'Expected exactly one web fixture for {pattern.as_posix()} in {web}')


def provision_web_set(source, root=ROOT):
    """Copy verified local web trees without writing until every destination has been checked."""
    source = Path(source).absolute()
    destination = root.resolve() / '.test-results'
    reject_redirect(destination)
    for directory in (*reversed(source.parents), source):
        reject_redirect(directory)
    source = source.resolve()
    if source.is_relative_to(destination) or destination.is_relative_to(source):
        raise ValueError('Fixture source and destination must not overlap')
    return _copy_web_set(source, destination, web_paths(root), root)


def _copy_web_set(source, destination, paths, root):
    manifest = {}
    for version, relative in paths.items():
        check_directories(source, relative)
        check_directories(destination, relative)
        origin, target = source / relative, destination / relative
        incoming, existing = web_inventory(origin), web_inventory(target)
        validate_web(version, origin, incoming)
        bundle = read_regular(origin / 'main.jellyfin.bundle.js')
        versions = re.findall(re.escape(VERSION_PREFIX) + rb'(\d+\.\d+\.\d+)","\\ncommit: "\)', bundle)
        if bundle.count(VERSION_PREFIX) != 1 or versions != [(version + '.0').encode()]:
            raise ValueError(f'Jellyfin {version} web bundle has an unexpected native version: {origin}')
        validate_web(version, target, incoming | existing)
        if version == '12.2':
            for name, pin in pins(root).items():
                if Path(name).name != name or not re.fullmatch(r'[0-9a-f]{64}', pin):
                    raise ValueError('Invalid native fixture pin: ' + name)
                if not incoming.get(Path(name)) or digest(read_regular(origin / name)) != pin:
                    raise ValueError('Jellyfin 12.2 fixture differs from existing pin: ' + name)
        for name, is_file in incoming.items():
            if name in existing and existing[name] != is_file:
                raise ValueError('Refusing to overwrite conflicting fixture: ' + str(target / name))
            if is_file:
                checksum = digest(read_regular(origin / name))
                if name in existing and digest(read_regular(target / name)) != checksum:
                    raise ValueError('Refusing to overwrite conflicting fixture: ' + str(target / name))
                manifest[relative / name] = (checksum, name in existing)

    for relative, (checksum, exists) in manifest.items():
        if exists:
            continue
        check_directories(source, relative.parent)
        data = read_regular(source / relative)
        if digest(data) != checksum:
            raise ValueError('Web fixture changed during copy: ' + relative.as_posix())
        check_directories(destination, relative.parent, create=True)
        with (destination / relative).open('xb') as stream:
            stream.write(data)
    return len(manifest)


def _download_official_archive(version, expected, archive):
    path = f'/files/server/windows/stable/v{version}/amd64/jellyfin_{version}-amd64.zip'
    checksum = hashlib.sha256()
    host = OFFICIAL_WEB_HOST
    while True:
        with closing(HTTPSConnection(host, timeout=60)) as connection:
            connection.request('GET', path)
            with connection.getresponse() as response:
                if host == OFFICIAL_WEB_HOST and response.status in {301, 302, 303, 307, 308}:
                    mirror = urlsplit(response.getheader('Location') or '')
                    if (mirror.scheme != 'https' or mirror.path != path or mirror.query or mirror.fragment
                            or not re.fullmatch(r'[a-z0-9-]+\.mirror\.jellyfin\.org', mirror.netloc, flags=re.IGNORECASE)):
                        raise ValueError(f'Official Jellyfin {version} archive returned an unexpected mirror redirect')
                    host = mirror.netloc
                    continue
                if response.status != 200:
                    raise ValueError(f'Official Jellyfin {version} archive returned HTTP {response.status}')
                while data := response.read(1024 * 1024):
                    archive.write(data)
                    checksum.update(data)
        break
    if checksum.hexdigest() != expected:
        raise ValueError(f'Official Jellyfin {version} archive has an unexpected SHA-256')
    archive.seek(0)


def _extract_official_web(archive, staging, relative):
    check_directories(staging, relative, create=True)
    web = staging / relative
    seen = set()
    with zipfile.ZipFile(archive) as zipped:
        for member in zipped.infolist():
            name = member.orig_filename
            if not name.startswith(OFFICIAL_WEB_PREFIX):
                continue
            directory = member.is_dir()
            kind = stat.S_IFMT(member.external_attr >> 16)
            expected_kind = stat.S_IFDIR if directory else stat.S_IFREG
            if kind not in (0, expected_kind) or member.external_attr & 0x400 or member.flag_bits & 1:
                raise ValueError(f'Expected a regular Jellyfin web archive entry: {name!r}')
            if name == OFFICIAL_WEB_PREFIX:
                continue
            inside = name[len(OFFICIAL_WEB_PREFIX):].removesuffix('/')
            parts = inside.split('/')
            if any(not part or part.endswith(('.', ' ')) or re.search(r'[\x00-\x1f<>:"\\|?*]', part)
                   or WINDOWS_DEVICE_NAME.fullmatch(part.partition('.')[0].rstrip()) for part in parts):
                raise ValueError(f'Invalid Jellyfin web archive path: {name!r}')
            key = inside.casefold()
            if key in seen:
                raise ValueError(f'Duplicate Jellyfin web archive path: {name!r}')
            seen.add(key)
            target = Path(*parts)
            if directory:
                check_directories(web, target, create=True)
            else:
                check_directories(web, target.parent, create=True)
                with zipped.open(member) as origin, (web / target).open('xb') as output:
                    shutil.copyfileobj(origin, output)


def provision_official_web(root=ROOT):
    """Verify pinned official archives and stage their web trees before publishing fixtures."""
    paths = web_paths(root)
    if set(paths) != set(OFFICIAL_WEB_ARCHIVES):
        raise ValueError('Official Jellyfin archives differ from the required web versions')
    destination = root.resolve() / '.test-results'
    check_directories(destination, Path(), create=True)
    with tempfile.TemporaryDirectory(prefix='official-web-', dir=destination) as directory:
        staging = Path(directory)
        if any(staging.name.casefold() == relative.parts[0].casefold() for relative in paths.values()):
            raise ValueError('Official Jellyfin staging directory overlaps a web fixture destination')
        for version, expected in OFFICIAL_WEB_ARCHIVES.items():
            with tempfile.TemporaryFile(dir=staging) as archive:
                _download_official_archive(version, expected, archive)
                _extract_official_web(archive, staging, paths[version])
        return _copy_web_set(staging, destination, paths, root)


if __name__ == '__main__':
    try:
        args = sys.argv[1:]
        if len(set(args)) != len(args) or set(args) - {'--official-web', '--install-coverlet'}:
            raise ValueError('Expected --official-web, --install-coverlet, or no arguments')
        source = os.environ.get('VELVETFIN_RIG_RUNTIME')
        fixtures = os.environ.get('VELVETFIN_RIG_FIXTURES')
        official = '--official-web' in args
        if sum(map(bool, (source, fixtures, official))) > 1:
            raise ValueError('Set only one of VELVETFIN_RIG_FIXTURES, VELVETFIN_RIG_RUNTIME and --official-web')
        if official:
            print('Verified and staged', provision_official_web(), 'official Jellyfin web files; server runtimes not installed.')
        elif fixtures:
            print('Copied/verified', provision_web_set(fixtures), 'Jellyfin web files; server runtimes not installed.')
        elif source:
            print('Copied/verified', provision(source), 'pinned Jellyfin 12.2 web fixtures; full rig runtime not installed.')
        else:
            print('No fixture source selected. Existing web fixtures will be used. See docs/test-bootstrap.md.')
        if '--install-coverlet' in args:
            print('Coverlet', provision_coverlet(), 'is ready.')
    except (OSError, ValueError, HTTPException, subprocess.CalledProcessError, zipfile.BadZipFile) as error:
        print('Runtime setup failed:', error, file=sys.stderr)
        sys.exit(2)

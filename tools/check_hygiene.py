"""Check source packaging exclusions and legacy identifiers in shipped text."""
from pathlib import Path
import hashlib, re, sys, zipfile

from release_evidence import generated_source_path, private_source_path

ROOT = Path(__file__).resolve().parents[1]
MARKERS = ('marquee.js', 'install-marquee', 'Jellyfin.Plugin.Marquee', 'BalMarquee')
# The old plugin type is referenced only to migrate saved configuration and prove that migration.
LEGACY_ALLOWLIST = {
    'marquee.js': {'tools/check_hygiene.py'},
    'install-marquee': {'tools/check_hygiene.py'},
    'BalMarquee': {'tools/check_hygiene.py'},
    'Jellyfin.Plugin.Marquee': {
        'plugin/harness/Release20Cases.cs',
        'plugin/harness/TaskMigration20Cases.cs',
        'plugin/harness/ConfigurationRead20Cases.cs',
        'tools/rig/recovery.py',
        'tools/rig/server_log.py',  # Matches only the owned legacy-configuration migration warning.
        'tools/installer_coverage.py',  # Validates the genuine legacy DLL in recovery evidence.
        'tools/controls/installer_interruptions.py',
        'tools/controls/installer-boundaries.json',
        'tools/test_installer_probe_evidence.py',
        'tools/check_installer.py',
        'tools/check_hygiene.py',
        'tools/test_release_hygiene.py',
    },
}
TEXT_SUFFIXES = {'.cjs', '.cs', '.html', '.js', '.json', '.md', '.py', '.sh', '.xml', '.yaml', '.yml'}
RIG_ACCOUNT_FIXTURE = 'plugin/tests/rig/seeded-people.json'
RIG_ACCOUNT_SHA256 = 'a4a130dd5f310522ec56fc910584e8016b244f3523fc595e122cc7927b2251e5'


def changelog_entry(root, version):
    path = Path(root) / 'plugin/CHANGELOG.md'
    if not path.is_file():
        raise ValueError(f'CHANGELOG.md has no entry for {version}')
    text = path.read_text(encoding='utf-8')
    match = re.search(rf"(?ms)^##\s+What's new in {re.escape(version)}\s*$\n(.*?)(?=^##\s|\Z)", text)
    if not match:
        raise ValueError(f'CHANGELOG.md has no entry for {version}')
    entry = match.group(1).strip()
    deny = [r'\bcontrol\b', r'\bharness\b', r'\bagent\b', r'\breceipt\b']
    other_build = any(found != version for found in re.findall(r'(?<![\w.])\d+\.\d+\.\d+\.\d+(?![\w.])', entry))
    if other_build or any(re.search(pattern, entry, re.IGNORECASE) for pattern in deny):
        raise ValueError(f'CHANGELOG.md entry for {version} contains internal wording or another build number')
    return entry

def check_guid_sources(root, expected):
    src = Path(root) / 'plugin/src/Jellyfin.Plugin.Velvetfin'
    plugin = (src / 'Plugin.cs').read_text(encoding='utf-8')
    config = (src / 'Configuration/configPage.html').read_text(encoding='utf-8')
    found = re.search(r'new\("([0-9a-f-]{36})"\)', plugin)
    page = re.search(r"var pluginId = '([0-9a-f-]{36})'", config)
    values = [expected, found.group(1) if found else None, page.group(1) if page else None]
    if any(value != expected for value in values):
        raise ValueError('Plugin GUID copies disagree: ' + repr(values))

def assert_installer_lf(path):
    if b'\r' in Path(path).read_bytes():
        raise ValueError('Installer must use LF line endings (contains CR)')

def check(root=ROOT, archive_path=None):
    root = Path(root)
    issues = []
    rig_accounts = root / RIG_ACCOUNT_FIXTURE
    if rig_accounts.is_file():
        data = rig_accounts.read_bytes().replace(b'\r\n', b'\n')
        if hashlib.sha256(data).hexdigest() != RIG_ACCOUNT_SHA256:
            issues.append(f'{RIG_ACCOUNT_FIXTURE}: reviewed synthetic account fixture changed')
    scan = [root / 'Velvetfin-project-brief.md', root / 'README.md', root / 'plugin/CHANGELOG.md',
            root / 'tools/TESTING.md']
    scan += [p for folder in (root / 'plugin', root / 'tools', root / 'tests') for p in folder.rglob('*')
            if p.is_file() and p.suffix.lower() in TEXT_SUFFIXES and not generated_source_path(p.relative_to(root).as_posix())
            and not private_source_path(p.relative_to(root).as_posix())]
    for path in dict.fromkeys(scan):
        if not path.is_file():
            continue
        rel = path.relative_to(root).as_posix()
        try:
            text = path.read_text(encoding='utf-8')
        except UnicodeDecodeError:
            continue
        for marker in MARKERS:
            if marker.lower() in text.lower() and rel not in LEGACY_ALLOWLIST.get(marker, set()):
                issues.append(f'{rel}: stale identifier {marker}')
    if archive_path:
        with zipfile.ZipFile(archive_path) as archive:
            names = archive.namelist()
            for name in names:
                if generated_source_path(name):
                    issues.append(f'source ZIP includes generated path: {name}')
                if private_source_path(name):
                    issues.append(f'source ZIP includes private planning document: {name}')
                try:
                    text = archive.read(name).decode('utf-8')
                except (UnicodeDecodeError, KeyError, OSError):
                    continue
                for marker in MARKERS:
                    if marker.lower() in text.lower() and name not in LEGACY_ALLOWLIST.get(marker, set()):
                        issues.append(f'{name}: stale identifier {marker}')
    return issues

if __name__ == '__main__':
    root = ROOT
    archive = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else None
    issues = check(root, archive)
    if issues:
        print('\n'.join(issues))
        raise SystemExit(1)
    print('Hygiene checks passed')

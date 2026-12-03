"""Deterministic legacy-nested plugin archive helpers for upgrade and installer checks."""
from __future__ import annotations

from io import BytesIO
import hashlib
import json
import os
from pathlib import Path
import zipfile

LEGACY_VERSION = '1.2.0.0'
LEGACY_FOLDER = f'Velvetfin_{LEGACY_VERSION}'
LEGACY_DLL_MEMBER = f'{LEGACY_FOLDER}/Jellyfin.Plugin.Velvetfin.dll'
LEGACY_FIXTURE_REL = f'.test-results/legacy-nested-fixture/Velvetfin-{LEGACY_VERSION}.zip'
LEGACY_DLL_BYTES = b'velvetfin-legacy-nested-fixture-dll\n'
LEGACY_META = {
    'category': 'General',
    'changelog': 'Synthetic legacy-nested baseline fixture.',
    'description': 'A cinematic home screen and personal theme for Jellyfin.',
    'guid': '7ec9b8b8-51c5-4462-bad0-63ba142c905e',
    'name': 'Velvetfin',
    'overview': 'A cinematic home screen and personal theme for Jellyfin.',
    'owner': 'WizardBal',
    'targetAbi': '12.0.0.0',
    'timestamp': '2026-01-01T00:00:00Z',
    'version': LEGACY_VERSION,
    'status': 'Active',
    'autoUpdate': False,
    'imagePath': 'logo.png',
    'assemblies': [],
}


def legacy_nested_zip_bytes(version: str = LEGACY_VERSION) -> bytes:
    """Build deterministic bytes for a valid legacy-nested plugin ZIP archive."""
    folder = f'Velvetfin_{version}'
    meta = dict(LEGACY_META, version=version)
    entries = (
        (f'{folder}/Inter-font-license.txt', b'fixture font license\n'),
        (f'{folder}/Jellyfin.Plugin.Velvetfin.dll', LEGACY_DLL_BYTES),
        (f'{folder}/LICENSE', b'GPL-3.0-only fixture license\n'),
        (f'{folder}/logo.png', b'\x89PNG\r\n\x1a\nfixture-logo\n'),
        (f'{folder}/meta.json', (json.dumps(meta, indent=2) + '\n').encode('utf-8')),
    )
    buffer = BytesIO()
    with zipfile.ZipFile(buffer, 'w', zipfile.ZIP_DEFLATED) as zipped:
        for member, data in entries:
            info = zipfile.ZipInfo(member, (1980, 1, 1, 0, 0, 0))
            info.create_system = 3
            info.external_attr = 0o100644 << 16
            info.compress_type = zipfile.ZIP_DEFLATED
            zipped.writestr(info, data)
    return buffer.getvalue()


LEGACY_ZIP_BYTES = legacy_nested_zip_bytes()
LEGACY_ZIP_SHA256 = hashlib.sha256(LEGACY_ZIP_BYTES).hexdigest()
LEGACY_DLL_SHA256 = hashlib.sha256(LEGACY_DLL_BYTES).hexdigest()


def write_legacy_nested_zip(path: Path, version: str = LEGACY_VERSION) -> Path:
    """Write a deterministic legacy-nested plugin ZIP archive if missing or different."""
    target = Path(path)
    payload = LEGACY_ZIP_BYTES if version == LEGACY_VERSION else legacy_nested_zip_bytes(version)
    target.parent.mkdir(parents=True, exist_ok=True)
    if not target.is_file() or target.read_bytes() != payload:
        target.write_bytes(payload)
    return target


def resolve_baseline_zip(root: Path, explicit: Path | None = None) -> Path:
    """Resolve an explicit/env baseline archive or materialize the deterministic fixture."""
    if explicit is not None:
        return Path(explicit).resolve()
    env_path = os.environ.get('VELVETFIN_BASELINE_ZIP', '').strip()
    if env_path:
        return Path(env_path).resolve()
    return write_legacy_nested_zip(Path(root) / LEGACY_FIXTURE_REL)

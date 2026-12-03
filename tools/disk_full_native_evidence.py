"""Independently inspect retained native disk-full phase observations."""
from __future__ import annotations

import hashlib
import json
from pathlib import Path


def errors(directory, minor, dll_sha256, version):
    """Return gaps in raw phase evidence; never trust a producer pass flag."""
    directory = Path(directory)
    issues = []
    try:
        process = json.loads((directory / 'process.json').read_text(encoding='utf-8'))
        offline = json.loads((directory / 'offline-receipt.json').read_text(encoding='utf-8-sig'))
        log = (directory / 'stdout.log').read_text(encoding='utf-8', errors='replace')
        if not process.get('healthy') or not process.get('listener', {}).get('passed'):
            issues.append('native health or listener ownership missing')
        if not str(process.get('actualVersion', '')).startswith(minor + '.'):
            issues.append('native runtime version mismatch')
        if process.get('expectedDllSha256') != dll_sha256:
            issues.append('plugin identity mismatch')
        if 'Loaded assembly Jellyfin.Plugin.Velvetfin, Version=' + version not in log:
            issues.append('expected plugin assembly not observed in native log')
        if not offline.get('passed') or offline.get('externalConnections'):
            issues.append('offline sampling failed')
        from rig.offline_webroot import verify_offline_webroot
        profile = json.loads((directory / 'offline-webroot.json').read_text(encoding='utf-8'))
        if Path(profile['configuredWebroot']).resolve() != (directory / 'offline-native-web').resolve() or not verify_offline_webroot(profile)['passed']:
            issues.append('offline webroot verification failed')
        from rig.server_log import scan
        if not scan(directory / 'stdout.log', scenario='disk-full', data=directory)['passed']:
            issues.append('native server log verification failed')
        for name in ('public', 'health', 'settings', 'index'):
            entry = process.get('http', {}).get(name, {})
            body = directory / (name + '.body')
            if entry.get('body') != body.name or entry.get('status') != 200:
                issues.append(name + ' response missing or unsuccessful')
                continue
            if hashlib.sha256(body.read_bytes()).hexdigest() != entry.get('sha256'):
                issues.append(name + ' response digest mismatch')
        public = json.loads((directory / 'public.body').read_bytes())
        if public.get('Version') != process.get('actualVersion'):
            issues.append('public runtime response mismatch')
        if b'Healthy' not in (directory / 'health.body').read_bytes():
            issues.append('health response is not healthy')
        from rig.recovery import has_injection
        if not has_injection((directory / 'index.body').read_bytes()):
            issues.append('index injection missing')
    except (OSError, ValueError, TypeError, KeyError) as error:
        issues.append('incomplete native raw evidence: ' + str(error))
    return issues

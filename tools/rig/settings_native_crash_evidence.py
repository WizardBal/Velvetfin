"""Inspect one disposable native settings-crash diagnostic, never release proof."""
import hashlib
import json
from pathlib import Path
import re
import sys
import uuid
import xml.etree.ElementTree as ET


def sha(data):
    return hashlib.sha256(data).hexdigest()


def inspect(root):
    root = Path(root).resolve()
    result = json.loads((root / 'settings-crash-diagnostic.json').read_text(encoding='utf-8'))
    summary = json.loads((root / 'run-summary.json').read_text(encoding='utf-8'))
    before = (root / 'settings-crash-before.xml').read_bytes()
    after = (root / 'settings-crash-after.xml').read_bytes()
    version = summary['pluginVersion']
    if not isinstance(version, str) or not re.fullmatch(r'\d+\.\d+\.\d+\.\d+', version):
        raise ValueError('Invalid installed plugin version')
    installed = (root / 'plugins' / ('Velvetfin_' + version) / 'Jellyfin.Plugin.Velvetfin.dll').read_bytes()
    nonce = result['control']['nonce']
    if str(uuid.UUID(nonce)) != nonce:
        raise ValueError('Invalid control nonce')
    request = json.loads((root / 'control-events' / (nonce + '-request.json')).read_text(encoding='utf-8'))
    response = json.loads((root / 'control-events' / (nonce + '-response.json')).read_text(encoding='utf-8'))
    if (Path(summary['runDirectory']).resolve() != root or request != {'nonce': nonce, 'action': 'restart'}
            or response != result['control'] or response['nonce'] != nonce or not response['passed']
            or response['oldProcess']['pid'] != summary['pid'] or not response['oldProcess']['exited']
            or response['newProcess']['pid'] == summary['pid'] or not response['listenerOwnership']['passed']
            or result['runtime'] != summary['runtimeVersion']
            or result['dll'] != summary['pluginDllSha256'] or result['dll'] != sha(installed)
            or any(response['dll'][field] != result['dll'] for field in ('expectedSha256', 'beforeSha256', 'restoredSha256'))
            or result['beforeSha256'] != sha(before) or result['afterSha256'] != sha(after)
            or result['beforeBytes'] != len(before) or result['afterBytes'] != len(after)
            or not (result['sentAt'] <= result['eventAt'] <= response['stopRequestedAt']
                    <= response['oldProcess']['exitedAt'] <= result['save']['at'])
            or 'error' not in result['save']):
        raise ValueError('Diagnostic identity, files, process, or interruption timing did not match')
    original = ET.fromstring(before)
    if original.findtext('HeroTag') != 'crash-baseline' or original.findtext('AccentColor') != '#123456':
        raise ValueError('The initial configuration is not the known valid baseline')
    try:
        saved = ET.fromstring(after)
        valid_xml = True
        values = {'heroTag': saved.findtext('HeroTag'), 'accentColor': saved.findtext('AccentColor')}
    except ET.ParseError:
        valid_xml, values = False, None
    return {'diagnosticOnly': True, 'runtime': result['runtime'], 'dllSha256': result['dll'],
            'beforeBytes': len(before), 'bytesAtObservedChange': result['sizeAtEvent'],
            'afterBytes': len(after), 'afterValidXml': valid_xml, 'afterValues': values,
            'requestFailedAfterOwnedExit': True}


if __name__ == '__main__':
    if len(sys.argv) != 2:
        raise SystemExit('Pass the retained disposable rig run directory')
    try:
        print(json.dumps(inspect(sys.argv[1]), indent=2))
    except (OSError, KeyError, TypeError, ValueError, ET.ParseError) as error:
        raise SystemExit('Diagnostic verification failed: ' + str(error)) from error

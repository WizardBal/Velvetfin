"""Fail on unexpected Velvetfin warnings and fatal native server output."""
from __future__ import annotations
from collections import Counter
from datetime import datetime
import hashlib
import json
from pathlib import Path, PurePath
import re

HEADER = re.compile(r'^\[([^\]\r\n]+)\]\s+\[([A-Z]{3,8})\]\s+\[[^\]\r\n]+\]\s+([^:\r\n]+):\s?(.*)$')
LEVELS = {'TRC', 'DBG', 'INF', 'WRN', 'ERR', 'FTL', 'CRT'}
BAD_LEVELS = {'WRN', 'ERR', 'FTL', 'CRT'}


def aware_epoch(value):
    value=re.sub(r'^(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d+) ([+-]\d{2}:\d{2})$',r'\1\2',value)
    parsed=datetime.fromisoformat(value.replace('Z','+00:00'))
    if parsed.tzinfo is None or parsed.utcoffset() is None:raise ValueError('Controlled warning timestamp has no date/UTC offset')
    return parsed.timestamp()


def controlled_logo_rules(artifacts: Path, owned: Path) -> tuple[list[dict], list[dict]]:
    """Recognize only real failed downloads from a completed, passing J20.

    The test provider's independent append-only log must contain the exact API
    snapshots' prefix. Real task times, error records and preserved image/backup
    snapshots bind each narrowly expected warning to its intentional download.
    """
    program_path = artifacts / 'journeys/program-receipt.json'
    calls_path = artifacts / 'provider-calls.jsonl'
    if not program_path.is_file() or not calls_path.is_file():
        return [], []
    try:
        program_bytes, calls_bytes = program_path.read_bytes(), calls_path.read_bytes()
        program = json.loads(program_bytes)
        actual_calls = [json.loads(line) for line in calls_bytes.decode('utf-8').splitlines() if line.strip()]
        qualified = []; consumed_events = set()
        for record in program.get('records', []):
            observed = record.get('observations') or {}
            if not re.fullmatch(r'(?:chromium|firefox|webkit)/(?:desktop|mobile|tv|desktop-legacy|mobile-legacy)/[1-9][0-9]*/J-20', record.get('name', '')):
                continue
            if observed.get('journey') != 'J-20' or record.get('status') != 'pass' or observed.get('status') != 'pass' or set(observed.get('assertions', [])) != {'visible', 'requests', 'state', 'console'}:
                continue
            verdicts = observed['server']['logoVerdicts']
            before, after, task = verdicts['before'], verdicts['after'], verdicts['completed']
            completed = task['LastExecutionResult']
            if task.get('State') != 'Idle' or task.get('Key') != 'VelvetfinEnglishLogos' or completed.get('Status') != 'Completed' or completed.get('Key') != task['Key'] or not task.get('Id') or completed.get('Id') != task['Id']:
                continue
            start, end = [aware_epoch(completed[key]) for key in ['StartTimeUtc', 'EndTimeUtc']]
            if start >= end or not before['calls'] == actual_calls[:len(before['calls'])] or not after['calls'] == actual_calls[:len(after['calls'])] or len(after['calls']) <= len(before['calls']):
                continue
            originals = {item['id']: item for item in before['items']}
            results = {item['id']: item for item in after['items']}
            if len(originals) != len(before['items']) or len(results) != len(after['items']):
                continue
            for event_index, event in enumerate(after['calls'][len(before['calls']):], len(before['calls'])):
                if event_index in consumed_events:
                    continue
                mode = event.get('action')
                if mode not in {'download:404', 'download:corrupt'}:
                    continue
                at = aware_epoch(event['at'])
                if not start <= at <= end:
                    continue
                matches = [item for item in originals.values() if item.get('Name') == event.get('title')]
                if len(matches) != 1:
                    continue
                item = matches[0]; saved = results.get(item['id']); state = after['state'].get(item['id'])
                if not saved or not state or state.get('Result') != 'error' or state.get('Stamp') != item.get('stamp'):
                    continue
                checked = aware_epoch(state['Checked'])
                image = item['image']
                if not start <= checked <= end or not re.fullmatch(r'[a-f0-9]{32}', item['id']) or not re.fullmatch(r'[a-f0-9]{64}', image['sha256']) or not isinstance(image['bytes'], int) or isinstance(image['bytes'], bool) or image['bytes'] <= 0:
                    continue
                if not Path(image['path']).resolve().is_relative_to(owned.resolve()):
                    continue
                if any(saved.get(key) != item.get(key) for key in ['Name', 'IsLocked', 'image', 'stamp', 'backups']):
                    continue
                exception = 'System.Net.Http.HttpRequestException: Response status code does not indicate success: 404 (Not Found).' if mode == 'download:404' else 'System.IO.InvalidDataException: The downloaded logo is not a readable image'
                consumed_events.add(event_index)
                qualified.append({'name': item['Name'], 'id': item['id'], 'mode': mode, 'exception': exception, 'record': record['name'], 'providerEventIndex': event_index, 'event': event, 'task': completed})
        grouped = {}
        for item in qualified:
            key = (item['name'], item['mode'])
            if key not in grouped:
                grouped[key] = {'id': 'controlled-j20-' + item['id'] + '-' + item['mode'].split(':')[1],
                                'category': 'Jellyfin.Plugin.Velvetfin.Logos.EnglishLogosTask',
                                'pattern': re.escape("[Velvetfin] Couldn't check the logo of " + item['name']),
                                'requiredStackLine': item['exception'], 'maximum': 0,
                                'reason': 'The actual passing J20 and independent provider log prove this intentional download failure, the completed native task, its error retry record and byte-identical original image/backups.',
                                'operations': []}
            grouped[key]['maximum'] += 1
            grouped[key]['operations'].append(item)
        references = [{'path': path.relative_to(artifacts).as_posix(), 'sha256': hashlib.sha256(raw).hexdigest()} for path, raw in [(program_path, program_bytes), (calls_path, calls_bytes)]] if grouped else []
        return list(grouped.values()), references
    except (OSError, UnicodeError, ValueError, KeyError, TypeError, AttributeError):
        return [], []


def expected_rules(scenario: str, data: Path) -> list[dict]:
    """Only these deliberately seeded, fail-closed recovery warnings are expected.

    Paths are exact owned fixture paths. Rules never accept errors, arbitrary
    plugin warnings, or more than one instance of the same startup warning.
    """
    rules = []
    if scenario in {'current-config-truncated', 'current-config-null', 'current-config-future'}:
        path = str(data / 'plugins/configurations/Jellyfin.Plugin.Velvetfin.xml')
        rules.append({'id': 'unreadable-owned-current-settings', 'category': 'Jellyfin.Plugin.Velvetfin.Plugin',
                      'pattern': r"\[Velvetfin\] Couldn't read the original settings at " + re.escape(path) + r': .+; the original is preserved and saving is blocked until it is repaired',
                      'maximum': 1, 'reason': 'This exact recovery fixture deliberately seeds unreadable or future settings and requires preservation and blocked saving.'})
    if scenario == 'current-config-damaged-journal':
        path = str(data / 'plugins/configurations/Jellyfin.Plugin.Velvetfin.xml')
        rules.append({'id': 'unreadable-owned-settings-journal', 'category': 'Jellyfin.Plugin.Velvetfin.Plugin',
                      'pattern': re.escape(f'[Velvetfin] Settings recovery at {path} requires repair; the original and journal are preserved'),
                      'requiredStackLine': 'System.IO.InvalidDataException: The Velvetfin settings journal is empty',
                      'minimum': 1, 'maximum': 1, 'reason': 'The exact seeded journal fails recovery while both original files are preserved.'})
    if scenario in {'current-config-directory', 'current-config-symlink'}:
        path = str(data / 'plugins/configurations/Jellyfin.Plugin.Velvetfin.xml')
        reason = f'A Velvetfin settings transaction path is a link or directory: {path}'
        rules.append({'id': 'blocked-owned-settings-initialization', 'category': 'Jellyfin.Plugin.Velvetfin.Plugin',
                      'pattern': re.escape(f"[Velvetfin] Couldn't initialize settings at {path}: {reason}"),
                      'requiredStackLine': f'System.IO.IOException: {reason}',
                      'minimum': 1, 'maximum': 1, 'reason': 'Initialization rejects the exact seeded directory or link and preserves the original marker.'})
    if scenario == 'web-compatibility-fallback':
        rules.append({'id': 'unsupported-owned-web-contract', 'category': 'Jellyfin.Plugin.Velvetfin.Web.VelvetfinMiddleware',
                      'pattern': re.escape('[Velvetfin] The installed jellyfin-web build is unsupported or could not be read; Velvetfin is leaving the standard web client unchanged'),
                      'minimum': 1, 'maximum': 1, 'reason': 'The deliberately changed webroot must emit exactly one compatibility warning.'})
    if scenario in {'logo-state-truncated', 'logo-state-wrong-type', 'logo-state-future'}:
        rules.append({'id': 'unreadable-owned-logo-state', 'category': 'Jellyfin.Plugin.Velvetfin.Logos.EnglishLogosTask',
                      'pattern': re.escape('[Velvetfin] English logos state could not be read; its original file and all artwork are unchanged. Repair the state file before retrying.'),
                      'maximum': 1, 'reason': 'This exact recovery fixture deliberately runs the task with unreadable saved logo state; the real task must warn and preserve it.'})
    return rules


def scan(path: Path, *, scenario: str, data: Path) -> dict:
    path = Path(path)
    result = {'schema': 'velvetfin-server-log/v1', 'passed': False, 'scenario': scenario,
              'log': {'name': path.name}, 'records': [], 'expected': [], 'unexpected': [], 'errors': []}
    try:
        raw = path.read_bytes()
        result['log'].update({'bytes': len(raw), 'sha256': hashlib.sha256(raw).hexdigest()})
        text = raw.decode('utf-8-sig')
        if not text.strip():
            raise ValueError('Native server output is empty')
        records = []
        for line_number, line in enumerate(text.splitlines(), 1):
            match = HEADER.fullmatch(line)
            if match:
                timestamp, level, category, message = match.groups()
                records.append({'line': line_number, 'level': level, 'category': category,
                                'timestamp':timestamp,'message': message, 'lines': [line]})
            elif '[Velvetfin]' in line or line.startswith('[') and 'Jellyfin.Plugin.Velvetfin' in line:
                result['errors'].append('Unparsed Velvetfin output at line ' + str(line_number))
                if records:
                    records[-1]['lines'].append(line)
            elif records:
                records[-1]['lines'].append(line)
            elif 'Jellyfin.Plugin.Velvetfin' in line:
                result['errors'].append('Unparsed Velvetfin output at line ' + str(line_number))
        if not records:
            raise ValueError('Native server output contains no recognized log records')
        rules = expected_rules(scenario, data if isinstance(data, PurePath) else Path(data))
        logo_rules, references = controlled_logo_rules(path.parent, Path(data))
        rules += logo_rules
        result['controlledEvidence'] = references
        result['expectedRules'] = rules
        counts = Counter()
        consumed_operations=set()
        for record in records:
            if record['level'] in {'FTL', 'CRT'}:
                result['records'].append(record)
                result['unexpected'].append({**record, 'reason': 'Fatal native server output'})
                continue
            owned = record['category'].startswith('Jellyfin.Plugin.Velvetfin') or '[Velvetfin]' in record['message']
            if not owned:
                continue
            result['records'].append(record)
            if record['level'] not in LEVELS:
                result['unexpected'].append({**record, 'reason': 'Unrecognized production log severity'})
                continue
            if record['level'] not in BAD_LEVELS:
                continue
            rule = next((rule for rule in rules if record['level'] == 'WRN'
                         and record['category'] == rule['category']
                         and re.fullmatch(rule['pattern'], record['message'])
                         and (not rule.get('requiredStackLine') or rule['requiredStackLine'] in record['lines'])), None)
            operation=None
            if rule and rule.get('operations'):
                try:
                    at=aware_epoch(record['timestamp'])
                    operation=next((item for item in rule['operations'] if item['providerEventIndex'] not in consumed_operations and aware_epoch(item['task']['StartTimeUtc'])<=at<=aware_epoch(item['task']['EndTimeUtc'])),None)
                except (ValueError,TypeError,AttributeError):pass
                if operation is None:rule=None
            if rule:
                counts[rule['id']] += 1
            if rule and counts[rule['id']] <= rule['maximum']:
                if operation is not None:consumed_operations.add(operation['providerEventIndex'])
                result['expected'].append({**record, 'rule': rule['id'], 'reason': rule['reason']})
            else:
                result['unexpected'].append({**record, 'reason': 'Repeated expected warning' if rule else 'No exact scenario-scoped expected warning'})
        result['errors'].extend('Missing exact expected warning: ' + rule['id']
                                for rule in rules if counts[rule['id']] < rule.get('minimum', 0))
    except (OSError, UnicodeError, ValueError) as error:
        result['errors'].append(str(error))
    result['passed'] = not result['errors'] and not result['unexpected']
    return result


def retain(data: Path, scenario: str) -> dict:
    result = scan(data / 'stdout.log', scenario=scenario, data=data)
    (data / 'server-log-verification.json').write_text(json.dumps(result, indent=2) + '\n', encoding='utf-8', newline='\n')
    return result

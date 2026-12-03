"""Owned-run authority for the pure native startup qualifier.

Expected identity comes from bound run/fixture/browser/runtime data and the
initial authentication bootstrap, never evidence.context or producer flags.
"""
from copy import deepcopy
from dataclasses import dataclass
import hashlib
import json
from pathlib import Path
import re
from urllib.parse import urlsplit

from native_startup_evidence import PINS, qualified_indices, uid, number

FILES = {'sdk': 'node_modules.@jellyfin.sdk.bundle.js', 'main': 'main.jellyfin.bundle.js'}
CRITICAL = ['runtimeVersion', 'runtime', 'runDirectory', 'port', 'baseUrl', 'pluginVersion', 'pluginDllSha256', 'pluginZipSha256']
_TOKEN = object()


def sha(value):
    return hashlib.sha256(value).hexdigest()


def need(value, message):
    if not value:
        raise ValueError(message)


def bootstrap_key(bootstrap):
    need(isinstance(bootstrap, dict), 'Initial native bootstrap missing')
    auth, native = bootstrap.get('authenticationSource') or {}, bootstrap.get('nativeIdentity') or {}
    need(auth.get('endpoint') == 'Users/AuthenticateByName' and type(auth.get('status')) is int and auth['status'] == 200 and auth.get('userIdField') == 'User.Id' and auth.get('serverIdField') == 'ServerId', 'Actual native authentication provenance missing')
    user, server, token = bootstrap.get('userId'), bootstrap.get('serverId'), bootstrap.get('tokenSha256')
    need(re.fullmatch('[a-f0-9]{32}', uid(user)) and re.fullmatch('[a-f0-9]{32}', uid(server)) and isinstance(token, str) and re.fullmatch('[a-f0-9]{64}', token), 'Actual native actor/token missing')
    need(uid(native.get('uid')) == uid(native.get('userId')) == uid(user) and uid(native.get('serverId')) == uid(server), 'Actual native identity differs')
    return user, server, token


@dataclass(frozen=True)
class _OwnedContext:
    token: object
    summary: dict
    bootstrap: dict
    fixture_key: str
    expected: dict
    people_sha: str
    browser_sha: str
    runtime_sources: dict
    initial_document: dict
    initial_clock: tuple


def _read(root, path, consumed):
    path = Path(path).resolve()
    need(path.is_relative_to(root), 'Startup authority data escaped actual workspace')
    data = path.read_bytes()
    need(consumed.get(path.relative_to(root).as_posix()) == sha(data), 'Startup authority data missing from consumed inputs: ' + path.name)
    return data


def context_for_run(root, directory, summary, consumed, engine, setup):
    """Return authority only after all actual metadata/data bytes validate.

    Unsupported or unavailable authority yields None and never qualifies an
    error. Callers retain their existing strict guards in that case.
    """
    if engine != PINS['engine'] or not isinstance(setup, dict) or not setup.get('nativeStartup'):
        return None
    try:
        root, directory = Path(root).resolve(), Path(directory).resolve()
        need(directory.is_relative_to(root / '.test-results/rig-receipts') and re.fullmatch(r'run-\d+', directory.name), 'Owned retained run directory differs')
        actual_summary = json.loads(_read(root, directory / 'run-summary.json', consumed))
        need(actual_summary == summary and summary['runtimeVersion'] == PINS['serverVersion'], 'Actual native runtime summary differs')
        original_run = Path(summary['runDirectory'])
        need(original_run.name == directory.name and original_run.parent.name.lower() == 'velvetfin-rig', 'Original owned run identity differs')
        need(type(summary['port']) is int and 0 < summary['port'] <= 65535 and isinstance(summary['baseUrl'], str) and re.fullmatch(r'(?:/[A-Za-z0-9_-]+)*', summary['baseUrl']), 'Owned native base metadata missing')
        base = f"http://127.0.0.1:{summary['port']}{summary['baseUrl']}/"
        runtime = root / '.test-results/rig-runtime-12.2'
        need(Path(summary['runtime']).resolve() == runtime, 'Native runtime is outside owned pinned cache')
        profile = summary['nativeWebProfile']
        need(Path(profile['sourceWebroot']).resolve() == runtime / 'jellyfin-web' and isinstance(profile['files'], list), 'Actual native source metadata missing')
        runtime_sources = {}
        for kind, name in FILES.items():
            path = runtime / 'jellyfin-web' / name; data = _read(root, path, consumed)
            entries = [row for row in profile['files'] if row.get('path') == name]
            need(sha(data) == PINS[kind] and len(entries) == 1 and entries[0].get('sourceSha256') == PINS[kind] and entries[0].get('configuredSha256') == PINS[kind] and entries[0].get('bytes') == len(data), 'Actual native source bytes/profile differ: ' + kind)
            runtime_sources[kind] = {'path': path.relative_to(root).as_posix(), 'sha256': sha(data), 'bytes': len(data)}
        browser_file = root / 'tools/test-deps/node_modules/playwright-core/browsers.json'
        browser_bytes = _read(root, browser_file, consumed)
        browsers = [row for row in json.loads(browser_bytes)['browsers'] if row.get('name') == 'webkit']
        need(len(browsers) == 1 and browsers[0].get('revision') == PINS['browserRevision'] and browsers[0].get('browserVersion') == PINS['browserVersion'], 'Actual browser metadata differs')
        people_bytes = _read(root, directory / 'people.json', consumed); people = json.loads(people_bytes)['users']
        bootstrap = setup['bootstrap']; user, server, token = bootstrap_key(bootstrap)
        matches = [(key, row) for key, row in people.items() if uid(row.get('Id')) == uid(user)]
        need(len(matches) == 1, 'Actual actor is not one owned fixture')
        expected = {'base': base, 'engine': engine, 'browserVersion': browsers[0]['browserVersion'], 'browserRevision': browsers[0]['revision'], 'serverVersion': summary['runtimeVersion'], 'expectedUserId': user, 'expectedServerId': server, 'tokenSha256': token}
        scope = setup['nativeStartup']; first = scope['firstDocument']; clock = scope['evidence']['context']
        need(isinstance(first, dict) and isinstance(first.get('requestGuid'), str) and first['requestGuid'] and number(first.get('at')) and number(clock.get('startedAt')) and number(clock.get('timeOrigin')), 'Initial owned document/clock missing')
        need(number(setup.get('startedAt')) and number(setup.get('completedAt')) and setup['startedAt'] <= first['at'] <= setup['completedAt'], 'Initial owned document is outside setup')
        coverage = scope['evidence'].get('coverage')
        if coverage:
            need(number(coverage.get('completedAt')) and coverage['completedAt'] <= setup['completedAt'], 'Startup coverage extends past initial setup')
        return _OwnedContext(_TOKEN, deepcopy(summary), deepcopy(bootstrap), matches[0][0], expected, sha(people_bytes), sha(browser_bytes), runtime_sources, deepcopy(first), (clock['startedAt'], clock['timeOrigin']))
    except (KeyError, TypeError, ValueError, AttributeError, OSError, UnicodeError):
        return None


def qualified_snapshot(snapshot, startup_context=None):
    """Recompute indices in THIS snapshot; raw arrays and all other errors stay."""
    empty = {'console_indices': [], 'socket_error_indices': [], 'joins': [], 'problems': []}
    if not isinstance(snapshot, dict) or not snapshot.get('nativeStartup'):
        return empty
    if not any(row.get('type') == 'error' for row in snapshot.get('console', []) if isinstance(row, dict)) and not any(row.get('errors') for row in snapshot.get('sockets', []) if isinstance(row, dict)):
        return empty
    if not isinstance(startup_context, _OwnedContext) or startup_context.token is not _TOKEN:
        return empty
    try:
        scope, context = snapshot['nativeStartup'], startup_context
        need(scope['schema'] == 'native-startup-snapshot/v1' and scope['authority']['schema'] == 'owned-native-startup-authority/v1', 'Native startup snapshot schema differs')
        authority = scope['authority']; need(authority['engine'] == context.expected['engine'] and authority['browserVersion'] == context.expected['browserVersion'], 'Actual native browser authority differs')
        need(authority['summary']['name'] == 'run-summary.json' and isinstance(authority['summary']['bodyText'], str) and sha(authority['summary']['bodyText'].encode()) == authority['summary']['sha256'], 'Initial summary bytes differ')
        original = json.loads(authority['summary']['bodyText'])
        need(all(key in original and key in context.summary and original[key] == context.summary[key] for key in CRITICAL), 'Owned summary changed startup authority')
        need(original['nativeWebProfile']['sourceWebroot'] == context.summary['nativeWebProfile']['sourceWebroot'], 'Initial native source metadata differs')
        for name in FILES.values():
            before = [row for row in original['nativeWebProfile']['files'] if row.get('path') == name]
            after = [row for row in context.summary['nativeWebProfile']['files'] if row.get('path') == name]
            need(len(before) == len(after) == 1 and all(before[0].get(field) == after[0].get(field) for field in ['sourceSha256', 'configuredSha256', 'bytes']), 'Initial native source metadata differs')
        need(authority['people']['name'] == 'people.json' and authority['people']['sha256'] == context.people_sha and authority['browser']['path'] == 'tools/test-deps/node_modules/playwright-core/browsers.json' and authority['browser']['sha256'] == context.browser_sha and authority['runtimeSources'] == context.runtime_sources, 'Owned native metadata bytes differ')
        need(scope['fixtureKey'] == context.fixture_key and bootstrap_key(scope['bootstrap']) == bootstrap_key(context.bootstrap), 'Initial native fixture/bootstrap authority differs')
        evidence, first = scope['evidence'], scope['firstDocument']
        need(first == context.initial_document and (evidence['context'].get('startedAt'), evidence['context'].get('timeOrigin')) == context.initial_clock, 'Startup document/clock differs from initial owned setup')
        need(isinstance(first['requestGuid'], str) and bool(first['requestGuid']) and number(first['at']), 'First native document identity missing')
        url, base = urlsplit(first['url']), urlsplit(context.expected['base'])
        need(url.scheme == base.scheme and url.hostname == base.hostname and url.port == base.port and not url.username and not url.password and not url.fragment and url.path in [base.path + 'web', base.path + 'web/', base.path + 'web/index.html'], 'First native document escaped owned base')
        documents = [row for row in snapshot['requests'] if row.get('requestGuid') == first['requestGuid'] and row.get('type') == 'document' and row.get('method') == 'GET' and row.get('status') == 200 and row.get('url') == first['url'] and number(row.get('at')) and abs(row['at'] - first['at']) <= 5]
        need(len(documents) == 1 and number(evidence['context']['startedAt']) and evidence['context']['startedAt'] <= first['at'] <= evidence['context']['startedAt'] + 5000, 'First native document is absent from this snapshot')
        return qualified_indices(evidence, snapshot['console'], snapshot['sockets'], expected=context.expected)
    except (KeyError, TypeError, ValueError, AttributeError, UnicodeError, OverflowError) as error:
        return {**empty, 'problems': [str(error)]}

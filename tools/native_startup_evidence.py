"""Independently join one pinned native startup cause; never filter global errors.

qualified_indices requires trusted row identity in expected. It ignores runner
joined/pass/nativeWebVerified flags. Callers must retain and check every other
console/socket error, HTTP error, exception and unhandled rejection themselves.
The owned-context adapter supplies authority to the mapped shared guards.
"""
import base64
import hashlib
import json
import math
import re
from urllib.parse import parse_qsl, unquote, urlsplit, urlunsplit

PINS = {
    'engine': 'webkit', 'browserVersion': '26.5', 'browserRevision': '2336', 'serverVersion': '12.2',
    'sdk': '3099b14b90b3940b4917108b630adbe250fc29b4f2d19d6737f46487aaf941fe',
    'main': '5ddd1a9db7171efe85d499687015c9c9b3fe9cda5822b9e1ea83b3907a22477e',
}
FILES = {'sdk': 'node_modules.@jellyfin.sdk.bundle.js', 'main': 'main.jellyfin.bundle.js'}
ERROR = 'WebSocket is closed before the connection is established.'
FINAL_EXPRESSION = 'JSON.stringify({timeOrigin:performance.timeOrigin,rows:window.__vfNativeStartup?.rows,snapshot:window.__vfNativeStartup?.snapshot()})'
CONSOLE = re.compile(r"WebSocket connection to '([^']+)' failed: WebSocket is closed before the connection is established\.")
IDENTITY = ['base', 'engine', 'browserVersion', 'browserRevision', 'serverVersion', 'expectedUserId', 'expectedServerId', 'tokenSha256']


def digest(value):
    return hashlib.sha256(value.encode('utf-8')).hexdigest()


def number(value):
    return type(value) in (int, float) and math.isfinite(value)


def integer_id(value):
    return type(value) is int and value > 0


def uid(value):
    return value.replace('-', '').lower() if isinstance(value, str) else ''


def rows(value):
    return value if isinstance(value, list) and all(isinstance(row, dict) for row in value) else []


def only(values):
    return values[0] if len(values) == 1 else None


def origin(url):
    return url.scheme, url.hostname, url.port or (80 if url.scheme in ('http', 'ws') else 443)


def clean(url):
    return not url.username and not url.password and not url.fragment


def base_url(value):
    url = urlsplit(value)
    if url.scheme != 'http' or url.hostname not in ('127.0.0.1', 'localhost', '::1') or not clean(url) or url.query:
        raise ValueError('Unowned startup base')
    return url._replace(path=url.path.rstrip('/') + '/')


def source_url(value, base, kind):
    try:
        url = urlsplit(value)
        if not clean(url) or origin(url) != origin(base) or unquote(url.path, errors='strict') != base.path + 'web/' + FILES[kind]:
            return None
        return urlunsplit((url.scheme, url.netloc, unquote(url.path, errors='strict'), url.query, ''))
    except (ValueError, TypeError, UnicodeError, KeyError):
        return None


def socket_address(value, base):
    try:
        url = urlsplit(value)
        if url.scheme == 'http':
            url = url._replace(scheme='ws')
        query = parse_qsl(url.query, keep_blank_values=True)
        if url.scheme != 'ws' or not clean(url) or origin(url)[1:] != origin(base)[1:] or url.path != base.path + 'socket' or len(query) != 1 or query[0][0] != 'ApiKey' or not query[0][1]:
            return None
        return {'url': urlunsplit(url._replace(query='ApiKey=REDACTED')), 'urlSha256': digest(urlunsplit(url)), 'tokenSha256': digest(query[0][1])}
    except (TypeError, ValueError, UnicodeError):
        return None


def same_actor(row, context):
    return uid(row.get('uid')) == uid(context['expectedUserId']) and uid(row.get('serverId')) == uid(context['expectedServerId'])


def native_stack(stack, sdk_urls, main_urls):
    if not isinstance(stack, str) or re.search(r'%(?![0-9a-fA-F]{2})', stack):
        return False
    try:
        decoded = unquote(stack, errors='strict')
    except UnicodeError:
        return False
    if re.search(r'velvetfin|mq-dev\.js', decoded, re.I):
        return False
    allowed, seen = {}, set()
    for kind, urls in [('sdk', sdk_urls), ('main', main_urls)]:
        for url in urls:
            allowed[url] = kind
            allowed[urlunsplit(urlsplit(url)._replace(query=''))] = kind
    frames = [frame for frame in re.split(r'\r?\n', decoded) if frame != '']
    if frames and frames[0] == 'eval code@':
        frames.pop(0)
    if not frames:
        return False
    for frame in frames:
        match = re.fullmatch(r'((?:[A-Za-z_$][A-Za-z0-9_$]*(?:\.[A-Za-z_$][A-Za-z0-9_$]*)*)?)@(https?://\S+):([1-9][0-9]*):([1-9][0-9]*)', frame)
        kind = allowed.get(match[2]) if match else None
        if not kind or 'eval' in match[1].split('.'):
            return False
        seen.add(kind)
    return seen == {'sdk', 'main'}


def script_proofs(evidence, base, start, end):
    scripts, commands = rows(evidence.get('scripts')), rows(evidence.get('scriptCommands'))
    if not scripts or len(commands) != len(scripts):
        return False
    for alias in scripts:
        index, kind = alias.get('commandIndex'), alias.get('kind')
        if type(index) is not int or not 0 <= index < len(commands) or kind not in FILES:
            return False
        command = commands[index]
        source = (command.get('response') or {}).get('scriptSource')
        if not isinstance(source, str) or not isinstance(alias.get('sessionId'), str) or not alias['sessionId'] or not isinstance(alias.get('scriptId'), str) or not alias['scriptId'] or not source_url(alias.get('url'), base, kind):
            return False
        if sum(other.get('commandIndex') == index for other in scripts) != 1 or sum((other.get('sessionId'), other.get('scriptId')) == (alias['sessionId'], alias['scriptId']) for other in scripts) != 1:
            return False
        if command.get('method') != 'Debugger.getScriptSource' or command.get('params') != {'scriptId': alias['scriptId']} or command.get('sessionId') != alias['sessionId'] or command.get('url') != alias['url'] or command.get('error'):
            return False
        if not all(number(command.get(key)) for key in ('startedAt', 'completedAt')) or not start <= command['startedAt'] <= command['completedAt'] <= end:
            return False
        if digest(source) != PINS[kind] or alias.get('sha256') != PINS[kind] or type(alias.get('bytes')) is not int or alias['bytes'] != len(source.encode('utf-8')):
            return False
    return True


def native_clock(events, session):
    captured = [row for row in events if row.get('sessionId') == session]
    anchors = [row for row in captured if row.get('kind') == 'willSend']
    if not anchors or any(row.get('kind') not in ('created', 'willSend', 'handshake', 'error', 'closed', 'frame') or row.get('kind') != 'created' and not number(row.get('nativeTimestamp')) for row in captured):
        return None
    if any(not number(row.get('wallTime')) or sum(other.get('requestId') == row.get('requestId') for other in anchors) != 1 for row in anchors):
        return None
    offsets = [row['wallTime'] * 1000 - row['nativeTimestamp'] * 1000 for row in anchors]
    if any(abs(offset - offsets[0]) > 2 for offset in offsets):
        return None
    return lambda row: offsets[0] + row['nativeTimestamp'] * 1000


def normal_close(row):
    payload = row.get('payloadData')
    if type(row.get('opcode')) is not int or row['opcode'] != 8 or not isinstance(payload, str):
        return False
    if payload == '':
        return True
    try:
        data = base64.b64decode(payload, validate=True)
        if base64.b64encode(data).decode() != payload or not 2 <= len(data) <= 125 or int.from_bytes(data[:2], 'big') not in (1000, 1001):
            return False
        data[2:].decode('utf-8', errors='strict')
        return True
    except (ValueError, UnicodeError):
        return False


def final_coverage(evidence, probe, address, base):
    coverage, end = evidence.get('coverage') or {}, evidence['context']['startedAt'] + 5000
    if coverage.get('startedAt') != evidence['context']['startedAt'] or not number(coverage.get('completedAt')) or not end <= coverage['completedAt'] <= end + 1000:
        return False
    sessions = {row.get('sessionId') for row in evidence['scripts']}
    commands = rows(coverage.get('commands'))
    if len(commands) != len(sessions) or any(row.get('sessionId') not in sessions or sum(other.get('sessionId') == row.get('sessionId') for other in commands) != 1 or row.get('method') != 'Runtime.evaluate' or row.get('params') != {'expression': FINAL_EXPRESSION, 'returnByValue': True} or row.get('params', {}).get('returnByValue') is not True or row.get('error') or (row.get('response') or {}).get('wasThrown') or (row.get('response') or {}).get('exceptionDetails') or (row.get('response') or {}).get('result', {}).get('type') != 'string' or not number(row.get('startedAt')) or not number(row.get('completedAt')) or not end <= row['startedAt'] <= row['completedAt'] <= coverage['completedAt'] for row in commands):
        return False
    command = only([row for row in commands if row.get('sessionId') == probe['sessionId']])
    if not command or command.get('method') != 'Runtime.evaluate' or command.get('params') != {'expression': FINAL_EXPRESSION, 'returnByValue': True} or command.get('error') or not number(command.get('startedAt')) or not number(command.get('completedAt')) or not end <= command['startedAt'] <= command['completedAt'] <= coverage['completedAt']:
        return False
    response = command.get('response') or {}
    if response.get('wasThrown') or response.get('exceptionDetails') or response.get('result', {}).get('type') != 'string':
        return False
    state = json.loads(response['result']['value']); row = state.get('snapshot') or {}; context = evidence['context']
    if not (state.get('timeOrigin') == context['timeOrigin'] == row.get('timeOrigin') and number(row.get('at')) and end <= row['at'] and command['startedAt'] - 20 <= row['at'] <= command['completedAt'] + 20 and all(row.get(key) == probe[key] for key in ('clientId', 'sdkId', 'wrapperId')) and integer_id(row.get('socketId')) and row['socketId'] != probe['socketId'] and type(row.get('readyState')) is int and row['readyState'] == 1 and row.get('sameCurrentWrapper') is True and same_actor(row, context) and socket_address(row.get('url'), base) == address):
        return False
    snapshots = rows(evidence.get('snapshots'))
    if not isinstance(state.get('rows'), list) or any(not isinstance(row, dict) or not number(row.get('at')) for row in state['rows']):
        return False
    if not any(snapshot.get('socketId') == row['socketId'] and snapshot.get('readyState') == 1 and snapshot.get('address') == address for snapshot in snapshots):
        return False
    return not any(number(snapshot.get('at')) and probe['at'] <= snapshot['at'] <= coverage['completedAt'] and (snapshot.get('timeOrigin') != probe['timeOrigin'] or not same_actor(snapshot, context) or any(snapshot.get(key) != probe[key] for key in ('clientId', 'sdkId', 'wrapperId'))) for snapshot in snapshots + state['rows'])


def _derive(evidence, console_rows, socket_rows, expected):
    context = evidence['context']
    if not isinstance(expected, dict) or any(key not in expected or context.get(key) != expected[key] for key in IDENTITY):
        raise ValueError('Trusted row identity differs or is missing')
    if evidence.get('schema') != 'native-startup-replacement-evidence/v4' or any(context.get(key) != value for key, value in PINS.items() if key not in ('sdk', 'main')):
        raise ValueError('Unsupported native source/browser version')
    base = base_url(expected['base'])
    if not all(re.fullmatch('[a-f0-9]{32}', uid(context[key])) for key in ('expectedUserId', 'expectedServerId')) or not re.fullmatch('[a-f0-9]{64}', context.get('tokenSha256', '')):
        raise ValueError('Invalid expected actor/token')
    if not number(context.get('startedAt')) or not number(context.get('timeOrigin')) or evidence.get('captureErrors') != [] or type(evidence.get('pauseCount')) is not int or evidence['pauseCount'] != 0 or evidence.get('probeLocation') != {'lineNumber': 1, 'columnNumber': 674639, 'endColumnNumber': 674937}:
        raise ValueError('Incomplete non-pausing native capture')
    start, end = context['startedAt'], context['startedAt'] + 5000
    if not script_proofs(evidence, base, start, end):
        raise ValueError('Actual raw debugger source reply missing or inconsistent')
    sources = rows(evidence.get('sources'))
    urls = {kind: {source_url(row.get('url'), base, kind) for row in sources if row.get('kind') == kind and row.get('status') == 200 and row.get('sha256') == PINS[kind] and source_url(row.get('url'), base, kind)} for kind in FILES}
    if not all(urls.values()) or any(row.get('kind') in FILES and (row.get('status') != 200 or row.get('sha256') != PINS[row['kind']]) for row in sources):
        raise ValueError('Served native source identity differs')
    auth, identity = evidence.get('authentication') or {}, evidence.get('nativeIdentity') or {}
    if auth.get('endpoint') != 'Users/AuthenticateByName' or auth.get('status') != 200 or not same_actor(identity, context) or uid(identity.get('userId')) != uid(context['expectedUserId']):
        raise ValueError('Native authentication/actor mismatch')
    def current_user(row):
        try:
            url, body = urlsplit(row['url']), row['response']['bodyText']
            return isinstance(body, str) and digest(body) == row.get('bodySha256') and uid(json.loads(body).get('Id')) == uid(row.get('userId')) == uid(context['expectedUserId']) and row.get('status') == 200 and row.get('method') == 'GET' and clean(url) and origin(url) == origin(base) and url.path.lower() in [(base.path + 'Users/' + context['expectedUserId']).lower(), (base.path + 'Users/Me').lower()] and number(row.get('at')) and start <= row['at'] <= end
        except (KeyError, TypeError, ValueError, AttributeError):
            return False
    if not any(current_user(row) for row in rows(evidence.get('currentUsers'))):
        raise ValueError('Actual current-user HTTP body missing or mismatched')
    events, probes, snapshots = rows(evidence.get('socketEvents')), rows(evidence.get('probes')), rows(evidence.get('snapshots'))
    candidates = []
    for console_index, error in enumerate(console_rows):
        if error.get('type') != 'error' or not number(error.get('at')) or not start <= error['at'] <= end or source_url(error.get('url'), base, 'sdk') not in urls['sdk']:
            continue
        match = CONSOLE.fullmatch(error.get('text', ''))
        address = socket_address(match[1], base) if match else None
        if not address or address['tokenSha256'] != expected['tokenSha256']:
            continue
        def matching_probe(row):
            location = row.get('location') or {}
            executed = {kind: {source_url(script.get('url'), base, kind) for script in evidence['scripts'] if script.get('sessionId') == row.get('sessionId') and script.get('kind') == kind} for kind in FILES}
            return row.get('probeId') == 8802 and type(row.get('readyState')) is int and row['readyState'] == 0 and row.get('sameCurrentWrapper') is True and same_actor(row, context) and row.get('timeOrigin') == context['timeOrigin'] and all(integer_id(row.get(key)) for key in ('clientId', 'sdkId', 'wrapperId', 'socketId')) and isinstance(row.get('sessionId'), str) and bool(row['sessionId']) and number(row.get('at')) and start <= row['at'] <= error['at'] + 20 and error['at'] - row['at'] <= 500 and row.get('address') == address and row.get('nextAddress') == address and location.get('sourceSha256') == PINS['sdk'] and isinstance(location.get('scriptId'), str) and bool(location['scriptId']) and source_url(location.get('url'), base, 'sdk') in urls['sdk'] and location.get('lineNumber') == 1 and type(location.get('columnNumber')) is int and 674639 <= location['columnNumber'] < 674937 and native_stack(row.get('stack'), executed['sdk'], executed['main'])
        probe = only([row for row in probes if matching_probe(row)])
        if not probe:
            continue
        script = only([row for row in evidence['scripts'] if row.get('sessionId') == probe['sessionId'] and row.get('scriptId') == probe['location']['scriptId']])
        main = only([row for row in evidence['scripts'] if row.get('sessionId') == probe['sessionId'] and row.get('kind') == 'main' and source_url(row.get('url'), base, 'main') in urls['main']])
        clock = native_clock(events, probe['sessionId'])
        if not script or script.get('kind') != 'sdk' or script.get('url') != probe['location']['url'] or not main or not clock:
            continue
        possible_errors = []
        for event in events:
            if event.get('kind') != 'error' or event.get('errorText') != ERROR:
                continue
            created = only([row for row in events if row.get('kind') == 'created' and row.get('sessionId') == event.get('sessionId') and row.get('requestId') == event.get('requestId')])
            if not created or not (created.get('address') or {}).get('urlSha256'):
                possible_errors.append(event)
            elif created['address']['urlSha256'] == address['urlSha256']:
                cause_clock = native_clock(events, event.get('sessionId'))
                if not cause_clock or probe['at'] - 1 <= cause_clock(event) <= probe['at'] + 500:
                    possible_errors.append(event)
        protocol_error = only(possible_errors)
        if not protocol_error or protocol_error.get('sessionId') != probe['sessionId']:
            continue
        old_created = only([row for row in events if row.get('kind') == 'created' and isinstance(row.get('requestId'), str) and row['requestId'] and row.get('sessionId') == probe['sessionId'] and row.get('address') == address and number(row.get('at')) and row['at'] <= probe['at'] + 20 and probe['at'] - row['at'] <= 1000 and row['requestId'] == protocol_error.get('requestId')])
        if not old_created:
            continue
        old = [row for row in events if (row.get('sessionId'), row.get('requestId')) == (probe['sessionId'], old_created['requestId'])]
        sent = only([row for row in old if row.get('kind') == 'willSend'])
        native_error = only([row for row in old if row.get('kind') == 'error'])
        if not sent or not probe['at'] - 1000 <= clock(sent) <= probe['at'] + 1 or sum(row.get('kind') == 'created' for row in old) != 1 or not native_error or not probe['at'] - 1 <= clock(native_error) <= probe['at'] + 500 or sum(row.get('kind') == 'handshake' for row in old) > 1 or not any(row.get('kind') == 'closed' and probe['at'] - 1 <= clock(row) <= probe['at'] + 500 for row in old) or any(row.get('kind') == 'handshake' and (row.get('status') != 101 or clock(row) < probe['at'] - 1) or row.get('kind') == 'frame' and (not normal_close(row) or clock(row) < probe['at'] - 1) for row in old):
            continue
        closed = [row for row in old if row.get('kind') == 'closed']
        first_closed = min(map(clock, closed))
        if any(not probe['at'] - 1 <= clock(row) <= probe['at'] + 500 for row in closed) or clock(native_error) > first_closed + 1 or any(row.get('kind') in ('handshake', 'frame') and clock(row) > first_closed + 1 for row in old):
            continue
        def replacement_created(row):
            related = [event for event in events if (event.get('sessionId'), event.get('requestId')) == (row.get('sessionId'), row.get('requestId'))]
            return row.get('kind') == 'created' and isinstance(row.get('requestId'), str) and row['requestId'] and row.get('sessionId') == probe['sessionId'] and row['requestId'] != old_created['requestId'] and row.get('address') == address and number(row.get('at')) and probe['at'] - 20 <= row['at'] <= probe['at'] + 750 and any(event.get('kind') == 'handshake' and event.get('status') == 101 and number(event.get('at')) and event['at'] <= end for event in related) and any(event.get('kind') == 'frame' and event.get('messageType') in ('ForceKeepAlive', 'KeepAlive') and number(event.get('at')) and event['at'] <= end for event in related)
        replacement = only([row for row in events if replacement_created(row)])
        if not replacement:
            continue
        newer = [row for row in events if (row.get('sessionId'), row.get('requestId')) == (probe['sessionId'], replacement['requestId'])]
        new_sent = only([row for row in newer if row.get('kind') == 'willSend'])
        handshake = only([row for row in newer if row.get('kind') == 'handshake'])
        if sum(row.get('kind') == 'created' for row in newer) != 1 or not new_sent or not probe['at'] - 1 <= clock(new_sent) <= probe['at'] + 750 or not handshake or handshake.get('status') != 101 or not clock(new_sent) <= clock(handshake) <= end or not any(row.get('kind') == 'frame' and type(row.get('opcode')) is int and row['opcode'] == 1 and row.get('messageType') in ('ForceKeepAlive', 'KeepAlive') and clock(handshake) <= clock(row) <= end for row in newer) or any(row.get('kind') in ('error', 'closed') and clock(row) <= end or row.get('kind') == 'frame' and (type(row.get('opcode')) is not int or row['opcode'] != 1 or row.get('messageType') not in ('ForceKeepAlive', 'KeepAlive') or clock(row) < clock(handshake)) for row in newer):
            continue
        continuity = any(number(row.get('at')) and probe['at'] <= row['at'] <= end and row.get('timeOrigin') == context['timeOrigin'] and all(integer_id(row.get(key)) and row[key] == probe[key] for key in ('clientId', 'sdkId', 'wrapperId')) and integer_id(row.get('socketId')) and row['socketId'] != probe['socketId'] and type(row.get('readyState')) is int and row['readyState'] == 1 and row.get('sameCurrentWrapper') is True and same_actor(row, context) and row.get('address') == address for row in snapshots)
        if not continuity or not final_coverage(evidence, probe, address, base):
            continue
        raw_match = only([(index, row) for index, row in enumerate(socket_rows) if row.get('url') == address['url'] and number(row.get('createdAt')) and abs(row['createdAt'] - old_created['at']) <= 50 and number(row.get('closedAt')) and probe['at'] - 20 <= row['closedAt'] <= probe['at'] + 500 and row.get('errors') == [ERROR] and type(row.get('receivedFrames')) is int and row['receivedFrames'] == 0])
        if not raw_match:
            continue
        candidates.append({'consoleIndex': console_index, 'socketIndex': raw_match[0], 'socketErrorIndex': 0, 'sessionId': probe['sessionId'], 'oldRequestId': old_created['requestId'], 'replacementRequestId': replacement['requestId']})
    return [candidate for candidate in candidates if sum(row['consoleIndex'] == candidate['consoleIndex'] for row in candidates) == 1 and sum(row['socketIndex'] == candidate['socketIndex'] for row in candidates) == 1 and sum((row['sessionId'], row['oldRequestId']) == (candidate['sessionId'], candidate['oldRequestId']) for row in candidates) == 1 and sum((row['sessionId'], row['replacementRequestId']) == (candidate['sessionId'], candidate['replacementRequestId']) for row in candidates) == 1]


def qualified_indices(evidence, console_rows, socket_rows, *, expected):
    """Return only independently eligible indices; never a global pass result."""
    try:
        if not isinstance(evidence, dict) or not isinstance(evidence.get('context'), dict) or not isinstance(console_rows, list) or not isinstance(socket_rows, list) or any(not isinstance(row, dict) for row in console_rows + socket_rows):
            raise ValueError('Malformed native startup records')
        joins = _derive(evidence, console_rows, socket_rows, expected)
        return {'console_indices': [row['consoleIndex'] for row in joins], 'socket_error_indices': [[row['socketIndex'], row['socketErrorIndex']] for row in joins], 'joins': joins, 'problems': []}
    except (KeyError, TypeError, ValueError, AttributeError, IndexError, UnicodeError, OverflowError) as error:
        return {'console_indices': [], 'socket_error_indices': [], 'joins': [], 'problems': [str(error)]}

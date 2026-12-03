"""Independent startup boundaries: actual source bytes, synthetic event lifetimes.

No browser/server runs, historical receipt dependency or native positive claim.
Observed stack syntax is reconstructed with synthetic identities and URLs.
Runner positive flags never supply missing proof.
"""
from copy import deepcopy
import base64
import hashlib
import json
import os
from pathlib import Path
import unittest

from native_startup_evidence import qualified_indices, PINS, FINAL_EXPRESSION

ROOT = Path(os.environ.get('VELVETFIN_WORKSPACE_ROOT', str(Path(__file__).resolve().parents[1]))).resolve()
SOURCE = {kind: (ROOT / '.test-results/rig-runtime-12.2/jellyfin-web' / name).read_bytes().decode('utf-8') for kind, name in [('sdk', 'node_modules.@jellyfin.sdk.bundle.js'), ('main', 'main.jellyfin.bundle.js')]}
sha = lambda value: hashlib.sha256(value.encode('utf-8')).hexdigest()


def fixture():
    base, user, server, token = 'http://127.0.0.1:8197/', 'a' * 32, 'b' * 32, 'synthetic-native-token'
    sdk, main = base + 'web/node_modules.%40jellyfin.sdk.bundle.js?native-build', base + 'web/main.jellyfin.bundle.js?native-build'
    full = base.replace('http:', 'ws:') + 'socket?ApiKey=' + token
    address = {'url': full.replace(token, 'REDACTED'), 'urlSha256': sha(full), 'tokenSha256': sha(token)}
    context = {'base': base, **{key: value for key, value in PINS.items() if key not in ('sdk', 'main')}, 'expectedUserId': user, 'expectedServerId': server, 'tokenSha256': sha(token), 'startedAt': 10000, 'timeOrigin': 9000, 'nativeWebVerified': True}
    actor = {'uid': user, 'serverId': server, 'clientId': 1, 'sdkId': 2, 'wrapperId': 3, 'socketId': 4, 'sameCurrentWrapper': True, 'timeOrigin': 9000}
    scripts, commands = [], []
    for index, (kind, url) in enumerate([('sdk', sdk), ('main', main)]):
        scripts.append({'kind': kind, 'sessionId': 'session', 'scriptId': kind + '-script', 'url': url, 'sha256': PINS[kind], 'bytes': len(SOURCE[kind].encode('utf-8')), 'commandIndex': index})
        commands.append({'sessionId': 'session', 'method': 'Debugger.getScriptSource', 'params': {'scriptId': kind + '-script'}, 'url': url, 'startedAt': 10020, 'completedAt': 10021, 'response': {'scriptSource': SOURCE[kind]}})
    events = [
        {'kind': 'created', 'sessionId': 'session', 'requestId': 'old', 'at': 10250, 'address': deepcopy(address)},
        {'kind': 'willSend', 'sessionId': 'session', 'requestId': 'old', 'at': 10250, 'nativeTimestamp': 1.25, 'wallTime': 10.25},
        {'kind': 'error', 'sessionId': 'session', 'requestId': 'old', 'at': 10300, 'nativeTimestamp': 1.3, 'errorText': 'WebSocket is closed before the connection is established.'},
        {'kind': 'closed', 'sessionId': 'session', 'requestId': 'old', 'at': 10320, 'nativeTimestamp': 1.32},
        {'kind': 'created', 'sessionId': 'session', 'requestId': 'new', 'at': 10300, 'address': deepcopy(address)},
        {'kind': 'willSend', 'sessionId': 'session', 'requestId': 'new', 'at': 10300, 'nativeTimestamp': 1.3, 'wallTime': 10.3},
        {'kind': 'handshake', 'sessionId': 'session', 'requestId': 'new', 'at': 10380, 'nativeTimestamp': 1.38, 'status': 101},
        {'kind': 'frame', 'sessionId': 'session', 'requestId': 'new', 'at': 10400, 'nativeTimestamp': 1.4, 'opcode': 1, 'messageType': 'ForceKeepAlive'},
    ]
    user_body = json.dumps({'Id': user}, separators=(',', ':'))
    evidence = {'schema': 'native-startup-replacement-evidence/v4', 'context': context, 'captureErrors': [], 'pauseCount': 0, 'probeLocation': {'lineNumber': 1, 'columnNumber': 674639, 'endColumnNumber': 674937}, 'sources': [{'kind': kind, 'url': url, 'status': 200, 'sha256': PINS[kind]} for kind, url in [('sdk', sdk), ('main', main)]], 'scripts': scripts, 'scriptCommands': commands,
                'authentication': {'endpoint': 'Users/AuthenticateByName', 'status': 200}, 'nativeIdentity': {'uid': user, 'userId': user, 'serverId': server}, 'currentUsers': [{'url': base + 'Users/' + user, 'method': 'GET', 'status': 200, 'userId': user, 'at': 10350, 'response': {'bodyText': user_body}, 'bodySha256': sha(user_body)}],
                'probes': [{**actor, 'probeId': 8802, 'at': 10290, 'sessionId': 'session', 'readyState': 0, 'address': deepcopy(address), 'nextAddress': deepcopy(address), 'location': {'scriptId': 'sdk-script', 'url': sdk, 'sourceSha256': PINS['sdk'], 'lineNumber': 1, 'columnNumber': 674645}, 'stack': 'value@' + sdk + ':2:674646\nvalue@' + main + ':2:227628'}],
                'snapshots': [{**actor, 'at': 10400, 'socketId': 5, 'readyState': 1, 'address': deepcopy(address)}], 'socketEvents': events}
    evidence['coverage'] = {'startedAt': 10000, 'completedAt': 15002, 'commands': [{'sessionId': 'session', 'method': 'Runtime.evaluate', 'params': {'expression': FINAL_EXPRESSION, 'returnByValue': True}, 'startedAt': 15000, 'completedAt': 15001, 'response': {'result': {'type': 'string', 'value': json.dumps({'timeOrigin': 9000, 'rows': [], 'snapshot': {**actor, 'socketId': 5, 'readyState': 1, 'url': full, 'at': 15000}})}}}]}
    return {'evidence': evidence, 'console': [{'type': 'error', 'text': "WebSocket connection to '" + full + "' failed: WebSocket is closed before the connection is established.", 'url': sdk, 'at': 10300}], 'sockets': [{'url': address['url'], 'createdAt': 10250, 'closedAt': 10320, 'errors': ['WebSocket is closed before the connection is established.'], 'receivedFrames': 0}], 'expected': deepcopy(context)}


def qualify(value):
    return qualified_indices(value['evidence'], value['console'], value['sockets'], expected=value['expected'])


def put(path, value):
    def mutate(record):
        node = record
        for key in path[:-1]:
            node = node[key]
        node[path[-1]] = value
    return mutate


def append_event(record, event):
    record['evidence']['socketEvents'].append(event)


class Startup(unittest.TestCase):
    def test_full_five_second_observation_requires_raw_final_native_barrier(self):
        changes = [
            lambda value: value['evidence'].pop('coverage'),
            put(['evidence', 'schema'], 'native-startup-replacement-evidence/v3'),
            put(['evidence', 'coverage', 'completedAt'], 14999),
            put(['evidence', 'coverage', 'startedAt'], 10001),
            put(['evidence', 'coverage', 'completedAt'], 16001),
            lambda value: value['evidence']['coverage']['commands'][0].pop('response'),
            put(['evidence', 'coverage', 'commands', 0, 'sessionId'], 'unrelated'),
            lambda value: value['evidence']['coverage']['commands'].append(deepcopy(value['evidence']['coverage']['commands'][0])),
            put(['evidence', 'coverage', 'commands', 0, 'startedAt'], 14999),
            put(['evidence', 'coverage', 'commands', 0, 'params', 'expression'], FINAL_EXPRESSION + ' '),
            put(['evidence', 'coverage', 'commands', 0, 'response', 'wasThrown'], True),
        ]
        for index, change in enumerate(changes):
            with self.subTest(control=index):
                value = fixture(); change(value); self.assertEqual(qualify(value)['console_indices'], [])

    def test_final_actor_socket_and_native_clock_must_still_be_healthy(self):
        for key, bad in {'at': 14999, 'uid': 'c' * 32, 'serverId': 'c' * 32, 'clientId': 7, 'sdkId': 7, 'wrapperId': 7, 'socketId': 4, 'readyState': 3, 'sameCurrentWrapper': False, 'timeOrigin': 9001, 'url': 'ws://127.0.0.1:8198/socket?ApiKey=other'}.items():
            with self.subTest(field=key):
                value = fixture(); command = value['evidence']['coverage']['commands'][0]; state = json.loads(command['response']['result']['value']); state['snapshot'][key] = bad; command['response']['result']['value'] = json.dumps(state)
                self.assertEqual(qualify(value)['console_indices'], [])

    def test_actor_change_then_restoration_does_not_renew_startup_ownership(self):
        value = fixture(); value['evidence']['snapshots'].append({**value['evidence']['snapshots'][0], 'at': 12000, 'uid': 'c' * 32})
        self.assertEqual(qualify(value)['console_indices'], [])

    def test_final_raw_observation_rows_retain_intermediate_actor_changes(self):
        value = fixture(); command = value['evidence']['coverage']['commands'][0]; state = json.loads(command['response']['result']['value']); state['rows'] = [{**value['evidence']['snapshots'][0], 'at': 12000, 'uid': 'c' * 32}]; command['response']['result']['value'] = json.dumps(state)
        self.assertEqual(qualify(value)['console_indices'], [])
        state.pop('rows'); command['response']['result']['value'] = json.dumps(state)
        self.assertEqual(qualify(value)['console_indices'], [])

    def test_normal_replacement_close_before_deadline_blocks_but_later_teardown_is_outside_scope(self):
        for at, expected in [(14000, []), (16000, [0])]:
            with self.subTest(at=at):
                value = fixture(); append_event(value, {'kind': 'closed', 'sessionId': 'session', 'requestId': 'new', 'at': at, 'nativeTimestamp': (at - 9000) / 1000})
                self.assertEqual(qualify(value)['console_indices'], expected)

    def test_exact_raw_bytes_and_unique_native_lifetime_return_only_indices(self):
        value = fixture(); before = deepcopy(value); result = qualify(value)
        self.assertEqual(result['console_indices'], [0]); self.assertEqual(result['socket_error_indices'], [[0, 0]])
        self.assertNotIn('passed', result); self.assertEqual(value, before)

    def test_flags_and_runner_classifications_are_not_authority(self):
        value = fixture(); value['evidence'].update(joined=[], passed=False); value['evidence']['context']['nativeWebVerified'] = False
        self.assertEqual(qualify(value)['console_indices'], [0])
        value['evidence']['scriptCommands'][0]['response']['scriptSource'] += ' '
        value['evidence'].update(joined=[{'consoleIndex': 0}], passed=True)
        self.assertEqual(qualify(value)['console_indices'], [])

    def test_queryless_stack_requires_raw_executed_native_bytes(self):
        value = fixture(); value['evidence']['probes'][0]['stack'] = value['evidence']['probes'][0]['stack'].replace('?native-build', '')
        self.assertEqual(qualify(value)['console_indices'], [0])
        value['evidence']['scriptCommands'] = []; self.assertEqual(qualify(value)['console_indices'], [])

    def test_one_exact_top_Inspector_eval_frame_has_verified_native_callers(self):
        value = fixture(); value['evidence']['probes'][0]['stack'] = 'eval code@\n' + value['evidence']['probes'][0]['stack']
        self.assertEqual(qualify(value)['console_indices'], [0])

    def test_anonymous_native_Main_caller_is_a_fully_parsed_pinned_frame(self):
        value = fixture(); value['evidence']['probes'][0]['stack'] += '\n@' + value['evidence']['sources'][1]['url'] + ':2:227044'
        self.assertEqual(qualify(value)['console_indices'], [0])

    def test_reconstructed_observed_stack_format_uses_synthetic_identity_and_URLs(self):
        value = fixture(); sdk, main = [source['url'].split('?')[0] for source in value['evidence']['sources']]
        value['evidence']['probes'][0]['stack'] = '\n'.join(['eval code@', 'value@' + sdk + ':2:674640', 'value@' + sdk + ':2:56971', 'l@' + main + ':2:470264'])
        self.assertEqual(qualify(value)['console_indices'], [0])

    def test_receipt_lag_keeps_native_clock_authoritative(self):
        value = fixture(); value['evidence']['socketEvents'][2]['at'] += 150
        self.assertEqual(qualify(value)['console_indices'], [0])

    def test_old_post_probe101_and_known_normal_close_are_causal(self):
        for payload in ['', base64.b64encode(bytes([3, 232])).decode(), base64.b64encode(bytes([3, 233])).decode()]:
            with self.subTest(payload=payload):
                value = fixture(); append_event(value, {'kind': 'handshake', 'sessionId': 'session', 'requestId': 'old', 'at': 10305, 'nativeTimestamp': 1.305, 'status': 101}); append_event(value, {'kind': 'frame', 'sessionId': 'session', 'requestId': 'old', 'at': 10310, 'nativeTimestamp': 1.31, 'opcode': 8, 'payloadData': payload})
                self.assertEqual(qualify(value)['console_indices'], [0])

    def test_unrelated_errors_are_never_returned_as_qualified(self):
        value = fixture(); value['console'].append({'type': 'error', 'text': 'real later fault', 'at': 16000}); value['sockets'].append({'errors': ['real later socket error']}); value['evidence']['unhandled'] = ['ActionSheet closed without resolving']; value['evidence']['badResponses'] = [{'status': 401}]
        result = qualify(value); self.assertEqual(result['console_indices'], [0]); self.assertEqual(result['socket_error_indices'], [[0, 0]])
        self.assertEqual(value['evidence']['unhandled'], ['ActionSheet closed without resolving']); self.assertEqual(value['evidence']['badResponses'], [{'status': 401}])

    def test_synthetic_legacy_computed_hashes_cannot_replace_raw_replies(self):
        value = fixture(); value['evidence']['schema'] = 'native-startup-replacement-evidence/v2'; value['evidence'].pop('scriptCommands'); value['evidence']['scripts'] = [{key: row[key] for key in ['sessionId', 'scriptId', 'url', 'sha256']} for row in value['evidence']['scripts']]; value['evidence'].update(joined=[{'consoleIndex': 0}], passed=True)
        self.assertEqual(qualify(value)['console_indices'], []); self.assertEqual(qualify(value)['socket_error_indices'], [])

    def test_replacement_teardown_after_startup_interval_does_not_alter_join(self):
        value = fixture(); append_event(value, {'kind': 'closed', 'sessionId': 'session', 'requestId': 'new', 'at': 16100, 'nativeTimestamp': 7.1})
        self.assertEqual(qualify(value)['console_indices'], [0])


CONTROLS = {
    'missing_expected_identity': put(['expected'], None),
    'wrong_expected_base': put(['expected', 'base'], 'http://127.0.0.1:8198/'),
    'unowned_base': lambda x: [put([part, 'base'] if part == 'expected' else ['evidence', 'context', 'base'], 'http://example.com/')(x) for part in ['expected', 'context']],
    'legacy_schema': put(['evidence', 'schema'], 'native-startup-replacement-evidence/v2'),
    'source_reply_missing': put(['evidence', 'scriptCommands'], []),
    'SDK_raw_bytes_changed': put(['evidence', 'scriptCommands', 0, 'response', 'scriptSource'], SOURCE['sdk'] + ' '),
    'main_raw_bytes_changed': put(['evidence', 'scriptCommands', 1, 'response', 'scriptSource'], SOURCE['main'] + ' '),
    'SDK_raw_same_length_tamper': put(['evidence', 'scriptCommands', 0, 'response', 'scriptSource'], 'X' + SOURCE['sdk'][1:]),
    'main_raw_same_length_tamper': put(['evidence', 'scriptCommands', 1, 'response', 'scriptSource'], 'X' + SOURCE['main'][1:]),
    'source_hash_alias_changed': put(['evidence', 'scripts', 0, 'sha256'], '0' * 64),
    'source_byte_alias_changed': put(['evidence', 'scripts', 0, 'bytes'], 1),
    'source_index_alias_changed': put(['evidence', 'scripts', 0, 'commandIndex'], 1),
    'source_method_changed': put(['evidence', 'scriptCommands', 0, 'method'], 'Runtime.evaluate'),
    'source_params_changed': put(['evidence', 'scriptCommands', 0, 'params'], {'scriptId': 'foreign'}),
    'source_command_lifetime_changed': put(['evidence', 'scriptCommands', 0, 'sessionId'], 'foreign'),
    'source_alias_lifetime_changed': put(['evidence', 'scripts', 0, 'sessionId'], 'foreign'),
    'source_command_URL_changed': put(['evidence', 'scriptCommands', 0, 'url'], 'http://127.0.0.1:8198/web/native.js'),
    'source_reply_time_reversed': put(['evidence', 'scriptCommands', 0, 'completedAt'], 10019),
    'source_reply_outside_startup': put(['evidence', 'scriptCommands', 0, 'completedAt'], 16000),
    'served_source_changed': put(['evidence', 'sources', 0, 'sha256'], '0' * 64),
    'served_source_wrong_origin': put(['evidence', 'sources', 0, 'url'], 'http://127.0.0.1:8198/web/node_modules.%40jellyfin.sdk.bundle.js'),
    'source_reply_duplicate': lambda x: x['evidence']['scriptCommands'].append(deepcopy(x['evidence']['scriptCommands'][0])),
    'source_alias_duplicate': lambda x: x['evidence']['scripts'].append(deepcopy(x['evidence']['scripts'][0])),
    'auth_failed': put(['evidence', 'authentication', 'status'], 401),
    'auth_endpoint_changed': put(['evidence', 'authentication', 'endpoint'], 'fake'),
    'native_user_changed': put(['evidence', 'nativeIdentity', 'uid'], 'c' * 32),
    'native_server_changed': put(['evidence', 'nativeIdentity', 'serverId'], 'c' * 32),
    'current_user_body_missing': put(['evidence', 'currentUsers', 0, 'response'], {}),
    'current_user_body_changed': put(['evidence', 'currentUsers', 0, 'response', 'bodyText'], '{"Id":"wrong"}'),
    'current_user_alias_changed': put(['evidence', 'currentUsers', 0, 'userId'], 'c' * 32),
    'current_user_HTTP_failed': put(['evidence', 'currentUsers', 0, 'status'], 403),
    'current_user_method_changed': put(['evidence', 'currentUsers', 0, 'method'], 'POST'),
    'current_user_request_wrong_port': put(['evidence', 'currentUsers', 0, 'url'], 'http://127.0.0.1:8198/Users/Me'),
    'current_user_body_invalid': put(['evidence', 'currentUsers', 0, 'response', 'bodyText'], 'invalid JSON'),
    'native_probe_missing': put(['evidence', 'probes'], []),
    'native_probe_duplicate': lambda x: x['evidence']['probes'].append(deepcopy(x['evidence']['probes'][0])),
    'native_probe_old_open': put(['evidence', 'probes', 0, 'readyState'], 1),
    'native_probe_wrong_wrapper': put(['evidence', 'probes', 0, 'sameCurrentWrapper'], False),
    'native_probe_wrong_actor': put(['evidence', 'probes', 0, 'uid'], 'c' * 32),
    'native_probe_wrong_document': put(['evidence', 'probes', 0, 'timeOrigin'], 9001),
    'native_probe_missing_ID': put(['evidence', 'probes', 0, 'socketId'], None),
    'native_probe_bool_ID': put(['evidence', 'probes', 0, 'socketId'], True),
    'native_probe_unknown_script': put(['evidence', 'probes', 0, 'location', 'scriptId'], 'foreign'),
    'native_probe_outside_function': put(['evidence', 'probes', 0, 'location', 'columnNumber'], 674937),
    'native_probe_changed_nextURL': put(['evidence', 'probes', 0, 'nextAddress', 'urlSha256'], '0' * 64),
    'native_probe_Velvetfin_caller': lambda x: x['evidence']['probes'][0].update(stack=x['evidence']['probes'][0]['stack'] + '\nvalue@http://127.0.0.1:8197/web/velvetfin.js:2'),
    'native_probe_no_caller': put(['evidence', 'probes', 0, 'stack'], 'eval code@'),
    'native_probe_unknown_encoding': put(['evidence', 'probes', 0, 'stack'], '%'),
    'debugger_paused': put(['evidence', 'pauseCount'], 1),
    'capture_failed': put(['evidence', 'captureErrors'], ['failed']),
    'old_error_before_probe': put(['evidence', 'socketEvents', 2, 'nativeTimestamp'], 1.28),
    'old_error_after_window': put(['evidence', 'socketEvents', 2, 'nativeTimestamp'], 1.9),
    'old_error_unknown_clock': put(['evidence', 'socketEvents', 2, 'nativeTimestamp'], None),
    'clock_origin_differs': put(['evidence', 'socketEvents', 5, 'wallTime'], 11.3),
    'clock_anchor_missing': lambda x: x['evidence'].update(socketEvents=[row for row in x['evidence']['socketEvents'] if row['kind'] != 'willSend']),
    'clock_anchor_duplicate': lambda x: x['evidence']['socketEvents'].append(deepcopy(x['evidence']['socketEvents'][1])),
    'old_pre_probe101': lambda x: append_event(x, {'kind': 'handshake', 'sessionId': 'session', 'requestId': 'old', 'at': 10280, 'nativeTimestamp': 1.28, 'status': 101}),
    'old101_after_native_closed': lambda x: append_event(x, {'kind': 'handshake', 'sessionId': 'session', 'requestId': 'old', 'at': 10350, 'nativeTimestamp': 1.35, 'status': 101}),
    'old_frame_after_native_closed': lambda x: append_event(x, {'kind': 'frame', 'sessionId': 'session', 'requestId': 'old', 'at': 10350, 'nativeTimestamp': 1.35, 'opcode': 8, 'payloadData': ''}),
    'old_application_frame': lambda x: append_event(x, {'kind': 'frame', 'sessionId': 'session', 'requestId': 'old', 'at': 10310, 'nativeTimestamp': 1.31, 'opcode': 1, 'messageType': 'KeepAlive'}),
    'old_protocol_close': lambda x: append_event(x, {'kind': 'frame', 'sessionId': 'session', 'requestId': 'old', 'at': 10310, 'nativeTimestamp': 1.31, 'opcode': 8, 'payloadData': base64.b64encode(bytes([3, 234])).decode()}),
    'old_unknown_payload': lambda x: append_event(x, {'kind': 'frame', 'sessionId': 'session', 'requestId': 'old', 'at': 10310, 'nativeTimestamp': 1.31, 'opcode': 8}),
    'old_noncanonical_payload': lambda x: append_event(x, {'kind': 'frame', 'sessionId': 'session', 'requestId': 'old', 'at': 10310, 'nativeTimestamp': 1.31, 'opcode': 8, 'payloadData': 'A+g'}),
    'old_invalid_UTF8_payload': lambda x: append_event(x, {'kind': 'frame', 'sessionId': 'session', 'requestId': 'old', 'at': 10310, 'nativeTimestamp': 1.31, 'opcode': 8, 'payloadData': base64.b64encode(bytes([3, 232, 255])).decode()}),
    'replacement_auth_failed': put(['evidence', 'socketEvents', 6, 'status'], 403),
    'replacement_frame_unknown': put(['evidence', 'socketEvents', 7, 'opcode'], 2),
    'replacement_frame_bool_opcode': put(['evidence', 'socketEvents', 7, 'opcode'], True),
    'replacement_frame_untyped': put(['evidence', 'socketEvents', 7, 'messageType'], 'unknown'),
    'replacement_frame_before101': put(['evidence', 'socketEvents', 7, 'nativeTimestamp'], 1.36),
    'replacement_handshake_duplicate': lambda x: x['evidence']['socketEvents'].append(deepcopy(x['evidence']['socketEvents'][6])),
    'replacement_error': lambda x: append_event(x, {'kind': 'error', 'sessionId': 'session', 'requestId': 'new', 'at': 10410, 'nativeTimestamp': 1.41, 'errorText': 'real failure'}),
    'replacement_closed_normally_inside_startup': lambda x: append_event(x, {'kind': 'closed', 'sessionId': 'session', 'requestId': 'new', 'at': 10450, 'nativeTimestamp': 1.45}),
    'replacement_continuity_missing': put(['evidence', 'snapshots'], []),
    'replacement_continuity_wrong_client': put(['evidence', 'snapshots', 0, 'clientId'], 20),
    'replacement_continuity_bool_client': put(['evidence', 'snapshots', 0, 'clientId'], True),
    'replacement_continuity_bool_state': put(['evidence', 'snapshots', 0, 'readyState'], True),
    'replacement_continuity_wrong_wrapper': put(['evidence', 'snapshots', 0, 'wrapperId'], 20),
    'replacement_continuity_same_old_object': put(['evidence', 'snapshots', 0, 'socketId'], 4),
    'raw_socket_not_empty': put(['sockets', 0, 'receivedFrames'], 1),
    'raw_socket_closed_late': put(['sockets', 0, 'closedAt'], 16000),
    'raw_socket_duplicate': lambda x: x['sockets'].append(deepcopy(x['sockets'][0])),
    'console_duplicate': lambda x: x['console'].append(deepcopy(x['console'][0])),
    'console_wrong_wording': put(['console', 0, 'text'], 'unrelated failure'),
    'console_wrong_source': put(['console', 0, 'url'], 'http://127.0.0.1:8197/web/velvetfin.js'),
    'console_late': put(['console', 0, 'at'], 16000),
    'competing_unresolved_protocol_error': lambda x: append_event(x, {'kind': 'error', 'sessionId': 'other', 'requestId': 'unknown', 'at': 10300, 'nativeTimestamp': 1.3, 'errorText': 'WebSocket is closed before the connection is established.'}),
}
for key, value in [('engine', 'chromium'), ('browserVersion', 'changed'), ('browserRevision', 'changed'), ('serverVersion', '12.3')]:
    CONTROLS['unsupported_' + key] = lambda x, key=key, value=value: (x['evidence']['context'].update({key: value}), x['expected'].update({key: value}))

for name, frame in [
    ('unknown_addon_caller', 'unknownCaller@http://127.0.0.1:8197/web/third-party-addon.js:1:3'),
    ('unproven_native_library', 'value@http://127.0.0.1:8197/web/node_modules.axios.bundle.js:2:3'),
    ('extra_eval_caller', 'eval code@'),
    ('unparseable_caller', '... 8 more'),
    ('caller_without_URL', 'unknownCaller@'),
    ('truncated_native_frame', 'value@http://127.0.0.1:8197/web/main.jellyfin.bundle.js:2'),
    ('unexecuted_build_query', 'value@http://127.0.0.1:8197/web/main.jellyfin.bundle.js?other-build:2:227628'),
    ('unparseable_header', 'Error: unknown caller'),
    ('whitespace_caller', '  '),
]:
    CONTROLS[name] = lambda x, frame=frame: x['evidence']['probes'][0].update(stack=x['evidence']['probes'][0]['stack'] + '\n' + frame)
CONTROLS['duplicate_top_eval'] = lambda x: x['evidence']['probes'][0].update(stack='eval code@\neval code@\n' + x['evidence']['probes'][0]['stack'])
CONTROLS['extra_eval_at_native_URL'] = lambda x: x['evidence']['probes'][0].update(stack=x['evidence']['probes'][0]['stack'] + '\neval@' + x['evidence']['sources'][1]['url'] + ':2:227044')


def rejection(name, mutate):
    def test(self):
        value = fixture(); mutate(value); result = qualify(value)
        self.assertEqual(result['console_indices'], [], name); self.assertEqual(result['socket_error_indices'], [], name)
    return test


for name, mutate in CONTROLS.items():
    setattr(Startup, 'test_reject_' + name, rejection(name, mutate))


if __name__ == '__main__':
    unittest.main()

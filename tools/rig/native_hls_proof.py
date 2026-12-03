"""Independent diagnostic validator; synchronous caller proof is not an async history.

Production identity is joined to this run's bytes, not a historical build.
This validator never enables a gate allowance.
"""
import hashlib
import base64
import json
import math
import re
from urllib.parse import urlsplit

BUNDLE = '5c8e9855ec855dc9805acef67cdb652482c092f637fcb55161fba3fad34455ed'
WORKER = 'e95f1a1d055915f8e02d9c9960b5b459acfae03c389c5d17822690357fc211d2'
MAIN = '5ddd1a9db7171efe85d499687015c9c9b3fe9cda5822b9e1ea83b3907a22477e'
PREFIX = 'var exports={};var module={exports:exports};function define(f){f()};define.amd=true;('
SUFFIX = ')(true);'
STARTUP_STALL_CONSOLE = 'HLS Error: Type: mediaError Details: bufferStalledError Fatal: false'


def validate(proof, bundle, worker, main):
    failures = []
    def need(ok, name):
        if not ok:
            failures.append(name)
    def number(value):
        return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)
    def digest(value):
        return isinstance(value, str) and re.fullmatch(r'[a-f0-9]{64}', value) is not None
    try:
        need(proof.get('schema') == 'native-hls-known-issue-proof/v1', 'schema')
        need(proof.get('journey') in ['J-18', 'J-23', 'J-27'], 'journey')
        need(proof.get('runtimeVersion') == '12.2' and proof.get('engine') == 'chromium', 'runtime-engine')
        need(digest(proof.get('productionSourceSha256')), 'production-source-identity')
        need(digest(proof.get('productionDllSha256')) and digest(proof.get('productionZipSha256')) and proof.get('productionReleaseEligible') is True and proof.get('identityRuntimeVersion') == '12.2', 'installed-artifact-identity')
        need(hashlib.sha256(bundle).hexdigest() == BUNDLE, 'native-bundle-hash')
        need(hashlib.sha256(worker).hexdigest() == WORKER, 'blob-hash')
        need(hashlib.sha256(main).hexdigest() == MAIN, 'native-main-hash')
        b, w = bundle.decode('utf-8'), worker.decode('utf-8')
        fn = w[len(PREFIX):-len(SUFFIX)] if w.startswith(PREFIX) and w.endswith(SUFFIX) else ''
        need(fn.startswith('function t(r){e.exports=') and '5725:function(e){!' + fn + '(!1)' in b and w[99:108] == 'e.exports', 'native-byte-join')
        x, h, v, a, s = (proof.get(key) or {} for key in ('exception', 'hls', 'video', 'actor', 'session'))
        url = x.get('blobUrl')
        need(isinstance(url, str) and re.match(r'^blob:http://(?:127\.0\.0\.1|localhost)(?::\d+)?/', url) is not None and x.get('workerUrl') == url, 'blob-identity')
        sources = proof.get('nativeSources') or {}
        main_url, console_url, hls_url, blob_url = (urlsplit(value) for value in (sources['mainUrl'], h['consoleUrl'], sources['hlsUrl'], url[5:]))
        origin = lambda value: (value.scheme, value.netloc)
        need(origin(main_url) == origin(console_url) == origin(hls_url) == origin(blob_url) and main_url == console_url and re.search(r'/web/main\.jellyfin\.bundle\.js$', main_url.path) is not None and re.search(r'/web/node_modules\.hls\.js\.[^/]+\.chunk\.js$', hls_url.path) is not None, 'native-source-url')
        def native_caller(stack):
            if not isinstance(stack, str) or re.search(r'velvetfin(?:/|\.js)|/boot\.js', stack, re.I):
                return False
            frames = [line.strip() for line in stack.split('\n')[1:] if line.strip()]
            if frames and re.match(r'^at (?:Object\.)?(?:apply|construct)\b', frames[0]):
                frames.pop(0)
            match = re.search(r'https?://[^\s)]+', frames[0] if frames else '')
            if not match:
                return False
            caller = urlsplit(re.sub(r':\d+:\d+$', '', match.group(0)))
            return caller == hls_url
        need(native_caller(sources.get('blobCallerStack')) and native_caller(sources.get('workerCallerStack')), 'native-creation-callers')
        need(x.get('sourceSha256') == WORKER and bool(x.get('scriptId')) and x.get('scriptId') == x.get('frameScriptId') and x.get('uncaught') is True and x.get('className') == 'ReferenceError' and x.get('message') == 'e is not defined' and x.get('line') == 0 and x.get('column') == 99, 'worker-exception')
        message = h.get('message')
        need(h.get('type') == 'otherError' and h.get('details') == 'internalException' and h.get('fatal') is False and h.get('event') == 'demuxerWorker' and h.get('enableWorker') is False and isinstance(message, str) and 'ReferenceError: e is not defined' in message and isinstance(url, str) and url in message, 'native-hls-error')
        at, hat, frag = x.get('at'), h.get('at'), h.get('fragmentParsedAt')
        instance = h.get('instanceId')
        need(number(at) and number(hat) and at <= hat and number(frag) and frag > hat and isinstance(instance, int) and not isinstance(instance, bool) and instance == h.get('fragmentInstanceId'), 'post-error-fragment')
        before, after = s.get('before') or {}, s.get('after') or {}
        need(isinstance(a.get('userId'), str) and bool(a['userId']) and isinstance(a.get('itemId'), str) and bool(a['itemId']) and a['userId'] == before.get('userId') == after.get('userId') and a['itemId'] == before.get('itemId') == after.get('itemId'), 'actor-item')
        need(bool(before.get('sessionId')) and before.get('sessionId') == after.get('sessionId') and before.get('audio') == after.get('audio') and before.get('subtitle') == after.get('subtitle') and isinstance(before.get('audio'), int) and not isinstance(before.get('audio'), bool) and isinstance(before.get('subtitle'), int) and not isinstance(before.get('subtitle'), bool) and before.get('playMethod') == after.get('playMethod') == 'Transcode', 'stable-session-tracks')
        start, elapsed, t0, t1 = (v.get(key) for key in ('startedAt', 'elapsedMonotonicMs', 'startTime', 'endTime'))
        need(number(start) and number(hat) and start >= hat and number(elapsed) and elapsed >= 7000 and number(t0) and number(t1) and t1 - t0 >= 6 and v.get('startPaused') is False and v.get('endPaused') is False, 'post-error-playback')
        console = h.get('consoleAt')
        need(number(console) and number(at) and number(start) and at <= console <= start and h.get('consoleCount') == 1 and h.get('consoleText') == 'HLS Error: Type: otherError Details: internalException Fatal: false', 'console-link')
    except (AttributeError, KeyError, TypeError, ValueError, UnicodeError) as error:
        failures.append('malformed:' + str(error))
    return {'eligible': not failures, 'failures': failures, 'gateEnabled': False}


def _startup_stall(result, observed, playback, worker_error, main_url, hls_url):
    """Join the exact diagnostic to the native video's recovered startup."""
    def number(value):
        return type(value) in (int, float) and math.isfinite(value)

    def frame(method, column):
        return f'at {method} ({hls_url}:1:{column})'

    try:
        events = observed['events']
        stalls = [row for row in events if row.get('kind') == 'error' and row.get('details') == 'bufferStalledError']
        if len(stalls) != 1:
            return None
        stall = stalls[0]
        media_id, instance = stall['mediaId'], stall['instanceId']
        if (stall['type'] != 'mediaError' or stall['fatal'] is not False or stall['enableWorker'] is not False
                or not all(type(value) is int and 0 < value <= 2**53-1 for value in (media_id, instance))
                or worker_error['instanceId'] != instance or type(worker_error['mediaId']) is not int
                or worker_error['mediaId'] != media_id):
            return None
        resolutions = [row for row in events if row['kind'] == 'stall-resolved' and row['instanceId'] == instance]
        if len(resolutions) != 1:
            return None
        recovery = resolutions[0]
        message = stall['message']
        match = re.fullmatch(r'Playback stalling at @0 due to low buffer \((\{.*\})\)', message)
        report_frames = [line.strip() for line in stall['stack'].splitlines()]
        recovery_frames = [line.strip() for line in recovery['stack'].splitlines()]
        # Only the two pinned rig observers may add this extra trigger frame.
        observed_prefix = ['at e.wrapped (<anonymous>:53:24)',
                           'at Hls.trigger (eval at <anonymous> (eval at evaluate (:311:30)), <anonymous>:1:518)']
        recovery_offset = 3 if recovery_frames[1:3] == observed_prefix else 2
        if (not match or report_frames[:4] != ['Error: '+message, frame('r._reportStall', 465963),
                frame('r.poll', 463760), frame('r.tick', 462195)] or not recovery_frames
                or recovery_frames[0] != 'Error'
                or recovery_frames[recovery_offset:recovery_offset+2] != [frame('r.stallResolved', 464158), frame('r.poll', 462612)]
                or recovery['enableWorker'] is not False or type(recovery['instanceId']) is not int
                or type(recovery['mediaId']) is not int or recovery['mediaId'] != media_id):
            return None
        buffer_info = stall['bufferInfo']
        end = buffer_info['end']
        if not number(end) or end <= 0 or not number(stall['buffer']) or stall['buffer'] != end:
            return None
        expected_buffer = {'len': end, 'start': 0, 'end': end, 'bufferedIndex': 0,
                           'buffered': [{'start': 0, 'end': end}]}
        for info in (buffer_info, json.loads(match[1])):
            if (info != expected_buffer or not all(number(info[key]) for key in ('len', 'start', 'end'))
                    or type(info['bufferedIndex']) is not int
                    or not all(number(info['buffered'][0][key]) for key in ('start', 'end'))):
                return None

        playback_rate = stall['media']['playbackRate']
        if not number(playback_rate) or playback_rate <= 0:
            return None

        def active(media):
            return (type(media['mediaId']) is int and media['mediaId'] == media_id
                    and media['paused'] is False and media['seeking'] is False and media['ended'] is False
                    and number(media['playbackRate']) and media['playbackRate'] == playback_rate and number(media['time']))

        origin, stalled_at, resolved_at, stall_start = observed['origin'], stall['at'], recovery['at'], stall['stalled']['start']
        playback_start, elapsed = playback['startedAtEpochMs'], playback['elapsedMonotonicMs']
        if not all(number(value) for value in (origin, stalled_at, resolved_at, stall_start, worker_error['at'],
                                               playback_start, elapsed)):
            return None
        if (not worker_error['at'] < stalled_at < resolved_at or not 0 <= resolved_at-stall_start <= 1000
                or not active(stall['media']) or stall['media']['time'] != 0
                or not active(recovery['media']) or not 0 < recovery['media']['time'] < 1):
            return None
        lifecycle = [row for row in observed['mediaEvents'] if row['media']['mediaId'] == media_id]
        if [row['type'] for row in lifecycle] != ['play', 'waiting', 'playing']:
            return None
        play, waiting, playing = lifecycle
        if (any(row['trusted'] is not True or not active(row['media']) or not number(row['at']) for row in lifecycle)
                or play['media']['time'] != 0 or waiting['media']['time'] != 0 or not 0 <= playing['media']['time'] < 1
                or not 0 <= play['at'] < waiting['at'] <= stall_start <= stalled_at < playing['at'] < resolved_at
                or origin+playing['at'] > playback_start or origin+resolved_at > playback_start+elapsed):
            return None
        sustained = [[video for video in playback[key] if type(video.get('mediaId')) is int and video['mediaId'] == media_id]
                     for key in ('before', 'after')]
        if any(len(rows) != 1 for rows in sustained):
            return None
        before, after = (rows[0] for rows in sustained)
        if (any(video['paused'] is not False or not number(video['time']) for video in (before, after))
                or before['time'] <= 0 or after['time']-before['time'] < 6 or elapsed < 7000):
            return None
        stall_at, recovery_at = origin+stalled_at, origin+resolved_at
        console = [(index, row) for index, row in enumerate(result['rawDiagnostics']['console'])
                   if row.get('type') == 'error' and row.get('text') == STARTUP_STALL_CONSOLE]
        if (not number(stall_at) or not number(recovery_at) or len(console) != 1
                or console[0][1]['url'] != main_url or not number(console[0][1]['at'])
                or abs(console[0][1]['at']-stall_at) > 25):
            return None
        return {'consoleIndex': console[0][0], 'mediaId': media_id, 'instanceId': instance,
                'stallAt': stall_at, 'resolvedAt': recovery_at}
    except (KeyError, AttributeError, TypeError, ValueError, OverflowError):
        return None


def from_receipt(record, runtime_version):
    """Reconstruct the candidate join independently from unmodified raw receipt rows."""
    try:
        result = record['observations']
        identity = result['nativeHlsEvidence']['productionIdentity']
        identity_bytes = base64.b64decode(identity['identityFileBase64'], validate=True)
        identity_content = json.loads(identity_bytes)
        recorded_source = (identity_content.get('workspaceIdentityAtLaunch') or identity_content.get('identity') or {}).get('sourceSha256')
        if hashlib.sha256(identity_bytes).hexdigest() != identity['identityFileSha256'] or recorded_source != identity['sourceSha256'] or identity_content.get('pluginDllSha256') != identity.get('dllSha256') or identity_content.get('pluginZipSha256') != identity.get('zipSha256') or identity_content.get('runtimeVersion') != identity.get('runtimeVersion') or identity_content.get('releaseEligible') != identity.get('releaseEligible'):
            raise ValueError('production identity receipt missing or inconsistent')
        server = result['server']
        observed = server['nativeHlsObservation']
        playback = server['nativeHlsPlayback']
        trace = result['nativeHlsEvidence']['cdp']
        if not trace['supported'] or trace.get('errors') or observed.get('captureErrors'):
            raise ValueError('incomplete or failed observer')
        workers = [w for w in trace['workers'] if w.get('targetType') == 'worker' and w.get('url', '').startswith('blob:') and any(s.get('url') == w['url'] and s.get('sha256') == WORKER for s in w.get('scripts', []))]
        if len(workers) != 1:
            raise ValueError('missing or ambiguous HLS target')
        target = workers[0]
        scripts = [s for s in target['scripts'] if s.get('url') == target['url'] and s.get('sha256') == WORKER and s.get('base64')]
        pauses = [p for p in target['pauses'] if p.get('reason') == 'exception' and p.get('data', {}).get('className') == 'ReferenceError' and p['data'].get('uncaught') is True]
        passive = [w for w in observed['workers'] if w.get('url') == target['url']]
        blobs = [b for b in observed['blobs'] if b.get('url') == target['url'] and b.get('sha256') == WORKER and b.get('base64')]
        in_document = lambda b: number_time(b.get('at')) and observed['origin'] <= b['at'] <= pauses[0]['at']
        def number_time(value):
            return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)
        bundles = [b for b in observed['nativeBundles'] if b.get('sha256') == BUNDLE and b.get('base64') and b.get('status') == 200 and pauses and in_document(b)]
        mains = [b for b in observed['nativeBundles'] if b.get('sha256') == MAIN and b.get('base64') and b.get('status') == 200 and pauses and in_document(b)]
        if any(len(x) != 1 for x in (scripts, pauses, passive, blobs, bundles, mains)) or len(passive[0].get('errors', [])) != 1:
            raise ValueError('native source or error association ambiguous')
        native_error = passive[0]['errors'][0]
        if native_error.get('trusted') is not True or native_error.get('filename') != target['url'] or native_error.get('line') != 1 or native_error.get('column') != 100:
            raise ValueError('trusted worker error location missing')
        events = [e for e in observed['events'] if e.get('kind') == 'error' and target['url'] in (e.get('message') or '')]
        if len(events) != 1:
            raise ValueError('HLS error ambiguous')
        h = events[0]
        fragments = [e for e in observed['events'] if e.get('kind') == 'fragment-parsed' and e.get('instanceId') == h.get('instanceId') and e.get('at', 0) > h['at']]
        console = [e for e in result['rawDiagnostics']['console'] if e.get('type') == 'error' and e.get('text') == 'HLS Error: Type: otherError Details: internalException Fatal: false']
        if not fragments or len(console) != 1:
            raise ValueError('post-error fragment or unique console event missing')
        def state(value):
            p = value['PlayState']
            return {'userId': value.get('UserId'), 'itemId': value.get('ItemId'), 'sessionId': value.get('Id'), 'audio': p.get('AudioStreamIndex'), 'subtitle': p.get('SubtitleStreamIndex'), 'playMethod': p.get('PlayMethod')}
        before = next(v for v in playback['before'] if not v['paused'])
        after = next(v for v in playback['after'] if not v['paused'])
        pause, script = pauses[0], scripts[0]
        frame = pause['frames'][0]['location']
        proof = {'schema': 'native-hls-known-issue-proof/v1', 'journey': result['journey'], 'runtimeVersion': runtime_version, 'engine': result['environment']['engine'], 'productionSourceSha256': identity['sourceSha256'], 'productionDllSha256': identity['dllSha256'], 'productionZipSha256': identity['zipSha256'], 'productionReleaseEligible': identity['releaseEligible'], 'identityRuntimeVersion': identity['runtimeVersion'],
                 'exception': {'blobUrl': target['url'], 'workerUrl': passive[0]['url'], 'sourceSha256': script['sha256'], 'scriptId': script['scriptId'], 'frameScriptId': frame['scriptId'], 'uncaught': pause['data']['uncaught'], 'className': pause['data']['className'], 'message': pause['data']['description'].split('\n')[0].removeprefix('ReferenceError: '), 'line': frame['lineNumber'], 'column': frame['columnNumber'], 'at': pause['at']},
                 'hls': {'type': h.get('type'), 'details': h.get('details'), 'fatal': h.get('fatal'), 'event': h.get('event'), 'enableWorker': h.get('enableWorker'), 'message': h.get('message'), 'at': observed['origin'] + h['at'], 'fragmentParsedAt': observed['origin'] + fragments[0]['at'], 'instanceId': h.get('instanceId'), 'fragmentInstanceId': fragments[0].get('instanceId'), 'consoleAt': console[0]['at'], 'consoleCount': len(console), 'consoleText': console[0]['text']},
                 'actor': {'userId': playback['userId'], 'itemId': playback['itemId']}, 'session': {'before': state(playback['initialSession']), 'after': state(playback['finalSession'])},
                 'video': {'startedAt': playback['startedAtEpochMs'], 'elapsedMonotonicMs': playback['elapsedMonotonicMs'], 'startTime': before['time'], 'endTime': after['time'], 'startPaused': before['paused'], 'endPaused': after['paused']},
                 'nativeSources': {'mainUrl': mains[0]['url'], 'hlsUrl': bundles[0]['url'], 'blobCallerStack': blobs[0].get('callerStack'), 'workerCallerStack': passive[0].get('callerStack')}}
        proof['hls']['consoleUrl'] = console[0].get('url')
        bundle = base64.b64decode(bundles[0]['base64'], validate=True)
        worker = base64.b64decode(blobs[0]['base64'], validate=True)
        main = base64.b64decode(mains[0]['base64'], validate=True)
        if worker != base64.b64decode(script['base64'], validate=True):
            raise ValueError('CDP and native blob bytes differ')
        validation = validate(proof, bundle, worker, main)
        startup_stall = None
        if proof['journey'] == 'J-18' and (validation['eligible'] or validation['failures'] == ['installed-artifact-identity']):
            startup_stall = _startup_stall(result, observed, playback, h, mains[0]['url'], bundles[0]['url'])
        return {'proof': proof, 'validation': validation, 'startupStall': startup_stall, 'gateEnabled': False}
    except (KeyError, IndexError, StopIteration, TypeError, ValueError) as error:
        return {'proof': None, 'validation': {'eligible': False, 'failures': ['incomplete-join:' + str(error)], 'gateEnabled': False}, 'gateEnabled': False}

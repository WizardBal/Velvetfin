"""Focused native-proof controls; no native process or debugger is launched."""
import copy
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

if __package__:
    from . import settings_native_journal_evidence as evidence
else:
    import settings_native_journal_evidence as evidence


class NativeJournalCandidateBinding(unittest.TestCase):
    def fixture(self):
        exact = {'version': '1.3.0.0', 'sourceSha256': 'a' * 64,
                 'dllSha256': 'b' * 64, 'zipSha256': 'c' * 64}
        expected = {'identity': exact, 'producerSha256': 'd' * 64, 'observerSha256': 'e' * 64}
        result = {'schemaVersion': 3, 'diagnosticOnly': True, 'releaseEligible': False, 'passed': True,
                  'dll': exact['dllSha256'], 'sourceSha256': expected['producerSha256'],
                  'observerSourceSha256': expected['observerSha256']}
        summary = {'pluginVersion': exact['version'], 'pluginSource': 'candidate.zip',
                   'pluginDllSha256': exact['dllSha256'], 'pluginZipSha256': exact['zipSha256'],
                   'identity': dict(exact), 'workspaceIdentityAtLaunch': dict(exact),
                   'sealedCandidateIdentity': dict(exact), 'releaseEligible': True}
        imports = [{'source': summary['pluginSource'], 'dllSha256': exact['dllSha256'], 'zipSha256': exact['zipSha256']}]
        return result, summary, imports, expected

    def test_inspector_rejects_a_consistently_rehashed_substitute_producer(self):
        result, summary, imports, expected = self.fixture()
        work = Path(__file__).resolve().parents[2] / '.test-results'
        work.mkdir(exist_ok=True)
        with tempfile.TemporaryDirectory(prefix='settings-journal-pin-', dir=work) as directory:
            root = Path(directory)
            substitute = b'substituted producer bytes'
            (root / 'settings-crash-source.js').write_bytes(substitute)
            result['sourceSha256'] = evidence.sha(substitute)
            for name, value in [('settings-crash-diagnostic.json', result), ('run-summary.json', summary),
                                ('plugin-inputs.json', imports)]:
                (root / name).write_text(json.dumps(value), encoding='utf-8')
            with self.assertRaisesRegex(ValueError, 'candidate producer differs'):
                evidence.inspect(root, expected_candidate=expected)

    def test_candidate_binding_rejects_every_alternate_archive_build_and_source(self):
        self.assertIsNone(evidence.verify_candidate_binding(*self.fixture()))
        for label, change in [
            ('old schema', lambda r, s, i: r.update(schemaVersion=2)),
            ('rehashed journal producer', lambda r, s, i: r.update(sourceSha256='f' * 64)),
            ('rehashed observer', lambda r, s, i: r.update(observerSourceSha256='f' * 64)),
            ('different installed DLL', lambda r, s, i: r.update(dll='f' * 64)),
            ('different ZIP', lambda r, s, i: s.update(pluginZipSha256='f' * 64)),
            ('different launch source', lambda r, s, i: s['workspaceIdentityAtLaunch'].update(sourceSha256='f' * 64)),
            ('different sealed source', lambda r, s, i: s['sealedCandidateIdentity'].update(sourceSha256='f' * 64)),
            ('different recorded version', lambda r, s, i: s['identity'].update(version='1.2.0.42')),
            ('missing eligibility', lambda r, s, i: s.update(releaseEligible=False)),
            ('different install input', lambda r, s, i: i[0].update(dllSha256='f' * 64)),
            ('different installed input path', lambda r, s, i: i[0].update(source='other.zip')),
            ('ambiguous install input', lambda r, s, i: i.append(dict(i[0]))),
        ]:
            with self.subTest(label=label), self.assertRaises(ValueError):
                result, summary, imports, expected = self.fixture()
                change(result, summary, imports)
                evidence.verify_candidate_binding(result, summary, imports, expected)

    def test_four_boundary_replay_requires_distinct_runs_nonces_and_processes(self):
        expected = self.fixture()[-1]
        roots = [Path(f'run-{index}').resolve() for index in range(4)]
        boundaries = ('prepared', 'truncated', 'written-unflushed', 'flushed')

        def receipts():
            return [{'boundary': boundary, 'nativeRun': {'nonce': str(index),
                     'initialProcess': {'pid': 110, 'creationFileTime': 1000 + index}},
                     'diagnosticOnly': True, 'releaseEligible': False, 'passed': True,
                     'candidateIdentity': expected['identity']}
                    for index, boundary in enumerate(boundaries)]

        with patch.object(evidence, 'inspect', side_effect=receipts()) as inspector:
            aggregate = evidence.inspect_boundaries(roots, expected)
        self.assertEqual([row['boundary'] for row in aggregate['runs']], list(boundaries))
        self.assertEqual(aggregate['candidateIdentity'], expected['identity'])
        self.assertTrue(aggregate['diagnosticOnly'])
        self.assertFalse(aggregate['releaseEligible'])
        self.assertEqual([call.args for call in inspector.call_args_list], [(root,) for root in roots])
        self.assertTrue(all(call.kwargs == {'expected_candidate': expected} for call in inspector.call_args_list))

        for label, paths, mutate in [
            ('three directories', roots[:-1], lambda rows: None),
            ('same directory', [*roots[:3], roots[0]], lambda rows: None),
            ('duplicate boundary', roots, lambda rows: rows[3].update(boundary='prepared')),
            ('duplicate nonce', roots, lambda rows: rows[3]['nativeRun'].update(nonce='0')),
            ('same original process', roots, lambda rows: rows[3]['nativeRun']['initialProcess'].update(creationFileTime=1000)),
        ]:
            with self.subTest(label=label), self.assertRaises(ValueError):
                rows = receipts()
                mutate(rows)
                with patch.object(evidence, 'inspect', side_effect=rows):
                    evidence.inspect_boundaries(paths, expected)


class NativeBoundaryProof(unittest.TestCase):
    def test_candidate_guards_require_both_owned_processes_and_replay_the_log(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory).resolve()
            first = {'pid': 111, 'creationFileTime': '10123'}
            second = {'pid': 222, 'creationFileTime': '10789'}
            processes = (first, second)
            log = b'[2026-11-23 01:00:00.000 +00:00] [INF] [1] Jellyfin.Plugin.Velvetfin.Plugin: loaded\n'
            (root / 'stdout.log').write_bytes(log)
            log_proof = evidence.scan_server_log(root / 'stdout.log', scenario='fresh', data=root)
            log_bytes = json.dumps(log_proof).encode()
            (root / 'server-log-verification.json').write_bytes(log_bytes)
            summary = {'offlineVerification': {'passed': True, 'sampleCount': 4, 'externalConnections': 0},
                       'serverLogVerification': {'passed': True, 'receipt': 'server-log-verification.json',
                                                 'sha256': evidence.sha(log_bytes)}}
            offline = {'passed': True, 'failure': None, 'sampleCount': 4, 'externalConnections': [],
                       'observations': [{'pid': 111, 'remoteAddress': '::1', 'loopback': True}],
                       'processIdentities': {f"{row['pid']}:{int(row['creationFileTime']) // 10}": {
                           'pid': row['pid'], 'handleCreationFileTime': row['creationFileTime'],
                           'source': 'owned-process-handle',
                       } for row in processes}}

            def replay(observations):
                (root / 'offline-receipt.json').write_text(json.dumps(observations), encoding='utf-8')
                reader = evidence.NativeRunInputs(root)
                evidence.verify_native_guards(root, reader, summary, processes)
                self.assertEqual(set(reader.hashes), {'offline-receipt.json', 'stdout.log', 'server-log-verification.json'})

            replay(offline)
            for field, value in [('processIdentities', {name: row for name, row in offline['processIdentities'].items()
                                                        if row['pid'] == 111}),
                                 ('observations', [{'pid': 111, 'remoteAddress': '192.0.2.1', 'loopback': True}]),
                                 ('sampleCount', 3)]:
                with self.subTest(field=field), self.assertRaisesRegex(ValueError, 'offline'):
                    replay({**offline, field: value})
            (root / 'stdout.log').write_bytes(log + b'[2026-11-23 01:00:01.000 +00:00] [WRN] [1] Jellyfin.Plugin.Velvetfin.Plugin: [Velvetfin] failed\n')
            with self.assertRaisesRegex(ValueError, 'server log'):
                replay(offline)

    def test_bound_reads_reject_foreign_paths_and_changed_bytes(self):
        with tempfile.TemporaryDirectory() as directory:
            parent = Path(directory).resolve()
            root = parent / 'run'
            root.mkdir()
            artifact = root / 'boundary.json'
            artifact.write_bytes(b'original')
            foreign = parent / 'unrelated.json'
            foreign.write_bytes(b'not part of the owned run')
            reader = evidence.NativeRunInputs(root)
            self.assertEqual(reader(artifact), b'original')
            self.assertEqual(reader.hashes, {'boundary.json': evidence.sha(b'original')})
            with self.assertRaisesRegex(ValueError, 'outside the retained native run'):
                reader(foreign)
            artifact.write_bytes(b'changed')
            with self.assertRaisesRegex(ValueError, 'changed during native replay'):
                reader(artifact)

    def test_retry_replays_post_readback_and_exact_file_for_all_boundaries(self):
        payload={'HeroTag':'native-crash-intended','AccentColor':'#abcdef','HomeEnabled':True}
        intended=b'<Config><HeroTag>native-crash-intended</HeroTag><AccentColor>#abcdef</AccentColor><HomeEnabled>true</HomeEnabled></Config>'
        prior=intended.replace(b'native-crash-intended',b'crash-baseline').replace(b'#abcdef',b'#123456')
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory);target=root/'settings.xml'
            for boundary in ('prepared','truncated','written-unflushed','flushed'):
                committed=boundary in ('written-unflushed','flushed')
                recovered=intended if committed else prior
                expected={**payload,'HeroTag':'native-crash-follow-up','AccentColor':'#654321'} if committed else payload
                final=intended.replace(b'native-crash-intended',b'native-crash-follow-up').replace(b'#abcdef',b'#654321') if committed else intended
                request=json.dumps(expected,separators=(',',':')).encode()
                readback=json.dumps(expected).encode()
                result={'boundary':boundary,'control':{'completedAt':50},'retry':{
                    'sentAt':51,'responseAt':52,'readbackAt':53,'postStatus':204,'readbackStatus':200,'journalRemoved':True}}
                def artifacts(response,xml):
                    for suffix,content in (('request.json',request),('readback.json',response),('final.xml',xml)):
                        (root/('settings-crash-retry-'+suffix)).write_bytes(content)
                    result['retry'].update(payloadSha256=evidence.sha(request),readbackSha256=evidence.sha(response),
                                           finalSha256=evidence.sha(xml),finalBytes=len(xml))
                    target.write_bytes(xml)
                artifacts(readback,final)
                interrupted_request = json.dumps(payload, separators=(',', ':')).encode()
                self.assertEqual(evidence.verify_retry(root,result,target,intended,recovered,interrupted_request),evidence.sha(final))
                inputs = evidence.NativeRunInputs(root)
                evidence.verify_retry(root, result, target, intended, recovered, interrupted_request, read_bytes=inputs)
                self.assertEqual(inputs.hashes, {
                    'settings-crash-retry-request.json': evidence.sha(request),
                    'settings-crash-retry-readback.json': evidence.sha(readback),
                    'settings-crash-retry-final.xml': evidence.sha(final),
                    'settings.xml': evidence.sha(final),
                })
                for key,value in (('sentAt',49),('postStatus',500),('readbackStatus',401),('journalRemoved',False)):
                    wrong=copy.deepcopy(result);wrong['retry'][key]=value
                    with self.subTest(boundary=boundary,key=key),self.assertRaises(ValueError):
                        evidence.verify_retry(root,wrong,target,intended,recovered,json.dumps(payload,separators=(',',':')).encode())
                artifacts(json.dumps({**expected,'HomeEnabled':False}).encode(),final)
                with self.assertRaises(ValueError):
                    evidence.verify_retry(root,result,target,intended,recovered,json.dumps(payload,separators=(',',':')).encode())
                artifacts(readback,final.replace(b'<HomeEnabled>true',b'<HomeEnabled>false'))
                with self.assertRaises(ValueError):
                    evidence.verify_retry(root,result,target,intended,recovered,json.dumps(payload,separators=(',',':')).encode())

    def setUp(self):
        self.nonce = 'bf0297ea-153b-4c76-a867-12505c1c5630'
        self.observer = {'boundary': 'written-unflushed', 'observedAt': 10,
                         'boundaryEntry': {'nonce': self.nonce, 'boundary': 'written-unflushed', 'syscall': 'FLUSH',
                                           'threadId': 0x123, 'instructionPointer': 0x1000,
                                           'returnAddress': 0x2000, 'remoteHandle': 0x44},
                         'targetCalls': [{'kind': 'FLUSH', 'at': 9, 'informationClass': None}]}
        self.entry = f'VF_BOUNDARY_ENTRY {self.nonce} written-unflushed FLUSH 123 1000 2000 44\n'
        self.returned = f'VF_BOUNDARY_RETURN {self.nonce} 123 2000 0\n'

    def flushed(self):
        value = copy.deepcopy(self.observer)
        value['boundary'] = value['boundaryEntry']['boundary'] = 'flushed'
        value['flushNtstatus'] = 0
        value['boundaryReturn'] = {'nonce': self.nonce, 'threadId': 0x123,
                                   'instructionPointer': 0x2000, 'ntstatus': 0}
        return value, self.entry.replace('written-unflushed', 'flushed') + self.returned

    def test_debugger_detaches_on_any_session_end_and_never_targets_another_pid(self):
        output = Path(__file__).parent / 'retained-native-proof'
        command = ['cdb.exe', '-pd', '-sins', '-y', str(output / 'empty-symbols'), '-p', '123']
        evidence.verify_debugger_command(command, 123, output)
        for changed in (command[:1] + command[2:],
                        [value if value != '-pd' else '-g' for value in command],
                        command[:-1] + ['456']):
            with self.subTest(command=changed), self.assertRaises(ValueError):
                evidence.verify_debugger_command(changed, 123, output)

    def test_written_and_same_thread_successful_flush_have_distinct_proofs(self):
        evidence.verify_boundary_proof(self.observer, self.entry, self.nonce)
        value, transcript = self.flushed()
        evidence.verify_boundary_proof(value, transcript, self.nonce)

    def test_real_cdb_prompt_framing_preserves_strict_native_evidence(self):
        value, transcript = self.flushed()
        framed = ''.join('0:024> ' + line for line in transcript.splitlines(keepends=True))
        evidence.verify_boundary_proof(value, framed, self.nonce)
        with self.assertRaises(ValueError):
            evidence.verify_boundary_proof(value, '0:024> ' + self.entry, self.nonce)
        with self.assertRaises(ValueError):
            evidence.verify_boundary_proof(value, framed + '0:024> Syntax error\n', self.nonce)

    def test_equal_bytes_do_not_allow_relabeling_unflushed_as_flushed(self):
        value, _ = self.flushed()
        # Even fabricating zero status and a matching JSON return cannot supply
        # the actual missing native return in the retained debugger transcript.
        with self.assertRaises(ValueError):
            evidence.verify_boundary_proof(value, self.entry, self.nonce)
        with self.assertRaises(ValueError):
            evidence.verify_boundary_proof(value, self.entry.replace('written-unflushed', 'flushed'), self.nonce)

    def test_wrong_thread_return_address_error_and_unmatched_observation_fail(self):
        value, transcript = self.flushed()
        for changed in (transcript.replace('RETURN ' + self.nonce + ' 123', 'RETURN ' + self.nonce + ' 456'),
                        transcript.replace('2000 0\n', '3000 0\n'),
                        transcript + 'Syntax error\n', transcript + self.returned):
            with self.subTest(transcript=changed), self.assertRaises(ValueError):
                evidence.verify_boundary_proof(value, changed, self.nonce)
        value['targetCalls'][-1]['kind'] = 'WRITE'
        with self.assertRaises(ValueError):
            evidence.verify_boundary_proof(value, transcript, self.nonce)

    def test_matching_json_cannot_hide_a_different_thread_caller_or_failed_status(self):
        value, transcript = self.flushed()
        for field, changed_value, old_text, new_text in (
                ('threadId', 0x456, f'RETURN {self.nonce} 123', f'RETURN {self.nonce} 456'),
                ('instructionPointer', 0x3000, '2000 0\n', '3000 0\n'),
                ('ntstatus', 0xc0000001, '2000 0\n', '2000 c0000001\n')):
            changed = copy.deepcopy(value)
            changed['boundaryReturn'][field] = changed_value
            if field == 'ntstatus':
                changed['flushNtstatus'] = changed_value
            with self.subTest(field=field), self.assertRaises(ValueError):
                evidence.verify_boundary_proof(changed, transcript.replace(old_text, new_text), self.nonce)


if __name__ == '__main__':
    unittest.main()

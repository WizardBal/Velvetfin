"""Flat catalog candidate layout and current TrueNAS helper compatibility."""
from contextlib import redirect_stderr, redirect_stdout
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import runpy
import shutil
import stat
import subprocess
import sys
import tempfile
import textwrap
import unittest
from unittest import mock
from urllib.parse import parse_qs, urlsplit
from urllib.request import ProxyHandler, build_opener
import zipfile

import check_installer
from discovery_evidence import archive_identity
from installer_coverage import candidate_archive_ok, prepare_reinstall_fixture
from flat_package import FILES, GUID, archive_plugin_paths, flat_catalog_candidate, plugin_file_data, validate_release_archive, write_flat_archive
from legacy_archive import LEGACY_DLL_SHA256, LEGACY_FOLDER, LEGACY_VERSION, LEGACY_ZIP_SHA256, write_legacy_nested_zip
from release_evidence import source_files, write_receipt
from rig import recovery

ROOT = Path(__file__).resolve().parents[1]


class FlatPackage(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='flat-package-', dir=ROOT / '.test-results')
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.folder = self.root / 'stage'
        self.folder.mkdir()
        self.version = '1.3.0.7'
        self.meta = {'name': 'Velvetfin', 'guid': GUID, 'version': self.version,
                     'imagePath': 'logo.png', 'timestamp': '2026-01-01T00:00:00Z'}
        for name in FILES:
            (self.folder / name).write_bytes(json.dumps(self.meta).encode() if name == 'meta.json' else name.encode())

    def test_exact_flat_contents_and_reproducible_bytes(self):
        first, second = self.root / 'first.zip', self.root / 'second.zip'
        write_flat_archive(self.folder, first, self.version)
        for entry in self.folder.iterdir():
            os.utime(entry, (946684800, 946684800))
        write_flat_archive(self.folder, second, self.version)
        self.assertEqual(hashlib.sha256(first.read_bytes()).digest(), hashlib.sha256(second.read_bytes()).digest())
        with zipfile.ZipFile(first) as archive:
            self.assertEqual(archive.namelist(), sorted(FILES))
            self.assertEqual(json.loads(archive.read('meta.json')), self.meta)
            self.assertTrue(all(info.date_time == (1980, 1, 1, 0, 0, 0) for info in archive.infolist()))
            for name in FILES:
                self.assertEqual(archive.read(name), (self.folder / name).read_bytes())

    def test_wrong_or_incomplete_input_cannot_make_archive(self):
        for key, value in [('name', 'Other'), ('guid', 'wrong'), ('version', '1.3.0.8'), ('imagePath', '../logo.png')]:
            with self.subTest(key=key):
                bad = dict(self.meta, **{key: value})
                (self.folder / 'meta.json').write_text(json.dumps(bad), encoding='utf-8')
                with self.assertRaises(ValueError):
                    write_flat_archive(self.folder, self.root / 'bad.zip', self.version)
        (self.folder / 'meta.json').write_text(json.dumps(self.meta), encoding='utf-8')
        (self.folder / 'logo.png').unlink()
        with self.assertRaises(ValueError):
            write_flat_archive(self.folder, self.root / 'bad.zip', self.version)
        self.assertFalse((self.root / 'bad.zip').exists())

    def test_flat_cli_fails_before_build_or_promotion_without_required_controls(self):
        env = dict(os.environ)
        env.pop('SOURCE_DATE_EPOCH', None)
        script = str(ROOT / 'tools/package.py')
        for args, message in [(['--flat'], 'candidate-only'),
                              (['--flat', '--candidate-only'], 'SOURCE_DATE_EPOCH'),
                              (['--flat', '--candidate-only', '--public'], 'candidate-only')]:
            with self.subTest(args=args):
                run = subprocess.run([sys.executable, script, *args], cwd=ROOT, env=env,
                                     capture_output=True, text=True)
                self.assertNotEqual(run.returncode, 0)
                self.assertIn(message, run.stderr)

    def package_workspace(self):
        workspace = self.root / 'builder-workspace'
        (workspace / 'tools').mkdir(parents=True)
        script = workspace / 'tools/package.py'
        shutil.copy2(ROOT / 'tools/package.py', script)
        source = workspace / 'plugin/src/Jellyfin.Plugin.Velvetfin'
        (source / 'bin/Release/net10.0').mkdir(parents=True)
        (source / 'Assets').mkdir()
        (source / 'Jellyfin.Plugin.Velvetfin.csproj').write_text(
            '<Project><PropertyGroup><Version>1.3.0.7</Version></PropertyGroup></Project>', encoding='utf-8')
        dll = source / 'bin/Release/net10.0/Jellyfin.Plugin.Velvetfin.dll'
        dll.write_bytes(b'disposable-exercised-dll')
        (source / 'Assets/inter-OFL.txt').write_text('font license', encoding='utf-8')
        package = workspace / 'plugin/package'
        package.mkdir()
        (package / 'logo.png').write_bytes(b'logo')
        (package / 'install-velvetfin.sh').write_text('#!/bin/sh\n', encoding='utf-8')
        (workspace / 'LICENSE').write_text('license', encoding='utf-8')
        results = workspace / '.test-results'
        results.mkdir()
        (results / 'server-verification.json').write_text(json.dumps({'assemblyVersion': self.version,
            'assemblySha256': hashlib.sha256(dll.read_bytes()).hexdigest()}), encoding='utf-8')
        return workspace

    def run_package_cli(self, workspace, *arguments, after_binding=None, before_receipt=None, public_verification=None):
        script = str(workspace / 'tools/package.py')
        effects = mock.Mock()
        effects.changelog_entry.return_value = '- Fixture'
        stderr = io.StringIO()

        def run_command(command, **_):
            if command[1] == str(workspace / 'tools/check_bindings.py'):
                archive = Path(command[2])
                results = workspace / '.test-results'
                tested = json.loads((results / 'server-verification.json').read_text(encoding='utf-8'))
                proof = {'version': tested['assemblyVersion'], 'dllSha256': tested['assemblySha256'],
                         'zipSha256': hashlib.sha256(archive.read_bytes()).hexdigest()}
                (results / 'release-package-verification.json').write_text(json.dumps(proof), encoding='utf-8')
                if after_binding is not None:
                    after_binding(archive)
            if command[1] == str(workspace / 'tools/verify_release.py') and '--public' in command:
                if public_verification is not None:
                    public_verification(Path(command[command.index('--zip') + 1]))

        def record_candidate(path, data, *, archive):
            if before_receipt is not None:
                before_receipt(archive)
            write_receipt(path, data, root=workspace, archive=archive)

        effects.run.side_effect = run_command
        effects.write_receipt.side_effect = record_candidate
        with (
            mock.patch.object(sys, 'argv', [script, *arguments]),
            mock.patch.dict(os.environ, {'SOURCE_DATE_EPOCH': '1767225600'}),
            mock.patch('check_hygiene.check_guid_sources', effects.check_guid_sources),
            mock.patch('check_hygiene.changelog_entry', effects.changelog_entry),
            mock.patch('check_hygiene.assert_installer_lf', effects.check_installer),
            mock.patch('subprocess.run', effects.run),
            mock.patch('release_evidence.write_receipt', effects.write_receipt),
            redirect_stdout(io.StringIO()),
            redirect_stderr(stderr),
        ):
            try:
                runpy.run_path(script, run_name='__main__')
            except SystemExit as error:
                return error.code, stderr.getvalue(), effects
        return 0, stderr.getvalue(), effects

    def test_package_cli_rejects_unknown_options_before_verification_or_output(self):
        workspace = self.package_workspace()
        candidate = workspace / '.test-results/candidate' / f'Velvetfin-{self.version}.zip'
        candidate.parent.mkdir()
        tested_bytes = b'existing qualified fixture archive'
        candidate.write_bytes(tested_bytes)

        for arguments in [('--releas',), ('--publ',), ('--candidate-only', '--flatt'), ('extra.zip',)]:
            code, stderr, effects = self.run_package_cli(workspace, *arguments)

            self.assertFalse((workspace / 'deliver').exists(), f'{arguments!r} promoted an existing candidate')
            self.assertFalse((workspace / 'plugin/package/stage').exists())
            self.assertEqual(candidate.read_bytes(), tested_bytes)
            self.assertEqual(effects.mock_calls, [])
            self.assertEqual(code, 2)
            self.assertIn(f'unrecognized arguments: {arguments[-1]}', stderr)
            self.assertIn('--candidate-only', stderr)

    def test_candidate_uses_the_tested_assembly_without_rebuilding(self):
        workspace = self.package_workspace()
        assembly = workspace / 'plugin/src/Jellyfin.Plugin.Velvetfin/bin/Release/net10.0/Jellyfin.Plugin.Velvetfin.dll'
        expected = assembly.read_bytes()
        verifier = [sys.executable, str(workspace / 'tools/verify_release.py'), '--candidate']
        for directory, options in [('candidate', ()), ('candidate-flat', ('--flat',))]:
            with self.subTest(layout=directory):
                code, stderr, effects = self.run_package_cli(workspace, '--candidate-only', *options)
                self.assertEqual(code, 0, stderr)
                archive = workspace / '.test-results' / directory / f'Velvetfin-{self.version}.zip'
                binder = [sys.executable, str(workspace / 'tools/check_bindings.py'), str(archive)]
                self.assertEqual([call.args[0] for call in effects.run.call_args_list], [verifier, binder])
                self.assertEqual(plugin_file_data(archive)[1], expected)
                self.assertEqual(assembly.read_bytes(), expected)

    def test_release_command_records_catalog_and_checksums_from_the_verified_flat_zip(self):
        workspace = self.package_workspace()
        code, stderr, _ = self.run_package_cli(workspace, '--candidate-only', '--flat')
        self.assertEqual(code, 0, stderr)
        directory = workspace / '.test-results/candidate-flat'
        archive = directory / f'Velvetfin-{self.version}.zip'
        archive_bytes = archive.read_bytes()
        receipt = json.loads((directory / 'candidate-verification.json').read_bytes())
        record = receipt['catalog']['version']
        package, = receipt['catalog']['manifest']
        older = {**record, 'version': '1.2.0.42', 'history': {'retained': True}}
        manifest = workspace / 'manifest.json'
        manifest.write_text(json.dumps([{**package, 'versions': [older]}]), encoding='utf-8')
        source = workspace / 'deliver' / f'Velvetfin-source-{self.version}.zip'
        source.parent.mkdir()
        source.write_bytes(b'verified source archive fixture')
        installer = workspace / 'plugin/package/install-velvetfin.sh'
        expected = ''.join(f'{hashlib.sha256(asset.read_bytes()).hexdigest()}  {asset.name}\n'
                           for asset in (archive, source, installer)).encode('ascii')
        verifier = [sys.executable, str(workspace / 'tools/verify_release.py'), '--zip', str(archive), '--public']

        for _ in range(2):
            code, stderr, effects = self.run_package_cli(workspace, '--release')
            self.assertEqual(code, 0, stderr)
            self.assertEqual(effects.run.call_args_list, [mock.call(verifier, check=True, cwd=workspace)])
            self.assertEqual(json.loads(manifest.read_bytes()), [{**package, 'versions': [record, older]}])
            self.assertEqual(archive.read_bytes(), archive_bytes)
            self.assertEqual(record['checksum'], hashlib.md5(archive_bytes, usedforsecurity=False).hexdigest())
            self.assertEqual((workspace / 'SHA256SUMS').read_bytes(), expected)
            self.assertEqual(list(source.parent.iterdir()), [source])
            self.assertEqual(list(workspace.glob('.manifest-*.tmp')), [])

    def test_release_command_needs_current_flat_candidate_evidence(self):
        workspace = self.package_workspace()
        directory = workspace / '.test-results/candidate-flat'
        receipt_path = directory / 'candidate-verification.json'
        archive = directory / f'Velvetfin-{self.version}.zip'
        for option in ('--flat', '--public', '--candidate-only'):
            with self.subTest(option=option):
                code, stderr, effects = self.run_package_cli(workspace, '--release', option)
                self.assertEqual(code, 2)
                self.assertIn('must be used alone', stderr)
                self.assertEqual(effects.mock_calls, [])

        code, stderr, _ = self.run_package_cli(workspace, '--candidate-only', '--flat')
        self.assertEqual(code, 0, stderr)
        receipt = json.loads(receipt_path.read_bytes())
        receipt_path.unlink()
        code, _, effects = self.run_package_cli(workspace, '--release')
        self.assertIn('passing flat candidate', str(code))
        effects.run.assert_not_called()

        for invalid in (dict(receipt, passed=1), dict(receipt, archive='deliver/other.zip'),
                        dict(receipt, identity={**receipt['identity'], 'zipSha256': 'a' * 64}),
                        dict(receipt, catalog={**receipt['catalog'], 'zipSha256': 'a' * 64})):
            with self.subTest(fields=[key for key in invalid if invalid[key] != receipt[key]]):
                receipt_path.write_text(json.dumps(invalid), encoding='utf-8')
                code, _, effects = self.run_package_cli(workspace, '--release')
                self.assertNotEqual(code, 0)
                effects.run.assert_not_called()
                self.assertFalse((workspace / 'manifest.json').exists())
                self.assertTrue(archive.is_file())

    def test_tag_verifier_checks_only_the_prepared_public_files_and_catalog(self):
        workspace = self.package_workspace()
        tag = f'v{self.version}'
        delivery = workspace / 'deliver'
        delivery.mkdir()
        source = delivery / f'Velvetfin-source-{self.version}.zip'
        with zipfile.ZipFile(source, 'w') as zipped:
            for path in source_files(workspace):
                zipped.write(path, path.relative_to(workspace).as_posix())
        for options in [('--candidate-only', '--flat'), ('--public',), ('--release',)]:
            code, stderr, _ = self.run_package_cli(workspace, *options)
            self.assertEqual(code, 0, stderr)
        shutil.copy2(workspace / 'SHA256SUMS', delivery / 'SHA256SUMS')
        metadata = workspace / 'release.json'
        assets = [{
            'id': f'asset-{index}', 'name': path.name, 'state': 'uploaded',
            'size': path.stat().st_size,
            'digest': 'sha256:' + hashlib.sha256(path.read_bytes()).hexdigest(),
        } for index, path in enumerate(sorted(delivery.iterdir()))]

        def verify(*, names=assets, draft=True, release_tag=tag, previous=None):
            metadata.write_text(json.dumps({'tagName': release_tag, 'isDraft': draft, 'assets': names}), encoding='utf-8')
            command = [sys.executable, str(ROOT / 'tools/flat_package.py'), tag, str(metadata)]
            if previous is not None:
                command.append(str(previous))
            return subprocess.run(command, cwd=workspace, capture_output=True, text=True)

        result = verify()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout.strip(), 'draft')
        self.assertEqual(verify(draft=False).stdout.strip(), 'published')
        self.assertNotEqual(verify(release_tag='v1.2.0.42').returncode, 0)
        self.assertNotEqual(verify(names=assets + [{'name': 'private-results.zip'}]).returncode, 0)
        for label, fields in (
            ('invalid digest', {'digest': 'sha256:' + '0' * 64}),
            ('absent digest', {'digest': None}),
            ('invalid size', {'size': assets[0]['size'] + 1}),
            ('incomplete upload', {'state': 'starter'}),
            ('missing ID', {'id': ''}),
            ('duplicate ID', {'id': assets[1]['id']}),
        ):
            with self.subTest(label=label):
                result = verify(names=[{**assets[0], **fields}, *assets[1:]])
                self.assertNotEqual(result.returncode, 0, result.stdout)
                self.assertIn('uploaded asset', result.stderr)

        checksum_attachment = delivery / 'SHA256SUMS'
        sums = checksum_attachment.read_bytes()
        checksum_attachment.write_bytes(sums + b'\n')
        self.assertIn('checksum', verify().stderr.lower())
        checksum_attachment.write_bytes(sums)
        source_bytes = source.read_bytes()
        source.write_bytes(source_bytes + b'changed')
        self.assertIn('checksum', verify().stderr.lower())
        source.write_bytes(source_bytes)
        manifest = workspace / 'manifest.json'
        manifest_bytes = manifest.read_bytes()
        catalog = json.loads(manifest_bytes)
        catalog[0]['versions'][0]['checksum'] = '0' * 32
        manifest.write_text(json.dumps(catalog), encoding='utf-8')
        self.assertIn('different archive bytes', verify().stderr)

        package, = json.loads(manifest_bytes)
        current, = package['versions']
        older = {**current, 'version': '1.2.0.42', 'retained': True}
        previous = workspace / 'previous-catalog.json'
        previous.write_text(json.dumps([{**package, 'versions': [older]}]), encoding='utf-8')
        manifest.write_text(json.dumps([{**package, 'versions': [current, older]}]), encoding='utf-8')
        self.assertEqual(verify(previous=previous).returncode, 0)
        older['retained'] = False
        manifest.write_text(json.dumps([{**package, 'versions': [current, older]}]), encoding='utf-8')
        self.assertIn('preserve its history', verify(previous=previous).stderr)

    def test_release_workflow_runs_only_the_approved_tag_publication(self):
        ci = (ROOT / '.github/workflows/ci.yml').read_text(encoding='utf-8')
        self.assertIn("tags: ['v*']", ci)
        self.assertRegex(ci, r"(?m)^    if: github\.event_name == 'pull_request' \|\| github\.ref_type == 'tag'$")
        self.assertRegex(ci, r"(?m)^  publish:\n    if: .*github\.ref_type == 'tag'\n"
                         r'    needs: \[browser-assets, server-coverage, browser\]\n'
                         r'    permissions:\n      contents: write\n    uses: \./\.github/workflows/release\.yml$')
        workflow = (ROOT / '.github/workflows/release.yml').read_text(encoding='utf-8')
        self.assertIn('on:\n  workflow_call:', workflow)
        self.assertNotIn('  push:', workflow)
        self.assertIn('environment: public-release', workflow)
        self.assertIn('runs-on: ubuntu-24.04', workflow)
        self.assertIn('persist-credentials: false', workflow)
        self.assertRegex(workflow, r'uses: actions/checkout@[0-9a-f]{40}(?:\s|$)')
        script = textwrap.dedent(workflow.split('run: |\n', 1)[1])
        syntax = subprocess.run([check_installer.BASH, '-n'], input=script, capture_output=True, text=True)
        self.assertEqual(syntax.returncode, 0, syntax.stderr)
        self.assertLess(script.index('RELEASE_APPROVAL_CONFIGURED'), script.index('gh release download'))
        self.assertLess(script.index('python3 tools/flat_package.py'), script.index('gh release edit'))
        self.assertLess(script.index('gh release edit'), script.index('-F force=false'))
        self.assertNotIn('.test-results/release-level-', script)
        self.assertIn('{id, name, digest, size, state}', script)
        self.assertNotIn('downloadCount', script)
        denied = subprocess.run(
            [check_installer.BASH, '-s'], input="gh() { echo 'unexpected GitHub command'; }\n" + script,
            env=dict(os.environ, RELEASE_APPROVAL_CONFIGURED='false'),
            capture_output=True, text=True,
        )
        self.assertEqual(denied.returncode, 1, denied.stderr)
        self.assertNotIn('unexpected GitHub command', denied.stdout)

    def test_release_command_preserves_release_outputs_when_public_check_or_exact_inputs_change(self):
        workspace = self.package_workspace()
        code, stderr, _ = self.run_package_cli(workspace, '--candidate-only', '--flat')
        self.assertEqual(code, 0, stderr)
        directory = workspace / '.test-results/candidate-flat'
        archive = directory / f'Velvetfin-{self.version}.zip'
        archive_bytes = archive.read_bytes()
        receipt_path = directory / 'candidate-verification.json'
        receipt_bytes = receipt_path.read_bytes()
        manifest = workspace / 'manifest.json'
        baseline = json.dumps(json.loads(receipt_bytes)['catalog']['manifest']).encode()
        checksums = workspace / 'SHA256SUMS'
        previous_checksums = b'previous checksum file\n'
        source = workspace / 'deliver' / f'Velvetfin-source-{self.version}.zip'
        source.parent.mkdir()
        installer = workspace / 'plugin/package/install-velvetfin.sh'
        installer_bytes = installer.read_bytes()
        verifier = [sys.executable, str(workspace / 'tools/verify_release.py'), '--zip', str(archive), '--public']

        def failed(_):
            raise subprocess.CalledProcessError(2, verifier)

        for event in ('verifier failed', 'ZIP changed', 'history changed', 'receipt changed', 'source changed',
                      'installer changed', 'checksums changed'):
            with self.subTest(event=event):
                manifest.write_bytes(baseline)
                checksums.write_bytes(previous_checksums)
                archive.write_bytes(archive_bytes)
                receipt_path.write_bytes(receipt_bytes)
                source.write_bytes(b'verified source archive fixture')
                installer.write_bytes(installer_bytes)
                mutation = {'verifier failed': failed,
                            'ZIP changed': lambda path: path.write_bytes(archive_bytes + b'changed'),
                            'history changed': lambda _: manifest.write_bytes(baseline + b'\n'),
                            'receipt changed': lambda _: receipt_path.write_bytes(receipt_bytes + b'\n'),
                            'source changed': lambda _: source.write_bytes(b'different source ZIP'),
                            'installer changed': lambda _: installer.write_bytes(b'different installer'),
                            'checksums changed': lambda _: checksums.write_bytes(previous_checksums + b'\n')}[event]
                code, _, effects = self.run_package_cli(workspace, '--release', public_verification=mutation)
                self.assertNotEqual(code, 0)
                effects.run.assert_called_once_with(verifier, check=True, cwd=workspace)
                self.assertEqual(manifest.read_bytes(), baseline + b'\n' if event == 'history changed' else baseline)
                self.assertEqual(checksums.read_bytes(),
                                 previous_checksums + b'\n' if event == 'checksums changed' else previous_checksums)
                self.assertEqual(list(workspace.glob('.manifest-*.tmp')), [])
                self.assertEqual(list(source.parent.iterdir()), [source])

    def test_package_cli_keeps_the_current_private_promotion(self):
        workspace = self.package_workspace()
        candidate = workspace / '.test-results/candidate' / f'Velvetfin-{self.version}.zip'
        candidate.parent.mkdir()
        candidate.write_bytes(b'existing qualified fixture archive')
        verifier = [sys.executable, str(workspace / 'tools/verify_release.py')]
        code, stderr, effects = self.run_package_cli(workspace)

        self.assertEqual(code, 0, stderr)
        self.assertEqual(effects.run.call_args_list, [
            mock.call([*verifier, '--candidate'], check=True, cwd=workspace),
            mock.call([*verifier, '--zip', str(candidate)], check=True, cwd=workspace),
        ])
        self.assertEqual((workspace / 'deliver' / candidate.name).read_bytes(), candidate.read_bytes())

    def test_public_promotion_selects_and_verifies_only_the_flat_candidate(self):
        workspace = self.package_workspace()
        results = workspace / '.test-results'
        filename = f'Velvetfin-{self.version}.zip'
        nested = results / 'candidate' / filename
        nested.parent.mkdir()
        nested.write_bytes(b'previous private nested archive')
        flat = results / 'candidate-flat' / filename

        code, _, _ = self.run_package_cli(workspace, '--public')
        self.assertNotEqual(code, 0, 'a nested archive cannot supply a public release')
        self.assertFalse((workspace / 'deliver').exists())

        code, stderr, _ = self.run_package_cli(workspace, '--candidate-only', '--flat')
        self.assertEqual(code, 0, stderr)
        code, stderr, effects = self.run_package_cli(workspace, '--public')
        self.assertEqual(code, 0, stderr)
        verifier = [sys.executable, str(workspace / 'tools/verify_release.py')]
        self.assertEqual(effects.run.call_args_list, [
            mock.call([*verifier, '--candidate'], check=True, cwd=workspace),
            mock.call([*verifier, '--zip', str(flat), '--public'], check=True, cwd=workspace),
        ])
        self.assertEqual((workspace / 'deliver' / filename).read_bytes(), flat.read_bytes())

    def test_public_promotion_rejects_a_nested_zip_in_the_flat_slot(self):
        workspace = self.package_workspace()
        code, stderr, _ = self.run_package_cli(workspace, '--candidate-only')
        self.assertEqual(code, 0, stderr)
        results = workspace / '.test-results'
        filename = f'Velvetfin-{self.version}.zip'
        flat = results / 'candidate-flat' / filename
        flat.parent.mkdir()
        shutil.copy2(results / 'candidate' / filename, flat)

        code, _, effects = self.run_package_cli(workspace, '--public')
        self.assertIn('exact flat Velvetfin archive layout', str(code))
        self.assertEqual(effects.run.call_count, 1, 'a mislabeled archive cannot reach public verification')
        self.assertFalse((workspace / 'deliver').exists())

    def test_public_promotion_rejects_replacement_after_verification(self):
        workspace = self.package_workspace()
        code, stderr, _ = self.run_package_cli(workspace, '--candidate-only', '--flat')
        self.assertEqual(code, 0, stderr)
        code, _, _ = self.run_package_cli(
            workspace, '--public', public_verification=lambda archive: archive.write_bytes(b'different archive'),
        )
        self.assertEqual(code, 'Candidate ZIP changed during release verification')
        self.assertFalse((workspace / 'deliver').exists())

    def test_package_cli_builds_a_nested_candidate_without_promotion(self):
        workspace = self.package_workspace()
        for options in [('--candidate-only',), ('--candidate-only', '--public')]:
            with self.subTest(options=options):
                code, stderr, effects = self.run_package_cli(workspace, *options)
                self.assertEqual(code, 0, stderr)
                self.assertFalse((workspace / 'deliver').exists())
                self.assertEqual(effects.run.call_count, 2, 'preflight and ABI binding use the tested assembly')
                self.assertTrue(all('--public' not in call.args[0] for call in effects.run.call_args_list))
                archive = workspace / '.test-results/candidate' / f'Velvetfin-{self.version}.zip'
                with zipfile.ZipFile(archive) as zipped:
                    self.assertEqual(set(zipped.namelist()), {f'Velvetfin_{self.version}/{name}' for name in FILES})

    def test_candidate_builder_emits_reproducible_flat_bytes_and_catalog_record_without_delivery(self):
        workspace = self.package_workspace()
        results = workspace / '.test-results'
        package = workspace / 'plugin/package'
        code, stderr, _ = self.run_package_cli(workspace, '--candidate-only', '--flat')
        self.assertEqual(code, 0, stderr)
        archive = results / f'candidate-flat/Velvetfin-{self.version}.zip'
        first = archive.read_bytes()
        code, stderr, _ = self.run_package_cli(workspace, '--candidate-only', '--flat')
        self.assertEqual(code, 0, stderr)
        self.assertEqual(archive.read_bytes(), first)
        self.assertFalse((workspace / 'deliver').exists())
        self.assertFalse((workspace / 'manifest.json').exists())
        self.assertFalse((package / 'stage-flat').exists())
        self.assertTrue((results / 'candidate-flat/stage').is_dir())
        with zipfile.ZipFile(archive) as zipped:
            self.assertEqual(set(zipped.namelist()), FILES)
            meta = json.loads(zipped.read('meta.json'))
        self.assertEqual(meta['timestamp'], '2026-01-01T00:00:00Z')
        receipt_path = archive.parent / 'candidate-verification.json'
        self.assertEqual({path for path in archive.parent.iterdir() if path.is_file()}, {archive, receipt_path})
        receipt = json.loads(receipt_path.read_text(encoding='utf-8'))
        zip_sha = hashlib.sha256(first).hexdigest()
        self.assertEqual(receipt['identity']['zipSha256'], zip_sha)
        version = {
            'version': self.version, 'targetAbi': '12.0.0.0', 'changelog': meta['changelog'],
            'timestamp': meta['timestamp'], 'checksum': hashlib.md5(first, usedforsecurity=False).hexdigest(),
            'sourceUrl': 'https://github.com/WizardBal/Velvetfin/releases/download/v1.3.0.7/Velvetfin-1.3.0.7.zip',
        }
        self.assertEqual(receipt['catalog'], {
            'tag': 'v1.3.0.7', 'filename': 'Velvetfin-1.3.0.7.zip', 'zipSha256': zip_sha,
            'version': version,
            'manifest': [{
                'guid': meta['guid'], 'name': meta['name'], 'description': meta['description'],
                'overview': meta['overview'], 'owner': meta['owner'], 'category': meta['category'],
                'imageUrl': 'https://raw.githubusercontent.com/WizardBal/Velvetfin/main/plugin/package/logo.png',
                'versions': [version],
            }],
        })

    def test_flat_candidate_preserves_published_versions_and_merges_in_numeric_order(self):
        workspace = self.package_workspace()
        code, stderr, _ = self.run_package_cli(workspace, '--candidate-only', '--flat')
        self.assertEqual(code, 0, stderr)
        candidate = workspace / '.test-results/candidate-flat'
        archive = candidate / f'Velvetfin-{self.version}.zip'
        receipt = candidate / 'candidate-verification.json'
        catalog = json.loads(receipt.read_bytes())['catalog']
        archive_bytes = archive.read_bytes()

        delivery = workspace / 'deliver'
        delivery.mkdir()
        older = []
        old_archives = {}
        for version in ('1.2.0.9', '1.2.0.10'):
            old = delivery / f'Velvetfin-{version}.zip'
            with zipfile.ZipFile(old, 'w') as zipped:
                zipped.writestr('historical-version.txt', version)
            old_archives[old] = old.read_bytes()
            older.append({**catalog['version'], 'version': version,
                          'sourceUrl': f'https://example.invalid/releases/{old.name}',
                          'checksum': hashlib.md5(old_archives[old], usedforsecurity=False).hexdigest(),
                          'changelog': f'Older release {version}', 'notes': {'historical': True}})

        manifest = workspace / 'manifest.json'
        package, = catalog['manifest']
        wanted = {**package, 'versions': [catalog['version'], older[1], older[0]]}
        for versions in (older, wanted['versions']):
            with self.subTest(versions=[entry['version'] for entry in versions]):
                published = (json.dumps([{**package, 'versions': versions}], indent=3) + '\n').encode()
                manifest.write_bytes(published)
                code, stderr, _ = self.run_package_cli(workspace, '--candidate-only', '--flat')
                self.assertEqual(code, 0, stderr)
                self.assertEqual(json.loads(receipt.read_bytes())['catalog'], {**catalog, 'manifest': [wanted]})
                self.assertEqual(manifest.read_bytes(), published)
                self.assertEqual(archive.read_bytes(), archive_bytes)
                self.assertEqual({path: path.read_bytes() for path in delivery.iterdir()}, old_archives)

    def test_flat_candidate_rejects_ambiguous_downgraded_or_changed_published_history(self):
        workspace = self.package_workspace()
        code, stderr, _ = self.run_package_cli(workspace, '--candidate-only', '--flat')
        self.assertEqual(code, 0, stderr)
        receipt = workspace / '.test-results/candidate-flat/candidate-verification.json'
        catalog = json.loads(receipt.read_bytes())['catalog']
        package, = catalog['manifest']
        current = catalog['version']
        older = {**current, 'version': '1.2.0.10'}
        newer = {**current, 'version': '1.3.0.8'}
        manifest = workspace / 'manifest.json'

        def document(*versions):
            return json.dumps([{**package, 'versions': list(versions)}]).encode()

        invalid_rows = [
            ('duplicate package', json.dumps([package, package]).encode(), 'one Velvetfin package'),
            ('duplicate field', document(current).replace(b'"guid": ', b'"GUID": "ambiguous", "guid": '), 'duplicate field'),
            ('duplicate version', document(older, older), 'duplicate version'),
            ('version alias', document(older, {**older, 'version': '1.2.0.010'}), 'four-part'),
            ('downgrade', document(newer, current), 'newer than the candidate'),
            ('current not first', document(older, current), 'first published version'),
            ('missing field', document({key: value for key, value in older.items() if key != 'timestamp'}), 'UTC timestamp'),
            ('invalid checksum', document({**older, 'checksum': 'F' * 32}), 'checksum'),
            ('invalid ABI', document({**older, 'targetAbi': '12.2'}), 'four-part'),
            ('unusable source URL', document({**older, 'sourceUrl': 'https://'}), 'sourceUrl'),
            ('changed metadata', document({**current, 'changelog': 'republished'}), 'already published with different'),
            ('changed package', json.dumps([{**package, 'description': 'republished'}]).encode(), 'already published with different'),
        ]
        for name, published, diagnostic in invalid_rows:
            with self.subTest(history=name):
                manifest.write_bytes(published)
                code, _, effects = self.run_package_cli(workspace, '--candidate-only', '--flat')
                self.assertIn(diagnostic, str(code))
                effects.write_receipt.assert_not_called()
                self.assertFalse(receipt.exists())
                self.assertEqual(manifest.read_bytes(), published)

        published = document(current)
        manifest.write_bytes(published)
        (workspace / 'plugin/package/logo.png').write_bytes(b'different archive payload')
        code, _, effects = self.run_package_cli(workspace, '--candidate-only', '--flat')
        self.assertIn('already published with different', str(code))
        effects.write_receipt.assert_not_called()
        self.assertFalse(receipt.exists())
        self.assertEqual(manifest.read_bytes(), published)
        self.assertFalse((workspace / 'deliver').exists())

    def test_flat_candidate_rejects_published_history_changed_during_receipt(self):
        workspace = self.package_workspace()
        code, stderr, _ = self.run_package_cli(workspace, '--candidate-only', '--flat')
        self.assertEqual(code, 0, stderr)
        candidate = workspace / '.test-results/candidate-flat'
        receipt = candidate / 'candidate-verification.json'
        catalog = json.loads(receipt.read_bytes())['catalog']
        manifest = workspace / 'manifest.json'
        published = json.dumps(catalog['manifest']).encode()
        manifest.write_bytes(published)

        def change_history(_):
            manifest.write_bytes(published + b'\n')

        code, _, effects = self.run_package_cli(workspace, '--candidate-only', '--flat', before_receipt=change_history)
        effects.write_receipt.assert_called_once()
        self.assertIn('catalog history changed', str(code))
        self.assertFalse(receipt.exists())
        self.assertEqual(list(candidate.glob('.candidate-verification-*.tmp')), [])
        self.assertEqual(manifest.read_bytes(), published + b'\n')

    def test_flat_candidate_cli_rejects_archive_changed_after_binding_and_clears_old_receipt(self):
        workspace = self.package_workspace()
        receipt = workspace / '.test-results/candidate-flat/candidate-verification.json'
        code, stderr, _ = self.run_package_cli(workspace, '--candidate-only', '--flat')
        self.assertEqual(code, 0, stderr)
        self.assertTrue(receipt.is_file())

        def change_archive(archive):
            with zipfile.ZipFile(archive, 'a') as zipped:
                zipped.comment = b'changed after binding'

        code, _, effects = self.run_package_cli(workspace, '--candidate-only', '--flat', after_binding=change_archive)

        self.assertEqual(code, 'Flat catalog candidate does not match the ABI binding receipt')
        effects.write_receipt.assert_not_called()
        self.assertFalse(receipt.exists())
        self.assertFalse((workspace / 'deliver').exists())
        self.assertFalse((workspace / 'manifest.json').exists())

    def test_flat_candidate_cli_never_publishes_mixed_archive_and_catalog_hashes(self):
        workspace = self.package_workspace()
        candidate = workspace / '.test-results/candidate-flat'
        receipt = candidate / 'candidate-verification.json'

        def change_archive(archive):
            with zipfile.ZipFile(archive, 'a') as zipped:
                zipped.comment = b'changed during receipt writing'

        code, _, effects = self.run_package_cli(workspace, '--candidate-only', '--flat', before_receipt=change_archive)

        self.assertFalse(receipt.exists(), 'A changed archive acquired a passing catalog receipt')
        self.assertEqual(code, 'Flat catalog candidate changed before publishing its verification receipt')
        effects.write_receipt.assert_called_once()
        self.assertEqual({path.name for path in candidate.iterdir() if path.is_file()}, {f'Velvetfin-{self.version}.zip'})

    def test_flat_catalog_candidate_rejects_unsupported_metadata_and_corrupt_or_mismatched_bytes(self):
        archive = self.root / f'Velvetfin-{self.version}.zip'
        meta = {**self.meta, 'changelog': 'Local catalog fixture', 'targetAbi': '12.0.0.0',
                'description': 'Fixture description', 'overview': 'Fixture overview',
                'owner': 'Fixture Publisher', 'category': 'Fixture category'}
        dll = 'Jellyfin.Plugin.Velvetfin.dll'
        dll_sha = hashlib.sha256((self.folder / dll).read_bytes()).hexdigest()

        def write_candidate(metadata, prefix=''):
            with zipfile.ZipFile(archive, 'w') as zipped:
                for name in sorted(FILES):
                    data = (json.dumps(metadata).encode('utf-8') if name == 'meta.json' else
                            b'original logo payload' if name == 'logo.png' else (self.folder / name).read_bytes())
                    zipped.writestr(prefix + name, data)

        for key, value, diagnostic in (
            ('targetAbi', '12.4.0.0', 'supported target ABI'),
            ('changelog', '', 'requires a changelog'),
            ('timestamp', '2026-01-01T00:00:00+00:00', 'UTC timestamp'),
            ('guid', 'foreign-plugin', 'identity disagrees'),
            ('version', '1.3.0.8', 'identity disagrees'),
            ('description', ' ', 'nonempty description'),
            ('overview', [], 'nonempty overview'),
            ('owner', None, 'nonempty owner'),
            ('category', '', 'nonempty category'),
        ):
            with self.subTest(key=key):
                write_candidate({**meta, key: value})
                with self.assertRaisesRegex(ValueError, diagnostic):
                    flat_catalog_candidate(archive, self.version, dll_sha)

        write_candidate(meta, f'Velvetfin_{self.version}/')
        with self.assertRaisesRegex(ValueError, 'exact flat Velvetfin archive layout'):
            flat_catalog_candidate(archive, self.version, dll_sha)

        write_candidate(meta)
        entry, = flat_catalog_candidate(archive, self.version, dll_sha)['manifest']
        self.assertEqual((entry['description'], entry['overview'], entry['owner'], entry['category']),
                         ('Fixture description', 'Fixture overview', 'Fixture Publisher', 'Fixture category'))
        with self.assertRaisesRegex(ValueError, 'DLL differs'):
            flat_catalog_candidate(archive, self.version, '0' * 64)
        renamed = archive.with_name('wrong.zip')
        renamed.write_bytes(archive.read_bytes())
        with self.assertRaisesRegex(ValueError, 'filename does not match'):
            flat_catalog_candidate(renamed, self.version, dll_sha)

        data = archive.read_bytes()
        self.assertEqual(data.count(b'original logo payload'), 1)
        archive.write_bytes(data.replace(b'original logo payload', b'altered! logo payload'))
        with self.assertRaisesRegex(ValueError, 'damaged file: logo.png'):
            flat_catalog_candidate(archive, self.version, dll_sha)
        archive.write_bytes(b'not a zip')
        with self.assertRaisesRegex(ValueError, 'Invalid flat catalog candidate ZIP'):
            flat_catalog_candidate(archive, self.version, dll_sha)

    def test_binding_archive_lookup_supports_flat_and_current_layout_and_rejects_ambiguity(self):
        archive = self.root / 'probe.zip'
        dll = 'Jellyfin.Plugin.Velvetfin.dll'
        for prefix in ['', 'Velvetfin_1.3.0.7/']:
            with self.subTest(prefix=prefix):
                with zipfile.ZipFile(archive, 'w') as out:
                    out.writestr(prefix + dll, b'dll')
                    out.writestr(prefix + 'meta.json', '{}')
                with zipfile.ZipFile(archive) as out:
                    self.assertEqual(archive_plugin_paths(out), (prefix + dll, prefix + 'meta.json'))
        for names in [[dll, 'Velvetfin_1.3.0.7/meta.json'],
                      [dll, 'meta.json', 'Velvetfin_1.3.0.7/' + dll],
                      [dll, 'meta.json', 'META.JSON'],
                      ['other/' + dll, 'other/meta.json']]:
            with self.subTest(names=names):
                with zipfile.ZipFile(archive, 'w') as out:
                    for name in names:
                        out.writestr(name, b'test')
                with zipfile.ZipFile(archive) as out, self.assertRaises(ValueError):
                    archive_plugin_paths(out)

    def test_release_layout_accepts_flat_and_real_nested_and_rejects_tampering(self):
        flat = self.root / 'candidate.zip'
        write_flat_archive(self.folder, flat, self.version)
        dll = (self.folder / 'Jellyfin.Plugin.Velvetfin.dll').read_bytes()
        digest = hashlib.sha256(dll).hexdigest()
        validate_release_archive(flat, self.version, digest)
        old = write_legacy_nested_zip(self.root / f'Velvetfin-{LEGACY_VERSION}.zip')
        with zipfile.ZipFile(old) as zipped:
            member, _ = archive_plugin_paths(zipped)
            old_digest = hashlib.sha256(zipped.read(member)).hexdigest()
        validate_release_archive(old, LEGACY_VERSION, old_digest)
        with zipfile.ZipFile(flat) as zipped:
            original = {name: zipped.read(name) for name in zipped.namelist()}
        for label, changes in [('missing-logo', {'logo.png': None}),
                               ('wrong-dll', {'Jellyfin.Plugin.Velvetfin.dll': b'bad'}),
                               ('extra-path', {'nested/file': b'bad'}),
                               ('duplicate-case', {'META.JSON': b'bad'}),
                               ('wrong-version', {'meta.json': json.dumps(dict(self.meta, version='1.3.0.8')).encode()})]:
            with self.subTest(label=label):
                bad = self.root / (label + '.zip')
                contents = dict(original)
                for name, value in changes.items():
                    if value is None:
                        del contents[name]
                    else:
                        contents[name] = value
                with zipfile.ZipFile(bad, 'w') as zipped:
                    for name, value in contents.items():
                        zipped.writestr(name, value)
                with self.assertRaises(ValueError):
                    validate_release_archive(bad, self.version, digest)
        symlink = self.root / 'symlink.zip'
        with zipfile.ZipFile(symlink, 'w') as zipped:
            for name, value in original.items():
                if name == 'logo.png':
                    info = zipfile.ZipInfo(name)
                    info.create_system = 3
                    info.external_attr = 0o120777 << 16
                    zipped.writestr(info, value)
                else:
                    zipped.writestr(name, value)
        with self.assertRaisesRegex(ValueError, 'symbolic link'):
            validate_release_archive(symlink, self.version, digest)
        with zipfile.ZipFile(symlink) as zipped, self.assertRaisesRegex(ValueError, 'symbolic link'):
            archive_plugin_paths(zipped)

    def test_release_layout_rejects_non_regular_payload_files_in_both_formats(self):
        dll = (self.folder / 'Jellyfin.Plugin.Velvetfin.dll').read_bytes()
        digest = hashlib.sha256(dll).hexdigest()
        for prefix in ('', f'Velvetfin_{self.version}/'):
            for file_type in (stat.S_IFDIR, stat.S_IFIFO):
                with self.subTest(prefix=prefix, file_type=file_type):
                    archive = self.root / 'non-regular.zip'
                    with zipfile.ZipFile(archive, 'w') as zipped:
                        for path in self.folder.iterdir():
                            entry = zipfile.ZipInfo(prefix + path.name)
                            if path.name == 'logo.png':
                                entry.create_system = 3
                                entry.external_attr = (file_type | 0o644) << 16
                            zipped.writestr(entry, path.read_bytes())
                    with self.assertRaisesRegex(ValueError, 'regular file'):
                        validate_release_archive(archive, self.version, digest)

    def test_flat_catalog_shape_installs_with_existing_settings(self):
        archive = self.root / 'Velvetfin-1.3.0.7.zip'
        write_flat_archive(self.folder, archive, self.version)
        fixture = check_installer.Installer(methodName='test_flat_package_uses_metadata_version_and_preserves_settings')
        fixture.setUp()
        try:
            settings = fixture.config / 'plugins/configurations/Jellyfin.Plugin.Velvetfin.xml'
            settings.parent.mkdir(parents=True)
            settings.write_bytes(b'existing-settings')
            result = fixture.run_installer(archive)
            self.assertEqual(result.returncode, 0, result.stdout)
            target = fixture.config / 'plugins/Velvetfin_1.3.0.7'
            self.assertEqual({path.name for path in target.iterdir()}, FILES)
            self.assertEqual((target / 'Jellyfin.Plugin.Velvetfin.dll').read_bytes(),
                             (self.folder / 'Jellyfin.Plugin.Velvetfin.dll').read_bytes())
            self.assertEqual(settings.read_bytes(), b'existing-settings')
        finally:
            fixture.tearDown()

    def test_disposable_rig_accepts_flat_and_legacy_nested_fixture(self):
        spec = importlib.util.spec_from_file_location('velvetfin_test_rig', ROOT / 'tools/rig/rig.py')
        rig = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(rig)
        flat = self.root / 'flat.zip'
        write_flat_archive(self.folder, flat, self.version)
        old = write_legacy_nested_zip(self.root / f'Velvetfin-{LEGACY_VERSION}.zip')
        self.assertEqual(hashlib.sha256(old.read_bytes()).hexdigest(), LEGACY_ZIP_SHA256)
        for archive, version in [(flat, self.version), (old, LEGACY_VERSION)]:
            with self.subTest(version=version):
                data = self.root / ('rig-' + version)
                data.mkdir()
                self.assertEqual(rig.prepare_plugin(data, archive), version)
                installed = data / 'plugins' / ('Velvetfin_' + version)
                with zipfile.ZipFile(archive) as zipped:
                    member, metadata = archive_plugin_paths(zipped)
                    self.assertEqual((installed / 'Jellyfin.Plugin.Velvetfin.dll').read_bytes(), zipped.read(member))
                    self.assertEqual(json.loads((installed / 'meta.json').read_bytes()), json.loads(zipped.read(metadata)))
                    self.assertEqual((installed / 'logo.png').read_bytes(), zipped.read(metadata[:-len('meta.json')]+'logo.png'))
                ledger = json.loads((data / 'plugin-inputs.json').read_text(encoding='utf-8'))
                self.assertEqual(ledger[0]['zipSha256'], hashlib.sha256(archive.read_bytes()).hexdigest())

    def test_rig_catalog_upgrade_requires_native_completion_and_exact_installed_bytes(self):
        meta = {**self.meta, 'changelog': 'Fixture changes', 'targetAbi': '12.0.0.0',
                'description': 'Fixture description', 'overview': 'Fixture overview',
                'owner': 'Fixture Publisher', 'category': 'Fixture category'}
        (self.folder / 'meta.json').write_text(json.dumps(meta), encoding='utf-8')
        archive = self.root / f'Velvetfin-{self.version}.zip'
        write_flat_archive(self.folder, archive, self.version)
        zip_bytes = archive.read_bytes()
        dll_name = 'Jellyfin.Plugin.Velvetfin.dll'
        dll_bytes = (self.folder / dll_name).read_bytes()
        checksum = hashlib.md5(zip_bytes, usedforsecurity=False).hexdigest()
        wrong_checksum = ('1' if checksum[0] == '0' else '0') + checksum[1:]
        opener = build_opener(ProxyHandler({}))
        test = self

        class InstalledServer:
            def __init__(self, destination, baseline, log, failure):
                self.repositories = []
                self.completed = []
                self.destination = destination
                self.baseline = baseline
                self.log = log
                self.failure = failure
                self.attempts = []

            def call(self, method, path, body=None, timeout=30):
                endpoint = urlsplit(path)
                if endpoint.path == '/Repositories':
                    if method == 'POST':
                        self.repositories = body
                        return 204, b'', {}
                    result = self.repositories
                elif endpoint.path == '/System/Info':
                    result = {'CompletedInstallations': self.completed}
                elif endpoint.path == '/Plugins/' + GUID + '/Configuration':
                    result = {'ThemeEnabled': True, 'HomeEnabled': True}
                elif endpoint.path == '/Packages':
                    repository, = self.repositories
                    with opener.open(repository['Url'], timeout=3) as response:
                        result = json.load(response)
                    package, = result
                    version, = package['versions']
                    test.assertEqual(package['guid'], GUID)
                    expected = wrong_checksum if urlsplit(repository['Url']).path.startswith('/bad-checksum/') else checksum
                    test.assertEqual(version['checksum'], expected)
                    test.assertEqual(urlsplit(version['sourceUrl']).netloc, urlsplit(repository['Url']).netloc)
                    test.assertEqual(urlsplit(package['imageUrl']).netloc, urlsplit(repository['Url']).netloc)
                    with opener.open(package['imageUrl'], timeout=3) as response:
                        test.assertEqual(response.read(), (test.folder / 'logo.png').read_bytes())
                    self.version = version
                    package['guid'] = GUID.replace('-', '')
                elif endpoint.path == '/Packages/Installed/Velvetfin':
                    test.assertEqual(method, 'POST')
                    test.assertEqual(parse_qs(endpoint.query), {'assemblyGuid': [GUID],
                        'version': [test.version], 'repositoryUrl': [self.repositories[0]['Url']]})
                    with opener.open(self.version['sourceUrl'], timeout=3) as response:
                        served_zip = response.read()
                    test.assertEqual(served_zip, zip_bytes)
                    self.attempts.append(self.version['checksum'])
                    if self.version['checksum'] == wrong_checksum:
                        if self.failure == 'accepted':
                            return 204, b'', {}
                        with self.log.open('ab') as log:
                            log.write(b"System.IO.InvalidDataException: The checksum of the received data doesn't match.\n")
                        if self.failure == 'baseline':
                            self.baseline.write_bytes(b'damaged previous DLL')
                        return 500, b'', {}
                    self.destination.parent.mkdir(parents=True)
                    with zipfile.ZipFile(io.BytesIO(served_zip)) as zipped:
                        self.destination.write_bytes(b'wrong DLL' if self.failure == 'dll' else zipped.read(dll_name))
                    if self.failure != 'completion':
                        self.completed = [{'Name': 'Velvetfin', 'Version': test.version,
                                           'SourceUrl': self.version['sourceUrl'], 'Checksum': checksum}]
                    return 204, b'', {}
                else:
                    test.fail(f'Unexpected request {method} {path}')
                return 200, json.dumps(result).encode(), {}

        for failure in (None, 'dll', 'completion', 'accepted', 'baseline'):
            with self.subTest(failure=failure):
                folder = self.root / str(failure)
                folder.mkdir()
                destination = folder / f'Velvetfin_{self.version}' / dll_name
                baseline = folder / 'previous.dll'
                baseline.write_bytes(b'previous DLL')
                log = folder / 'stdout.log'
                log.write_bytes(b'log before the test\n')
                api = InstalledServer(destination, baseline, log, failure)
                def upgrade():
                    return recovery.install_catalog_upgrade(api, archive, destination, self.version,
                        hashlib.sha256(zip_bytes).hexdigest(), hashlib.sha256(dll_bytes).hexdigest(),
                        baseline_dll=baseline, server_log=log)
                if failure == 'accepted':
                    with self.assertRaisesRegex(RuntimeError, 'returned HTTP 204, expected 500'):
                        upgrade()
                elif failure == 'baseline':
                    with self.assertRaisesRegex(RuntimeError, 'did not preserve the previous install'):
                        upgrade()
                elif failure == 'dll':
                    with self.assertRaisesRegex(RuntimeError, 'installed DLL differs'):
                        upgrade()
                elif failure == 'completion':
                    clock = mock.Mock()
                    clock.monotonic.side_effect = [0, 1, 2, 3, 18]
                    with mock.patch.object(recovery, 'time', clock):
                        with self.assertRaisesRegex(RuntimeError, 'did not complete in the native package manager'):
                            upgrade()
                    self.assertEqual(destination.read_bytes(), dll_bytes)
                else:
                    proof = upgrade()
                    self.assertEqual(proof['completion'], api.completed[0])
                    self.assertEqual(proof['installedDllSha256'], hashlib.sha256(dll_bytes).hexdigest())
                    rejection = proof['checksumRejection']
                    self.assertEqual(rejection['status'], 500)
                    self.assertEqual(rejection['before'], rejection['after'])
                    self.assertFalse(rejection['after']['candidateExists'])
                    self.assertEqual(rejection['after']['baselineDllSha256'], hashlib.sha256(b'previous DLL').hexdigest())
                self.assertEqual(api.attempts, [wrong_checksum] if failure in ('accepted', 'baseline') else [wrong_checksum, checksum])
                self.assertEqual(api.repositories, [])

    def test_disposable_rig_preserves_folder_and_source_build_logo(self):
        spec=importlib.util.spec_from_file_location('velvetfin_test_rig_logo',ROOT/'tools/rig/rig.py')
        rig=importlib.util.module_from_spec(spec);spec.loader.exec_module(rig)
        for source in (self.folder,self.root/'build'):
            source.mkdir(exist_ok=True)
            (source/'Jellyfin.Plugin.Velvetfin.dll').write_bytes(b'rig DLL')
            data=self.root/('installed-'+source.name);data.mkdir()
            version=rig.prepare_plugin(data,source)
            installed=data/'plugins'/('Velvetfin_'+version)
            expected=source/'logo.png' if (source/'meta.json').exists() else ROOT/'plugin/package/logo.png'
            self.assertEqual((installed/'logo.png').read_bytes(),expected.read_bytes())
            self.assertEqual(json.loads((installed/'meta.json').read_text())['imagePath'],'logo.png')

    def test_disposable_rig_rejects_missing_logo_before_install(self):
        spec=importlib.util.spec_from_file_location('velvetfin_test_rig_missing_logo',ROOT/'tools/rig/rig.py')
        rig=importlib.util.module_from_spec(spec);spec.loader.exec_module(rig)
        archive=self.root/'missing-logo.zip'
        with zipfile.ZipFile(archive,'w') as zipped:
            for name in ('meta.json','Jellyfin.Plugin.Velvetfin.dll'):
                zipped.write(self.folder/name,name)
        data=self.root/'missing-logo';data.mkdir()
        with self.assertRaisesRegex(RuntimeError,'Invalid Velvetfin plugin ZIP'):
            rig.prepare_plugin(data,archive)
        self.assertEqual(list(data.iterdir()),[])
        (self.folder/'logo.png').unlink()
        with self.assertRaisesRegex(FileNotFoundError,'logo is missing'):
            rig.prepare_plugin(data,self.folder)
        self.assertEqual(list(data.iterdir()),[])

    def test_disposable_rig_rejects_flat_path_escape_before_install(self):
        spec = importlib.util.spec_from_file_location('velvetfin_test_rig_invalid', ROOT / 'tools/rig/rig.py')
        rig = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(rig)
        archive = self.root / 'invalid.zip'
        with zipfile.ZipFile(archive, 'w') as out:
            out.writestr('Jellyfin.Plugin.Velvetfin.dll', b'dll')
            out.writestr('meta.json', json.dumps(dict(self.meta, version='../../escape')))
        data = self.root / 'rig-invalid'
        data.mkdir()
        with self.assertRaisesRegex(RuntimeError, 'Invalid Velvetfin plugin ZIP'):
            rig.prepare_plugin(data, archive)
        self.assertEqual(list(data.iterdir()), [])

    def test_discovery_identity_handles_both_layouts_and_binds_exact_bytes(self):
        flat = self.root / 'candidate.zip'
        write_flat_archive(self.folder, flat, self.version)
        actual = archive_identity(flat)
        self.assertEqual(actual['version'], self.version)
        self.assertEqual(actual['zipSha256'], hashlib.sha256(flat.read_bytes()).hexdigest())
        self.assertEqual(actual['dllSha256'], hashlib.sha256((self.folder / 'Jellyfin.Plugin.Velvetfin.dll').read_bytes()).hexdigest())
        old = write_legacy_nested_zip(self.root / f'Velvetfin-{LEGACY_VERSION}.zip')
        self.assertEqual(archive_identity(old)['version'], LEGACY_VERSION)
        bad = self.root / 'mixed.zip'
        with zipfile.ZipFile(bad, 'w') as zipped:
            zipped.writestr('meta.json', json.dumps(self.meta))
            zipped.writestr('Velvetfin_1.3.0.7/Jellyfin.Plugin.Velvetfin.dll', b'wrong')
        with self.assertRaisesRegex(ValueError, 'metadata must be alongside'):
            archive_identity(bad)

    def test_discovery_identity_rejects_foreign_or_ambiguous_archives(self):
        archive = self.root / 'candidate.zip'
        write_flat_archive(self.folder, archive, self.version)
        with zipfile.ZipFile(archive) as zipped:
            original = {name: zipped.read(name) for name in zipped.namelist()}
        for label, metadata in [('foreign-name', dict(self.meta, name='Other')),
                                ('foreign-guid', dict(self.meta, guid='wrong')),
                                ('path-version', dict(self.meta, version='../escape')),
                                ('missing-image', dict(self.meta, imagePath='other.png'))]:
            with self.subTest(label=label):
                bad = self.root / (label + '.zip')
                contents = dict(original, **{'meta.json': json.dumps(metadata).encode()})
                with zipfile.ZipFile(bad, 'w') as zipped:
                    for name, value in contents.items():
                        zipped.writestr(name, value)
                with self.assertRaises(ValueError):
                    archive_identity(bad)
        for label, extra in [('escaped-path', '../outside.txt'),
                             ('nested-metadata', 'unexpected/meta.json'),
                             ('nested-resource', 'unexpected/data')]:
            with self.subTest(label=label):
                bad = self.root / (label + '.zip')
                with zipfile.ZipFile(bad, 'w') as zipped:
                    for name, value in original.items():
                        zipped.writestr(name, value)
                    zipped.writestr(extra, b'extra')
                with self.assertRaises(ValueError):
                    archive_identity(bad)
        wrong_folder = self.root / 'wrong-folder.zip'
        with zipfile.ZipFile(wrong_folder, 'w') as zipped:
            for name, value in original.items():
                zipped.writestr('Velvetfin_1.3.0.8/' + name, value)
        with self.assertRaises(ValueError):
            archive_identity(wrong_folder)
        nul_name = self.root / 'nul-name.zip'
        with zipfile.ZipFile(nul_name, 'w') as zipped:
            for name, value in original.items():
                zipped.writestr('meta.jsonXz' if name == 'meta.json' else name, value)
        raw = nul_name.read_bytes()
        self.assertEqual(raw.count(b'meta.jsonXz'), 2)
        nul_name.write_bytes(raw.replace(b'meta.jsonXz', b'meta.json\x00z'))
        with self.assertRaisesRegex(ValueError, 'truncated member name'):
            archive_identity(nul_name)

    def test_installer_interruption_fixture_keeps_flat_identity_and_exact_layout(self):
        archive = self.root / 'candidate.zip'
        write_flat_archive(self.folder, archive, self.version)
        identity = {'version': self.version, 'zipSha256': hashlib.sha256(archive.read_bytes()).hexdigest(),
                    'dllSha256': hashlib.sha256((self.folder / 'Jellyfin.Plugin.Velvetfin.dll').read_bytes()).hexdigest()}
        self.assertTrue(candidate_archive_ok(archive, identity))
        folder = prepare_reinstall_fixture(self.root / 'config', archive, identity, 'old-sentinel')
        self.assertEqual({path.name for path in folder.iterdir()}, FILES | {'old-sentinel'})
        self.assertEqual((folder / 'Jellyfin.Plugin.Velvetfin.dll').read_bytes(),
                         (self.folder / 'Jellyfin.Plugin.Velvetfin.dll').read_bytes())
        for field in ['zipSha256', 'dllSha256', 'version']:
            with self.subTest(field=field):
                self.assertFalse(candidate_archive_ok(archive, dict(identity, **{field: 'bad'})))
        with zipfile.ZipFile(archive, 'a') as zipped:
            zipped.writestr('../escape', b'bad')
        identity['zipSha256'] = hashlib.sha256(archive.read_bytes()).hexdigest()
        self.assertFalse(candidate_archive_ok(archive, identity), 'unexpected paths cannot qualify even with a current ZIP hash')

    def test_disk_full_package_reader_binds_layout_metadata_and_exact_dll(self):
        archive = self.root / 'candidate.zip'
        write_flat_archive(self.folder, archive, self.version)
        folder, dll, meta = plugin_file_data(archive)
        self.assertEqual(folder, 'Velvetfin_' + self.version)
        self.assertEqual(dll, (self.folder / 'Jellyfin.Plugin.Velvetfin.dll').read_bytes())
        self.assertEqual(json.loads(meta), self.meta)
        old = write_legacy_nested_zip(self.root / f'Velvetfin-{LEGACY_VERSION}.zip')
        old_folder, old_dll, old_meta = plugin_file_data(old)
        self.assertEqual(old_folder, LEGACY_FOLDER)
        self.assertEqual(hashlib.sha256(old_dll).hexdigest(), LEGACY_DLL_SHA256)
        self.assertEqual(json.loads(old_meta)['version'], LEGACY_VERSION)
        invalid = self.root / 'wrong-folder.zip'
        with zipfile.ZipFile(invalid, 'w') as zipped:
            zipped.writestr('Velvetfin_1.3.0.8/Jellyfin.Plugin.Velvetfin.dll', dll)
            zipped.writestr('Velvetfin_1.3.0.8/meta.json', meta)
        with self.assertRaisesRegex(ValueError, 'folder and metadata version differ'):
            plugin_file_data(invalid)

    def test_frozen_rig_imports_flat_helper_from_its_owned_bundle(self):
        workspace = self.root / 'workspace'
        bundle = workspace / '.test-results/rig-inputs/bundle'
        (bundle / 'tools/rig').mkdir(parents=True)
        (workspace / 'tools').mkdir()
        for rel in ['tools/rig/rig.py', 'tools/rig/frozen_python.py', 'tools/flat_package.py']:
            shutil.copy2(ROOT / rel, bundle / rel)
        (workspace / 'tools/flat_package.py').write_text("raise RuntimeError('live helper executed')\n", encoding='utf-8')
        archive = self.root / 'candidate.zip'
        write_flat_archive(self.folder, archive, self.version)
        data = workspace / 'data'
        data.mkdir()
        script = bundle / 'tools/rig/probe.py'
        script.write_text('import sys\nfrom pathlib import Path\nfrom rig import prepare_plugin\n'
                          'print(prepare_plugin(Path(sys.argv[1]),Path(sys.argv[2])))\n', encoding='utf-8')
        output = workspace / 'imports.json'
        run = subprocess.run([sys.executable, str(bundle / 'tools/rig/frozen_python.py'), '--bundle', str(bundle),
                              '--script', str(script), '--imports-output', str(output), '--', str(data), str(archive)],
                             cwd=workspace, env={**os.environ, 'VELVETFIN_WORKSPACE_ROOT': str(workspace)},
                             capture_output=True, text=True)
        self.assertEqual(run.returncode, 0, run.stderr)
        proof = json.loads(output.read_text(encoding='utf-8'))
        relative = (bundle / 'tools/flat_package.py').relative_to(workspace).as_posix()
        self.assertEqual(proof['imports'][relative], hashlib.sha256((bundle / 'tools/flat_package.py').read_bytes()).hexdigest())
        self.assertEqual(proof['liveWorkspaceImports'], [])


if __name__ == '__main__':
    unittest.main()

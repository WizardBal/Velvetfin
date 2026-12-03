from contextlib import contextmanager
import hashlib
import io
import json
from pathlib import Path
import shutil
import stat
import tempfile
import os
import subprocess
import sys
import unittest
from unittest.mock import call, patch
import zipfile
from bootstrap_runtime import provision, provision_coverlet, provision_official_web

class RuntimeBootstrapTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.source = self.root / 'external'
        (self.source / 'jellyfin-web').mkdir(parents=True)
        self.target = self.root / 'worktree'
        self.target.mkdir()
        self.pins = {'fixture.js': hashlib.sha256(b'verified').hexdigest()}
        (self.source / 'jellyfin-web/fixture.js').write_bytes(b'verified')

    def test_copies_verified_bytes_and_is_idempotent(self):
        self.assertEqual(provision(self.source, self.target, self.pins), 1)
        self.assertEqual(provision(self.source, self.target, self.pins), 1)
        self.assertEqual((self.target / '.test-results/rig-runtime-12.2/jellyfin-web/fixture.js').read_bytes(), b'verified')

    def test_wrong_bytes_are_rejected_before_writing(self):
        (self.source / 'jellyfin-web/fixture.js').write_bytes(b'wrong')
        with self.assertRaisesRegex(ValueError, 'differs'):
            provision(self.source, self.target, self.pins)
        self.assertFalse((self.target / '.test-results').exists())

    def test_conflicting_destination_is_not_replaced(self):
        dest = self.target / '.test-results/rig-runtime-12.2/jellyfin-web'
        dest.mkdir(parents=True)
        (dest / 'fixture.js').write_bytes(b'existing')
        with self.assertRaisesRegex(ValueError, 'overwrite'):
            provision(self.source, self.target, self.pins)
        self.assertEqual((dest / 'fixture.js').read_bytes(), b'existing')

    def assert_redirect_rejected(self, kind, relative):
        outside = self.root / ('outside-' + relative.replace('/', '-'))
        outside.mkdir()
        results = self.target / relative
        results.parent.mkdir(parents=True, exist_ok=True)
        try:
            if kind == 'symlink':
                results.symlink_to(outside, target_is_directory=True)
            else:
                result = subprocess.run(['cmd', '/c', 'mklink', '/J', str(results), str(outside)], capture_output=True, text=True)
                if result.returncode:
                    self.skipTest('Cannot create a junction: ' + result.stderr)
        except (OSError, NotImplementedError) as error:
            self.skipTest('Cannot create directory symlink: ' + str(error))
        with self.assertRaisesRegex(ValueError, 'symlink or reparse'):
            provision(self.source, self.target, self.pins)
        self.assertEqual(list(outside.iterdir()), [])

    def test_symlink_destination_cannot_redirect_writes(self):
        for relative in ('.test-results', '.test-results/rig-runtime-12.2', '.test-results/rig-runtime-12.2/jellyfin-web'):
            with self.subTest(relative=relative):
                # Each redirect gets a separate workspace to avoid traversing a prior link.
                self.target = self.root / ('target-' + relative.replace('/', '-'))
                self.target.mkdir()
                self.assert_redirect_rejected('symlink', relative)

    @unittest.skipUnless(os.name == 'nt', 'Windows junction control')
    def test_junction_destination_cannot_redirect_writes(self):
        for relative in ('.test-results', '.test-results/rig-runtime-12.2', '.test-results/rig-runtime-12.2/jellyfin-web'):
            with self.subTest(relative=relative):
                self.target = self.root / ('target-' + relative.replace('/', '-'))
                self.target.mkdir()
                self.assert_redirect_rejected('junction', relative)


class RuntimeSetBootstrapTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        root = Path(temporary.name)
        self.source = root / 'prepared' / '.test-results'
        self.checkout = root / 'checkout'
        self.destination = self.checkout / '.test-results'
        self.runtimes = {
            '12.0': 'rig-runtime-12.0/jellyfin',
            '12.1': 'rig-runtime-12.1/jellyfin',
            '12.2': 'rig-runtime-12.2',
            '12.3': 'rig-runtime-12.3/jellyfin',
            '12.4': 'rig-runtime-12.4-full/rig-runtime-12.4/jellyfin',
        }
        tools = self.checkout / 'tools'
        (tools / 'rig').mkdir(parents=True)
        (tools / 'controls').mkdir()
        shutil.copyfile(Path(__file__).with_name('bootstrap_runtime.py'), tools / 'bootstrap_runtime.py')
        (tools / 'rig/runtime-registry.json').write_text(json.dumps({'schema_version': 1, 'servers': [
            {'minor': version, 'runtime': '.test-results/' + runtime, 'channel': 'stable', 'required': True}
            for version, runtime in self.runtimes.items() if version != '12.4'
        ]}), encoding='utf-8')
        pin = hashlib.sha256(b'verified').hexdigest()
        (tools / 'controls/run_controls.py').write_text(f'NATIVE_FILES = {{"pinned.js": "{pin}"}}\n', encoding='utf-8')
        self.files = {}
        for version in self.runtimes:
            web = self.web(self.source, version)
            self.files[web / 'index.html'] = b'<script src="main.jellyfin.bundle.js"></script>'
            self.files[web / 'main.jellyfin.bundle.js'] = (
                'console.info("[".concat("jellyfin-web","]\\nversion: ").concat("' + version + '.0","\\ncommit: "));'
            ).encode()
            self.files[web / 'lazy-native.js'] = version.encode()
        self.files.update({self.web(self.source, '12.2') / name: data for name, data in {
            'pinned.js': b'verified', 'main.jellyfin.fixture.css': b'body{}', 'themes/dark/theme.css': b':root{}',
            'themes/purplehaze/theme.css': b':root{}',
            'noto-sans-latin-400-normal.fixture.woff2': b'font', 'node_modules.@mui.icons-material.bundle.js': b'icons',
        }.items()})
        for name in ('main.jellyfin.fixture.css', 'search.fixture.css', 'search.fixture.chunk.js'):
            self.files[self.web(self.source, '12.3') / name] = name.encode()
        for language in ('en-us', 'ar', 'ja', 'de'):
            self.files[self.web(self.source, '12.4') / (language + '-json.fixture.js')] = language.encode()
        for file, data in self.files.items():
            file.parent.mkdir(parents=True, exist_ok=True)
            file.write_bytes(data)

    def web(self, root, version):
        return root / self.runtimes[version] / 'jellyfin-web'

    def bootstrap(self, source=None, *, flags=(), **overrides):
        env = dict(os.environ, VELVETFIN_RIG_FIXTURES=str(source or self.source), **overrides)
        if 'VELVETFIN_RIG_RUNTIME' not in overrides:
            env.pop('VELVETFIN_RIG_RUNTIME', None)
        return subprocess.run([sys.executable, 'tools/bootstrap_runtime.py', *flags], cwd=self.checkout,
                              env=env, capture_output=True, text=True, timeout=30)

    def official_archives(self, extra_member=None):
        archives = {}
        for version in self.runtimes:
            web = self.web(self.source, version)
            payload = io.BytesIO()
            with zipfile.ZipFile(payload, 'w', compression=zipfile.ZIP_DEFLATED) as archive:
                archive.writestr('jellyfin/jellyfin-web/', b'')
                archive.writestr('jellyfin/jellyfin.exe', b'never an installed fixture')
                archive.writestr('another-root/jellyfin-web/ignored.js', b'wrong archive root')
                for file, data in self.files.items():
                    if file.is_relative_to(web):
                        archive.writestr('jellyfin/jellyfin-web/' + file.relative_to(web).as_posix(), data)
                if version == '12.4' and extra_member is not None:
                    archive.writestr(extra_member, b'unexpected member')
            archives[version] = payload.getvalue()
        return archives

    @contextmanager
    def serve_official_archives(self, archives, *, pins=None, last_status=200, archive_redirect=None):
        if pins is None:
            pins = {version: hashlib.sha256(data).hexdigest() for version, data in archives.items()}
        responses = []
        for version, data in archives.items():
            if archive_redirect is not None:
                redirect = io.BytesIO()
                redirect.status = 302
                redirect.getheader = lambda _, version=version: archive_redirect(version)
                responses.append(redirect)
            response = io.BytesIO(data)
            response.status = last_status if version == '12.4' else 200
            responses.append(response)
        with patch('bootstrap_runtime.OFFICIAL_WEB_ARCHIVES', pins), patch('bootstrap_runtime.HTTPSConnection') as transport:
            transport.return_value.getresponse.side_effect = responses
            yield transport

    def test_official_archives_copy_only_verified_web_bytes_and_remove_staging(self):
        archives = self.official_archives()
        with self.serve_official_archives(archives) as transport:
            self.assertEqual(provision_official_web(self.checkout), len(self.files))
            self.assertEqual(transport.call_args_list, [call('repo.jellyfin.org', timeout=60)] * len(archives))
            self.assertEqual(transport.return_value.request.call_args_list, [
                call('GET', f'/files/server/windows/stable/v{version}/amd64/jellyfin_{version}-amd64.zip')
                for version in archives
            ])
        self.assertEqual({file.relative_to(self.destination): file.read_bytes()
                          for file in self.destination.rglob('*') if file.is_file()},
                         {file.relative_to(self.source): data for file, data in self.files.items()})
        self.assertEqual({path.name for path in self.destination.iterdir()},
                         {Path(relative).parts[0] for relative in self.runtimes.values()})

    def test_official_archive_can_use_a_jellyfin_https_mirror(self):
        def mirror(version):
            return f'https://test.mirror.jellyfin.org/files/server/windows/stable/v{version}/amd64/jellyfin_{version}-amd64.zip'

        archives = self.official_archives()
        with self.serve_official_archives(archives, archive_redirect=mirror) as transport:
            self.assertEqual(provision_official_web(self.checkout), len(self.files))
            self.assertEqual(transport.call_args_list, [
                call('repo.jellyfin.org', timeout=60), call('test.mirror.jellyfin.org', timeout=60),
            ] * len(archives))

    def test_official_archive_rejects_redirects_to_other_sources_or_artifacts(self):
        path = '/files/server/windows/stable/v12.0/amd64/jellyfin_12.0-amd64.zip'
        for location in (
            'https://archive.invalid' + path,
            'http://test.mirror.jellyfin.org' + path,
            'https://test.mirror.jellyfin.org' + path.replace('12.0', '12.1'),
        ):
            with self.subTest(location=location), self.serve_official_archives(
                self.official_archives(), archive_redirect=lambda _: location,
            ) as transport:
                with self.assertRaisesRegex(ValueError, 'unexpected mirror redirect'):
                    provision_official_web(self.checkout)
                self.assertEqual(transport.call_args_list, [call('repo.jellyfin.org', timeout=60)])
                self.assertEqual(list(self.destination.iterdir()), [])

    def test_official_late_digest_mismatch_never_publishes_web_trees(self):
        archives = self.official_archives()
        pins = {version: hashlib.sha256(data).hexdigest() for version, data in archives.items()}
        archives['12.4'] += b'changed archive bytes'
        with self.serve_official_archives(archives, pins=pins):
            with self.assertRaisesRegex(ValueError, r'Jellyfin 12\.4.*unexpected SHA-256'):
                provision_official_web(self.checkout)
        self.assertEqual(list(self.destination.iterdir()), [])

    def test_official_late_download_failure_never_publishes_web_trees(self):
        with self.serve_official_archives(self.official_archives(), last_status=503):
            with self.assertRaisesRegex(ValueError, r'Jellyfin 12\.4.*HTTP 503'):
                provision_official_web(self.checkout)
        self.assertEqual(list(self.destination.iterdir()), [])

    def test_official_digest_match_does_not_allow_traversal_links_or_duplicate_paths(self):
        symlink = zipfile.ZipInfo('jellyfin/jellyfin-web/linked.js')
        symlink.create_system = 3
        symlink.external_attr = (stat.S_IFLNK | 0o777) << 16
        for member, diagnostic in (
            ('jellyfin/jellyfin-web/../../outside.js', 'Invalid Jellyfin web archive path'),
            (symlink, 'Expected a regular Jellyfin web archive entry'),
            ('jellyfin/jellyfin-web/INDEX.HTML', 'Duplicate Jellyfin web archive path'),
        ):
            with self.subTest(member=member), self.serve_official_archives(self.official_archives(member)):
                with self.assertRaisesRegex(ValueError, diagnostic):
                    provision_official_web(self.checkout)
                self.assertEqual(list(self.destination.iterdir()), [])

    def test_copies_all_required_web_trees_and_keeps_harmless_existing_files(self):
        extra = self.web(self.destination, '12.4') / 'extra-native.js'
        extra.parent.mkdir(parents=True)
        extra.write_bytes(b'extra')
        (self.source / 'rig-receipt.json').write_bytes(b'not a web fixture')
        (self.web(self.source, '12.2').parent / 'server.exe').write_bytes(b'not a web fixture')
        for _ in range(2):
            result = self.bootstrap()
            self.assertEqual(result.returncode, 0, result.stderr)
            for file, data in self.files.items():
                copied = self.destination / file.relative_to(self.source)
                self.assertTrue(copied.is_file(), f'Missing bootstrapped native web fixture: {copied.name}')
                self.assertEqual(copied.read_bytes(), data)
        self.assertEqual(extra.read_bytes(), b'extra')
        self.assertFalse((self.destination / 'rig-receipt.json').exists())
        self.assertFalse((self.web(self.destination, '12.2').parent / 'server.exe').exists())

    def test_preflights_later_destination_conflicts_before_copying_earlier_versions(self):
        conflict = self.web(self.destination, '12.4') / 'lazy-native.js'
        conflict.parent.mkdir(parents=True)
        conflict.write_bytes(b'existing')
        result = self.bootstrap()
        self.assertEqual(result.returncode, 2, result.stdout + result.stderr)
        self.assertIn('conflicting', result.stderr)
        self.assertEqual(conflict.read_bytes(), b'existing')
        self.assertFalse(self.web(self.destination, '12.0').exists())

    def test_rejects_ambiguous_destination_search_fixtures_before_copying(self):
        extra = self.web(self.destination, '12.3') / 'search.other.css'
        extra.parent.mkdir(parents=True)
        extra.write_bytes(b'existing')
        result = self.bootstrap()
        self.assertEqual(result.returncode, 2, result.stdout + result.stderr)
        self.assertIn('search.*.css', result.stderr)
        self.assertFalse(self.web(self.destination, '12.0').exists())

    def test_rejects_a_wrong_pin_or_missing_later_source_before_writes(self):
        for version, name, change, diagnostic in (
            ('12.2', 'pinned.js', b'wrong', 'differs from existing pin'),
            ('12.4', 'ja-json.fixture.js', None, 'ja-json.*.js'),
        ):
            with self.subTest(name=name):
                fixture = self.web(self.source, version) / name
                if change is None:
                    fixture.unlink()
                else:
                    fixture.write_bytes(change)
                result = self.bootstrap()
                self.assertEqual(result.returncode, 2, result.stdout + result.stderr)
                self.assertIn(diagnostic, result.stderr)
                self.assertFalse(self.destination.exists())
                fixture.write_bytes(self.files[fixture])

    def test_rejects_a_missing_rating_theme_before_copying(self):
        fixture = self.web(self.source, '12.2') / 'themes/purplehaze/theme.css'
        fixture.unlink()
        result = self.bootstrap()
        self.assertEqual(result.returncode, 2, result.stdout + result.stderr)
        self.assertIn('themes/purplehaze/theme.css', result.stderr)
        self.assertFalse(self.destination.exists())

    def test_rejects_overlapping_roots_and_conflicting_modes(self):
        result = self.bootstrap(self.destination)
        self.assertEqual(result.returncode, 2, result.stdout + result.stderr)
        self.assertIn('overlap', result.stderr)
        result = self.bootstrap(VELVETFIN_RIG_RUNTIME=str(self.web(self.source, '12.2').parent))
        self.assertEqual(result.returncode, 2, result.stdout + result.stderr)
        self.assertIn('only one', result.stderr)
        result = self.bootstrap(flags=('--official-web',))
        self.assertEqual(result.returncode, 2, result.stdout + result.stderr)
        self.assertIn('only one', result.stderr)
        self.assertFalse(self.destination.exists())

    def test_rejects_a_later_destination_junction_before_writes(self):
        outside = self.checkout.parent / 'outside'
        outside.mkdir()
        link = self.web(self.destination, '12.4') / 'themes'
        link.parent.mkdir(parents=True)
        try:
            if os.name == 'nt':
                result = subprocess.run(['cmd', '/c', 'mklink', '/J', str(link), str(outside)], capture_output=True, text=True)
                if result.returncode:
                    self.skipTest('Cannot create a junction: ' + result.stderr)
            else:
                link.symlink_to(outside, target_is_directory=True)
        except (OSError, NotImplementedError) as error:
            self.skipTest('Cannot create directory symlink: ' + str(error))
        result = self.bootstrap()
        self.assertEqual(result.returncode, 2, result.stdout + result.stderr)
        self.assertIn('symlink or reparse', result.stderr)
        self.assertFalse(self.web(self.destination, '12.0').exists())
        self.assertEqual(list(outside.iterdir()), [])


class CoverletBootstrapTests(unittest.TestCase):
    def test_both_wrappers_install_only_on_the_default_path(self):
        for script, command in [('bootstrap.ps1', 'python tools/bootstrap_runtime.py'),
                                ('bootstrap.sh', 'python3 tools/bootstrap_runtime.py')]:
            with self.subTest(script=script):
                source = Path(__file__).with_name(script).read_text(encoding='utf-8')
                self.assertIn(command + ' --install-coverlet', source)
                check = next(line for line in source.splitlines() if 'bootstrap-check.cjs' in line)
                self.assertNotIn('bootstrap_runtime.py', check)

    def test_default_setup_installs_tool_and_check_only_inspects_inputs(self):
        if os.name == 'nt':
            shell = shutil.which('pwsh') or shutil.which('powershell')
            script, check, start = 'bootstrap.ps1', '-Check', [shell, '-NoProfile', '-File']
        else:
            shell = shutil.which('sh')
            script, check, start = 'bootstrap.sh', '--check', [shell]
        if not shell:
            self.skipTest(f'{script} shell is unavailable')
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            tools = root / 'tools'
            tools.mkdir()
            shutil.copyfile(Path(__file__).with_name(script), tools / script)
            trace = root / 'calls.txt'
            (tools / 'bootstrap_runtime.py').write_text(
                'import sys\nfrom pathlib import Path\n'
                'with Path("calls.txt").open("a") as f: f.write("runtime " + " ".join(sys.argv[1:]) + "\\n")\n',
                encoding='utf-8')
            for name in ('npm', 'node'):
                shim = root / (name + '.cmd' if os.name == 'nt' else name)
                script_text = f'@echo off\r\necho {name} %*>>calls.txt\r\n' if os.name == 'nt' else f'#!/bin/sh\necho "{name} $*" >> calls.txt\n'
                shim.write_bytes(script_text.encode())
                shim.chmod(0o755)
            env = dict(os.environ, PATH=str(root) + os.pathsep + os.environ['PATH'])
            for flags, expected in [([check], ['node tools/bootstrap-check.cjs']), ([], [
                'npm ci', 'npm ci --prefix tools/test-deps',
                'node tools/test-deps/node_modules/playwright/cli.js install chromium firefox webkit',
                'runtime --install-coverlet', 'node tools/bootstrap-check.cjs'])]:
                trace.unlink(missing_ok=True)
                result = subprocess.run([*start, 'tools/' + script, *flags], cwd=root, env=env,
                                        capture_output=True, text=True, timeout=10)
                self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
                self.assertEqual(trace.read_text(encoding='utf-8').splitlines(), expected)

    def test_fresh_tool_is_installed_from_the_configured_pin_and_rechecked(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            tool_path = root / 'tools/test-deps/dotnet'
            tool_path.parent.mkdir(parents=True)
            (tool_path.parent / 'tools.json').write_text('{"coverlet.console":"6.0.4"}', encoding='utf-8')
            commands = []
            def dotnet(command, **options):
                commands.append(command)
                if command[:3] == ['dotnet', 'tool', 'install']:
                    tool_path.mkdir()
                    (tool_path / ('coverlet.exe' if os.name == 'nt' else 'coverlet')).touch()
                    return subprocess.CompletedProcess(command, 0)
                return subprocess.CompletedProcess(command, 0,
                    stdout='{"data":[{"packageId":"coverlet.console","version":"6.0.4"}]}')
            with patch('bootstrap_runtime.subprocess.run', side_effect=dotnet):
                self.assertEqual(provision_coverlet(root), '6.0.4')
                self.assertEqual(provision_coverlet(root), '6.0.4')
            self.assertEqual(commands[0], ['dotnet', 'tool', 'install', 'coverlet.console', '--tool-path',
                str(tool_path), '--version', '6.0.4', '--add-source', 'https://api.nuget.org/v3/index.json'])
            self.assertEqual(commands[1:], [['dotnet', 'tool', 'list', 'coverlet.console', '--tool-path',
                str(tool_path), '--format', 'json']] * 2)

    def test_update_rechecks_the_exact_pin_and_rejects_unchanged_metadata(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            tool_path = root / 'tools/test-deps/dotnet'
            tool_path.mkdir(parents=True)
            (tool_path.parent / 'tools.json').write_text('{"coverlet.console":"6.0.4"}', encoding='utf-8')
            (tool_path / ('coverlet.exe' if os.name == 'nt' else 'coverlet')).touch()
            stale = subprocess.CompletedProcess([], 0,
                stdout='{"data":[{"packageId":"coverlet.console","version":"9.0.0"}]}')
            with patch('bootstrap_runtime.subprocess.run', side_effect=[stale, subprocess.CompletedProcess([], 0), stale]) as run:
                with self.assertRaisesRegex(ValueError, 'Coverlet 6.0.4'):
                    provision_coverlet(root)
            update = run.call_args_list[1].args[0]
            self.assertEqual(update[:4], ['dotnet', 'tool', 'update', 'coverlet.console'])
            self.assertEqual(update[update.index('--version') + 1], '6.0.4')
            self.assertIn('--allow-downgrade', update)

    def test_reinstalls_a_registered_tool_with_a_missing_executable(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            tool_path = root / 'tools/test-deps/dotnet'
            tool_path.mkdir(parents=True)
            (tool_path.parent / 'tools.json').write_text('{"coverlet.console":"6.0.4"}', encoding='utf-8')
            executable = tool_path / ('coverlet.exe' if os.name == 'nt' else 'coverlet')
            metadata = subprocess.CompletedProcess([], 0,
                stdout='{"data":[{"packageId":"coverlet.console","version":"6.0.4"}]}')

            def dotnet(command, **options):
                if command[2] == 'list':
                    return metadata
                if command[2] == 'install':
                    executable.touch()
                return subprocess.CompletedProcess(command, 0)

            with patch('bootstrap_runtime.subprocess.run', side_effect=dotnet) as run:
                self.assertEqual(provision_coverlet(root), '6.0.4')

            self.assertTrue(executable.is_file())
            self.assertEqual([call.args[0][2] for call in run.call_args_list],
                             ['list', 'uninstall', 'install', 'list'])


if __name__ == '__main__':
    unittest.main()

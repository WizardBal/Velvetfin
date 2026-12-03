"""Check runtime and library selection for disposable Jellyfin runs."""
from contextlib import redirect_stderr, redirect_stdout
import io, json, sys, tempfile, unittest
from pathlib import Path
import shutil
import subprocess
import xml.etree.ElementTree as ET
import zipfile
from unittest.mock import Mock, patch
from urllib.parse import parse_qs, urlsplit

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'tools/rig'))
import rig
from rig import rig_libraries, setup_server
from make_library import generate_library
from release_evidence import DLL, identity
from start_soak import freeze_inputs


class SetupApi:
    def __init__(self):
        self.configuration = {}
        self.library_paths = {}

    def call(self, method, route, body=None):
        if method == 'POST' and route == '/System/Configuration':
            self.configuration = dict(body)
        if method == 'POST' and route.startswith('/Library/VirtualFolders?'):
            name = parse_qs(urlsplit(route).query)['name'][0]
            self.library_paths[name] = [entry['Path'] for entry in body['LibraryOptions']['PathInfos']]
        return 204, b'', {}

    def read(self, route):
        if route == '/System/Configuration':
            return dict(self.configuration)
        if route == '/System/Info/Public':
            return {'ServerName': self.configuration.get('ServerName')}
        if route == '/Library/VirtualFolders':
            return [{'Name': name, 'Locations': paths} for name, paths in self.library_paths.items()]
        return {}


class RigRuntimeSelection(unittest.TestCase):
    def test_frozen_soak_child_can_check_its_candidate(self):
        workspace = Path(__file__).resolve().parents[2]
        results = workspace / '.test-results'
        results.mkdir(exist_ok=True)
        with tempfile.TemporaryDirectory(dir=results) as folder:
            root = Path(folder)
            inputs = [*workspace.glob('tools/rig/*.py'), workspace / 'tools/flat_package.py',
                      workspace / 'tools/release_evidence.py', workspace / 'tools/unit-inputs.json',
                      workspace / 'tools/perf/budgets.json', workspace / 'plugin/tests/rig/seeded-people.json',
                      workspace / 'plugin/tools/rig/test-provider/meta.json']
            for source in inputs:
                target = root / source.relative_to(workspace)
                target.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(source, target)
            provider = root / 'plugin/tools/rig/test-provider/bin/Release/net10.0/Velvetfin.TestProvider.dll'
            provider.parent.mkdir(parents=True)
            provider.touch()
            archive = root / 'candidate.zip'
            archive.touch()
            bundle = root / 'bundle'
            freeze_inputs(root, bundle)
            probe = subprocess.run(
                [sys.executable, '-E', '-B', str(bundle / 'tools/rig/rig.py'),
                 '--program', '--soak-hours', '8', '--plugin', str(archive)],
                cwd=root, capture_output=True, text=True, timeout=15)
            self.assertEqual(probe.returncode, 2, probe.stderr)
            self.assertIn('soak requires the current sealed candidate ZIP', probe.stderr)

    def test_soak_checks_exact_candidate_before_discovering_runtime(self):
        results = Path(__file__).resolve().parents[2] / '.test-results'
        results.mkdir(exist_ok=True)
        with tempfile.TemporaryDirectory(dir=results) as folder:
            root = Path(folder)
            archive = root / 'candidate.zip'
            seal = root / 'candidate-verification.json'
            version = '1.2.0.42'
            dll = root / DLL
            project = dll.parents[3] / 'Jellyfin.Plugin.Velvetfin.csproj'
            dll.parent.mkdir(parents=True)
            dll.write_bytes(b'current Windows-tested assembly')
            project.write_text(f'<Project><PropertyGroup><Version>{version}</Version></PropertyGroup></Project>', encoding='utf-8')
            meta = {'name': 'Velvetfin', 'guid': '7ec9b8b8-51c5-4462-bad0-63ba142c905e', 'version': version, 'imagePath': 'logo.png'}

            def write_archive(assembly):
                with zipfile.ZipFile(archive, 'w') as output:
                    output.writestr('Jellyfin.Plugin.Velvetfin.dll', assembly)
                    output.writestr('meta.json', json.dumps(meta))
                    for name in ('logo.png', 'LICENSE', 'Inter-font-license.txt'):
                        output.writestr(name, b'fixture')

            command = ['rig.py', '--program', '--soak-hours', '8', '--plugin', str(archive)]
            write_archive(dll.read_bytes())
            current = identity(root, archive, include_tests=False)
            with patch('rig.ROOT', root), patch('rig.discover_runtimes', return_value=[]) as discovery:
                for label, seal_body in (
                    ('no seal', None), ('unreadable seal', '{'),
                    ('stale source', json.dumps({'passed': True, 'identity': {**current, 'sourceSha256': '0' * 64}})),
                    ('unverified seal', json.dumps({'passed': False, 'identity': current})),
                ):
                    if seal_body is not None:
                        seal.write_text(seal_body, encoding='utf-8')
                    with self.subTest(label=label), patch('sys.argv', command), redirect_stderr(io.StringIO()) as errors:
                        with self.assertRaises(SystemExit) as reason:
                            rig.main()
                        self.assertEqual(reason.exception.code, 2)
                        self.assertIn('soak requires the current sealed candidate ZIP', errors.getvalue())
                        discovery.assert_not_called()

                write_archive(b'different assembly inside the ZIP')
                seal.write_text(json.dumps({'passed': True, 'identity': identity(root, archive, include_tests=False)}), encoding='utf-8')
                with patch('sys.argv', command), redirect_stderr(io.StringIO()) as errors, self.assertRaises(SystemExit):
                    rig.main()
                self.assertIn('Release ZIP DLL differs', errors.getvalue())
                discovery.assert_not_called()

                write_archive(dll.read_bytes())
                seal.write_text(json.dumps({'passed': True, 'identity': identity(root, archive, include_tests=False)}), encoding='utf-8')
                with patch('sys.argv', command), redirect_stderr(io.StringIO()) as errors:
                    self.assertEqual(rig.main(), 2)
                discovery.assert_called_once()
                self.assertIn('no Jellyfin runtime found', errors.getvalue())

                discovery.reset_mock()
                seal.unlink()
                with patch('sys.argv', [*command, '--dry-run']), redirect_stdout(io.StringIO()) as output:
                    self.assertEqual(rig.main(), 0)
                self.assertEqual(json.loads(output.getvalue())['plugin'], str(archive.resolve()))
                discovery.assert_called_once()

    def test_missing_plugin_reports_the_install_error_and_releases_ports(self):
        results = Path(__file__).resolve().parents[2] / '.test-results'
        results.mkdir(exist_ok=True)
        with tempfile.TemporaryDirectory(dir=results) as folder:
            root = Path(folder)
            runtime = root / 'rig-runtime-12.2'
            runtime.mkdir()
            (runtime / 'jellyfin.dll').write_bytes(b'local test runtime marker')
            reservation = Mock()
            arguments = ['rig.py', '--jellyfin', str(runtime), '--plugin', str(root / 'missing-plugin')]
            with (patch('rig.ROOT', root), patch('rig.RIG_ROOT', root / 'scratch'),
                  patch('rig.reserve_ports', return_value=(8197, [reservation])),
                  patch('sys.argv', arguments), self.assertRaisesRegex(FileNotFoundError, 'plugin DLL is missing')):
                rig.main()
            reservation.close.assert_called_once_with()
            receipt, = (root / '.test-results/rig-receipts').glob('*/server-log-verification.json')
            self.assertFalse(json.loads(receipt.read_bytes())['passed'])

    def test_explicit_portable_runtime_has_its_own_discovered_version(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            runtime = root / 'portable' / 'rig-runtime-12.4' / 'jellyfin'
            runtime.mkdir(parents=True)
            (runtime / 'jellyfin.dll').write_bytes(b'local test runtime marker')
            other = root / '.test-results' / 'rig-runtime-12.2'
            other.mkdir(parents=True)
            (other / 'jellyfin.dll').write_bytes(b'other local runtime marker')
            env = dict(VELVETFIN_JELLYFIN='', JELLYFIN_RUNTIME='', JELLYFIN_HOME='', LOCALAPPDATA='')
            with patch('rig.ROOT', root), patch.dict(rig.os.environ, env):
                for options in ([], ['--list-runtimes']):
                    with self.subTest(options=options):
                        arguments = ['rig.py', '--jellyfin', str(runtime), '--dry-run', *options]
                        with redirect_stdout(io.StringIO()) as output, patch('sys.argv', arguments):
                            self.assertEqual(rig.main(), 0)
                            selection = json.loads(output.getvalue())
                        if options:
                            self.assertIn({'path': str(runtime.resolve()), 'version': '12.4',
                                           'executable': str(runtime.resolve() / 'jellyfin.dll')}, selection)
                        else:
                            self.assertEqual(selection['runtime'], str(runtime.resolve()))
                            self.assertEqual(selection['runtimeVersion'], '12.4')


class RigLibraries(unittest.TestCase):
    def manifest(self, folder, **values):
        (Path(folder) / 'manifest.json').write_text(json.dumps(values), encoding='utf-8')

    def test_a_fixture_names_its_libraries_in_order(self):
        with tempfile.TemporaryDirectory() as folder:
            self.manifest(folder, rigLibraries=[['Anime', 'tvshows'], ['Workout', 'movies']])
            self.assertEqual(rig_libraries(Path(folder)), [('Anime', 'tvshows'), ('Workout', 'movies')])

    def test_a_generated_fixture_keeps_the_standard_set(self):
        with tempfile.TemporaryDirectory() as folder:
            self.manifest(folder, tier='medium')
            self.assertEqual(rig_libraries(Path(folder))[:2], [('Movies', 'movies'), ('TV Shows', 'tvshows')])

    def test_a_folder_with_no_manifest_keeps_the_standard_set(self):
        with tempfile.TemporaryDirectory() as folder:
            self.assertIn(('Hidden Movies', 'movies'), rig_libraries(Path(folder)))

    def test_scan_completion_counts_every_supported_media_file_kind(self):
        # The native Items endpoint applies IncludeItemTypes before counting.
        media = ['Movie', 'Episode', 'Audio', 'AudioBook', 'MusicVideo', 'Video', 'Book', 'Photo']
        class ScanChecked(Exception): pass
        def require(api, method, address, body=None):
            if address == '/Users/AuthenticateByName': return {'AccessToken': 'fixture', 'User': {'Id': 'fixture'}}
            if address.startswith('/Items?'):
                kinds = parse_qs(urlsplit(address).query)['IncludeItemTypes'][0].split(',')
                return {'TotalRecordCount': sum(kind in kinds for kind in media)}
            return api.read(address)
        def checked_scan(expected, read_items, read_tasks, output, **options):
            self.assertEqual(read_items()['TotalRecordCount'], expected,
                             'a completed native scan must count books, photos, home videos and music videos too')
            self.assertTrue({'books', 'musicvideos'} <= set(planning.call_args.kwargs['required_content_types']))
            self.assertEqual(set(planning.call_args.args[1]['ByContentType']), set(planning.call_args.kwargs['required_content_types']))
            raise ScanChecked()
        policy = {'disabledSubtitleFetchers': [], 'disabledMediaSegmentProviders': [], 'disabledLyricFetchers': [], 'remoteProviderNames': []}
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            self.manifest(root, rigLibraries=[['Books', 'books'], ['Music Videos', 'musicvideos']])
            with patch('rig._require', side_effect=require), patch('offline_providers.plan', return_value=({}, [], policy)) as planning, patch('offline_providers.verify', return_value=[]), patch('scan_wait.wait_for_scan', side_effect=checked_scan):
                api = SetupApi()
                with self.assertRaises(ScanChecked): setup_server(api, root, len(media), root / 'people.json')
            self.assertEqual(api.configuration['ServerName'], 'Velvetfin Test Library')

    def test_setup_caps_advertised_native_library_work_and_checks_it_before_creating_libraries(self):
        fields = ['LibraryScanFanoutConcurrency', 'LibraryMetadataRefreshConcurrency']
        policy = {'disabledSubtitleFetchers': [], 'disabledMediaSegmentProviders': [], 'disabledLyricFetchers': [], 'remoteProviderNames': []}
        class ScanChecked(Exception): pass
        for advertised in [fields, fields[:1], []]:
            for readback in ['retained', 'ignored', 'missing', 'boolean'] if advertised else ['retained']:
                with self.subTest(advertised=advertised, readback=readback), tempfile.TemporaryDirectory(
                        dir=Path(__file__).resolve().parents[2]/'.test-results') as folder:
                    root = Path(folder)
                    self.manifest(root, rigLibraries=[['Movies', 'movies']])
                    (root/'Movies').mkdir()
                    api = SetupApi()
                    api.configuration = {key:0 for key in advertised}
                    calls = []
                    original_call = api.call
                    def call(method, route, body=None):
                        calls.append((method, route, dict(body) if isinstance(body, dict) else body))
                        return original_call(method, route, body)
                    api.call = call
                    def require(_api, method, route, body=None):
                        if route == '/Users/AuthenticateByName':
                            return {'AccessToken':'fixture', 'User':{'Id':'fixture'}}
                        if route == '/System/Configuration':
                            posted = any(method == 'POST' and route == '/System/Configuration' for method, route, _ in calls)
                            calls.append((method, route, None))
                            result = api.read(route)
                            if posted and advertised and readback != 'retained':
                                if readback == 'missing': result.pop(advertised[0], None)
                                else: result[advertised[0]] = True if readback == 'boolean' else 0
                            return result
                        return api.read(route)
                    def planned(config, *_args, **_kwargs):
                        return dict(config), [], policy
                    with patch('rig._require', side_effect=require), patch('offline_providers.plan', side_effect=planned), \
                            patch('offline_providers.verify', return_value=[]), patch('scan_wait.wait_for_scan', side_effect=ScanChecked):
                        if readback == 'retained':
                            with self.assertRaises(ScanChecked): setup_server(api, root, 1, root/'people.json')
                        else:
                            with self.assertRaisesRegex(RuntimeError, 'native library concurrency'):
                                setup_server(api, root, 1, root/'people.json')
                    posted_index = next(index for index, (method, route, _) in enumerate(calls)
                                        if method == 'POST' and route == '/System/Configuration')
                    posted = calls[posted_index][2]
                    self.assertEqual({key:posted[key] for key in advertised}, {key:1 for key in advertised})
                    self.assertTrue(all(key not in posted for key in fields if key not in advertised))
                    libraries = [index for index, (method, route, _) in enumerate(calls)
                                 if method == 'POST' and route.startswith('/Library/VirtualFolders?')]
                    if readback == 'retained':
                        self.assertEqual(len(libraries), 1)
                        if advertised:
                            self.assertTrue(any(method == 'GET' and route == '/System/Configuration'
                                                for method, route, _ in calls[posted_index+1:libraries[0]]))
                    else:
                        self.assertEqual(libraries, [])

    def test_route_fixture_keeps_the_large_catalogue_and_adds_real_media_shapes(self):
        # Stub only ffmpeg's bytes in this unit test. The native scan validates
        # actual generated audio/video formats before route qualification.
        def media(path, *args, **kwargs): Path(path).write_bytes(b'fixture media')
        def ffmpeg(command): Path(command[-1]).write_bytes(b'fixture audio')
        with tempfile.TemporaryDirectory() as folder, patch('make_library.generate_clip', side_effect=media), patch('make_library.generate_art', side_effect=media), patch('make_library._run', side_effect=ffmpeg):
            root=Path(folder)/'library';manifest=generate_library(root,'medium',route_media=True)
            self.assertEqual(len(list((root/'Movies').glob('*/*.mkv'))),1700)
            self.assertEqual(len(list((root/'TV Shows').glob('*/Season*/*.mkv'))),1200)
            libraries=dict(rig_libraries(root))
            self.assertEqual(libraries['Books'],'books');self.assertEqual(libraries['Home Videos'],'homevideos')
            self.assertEqual(libraries['Music Videos'],'musicvideos');self.assertEqual(libraries['Music'],'music')
            self.assertEqual(libraries['Mixed'],'mixed');self.assertEqual(len(set(libraries.values())),len(libraries),'route selection must not choose a duplicate empty library kind')
            files=[p for p in root.rglob('*') if p.suffix in {'.mkv','.flac','.m4b','.epub'} or p.suffix=='.jpg' and 'Photos' in p.parts]
            self.assertEqual(manifest['itemCount'],len(files));self.assertEqual(manifest['itemCount'],2909)
            self.assertEqual(len(list((root/'Music').rglob('*.flac'))),2)
            self.assertEqual(len(list((root/'Books').rglob('*.m4b'))),1)
            self.assertEqual(len(list((root/'Home Videos'/'Photos').glob('*.jpg'))),2)
            book=next((root/'Books').rglob('*.epub'))
            with zipfile.ZipFile(book) as archive:
                self.assertEqual(archive.namelist()[0],'mimetype');self.assertEqual(archive.read('mimetype'),b'application/epub+zip')
                container=ET.fromstring(archive.read('META-INF/container.xml'))
                package_path=next(node.attrib['full-path'] for node in container.iter() if node.tag.endswith('rootfile'))
                package=ET.fromstring(archive.read(package_path));items={node.attrib['id']:node.attrib['href'] for node in package.iter() if node.tag.endswith('}item')}
                for node in package.iter():
                    if node.tag.endswith('itemref'): self.assertIn(str(Path(package_path).parent/items[node.attrib['idref']]).replace('\\','/'),archive.namelist())
                self.assertIn(b'Fixture Book',archive.read('OEBPS/chapter.xhtml'))

    def test_route_media_cannot_qualify_an_empty_or_tiny_fixture(self):
        with tempfile.TemporaryDirectory() as folder:
            for tier in ['empty','small']:
                root=Path(folder)/tier
                with self.assertRaises(ValueError):generate_library(root,tier,route_media=True)
                self.assertFalse(root.exists())

    def test_fault_fixture_keeps_exclusive_paths_and_adds_one_shared_path_to_both_parents(self):
        policy = {'disabledSubtitleFetchers': [], 'disabledMediaSegmentProviders': [], 'disabledLyricFetchers': [], 'remoteProviderNames': []}
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            self.manifest(root, rigLibraries=[['Movies', 'movies'], ['Hidden Movies', 'movies'], ['TV Shows', 'tvshows']])
            for name in ['Movies', 'Hidden Movies', 'TV Shows']:
                media = root / name / 'Control Movie' / 'clip.mkv'
                media.parent.mkdir(parents=True)
                media.write_bytes(name.encode())
            controls = rig.prepare_fault_shared_movie(root)
            shared_folder = controls['sharedId'].parent.parent
            self.assertEqual(controls['visibleOnlyId'].read_bytes(), b'Movies')
            self.assertEqual(controls['hiddenOnlyId'].read_bytes(), b'Hidden Movies')
            self.assertEqual(controls['sharedId'].read_bytes(), b'Movies')
            self.assertEqual(len(list(root.rglob('*.mkv'))), 4)
            def require(api, method, route, body=None):
                if route == '/Users/AuthenticateByName':
                    return {'AccessToken': 'fixture', 'User': {'Id': 'fixture'}}
                return api.read(route)
            class ScanChecked(Exception): pass
            for enabled in (False, True):
                api = SetupApi()
                kwargs = {'fault_shared_folder': shared_folder} if enabled else {}
                with patch('rig._require', side_effect=require), patch('offline_providers.plan', return_value=({}, [], policy)), patch('offline_providers.verify', return_value=[]), patch('scan_wait.wait_for_scan', side_effect=ScanChecked) as scan:
                    with self.assertRaises(ScanChecked):
                        setup_server(api, root, 4 if enabled else 3, root / 'people.json', **kwargs)
                self.assertEqual(scan.call_args.args[0], 4 if enabled else 3)
                self.assertEqual(api.configuration['ServerName'], 'Velvetfin Test Library')
                self.assertEqual(api.library_paths, {name: [str(root / name)] + ([str(shared_folder)] if enabled and name != 'TV Shows' else [])
                                                    for name in ['Movies', 'Hidden Movies', 'TV Shows']})

    def test_fault_fixture_requires_complete_same_actor_shared_and_exclusive_native_ids(self):
        paths = {'visibleOnlyId': Path('Movies/visible.mkv'), 'hiddenOnlyId': Path('Hidden Movies/hidden.mkv'), 'sharedId': Path('Shared/movie.mkv')}
        admin = rig.RigApi('http://127.0.0.1')
        admin.user_id = 'admin'
        person = {'Id': 'actor', 'Name': 'fixture', 'Password': 'fixture'}
        for defect, message in [
            ('', ''),
            ('missing-shared', 'share the same physical movie ID'),
            ('different-same-name-id', 'share the same physical movie ID'),
            ('hidden-leak', 'lost an exclusive control'),
            ('incomplete', 'inventory is incomplete'),
            ('duplicate-id', 'duplicate IDs'),
            ('inaccessible', 'cannot access every control'),
            ('wrong-actor', 'intended non-admin actor'),
            ('wrong-preference', 'preferences did not hide exactly'),
        ]:
            with self.subTest(defect=defect):
                def require(api, method, route, body=None):
                    if method == 'POST':
                        self.assertEqual(route, '/Users/AuthenticateByName')
                        self.assertEqual(api.device_id, 'velvetfin-rig-fault-membership')
                        self.assertEqual(body, {'Username': person['Name'], 'Pw': person['Password']})
                        return {'AccessToken': 'fixture', 'User': {'Id': 'other' if defect == 'wrong-actor' else 'actor', 'Policy': {'IsAdministrator': False}}}
                    parsed = urlsplit(route)
                    if parsed.path == '/Users/actor/Views':
                        return {'Items': [{'Name': name, 'Id': item, 'CollectionType': 'movies'} for name, item in [('Movies', 'visible-parent'), ('Hidden Movies', 'hidden-parent')]]}
                    if parsed.path == '/DisplayPreferences/velvetfin':
                        return {'CustomPrefs': {'libsCustom': '1', 'libsHidden': 'visible-parent' if defect == 'wrong-preference' else 'hidden-parent'}}
                    self.assertEqual(parsed.path, '/Items')
                    query = parse_qs(parsed.query)
                    self.assertEqual(query['userId'], [api.user_id])
                    self.assertEqual(query['EnableTotalRecordCount'], ['true'])
                    parent = query.get('ParentId', [None])[0]
                    if api is admin:
                        self.assertEqual(query['Fields'], ['Path'])
                        rows = [{'Id': name, 'Path': str(path)} for name, path in paths.items()]
                    else:
                        self.assertEqual(api.user_id, 'actor')
                        ids = {'visible-parent': ['visibleOnlyId', 'sharedId'], 'hidden-parent': ['hiddenOnlyId', 'sharedId'], None: list(paths)}[parent]
                        if parent == 'hidden-parent' and defect == 'missing-shared': ids.remove('sharedId')
                        if parent == 'hidden-parent' and defect == 'different-same-name-id': ids[1] = 'other-id'
                        if parent == 'visible-parent' and defect == 'hidden-leak': ids.append('hiddenOnlyId')
                        if parent == 'visible-parent' and defect == 'duplicate-id': ids.append('sharedId')
                        if parent is None and defect == 'inaccessible': ids.remove('hiddenOnlyId')
                        rows = [{'Id': item, 'Name': 'same-name'} for item in ids]
                    return {'Items': rows, 'TotalRecordCount': len(rows) + int(parent == 'hidden-parent' and defect == 'incomplete')}
                with patch('rig._require', side_effect=require):
                    if message:
                        with self.assertRaisesRegex(RuntimeError, message):
                            rig.fault_shared_membership(admin, person, paths)
                    else:
                        proof = rig.fault_shared_membership(admin, person, paths)
                        self.assertEqual(proof['sharedId'], 'sharedId')
                        self.assertEqual(proof['inventories'], {'Movies': ['sharedId', 'visibleOnlyId'], 'Hidden Movies': ['hiddenOnlyId', 'sharedId']})
                        self.assertNotIn('AccessToken', proof)


if __name__ == '__main__':
    unittest.main()

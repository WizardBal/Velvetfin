"""Controls must use complete, pinned runtime inputs in their own workspace."""
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import platform
import sys
import subprocess
import tempfile
import unittest
from unittest import mock

spec = importlib.util.spec_from_file_location('run_controls', Path(__file__).parent/'controls/run_controls.py')
controls = importlib.util.module_from_spec(spec)
spec.loader.exec_module(controls)

XUNIT_TEST = 'Velvetfin.Tests.ControlFixtureTests.RequiresNativeContent'
XUNIT_DISPLAY_NAME = 'native content is available'


def xunit_fixture_report(outcome: str) -> str:
    failure = outcome == 'Failed'
    error_info = ''
    if failure:
        error_info = (
            '<Output><ErrorInfo><Message>Assert.Contains() Failure: Sub-string not found</Message>'
            f'<StackTrace>   at {XUNIT_TEST}()</StackTrace></ErrorInfo></Output>'
        )
    return (
        '<?xml version="1.0" encoding="utf-8"?>\n'
        '<TestRun xmlns="http://microsoft.com/schemas/VisualStudio/TeamTest/2010">'
        '<Results><UnitTestResult executionId="55555555-5555-5555-5555-555555555555"'
        ' testId="56789abc-abcd-4321-ffff-987654321234"'
        f' testName="{XUNIT_DISPLAY_NAME}" outcome="{outcome}">{error_info}</UnitTestResult></Results>'
        f'<TestDefinitions><UnitTest name="{XUNIT_DISPLAY_NAME}" id="56789abc-abcd-4321-ffff-987654321234">'
        '<Execution id="55555555-5555-5555-5555-555555555555"/>'
        '<TestMethod codeBase="Velvetfin.Tests.dll" adapterTypeName="executor://xunit/VsTestRunner2/netcoreapp"'
        ' className="Velvetfin.Tests.ControlFixtureTests" name="RequiresNativeContent"/>'
        '</UnitTest></TestDefinitions>'
        f'<ResultSummary outcome="{"Failed" if failure else "Completed"}">'
        f'<Counters total="1" executed="1" passed="{int(not failure)}" failed="{int(failure)}"'
        ' error="0" timeout="0" aborted="0" inconclusive="0" passedButRunAborted="0"'
        ' notRunnable="0" notExecuted="0" disconnected="0" warning="0" completed="0" inProgress="0" pending="0"/>'
        '</ResultSummary></TestRun>\n'
    )


def write_xunit_fixture_report(command: list[str], raw: str) -> None:
    logger = command[command.index('--logger') + 1]
    prefix = 'trx;LogFileName='
    if not logger.startswith(prefix):
        raise AssertionError('The server control must request an exact TRX filename')
    directory = Path(command[command.index('--results-directory') + 1])
    directory.mkdir(parents=True, exist_ok=True)
    (directory/logger[len(prefix):]).write_text(raw, encoding='utf-8', newline='')


class RuntimeProvision(unittest.TestCase):
    def test_stale_control_inputs_fail_before_build_identity_or_fixture_copy(self):
        directory=self.root/'tools/controls/browser';directory.mkdir(parents=True)
        source=self.root/'asset.js';source.write_text('current current',encoding='utf-8')
        for identifier,before,test_path in [('stale','old',None),('ambiguous','current',None),
                                             ('missing-test','current current','tools/missing.cjs')]:
            item={'id':identifier,'file':'asset.js','before':before,'after':'mutant','suite':'unit','behaviours':[]}
            if test_path:item['test_file']=test_path
            (directory/(identifier+'.json')).write_text(json.dumps(item),encoding='utf-8')
        inventory=self.root/'plugin/tests/behaviours.yaml';inventory.parent.mkdir(parents=True)
        inventory.write_text('{"behaviours":[]}',encoding='utf-8')
        previous=self.root/'.test-results/controls-verification.json'
        previous.write_text('retained exact result',encoding='utf-8')
        message=io.StringIO()
        with (mock.patch.object(controls,'ROOT',self.root),mock.patch.object(sys,'argv',['run_controls.py']),
              mock.patch.object(sys,'stderr',message),
              mock.patch.object(controls,'identity',side_effect=AssertionError('stale control reached build identity')),
              mock.patch.object(controls,'copy_inputs',side_effect=AssertionError('stale control reached fixture copy'))):
            self.assertEqual(controls.main(),1)
        for identifier in ('stale','ambiguous','missing-test'):
            self.assertIn(identifier,message.getvalue())
        self.assertIn('tools/missing.cjs',message.getvalue())
        self.assertEqual(previous.read_text(encoding='utf-8'),'retained exact result')
        self.assertFalse((self.root/'.test-results/controls').exists())

    def test_current_xml_control_accepts_exact_lf_and_crlf_anchors(self):
        root = Path(__file__).resolve().parents[1]
        item = json.loads((root/'tools/controls/stored-data/B5.current-XML.json').read_text(encoding='utf-8'))
        for newline in ('\n', '\r\n'):
            with self.subTest(newline=repr(newline)):
                prefix = 'outside'+newline+'        '
                anchor = item['before'].replace('\n', newline)
                suffix = newline+'outside'+newline
                source = (prefix+anchor+suffix).encode()
                expected = (prefix+item['after']+suffix).encode()
                self.assertEqual(controls.apply_control_patch(source, item), expected)
                with self.assertRaisesRegex(ValueError, 'ambiguous'):
                    controls.apply_control_patch(source+source, item)

    def test_control_multiline_replacement_preserves_crlf(self):
        source = b'keep\r\nanchor\r\nretain\r\n'
        patch = {'before': 'anchor', 'after': 'first\nsecond'}
        self.assertEqual(controls.apply_control_patch(source, patch), b'keep\r\nfirst\r\nsecond\r\nretain\r\n')

    def test_manifest_loader_excludes_only_the_exact_historical_controls(self):
        directory=self.root/'tools/controls/server';directory.mkdir(parents=True)
        def put(name,identifier):
            (directory/name).write_text(json.dumps({'id':identifier,'behaviours':[],'file':'x','before':'a','after':'b','suite':'server'}),encoding='utf-8')
        put('1.1.json','1.1');put('1.7.json','1.7');put('current.json','current')
        self.assertEqual([row['id'] for row in controls.load_control_manifests(self.root)],['current'])
        put('renamed.json','1.1');put('1.7.json','new-current')
        self.assertEqual({row['id'] for row in controls.load_control_manifests(self.root)},{'1.1','new-current','current'})

    def test_logo_retirement_keeps_artwork_and_settings_controls_applicable(self):
        root = Path(__file__).resolve().parents[1]
        manifests = {row['id']: row for row in controls.load_control_manifests(root)}
        retired = {'1.2', '1.3', '1.5', '1.6', 'B5.downloaded-image'}
        self.assertFalse(retired & manifests.keys())
        for identifier in retired:
            path = root/'tools/controls/server'/f'{identifier}.json'
            self.assertEqual(json.loads(path.read_text(encoding='utf-8'))['id'], identifier)
        for identifier, behaviour, source_suffix in (
            ('1.4', 'VF-0012', 'EnglishLogosTask.cs'),
            ('1.10', 'VF-0018', 'VelvetfinController.cs'),
            ('VF-0471', 'VF-0471', 'VelvetfinController.cs'),
            ('B5.logo-state', 'VF-0401', 'LogoState.cs'),
        ):
            with self.subTest(control=identifier):
                item = manifests[identifier]
                self.assertIn(behaviour, item['behaviours'])
                self.assertTrue(item['file'].endswith(source_suffix))
                source = (root/item['file']).read_bytes()
                self.assertNotEqual(controls.apply_control_patch(source, item), source)

    def test_mutation_sandbox_runtime_contract(self):
        result=subprocess.run(['node','--test',str(Path(__file__).parent/'mutation/test_runtime_provision.cjs')],capture_output=True,text=True,encoding='utf-8')
        self.assertEqual(result.returncode,0,result.stdout+result.stderr)

    def test_unit_inventory_binds_every_used_native_theme(self):
        root = Path(__file__).resolve().parents[1]
        result = subprocess.run(['node', 'tools/unit_inputs.cjs'], cwd=root, check=True,
                                capture_output=True, text=True, encoding='utf-8')
        inputs = set(json.loads(result.stdout))
        web = '.test-results/rig-runtime-12.2/jellyfin-web'
        for theme in ('_base', 'dark', 'light', 'appletv', 'blueradiance', 'purplehaze', 'wmc'):
            name = f'{web}/themes/{theme}/theme.css'
            self.assertTrue(name in inputs, f'Missing native fixture {name}')
        name = f'{web}/node_modules.@mui.icons-material.bundle.js'
        self.assertTrue(name in inputs, f'Missing native fixture {name}')

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)/'source'
        self.target = Path(self.temp.name)/'target'
        self.target.mkdir()
        self.native = self.root/'.test-results/rig-runtime-12.2/jellyfin-web'
        self.native.mkdir(parents=True)
        self.pins = {}
        for name in ('sdk.js', 'main.js'):
            payload = ('native '+name).encode()
            (self.native/name).write_bytes(payload)
            self.pins[name] = hashlib.sha256(payload).hexdigest()
        metadata = self.root/'tools/test-deps/node_modules/playwright-core/browsers.json'
        metadata.parent.mkdir(parents=True)
        metadata.write_text(json.dumps({'browsers':[{'name':name,'revision':'1234'} for name in ('chromium','chromium-headless-shell','firefox','webkit')]}), encoding='utf-8')
        folder = self.root/'.test-results/playwright-browsers/chromium_headless_shell-1234'
        executable = ('chrome-headless-shell-win64/chrome-headless-shell.exe' if os.name == 'nt' else
                      ('chrome-headless-shell-mac-arm64/chrome-headless-shell' if platform.machine() == 'arm64' else 'chrome-headless-shell-mac-x64/chrome-headless-shell') if sys.platform == 'darwin' else
                      'chrome-headless-shell-linux64/chrome-headless-shell')
        self.executable = folder/executable
        self.executable.parent.mkdir(parents=True)
        self.executable.write_bytes(b'pinned browser executable')
        chromium = ('chrome-win64/chrome.exe' if os.name == 'nt' else
                    ('chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing' if platform.machine() == 'arm64' else 'chrome-mac-x64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing') if sys.platform == 'darwin' else
                    ('chrome-linux/chrome' if platform.machine() in ('aarch64', 'arm64') else 'chrome-linux64/chrome'))
        firefox = 'firefox/firefox.exe' if os.name == 'nt' else 'firefox/Nightly.app/Contents/MacOS/firefox' if sys.platform == 'darwin' else 'firefox/firefox'
        webkit = 'Playwright.exe' if os.name == 'nt' else 'pw_run.sh'
        self.other_browsers = []
        for name, relative in [('chromium',chromium),('firefox',firefox),('webkit',webkit)]:
            entry=self.root/('.test-results/playwright-browsers/'+name+'-1234')/relative
            entry.parent.mkdir(parents=True)
            entry.write_bytes(name.encode())
            self.other_browsers.append(entry)

    def test_control_copy_requires_and_preserves_source_archive_inputs(self):
        (self.root/'plugin').mkdir()
        package = self.root/'package.json'
        package.write_text('{"type":"module"}\n', encoding='utf-8')
        lock = self.root/'package-lock.json'
        lock.write_text('{"lockfileVersion":3}\n', encoding='utf-8')
        route_path = Path('tests/browser/fixtures/routes-12.x.json')
        route_inventory = self.root/route_path
        route_inventory.parent.mkdir(parents=True)
        route_inventory.write_bytes(b'{"routes":[]}\n')
        archive_inputs = ['Velvetfin.slnx', '.github/workflows/ci.yml',
                          '.github/workflows/browser.yml', '.github/workflows/release.yml',
                          '.github/dependabot.yml', '.github/secret_scanning.yml',
                          '.github/pull_request_template.md', '.github/ISSUE_TEMPLATE/bug_report.yml',
                          '.github/ISSUE_TEMPLATE/feature_request.yml']
        for name in archive_inputs:
            path = self.root / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes((name + '\n').encode())
        with mock.patch.object(controls, 'ROOT', self.root), mock.patch.object(controls.subprocess, 'run'), mock.patch.object(Path, 'symlink_to'):
            controls.copy_inputs(self.target)
            self.assertEqual((self.target/'package.json').read_bytes(), package.read_bytes())
            self.assertEqual((self.target/'package-lock.json').read_bytes(), lock.read_bytes())
            self.assertEqual((self.target/route_path).read_bytes(), route_inventory.read_bytes())
            for name in archive_inputs:
                with self.subTest(archive_input=name):
                    self.assertTrue((self.target/name).is_file(), name)
                    self.assertEqual((self.target/name).read_bytes(), (self.root/name).read_bytes())
            for pin in (package, lock):
                with self.subTest(pin=pin.name):
                    original = pin.read_bytes()
                    pin.unlink()
                    with self.assertRaises(FileNotFoundError):
                        controls.copy_inputs(Path(self.temp.name)/('missing-'+pin.name))
                    pin.write_bytes(original)

    def test_installer_control_uses_only_the_unchanged_reviewed_archive(self):
        root = Path(__file__).resolve().parents[1]
        relative = Path('.test-results/legacy-nested-fixture/Velvetfin-1.2.0.0.zip')
        artifact = controls.provision_installer_fixture(root, self.target)
        self.assertEqual(artifact, self.target/relative)
        self.assertEqual(artifact.read_bytes(), (root/relative).read_bytes())
        self.assertEqual(list((self.target/'.test-results/legacy-nested-fixture').rglob('*.zip')), [artifact])
        artifact.write_bytes(b'changed copy')
        with self.assertRaisesRegex(ValueError, 'conflicting installer fixture'):
            controls.provision_installer_fixture(root, self.target)
        self.assertEqual(artifact.read_bytes(), b'changed copy')

    def test_complete_unit_baseline_timeout_is_reported_as_infrastructure_failure(self):
        command = ['node', 'tools/mutation/test_js.cjs']
        output = b'partial unit test output'
        log = self.target/'fixed-unit.log'
        timeout = subprocess.TimeoutExpired(command, 30 * 60, output=output)
        with mock.patch.object(controls.subprocess, 'run', side_effect=timeout) as run:
            status, failures, error = controls.execute(self.target, 'unit', log)
        self.assertGreater(run.call_args.kwargs['timeout'], 180)
        self.assertNotEqual(status, 0)
        self.assertEqual(failures, [])
        self.assertEqual(error, 'test runner timed out')
        self.assertIn(output.decode(), log.read_text(encoding='utf-8'))

    def test_server_control_requires_an_exact_xunit_method_before_running(self):
        log = self.target/'server-control.log'
        for selector in ({}, {'xunit_test': None}, {'xunit_test': ''}, {'xunit_test': 'TestClass.*'}):
            with self.subTest(selector=selector), mock.patch.object(controls.subprocess, 'run',
                    side_effect=AssertionError('an invalid selector must not launch a test process')) as run:
                result = controls.execute(self.target, 'server', log, {'id': 'server-control', **selector})
                run.assert_not_called()
                self.assertEqual(result, (2, [], 'invalid xUnit test selector'))
                self.assertEqual(log.read_text(encoding='utf-8'), 'Invalid xUnit test selector\n')

    def test_server_xunit_control_runs_the_exact_test_and_keeps_raw_trx(self):
        log = self.target/'xunit-control.log'
        control = {'id':'xunit', 'xunit_test':XUNIT_TEST}
        raw = xunit_fixture_report('Failed')
        setup_error = raw.replace('Assert.Contains() Failure: Sub-string not found',
                                  'System.IO.FileNotFoundException : Fixture could not be loaded')

        for label, report, expected in (
            ('assertion failure', raw, [XUNIT_DISPLAY_NAME]),
            ('setup error', setup_error, []),
            ('no report after a prior failure', None, []),
        ):
            with self.subTest(label=label):
                def run(command, **options):
                    self.assertEqual(command[:2], ['dotnet', 'test'])
                    self.assertIn('tests/server/Velvetfin.Tests.csproj', command)
                    self.assertEqual(command[command.index('--filter') + 1], 'FullyQualifiedName='+XUNIT_TEST)
                    self.assertEqual(options['cwd'], self.target)
                    if report is not None:
                        write_xunit_fixture_report(command, report)
                    return subprocess.CompletedProcess(command, 1, 'Failed tests\n')

                with mock.patch.object(controls.subprocess, 'run', side_effect=run) as execute:
                    status, failures, error = controls.execute(self.target, 'server', log, control)
                self.assertEqual(execute.call_count, 1)
                self.assertEqual(status, 1)
                self.assertEqual(failures, expected)
                self.assertEqual(bool(error), not expected)
                if expected:
                    self.assertEqual(log.read_bytes(), raw.encode('utf-8'))

    def test_fixed_server_baseline_requires_the_unfiltered_xunit_report(self):
        log = self.target/'fixed-server.log'

        def run(command, **options):
            self.assertEqual(command[:2], ['dotnet', 'test'])
            self.assertNotIn('--filter', command)
            return subprocess.CompletedProcess(command, 0, 'Passed server xUnit fixture\n')

        with mock.patch.object(controls.subprocess, 'run', side_effect=run) as execute:
            result = controls.execute(self.target, 'server', log)
        execute.assert_called_once()
        self.assertEqual(result, (0, [], 'server xUnit runner produced no readable TRX'))
        self.assertEqual(log.read_text(encoding='utf-8'), 'Passed server xUnit fixture\n')

    def test_copies_exact_runtime_and_browser_inventory_without_aliasing(self):
        inputs = controls.provision_runtime(self.root, self.target, self.pins)
        sdk = self.target/'.test-results/rig-runtime-12.2/jellyfin-web/sdk.js'
        browser = self.target/self.executable.relative_to(self.root)
        self.assertIn(sdk, inputs)
        self.assertIn(browser, inputs)
        self.assertEqual(sdk.read_bytes(), (self.native/'sdk.js').read_bytes())
        self.assertEqual(browser.read_bytes(), self.executable.read_bytes())
        for source in self.other_browsers:
            target=self.target/source.relative_to(self.root)
            self.assertIn(target, inputs)
            self.assertEqual(target.read_bytes(),source.read_bytes())
        self.executable.write_bytes(b'changed source')
        self.assertEqual(browser.read_bytes(), b'pinned browser executable')

    def test_only_chromium_shell_debug_output_is_excluded_from_fixture_hashes(self):
        relative = Path('.test-results/playwright-browsers/chromium_headless_shell-1234/chrome-headless-shell-win64')
        source_log = self.root/relative/'debug.log'
        source_log.parent.mkdir(parents=True, exist_ok=True)
        source_log.write_bytes(b'historical output')
        output_in_another_folder = self.other_browsers[0].with_name('debug.log')
        output_in_another_folder.write_bytes(b'bound input outside Chromium shell')
        selected = controls.provision_runtime(self.root, self.target, self.pins)
        target_log = self.target/relative/'debug.log'
        self.assertFalse(target_log.exists())
        browser_root = self.target/'.test-results/playwright-browsers'
        expected = set(path for path in selected if path.is_relative_to(browser_root))
        self.assertIn(self.target/output_in_another_folder.relative_to(self.root), expected)
        target_log.write_bytes(b'new native diagnostic output')
        self.assertEqual(set(controls.browser_runtime_files(browser_root)), expected)
        extra = target_log.with_name('unfamiliar.log')
        extra.write_bytes(b'unknown input change')
        self.assertEqual(set(controls.browser_runtime_files(browser_root)), expected | {extra})

    def test_native_css_pin_is_copied_and_changed_css_is_rejected(self):
        name = 'main.jellyfin.d0fe7ebed50c35511f89.css'
        digest = 'eb16dc57ba5e34ffb42746e245bea2db6ec2c06df722ee7ab1aab084d7fb262d'
        self.assertEqual(controls.NATIVE_FILES[name], digest)
        source = Path(__file__).resolve().parents[1]/'.test-results/rig-runtime-12.2/jellyfin-web'/name
        data = source.read_bytes()
        self.assertEqual(hashlib.sha256(data).hexdigest(), digest)
        (self.native/name).write_bytes(data)
        pins = {**self.pins, name: digest}
        inputs = controls.provision_runtime(self.root, self.target, pins)
        copied = self.target/'.test-results/rig-runtime-12.2/jellyfin-web'/name
        self.assertIn(copied, inputs)
        self.assertEqual(hashlib.sha256(copied.read_bytes()).hexdigest(), digest)
        (self.native/name).write_bytes(data+b'changed')
        target = Path(self.temp.name)/'bad-css'; target.mkdir()
        with self.assertRaisesRegex(ValueError, 'missing or unpinned native'):
            controls.provision_runtime(self.root, target, pins)

    def test_missing_or_changed_native_fixture_fails_closed(self):
        (self.native/'sdk.js').write_bytes(b'wrong bytes')
        with self.assertRaisesRegex(ValueError, 'missing or unpinned native'):
            controls.provision_runtime(self.root, self.target, self.pins)

    def test_missing_browser_fails_closed(self):
        self.executable.unlink()
        with self.assertRaisesRegex(ValueError, 'missing pinned chromium-headless-shell'):
            controls.provision_runtime(self.root, self.target, self.pins)

    def test_missing_firefox_or_webkit_fails_closed(self):
        for entry in self.other_browsers:
            with self.subTest(browser=entry):
                saved=entry.read_bytes()
                entry.unlink()
                target=Path(self.temp.name)/('missing-'+entry.name)
                target.mkdir()
                with self.assertRaisesRegex(ValueError, 'missing pinned'):
                    controls.provision_runtime(self.root,target,self.pins)
                entry.write_bytes(saved)

    def test_unit_and_server_provision_together_and_server_uses_isolated_root(self):
        versions=('12.0','12.1','12.2','12.3');servers=[];hashes={}
        for version in versions:
            runtime='.test-results/rig-runtime-'+version+('' if version=='12.2' else '/jellyfin')
            servers.append({'minor':version,'channel':'stable','required':True,'runtime':runtime})
            for name in ('index.html','main.jellyfin.bundle.js'):
                relative=runtime+'/jellyfin-web/'+name
                source=self.root/relative;source.parent.mkdir(parents=True,exist_ok=True)
                content=(version+' '+name).encode();source.write_bytes(content)
                hashes[relative]=hashlib.sha256(content).hexdigest()
                if version=='12.2' and name=='main.jellyfin.bundle.js':self.pins[name]=hashes[relative]
        registry=self.target/'tools/rig/runtime-registry.json';registry.parent.mkdir(parents=True)
        registry.write_text(json.dumps({'schema_version':1,'servers':servers}),encoding='utf-8')
        extra = '.test-results/rig-runtime-12.3/jellyfin/jellyfin-web/search.synthetic.css'
        (self.root/extra).write_bytes(b'native search stylesheet')
        locale = '.test-results/rig-runtime-12.4-full/rig-runtime-12.4/jellyfin/jellyfin-web/ar-json.synthetic.js'
        (self.root/locale).parent.mkdir(parents=True)
        (self.root/locale).write_bytes(b'native sign-out translation')
        (self.root/'tools/unit_inputs.cjs').write_text(
            'console.log(JSON.stringify('+json.dumps([extra,locale])+'))',encoding='utf-8')
        receipt=self.root/'.test-results/server-verification.json'
        receipt.write_text(json.dumps({'passed':True,'hashes':hashes}),encoding='utf-8')
        with mock.patch.object(controls,'verify_browser_resolution'):
            inputs=controls.provision_control_fixtures(self.root,self.target,True,True,self.pins)
        for relative in hashes:
            self.assertIn(self.target/relative,inputs)
            self.assertEqual((self.target/relative).read_bytes(),(self.root/relative).read_bytes())
        for relative in (extra,locale):
            self.assertIn(self.target/relative,inputs)
            self.assertEqual((self.target/relative).read_bytes(),(self.root/relative).read_bytes())
        def run_server(command, **options):
            self.assertEqual(command[:2], ['dotnet', 'test'])
            self.assertNotIn('--filter', command)
            write_xunit_fixture_report(command, xunit_fixture_report('Passed'))
            return subprocess.CompletedProcess(command, 0, 'Passed server xUnit fixture\n')

        baseline_log = self.target/'server.log'
        with mock.patch.dict(os.environ,{'VELVETFIN_WEB_FIXTURE_ROOT':'external-host-path',
                                         'VELVETFIN_WORKSPACE_ROOT':'external-host-path'}), mock.patch.object(controls.subprocess,'run',side_effect=run_server) as run:
            status,failures,error=controls.execute(self.target,'server',baseline_log)
        self.assertEqual((status,failures,error),(0,[],''))
        run.assert_called_once()
        self.assertEqual(baseline_log.read_bytes(), xunit_fixture_report('Passed').encode('utf-8'))
        self.assertEqual(run.call_args.kwargs['env']['VELVETFIN_WEB_FIXTURE_ROOT'],str(self.target))
        self.assertEqual(run.call_args.kwargs['env']['VELVETFIN_WORKSPACE_ROOT'],str(self.target))


if __name__ == '__main__':
    unittest.main()

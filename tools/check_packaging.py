"""Exercise release rejection paths without editing the actual source or release files."""
from pathlib import Path
import ast, copy, hashlib, importlib.util, json, os, shutil, tempfile, unittest, zipfile
from unittest import mock
from release_evidence import identity, now, source_files, UNIT_FIXED_INPUTS
from test_result_receipt import ReceiptResult
from test_journey_evidence import observed as synthetic_journey_observation
from test_j01_evidence import Checks as HomeStartupEvidence, canonical_j01
from test_release_counts import seed_observation
from test_performance_ownership import mobile_scroll_samples
import test_native_dialog_evidence as dialog_fixture
from native_dialog_evidence import native_dialog_gaps
from test_server_log_evidence import write_log_proof,PROVIDER_FILES
import release_counts as counts

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / '.test-results'
OUT.mkdir(exist_ok=True)
spec = importlib.util.spec_from_file_location('release_gate', ROOT / 'tools/verify_release.py')
gate = importlib.util.module_from_spec(spec)
spec.loader.exec_module(gate)

class Packaging(unittest.TestCase):
    def setUp(self):
        # This ZIP verifier unit fixture models one small environment. Separate
        # counter tests exercise the complete mandatory production matrix.
        self.required_runs=mock.patch('release_counts.required_journey_runs',side_effect=lambda level,rig:{('12.2','firefox','desktop',journey,repetition) for journey in (['J-01'] if level==1 else ['J-01','J-02']) for repetition in ([1] if level==1 else [1,2,3])})
        self.control_ids=mock.patch('release_counts.expected_control_ids',return_value={'fixture'})
        # This archive-verifier fixture has no live server corpus. Dedicated
        # corpus adversarial tests exercise that independent complete floor.
        self.corpus_floor=mock.patch('corpus_evidence.corpus_gaps',return_value=[])
        self.conflict_floor=mock.patch('conflict_evidence.conflict_gaps',return_value=[])
        self.string_floor=mock.patch('server_string_evidence.gaps',return_value=[])
        self.discovery_floor=mock.patch('discovery_evidence.gaps',return_value=[])
        # Native interruption phase execution is outside this archive unit fixture.
        # The real coverage validator has dedicated adversarial tests.
        self.installer_floor=mock.patch('installer_coverage.coverage_errors',return_value=[])
        self.required_runs.start();self.control_ids.start();self.corpus_floor.start();self.conflict_floor.start();self.string_floor.start();self.discovery_floor.start();self.installer_floor.start()
        self.temp = tempfile.TemporaryDirectory(prefix='packaging-', dir=OUT)
        self.root = Path(self.temp.name)
        self.out = self.root / '.test-results'
        self.out.mkdir()
        self.version = '1.2.0.18'
        self.guid = '7ec9b8b8-51c5-4462-bad0-63ba142c905e'
        self.project = self.root / 'plugin/src/Jellyfin.Plugin.Velvetfin/Jellyfin.Plugin.Velvetfin.csproj'
        self.project.parent.mkdir(parents=True)
        self.project.write_text('<Project><PropertyGroup><Version>1.2.0.18</Version><AssemblyVersion>1.2.0.18</AssemblyVersion><FileVersion>1.2.0.18</FileVersion></PropertyGroup></Project>', encoding='utf-8')
        self.dll = self.project.parent / 'bin/Release/net10.0/Jellyfin.Plugin.Velvetfin.dll'
        self.dll.parent.mkdir(parents=True)
        self.dll.write_bytes(b'exercised-release-dll')
        sha = hashlib.sha256(self.dll.read_bytes()).hexdigest()
        self.input = self.root / 'input.js'
        self.input.write_text('current', encoding='utf-8')
        floor = self.root / 'tools/coverage-baseline.json'
        floor.parent.mkdir(parents=True)
        shutil.copy2(ROOT/'tools/coverage-baseline.json',floor)
        self.inventory=self.root/'plugin/tests/behaviours.yaml'
        self.inventory.parent.mkdir(parents=True)
        self.inventory.write_text(json.dumps({'behaviours':[{'id':'VF-0001','level':'unit','risk':'low'}]}),encoding='utf-8')
        measured={key:{'covered':10,'total':10,'pct':100} for key in ['lines','statements','branches','functions','methods']}
        for name in gate.REPORTS:
            coverage = {'files':{path:measured for path in ['plugin/src/Jellyfin.Plugin.Velvetfin/Assets/velvetfin.js','plugin/src/Jellyfin.Plugin.Velvetfin/Assets/customize.js','plugin/src/Jellyfin.Plugin.Velvetfin/Assets/details.js','plugin/src/Jellyfin.Plugin.Velvetfin/Assets/repairs.js','plugin/src/Jellyfin.Plugin.Velvetfin/Assets/browse.js','plugin/src/Jellyfin.Plugin.Velvetfin/Assets/services.js','plugin/src/Jellyfin.Plugin.Velvetfin/Assets/preview.js','plugin/src/Jellyfin.Plugin.Velvetfin/Assets/sidebar.js','plugin/src/Jellyfin.Plugin.Velvetfin/Assets/boot.js','plugin/src/Jellyfin.Plugin.Velvetfin/Configuration/configPage.html']}} if name=='unit-verification.json' else measured
            hashes={'input.js':hashlib.sha256(b'current').hexdigest()}
            if name=='unit-verification.json':
                hashes={}
                unit_inputs=UNIT_FIXED_INPUTS|{'tools/check_details_tab_cycle.cjs','tools/test_details_tab_cycle.cjs'}
                for relative in unit_inputs:
                    fixed=self.root/relative;fixed.parent.mkdir(parents=True,exist_ok=True)
                    if not fixed.exists():fixed.write_text('{}' if fixed.suffix=='.json' else 'fixed input fixture',encoding='utf-8')
                    if relative in {'tools/unit_inputs.cjs','tools/unit-inputs.json'}:
                        shutil.copy2(ROOT/relative,fixed)
                    hashes[relative]=hashlib.sha256(fixed.read_bytes()).hexdigest()
            self.write(name, {'passed': True, 'hashes': hashes, 'coverage':coverage, 'assemblySha256': sha, 'assemblyVersion': self.version, 'versions': {minor+'.0':True for minor in counts.required_binding_servers()}, 'packaged': True})
        self.add_platform_coverage_fixture(sha)
        self.meta = self.root / 'plugin/package/stage/Velvetfin_1.2.0.18/meta.json'
        self.meta.parent.mkdir(parents=True)
        self.meta.write_text(json.dumps({'version': self.version}), encoding='utf-8')
        self.make_zip()
        with zipfile.ZipFile(self.zip.parent/f'Velvetfin-source-{self.version}.zip','w') as archive:
            for source in source_files(self.root):archive.writestr(source.relative_to(self.root).as_posix(),source.read_bytes())
        self.change('binding-verification.json',zipSha256=hashlib.sha256(self.zip.read_bytes()).hexdigest())
        self.write('release-package-verification.json', {'version': self.version, 'zipSha256': hashlib.sha256(self.zip.read_bytes()).hexdigest(), 'dllSha256': sha})
        self.write('executed-fixture.json',{'passed':True,'budget_validation':True,'tests':[{'name':'fixture lane','passed':True,'behaviours':['VF-0001']}]})
        artifact={'path':'.test-results/executed-fixture.json','sha256':hashlib.sha256((self.out/'executed-fixture.json').read_bytes()).hexdigest()}
        journey_tests=[{'name':journey+' repetition '+str(repetition),'journey':journey,'repetition':repetition,'environment':{'server':'12.2.0','engine':'firefox','layout':'desktop'},'passed':True,'assertions':['visible','requests','state','console']} for journey in ['J-01','J-02'] for repetition in [1,2,3]]
        # Synthetic verifier fixtures only: no live runtime execution is claimed.
        # Keep real raw-record/hash/identity validation enabled so its regression
        # tests cannot pass through a mocked journey-evidence boundary.
        fixture_identity=identity(self.root,self.zip,include_tests=False)
        fixture_run=self.out/'packaging-fixture-run';(fixture_run/'journeys').mkdir(parents=True)
        summary=fixture_run/'run-summary.json';summary_data={'releaseEligible':True,'identity':fixture_identity,'runtimeVersion':'12.2.0','pluginDllSha256':fixture_identity['dllSha256'],'pluginZipSha256':fixture_identity['zipSha256']};write_log_proof(fixture_run,summary_data);summary.write_text(json.dumps(summary_data),encoding='utf-8')
        program=fixture_run/'journeys/program-receipt.json';raw_records=[]
        for test in journey_tests:
            observation=synthetic_journey_observation(test['journey'],'firefox');observation['environment']['repetition']=test['repetition']
            if test['journey']=='J-01':observation['j01'],observation['rawDiagnostics']['requests']=canonical_j01()
            raw_records.append({'name':test['name'],'status':'pass','observations':observation})
        program.write_text(json.dumps({'fixtureOnly':True,'records':raw_records}),encoding='utf-8')
        raw_inputs={path.relative_to(self.root).as_posix():hashlib.sha256(path.read_bytes()).hexdigest() for path in [summary,program,fixture_run/'stdout.log',fixture_run/'server-log-verification.json',*[fixture_run/name for name in PROVIDER_FILES]]}
        for test in journey_tests:
            test.update(recordName=test['name'],artifact=program.relative_to(self.root).as_posix(),artifactSha256=raw_inputs[program.relative_to(self.root).as_posix()],summaryArtifact={'path':summary.relative_to(self.root).as_posix(),'sha256':raw_inputs[summary.relative_to(self.root).as_posix()]})
        self.write('rig-fixture.json',{'passed':True,'tests':journey_tests,'identity':fixture_identity,'consumed_inputs':raw_inputs,'fixtureOnly':True})
        seed_tests=[]
        for seed in range(200):
            name=f'seed-{seed}.json';self.write(name,seed_observation(seed))
            seed_tests.append({'name':'seed '+str(seed),'seed':seed,'passed':True,'trace':{'path':'.test-results/'+name,'sha256':hashlib.sha256((self.out/name).read_bytes()).hexdigest()}})
        self.write('fault-fixture.json',{'passed':True,'fault_conditions':200,'tests':seed_tests})
        log=self.out/'control-fixture.log';log.write_text('FAIL fixture assertion\n1 FAILURES\n',encoding='utf-8')
        self.write('controls-fixture.json',{'passed':True,'controls_total':1,'controls_caught':1,'tests':[{'name':'fixture control','control':'fixture','passed':True,'exit_code':1,'caught_by':['fixture assertion'],'log':'.test-results/control-fixture.log','logSha256':hashlib.sha256(log.read_bytes()).hexdigest()}]})
        self.write('installer-fixture.json',{'passed':True,'tests':[{'name':'synthetic installer lane','passed':True}]})
        # Synthetic records exercise the real dialog qualifier and do not claim
        # that a Native server or browser was run for this packaging fixture.
        dialog_proof=self.make_native_dialog_fixture(fixture_identity)
        self.assertEqual(native_dialog_gaps(self.root,dialog_proof,fixture_identity),[])
        self.write('native-dialog-fixture.json',dialog_proof)
        self.write('native-dialog-tooling-fixture.json',{'passed':True,'tests':[{'name':'synthetic Native Dialog evidence tooling','passed':True}]})
        self.write('performance-fixture.json',self.make_mobile_scroll_fixture(fixture_identity))
        actual_artifacts=[artifact]+[{'path':'.test-results/'+name,'sha256':hashlib.sha256((self.out/name).read_bytes()).hexdigest()} for name in ['rig-fixture.json','fault-fixture.json','controls-fixture.json','installer-fixture.json','native-dialog-fixture.json','native-dialog-tooling-fixture.json','performance-fixture.json']]
        for level in [1, 2]:
            lanes=['unit','server','installer','packaging','hygiene','release-tooling','inventory','inventory-selftests','signing','lint','rig','offline','faults','pairwise','a11y','screenshots','performance','leaks','install-recovery','security','controls','browser-engines','boundaries-chromium','boundaries-firefox','boundaries-webkit']
            lanes+=['release-counts','native-browser']+[kind+'-'+engine for kind in ['geometry','environment','appearance'] for engine in ['chromium','firefox','webkit']]
            lanes+=['bindings','release-backend','release-cache','screenshot-tooling','server-performance-tooling','sequence-shrinking-tooling','server-performance','navigation','endpoint-faults','scripted-recovery','conflict-clock','installer-interruptions']
            lanes+=['server-log-tooling','offline-provider-tooling','provider-evidence-tooling','installer-probe-tooling','server-string-tooling','corpus-payload-tooling','library-fingerprint-tooling','server-strings']
            lanes+=['discovery','native-dialog','native-dialog-tooling']
            mapping={'rig':'.test-results/rig-fixture.json','faults':'.test-results/fault-fixture.json','controls':'.test-results/controls-fixture.json','installer-interruptions':'.test-results/installer-fixture.json','native-dialog':'.test-results/native-dialog-fixture.json','native-dialog-tooling':'.test-results/native-dialog-tooling-fixture.json','performance':'.test-results/performance-fixture.json'}
            self.write(f'release-level-{level}.json', {'schema_version':2,'generated_at_utc':now(),'identity':identity(self.root,self.zip),'level':level,'passed': True, 'verified_behaviours': 1, 'total_behaviours': 1, 'executed_behaviours':['VF-0001'],'evidence':actual_artifacts, 'environments': ['fixture'], 'fault_conditions': 200, 'controls_caught': 1,'controls_total':1,'journey_repetitions':1 if level==1 else 3,'lanes':{lane:{'passed':True,'evidence':[mapping.get(lane,artifact['path'])]} for lane in lanes}, 'gaps': [], 'manual_gaps': [], 'approval_gaps': [],'failures':[]})
    def make_mobile_scroll_fixture(self, expected):
        consumed={}
        directory=self.out/'rig-receipts/run-scroll-fixture'

        def write(path, value):
            path.parent.mkdir(parents=True,exist_ok=True)
            raw=json.dumps(value).encode('utf-8')
            path.write_bytes(raw)
            relative=path.relative_to(self.root).as_posix()
            consumed[relative]=hashlib.sha256(raw).hexdigest()
            return {'path':relative,'sha256':consumed[relative]}

        summary=write(directory/'run-summary.json',{
            'identity':expected,'pluginDllSha256':expected['dllSha256'],'pluginZipSha256':expected['zipSha256'],
            'healthy':True,'releaseEligible':True,'runtimeVersion':'12.2','tier':{'tier':'large'},
        })
        traces=directory/'journeys'
        raw=write(traces/'performance-receipt.json',{'mobileScroll':mobile_scroll_samples(traces,write)})
        return {'passed':True,'budget_validation':True,'hashes':dict(consumed),'consumed_inputs':consumed,
                'mobileScrollEvidence':{'raw':raw,'summary':summary},'tests':[{'name':'synthetic scroll','passed':True}]}

    def make_native_dialog_fixture(self, expected):
        """Build fully bound synthetic dialog records, never real run evidence."""
        consumed={};tests=[];bundle=self.out/'rig-inputs/dialog-fixture'
        def bind(path):
            path=path.resolve();relative=path.relative_to(self.root).as_posix()
            digest=hashlib.sha256(path.read_bytes()).hexdigest();consumed[relative]=digest
            return {'path':relative,'sha256':digest}
        def write(path,value):
            path.parent.mkdir(parents=True,exist_ok=True)
            path.write_text(json.dumps(value),encoding='utf-8')
            return bind(path)
        sources=[]
        for name in ['native-dialog-cli.js','native-dialog-boundaries.js','native-session.js','playwright.js','run.js','metrics.js','native-warning-allowlist.json','release_evidence.py','instrumentation_ownership.py']:
            source=bundle/('tools/perf' if name == 'instrumentation_ownership.py' else 'tools' if name == 'release_evidence.py' else '')/name
            source.parent.mkdir(parents=True,exist_ok=True)
            value=[{'message':'^Service Worker registration blocked by Playwright$','source':r'^(?:|debugger eval code|web-inspector://bootstrap\.js)$'}] if name=='native-warning-allowlist.json' else name
            source.write_text(json.dumps(value),encoding='utf-8');ref=bind(source)
            sources.append({'path':str(source),'sha256':ref['sha256']})
        unit_manifest=bundle/'tools/unit-inputs.json';unit_manifest.write_bytes((ROOT/'tools/unit-inputs.json').read_bytes());unit_ref=bind(unit_manifest)
        sources.append({'path':str(unit_manifest),'sha256':unit_ref['sha256']})
        imports={}
        for name in ['release_evidence.py','instrumentation_ownership.py']:
            path=bundle/('tools/perf' if name == 'instrumentation_ownership.py' else 'tools')/name;imports[name]=bind(path)
        identity_imports={'schema':'frozen-python-imports/v1','workspaceRoot':str(self.root),'bundle':str(bundle),'liveWorkspaceImports':[],
            'imports':{imports['release_evidence.py']['path']:imports['release_evidence.py']['sha256']},
            'executedScripts':{imports['instrumentation_ownership.py']['path']:imports['instrumentation_ownership.py']['sha256']}}
        for index,minor in enumerate(counts.required_servers(),1):
            runtime=minor+'.0';directory=self.out/'rig-receipts'/('run-dialog-fixture-'+str(index));journeys=directory/'journeys';journeys.mkdir(parents=True)
            template=dialog_fixture.NativeDialogEvidenceTests();template.setUp()
            locked={'identity':expected,'productionJsSha256':'d'*64,'sources':sources}
            raw=copy.deepcopy(template.raw);raw.update(lockedInputs=locked,identityAfter=copy.deepcopy(locked),environment={'engine':'chromium','layout':'desktop','runtimeVersion':runtime})
            raw['results'][0]['actualParsedPlugin']=[{'sha256':'d'*64}]
            summary={'runtimeVersion':runtime,'releaseEligible':True,'journeysExitCode':0,'identity':expected,'pluginZipSha256':expected['zipSha256'],'pluginDllSha256':expected['dllSha256']}
            write_log_proof(directory,summary)
            offline={**template.offline,'passed':True,'sampleCount':1,'externalConnections':[],'failure':None}
            refs={'summary':write(directory/'run-summary.json',summary),'offline':write(directory/'offline-receipt.json',offline),
                'people':write(directory/'people.json',template.people),'receipt':write(journeys/'native-dialog-receipt.json',raw),
                'identityImports':write(journeys/'native-dialog-identity-imports.json',identity_imports)}
            log=directory/'journey-run.log';log.write_text(json.dumps({'id':'VF-0325','passed':True})+'\n',encoding='utf-8');refs['log']=bind(log)
            for name in ['stdout.log','server-log-verification.json',*PROVIDER_FILES]:bind(directory/name)
            execution={'passed':True,'receiptDirectory':str(directory),'identity':expected,'consumed_inputs':dict(consumed)}
            refs['execution']=write(self.out/'rig-matrix'/('dialog-fixture-'+str(index))/'execution.json',execution)
            tests.append({'name':'synthetic Native Dialog '+minor,'passed':True,'behaviours':['VF-0325'],'native_dialog_evidence':refs})
        return {'passed':True,'fixtureOnly':True,'tests':tests,'consumed_inputs':consumed}

    def test_native_dialog_lanes_are_required_at_each_level(self):
        self.assertEqual(gate.verify(self.root),self.version)
        for level,lane in [(1,'native-dialog-tooling'),(2,'native-dialog-tooling'),(2,'native-dialog')]:
            path=self.out/f'release-level-{level}.json';original=path.read_bytes();record=json.loads(original)
            del record['lanes'][lane];path.write_text(json.dumps(record),encoding='utf-8')
            try:
                with self.subTest(level=level,lane=lane),self.assertRaisesRegex(ValueError,'required lane lacks passing execution evidence: '+lane):gate.verify(self.root)
            finally:path.write_bytes(original)
    def tearDown(self):
        self.required_runs.stop();self.control_ids.stop();self.corpus_floor.stop();self.conflict_floor.stop();self.string_floor.stop();self.discovery_floor.stop();self.installer_floor.stop()
        self.temp.cleanup()
    def test_complete_beta_requires_its_server_string_lane_reference(self):
        gate.verify(self.root)
        path=self.out/'release-level-2.json';level=json.loads(path.read_text(encoding='utf-8'));del level['lanes']['server-strings'];path.write_text(json.dumps(level),encoding='utf-8')
        with self.assertRaisesRegex(ValueError,'required lane lacks passing execution evidence: server-strings'):gate.verify(self.root)
    def test_complete_beta_rejects_a_changed_mobile_scroll_trace(self):
        gate.verify(self.root)
        trace=self.out/'rig-receipts/run-scroll-fixture/journeys/mobile-scroll-1x.json'
        trace.write_bytes(trace.read_bytes()+b'\n')
        with self.assertRaisesRegex(ValueError,'Mobile scroll evidence is changed or unbound'):
            gate.verify(self.root)
    def test_complete_beta_requires_typed_discovery_floor_and_its_lane_reference(self):
        gate.verify(self.root)
        path=self.out/'release-level-2.json';level=json.loads(path.read_text(encoding='utf-8'));del level['lanes']['discovery'];path.write_text(json.dumps(level),encoding='utf-8')
        with self.assertRaisesRegex(ValueError,'required lane lacks passing execution evidence: discovery'):gate.verify(self.root)
    def test_claimed_discovery_lane_cannot_replace_missing_raw_selection(self):
        self.discovery_floor.stop()
        with self.assertRaisesRegex(ValueError,'Full typed M4 release qualification receipt missing'):gate.verify(self.root)
    def write(self, name, value):
        if name in {'executed-fixture.json','rig-fixture.json','fault-fixture.json','controls-fixture.json','installer-fixture.json','native-dialog-fixture.json','native-dialog-tooling-fixture.json'}:
            value.setdefault('hashes',{'input.js':hashlib.sha256(b'current').hexdigest()})
        if name=='browser-verification.json':
            # Synthetic publication only; exercise the reader's real retained
            # receipt binding without claiming an actual browser execution.
            value={**value,'run':'fixture','finalization':{'protocol':'browser-gate-finalization-v1','receipt':'browser-runs/fixture/final-receipt.json'}}
        raw=json.dumps(value).encode('utf-8')
        (self.out / name).write_bytes(raw)
        if name=='browser-verification.json':
            retained=self.out/value['finalization']['receipt'];retained.parent.mkdir(parents=True,exist_ok=True);retained.write_bytes(raw)
    def change(self, name, **values):
        report = json.loads((self.out / name).read_text(encoding='utf-8'))
        report.update(values)
        self.write(name, report)
    def make_zip(self, include_license=True, dll=b'exercised-release-dll'):
        deliver=self.root/'deliver';deliver.mkdir(exist_ok=True)
        self.zip=deliver/f'Velvetfin-{self.version}.zip'
        with zipfile.ZipFile(self.zip,'w') as archive:
            folder=f'Velvetfin_{self.version}/'
            archive.writestr(folder+'Jellyfin.Plugin.Velvetfin.dll',dll)
            if include_license:
                archive.writestr(folder+'LICENSE',b'GPL')
            archive.writestr(folder+'Inter-font-license.txt',b'OFL')
    def test_installer_lane_reference_and_bound_receipt_are_required(self):
        self.assertEqual(gate.verify(self.root),self.version)
        path=self.out/'release-level-2.json';original=path.read_bytes()
        level=json.loads(original);del level['lanes']['installer-interruptions']
        path.write_text(json.dumps(level),encoding='utf-8')
        with self.assertRaisesRegex(ValueError,'installer-interruptions'):gate.verify(self.root)
        path.write_bytes(original)
        (self.out/'installer-fixture.json').write_text('{}',encoding='utf-8')
        with self.assertRaisesRegex(ValueError,'blocking gaps'):gate.verify(self.root)

    def test_current_matching_evidence_passes(self):
        self.assertEqual(gate.verify(self.root), self.version)
    def test_level_receipt_cannot_hide_changed_underlying_runner(self):
        runner=self.out/'actual-fixture-runner.cjs';runner.write_text('actual fixture runner')
        self.change('executed-fixture.json',hashes={runner.relative_to(self.root).as_posix():hashlib.sha256(runner.read_bytes()).hexdigest()})
        for level in [1,2]:
            data=json.loads((self.out/f'release-level-{level}.json').read_text())
            for artifact in data['evidence']:
                if artifact['path']=='.test-results/executed-fixture.json':artifact['sha256']=hashlib.sha256((self.out/'executed-fixture.json').read_bytes()).hexdigest()
            self.write(f'release-level-{level}.json',data)
        self.assertEqual(gate.verify(self.root),self.version)
        runner.write_text('changed runner after execution')
        with self.assertRaisesRegex(ValueError,'stale input'):gate.verify(self.root)
    def test_missing_or_failed_evidence_is_rejected(self):
        for name in gate.REPORTS:
            path = self.out / name
            original = path.read_bytes()
            path.unlink()
            with self.assertRaisesRegex(ValueError, 'Missing'):
                gate.verify(self.root)
            path.write_bytes(original)
            self.change(name, passed=False)
            with self.assertRaisesRegex(ValueError, 'Failed'):
                gate.verify(self.root)
            self.write(name,json.loads(original))
    def test_current_unit_lock_rejects_an_earlier_green_receipt(self):
        # Includes the crash window immediately after acquiring the lock and
        # before publishing the in-progress false receipt.
        self.assertTrue(json.loads((self.out/'unit-verification.json').read_text())['passed'])
        lock=self.out/'unit-gate.lock';lock.write_text('leftover lock')
        with self.assertRaisesRegex(ValueError,'Unit gate lock exists'):gate.verify(self.root)
        report=gate.release_report(self.root,write=False,archive=self.zip)
        self.assertTrue(any('Unit gate lock exists' in gap for gap in report['automated_gaps']))
        self.assertEqual(lock.read_text(),'leftover lock')

    def test_unit_reader_owns_snapshot_during_validation_and_nested_reporting(self):
        lock=self.out/'unit-gate.lock'
        validate=gate.validate_hashes
        def inspect(*args,**kwargs):
            self.assertTrue(lock.exists())
            with self.assertRaises(FileExistsError):os.open(lock,os.O_WRONLY|os.O_CREAT|os.O_EXCL)
            return validate(*args,**kwargs)
        with mock.patch.object(gate,'validate_hashes',side_effect=inspect):
            self.assertEqual(gate.verify(self.root,candidate=True),self.version)
        self.assertFalse(lock.exists())
        report=gate._release_report
        calls=[]
        def nested(*args,**kwargs):
            calls.append(True)
            self.assertTrue(lock.exists())
            return report(*args,**kwargs)
        with mock.patch.object(gate,'_release_report',side_effect=nested):
            # Complete verification reaches nested report validation; existing
            # fixture qualification gaps may still block its release decision.
            try:gate.verify(self.root)
            except ValueError as error:self.assertNotIn('Unit gate lock exists',str(error))
        self.assertTrue(calls)
        self.assertFalse(lock.exists())

    def test_live_unit_inventory_rejects_new_suite_fixture_and_e2e_modules(self):
        for relative in ['tools/check_new.cjs','tests/unit/check_new.cjs','tools/fixtures/jellyfin/new.html','plugin/tools/rig/e2e/new.cjs']:
            with self.subTest(relative=relative):
                added=self.root/relative;added.parent.mkdir(parents=True,exist_ok=True);added.write_text('new source')
                with self.assertRaisesRegex(ValueError,'unit input inventory changed'):gate.verify(self.root,candidate=True)
                self.assertIn(added,source_files(self.root,tests=True))
                added.unlink()

    def test_live_unit_rejects_dropped_fixed_dependency_hashes(self):
        receipt=self.out/'unit-verification.json';original=receipt.read_text(encoding='utf-8')
        for relative in ['tools/native_snapshot.cjs','plugin/src/Jellyfin.Plugin.Velvetfin/Configuration/SettingsSchema.cs','tools/test_details_tab_cycle.cjs','tools/unit_inputs.cjs','tools/unit-inputs.json']:
            with self.subTest(relative=relative):
                data=json.loads(original);del data['hashes'][relative]
                receipt.write_text(json.dumps(data),encoding='utf-8')
                with self.assertRaisesRegex(ValueError,'unit input inventory changed: '+relative.replace('.','\\.')):
                    gate.verify(self.root,candidate=True)
        receipt.write_text(original,encoding='utf-8')

    def test_stale_and_missing_source_hashes_are_rejected(self):
        source = self.root / 'input.js'
        source.write_text('current')
        self.change('unit-verification.json', hashes={'input.js': hashlib.sha256(b'old').hexdigest()})
        with self.assertRaisesRegex(ValueError, 'Stale'):
            gate.verify(self.root)
        source.unlink()
        with self.assertRaisesRegex(ValueError, 'Stale'):
            gate.verify(self.root)
    def record_project_in_unit_receipt(self):
        # The unit gate records the project file, so these tests re-record it to reach the check they target.
        hashes=json.loads((self.out/'unit-verification.json').read_text(encoding='utf-8'))['hashes']
        hashes[self.project.relative_to(self.root).as_posix()]=hashlib.sha256(self.project.read_bytes()).hexdigest()
        self.change('unit-verification.json',hashes=hashes)
    def test_csproj_version_fields_must_agree(self):
        text = self.project.read_text(encoding='utf-8')
        self.project.write_text(text.replace('<FileVersion>1.2.0.18', '<FileVersion>1.2.0.17'), encoding='utf-8')
        self.record_project_in_unit_receipt()
        with self.assertRaisesRegex(ValueError, 'Project version'):
            gate.verify(self.root)
    def test_actual_exercised_assembly_version_must_match(self):
        self.change('server-verification.json', assemblyVersion='1.2.0.17')
        with self.assertRaisesRegex(ValueError, 'assembly version'):
            gate.verify(self.root)
    def test_rebuilt_or_missing_dll_invalidates_receipt(self):
        self.dll.write_bytes(b'not-tested')
        with self.assertRaisesRegex(ValueError, 'Release DLL'):
            gate.verify(self.root)
        self.dll.unlink()
        with self.assertRaisesRegex(ValueError, 'Release DLL'):
            gate.verify(self.root)
    def test_bind_receipt_must_cover_the_same_dll_and_every_required_stable_version(self):
        sha = hashlib.sha256(self.dll.read_bytes()).hexdigest()
        self.change('binding-verification.json', assemblySha256='different')
        with self.assertRaisesRegex(ValueError, 'different assembly'):
            gate.verify(self.root)
        for missing in counts.required_binding_servers():
            versions={minor+'.0':True for minor in counts.required_binding_servers() if minor!=missing}
            self.change('binding-verification.json', assemblySha256=sha, versions=versions)
            with self.assertRaisesRegex(ValueError, 'Every required stable'):
                gate.verify(self.root)
    def test_missing_jellyfin_12_4_binding_is_rejected(self):
        path = self.out / 'binding-verification.json'
        versions = dict(json.loads(path.read_text(encoding='utf-8'))['versions'])
        versions.pop('12.4.0', None)
        self.change('binding-verification.json', versions=versions)
        with self.assertRaisesRegex(ValueError, 'Every required stable'):
            gate.verify(self.root)
    def test_manifest_version_disagreement_is_rejected(self):
        self.meta.write_text(json.dumps({'version': '1.2.0.17'}), encoding='utf-8')
        with self.assertRaisesRegex(ValueError, 'meta.json version'):
            gate.verify(self.root)
    def test_empty_named_execution_list_cannot_be_passed_by_a_true_flag(self):
        self.write('executed-fixture.json',{'passed':True,'tests':[]})
        digest=hashlib.sha256((self.out/'executed-fixture.json').read_bytes()).hexdigest()
        for level in [1,2]:
            receipt=json.loads((self.out/f'release-level-{level}.json').read_text())
            for artifact in receipt['evidence']:
                if artifact['path']=='.test-results/executed-fixture.json':artifact['sha256']=digest
            self.write(f'release-level-{level}.json',receipt)
        with self.assertRaisesRegex(ValueError,'no named test list'):gate.verify(self.root)
    def test_packaged_false_receipt_is_rejected(self):
        # proves: VF-0006, VF-0357
        self.change('binding-verification.json', packaged=False)
        with self.assertRaisesRegex(ValueError, 'exact packaged ZIP'):
            gate.verify(self.root)
    def test_finished_zip_requires_both_licenses_and_matching_proof(self):
        self.make_zip(include_license=False)
        self.change('release-package-verification.json', zipSha256=hashlib.sha256(self.zip.read_bytes()).hexdigest())
        self.change('binding-verification.json',zipSha256=hashlib.sha256(self.zip.read_bytes()).hexdigest())
        with self.assertRaisesRegex(ValueError, 'missing required files'):
            gate.verify(self.root)
        self.make_zip()
        self.change('release-package-verification.json', zipSha256='stale')
        with self.assertRaisesRegex(ValueError, 'differs from its package'):
            gate.verify(self.root)
    def test_beta_allows_manual_gaps_but_blocks_automated_gaps_and_public_requires_level_three(self):
        level2=json.loads((self.out/'release-level-2.json').read_text())
        level2['manual_gaps']=['NAS smoke test pending']
        self.write('release-level-2.json',level2)
        self.assertEqual(gate.verify(self.root),self.version)
        level2['gaps']=['browser lane missing']
        self.write('release-level-2.json',level2)
        with self.assertRaisesRegex(ValueError,'browser lane missing'):
            gate.verify(self.root)
        level2['gaps']=[]
        self.write('release-level-2.json',level2)
        with self.assertRaisesRegex(ValueError,'Level 3 receipt missing'):
            gate.verify(self.root, public=True)
    def test_empty_input_hashes_and_escaping_paths_are_rejected(self):
        for hashes in [{},{'../outside':'0'*64}]:
            self.change('unit-verification.json',hashes=hashes)
            with self.assertRaisesRegex(ValueError,'Stale'): gate.verify(self.root)
    def test_level_identity_and_concrete_execution_are_required(self):
        original=(self.out/'release-level-2.json').read_bytes()
        for update in [{'identity':{}},{'evidence':[]},{'executed_behaviours':[]},{'lanes':{}},{'controls_total':0},{'fault_conditions':199},{'journey_repetitions':2}]:
            (self.out/'release-level-2.json').write_bytes(original)
            self.change('release-level-2.json',**update)
            with self.assertRaisesRegex(ValueError,'blocking gaps'): gate.verify(self.root)
    def test_level_result_from_prior_source_is_rejected(self):
        self.project.write_text(self.project.read_text()+'<!-- changed -->',encoding='utf-8')
        self.record_project_in_unit_receipt()
        with self.assertRaisesRegex(ValueError,'sourceSha256'): gate.verify(self.root)
    def test_release_accepts_existing_coverage_gaps_but_rejects_growth(self):
        policy=json.loads((ROOT/'tools/coverage-baseline.json').read_text(encoding='utf-8'))
        server={metric:{'total':1000,'covered':1000-cap,'pct':(1000-cap)/10} for metric,cap in policy['server'].items()}
        ui={name:{metric:{'total':1000,'covered':1000-cap,'pct':(1000-cap)/10} for metric,cap in caps.items()} for name,caps in policy['ui'].items()}
        self.change('server-verification.json',coverage=server)
        self.change('unit-verification.json',coverage={'files':ui})
        gate.verify(self.root)
        for report,coverage,measurement in [('server-verification.json',server,server['branches']),('unit-verification.json',{'files':ui},ui[next(iter(ui))]['branches'])]:
            with self.subTest(report=report):
                measurement['covered']-=1
                measurement['pct']=100 # a forged percentage must not override the counts
                self.change(report,coverage=coverage)
                with self.assertRaisesRegex(ValueError,'uncovered >'): gate.verify(self.root)
                measurement['covered']+=1
                self.change(report,coverage=coverage)

    def add_platform_coverage_fixture(self, windows_dll):
        from server_coverage import combined_tests, platform_cases

        file = self.project.parent / 'Plugin.cs'
        file.write_bytes(b'production source fixture')
        relative = file.relative_to(self.root).as_posix()
        inputs = {'input.js': hashlib.sha256(b'current').hexdigest(), relative: hashlib.sha256(file.read_bytes()).hexdigest()}
        common = {'name': 'common Settings result', 'passed': True, 'behaviours': []}
        bindings, hashes, cases = {}, dict(inputs), {}
        for host, assembly in (('windows', windows_dll), ('linux', '1' * 64)):
            name = f'server-platform-{host}.json'
            cases[host] = [common, *({'name': test, 'passed': True, 'behaviours': []}
                                     for test in sorted(platform_cases(host)))]
            self.write(name, {'schema': 1, 'platform': host, 'assemblyVersion': self.version, 'assemblySha256': assembly,
                              'hashes': inputs, 'coverage': {relative: {}}, 'tests': cases[host]})
            digest = hashlib.sha256((self.out / name).read_bytes()).hexdigest()
            path = '.test-results/' + name
            hashes[path] = digest
            bindings[host] = {'report': path, 'sha256': digest, 'assemblySha256': assembly}
        self.change('server-verification.json', hashes=hashes, assemblyPlatform='windows', platformCoverage=bindings,
                    tests=combined_tests(cases['windows'], cases['linux']))

    def test_release_requires_both_bound_native_server_platforms(self):
        path = self.out / 'server-verification.json'
        original = path.read_bytes()
        server = json.loads(original)
        for changed, expected in (
            ({'platformCoverage': {'windows': server['platformCoverage']['windows']}}, 'Windows and Linux coverage'),
            ({'assemblyPlatform': 'linux'}, 'selected platform assembly'),
            ({'platformCoverage': server['platformCoverage'] | {
                'linux': server['platformCoverage']['linux'] | {'sha256': 'f' * 64}}}, 'bound linux coverage'),
        ):
            path.write_bytes(original)
            self.change(path.name, **changed)
            with self.assertRaisesRegex(ValueError, expected):
                gate.verify(self.root)

    def test_server_gate_enforces_count_ratchet_without_version_switch(self):
        # Execute the real combined gate's policy without rebuilding the harness.
        source=(ROOT/'tools/check_server.py').read_text(encoding='utf-8')
        tree=ast.parse(source)
        function=next(node for node in tree.body if isinstance(node,ast.FunctionDef) and node.name=='enforce_coverage_ceiling')
        scope={'sys':__import__('sys'),'coverage_gaps':gate.coverage_gaps}
        exec(compile(ast.Module(body=[function],type_ignores=[]),'<server coverage policy>','exec'),scope)
        enforce=scope['enforce_coverage_ceiling']
        caps=json.loads((ROOT/'tools/coverage-baseline.json').read_text())['server']
        for metric in caps:
            good={name:{'total':1000,'covered':1000-cap} for name,cap in caps.items()}
            with mock.patch('builtins.print'):
                enforce(good,caps)
            for bad in ({'total':0,'covered':0},{'total':True,'covered':1},{'total':10,'covered':11},{'total':1000,'covered':999-caps[metric]}):
                broken=copy.deepcopy(good);broken[metric]=bad
                with self.subTest(metric=metric,bad=bad),self.assertRaises(SystemExit):
                    enforce(broken,caps)

    def test_server_gate_rejects_incomplete_xunit_execution(self):
        source=ast.parse((ROOT/'tools/check_server.py').read_text(encoding='utf-8'))
        function=next(node for node in source.body if isinstance(node,ast.FunctionDef) and node.name=='xunit_names')
        import xml.etree.ElementTree as ET
        ns={'ET':ET}
        exec(compile(ast.Module(body=[function],type_ignores=[]),'<xUnit inventory>','exec'),ns)
        trx=self.out/'server.trx'
        prefix='<TestRun xmlns="http://microsoft.com/schemas/VisualStudio/TeamTest/2010">'
        row='<UnitTestResult testName="existing xUnit check" outcome="Passed"/>'
        def document(rows,total,executed,passed,outcome='Completed',failed=0,aborted=0):
            return (prefix+f'<Results>{rows}</Results><ResultSummary outcome="{outcome}"><Counters total="{total}"'
                    f' executed="{executed}" passed="{passed}" failed="{failed}" aborted="{aborted}"/></ResultSummary></TestRun>')
        with self.assertRaisesRegex(ValueError,'complete passing xUnit'):
            ns['xunit_names'](trx)
        trx.write_text(document(row,1,1,1),encoding='utf-8')
        self.assertEqual(ns['xunit_names'](trx),['existing xUnit check'])
        for invalid in [document('',0,0,0),document(row,2,1,1),document(row,1,0,1),
                        document(row.replace('Passed','Failed'),1,1,1),document(row+row,2,2,2),
                        document(row,1,1,1,outcome='Aborted'),document(row,1,1,1,failed=1),
                        document(row,1,1,1,aborted=1)]:
            trx.write_text(invalid,encoding='utf-8')
            with self.subTest(trx=invalid),self.assertRaisesRegex(ValueError,'complete passing xUnit'):
                ns['xunit_names'](trx)

    def test_native_journal_trx_binds_the_actual_permission_methods(self):
        import xml.etree.ElementTree as ET
        from server_coverage import require_journal_permissions

        namespace = 'http://microsoft.com/schemas/VisualStudio/TeamTest/2010'
        trx = self.out / 'journal.trx'
        owner = 'Velvetfin.Tests.SettingsJournalBoundaryTests'
        windows_owner = 'Velvetfin.Tests.SettingsJournalWindowsTests'
        boundaries = {'prepared': 'Prepared', 'truncated': 'Truncated', 'partial': 'Partial',
                      'complete': 'Complete', 'repeat-recovery': 'Repeated'}
        for platform, suffix in (('windows', 'the existing Windows DACL'), ('linux', 'existing Unix mode bits')):
            document = ET.Element('TestRun', xmlns=namespace)
            definitions = ET.SubElement(document, 'TestDefinitions')
            results = ET.SubElement(document, 'Results')
            for boundary, prefix in boundaries.items():
                result = ET.SubElement(results, 'UnitTestResult', testId=boundary, outcome='Passed',
                                       testName=f'settings {boundary} retains {suffix}')
                unit = ET.SubElement(definitions, 'UnitTest', id=boundary)
                method = ET.SubElement(unit, 'TestMethod', className=owner, name=prefix + 'RecoveryRetainsPermissions')
            ET.ElementTree(document).write(trx, encoding='utf-8')
            require_journal_permissions(trx, platform)

            method.set('name', 'PreparedRecoveryRetainsPermissions')
            ET.ElementTree(document).write(trx, encoding='utf-8')
            with self.assertRaisesRegex(ValueError, 'Unexpected journal permission test method'):
                require_journal_permissions(trx, platform)
            method.set('name', 'RepeatedRecoveryRetainsPermissions')
            result.set('outcome', 'NotExecuted')
            ET.ElementTree(document).write(trx, encoding='utf-8')
            with self.assertRaisesRegex(ValueError, 'Expected one passing journal permission result'):
                require_journal_permissions(trx, platform)
            if platform == 'linux':
                method.set('className', windows_owner)
                ET.ElementTree(document).write(trx, encoding='utf-8')
                with self.assertRaisesRegex(ValueError, 'Windows-only journal checks'):
                    require_journal_permissions(trx, platform)

    def test_server_gate_rejects_changes_after_the_build_input_snapshot(self):
        source = ast.parse((ROOT / 'tools/check_server.py').read_text(encoding='utf-8'))
        expected = {'server_input_hashes', 'require_unchanged_server_inputs'}
        functions = [node for node in source.body if isinstance(node, ast.FunctionDef) and node.name in expected]
        self.assertEqual({node.name for node in functions}, expected)
        scope = {'hashlib': hashlib}
        exec(compile(ast.Module(body=functions, type_ignores=[]), '<server input snapshot>', 'exec'), scope)
        staging = self.root / 'server-inputs'
        for name in scope['server_input_hashes'](ROOT):
            file = staging / name
            file.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(ROOT / name, file)
        before = scope['server_input_hashes'](staging)
        scope['require_unchanged_server_inputs'](staging, before)

        changed = 'plugin/src/Jellyfin.Plugin.Velvetfin/Plugin.cs'
        removed = 'plugin/harness/Harness.csproj'
        added = 'tests/server/Unexpected.cs'
        (staging / changed).write_bytes(b'changed server source')
        (staging / removed).unlink()
        (staging / added).write_bytes(b'new server test source')
        with self.assertRaisesRegex(ValueError, 'Server gate inputs changed') as error:
            scope['require_unchanged_server_inputs'](staging, before)
        for name in (changed, removed, added):
            self.assertIn(name, str(error.exception))

    def test_server_coverage_rebases_only_bound_production_source_locations(self):
        from server_coverage import normalize_coverlet, measure

        source = self.project.parent / 'Plugin.cs'
        source.write_bytes(b'plugin source')
        name = source.relative_to(self.root).as_posix()
        paths = {name: hashlib.sha256(source.read_bytes()).hexdigest()}
        methods = {
            'first': {'Lines': {'10': 1, '11': 0}, 'Branches': [
                {'Line': 10, 'Offset': 1, 'EndOffset': 2, 'Path': 0, 'Ordinal': 0, 'Hits': 1},
                {'Line': 10, 'Offset': 1, 'EndOffset': 3, 'Path': 1, 'Ordinal': 1, 'Hits': 0},
            ]},
            'second': {'Lines': {'10': 0, '12': 0}, 'Branches': []},
        }
        production = {str(source): {'Plugin': methods}}
        raw = {'Jellyfin.Plugin.Velvetfin.dll': production}
        normalized = normalize_coverlet(raw, self.root, paths)
        self.assertEqual(normalized, {name: {'Plugin': methods}})
        self.assertEqual(measure(normalized), {
            'lines': {'total': 3, 'covered': 1}, 'branches': {'total': 2, 'covered': 1},
            'methods': {'total': 2, 'covered': 1},
        })

        foreign = self.root / 'tests/server/Unexpected.cs'
        for report, inputs in (({'Unexpected.dll': production}, paths), (raw, {}),
                               ({'Jellyfin.Plugin.Velvetfin.dll': {str(foreign): production[str(source)]}},
                                {foreign.relative_to(self.root).as_posix(): '0' * 64})):
            with self.assertRaisesRegex(ValueError, 'Coverlet'):
                normalize_coverlet(report, self.root, inputs)

    def test_server_coverage_combines_matching_locations_from_both_platforms(self):
        import xml.etree.ElementTree as ET
        from server_coverage import combine_coverlet, cobertura, measure

        file = 'plugin/src/Jellyfin.Plugin.Velvetfin/Plugin.cs'
        windows = {file: {'Plugin': {'read': {'Lines': {'10': 1, '11': 0, '12': 0}, 'Branches': [
            {'Line': 10, 'Offset': 1, 'EndOffset': 2, 'Path': 0, 'Ordinal': 0, 'Hits': 1},
            {'Line': 10, 'Offset': 1, 'EndOffset': 3, 'Path': 1, 'Ordinal': 1, 'Hits': 0},
            {'Line': 12, 'Offset': 8, 'EndOffset': 9, 'Path': 0, 'Ordinal': 2, 'Hits': 0},
        ]}}}}
        linux = copy.deepcopy(windows)
        row = linux[file]['Plugin']['read']
        row['Lines'] = {'10': 0, '11': 1, '12': 0}
        row['Branches'][0]['Hits'] = 0
        row['Branches'][1]['Hits'] = 1
        row['Branches'].reverse()
        combined = combine_coverlet(windows, linux)
        summary = measure(combined)
        self.assertEqual(summary, {
            'lines': {'total': 3, 'covered': 2}, 'branches': {'total': 3, 'covered': 2},
            'methods': {'total': 1, 'covered': 1},
        })
        self.assertEqual(windows[file]['Plugin']['read']['Lines']['11'], 0)
        self.assertEqual(linux[file]['Plugin']['read']['Lines']['10'], 0)
        xml = ET.fromstring(cobertura(combined, summary))
        self.assertEqual(xml.get('lines-covered'), '2')
        self.assertEqual(xml.get('branches-covered'), '2')
        self.assertEqual(xml.find('.//class').get('filename'), file)
        self.assertEqual(xml.find('.//line[@number="10"]').get('condition-coverage'), '100% (2/2)')

        shifted = copy.deepcopy(linux)
        shifted[file]['Plugin']['read']['Branches'][0]['EndOffset'] += 1
        missing = copy.deepcopy(linux)
        missing[file]['Plugin']['read']['Lines'].pop('12')
        for report in (shifted, missing):
            with self.assertRaisesRegex(ValueError, 'coverage locations differ'):
                combine_coverlet(windows, report)

    def test_server_platform_reports_require_the_same_inputs_and_native_tests(self):
        from server_coverage import combined_tests, platform_cases, require_platform_inputs

        file = 'plugin/src/Jellyfin.Plugin.Velvetfin/Plugin.cs'
        inputs = {file: 'a' * 64}
        common = {'name': 'authenticated Settings returns UTF-8 JSON', 'passed': True, 'behaviours': []}
        reports = {platform: {
            'schema': 1, 'platform': platform, 'hashes': inputs.copy(),
            'assemblyVersion': '1.2.0.42', 'assemblySha256': 'b' * 64,
            'coverage': {file: {}},
            'tests': [common, *({'name': name, 'passed': True, 'behaviours': []}
                                for name in sorted(platform_cases(platform)))],
        } for platform in ('windows', 'linux')}
        for host, report in reports.items():
            require_platform_inputs(report, host, inputs, '1.2.0.42')
            for changed, message in (({'platform': 'wrong'}, 'Unexpected platform'),
                                     ({'hashes': {file: 'c' * 64}}, 'Stale or incomplete'),
                                     ({'assemblyVersion': '1.2.0.40'}, 'Invalid tested server assembly'),
                                     ({'coverage': {'Other.cs': {}}}, 'Unbound production coverage')):
                with self.assertRaisesRegex(ValueError, message):
                    require_platform_inputs(report | changed, host, inputs, '1.2.0.42')
        windows, linux = (reports[host]['tests'] for host in ('windows', 'linux'))
        self.assertEqual(len(combined_tests(windows, linux)), 19)
        with self.assertRaisesRegex(ValueError, 'Missing linux native journal checks'):
            combined_tests(windows, linux[:-1])
        with self.assertRaisesRegex(ValueError, 'common server test inventories differ'):
            combined_tests(windows, [common | {'name': 'another common test'}, *linux[1:]])
        with self.assertRaisesRegex(ValueError, 'Invalid linux server test inventory'):
            combined_tests(windows, [common | {'passed': False}, *linux[1:]])

    def test_server_gate_binds_official_web_hashes_to_passing_xunit_results(self):
        import re
        import xml.etree.ElementTree as ET

        source = ast.parse((ROOT/'tools/check_server.py').read_text(encoding='utf-8'))
        functions = [node for node in source.body if isinstance(node, ast.FunctionDef)
                     and node.name in {'web_fixture_records', 'official_web_files'}]
        scope = {'ET': ET, 'hashlib': hashlib, 're': re}
        exec(compile(ast.Module(body=functions, type_ignores=[]), '<official web fixture results>', 'exec'), scope)
        parse = scope['web_fixture_records']

        directories = {
            '12.0': '.test-results/rig-runtime-12.0/jellyfin/jellyfin-web',
            '12.1': '.test-results/rig-runtime-12.1/jellyfin/jellyfin-web',
            '12.2': '.test-results/rig-runtime-12.2/jellyfin-web',
            '12.3': '.test-results/rig-runtime-12.3/jellyfin/jellyfin-web',
            '12.4': '.test-results/rig-runtime-12.4-full/rig-runtime-12.4/jellyfin/jellyfin-web',
        }
        all_rows = {version: [] for version in directories}
        contents = {}
        digests = {}
        for version, directory in directories.items():
            for name in ('index.html', 'main.jellyfin.bundle.js'):
                relative = f'{directory}/{name}'
                contents[relative] = f'{version} {name}'.encode('utf-8')
                digests[relative] = hashlib.sha256(contents[relative]).hexdigest()
                prefix = 'WEB_124_FIXTURE' if version == '12.4' else 'WEB_FIXTURE'
                all_rows[version].append(f'{prefix} {relative}\t{digests[relative]}')
                if version != '12.4':
                    path = self.root / relative
                    path.parent.mkdir(parents=True, exist_ok=True)
                    path.write_bytes(contents[relative])

        covered = self.out / 'covered.trx'
        plain = self.out / 'plain.trx'

        def write_trx(path, rows, *, wrong_owner=False, failed=False, stray_output=False):
            run = ET.Element('TestRun', xmlns='http://microsoft.com/schemas/VisualStudio/TeamTest/2010')
            results = ET.SubElement(run, 'Results')
            definitions = ET.SubElement(run, 'TestDefinitions')
            for version, lines in rows.items():
                title = f'VF-0413 actual installed official web distribution passes compatibility guard(version: "{version}")'
                outcome = 'Failed' if failed and version == '12.0' else 'Passed'
                row = ET.SubElement(results, 'UnitTestResult', testName=title, outcome=outcome, testId=version)
                ET.SubElement(ET.SubElement(row, 'Output'), 'StdOut').text = '\n'.join(lines)
                definition = ET.SubElement(definitions, 'UnitTest', id=version)
                ET.SubElement(definition, 'TestMethod',
                              className='Velvetfin.Tests.InstalledWebCompatibilityTests',
                              name='OtherMethod' if wrong_owner and version == '12.0' else 'InstalledDistributionServesBootAndIndex')
            if stray_output:
                row = ET.SubElement(results, 'UnitTestResult', testName='different passing test', outcome='Passed')
                ET.SubElement(ET.SubElement(row, 'Output'), 'StdOut').text = all_rows['12.0'][0]
            ET.ElementTree(run).write(path, encoding='utf-8')

        mandatory_rows = {version: lines for version, lines in all_rows.items() if version != '12.4'}
        mandatory_hashes = {relative: digest for relative, digest in digests.items()
                            if not relative.startswith(directories['12.4'] + '/')}
        write_trx(covered, mandatory_rows)
        write_trx(plain, dict(reversed(list(mandatory_rows.items()))))
        hashes, raw = parse(covered, plain, self.root)
        self.assertEqual(hashes, mandatory_hashes)
        self.assertCountEqual(raw, [line for lines in mandatory_rows.values() for line in lines])

        first, second = mandatory_rows['12.0']
        alternative_lines = (
            ('missing', [first], 'Missing distinct'),
            ('duplicate', [first, second, first], 'Invalid or duplicate'),
            ('wrong path', [first, mandatory_rows['12.1'][1]], 'Invalid or duplicate'),
            ('wrong prefix', [first.replace('WEB_FIXTURE', 'WEB_124_FIXTURE'), second], 'Invalid or duplicate'),
            ('bad digest', [first.rsplit('\t', 1)[0] + '\tbad', second], 'Invalid or duplicate'),
            ('reused digest', [first, second.rsplit('\t', 1)[0] + '\t' + first.rsplit('\t', 1)[1]], 'Missing distinct'),
            ('different hashes', [first.rsplit('\t', 1)[0] + '\t' + '0'*64, second], 'different web fixture bytes'),
        )
        for label, lines, error in alternative_lines:
            with self.subTest(variant=label):
                write_trx(plain, {**mandatory_rows, '12.0': lines})
                with self.assertRaisesRegex(ValueError, error):
                    parse(covered, plain, self.root)
        for options, error in (({'wrong_owner': True}, 'Invalid passing'), ({'failed': True}, 'Invalid passing'),
                               ({'stray_output': True}, 'Unexpected web fixture')):
            with self.subTest(result=options):
                write_trx(plain, mandatory_rows, **options)
                with self.assertRaisesRegex(ValueError, error):
                    parse(covered, plain, self.root)
        write_trx(plain, {version: lines for version, lines in mandatory_rows.items() if version != '12.1'})
        with self.assertRaisesRegex(ValueError, 'Missing passing web distribution'):
            parse(covered, plain, self.root)

        write_trx(plain, all_rows)
        with self.assertRaisesRegex(ValueError, 'Unexpected web fixture'):
            parse(covered, plain, self.root)
        optional_files = [self.root / relative for relative in contents if relative.startswith(directories['12.4'] + '/')]
        optional_files[0].parent.mkdir(parents=True)
        optional_files[0].write_bytes(contents[optional_files[0].relative_to(self.root).as_posix()])
        with self.assertRaisesRegex(ValueError, 'Unexpected web fixture'):
            parse(covered, plain, self.root)
        optional_files[1].write_bytes(contents[optional_files[1].relative_to(self.root).as_posix()])
        write_trx(covered, all_rows)
        hashes, raw = parse(covered, plain, self.root)
        self.assertEqual(hashes, digests)
        self.assertCountEqual(raw, [line for lines in all_rows.values() for line in lines])
        write_trx(covered, mandatory_rows)
        with self.assertRaisesRegex(ValueError, 'Missing passing web distribution'):
            parse(covered, plain, self.root)
        write_trx(covered, all_rows)

        legacy = self.out / 'jellyfin-12.4-download/extracted/jellyfin/jellyfin-web'
        legacy.mkdir(parents=True)
        legacy_hashes = {}
        legacy_lines = []
        for canonical in optional_files:
            alias = legacy / canonical.name
            data = f'legacy 12.4 {alias.name}'.encode('utf-8')
            alias.write_bytes(data)
            relative = alias.relative_to(self.root).as_posix()
            digest = hashlib.sha256(data).hexdigest()
            legacy_hashes[relative] = digest
            legacy_lines.append(f'WEB_124_FIXTURE {relative}\t{digest}')

        self.assertEqual(parse(covered, plain, self.root)[0], digests)
        legacy_rows = {**mandatory_rows, '12.4': legacy_lines}
        write_trx(plain, legacy_rows)
        with self.assertRaisesRegex(ValueError, 'Invalid or duplicate web fixture hash'):
            parse(covered, plain, self.root)

        optional_files[1].unlink()
        write_trx(covered, legacy_rows)
        hashes, raw = parse(covered, plain, self.root)
        self.assertEqual(hashes, {**mandatory_hashes, **legacy_hashes})
        self.assertCountEqual(raw, [line for lines in legacy_rows.values() for line in lines])

        mandatory_file = self.root / next(iter(mandatory_hashes))
        mandatory_file.write_bytes(b'modified after xUnit ran')
        with self.assertRaisesRegex(ValueError, 'bytes changed during the server gate'):
            parse(covered, plain, self.root)
        mandatory_file.unlink()
        with self.assertRaisesRegex(ValueError, 'missing or escaped'):
            parse(covered, plain, self.root)

    def test_coverage_rejects_missing_invalid_or_extra_caps(self):
        metrics=('lines','branches','methods')
        valid={name:0 for name in metrics}
        measured={name:{'total':10,'covered':10} for name in metrics}
        for invalid in (None,[],{}, {'lines':0},dict(valid,lines=-1),dict(valid,lines=True),dict(valid,unknown=0)):
            with self.subTest(caps=invalid):
                self.assertTrue(gate.coverage_gaps(measured,invalid,metrics,'C#'))
        for invalid in (None,[],{},dict(measured,lines=None),dict(measured,lines={'pct':100})):
            with self.subTest(counts=invalid):
                self.assertTrue(gate.coverage_gaps(invalid,valid,metrics,'C#'))

    def test_fake_coverage_percentage_cannot_hide_empty_denominator(self):
        self.change('server-verification.json',coverage={key:{'pct':100,'covered':0,'total':0} for key in ['lines','branches','methods']})
        with self.assertRaisesRegex(ValueError,'positive denominator'): gate.verify(self.root)
    def test_stale_binding_archive_identity_is_rejected(self):
        self.change('binding-verification.json',zipSha256='0'*64)
        with self.assertRaisesRegex(ValueError,'different ZIP'): gate.verify(self.root)
    def test_public_release_requires_recorded_manual_and_screenshot_signoff(self):
        level=json.loads((self.out/'release-level-2.json').read_text())
        level.update(level=3,fault_conditions=1000,manual_gaps=['NAS installation not yet observed'],approval_gaps=['Screenshot changes awaiting a person'])
        for lane in ['mutation','soak','proxy','nas-probe','manual']:
            level['lanes'][lane]={'passed':True,'evidence':['.test-results/executed-fixture.json']}
        self.write('release-level-3.json',level)
        with self.assertRaisesRegex(ValueError,'NAS installation not yet observed'):
            gate.verify(self.root,public=True)
    def test_duplicate_and_unexpected_zip_members_are_rejected(self):
        with zipfile.ZipFile(self.zip,'a') as archive: archive.writestr('unexpected.pdb',b'private')
        digest=hashlib.sha256(self.zip.read_bytes()).hexdigest()
        self.change('release-package-verification.json',zipSha256=digest)
        self.change('binding-verification.json',zipSha256=digest)
        with self.assertRaisesRegex(ValueError,'unexpected paths'): gate.verify(self.root)
    def test_source_archive_must_exist_and_match_current_production_source(self):
        # proves: VF-0003, VF-0353
        source=self.zip.parent/f'Velvetfin-source-{self.version}.zip'
        source.unlink()
        with self.assertRaisesRegex(ValueError,'Missing current source ZIP'):gate.verify(self.root)
        with zipfile.ZipFile(source,'w') as archive:
            for path in source_files(self.root):
                archive.writestr(path.relative_to(self.root).as_posix(),b'stale source' if path==self.project else path.read_bytes())
        with self.assertRaisesRegex(ValueError,'Source ZIP differs'):gate.verify(self.root)
    def test_pending_visual_approval_blocks_even_a_private_beta(self):
        level=json.loads((self.out/'release-level-2.json').read_text())
        level['approval_gaps']=['Screenshot changes awaiting explicit approval']
        self.write('release-level-2.json',level)
        with self.assertRaisesRegex(ValueError,'Screenshot changes awaiting'):gate.verify(self.root)

if __name__ == '__main__':
    files = [Path(__file__), ROOT / 'tools/verify_release.py', ROOT / 'tools/release_evidence.py', ROOT / 'tools/release_counts.py', ROOT/'tools/journey_evidence.py',ROOT/'tools/availability_evidence.py',ROOT/'tools/websocket_evidence.py',ROOT/'tools/server_log_evidence.py',ROOT/'tools/rig/server_log.py',ROOT/'tools/provider_evidence.py',ROOT/'tools/rig/offline_providers.py',ROOT/'tools/fixtures/jellyfin/library-provider-options-12.2.json',ROOT/'tools/test_server_log_evidence.py',ROOT/'tools/test_journey_evidence.py',ROOT/'plugin/tools/rig/e2e/native-warning-allowlist.json', ROOT / 'tools/backend_evidence.py', ROOT / 'tools/navigation_evidence.py', ROOT/'tools/corpus_evidence.py',ROOT/'tools/image_evidence.py',ROOT/'tools/conflict_evidence.py', ROOT / 'tools/package.py', ROOT / 'tools/flat_package.py', ROOT / 'tools/source_zip.py', ROOT / 'tools/check_hygiene.py',ROOT/'tools/test_result_receipt.py']
    files.extend([ROOT/'tools/check_server.py',ROOT/'tools/server_coverage.py',ROOT/'tools/coverage-baseline.json'])
    files.append(ROOT/'tools/server_string_evidence.py')
    files.append(ROOT/'tools/discovery_evidence.py')
    files.extend([ROOT/'tools/j01_evidence.py',ROOT/'tools/test_j01_evidence.py',ROOT/'tools/installer_coverage.py',ROOT/'tools/native_dialog_evidence.py',ROOT/'tools/test_native_dialog_evidence.py',ROOT/'tools/native_startup_context.py',ROOT/'tools/native_startup_evidence.py'])
    files.append(ROOT/'plugin/tools/rig/e2e/pairwise-case.js')
    before={p.relative_to(ROOT).as_posix():hashlib.sha256(p.read_bytes()).hexdigest() for p in files}
    suite = unittest.TestSuite(unittest.defaultTestLoader.loadTestsFromTestCase(case) for case in (Packaging, HomeStartupEvidence))
    result = unittest.TextTestRunner(verbosity=2,resultclass=ReceiptResult).run(suite)
    changed=[relative for relative,wanted in before.items() if not (ROOT/relative).is_file() or hashlib.sha256((ROOT/relative).read_bytes()).hexdigest()!=wanted]
    passed=result.wasSuccessful() and not changed
    (OUT / 'packaging-verification.json').write_text(json.dumps({'passed': passed, 'changedInputs':changed, 'tests': result.records, 'hashes':before}, indent=2) + '\n', encoding='utf-8')
    raise SystemExit(0 if passed else 1)

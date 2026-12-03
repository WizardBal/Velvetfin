"""Synthetic negative controls; these records never claim a native run."""
import copy,hashlib,json,tempfile,unittest
from contextlib import contextmanager
from pathlib import Path
from unittest.mock import patch
from native_dialog_evidence import record_gaps,native_dialog_gaps
from release_evidence import ROOT, capture_inputs, write_receipt
from test_result_receipt import ReceiptResult

class NativeDialogEvidenceTests(unittest.TestCase):
    def setUp(self):
        self.actor='a'*32
        self.people={'users':{'adult-new':{'Id':self.actor}}}
        self.offline={'processIdentities':{'42:123':{'pid':42,'creationFileTimeMicroseconds':'11644473601000000','source':'observed-descendant'}}}
        before='http://127.0.0.1/web/#/home?mq=latestMovies';back='http://127.0.0.1/web/#/home'
        obs={'schema':'native-playlist-observation/v1','actorBefore':self.actor,'actorAfterCancel':self.actor,'actorAfterBack':self.actor,'visibleBefore':True,'visibleAfterCancel':False,'waitStart':100.0,'waitEnd':2200.0,'urlBefore':before,'urlAfterCancel':before,'urlAfterBack':back}
        self.row={'id':'VF-0325','passed':True,'classification':'actual-native-browser-pass','assertions':['visible','requests','state','console'],'setup':{'bootstrap':{'verified':True,'userId':self.actor,'serverId':'server','nativeIdentity':{'uid':self.actor,'serverId':'server'}}},'setupUnexpected':[],'unexpectedConsole':[],'unhandled':[],'feedUrl':before,'afterBack':{'url':back,'feeds':0,'roots':1,'heroes':1},'realDialogWaitMs':2100.0,'playlistObservation':obs,'serverBefore':{'prefs':{}},'serverAfter':{'prefs':{}},'raw':{'requests':[{'method':'GET','url':'http://127.0.0.1/Items?userId='+self.actor}],'exceptions':[],'badResponses':[],'console':[],'sockets':[]}}
        self.row['nativeDialog']={'html':'<div id="selectPlaylistToAddTo"></div>','url':before,'afterWaitUrl':before};self.row['afterCancelUrl']=before
        self.raw={'schema_version':1,'passed':True,'diagnosticSelection':['VF-0325'],'requiredCases':['VF-0383','VF-0325'],'results':[self.row],'browserProcess':{'pid':42,'launchStartedAt':900,'launchedAt':1100},'cleanup':{'ownedBrowserClosed':True,'pid':42,'exitCode':0,'signalCode':None}}
    def test_valid_raw_observations(self):self.assertEqual(record_gaps(self.raw,self.people,self.offline),[])
    def test_missing_or_changed_evidence_fails(self):
        changes=[lambda r:r['results'][0]['playlistObservation'].pop('waitStart'),lambda r:r['results'][0]['playlistObservation'].__setitem__('waitEnd',1000),lambda r:r['results'][0]['playlistObservation'].__setitem__('visibleAfterCancel',True),lambda r:r['results'][0]['playlistObservation'].__setitem__('actorAfterBack','b'*32),lambda r:r['results'][0]['afterBack'].__setitem__('feeds',1),lambda r:r['results'][0].__setitem__('serverAfter',{'prefs':{'changed':True}}),lambda r:r['results'][0]['raw']['console'].append({'type':'error'}),lambda r:r['cleanup'].__setitem__('exitCode',None),lambda r:r.__setitem__('results',[]),lambda r:r['results'].append(copy.deepcopy(r['results'][0]))]
        for change in changes:
            value=copy.deepcopy(self.raw);change(value)
            with self.subTest(change=change):self.assertTrue(record_gaps(value,self.people,self.offline))
    def test_exact_native_warning_only(self):
        warning={'type':'warning','text':'Service Worker registration blocked by Playwright','url':''}
        self.row['raw']['console'].append(warning);self.assertEqual(record_gaps(self.raw,self.people,self.offline),[])
        warning['url']='http://untrusted/velvetfin.js';self.assertTrue(record_gaps(self.raw,self.people,self.offline))
        warning['url']='';warning['text']+=' extra';self.assertTrue(record_gaps(self.raw,self.people,self.offline))
    def test_unobserved_browser_birth_fails(self):self.assertTrue(record_gaps(self.raw,self.people,{'processIdentities':{}}))
    def test_empty_matrix_cannot_qualify(self):self.assertTrue(native_dialog_gaps(Path('.').resolve(),{'tests':[]},{}))
    @contextmanager
    def lane(self):
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp).resolve();directory=root/'.test-results/rig-receipts/run-1';journeys=directory/'journeys';journeys.mkdir(parents=True)
            bundle=root/'.test-results/rig-inputs/owned';bundle.mkdir(parents=True)
            expected={'version':'1.2.0.20','sourceSha256':'a'*64,'dllSha256':'b'*64,'zipSha256':'c'*64};consumed={};sources=[]
            def write(path,value):
                path.parent.mkdir(parents=True,exist_ok=True);path.write_text(json.dumps(value),encoding='utf-8');return bind(path)
            def bind(path):
                rel=path.relative_to(root).as_posix();digest=hashlib.sha256(path.read_bytes()).hexdigest();consumed[rel]=digest;return {'path':rel,'sha256':digest}
            for name in ['native-dialog-cli.js','native-dialog-boundaries.js','native-session.js','playwright.js','run.js','metrics.js','native-warning-allowlist.json','release_evidence.py','instrumentation_ownership.py']:
                source=(bundle/'tools/perf'/name if name=='instrumentation_ownership.py' else bundle/'tools'/name if name=='release_evidence.py' else bundle/name);source.parent.mkdir(parents=True,exist_ok=True);source.write_text(json.dumps([{'message':'^Service Worker registration blocked by Playwright$','source':r'^(?:|debugger eval code|web-inspector://bootstrap\.js)$'}]) if name=='native-warning-allowlist.json' else name,encoding='utf-8');ref=bind(source);sources.append({'path':str(source),'sha256':ref['sha256']})
            unit_manifest=bundle/'tools/unit-inputs.json';unit_manifest.write_bytes(Path(__file__).with_name('unit-inputs.json').read_bytes());unit_ref=bind(unit_manifest);sources.append({'path':str(unit_manifest),'sha256':unit_ref['sha256']})
            locked={'identity':expected,'productionJsSha256':'d'*64,'sources':sources};raw=copy.deepcopy(self.raw);raw.update(lockedInputs=locked,identityAfter=copy.deepcopy(locked),environment={'engine':'chromium','layout':'desktop','runtimeVersion':'12.2.0'});raw['results'][0]['actualParsedPlugin']=[{'sha256':'d'*64}]
            summary={'runtimeVersion':'12.2.0','releaseEligible':True,'journeysExitCode':0,'identity':expected,'pluginZipSha256':expected['zipSha256'],'pluginDllSha256':expected['dllSha256']};offline={**self.offline,'passed':True,'sampleCount':1,'externalConnections':[],'failure':None}
            refs={'summary':write(directory/'run-summary.json',summary),'offline':write(directory/'offline-receipt.json',offline),'people':write(directory/'people.json',self.people),'receipt':write(journeys/'native-dialog-receipt.json',raw)}
            log=directory/'journey-run.log';log.write_text(json.dumps({'id':'VF-0325','passed':True})+'\n',encoding='utf-8');refs['log']=bind(log)
            imports={'schema':'frozen-python-imports/v1','workspaceRoot':str(root),'bundle':str(bundle),'liveWorkspaceImports':[],'imports':{(bundle/'tools/release_evidence.py').relative_to(root).as_posix():hashlib.sha256((bundle/'tools/release_evidence.py').read_bytes()).hexdigest()},'executedScripts':{(bundle/'tools/perf/instrumentation_ownership.py').relative_to(root).as_posix():hashlib.sha256((bundle/'tools/perf/instrumentation_ownership.py').read_bytes()).hexdigest()}};refs['identityImports']=write(journeys/'native-dialog-identity-imports.json',imports)
            execution_path=root/'.test-results/rig-matrix/job/execution.json';execution={'passed':True,'receiptDirectory':str(directory),'identity':expected,'consumed_inputs':dict(consumed)};refs['execution']=write(execution_path,execution)
            proof={'consumed_inputs':consumed,'tests':[{'passed':True,'behaviours':['VF-0325'],'native_dialog_evidence':refs}]}
            with patch('native_dialog_evidence.required_servers',return_value=('12.2',)),patch('native_dialog_evidence.fixture_report_errors',return_value=[]),patch('server_log_evidence.bound_errors',return_value=[]):
                yield root,bundle,proof,expected,refs,raw,execution,consumed,write,imports

    def test_retained_hash_identity_and_required_case_are_rechecked(self):
        with self.lane() as (root,bundle,proof,expected,refs,raw,execution,consumed,write,imports):
            self.assertEqual(native_dialog_gaps(root,proof,expected),[])
            unit_manifest=bundle/'tools/unit-inputs.json';unit_rel=unit_manifest.relative_to(root).as_posix();execution_path=root/refs['execution']['path'];journeys=(root/refs['receipt']['path']).parent
            original_manifest=unit_manifest.read_bytes();unit_manifest.write_bytes(original_manifest+b'\n')
            self.assertTrue(any('unit manifest' in error for error in native_dialog_gaps(root,proof,expected)))
            unit_manifest.unlink();(root/'tools').mkdir();(root/'tools/unit-inputs.json').write_bytes(original_manifest)
            self.assertTrue(any('unit-inputs.json' in error for error in native_dialog_gaps(root,proof,expected)), 'retained manifest cannot fall back to live bytes')
            unit_manifest.write_bytes(original_manifest)
            for mapping in [consumed,execution['consumed_inputs']]:
                digest=mapping.pop(unit_rel);refs['execution']=write(execution_path,execution)
                self.assertTrue(any('unit manifest' in error for error in native_dialog_gaps(root,proof,expected)))
                mapping[unit_rel]=digest;refs['execution']=write(execution_path,execution)
            receipt=journeys/'native-dialog-receipt.json';receipt.write_text('{}',encoding='utf-8');self.assertTrue(native_dialog_gaps(root,proof,expected),'changed raw bytes are rejected')
            refs['receipt']=write(receipt,{**raw,'results':[]});self.assertTrue(native_dialog_gaps(root,proof,expected),'missing case is rejected even with an updated digest')
            refs['receipt']=write(receipt,raw);bad=dict(expected);bad['dllSha256']='e'*64;self.assertTrue(native_dialog_gaps(root,proof,bad),'candidate mismatch is rejected')

    def test_same_named_relocated_identity_sources_cannot_qualify(self):
        for mapping,name,target in [('imports','tools/release_evidence.py','tools/nested/release_evidence.py'),('executedScripts','tools/perf/instrumentation_ownership.py','tools/instrumentation_ownership.py')]:
            with self.subTest(source=name),self.lane() as (root,bundle,proof,expected,refs,raw,execution,consumed,write,imports):
                self.assertEqual(native_dialog_gaps(root,proof,expected),[])
                original=bundle/name;relocated=bundle/target;relocated.parent.mkdir(parents=True,exist_ok=True);relocated.write_bytes(original.read_bytes());original.unlink()
                old_rel=original.relative_to(root).as_posix();new_rel=relocated.relative_to(root).as_posix();digest=imports[mapping].pop(old_rel);imports[mapping][new_rel]=digest;consumed.pop(old_rel);consumed[new_rel]=digest
                for row in raw['lockedInputs']['sources']:
                    if Path(row['path'])==original:row['path']=str(relocated)
                if mapping=='imports':
                    # Bind a complete substitute collector/manifest pair, with
                    # no canonical manifest remaining to rescue qualification.
                    original_manifest=bundle/'tools/unit-inputs.json';nested_manifest=relocated.with_name('unit-inputs.json');nested_manifest.write_bytes(original_manifest.read_bytes());original_manifest.unlink()
                    old_manifest_rel=original_manifest.relative_to(root).as_posix();consumed[nested_manifest.relative_to(root).as_posix()]=consumed.pop(old_manifest_rel)
                    for row in raw['lockedInputs']['sources']:
                        if Path(row['path'])==original_manifest:row['path']=str(nested_manifest)
                raw['identityAfter']=copy.deepcopy(raw['lockedInputs']);refs['receipt']=write(root/refs['receipt']['path'],raw);refs['identityImports']=write(root/refs['identityImports']['path'],imports);execution['consumed_inputs']=dict(consumed);refs['execution']=write(root/refs['execution']['path'],execution)
                errors=native_dialog_gaps(root,proof,expected)
                self.assertTrue(any('identity imports incomplete or paths differ' in error for error in errors),errors)

    def test_bundle_must_be_a_direct_retained_capsule(self):
        with self.lane() as (root,bundle,proof,expected,refs,raw,execution,consumed,write,imports):
            self.assertEqual(native_dialog_gaps(root,proof,expected),[])
            for candidate in [bundle.parent,bundle/'nested']:
                imports['bundle']=str(candidate);refs['identityImports']=write(root/refs['identityImports']['path'],imports)
                with self.subTest(bundle=candidate):
                    self.assertTrue(any('frozen identity import proof missing' in error for error in native_dialog_gaps(root,proof,expected)))

if __name__ == '__main__':
    inputs = [Path(__file__), *(ROOT / 'tools' / name for name in (
        'native_dialog_evidence.py', 'release_evidence.py', 'release_counts.py',
        'corpus_evidence.py', 'server_log_evidence.py', 'test_result_receipt.py',
    ))]
    before = capture_inputs(inputs)
    suite = unittest.defaultTestLoader.loadTestsFromTestCase(NativeDialogEvidenceTests)
    result = unittest.TextTestRunner(verbosity=2, resultclass=ReceiptResult).run(suite)
    changed = before != capture_inputs(inputs)
    passed = result.wasSuccessful() and not changed
    write_receipt(ROOT / '.test-results/native-dialog-tooling-verification.json', {
        'passed': passed, 'tests': result.records, 'consumed_inputs': before,
        'changedInputs': changed, 'scope': 'Synthetic evidence validator tests',
    })
    raise SystemExit(0 if passed else 1)

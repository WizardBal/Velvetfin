"""Unit boundary tests only: no installer or native server is launched here."""
from copy import deepcopy
import hashlib,json,tempfile,unittest,zipfile
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
from controls.installer_interruptions import configure_offline_probe,retain_probe,bind_retry_probes,verify_real_archive,REAL_ARCHIVES
from rig.native_logging import prepare,verify,FULL
from release_evidence import ROOT,sha256,capture_inputs,write_receipt
from test_result_receipt import ReceiptResult
from test_server_log_evidence import write_provider_proof,PROVIDER_FILES
from installer_coverage import manifest,validate_registry,validate_trace,phase_keys_errors,inventory_ok,native_inventory_ok,candidate_archive_ok,prepare_reinstall_fixture,reinstall_pruned,coverage_errors,RUNTIMES,PHASES


class ProbeEvidence(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory(dir=ROOT/'.test-results');self.root=Path(self.temp.name)
        self.identity={'version':'1.2.0.20','sourceSha256':'a'*64,'dllSha256':hashlib.sha256(b'unit-only candidate DLL bytes').hexdigest(),'zipSha256':'c'*64}
    def tearDown(self):self.temp.cleanup()
    def probe(self,name='12.2'):
        directory=self.root/name;directory.mkdir();data=directory/'data';dll=data/'plugins/Velvetfin_1.2.0.20/Jellyfin.Plugin.Velvetfin.dll';dll.parent.mkdir(parents=True);dll.write_bytes(b'unit-only candidate DLL bytes')
        write_provider_proof(directory,{})
        (directory/'offline-receipt.json').write_text(json.dumps({'passed':True,'sampleCount':2,'externalConnections':[]}))
        (directory/'stdout.log').write_text('[2026-10-25 05:00:00.000 -06:00] [INF] [1] Main: Loaded assembly Jellyfin.Plugin.Velvetfin, Version=1.2.0.20\n')
        result={'server':name,'actualVersion':name+'.0','healthy':True,'httpStatus':200,'passed':True}
        return directory,data,result
    def finalize(self,directory,data,result):
        retain_probe(directory,data,self.identity,result,SimpleNamespace(poll=lambda:0,returncode=0))
        for key in ['summary','log','logProof']:
            path=result[key];result[key]={'path':path.relative_to(self.root).as_posix(),'sha256':sha256(path)}
        result['providerReferences']={name:{'path':(directory/name).relative_to(self.root).as_posix(),'sha256':sha256(directory/name)} for name in PROVIDER_FILES}
        return result
    def test_cannot_finalize_before_owned_native_exit(self):
        directory,data,result=self.probe()
        with self.assertRaisesRegex(RuntimeError,'before owned process exit'):retain_probe(directory,data,self.identity,result,SimpleNamespace(poll=lambda:None,returncode=None))
        self.assertFalse((directory/'server-log-verification.json').exists())
    def test_interrupted_empty_and_old_checkpoints_can_qualify_without_candidate_loaded(self):
        for index,(scenario,digest) in enumerate([('fresh',None),('legacy-nested','b'*64)]):
            directory,data,result=self.probe('phase'+str(index));dll=data/'plugins/Velvetfin_1.2.0.20/Jellyfin.Plugin.Velvetfin.dll';dll.unlink()
            (directory/'stdout.log').write_text('[2026-10-25 05:00:00.000 -06:00] [INF] [1] Main: Native server started\n')
            inventory={} if digest is None else {'plugins/Velvetfin_1.2.0.0/Jellyfin.Plugin.Velvetfin.dll':digest}
            coverage={'scenario':scenario,'boundary':[2,4,5],'runtime':'12.2','phase':'before-retry'}
            retain_probe(directory,data,self.identity,result,SimpleNamespace(poll=lambda:0,returncode=0),coverage,inventory,'b'*64)
            self.assertTrue(json.loads((directory/'run-summary.json').read_text())['releaseEligible'])
    def test_stopped_stdout_is_scanned_and_actual_installed_dll_is_read(self):
        directory,data,result=self.probe();self.finalize(directory,data,result)
        summary=json.loads((directory/'run-summary.json').read_text());self.assertTrue(summary['releaseEligible']);self.assertEqual(summary['pluginDllSha256'],self.identity['dllSha256'])
        (data/'plugins/Velvetfin_1.2.0.20/Jellyfin.Plugin.Velvetfin.dll').write_bytes(b'foreign installed bytes')
        retain_probe(directory,data,self.identity,{'passed':True,'healthy':True,'actualVersion':'12.2.0'},SimpleNamespace(poll=lambda:0,returncode=0))
        self.assertFalse(json.loads((directory/'run-summary.json').read_text())['releaseEligible'])
    def test_clean_health_flag_cannot_hide_native_warning_missing_readback_or_sampler_failure(self):
        for index,edit in enumerate([lambda d:(d/'stdout.log').write_text('[2026-10-25 05:00:00.000 -06:00] [WRN] [1] Jellyfin.Plugin.Velvetfin.Plugin: unexpected\n'),lambda d:(d/'offline-provider-verification.json').unlink(),lambda d:(d/'offline-receipt.json').write_text(json.dumps({'passed':False,'sampleCount':0,'externalConnections':[]}))]):
            directory,data,result=self.probe('case'+str(index));edit(directory);retain_probe(directory,data,self.identity,result,SimpleNamespace(poll=lambda:0,returncode=0));self.assertFalse(result['passed']);self.assertFalse(json.loads((directory/'run-summary.json').read_text())['releaseEligible'])
    def test_every_retry_runtime_binds_its_own_log_and_provider_readback(self):
        probes=[self.finalize(*self.probe(version)) for version in ['12.0','12.1','12.2','12.3']]
        record={'name':'unit-only boundary','scenario':'fresh','ordinal':2,'afterLine':4,'beforeLine':5,'passed':True,'behaviours':['VF-0395'],'checks':[{'kind':kind,'name':'unit-only '+kind,'actual':True,'expected':True,'passed':True,'behaviours':['VF-0395']} for kind in ['requests','state','server-log']]}
        tests=bind_retry_probes(record,probes,self.root,self.identity);self.assertEqual(len(tests),4);self.assertTrue(all(test['passed'] for test in tests),tests)
        (self.root/'12.1/stdout.log').write_text('changed after stop')
        tests=bind_retry_probes(record,probes,self.root,self.identity);self.assertEqual([test['passed'] for test in tests],[True,False,True,True])
    def test_api_native_descriptors_and_post_configuration_readback_are_required(self):
        options=json.loads((ROOT/'tools/fixtures/jellyfin/library-provider-options-12.2.json').read_text());calls=[]
        class Api:
            token='';user_id='';config={'MetadataOptions':[]};bad=False
            def call(inner,method,path,body=None):
                calls.append((method,path))
                if path=='/Users/AuthenticateByName':value={'AccessToken':'unit-only','User':{'Id':'unit-only'}}
                elif path=='/System/Configuration':
                    if method=='POST':inner.config=deepcopy(body);value=None
                    else:value=deepcopy(inner.config);value.update(PluginRepositories=[{'Url':'https://example.invalid'}]) if inner.bad else None
                elif 'libraryContentType=' in path:value=options['ByContentType'][path.split('libraryContentType=')[1]]
                elif path.startswith('/Libraries/AvailableOptions'):value={key:value for key,value in options.items() if key!='ByContentType'}
                elif path=='/Library/VirtualFolders':value=[]
                else:value=None
                return 200,json.dumps(value).encode() if value is not None else b'',{}
        directory=self.root/'native-readback';directory.mkdir();api=Api();configure_offline_probe(api,directory)
        self.assertEqual(sum(path=='/System/Configuration' and method=='GET' for method,path in calls),2);self.assertEqual(len([path for method,path in calls if 'libraryContentType=' in path]),6)
        self.assertTrue(json.loads((directory/'offline-provider-verification.json').read_text())['passed'])
        api.bad=True
        with self.assertRaisesRegex(RuntimeError,'readback failed'):configure_offline_probe(api,directory)


class InstallerCoverage(unittest.TestCase):
    def setUp(self):self.reviewed=manifest(ROOT, layout='nested')

    def test_reviewed_flat_and_nested_paths_cannot_substitute_for_each_other(self):
        flat = manifest(ROOT, layout='flat')
        for scenario, nested_rows in self.reviewed['scenarios'].items():
            flat_rows = flat['scenarios'][scenario]
            self.assertEqual(len(flat_rows), len(nested_rows))
            validate_trace(flat, scenario, flat_rows)
            validate_trace(self.reviewed, scenario, nested_rows)
            with self.assertRaises(ValueError):
                validate_trace(flat, scenario, nested_rows)
            with self.assertRaises(ValueError):
                validate_trace(self.reviewed, scenario, flat_rows)

    def test_real_velvetfin_baseline_has_pinned_name_and_digest(self):
        self.assertTrue(verify_real_archive(ROOT,'legacy-nested').is_file())
        self.assertTrue(REAL_ARCHIVES['legacy-nested'][2].endswith('/Jellyfin.Plugin.Velvetfin.dll'))
    def test_shortened_trace_and_registry_fail(self):
        rows=self.reviewed['scenarios']['fresh']
        validate_trace(self.reviewed,'fresh',rows)
        with self.assertRaises(ValueError):validate_trace(self.reviewed,'fresh',rows[:-1])
        registry={'servers':[{'minor':r,'channel':'stable','required':True} for r in RUNTIMES]}
        validate_registry(registry)
        with self.assertRaises(ValueError):validate_registry({'servers':registry['servers'][:-1]})
        with self.assertRaises(ValueError):validate_registry({'servers':registry['servers']+[registry['servers'][0]]})

    def test_independent_replay_rejects_a_layout_claim_that_disagrees_with_archive_bytes(self):
        with tempfile.TemporaryDirectory(dir=ROOT/'.test-results') as temp:
            archive=Path(temp)/'candidate.zip'
            version='1.2.0.42'
            dll=b'unit-only DLL'
            with zipfile.ZipFile(archive,'w') as zipped:
                zipped.writestr(f'Velvetfin_{version}/Jellyfin.Plugin.Velvetfin.dll',dll)
                zipped.writestr(f'Velvetfin_{version}/LICENSE','test licence')
                zipped.writestr(f'Velvetfin_{version}/Inter-font-license.txt','test font licence')
            relative=archive.relative_to(ROOT).as_posix()
            digest=sha256(archive)
            identity={'version':version,'zipSha256':digest,'dllSha256':hashlib.sha256(dll).hexdigest()}
            proof={'candidateFixture':{'path':relative,'sha256':digest,'layout':'nested'},
                   'identity':identity,'consumed_inputs':{relative:digest}}
            self.assertIn('Installer phase proofs missing: 1832',coverage_errors(ROOT,proof))
            proof['candidateFixture']['layout']='flat'
            self.assertEqual(coverage_errors(ROOT,proof),
                             ['Current installer archive or its reviewed layout is missing, changed or invalid'])
            proof['candidateFixture']['layout']='nested'
            proof['consumed_inputs']=[]
            self.assertEqual(coverage_errors(ROOT,proof),
                             ['Current installer archive or its reviewed layout is missing, changed or invalid'])
    def test_missing_duplicate_or_foreign_runtime_phase_or_checkpoint_fails(self):
        tests=[{'passed':True,'backend_evidence':{},'coverage':{'scenario':scenario,'boundary':row,'runtime':runtime,'phase':phase}} for scenario,rows in self.reviewed['scenarios'].items() for row in rows for runtime in RUNTIMES for phase in PHASES]
        self.assertEqual(len(tests),1832)
        self.assertEqual(phase_keys_errors(self.reviewed,tests),[])
        self.assertTrue(phase_keys_errors(self.reviewed,tests[:-1]))
        self.assertTrue(phase_keys_errors(self.reviewed,tests+[tests[0]]))
        for key,value in [('runtime','12.9'),('phase','unknown'),('boundary',[999,1,2])]:
            changed=deepcopy(tests);changed[0]['coverage'][key]=value
            self.assertTrue(phase_keys_errors(self.reviewed,changed))
    def test_fresh_absent_and_old_before_retry_are_valid_but_foreign_bytes_fail(self):
        candidate='a'*64;old='b'*64;foreign='c'*64
        self.assertTrue(inventory_ok('fresh','before-retry',{},candidate,old))
        self.assertTrue(inventory_ok('legacy-nested','before-retry',{'plugins/Velvetfin_1.2.0.0/Jellyfin.Plugin.Velvetfin.dll':old},candidate,old))
        self.assertFalse(inventory_ok('legacy-nested','before-retry',{'plugins/Velvetfin_1.2.0.0/Other.dll':old},candidate,old))
        self.assertFalse(inventory_ok('legacy-nested','before-retry',{},candidate,old))
        self.assertFalse(inventory_ok('fresh','before-retry',{'plugins/foreign/Jellyfin.Plugin.Velvetfin.dll':foreign},candidate,old))
        self.assertFalse(inventory_ok('fresh','after-retry',{},candidate,old))
    def test_native_copy_and_retained_post_startup_files_are_required(self):
        protected='plugins/configurations/UserOwnedSettings.xml';dll='plugins/Velvetfin_1.2.0.0/Jellyfin.Plugin.Velvetfin.dll';candidate='a'*64;old='b'*64
        checkpoint={protected:'c'*64,dll:old};before=dict(checkpoint);after=dict(checkpoint);retained=dict(after)
        self.assertTrue(native_inventory_ok('legacy-nested','before-retry',checkpoint,before,after,retained,candidate,old))
        for edited_before,edited_after,edited_retained in [({},after,retained),(before,{dll:old},retained),(before,after,{protected:'c'*64})]:
            self.assertFalse(native_inventory_ok('legacy-nested','before-retry',checkpoint,edited_before,edited_after,edited_retained,candidate,old))
    def test_reinstall_uses_exact_candidate_without_private_history_and_detects_obsolete_file(self):
        with tempfile.TemporaryDirectory(dir=ROOT/'.test-results') as temp:
            root=Path(temp);archive=root/'candidate.zip';dll=b'candidate unit-only DLL';name='Velvetfin_1.2.0.20/Jellyfin.Plugin.Velvetfin.dll'
            with zipfile.ZipFile(archive,'w') as zipped:
                zipped.writestr(name,dll)
                zipped.writestr('Velvetfin_1.2.0.20/LICENSE','test licence')
                zipped.writestr('Velvetfin_1.2.0.20/Inter-font-license.txt','test font licence')
            identity={'version':'1.2.0.20','zipSha256':sha256(archive),'dllSha256':hashlib.sha256(dll).hexdigest()}
            sentinel=self.reviewed['fixtures']['same-version']['sentinel']
            self.assertFalse((root/'.test-results/candidate-history').exists())
            self.assertTrue(candidate_archive_ok(archive,identity))
            folder=prepare_reinstall_fixture(root/'config',archive,identity,sentinel)
            self.assertEqual((folder/'Jellyfin.Plugin.Velvetfin.dll').read_bytes(),dll)
            self.assertFalse(reinstall_pruned(root/'config',identity['version'],sentinel))
            (folder/sentinel).unlink();self.assertTrue(reinstall_pruned(root/'config',identity['version'],sentinel))
            for field in ['zipSha256','dllSha256']:
                wrong={**identity,field:'0'*64}
                with self.assertRaisesRegex(ValueError,'candidate ZIP or DLL'):prepare_reinstall_fixture(root/'bad',archive,wrong,sentinel)

    def test_nested_reinstall_refuses_files_outside_the_candidate_layout(self):
        with tempfile.TemporaryDirectory(dir=ROOT / '.test-results') as temporary:
            root = Path(temporary)
            archive = root / 'candidate.zip'
            dll = b'candidate unit-only DLL'
            with zipfile.ZipFile(archive, 'w') as package:
                package.writestr('Velvetfin_1.2.0.20/Jellyfin.Plugin.Velvetfin.dll', dll)
                package.writestr('Velvetfin_1.2.0.20/LICENSE', 'test licence')
                package.writestr('Velvetfin_1.2.0.20/Inter-font-license.txt', 'test font licence')
                package.writestr('configurations/UserOwnedSettings.xml', '<Fixture />')
            identity = {'version': '1.2.0.20', 'zipSha256': sha256(archive),
                        'dllSha256': hashlib.sha256(dll).hexdigest()}
            self.assertFalse(candidate_archive_ok(archive, identity))
            destination = root / 'config'
            with self.assertRaisesRegex(ValueError, 'candidate ZIP or DLL'):
                prepare_reinstall_fixture(destination, archive, identity, 'old-sentinel')
            self.assertFalse(destination.exists())

    def test_reinstall_extracts_the_snapshot_even_if_the_archive_path_is_replaced(self):
        with tempfile.TemporaryDirectory(dir=ROOT / '.test-results') as temporary:
            root = Path(temporary)
            archive, replacement = root / 'candidate.zip', root / 'replacement.zip'
            dll = b'candidate unit-only DLL'
            for path, dll_bytes in ((archive, dll), (replacement, b'other build')):
                with zipfile.ZipFile(path, 'w') as package:
                    package.writestr('Velvetfin_1.2.0.20/Jellyfin.Plugin.Velvetfin.dll', dll_bytes)
                    package.writestr('Velvetfin_1.2.0.20/LICENSE', 'test licence')
                    package.writestr('Velvetfin_1.2.0.20/Inter-font-license.txt', 'test font licence')
            identity = {'version': '1.2.0.20', 'zipSha256': sha256(archive),
                        'dllSha256': hashlib.sha256(dll).hexdigest()}
            read_bytes = Path.read_bytes
            replacement_bytes = read_bytes(replacement)

            def replace_after_read(path):
                data = read_bytes(path)
                if path == archive:
                    path.write_bytes(replacement_bytes)
                return data

            with patch.object(Path, 'read_bytes', replace_after_read):
                installed = prepare_reinstall_fixture(root / 'config', archive, identity, 'old-sentinel')
            self.assertEqual(read_bytes(archive), replacement_bytes)
            self.assertEqual(read_bytes(installed / 'Jellyfin.Plugin.Velvetfin.dll'), dll)


class NativeLogging(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory(dir=ROOT/'.test-results');self.root=Path(self.temp.name);self.runtime=self.root/'runtime';self.source=self.runtime/'Resources/Configuration/logging.json';self.source.parent.mkdir(parents=True);self.source.write_bytes((ROOT/'tools/fixtures/jellyfin/native-logging-12.2.json').read_bytes());self.config=self.root/'owned/config';self.artifacts=self.root/'owned'
    def tearDown(self):self.temp.cleanup()
    def test_only_console_timestamp_changes_in_owned_copy_and_native_bytes_stay_identical(self):
        original=self.source.read_bytes();proof=prepare(self.runtime,self.config,self.artifacts);self.assertTrue(verify(proof)['passed']);self.assertEqual(self.source.read_bytes(),original)
        before=json.loads(original);after=json.loads((self.config/'logging.json').read_text());self.assertIn(FULL,after['Serilog']['WriteTo'][0]['Args']['outputTemplate']);after['Serilog']['WriteTo'][0]['Args']['outputTemplate']=before['Serilog']['WriteTo'][0]['Args']['outputTemplate'];self.assertEqual(after,before)
    def test_changed_runtime_or_override_and_ambiguous_sinks_fail_closed(self):
        proof=prepare(self.runtime,self.config,self.artifacts)
        for target in [self.source,self.config/'logging.json']:
            original=target.read_bytes();target.write_text('{}');self.assertFalse(verify(proof)['passed']);target.write_bytes(original)
        with self.assertRaisesRegex(ValueError,'already exists'):prepare(self.runtime,self.config,self.artifacts)
        other=self.root/'other';native=json.loads(self.source.read_text());native['Serilog']['WriteTo'].append(deepcopy(native['Serilog']['WriteTo'][0]));self.source.write_text(json.dumps(native))
        with self.assertRaisesRegex(ValueError,'unique console'):prepare(self.runtime,other/'config',other)


if __name__=='__main__':
    files=[Path(__file__),ROOT/'tools/controls/installer_interruptions.py',ROOT/'tools/controls/installer-boundaries.json',ROOT/'tools/installer_coverage.py',ROOT/'tools/rig/native_logging.py',ROOT/'tools/fixtures/jellyfin/native-logging-12.2.json',ROOT/'tools/fixtures/jellyfin/library-provider-options-12.2.json',*[ROOT/'tools'/name for name in ['backend_evidence.py','provider_evidence.py','server_log_evidence.py','test_server_log_evidence.py','rig/server_log.py','rig/offline_providers.py','release_evidence.py','test_result_receipt.py']]]
    files.append(ROOT/'tools/flat_package.py')
    files.append(ROOT/'tools/legacy_archive.py')
    before=capture_inputs(files);result=unittest.TextTestRunner(verbosity=2,resultclass=ReceiptResult).run(unittest.defaultTestLoader.loadTestsFromModule(__import__(__name__)));changed=before!=capture_inputs(files)
    write_receipt(ROOT/'.test-results/installer-probe-tooling-verification.json',{'passed':result.wasSuccessful() and not changed,'tests':result.records,'consumed_inputs':before,'changedInputs':changed,'scope':'unit boundary fixtures; no native execution'})
    raise SystemExit(0 if result.wasSuccessful() and not changed else 1)

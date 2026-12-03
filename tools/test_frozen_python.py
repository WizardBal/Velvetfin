"""Owned synthetic-workspace import isolation tests; no native gate claims."""
import hashlib,json,os,shutil,subprocess,sys,tempfile,unittest
from unittest.mock import patch
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
HELPER=ROOT/'tools/rig/frozen_python.py'

class FrozenPythonTests(unittest.TestCase):
    def fixture(self,root):
        workspace=root/'workspace';bundle=workspace/'.test-results/rig-inputs/frozen';(workspace/'tools').mkdir(parents=True);(bundle/'tools/rig').mkdir(parents=True)
        shutil.copy2(ROOT/'tools/release_evidence.py',bundle/'tools/release_evidence.py');shutil.copy2(HELPER,bundle/'tools/rig/frozen_python.py')
        shutil.copy2(ROOT/'tools/unit-inputs.json',bundle/'tools/unit-inputs.json')
        (bundle/'tools/frozen_fixture_helper.py').write_text("VALUE='frozen-bytes'\n",encoding='utf-8');(workspace/'tools/frozen_fixture_helper.py').write_text("raise RuntimeError('LIVE MODULE MUST NEVER EXECUTE')\n",encoding='utf-8')
        (bundle/'tools/rig/rig.py').write_text("_request='frozen-rig-module'\n",encoding='utf-8');(bundle/'tools/rig/other.py').write_text("VALUE='frozen-rig-child'\n",encoding='utf-8')
        project=workspace/'plugin/src/Jellyfin.Plugin.Velvetfin';(project/'bin/Release/net10.0').mkdir(parents=True);(project/'Jellyfin.Plugin.Velvetfin.csproj').write_text('<Project><PropertyGroup><Version>1.2.0.20</Version></PropertyGroup></Project>');(project/'bin/Release/net10.0/Jellyfin.Plugin.Velvetfin.dll').write_bytes(b'actual-owned-fixture-dll')
        return workspace,bundle
    def test_capture_binds_manifest_beside_each_live_and_retained_collector(self):
        from release_evidence import capture_inputs,validate_hashes
        with tempfile.TemporaryDirectory(dir=ROOT/'.test-results') as tmp:
            workspace,bundle=self.fixture(Path(tmp))
            live=workspace/'tools';shutil.copy2(ROOT/'tools/release_evidence.py',live/'release_evidence.py');shutil.copy2(ROOT/'tools/unit_inputs.cjs',live/'unit_inputs.cjs')
            (live/'unit-inputs.json').write_text('["live-only"]',encoding='utf-8')
            paths=[live/'release_evidence.py',live/'unit_inputs.cjs',bundle/'tools/release_evidence.py']
            consumed=capture_inputs(paths,workspace)
            for manifest in [live/'unit-inputs.json',bundle/'tools/unit-inputs.json']:
                self.assertEqual(consumed[manifest.relative_to(workspace).as_posix()],hashlib.sha256(manifest.read_bytes()).hexdigest())
            self.assertNotEqual(consumed['tools/unit-inputs.json'],consumed[(bundle/'tools/unit-inputs.json').relative_to(workspace).as_posix()])
            (bundle/'tools/unit-inputs.json').write_text('["changed-retained"]',encoding='utf-8')
            self.assertEqual(validate_hashes({'hashes':consumed},workspace,'retained'),['retained: stale input '+(bundle/'tools/unit-inputs.json').relative_to(workspace).as_posix()])
            (bundle/'tools/unit-inputs.json').unlink()
            with self.assertRaisesRegex(ValueError,'Consumed test input missing: .*unit-inputs.json'):
                capture_inputs([bundle/'tools/release_evidence.py'],workspace)
    def test_missing_retained_manifest_never_falls_back_to_live_manifest(self):
        with tempfile.TemporaryDirectory(dir=ROOT/'.test-results') as tmp:
            workspace,bundle=self.fixture(Path(tmp));shutil.copy2(ROOT/'tools/unit-inputs.json',workspace/'tools/unit-inputs.json');(bundle/'tools/unit-inputs.json').unlink()
            script=bundle/'tools/rig/probe.py';script.write_text('import release_evidence\n',encoding='utf-8')
            result,proof=self.execute(workspace,bundle,script)
            self.assertNotEqual(result.returncode,0);self.assertIn('unit-inputs.json',result.stderr);self.assertEqual(proof['liveWorkspaceImports'],[])
    def execute(self,workspace,bundle,script,*args):
        output=bundle/'imports.json';result=subprocess.run([sys.executable,str(bundle/'tools/rig/frozen_python.py'),'--bundle',str(bundle),'--script',str(script),'--imports-output',str(output),'--',*args],cwd=workspace,env={**os.environ,'VELVETFIN_WORKSPACE_ROOT':str(workspace)},capture_output=True,text=True)
        return result,json.loads(output.read_text(encoding='utf-8')) if output.exists() else None
    def test_live_helper_edits_after_freeze_cannot_change_worker_or_default_actual_identity(self):
        with tempfile.TemporaryDirectory(dir=ROOT/'.test-results') as tmp:
            workspace,bundle=self.fixture(Path(tmp));script=bundle/'tools/rig/probe.py';script.write_text("import sys,json,decimal\nfrom pathlib import Path\nimport release_evidence as e\nsys.path.insert(0,str(e.ROOT/'tools'))\nimport frozen_fixture_helper as h\nfrom rig import _request\nfrom rig.other import VALUE\nprint(json.dumps({'helper':h.VALUE,'rig':_request,'child':VALUE,'root':str(e.ROOT),'identity':e.identity(include_tests=False),'argv':sys.argv[1:],'cwd':str(Path.cwd()),'stdlib':decimal.__file__}))\n",encoding='utf-8')
            result,proof=self.execute(workspace,bundle,script,'--actual-argument','value with spaces');self.assertEqual(result.returncode,0,result.stderr);data=json.loads(result.stdout);self.assertEqual(data['helper'],'frozen-bytes');self.assertEqual(data['rig'],'frozen-rig-module');self.assertEqual(data['child'],'frozen-rig-child');self.assertEqual(Path(data['root']),workspace);self.assertEqual(Path(data['cwd']),workspace);self.assertEqual(data['argv'],['--actual-argument','value with spaces']);self.assertEqual(data['identity']['version'],'1.2.0.20');self.assertEqual(data['identity']['dllSha256'],hashlib.sha256(b'actual-owned-fixture-dll').hexdigest());self.assertFalse(Path(data['stdlib']).is_relative_to(bundle));self.assertEqual(proof['liveWorkspaceImports'],[])
            imports=proof['imports'];self.assertIn((bundle/'tools/release_evidence.py').relative_to(workspace).as_posix(),imports);self.assertNotIn('tools/release_evidence.py',imports);self.assertEqual(imports[(bundle/'tools/frozen_fixture_helper.py').relative_to(workspace).as_posix()],hashlib.sha256((bundle/'tools/frozen_fixture_helper.py').read_bytes()).hexdigest())
    def test_omitted_owned_tool_module_cannot_fall_through_to_live_workspace(self):
        with tempfile.TemporaryDirectory(dir=ROOT/'.test-results') as tmp:
            workspace,bundle=self.fixture(Path(tmp));(workspace/'tools/omitted_owned_helper.py').write_text("raise RuntimeError('LIVE EXECUTED')\n");script=bundle/'tools/rig/probe.py';script.write_text("import sys,os\nsys.path.insert(0,os.environ['VELVETFIN_WORKSPACE_ROOT']+'/tools')\nimport omitted_owned_helper\n")
            result,proof=self.execute(workspace,bundle,script);self.assertNotEqual(result.returncode,0);self.assertIn('Frozen Python import closure omitted owned module',result.stderr);self.assertNotIn('LIVE EXECUTED',result.stderr);self.assertEqual(proof['liveWorkspaceImports'],[])
    def test_frozen_namespace_paths_and_children_never_include_edited_live_namespace(self):
        with tempfile.TemporaryDirectory(dir=ROOT/'.test-results') as tmp:
            workspace,bundle=self.fixture(Path(tmp))
            for root in [workspace,bundle]:(root/'tools/perf/child').mkdir(parents=True)
            (bundle/'tools/perf/ownership_evidence.py').write_text("VALUE='frozen-perf'\n");(bundle/'tools/perf/child/helper.py').write_text("VALUE='frozen-child'\n")
            (workspace/'tools/perf/ownership_evidence.py').write_text("raise RuntimeError('LIVE PERF EXECUTED')\n");(workspace/'tools/perf/child/helper.py').write_text("raise RuntimeError('LIVE CHILD EXECUTED')\n")
            script=bundle/'tools/rig/probe.py';script.write_text("import sys,os,json\nsys.path.insert(0,os.environ['VELVETFIN_WORKSPACE_ROOT']+'/tools')\nimport perf,perf.child\nfrom perf.ownership_evidence import VALUE\nfrom perf.child.helper import VALUE as CHILD\nprint(json.dumps({'value':VALUE,'child':CHILD,'paths':list(perf.__path__),'childPaths':list(perf.child.__path__)}))\n")
            result,proof=self.execute(workspace,bundle,script);self.assertEqual(result.returncode,0,result.stderr);data=json.loads(result.stdout);self.assertEqual(data['value'],'frozen-perf');self.assertEqual(data['child'],'frozen-child');self.assertEqual(data['paths'],[str(bundle/'tools/perf')]);self.assertEqual(data['childPaths'],[str(bundle/'tools/perf/child')]);self.assertEqual(proof['liveWorkspaceImports'],[])
            for name in ['perf/ownership_evidence.py','perf/child/helper.py']:self.assertIn((bundle/'tools'/name).relative_to(workspace).as_posix(),proof['imports'])
    def test_missing_owned_namespace_package_and_child_are_blocked_before_live_path_exposure(self):
        for name in ['omitted_package','perf.omitted_child','perf.omitted_module']:
            with self.subTest(name=name),tempfile.TemporaryDirectory(dir=ROOT/'.test-results') as tmp:
                workspace,bundle=self.fixture(Path(tmp));live=workspace/'tools'/name.replace('.','/')
                if name.endswith('_module'):live.parent.mkdir(parents=True);live.with_suffix('.py').write_text("raise RuntimeError('LIVE CHILD EXECUTED')\n")
                else:live.mkdir(parents=True)
                if name.startswith('perf.'):(bundle/'tools/perf').mkdir()
                script=bundle/'tools/rig/probe.py';script.write_text("import sys,os\nsys.path.insert(0,os.environ['VELVETFIN_WORKSPACE_ROOT']+'/tools')\nimport "+name+"\nprint('LIVE NAMESPACE EXPOSED')\n")
                result,proof=self.execute(workspace,bundle,script);self.assertNotEqual(result.returncode,0);self.assertIn('Frozen Python import closure omitted owned module',result.stderr);self.assertNotIn('LIVE NAMESPACE EXPOSED',result.stdout);self.assertEqual(proof['liveWorkspaceImports'],[])
    def test_regular_package_init_and_child_resolve_to_retained_source(self):
        with tempfile.TemporaryDirectory(dir=ROOT/'.test-results') as tmp:
            workspace,bundle=self.fixture(Path(tmp))
            for root in [workspace,bundle]:(root/'tools/owned_package').mkdir()
            (bundle/'tools/owned_package/__init__.py').write_text("VALUE='frozen-init'\n");(bundle/'tools/owned_package/child.py').write_text("VALUE='frozen-child'\n");(workspace/'tools/owned_package/__init__.py').write_text("raise RuntimeError('LIVE INIT EXECUTED')\n")
            script=bundle/'tools/rig/probe.py';script.write_text("import sys,os\nsys.path.insert(0,os.environ['VELVETFIN_WORKSPACE_ROOT']+'/tools')\nfrom owned_package import VALUE\nfrom owned_package.child import VALUE as CHILD\nprint(VALUE,CHILD)\n")
            result,proof=self.execute(workspace,bundle,script);self.assertEqual(result.returncode,0,result.stderr);self.assertEqual(result.stdout.strip(),'frozen-init frozen-child');self.assertIn((bundle/'tools/owned_package/__init__.py').relative_to(workspace).as_posix(),proof['imports'])
    def test_preloaded_live_namespace_is_detected_before_frozen_bootstrap(self):
        with tempfile.TemporaryDirectory(dir=ROOT/'.test-results') as tmp:
            workspace,bundle=self.fixture(Path(tmp));(workspace/'tools/preloaded_namespace').mkdir()
            script="import sys,os\nsys.path.insert(0,os.environ['VELVETFIN_WORKSPACE_ROOT']+'/tools')\nimport preloaded_namespace\nsys.path.insert(0,"+repr(str(bundle/'tools/rig'))+")\nfrom frozen_python import install\ninstall("+repr(str(bundle))+","+repr(str(workspace))+")\n"
            result=subprocess.run([sys.executable,'-c',script],cwd=workspace,env={**os.environ,'VELVETFIN_WORKSPACE_ROOT':str(workspace)},capture_output=True,text=True);self.assertNotEqual(result.returncode,0);self.assertIn('Live workspace tool module was loaded before frozen bootstrap',result.stderr)
    def test_stdlib_children_and_third_party_packages_retain_native_resolution(self):
        with tempfile.TemporaryDirectory(dir=ROOT/'.test-results') as tmp:
            workspace,bundle=self.fixture(Path(tmp));(bundle/'tools/xml/etree').mkdir(parents=True);(bundle/'tools/xml/etree/ElementTree.py').write_text("raise RuntimeError('FROZEN STDLIB SHADOW EXECUTED')\n")
            third=workspace/'site-packages';(third/'vendor_namespace').mkdir(parents=True);(third/'vendor_package').mkdir();(third/'vendor_namespace/child.py').write_text("VALUE='native-namespace'\n");(third/'vendor_package/__init__.py').write_text("VALUE='native-package'\n")
            script=bundle/'tools/rig/probe.py';script.write_text("import sys,json,decimal,xml.etree.ElementTree as ET\nsys.path.insert(0,"+repr(str(third))+")\nimport vendor_package\nfrom vendor_namespace import child\nprint(json.dumps({'stdlib':ET.__file__,'package':vendor_package.__file__,'namespace':child.__file__,'values':[vendor_package.VALUE,child.VALUE]}))\n")
            result,proof=self.execute(workspace,bundle,script);self.assertEqual(result.returncode,0,result.stderr);data=json.loads(result.stdout);self.assertFalse(Path(data['stdlib']).is_relative_to(bundle));self.assertTrue(Path(data['package']).is_relative_to(third));self.assertTrue(Path(data['namespace']).is_relative_to(third));self.assertEqual(data['values'],['native-package','native-namespace']);self.assertEqual(proof['liveWorkspaceImports'],[])
    def test_matrix_freeze_copies_nested_performance_python_into_its_consumed_bundle(self):
        from rig import run_matrix as matrix
        with tempfile.TemporaryDirectory(dir=ROOT/'.test-results') as tmp:
            workspace,bundle=self.fixture(Path(tmp));perf=workspace/'tools/perf/ownership_evidence.py';perf.parent.mkdir();perf.write_text("VALUE='retained ownership qualifier'\n")
            required=['tools/unit-inputs.json','tools/perf/budgets.json','tools/rig/runtime-registry.json','tools/test-deps/package.json','tools/test-deps/package-lock.json','plugin/tests/rig/seeded-people.json','plugin/tests/rig/fixture-assumptions.json','plugin/tools/rig/test-provider/bin/Release/net10.0/Velvetfin.TestProvider.dll','plugin/tools/rig/test-provider/meta.json','tools/test-deps/node_modules/playwright-core/lib/coreBundle.js']
            for name in required:
                path=workspace/name;path.parent.mkdir(parents=True,exist_ok=True);path.write_text('owned fixture bytes')
            (workspace/'package.json').write_text('{"type":"module"}',encoding='utf-8')
            for name in ['tools/unit-inputs.json','tools/replay_preference_row_oracle.cjs','tools/replay_endpoint_auto_recovery.cjs','plugin/tools/rig/e2e/j08-rows.js','plugin/tools/rig/e2e/metrics.js','plugin/tools/rig/e2e/package.json']:
                path=workspace/name;path.parent.mkdir(parents=True,exist_ok=True);shutil.copy2(ROOT/name,path)
            owned_capture=matrix.capture_inputs
            with patch.object(matrix,'ROOT',workspace),patch.object(matrix,'capture_inputs',side_effect=lambda paths:owned_capture(paths,workspace)):retained,consumed=matrix.freeze()
            copied=retained/'tools/perf/ownership_evidence.py';self.assertTrue(copied.is_file());self.assertEqual(copied.read_bytes(),perf.read_bytes());self.assertEqual(consumed[copied.relative_to(workspace).as_posix()],hashlib.sha256(perf.read_bytes()).hexdigest())
            manifest=retained/'tools/unit-inputs.json';self.assertEqual(consumed[manifest.relative_to(workspace).as_posix()],hashlib.sha256((workspace/'tools/unit-inputs.json').read_bytes()).hexdigest())
            for name in ['tools/replay_preference_row_oracle.cjs','tools/replay_endpoint_auto_recovery.cjs','plugin/tools/rig/e2e/j08-rows.js','plugin/tools/rig/e2e/metrics.js','plugin/tools/rig/e2e/package.json']:
                copied=retained/name;self.assertEqual(copied.read_bytes(),(workspace/name).read_bytes());self.assertEqual(consumed[copied.relative_to(workspace).as_posix()],hashlib.sha256((workspace/name).read_bytes()).hexdigest())
            code="const m=require(process.argv[1]);const p=m.instrumentationSource();if(p.creator.path!==require('node:fs').realpathSync(process.argv[1]))process.exit(1)"
            probe=subprocess.run(['node','-e',code,str(retained/'plugin/tools/rig/e2e/metrics.js')],cwd=workspace,capture_output=True,text=True)
            self.assertEqual(probe.returncode,0,probe.stdout+probe.stderr)
            (workspace/'plugin/tools/rig/e2e/package.json').unlink()
            with patch.object(matrix,'ROOT',workspace),patch.object(matrix,'capture_inputs',side_effect=lambda paths:owned_capture(paths,workspace)),self.assertRaises(FileNotFoundError):matrix.freeze()
    def test_wrapper_preserves_script_exit_code(self):
        with tempfile.TemporaryDirectory(dir=ROOT/'.test-results') as tmp:
            workspace,bundle=self.fixture(Path(tmp));script=bundle/'tools/rig/probe.py';script.write_text('raise SystemExit(23)\n');result,proof=self.execute(workspace,bundle,script);self.assertEqual(result.returncode,23);self.assertIn(script.relative_to(workspace).as_posix(),proof['executedScripts'])
    def test_artifact_gate_subprocess_validates_its_actual_retained_mirror_instead_of_parent_root(self):
        from rig import artifact_checks as checks
        with tempfile.TemporaryDirectory(dir=ROOT/'.test-results') as tmp:
            workspace,bundle=self.fixture(Path(tmp));data=workspace/'.test-results/gates';data.mkdir();(workspace/'fixture.txt').write_text('owned actual gate input');input_hash=hashlib.sha256((workspace/'fixture.txt').read_bytes()).hexdigest()
            for name in checks.REPORTS:
                report={'passed':True,'packaged':True,'hashes':{'fixture.txt':input_hash}}
                if name=='browser-verification.json':
                    report.update(run='fixture',finalization={'protocol':'browser-gate-finalization-v1','receipt':'browser-runs/fixture/final-receipt.json'})
                raw=json.dumps(report).encode('utf-8');(workspace/'.test-results'/name).write_bytes(raw)
                if name=='browser-verification.json':
                    retained=workspace/'.test-results'/report['finalization']['receipt'];retained.parent.mkdir(parents=True);retained.write_bytes(raw)
            (workspace/'.test-results/release-package-verification.json').write_text('{}');shutil.copy2(ROOT/'tools/release_evidence.py',workspace/'tools/release_evidence.py');shutil.copy2(ROOT/'tools/unit-inputs.json',workspace/'tools/unit-inputs.json')
            verifier=workspace/'tools/verify_release.py';verifier.write_text("import sys,json\nfrom pathlib import Path\nimport release_evidence as e\nassert e.ROOT==Path(__file__).resolve().parents[1], 'Inherited parent workspace escaped retained gate mirror'\nassert e.ROOT==Path.cwd()\nif '--candidate' in sys.argv:raise SystemExit(0)\nproof=json.loads((e.ROOT/'.test-results/binding-verification.json').read_text())\nprint('Release report has blocking gaps: expected owned unit fixture' if proof['packaged'] else 'Bindings receipt must prove the exact packaged ZIP')\nraise SystemExit(1)\n",encoding='utf-8');archive=workspace/'fixture.zip';archive.write_bytes(b'owned unit archive placeholder')
            with patch.object(checks,'ROOT',workspace),patch.object(checks,'VERIFIER_INPUTS',['tools/verify_release.py','tools/release_evidence.py','tools/unit-inputs.json']),patch.dict(os.environ,{'VELVETFIN_WORKSPACE_ROOT':str(workspace)}):result=checks.mirror_base(data,archive)
            self.assertTrue(result['passed']);self.assertEqual(result['positiveExitCode'],0);self.assertEqual(result['negativeMessage'],'Bindings receipt must prove the exact packaged ZIP');self.assertEqual(result['copiedInputs']['tools/release_evidence.py'],hashlib.sha256((workspace/'tools/release_evidence.py').read_bytes()).hexdigest())
            retained='.test-results/browser-runs/fixture/final-receipt.json'
            self.assertEqual((Path(result['root'])/retained).read_bytes(),(workspace/'.test-results/browser-verification.json').read_bytes())
            self.assertEqual(result['copiedInputs'][retained],hashlib.sha256((workspace/retained).read_bytes()).hexdigest())

if __name__=='__main__':unittest.main()

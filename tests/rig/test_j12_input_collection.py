"""Synthetic checks for J12 Native source collection; no Native server is run."""
import copy,hashlib,json,sys,tempfile,unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'tools/rig'))
import run_matrix

class J12InputCollection(unittest.TestCase):
    def test_collects_only_matching_bound_j12_runtime_sources(self):
        for minor in ['12.0','12.1','12.2','12.3']:
            with self.subTest(minor=minor),tempfile.TemporaryDirectory() as folder:
                root=Path(folder).resolve();runtime=root/'.test-results'/('rig-runtime-'+minor)
                if minor!='12.2':runtime=runtime/'jellyfin'
                web=runtime/'jellyfin-web';web.mkdir(parents=True)
                sdk=web/'node_modules.@jellyfin.sdk.bundle.js';ui=web/'users-edit.test.chunk.js';sdk.write_bytes(b'sdk');ui.write_bytes(b'ui')
                registry=root/'.test-results/rig-inputs/frozen/tools/rig/runtime-registry.json';registry.parent.mkdir(parents=True);registry.write_text(json.dumps({'servers':[{'minor':minor,'channel':'stable','required':True,'runtime':runtime.relative_to(root).as_posix()}]}),encoding='utf-8')
                sha=lambda p:hashlib.sha256(p.read_bytes()).hexdigest();reg_rel=registry.relative_to(root).as_posix();sources=[{'path':p.relative_to(root).as_posix(),'sha256':sha(p)} for p in [sdk,ui]]
                reference={'path':reg_rel,'sha256':sha(registry),'runtime':str(runtime),'minor':minor};observation={'journey':'J-12','childPolicyFixture':{'runtimeRegistry':reference,'nativeSources':sources}};summary={'runtimeVersion':minor,'runtime':str(runtime)};consumed={reg_rel:sha(registry)}
                with patch.object(run_matrix,'ROOT',root):
                    run_matrix.collect_auth_inputs(root,summary,consumed,'firefox',observation)
                    for entry in sources:self.assertEqual(consumed[entry['path']],entry['sha256'])
                    for mutate in [lambda x:x['childPolicyFixture']['nativeSources'][0].update(sha256='0'*64),lambda x:x['childPolicyFixture']['nativeSources'][1].update(path='../outside.js'),lambda x:x['childPolicyFixture']['runtimeRegistry'].update(runtime=str(root/'elsewhere')),lambda x:x['childPolicyFixture']['runtimeRegistry'].update(sha256='0'*64),lambda x:x['childPolicyFixture']['nativeSources'].pop()]:
                        bad=copy.deepcopy(observation);mutate(bad);seen={reg_rel:sha(registry)};run_matrix.collect_auth_inputs(root,summary,seen,'firefox',bad);self.assertEqual(seen,{reg_rel:sha(registry)})
                    unrelated={reg_rel:sha(registry)};run_matrix.collect_auth_inputs(root,summary,unrelated,'firefox',{'journey':'J-03'});self.assertEqual(unrelated,{reg_rel:sha(registry)})
                    people=root/'people.json';people.write_text('{}',encoding='utf-8');existing={};run_matrix.collect_auth_inputs(root,summary,existing,'firefox',{'journey':'J-19'});self.assertEqual(existing,{'people.json':sha(people)})

if __name__=='__main__':unittest.main()

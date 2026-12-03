"""Synthetic byte fixtures prove scanner evidence cannot be replaced by flags."""
import hashlib,json,tempfile,unittest
from pathlib import Path
from release_evidence import ROOT
from rig.server_log import scan
from server_log_evidence import errors,bound_errors
from provider_evidence import FILES as PROVIDER_FILES


def write_provider_proof(directory,summary):
    """Synthetic descriptor/readback fixture for validator unit tests only."""
    from rig.offline_providers import plan
    directory=Path(directory);options=json.loads((ROOT/'tools/fixtures/jellyfin/library-provider-options-12.2.json').read_text(encoding='utf-8'))
    config,types,policy=plan({'MetadataOptions':[]},options)
    summary['tier']={**summary.get('tier',{}),'libraries':[]}
    proof={'passed':True,'errors':[],'actualConfiguration':config,'actualVirtualFolders':[],'expectedTypes':types,'policy':policy}
    for name,value in zip(PROVIDER_FILES,[options,proof]):(directory/name).write_text(json.dumps(value)+'\n',encoding='utf-8',newline='\n')

def write_log_proof(directory,summary,text=None):
    """Unit fixtures only; never a declaration of real server execution."""
    directory=Path(directory);directory.mkdir(parents=True,exist_ok=True)
    write_provider_proof(directory,summary)
    log=directory/'stdout.log';log.write_text(text or '[2026-10-25 01:00:00.000 -06:00] [INF] [1] Jellyfin.Plugin.Velvetfin.Plugin: [Velvetfin] synthetic verifier fixture\n',encoding='utf-8',newline='\n')
    summary.update(scenario='fresh',runDirectory=str(directory));proof=scan(log,scenario='fresh',data=directory);path=directory/'server-log-verification.json';path.write_text(json.dumps(proof)+'\n',encoding='utf-8',newline='\n');digest=hashlib.sha256(path.read_bytes()).hexdigest();summary['serverLogVerification']={'passed':True,'receipt':path.name,'sha256':digest};return path

class ServerLogEvidence(unittest.TestCase):
    def setUp(self):self.temp=tempfile.TemporaryDirectory(dir=ROOT/'.test-results');self.root=Path(self.temp.name);self.summary={};self.proof=write_log_proof(self.root,self.summary)
    def tearDown(self):self.temp.cleanup()
    def test_matching_actual_bytes_replay_with_exact_summary_hash(self):self.assertEqual(errors(self.summary,self.root),[])
    def test_changed_stdout_or_changed_proof_cannot_qualify(self):
        for path in [self.root/'stdout.log',self.proof]:
            write_log_proof(self.root,self.summary);path.write_text('changed');self.assertTrue(errors(self.summary,self.root))
    def test_forged_positive_flag_and_updated_hash_cannot_hide_a_warning(self):
        proof=json.loads(self.proof.read_text());log=self.root/'stdout.log';log.write_text('[2026-10-25 01:00:00.000 -06:00] [WRN] [1] Jellyfin.Plugin.Velvetfin.Plugin: [Velvetfin] unexpected warning\n');data=log.read_bytes();proof['log'].update(bytes=len(data),sha256=hashlib.sha256(data).hexdigest());proof['records']=[];self.proof.write_text(json.dumps(proof));self.summary['serverLogVerification']['sha256']=hashlib.sha256(self.proof.read_bytes()).hexdigest();self.assertTrue(errors(self.summary,self.root))
    def test_unrecorded_recovery_scenario_cannot_authorize_warning_exemptions(self):
        proof=json.loads(self.proof.read_text());proof['scenario']='current-config-future';self.proof.write_text(json.dumps(proof));self.summary['serverLogVerification']['sha256']=hashlib.sha256(self.proof.read_bytes()).hexdigest();self.assertTrue(errors(self.summary,self.root))
    def test_bound_runtime_requires_actual_provider_files_and_each_exact_digest(self):
        inputs={path.name:hashlib.sha256(path.read_bytes()).hexdigest() for path in self.root.iterdir() if path.is_file()}
        self.assertEqual(bound_errors(self.summary,self.root,self.root,inputs),[])
        for name in PROVIDER_FILES:
            missing=dict(inputs);missing.pop(name);self.assertTrue(bound_errors(self.summary,self.root,self.root,missing))
            target=self.root/name;original=target.read_bytes();target.write_bytes(b'{"passed":true}');self.assertTrue(bound_errors(self.summary,self.root,self.root,inputs));target.write_bytes(original)
        (self.root/PROVIDER_FILES[1]).unlink();self.assertTrue(bound_errors(self.summary,self.root,self.root,inputs))

if __name__=='__main__':unittest.main()

"""No declaration or stock attribution can hide a missing real navigation observation."""
import json,tempfile,unittest
from pathlib import Path
from navigation_evidence import NAV_IDS,ROUTES,ACTIONS,navigation_gaps
from release_evidence import ROOT,sha256
from test_server_log_evidence import write_log_proof,PROVIDER_FILES


class NavigationEvidence(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory(dir=ROOT/'.test-results');self.root=Path(self.temp.name)
        self.identity={'version':'1.2.0.20','sourceSha256':'a'*64,'dllSha256':'b'*64,'zipSha256':'c'*64}
        inventory=self.root/'plugin/tests/behaviours.yaml';inventory.parent.mkdir(parents=True);inventory.write_text(json.dumps({'behaviours':[{'id':bid} for bid in sorted(NAV_IDS)]}))
        self.directory=self.root/'.test-results/rig-receipts/run-1';(self.directory/'journeys').mkdir(parents=True)
        self.raw_path=self.directory/'journeys/navigation-receipt.json';self.summary=self.directory/'run-summary.json';self.offline=self.directory/'offline-receipt.json'
        summary={'healthy':True,'releaseEligible':True,'identity':self.identity,'pluginDllSha256':self.identity['dllSha256'],'pluginZipSha256':self.identity['zipSha256']};write_log_proof(self.directory,summary);self.summary.write_text(json.dumps(summary));self.offline.write_text(json.dumps({'passed':True,'sampleCount':2}))
        self.tests=[{'name':bid,'behaviours':[bid],'route':ROUTES[index//3],'action':ACTIONS[index%3],'passed':True,'assertions':['visible','requests','state','console'],'steps':[{'phase':'after-navigation','dom':{'roots':1}}],'requests':[{'method':'GET','status':200}],'console':{'entries':[],'exceptions':[],'badResponses':[],'failedRequests':[]},'beforeState':{'a':{'preferences':'same'},'b':{'preferences':'same'}},'afterState':{'a':{'preferences':'same'},'b':{'preferences':'same'}},'unhandledRejections':[]} for index,bid in enumerate(sorted(NAV_IDS))]
        self.proof={'tests':self.tests,'receipt_directory':self.directory.relative_to(self.root).as_posix(),'raw_evidence':self.raw_path.relative_to(self.root).as_posix()};self.write()
    def tearDown(self):self.temp.cleanup()
    def write(self):
        self.raw_path.write_text(json.dumps({'passed':True,'tests':self.tests,'gaps':[]}));self.proof['consumed_inputs']={path.relative_to(self.root).as_posix():sha256(path) for path in [self.raw_path,self.summary,self.offline,self.directory/'stdout.log',self.directory/'server-log-verification.json',*[self.directory/name for name in PROVIDER_FILES]]}
    def gaps(self):return navigation_gaps(self.root,self.proof,self.identity)
    def test_all_individually_retained_observations_qualify(self):self.assertFalse(self.gaps())
    def test_stock_attribution_does_not_authorize_native_errors(self):
        self.tests[0]['nativeStockClassification']={'classifications':[{'reason':'Same exact error in stock'}]};self.write();self.assertTrue(any('no explicit user-approved' in gap for gap in self.gaps()))
    def test_raw_error_or_unhandled_response_blocks_even_when_declared_passing(self):
        for field,value in [('entries',[{'type':'error','text':'native error'}]),('exceptions',[{'text':'Response'}]),('badResponses',[{'status':404}])]:
            self.tests[0]['console'][field]=value;self.write();self.assertTrue(any('remain blocking' in gap for gap in self.gaps()));self.tests[0]['console'][field]=[]
    def test_missing_duplicate_or_changed_raw_cases_cannot_claim42(self):
        old=self.tests[-1];self.tests[-1]=self.tests[0];self.write();self.assertTrue(self.gaps());self.tests[-1]=old;self.write()
        self.raw_path.write_text('{"passed":true,"tests":[]}');self.assertTrue(self.gaps())
    def test_assertion_labels_do_not_replace_actual_console_or_request_records(self):
        self.tests[0]['console']={};self.tests[0]['requests']=[];self.write();self.assertTrue(self.gaps())


if __name__=='__main__':unittest.main()

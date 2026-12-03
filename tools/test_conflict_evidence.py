"""Independent clock/conflict receipts cannot infer missing or virtual-time cases."""
import copy,json,tempfile,unittest
from pathlib import Path
from unittest.mock import patch
from release_evidence import ROOT,sha256
import conflict_evidence as evidence
from test_server_log_evidence import write_log_proof,PROVIDER_FILES

class ConflictEvidence(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory(dir=ROOT/'.test-results');self.root=Path(self.temp.name);self.directory=self.root/'.test-results/rig-receipts/run-1';(self.directory/'journeys').mkdir(parents=True)
        self.identity={'version':'1.2.0.20','sourceSha256':'a'*64,'dllSha256':'b'*64,'zipSha256':'c'*64}
    def tearDown(self):self.temp.cleanup()
    def record(self,index):
        server={'configuration':{'HeroCount':6},'preferences':{'CustomPrefs':{'kept':'a'}},'otherPreferences':{'CustomPrefs':{'kept':'b'}}}
        record={'id':evidence.IDS[index],'name':evidence.NAMES[index],'behaviorIds':[evidence.IDS[index]],'passed':True,'assertions':list(evidence.ASSERTIONS),'requests':[{'url':'/Items'}],'observations':[{'roots':1}],'server':{'before':server,'after':copy.deepcopy(server)},'restoration':{'verified':True,'configurationVerified':True},'unexpected':[],'console':[],'exceptions':[],'badResponses':[]}
        if index==0:record['rounds']=[{'order':order,'saves':[{'CustomPrefs':{}},{'CustomPrefs':{'hero':'latest' if order[-1]=='A' else 'favorites','look':'{"accent":"#2468ac"}'}}],'fresh':{'roots':1}} for order in [['A','B'],['B','A']]]
        elif index==1:record['server']['after']['configuration']['HeroCount']=1;record['targetHeroCount']=1;record['observations']=[{'before':{'roots':1}},{'whileOtherHomeOpen':{'roots':1}},{'afterDocumentedReload':{'heroIds':['a']}}]
        elif index==2:record['rounds']=[{'order':order,'states':[{'userData':{'IsFavorite':False}},{'userData':{'IsFavorite':True}}],'native':{'favorite':True},'velvetfin':'true'} for order in [['native','velvetfin'],['velvetfin','native']]]
        else:
            date_proof={**dict.fromkeys(['dateOnly','timeoutUnchanged','intervalUnchanged','rafUnchanged','performanceUnchanged'],True),'wallNow':601000,'nativeNow':1000}
            calendar={'dateProof':date_proof,'requests':[{'status':200},{'status':200}],'offset':evidence.OFFSETS[index-3][0],'year':2026};record.update(history={'seeded':[{}]*5,'heroOrder':list('abcdef')},historyCutoffs=[{'cutoff':'2025-01-01'}],calendars=[calendar],clock={'realStartedAt':100,'realFinishedAt':32100,'offset':600000,'zone':evidence.ZONES[index-3]})
            record['yearItems']=[{'id':str(i),'productionYear':2000+i} for i in range(6)];record['renderedYears']=[{'id':str(i),'text':str(2000+i)} for i in range(6)]
            if index in [7,8]:record['calendars'].append({**calendar,'offset':evidence.OFFSETS[index-3][1],'year':2027})
        return record
    def fixture(self):
        records=[self.record(index) for index in range(10)];summary={'runtimeVersion':'12.2.0','releaseEligible':True,'journeysExitCode':0,'identity':self.identity,'pluginDllSha256':'b'*64,'pluginZipSha256':'c'*64}
        contents={'summary':summary,'offline':{'passed':True,'sampleCount':2},'receipt':{'passed':True,'complete':True,'requiredCases':10,'results':records},'log':'\n'.join(json.dumps({'id':row['id'],'passed':True}) for row in records)}
        write_log_proof(self.directory,summary)
        paths={'summary':'run-summary.json','offline':'offline-receipt.json','receipt':'journeys/conflict-clock-receipt.json','log':'journey-run.log'};references={};proof={'tests':[],'consumed_inputs':{}}
        for path in [self.directory/'stdout.log',self.directory/'server-log-verification.json',*[self.directory/name for name in PROVIDER_FILES]]:proof['consumed_inputs'][path.relative_to(self.root).as_posix()]=sha256(path)
        for kind,value in contents.items():
            path=self.directory/paths[kind];path.write_text(value if kind=='log' else json.dumps(value));relative=path.relative_to(self.root).as_posix();references[kind]={'path':relative,'sha256':sha256(path)};proof['consumed_inputs'][relative]=sha256(path)
        proof['tests']=[{'passed':True,'behaviours':[identifier],'conflict_evidence':copy.deepcopy(references)} for identifier in evidence.IDS];return proof
    def gaps(self,proof):
        with patch.object(evidence,'required_servers',return_value=('12.2',)):return evidence.conflict_gaps(self.root,proof,self.identity)
    def test_all_ten_distinct_actual_records_validate(self):self.assertEqual(self.gaps(self.fixture()),[])
    def test_missing_or_duplicated_case_cannot_fill_clock_floor(self):
        proof=self.fixture();proof['tests'][-1]=copy.deepcopy(proof['tests'][0]);self.assertTrue(any('Missing 1' in gap for gap in self.gaps(proof)))
    def test_changed_log_or_different_installed_candidate_rejects(self):
        proof=self.fixture();(self.directory/'journey-run.log').write_text('fake success');self.assertTrue(self.gaps(proof))
        proof=self.fixture();self.identity['zipSha256']='d'*64;self.assertTrue(self.gaps(proof))
    def test_virtual_timers_or_short_transition_are_not_real_clock_proof(self):
        record=self.record(7);record['calendars'][0]['dateProof']['timeoutUnchanged']=False;self.assertTrue(evidence.record_gaps(record))
        record=self.record(8);record['clock']['realFinishedAt']=1000;self.assertTrue(evidence.record_gaps(record))
    def test_rendered_year_must_match_each_real_item(self):
        for mutate in [lambda r:r.pop('renderedYears'),lambda r:r['renderedYears'][0].update(text='1999'),lambda r:r['renderedYears'][0].update(id='unknown'),lambda r:r['yearItems'][0].update(productionYear='2000')]:
            record=self.record(3);mutate(record);self.assertTrue(evidence.record_gaps(record))
    def test_one_write_order_or_missing_native_agreement_rejects(self):
        record=self.record(0);record['rounds']=record['rounds'][:1];self.assertTrue(evidence.record_gaps(record))
        record=self.record(2);record['rounds'][0]['native']['favorite']=False;self.assertTrue(evidence.record_gaps(record))
    def test_unwaived_setup_error_or_unrestored_records_rejects(self):
        record=self.record(3);record['setup']=[{'console':[{'type':'error','text':'native failure'}],'exceptions':[],'badResponses':[]}];self.assertTrue(evidence.record_gaps(record))
        record=self.record(3);record['restoration']['verified']=False;self.assertTrue(evidence.record_gaps(record))

if __name__=='__main__':unittest.main(verbosity=2)

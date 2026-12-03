"""Setup deadlines and host timing signals cannot invent scan completion."""
import json,tempfile,unittest
from pathlib import Path
from types import SimpleNamespace
from rig.scan_wait import wait_for_scan,setup_timeout
from rig.measurement_gate import wait_for_measurement,gate_options
from release_evidence import ROOT

class SetupCoordination(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory(dir=ROOT/'.test-results');self.folder=Path(self.temp.name);self.now=0
    def tearDown(self):self.temp.cleanup()
    def clock(self):return self.now
    def pause(self,seconds):self.now+=seconds
    def wait(self,rows,**options):
        index=[0]
        def items():return {'TotalRecordCount':rows[min(index[0],len(rows)-1)][0],'Items':[]}
        def tasks():
            row=rows[min(index[0],len(rows)-1)];index[0]+=1
            return [{'Key':'RefreshLibrary','Id':'scan','State':row[1],'CurrentProgressPercentage':row[2]}]
        return wait_for_scan(10,items,tasks,self.folder/'scan.json',clock=self.clock,pause=self.pause,**options)
    def test_completion_needs_expected_count_and_actual_idle(self):
        rows=self.wait([(10,'Running',10),(9,'Idle',None),(10,'Idle',None)],timeout=10)
        self.assertEqual(len(rows),3);self.assertEqual(json.loads((self.folder/'library-scan-status.json').read_text())['status'],'complete')
        self.assertEqual(len((self.folder/'scan.jsonl').read_text().splitlines()),3)
    def test_increasing_native_progress_extends_stall_but_not_overall_deadline(self):
        with self.assertRaisesRegex(TimeoutError,'overall deadline'):self.wait([(1,'Running',n) for n in range(10)],timeout=4,stall_seconds=2)
        self.assertEqual(self.now,4)
    def test_unchanged_or_regressing_count_and_percentage_stall(self):
        with self.assertRaisesRegex(TimeoutError,'stalled'):self.wait([(2,'Running',20),(1,'Running',10)],timeout=10,stall_seconds=2)
        self.assertEqual(self.now,2);self.assertEqual(json.loads((self.folder/'library-scan-status.json').read_text())['status'],'failed')
    def test_missing_task_or_invalid_count_cannot_claim_completion(self):
        for count,tasks in [(10,[]),(True,[{'Key':'RefreshLibrary','State':'Idle'}])]:
            with self.assertRaises(ValueError):wait_for_scan(10,lambda:{'TotalRecordCount':count},lambda:tasks,self.folder/'scan.json',clock=self.clock,pause=self.pause)
    def test_read_calls_cannot_finish_after_overall_deadline(self):
        def late():self.now=6;return {'TotalRecordCount':10}
        with self.assertRaisesRegex(TimeoutError,'overall deadline'):wait_for_scan(10,late,lambda:[{'Key':'RefreshLibrary','State':'Idle'}],self.folder/'scan.json',timeout=5,clock=self.clock,pause=self.pause)
    def test_tier_scaled_setup_limit_and_invalid_overrides(self):
        self.assertGreater(setup_timeout(2900),180);self.assertLessEqual(setup_timeout(1000000),43200)
        for bad in [True,0,float('nan'),86401]:
            with self.assertRaises(ValueError):setup_timeout(10,bad)
    def test_gate_rejects_unconfined_path_and_unfinished_setup(self):
        for path in [ROOT,ROOT/'.test-results',ROOT/'.test-results/../outside']:
            with self.assertRaises(ValueError):gate_options(path,ROOT,2)
        with self.assertRaisesRegex(ValueError,'before actual setup'):wait_for_measurement(self.folder/'gate',ROOT,self.folder,{},SimpleNamespace(pid=3),clock=self.clock,pause=self.pause)
    def test_gate_requires_matching_nonce_pid_and_timing_action(self):
        folder=self.folder/'gate';step=[0]
        def signal(seconds):
            self.pause(seconds);ready_path=next(folder.glob('*/ready.json'));ready=json.loads(ready_path.read_text());step[0]+=1
            signal={'nonce':ready['nonce'],'serverPid':3,'action':'start-measurement'}
            if step[0]==1:signal['nonce']='stale'
            elif step[0]==2:signal['serverPid']=4
            elif step[0]==3:signal['action']='approve-release'
            Path(ready['releasePath']).write_text(json.dumps(signal))
        proof=wait_for_measurement(folder,ROOT,self.folder,{'libraryScan':'complete','identity':{'dllSha256':'a'*64}},SimpleNamespace(pid=3,poll=lambda:None),timeout=3,clock=self.clock,pause=signal)
        self.assertTrue(proof['passed']);self.assertEqual(len(proof['rejectedSignals']),3);self.assertEqual(step[0],4)
    def test_gate_times_out_or_stops_when_owned_server_exits(self):
        summary={'libraryScan':'complete','identity':{}}
        with self.assertRaises(TimeoutError):wait_for_measurement(self.folder/'gate',ROOT,self.folder,summary,SimpleNamespace(pid=3,poll=lambda:None),timeout=.5,clock=self.clock,pause=self.pause)
        with self.assertRaises(RuntimeError):wait_for_measurement(self.folder/'gate',ROOT,self.folder,summary,SimpleNamespace(pid=3,poll=lambda:1),timeout=1,clock=self.clock,pause=self.pause)
        self.assertFalse((self.folder/'measurement-gate.json').exists())

if __name__=='__main__':unittest.main(verbosity=2)

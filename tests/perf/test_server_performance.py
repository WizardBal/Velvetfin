"""Native-counter proof and adversarial server measurement validation."""
from datetime import datetime, timezone
from pathlib import Path
import copy,json,os,subprocess,sys,tempfile,time,unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'tools'))
from release_evidence import ROOT,capture_inputs,write_receipt
from test_result_receipt import ReceiptResult
sys.path.insert(0,str(ROOT/'tools/rig'))
from server_performance import ProcessSampler,summarize,_index

def samples():
    return [{'epochMs':1000+i*100,'monotonicSeconds':10+i*.1,'pid':123,'creationFileTime':'12345','cpuMs':i*10,'workingSetBytes':40000000,'privateBytes':50000000,'peakWorkingSetBytes':60000000} for i in range(4)]

class Measurements(unittest.TestCase):
    def test_saved_logo_recovery_rejects_an_old_idle_task_result(self):
        from recovery import seed,verify
        with tempfile.TemporaryDirectory(dir=ROOT/'.test-results',prefix='logo-state-recovery-') as temporary:
            data=Path(temporary);record=seed(data,'logo-state-future')
            (data/'stdout.log').write_text('Loaded plugin: Velvetfin 1.2.0.20\n',encoding='utf-8')
            identity={'Key':'VelvetfinEnglishLogos','Id':'owned-task'}
            task={**identity,'State':'Idle','LastExecutionResult':{**identity,'Status':'Completed',
                  'StartTimeUtc':'2001-01-01T00:00:00Z','EndTimeUtc':'2001-01-01T00:00:01Z'}}
            class Api:
                def call(self,method,route,body=None):
                    if method=='POST':return 204,b'',{}
                    if route=='/ScheduledTasks':return 200,json.dumps([task]).encode(),{}
                    if route=='/ScheduledTasks/owned-task':return 200,json.dumps(task).encode(),{}
                    return 200,b'{}',{}
            with patch('time.sleep'):
                result=verify(data,record,Api(),
                              restart_with_settings=lambda *_: self.fail('logo task recovery attempted to restart Jellyfin'))
            self.assertFalse(result['passed'])
            self.assertEqual(result['behaviours'],[])
            self.assertTrue(any('new English Logos task completion' in failure for failure in result['failures']))

    def test_saved_logo_recovery_reads_its_real_owned_manifest_slot_on_this_host(self):
        from recovery import seed,verify
        for preserve in (True,False):
            with self.subTest(preserve=preserve),tempfile.TemporaryDirectory(dir=ROOT/'.test-results',prefix='logo-state-recovery-') as temporary:
                data=Path(temporary);record=seed(data,'logo-state-future')
                (data/'stdout.log').write_text('Loaded plugin: Velvetfin 1.2.0.20\n',encoding='utf-8')
                identity={'Key':'VelvetfinEnglishLogos','Id':'owned-task'}
                task={**identity,'State':'Idle','LastExecutionResult':None}
                class Api:
                    def call(self,method,route,body=None):
                        if route=='/ScheduledTasks':return 200,json.dumps([task]).encode(),{}
                        if method=='POST' and route=='/ScheduledTasks/Running/owned-task':
                            started=datetime.now(timezone.utc).isoformat()
                            if not preserve:(data/'data/velvetfin/english-logos.json').write_bytes(b'{}')
                            self.execution={**task,'LastExecutionResult':{**identity,'Status':'Completed',
                                            'StartTimeUtc':started,'EndTimeUtc':datetime.now(timezone.utc).isoformat()}}
                            return 204,b'',{}
                        if route=='/ScheduledTasks/owned-task':return 200,json.dumps(self.execution).encode(),{}
                        return 200,b'{}',{}
                result=verify(data,record,Api(),
                              restart_with_settings=lambda *_: self.fail('logo task recovery attempted to restart Jellyfin'))
                self.assertEqual(result['passed'],preserve,result['failures'])
                self.assertEqual(result['behaviours'],['VF-0401'] if preserve else [])
                observed=next(row for row in result['observations'] if row.get('path')=='data/velvetfin/english-logos.json')
                self.assertEqual(observed['before'],observed['after'])
                self.assertTrue(next(row for row in result['checks'] if row['name']=='new English Logos task completion')['passed'])
                self.assertEqual(next(row for row in result['checks'] if row['name']=='legacy logo state bytes after task')['passed'],preserve)
    def test_actual_intervals_use_bracketing_cumulative_cpu_not_a_claimed_percentage(self):
        result=summarize(samples(),1050,1250)
        self.assertEqual(result['sampleCount'],4);self.assertEqual(result['cpuMs'],30);self.assertAlmostEqual(result['averageCpuPercentOfOneCore'],10);self.assertGreater(result['sampledIntervalMs'],200)
    def test_unbracketed_or_reversed_browser_intervals_are_rejected(self):
        for start,end in [(900,1200),(1100,1400),(1200,1100)]:
            with self.assertRaises(ValueError):summarize(samples(),start,end)
    def test_reused_pid_or_process_identity_cannot_mix_counters(self):
        rows=samples();rows[2]['creationFileTime']='different'
        with self.assertRaisesRegex(ValueError,'different processes'):summarize(rows,1050,1250)
    def test_reversed_native_cpu_and_clock_counters_are_rejected(self):
        for key,value in [('cpuMs',-1),('epochMs',1000),('monotonicSeconds',9)]:
            rows=samples();rows[2][key]=value
            with self.assertRaisesRegex(ValueError,'monotonic'):summarize(rows,1050,1250)
    def test_unavailable_nan_and_boolean_counters_never_become_zero(self):
        for value in [None,float('nan'),True]:
            rows=samples();rows[1]['privateBytes']=value
            with self.assertRaisesRegex(ValueError,'unavailable or invalid'):summarize(rows,1050,1250)
    def test_index_status_and_payload_injection_are_actually_observed(self):
        class Api:
            calls=0
            def call(self,method,route):
                self.calls+=1;return 200,b'<html><script src="/web/velvetfin/boot.js"></script></html>',{}
        api=Api();result=_index(api,100)
        self.assertEqual(api.calls,100);self.assertEqual(len(result['samples']),100);self.assertTrue(all(row['injected'] for row in result['samples']));self.assertGreater(result['p95Ms'],0)
        api.call=lambda method,route:(503,b'unavailable',{})
        with self.assertRaisesRegex(RuntimeError,'503'):_index(api,1)
    @unittest.skipUnless(os.name=='nt','Windows native counter integration is host-specific')
    def test_real_owned_child_allocation_and_cpu_are_measured(self):
        script="import sys,time,hashlib\nspace=bytearray(b'x')*(24*1024*1024)\nprint('READY',flush=True)\nsys.stdin.readline()\nend=time.monotonic()+.8\nwhile time.monotonic()<end: hashlib.sha256(space).digest()\nprint('DONE',flush=True)\nsys.stdin.readline()\n"
        process=subprocess.Popen([sys.executable,'-u','-c',script],stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
        sampler=None
        with tempfile.TemporaryDirectory(prefix='server-counter-selftest-',dir=ROOT/'.test-results') as temporary:
            try:
                self.assertEqual(process.stdout.readline().strip(),'READY');sampler=ProcessSampler(process,Path(temporary),interval=.05);sampler.start();started=time.time_ns()/1000000
                process.stdin.write('GO\n');process.stdin.flush();self.assertEqual(process.stdout.readline().strip(),'DONE');ended=time.time_ns()/1000000;sampler.stop()
                self.assertFalse(sampler.errors);result=summarize(sampler.samples,started,ended)
                self.assertGreater(result['cpuMs'],0);self.assertGreater(result['maxWorkingSetBytes'],20*1024*1024);self.assertGreater(result['maxPrivateBytes'],20*1024*1024);self.assertEqual(result['first']['pid'],process.pid)
                self.assertEqual(len((Path(temporary)/'server-process-samples.jsonl').read_text(encoding='utf-8').splitlines()),len(sampler.samples))
            finally:
                if sampler:sampler.stop()
                if process.poll() is None:
                    process.stdin.write('EXIT\n');process.stdin.flush()
                    try:process.wait(timeout=5)
                    except subprocess.TimeoutExpired:process.terminate();process.wait(timeout=5)
                for stream in [process.stdin,process.stdout,process.stderr]:stream.close()

if __name__=='__main__':
    inputs=[Path(__file__),ROOT/'tools/test_server_performance.py',ROOT/'tools/rig/server_performance.py',ROOT/'tools/rig/recovery.py',ROOT/'tools/release_evidence.py',ROOT/'tools/test_result_receipt.py'];consumed=capture_inputs(inputs)
    result=unittest.TextTestRunner(verbosity=2,resultclass=ReceiptResult).run(unittest.defaultTestLoader.loadTestsFromTestCase(Measurements))
    passed=result.wasSuccessful() and capture_inputs(inputs)==consumed
    write_receipt(ROOT/'.test-results/server-performance-tooling-verification.json',{'passed':passed,'tests':result.records,'consumed_inputs':consumed})
    raise SystemExit(0 if passed else 1)

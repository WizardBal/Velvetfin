"""Short-run aggregation cannot turn missing or repeated measurements into proof."""
import json,tempfile,unittest
from pathlib import Path
from rig.validate_preflight import measured_jobs
from release_evidence import ROOT


class ShortPreflight(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory(dir=ROOT/'.test-results');self.root=Path(self.temp.name)
        self.identity={'version':'1.2.0.20','sourceSha256':'a'*64,'dllSha256':'b'*64,'zipSha256':'c'*64};self.jobs=[];self.programs=[]
        for index,(job,profiles,lane) in enumerate([('12.2-performance-small',['small-lan'],'performance'),('12.2-performance-large',['large-lan','large-slow-nas'],'performance'),('12.2-leaks',[],'leaks')]):
            directory=self.root/'.test-results/rig-receipts'/('run-'+str(index));(directory/'journeys').mkdir(parents=True)
            (directory/'run-summary.json').write_text(json.dumps({'releaseEligible':True,'identity':self.identity,'pluginDllSha256':self.identity['dllSha256'],'pluginZipSha256':self.identity['zipSha256']}))
            (directory/'offline-receipt.json').write_text(json.dumps({'passed':True,'sampleCount':2}))
            rows=[{'name':profile+str(cpu),'passed':True,'measurement':{'profile':profile,'cpuThrottle':cpu}} for profile in profiles for cpu in [1,4,6]]
            observation={'results':rows} if lane=='performance' else {'phases':[{'name':phase,'passed':True} for phase in ['home-details-back','customize-open-close','account-switch','mixed-navigation']]}
            program=directory/'journeys/program-receipt.json';program.write_text(json.dumps({'records':[{'name':lane,'status':'pass','observations':observation}]}));self.programs.append(program)
            if lane=='performance':(directory/'journeys/performance-receipt.json').write_text(json.dumps({'results':rows}))
            self.jobs.append({'job':job,'passed':True,'receiptDirectory':str(directory)})
    def tearDown(self):self.temp.cleanup()
    def test_complete_unique_actual_job_records_extract_without_claiming_release_matrix(self):
        grouped,inputs=measured_jobs(self.root,{'independentMeasuredJobs':self.jobs},self.identity)
        self.assertEqual(len(grouped['performance']),9);self.assertEqual(len(grouped['leaks']),4);self.assertEqual(len(inputs),11)
        self.assertTrue(all(row.get('rawEvidence') and row.get('summaryEvidence') for row in grouped['performance']))
    def test_missing_or_duplicate_measured_jobs_reject(self):
        for jobs in [self.jobs[:2],[self.jobs[0],self.jobs[0],self.jobs[2]]]:
            with self.assertRaises(ValueError):measured_jobs(self.root,{'independentMeasuredJobs':jobs},self.identity)
    def test_an_old_leak_phase_cannot_substitute_for_mixed_navigation(self):
        path=self.programs[2];program=json.loads(path.read_text())
        program['records'][0]['observations']['phases'][-1]['name']='account-switch'
        path.write_text(json.dumps(program))
        with self.assertRaisesRegex(ValueError,'every actual leak phase once'):
            measured_jobs(self.root,{'independentMeasuredJobs':self.jobs},self.identity)
    def test_mobile_scroll_must_match_the_actual_program(self):
        path=self.programs[1];program=json.loads(path.read_text());observation=program['records'][0]['observations']
        observation['mobileScroll']=[{'cpu':1,'passed':False}]
        path.write_text(json.dumps(program))
        raw=path.parent/'performance-receipt.json'
        raw.write_text(json.dumps({**observation,'mobileScroll':[{'cpu':1,'passed':True}]}))
        with self.assertRaisesRegex(ValueError,'mobile scroll differ'):
            measured_jobs(self.root,{'independentMeasuredJobs':self.jobs},self.identity)
    def test_repeated_profile_or_failed_real_program_cannot_fill_a_missing_cpu_slot(self):
        path=self.programs[0];program=json.loads(path.read_text());program['records'][0]['observations']['results'][1]['measurement']['cpuThrottle']=1;path.write_text(json.dumps(program))
        (path.parent/'performance-receipt.json').write_text(json.dumps({'results':program['records'][0]['observations']['results']}))
        with self.assertRaisesRegex(ValueError,'nine'):measured_jobs(self.root,{'independentMeasuredJobs':self.jobs},self.identity)
        program['records'][0]['status']='fail';path.write_text(json.dumps(program))
        with self.assertRaisesRegex(ValueError,'failed'):measured_jobs(self.root,{'independentMeasuredJobs':self.jobs},self.identity)


if __name__=='__main__':unittest.main()

"""Adversarial checks for actual PNG comparison and deliberate screenshot approval."""
from pathlib import Path
import hashlib,json,shutil,subprocess,tempfile,unittest
from unittest.mock import patch
import screenshots
from release_evidence import ROOT,sha256
from test_result_receipt import ReceiptResult

class Screenshots(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory(prefix='screenshot-selftest-',dir=ROOT/'.test-results')
        self.out=Path(self.temp.name);self.baseline=self.out/'approved/approved-set.json'
        self.identity={'version':'1.2.0.20','sourceSha256':'a'*64,'dllSha256':'b'*64,'zipSha256':'c'*64}
        self.patches=[patch.object(screenshots,'OUT',self.out),patch.object(screenshots,'BASELINE',self.baseline),patch.object(screenshots,'identity',return_value=self.identity),patch.object(screenshots,'freshness',return_value=[])]
        for item in self.patches:item.start()
        self.addCleanup(self.temp.cleanup)
        for item in self.patches:self.addCleanup(item.stop)
        self.archive=self.out/'fixture.zip';self.archive.write_bytes(b'isolated archive identity fixture')
        self.directory=self.out/'rig-receipts/run-1';self.image=self.directory/'journeys/chromium-desktop-1/J-01-complete.png';self.image.parent.mkdir(parents=True)
        self.png(self.image)
        screenshots.save(self.directory/'run-summary.json',{'runtimeVersion':'12.2','releaseEligible':True,'pluginZipSha256':self.identity['zipSha256'],'pluginDllSha256':self.identity['dllSha256'],'sealedCandidateIdentity':self.identity})
        self.program()
        screenshots.save(self.out/'rig-verification.json',{'tests':[{'name':'12.2/chromium/desktop/1/J-01','journey':'J-01','passed':True,'artifact':(self.directory/'journeys/program-receipt.json').relative_to(ROOT).as_posix()}]})
    def png(self,path,width=100,height=100,changed=0):
        script="const fs=require('node:fs'),{PNG}=require(process.argv[1]);const p=new PNG({width:Number(process.argv[3]),height:Number(process.argv[4])});p.data.fill(255);for(let i=0;i<Number(process.argv[5]);i++){p.data[i*4+1]=0;p.data[i*4+2]=0;}fs.writeFileSync(process.argv[2],PNG.sync.write(p));"
        subprocess.run(['node','-e',script,str(ROOT/'tools/screenshot_pixels.cjs'),str(path),str(width),str(height),str(changed)],check=True,capture_output=True)
    def program(self):
        screenshots.save(self.directory/'journeys/program-receipt.json',{'records':[{'name':'chromium/desktop/1/J-01','status':'pass','observations':{'journey':'J-01','steps':[{'name':'complete','screenshot':{'path':str(self.image),'sha256':sha256(self.image)}}]}}]})
    def prepare(self):return screenshots.prepare(self.archive)
    def approve(self,folder,review):screenshots.approve(folder,review,sha256(folder/'review.json'),'Reviewer',self.archive)
    def test_normal_execution_cannot_approve_a_new_image(self):
        # proves: VF-0400
        folder,review=self.prepare();self.assertFalse(review['entries'][0]['passed']);self.assertFalse(self.baseline.exists())
        screenshots.publish(folder,review,self.archive)
        receipt=screenshots.read(self.out/'screenshot-verification.json')
        self.assertFalse(receipt['passed']);self.assertTrue(receipt['approval_gaps']);self.assertIn(sha256(folder/'review.json'),(folder/'index.html').read_text(encoding='utf-8'))
    def test_exact_explicit_approval_enables_only_the_reviewed_images(self):
        # proves: VF-0400
        folder,review=self.prepare();self.approve(folder,review);screenshots.publish(folder,review,self.archive)
        self.assertTrue(screenshots.read(self.out/'screenshot-verification.json')['passed'])
        _,again=self.prepare();self.assertEqual(again['entries'][0]['status'],'unchanged');self.assertTrue(again['entries'][0]['passed'])
    def test_wrong_digest_or_missing_person_cannot_approve(self):
        folder,review=self.prepare()
        with self.assertRaisesRegex(ValueError,'digest'):screenshots.approve(folder,review,'0'*64,'Reviewer',self.archive)
        with self.assertRaisesRegex(ValueError,'Name'):screenshots.approve(folder,review,sha256(folder/'review.json'),' ',self.archive)
        self.assertFalse(self.baseline.exists())
    def test_changed_reviewed_image_cannot_be_approved(self):
        folder,review=self.prepare();(ROOT/review['entries'][0]['current']).write_bytes(b'tampered')
        with self.assertRaisesRegex(ValueError,'changed'):self.approve(folder,review)
        self.assertFalse(self.baseline.exists())
    def test_release_change_invalidates_an_existing_review(self):
        folder,review=self.prepare()
        with patch.object(screenshots,'identity',return_value={**self.identity,'sourceSha256':'d'*64}):
            with self.assertRaisesRegex(ValueError,'release changed'):self.approve(folder,review)
        self.assertFalse(self.baseline.exists())
    def test_modified_approved_baseline_is_rejected(self):
        folder,review=self.prepare();self.approve(folder,review)
        baseline=next(iter(screenshots.read(self.baseline)['entries'].values()));(ROOT/baseline['image']).write_bytes(b'tampered')
        with self.assertRaisesRegex(ValueError,'baseline bytes changed'):self.prepare()
    def test_changed_pixels_require_approval_and_keep_a_real_diff(self):
        # proves: VF-0400
        folder,review=self.prepare();self.approve(folder,review)
        self.png(self.image,changed=100);self.program();_,changed=self.prepare();entry=changed['entries'][0]
        self.assertFalse(entry['passed']);self.assertEqual(entry['comparison']['changedPixels'],100);self.assertTrue((ROOT/entry['diff']).is_file())
    def test_small_pixel_tolerance_and_dimension_changes_are_measured(self):
        folder,review=self.prepare();self.approve(folder,review)
        self.png(self.image,changed=1);self.program();_,small=self.prepare();self.assertTrue(small['entries'][0]['passed']);self.assertEqual(small['entries'][0]['comparison']['changedPixels'],1)
        self.png(self.image,width=101);self.program();_,resized=self.prepare();self.assertFalse(resized['entries'][0]['passed']);self.assertEqual(resized['entries'][0]['comparison']['reason'],'image dimensions changed')
    def test_a_missing_step_image_is_not_silently_omitted(self):
        self.image.unlink()
        with self.assertRaisesRegex(ValueError,'missing or changed'):self.prepare()
    def test_corrupt_new_png_cannot_be_presented_as_a_reviewable_image(self):
        self.image.write_bytes(b'not a PNG');self.program()
        with self.assertRaises(subprocess.CalledProcessError):self.prepare()
        self.assertFalse(self.baseline.exists())
    def test_unselected_diagnostic_runs_cannot_change_the_review(self):
        screenshots.save(self.out/'rig-verification.json',{'tests':[]})
        folder,review=self.prepare();self.assertEqual(review['entries'],[])
        with self.assertRaisesRegex(ValueError,'empty'):self.approve(folder,review)
    def test_a_selected_journey_with_no_steps_is_a_failure(self):
        program=self.directory/'journeys/program-receipt.json';data=screenshots.read(program);data['records'][0]['observations']['steps']=[];screenshots.save(program,data)
        with self.assertRaisesRegex(ValueError,'no retained screenshot steps'):self.prepare()
    def test_a_selected_missing_program_cannot_disappear_from_the_denominator(self):
        (self.directory/'journeys/program-receipt.json').unlink()
        with self.assertRaisesRegex(ValueError,'lack retained screenshot programs'):self.prepare()
    def test_retained_images_must_stay_inside_workspace_test_evidence(self):
        with tempfile.TemporaryDirectory(prefix='screenshot-escape-selftest-',dir=ROOT) as temporary:
            directory=Path(temporary);image=directory/'journeys/escape.png';image.parent.mkdir();self.png(image)
            with self.assertRaisesRegex(ValueError,'missing or changed'):screenshots.retained(directory,{'path':str(image),'sha256':sha256(image)})

if __name__=='__main__':
    inputs=[Path(__file__),ROOT/'tools/screenshots.py',ROOT/'tools/screenshot_pixels.cjs',ROOT/'tools/test-deps/package-lock.json']
    from release_evidence import write_receipt,capture_inputs
    consumed=capture_inputs(inputs)
    result=unittest.TextTestRunner(verbosity=2,resultclass=ReceiptResult).run(unittest.defaultTestLoader.loadTestsFromTestCase(Screenshots))
    passed=result.wasSuccessful() and capture_inputs(inputs)==consumed
    write_receipt(ROOT/'.test-results/screenshot-tooling-verification.json',{'passed':passed,'tests':result.records,'consumed_inputs':consumed})
    raise SystemExit(0 if passed else 1)

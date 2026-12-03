"""Only actual successful Node test events may establish behavior execution."""
import json
from pathlib import Path
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]


class RuntimeEvidence(unittest.TestCase):
    # proves: VF-0410
    def test_unexecuted_skipped_failed_and_unrelated_annotations_are_not_passes(self):
        with tempfile.TemporaryDirectory(prefix='node-evidence-', dir=ROOT / '.test-results') as temporary:
            directory = Path(temporary)
            test = directory / 'events.cjs'
            test.write_text("""const {test}=require('node:test');
// proves: VF-0040
test('actual success',()=>{});
// proves: VF-0054
test('actual failure',()=>{throw Error('expected control');});
test.skip('VF-0041 skipped',()=>{});
test.todo('VF-0042 todo',()=>{});
// proves: VF-0055
if(false) test('never registered',()=>{});
// proves: VF-0056
const unrelated=1;
test('outside annotation scope',()=>{});
test('VF-0057 name is explicit',()=>{});
""", encoding='utf-8', newline='\n')
            reporter = (ROOT / 'tools/report_test_results.cjs').as_uri()
            result = subprocess.run(['node', '--test', '--test-reporter=' + reporter, str(test)],
                cwd=ROOT, capture_output=True, text=True, encoding='utf-8')
            self.assertNotEqual(result.returncode, 0)
            document = json.loads(result.stdout)
            self.assertFalse(document['passed'])
            passed = {bid for item in document['tests'] if item['passed'] for bid in item['behaviours']}
            self.assertEqual(passed, {'VF-0040', 'VF-0057'})
            self.assertFalse(any(item['name'] == 'never registered' for item in document['tests']))
            failed = next(item for item in document['tests'] if item['name'] == 'actual failure')
            self.assertEqual(failed['behaviours'], ['VF-0054'])
            self.assertFalse(failed['passed'])


if __name__ == '__main__':
    unittest.main()

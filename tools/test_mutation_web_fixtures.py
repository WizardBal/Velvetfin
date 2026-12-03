"""C# mutation must provision the same four web distributions as the server gate."""
import hashlib
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from mutation.web_fixtures import provision_web_fixtures

ROOT = Path(__file__).resolve().parents[1]


class MutationBrowserFixture(unittest.TestCase):
    def test_browser_fixture_executes_active_branches_and_reports_counters(self):
        suite = 'tests/browser/check_mutation_fixture.cjs'
        reporter = (ROOT / 'tools/report_test_results.cjs').as_uri()
        result = subprocess.run(['node', '--test', f'--test-reporter={reporter}', suite],
                                cwd=ROOT, capture_output=True, text=True, encoding='utf-8', timeout=90)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        report = json.loads(result.stdout)
        self.assertTrue(report['passed'])
        self.assertEqual(len(report['tests']), 5)
        for test in report['tests']:
            self.assertEqual(test['file'], suite)
            self.assertTrue(test['passed'] and not test['skipped'] and not test['todo'], test['name'])


class MutationWebFixtures(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.source=Path(self.temp.name)/'source'
        self.target=Path(self.temp.name)/'launch'
        self.target.mkdir()
        servers=[];hashes={};self.paths=[]
        for version in ('12.0','12.1','12.2','12.3'):
            runtime='.test-results/rig-runtime-'+version+('' if version=='12.2' else '/jellyfin')
            servers.append({'minor':version,'channel':'stable','required':True,'runtime':runtime})
            for name in ('index.html','main.jellyfin.bundle.js'):
                relative=runtime+'/jellyfin-web/'+name
                path=self.source/relative;path.parent.mkdir(parents=True,exist_ok=True)
                payload=(version+' '+name).encode();path.write_bytes(payload)
                hashes[relative]=hashlib.sha256(payload).hexdigest();self.paths.append(relative)
        registry=self.source/'tools/rig/runtime-registry.json';registry.parent.mkdir(parents=True)
        registry.write_text(json.dumps({'servers':servers}),encoding='utf-8')
        receipt=self.source/'.test-results/server-verification.json'
        receipt.write_text(json.dumps({'passed':True,'hashes':hashes}),encoding='utf-8')
        self.hashes=hashes

    def test_copies_four_fixture_versions_to_launch_environment_root(self):
        result=provision_web_fixtures(self.source,self.target)
        manifest=json.loads((self.target/'.test-results/mutation-web-fixtures.json').read_text(encoding='utf-8'))
        self.assertEqual(result,self.hashes)
        self.assertEqual(manifest,{'schema':'mutation-web-fixtures/v1','fixtures':self.hashes})
        for relative in self.paths:
            self.assertEqual((self.target/relative).read_bytes(),(self.source/relative).read_bytes())

    def test_missing_or_stale_fixture_rejects_campaign(self):
        for relative in self.paths:
            with self.subTest(relative=relative):
                file=self.source/relative;original=file.read_bytes();file.unlink()
                with self.assertRaisesRegex(ValueError,'missing or stale server web fixture'):
                    provision_web_fixtures(self.source,self.target)
                file.write_bytes(original)
        (self.source/self.paths[-1]).write_bytes(b'wrong')
        with self.assertRaisesRegex(ValueError,'missing or stale server web fixture'):
            provision_web_fixtures(self.source,self.target)

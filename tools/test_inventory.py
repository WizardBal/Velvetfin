"""Inventory gate regressions in isolated repositories; never edit real tests."""
from contextlib import redirect_stderr, redirect_stdout
import io
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

import check_inventory as gate
from release_evidence import ROOT, sha256, write_receipt


class InventoryTests(unittest.TestCase):
    def setUp(self):
        fixture_parent = Path(__file__).resolve().parents[1] / '.test-results/inventory-fixtures'
        fixture_parent.mkdir(parents=True, exist_ok=True)
        self.temp = tempfile.TemporaryDirectory(prefix='velvetfin-inventory-', dir=fixture_parent)
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.inventory = self.root / 'plugin/tests/behaviours.yaml'
        self.checklist = self.inventory.with_name('manual-checklist.md')
        self.inventory.parent.mkdir(parents=True)
        project = self.root / 'plugin/src/Jellyfin.Plugin.Velvetfin/Jellyfin.Plugin.Velvetfin.csproj'
        project.parent.mkdir(parents=True)
        project.write_text('<Project><PropertyGroup><Version>1.2.0.20</Version></PropertyGroup></Project>', encoding='utf-8')
        self.rows = []
        for phase, count in [(0, 8), (1, 12), (2, 13), (3, 8), (4, 12), (5, 6)]:
            for number in range(1, count + 1):
                self.rows.append(dict(id=f'VF-{len(self.rows)+1:04d}', area='fixture', given='A fixture exists.',
                                      when='The gate is run.', then='The declaration is found.', level='unit',
                                      risk='low', since='1.2.0.20', source=f'review:Part A {phase}.{number}'))
        self.write('tools/check_fixture.cjs', '\n'.join('// proves: ' + row['id'] for row in self.rows))
        self.save()

    def write(self, relative, text):
        path = self.root / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding='utf-8', newline='\n')

    def save(self):
        self.inventory.write_text(json.dumps(dict(schema_version=1, id_prefix='VF-', behaviours=self.rows)), encoding='utf-8')

    def run_gate(self):
        receipt = self.root / '.test-results/inventory.json'
        with patch.multiple(gate, ROOT=self.root, INVENTORY=self.inventory, CHECKLIST=self.checklist), \
             patch.object(sys, 'argv', ['check_inventory.py', '--receipt', str(receipt)]), \
             redirect_stdout(io.StringIO()), redirect_stderr(io.StringIO()):
            result = gate.main()
        return result, json.loads(receipt.read_text(encoding='utf-8')) if receipt.exists() else None

    def test_complete_declarations_are_bound_to_hashed_inputs(self):
        relocated = 'tests/unit/check_fixture.cjs'
        self.write(relocated, '// proves: VF-0001\n')
        rig_setup = 'tests/rig/test_runtime_selection.py'
        self.write(rig_setup, '# proves: VF-0002\n')
        code, report = self.run_gate()
        self.assertEqual(code, 0)
        self.assertTrue(report['passed'])
        self.assertTrue(report['test_evidence_is_not_a_pass_result'])
        self.assertIn('plugin/tests/behaviours.yaml', report['hashes'])
        self.assertIn('tools/check_fixture.cjs', report['hashes'])
        self.assertIn(relocated, report['hashes'])
        self.assertIn(relocated, {row['file'] for row in report['behaviors'][0]['evidence'] if row['level'] == 'unit'})
        self.assertIn(rig_setup, report['hashes'])
        self.assertIn(rig_setup, {row['file'] for row in report['behaviors'][1]['evidence'] if row['level'] == 'unit'})
        self.assertEqual(report['identity']['version'], '1.2.0.20')

    def test_named_xunit_cases_are_declared_at_the_unit_level(self):
        path = 'tests/server/SettingsTests.cs'
        self.write(path, '\n'.join((
            '[Fact(DisplayName = "VF-0001 VF-0002 Settings are filtered")]',
            '[InstalledWebFixturesTheory(DisplayName = "VF-0003 Official web fixtures")]',
            '[Fact(DisplayName = "Other label", Skip = "VF-9999")]',
            '[Other(DisplayName = "VF-9999")]',
            '// [Fact(DisplayName = "VF-9999")]',
        )))
        code, report = self.run_gate()
        self.assertEqual(code, 0)
        for index, line in enumerate((1, 1, 2)):
            self.assertIn(
                {'file': path, 'line': line, 'level': 'unit', 'evidence': 'test-name'},
                report['behaviors'][index]['evidence'],
            )

    def test_harness_is_unit_and_does_not_satisfy_high_risk_floor(self):
        # proves: VF-0326
        self.rows[0].update(risk='high', level='rig')
        self.save()
        self.write('plugin/harness/Fixture.cs', '// proves: VF-0001\n')
        code, report = self.run_gate()
        self.assertEqual(code, 1)
        self.assertEqual(report['high_risk_without_rig_or_browser'], ['VF-0001'])
        self.assertEqual({e['level'] for e in report['behaviors'][0]['evidence']}, {'unit'})
        self.write('tools/rig/fixture.py', '# proves: VF-0001\n')
        self.assertEqual(self.run_gate()[0], 0)

    def test_only_exact_interruption_control_is_declared_rig(self):
        self.rows[0]['risk'] = self.rows[1]['risk'] = 'high'
        self.save()
        self.write('tools/controls/installer_interruptions.py', '# proves: VF-0001\n')
        self.write('tools/controls/installer_interruptions_other.py', '# proves: VF-0002\n')
        code, report = self.run_gate()
        self.assertEqual(code, 1)
        self.assertTrue(report['test_evidence_is_not_a_pass_result'])
        self.assertEqual(report['high_risk_without_rig_or_browser'], ['VF-0002'])
        first = {e['file']: e['level'] for e in report['behaviors'][0]['evidence']}
        second = {e['file']: e['level'] for e in report['behaviors'][1]['evidence']}
        self.assertEqual(first['tools/controls/installer_interruptions.py'], 'rig')
        self.assertEqual(second['tools/controls/installer_interruptions_other.py'], 'unit')

    def test_real_browser_runner_is_qualified_but_dom_suite_is_unit(self):
        self.rows[0]['risk'] = 'high'
        self.save()
        self.write('tools/browser/fixture.cjs', '// proves: VF-0001\n')
        code, report = self.run_gate()
        self.assertEqual(code, 0)
        self.assertIn('browser', {e['level'] for e in report['behaviors'][0]['evidence']})

    def test_shipped_real_jellyfin_runner_and_browser_matrix_are_scanned(self):
        self.rows[0]['risk'] = self.rows[1]['risk'] = 'high'
        self.save()
        self.write('plugin/tools/rig/e2e/run.js', '// proves: VF-0001\n')
        self.write('tests/browser/run.cjs', '// proves: VF-0002\n')
        code, report = self.run_gate()
        self.assertEqual(code, 0)
        self.assertIn('rig', {e['level'] for e in report['behaviors'][0]['evidence']})
        self.assertIn('browser', {e['level'] for e in report['behaviors'][1]['evidence']})

    def test_manual_id_requires_visible_checklist_line(self):
        # proves: VF-0327
        self.rows[0]['level'] = 'manual'
        self.save()
        self.checklist.write_text('Mention VF-0001 in prose.\n', encoding='utf-8')
        code, report = self.run_gate()
        self.assertEqual(code, 1)
        self.assertEqual(report['manual_missing_checklist_line'], ['VF-0001'])
        self.checklist.write_text('- [ ] Device/version/receipt: VF-0001\n', encoding='utf-8')
        self.assertEqual(self.run_gate()[0], 0)

    def test_unknown_annotations_fail_but_example_strings_are_not_annotations(self):
        self.write('tools/check_unknown.cjs', '// proves: VF-9999\nconst example = "// proves: VF-9998";\n')
        code, report = self.run_gate()
        self.assertEqual(code, 1)
        self.assertEqual([x['id'] for x in report['unknown_ids_in_tests']], ['VF-9999'])

    def test_every_part_a_item_requires_its_own_mapping(self):
        self.rows[0]['source'] = 'review:Part A 0.2'
        self.save()
        code, report = self.run_gate()
        self.assertEqual(code, 1)
        self.assertEqual(report['part_a_unmapped'], ['0.1'])

    def test_only_old_name_and_automatic_logo_review_items_are_retired(self):
        import release_counts
        retired = {'1.1', '1.2', '1.3', '1.5', '1.6', '1.7'}
        self.rows=[row for row in self.rows if row['source'].removeprefix('review:Part A ') not in retired]
        self.write('tools/check_fixture.cjs', '\n'.join('// proves: ' + row['id'] for row in self.rows))
        self.save();code,report=self.run_gate()
        self.assertEqual(code,0)
        self.assertEqual(set(report['part_a_retired']),retired)
        self.assertEqual(set(report['part_a_retired']),release_counts.RETIRED_PART_A)
        self.assertEqual(set(report['part_a_items']),release_counts.PART_A)
        active = {'1.4', '1.8', '1.10'}
        self.rows=[row for row in self.rows if row['source'].removeprefix('review:Part A ') not in active]
        self.write('tools/check_fixture.cjs', '\n'.join('// proves: ' + row['id'] for row in self.rows))
        self.save();code,report=self.run_gate()
        self.assertEqual(code,1);self.assertEqual(set(report['part_a_unmapped']),active)

    def test_missing_test_is_uncovered_and_duplicate_id_is_schema_error(self):
        self.rows[0]['id'] = 'VF-0900'
        self.save()
        code, report = self.run_gate()
        self.assertEqual(code, 1)
        self.assertEqual(report['uncovered'], ['VF-0900'])
        self.rows[1]['id'] = 'VF-0900'
        self.save()
        self.assertEqual(self.run_gate()[0], 2)

    def test_bad_schema_shapes_return_validation_error(self):
        for payload in [[], None, {}, {'schema_version': 1, 'id_prefix': 'VF-', 'behaviours': {}},
                        {'schema_version': 1, 'id_prefix': 'VF-', 'behaviours': [{**self.rows[0], 'source': [42]}]},
                        {'schema_version': 1, 'id_prefix': 'VF-', 'behaviours': [{**self.rows[0], 'level': []}]},
                        {'schema_version': 1, 'id_prefix': 'VF-', 'behaviours': [{**self.rows[0], 'risk': {}}]}]:
            with self.subTest(payload=payload):
                self.inventory.write_text(json.dumps(payload), encoding='utf-8')
                self.assertEqual(self.run_gate()[0], 2)

    def endpoint_fixture(self):
        source = (Path(__file__).resolve().parents[1] / 'plugin/tools/rig/e2e/endpoint-corpus.js').read_text(encoding='utf-8')
        self.write('plugin/tools/rig/e2e/endpoint-corpus.js', source)
        for identifier in gate.case_ids('endpoint-faults'):
            self.rows.append({**self.rows[0], 'id': identifier, 'source': 'endpoint fixture', 'risk': 'high'})
        self.save()
        return source

    def test_endpoint_registry_declares_only_and_never_supplies_execution(self):
        self.endpoint_fixture()
        code, report = self.run_gate()
        self.assertEqual(code, 0)
        self.assertTrue(report['test_evidence_is_not_a_pass_result'])
        self.assertEqual(report['endpoint_registry_errors'], [])
        row = next(row for row in report['behaviors'] if row['id'] == 'VF-0150')
        self.assertEqual(row['status'], 'evidence-declared')
        self.assertIn('validated-generated-registry', [e['evidence'] for e in row['evidence']])
        self.assertNotIn('execution_passed', row)

    def test_endpoint_registry_rejects_invalid_or_missing_entries_and_generation(self):
        source = self.endpoint_fixture()
        changes = [
            source.replace("name:'settings',base:150", "name:'unknown',base:150", 1),
            source.replace("name:'settings',base:150", "name:'settings',base:154", 1),
            source.replace(next(line for line in source.splitlines(keepends=True) if "name:'settings',base:150" in line), '', 1),
            source.replace('variant<4;variant++', 'variant<3;variant++', 1),
        ]
        for changed in changes:
            with self.subTest(change=changes.index(changed)):
                self.write('plugin/tools/rig/e2e/endpoint-corpus.js', changed)
                code, report = self.run_gate()
                self.assertEqual(code, 1)
                self.assertTrue(report['endpoint_registry_errors'])
                self.assertIn('VF-0150', report['uncovered'])
        self.write('plugin/tools/rig/e2e/endpoint-corpus.js', source)
        self.rows = [row for row in self.rows if row['id'] != 'VF-0150']
        self.save()
        code, report = self.run_gate()
        self.assertEqual(code, 1)
        self.assertTrue(report['endpoint_registry_errors'])


class ReceiptResult(unittest.TextTestResult):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.tests = []

    def startTest(self, test):
        super().startTest(test)
        ids = {'test_harness_is_unit_and_does_not_satisfy_high_risk_floor': ['VF-0326'],
               'test_manual_id_requires_visible_checklist_line': ['VF-0327']}.get(test._testMethodName, [])
        self.tests.append({'name': test.id(), 'passed': False, 'behaviours': ids})

    def addSuccess(self, test):
        super().addSuccess(test)
        self.tests[-1]['passed'] = True


if __name__ == '__main__':
    result = unittest.TextTestRunner(resultclass=ReceiptResult).run(unittest.defaultTestLoader.loadTestsFromTestCase(InventoryTests))
    inputs = ['tools/check_inventory.py', 'tools/test_inventory.py', 'tools/release_evidence.py', 'tools/release_counts.py', 'tools/corpus_evidence.py']
    write_receipt(ROOT / '.test-results/inventory-selftests.json', {
        'passed': result.wasSuccessful(), 'tests': result.tests,
        'executed_behaviours': sorted({bid for test in result.tests if test['passed'] for bid in test['behaviours']}),
        'hashes': {name: sha256(ROOT / name) for name in inputs},
    })
    raise SystemExit(0 if result.wasSuccessful() else 1)

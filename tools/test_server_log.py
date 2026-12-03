"""Adversarial checks for the mandatory real-server warning scan."""
from pathlib import Path
from copy import deepcopy
import hashlib
import json
import sys
import tempfile
import unittest
from release_evidence import ROOT, capture_inputs, write_receipt
from test_result_receipt import ReceiptResult
sys.path.insert(0, str(ROOT / 'tools/rig'))
from server_log import scan, expected_rules


class NativeServerLog(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(dir=ROOT / '.test-results', prefix='server-log-test-')
        self.data = Path(self.temp.name)
        self.path = self.data / 'stdout.log'

    def tearDown(self):
        self.temp.cleanup()

    def run_log(self, lines, scenario='fresh'):
        self.path.write_text('\n'.join(lines) + '\n', encoding='utf-8')
        return scan(self.path, scenario=scenario, data=self.data)

    def log(self, level='INF', category='Jellyfin.Plugin.Velvetfin.Plugin', message='normal'):
        return f'[05:27:41.357] [{level}] [9] {category}: {message}'

    def logo_fixture(self, mode='404'):
        ident='a'*32; name='Actual owned title'; path=self.data/'metadata/actual.png'
        item={'id':ident,'Name':name,'IsLocked':False,'image':{'path':str(path),'sha256':'b'*64,'bytes':123},'stamp':str(path)+'|123','backups':[]}
        event={'action':'download:'+mode,'title':name,'at':'2026-10-25T11:00:01Z'}
        completed={'StartTimeUtc':'2026-10-25T11:00:00Z','EndTimeUtc':'2026-10-25T11:00:02Z','Status':'Completed','Key':'VelvetfinEnglishLogos','Id':'native-task'}
        before={'items':[item],'calls':[]};after={'items':[deepcopy(item)],'calls':[event],'state':{ident:{'Stamp':item['stamp'],'Result':'error','Checked':'2026-10-25T11:00:01Z'}}}
        record={'name':'chromium/desktop/1/J-20','status':'pass','observations':{'journey':'J-20','status':'pass','assertions':['visible','requests','state','console'],'server':{'logoVerdicts':{'before':before,'after':after,'completed':{'State':'Idle','Key':'VelvetfinEnglishLogos','Id':'native-task','LastExecutionResult':completed}}}}}
        program={'records':[record]};self.save_logo_fixture(program,[event])
        exception='System.Net.Http.HttpRequestException: Response status code does not indicate success: 404 (Not Found).' if mode=='404' else 'System.IO.InvalidDataException: The downloaded logo is not a readable image'
        warning=self.log('WRN','Jellyfin.Plugin.Velvetfin.Logos.EnglishLogosTask',"[Velvetfin] Couldn't check the logo of "+name).replace('[05:27:41.357]','[2026-10-25 05:00:01.000 -06:00]')
        return program,[event],[warning,exception,'   at actual native task method']

    def save_logo_fixture(self,program,calls):
        folder=self.data/'journeys';folder.mkdir(exist_ok=True)
        (folder/'program-receipt.json').write_text(json.dumps(program),encoding='utf-8')
        (self.data/'provider-calls.jsonl').write_text(''.join(json.dumps(row)+'\n' for row in calls),encoding='utf-8')

    def test_actual_input_bytes_and_multiline_warning_are_retained(self):
        lines=[self.log('WRN', message='[Velvetfin] unexpected'), 'System.Exception: raw exception', ' at actual method']
        result=self.run_log(lines)
        self.assertFalse(result['passed']);self.assertEqual(result['unexpected'][0]['lines'], lines)
        self.assertEqual(result['log']['sha256'],hashlib.sha256(self.path.read_bytes()).hexdigest())

    def test_native_warnings_do_not_excuse_production_warnings_or_errors(self):
        native=self.log('WRN','Microsoft.HealthChecks','native startup degraded')
        self.assertTrue(self.run_log([native,self.log()])['passed'])
        for level in ['WRN','ERR','FTL','CRT','UNKNOWN']:
            self.assertFalse(self.run_log([native,self.log(level)])['passed'],level)
        self.assertFalse(self.run_log([self.log('ERR','Native.Wrapper','[Velvetfin] failed')])['passed'])

    def test_fatal_and_critical_records_fail_for_every_category_with_the_original_stack(self):
        for category in ['Main','Native.Server','Jellyfin.Plugin.Velvetfin.Plugin']:
            for level in ['FTL','CRT']:
                with self.subTest(category=category,level=level):
                    fatal=[self.log(level,category,'Unhandled Exception'),
                           'System.ObjectDisposedException: Cannot access a disposed object.',
                           '   at Native.Server.OnConnectionClosed(Object sender, EventArgs e)']
                    result=self.run_log([self.log(),*fatal])
                    self.assertFalse(result['passed'])
                    self.assertEqual([row['level'] for row in result['records']],['INF',level])
                    self.assertEqual(len(result['unexpected']),1)
                    self.assertEqual(result['unexpected'][0]['lines'],fatal)
                    self.assertEqual(result['unexpected'][0]['category'],category)
                    self.assertEqual(result['unexpected'][0]['line'],2)
                    self.assertEqual(result['expected'],[])
                    self.assertEqual(result['log']['sha256'],hashlib.sha256(self.path.read_bytes()).hexdigest())

    def test_native_nonfatal_warnings_and_errors_keep_the_existing_owned_scope(self):
        for category in ['Main','Native.Server']:
            for level in ['WRN','ERR']:
                with self.subTest(category=category,level=level):
                    result=self.run_log([self.log(level,category,'native diagnostic'),self.log()])
                    self.assertTrue(result['passed'])
                    self.assertEqual([row['level'] for row in result['records']],['INF'])
                    self.assertEqual(result['unexpected'],[])

    def test_expected_logo_warning_requires_exact_scenario_category_message_and_once(self):
        rule=expected_rules('logo-state-future',self.data)[0]
        message='[Velvetfin] English logos state could not be read; its original file and all artwork are unchanged. Repair the state file before retrying.'
        warning=self.log('WRN',rule['category'],message)
        result=self.run_log([warning],'logo-state-future');self.assertTrue(result['passed']);self.assertTrue(result['expected'][0]['reason'])
        for lines,scenario in [([warning],'fresh'),([warning,warning],'logo-state-future'),([warning.replace('[WRN]','[ERR]')],'logo-state-future'),([warning+' extra'],'logo-state-future'),([warning.replace(rule['category'],'Other.Plugin')],'logo-state-future')]:
            self.assertFalse(self.run_log(lines,scenario)['passed'])

    def test_unreadable_settings_rule_is_bound_to_exact_owned_path(self):
        message="[Velvetfin] Couldn't read the original settings at "+str(self.data/'plugins/configurations/Jellyfin.Plugin.Velvetfin.xml')+': malformed; the original is preserved and saving is blocked until it is repaired'
        warning=self.log('WRN',message=message)
        self.assertTrue(self.run_log([warning],'current-config-truncated')['passed'])
        for changed in [warning.replace(str(self.data),'C:\\other'),warning.replace('Plugin:','PluginExtra:'),warning.replace('malformed;','malformed\nextra;')]:
            self.assertFalse(self.run_log([changed],'current-config-truncated')['passed'])

    def test_web_contract_warning_requires_exact_scope_and_one_occurrence(self):
        scenario='web-compatibility-fallback'
        warning=self.log('WRN','Jellyfin.Plugin.Velvetfin.Web.VelvetfinMiddleware',
                         '[Velvetfin] The installed jellyfin-web build is unsupported or could not be read; Velvetfin is leaving the standard web client unchanged')
        self.assertTrue(self.run_log([warning],scenario)['passed'])
        for lines,scope in [([self.log()],scenario),([warning,warning],scenario),([warning],'fresh'),
                            ([warning+' extra'],scenario),([warning.replace('[WRN]','[ERR]')],scenario)]:
            self.assertFalse(self.run_log(lines,scope)['passed'])

    def test_damaged_journal_requires_one_scoped_startup_warning_with_the_original_exception(self):
        scenario='current-config-damaged-journal'
        path=self.data/'plugins/configurations/Jellyfin.Plugin.Velvetfin.xml'
        message=f'[Velvetfin] Settings recovery at {path} requires repair; the original and journal are preserved'
        warning=self.log('WRN',message=message)
        exception='System.IO.InvalidDataException: The Velvetfin settings journal is empty'
        report=self.run_log([warning,exception],scenario)
        self.assertTrue(report['passed'])
        self.assertEqual([record['rule'] for record in report['expected']],['unreadable-owned-settings-journal'])
        for lines,actual_scenario in [([self.log()],scenario),([warning],scenario),([warning,exception],'fresh'),
                ([warning,exception,warning,exception],scenario),([warning+' extra',exception],scenario),
                ([warning.replace(str(self.data),'C:\\other'),exception],scenario),([warning.replace('[WRN]','[ERR]'),exception],scenario)]:
            self.assertFalse(self.run_log(lines,actual_scenario)['passed'])

    def test_settings_path_directory_requires_exact_initialize_warning_and_original_io_error(self):
        scenario='current-config-directory'
        path=self.data/'plugins/configurations/Jellyfin.Plugin.Velvetfin.xml'
        reason=f'A Velvetfin settings transaction path is a link or directory: {path}'
        warning=self.log('WRN',message=f"[Velvetfin] Couldn't initialize settings at {path}: {reason}")
        exception=f'System.IO.IOException: {reason}'
        report=self.run_log([warning,exception],scenario)
        self.assertTrue(report['passed'])
        self.assertEqual([record['rule'] for record in report['expected']],['blocked-owned-settings-initialization'])
        for lines,actual_scenario in [([self.log()],scenario),([warning],scenario),([warning,exception],'fresh'),
                ([warning,exception,warning,exception],scenario),([warning+' extra',exception],scenario),
                ([warning,exception.replace('IOException','InvalidDataException')],scenario)]:
            self.assertFalse(self.run_log(lines,actual_scenario)['passed'])

    def test_incomplete_missing_empty_invalid_utf8_or_unparsed_output_fails(self):
        self.assertFalse(scan(self.path,scenario='fresh',data=self.data)['passed'])
        for raw in [b'',b'no native log records',b'\xff',b'[Velvetfin] warning before any parsed record']:
            self.path.write_bytes(raw);self.assertFalse(scan(self.path,scenario='fresh',data=self.data)['passed'])

    def test_unparsed_owned_warning_after_an_info_record_cannot_hide_in_its_body(self):
        for line in ['[Velvetfin] warning in unknown format','[new-format] [WRN] Jellyfin.Plugin.Velvetfin.Plugin: warning']:
            result=self.run_log([self.log(),line])
            self.assertFalse(result['passed']);self.assertIn('Unparsed Velvetfin',result['errors'][0])

    def test_intentional_logo_warning_needs_its_actual_task_state_download_and_exception(self):
        for mode in ['404','corrupt']:
            program,calls,lines=self.logo_fixture(mode);result=self.run_log(lines)
            self.assertTrue(result['passed'],result);self.assertEqual(len(result['controlledEvidence']),2)
            self.assertEqual(result['expectedRules'][0]['maximum'],1)
            self.assertFalse(self.run_log([lines[0],'System.Exception: unrelated failure'])['passed'])
            self.assertFalse(self.run_log([lines[0].replace('[WRN]','[ERR]'),*lines[1:]])['passed'])

    def test_failed_journey_or_mismatched_actual_download_state_and_backup_cannot_excuse_warning(self):
        original,calls,lines=self.logo_fixture()
        changes=[lambda p:p['records'][0].update(status='fail'),
                 lambda p:p['records'][0]['observations'].update(assertions=['visible','requests','console']),
                 lambda p:p['records'][0]['observations']['server']['logoVerdicts']['after']['items'][0]['image'].update(sha256='c'*64),
                 lambda p:p['records'][0]['observations']['server']['logoVerdicts']['after']['items'][0].update(backups=[{'path':'new-orphan'}]),
                 lambda p:p['records'][0]['observations']['server']['logoVerdicts']['after']['state']['a'*32].update(Result='replaced'),
                 lambda p:p['records'][0]['observations']['server']['logoVerdicts']['after']['state']['a'*32].update(Checked='2026-10-25T12:00:00Z'),
                 lambda p:p['records'][0]['observations']['server']['logoVerdicts']['completed']['LastExecutionResult'].update(Id='other-task'),
                 lambda p:p['records'][0]['observations']['server']['logoVerdicts']['before']['items'][0]['image'].update(path=str(self.data.parent/'foreign.png'))]
        for change in changes:
            program=deepcopy(original);change(program);self.save_logo_fixture(program,calls)
            self.assertFalse(self.run_log(lines)['passed'],change)
        self.save_logo_fixture(original,[{**calls[0],'action':'download:valid'}]);self.assertFalse(self.run_log(lines)['passed'])
        self.save_logo_fixture(original,[{**calls[0],'at':'2026-10-25T12:00:00Z'}]);self.assertFalse(self.run_log(lines)['passed'])

    def test_duplicate_journey_record_cannot_manufacture_a_second_expected_warning(self):
        program,calls,lines=self.logo_fixture();program['records'].append(deepcopy(program['records'][0]));self.save_logo_fixture(program,calls)
        result=self.run_log(lines+lines)
        self.assertFalse(result['passed']);self.assertEqual(result['expectedRules'][0]['maximum'],1)

    def test_warning_must_have_actual_aware_timestamp_inside_exact_completed_task(self):
        program,calls,lines=self.logo_fixture()
        for stamp in ['2026-10-25 05:00:03.000 -06:00','2026-10-24 05:00:01.000 -06:00','2026-10-25 05:00:01.000','05:00:01.000','unreadable']:
            self.assertFalse(self.run_log([lines[0].replace('2026-10-25 05:00:01.000 -06:00',stamp),*lines[1:]])['passed'],stamp)
        for target,key in [(calls[0],'at'),(program['records'][0]['observations']['server']['logoVerdicts']['completed']['LastExecutionResult'],'StartTimeUtc')]:
            old=target[key];target[key]=old.removesuffix('Z');self.save_logo_fixture(program,calls);self.assertFalse(self.run_log(lines)['passed']);target[key]=old

    def test_warning_cannot_consume_a_different_task_interval_or_reuse_its_operation(self):
        program,calls,lines=self.logo_fixture();second=deepcopy(program['records'][0]);second['name']='chromium/desktop/2/J-20'
        verdict=second['observations']['server']['logoVerdicts'];verdict['before']['calls']=deepcopy(calls)
        event={**calls[0],'at':'2026-10-25T12:00:01Z'};calls.append(event);verdict['after']['calls']=deepcopy(calls)
        verdict['after']['state']['a'*32]['Checked']=event['at'];verdict['completed']['LastExecutionResult'].update(StartTimeUtc='2026-10-25T12:00:00Z',EndTimeUtc='2026-10-25T12:00:02Z')
        program['records'].append(second);self.save_logo_fixture(program,calls)
        self.assertFalse(self.run_log(lines+lines)['passed'])
        second_lines=[lines[0].replace('05:00:01.000','06:00:01.000'),*lines[1:]]
        self.assertTrue(self.run_log(lines+second_lines)['passed'])

    def test_retained_artifacts_use_the_original_owned_path_without_reading_original_files(self):
        program,calls,lines=self.logo_fixture();self.run_log(lines)
        archive=self.data/'retained';(archive/'journeys').mkdir(parents=True)
        for name in ['stdout.log','provider-calls.jsonl','journeys/program-receipt.json']:
            (archive/name).write_bytes((self.data/name).read_bytes())
        result=scan(archive/'stdout.log',scenario='fresh',data=self.data)
        self.assertTrue(result['passed']);self.assertEqual(result['controlledEvidence'][0]['path'],'journeys/program-receipt.json')


if __name__=='__main__':
    files=[Path(__file__),ROOT/'tools/rig/server_log.py',ROOT/'tools/release_evidence.py',ROOT/'tools/test_result_receipt.py']
    before=capture_inputs(files)
    result=unittest.TextTestRunner(verbosity=2,resultclass=ReceiptResult).run(unittest.defaultTestLoader.loadTestsFromTestCase(NativeServerLog))
    passed=result.wasSuccessful() and not result.skipped and before==capture_inputs(files)
    write_receipt(ROOT/'.test-results/server-log-tooling-verification.json',{'passed':passed,'tests':result.records,'consumed_inputs':before})
    raise SystemExit(0 if passed else 1)

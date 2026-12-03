"""Reject invented backend-runtime qualification and stale observation bytes."""
import copy
import gzip
import io
import json
import os
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch
import sys
from backend_evidence import (_parallel_server_workload_errors, _server_index_errors, qualify_backend, server_performance_gaps,
                              settings_visibility_errors, validate_backend_references)
from release_evidence import ROOT,sha256
from test_result_receipt import ReceiptResult
from test_server_log_evidence import write_log_proof,PROVIDER_FILES
sys.path.insert(0,str(ROOT/'tools/rig'))
from server_performance import execute as execute_performance


class BackendEvidence(unittest.TestCase):
    def security_fixture(self):
        admin,restricted,allowed,forbidden=('a'*32,'b'*32,'c'*32,'d'*32)
        config='/Plugins/7ec9b8b8-51c5-4462-bad0-63ba142c905e/Configuration'
        original={'DefaultHiddenLibraries':'','HomeEnabled':True}
        actions=[(admin,'GET',config,200),(admin,'GET','/Library/VirtualFolders',200),
                 (restricted,'GET',f'/Users/{restricted}/Views',200),(admin,'POST',config,204),
                 (admin,'GET',config,200),(restricted,'GET','/Velvetfin/Settings',200),
                 (admin,'POST',config,204),(admin,'GET',config,200)]
        proof={'actors':{'admin':admin,'restricted':restricted},'original':original,'restored':copy.deepcopy(original),
               'folders':[{'Name':'Movies','ItemId':allowed},{'Name':'TV Shows','ItemId':forbidden}],
               'views':[allowed],'configured':{**original,'DefaultHiddenLibraries':f'{allowed},{forbidden}'},
               'defaultHidden':[allowed],
               'requests':[{'actor':who,'method':method,'route':route,'status':status} for who,method,route,status in actions]}
        row={'name':'restricted-settings','behaviours':['VF-0311'],'proof':proof}
        security={'name':'security','status':'pass','observations':{'observations':[row], 'behaviorIds':['VF-0310','VF-0311']}}
        self.security_program={'passed':True,'records':[security]}
        self.security_files={**{key:self.root/value for key,value in [('summary','run-summary.json'),('offline','offline-receipt.json'),
                             ('people','people.json'),('log','stdout.log'),('logProof','server-log-verification.json')]},
                             'receipt':self.root/'journeys/program-receipt.json',**{name:self.root/name for name in PROVIDER_FILES}}
        self.security_files['receipt'].parent.mkdir()
        for kind,value in [('summary',self.summary),('offline',{'passed':True,'sampleCount':1}),
                           ('people',{'users':{'admin':{'Id':admin},'one-library':{'Id':restricted}}})]:
            self.security_files[kind].write_text(json.dumps(value),encoding='utf-8')
        self.save_security_program(self.security_program)
        return proof

    def save_security_program(self,program):
        self.security_files['receipt'].write_text(json.dumps(program),encoding='utf-8')
        self.test={'name':'12.2.0/security/VF-0311','passed':True,'behaviours':['VF-0311'],
                   'backend_evidence':{key:{'path':path.relative_to(self.root).as_posix(),'sha256':sha256(path)} for key,path in self.security_files.items()}}

    def test_restricted_settings_replays_a_nonempty_owned_default_and_restoration(self):
        self.security_fixture()
        self.assertEqual(self.qualified(),(True,[]))
        mutations=[lambda p:p.update(defaultHidden=[]),lambda p:p['defaultHidden'].append(p['folders'][1]['ItemId']),
                   lambda p:p['views'].append(p['folders'][1]['ItemId']),lambda p:p['folders'].pop(),
                   lambda p:p['configured'].update(DefaultHiddenLibraries=''),lambda p:p['restored'].update(HomeEnabled=False),
                   lambda p:p['actors'].update(restricted='e'*32),lambda p:p['requests'][5].update(actor=p['actors']['admin']),
                   lambda p:p['requests'].pop()]
        for mutate in mutations:
            changed=copy.deepcopy(self.security_program)
            mutate(changed['records'][0]['observations']['observations'][0]['proof'])
            self.save_security_program(changed)
            self.assertFalse(self.qualified()[0])

    def test_security_collector_binds_only_the_exact_restricted_settings_case(self):
        from rig import run_matrix as matrix
        self.security_fixture()
        execution={'name':'12.2-security','passed':True,'receiptDirectory':str(self.root)}
        with patch.object(matrix,'identity',return_value=self.identity),patch.object(matrix,'write_receipt') as write:
            matrix.aggregate(1,self.root/'candidate.zip',self.identity,{},[execution])
        security=next(call.args[1] for call in write.call_args_list if call.args[0].name=='security-verification.json')
        self.assertTrue(security['passed'],security['gaps'])
        self.assertEqual([test['behaviours'] for test in security['tests']],[['VF-0310'],['VF-0311']])
        general,exact=security['tests']
        self.assertNotIn('backend_evidence',general)
        self.assertEqual(qualify_backend(ROOT,exact,self.identity),(True,[]))
        self.assertTrue(all(security['consumed_inputs'].get(ref['path'])==ref['sha256'] for ref in exact['backend_evidence'].values()))
        receipt=self.root/'security-verification.json'
        level={'lanes':{'security':{'evidence':[receipt.relative_to(ROOT).as_posix()]}},'executed_behaviours':['VF-0311']}
        receipt.write_text(json.dumps(security),encoding='utf-8')
        self.assertEqual(validate_backend_references(ROOT,level,self.identity),[])
        security['tests']=[general]
        receipt.write_text(json.dumps(security),encoding='utf-8')
        self.assertTrue(any('VF-0311' in issue for issue in validate_backend_references(ROOT,level,self.identity)))

    def test_settings_visibility_rejects_vacuous_or_unrestored_evidence(self):
        ids=['a','b','c','d'];selected=[{'Id':i,'Name':i,'OfficialRating':'R','Tags':['tag']} for i in ids]
        def snapshot(actor,allowed,titles):return {'actor':actor,'allowed':allowed,'total':len(allowed),'settings':{'textTitles':titles}}
        baseline=snapshot('subject',ids,ids);other=snapshot('other',ids,ids);changed=snapshot('subject',ids[1:],ids[1:])
        changes=[('folder',{'EnableAllFolders':False,'EnabledFolders':['tv']}),('tag',{'BlockedTags':['tag']}),('rating',{'MaxParentalRating':0})]
        phases=[{'name':name,'requestedPolicy':policy,'policy':policy,'warm':baseline,'changed':changed,'warmElapsedMs':100,'other':other,'restored':baseline} for name,policy in changes]
        phases[0]['changed']=snapshot('subject',[],[])
        proof={'actors':['subject','other'],'selected':selected,'moviesView':{'Id':'movies'},'taggedItem':selected[0],'task':{'completed':{'LastExecutionResult':{'Status':'Completed'}},'records':{i:{'Result':'text'} for i in ids},'providerCalls':[{'action':'offers','title':i} for i in ids]},'baseline':{'subject':baseline,'other':other},'phases':phases,'originalPolicy':{},'originalConfiguration':{},'restoration':{'policy':{},'configuration':{},'providerSha256':'x','expectedProviderSha256':'x'}}
        self.assertFalse(settings_visibility_errors(proof))
        self.bind_settings_visibility(proof)
        self.assertEqual(self.qualified(),(True,[]))
        # Having authentic-looking data alongside an unrelated tagged check is insufficient.
        self.raw['checks'][0]['behaviours']=['VF-0370']
        self.raw['checks'][1]['behaviours']=[]
        self.write()
        self.assertFalse(self.qualified()[0])
        bad=copy.deepcopy(proof);bad['task']['records']['a']['Result']='replaced';self.assertTrue(settings_visibility_errors(bad))
        bad=copy.deepcopy(proof);bad['phases'][0]['changed']=baseline;self.assertTrue(settings_visibility_errors(bad))
        bad=copy.deepcopy(proof);bad['phases'][1]['other']=changed;self.assertTrue(settings_visibility_errors(bad))
        bad=copy.deepcopy(proof);bad['taggedItem']['Tags']=['unrelated'];bad['phases'][1]['taggedItem']={'Id':'a','Tags':['tag']};self.assertTrue(settings_visibility_errors(bad))
        bad=copy.deepcopy(proof);bad['phases'][2]['changed']['settings']['textTitles'].append('a');self.assertTrue(settings_visibility_errors(bad))
        bad=copy.deepcopy(proof);bad['restoration']['providerSha256']='changed';self.assertTrue(settings_visibility_errors(bad))
        bad=copy.deepcopy(proof);bad['phases'][0]['warmElapsedMs']=300000;self.assertTrue(settings_visibility_errors(bad))
    def bind_settings_visibility(self,proof):
        self.raw['behaviours']=self.test['behaviours']=['VF-0370']
        self.raw['checks'][0]['behaviours']=[]
        self.raw['checks'][1].update(name='real settings visibility under warm policy changes',observations=proof,behaviours=['VF-0370'])
        self.raw['settingsVisibility']=proof
        self.write()
    def test_settings_visibility_claim_requires_retained_observations(self):
        self.bind_settings_visibility({})
        self.assertFalse(self.qualified()[0])
        del self.raw['settingsVisibility']
        self.write()
        self.assertFalse(self.qualified()[0])
    def test_malformed_behaviours_are_rejected_before_settings_visibility_replay(self):
        self.bind_settings_visibility({})
        for behaviours in (None,'VF-0370',[None]):
            with self.subTest(behaviours=behaviours):
                self.test['behaviours']=behaviours
                self.assertEqual(self.qualified(),(False,['backend wrapper behavior IDs malformed']))
    def performance_inventory(self,ids):
        path=self.root/'plugin/tests/behaviours.yaml';path.parent.mkdir(parents=True);path.write_text(json.dumps({'behaviours':[{'id':bid} for bid in ids]}))
    def test_large_performance_still_runs_native_workloads_without_artwork(self):
        self.summary['tier']['tier']='large'
        journeys=self.root/'journeys';journeys.mkdir()
        (journeys/'server-home-receipt.json').write_text(json.dumps({'passed':True,'startEpochMs':1100,'endEpochMs':1500}))
        (self.root/'stdout.log').write_text('Loaded plugin: Velvetfin 1.2.0.20\n')
        provider=self.root/'provider-cases.json';provider.write_bytes(b'{}')
        counters={'pid':7,'creationFileTime':'fixed','workingSetBytes':1000,'privateBytes':2000,'peakWorkingSetBytes':3000}
        samples=[dict(counters,epochMs=at,monotonicSeconds=at/1000,cpuMs=cpu) for at,cpu in ((1000,5),(2000,15))]
        restarts=[];api_requests=[];settings_auth=[]

        class Api:
            base='http://127.0.0.1:9'
            def call(_,method,route,body=None,timeout=30):
                api_requests.append((method,route))
                if method=='POST' and route=='/Users/New':return 200,json.dumps({'Id':body['Name']}).encode(),{}
                if method=='POST' and route=='/Users/AuthenticateByName':return 200,json.dumps({'AccessToken':body['Username']}).encode(),{}
                if method=='DELETE' and route.startswith('/Users/vf-perf-client-'):return 204,b'',{}
                if method=='GET' and route=='/web/index.html':
                    index=b'<script src="/web/velvetfin/boot.js"></script>' if not restarts or restarts[-1]=='plugin' else b'<html></html>'
                    return 200,index,{}
                self.fail('unexpected request in the retained server performance workloads: '+method+' '+route)

        asset=gzip.compress(b'window.velvetfin=true',mtime=0)
        def open_request(request,timeout):
            headers={key.lower():value for key,value in request.header_items()}
            status=200
            if request.selector=='/Velvetfin/Settings':
                settings_auth.append(headers['authorization']);response=io.BytesIO(b'{}');response.headers={}
            else:
                self.assertEqual(request.selector,'/web/velvetfin/boot.js')
                self.assertEqual(headers['accept-encoding'],'gzip')
                if headers.get('if-none-match')=='"owned"':
                    response=io.BytesIO();response.headers={};status=304
                else:response=io.BytesIO(asset);response.headers={'Content-Encoding':'gzip','ETag':'"owned"'}
            response.status=status
            return response

        api=Api();artifact={'passed':True,'checks':[],'behaviours':[],'requests':[],'failures':[]}
        with patch('server_performance.urllib.request.urlopen',side_effect=open_request),patch('artifact_checks.execute',return_value=artifact) as check_artifacts:
            result=execute_performance(self.root,api,self.summary,SimpleNamespace(errors=[],samples=samples),restarts.append)
        self.assertTrue(result['passed'],result['failures'])
        check_artifacts.assert_called_once_with(self.root,api,self.summary)
        self.assertEqual(restarts,['stock','plugin'])
        self.assertEqual(len(set(settings_auth)),50)
        self.assertEqual(api_requests.count(('GET','/web/index.html')),300)
        self.assertEqual(api_requests.count(('POST','/Users/New')),50)
        self.assertEqual(sum(method=='DELETE' for method,_ in api_requests),50)
        self.assertEqual(len(result['parallel']['assets']),50)
        self.assertEqual(_parallel_server_workload_errors(result),[])
        self.assertEqual(_server_index_errors(ROOT,result),[])
        self.assertEqual(result['coldHome']['resources']['maxPrivateBytes'],2000)
        self.assertEqual(set(result['behaviours']),{'VF-0423','VF-0424'})
        self.assertTrue(all(row['passed'] for row in result['checks']))
        self.assertEqual(provider.read_bytes(),b'{}')
        self.assertNotIn('settingsVisibility',result)
        self.assertNotIn('logos',result)
    def test_server_performance_wrapper_totals_cannot_replace_individual_checks(self):
        self.performance_inventory(['VF-0420','VF-0421']);self.raw['behaviours']=['VF-0420','VF-0421'];self.test['behaviours']=self.raw['behaviours'].copy();self.write()
        self.assertTrue(server_performance_gaps(self.root,{'tests':[self.test]},self.identity))
        self.raw['checks'][1]['behaviours']=['VF-0420'];self.write()
        self.assertTrue(any('VF-0421' in gap for gap in server_performance_gaps(self.root,{'tests':[self.test]},self.identity)))

    def test_cold_home_server_counters_replay_the_owned_process_and_browser_interval(self):
        actual = {'pid':7,'creationFileTime':'12345','workingSetBytes':1000,'privateBytes':2000,'peakWorkingSetBytes':3000}
        samples = [dict(actual,epochMs=timestamp,monotonicSeconds=timestamp/1000,cpuMs=cpu)
                   for timestamp,cpu in ((1000,5),(2000,15))]
        browser = {'passed':True,'tier':'small','startEpochMs':1100,'endEpochMs':1500,
                   'assertions':['visible','requests','state','console']}
        from server_performance import summarize
        computed = summarize(samples,browser['startEpochMs'],browser['endEpochMs'])
        self.summary.update(pid=7,tier={'tier':'small'},listenerOwnership={'passed':True,'expectedPid':7,'actualPids':[7]})
        self.raw['behaviours'] = self.test['behaviours'] = ['VF-0421']
        self.raw['checks'][1].update(name='native server CPU/memory during actual small cold home',
                                     actual=True, expected=True, behaviours=['VF-0421'], observations=copy.deepcopy(computed))
        self.raw['coldHome'] = {'browser':copy.deepcopy(browser),'resources':copy.deepcopy(computed)}
        home_file = self.root/'journeys/server-home-receipt.json'
        home_file.parent.mkdir()
        counter_file = self.root/'server-process-samples.jsonl'

        def replay(home, counters, *, bind=True):
            home_file.write_text(json.dumps(home),encoding='utf-8')
            counter_file.write_text(''.join(json.dumps(row)+'\n' for row in counters),encoding='utf-8')
            self.write()
            if bind:
                for key, path in [('serverHome',home_file),('processSamples',counter_file)]:
                    self.test['backend_evidence'][key] = {'path':path.relative_to(self.root).as_posix(),'sha256':sha256(path)}
            return self.qualified()

        self.assertEqual(replay(browser,samples),(True,[]))
        for label, home, counters, bind in [
            ('missing original reference',browser,samples,False),
            ('different browser interval',dict(browser,endEpochMs=2500),samples,True),
            ('different fixture tier',dict(browser,tier='medium'),samples,True),
            ('different process',browser,[dict(row,pid=8) for row in samples],True),
            ('changed native CPU',browser,[samples[0],dict(samples[1],cpuMs=65)],True),
            ('unbracketed interval',browser,samples[:1],True),
        ]:
            with self.subTest(label=label):
                self.assertFalse(replay(home,counters,bind=bind)[0])
        self.raw['coldHome']['resources']['cpuMs'] = 0
        self.assertFalse(replay(browser,samples)[0], 'a reduced CPU figure must fail independent replay')
        self.raw['coldHome']['resources'] = computed
        self.assertEqual(replay(browser,samples),(True,[]))

        from rig import run_matrix as matrix
        (self.root/'run-summary.json').write_bytes((self.root/'summary.txt').read_bytes())
        (self.root/'server-performance-receipt.json').write_bytes((self.root/'receipt.txt').read_bytes())
        execution = {'name':'12.2-server-performance-small','passed':True,'receiptDirectory':str(self.root)}
        with patch.object(matrix,'identity',return_value=self.identity),patch.object(matrix,'write_receipt') as write:
            matrix.aggregate(1,self.root/'candidate.zip',self.identity,{},[execution])
        proof = next(call.args[1] for call in write.call_args_list if call.args[0].name=='server-performance-verification.json')
        self.assertTrue(proof['passed'],proof['gaps'])
        for key, path in [('serverHome',home_file),('processSamples',counter_file)]:
            actual_ref = proof['tests'][0]['backend_evidence'][key]
            self.assertEqual(actual_ref,{'path':path.relative_to(ROOT).as_posix(),'sha256':sha256(path)})
            self.assertEqual(proof['consumed_inputs'][actual_ref['path']],actual_ref['sha256'])

    def bind_parallel_server_workloads(self, workloads):
        asset = {'status':200,'encoding':'gzip','gzipValid':True,'etag':'"boot"','decodedSha256':'a'*64,
                 'conditionalStatus':304,'conditionalBytes':0,'elapsedMs':2.0,'conditionalElapsedMs':1.0}
        settings = {'status':200,'validJsonObject':True,'bodySha256':'b'*64,'elapsedMs':3.0}
        self.raw['parallel'] = {'assets':[dict(asset) for _ in range(50)],
                                'settings':[dict(settings,userId=f'{index:032x}') for index in range(50)]}
        for key, name in workloads.items():
            self.raw['checks'].append({'kind':'requests','name':name,'passed':True,'actual':True,
                                       'expected':True,'observations':copy.deepcopy(self.raw['parallel'][key])})

    def test_public_release_recomputes_served_asset_sizes(self):
        import run_release
        import verify_release

        inventory = self.root/'plugin/tests/behaviours.yaml'
        inventory.parent.mkdir(parents=True)
        inventory.write_text(json.dumps({'behaviours':[
            {'id':'VF-0357','level':'integration','risk':'normal','then':'Check the installed asset'}
        ]}), encoding='utf-8')
        self.raw['behaviours'] = self.test['behaviours'] = ['VF-0357']
        self.raw['checks'][0]['behaviours'] = ['VF-0357']
        self.bind_parallel_server_workloads({'assets':'50 parallel compressed assets and conditional requests',
                                            'settings':'settings endpoint for 50 parallel distinct users'})
        responses = {'velvetfin.js':b'window.velvetfin = true;', 'boot.js':b'window.boot = true;',
                     'home.css':b'.home { display: block; }', 'theme.css':b':root { color: white; }'}
        caps = {name:len(gzip.compress(body, compresslevel=9, mtime=0)) for name,body in responses.items()}
        budgets = self.root/'tools/perf/budgets.json'
        budgets.parent.mkdir(parents=True)
        budgets.write_text(json.dumps({'shippedGzipBytes':caps}), encoding='utf-8')
        run = self.root
        served = run/'artifact-checks/web-assets'
        served.mkdir(parents=True)
        out = self.root/'.test-results'
        out.mkdir()
        lane_file = '.test-results/server-performance-verification.json'
        (out/'release-level-3.json').write_text(json.dumps({
            'passed':True, 'lanes':{'server-performance':{'evidence':[lane_file]}}
        }), encoding='utf-8')

        def blockers(public=True):
            self.write()
            (self.root/lane_file).write_text(json.dumps({
                'passed':True, 'tests':[self.test], 'consumed_inputs':consumed
            }), encoding='utf-8')
            with patch.object(verify_release,'identity',return_value=self.identity), \
                 patch.object(verify_release,'validate_level',return_value=[]), \
                 patch.object(verify_release,'validate_level_counts',return_value=[]):
                report = verify_release._release_report(self.root, required_level=3, public=public, write=False)
            with patch.object(run_release,'ROOT',self.root), \
                 patch.object(run_release,'identity',return_value=self.identity), \
                 patch.object(run_release,'derive_counts',return_value=({},[])), \
                 patch.object(run_release,'freshness',return_value=[]):
                collected = run_release.collect(3, None, {}, public=public)
            verified_gaps = [gap.removeprefix('Level 3: ') for gap in report['automated_gaps'] if 'Shipped asset' in gap]
            collected_gaps = collected['lanes']['server-performance']['errors']
            self.assertEqual(verified_gaps,collected_gaps)
            return verified_gaps

        retained, consumed, assets = {}, {}, {}
        self.raw['artifactChecks'] = {'servedAssets':assets, 'retainedInputs':retained}

        def retain(name, body):
            path = served/name
            path.write_bytes(body)
            relative = path.relative_to(run).as_posix()
            media = 'text/javascript' if name.endswith('.js') else 'text/css'
            digest = sha256(path)
            assets[name] = {'status':200, 'mediaType':media, 'sha256':digest}
            retained[relative] = consumed[relative] = digest

        for name,body in responses.items():
            retain(name,body)
        self.assertEqual(blockers(), [], 'a response at its ceiling is allowed')
        retain('home.css',b'.home { display: block; color: red; margin: 1rem; }')
        self.assertRegex(' '.join(blockers()), r'Shipped asset home\.css.*gzip bytes.*limit')
        self.assertEqual(blockers(public=False), [])

        retain('home.css',responses['home.css'])
        (served/'home.css').write_bytes(b'changed after collection')
        self.assertIn('home.css', ' '.join(blockers()))
        retain('home.css',responses['home.css'])
        del consumed['artifact-checks/web-assets/home.css']
        self.assertIn('home.css', ' '.join(blockers()))
        retain('home.css',responses['home.css'])
        assets['theme.css']['mediaType'] = 'text/html'
        self.assertIn('theme.css', ' '.join(blockers()))
        del assets['theme.css']
        self.assertIn('theme.css', ' '.join(blockers()))

    def test_qualified_actual_individual_server_checks_establish_the_floor(self):
        self.performance_inventory(['VF-0357','VF-0371','VF-0425','VF-0426']);self.raw['behaviours']=['VF-0357','VF-0371'];self.test['behaviours']=self.raw['behaviours'].copy()
        self.raw['checks'][0]['behaviours']=['VF-0357'];self.raw['checks'][1]['behaviours']=['VF-0371']
        def gaps():
            self.write()
            return server_performance_gaps(self.root,{'tests':[self.test]},self.identity)
        self.assertTrue(any('50 parallel' in gap for gap in gaps()))
        workloads = {'assets': '50 parallel compressed assets and conditional requests',
                     'settings': 'settings endpoint for 50 parallel distinct users'}
        for name in workloads.values():
            self.raw['checks'].append({'kind':'requests','name':name,'passed':True,'actual':True,'expected':True})
        self.assertTrue(gaps(), 'names and pass flags alone cannot prove the native workloads')
        del self.raw['checks'][-2:]
        self.bind_parallel_server_workloads(workloads)
        self.assertEqual(gaps(), [])

        original = copy.deepcopy(self.raw)
        for index, (key, mutate) in enumerate([
            ('assets', lambda rows: rows.pop()),
            ('assets', lambda rows: rows[0].update(status=404)),
            ('assets', lambda rows: rows[0].update(encoding='br')),
            ('assets', lambda rows: rows[0].update(gzipValid=1)),
            ('assets', lambda rows: rows[0].update(decodedSha256='c'*64)),
            ('assets', lambda rows: rows[0].update(etag='"different"')),
            ('assets', lambda rows: rows[0].update(conditionalStatus=200)),
            ('assets', lambda rows: rows[0].update(conditionalBytes=1)),
            ('assets', lambda rows: rows[0].update(conditionalElapsedMs=-1)),
            ('settings', lambda rows: rows.pop()),
            ('settings', lambda rows: rows[0].update(userId=rows[1]['userId'])),
            ('settings', lambda rows: rows[0].update(userId=rows[1]['userId'][:8]+'-'+rows[1]['userId'][8:])),
            ('settings', lambda rows: rows[0].update(status=401)),
            ('settings', lambda rows: rows[0].update(validJsonObject=False)),
            ('settings', lambda rows: rows[0].update(bodySha256='not-a-sha256')),
            ('settings', lambda rows: rows[0].update(elapsedMs=True)),
        ]):
            with self.subTest(workload=key, mutation=index):
                self.raw = copy.deepcopy(original)
                rows = self.raw['parallel'][key]
                mutate(rows)
                check = next(check for check in self.raw['checks'] if check['name']==workloads[key])
                check['observations'] = copy.deepcopy(rows)
                self.assertTrue(gaps())
        self.raw = copy.deepcopy(original)
        self.raw['checks'][-1]['observations'].reverse()
        self.assertTrue(gaps(), 'the named check must carry the same ordered observations')
        self.raw = original
        self.summary['identity']['zipSha256']='changed';self.write();self.assertTrue(server_performance_gaps(self.root,{'tests':[self.test]},self.identity))

    def test_index_gate_recomputes_all_three_phases_and_enforces_latency(self):
        self.performance_inventory(['VF-0424'])
        budget = self.root / 'tools/perf/budgets.json'
        budget.parent.mkdir(parents=True)
        budget.write_text('{"server":{"indexAddedMs":5}}',encoding='utf-8')
        self.raw['behaviours'] = self.test['behaviours'] = ['VF-0424']
        self.bind_parallel_server_workloads({'assets':'50 parallel compressed assets and conditional requests',
                                             'settings':'settings endpoint for 50 parallel distinct users'})
        name = 'real index middleware adds at most five milliseconds'
        check = {'name':name,'kind':'requests','actual':True,'expected':True,'passed':True,
                 'behaviours':['VF-0424'],'observations':{'medianAddedMs':2.0,'p95AddedMs':2.0}}
        self.raw['checks'].append(check)
        def phase(delay, injected):
            row = {'status':200,'elapsedMs':delay,'injected':injected,'bytes':200,'bodySha256':('a' if injected else 'b')*64}
            return {'samples':[dict(row) for _ in range(100)],'medianMs':delay,'p95Ms':delay}
        self.raw['index'] = {'withPlugin':phase(2.0,True),'withoutPlugin':phase(1.0,False),
                             'restoredPlugin':phase(3.0,True),**check['observations']}
        def gaps():
            self.write()
            return server_performance_gaps(self.root,{'tests':[self.test]},self.identity)
        self.assertEqual(gaps(), [])
        original = copy.deepcopy(self.raw)
        for label, mutate in [
            ('missing group',lambda row:row.pop('withPlugin')),
            ('missing sample',lambda row:row['restoredPlugin']['samples'].pop()),
            ('stock still injected',lambda row:row['withoutPlugin']['samples'][0].update(injected=True)),
            ('restore lost injection',lambda row:row['restoredPlugin']['samples'][0].update(injected=False)),
            ('failed index request',lambda row:row['withPlugin']['samples'][0].update(status=503)),
            ('bad response digest',lambda row:row['withPlugin']['samples'][0].update(bodySha256='bad')),
            ('same body in both modes',lambda row:row['withoutPlugin']['samples'][0].update(bodySha256='a'*64)),
            ('p95 understated',lambda row:[sample.update(elapsedMs=12.0) for sample in row['restoredPlugin']['samples'][:6]]),
            ('named median understated',lambda row:row.update(medianAddedMs=0.0)),
        ]:
            with self.subTest(label=label):
                self.raw = copy.deepcopy(original)
                mutate(self.raw['index'])
                self.assertTrue(gaps())
        self.raw = original
        self.raw['index'].update(restoredPlugin=phase(9.0,True),medianAddedMs=8.0,p95AddedMs=8.0)
        self.raw['checks'][-1]['observations'] = {'medianAddedMs':8.0,'p95AddedMs':8.0}
        self.assertTrue(gaps(), 'even correctly reported measurements must fail above five milliseconds')
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory(dir=ROOT/'.test-results');self.root=Path(self.temp.name)
        self.identity={'version':'1.2.0.20','sourceSha256':'a'*64,'dllSha256':'b'*64,'zipSha256':'c'*64}
        self.summary={'healthy':True,'releaseEligible':True,'runtimeVersion':'12.2.0','identity':self.identity.copy(),'pluginDllSha256':self.identity['dllSha256'],'pluginZipSha256':self.identity['zipSha256']}
        self.raw={'passed':True,'failures':[],'behaviours':['VF-0413'],'checks':[{'kind':kind,'name':kind+' actual assertion','passed':True,'actual':200,'expected':200} for kind in ['requests','state','server-log']]}
        self.raw['checks'][0]['behaviours']=['VF-0413']
        self.test={'name':'actual recovery','passed':True,'behaviours':['VF-0413']};self.write()
    def tearDown(self):self.temp.cleanup()
    def write(self):
        log_proof=write_log_proof(self.root,self.summary)
        values={'summary':json.dumps(self.summary),'receipt':json.dumps(self.raw),'log':(self.root/'stdout.log').read_text(encoding='utf-8')}
        refs={}
        for kind,text in values.items():
            path=self.root/('stdout.log' if kind=='log' else kind+'.txt');path.write_text(text,encoding='utf-8',newline='\n');refs[kind]={'path':path.name,'sha256':sha256(path)}
        refs['logProof']={'path':log_proof.name,'sha256':sha256(log_proof)}
        refs.update({name:{'path':name,'sha256':sha256(self.root/name)} for name in PROVIDER_FILES})
        self.test['backend_evidence']=refs
    def qualified(self):return qualify_backend(self.root,self.test,self.identity)
    def test_complete_observed_backend_proof_qualifies(self):self.assertEqual(self.qualified(),(True,[]))
    def test_runtime_identity_must_match_source_dll_and_exact_archive(self):
        for key in self.identity:
            self.summary['identity']=self.identity.copy();self.summary['identity'][key]='different';self.write();self.assertFalse(self.qualified()[0])
    def test_unknown_runtime_or_unhealthy_diagnostic_run_cannot_qualify(self):
        for field,value in [('runtimeVersion','unknown'),('healthy',False),('releaseEligible',False)]:
            old=self.summary[field];self.summary[field]=value;self.write();self.assertFalse(self.qualified()[0]);self.summary[field]=old
    def test_changed_log_or_receipt_bytes_cannot_qualify(self):
        for kind in ['summary','receipt','log']:
            self.write();(self.root/self.test['backend_evidence'][kind]['path']).write_text('changed');self.assertFalse(self.qualified()[0])
    def test_all_three_backend_assertion_kinds_are_required(self):
        self.raw['checks'].pop();self.write();self.assertFalse(self.qualified()[0])
    def test_passed_flag_cannot_hide_observation_mismatch(self):
        self.raw['checks'][0]['actual']=403;self.write();self.assertFalse(self.qualified()[0])
    def test_wrapper_cannot_add_unasserted_behavior_ids(self):
        self.test['behaviours'].append('VF-0001');self.assertFalse(self.qualified()[0])
    def test_raw_failed_checks_remain_a_gap(self):
        self.raw['failures']=['actual failure'];self.write();self.assertFalse(self.qualified()[0])
    def test_unreadable_settings_repair_requires_refusal_and_preservation(self):
        from recovery import GUID, seed, verify
        settings=self.root/'plugins/configurations/Jellyfin.Plugin.Velvetfin.xml'
        with (self.root/'stdout.log').open('a',encoding='utf-8') as log:
            log.write('\nLoaded plugin: Velvetfin 1.2.0.42\n')
        scenarios=[
            (204,False,'administrator update is refused while settings are unreadable'),
            (500,True,'refused update preserves the original settings bytes'),
        ]
        for update_status,overwrites,expected_failure in scenarios:
            with self.subTest(status=update_status,overwrites=overwrites):
                original=seed(self.root,'current-config-truncated')
                def call(method,path,_body=None):
                    if method=='POST':
                        self.assertEqual(path,f'/Plugins/{GUID}/Configuration')
                        if overwrites:settings.write_bytes(b'incorrectly written settings')
                        return update_status,b'',{}
                    return (503 if path=='/Velvetfin/Settings' else 200),b'',{}
                def restart(_target,_repaired):
                    self.fail('repair must not run after a failed preservation check')
                api=SimpleNamespace(base='http://127.0.0.1',call=call)
                with patch('rig._request',return_value=(200,b'<html></html>',{}),create=True):
                    result=verify(self.root,original,api,restart_with_settings=restart)
                self.assertFalse(result['passed'])
                self.assertEqual(result['behaviours'],[])
                self.assertTrue(any(failure.startswith(expected_failure) for failure in result['failures']))
    def test_web_contract_checks_exact_stock_bytes_and_restores_shared_files(self):
        from recovery import verify_web_contract
        shared=self.root/'shared-native';shared.mkdir()
        web=self.root/'offline-native-web';web.mkdir()
        html=b'<script src="main.jellyfin.bundle.js"></script>'
        bundle=rb'console.info("[".concat("jellyfin-web","]\nversion: ").concat("12.2.0","\ncommit: ")'
        shared_files={}
        for name,value in [('index.html',html),('main.jellyfin.bundle.js',bundle)]:
            (shared/name).write_bytes(value)
            try:os.link(shared/name,web/name)
            except OSError:(web/name).write_bytes(value)
            shared_files[name]=os.path.samefile(web/name,shared/name)
        boot=b'<script src="velvetfin/boot.js"></script>'
        observations=[]
        def request(_base,route):
            self.assertEqual(route,'/web/index.html')
            index=web/'index.html';script=web/'main.jellyfin.bundle.js'
            observations.append((index.read_bytes(),script.read_bytes() if script.exists() else None))
            active=len(observations) in (1,5)
            # Deliberately serve the pre-change index in the changed-file scenario.
            return 200,html+boot if active else html,{}
        checks={}
        def check(_kind,name,actual,expected,_behaviours):
            checks[name]=actual==expected
        with patch('rig._request',side_effect=request,create=True),patch('recovery.time.sleep') as wait:
            verify_web_contract(self.root,'http://127.0.0.1',check)
        self.assertEqual([name for name,passed in checks.items() if not passed],
                         ['changed index serves the stock index bytes'])
        self.assertEqual(wait.call_count,4)
        self.assertIn(b'changed-native.bundle.js',observations[1][0])
        self.assertIn(b'99.0.0',observations[2][1])
        self.assertIsNone(observations[3][1])
        for name,value in [('index.html',html),('main.jellyfin.bundle.js',bundle)]:
            self.assertEqual(os.path.samefile(web/name,shared/name),shared_files[name])
            self.assertEqual((shared/name).read_bytes(),value)
    def test_downgrade_rejection_cannot_hide_a_changed_live_installation(self):
        from recovery import GUID, verify_installer_downgrade
        plugins=self.root/'plugins'
        plugin=plugins/'Velvetfin_1.2.0.100/Jellyfin.Plugin.Velvetfin.dll'
        configuration=plugins/'configurations/Jellyfin.Plugin.Velvetfin.xml'
        plugin.parent.mkdir(parents=True)
        configuration.parent.mkdir()
        plugin.write_bytes(b'owned active DLL')
        configuration.write_bytes(b'owned settings')
        (self.root/'run-summary.json').write_text(json.dumps({'pluginVersion':'1.2.0.100','pluginDllSha256':sha256(plugin)}),encoding='utf-8')
        from legacy_archive import write_legacy_nested_zip
        older=write_legacy_nested_zip(self.root/'earlier.zip')
        def call(method,route):
            self.assertEqual(method,'GET')
            if route=='/Plugins':
                return 200,json.dumps([{'Version':'1.2.0.100','Id':GUID,'Status':'Active'}]).encode(),{}
            self.assertEqual(route,f'/Plugins/{GUID}/Configuration')
            return 200,b'{}',{}
        def false_rejection(archive):
            self.assertEqual(archive,older)
            configuration.write_bytes(b'changed despite the rejection')
            return SimpleNamespace(returncode=1,stdout='1.2.0.100 is installed; this zip is older (1.2.0.0)')
        checks={}
        def check(_kind,name,actual,expected,_behaviours):checks[name]=actual==expected
        with (patch('controls.installer_interruptions.verify_real_archive',return_value=older),
              patch('check_installer.Installer.run_installer',side_effect=false_rejection)):
            verify_installer_downgrade(self.root,SimpleNamespace(call=call),check)
        self.assertEqual([name for name,passed in checks.items() if not passed],
                         ['higher installation and settings bytes survive the downgrade'])
    def test_no_behavior_claim_may_validate_checks_without_inventing_coverage(self):
        self.raw['behaviours']=[];self.test['behaviours']=[];self.write();self.assertEqual(self.qualified(),(True,[]))
        self.test['behaviours']=['VF-0413'];self.assertFalse(self.qualified()[0])
    def test_top_level_raw_id_cannot_replace_an_individually_asserted_behavior(self):
        self.raw['checks'][0]['behaviours']=[];self.write();self.assertFalse(self.qualified()[0])
    def test_sealed_identity_cannot_hide_an_installed_binary_mismatch(self):
        self.summary['pluginDllSha256']='different';self.write();self.assertFalse(self.qualified()[0])
    def test_provider_readback_must_be_in_this_runtime_and_match_its_reference(self):
        for name in PROVIDER_FILES:
            self.write();self.test['backend_evidence'].pop(name);self.assertFalse(self.qualified()[0])
            self.write();(self.root/name).write_text('{"passed":true}');self.assertFalse(self.qualified()[0])
        self.write();other=self.root/'other';other.mkdir();target=other/PROVIDER_FILES[1];target.write_bytes((self.root/PROVIDER_FILES[1]).read_bytes());self.test['backend_evidence'][PROVIDER_FILES[1]]={'path':target.relative_to(self.root).as_posix(),'sha256':sha256(target)};self.assertFalse(self.qualified()[0])


if __name__=='__main__':
    inputs=[Path(__file__),ROOT/'tools/backend_evidence.py',ROOT/'tools/rig/run_matrix.py',ROOT/'tools/rig/server_performance.py',ROOT/'tools/release_evidence.py',ROOT/'tools/test_result_receipt.py',ROOT/'tools/server_log_evidence.py',ROOT/'tools/test_server_log_evidence.py',ROOT/'tools/rig/server_log.py',ROOT/'tools/provider_evidence.py',ROOT/'tools/rig/offline_providers.py',ROOT/'tools/fixtures/jellyfin/library-provider-options-12.2.json']
    inputs.extend([ROOT/'tools/rig/recovery.py',ROOT/'tools/rig/rig.py',ROOT/'tools/check_installer.py',ROOT/'tools/perf/budgets.json',
                   ROOT/'tools/run_release.py',ROOT/'tools/verify_release.py',
                   ROOT/'tools/installer_coverage.py',ROOT/'tools/controls/installer_interruptions.py'])
    before={path.relative_to(ROOT).as_posix():sha256(path) for path in inputs}
    result=unittest.TextTestRunner(verbosity=2,resultclass=ReceiptResult).run(unittest.defaultTestLoader.loadTestsFromTestCase(BackendEvidence))
    changed=[key for key,wanted in before.items() if not (ROOT/key).is_file() or sha256(ROOT/key)!=wanted]
    (ROOT/'.test-results/backend-evidence-verification.json').write_text(json.dumps({'passed':result.wasSuccessful() and not changed,'changedInputs':changed,'tests':result.records,'hashes':before},indent=2)+'\n',encoding='utf-8',newline='\n')
    raise SystemExit(0 if result.wasSuccessful() and not changed else 1)

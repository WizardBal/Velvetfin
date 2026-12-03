import copy
import hashlib
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
import j11_evidence
import journey_evidence
from test_journey_evidence import observed

def sample():
    libs=[{'id':'a','items':[{'id':'hidden-a'}]},{'id':'b','items':[{'id':'hidden-b'}]}]
    initial={'defaultHidden':'a','prefs':{'libsCustom':'0','libsHidden':''}}
    serial=iter(range(1,10))
    def observations(visible):
        row={'id':visible,'surface':'row'}
        read={'activeRoots':1,'skeletons':0,'timeOrigin':next(serial),'reads':[{'url':'http://localhost/Velvetfin/Settings','status':200},{'url':'http://localhost/DisplayPreferences/velvetfin?userId=user','status':200}]}
        return [{'surface':'home','pointer':{'fineHover':True},'items':[row],'homeRead':read},
                {'surface':'hover','cardId':visible,'popupId':visible,'items':[{'id':visible,'surface':'hover'}]},
                {'surface':'feed','name':'See all','items':[{'id':visible,'surface':'feed'}],'pagesObserved':[[{'id':visible,'surface':'feed'}]],'continuation':False}]
    def phase(name,hidden,prefs):
        visible='hidden-b' if hidden=='a' else 'hidden-a'
        return {'name':name,'prefs':prefs,'oracle':{'hidden':[hidden],'allowed':[j11_evidence.norm(visible)],'forbidden':['hidden'+hidden]},'observations':observations(visible)}
    default={'libsCustom':'0','libsHidden':''};personal={'libsCustom':'1','libsHidden':'b'}
    proof={'identity':'user','libraries':libs,'initial':initial,'scope':{'tv':False},'coverageGaps':[],
           'adminDefaultReadback':{'configuration':'a','userSettings':['a']},
           'phases':[phase('configured','a',default),phase('admin-default','a',default),phase('personal','b',personal),phase('follow-default','a',default)],
           'settingsPolicy':{'before':['a'],'restricted':[],'restored':['a'],'restrictedViews':['b'],'adminUnchanged':True,'elapsedMs':86},
           'restored':{'identity':'user','defaultHidden':'a','prefs':default,'observations':observations('hidden-b')},
           'nativeSearch':{'url':'http://127.0.0.1/web/#/search','customHomeOrFeed':0}}
    restricted={'proof':{'identity':'restricted','views':['only'],'allowed':['permitted'],'rendered':['permitted']},'setup':{'passed':True,'bootstrap':{'userId':'restricted'}},'rawDiagnostics':{},'unexpected':[]}
    return {'environment':{'engine':'chromium','layout':'desktop'},'setup':{'bootstrap':{'userId':'user'}},'hiddenLibraryProof':proof,'restrictedEvidence':restricted,
            'behaviorIds':['VF-0018','VF-0471']}

class J11EvidenceTests(unittest.TestCase):
    def test_accepts_complete_concrete_evidence(self):
        self.assertEqual([],j11_evidence.errors(sample(),{'engine':'chromium','layout':'desktop'},'restricted'))
    def test_settings_scope_evidence_rejects_stale_or_unproven_permissions(self):
        environment={'engine':'chromium','layout':'desktop'}
        for change in (
            lambda proof: proof.pop('settingsPolicy'),
            lambda proof: proof['settingsPolicy'].update(restricted=['a']),
            lambda proof: proof['settingsPolicy'].update(restored=['b']),
            lambda proof: proof['settingsPolicy'].update(restrictedViews=['a','b']),
            lambda proof: proof['settingsPolicy'].update(adminUnchanged=False),
            lambda proof: proof['settingsPolicy'].update(elapsedMs=True),
            lambda proof: proof['settingsPolicy'].update(elapsedMs=300000),
        ):
            case=sample()
            change(case['hiddenLibraryProof'])
            self.assertTrue(any('settings policy' in issue for issue in j11_evidence.errors(case,environment,'restricted')))
        case=sample()
        case['behaviorIds'].remove('VF-0471')
        self.assertTrue(any('settings policy' in issue for issue in j11_evidence.errors(case,environment,'restricted')))
    def test_warm_settings_requires_two_identical_restricted_responses_and_native_policy(self):
        case=sample();case['behaviorIds'].append('VF-0350')
        settings={'defaultHidden':[],'heroTag':'owned settings'}
        policy={'EnableAllFolders':False,'EnabledFolders':['b']}
        scope=case['hiddenLibraryProof']['settingsPolicy']
        scope['warmRestricted']={'first':settings,'repeat':dict(settings),'policyBefore':policy,'policyAfter':dict(policy)}
        environment={'engine':'chromium','layout':'desktop'}
        self.assertEqual([],j11_evidence.errors(case,environment,'restricted'))
        for change in (
            lambda warm:warm.pop('repeat'),
            lambda warm:warm['repeat'].update(heroTag='different settings'),
            lambda warm:warm['policyAfter'].update(EnabledFolders=['a']),
            lambda warm:warm.update(first={'defaultHidden':['a']},repeat={'defaultHidden':['a']}),
        ):
            with self.subTest(change=change):
                changed=copy.deepcopy(case)
                change(changed['hiddenLibraryProof']['settingsPolicy']['warmRestricted'])
                self.assertTrue(any('warm restricted Settings' in issue for issue in j11_evidence.errors(changed,environment,'restricted')))
    def test_missing_phase_or_oracle_or_restore_and_foreign_environment_fail(self):
        changes=[lambda x:x['hiddenLibraryProof']['phases'].pop(),
                 lambda x:x['hiddenLibraryProof']['phases'][1]['oracle']['forbidden'].clear(),
                 lambda x:x['hiddenLibraryProof'].pop('restored'),
                 lambda x:x['environment'].update(engine='firefox'),
                 lambda x:x['hiddenLibraryProof']['phases'][2]['prefs'].update(libsHidden='a,b'),
                 lambda x:x['hiddenLibraryProof']['phases'][1]['observations'][1].update(popupId='hidden-a'),
                 lambda x:x['hiddenLibraryProof']['phases'][1]['observations'][0]['homeRead'].update(skeletons=1),
                 lambda x:x['hiddenLibraryProof']['phases'][1]['observations'][0]['homeRead']['reads'].clear(),
                 lambda x:x['hiddenLibraryProof']['phases'][1]['observations'][0]['homeRead'].update(timeOrigin=1),
                 lambda x:x['restrictedEvidence']['proof'].update(identity='impostor'),
                 lambda x:x['restrictedEvidence']['proof']['rendered'].append('unauthorized'),
                 lambda x:x['hiddenLibraryProof']['phases'][1]['observations'][2]['items'].append({'id':'hidden-a','surface':'feed'})]
        for change in changes:
            with self.subTest(change=change):
                case=copy.deepcopy(sample());change(case);self.assertTrue(j11_evidence.errors(case,{'engine':'chromium','layout':'desktop'},'restricted'))
    def test_coarse_pointer_requires_observed_capability(self):
        case=sample()
        for phase in case['hiddenLibraryProof']['phases']:
            phase['observations'][0]['pointer']['fineHover']=False
            phase['observations'][1]={'surface':'hover','offered':False,'reason':'Browser reports no fine hover pointer'}
        case['environment']['layout']='mobile'
        self.assertEqual([],j11_evidence.errors(case,{'engine':'chromium','layout':'mobile'},'restricted'))
        case['hiddenLibraryProof']['phases'][1]['observations'][1]['reason']='assumed'
        self.assertTrue(j11_evidence.errors(case,{'engine':'chromium','layout':'mobile'},'restricted'))
    def test_coverage_rejects_omitted_or_foreign_environment(self):
        required={('12.2','chromium','desktop','J-11',1)}
        tests=[{'journey':'J-11','passed':True,'repetition':1,'environment':{'server':'12.2','engine':'firefox','layout':'desktop'}}]
        self.assertTrue(j11_evidence.coverage_gaps(tests,required))
        tests[0]['environment']['engine']='chromium'
        self.assertEqual([],j11_evidence.coverage_gaps(tests,required))
    def test_restricted_raw_is_independently_audited_despite_clean_flags(self):
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp);run=root/'run-1';run.mkdir();data=json.dumps({'users':{'one-library':{'Id':'restricted'}}}).encode();(run/'people.json').write_bytes(data)
            context=(root,run,{}, {'run-1/people.json':hashlib.sha256(data).hexdigest()})
            primary=observed('J-11');secondary=observed('J-02');setup=secondary['setup'];setup['identity']['userId']='restricted';setup['bootstrap']['userId']='restricted';setup['bootstrap']['nativeIdentity'].update(uid='restricted',userId='restricted');setup['requests'][1]['url']='http://127.0.0.1:1234/Users/restricted'
            primary['restrictedEvidence']={'setup':setup,'rawDiagnostics':secondary['rawDiagnostics'],'unexpected':[],'authQualification':{'startup':[],'logout':[]}}
            with patch.object(j11_evidence,'errors',return_value=[]):
                self.assertFalse(any('J11 restricted:' in issue for issue in journey_evidence.record_errors(primary,auth_context=context)))
                changes=[('console',{'type':'error','text':'unexpected'}),('badResponses',{'status':500,'url':'http://127.0.0.1/x'}),('sockets',{'errors':['unexpected']}),('exceptions',{'text':'unexpected'}),('captureErrors',{'text':'unexpected'})]
                for field,row in changes:
                    with self.subTest(field=field):
                        case=copy.deepcopy(primary);case['restrictedEvidence']['rawDiagnostics'][field].append(row)
                        self.assertTrue(any('J11 restricted:' in issue for issue in journey_evidence.record_errors(case,auth_context=context)))

if __name__=='__main__':unittest.main()

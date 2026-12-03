"""Fresh adversarial cases for the functional barrier and empty oracle."""
from copy import deepcopy
import hashlib,json
from pathlib import Path
import subprocess
import unittest
from j01_evidence import functional_barrier,oracle_errors,pairwise_errors

def config_page(config):
    return '<!doctype html><title>Jellyfin</title><script type="application/json" id="velvetfin-config">'+json.dumps(config)+'</script>'

def seal_oracle(oracle,sources):
    oracle['reads']=[]
    for route,body in sources.items():
        text=config_page(body) if route=='/web/' else json.dumps(body)
        oracle['reads'].append({'route':route,'status':200,'body':text,'sha256':hashlib.sha256(text.encode()).hexdigest()})

def barrier(origin):
    dom={'url':'http://rig/web/','timeOrigin':origin,'userId':'u','serverId':'s','root':True,'hero':False,'row':False,'media':0,'slides':0}
    return {'schema':'j01-playwright-functional-settled/v1','started':0,'finished':620,'quietMs':500,'empty':True,'expected':{'userId':'u','serverId':'s'},'initial':[],
            'events':[{'kind':'start','at':10,'id':'r','method':'GET','url':'http://rig/x'},{'kind':'finished','at':100,'id':'r','method':'GET','url':'http://rig/x'}],
            'samples':[{'before':110,'at':120,'dom':dom,'pending':[],'eventCount':2,'ready':True,'quietAt':120},{'before':610,'at':620,'dom':dom.copy(),'pending':[],'eventCount':2,'ready':True,'quietAt':120}]}

def empty_case():
    config={'featured':'auto','engine':'firefox','tier':'empty','network':'lan','viewport':'360x740','layout':'mobile','look':'default'}
    person={'userId':'u','prefs':{'CustomPrefs':{'hero':'auto','libsCustom':'1','libsHidden':''}},'config':{'look':{}},'settings':{'defaultHidden':[]},'observedLayout':{'viewport':{'width':360,'height':740},'storedLayout':'mobile','rootClasses':'layout-mobile','bodyClasses':'','headerKind':'modern'}}
    seal_oracle(person,{'/Users/Me':{'Id':'u'},'/DisplayPreferences/velvetfin?userId=u&client=velvetfin':person['prefs'],'/web/':person['config'],'/Velvetfin/Settings':person['settings']})
    ui=lambda origin:{'root':True,'media':[],'hero':0,'errors':0,'observer':{'timeOrigin':origin,'insertions':[{'kind':'root'},{'kind':'hero'}]}}
    obs={'scope':'server-visible media empty','personOracle':person,'oracle':{'visibleMedia':0,'visibleLibraryIds':['lib'],'libraryEvidence':[{'id':'lib','collectionType':'movies','hidden':False,'total':0,'items':[]}]},'initial':ui(1),'reload':ui(2),'settled':barrier(1),'reloadSettled':barrier(2)}
    case={'configuration':config,'tests':[{'name':'J-01','passed':True,'observations':obs,'dom':{'width':360,'height':740},'browserRequests':[{'requestGuid':'r','url':'http://rig/x','method':'GET'}]}],'requests':[{'method':'GET','status':200,'route':'/Users/u/Views','body':{'Items':[{'Id':'lib','CollectionType':'movies'}]}},{'method':'GET','status':200,'route':'/Items?userId=u&ParentId=lib','body':{'Items':[],'TotalRecordCount':0}}]}
    seal_reads(case['requests'])
    return case,config

def seal_reads(rows):
    for row in rows:
        text=json.dumps(row['body']);row['bodyText']=text;row['bodySha256']=hashlib.sha256(text.encode()).hexdigest()

def canonical_j01():
    """Complete synthetic functional observation; never a release receipt."""
    uid='user';server='server';look={'background':'graphite','accent':'#e50914','play':'white','radius':14,'blur':24}
    css={'--mq-bg-rgb':'11 12 15','--mq-accent-rgb':'229 9 20','--mq-play-bg-rgb':'245 245 247','--mq-radius':'14px','--mq-blur':'24px'}
    person={'userId':uid,'prefs':{'CustomPrefs':{'look':'','hero':'auto'}},'config':{'look':look,'heroSource':'auto'},'settings':{'defaultHidden':[]},'look':css}
    seal_oracle(person,{'/Users/Me':{'Id':uid},'/DisplayPreferences/velvetfin?userId=user&client=velvetfin':person['prefs'],'/web/':person['config'],'/Velvetfin/Settings':person['settings']})
    raw=[]
    def phase(origin,prefix):
        queries=[]
        for number,query in enumerate(('SortBy=DateCreated%2CSortName&IncludeItemTypes=Movie&IsPlayed=false','SortBy=DateLastContentAdded%2CSortName&IncludeItemTypes=Series','SortBy=Random&IncludeItemTypes=Movie%2CSeries&IsPlayed=false&MinCommunityRating=7.2')):
            row={'requestGuid':prefix+str(number),'method':'GET','url':'http://rig/Items?userId=user&Fields=ProviderIds&ImageTypes=Backdrop&'+query};queries.append(row);raw.append(row.copy())
        paint={'at':100,'userId':uid,'look':css.copy(),'opacity':1,'box':{'width':50,'height':50}}
        return {'observation':{'schema':'j01-document-observer/v1','timeOrigin':origin,'insertions':[{'kind':'root'},{'kind':'hero'}],'firstHero':deepcopy(paint),'firstRow':deepcopy(paint)},'queries':{'source':'auto','requests':queries,'errors':[]},'errors':[]}
    initial=phase(1,'a');reload=phase(2,'b')
    def functional(origin):
        value=barrier(origin);value['empty']=False;value['expected']={'userId':uid,'serverId':server}
        for sample in value['samples']:sample['dom'].update(userId=uid,serverId=server,hero=True,row=True)
        return value
    raw.append({'requestGuid':'r','url':'http://rig/x','method':'GET'})
    return {'oracle':person,'interactive':initial,'coldReload':reload,'warmup':functional(1),'reloadSettled':functional(2),'artBudget':{'profile':'small-lan','limits':{'hero':1500,'row':1000}}},raw

def movies_only_case():
    obs,raw=canonical_j01();config={'featured':'auto','engine':'firefox','tier':'small','network':'lan','viewport':'360x740','layout':'mobile','look':'default'}
    oracle=obs['oracle'];oracle['prefs']['CustomPrefs'].update(libsCustom='1',libsHidden='unavailable-hidden');oracle['observedLayout']={'viewport':{'width':360,'height':740},'storedLayout':'mobile','rootClasses':'layout-mobile','bodyClasses':'','headerKind':'modern'}
    for read in oracle['reads']:
        if read['route'].startswith('/DisplayPreferences/'):
            read['body']=json.dumps(oracle['prefs']);read['sha256']=hashlib.sha256(read['body'].encode()).hexdigest()
    lib={'id':'movies','collectionType':'movies','hidden':False,'total':1,'items':[{'id':'movie1','type':'Movie'}]}
    plan={'schema':'j01-auto-pool-applicability/v1','basis':'visible-library-types','required':['movie','rated'],'notApplicable':['series'],'eligible':{'movie':['movies'],'series':[],'rated':['movies']}}
    obs['libraryEvidence']=[lib];obs['autoPoolApplicability']=plan;obs['artBudget'].update(applicable=True)
    for name in ('interactive','coldReload'):
        q=obs[name]['queries'];q['requests']=[row for row in q['requests'] if row['requestGuid'][-1]!='1'];q['applicability']=deepcopy(plan)
    raw=[row for row in raw if row['requestGuid'] not in ('a1','b1')]
    requests=[{'method':'GET','status':200,'route':'/Users/user/Views','body':{'Items':[{'Id':'movies','CollectionType':'movies'}]}},{'method':'GET','status':200,'route':'/Items?userId=user&ParentId=movies','body':{'Items':[{'Id':'movie1','Type':'Movie'}],'TotalRecordCount':1}}];seal_reads(requests)
    return {'configuration':config,'tests':[{'name':'J-01','passed':True,'observations':obs,'dom':{'width':360,'height':740},'browserRequests':raw}],'requests':requests},config

class Checks(unittest.TestCase):
    def test_pairwise_j01_browser_runner_parses(self):
        runner=Path(__file__).resolve().parents[1]/'plugin/tools/rig/e2e/pairwise-case.js'
        process=subprocess.run(['node','--check',str(runner)],capture_output=True,text=True)
        self.assertEqual(process.returncode,0,process.stderr)

    def test_j01_web_oracle_needs_one_real_json_script_bound_to_the_response(self):
        proof,_=canonical_j01(); oracle=proof['oracle']
        self.assertEqual(oracle_errors(oracle),[])
        row=next(r for r in oracle['reads'] if r['route']=='/web/')
        original=row['body']
        for body in (original+original,'<!--'+original+'-->',config_page({'heroSource':'latest'}),
                     original.replace('application/json','text/plain'),json.dumps(oracle['config'])):
            row.update(body=body,sha256=hashlib.sha256(body.encode()).hexdigest())
            self.assertTrue(oracle_errors(oracle),body)
        row.update(body=original,sha256=hashlib.sha256(original.encode()).hexdigest(),route='/web/velvetfin/config.json')
        self.assertTrue(oracle_errors(oracle))

    def test_real_terminal_and_quiet(self):
        p=barrier(1);raw=[{'requestGuid':'r','url':'http://rig/x','method':'GET'}];self.assertEqual(functional_barrier(p,'u',1,True,raw),[])
        for mutate in ('terminal','body','document','source','pending'):
            q=deepcopy(p)
            if mutate=='terminal':q['events'].pop()
            if mutate=='body':q['samples'][0]['dom']['root']=False
            if mutate=='document':q['samples'][1]['dom']['timeOrigin']=2
            if mutate=='source':q['schema']='native-pre-reload-warmup/v3'
            if mutate=='pending':q['samples'][1]['pending']=['r']
            self.assertTrue(functional_barrier(q,'u',1,True,raw),mutate)
        self.assertTrue(functional_barrier(p,'u',1,True,[]))
    def test_server_empty_and_falsified_body(self):
        case,config=empty_case();self.assertEqual(pairwise_errors(case,config,'u'),[])
        bad=deepcopy(case);bad['requests'][-1]['body']={'Items':[{'Id':'movie','Type':'Movie'}],'TotalRecordCount':1}
        self.assertTrue(pairwise_errors(bad,config,'u'))
        bad=deepcopy(case);bad['tests'][0]['observations']['initial']['media']=['movie'];self.assertTrue(pairwise_errors(bad,config,'u'))
        self.assertTrue(pairwise_errors(case,config,'wrong-actor'))
    def test_movies_only_pool_applicability_is_derived_from_server(self):
        case,config=movies_only_case();self.assertEqual(pairwise_errors(case,config,'user'),[])
        for request_id in ('a0','a2'):
            bad=deepcopy(case);queries=bad['tests'][0]['observations']['interactive']['queries']['requests'];queries[:]=[row for row in queries if row['requestGuid']!=request_id]
            self.assertTrue(pairwise_errors(bad,config,'user'),request_id)
        bad=deepcopy(case);bad['tests'][0]['observations']['autoPoolApplicability']['notApplicable']=['series','movie'];self.assertTrue(pairwise_errors(bad,config,'user'))
        bad=deepcopy(case);views=bad['requests'][0]['body']['Items'];views.append({'Id':'shows','CollectionType':'tvshows'});seal_reads(bad['requests']);self.assertTrue(pairwise_errors(bad,config,'user'))
        bad=deepcopy(case);bad['requests'][1]['bodyText']='{}';self.assertTrue(pairwise_errors(bad,config,'user'))

    def test_pairwise_saved_look_label_requires_distinct_colors_on_first_art(self):
        case,config=movies_only_case()
        config['look']='high-accent'
        test=case['tests'][0]
        obs=test['observations']
        oracle=obs['oracle']
        saved={'background':'midnight','accent':'#00ff00','play':'accent','radius':32,'blur':48}
        oracle['prefs']['CustomPrefs']['look']=json.dumps(saved)
        seal_oracle(oracle,{'/Users/Me':{'Id':'user'},'/DisplayPreferences/velvetfin?userId=user&client=velvetfin':oracle['prefs'],'/web/':oracle['config'],'/Velvetfin/Settings':oracle['settings']})
        colors={'--mq-bg-rgb':'8 12 24','--mq-accent-rgb':'0 255 0','--mq-play-bg-rgb':'0 255 0','--mq-radius':'32px','--mq-blur':'48px'}
        oracle['look']=colors
        for phase in ('interactive','coldReload'):
            for paint in ('firstHero','firstRow'):
                obs[phase]['observation'][paint]['look']=colors.copy()
        css='http://rig/web/velvetfin/theme.css?v=0123'
        obs['raw']={'timeOrigin':2,'resources':[{'name':css,'initiatorType':'link','transferSize':7200,'encodedBodySize':6900,'responseEnd':50}]}
        test['browserRequests'].append({'requestGuid':'css','url':css,'method':'GET','type':'stylesheet','status':200})
        self.assertTrue(pairwise_errors(case,config,'user'),'distinct saved colors must be bound to this execution')
        test['behaviours']=['VF-0376']
        self.assertEqual(pairwise_errors(case,config,'user'),[])
        bad=deepcopy(case)
        bad['tests'][0]['observations']['coldReload']['observation']['firstHero']['look']['--mq-accent-rgb']='229 9 20'
        self.assertTrue(pairwise_errors(bad,config,'user'))
        for key,value in (('transferSize',0),('responseEnd',101),('name','http://rig/web/themes/dark/theme.css')):
            bad=deepcopy(case)
            bad['tests'][0]['observations']['raw']['resources'][0][key]=value
            self.assertTrue(pairwise_errors(bad,config,'user'),key)
        bad=deepcopy(case)
        bad['tests'][0]['observations']['raw']['timeOrigin']=1
        self.assertTrue(pairwise_errors(bad,config,'user'),'stale stylesheet resource')

    def test_pairwise_saved_look_label_is_rejected_without_applicable_art(self):
        for build,actor in ((empty_case,'u'),(movies_only_case,'user')):
            case,config=build()
            case['tests'][0]['behaviours']=['VF-0376']
            self.assertTrue(pairwise_errors(case,config,actor))
    def test_canonical_first_paint_identity_requests_and_reload_are_independently_required(self):
        from j01_evidence import errors
        proof,raw=canonical_j01();row={'environment':{'engine':'firefox','layout':'desktop'},'setup':{'identity':{'userId':'user','serverId':'server'}},'rawDiagnostics':{'requests':raw},'j01':proof}
        self.assertEqual(errors(row),[])
        def first_look(x):x['j01']['interactive']['observation']['firstHero']['look']['--mq-accent-rgb']='1 2 3'
        def duplicate(x):x['j01']['interactive']['observation']['insertions'].append({'kind':'hero'})
        def actor(x):x['j01']['interactive']['observation']['firstRow']['userId']='wrong'
        def source(x):x['j01']['interactive']['queries']['requests'].pop()
        def origin(x):x['j01']['coldReload']['observation']['timeOrigin']=1
        def body(x):x['j01']['oracle']['reads'][0]['body']='{}'
        def pending(x):x['j01']['warmup']['samples'][-1]['pending']=['r']
        def budget(x):x['j01']['coldReload']['observation']['firstHero']['at']=1501
        for mutate in (first_look,duplicate,actor,source,origin,body,pending,budget):
            changed=deepcopy(row);mutate(changed);self.assertTrue(errors(changed),mutate.__name__)

if __name__=='__main__':unittest.main()

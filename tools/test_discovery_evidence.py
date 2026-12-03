"""Adversarial unit evidence only; synthetic records never qualify native M4."""
import base64,copy,hashlib,json,shutil,subprocess,tempfile,unittest
from pathlib import Path
from unittest.mock import patch
import discovery_evidence as d

ROOT=Path(__file__).resolve().parents[1]
UID='a'*32;OLD='b'*32;BASE='http://127.0.0.1:8197'

def response(url,status,body,fault=None,at=205):
    raw=json.dumps(body,separators=(',',':')).encode();headers={'x-velvetfin-test-fault':str(fault)} if fault else {}
    return {'url':url,'method':'GET','status':status,'at':at,'requestTimestamp':0.5,'requestId':'native.1','loaderId':'loader.1','faultId':str(fault) if fault else None,'headers':headers,'bytes':len(raw),'base64':base64.b64encode(raw).decode(),'sha256':d.sha(raw),'nativeBody':{'complete':True,'noRefetch':True,'durableMessages':True,'readBy':'direct native CDP Network.getResponseBody; no HTTP refetch','requestId':'native.1','loaderId':'loader.1','requestLoaderId':'loader.1','responseTimestamp':1,'loadingFinishedTimestamp':2,'startedAt':at+1,'finishedAt':at+2}}

def native_document(snapshot,loader='loader.1',frame='main',origin=100):
    at=snapshot['at'];url,separator,fragment=snapshot['url'].partition('#');reply={'frameTree':{'frame':{'id':frame,'loaderId':loader,'url':url,**({'urlFragment':'#'+fragment} if separator else {})}}}
    return {'schema':'native-document-observation/v1','supported':True,'errors':[],'before':{'method':'Page.getFrameTree','params':{},'startedAt':at-4,'finishedAt':at-3,'response':copy.deepcopy(reply)},'dom':{'startedAt':at-2,'finishedAt':at+1,'timeOrigin':origin,'documentStartedAt':origin,'performanceStartedAt':at-origin-1,'performanceFinishedAt':at-origin+1,'url':snapshot['url'],'topLevel':True,'snapshot':copy.deepcopy(snapshot)},'after':{'method':'Page.getFrameTree','params':{},'startedAt':at+2,'finishedAt':at+3,'response':copy.deepcopy(reply)}}

def record(identifier,passing=False):
    roots=[{'kind':'root-connected','rootId':index,'at':110+index,'url':BASE+'/web/#/home','userId':UID} for index in range(1,2 if passing else 3)]
    root={'id':1,'owner':UID,'visible':True,'rows':{'recent':['owned']},'hero':1,'errorRows':0};snapshot={'at':150,'userId':UID,'url':BASE+'/web/#/home','roots':[root]}
    doc={'documentStartedAt':100,'events':roots,'snapshots':[copy.deepcopy(snapshot)]};a={'userId':UID,'phase':'fresh-context','documentStartedAt':100,'roots':roots}
    r={'seed':1,'steps':[],'results':[],'startedAt':'1970-01-01T00:00:00.100Z','finishedAt':'1970-01-01T00:00:20.000Z','requests':[{'method':'GET','url':BASE+'/Users/'+UID,'status':200,'at':105}],'faults':[],'faultResponses':[],'console':[],'exceptions':[],'otherFailures':[],'serverBaseline':{'verified':True,'baselineSha256':'1'*64},'lifecycle':{'documents':[doc],'checks':[{'id':identifier,'passed':passing,'actual':a}]}}
    if identifier=='home-recovers-after-clear':
        url=BASE+'/Velvetfin/Settings';observed=500 if passing else 10301;after=copy.deepcopy(snapshot);after['at']=observed
        if not passing:after['roots'][0]['rows']={}
        res=response(url,503,{'error':'injected rig fault'},1)
        event={'id':1,'kind':'status','status':503,'method':'GET','url':url,'at':200,'completedAt':205,'injected':True,'bodySha256':res['sha256']}
        before=copy.deepcopy(snapshot);before['at']=290
        r['faults']=[event];r['faultResponses']=[res];r['requests'].append({'method':'GET','url':url,'status':503,'at':200});a={'baselineKnown':True,'navigationDuringWindow':False,'clearedAt':300,'observedAt':observed+10,'deadline':10300,'expectedRows':['recent'],'consumed':[event],'before':before,'after':after,'beforeNativeDocument':native_document(before),'afterNativeDocument':native_document(after)}
    elif identifier=='current-account-home':
        url=BASE+'/Items?userId='+OLD;event={'id':1,'kind':'reorder','method':'GET','url':url,'at':200,'responseStatus':200,'responseReceivedAt':210,'requestedUserId':OLD,'deliveredAt':300,'completedAt':301,'responseItemIds':['foreign'],'initiatorStack':'at Object.refreshLive (velvetfin.js:1)'}
        current=copy.deepcopy(snapshot);current.update(at=400);current['roots'][0]['rows']={'mylist':[] if passing else ['foreign']}
        r['faults']=[event];r['faultResponses']=[response(url,200,{'Items':[{'Id':'foreign'}]},at=301)];r['requests'].append({'method':'GET','url':url,'status':200,'at':200})
        a={'userId':UID,'membershipChecked':True,'snapshot':current,'truth':{'mylist':[],'rewatch':[],'continue':[]},'wrong':[] if passing else [{'row':'mylist','id':'foreign'}]}
    r['lifecycle']['checks'][0]['actual']=a
    r['nativeFaultRequests']=[]
    for event in r['faults']:
        initiator={'type':'script','stack':{'callFrames':[{'functionName':'refreshLive' if identifier=='current-account-home' else 'settings','url':BASE+'/web/velvetfin/velvetfin.js','lineNumber':10,'columnNumber':20}]}}
        event.update(requestGuid='request@fault',nativeRequestId='native.1',nativeInitiator={'source':'direct native CDP Network.requestWillBeSent.initiator','requestGuid':'request@fault','nativeRequestId':'native.1','url':event['url'],'method':'GET','initiator':initiator},initiatorStack=d._initiator_stack(initiator))
        r['requests'][1].update(requestGuid='request@fault',nativeRequestId='native.1');r['nativeFaultRequests'].append({'requestId':'native.1','url':event['url'],'method':'GET','initiator':initiator})
        if identifier=='home-recovers-after-clear':
            event['nativeInitiator'].update(frameId='main',loaderId='loader.1');r['nativeFaultRequests'][-1].update(frameId='main',loaderId='loader.1');r['faultResponses'][0].update(frameId='main');r['faultResponses'][0]['nativeBody'].update(requestFrameId='main',responseFrameId='main')
    return r


def set_fault_initiator(record, frames, *, parent=None, kind='script'):
    stack = {'callFrames': frames}
    if parent is not None:
        stack['parent'] = {'callFrames': parent}
    initiator={'type':kind,'stack':stack}
    event=record['faults'][0]
    event['nativeInitiator']['initiator']=initiator
    event['initiatorStack']=d._initiator_stack(initiator)
    record['nativeFaultRequests'][0]['initiator']=initiator


def malformed_next_up_record(mount='', path='/Shows/NextUp?Limit=40'):
    r=record('initial-home-mount',passing=True)
    url=BASE+mount+path;script=BASE+mount+'/web/velvetfin/velvetfin.js?v=fixture'
    raw=b'{"truncated":'
    event={'id':1,'kind':'malformed','status':200,'method':'GET','url':url,'at':200,'completedAt':205,
           'injected':True,'bodySha256':d.sha(raw),'requestGuid':'request@fault','nativeRequestId':'native.1',
           'nativeInitiator':{'source':'direct native CDP Network.requestWillBeSent.initiator','requestGuid':'request@fault',
                              'nativeRequestId':'native.1','url':url,'method':'GET','loaderId':'loader.1','frameId':'main'}}
    res=response(url,200,{},1)
    res.update(bytes=len(raw),base64=base64.b64encode(raw).decode(),sha256=d.sha(raw),frameId='main')
    res['nativeBody'].update(requestFrameId='main',responseFrameId='main')
    r['requests'].append({'method':'GET','url':url,'status':200,'at':200,'requestGuid':'request@fault','nativeRequestId':'native.1'})
    r.update(faults=[event],faultResponses=[res],nativeFaultRequests=[{'requestId':'native.1','url':url,'method':'GET',
                'loaderId':'loader.1','frameId':'main','requestTimestamp':res['requestTimestamp']}])
    set_fault_initiator(r,[{'functionName':name,'url':script,'lineNumber':10,'columnNumber':20}
                        for name in ('getJSON','readContinueSources')])
    observation={'producer':'explicit-node-native-api-oracle-and-passive-browser-DOM','userId':UID,
                 'nativeCurrentUser':{'status':200,'route':'/Users/'+UID,'returnedUserId':UID},'snapshot':{'userId':UID}}
    step={'action':'fault','value':541}
    r.update(steps=[step],results=[{'index':0,'at':'1970-01-01T00:00:01.000Z','step':step,
                                    'dom':{'roots':1,'heroes':1,'panels':0},'observation':observation}],
             finalObservation=observation,passed=True,setup={},
             rawDiagnostics={key:copy.deepcopy(r[key]) for key in ['requests','console','exceptions']},
             settlement={'complete':True,'pendingRequests':[],'faultEvents':[]})
    return r


def network_next_up_record(mount=''):
    r = malformed_next_up_record()
    r['steps'][0]['value'] = 58500
    r['requests'].pop()
    r.update(faults=[], faultResponses=[], nativeFaultRequests=[])
    raw = r['rawDiagnostics']
    raw['failedRequests'] = []
    for number, consumer in enumerate(('xhr', 'fetch', 'xhr'), 1):
        at = 200 + 300 * (number - 1)
        guid, request_id = f'failed-guid-{number}', f'failed-native-{number}'
        url = BASE + mount + '/Shows/NextUp?Limit=40&Fields=Genres'
        initiator = {'type': 'script', 'stack': {'callFrames': [
            {'functionName': name, 'url': BASE + mount + '/web/velvetfin/velvetfin.js?v=42',
             'lineNumber': 2, 'columnNumber': 3} for name in ('getJSON', 'continueWatching')
        ]}}
        failure = {'event': 'Network.loadingFailed', 'requestId': request_id, 'type': 'XHR' if consumer == 'xhr' else 'Fetch',
                   'timestamp': 2 + number + .04, 'errorText': 'net::ERR_FAILED', 'canceled': False, 'at': at + 40}
        r['nativeFaultRequests'].append({'requestId': request_id, 'url': url, 'method': 'GET', 'frameId': 'main',
                                         'loaderId': 'loader.1', 'requestTimestamp': 2 + number,
                                         'requestWallTime': at / 1000, 'initiator': initiator, 'loadingFailure': failure})
        r['requests'].append({'requestGuid': guid, 'nativeRequestId': request_id, 'type': consumer, 'url': url,
                              'method': 'GET', 'at': at})
        r['faults'].append({'id': 1, 'ruleId': 1, 'kind': 'network', 'injected': True, 'abortCode': 'failed', 'status': 0,
                            'url': url, 'method': 'GET', 'at': at, 'completedAt': at + 39,
                            'requestGuid': guid, 'nativeRequestId': request_id,
                            'nativeInitiator': {'source': 'direct native CDP Network.requestWillBeSent.initiator',
                                                'requestGuid': guid, 'nativeRequestId': request_id, 'url': url,
                                                'method': 'GET', 'frameId': 'main', 'loaderId': 'loader.1',
                                                'initiator': initiator},
                            'initiatorStack': d._initiator_stack(initiator)})
        raw['failedRequests'].append({'requestGuid': guid, 'nativeRequestId': request_id, 'method': 'GET', 'url': url,
                                      'error': 'net::ERR_FAILED', 'at': at + 41})
        r['console'].append({'type': 'error', 'url': url, 'text': 'Failed to load resource: net::ERR_FAILED', 'at': at + 42})
    raw.update({key: copy.deepcopy(r[key]) for key in ('requests', 'console')})
    return r


def network_views_warning_record(mount='', count=1, warning_count=None):
    r = network_next_up_record(mount)
    warning_count = count if warning_count is None else warning_count
    r['steps'][0]['value'] = 15
    r['faults'] = r['faults'][:count]
    r['nativeFaultRequests'] = r['nativeFaultRequests'][:count]
    r['requests'] = r['requests'][:count+1]
    r['rawDiagnostics']['failedRequests'] = r['rawDiagnostics']['failedRequests'][:count]
    r['requests'][0]['url'] = BASE+mount+'/Users/'+UID
    r['console'] = []
    asset = BASE+mount+'/web/velvetfin/velvetfin.js?v=42'
    api = BASE+mount+'/web/node_modules.jellyfin-apiclient.bundle.js?native'
    message = '[Velvetfin] library list unavailable; feeds wait until retry'
    for index, event in enumerate(r['faults']):
        at, url = 1000+index*160, BASE+mount+'/UserViews?userId='+UID
        native = r['nativeFaultRequests'][index]
        request = r['requests'][index+1]
        failed = r['rawDiagnostics']['failedRequests'][index]
        frames = [dict(functionName=name, url=source, lineNumber=i, columnNumber=10+i)
                  for i, (name, source) in enumerate(zip(['window.fetch', 'k', 'value', 'value', 'getJSON', ''],
                    ['velvetfin-test-instrumentation://metrics/init.js', api, api, api, asset, asset]))]
        initiator = {'type':'script', 'stack':{'callFrames':frames}}
        event.update(url=url, at=at, completedAt=at+7, initiatorStack=d._initiator_stack(initiator))
        event['nativeInitiator'].update(url=url, initiator=copy.deepcopy(initiator))
        native.update(url=url, requestTimestamp=10+index, requestWallTime=at/1000, initiator=initiator)
        native['loadingFailure'].update(timestamp=10+index+.020, at=at+20, type='Fetch')
        request.update(url=url, at=at, type='fetch')
        failed.update(url=url, at=at+19)
        r['console'].append(dict(type='error', url=url, text='Failed to load resource: net::ERR_FAILED', at=at+19))
        if index < warning_count:
            labels = ['window.fetch', 'k', 'e.value', 'e.value', 'Object.getJSON']
            lines = [f"    at {labels[i]} ({f['url']}:{f['lineNumber']+1}:{f['columnNumber']+1})" if i < 5
                     else f"    at {f['url']}:{f['lineNumber']+1}:{f['columnNumber']+1}" for i, f in enumerate(frames)]
            stack = '\n'.join(['TypeError: Failed to fetch', *lines, f'    at async Object.feedViews ({asset}:80:2)',
                               f'    at async readLibraryReadiness ({asset}:90:3)'])
            r['console'].append(dict(type='warning', url=asset, at=at+19, text=message+' '+stack,
                                    arguments=[message, {'message':'Failed to fetch', 'stack':stack}]))
    r['rawDiagnostics']['console'] = copy.deepcopy(r['console'])
    r['rawDiagnostics']['requests'] = copy.deepcopy(r['requests'])
    return r


def reordered_user_views_record(mount='', path='/UserViews'):
    r = malformed_next_up_record(mount)
    r['steps'][0]['value'] = 52057
    url = BASE + mount + path + '?userId=fixture'
    r['faults'][0].update(kind='reorder', url=url)
    for row in (r['faults'][0]['nativeInitiator'], r['nativeFaultRequests'][0], r['requests'][1], r['faultResponses'][0]):
        row['url'] = url
    r['rawDiagnostics']['requests'] = copy.deepcopy(r['requests'])
    set_fault_initiator(r, [{'functionName': name, 'url': BASE + mount + '/web/velvetfin/velvetfin.js?v=42',
                             'lineNumber': 3, 'columnNumber': 10} for name in ('getJSON', '')])
    return r


def seeded_switch_record(seed=4, profile='child-pg', switch_indices=(3, 21, 40, 41, 56)):
    """Build raw actions and observations from the supplied known seed schedule."""
    r = record('initial-home-mount', passing=True)
    r.update(seed=seed, profile=profile, steps=d.generated(seed))
    people = {'users': {role: {'Id': f'{number:032x}'} for number, role in enumerate(d.FIXTURES, 1)}}
    initial_actor = people['users'][profile]['Id']
    switch_roles = ('shared-device-b', 'adult-new') if profile == 'adult-new' else ('adult-new', 'shared-device-b')
    switches = {index: people['users'][switch_roles[pair % 2]]['Id'] for pair, index in enumerate(switch_indices)}
    server = 'e' * 32
    tokens = [f'{number:064x}' for number in range(1, len(switch_indices) + 2)]

    def identity(actor):
        return {'uid': actor, 'userId': actor, 'serverId': server}

    r['setup'] = {'completedAt': 900, 'bootstrap': {'verified': True, 'userId': initial_actor, 'serverId': server,
                                                    'nativeIdentity': identity(initial_actor), 'tokenSha256': tokens[0]}}
    actions, expected = [], []
    lower, actor, token_index = 900, initial_actor, 0
    for index, step in enumerate(r['steps']):
        start = 1000 + 200 * index
        if index in switches:
            new_actor = switches[index]
            actions.extend([
                {'kind': 'sign-out', 'completed': True, 'start': start + 1, 'completedAt': start + 2,
                 'userId': actor, 'nativeBefore': {'uid': actor, 'serverId': server},
                 'tokenSha256': tokens[token_index], 'remainingUserId': None, 'remainingTokenSha256': None},
                {'kind': 'sign-in', 'completed': True, 'start': start + 3, 'completedAt': start + 4,
                 'userId': new_actor, 'serverId': server, 'nativeIdentity': identity(new_actor),
                 'tokenSha256': tokens[token_index + 1]},
            ])
            expected.append({'start': start + 1, 'lower': lower, 'upper': start + 6, 'oldUser': actor,
                             'newUser': new_actor, 'oldToken': tokens[token_index], 'newToken': tokens[token_index + 1]})
            actor, token_index = new_actor, token_index + 1
        lower = start + 6
        observation = {'producer': 'explicit-node-native-api-oracle-and-passive-browser-DOM',
                       'startedAt': start + 5, 'at': lower, 'userId': actor, 'snapshot': {'userId': actor},
                       'nativeCurrentUser': {'status': 200, 'route': '/Users/' + actor, 'returnedUserId': actor}}
        r['results'].append({'index': index, 'step': step.copy(), 'observation': observation})
    r['rawDiagnostics'] = {'authenticationActions': actions}
    return r, people, expected


def pending_mylist_record(kind='reorder', mount=''):
    r=malformed_next_up_record()
    item='c'*32
    url=BASE+mount+'/web/#/home'
    writer={'stateId':1,'cacheId':2,'pendingId':3,'pending':True,'dirty':True,'queued':True,'owned':True}
    root={'id':1,'owner':UID,'visible':True,'rows':{'mylist':[item],'rewatch':[],'continue':[]},
          'hero':1,'errorRows':0,'mylistWriter':copy.deepcopy(writer)}
    snapshot={'at':1650,'url':url,'userId':UID,'roots':[copy.deepcopy(root)]}
    current={**copy.deepcopy(snapshot),'at':1700}
    baseline={**copy.deepcopy(snapshot),'at':1000}
    baseline['roots'][0]['mylistWriter'].update(dirty=False,queued=False)
    truth={'mylist':[],'rewatch':[],'continue':[]}
    before={'id':'current-account-home','passed':True,'at':'1970-01-01T00:00:01.004Z','actual':{'userId':UID,'snapshot':baseline,
            'membershipChecked':True,'truth':{**truth,'mylist':[item]},'wrong':[]}}
    proof={'row':'mylist','sourcePhase':1,'faultIndex':0,'observedAt':1700,
           'nativeDocument':native_document(current),'items':[{'id':item,'writeIndex':2,'baselineIndex':0}]}
    partial={'id':'current-account-home','passed':True,'at':'1970-01-01T00:00:01.704Z','actual':{'userId':UID,'snapshot':snapshot,
             'membershipChecked':False,'truth':truth,'wrong':[],'pendingMembership':proof}}
    endpoint=BASE+mount+'/Items?userId='+UID+'&IsFavorite=true&Recursive=true&IncludeItemTypes=Movie,Series'
    frames=[{'functionName':name,'url':BASE+mount+'/web/velvetfin/velvetfin.js?v=42',
             'lineNumber':1,'columnNumber':2} for name in ('getJSON','myList','refreshHomeFeed')]
    event={'id':1,'kind':kind,'method':'GET','url':endpoint,'at':900,'completedAt':22000,
           'plannedDelayMs':20329,'requestGuid':'request@mylist','nativeRequestId':'native.mylist',
           'nativeInitiator':{'source':'direct native CDP Network.requestWillBeSent.initiator',
                              'requestGuid':'request@mylist','nativeRequestId':'native.mylist','url':endpoint,
                              'method':'GET','frameId':'main','loaderId':'loader.1'}}
    if kind=='reorder':event.update(responseReceivedAt=950,responseStatus=200,requestedUserId=UID,deliveredAt=21999)
    else:event['delayElapsedMs']=21100
    write={'url':BASE+mount+'/UserFavoriteItems/'+item+'?userId='+UID,'method':'DELETE','status':200,
           'at':1500,'requestGuid':'request@unfavorite','nativeRequestId':'native.write'}
    r.update(faults=[event],faultResponses=[],requests=[{'url':BASE+'/Users/'+UID,'method':'GET','status':200,'at':105},
             {'url':endpoint,'method':'GET','status':200,'at':899,'requestGuid':'request@mylist','nativeRequestId':'native.mylist'},write],
             nativeFaultRequests=[{'requestId':'native.mylist','url':endpoint,'method':'GET',
                                   'frameId':'main','loaderId':'loader.1'}],console=[],exceptions=[],otherFailures=[],
             steps=[{'action':'favorite','value':0},{'action':'wait','value':0}],
             lifecycle={'documents':[{'documentStartedAt':100,'events':[],
                        'snapshots':[baseline,snapshot], 'current':current,'nativeDocument':native_document(current)}],
                        'checks':[before,partial]},startedAt='1970-01-01T00:00:00.100Z',
             finishedAt='1970-01-01T00:00:30.000Z')
    set_fault_initiator(r,frames)
    r['results']=[]
    for index,at in enumerate((1550,1800)):
        observed={'producer':'explicit-node-native-api-oracle-and-passive-browser-DOM','userId':UID,
                  'nativeCurrentUser':{'status':200,'route':'/Users/'+UID,'returnedUserId':UID},
                  'snapshot':{'userId':UID},'at':at,'startedAt':at-1}
        r['results'].append({'index':index,'step':r['steps'][index],
                             'at':f'1970-01-01T00:00:01.{at-1000:03d}Z',
                             'dom':{'roots':1,'heroes':1,'panels':0},'observation':observed})
    r['finalObservation']={**copy.deepcopy(r['results'][-1]['observation']),'at':25000,'startedAt':24999}
    r['rawDiagnostics']={key:copy.deepcopy(r[key]) for key in ('requests','console','exceptions')}
    return r


class DiscoveryTests(unittest.TestCase):
    def test_pending_mylist_membership_cannot_finish_before_its_actual_planned_release(self):
        issue='Pending My List membership lacks its exact owned request, writer and Unfavorite baseline'
        with patch('corpus_evidence.setup_errors',return_value=[]):
            for kind in ('delay','reorder'):
                with self.subTest(kind=kind):
                    r=pending_mylist_record(kind)
                    r['faults'][0]['completedAt']=2001
                    if kind=='reorder':r['faults'][0]['deliveredAt']=2000
                    self.assertIn(issue,d.record_errors(r,r['steps'],1,current=True))

    def test_pending_mylist_membership_requires_its_exact_held_writer_and_prior_native_unfavorite(self):
        issue='Pending My List membership lacks its exact owned request, writer and Unfavorite baseline'
        with patch('corpus_evidence.setup_errors',return_value=[]):
            for kind in ('delay','reorder'):
                for mount in ('','/jellyfin'):
                    r=pending_mylist_record(kind,mount)
                    self.assertEqual(d.record_errors(r,r['steps'],1,current=True),[])
                    self.assertIsNone(d.causal_witness(r,'current-account-home',True),
                                      'a partial check cannot earn complete account-membership credit')
            for count in (2,3):
                r=pending_mylist_record()
                for number in range(1,count):
                    event=copy.deepcopy(r['faults'][0]);request=copy.deepcopy(r['requests'][1])
                    protocol=copy.deepcopy(r['nativeFaultRequests'][0])
                    guid,native='request@burst-'+str(number),'native.burst-'+str(number)
                    event.update(at=1050+number,responseReceivedAt=1100+number,requestGuid=guid,nativeRequestId=native)
                    event['nativeInitiator'].update(requestGuid=guid,nativeRequestId=native)
                    request.update(at=1049+number,requestGuid=guid,nativeRequestId=native)
                    protocol.update(requestId=native)
                    r['faults'].append(event);r['requests'].append(request);r['nativeFaultRequests'].append(protocol)
                r['rawDiagnostics']['requests']=copy.deepcopy(r['requests'])
                r['lifecycle']['checks'][0]['actual']['snapshot']['at']=1200
                proof=r['lifecycle']['checks'][1]['actual']['pendingMembership'];proof['faultIndex']=count-1
                self.assertEqual(d.record_errors(r,r['steps'],1,current=True),[],
                                 'repeated rule IDs keep each genuine native request separate')
                proof['faultIndex']=0
                self.assertIn(issue,d.record_errors(r,r['steps'],1,current=True),'the latest eligible request is authoritative')
            mutations=[
                ('wrong row',lambda r:r['lifecycle']['checks'][1]['actual']['pendingMembership'].update(row='continue')),
                ('full claim',lambda r:r['lifecycle']['checks'][1]['actual'].update(membershipChecked=True)),
                ('future phase',lambda r:r['lifecycle']['checks'][1]['actual']['pendingMembership'].update(sourcePhase=2)),
                ('boolean phase',lambda r:r['lifecycle']['checks'][1]['actual']['pendingMembership'].update(sourcePhase=True)),
                ('wrong fault',lambda r:r['lifecycle']['checks'][1]['actual']['pendingMembership'].update(faultIndex=1)),
                ('wrong writer owner',lambda r:r['lifecycle']['checks'][1]['actual']['snapshot']['roots'][0]['mylistWriter'].update(owned=False)),
                ('clean writer',lambda r:r['lifecycle']['checks'][1]['actual']['snapshot']['roots'][0]['mylistWriter'].update(dirty=False)),
                ('unqueued writer',lambda r:r['lifecycle']['checks'][1]['actual']['snapshot']['roots'][0]['mylistWriter'].update(queued=False)),
                ('settled writer',lambda r:r['lifecycle']['checks'][1]['actual']['snapshot']['roots'][0]['mylistWriter'].update(pending=False)),
                ('changed cache',lambda r:r['lifecycle']['checks'][1]['actual']['snapshot']['roots'][0]['mylistWriter'].update(cacheId=3)),
                ('boolean state',lambda r:r['lifecycle']['checks'][1]['actual']['snapshot']['roots'][0]['mylistWriter'].update(stateId=True)),
                ('different root',lambda r:r['lifecycle']['checks'][1]['actual']['snapshot']['roots'][0].update(id=2)),
                ('different actor',lambda r:r['lifecycle']['checks'][1]['actual']['snapshot']['roots'][0].update(owner=OLD)),
                ('current writer settled',lambda r:r['lifecycle']['checks'][1]['actual']['pendingMembership']['nativeDocument']['dom']['snapshot']['roots'][0]['mylistWriter'].update(pending=False)),
                ('current cache replaced',lambda r:r['lifecycle']['checks'][1]['actual']['pendingMembership']['nativeDocument']['dom']['snapshot']['roots'][0]['mylistWriter'].update(cacheId=7)),
                ('bad native bracket',lambda r:r['lifecycle']['checks'][1]['actual']['pendingMembership']['nativeDocument'].update(errors=['torn native read'])),
                ('unretained historical snapshot',lambda r:r['lifecycle']['documents'][0].update(snapshots=[])),
                ('observed clock differs',lambda r:r['lifecycle']['checks'][1]['actual']['pendingMembership'].update(observedAt=1701)),
                ('different loader',lambda r:r['nativeFaultRequests'][0].update(loaderId='other')),
                ('wrong GET GUID',lambda r:r['requests'][1].update(requestGuid='foreign')),
                ('duplicate GET',lambda r:r['requests'].append(copy.deepcopy(r['requests'][1]))),
                ('wrong favorite filter',lambda r:r['faults'][0].update(url=r['faults'][0]['url'].replace('IsFavorite=true','IsFavorite=false'))),
                ('missing source',lambda r:set_fault_initiator(r,[{'functionName':'getJSON','url':BASE+'/web/velvetfin/velvetfin.js','lineNumber':1,'columnNumber':2}])),
                ('bad delay',lambda r:r['faults'][0].update(plannedDelayMs=30001)),
                ('delivered before observation',lambda r:r['faults'][0].update(deliveredAt=1699)),
                ('completed before observation',lambda r:r['faults'][0].update(completedAt=1699)),
                ('delay already due',lambda r:r['faults'][0].update(plannedDelayMs=100)),
                ('no upstream response',lambda r:r['faults'][0].pop('responseReceivedAt')),
                ('wrong write method',lambda r:r['requests'][2].update(method='POST')),
                ('failed write',lambda r:r['requests'][2].update(status=403)),
                ('wrong write actor',lambda r:r['requests'][2].update(url=r['requests'][2]['url'].replace(UID,OLD))),
                ('wrong write item',lambda r:r['requests'][2].update(url=r['requests'][2]['url'].replace('c'*32,'d'*32))),
                ('unbound write',lambda r:r['requests'][2].pop('nativeRequestId')),
                ('duplicate write',lambda r:r['requests'].append(copy.deepcopy(r['requests'][2]))),
                ('write before held response',lambda r:r['requests'][2].update(at=940)),
                ('write after snapshot',lambda r:r['requests'][2].update(at=1651)),
                ('no public Favorite action',lambda r:(r['steps'][0].update(action='wait'),r['results'][0]['step'].update(action='wait'))),
                ('write outside Favorite phase',lambda r:r['results'][0]['observation'].update(at=1499)),
                ('no strict baseline',lambda r:r['lifecycle']['checks'][0]['actual'].update(membershipChecked=False)),
                ('baseline after write',lambda r:r['lifecycle']['checks'][0]['actual']['snapshot'].update(at=1501)),
                ('baseline different cache',lambda r:r['lifecycle']['checks'][0]['actual']['snapshot']['roots'][0]['mylistWriter'].update(cacheId=9)),
                ('baseline not pending',lambda r:r['lifecycle']['checks'][0]['actual']['snapshot']['roots'][0]['mylistWriter'].update(pending=False)),
                ('baseline before held read',lambda r:r['lifecycle']['checks'][0]['actual']['snapshot'].update(at=899)),
                ('baseline different promise',lambda r:r['lifecycle']['checks'][0]['actual']['snapshot']['roots'][0]['mylistWriter'].update(pendingId=4)),
                ('snapshot different promise',lambda r:r['lifecycle']['checks'][1]['actual']['snapshot']['roots'][0]['mylistWriter'].update(pendingId=4)),
                ('current different promise',lambda r:r['lifecycle']['checks'][1]['actual']['pendingMembership']['nativeDocument']['dom']['snapshot']['roots'][0]['mylistWriter'].update(pendingId=4)),
                ('missing pending promise',lambda r:r['lifecycle']['checks'][1]['actual']['snapshot']['roots'][0]['mylistWriter'].pop('pendingId')),
                ('null pending promise',lambda r:r['lifecycle']['checks'][1]['actual']['snapshot']['roots'][0]['mylistWriter'].update(pendingId=None)),
                ('boolean pending promise',lambda r:r['lifecycle']['checks'][1]['actual']['snapshot']['roots'][0]['mylistWriter'].update(pendingId=True)),
                ('baseline lacks title',lambda r:r['lifecycle']['checks'][0]['actual']['truth'].update(mylist=[])),
                ('baseline row lacks title',lambda r:r['lifecycle']['checks'][0]['actual']['snapshot']['roots'][0]['rows'].update(mylist=[])),
                ('future baseline',lambda r:r['lifecycle']['checks'][1]['actual']['pendingMembership']['items'][0].update(baselineIndex=1)),
                ('missing item',lambda r:r['lifecycle']['checks'][1]['actual']['pendingMembership'].update(items=[])),
                ('duplicate item',lambda r:r['lifecycle']['checks'][1]['actual']['pendingMembership']['items'].append(copy.deepcopy(r['lifecycle']['checks'][1]['actual']['pendingMembership']['items'][0]))),
                ('unexplained MyList title',lambda r:r['lifecycle']['checks'][1]['actual']['snapshot']['roots'][0]['rows']['mylist'].append('d'*32)),
                ('other row mismatch',lambda r:r['lifecycle']['checks'][1]['actual']['snapshot']['roots'][0]['rows'].update(rewatch=['d'*32])),
                ('permission failure',lambda r:r['lifecycle']['checks'][1]['actual']['wrong'].append({'row':'mylist','id':'c'*32,'reason':'not visible to current account'})),
                ('final proof',lambda r:r['results'][1]['observation'].update(at=1699)),
                ('earlier proof copied into final check',lambda r:r['lifecycle']['checks'][1].update(at='1970-01-01T00:00:25.001Z')),
            ]
            for name,change in mutations:
                with self.subTest(name=name):
                    r=pending_mylist_record();change(r)
                    self.assertIn(issue,d.record_errors(r,r['steps'],1,current=True))

    def test_current_malformed_resume_requires_original_velvetfin_request_and_exact_bytes(self):
        issue = 'Malformed Resume fault lacks its exact Velvetfin request and response'
        with patch('corpus_evidence.setup_errors', return_value=[]):
            for mount in ('', '/jellyfin'):
                record = malformed_next_up_record(mount, '/UserItems/Resume?MediaTypes=Video&Limit=40')
                record['steps'][0]['value'] = 82518
                self.assertEqual(d.record_errors(record, record['steps'], 1, current=True), [])
                stock = [{'functionName': 'getResumeItems', 'url': BASE + mount + '/web/node_modules.axios.bundle.js',
                          'lineNumber': 1, 'columnNumber': 2}]
                for change in (lambda row: set_fault_initiator(row, stock),
                               lambda row: row['faultResponses'][0].update(base64='eA=='),
                               lambda row: row['faultResponses'][0].update(loaderId='other')):
                    altered = copy.deepcopy(record)
                    change(altered)
                    self.assertEqual(d.record_errors(altered, altered['steps'], 1, current=True), [issue])

    def test_current_next_up_network_fault_requires_its_direct_velvetfin_owner(self):
        error = 'Injected network fault lacks its exact native request, terminal and console diagnostic'
        unmatched = 'Unwaived native console diagnostic remains'
        with patch('corpus_evidence.setup_errors', return_value=[]):
            for mount in ('', '/jellyfin'):
                r = network_next_up_record(mount)
                self.assertEqual(d.record_errors(r, r['steps'], 1, current=True), [])

                stock = {'functionName': 'getNextUp', 'url': BASE + mount + '/web/node_modules.axios.bundle.js?v=42',
                         'lineNumber': 1, 'columnNumber': 100}
                frames = r['nativeFaultRequests'][0]['initiator']['stack']['callFrames']
                for reason, replacement, parent in (
                    ('stock twin at the exact URL', [stock], None),
                    ('Velvetfin only in an async parent', [stock], frames),
                    ('missing Continue Watching frame', frames[:1], None),
                    ('wrong versioned asset path', [frames[0], {**frames[1], 'url': BASE + '/other' + mount + '/web/velvetfin/velvetfin.js?v=42'}], None),
                ):
                    with self.subTest(mount=mount, reason=reason):
                        changed = copy.deepcopy(r)
                        set_fault_initiator(changed, replacement, parent=parent)
                        self.assertTrue(d._fault_identity(changed, changed['faults'][0]))
                        self.assertEqual(d.record_errors(changed, changed['steps'], 1, current=True), [error, unmatched])
                        self.assertEqual(d.record_errors(changed, changed['steps'], 1), [])

    def test_current_adjacent_network_aborts_require_unique_console_pairs(self):
        record = network_next_up_record()
        raw = record['rawDiagnostics']
        record['faults'] = record['faults'][:2]
        record['nativeFaultRequests'] = record['nativeFaultRequests'][:2]
        record['requests'] = record['requests'][:3]
        record['console'] = record['console'][:2]
        raw['failedRequests'] = raw['failedRequests'][:2]
        for index, start in enumerate((500, 526)):
            event, request = record['faults'][index], record['nativeFaultRequests'][index]
            request_time = 2 + start / 1000
            event.update(at=start, completedAt=start+3)
            request.update(requestTimestamp=request_time, requestWallTime=start/1000)
            request['loadingFailure'].update(timestamp=request_time+.023, at=start+23)
            record['requests'][index+1]['at'] = start
            raw['failedRequests'][index]['at'] = start+22
            record['console'][index]['at'] = start+22
        raw['requests'] = copy.deepcopy(record['requests'])
        raw['console'] = copy.deepcopy(record['console'])
        with patch('corpus_evidence.setup_errors', return_value=[]):
            self.assertEqual(d.record_errors(record, record['steps'], 1, current=True), [])
            for change in ('both candidates possible', 'duplicate console record', 'same native request twice'):
                with self.subTest(change=change):
                    altered = copy.deepcopy(record)
                    if change == 'both candidates possible':
                        altered['console'][0]['at'] = 527
                    elif change == 'duplicate console record':
                        altered['console'].append(copy.deepcopy(altered['console'][0]))
                    else:
                        altered['faults'][1] = copy.deepcopy(altered['faults'][0])
                    altered['rawDiagnostics']['console'] = copy.deepcopy(altered['console'])
                    self.assertIn('Injected network fault lacks its exact native request, terminal and console diagnostic',
                                  d.record_errors(altered, altered['steps'], 1, current=True))

    def test_current_empty_next_up_requires_the_exact_zero_byte_response_and_owner(self):
        issue = 'Empty Next Up fault lacks its exact Velvetfin request and response'
        with patch('corpus_evidence.setup_errors', return_value=[]):
            for mount in ('', '/jellyfin'):
                r = malformed_next_up_record(mount)
                empty_digest = d.sha(b'')
                r['steps'][0]['value'] = 33218
                r['faults'][0].update(kind='empty', bodySha256=empty_digest)
                r['faultResponses'][0].update(bytes=0, base64='', sha256=empty_digest)
                self.assertFalse(d.native_response(r['faultResponses'][0]), 'ordinary response proof still requires content')
                self.assertEqual(d.record_errors(r, r['steps'], 1, current=True), [])
                stock = {'functionName': 'queryFn', 'url': BASE + mount + '/web/native-next-up.js',
                         'lineNumber': 1, 'columnNumber': 2}
                substituted = copy.deepcopy(r)
                content = b'{}'
                digest = d.sha(content)
                substituted['faults'][0]['bodySha256'] = digest
                substituted['faultResponses'][0].update(
                    bytes=len(content), base64=base64.b64encode(content).decode(), sha256=digest)
                self.assertTrue(d.native_response(substituted['faultResponses'][0]))
                self.assertEqual(d.record_errors(substituted, substituted['steps'], 1, current=True), [issue])
                for change in (
                    lambda row: set_fault_initiator(row, [stock]),
                    lambda row: row['faultResponses'][0].update(bytes=1),
                    lambda row: row['faultResponses'][0].update(bytes=False),
                    lambda row: row['faultResponses'][0].pop('base64'),
                    lambda row: row['faultResponses'][0].update(base64='eA=='),
                    lambda row: row['faultResponses'][0].update(sha256=d.sha(b'x')),
                    lambda row: row['faultResponses'][0]['headers'].update({'content-length': '4'}),
                    lambda row: row['faultResponses'][0]['nativeBody'].update(complete=False),
                    lambda row: row['faultResponses'][0]['nativeBody'].update(noRefetch=False),
                    lambda row: row['faultResponses'][0].update(faultId='different'),
                ):
                    changed = copy.deepcopy(r)
                    change(changed)
                    self.assertEqual(d.record_errors(changed, changed['steps'], 1, current=True), [issue])

    def test_current_user_views_reorder_requires_its_direct_velvetfin_owner(self):
        error = 'UserViews fault lacks its exact Velvetfin request'
        with patch('corpus_evidence.setup_errors', return_value=[]):
            for mount in ('', '/jellyfin'):
                r = reordered_user_views_record(mount)
                self.assertEqual(d.record_errors(r, r['steps'], 1, current=True), [])

                stock = {'functionName': 'getViews', 'url': BASE + mount + '/web/node_modules.%40jellyfin.sdk.bundle.js?v=42',
                         'lineNumber': 1, 'columnNumber': 100}
                frames = r['nativeFaultRequests'][0]['initiator']['stack']['callFrames']
                for reason, replacement, parent, kind in (
                    ('stock twin at the exact URL', [stock], None, 'script'),
                    ('Velvetfin only in an async parent', [stock], frames, 'script'),
                    ('missing companion frame', frames[:1], None, 'script'),
                    ('named companion frame', [frames[0], {**frames[1], 'functionName': 'getLibraryViews'}], None, 'script'),
                    ('another origin', [frames[0], {**frames[1], 'url': 'http://127.0.0.1:8198' + mount + '/web/velvetfin/velvetfin.js'}], None, 'script'),
                    ('asset fragment', [frames[0], {**frames[1], 'url': frames[1]['url'] + '#alternative'}], None, 'script'),
                    ('wrong direct initiator type', frames, None, 'parser'),
                ):
                    with self.subTest(mount=mount, reason=reason):
                        changed = copy.deepcopy(r)
                        set_fault_initiator(changed, replacement, parent=parent, kind=kind)
                        self.assertTrue(d._fault_identity(changed, changed['faults'][0]))
                        self.assertEqual(d.record_errors(changed, changed['steps'], 1, current=True), [error])
                        self.assertEqual(d.record_errors(changed, changed['steps'], 1), [])

                row = reordered_user_views_record(mount, '/Users/' + UID + '/Views')
                self.assertTrue(d._fault_identity(row, row['faults'][0]))
                self.assertEqual(d.record_errors(row, row['steps'], 1, current=True), [error])

    def test_current_user_views_status_requires_its_direct_velvetfin_owner(self):
        error = 'UserViews fault lacks its exact Velvetfin request'
        with patch('corpus_evidence.setup_errors', return_value=[]):
            for mount in ('', '/jellyfin'):
                r = reordered_user_views_record(mount)
                r['steps'][0]['value'] = 36680
                r['faults'][0].update(kind='status', status=503, injected=True)
                self.assertEqual(d.record_errors(r, r['steps'], 1, current=True), [])
                stock = {'functionName': 'queryFn', 'url': BASE + mount + '/web/78701.10911a248782664da343.chunk.js',
                         'lineNumber': 0, 'columnNumber': 76586}
                set_fault_initiator(r, [stock])
                self.assertTrue(d._fault_identity(r, r['faults'][0]))
                self.assertEqual(d.record_errors(r, r['steps'], 1, current=True), [error])

    def test_current_malformed_user_views_binds_the_velvetfin_owner_and_exact_response(self):
        error = 'Malformed UserViews fault lacks its exact Velvetfin request and response'
        with patch('corpus_evidence.setup_errors', return_value=[]):
            for mount in ('', '/jellyfin'):
                r = reordered_user_views_record(mount)
                r['steps'][0]['value'] = 63478
                r['faults'][0].update(kind='malformed')
                self.assertEqual(d.record_errors(r, r['steps'], 1, current=True), [])

                stock = copy.deepcopy(r)
                set_fault_initiator(stock, [{'functionName':'getViews', 'url':BASE+mount+'/web/node_modules.%40jellyfin.sdk.bundle.js',
                                             'lineNumber':1, 'columnNumber':100}])
                self.assertTrue(d._fault_identity(stock, stock['faults'][0]))
                self.assertEqual(d.record_errors(stock, stock['steps'], 1, current=True), [error])

                changed = copy.deepcopy(r)
                body = b'{"different":'
                changed['faultResponses'][0].update(bytes=len(body), sha256=d.sha(body), base64=base64.b64encode(body).decode())
                changed['faults'][0]['bodySha256']=d.sha(body)
                self.assertEqual(d.record_errors(changed, changed['steps'], 1, current=True), [error])

    def test_current_library_list_warning_requires_exact_owned_status_and_unique_console_row(self):
        r = reordered_user_views_record('/jellyfin')
        event = r['faults'][0]
        emitted = response(event['url'], 503, {'error': 'injected rig fault'}, 1)
        emitted['frameId'] = 'main'
        emitted.update(requestWallTime=0.202, requestTimestamp=1)
        emitted['nativeBody'].update(requestFrameId='main', responseFrameId='main', responseTimestamp=1.002)
        r['nativeFaultRequests'][0].update(requestWallTime=0.202, requestTimestamp=1)
        event.update(kind='status', status=503, respondedAt=201, injected=True, bodySha256=emitted['sha256'])
        r['faultResponses'] = [emitted]
        r['requests'][-1].update(status=503)
        message = '[Velvetfin] library list unavailable; feeds wait until retry'
        r['console'] = [dict(type='warning', text=message + ' Response', arguments=[message, {'type': 'basic'}],
                             url=BASE + '/jellyfin/web/velvetfin/velvetfin.js?v=42', at=210)]
        for key in ('console', 'requests'):
            r['rawDiagnostics'][key] = copy.deepcopy(r[key])
        r['rawDiagnostics']['badResponses'] = [dict(url=event['url'], status=503, at=208)]
        with patch('corpus_evidence.setup_errors', return_value=[]):
            self.assertEqual(d.record_errors(r, r['steps'], 1, current=True), [])
            repeated=copy.deepcopy(r)
            native_id, guid='native.2','request@next-fault'
            next_event=copy.deepcopy(event)
            next_event.update(at=800,respondedAt=801,completedAt=805,requestGuid=guid,nativeRequestId=native_id)
            next_event['nativeInitiator'].update(requestGuid=guid,nativeRequestId=native_id)
            repeated['faults'].append(next_event)
            next_protocol=copy.deepcopy(r['nativeFaultRequests'][0])
            next_protocol.update(requestId=native_id,requestWallTime=0.802)
            repeated['nativeFaultRequests'].append(next_protocol)
            next_response=copy.deepcopy(emitted)
            next_response.update(requestId=native_id,at=805,requestWallTime=0.802)
            next_response['nativeBody'].update(requestId=native_id,startedAt=806,finishedAt=807)
            repeated['faultResponses'].append(next_response)
            repeated['requests'].append(dict(r['requests'][-1],nativeRequestId=native_id,requestGuid=guid,at=800))
            repeated['rawDiagnostics']['requests']=copy.deepcopy(repeated['requests'])
            repeated['rawDiagnostics']['badResponses'].append(dict(url=event['url'],status=503,at=808))
            self.assertEqual(d._library_list_warning_indices(repeated),{0})
            repeated['rawDiagnostics']['badResponses'][0]['at']=490
            self.assertEqual(d._library_list_warning_indices(repeated),set())
            for change in (
                lambda r: r['console'][0].update(url=BASE+'/web/velvetfin/velvetfin.js'),
                lambda r: r['console'][0].update(at=199),
                lambda r: r['console'][0]['arguments'][1].update(type='cors'),
                lambda r: r['console'].append(copy.deepcopy(r['console'][0])),
                lambda r: r['faultResponses'][0].update(faultId='wrong'),
                lambda r: r['faultResponses'][0].update(requestWallTime=1.202),
                lambda r: r['rawDiagnostics'].update(badResponses=[]),
                lambda r: set_fault_initiator(r, [{'functionName': 'queryFn',
                                                  'url': BASE + '/jellyfin/web/stock.js',
                                                  'lineNumber': 1, 'columnNumber': 2}]),
            ):
                altered = copy.deepcopy(r)
                change(altered)
                altered['rawDiagnostics']['console'] = copy.deepcopy(altered['console'])
                self.assertIn('Unwaived native console diagnostic remains',
                              d.record_errors(altered, altered['steps'], 1, current=True))

    def test_current_network_views_warning_requires_owned_terminal_pairs_and_exact_error_stack(self):
        issue = 'Unwaived native console diagnostic remains'
        with patch('corpus_evidence.setup_errors', return_value=[]):
            for mount, count, warnings in [('', 1, 1), ('/jellyfin', 2, 1), ('', 3, 3)]:
                r = network_views_warning_record(mount, count, warnings)
                self.assertEqual(d._network_fault_diagnostics(r)[0], [])
                pairs={}
                matched=d._network_library_warning_indices(r,'[Velvetfin] library list unavailable; feeds wait until retry',pairs)
                expected={event['nativeRequestId']:2*index+1 for index,event in enumerate(r['faults'][:warnings])}
                self.assertEqual(pairs,expected,'the optional output preserves each forced native request/warning pairing')
                self.assertEqual(matched,set(expected.values()))
                self.assertEqual(d._network_library_warning_indices(r,'[Velvetfin] library list unavailable; feeds wait until retry'),matched,
                                 'existing callers keep the same warning-index set')
                self.assertEqual(d.record_errors(r, r['steps'], 1, current=True), [])
            for mutate in [
                lambda r:r['console'][1].update(url=BASE+'/web/stock.js'),
                lambda r:r['console'][1]['arguments'][1].update(message='different failure'),
                lambda r:r['console'][1].update(at=999),
                lambda r:r['console'].append(copy.deepcopy(r['console'][1])),
                lambda r:r['rawDiagnostics']['failedRequests'].append(copy.deepcopy(r['rawDiagnostics']['failedRequests'][0])),
                lambda r:r['nativeFaultRequests'][0]['loadingFailure'].update(canceled=True),
                lambda r:r['nativeFaultRequests'][0]['loadingFailure'].update(requestId='other'),
                lambda r:r['nativeFaultRequests'][0].update(loaderId='other'),
                lambda r:r['requests'][1].update(requestGuid='other'),
                lambda r:r['requests'][1].update(status=200),
                lambda r:r['console'][1]['arguments'][1].update(stack='TypeError: Failed to fetch'),
                lambda r:set_fault_initiator(r, r['nativeFaultRequests'][0]['initiator']['stack']['callFrames']+
                    [dict(functionName='extra', url=BASE+'/web/velvetfin/velvetfin.js?v=42', lineNumber=1, columnNumber=1)]),
                lambda r:r['requests'][0].update(url=BASE+'/Users/another-actor'),
                lambda r:r['requests'][0].update(url='http://foreign.invalid/Users/'+UID),
                lambda r:r['requests'][0].update(status=401),
                lambda r:r['requests'][0].update(at=1001),
            ]:
                r = network_views_warning_record()
                mutate(r)
                r['rawDiagnostics']['console'] = copy.deepcopy(r['console'])
                r['rawDiagnostics']['requests'] = copy.deepcopy(r['requests'])
                self.assertIn(issue, d.record_errors(r, r['steps'], 1, current=True))
            for query in ['userId=foreign', 'userId='+UID+'&userId='+UID, 'userId='+UID+'&client=velvetfin',
                          'UserId='+UID, 'userId=']:
                r = network_views_warning_record()
                old = r['faults'][0]['url']
                url = old.split('?')[0]+'?'+query
                for row in [*r['faults'], r['faults'][0]['nativeInitiator'], *r['nativeFaultRequests'],
                            *r['requests'], *r['rawDiagnostics']['failedRequests'], *r['console']]:
                    if row.get('url') == old:
                        row['url'] = url
                r['rawDiagnostics']['console'] = copy.deepcopy(r['console'])
                r['rawDiagnostics']['requests'] = copy.deepcopy(r['requests'])
                self.assertIn(issue, d.record_errors(r, r['steps'], 1, current=True))
            ambiguous = network_views_warning_record(count=2, warning_count=1)
            ambiguous['console'].append(copy.deepcopy(ambiguous['console'][2]))
            ambiguous['rawDiagnostics']['console'] = copy.deepcopy(ambiguous['console'])
            pairs={}
            self.assertEqual(d._network_library_warning_indices(ambiguous,'[Velvetfin] library list unavailable; feeds wait until retry',pairs),set())
            self.assertEqual(pairs,{},'ambiguous evidence cannot populate the optional mapping')
            self.assertIn(issue, d.record_errors(ambiguous, ambiguous['steps'], 1, current=True))

    def test_current_library_parse_warning_requires_the_exact_marked_malformed_reply(self):
        issue = 'Unwaived native console diagnostic remains'
        r = reordered_user_views_record('/jellyfin')
        event = r['faults'][0]
        r['steps'][0]['value'] = 63478
        event.update(kind='malformed', respondedAt=201)
        r['faultResponses'][0]['at'] = 206
        prefix = '[Velvetfin] library list unavailable; feeds wait until retry'
        message = 'Unexpected end of JSON input'
        syntax = 'SyntaxError: ' + message
        r['console'] = [{'type':'warning', 'text':prefix+' '+syntax, 'at':207,
                         'url':BASE+'/jellyfin/web/velvetfin/velvetfin.js?v=42',
                         'arguments':[prefix, {'message':message, 'stack':syntax}]}]
        r['rawDiagnostics']['console'] = copy.deepcopy(r['console'])
        with patch('corpus_evidence.setup_errors', return_value=[]):
            self.assertEqual(d.record_errors(r, r['steps'], 1, current=True), [])
            for change in (
                lambda row: row['console'][0].update(at=205),
                lambda row: row['console'][0].update(url=BASE+'/jellyfin/web/velvetfin/velvetfin.js?v=other'),
                lambda row: row['console'][0]['arguments'][1].update(stack='SyntaxError: other'),
                lambda row: row['console'].append(copy.deepcopy(row['console'][0])),
                lambda row: row['faultResponses'][0].update(faultId='different'),
                lambda row: set_fault_initiator(row, [{'functionName':'getViews', 'url':BASE+'/jellyfin/web/stock.js',
                                                       'lineNumber':1, 'columnNumber':2}]),
            ):
                altered = copy.deepcopy(r)
                change(altered)
                altered['rawDiagnostics']['console'] = copy.deepcopy(altered['console'])
                self.assertIn(issue, d.record_errors(altered, altered['steps'], 1, current=True))

    def test_current_empty_views_binds_the_zero_bytes_and_exact_parse_warning(self):
        issue = 'Empty UserViews fault lacks its exact Velvetfin request and response'
        warning = 'Unwaived native console diagnostic remains'
        record = reordered_user_views_record('/jellyfin')
        record['steps'][0]['value'] = 71585
        record['faults'][0].update(kind='empty', bodySha256=d.sha(b''), respondedAt=201)
        response = record['faultResponses'][0]
        response.update(at=216, requestWallTime=0.195, bytes=0, base64='', sha256=d.sha(b''))
        response['nativeBody'].update(responseTimestamp=0.515, loadingFinishedTimestamp=0.508,
                                      startedAt=217, finishedAt=218)
        record['nativeFaultRequests'][0].update(requestWallTime=0.195)
        asset = BASE+'/jellyfin/web/velvetfin/velvetfin.js?v=42'
        native = BASE+'/jellyfin/web/node_modules.jellyfin-apiclient.bundle.js?26148176bec435074cdd'
        set_fault_initiator(record, [
            dict(functionName='value', url=native, lineNumber=1, columnNumber=14706),
            dict(functionName='getJSON', url=asset, lineNumber=4723, columnNumber=28),
            dict(functionName='', url=asset, lineNumber=13457, columnNumber=18),
        ])
        prefix = '[Velvetfin] library list unavailable; feeds wait until retry'
        message = "Failed to execute 'json' on 'Response': Unexpected end of JSON input"
        stack = (f'\n    at {native}:2:14844'
                 f'\n    at async Object.feedViews ({asset}:13489:51)'
                 f'\n    at async readLibraryReadiness ({asset}:13834:7)')
        record['console'] = [dict(type='warning', text=prefix+' SyntaxError: '+message+stack, at=213,
                                  url=asset, arguments=[prefix, {'message': message,
                                      'stack': 'SyntaxError: Unexpected end of JSON input'+stack}])]
        record['rawDiagnostics']['console'] = copy.deepcopy(record['console'])

        def replace_frames(row, before, after):
            entry = row['console'][0]
            entry['text'] = entry['text'].replace(before, after)
            entry['arguments'][1]['stack'] = entry['arguments'][1]['stack'].replace(before, after)

        with patch('corpus_evidence.setup_errors', return_value=[]):
            self.assertEqual(d.record_errors(record, record['steps'], 1, current=True), [])
            no_warning = copy.deepcopy(record)
            no_warning['console'] = no_warning['rawDiagnostics']['console'] = []
            self.assertEqual(d.record_errors(no_warning, no_warning['steps'], 1, current=True), [])
            for change in (lambda row: row['faultResponses'][0].update(faultId='wrong'),
                           lambda row: row['faultResponses'][0].update(base64='eA=='),
                           lambda row: row['faultResponses'][0]['nativeBody'].update(responseFrameId='other'),
                           lambda row: set_fault_initiator(row, [{'functionName': 'getViews',
                               'url': BASE+'/jellyfin/web/stock.js', 'lineNumber': 1, 'columnNumber': 2}])):
                altered = copy.deepcopy(record)
                change(altered)
                self.assertCountEqual(d.record_errors(altered, altered['steps'], 1, current=True), [issue, warning])
            for change in (
                lambda row: row['console'][0].update(at=209),
                lambda row: row['nativeFaultRequests'][0].pop('requestWallTime'),
                lambda row: row['faultResponses'][0].update(requestWallTime=0.194),
                lambda row: replace_frames(row, native, native+'-other'),
                lambda row: replace_frames(row, 'Object.feedViews', 'Object.other'),
                lambda row: replace_frames(row, f'({asset}:13834:7)', f'({asset}2:13834:7)'),
                lambda row: replace_frames(row, f'\n    at async readLibraryReadiness ({asset}:13834:7)', ''),
                lambda row: row['console'][0].update(text=prefix+' SyntaxError: Unexpected end of JSON input',
                    arguments=[prefix, {'message': 'Unexpected end of JSON input',
                                        'stack': 'SyntaxError: Unexpected end of JSON input'}]),
                lambda row: row['console'].append(copy.deepcopy(row['console'][0])),
            ):
                altered = copy.deepcopy(record)
                change(altered)
                altered['rawDiagnostics']['console'] = copy.deepcopy(altered['console'])
                self.assertEqual(d.record_errors(altered, altered['steps'], 1, current=True), [warning])

    def test_current_network_faults_account_only_for_exact_failed_requests_and_resource_messages(self):
        issue = 'Injected network fault lacks its exact native request, terminal and console diagnostic'
        unmatched = 'Unwaived native console diagnostic remains'

        def native(row):
            return row['nativeFaultRequests'][0]

        def failed(row):
            return row['rawDiagnostics']['failedRequests']

        with patch('corpus_evidence.setup_errors', return_value=[]):
            r = network_next_up_record()
            self.assertEqual(d.record_errors(r, r['steps'], 1, current=True), [])
            self.assertEqual(d.diagnostic_errors(r), [unmatched])

            for description, change in (
                ('unacknowledged abort', lambda row: row['faults'][0].pop('injected')),
                ('different abort code', lambda row: row['faults'][0].update(abortCode='aborted')),
                ('failed route dispatch', lambda row: row['faults'][0].update(error='route already handled')),
                ('missing direct terminal', lambda row: native(row).pop('loadingFailure')),
                ('direct terminal for another request', lambda row: native(row)['loadingFailure'].update(requestId='other')),
                ('direct terminal for another loader', lambda row: native(row).update(loaderId='other')),
                ('direct terminal for another frame', lambda row: native(row).update(frameId='other')),
                ('no native cancellation flag', lambda row: native(row)['loadingFailure'].pop('canceled')),
                ('unknown native cancellation flag', lambda row: native(row)['loadingFailure'].update(canceled=None)),
                ('direct terminal is a cancellation', lambda row: native(row)['loadingFailure'].update(canceled=True)),
                ('direct terminal is blocked', lambda row: native(row)['loadingFailure'].update(blockedReason='inspector')),
                ('wrong direct terminal type', lambda row: native(row)['loadingFailure'].update(type='Fetch')),
                ('direct terminal predates request', lambda row: native(row)['loadingFailure'].update(timestamp=2.9)),
                ('direct terminal predates dispatch', lambda row: native(row)['loadingFailure'].update(at=199)),
                ('direct terminal clock differs', lambda row: native(row)['loadingFailure'].update(timestamp=4)),
                ('wrong failed browser request ID', lambda row: failed(row)[0].update(nativeRequestId='other')),
                ('wrong failed browser GUID', lambda row: failed(row)[0].update(requestGuid='other')),
                ('wrong failed browser URL', lambda row: failed(row)[0].update(url=BASE+'/Shows/NextUp')),
                ('wrong failed browser method', lambda row: failed(row)[0].update(method='POST')),
                ('wrong failed browser error', lambda row: failed(row)[0].update(error='net::ERR_ABORTED')),
                ('failed browser delivery outside bound', lambda row: failed(row)[0].update(at=450)),
                ('duplicate failed browser row', lambda row: failed(row).append(copy.deepcopy(failed(row)[0]))),
                ('contradictory response body', lambda row: row['faultResponses'].append({'requestId': native(row)['requestId']})),
            ):
                with self.subTest(change=description):
                    changed = copy.deepcopy(r)
                    change(changed)
                    self.assertEqual(d.record_errors(changed, changed['steps'], 1, current=True), [issue, unmatched])

            changed = copy.deepcopy(r)
            changed['requests'][1]['status'] = 200
            changed['rawDiagnostics']['requests'][1]['status'] = 200
            self.assertEqual(d.record_errors(changed, changed['steps'], 1, current=True), [issue, unmatched])

            changed = copy.deepcopy(r)
            changed['console'].pop(0)
            changed['rawDiagnostics']['console'].pop(0)
            self.assertEqual(d.record_errors(changed, changed['steps'], 1, current=True), [issue])
            changed['nativeFaultRequests'][0].pop('loadingFailure')
            self.assertEqual(d.record_errors(changed, changed['steps'], 1, current=True), [issue])

            changed = copy.deepcopy(r)
            changed['faults'].append(copy.deepcopy(changed['faults'][0]))
            self.assertEqual(d.record_errors(changed, changed['steps'], 1, current=True), [issue])
            for extra, expected in (
                (r['console'][0], [issue, unmatched]),
                ({**r['console'][0], 'at': 2000}, [unmatched]),
                ({'type': 'error', 'text': 'e: CancelledError', 'url': BASE+'/web/hometab.chunk.js', 'at': 243}, [unmatched]),
                ({**r['console'][0], 'text': 'Failed to load resource: net::ERR_ABORTED'}, [unmatched]),
            ):
                with self.subTest(extra=extra['text'], at=extra['at']):
                    changed = copy.deepcopy(r)
                    changed['console'].append(extra.copy())
                    changed['rawDiagnostics']['console'].append(extra.copy())
                    self.assertEqual(d.record_errors(changed, changed['steps'], 1, current=True), expected)

    def test_seeded_auth_phases_bind_every_adjacent_owned_actor_and_issued_token(self):
        r, people, expected = seeded_switch_record()
        self.assertEqual(d._seeded_auth_phases(r, people), expected)
        self.assertEqual(len(expected), 5)
        self.assertEqual(expected[3]['lower'], expected[2]['upper'])

        def actions(row):
            return row['rawDiagnostics']['authenticationActions']

        def observe(row, index):
            return row['results'][index]['observation']

        for description, change in (
            ('changed seed', lambda row: row.update(seed=5)),
            ('changed generated step', lambda row: row['steps'][0].update(value=0)),
            ('claimed another initial profile', lambda row: row.update(profile='adult-new')),
            ('unverified bootstrap', lambda row: row['setup']['bootstrap'].update(verified=False)),
            ('bootstrap actor differs', lambda row: row['setup']['bootstrap']['nativeIdentity'].update(uid=UID)),
            ('lost ledger action', lambda row: actions(row).pop()),
            ('unordered action ledger', lambda row: actions(row).reverse()),
            ('incomplete logout', lambda row: actions(row)[0].update(completed=False)),
            ('uncleared identity', lambda row: actions(row)[0].update(remainingUserId=UID)),
            ('incorrect previous token at a later switch', lambda row: actions(row)[2].update(tokenSha256='d' * 64)),
            ('reused bootstrap token on a return to an actor', lambda row: actions(row)[3].update(tokenSha256=expected[0]['oldToken'])),
            ('departing actor belongs to another server', lambda row: actions(row)[0]['nativeBefore'].update(serverId=UID)),
            ('arriving actor belongs to another server', lambda row: actions(row)[1]['nativeIdentity'].update(serverId=UID)),
            ('returned actor differs', lambda row: observe(row, 3)['nativeCurrentUser'].update(returnedUserId=UID)),
            ('wrong previous snapshot actor', lambda row: observe(row, 2)['snapshot'].update(userId=UID)),
            ('prior window excludes logout', lambda row: observe(row, 2).update(at=expected[0]['start'] + 1)),
            ('following window excludes recovery', lambda row: observe(row, 3).update(startedAt=expected[0]['start'])),
        ):
            with self.subTest(description):
                changed = copy.deepcopy(r)
                change(changed)
                with self.assertRaises(ValueError):
                    d._seeded_auth_phases(changed, people)

        for description, role, actor in (('foreign fixture', 'child-pg', UID),
                                         ('ambiguous fixture', 'adult-new', people['users']['adult-history']['Id'])):
            with self.subTest(description):
                foreign_people = copy.deepcopy(people)
                foreign_people['users'][role]['Id'] = actor
                with self.assertRaises(ValueError):
                    d._seeded_auth_phases(r, foreign_people)

    def test_first_seeded_switch_is_bounded_by_completed_native_setup(self):
        r, people, expected = seeded_switch_record(seed=24, profile='adult-history', switch_indices=(0,))
        self.assertEqual(d._seeded_auth_phases(r, people), expected)
        r['setup']['completedAt'] = expected[0]['start'] + 1
        with self.assertRaises(ValueError):
            d._seeded_auth_phases(r, people)

    def test_current_native_auth_uses_only_independent_frozen_socket_and_http_pairs(self):
        with tempfile.TemporaryDirectory(dir=ROOT/'.test-results') as folder:
            root=Path(folder).resolve()
            bundle=root/'.test-results/rig-inputs/frozen-run'
            run=root/'.test-results/rig-receipts/run-1'
            reader=d.Reader(root)

            def bind(path, raw):
                path.parent.mkdir(parents=True,exist_ok=True)
                path.write_bytes(raw)
                digest=d.sha(raw)
                reader.read(path.relative_to(root).as_posix(),digest,json_value=None,artifact=False)
                return {'path':str(path),'sha256':digest}

            authority_bytes=d._AUTH_VERIFIER.read_bytes()
            verifier=root/'tools/native_auth_evidence.py'
            verifier.parent.mkdir()
            verifier.write_bytes(authority_bytes)
            frozen_bytes=authority_bytes+b'\n# Retained auditor from an earlier frozen run.\n'
            frozen_verifier=bind(bundle/'tools/native_auth_evidence.py',frozen_bytes)
            self.assertNotEqual(frozen_verifier['sha256'],d._AUTH_VERIFIER_SHA)
            sources={name:bind(bundle/'plugin/tools/rig/e2e'/name,name.encode()) for name in
                     ('program.js','session-diagnostics.js','native-auth-observer.js','metrics.js')}

            r, people, phases = seeded_switch_record()
            fixture_path = run/'people.json'
            fixture = bind(fixture_path, json.dumps(people).encode())
            r['console']=[{'type':'error','url':BASE+'/web/sdk.js','text':'first captured socket error'}]
            raw=r['rawDiagnostics']
            raw.update({key:copy.deepcopy(r[key]) for key in ['requests','console','exceptions']})
            raw.update(sockets=[{'errors':['first captured socket error']}],handshakes=[{'status':101}],
                       nativeAuthTrace={'schema':'native-auth-cdp/v2','helper':copy.deepcopy(sources['native-auth-observer.js']),
                                        'instrumentation':{'creator':copy.deepcopy(sources['metrics.js'])}})
            r['setup']['producerInputs']=[copy.deepcopy(source) for name, source in sources.items() if name!='metrics.js']
            r['settlement']={'complete':True,'pendingRequests':[],'faultEvents':[]}
            r['authQualification']={'startup':[{'socketIndex':1,'consoleIndex':1,'errorIndex':0}],'logout':[{'httpIndex':0}]}
            context=(reader,run,{},bundle.relative_to(root).as_posix())
            socket_error='Unmatched current native WebSocket diagnostic remains'
            console_error='Unwaived native console diagnostic remains'
            provenance_error='Current native authentication provenance did not replay'
            response_error='Fresh current replay raw session diagnostics missing or failed'
            replay={'startup':[{'socketIndex':0,'errorIndex':0,'consoleIndex':0,'requestId':'native.1'}],
                    'logout':[{'httpIndex':0,'consoleIndex':0}],
                    'problems':['Capture v2 is evidence only; no native-auth error is qualified']}
            with patch.object(d,'_AUTH_VERIFIER',verifier),patch('corpus_evidence.setup_errors',return_value=[]), \
                 patch.object(d.native_auth_evidence,'audit',return_value=replay) as audit:
                self.assertEqual(d.diagnostic_errors(r,True,current=True,auth_context=context),[])
                audit.assert_called_once_with(raw,r['setup']['bootstrap'],root,run,{},reader.consumed,seeded_phases=phases)
                self.assertEqual(d.diagnostic_errors(r,True,current=True),[console_error,socket_error])

                connecting=copy.deepcopy(r)
                connecting_raw=connecting['rawDiagnostics']
                observer='velvetfin-test-instrumentation://native-socket-close/init.js'
                terminal='WebSocket is closed before the connection is established.'
                warning={'type':'warning','url':observer,
                         'text':f"WebSocket connection to 'ws://127.0.0.1/socket' failed: {terminal}"}
                connecting['console'].append(warning)
                connecting_raw['console'].append(copy.deepcopy(warning))
                connecting_raw['sockets'].append({'errors':[terminal]})
                connecting_raw['nativeAuthTrace']['closeCapture']={'url':observer}
                close={'kind':'seeded-native-connecting-close','socketIndex':1,'errorIndex':0,
                       'consoleIndex':1,'requestId':'native.close'}
                audit.return_value={**replay,'startup':[*replay['startup'],close]}
                self.assertEqual(d.diagnostic_errors(connecting,True,current=True,auth_context=context),[])
                late_upgrade={**close,'kind':'seeded-native-connecting-late-upgrade'}
                audit.return_value={**replay,'startup':[*replay['startup'],late_upgrade]}
                self.assertEqual(d.diagnostic_errors(connecting,True,current=True,auth_context=context),[])
                extra_warning=copy.deepcopy(connecting)
                extra_warning['console'].append(copy.deepcopy(warning))
                extra_warning['rawDiagnostics']['console'].append(copy.deepcopy(warning))
                self.assertEqual(d.diagnostic_errors(extra_warning,True,current=True,auth_context=context),[console_error])
                audit.return_value={**replay,'startup':[*replay['startup'],{**close,'kind':'logout-retry'}]}
                self.assertEqual(d.diagnostic_errors(connecting,True,current=True,auth_context=context),
                                 [provenance_error,console_error,socket_error])
                audit.return_value=replay

                extra=copy.deepcopy(r)
                extra['console'].append({'type':'error','url':BASE+'/web/sdk.js','text':'extra error'})
                extra['rawDiagnostics']['console']=copy.deepcopy(extra['console'])
                extra['rawDiagnostics']['sockets'].append({'errors':['extra error']})
                self.assertEqual(d.diagnostic_errors(extra,True,current=True,auth_context=context),
                                 [console_error,socket_error])
                extra=copy.deepcopy(r)
                extra['rawDiagnostics']['badResponses']=[{'status':401,'url':BASE+'/System/Info'}]
                self.assertEqual(d.diagnostic_errors(extra,True,current=True,auth_context=context),
                                 [response_error])

                extra['console'].append({'type':'error','url':BASE+'/System/Info',
                                         'text':'Failed to load resource: the server responded with a status of 401 (Unauthorized)'})
                extra['rawDiagnostics']['console']=copy.deepcopy(extra['console'])
                pair = {'kind':'seeded-literal-null','httpIndex':0,'consoleIndex':1,'requestId':'native.2'}
                audit.return_value={**replay,'logout':[pair]}
                self.assertEqual(d.diagnostic_errors(extra,True,current=True,auth_context=context),[])
                self.assertEqual(d.diagnostic_errors(extra,True,current=True),[console_error,response_error,socket_error])

                bitrate = copy.deepcopy(extra)
                for row in (bitrate['console'][1], bitrate['rawDiagnostics']['console'][1],
                            bitrate['rawDiagnostics']['badResponses'][0]):
                    row['url'] = BASE + '/Playback/BitrateTest?Size=500000'
                overlap = {**pair, 'kind': 'seeded-bitrate-revocation-overlap'}
                audit.return_value={**replay,'logout':[overlap]}
                self.assertEqual(d.diagnostic_errors(bitrate,True,current=True,auth_context=context),[])
                self.assertEqual(d.diagnostic_errors(extra,True,current=True,auth_context=context),
                                 [provenance_error,console_error,response_error,socket_error])

                logout = copy.deepcopy(extra)
                for row in (logout['console'][1], logout['rawDiagnostics']['console'][1],
                            logout['rawDiagnostics']['badResponses'][0]):
                    row['url'] = BASE + '/Sessions/Logout'
                native_overlap = {**pair, 'kind': 'seeded-native-logout-overlap'}
                audit.return_value={**replay,'logout':[native_overlap]}
                self.assertEqual(d.diagnostic_errors(logout,True,current=True,auth_context=context),[])
                self.assertEqual(d.diagnostic_errors(extra,True,current=True,auth_context=context),
                                 [provenance_error,console_error,response_error,socket_error])

                audit.return_value={**replay,'logout':[{**pair,'kind':'literal-null-sentinel'}]}
                self.assertEqual(d.diagnostic_errors(extra,True,current=True,auth_context=context),
                                 [console_error,response_error])
                for pairs in ([pair, pair], [{**pair,'httpIndex':True}], [{**pair,'consoleIndex':0}],
                              [{**pair,'requestId':'native.1'}], [{**pair,'httpIndex':9}]):
                    with self.subTest(invalid_audited_pairs=pairs):
                        audit.return_value={**replay,'logout':pairs}
                        self.assertEqual(d.diagnostic_errors(extra,True,current=True,auth_context=context),
                                         [provenance_error,console_error,response_error,socket_error])

                audit.return_value={**replay,'logout':[pair]}
                for edit in ({'url':BASE+'/UserViews'},{'status':403}):
                    altered = copy.deepcopy(extra)
                    altered['rawDiagnostics']['badResponses'][0].update(edit)
                    self.assertEqual(d.diagnostic_errors(altered,True,current=True,auth_context=context),
                                     [provenance_error,console_error,response_error,socket_error])

                audit.return_value=replay

                audit.reset_mock()
                frozen=Path(frozen_verifier['path']).relative_to(root).as_posix()
                reader.consumed.pop(frozen)
                self.assertIn(provenance_error,d.diagnostic_errors(r,True,current=True,auth_context=context))
                reader.consumed[frozen]=frozen_verifier['sha256']
                for invalid_digest in ('f'*63,'z'*64,True):
                    reader.consumed[frozen]=invalid_digest
                    self.assertIn(provenance_error,d.diagnostic_errors(r,True,current=True,auth_context=context))
                reader.consumed[frozen]=frozen_verifier['sha256']
                for file,original in ((Path(frozen_verifier['path']),frozen_bytes),(verifier,authority_bytes)):
                    file.write_bytes(original+b'\n# altered after its hash was bound\n')
                    try:
                        self.assertIn(provenance_error,d.diagnostic_errors(r,True,current=True,auth_context=context))
                    finally:
                        file.write_bytes(original)
                altered=copy.deepcopy(r)
                altered['setup']['producerInputs'][0]['sha256']='f'*64
                self.assertIn(provenance_error,d.diagnostic_errors(altered,True,current=True,auth_context=context))

                impostor=bind(root/'foreign/native-auth-observer.js',b'native-auth-observer.js')
                altered=copy.deepcopy(r);altered['rawDiagnostics']['nativeAuthTrace']['helper']=impostor
                self.assertIn(provenance_error,d.diagnostic_errors(altered,True,current=True,auth_context=context))
                fixture_relative = fixture_path.relative_to(root).as_posix()
                reader.consumed.pop(fixture_relative)
                self.assertIn(provenance_error,d.diagnostic_errors(r,True,current=True,auth_context=context))
                reader.consumed[fixture_relative] = fixture['sha256']
                fixture_path.write_text('{}',encoding='utf-8')
                self.assertIn(provenance_error,d.diagnostic_errors(r,True,current=True,auth_context=context))
                fixture_path.write_bytes(json.dumps(people).encode())
                audit.assert_not_called()

                for altered in ({**replay,'startup':replay['startup']*2},
                                {**replay,'problems':[*replay['problems'],'failed capture']}):
                    audit.return_value=altered
                    self.assertEqual(d.diagnostic_errors(r,True,current=True,auth_context=context),
                                     [provenance_error,console_error,socket_error])

    def test_current_next_up_malformed_fault_requires_exact_velvetfin_request_and_body(self):
        issue='Malformed Next Up fault lacks its exact Velvetfin request and response'
        with patch('corpus_evidence.setup_errors',return_value=[]):
            for mount in ('','/jellyfin'):
                r=malformed_next_up_record(mount)
                self.assertEqual(d.record_errors(r,r['steps'],1,current=True),[])

            def stock_frames(r):
                set_fault_initiator(r,[{'functionName':name,'url':BASE+'/web/hometab.chunk.js','lineNumber':10,'columnNumber':20}
                                     for name in ('getJSON','readContinueSources')])

            def wrong_body(r):
                raw=b'{"different":'
                r['faultResponses'][0].update(bytes=len(raw),base64=base64.b64encode(raw).decode(),sha256=d.sha(raw))
                r['faults'][0]['bodySha256']=d.sha(raw)
                self.assertTrue(d.native_response(r['faultResponses'][0]))

            def change_frame(r, transform):
                frames=copy.deepcopy(r['nativeFaultRequests'][0]['initiator']['stack']['callFrames'])
                transform(frames)
                set_fault_initiator(r,frames)

            for name,change in [
                ('stock consumer',stock_frames),
                ('missing reader frame',lambda r:change_frame(r,lambda frames:frames.pop())),
                ('foreign frame origin',lambda r:change_frame(r,lambda frames:frames[0].update(url='http://127.0.0.1:8198/web/velvetfin/velvetfin.js'))),
                ('frame outside selected mount',lambda r:change_frame(r,lambda frames:frames[1].update(url=BASE+'/jellyfin/web/velvetfin/velvetfin.js'))),
                ('missing native request',lambda r:r['nativeFaultRequests'].clear()),
                ('duplicate native request',lambda r:r['nativeFaultRequests'].append(copy.deepcopy(r['nativeFaultRequests'][0]))),
                ('duplicate native response',lambda r:r['faultResponses'].append(copy.deepcopy(r['faultResponses'][0]))),
                ('wrong native loader',lambda r:r['nativeFaultRequests'][0].update(loaderId='another-loader')),
                ('wrong response identity',lambda r:r['faultResponses'][0].update(requestId='native.2')),
                ('wrong status',lambda r:r['faultResponses'][0].update(status=201)),
                ('wrong fault marker',lambda r:r['faultResponses'][0]['headers'].update({'x-velvetfin-test-fault':'2'})),
                ('different exact bytes',wrong_body),
            ]:
                with self.subTest(change=name):
                    r=malformed_next_up_record();change(r)
                    self.assertEqual(d.record_errors(r,r['steps'],1,current=True),[issue])
                    self.assertEqual(d.record_errors(r,r['steps'],1),[])

    def test_native_document_v2_uses_an_independent_browser_wall_clock_bracket(self):
        snapshot={'at':150,'url':BASE+'/web/#/home','userId':UID,'roots':[]}
        legacy=native_document(snapshot)
        expected=('main','loader.1',snapshot['url'],100)
        self.assertEqual(d.native_document_identity(legacy,snapshot),expected)
        proof=copy.deepcopy(legacy);proof['schema']='native-document-observation/v2'
        proof['dom'].update(browserStartedAt=149,browserFinishedAt=150,performanceStartedAt=1049,performanceFinishedAt=1050)
        self.assertEqual(d.native_document_identity(proof,snapshot),expected)
        bad=copy.deepcopy(proof);bad['schema']='native-document-observation/v1'
        self.assertIsNone(d.native_document_identity(bad,snapshot))
        for mutate in [
            lambda p:p['dom'].pop('browserStartedAt'),
            lambda p:p['dom'].update(browserStartedAt=151),
            lambda p:p['dom'].update(browserFinishedAt=149),
            lambda p:p['dom'].update(browserStartedAt=147),
            lambda p:p['dom'].update(browserFinishedAt=152),
            lambda p:p['dom'].update(performanceStartedAt=1051),
            lambda p:p['before'].update(finishedAt=149),
            lambda p:p['after'].update(startedAt=150),
            lambda p:p['after']['response']['frameTree']['frame'].update(loaderId='different'),
        ]:
            bad=copy.deepcopy(proof);mutate(bad)
            self.assertIsNone(d.native_document_identity(bad,snapshot))

    def test_native_document_v3_orders_renderer_and_node_clocks_independently(self):
        snapshot={'at':150,'url':BASE+'/web/#/home','userId':UID,'roots':[]}
        expected=('main','loader.1',snapshot['url'],100)
        proof=native_document(snapshot)
        proof['schema']='native-document-observation/v3'
        proof['dom'].update(startedAt=145,finishedAt=147,browserStartedAt=150,browserFinishedAt=150,
                            performanceStartedAt=50,performanceFinishedAt=50.1)
        proof['before'].update(startedAt=144,finishedAt=145)
        proof['after'].update(startedAt=147,finishedAt=149)
        self.assertEqual(d.native_document_identity(proof,snapshot),expected)
        for mutate in [
            lambda p:p.update(schema='native-document-observation/v2'),
            lambda p:p['before'].update(finishedAt=146),
            lambda p:p['after'].update(startedAt=146),
            lambda p:p['dom'].update(finishedAt=144),
            lambda p:p['dom'].update(browserStartedAt=151),
            lambda p:p['dom'].update(browserFinishedAt=149),
            lambda p:p['dom'].update(performanceStartedAt=51),
            lambda p:p['after']['response']['frameTree']['frame'].update(loaderId='different'),
            lambda p:p['dom'].update(topLevel=False),
        ]:
            bad=copy.deepcopy(proof);mutate(bad)
            self.assertIsNone(d.native_document_identity(bad,snapshot))

    def first_completion_record(self,empty=False):
        r=record('home-recovers-after-clear',passing=True)
        a=r['lifecycle']['checks'][0]['actual'];before=a['before']
        before['roots'][0].update(renderPending=True,pendingRows=['row'+str(index) for index in range(15)],
                                  rows={'row'+str(index):[] for index in range(15)})
        complete=copy.deepcopy(before);complete['at']=500
        complete['roots'][0].update(renderPending=False,pendingRows=[],rows={} if empty else {'recent':['movie'],'libraries':['library']})
        after=copy.deepcopy(complete);after['at']=700
        a.update(baselineKnown=False,expectedRows=[],deadline=35200,observedAt=710,after=after,
                 beforeNativeDocument=native_document(before),afterNativeDocument=native_document(after),
                 firstCompletion={'snapshot':complete,'nativeDocument':native_document(complete),'acquiredAt':510,
                                  'expectedRows':[] if empty else ['recent','libraries']})
        r.update(passed=True,setup={},settlement={'complete':True,'pendingRequests':[],'faultEvents':[]},
                 finalObservation=malformed_next_up_record()['finalObservation'],
                 rawDiagnostics={key:copy.deepcopy(r[key]) for key in ['requests','console','exceptions']})
        return r

    def test_current_unknown_recovery_rederives_first_completion_and_later_confirmation(self):
        issue='Current unknown-baseline recovery lacks exact first completion and independent confirmation'
        with patch('corpus_evidence.setup_errors',return_value=[]):
            for empty in (False,True):
                r=self.first_completion_record(empty)
                self.assertEqual(d.record_errors(r,[],1,current=True),[])
                self.assertIsNone(d.causal_witness(r,'home-recovers-after-clear',True),
                                  'First completion cannot invent a pre-fault recovery baseline')
            for name,change in [
                ('missing acquisition',lambda a:a.pop('firstCompletion')),
                ('deleted proof and false known claim',lambda a:(a.pop('firstCompletion'),a.update(baselineKnown=True))),
                ('missing baseline flag',lambda a:a.pop('baselineKnown')),
                ('known claim',lambda a:a.update(baselineKnown=True)),
                ('old expected rows',lambda a:a.update(expectedRows=['recent'])),
                ('new expected rows',lambda a:a['firstCompletion'].update(expectedRows=['recent'])),
                ('pending acquisition',lambda a:a['firstCompletion']['snapshot']['roots'][0].update(pendingRows=['recent'])),
                ('legacy acquisition',lambda a:a['firstCompletion']['snapshot']['roots'][0].pop('renderPending')),
                ('partial confirmation',lambda a:a['after']['roots'][0].update(renderPending=True)),
                ('legacy confirmation',lambda a:a['after']['roots'][0].pop('renderPending')),
                ('changed actor',lambda a:a['after'].update(userId=OLD)),
                ('changed owner',lambda a:a['after']['roots'][0].update(owner=OLD)),
                ('changed root',lambda a:a['after']['roots'][0].update(id=2)),
                ('changed loader',lambda a:a.update(afterNativeDocument=native_document(a['after'],loader='other'))),
                ('changed time origin',lambda a:a.update(afterNativeDocument=native_document(a['after'],origin=101))),
                ('torn capture',lambda a:a['firstCompletion']['nativeDocument']['after']['response']['frameTree']['frame'].update(loaderId='torn')),
                ('bad capture',lambda a:a['firstCompletion']['nativeDocument'].update(errors=['capture failed'])),
                ('unbound before',lambda a:a['before']['roots'][0].update(id=2)),
                ('same read',lambda a:a.update(after=copy.deepcopy(a['firstCompletion']['snapshot']),afterNativeDocument=copy.deepcopy(a['firstCompletion']['nativeDocument']))),
                ('late acquisition clock',lambda a:a['firstCompletion'].update(acquiredAt=701)),
                ('early acquisition clock',lambda a:a['firstCompletion'].update(acquiredAt=499)),
                ('restarted deadline',lambda a:a.update(deadline=45200)),
                ('after deadline',lambda a:a.update(observedAt=35201)),
                ('lost populated row',lambda a:a['after']['roots'][0]['rows'].update(recent=[])),
                ('changed consumed fault',lambda a:a['consumed'][0].update(at=201)),
            ]:
                with self.subTest(change=name):
                    r=self.first_completion_record();a=r['lifecycle']['checks'][0]['actual'];change(a)
                    if name not in ('changed loader','changed time origin','torn capture','bad capture'):
                        a['beforeNativeDocument']=native_document(a['before']);a['afterNativeDocument']=native_document(a['after'])
                        if a.get('firstCompletion'):
                            a['firstCompletion']['nativeDocument']=native_document(a['firstCompletion']['snapshot'])
                    self.assertIn(issue,d.record_errors(r,[],1,current=True))
                    self.assertNotIn(issue,d.record_errors(r,[],1))

    def test_settings_recovery_cannot_borrow_another_same_url_fault_body(self):
        r=record('home-recovers-after-clear');a=r['lifecycle']['checks'][0]['actual'];second=copy.deepcopy(r['faults'][0]);second.update(id=2,nativeRequestId='native.2',requestGuid='request@second');second['nativeInitiator'].update(nativeRequestId='native.2',requestGuid='request@second')
        protocol=copy.deepcopy(r['nativeFaultRequests'][0]);protocol['requestId']='native.2';r['nativeFaultRequests'][0]['frameId']='different-document';r['nativeFaultRequests'].append(protocol)
        request=copy.deepcopy(r['requests'][1]);request.update(nativeRequestId='native.2',requestGuid='request@second',status=200);r['requests'].append(request)
        body=copy.deepcopy(r['faultResponses'][0]);body.update(requestId='native.2',status=200,faultId='2');body['headers']['x-velvetfin-test-fault']='2';body['nativeBody']['requestId']='native.2';r['faultResponses'].append(body);r['faults'].append(second);a['consumed'].append(second)
        self.assertIsNone(d.causal_witness(r,'home-recovers-after-clear'),'Neither mismatched-frame503 nor same-document200 can borrow the other event evidence')
    def test_settings_recovery_requires_same_native_document_from_fault_through_clear_and_actual_deadline(self):
        r=record('home-recovers-after-clear');self.assertTrue(d.causal_witness(r,'home-recovers-after-clear'))
        for change in [lambda a:a.pop('beforeNativeDocument'),lambda a:a.pop('afterNativeDocument'),lambda a:a.update(afterNativeDocument=native_document(a['after'],loader='new-loader')),lambda a:a.update(afterNativeDocument=native_document(a['after'],origin=101)),lambda a:a['beforeNativeDocument'].update(supported=False),lambda a:a['afterNativeDocument'].update(errors=['torn native read']),lambda a:a['beforeNativeDocument']['after']['response']['frameTree']['frame'].update(loaderId='torn'),lambda a:a['afterNativeDocument']['dom'].update(timeOrigin=99),lambda a:a['afterNativeDocument']['dom'].update(topLevel=False),lambda a:a['afterNativeDocument']['dom']['snapshot'].update(userId=OLD),lambda a:a['afterNativeDocument']['dom'].update(url=BASE+'/web/#/details'),lambda a:a['beforeNativeDocument']['before'].update(method='invented'),lambda a:a['afterNativeDocument']['dom'].update(performanceStartedAt=-1),lambda a:a['afterNativeDocument']['before'].update(finishedAt=20000),lambda a:a['after'].update(at=10299)]:
            bad=copy.deepcopy(r);change(bad['lifecycle']['checks'][0]['actual']);self.assertIsNone(d.causal_witness(bad,'home-recovers-after-clear'))
        for change in [lambda x:x['nativeFaultRequests'][0].update(frameId='other'),lambda x:x['nativeFaultRequests'][0].update(loaderId='other'),lambda x:x['faults'][0]['nativeInitiator'].update(frameId='other'),lambda x:x['faultResponses'][0]['nativeBody'].update(requestFrameId='other'),lambda x:x['faultResponses'][0]['nativeBody'].update(responseFrameId='other'),lambda x:x['faultResponses'][0]['nativeBody'].pop('requestFrameId')]:
            bad=copy.deepcopy(r);change(bad);self.assertIsNone(d.causal_witness(bad,'home-recovers-after-clear'))
        r['faultResponses'][0]['nativeBody'].pop('responseFrameId');self.assertTrue(d.causal_witness(r,'home-recovers-after-clear'),'Absent native optional response frame must stay absent, not be invented')
    def release_fixture(self,root):
        folder=root/'.test-results';folder.mkdir()
        for name in d.QUALIFIER_INPUTS:
            path=root/name;path.parent.mkdir(parents=True,exist_ok=True);path.write_text('unit-only qualifier source',encoding='utf-8')
        shutil.copy2(ROOT/'tools/unit-inputs.json',root/'tools/unit-inputs.json')
        refs={}
        for key,name in [('campaign','campaign.json'),('baselineZip','old.zip'),('replays','replays.json')]:
            path=folder/name;path.write_text('{}',encoding='utf-8');refs[key]={'path':path.relative_to(root).as_posix(),'sha256':d.sha(path.read_bytes())}
        selection=folder/'m4-release-inputs.json';selection.write_text(json.dumps({'schema':'m4-release-inputs/v1',**refs}),encoding='utf-8')
        return selection,{'version':'1.2.0.20','sourceSha256':'1'*64,'dllSha256':'2'*64,'zipSha256':'3'*64}

    def test_release_selection_and_raw_replay_manifests_are_mandatory_actionable_gaps(self):
        with tempfile.TemporaryDirectory(dir=ROOT/'.test-results') as tmp:
            root=Path(tmp);selection,expected=self.release_fixture(root);original=selection.read_text(encoding='utf-8');selection.unlink()
            with patch.object(d,'identity',return_value=expected):proof=d.release_receipt(root,selection,root/'candidate.zip')
            self.assertFalse(proof['passed']);self.assertTrue(any('selection or raw replay manifest missing/invalid' in error for error in proof['gaps']))
            selection.write_text(original,encoding='utf-8');(root/'.test-results/replays.json').unlink()
            with patch.object(d,'identity',return_value=expected):proof=d.release_receipt(root,selection,root/'candidate.zip')
            self.assertFalse(proof['passed']);self.assertTrue(any('replays.json' in error for error in proof['gaps']))
            selection.write_text(json.dumps({'schema':'m4-release-inputs/v1','campaign':{'path':'.test-results/campaign.json','sha256':'0'*64}}),encoding='utf-8')
            with patch.object(d,'identity',return_value=expected):proof=d.release_receipt(root,selection,root/'candidate.zip')
            self.assertFalse(proof['passed']);self.assertTrue(d.gaps(root,proof,expected))

    def test_release_receipt_reaudits_raw_refs_all_named_checks_and_entire_consumed_closure(self):
        # Only receipt/gate wiring is isolated here. Separate causal/native
        # oracle tests exercise the complete validators without these patches.
        with tempfile.TemporaryDirectory(dir=ROOT/'.test-results') as tmp:
            root=Path(tmp);selection,expected=self.release_fixture(root);report={'passed':True,'historicalPassed':True,'currentPassed':True,'errors':[],'consumed_inputs':{}}
            with patch.object(d,'identity',return_value=expected),patch.object(d,'audit_campaign',return_value={'historicalPassed':True}),patch.object(d,'audit_replays',return_value=report):
                proof=d.release_receipt(root,selection,root/'candidate.zip');self.assertEqual(d.gaps(root,proof,expected),[])
                for change in [lambda x:x.update(historicalPassed=False),lambda x:x.update(currentPassed=False),lambda x:x.update(role='historical-discovery-only'),lambda x:x.update(tests=[]),lambda x:x['tests'].pop(),lambda x:x['tests'][0].update(passed=False),lambda x:x['tests'][0].update(name='three labels'),lambda x:x['consumed_inputs'].pop('.test-results/replays.json'),lambda x:x['consumed_inputs'].pop('tools/discovery_evidence.py')]:
                    bad=copy.deepcopy(proof);change(bad);self.assertTrue(d.gaps(root,bad,expected))
                raw=root/'.test-results/replays.json';raw.write_text('{"changed":true}',encoding='utf-8');self.assertTrue(d.gaps(root,proof,expected));raw.write_text('{}',encoding='utf-8')
                source=root/'tools/discovery_evidence.py';source.write_text('changed qualifier',encoding='utf-8');self.assertTrue(d.gaps(root,proof,expected))
                source.write_text('unit-only qualifier source',encoding='utf-8');selection.write_text('{}',encoding='utf-8');self.assertTrue(d.gaps(root,proof,expected))
            for flags in [{},{'passed':True,'historicalPassed':True,'currentPassed':True}]:self.assertTrue(d.gaps(root,flags,expected))

    def test_replay_audit_rejects_extra_or_unrelated_classes_and_other_historical_campaign(self):
        with tempfile.TemporaryDirectory(dir=ROOT/'.test-results') as tmp:
            root=Path(tmp);folder=root/'.test-results';folder.mkdir();manifest=folder/'replays.json';historical={'historicalPassed':True,'errors':[],'findings':[],'campaign':{'path':'.test-results/real-campaign.json','sha256':'1'*64}}
            rows=[{'assertionId':identifier,'kind':kind} for identifier in d.CLASSES for kind in ['generated','minimized']]
            for changed in [rows+[{'assertionId':'label-only','kind':'generated'}],rows[:-1]+[{'assertionId':'other','kind':'minimized'}]]:
                manifest.write_text(json.dumps({'records':changed,'historicalCampaign':{'path':'.test-results/foreign.json','sha256':'2'*64}}),encoding='utf-8');report=d.audit_replays(root,historical,manifest,{'version':'1.2.0.20','sourceSha256':'a'})
                self.assertIn('Current replay manifest must contain exactly all six typed replays',report['errors']);self.assertIn('Current replays refer to a different historical campaign',report['errors']);self.assertFalse(report['passed'])
            rows=[{**row,'seed':index%2+1} for index,row in enumerate(rows)];manifest.write_text(json.dumps({'records':rows,'historicalCampaign':historical['campaign']}),encoding='utf-8');report=d.audit_replays(root,historical,manifest,{'version':'1.2.0.20','sourceSha256':'a'});self.assertTrue(any('same historical discovery' in error for error in report['errors']));self.assertFalse(report['passed'])

    def test_cache_reaudits_discovery_sources_and_raw_refs_even_after_outer_freshness(self):
        from release_cache import reusable
        with tempfile.TemporaryDirectory(dir=ROOT/'.test-results') as tmp:
            root=Path(tmp);selection,expected=self.release_fixture(root);report={'passed':True,'historicalPassed':True,'currentPassed':True,'errors':[],'consumed_inputs':{}};path=root/'.test-results/discovery-verification.json'
            with patch.object(d,'identity',return_value=expected),patch.object(d,'audit_campaign',return_value={'historicalPassed':True}),patch.object(d,'audit_replays',return_value=report),patch('release_cache.freshness',return_value=[]),patch('release_evidence.identity',return_value=expected):
                proof=d.release_receipt(root,selection,root/'candidate.zip');path.write_text(json.dumps(proof),encoding='utf-8');self.assertTrue(reusable(root,path,'discovery',None,3))
                raw=root/'.test-results/replays.json';raw.write_text('{"changed":true}',encoding='utf-8');self.assertIsNone(reusable(root,path,'discovery',None,3));raw.write_text('{}',encoding='utf-8')
                (root/'tools/discovery_evidence.py').write_text('changed qualifier',encoding='utf-8');self.assertIsNone(reusable(root,path,'discovery',None,3))

    def test_historical_attempt_preserves_full_generator_and_exact_failed_prefix(self):
        r=record('initial-home-mount');steps=d.generated(1);r['steps']=steps
        r['results']=[{'index':0,'at':'1970-01-01T00:00:01.000Z','step':steps[0],'dom':{'roots':2}}]
        r['failure']={'kind':'action-or-invariant','index':1,'message':'page.waitForFunction: Timeout 20000ms exceeded.'};r['passed']=False
        self.assertEqual(d.record_errors(r,steps,1),[])
        for change in [lambda x:x.pop('failure'),lambda x:x['failure'].update(index=0),lambda x:x['failure'].update(kind='invented'),lambda x:x['results'][0].update(step=steps[1]),lambda x:x['results'][0].update(index=1),lambda x:x.update(passed=True),lambda x:x.update(seed=True),lambda x:x['failure'].update(message=''),lambda x:x['results'][0].update(at='invalid')]:
            bad=copy.deepcopy(r);change(bad);self.assertTrue(d.record_errors(bad,steps,1))
        self.assertTrue(d.record_errors(r,steps,1,current=True))

    def test_historical_exit_wrapper_requires_exact_finished_clean_native_batch(self):
        receipt={'records':[{'seed':1}], 'discoveries':[{'assertionId':'initial-home-mount','confirmed':True}], 'setupFailures':[], 'finishedAt':'2026-10-29T21:00:00Z','passed':False}
        payload={'passed':False,'records':1,'discoveries':[{'id':'initial-home-mount','confirmed':True}],'setupFailures':0}
        summary={'journeysExitCode':1,'setupFailure':'real-browser journeys failed with exit 1: '+json.dumps(payload)+'\n'}
        self.assertTrue(d.historical_product_exit(summary,receipt))
        for change in [lambda s,q:s.update(journeysExitCode=0),lambda s,q:s.update(journeysExitCode=True),lambda s,q:q.update(setupFailures=[{'failure':'bad bootstrap'}]),lambda s,q:q.update(finishedAt=None),lambda s,q:q.update(records=[]),lambda s,q:s.update(setupFailure='failed startup'),lambda s,q:q['discoveries'][0].update(assertionId='other'),lambda s,q:q.update(passed=True),lambda s,q:s.update(setupFailure=s['setupFailure']+'extra output'),lambda s,q:s.update(setupFailure='real-browser journeys failed with exit 1: '+json.dumps({**payload,'records':True})),lambda s,q:s.update(setupFailure='real-browser journeys failed with exit 1: '+json.dumps({**payload,'setupFailures':False}))]:
            s,q=copy.deepcopy(summary),copy.deepcopy(receipt);change(s,q);self.assertFalse(d.historical_product_exit(s,q))

    def test_same_bug_product_assertion_does_not_hide_native_exceptions_or_unrelated_invariants(self):
        r=record('initial-home-mount');r['otherFailures']=[{'index':0,'message':'Error: duplicate Velvetfin roots/hero/panel '+json.dumps({'roots':2,'heroes':2,'panels':0})}]
        self.assertEqual(d.diagnostic_errors(r,historical_assertion='initial-home-mount'),[])
        self.assertTrue(d.diagnostic_errors(r))
        for change in [lambda x:x['otherFailures'][0].update(message='Error: XSS sentinel executed'),lambda x:x['otherFailures'][0].update(message='Error: horizontal page overflow 2500 > 1920'),lambda x:x.update(exceptions=[{'message':'native JS crashed'}]),lambda x:x['otherFailures'][0].update(message='Error: duplicate Velvetfin roots/hero/panel '+json.dumps({'roots':1,'heroes':1,'panels':0})),lambda x:x['lifecycle']['checks'][0].update(passed=True)]:
            bad=copy.deepcopy(r);change(bad);self.assertTrue(d.diagnostic_errors(bad,historical_assertion='initial-home-mount'))

    def test_generated_discovery_requires_complete_clean_native_diagnostics(self):
        r=record('initial-home-mount');r.update(setup={},rawDiagnostics={key:copy.deepcopy(r[key]) for key in ['requests','console','exceptions']},settlement={'complete':True,'pendingRequests':[],'faultEvents':[]})
        r['rawDiagnostics'].update(badResponses=[],unhandledRejections=[],captureErrors=[])
        with patch('corpus_evidence.setup_errors',return_value=[]):
            self.assertEqual(d.historical_generated_errors(r,'initial-home-mount'),[])
            for change in [lambda x:x['rawDiagnostics']['unhandledRejections'].append('rejection'),lambda x:x['rawDiagnostics']['captureErrors'].append('missing native capture'),lambda x:x['exceptions'].append({'message':'native crash'}),lambda x:x['settlement'].update(complete=False),lambda x:x.update(requestIdentityErrors=['unresolved request']),lambda x:x['rawDiagnostics']['requests'].clear(),lambda x:x.update(failure={'kind':'action-or-invariant','message':'navigation aborted'}),lambda x:x.update(failure={'kind':'native-sequence-settlement','message':'pending work'})]:
                bad=copy.deepcopy(r);change(bad);self.assertTrue(d.historical_generated_errors(bad,'initial-home-mount'))

    def test_generator_is_exact_same_unhinted_17_action_javascript_for_all200seeds(self):
        source="const f=require('./plugin/tools/rig/e2e/faults');process.stdout.write(JSON.stringify(Array.from({length:200},(_,i)=>f.sequence(i+1))))"
        actual=json.loads(subprocess.check_output(['node','-e',source],cwd=ROOT))
        self.assertEqual(actual,[d.generated(seed) for seed in range(1,201)])
        self.assertEqual(set(d.ACTIONS),{step['action'] for steps in actual for step in steps})

    def test_all_three_require_raw_causal_witness_in_both_directions(self):
        for identifier in d.CLASSES:
            for passing in [False,True]:
                with self.subTest(identifier=identifier,passing=passing):
                    r=record(identifier,passing);self.assertTrue(d.causal_witness(r,identifier,passing));self.assertIsNone(d.causal_witness(r,identifier,not passing))
                    r['lifecycle']['checks'][0]['actual']={};r['confirmed']=True;r['passed']=passing
                    self.assertIsNone(d.causal_witness(r,identifier,passing))

    def test_double_mount_requires_distinct_native_document_roots_same_actor_before_actions(self):
        changes=[lambda r:r['lifecycle']['checks'][0]['actual'].update(phase='account-switch'),lambda r:r['lifecycle']['checks'][0]['actual']['roots'][1].update(rootId=1),lambda r:r['lifecycle']['documents'][0].update(events=[]),lambda r:r['requests'][0].update(status=401),lambda r:r['requests'][0].update(url=BASE+'/Users/'+OLD),lambda r:r.update(setupFailure={'phase':'auth'}),lambda r:r['lifecycle']['checks'][0]['actual']['roots'][1].update(userId=OLD)]
        for change in changes:
            r=record('initial-home-mount');change(r);self.assertIsNone(d.causal_witness(r,'initial-home-mount'),change)

    def test_settings_label_cannot_replace_actual_known_rows_failed_HTTP_body_or_deadline(self):
        changes=[lambda r:r['requests'].__delitem__(1),lambda r:r['faultResponses'][0].update(base64='ZmFrZQ=='),lambda r:r['lifecycle']['checks'][0]['actual'].update(observedAt=301),lambda r:r['lifecycle']['checks'][0]['actual'].update(navigationDuringWindow=True),lambda r:r['lifecycle']['documents'][0].update(snapshots=[]),lambda r:r['lifecycle']['checks'][0]['actual']['after'].update(userId=OLD),lambda r:r['lifecycle']['checks'][0]['actual']['after']['roots'][0].update(rows={'recent':['owned']})]
        for change in changes:
            r=record('home-recovers-after-clear');change(r);self.assertIsNone(d.causal_witness(r,'home-recovers-after-clear'),change)

    def test_late_account_requires_actual_old_refresh_payload_rendered_under_current_actor(self):
        changes=[lambda r:r['faults'][0].update(requestedUserId=UID),lambda r:r['faults'][0].update(deliveredAt=500),lambda r:r['faults'][0].update(initiatorStack='native controller'),lambda r:r['faults'][0].update(responseItemIds=['different']),lambda r:r['lifecycle']['checks'][0]['actual']['snapshot']['roots'][0].update(rows={'mylist':[]}),lambda r:r['lifecycle']['checks'][0]['actual'].update(membershipChecked=False),lambda r:r['lifecycle']['checks'][0]['actual']['truth'].update(mylist=['foreign'])]
        for change in changes:
            r=record('current-account-home');change(r);self.assertIsNone(d.causal_witness(r,'current-account-home'),change)

    def test_no_blanket_native503_or_refetch_waiver(self):
        r=record('home-recovers-after-clear');entry={'type':'error','text':'Failed to load resource: the server responded with a status of 503 (Service Unavailable)','url':BASE+'/Velvetfin/Settings','at':205}
        self.assertTrue(d.intentional_status(r,entry))
        for change in [lambda x:x['faultResponses'][0]['nativeBody'].update(noRefetch=False),lambda x:x['faultResponses'][0]['nativeBody'].update(readBy='Playwright Response.body fallback'),lambda x:x['faultResponses'][0].update(faultId='other'),lambda x:x['faultResponses'][0].update(bodyError='no native body'),lambda x:x['faultResponses'][0]['nativeBody'].update(requestLoaderId='other')]:
            bad=copy.deepcopy(r);change(bad);self.assertFalse(d.intentional_status(bad,entry))
        self.assertFalse(d.intentional_status(r,{**entry,'text':'arbitrary application503error'}));self.assertFalse(d.intentional_status(r,{**entry,'url':BASE+'/other'}));self.assertFalse(d.intentional_status(r,{**entry,'at':10000}))

    def test_reader_rejects_hash_changes_cross_directory_and_supports_binary_consumed_inputs(self):
        with tempfile.TemporaryDirectory(dir=ROOT/'.test-results') as tmp:
            root=Path(tmp);folder=root/'.test-results';folder.mkdir();file=folder/'raw.json';file.write_text('{}');reader=d.Reader(root)
            self.assertEqual(reader.reference({'path':'.test-results/raw.json','sha256':d.sha(file.read_bytes())}),{})
            with self.assertRaises(ValueError):reader.read('../outside')
            with self.assertRaises(ValueError):reader.reference({'path':'../raw.json','sha256':'1'*64},folder)
            file.write_text('{"changed":true}')
            with self.assertRaises(ValueError):reader.read('.test-results/raw.json')
            binary=folder/'raw.dll';binary.write_bytes(b'\xff\x00');self.assertEqual(reader.read('.test-results/raw.dll',json_value=None),b'\xff\x00')

    def test_historical_pass_flag_and_three_labels_never_grant_missing200_or_current_credit(self):
        with tempfile.TemporaryDirectory(dir=ROOT/'.test-results') as tmp:
            root=Path(tmp);folder=root/'.test-results';folder.mkdir();campaign=folder/'campaign.json';campaign.write_text(json.dumps({'schema':'m4-baseline-campaign/v1','role':'historical-discovery-only','baseline':d.OLD19,'requestedSeeds':200,'expectedReleaseSeeds':200,'finishedAt':'done','passed':True,'complete':True,'jobs':[],'discoveries':[{'assertionId':key,'confirmed':True} for key in d.CLASSES]}))
            with patch.object(d,'archive_identity',return_value=d.OLD19):result=d.audit_campaign(root,campaign,folder/'old.zip')
            self.assertFalse(result['historicalPassed']);self.assertFalse(result['currentPassed']);self.assertEqual(len([error for error in result['errors'] if error.startswith('Missing independently')]),3)

    def test_exact_missing_empty_minimized_steps_are_valid_subsequence_but_fabricated_steps_are_not(self):
        self.assertTrue(d._subsequence([],d.generated(1)));self.assertTrue(d._subsequence(d.generated(1)[::2],d.generated(1)));self.assertFalse(d._subsequence([{'action':'hint','value':0}],d.generated(1)))

    def test_modified_same_version19_archive_cannot_self_declare_a_new_trusted_hash(self):
        with tempfile.TemporaryDirectory(dir=ROOT/'.test-results') as tmp:
            root=Path(tmp);folder=root/'.test-results';folder.mkdir();altered={**d.OLD19,'zipSha256':'0'*64};campaign=folder/'campaign.json';campaign.write_text(json.dumps({'schema':'m4-baseline-campaign/v1','role':'historical-discovery-only','baseline':altered,'requestedSeeds':200,'expectedReleaseSeeds':200,'finishedAt':'done','jobs':[]}))
            with patch.object(d,'archive_identity',return_value=altered):result=d.audit_campaign(root,campaign,folder/'old19-modified.zip')
            self.assertIn('Historical archive differs from exact retained 1.2.0.19 ZIP/DLL',result['errors']);self.assertFalse(result['historicalPassed'])

    def test_baseline_flag_cannot_replace_original_capture_hash_or_all_real_fixture_renewals(self):
        users={key:{'userId':UID if index==0 else str(index)*32,'prefs':{},'items':{}} for index,key in enumerate(d.FIXTURES)};baseline={'users':users,'sha256':d.sha(json.dumps(users,ensure_ascii=False,separators=(',',':')).encode())};people={'users':{key:{'Id':user['userId']} for key,user in users.items()}}
        r=record('initial-home-mount');r['profile']=d.FIXTURES[0];r['serverBaseline']={'verified':True,'baselineSha256':baseline['sha256'],'sessions':[{'key':key,'userId':user['userId'],'currentUserStatus':200,'tokenSha256':'1'*64} for key,user in users.items()]};self.assertEqual(d.baseline_errors(r,baseline,people),[])
        for change in [lambda x:x['serverBaseline']['sessions'].pop(),lambda x:x['serverBaseline']['sessions'][0].update(userId=OLD),lambda x:x['serverBaseline'].update(baselineSha256='2'*64),lambda x:x.update(profile=d.FIXTURES[1])]:
            bad=copy.deepcopy(r);change(bad);self.assertTrue(d.baseline_errors(bad,baseline,people))

    def test_historical_true_never_grants_current_without_all_six_actual_native_replays(self):
        with tempfile.TemporaryDirectory(dir=ROOT/'.test-results') as tmp:
            root=Path(tmp);folder=root/'.test-results';folder.mkdir();manifest=folder/'replays.json';manifest.write_text(json.dumps({'schema':'m4-discovery-replays/v1','role':'current-candidate-regressions','setupFailures':[],'finishedAt':'done','passed':True,'records':[]}));historical={'historicalPassed':True,'passed':True,'errors':[],'findings':[]}
            result=d.audit_replays(root,historical,manifest,{'version':'1.2.0.20','sourceSha256':'1'*64});self.assertFalse(result['currentPassed']);self.assertFalse(result['passed']);self.assertTrue(any('all' in error or 'Every causal' in error for error in result['errors']))

    def test_async_refresh_caller_must_rebuild_from_exact_native_parent_id_reply(self):
        r=record('current-account-home');protocol=r['nativeFaultRequests'][0];parent=copy.deepcopy(protocol['initiator']['stack']);protocol['initiator']={'type':'script','stack':{'callFrames':[{'functionName':'items','url':BASE+'/web/velvetfin/velvetfin.js','lineNumber':1,'columnNumber':1}],'parentId':{'id':'native-parent','debuggerId':'actual'}}};protocol['resolvedInitiator']=copy.deepcopy(protocol['initiator']);protocol['resolvedInitiator']['stack']['parent']=parent;protocol['asyncStack']={'enabled':True,'maxDepth':32,'commands':[{'method':'Debugger.enable','response':{'debuggerId':'actual'}},{'method':'Debugger.setAsyncCallStackDepth','params':{'maxDepth':32},'response':{}}],'parentReads':[{'method':'Debugger.getStackTrace','stackTraceId':{'id':'native-parent','debuggerId':'actual'},'response':{'stackTrace':parent},'stackTrace':parent,'observedAt':250}]}
        proof=r['faults'][0]['nativeInitiator'];proof.update(initiator=copy.deepcopy(protocol['initiator']),resolvedInitiator=copy.deepcopy(protocol['resolvedInitiator']),asyncStack=copy.deepcopy(protocol['asyncStack']));r['faults'][0]['initiatorStack']=d._initiator_stack(protocol['resolvedInitiator']);self.assertTrue(d.causal_witness(r,'current-account-home'))
        for change in [lambda p:p['asyncStack']['parentReads'].clear(),lambda p:p['asyncStack']['parentReads'][0].update(stackTraceId={'id':'different'}),lambda p:p['asyncStack'].update(maxDepth=100),lambda p:p['resolvedInitiator']['stack']['parent']['callFrames'][0].update(functionName='fabricated')]:
            bad=copy.deepcopy(r);change(bad['nativeFaultRequests'][0]);self.assertIsNone(d.causal_witness(bad,'current-account-home'))

if __name__=='__main__':unittest.main()

"""Independent checks for J01 observation records; rejects missing proof."""
import hashlib,json,math
from html.parser import HTMLParser
from urllib.parse import parse_qsl, urlsplit

class _PublicConfigParser(HTMLParser):
    def __init__(self):
        super().__init__()
        self.matches=0
        self.current=None
        self.scripts=[]

    def handle_starttag(self, tag, attrs):
        if ('id','velvetfin-config') in attrs:
            self.matches+=1
            if tag=='script' and ('type','application/json') in attrs:
                self.current=[]

    def handle_data(self, data):
        if self.current is not None:
            self.current.append(data)

    def handle_endtag(self, tag):
        if tag=='script' and self.current is not None:
            self.scripts.append(''.join(self.current))
            self.current=None

def parse_public_config_page(text):
    parser=_PublicConfigParser()
    parser.feed(text)
    parser.close()
    if parser.matches!=1 or len(parser.scripts)!=1:
        raise ValueError('expected one inline Velvetfin config script')
    config=json.loads(parser.scripts[0])
    if not isinstance(config,dict):
        raise ValueError('expected an inline Velvetfin config object')
    return config

def oracle_errors(oracle):
    try:
        reads=oracle['reads'];expected={'/Users/Me':{'Id':oracle['userId']},'/web/':oracle['config'],'/Velvetfin/Settings':oracle['settings']}
        preference=[r for r in reads if urlsplit(r['route']).path=='/DisplayPreferences/velvetfin']
        if len(preference)!=1:raise ValueError('server preference response missing')
        params=dict(parse_qsl(urlsplit(preference[0]['route']).query))
        if params.get('userId','').lower()!=oracle['userId'].lower() or params.get('client')!='velvetfin':raise ValueError('server preference actor differs')
        expected[preference[0]['route']]=oracle['prefs']
        if len(reads)!=4 or {r['route'] for r in reads}!=set(expected):raise ValueError('server oracle read set differs')
        for r in reads:
            text=r['body']
            if r['status']!=200 or hashlib.sha256(text.encode('utf-8')).hexdigest()!=r['sha256']:raise ValueError('server oracle response bytes differ')
            body=parse_public_config_page(text) if r['route']=='/web/' else json.loads(text)
            if r['route']=='/Users/Me':
                if body.get('Id','').lower()!=oracle['userId'].lower():raise ValueError('server current actor differs')
            elif body!=expected[r['route']]:raise ValueError('server oracle decoded body differs')
        return []
    except (KeyError,TypeError,ValueError,AttributeError):return ['J01 independent server response evidence missing or inconsistent']

def functional_barrier(proof,uid,origin,empty=False,raw_requests=None):
    problems=[]
    try:
        if proof['schema']!='j01-playwright-functional-settled/v1' or proof['quietMs']!=500 or proof['empty'] is not empty or proof['expected']['userId'].lower()!=uid or not proof['expected']['serverId']:raise ValueError('functional barrier schema/actor')
        samples=proof['samples'];events=proof['events'];pending={row['id'] for row in proof['initial']};cursor=0;quiet=None;last_key=None;last_count=None
        raw_by_id={r.get('requestGuid'):r for r in (raw_requests or []) if r.get('requestGuid')}
        for event in proof['initial']+events:
            source=raw_by_id.get(event['id'])
            if not source or source.get('url')!=event['url'] or source.get('method')!=event['method']:raise ValueError('request lifecycle not bound to browser ledger')
        if len(pending)!=len(proof['initial']) or not samples:raise ValueError('initial pending or samples')
        for sample in samples:
            count=sample['eventCount'];at=sample['at'];dom=sample['dom']
            if type(count)!=int or count<cursor or count>len(events) or not (proof['started']<=sample['before']<=at<=proof['finished']):raise ValueError('event/time ordering')
            for event in events[cursor:count]:
                if not proof['started']<=event['at']<=at:raise ValueError('request event outside sample')
                ident=event['id']
                if event['kind']=='start':
                    if ident in pending:raise ValueError('duplicate request start')
                    pending.add(ident)
                elif event['kind'] in ('finished','failed'):
                    if ident not in pending:raise ValueError('terminal request without observed start')
                    pending.remove(ident)
                else:raise ValueError('unknown request event')
            cursor=count
            if sorted(pending)!=sample['pending']:raise ValueError('pending ledger differs')
            key=(dom['url'],dom['timeOrigin'],dom['userId'],dom['serverId'])
            ready=bool(dom['root'] and str(dom['userId']).lower()==uid and dom['serverId']==proof['expected']['serverId'] and (not dom['media'] and not dom['slides'] if empty else dom['hero'] and dom['row']))
            if dom['timeOrigin']!=origin:raise ValueError('document differs from observed phase')
            if not ready or pending or key!=last_key or count!=last_count:quiet=at if ready and not pending else None
            if sample['ready'] is not ready or sample['quietAt']!=quiet:raise ValueError('ready/quiet differs from raw observations')
            last_key,last_count=key,count
        if cursor!=len(events) or quiet is None or samples[-1]['at']-quiet<500 or samples[-1]['at']!=proof['finished']:raise ValueError('500 ms quiet interval absent')
    except (KeyError,TypeError,ValueError,AttributeError,IndexError) as error:problems.append('functional settled barrier: '+str(error))
    return problems

def errors(record,*,auto_applicability=None):
    problems=[]
    try:
        if (record.get('environment') or {}).get('layout')=='tv':
            first=record['initialNativeHome']['observer']
            if first.get('schema')!='j01-document-observer/v1' or first.get('insertions')!=[]:problems.append('TV first native home observation missing or custom surface inserted')
            server=record['server']
            actor=((record.get('setup') or {}).get('identity') or {}).get('userId');items=server['authorizedItems'];views=server['authorizedViews'];allowed={x.lower() for x in items+views}
            if not actor or server['userId'].lower()!=actor.lower() or server['totalItems']!=len(items) or server['allowedCount']!=len(allowed) or not isinstance(server['renderedIds'],list) or any(x.lower() not in allowed for x in server['renderedIds']) or items and not server['renderedIds']:problems.append('TV native authorization evidence missing or inconsistent')
            return problems
        evidence=record['j01'];oracle=evidence['oracle'];prefs=oracle['prefs']['CustomPrefs'];config=oracle['config'];look=__import__('json').loads(prefs.get('look') or 'null') or config['look']
        problems.extend(oracle_errors(oracle))
        colors={'oled':'0 0 0','graphite':'11 12 15','midnight':'8 12 24'};accent=look['accent']
        if len(accent)!=7 or accent[0]!='#':raise ValueError('invalid accent')
        rgb=' '.join(str(int(accent[n:n+2],16)) for n in (1,3,5))
        expected={'--mq-bg-rgb':colors[look['background']],'--mq-accent-rgb':rgb,'--mq-play-bg-rgb':rgb if look['play']=='accent' else '245 245 247','--mq-radius':str(look['radius'])+'px','--mq-blur':str(look['blur'])+'px'}
        if oracle['look']!=expected:problems.append('J01 expected look does not derive from server preferences/config')
        uid=oracle['userId'].lower();origins=[]
        setup_uid=((record.get('setup') or {}).get('identity') or {}).get('userId')
        if not setup_uid or str(setup_uid).lower()!=uid:problems.append('J01 oracle actor differs from native authenticated setup')
        for name in ('interactive','coldReload'):
            phase=evidence[name];observation=phase['observation'];origins.append(observation['timeOrigin'])
            if observation.get('schema')!='j01-document-observer/v1' or phase.get('errors')!=[]:problems.append(name+' observation invalid')
            for kind in ('root','hero'):
                if sum(row.get('kind')==kind for row in observation['insertions'])!=1:problems.append(name+' duplicate or missing '+kind+' insertion')
            for paint_name in ('firstHero','firstRow'):
                paint=observation[paint_name];box=paint['box'];at=paint['at']
                if not isinstance(at,(int,float)) or not math.isfinite(at) or at<0 or paint['userId'].lower()!=uid or paint['look']!=expected or paint['opacity']<.999 or box['width']<=0 or box['height']<=0:problems.append(name+' '+paint_name+' invalid')
            q=phase['queries'];source=(prefs.get('hero') or config.get('heroSource') or 'auto').lower()
            if q['source']!=source or q['errors']!=[] or not q['requests']:problems.append(name+' hero source observation missing')
            seen=set();source_matches=0;auto_pools=set();raw=record['rawDiagnostics']['requests'];raw_by_id={r.get('requestGuid'):r for r in raw if r.get('requestGuid')}
            for request in q['requests']:
                params=parse_qsl(urlsplit(request['url']).query,keep_blank_values=True);normalized=tuple(sorted((k.lower(),v) for k,v in params));values=dict((k.lower(),v) for k,v in params)
                if request['method']!='GET' or values.get('userid','').lower()!=uid or normalized in seen:problems.append(name+' duplicate or wrong-actor hero query')
                original=raw_by_id.get(request.get('requestGuid'))
                if not original or original.get('url')!=request['url'] or original.get('method')!=request['method']:problems.append(name+' hero query not bound to raw browser ledger')
                low={k:v.lower() for k,v in values.items()}
                sort=low.get('sortby','').split(',')[0].strip();matches={'latest':sort=='datecreated' and low.get('isplayed')=='false','random':sort=='random' and low.get('mincommunityrating')=='6','favorites':low.get('isfavorite')=='true','tag':bool(low.get('tags')),'collection':low.get('includeitemtypes')=='boxset','auto':sort=='datelastcontentadded'}
                if sort=='datecreated' and low.get('includeitemtypes')=='movie' and low.get('isplayed')=='false':auto_pools.add('movie')
                if sort=='datelastcontentadded' and low.get('includeitemtypes')=='series':auto_pools.add('series')
                if sort=='random' and low.get('includeitemtypes')=='movie,series' and low.get('mincommunityrating')=='7.2' and low.get('isplayed')=='false':auto_pools.add('rated')
                if matches.get(source):source_matches+=1
                seen.add(normalized)
            if source!='auto' and not source_matches:problems.append(name+' configured hero source discriminator missing')
            if auto_applicability is not None and q.get('applicability')!=auto_applicability:problems.append(name+' auto applicability differs from independent server oracle')
            expected_pools=set(auto_applicability['required']) if auto_applicability is not None else {'movie','series','rated'}
            if source=='auto' and auto_pools!=expected_pools:problems.append(name+' auto hero query set is incomplete or contradicts applicability')
        if origins[0]==origins[1]:problems.append('J01 reload reused initial document')
        warm=evidence['warmup'];engine=(record.get('environment') or {}).get('engine','chromium')
        if engine=='chromium':
            if warm.get('schema')!='native-pre-reload-warmup/v3' or warm.get('finishedAt') is None or not warm.get('observations'):problems.append('J01 native v3 quiet barrier missing')
            from perf.ownership_evidence import verify_warmup
            try:verify_warmup({'warmup':warm,'network':evidence['network']})
            except (KeyError,TypeError,ValueError,AttributeError,IndexError) as error:problems.append('J01 native v3 barrier: '+str(error))
        else:
            problems.extend(functional_barrier(warm,uid,origins[0],raw_requests=record['rawDiagnostics']['requests']));problems.extend(functional_barrier(evidence['reloadSettled'],uid,origins[1],raw_requests=record['rawDiagnostics']['requests']))
            server=((record.get('setup') or {}).get('identity') or {}).get('serverId')
            if not server or any(p['expected']['serverId']!=server for p in (warm,evidence['reloadSettled'])):problems.append('functional barrier server differs from authenticated setup')
        budget=evidence['artBudget'];profile=budget['profile'];limits={'small-lan':(1500,1000),'large-lan':(2500,2000)}
        if profile in limits:
            hero,row=limits[profile];paint=evidence['coldReload']['observation']
            if budget['limits']!={'hero':hero,'row':row} or paint['firstHero']['at']>hero or paint['firstRow']['at']>row:problems.append('J01 artwork exceeded defined tier limits')
        elif profile is not None:problems.append('J01 invented an unsupported budget profile')
    except (KeyError,TypeError,ValueError,AttributeError,OverflowError):problems.append('J01 independent evidence incomplete or malformed')
    return problems

def pairwise_errors(case,configuration,expected_user):
    """Rebuild J01 assertions from one owned pairwise execution and server reads."""
    problems=[]
    try:
        if case.get('configuration')!=configuration:raise ValueError('pairwise configuration differs')
        tests=[x for x in case['tests'] if x.get('name')=='J-01']
        if len(tests)!=1 or not tests[0].get('passed'):raise ValueError('pairwise J01 result missing or failed')
        test=tests[0];obs=test['observations'];scope=obs.get('scope','');oracle=obs.get('personOracle') or obs.get('oracle');uid=str(expected_user).lower()
        if str(oracle['userId']).lower()!=uid:raise ValueError('pairwise actor differs from fixture')
        problems.extend(oracle_errors(oracle))
        if oracle['prefs']['CustomPrefs'].get('hero')!=configuration['featured']:raise ValueError('pairwise hero source differs from configured preference')
        width,height=(int(x) for x in configuration['viewport'].split('x'));layout='desktop-legacy' if configuration['layout']=='legacy' else configuration['layout'];observed=oracle['observedLayout']
        if test['dom']['width']!=width or test['dom']['height']!=height or observed['viewport']!={'width':width,'height':height} or observed['storedLayout']!=layout or 'layout-'+layout.split('-')[0] not in observed['rootClasses']+' '+observed['bodyClasses']:raise ValueError('pairwise viewport/layout differs from configured environment')
        if layout.endswith('-legacy') and observed['headerKind']!='legacy':raise ValueError('pairwise legacy native header was not observed')
        if configuration['network']=='slow-3g' and not any(row.get('delayMs',0)>=400 and row.get('bytesPerSecond')==50000 for row in case.get('network',[])):raise ValueError('configured slow network produced no shaped response')
        looks={'darkest':{'background':'oled','accent':'#e50914','play':'accent','radius':0,'blur':48},'lightest':{'background':'graphite','accent':'#d6d8de','play':'white','radius':32,'blur':0},'high-accent':{'background':'midnight','accent':'#00ff00','play':'accent','radius':32,'blur':48}}
        expected_look=looks.get(configuration['look'])
        if (json.loads(oracle['prefs']['CustomPrefs'].get('look') or 'null'))!=expected_look:raise ValueError('pairwise persisted look differs from configured look')
        libraries=obs.get('libraryEvidence')
        if libraries is None:libraries=(obs.get('oracle') or {}).get('libraryEvidence')
        if not isinstance(libraries,list):raise ValueError('server library evidence missing')
        for read in case['requests']:
            if 'body' in read and (not isinstance(read.get('bodyText'),str) or hashlib.sha256(read['bodyText'].encode('utf-8')).hexdigest()!=read.get('bodySha256') or json.loads(read['bodyText'])!=read['body']):raise ValueError('server response body/hash differs from retained bytes')
        views=[r['body']['Items'] for r in case['requests'] if r.get('method')=='GET' and r.get('status')==200 and urlsplit(r.get('route','')).path.lower().endswith('/users/'+uid+'/views') and isinstance(r.get('body'),dict)]
        if not views or any(view!=views[0] for view in views):raise ValueError('actor library views response missing or ambiguous')
        relevant=[v for v in views[0] if not v.get('CollectionType') or v['CollectionType'] in ('movies','tvshows','mixed','homevideos','musicvideos')]
        if [(v['Id'],v.get('CollectionType') or None) for v in relevant]!=[(lib['id'],lib['collectionType']) for lib in libraries]:raise ValueError('library oracle omitted or altered an accessible media view')
        normalize=lambda value:str(value or '').replace('-','').lower();prefs=oracle['prefs']['CustomPrefs'];hidden_ids=set(normalize(x) for x in (prefs.get('libsHidden','').split(',') if prefs.get('libsCustom')=='1' else oracle['settings']['defaultHidden']) if x)
        hidden=set();visible=set();visible_media=0;native_media=0
        for lib in libraries:
            ident=lib['id'].lower();matched=[]
            if lib['hidden']!=(normalize(ident) in hidden_ids):raise ValueError('library visibility differs from stored preference/server defaults')
            for read in case['requests']:
                parsed=urlsplit(read['route']);params=dict((k.lower(),v) for k,v in parse_qsl(parsed.query));body=read.get('body')
                if read['method']=='GET' and read['status']==200 and parsed.path.lower().endswith('/items') and params.get('parentid','').lower()==ident and params.get('userid','').lower()==uid and isinstance(body,dict):matched.append(body)
            if len(matched)!=1:raise ValueError('library server response missing or ambiguous')
            body=matched[0];items=body['Items']
            if body['TotalRecordCount']!=len(items) or lib['total']!=len(items) or lib['items']!=[{'id':item['Id'],'type':item['Type']} for item in items]:raise ValueError('library evidence differs from complete server response')
            ids={item['Id'].lower() for item in items};(hidden if lib['hidden'] else visible).update(ids)
            native_media+=sum(item['Type'] in ('Movie','Series','Episode') for item in items)
            if not lib['hidden']:visible.add(ident);visible_media+=sum(item['Type'] in ('Movie','Series','Episode') for item in items)
        if scope.startswith('native TV'):
            native=obs['native'];allowed=visible|hidden|{lib['id'].lower() for lib in libraries}
            if obs['nativeMedia']!=native_media or native['roots'] or native['observer']['insertions'] or any(x.lower() not in allowed for x in native['cards']) or native_media and not native['cards']:problems.append('TV native preservation differs from actual library oracle')
        elif scope=='server-visible media empty':
            o=obs['oracle']
            if visible_media!=0 or o['visibleMedia']!=0 or o['visibleLibraryIds']!=[lib['id'] for lib in libraries if not lib['hidden']]:problems.append('empty oracle differs from actual visible server media')
            for name in ('initial','reload'):
                ui=obs[name];p=ui['observer']
                if not ui['root'] or ui['media'] or ui['hero'] or ui['errors'] or sum(x['kind']=='root' for x in p['insertions'])!=1 or sum(x['kind']=='hero' for x in p['insertions'])!=1:problems.append('empty '+name+' UI differs from server oracle')
            first=obs['initial']['observer']['timeOrigin'];second=obs['reload']['observer']['timeOrigin']
            if first==second:problems.append('empty reload did not create a document')
            problems.extend(functional_barrier(obs['settled'],uid,first,True,test['browserRequests']));problems.extend(functional_barrier(obs['reloadSettled'],uid,second,True,test['browserRequests']))
        else:
            if visible_media==0:raise ValueError('nonempty observation contradicts actual server library evidence')
            server=(obs['warmup'].get('expected') or {}).get('serverId') or 'chromium-native-barrier'
            normalize=lambda value:str(value or '').replace('-','').lower();normalized_hidden={normalize(x) for x in hidden_ids};ordered=['movie','series','rated'];eligible={pool:[] for pool in ordered}
            for lib in libraries:
                if normalize(lib['id']) in normalized_hidden:continue
                ct=lib['collectionType']
                for pool in ordered:
                    if not ct or ct in ('mixed','homevideos') or ct=='movies' and pool!='series' or ct=='tvshows' and pool!='movie':eligible[pool].append(lib['id'])
            required=[pool for pool in ordered if not normalized_hidden or eligible[pool]]
            applicability={'schema':'j01-auto-pool-applicability/v1','basis':'visible-library-types' if normalized_hidden else 'unfiltered-global-queries','required':required,'notApplicable':[pool for pool in ordered if pool not in required],'eligible':eligible}
            if obs.get('autoPoolApplicability')!=applicability:problems.append('pairwise auto pool applicability differs from complete server library oracle')
            converted={'j01':obs,'environment':{'engine':configuration['engine']},'setup':{'identity':{'serverId':server,'userId':uid}},'rawDiagnostics':{'requests':test['browserRequests']}}
            problems.extend(errors(converted,auto_applicability=applicability))
            budget=obs['artBudget'];expected_profile=configuration['tier']+'-lan' if configuration['network']=='lan' and configuration['tier'] in ('small','large') else None
            if budget['profile']!=expected_profile or budget['applicable'] is not bool(expected_profile):problems.append('pairwise applicable artwork budget differs from configured tier/network')
        server_look=oracle['config']['look']
        first_art_applicable=layout!='tv' and visible_media>0 and not scope.startswith('native TV') and scope!='server-visible media empty'
        distinct=expected_look and expected_look['background']!=server_look['background'] and expected_look['accent'].lower()!=server_look['accent'].lower()
        expected_behaviours=['VF-0376'] if first_art_applicable and distinct else []
        if test.get('behaviours',[])!=expected_behaviours:problems.append('pairwise first-art saved look behaviour differs from applicable evidence')
        if expected_behaviours:
            cold=obs['coldReload']['observation'];raw=obs['raw']
            first_art=min(cold['firstHero']['at'],cold['firstRow']['at'])
            stylesheets={r['url'] for r in test['browserRequests'] if r.get('method')=='GET' and r.get('type')=='stylesheet' and r.get('status')==200}
            transfers=[r for r in raw['resources'] if urlsplit(r['name']).path.endswith('/web/velvetfin/theme.css')
                      and r['name'] in stylesheets and r['initiatorType']=='link'
                      and r['transferSize']>=r['encodedBodySize']>0 and 0<r['responseEnd']<=first_art]
            if raw['timeOrigin']!=cold['timeOrigin'] or len(transfers)!=1:
                problems.append('pairwise cold document lacks a network stylesheet transfer before first art')
    except (KeyError,TypeError,ValueError,AttributeError,IndexError) as error:problems.append('pairwise J01 evidence: '+str(error))
    return problems

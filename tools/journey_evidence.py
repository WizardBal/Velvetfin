"""Independently validate raw setup and action diagnostics for real journeys."""
from datetime import datetime
import base64,hashlib,json,math,re
import importlib.util
from pathlib import Path
from urllib.parse import urlsplit,parse_qsl,quote,urljoin
from release_evidence import ROOT,confined
from native_startup_context import context_for_run,qualified_snapshot

def native_hls_validator():
    # Resolve only the validator beside this (possibly frozen) collector.
    path=Path(__file__).resolve().parent/'rig/native_hls_proof.py'
    spec=importlib.util.spec_from_file_location('_velvetfin_native_hls_proof',path)
    if spec is None or spec.loader is None:raise ImportError('native HLS validator unavailable: '+str(path))
    module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
    return module

def rows(value):return value if isinstance(value,list) else []

def timestamp(value):
    if isinstance(value,(int,float)) and not isinstance(value,bool) and math.isfinite(value):return value
    if isinstance(value,str):
        try:return datetime.fromisoformat(value.replace('Z','+00:00')).timestamp()*1000
        except (ValueError,OverflowError):pass
    return None

def known_warning(entry):
    if not isinstance(entry,dict) or entry.get('type')!='warning':return False
    try:
        rules=json.loads((ROOT/'plugin/tools/rig/e2e/native-warning-allowlist.json').read_text(encoding='utf-8'))
        return any(not rule.get('during') and re.search(rule['message'],entry.get('text','')) and re.search(rule['source'],entry.get('url','')) for rule in rules)
    except (OSError,ValueError,KeyError,TypeError,re.error):return False

def j06_compatibility_errors(proof,actor):
    try:
        before,after=proof['before'],proof['after']
        route=urlsplit(before['url']).fragment.partition('?')[0]
        if (not actor or before['actor']!=actor or after['actor']!=actor
            or before['url']!=after['url'] or route!='/home'
            or timestamp(before['origin']) is None or before['origin']!=after['origin']
            or not all(re.fullmatch(r'[a-f0-9]{32}',state['item']) for state in (before,after))
            or before['item']==after['item']):
            return ['Featured did not advance to another populated card in the same authenticated Home']
        events=proof['events']
        clocks=[timestamp(event['at']) for event in events]
        if None in clocks or clocks!=sorted(clocks):
            return ['Unordered Featured input events']
        tap=[]
        for kind in ('touchstart','touchend','click'):
            matching=[index for index,event in enumerate(events)
                      if event['type']==kind and event['trusted'] is True and event.get('item')==before['item']]
            if len(matching)!=1:
                return ['Trusted tap did not reach the same Featured card']
            tap.extend(matching)
        compatibility=any(event['type']=='mouseenter' and event['trusted'] is True and event.get('rootEnter') is True
                          and event.get('firesTouchEvents') is True for event in events[tap[1]+1:tap[2]])
        if not (tap[0]<tap[1]<tap[2] and compatibility):
            return ['No trusted compatibility mouse entry followed touch on Featured']
        if any(event.get('pointerType')=='mouse' and event['type'] in ('pointerenter','pointerdown','pointerup') for event in events):
            return ['Measured touch included separate mouse pointer input']
        return []
    except (KeyError,TypeError,ValueError,AttributeError,IndexError):
        return ['Incomplete native Featured compatibility evidence']

def j09_service_back_errors(proof,actor):
    try:
        see_all,departure,details,returned=(proof[key] for key in ('seeAll','departure','details','returned'))
        phases=(see_all,departure,details,returned)
        if not actor or any(phase['actor'].lower()!=actor.lower() for phase in phases):
            return ['Service navigation changed the authenticated actor']
        origin=timestamp(see_all['origin'])
        clocks=[timestamp(phase['at']) for phase in phases]
        if origin is None or any(phase['origin']!=origin for phase in phases) or None in clocks or clocks!=sorted(set(clocks)):
            return ['Service navigation did not follow one document in order']
        urls=[urlsplit(phase['url']) for phase in phases]
        if not urls[0].netloc or any(url[:4]!=urls[0][:4] for url in urls):
            return ['Service navigation escaped the native document']
        routes=[url.fragment.partition('?') for url in urls]
        options=[parse_qsl(route[2],keep_blank_values=True) for route in routes]
        key=departure['key'];title=departure['title'];row=see_all['row']
        if (see_all['trusted'] is not True or routes[0][0]!='/home' or any(k=='mq' for k,_ in options[0])
            or not key.startswith('service:') or not key[8:] or not title or see_all['label']!='See all: '+title
            or row!='services' and (not row.startswith('svc-') or key!='service:'+row[4:])):
            return ['Missing trusted See all control for the observed service']
        item=departure['item']
        if (departure['trusted'] is not True or not isinstance(item,str) or not re.fullmatch(r'[a-f0-9]{32}',item.lower())
            or routes[2][0]!='/details' or [value.lower() for name,value in options[2] if name=='id']!=[item.lower()]
            or details['visible'] is not True):
            return ['Details did not open from the trusted service item action']
        if (routes[1][0]!='/home' or [value for name,value in options[1] if name=='mq']!=[key]
            or returned['url']!=departure['url'] or returned['key']!=key or returned['title']!=title):
            return ['Back changed the service key, route or title']
        scroll=timestamp(departure['scroll']);after=timestamp(returned['scroll'])
        if scroll is None or after is None or scroll<=0 or abs(after-scroll)>5:
            return ['Back did not restore the nonzero service scroll']
        return []
    except (KeyError,TypeError,ValueError,AttributeError,IndexError):
        return ['Incomplete native service Back evidence']

def j09_decade_errors(proof,requests,actor):
    try:
        starts=(1980,1990,2000)
        subjects={item['id']:item['year'] for item in proof['subjects']}
        if (not actor or len(proof['subjects'])!=4 or sorted(subjects.values())!=[1989,1990,1999,2000]
            or any(not re.fullmatch(r'[a-f0-9]{32}',item) for item in subjects)):
            return ['Missing four distinct native boundary titles']
        if len(proof['restored'])!=4 or set(proof['restored'])!=set(subjects):
            return ['Boundary metadata was not restored']
        feeds=proof['feeds']
        if [feed['key'] for feed in feeds]!=[f'decade:{start}' for start in starts]:
            return ['Missing complete 80s, 90s and 00s Browse results']
        raw={request.get('requestGuid'):request for request in requests}
        for start,feed in zip(starts,feeds):
            address=urlsplit(feed['url'])
            route,_,query=address.fragment.partition('?')
            if (feed['done'] is not True or feed['actor']!=actor or route!='/home'
                or [v for k,v in parse_qsl(query) if k=='mq']!=[feed['key']]):
                return ['Incomplete native Browse route for '+feed['key']]
            eligible={item['id']:item['year'] for item in feed['eligible']}
            shown=set(feed['ids'])
            boundary={item for item,year in subjects.items() if start<=year<start+10}
            if (len(eligible)!=len(feed['eligible']) or feed['total']!=len(eligible)
                or any(type(year)!=int or not start<=year<start+10 for year in eligible.values())
                or len(shown)!=len(feed['ids']) or not shown<=eligible.keys()
                or (shown & subjects.keys())!=boundary or any(eligible[item]!=subjects[item] for item in boundary)):
                return ['Native decade membership differs for '+feed['key']]
            wanted=','.join(str(year) for year in range(start,start+10))
            guids=feed['requestGuids']
            if not guids or len(set(guids))!=len(guids):
                return ['Missing unique observed native requests for '+feed['key']]
            for guid in guids:
                request=raw[guid];url=urlsplit(request['url'])
                params=dict((k.lower(),v) for k,v in parse_qsl(url.query))
                if (request['method']!='GET' or request['status']!=200 or url[:2]!=address[:2]
                    or not url.path.endswith('/Items') or params.get('userid')!=actor or params.get('years')!=wanted
                    or params.get('sortby')!='CommunityRating,SortName' or 'mincommunityrating' in params):
                    return ['Native Browse request has the wrong actor or years for '+feed['key']]
        return []
    except (KeyError,TypeError,ValueError,AttributeError,IndexError):
        return ['Incomplete native decade membership evidence']

def j16_closed_pointer_passes(proof):
    if not isinstance(proof,dict) or proof.get('schema')!='native-home-preview/v1':
        return False
    caps=proof.get('capabilities')
    counts=proof.get('closedPointer')
    if (proof.get('applicable') is not True or proof.get('status')!='pass'
            or not isinstance(caps,dict) or caps.get('fineHover') is not True or caps.get('tv') is not False
            or not isinstance(counts,dict)):
        return False
    expected={'expected':6,'observed':6,'trustedHomeMoves':6,'moves':6,'movesWithLayout':0}
    return all(type(counts.get(key)) is int and counts[key]==value for key,value in expected.items())


def j16_native_optout_errors(proof,actor):
    try:
        before,after,click,details=(proof[key] for key in ('before','after','click','details'))
        if not actor or any(state['actor']!=actor for state in (before,after,details)):
            return ['Native library look opt-out changed the actor']
        if (timestamp(before['origin']) is None or before['origin']!=after['origin']
            or before['origin']!=details['origin'] or before['url']!=after['url']):
            return ['Library opt-out did not preserve the mounted document and route']
        styling=('lookOn','sheetOn','libraryStyling')
        if (any(before[key] is not True or after[key] is not False for key in styling)
            or after['ownedArtwork']!=0 or proof['savedTheme']!='off' or proof['restored'] is not True):
            return ['Velvetfin styling or saved look state was not retired and restored']
        if (any(after[key] is not True for key in ('pageSame','containerSame','cardsSame','anchorSame'))
            or not before['ids'] or before['ids']!=after['ids'] or len(set(after['ids']))!=len(after['ids'])
            or not before['nativeLabel'] or before['nativeLabel']!=after['nativeLabel'] or before['href']!=after['href']):
            return ['Native library nodes, contents or link changed']
        address=urlsplit(before['url']);target=urlsplit(urljoin(before['url'],before['href']));opened=urlsplit(details['url'])
        route,_,query=target.fragment.partition('?');item=click['id']
        if (click['trusted'] is not True or click['originalAnchor'] is not True
            or not re.fullmatch(r'[a-f0-9]{32}',item) or item not in before['ids']
            or route!='/details' or [value.lower() for key,value in parse_qsl(query) if key=='id']!=[item]
            or not address.netloc or address[:4]!=target[:4] or opened!=target or details['visible'] is not True):
            return ['The original native link did not open the selected Jellyfin Details page']
        return []
    except (KeyError,TypeError,ValueError,AttributeError,IndexError):
        return ['Incomplete native library look opt-out evidence']

def j17_keyboard_scope_errors(proof,actor):
    def ring(focus):
        outline=focus.get('outline')
        if not isinstance(outline,dict):
            outline={'width':float(focus['outlineWidth'].removesuffix('px')),
                     'style':focus['outlineStyle'],'color':focus['outlineColor']}
        return (outline['width']>0 and outline['style'] not in ('none','hidden')
                and outline['color'] not in ('transparent','rgba(0, 0, 0, 0)')) or focus.get('boxShadow') not in (None,'','none')
    def check(record,expected,directions,modal):
        controls=record[expected]
        indices=set(range(len(controls)))
        if len(controls)<(1 if modal else 25) or {row['index'] for row in controls}!=indices or any(row['tabIndex']<0 for row in controls):
            return False
        events=record['keyboardEvents']
        keys={event['key'] for event in events if event['type']=='keydown'}
        if not {'Tab','Enter',' ','Escape'}<=keys or any(event['trusted'] is not True for event in events):
            return False
        if record['escape']!={'closed':True,'openerRestored':True} or modal and record['artworkPixels']<12:
            return False
        for direction in ('forward','reverse'):
            rows=directions[direction]
            if {row['index'] for row in rows}!=indices:
                return False
            for row in rows:
                focus=row['focus'] if modal else row
                box,viewport=focus['box'],focus['viewport']
                if (focus['focusVisible'] is not True or focus['uncovered'] is not True or not ring(focus)
                    or not (box['width']>0 and box['height']>0 and box['left']>=-1 and box['top']>=-1
                    and box['right']<=viewport['width']+1 and box['bottom']<=viewport['height']+1)):
                    return False
        return True
    try:
        if not actor or proof['actorBefore']!=actor or proof['actorAfter']!=actor or proof['preferencesUnchanged'] is not True:
            return ['Keyboard flow changed the authenticated actor or saved preferences']
        customize=proof['customize']
        if not check(customize,'expected',customize['traversal'],False):
            return ['Incomplete native Customize keyboard coverage']
        collections=proof['collections']
        if [modal['kind'] for modal in collections]!=['cast','similar']:
            return ['Both native Details collection modals are required']
        return ['Incomplete native '+modal['kind']+' keyboard coverage'
                for modal in collections if not check(modal,'expectedControls',modal,True)]
    except (KeyError,TypeError,ValueError,AttributeError,IndexError):
        return ['Incomplete native panel and modal keyboard evidence']

def j12_native_unrated_options(sdk,ui):
    """Join the UI's parental controls to the exported SDK enum module."""
    movies=list(re.finditer(r'translate\("Movies"\),value:([\w$]+)\.([\w$]+)\.Movie',ui))
    shows=list(re.finditer(r'translate\("Shows"\),value:([\w$]+)\.([\w$]+)\.Series',ui))
    if len(movies)!=1 or len(shows)!=1 or movies[0].groups()!=shows[0].groups() or shows[0].start()<=movies[0].start():raise ValueError('Native parental UI options differ')
    at=ui.find('BlockUnratedItems',shows[0].start())
    if not shows[0].start()<at<shows[0].start()+2000:raise ValueError('Native policy association missing')
    alias,export=movies[0].groups();imports=re.findall(r'(?:^|[^\w$])'+re.escape(alias)+r'=\w+\((\d+)\)',ui)
    if len(imports)!=1:raise ValueError('Native UI enum module ambiguous')
    module_id=imports[0];module=re.search(r'(?:^|[^0-9])'+re.escape(module_id)+r':function\([^)]*\)\{([\s\S]{0,1500}?)\},\d+:function',sdk)
    if not module:raise ValueError('Native SDK enum module unavailable')
    exported=re.search(r'\.d\([^,]+,\{'+re.escape(export)+r':function\(\)\{return ([\w$]+)\}\}\);var \1=\{([^}]+)\}',module.group(1))
    if not exported:raise ValueError('Native SDK enum export differs')
    pairs=re.findall(r'([\w$]+):"([^"]+)"',exported.group(2));props=dict(pairs)
    if len(props)!=len(pairs) or props.get('Movie')!='Movie' or props.get('Series')!='Series':raise ValueError('Native SDK unrated values differ')
    return {'alias':alias,'exportName':export,'moduleId':module_id,'sdkSymbol':exported.group(1),'movie':props['Movie'],'series':props['Series']}

def j12_native_source_is_bound(root,native_dir,entry,consumed):
    """Bind a Native source to its trusted runtime and collected bytes."""
    try:
        root=Path(root).resolve();source=(root/entry['path']).resolve();relative=source.relative_to(root).as_posix()
        return source.parent==Path(native_dir).resolve() and consumed.get(relative)==entry['sha256']==hashlib.sha256(source.read_bytes()).hexdigest()
    except (KeyError,TypeError,ValueError,OSError):return False

def j12_policy_fixture_errors(proof, child, admin, phase, observed_policy):
    """Replay the scoped Native policy write, readbacks and restoration."""
    issues=[];norm=lambda x:str(x or '').replace('-','').lower()
    try:
        rows=proof['reads'];roles=['before','ratings','apply','applied','restore','restored']
        if [x['role'] for x in rows]!=roles or norm(proof['childId'])!=norm(child) or norm(proof['actor'])!=norm(admin) or not re.fullmatch('[a-f0-9]{64}',proof['tokenSha256']):raise ValueError('fixture roles or actor differ')
        user_route='/Users/'+child;policy_route=user_route+'/Policy';routes=[user_route,'/Localization/ParentalRatings',policy_route,user_route,policy_route,user_route]
        bodies=[]
        for i,(row,role,route) in enumerate(zip(rows,roles,routes)):
            method='POST' if role in ('apply','restore') else 'GET';body=row['body'];request=row['requestBody'];start=row['startedAt'];end=row['completedAt']
            if row['method']!=method or row['route']!=route or not row['url'].endswith(route) or norm(row['actor'])!=norm(admin) or row['tokenSha256']!=proof['tokenSha256'] or row['status'] not in ([200,204] if method=='POST' else [200]) or not (type(start) is int and type(end) is int and start<=end) or i and rows[i-1]['completedAt']>start or hashlib.sha256(body.encode('utf-8')).hexdigest()!=row['sha256']:raise ValueError('fixture read unbound')
            if method=='GET':
                if request is not None or row['requestSha256'] is not None:raise ValueError('GET body present')
                bodies.append(json.loads(body))
            else:
                if not isinstance(request,str) or hashlib.sha256(request.encode('utf-8')).hexdigest()!=row['requestSha256']:raise ValueError('policy request unbound')
                bodies.append(json.loads(request))
        before,ratings,applied_request,applied,restored_request,restored=bodies
        if any(norm(x['Id'])!=norm(child) for x in (before,applied,restored)):raise ValueError('policy target differs')
        original=before['Policy'];blocked=original['BlockUnratedItems'];pg=[x for x in ratings if x.get('Name')=='PG']
        if not isinstance(blocked,list) or len(pg)!=1 or type(pg[0].get('Value')) is not int or original['MaxParentalRating']!=pg[0]['Value']:raise ValueError('fixture PG or policy differs')
        desired={**original,'BlockUnratedItems':list(dict.fromkeys([*blocked,'Movie','Series']))}
        if applied_request!=desired or applied['Policy']!=desired or observed_policy!=desired or restored_request!=original or restored['Policy']!=original:raise ValueError('policy change or restore differs')
        actions=phase['actions']
        if not (rows[3]['completedAt']<=proof['appliedAt']<=actions[0]['start'] and actions[2]['completedAt']<=rows[4]['startedAt']<=rows[5]['completedAt']<=proof['restoredAt']<=actions[3]['start']):raise ValueError('policy action timing differs')
    except (KeyError,IndexError,TypeError,ValueError,AttributeError,json.JSONDecodeError):issues.append('J12 scoped PG/unrated fixture missing or invalid')
    return issues

def j12_native_oracle_identity_errors(proof, child, server, child_token, raw, root, owned_run, consumed):
    """Join per-read hashes to actual child browser login bytes and actor phase."""
    try:
        norm=lambda x:str(x or '').replace('-','').lower()
        identity=proof['nativeOracleIdentity'];ref=identity['loginArtifact'];name=ref['path'];base=urlsplit(identity['base'])
        if Path(name).name!=name or base.scheme not in ('http','https') or base.hostname not in ('127.0.0.1','localhost','::1') or norm(identity['userId'])!=norm(child) or norm(identity['serverId'])!=norm(server) or identity['tokenSha256']!=child_token:raise ValueError('identity')
        artifact=(Path(owned_run)/'journeys'/name).resolve();relative=artifact.relative_to(Path(root).resolve()).as_posix();data=artifact.read_bytes();digest=hashlib.sha256(data).hexdigest()
        if artifact.parent!=(Path(owned_run)/'journeys').resolve() or consumed.get(relative)!=digest or digest!=ref['sha256'] or len(data)!=ref['byteLength']:raise ValueError('artifact')
        login=json.loads(data);session=login['SessionInfo'];device=hashlib.sha256(session['DeviceId'].encode()).hexdigest();encoded_device=hashlib.sha256(quote(session['DeviceId'],safe="~!*'()-._",encoding='utf-8',errors='strict').encode()).hexdigest()
        if norm(login['User']['Id'])!=norm(child) or norm(login['ServerId'])!=norm(server) or hashlib.sha256(login['AccessToken'].encode()).hexdigest()!=child_token or norm(session['UserId'])!=norm(child) or norm(session['ServerId'])!=norm(server) or device!=identity['loginDeviceIdSha256'] or device!=identity['decodedDeviceIdSha256'] or encoded_device!=identity['deviceIdSha256']:raise ValueError('login')
        matches=[x for x in raw['authenticationResponses'] if x.get('bodyArtifact')==ref and x.get('status')==200 and norm(x.get('fields',{}).get('userId'))==norm(child) and x.get('fields',{}).get('tokenSha256')==child_token]
        if len(matches)!=1:raise ValueError('login observation')
        request_guids=identity['browserRequestGuids']
        if not isinstance(request_guids,list) or not request_guids or len(set(request_guids))!=len(request_guids):raise ValueError('browser request identities')
        for guid in request_guids:
            requests=[x for x in raw['authenticationRequests'] if x.get('requestGuid')==guid and x.get('method')=='GET' and re.search(r'/Users/(?:Me|'+re.escape(norm(child))+r')$',urlsplit(x.get('url','')).path,re.I) and x.get('deviceIdSha256')==identity['deviceIdSha256'] and x.get('headerSha256')==identity['headerSha256'] and any(t.get('sha256')==child_token for t in x.get('tokens',[]))]
            responses=[x for x in raw['requests'] if x.get('requestGuid')==guid and x.get('status')==200]
            if len(requests)!=1 or len(responses)!=1:raise ValueError('actual browser request identity')
        preference_reads=proof['nativePreferenceReads']
        if not isinstance(preference_reads,list) or not preference_reads or any(row.get('route')!='/DisplayPreferences/velvetfin?userId='+child+'&client=velvetfin' or norm(row.get('actor'))!=norm(child) for row in preference_reads):raise ValueError('preference reads')
        for read in proof['oracle']['reads']+preference_reads:
            p=read['provenance'];is_child=norm(read['actor'])==norm(child)
            if is_child:
                if read['method']!='GET' or read['status']!=200 or hashlib.sha256(read['body'].encode()).hexdigest()!=read['sha256'] or not (type(read['start']) is int and type(read['completedAt']) is int and read['start']<=read['completedAt']) or p['kind']!='browser-native' or norm(p['serverId'])!=norm(server) or read['tokenSha256']!=child_token or p['deviceIdSha256']!=identity['deviceIdSha256'] or p['decodedDeviceIdSha256']!=device or p['headerSha256']!=identity['headerSha256'] or not re.fullmatch('[a-f0-9]{64}',p['headerSha256']['authorization']) or not read['url'].startswith(identity['base']+'/'):raise ValueError('child read')
            elif p['kind']!='admin-fixture':raise ValueError('admin read')
        return []
    except (KeyError,TypeError,ValueError,OSError,AttributeError,json.JSONDecodeError):return ['Native oracle identity or login provenance invalid']

def j12_visibility_errors(proof, child):
    """Replay observed child IDs against the recorded native actor inventory."""
    from j01_evidence import parse_public_config_page
    issues=[]
    norm=lambda value:str(value or '').replace('-','').lower()
    try:
        oracle=proof['oracle'];items=oracle['items'];views=oracle['views'];home=proof['actualHome'];feeds=proof['feeds'];actor=norm(child)
        records=items['records'];view_ids=views['ids'];rows=home['rows']
        reads=oracle['reads'];by_route={}
        for read in reads:
            body=read['body'];route=read['route']
            if route in by_route or read['method']!='GET' or read['status']!=200 or not read['url'].endswith(route) or not re.fullmatch('[a-f0-9]{64}',read['tokenSha256']) or hashlib.sha256(body.encode('utf-8')).hexdigest()!=read['sha256'] or not (type(read['start']) is int and type(read['completedAt']) is int and read['start']<=read['completedAt']):raise ValueError('invalid source read')
            if route=='/web/':
                if type(read['byteLength']) is not int or read['byteLength']!=len(body.encode('utf-8')):
                    raise ValueError('web source byte length differs')
                body=parse_public_config_page(body)
            else:
                body=json.loads(body)
            by_route[route]=(read,body)
        def source(route, expected_actor):
            read,body=by_route[route]
            if norm(read['actor'])!=norm(expected_actor):raise ValueError('read actor differs')
            return body
        native_me=source('/Users/Me',child);native_items=source(items['route'],child);native_views=source(views['route'],child)
        rating_read,rating_list=by_route['/Localization/ParentalRatings'];config_read,server_config=by_route['/System/Configuration']
        if norm(rating_read['actor'])!=norm(config_read['actor']) or rating_read['tokenSha256']!=config_read['tokenSha256'] or not norm(rating_read['actor']) or not server_config['MetadataCountryCode']:raise ValueError('rating profile source')
        prefs=source('/DisplayPreferences/velvetfin?userId='+oracle['actor']+'&client=velvetfin',child);config=source('/web/',child)
        if norm(native_me['Id'])!=actor or native_me['Policy']!=oracle['policy'] or native_items['TotalRecordCount']!=items['total'] or [{'id':x['Id'],'rating':x.get('OfficialRating') or None} for x in native_items['Items']]!=records or [x['Id'] for x in native_views['Items']]!=view_ids:raise ValueError('native response differs')
        pg=[x for x in rating_list if x.get('Name')=='PG']
        if len(pg)!=1 or type(pg[0].get('Value')) is not int or pg[0]['Value']!=native_me['Policy']['MaxParentalRating'] or not all(x in native_me['Policy'].get('BlockUnratedItems',[]) for x in ['Movie','Series']) or oracle['pg']!=pg[0] or oracle['country']!=server_config['MetadataCountryCode']:raise ValueError('PG policy differs')
        rating_map={str(x.get('Name','')).upper():x.get('Value') for x in rating_list};item_map={norm(x['Id']):x for x in native_items['Items']}
        registry=['continue','recent','latestMovies','latestShows','services','because','mylist','rewatch','gems','decades','genres','libraries']
        configured=config.get('rows') if isinstance(config.get('rows'),list) else registry
        style=prefs.get('CustomPrefs',{}).get('services') or config.get('serviceStyle') or 'bar'
        expected=[x for x in configured if x in registry and x not in (prefs.get('CustomPrefs',{}).get('rowsOff') or '').split(',') and (x!='services' or style!='off')]
        if proof['expectedRows']!=expected or proof['missingRows']!=[]:raise ValueError('enabled rows lack replayable outcomes')
        empty=proof['emptyRows'];empty_map={x['key']:x for x in empty};present={row['key'] for row in rows}
        if len(empty_map)!=len(empty) or any(x['outcome']!='absent' or x['key'] in present for x in empty):raise ValueError('ambiguous empty-row evidence')
        used=set()
        def query(route,path,params):
            read,body=by_route[route];parts=urlsplit(route);pairs=parse_qsl(parts.query,keep_blank_values=True)
            wanted={'userId':oracle['actor'],'EnableTotalRecordCount':'true',**params}
            if parts.path!='/'+path or len(pairs)!=len(wanted) or dict(pairs)!=wanted or norm(read['actor'])!=actor or not isinstance(body.get('Items'),list):raise ValueError('row query differs')
            return body
        common={'Recursive':'true','Limit':'24'};both={**common,'IncludeItemTypes':'Movie,Series'}
        simple={
            'latestMovies':(3,[('Items',{**common,'IncludeItemTypes':'Movie','SortBy':'DateCreated,SortName','SortOrder':'Descending'})]),
            'latestShows':(3,[('Items',{**common,'IncludeItemTypes':'Series','SortBy':'DateLastContentAdded,SortName','SortOrder':'Descending'})]),
            'mylist':(1,[('Items',{**both,'IsFavorite':'true','SortBy':'DateCreated','SortOrder':'Descending','Limit':'30'})]),
            'rewatch':(3,[('Items',{**both,'Filters':'IsPlayed','SortBy':'DatePlayed','SortOrder':'Descending'})]),
            'gems':(6,[('Items',{**both,'IsPlayed':'false','MinCommunityRating':'7.5','SortBy':'Random'})])}
        def bound(key,threshold,queries):
            entry=empty_map[key];routes=entry['routes']
            if entry['threshold']!=threshold or len(routes)!=len(queries):raise ValueError('row threshold or routes differ')
            results=[query(route,path,params) for route,(path,params) in zip(routes,queries)]
            if any(type(result.get('TotalRecordCount')) is not int or result['TotalRecordCount']!=len(result['Items']) for result in results) or sum(len(result['Items']) for result in results)>=threshold:raise ValueError('incomplete bound or missing eligible row')
            used.add(key)
            return results
        for key,(threshold,queries) in simple.items():
            if key in expected and key not in present:bound(key,threshold,queries)
        if 'libraries' in expected and 'libraries' not in present:raise ValueError('missing libraries row')
        if 'continue' in expected and 'continue' not in present:
            entry=empty_map['continue'];route=entry['routes'][1];params=dict(parse_qsl(urlsplit(route).query));cutoff=params.get('NextUpDateCutoff','')
            instant=datetime.fromisoformat(cutoff.replace('Z','+00:00')).timestamp()*1000
            start=by_route[route][0]['start'];expected_cutoff=start-365*86400000
            if abs(instant-expected_cutoff)>60000:raise ValueError('continue cutoff differs')
            bound('continue',1,[('UserItems/Resume',{'Limit':'40','MediaTypes':'Video'}),('Shows/NextUp',{'Limit':'40','EnableResumable':'false','EnableRewatching':'false','NextUpDateCutoff':cutoff})])
        if 'recent' in expected and 'recent' not in present:
            entry=empty_map['recent'];cal=entry['calendar'];year,month,day=cal['year'],cal['month'],cal['day'];date=datetime(year,month+1,day)
            first=f'{year:04d}-01-01T00:00:00.000Z';last=f'{year:04d}-{month+1:02d}-{day:02d}T23:59:59.000Z';read_at=by_route[entry['routes'][0]][0]['start']/1000
            if abs(date.replace(tzinfo=__import__('datetime').timezone.utc).timestamp()-read_at)>172800:raise ValueError('recent calendar differs')
            bound('recent',3,[('Items',{**common,'IncludeItemTypes':kind,'MinPremiereDate':first,'MaxPremiereDate':last}) for kind in ['Movie','Episode']])
        if 'because' in expected and 'because' not in present:bound('because',1,[('Items',{**common,'IncludeItemTypes':'Movie,Episode','Filters':'IsPlayed','SortBy':'DatePlayed','SortOrder':'Descending','Limit':'6'})])
        if 'decades' in expected:
            for year in [1980,1990,2000,2010,2020]:
                key='decade:'+str(year)
                if key not in present:bound(key,8,[('Items',{**both,'Years':','.join(str(x) for x in range(year,year+10)),'MinCommunityRating':'6','SortBy':'Random'})])
        if 'services' in expected and (style=='rows' or 'services' not in present):
            route=proof['serviceInventory'];body=query(route,'Items',{'Recursive':'true','IncludeItemTypes':'Series','Fields':'Studios','Limit':'150000','EnableTotalRecordCount':'true'})
            if body.get('TotalRecordCount')!=len(body['Items']):raise ValueError('services inventory incomplete')
            if style=='rows':
                patterns=[('netflix',r'^netflix\b'),('hbo',r'^(hbo\b|max$|max originals|cinemax)'),('prime',r'^(prime video|amazon prime|amazon$|amazon (mgm )?studios|amazon freevee|freevee|imdb tv)'),('apple',r'^apple tv\b'),('hulu',r'^hulu$'),('paramount',r'^(paramount\+|paramount plus|cbs all access)'),('disney',r'^(disney\+|disney plus)'),('showtime',r'^(showtime\b|paramount\+ with showtime)'),('peacock',r'^peacock$')]
                counts={key:0 for key,_ in patterns};counts['networks']=0
                for item in body['Items']:
                    names=[str(x.get('Name') or '').strip() for x in item.get('Studios') or []]
                    if not names:continue
                    matches=[key for key,pattern in patterns if any(re.search(pattern,name,re.I) for name in names)]
                    for key in matches or ['networks']:counts[key]+=1
                for name,upper in counts.items():
                    key='svc-'+name
                    if key in present:continue
                    entry=empty_map[key]
                    if entry.get('threshold')!=3 or entry.get('serviceGroup')!=name or entry.get('routes')!=[route] or upper>=3:raise ValueError('service row potentially eligible')
                    used.add(key)
            else:
                entry=empty_map['services']
                if entry.get('threshold')!=1 or entry.get('studioUpper') is not True or entry.get('routes')!=[route] or any(x.get('Studios') for x in body['Items']):raise ValueError('services potentially eligible')
                used.add('services')
        if 'genres' in expected:
            route=proof['genreInventory'];genres=query(route,'Genres',{'IncludeItemTypes':'Movie,Series','Recursive':'true','Limit':'150000','EnableTotalRecordCount':'true'})
            if genres.get('TotalRecordCount')!=len(genres['Items']):raise ValueError('genre inventory incomplete')
            for genre in genres['Items']:
                name=genre['Name'];gid=genre['Id'];key='genre:'+name
                if not name or not gid:raise ValueError('malformed genre')
                if re.fullmatch(r'tv movie|mini-?series',name,re.I) or key in present:continue
                entry=empty_map[key]
                if entry.get('genreInventory')!=route or entry.get('genreId')!=gid:raise ValueError('genre identity differs')
                bound(key,8,[('Items',{**both,'GenreIds':gid,'SortBy':'Random'})])
        if set(empty_map)!=used:raise ValueError('unknown empty row mapping')

        if not actor or norm(oracle['actor'])!=actor or norm(home['actor'])!=actor or not oracle['policy']['MaxParentalRating']>0 or home.get('foreign')!=0 or urlsplit(home['url']).fragment!='/home':raise ValueError('actor, route, foreign surface or policy')
        if not records or items['total']!=len(records) or not view_ids or not items['route'].startswith('/Items?userId='+oracle['actor']+'&') or views['route']!='/Users/'+oracle['actor']+'/Views':raise ValueError('native oracle')
        allowed={norm(x['id']) for x in records}|{norm(x) for x in view_ids}
        if '' in allowed or not rows or not any(row['ids'] for row in rows):raise ValueError('empty inventory')
        def check(ids):
            if not isinstance(ids,list) or any(not norm(x) or norm(x) not in allowed for x in ids):raise ValueError('unauthorized DOM ID')
            for id in ids:
                item=item_map.get(norm(id))
                if item:
                    value=rating_map.get(str(item.get('OfficialRating') or '').upper())
                    if type(value) is not int or value>pg[0]['Value']:raise ValueError('unclassified or above PG')
        check(home['otherIds'])
        for row in rows:
            if not row['key'] or type(row['feeds']) is not int or row['feeds']<0:raise ValueError('invalid row')
            check(row['ids'])
        base_expected=[row['key'] for row in rows for _ in range(row['feeds'])]
        service=proof['serviceProof'];controls=service['controls'];panels=service['panels'];names={'Netflix':'netflix','HBO Max':'hbo','Prime Video':'prime','Apple TV':'apple','Hulu':'hulu','Paramount+':'paramount','Disney+':'disney','Showtime':'showtime','Peacock':'peacock','Other':'networks'}
        def semantics(rows):return [(row['index'],row['name'],row['kind']) for row in rows]
        if service['style']!=style or not isinstance(controls,list) or not isinstance(panels,list) or len(controls)!=len(panels) or semantics(controls)!=semantics(home['serviceControls']):raise ValueError('service controls or panels differ')
        if ('services' in present and style in ['bar','tiles']) != bool(controls) or (style not in ['bar','tiles'] and controls):raise ValueError('service controls missing or unexpected')
        if len({x['name'] for x in controls})!=len(controls):raise ValueError('duplicate service controls')
        def check_generation(snapshot):
            current=snapshot['controls']
            if norm(snapshot['actor'])!=actor or urlsplit(snapshot['url']).fragment!='/home' or not isinstance(current,list) or semantics(current)!=semantics(controls) or any(not isinstance(x['controls'],str) or not x['controls'] for x in current):raise ValueError('service control generation differs')
            return current
        if check_generation(service['initialControls'])!=controls:raise ValueError('initial service control capture differs')
        def check_panel(panel,control,current):
            if panel['index']!=control['index'] or panel['id']!=current['controls'] or panel['controlId']!=current['controls'] or panel['owned'] is not True or type(panel['idCount']) is not int or panel['idCount']!=1 or panel['name']!=control['name'] or panel['expanded']!='true' or panel['hidden'] is not False or panel['foreign'] is not False or norm(panel['actor'])!=actor or urlsplit(panel['url']).fragment!='/home' or panel['allControls']!=1 or panel['moreControls']!=1 or not panel['ids']:raise ValueError('service panel evidence differs')
            check(panel['ids'])
        for index,(control,panel) in enumerate(zip(controls,panels)):
            name=control['name'];key='service:'+names[name];indices=[len(base_expected)+index*2,len(base_expected)+index*2+1]
            if control['index']!=index or control['kind']!=('chip' if style=='bar' else 'tile') or not control['controls'] or panel['feedIndices']!=indices or panel['feedKey']!=key:raise ValueError('service control evidence differs')
            first=check_generation(panel['activationControls']);second=check_generation(panel['moreControlsSnapshot']);check_panel(panel,control,first[index]);check_panel(panel['morePanel'],control,second[index])
            if panel['morePanel']['ids']!=panel['ids']:raise ValueError('service panel contents changed')
            for feed_index in indices:
                if feeds[feed_index]['key']!=key or feeds[feed_index]['rowKey']!='services':raise ValueError('service control feed differs')
        expected=base_expected+['services']*(2*len(controls))
        if not expected or [feed['rowKey'] for feed in feeds]!=expected:raise ValueError('feed inventory differs')
        for index,feed in enumerate(feeds):
            snapshots=feed['snapshots']
            if not isinstance(snapshots,list) or not snapshots:raise ValueError('feed activation snapshot missing')
            for snapshot in snapshots:
                fragment=urlsplit(snapshot['url']).fragment;parts=fragment.split('?',1);query=dict(parse_qsl(parts[1] if len(parts)>1 else ''))
                if norm(snapshot['actor'])!=actor or snapshot['key']!=feed['key'] or parts[0]!='/home' or query.get('mq')!=feed['key'] or snapshot.get('foreign') is not False or type(snapshot.get('done')) is not bool:raise ValueError('feed identity')
                check(snapshot['ids'])
            if feed.get('duplicate') is True:
                ref=feed['completedFeedIndex']
                if type(ref) is not int or not 0<=ref<index or len(snapshots)!=1:raise ValueError('invalid duplicate reference')
                previous=feeds[ref]
                if previous.get('duplicate') is True or previous.get('key')!=feed['key'] or not previous.get('snapshots') or previous['snapshots'][-1].get('done') is not True:raise ValueError('unbound duplicate feed')
            elif feed.get('duplicate') not in (None,False) or 'completedFeedIndex' in feed or snapshots[-1]['done'] is not True:raise ValueError('feed incomplete or malformed')
    except (KeyError,IndexError,TypeError,ValueError,AttributeError,json.JSONDecodeError):issues.append('J12 child visibility inventory missing or invalid')
    return issues

def j12_account_phase_errors(data):
    """Reconstruct the J12 actor phases; request tokens are not inferred."""
    issues=[]
    def norm(value):return str(value or '').replace('-','').lower()
    def finite(value):return isinstance(value,(int,float)) and not isinstance(value,bool) and math.isfinite(value)
    try:
        adult,child,server=map(norm,(data.get('initialUserId'),data.get('childUserId'),data.get('serverId')));actions=data.get('actions');requests=data.get('requests');start,end=data.get('startAt'),data.get('endAt')
        if not all(re.fullmatch('[a-f0-9]{32}',value) for value in (adult,child,server)) or adult==child:issues.append('owned adult/child/server identities missing')
        if not finite(start) or not finite(end) or start>end:issues.append('phase boundaries missing')
        if not isinstance(actions,list) or len(actions)!=4 or not isinstance(requests,list):return issues+['complete action/request ledger missing']
        expected=[('sign-out',adult),('sign-in',child),('sign-out',child),('sign-in',adult)]
        for i,(action,(kind,actor)) in enumerate(zip(actions,expected)):
            identity=(action.get('nativeIdentity') if kind=='sign-in' else action.get('nativeBefore')) or {}
            if action.get('kind')!=kind or action.get('completed') is not True or norm(action.get('userId'))!=actor or norm(identity.get('uid'))!=actor or norm(identity.get('serverId'))!=server:issues.append('native action identity differs: '+str(i))
            if kind=='sign-in' and (norm(action.get('serverId'))!=server or norm(identity.get('userId'))!=actor):issues.append('native sign-in identity differs: '+str(i))
            if kind=='sign-out' and (action.get('remainingUserId') is not None or action.get('remainingTokenSha256') is not None):issues.append('native sign-out did not clear identity: '+str(i))
            begin,finish=action.get('start'),action.get('completedAt')
            if not finite(begin) or not finite(finish) or not finite(start) or not finite(end) or not (start<=begin<finish<=end) or i and (not finite(actions[i-1].get('completedAt')) or actions[i-1]['completedAt']>begin):issues.append('native action timing invalid: '+str(i))
            if not re.fullmatch('[a-f0-9]{64}',str(action.get('tokenSha256') or '')):issues.append('native action token hash missing: '+str(i))
        tokens=[x.get('tokenSha256') for x in actions]
        if tokens[0]!=data.get('initialTokenSha256') or tokens[1]!=tokens[2] or len({tokens[0],tokens[1],tokens[3]})!=3:issues.append('native session token transitions differ')
        if issues:return issues
        for index,row in enumerate(requests):
            at=row.get('at')
            if not finite(at) or not start<=at<=end:issues.append('request timing outside account phase: '+str(index));continue
            parsed=urlsplit(row['url']);ids=[norm(value) for key,value in parse_qsl(parsed.query,keep_blank_values=True) if key.lower()=='userid'];match=re.search(r'/Users/([a-f0-9-]{32,36})(?:/|$)',parsed.path,re.I)
            if match:ids.append(norm(match.group(1)))
            if len(set(ids))>1 or any(not re.fullmatch('[a-f0-9]{32}',value) for value in ids):issues.append('ambiguous request account identity: '+str(index));continue
            expected_id=adult if at<actions[1]['start'] else child if at<actions[3]['start'] else adult
            if any(value!=expected_id for value in ids):issues.append('request carries another account identity in phase: '+str(index)+' '+parsed.scheme+'://'+parsed.netloc+parsed.path)
    except (KeyError,TypeError,ValueError,AttributeError):issues.append('malformed J12 phase evidence')
    return issues

def j19_account_phase_errors(data):
    """Reconstruct all four native account switches without inferring request tokens."""
    issues=[]
    def norm(v):return str(v or '').replace('-','').lower()
    def finite(v):return isinstance(v,(int,float)) and not isinstance(v,bool) and math.isfinite(v)
    try:
        user,admin,server=map(norm,(data['initialUserId'],data['adminUserId'],data['serverId']));actions=data['actions'];requests=data['requests'];start=data['startAt'];end=data['endAt']
        if not all(re.fullmatch('[a-f0-9]{32}',x) for x in (user,admin,server)) or user==admin:issues.append('owned actors/server missing')
        if not finite(start) or not finite(end) or start>end:issues.append('phase boundaries missing')
        if not isinstance(actions,list) or len(actions)!=8 or not isinstance(requests,list):return issues+['complete action/request ledger missing']
        actors=[user,admin,admin,user,user,admin,admin,user]
        for i,(action,actor) in enumerate(zip(actions,actors)):
            kind='sign-in' if i%2 else 'sign-out';identity=(action.get('nativeIdentity') if i%2 else action.get('nativeBefore')) or {};begin=action.get('start');finish=action.get('completedAt')
            if action.get('kind')!=kind or action.get('completed') is not True or norm(action.get('userId'))!=actor or norm(identity.get('uid'))!=actor or norm(identity.get('serverId'))!=server:issues.append('native action identity differs: '+str(i))
            if i%2 and (norm(action.get('serverId'))!=server or norm(identity.get('userId'))!=actor):issues.append('sign-in identity differs: '+str(i))
            if not i%2 and (action.get('remainingUserId') is not None or action.get('remainingTokenSha256') is not None):issues.append('sign-out identity not cleared: '+str(i))
            if not finite(begin) or not finite(finish) or not finite(start) or not finite(end) or not start<=begin<finish<=end or i and (not finite(actions[i-1].get('completedAt')) or actions[i-1]['completedAt']>begin):issues.append('invalid action timing: '+str(i))
            if not re.fullmatch('[a-f0-9]{64}',str(action.get('tokenSha256') or '')):issues.append('missing token hash: '+str(i))
        tokens=[x.get('tokenSha256') for x in actions]
        if tokens[0]!=data['initialTokenSha256'] or tokens[1]!=tokens[2] or tokens[3]!=tokens[4] or tokens[5]!=tokens[6] or len({tokens[0],tokens[1],tokens[3],tokens[5],tokens[7]})!=5:issues.append('session transition differs')
        if issues:return issues
        for i,row in enumerate(requests):
            at=row.get('at')
            if not finite(at) or not start<=at<=end:issues.append('request outside phase: '+str(i));continue
            parsed=urlsplit(row['url']);ids=[norm(v) for k,v in parse_qsl(parsed.query,keep_blank_values=True) if k.lower()=='userid'];match=re.search(r'/Users/([a-f0-9-]{32,36})(?:/|$)',parsed.path,re.I)
            if match:ids.append(norm(match.group(1)))
            if len(set(ids))>1 or any(not re.fullmatch('[a-f0-9]{32}',x) for x in ids):issues.append('ambiguous request actor: '+str(i));continue
            expected=user if at<actions[1]['start'] else admin if at<actions[3]['start'] else user if at<actions[5]['start'] else admin if at<actions[7]['start'] else user
            if any(x!=expected for x in ids):issues.append('request actor differs in phase: '+str(i)+' '+parsed.scheme+'://'+parsed.netloc+parsed.path)
    except (KeyError,TypeError,ValueError,AttributeError):issues.append('malformed J19 phase evidence')
    return issues

def auth_indices(raw,bootstrap,annotation,auth_context,producer_inputs=None,*,account_switch=None):
    empty={'console':set(),'socket':set(),'http':set()}
    if not auth_context or not isinstance(annotation,dict) or not any(annotation.get(k) for k in ('startup','logout')):return empty
    try:
        import native_auth_evidence as native
        root,run_dir,summary,consumed=auth_context;module=Path(native.__file__).resolve();relative=module.relative_to(Path(root).resolve()).as_posix()
        if consumed.get(relative)!=hashlib.sha256(module.read_bytes()).hexdigest():return empty
        for name in ['session-diagnostics.js','native-auth-transition.js','native-auth-audit.js','native-probe-auth.js']:
            entries=[x for x in rows(producer_inputs) if isinstance(x,dict) and Path(x.get('path','')).name==name]
            if len(entries)!=1:return empty
            file=Path(entries[0]['path']).resolve();rel=file.relative_to(Path(root).resolve()).as_posix();digest=hashlib.sha256(file.read_bytes()).hexdigest()
            if entries[0].get('sha256')!=digest or consumed.get(rel)!=digest:return empty
        result=native.audit(raw,bootstrap,root,run_dir,summary,consumed,account_switch=account_switch)
        if result.get('problems')!=['Capture v2 is evidence only; no native-auth error is qualified']:return empty
        for kind in ('startup','logout'):
            if not isinstance(annotation.get(kind),list):return empty
            for row in annotation[kind]:
                if row not in result.get(kind,[]):return {'console':set(),'socket':set(),'http':set()}
                empty['console'].add(row['consoleIndex'])
                if kind=='startup':empty['socket'].add((row['socketIndex'],row['errorIndex']))
                else:empty['http'].add(row['httpIndex'])
        return empty
    except (KeyError,TypeError,ValueError,OSError,AttributeError):return {'console':set(),'socket':set(),'http':set()}

def _setup_errors(setup,engine='chromium',journey=None,startup_context=None,auth_context=None):
    if not isinstance(setup,dict):return ['Complete initial journey setup record missing']
    errors=[];kind=setup.get('kind');start,end=timestamp(setup.get('startedAt')),timestamp(setup.get('completedAt'))
    if kind not in ['interactive-login','authenticated-native-resume']:errors.append('Initial session kind missing')
    if journey=='J-01' and kind!='interactive-login':errors.append('J01 requires actual interactive login')
    if journey and journey!='J-01' and kind!='authenticated-native-resume':errors.append('Non-login journeys require an already authenticated native session')
    if start is None or end is None or end<start:errors.append('Initial setup time boundaries missing or reversed')
    for field in ['requests','console','exceptions','badResponses','sockets','unhandledRejections']:
        if not isinstance(setup.get(field),list) or any(not isinstance(row,dict) for row in setup[field]) and field!='unhandledRejections':errors.append('Complete initial setup raw array missing: '+field)
    if setup.get('passed') is not True or setup.get('unexpected')!=[]:errors.append('Initial setup was not explicitly clean')
    if setup.get('exceptions') or setup.get('badResponses') or setup.get('unhandledRejections') or setup.get('captureErrors'):errors.append('Unwaived initial setup exception, rejection, HTTP error or capture failure')
    startup=qualified_snapshot(setup,startup_context if engine=='webkit' else None);eligible_console=set(startup['console_indices']);eligible_socket={tuple(pair) for pair in startup['socket_error_indices']}
    auth=auth_indices(setup,setup.get('bootstrap') or {},setup.get('authQualification'),auth_context,setup.get('producerInputs'));eligible_console.update(auth['console']);eligible_socket.update(auth['socket'])
    if startup['problems']:errors.append('Initial native startup proof invalid: '+'; '.join(startup['problems']))
    if any(row.get('type')=='error' and index not in eligible_console or row.get('type')=='warning' and not known_warning(row) for index,row in enumerate(rows(setup.get('console'))) if isinstance(row,dict)):errors.append('Unwaived initial setup console diagnostic')
    normalize=lambda value:str(value or '').replace('-','').lower()
    identity=setup.get('identity') or {};bootstrap=setup.get('bootstrap') or {};native=bootstrap.get('nativeIdentity') or {};uid=identity.get('userId');server=identity.get('serverId')
    if not uid or not server or bootstrap.get('verified') is not True or normalize(bootstrap.get('userId'))!=normalize(uid) or normalize(bootstrap.get('serverId'))!=normalize(server) or normalize(native.get('uid'))!=normalize(uid) or normalize(native.get('userId'))!=normalize(uid) or normalize(native.get('serverId'))!=normalize(server):errors.append('Actual native setup user/server identity missing')
    auth=bootstrap.get('authenticationSource') or {}
    if auth.get('endpoint')!='Users/AuthenticateByName' or auth.get('status')!=200 or auth.get('userIdField')!='User.Id' or auth.get('serverIdField')!='ServerId' or not isinstance(bootstrap.get('tokenSha256'),str) or not re.fullmatch('[a-f0-9]{64}',bootstrap['tokenSha256']):errors.append('Actual authentication provenance missing')
    requests=setup.get('requests',[]) if isinstance(setup.get('requests'),list) else []
    if not any(row.get('method')=='GET' and row.get('type')=='document' and '/web' in urlsplit(row.get('url','')).path and timestamp(row.get('at')) is not None and start is not None and end is not None and start<=timestamp(row['at'])<=end for row in requests if isinstance(row,dict)):errors.append('First native document request is missing from setup capture')
    if kind=='interactive-login' and not any(row.get('method')=='POST' and row.get('status')==200 and urlsplit(row.get('url','')).path.lower().endswith('/users/authenticatebyname') for row in requests if isinstance(row,dict)):errors.append('Interactive browser authentication POST missing')
    if not any(row.get('method')=='GET' and row.get('status')==200 and '/Users/' in urlsplit(row.get('url','')).path and normalize(urlsplit(row.get('url','')).path.split('/')[-1]) in [normalize(uid),'me'] for row in requests if isinstance(row,dict)):errors.append('Actual current-user browser GET missing')
    tokenized=lambda url:any(re.fullmatch(r'api_?key|token|access_token',key,re.I) and value for key,value in parse_qsl(urlsplit(url).query))
    sockets=setup.get('sockets',[]) if isinstance(setup.get('sockets'),list) else []
    if any(any((index,error_index) not in eligible_socket for error_index,_ in enumerate(row.get('errors',[]))) for index,row in enumerate(sockets) if isinstance(row,dict)):errors.append('Unwaived initial native socket error')
    if not any(not row.get('closedAt') and not row.get('errors') and type(row.get('receivedFrames')) is int and row['receivedFrames']>0 and tokenized(row.get('url','')) for row in sockets if isinstance(row,dict)):errors.append('Actual authenticated native socket frames missing')
    handshakes=bootstrap.get('handshakes',[])
    if not isinstance(handshakes,list) or any(not isinstance(row,dict) or type(row.get('status')) is not int or row['status']>=400 for row in handshakes):errors.append('Unwaived initial handshake error')
    elif engine=='chromium' and not any(row.get('status')==101 and tokenized(row.get('url','')) for row in handshakes):errors.append('Chromium authenticated101 handshake missing')
    return errors

def setup_errors(setup,engine='chromium',journey=None,*,startup_context=None,auth_context=None):
    try:return _setup_errors(setup,engine,journey,startup_context,auth_context)
    except (ValueError,TypeError,AttributeError,KeyError,OverflowError):return ['Malformed initial journey setup evidence']

def upgrade_recovery_errors(proof,bootstrap,raw):
    """Bind the successful upgrade recovery to the actual authenticated session and socket."""
    if (proof.get('controlRequest') or {}).get('action')!='upgrade':return []
    try:
        from websocket_evidence import epoch
        from availability_evidence import finite,digest
        c=proof['controlResponse'];recovery=proof['upgradeRecovery'];auth=recovery['authenticated'];base=urlsplit(proof['base']);url=urlsplit(auth['url'])
        norm=lambda value:str(value or '').replace('-','').lower()
        import base64
        before=recovery['preStopAttempts'];after=recovery['recoveryAttempts'];identity=recovery['probeIdentity'];browser=recovery['preStopBrowserCurrentUser'];pre=before[0];last=after[-1];pre_bytes=base64.b64decode(pre['body']['base64'],validate=True);pre_body=json.loads(pre_bytes)
        if not (len(before)==1 and pre['status']==200 and norm(pre_body['Id'])==norm(bootstrap['userId']) and hashlib.sha256(pre_bytes).hexdigest()==pre['body']['sha256'] and len(pre_bytes)==pre['body']['bytes'] and pre['finishedAt']<=c['stopRequestedAt'] and last['status']==200 and last['startedAt']==auth['startedAt'] and last['finishedAt']==auth['finishedAt'] and norm(identity['userId'])==norm(bootstrap['userId']) and norm(identity['serverId'])==norm(bootstrap['serverId']) and identity['tokenSha256']==bootstrap['tokenSha256'] and identity['deviceIdSha256']==bootstrap['issuedSession']['deviceId'] and digest(identity['headerSha256']['authorization']) and all(x['url']==auth['url'] and x['tokenSha256']==identity['tokenSha256'] and x['requestHeaderSha256']==identity['headerSha256'] for x in before+after)):return ['Upgrade pre/post native authenticated probe identity differs']
        if not browser or any(row not in raw.get('authenticationCurrentUsers',[]) or row.get('status')!=200 or norm(row.get('userId'))!=norm(bootstrap['userId']) or not proof['baselineControl']['response']['completedAt']<=row.get('at',0)<=c['stopRequestedAt'] or not any(q.get('requestGuid')==row.get('requestGuid') and q.get('method')=='GET' and q.get('status')==200 for q in raw.get('requests',[])) or not any(h.get('requestGuid')==row.get('requestGuid') and h.get('tokens') and all(t.get('sha256')==bootstrap['tokenSha256'] for t in h['tokens']) for h in raw.get('authenticationRequests',[])) for row in browser):return ['Upgrade pre-stop actual browser current-user proof missing']
        if not (auth['method']=='GET' and auth['status']==200 and norm(auth['userId'])==norm(bootstrap['userId']) and auth['tokenSha256']==bootstrap['tokenSha256'] and digest(auth['tokenSha256']) and (url.scheme,url.netloc)==(base.scheme,base.netloc) and url.path==base.path.rstrip('/')+'/Users/'+auth['userId'] and not url.query and finite(auth['startedAt']) and finite(auth['finishedAt']) and c['completedAt']<=auth['startedAt']<=auth['finishedAt']<=c['stopRequestedAt']+90000):return ['Upgrade authenticated HTTP recovery does not match setup authority']
        rows=recovery['handshakes'];matches=[row for row in rows if row.get('requestId')==recovery['recoveryHandshakeId']]
        if len(matches)!=1:return ['Upgrade replacement socket identity missing or ambiguous']
        row=matches[0];socket_url=urlsplit(row['url']);scheme='wss' if base.scheme=='https' else 'ws'
        saved=[s for s in recovery['nativeSockets'] if s.get('nativeCdpRequestId')==row['requestId']];actual=[s for s in raw['sockets'] if s.get('nativeCdpRequestId')==row['requestId']]
        frames=[f for f in row['frames'] if f.get('opcode')==1 and type(f.get('bytes')) is int and f['bytes']>0 and digest(f.get('payloadSha256')) and finite(f.get('timestamp')) and f['timestamp']>=row['response']['timestamp'] and epoch(row,f)<=c['stopRequestedAt']+90000]
        if not (row['response']['status']==101 and row['tokenSha256']==auth['tokenSha256'] and socket_url.scheme==scheme and socket_url.netloc==base.netloc and socket_url.path==base.path.rstrip('/')+'/socket' and epoch(row)>=max(c['stopRequestedAt'],c['newProcess']['startEpochMs']) and not row.get('closed') and not row.get('errors') and frames and finite(recovery['observedAt']) and c['completedAt']<=recovery['observedAt']<=c['stopRequestedAt']+90000 and len(saved)==len(actual)==1):return ['Upgrade replacement native socket was not live and authenticated']
        s,t=saved[0],actual[0]
        if not (s['url']==t['url']==row['url'] and s['createdAt']==t['createdAt'] and abs(s['createdAt']-row['request']['wallTime']*1000)<=250 and not s.get('closedAt') and (not t.get('closedAt') or t['closedAt']>=recovery['observedAt']) and not s.get('errors') and not t.get('errors') and s.get('receivedFrames',0)>0 and t.get('receivedFrames',0)>=s['receivedFrames']):return ['Upgrade replacement socket does not join the raw live socket']
        return []
    except (KeyError,TypeError,ValueError,AttributeError,OverflowError,IndexError):return ['Incomplete upgrade recovery evidence']

def j11_sole_source_sdk_bound(root,summary,consumed,reference):
    try:
        root=Path(root).resolve();registry=reference['runtimeRegistry'];file=(root/registry['path']).resolve();rel=file.relative_to(root).as_posix()
        if not rel.startswith('.test-results/rig-inputs/') or consumed.get(rel)!=registry['sha256'] or hashlib.sha256(file.read_bytes()).hexdigest()!=registry['sha256']:return False
        data=json.loads(file.read_bytes());minor='.'.join(str(summary['runtimeVersion']).split('.')[:2]);matches=[row for row in data['servers'] if row.get('minor')==minor and row.get('channel')=='stable' and row.get('required') is True]
        if len(matches)!=1 or registry['minor']!=minor:return False
        runtime=(root/matches[0]['runtime']).resolve()
        if not runtime.is_relative_to(root) or runtime!=Path(summary['runtime']).resolve() or runtime!=Path(registry['runtime']).resolve():return False
        source=reference['nativeSource'];sdk=(root/source['path']).resolve();sdk_rel=sdk.relative_to(root).as_posix()
        return sdk==(runtime/'jellyfin-web/node_modules.@jellyfin.sdk.bundle.js').resolve() and consumed.get(sdk_rel)==source['sha256']==hashlib.sha256(sdk.read_bytes()).hexdigest()
    except (KeyError,TypeError,ValueError,OSError,AttributeError):return False

def j20_task_period(task):
    completed=task['LastExecutionResult']
    start,end=(timestamp(completed[key]) for key in ('StartTimeUtc','EndTimeUtc'))
    if (task['State']!='Idle' or task['Key']!='VelvetfinEnglishLogos' or completed['Status']!='Completed'
            or not task['Id'] or completed['Id']!=task['Id'] or completed['Key']!=task['Key']
            or start is None or end is None or start>=end):
        return None
    return start,end

def j20_logo_preservation_errors(server,actual_calls):
    try:
        def require(condition,message):
            if not condition:raise ValueError(message)
        def request(row,method,route,status):
            started,finished=timestamp(row['startedAt']),timestamp(row['at'])
            require(row in server['taskRequests'] and row['identity']=='rig-admin' and row['method']==method
                    and row['route']==route and row['status']==status and started is not None and finished is not None and started<=finished,
                    'owned native request differs from the recorded action')
            return started,finished
        def retained_bytes(record):
            raw=base64.b64decode(record['base64'],validate=True)
            require(bool(raw) and hashlib.sha256(raw).hexdigest()==record['sha256'],'retained bytes differ from their digest')
            return raw

        proof=server['logoPreservation'];before,after=proof['before'],proof['after']
        before_at,after_at=timestamp(before['at']),timestamp(after['at'])
        require(before_at is not None and after_at is not None and before_at<=after_at,'native snapshot times are missing')
        uploads=proof['uploads'];ids=[row['id'] for row in uploads]
        require(len(ids)==len(set(ids))==2 and all(re.fullmatch('[a-f0-9]{32}',identifier) for identifier in ids),
                'two distinct native upload subjects are required')
        require(before['items']==after['items'] and [row['id'] for row in before['items']]==ids,
                'native artwork or historical backups changed')
        require(before['metadata']==after['metadata'] and set(before['metadata'])==set(ids),'native logo metadata changed')
        require(before['stateBytes']==after['stateBytes'] and json.loads(retained_bytes(before['stateBytes']))==before['state']==after['state']
                and set(before['state'])==set(ids),'exact legacy logo state changed')
        for upload,item,dimensions in zip(uploads,before['items'],((800,310),(499,101))):
            identifier=upload['id'];route=f'/Items/{identifier}/Images/Logo'
            _,finished=request(upload['request'],'POST',route,204)
            raw=retained_bytes(upload);image=item['image'];metadata=before['metadata'][identifier];legacy=before['state'][identifier]
            png_dimensions=(int.from_bytes(raw[16:20],'big'),int.from_bytes(raw[20:24],'big'))
            require(finished<=before_at and (upload['width'],upload['height'])==png_dimensions==dimensions
                    and raw[:8]==b'\x89PNG\r\n\x1a\n' and raw[12:16]==b'IHDR', 'exact native upload PNG dimensions are unproven')
            require(item['IsLocked'] is False and re.search(r'[/\\]metadata[/\\]library[/\\]',image['path'],re.I)
                    and image['sha256']==upload['sha256'] and image['bytes']==len(raw), 'native saved image differs from the uploaded bytes')
            require(len(metadata)==1 and metadata[0]['ImageType']=='Logo' and (metadata[0]['Width'],metadata[0]['Height'])==dimensions,
                    'native logo image readback differs')
            require(legacy['Result']=='text' and legacy['Stamp']==item['stamp'],'legacy text-title record lacks native item identity')
            backup_folder=f'/velvetfin/logo-backups/{identifier}/'
            require(bool(item['backups']) and all(backup_folder in row['path'].replace('\\','/') and row['bytes']>0
                    and re.fullmatch('[a-f0-9]{64}',row['sha256']) for row in item['backups']), 'historical backup bytes are unproven')

        offers=proof['offers'];offer_route=f'/Items/{ids[0]}/RemoteImages?Type=Logo&IncludeAllLanguages=true'
        offer_start,offer_end=request(offers['request'],'GET',offer_route,200)
        options={(row['Language'],row['Width'],row['Height']) for row in offers['images'] if row['ProviderName']=='Velvetfin Test Provider'}
        require(offer_end<=before_at and {('ja',800,310),('en',1200,400)}<=options,'matching foreign and English provider offers are missing')
        calls=before['calls']
        require(isinstance(calls,list) and calls==after['calls']==actual_calls[:len(calls)]
                and all((at:=timestamp(row['at'])) is not None and at>after_at for row in actual_calls[len(calls):]),
                'provider log includes activity during the retired task or differs from the native snapshots')
        require(any(row['action']=='offers' and row['title']==before['items'][0]['Name']
                    and (at:=timestamp(row['at'])) is not None and offer_start<=at<=offer_end+1 for row in calls),
                'native offer request is missing from the owned provider log')

        task=proof['task'];previous,completed=task['previous'],task['completed'];task_id=completed['Id']
        started,posted=request(task['start'],'POST',f'/ScheduledTasks/Running/{task_id}',204)
        read,finished=request(task['completion'],'GET',f'/ScheduledTasks/{task_id}',200)
        period=j20_task_period(completed)
        old=(previous.get('LastExecutionResult') or {}).get('EndTimeUtc')
        require(previous['Id']==task_id and previous['Key']==completed['Key'] and previous['State']=='Idle'
                and previous['Triggers']==completed['Triggers']==[] and period is not None
                and completed['LastExecutionResult']['EndTimeUtc']!=old and before_at<=started<=posted<=read<=finished<=after_at
                and started<=period[0]<=period[1]<=finished+1, 'fresh unscheduled native task completion is unproven')
        settings=proof['settings']
        settings_started,_=request(settings['request'],'GET','/Velvetfin/Settings',200)
        require(after_at<=settings_started and settings['textTitles']==[],'legacy text-title records still suppress artwork')
        return []
    except ValueError as error:
        return [str(error)]
    except (KeyError,TypeError,AttributeError,IndexError):
        return ['Incomplete native logo preservation evidence']

def j20_no_offer_cache_errors(server,actual_calls):
    try:
        verdicts=server['logoVerdicts']; cached=server['cachedCalls']
        before,after=verdicts['before'],verdicts['after']
        first=j20_task_period(verdicts['completed']); repeat=j20_task_period(cached['completed'])
        if not first or not repeat or first[1]>repeat[0] or verdicts['completed']['Id']!=cached['completed']['Id']:
            return ['Two distinct completed executions of the same logo task are required']
        initial,observed=before['calls'],after['calls']
        if (not isinstance(initial,list) or not isinstance(observed,list) or not isinstance(actual_calls,list)
                or initial!=actual_calls[:len(initial)] or observed!=actual_calls[:len(observed)]
                or len(initial)>=len(observed) or cached['calls']!=observed
                or cached['before']!=len(observed) or cached['after']!=len(observed)):
            return ['No-offer fixture snapshots or repeat requests differ from the native provider log']
        if any(timestamp(call['at']) is None or timestamp(call['at'])<=repeat[1] for call in actual_calls[len(observed):]):
            return ['Provider lookup continued during the cached task']
        item_id=cached['itemId']; state=after['state'][item_id]; checked=timestamp(state['Checked'])
        originals={row['id']:row for row in before['items']}; saved={row['id']:row for row in after['items']}
        original=originals[item_id]
        if (not re.fullmatch('[a-f0-9]{32}',item_id) or item_id in before['state'] or original['IsLocked'] is not False
                or saved[item_id]!=original or cached['item']!=original or cached['record']!=state
                or state['Result']!='no-offers' or state['Stamp']!=original['stamp'] or state['HadOffers'] is not False
                or checked is None or not first[0]<=checked<=first[1] or repeat[0]-checked>=7*24*60*60*1000):
            return ['No current no-offer record carried the same unaltered item through an early repeat']
        events=[call for call in observed[len(initial):] if (at:=timestamp(call['at'])) is not None and first[0]<=at<=first[1]]
        lookup=[call for call in events if call['title']==original['Name']]
        if len(lookup)!=1 or lookup[0]['action']!='offers' or lookup[0].get('emptyOffersItemId')!=item_id:
            return ['Missing the native empty result for the exact no-offer title']
        downloads={call['title'] for call in events if call['action']=='download:valid'}
        online=any(other_id!=item_id and row['Name'] in downloads and after['state'].get(other_id,{}).get('Result')=='replaced'
                   and row['image']['sha256']!=originals[other_id]['image']['sha256'] for other_id,row in saved.items() if other_id in originals)
        if not online:
            return ['No other title proved the artwork provider was online in the initial task']
        return []
    except (KeyError,TypeError,ValueError,AttributeError):
        return ['Incomplete native no-offer cache evidence']

def j20_failed_logo_save_errors(verdicts,actual_calls):
    """Verify the failed native save used and removed one exact backup."""
    try:
        before,after,task=(verdicts[key] for key in ('before','after','completed'))
        period=j20_task_period(task)
        if not period:
            return ['The native logo task did not complete']
        start,end=period
        first,last=before['calls'],after['calls']
        if (not isinstance(actual_calls,list) or not isinstance(first,list) or not isinstance(last,list)
                or first!=actual_calls[:len(first)] or last!=actual_calls[:len(last)] or len(last)<=len(first)):
            return ['Logo fixture snapshots differ from the native provider log']
        events=[call for call in last[len(first):] if call.get('action')=='download:corrupt']
        if len(events)!=1:
            return ['Missing one intended corrupt-image download']
        event=events[0]; at=timestamp(event['at'])
        witness=event['backupObservation']; item_id=witness['itemId']
        if not re.fullmatch(r'[a-f0-9]{32}',item_id) or at is None or not start<=at<=end:
            return ['Backup observation belongs to another item or task']
        originals=[item for item in before['items'] if item.get('id')==item_id and item.get('Name')==event['title']]
        saved=[item for item in after['items'] if item.get('id')==item_id]
        if len(originals)!=1 or saved!=originals or item_id in before['state']:
            return ['Failed save changed the original artwork or previous backups']
        original=originals[0]
        state=after['state'][item_id]; checked=timestamp(state['Checked'])
        if (state['Result']!='error' or state['Stamp']!=original['stamp']
                or checked is None or not start<=checked<=end):
            return ['Failed save did not persist a fresh error retry record']
        previous={row['path']:row for row in original['backups']}
        observed={row['path']:row for row in witness['files']}
        added=set(observed)-set(previous)
        if (len(previous)!=len(original['backups']) or len(observed)!=len(witness['files'])
                or len(added)!=1 or any(observed.get(path)!=row for path,row in previous.items())):
            return ['The failing write did not witness exactly one new backup']
        new=observed[next(iter(added))]
        backup_pattern=rf'/velvetfin/logo-backups/{item_id}/[0-9]{{8}}T[0-9]{{13}}-[a-f0-9]{{32}}(?:\.[A-Za-z0-9]+)?$'
        digest=original['image']['sha256']; size=original['image']['bytes']
        if (not re.search(backup_pattern,new['path'].replace('\\','/'))
                or not re.fullmatch(r'[a-f0-9]{64}',digest) or type(size)!=int or size<=0
                or new['sha256']!=digest or new['bytes']!=size):
            return ['The new backup did not preserve the original artwork bytes']
        return []
    except (KeyError,TypeError,ValueError,AttributeError):
        return ['Incomplete native failed-logo-save evidence']

def record_errors(observation,engine='chromium',run_dir=None,expected_dll=None,*,startup_context=None,auth_context=None):
    if not isinstance(observation,dict):return ['Actual journey observation missing']
    errors=setup_errors(observation.get('setup'),engine,observation.get('journey'),startup_context=startup_context,auth_context=auth_context)
    if observation.get('journey')=='J-01':
        from j01_evidence import errors as j01_errors
        errors.extend('J01: '+issue for issue in j01_errors(observation))
    if observation.get('journey')=='J-06' and 'VF-0349' in (observation.get('behaviorIds') or []):
        actor=((observation.get('setup') or {}).get('identity') or {}).get('userId')
        errors.extend('J06: '+issue for issue in j06_compatibility_errors(observation.get('featuredCompatibility'),actor))
    if observation.get('journey')=='J-09':
        claims=observation.get('behaviorIds') or []
        actor=((observation.get('setup') or {}).get('identity') or {}).get('userId')
        if 'VF-0334' in claims:
            errors.extend('J09: '+issue for issue in j09_service_back_errors(observation.get('serviceBrowseBack'),actor))
        if 'VF-0380' in claims:
            requests=(observation.get('rawDiagnostics') or {}).get('requests')
            errors.extend('J09: '+issue for issue in j09_decade_errors(observation.get('decadeBoundaries'),requests,actor))
    if observation.get('journey')=='J-16':
        if 'VF-0385' in (observation.get('behaviorIds') or []):
            actor=((observation.get('setup') or {}).get('identity') or {}).get('userId')
            errors.extend('J16: '+issue for issue in j16_native_optout_errors(observation.get('nativeLibraryOptOut'),actor))
        if (engine=='chromium' and (observation.get('environment') or {}).get('layout')=='desktop'
                and not j16_closed_pointer_passes(observation.get('homePreview'))):
            errors.append('J16: closed-preview Chromium trace did not prove six trusted moves with zero layouts')
    if observation.get('journey')=='J-17' and 'VF-0323' in (observation.get('behaviorIds') or []):
        actor=((observation.get('setup') or {}).get('identity') or {}).get('userId')
        errors.extend('J17: '+issue for issue in j17_keyboard_scope_errors(observation.get('keyboardModalScope'),actor))
    logo_claims={'VF-0012','VF-0317','VF-0319'}.intersection(observation.get('behaviorIds') or [])
    if observation.get('journey')=='J-20' and logo_claims:
        try:
            root,run,_,consumed=auth_context
            provider=confined(run,'provider-calls.jsonl')
            data=provider.read_bytes()
            if consumed.get(provider.relative_to(root).as_posix())!=hashlib.sha256(data).hexdigest():
                raise ValueError('provider log differs')
            calls=[json.loads(line) for line in data.decode('utf-8').splitlines() if line.strip()]
            server=observation.get('server') or {}
            if 'VF-0012' in logo_claims:
                errors.extend('J20: '+issue for issue in j20_logo_preservation_errors(server,calls))
            if 'VF-0317' in logo_claims:
                errors.extend('J20: '+issue for issue in j20_no_offer_cache_errors(server,calls))
            if 'VF-0319' in logo_claims:
                errors.extend('J20: '+issue for issue in j20_failed_logo_save_errors(server.get('logoVerdicts'),calls))
        except (OSError,ValueError,KeyError,TypeError,AttributeError):
            errors.append('J20: the owned provider log is missing, malformed or unbound')
    if observation.get('journey')=='J-11':
        from j11_evidence import errors as j11_errors
        if set(observation.get('behaviorIds') or []) & {'VF-0328','VF-0335','VF-0336','VF-0337','VF-0338'}:
            try:
                root,_,summary,consumed=auth_context;reference=observation['server']['hiddenLibraryProgress']['soleSourceNativeSdk']
                if not j11_sole_source_sdk_bound(root,summary,consumed,reference):raise ValueError('unbound SDK')
            except (TypeError,ValueError,KeyError):errors.append('J11 sole-source Native SDK or registry missing or unbound')
        environment=observation.get('environment') or {}
        restricted=observation.get('restrictedEvidence') or {};restricted_context=None
        if auth_context:
            root,owned_run,summary,consumed=auth_context
            restricted_context=context_for_run(root,owned_run,summary,consumed,engine,restricted.get('setup'))
        secondary={'journey':'J11-restricted','setup':restricted.get('setup'),'rawDiagnostics':restricted.get('rawDiagnostics'),'authQualification':restricted.get('authQualification')}
        errors.extend('J11 restricted: '+issue for issue in record_errors(secondary,engine,run_dir,expected_dll,startup_context=restricted_context,auth_context=auth_context))
        expected_restricted=None
        try:
            root,owned_run,summary,consumed=auth_context;people_file=Path(owned_run)/'people.json';relative=people_file.relative_to(Path(root)).as_posix();raw=people_file.read_bytes()
            if consumed.get(relative)!=hashlib.sha256(raw).hexdigest():raise ValueError('unbound people')
            expected_restricted=json.loads(raw)['users']['one-library']['Id']
        except (TypeError,ValueError,KeyError,OSError):errors.append('J11 owned restricted actor fixture missing or unbound')
        errors.extend(j11_errors(observation,{'engine':engine,'layout':environment.get('layout')},expected_restricted))
    if observation.get('journey')=='J-28':
        public=observation.get('publicRouteEvidence') or {};routes=public.get('routes') or []
        if len(routes)!=2 or [row.get('route') for row in routes if isinstance(row,dict)]!=['#/search','#/mypreferencesmenu'] or any(row.get('roots')!=0 or row.get('detail')!=0 or row.get('route') not in row.get('url','') for row in routes if isinstance(row,dict)):
            errors.append('J28 normal-user public route observations missing')
        public_setup=public.get('setup') or {};public_raw=public.get('rawDiagnostics') or {}
        if public.get('unexpected')!=[] or setup_errors(public_setup,engine,None,startup_context=startup_context) or not public_raw:
            errors.append('J28 normal-user session diagnostics missing or unclean')
        if any(not isinstance(public_raw.get(field),list) or any(not isinstance(row,dict) for row in public_raw[field]) for field in ['console','exceptions','badResponses','unhandledRejections','captureErrors','handshakes','sockets']):errors.append('J28 normal-user raw diagnostic arrays are missing or malformed')
        if any(public_raw.get(field) for field in ['exceptions','badResponses','unhandledRejections','captureErrors']) or any(row.get('type')=='error' or row.get('type')=='warning' and not known_warning(row) for row in rows(public_raw.get('console')) if isinstance(row,dict)) or any(row.get('errors') for row in rows(public_raw.get('sockets')) if isinstance(row,dict)) or any(type(row.get('status')) is not int or row['status']>=400 for row in rows(public_raw.get('handshakes')) if isinstance(row,dict)):
            errors.append('J28 normal-user raw diagnostics are not clean')
        first=(public_setup.get('identity') or {}).get('userId');second=((observation.get('setup') or {}).get('identity') or {}).get('userId')
        if not first or not second or first==second:errors.append('J28 public and admin actors are not distinct')
        try:
            people=json.loads((Path(run_dir)/'people.json').read_text(encoding='utf-8'))['users'];normalize=lambda value:str(value or '').replace('-','').lower()
            if normalize(first)!=normalize(people['adult-new']['Id']) or normalize(second)!=normalize(people['admin']['Id']):errors.append('J28 public and admin actors differ from the owned fixture')
        except (OSError,TypeError,KeyError,ValueError):errors.append('J28 owned actor fixture missing')
    raw=observation.get('rawDiagnostics')
    if not isinstance(raw,dict):return errors+['Full unsliced journey diagnostics missing']
    if observation.get('journey')=='J-23' and engine=='chromium' and auth_context and auth_context[2].get('runtimeVersion')=='12.2':
        try:
            import native_auth_evidence as native
            root,owned_run,summary,consumed=auth_context;module=Path(native.__file__).resolve();relative=module.relative_to(Path(root).resolve()).as_posix()
            if consumed.get(relative)!=hashlib.sha256(module.read_bytes()).hexdigest():raise ValueError('unbound native auth verifier')
            audit=native.audit(raw,(observation.get('setup') or {}).get('bootstrap') or {},root,owned_run,summary,consumed);close=(audit.get('capture') or {}).get('close')
            if not isinstance(close,dict) or close.get('qualificationEnabled') is not False or close.get('issues'):raise ValueError('close evidence missing or invalid')
        except (KeyError,TypeError,ValueError,OSError,AttributeError):errors.append('J23 close-call capture missing or independently invalid')
    if observation.get('journey')=='J-12':
        try:
            if not auth_context:raise ValueError('missing consumed run context')
            root,owned_run,summary,consumed=auth_context;people_file=(Path(owned_run)/'people.json').resolve();relative=people_file.relative_to(Path(root).resolve()).as_posix();people_bytes=people_file.read_bytes()
            if consumed.get(relative)!=hashlib.sha256(people_bytes).hexdigest():raise ValueError('unbound fixture people')
            people=json.loads(people_bytes)['users'];phase=observation['accountPhaseProof'];bootstrap=observation['setup']['bootstrap'];requests=raw['requests'];start=phase['requestStartIndex'];end=phase['requestEndIndex'];norm=lambda value:str(value or '').replace('-','').lower()
            if not (type(start) is int and type(end) is int and 0<=start<=end==len(requests) and phase['requests']==requests[start:end] and phase['actions']==raw['authenticationActions'] and norm(phase['initialUserId'])==norm(people['adult-new']['Id'])==norm(bootstrap['userId']) and norm(phase['childUserId'])==norm(people['child-pg']['Id']) and norm(phase['serverId'])==norm(bootstrap['serverId']) and phase['initialTokenSha256']==bootstrap['tokenSha256'] and phase['startAt']==timestamp(observation['startedAt']) and (start==0 or requests[start-1].get('at',float('inf'))<phase['startAt'])):raise ValueError('phase source, actor or request ledger differs')
            errors.extend('J12 account phase: '+issue for issue in j12_account_phase_errors(phase))
            if (observation.get('environment') or {}).get('layout')!='tv':
                proof=observation.get('childVisibilityProof') or {};errors.extend(j12_visibility_errors(proof,people['child-pg']['Id']))
                errors.extend(j12_native_oracle_identity_errors(proof,people['child-pg']['Id'],phase['serverId'],phase['actions'][1]['tokenSha256'],raw,root,owned_run,consumed))
                errors.extend(j12_policy_fixture_errors(observation.get('childPolicyFixture') or {},people['child-pg']['Id'],people['admin']['Id'],phase,(proof.get('oracle') or {}).get('policy')))
                try:
                    oracle=proof['oracle'];reads=oracle['reads'];child_token=phase['actions'][1]['tokenSha256'];admin_id=norm(people['admin']['Id'])
                    fixture=observation['childPolicyFixture'];native_sources=fixture['nativeSources'];registry_ref=fixture['runtimeRegistry'];registry_path=(Path(root)/registry_ref['path']).resolve();relative=registry_path.relative_to(Path(root).resolve()).as_posix();registry_bytes=registry_path.read_bytes()
                    if not relative.startswith('.test-results/rig-inputs/') or consumed.get(relative)!=registry_ref['sha256'] or hashlib.sha256(registry_bytes).hexdigest()!=registry_ref['sha256']:raise ValueError('frozen runtime registry unbound')
                    registry=json.loads(registry_bytes);minor='.'.join(str(summary['runtimeVersion']).split('.')[:2]);candidates=[row for row in registry['servers'] if row.get('minor')==minor and row.get('channel')=='stable' and row.get('required') is True]
                    if len(candidates)!=1 or registry_ref['minor']!=minor:raise ValueError('runtime registry selection differs')
                    runtime=(Path(root)/candidates[0]['runtime']).resolve()
                    if not runtime.is_relative_to(Path(root).resolve()) or runtime!=Path(summary['runtime']).resolve() or runtime!=Path(registry_ref['runtime']).resolve():raise ValueError('Native runtime differs from run summary or registry')
                    native_dir=runtime/'jellyfin-web';names={Path(x['path']).name:x for x in native_sources};sdk=names['node_modules.@jellyfin.sdk.bundle.js'];ui=[x for name,x in names.items() if re.fullmatch(r'users-edit\..*\.chunk\.js',name)]
                    if len(native_sources)!=2 or len(ui)!=1:raise ValueError('Native unrated option sources missing')
                    for entry in [sdk,ui[0]]:
                        if not j12_native_source_is_bound(root,native_dir,entry,consumed):raise ValueError('Native option source uncollected or changed')
                    sdk_text=(Path(root)/sdk['path']).read_text(encoding='utf-8');ui_text=(Path(root)/ui[0]['path']).read_text(encoding='utf-8')
                    if j12_native_unrated_options(sdk_text,ui_text)!=fixture['nativeOptions']:raise ValueError('Native parental enum source differs')
                    if fixture['tokenSha256']!=next(read['tokenSha256'] for read in reads if read['route']=='/Localization/ParentalRatings'):raise ValueError('admin policy token differs')
                    if any(read['tokenSha256']!=child_token for read in reads if norm(read['actor'])==norm(people['child-pg']['Id'])) or any(norm(read['actor'])!=admin_id for read in reads if read['route'] in ['/System/Configuration','/Localization/ParentalRatings']) or any(not (phase['actions'][1]['completedAt']<=read['start']<=read['completedAt']<=phase['actions'][2]['start']) for read in reads+proof['nativePreferenceReads']):raise ValueError('source actor, token or phase mismatch')
                    required={'hidden-library-journey.js','j01-observer.js','journeys-extra.js','lazy-settlement.js','native-probe-auth.js'};source_map={entry['path']:entry['sha256'] for entry in oracle['sources']}
                    if len(source_map)!=len(required) or {Path(path).name for path in source_map}!=required or any(not path.startswith('.test-results/rig-inputs/') or consumed.get(path)!=digest or hashlib.sha256((Path(root)/path).read_bytes()).hexdigest()!=digest for path,digest in source_map.items()):raise ValueError('source closure unbound')
                except (KeyError,TypeError,ValueError,OSError,StopIteration):errors.append('J12 child visibility source or actor unbound')
        except (KeyError,TypeError,ValueError,OSError,AttributeError,OverflowError):errors.append('J12 owned actor phase evidence missing or unbound')
    if observation.get('journey')=='J-19':
        try:
            if not auth_context:raise ValueError('missing consumed run context')
            root,owned_run,summary,consumed=auth_context;people_file=(Path(owned_run)/'people.json').resolve();relative=people_file.relative_to(Path(root).resolve()).as_posix();people_bytes=people_file.read_bytes()
            if consumed.get(relative)!=hashlib.sha256(people_bytes).hexdigest():raise ValueError('unbound fixture people')
            people=json.loads(people_bytes)['users'];phase=observation['accountPhaseProof'];bootstrap=observation['setup']['bootstrap'];requests=raw['requests'];start=phase['requestStartIndex'];end=phase['requestEndIndex'];norm=lambda value:str(value or '').replace('-','').lower()
            if not (type(start) is int and type(end) is int and 0<=start<=end==len(requests) and phase['requests']==requests[start:end] and phase['actions']==raw['authenticationActions'] and norm(phase['initialUserId'])==norm(people['adult-new']['Id'])==norm(bootstrap['userId']) and norm(phase['adminUserId'])==norm(people['admin']['Id']) and norm(phase['serverId'])==norm(bootstrap['serverId']) and phase['initialTokenSha256']==bootstrap['tokenSha256'] and phase['startAt']==timestamp(observation['startedAt']) and (start==0 or requests[start-1].get('at',float('inf'))<phase['startAt'])):raise ValueError('phase source, actor or request ledger differs')
            errors.extend('J19 account phase: '+issue for issue in j19_account_phase_errors(phase))
        except (KeyError,TypeError,ValueError,OSError,AttributeError,OverflowError):errors.append('J19 owned actor phase evidence missing or unbound')
    for field in ['console','exceptions','badResponses','unhandledRejections','sockets','handshakes','captureErrors']:
        if not isinstance(raw.get(field),list):errors.append('Full journey raw array missing: '+field)
    if raw.get('captureErrors'):errors.append('Host diagnostic capture was incomplete')
    startup=qualified_snapshot(raw,startup_context if engine=='webkit' else None);eligible_console=set(startup['console_indices']);eligible_socket={tuple(pair) for pair in startup['socket_error_indices']}
    auth=auth_indices(raw,(observation.get('setup') or {}).get('bootstrap') or {},observation.get('authQualification'),auth_context,(observation.get('setup') or {}).get('producerInputs'));eligible_console.update(auth['console']);eligible_socket.update(auth['socket'])
    if startup['problems']:errors.append('Raw native startup proof invalid: '+'; '.join(startup['problems']))
    if observation.get('journey') in ('J-18','J-27') and engine=='chromium' and run_dir is not None and expected_dll:
        try:
            validator=native_hls_validator();from_receipt=validator.from_receipt
            summary=json.loads((Path(run_dir)/'run-summary.json').read_text(encoding='utf-8'))
            identity=summary.get('identity') or {};annotation=observation.get('knownNativeHls') or {};diagnostic=observation.get('nativeHlsQualificationDiagnostic') or {}
            independent=from_receipt({'observations':observation},str(summary.get('runtimeVersion','')))
            index=annotation.get('consoleIndex');scope=observation.get('dom') or [];actor=((observation.get('setup') or {}).get('identity') or {}).get('userId')
            player_scope=any(isinstance(row,dict) and isinstance(row.get('players'),list) and row['players'] and all(isinstance(player,dict) and player.get('foreign')==0 for player in row['players']) and row.get('visibleOverlays')==[] for row in scope)
            proof=independent.get('proof') or {};source=diagnostic.get('sourceReferences') or {};console=raw.get('console') or []
            if (summary.get('runtimeVersion')=='12.2' and identity.get('sourceSha256')==proof.get('productionSourceSha256') and summary.get('pluginDllSha256')==expected_dll==proof.get('productionDllSha256') and summary.get('pluginZipSha256')==proof.get('productionZipSha256') and summary.get('releaseEligible') is True and independent['validation']['eligible'] is True and diagnostic.get('eligible') is True and diagnostic.get('proof')==proof and annotation.get('kind')=='known-native-nonfatal-hls' and type(index) is int and index==source.get('consoleIndex') and 0<=index<len(console) and console[index].get('url')==proof.get('hls',{}).get('consoleUrl') and console[index].get('at')==proof.get('hls',{}).get('consoleAt') and actor==proof.get('actor',{}).get('userId') and player_scope):
                eligible_console.add(index)
                stall=independent.get('startupStall')
                if observation['journey']=='J-18' and stall and stall['consoleIndex']!=index:
                    def matches(witness):
                        return (witness==stall and all(type(witness[key]) is int for key in ('consoleIndex','mediaId','instanceId'))
                                and all(type(witness[key]) in (int,float) for key in ('stallAt','resolvedAt')))
                    if matches(diagnostic.get('startupStall')) and matches(annotation.get('startupStall')):
                        eligible_console.add(stall['consoleIndex'])
        except (OSError,ValueError,TypeError,KeyError,AttributeError,IndexError):pass
    from availability_evidence import errors as availability_errors,matches as availability_matches,transport_errors
    if observation.get('journey')=='J-25':
        control=(((observation.get('server') or {}).get('restartAvailability') or {}).get('controlProof'))
        if not isinstance(control,dict) or (control.get('controlRequest') or {}).get('action')!='upgrade' or run_dir is None or not expected_dll:errors.append('J25 actual upgrade control proof missing')
        else:
            from availability_evidence import restart_errors
            errors.extend('J25 upgrade: '+issue for issue in restart_errors(control,run_dir,expected_dll))
            errors.extend('J25 upgrade: '+issue for issue in upgrade_recovery_errors(control,observation.get('setup',{}).get('bootstrap',{}),raw))
            try:
                from native_auth_evidence import artifact,uid
                if not auth_context:raise ValueError('missing consumed source context')
                root,owned_run,summary,consumed=auth_context;actor=observation['setup']['bootstrap']['userId'];browser=control['upgradeRecovery']['preStopBrowserCurrentUser']
                if not browser or any(uid((artifact(row,owned_run,root,consumed) or {}).get('Id'))!=uid(actor) for row in browser):raise ValueError('current-user bytes differ')
            except (KeyError,TypeError,ValueError,OSError,AttributeError):errors.append('J25 pre-stop authenticated browser response bytes are unbound')
    proofs=raw.get('availabilityFaults',[])
    if not isinstance(proofs,list):errors.append('Availability proof ledger must be an array');proofs=[]
    if proofs and (run_dir is None or not expected_dll):errors.append('Availability proof lacks actual installed run context');proofs=[]
    valid=[]
    for proof in proofs:
        issues=availability_errors(proof,run_dir,expected_dll)
        if (proof.get('controlRequest') or {}).get('action')=='upgrade' and observation.get('journey')!='J-25':issues.append('Upgrade proof belongs only to J25')
        if not issues:issues+=upgrade_recovery_errors(proof,observation.get('setup',{}).get('bootstrap',{}),raw)
        if not issues:issues+=transport_errors(proof,raw)
        if issues:errors.extend('Owned restart: '+issue for issue in issues)
        else:valid.append(proof)
    from websocket_evidence import errors as socket_errors,matches as socket_matches
    socket_proofs=raw.get('availabilitySocketFaults',[]);valid_sockets=[]
    if not isinstance(socket_proofs,list):errors.append('Native socket proof ledger must be an array');socket_proofs=[]
    if socket_proofs and (run_dir is None or not expected_dll):errors.append('Native socket proof lacks actual installed run context');socket_proofs=[]
    for proof in socket_proofs:
        issues=socket_errors(proof,run_dir,expected_dll,observation.get('setup',{}).get('bootstrap',{}),raw)
        if (proof.get('controlRequest') or {}).get('action')=='upgrade' and observation.get('journey')!='J-25':issues.append('Upgrade proof belongs only to J25')
        if not issues and (proof.get('controlRequest') or {}).get('action')=='upgrade':
            from websocket_evidence import epoch
            failed=next((row for row in proof.get('handshakes',[]) if row.get('requestId')==proof.get('failedHandshakeId')),None)
            if failed is None or epoch(failed)>proof['controlResponse']['completedAt']:issues.append('Upgrade socket failed after owned control completion')
        if not issues:issues+=upgrade_recovery_errors(proof,observation.get('setup',{}).get('bootstrap',{}),raw)
        if issues:errors.extend('Owned native socket restart: '+issue for issue in issues)
        else:valid_sockets.append(proof)
    permitted=lambda entry:any(availability_matches(proof,entry,run_dir,expected_dll) for proof in valid) or any(socket_matches(proof,entry) for proof in valid_sockets)
    if any(not isinstance(row,dict) or any((index,error_index) not in eligible_socket and not permitted(row) for error_index,_ in enumerate(row.get('errors',[]))) for index,row in enumerate(rows(raw.get('sockets')))):errors.append('Unwaived raw native socket error')
    if any(not isinstance(row,dict) or type(row.get('status')) is not int or row['status']>=400 and not permitted(row) for row in rows(raw.get('handshakes'))):errors.append('Unwaived raw native handshake error')
    if raw.get('exceptions') or raw.get('unhandledRejections') or any(not isinstance(row,dict) or index not in auth['http'] and not permitted(row) for index,row in enumerate(rows(raw.get('badResponses')))):errors.append('Unwaived raw journey exception, HTTP error or rejection')
    if any(not isinstance(row,dict) or row.get('type')=='error' and index not in eligible_console and not permitted(row) or row.get('type')=='warning' and not known_warning(row) for index,row in enumerate(rows(raw.get('console')))):errors.append('Unwaived raw journey console diagnostic')
    return errors

def proof_errors(root,test,proof,cache=None):
    """Read the actual hashed producer record; inline positive flags cannot replace it."""
    cache={} if cache is None else cache
    try:
        relative=test['artifact'];path=confined(root,relative);digest=test['artifactSha256'];name=test.get('recordName',test['name'])
        if proof.get('consumed_inputs',{}).get(relative)!=digest:return ['Raw journey program is not bound to consumed inputs']
        reference=test['summaryArtifact'];summary_path=confined(root,reference['path']);summary_digest=reference['sha256'];summary_key=('summary',str(summary_path),summary_digest)
        if path.parent.name!='journeys' or path.parent.parent!=summary_path.parent or summary_path.name!='run-summary.json':return ['Journey program and installed runtime summary belong to different runs']
        if proof.get('consumed_inputs',{}).get(reference['path'])!=summary_digest:return ['Installed journey runtime summary is not bound to consumed inputs']
        if summary_key not in cache:
            contents=summary_path.read_bytes()
            if hashlib.sha256(contents).hexdigest()!=summary_digest:return ['Installed journey runtime summary bytes changed']
            cache[summary_key]=json.loads(contents)
        summary=cache[summary_key];expected=proof.get('identity') or {};identity=summary.get('identity') or {}
        from server_log_evidence import bound_errors as server_log_errors
        log_issues=server_log_errors(summary,summary_path.parent,root,proof.get('consumed_inputs',{}))
        if log_issues:return log_issues
        if summary.get('releaseEligible') is not True or not expected or any(identity.get(key)!=expected.get(key) or not expected.get(key) for key in ['version','sourceSha256','dllSha256','zipSha256']) or summary.get('pluginDllSha256')!=expected['dllSha256'] or summary.get('pluginZipSha256')!=expected['zipSha256']:return ['Journey was not run against the exact sealed source/DLL/ZIP']
        if '.'.join(str(summary.get('runtimeVersion','')).split('.')[:2])!='.'.join(str(test.get('environment',{}).get('server','')).split('.')[:2]):return ['Journey server label differs from actual installed runtime']
        key=(str(path),digest)
        if key not in cache:
            raw=path.read_bytes()
            if hashlib.sha256(raw).hexdigest()!=digest:return ['Raw journey program bytes changed']
            data=json.loads(raw);actual={row['name']:row for row in data['records']}
            if len(actual)!=len(data['records']):return ['Duplicate raw journey record names']
            cache[key]=actual
        record=cache[key].get(name)
        if not record or record.get('status')!='pass':return ['Passing raw journey record missing']
        observed=record.get('observations') or {}
        if observed.get('journey')!=test.get('journey') or set(observed.get('assertions',[]))!=set(test.get('assertions',[])):return ['Inline journey differs from actual producer record']
        logo_claims={'VF-0012','VF-0317','VF-0319'}.intersection(test.get('behaviours') or [])
        if logo_claims and not logo_claims.issubset(observed.get('behaviorIds') or []):return ['Logo task claim missing from actual J20 record']
        if observed.get('journey')=='J-11':
            import j11_evidence
            validator=Path(j11_evidence.__file__).resolve();relative=validator.relative_to(Path(root).resolve()).as_posix()
            if proof.get('consumed_inputs',{}).get(relative)!=hashlib.sha256(validator.read_bytes()).hexdigest():return ['J11 independent validator is not bound to consumed inputs']
        if observed.get('knownNativeHls'):
            closure=(observed.get('nativeHlsEvidence') or {}).get('inputClosure') or [];required={'native-hls-observer.js','native-hls-cdp.js','cdp.js','native-hls-proof.js','native-hls-assemble.js','native-hls-qualification.js','playback.js','run.js','program.js','session-diagnostics.js'};found={}
            for item in closure:
                candidate=Path(item['path']).resolve();name=candidate.name
                if name not in required:continue
                relative=candidate.relative_to(Path(root).resolve()).as_posix()
                if not relative.startswith('.test-results/rig-inputs/') or proof.get('consumed_inputs',{}).get(relative)!=item.get('sha256') or hashlib.sha256(candidate.read_bytes()).hexdigest()!=item.get('sha256'):return ['Native HLS producer input is not bound to frozen bytes']
                found[name]=candidate
            if set(found)!=required:return ['Native HLS frozen producer input closure incomplete']
            native_hls_proof=native_hls_validator()
            py_path=found['native-hls-proof.js'].parents[4]/'tools/rig/native_hls_proof.py';py_relative=py_path.relative_to(Path(root).resolve()).as_posix();py_digest=hashlib.sha256(py_path.read_bytes()).hexdigest()
            if proof.get('consumed_inputs',{}).get(py_relative)!=py_digest or hashlib.sha256(Path(native_hls_proof.__file__).read_bytes()).hexdigest()!=py_digest:return ['Independent native HLS validator does not match frozen bytes']
        raw_diagnostics=observed.get('rawDiagnostics') or {}
        availability_proofs=rows(raw_diagnostics.get('availabilityFaults'))+rows(raw_diagnostics.get('availabilitySocketFaults'))
        control=(((observed.get('server') or {}).get('restartAvailability') or {}).get('controlProof'))
        if isinstance(control,dict):availability_proofs.append(control)
        for availability in availability_proofs:
            relative_paths=[artifact.get('relativePath') for artifact in (availability.get('controlArtifacts') or {}).values()]
            if (availability.get('controlRequest') or {}).get('action')=='upgrade':
                relative_paths.append((availability.get('controlResponse') or {}).get('upgradeDll',{}).get('baselineArchive'))
                relative_paths.extend(artifact.get('relativePath') for artifact in ((availability.get('baselineControl') or {}).get('artifacts') or {}).values())
            for relative_path in relative_paths:
                actual=confined(summary_path.parent,relative_path);relative=actual.relative_to(Path(root)).as_posix()
                if proof.get('consumed_inputs',{}).get(relative)!=hashlib.sha256(actual.read_bytes()).hexdigest():return ['Availability control artifact is outside the consumed input closure']
        if observed.get('journey')=='J-25' and isinstance(control,dict):
            from availability_evidence import catalog_upgrade_errors
            native_log=summary_path.parent/'stdout.log'
            relative=native_log.relative_to(Path(root).resolve()).as_posix()
            log_bytes=native_log.read_bytes()
            if proof.get('consumed_inputs',{}).get(relative)!=hashlib.sha256(log_bytes).hexdigest():
                return ['J25 native catalog log is outside the consumed input closure']
            catalog_issues=catalog_upgrade_errors(control['controlResponse'],root,summary,expected,cache=cache,native_log=log_bytes)
            if catalog_issues:return ['J25 catalog upgrade: '+issue for issue in catalog_issues]
        if observed.get('journey')=='J-28':
            people=summary_path.parent/'people.json';relative=people.relative_to(root).as_posix()
            if proof.get('consumed_inputs',{}).get(relative)!=hashlib.sha256(people.read_bytes()).hexdigest():return ['J28 owned actor fixture is not bound to consumed bytes']
        environment=observed.get('environment',{});declared=test.get('environment',{})
        if any(environment.get(key)!=declared.get(key) for key in ['engine','layout']) or environment.get('repetition')!=test.get('repetition'):return ['Journey environment differs from producer record']
        startup_context=context_for_run(root,summary_path.parent,summary,proof.get('consumed_inputs',{}),declared.get('engine','chromium'),observed.get('setup'))
        return record_errors(observed,declared.get('engine','chromium'),summary_path.parent,expected['dllSha256'],startup_context=startup_context,auth_context=(root,summary_path.parent,summary,proof.get('consumed_inputs',{})))
    except (KeyError,ValueError,OSError,TypeError,AttributeError,OverflowError):return ['Invalid or missing hash-bound raw journey program']

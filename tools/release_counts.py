"""Derive completion counts from named executions and hash-bound raw traces.

This module is intentionally independent of the frozen long-lane supervisor.
An environment list or claimed count never substitutes for actual run records.
"""
from __future__ import annotations
from collections import Counter
from itertools import product
import json
import math
from pathlib import Path
import re
from urllib.parse import parse_qsl, unquote, urlsplit
import xml.etree.ElementTree as ET
from release_evidence import ROOT, confined, sha256
from journey_evidence import proof_errors as journey_proof_errors

ENGINES=('chromium','firefox','webkit')
LAYOUTS=('desktop','mobile','tv','desktop-legacy','mobile-legacy')
JOURNEYS=tuple(f'J-{index:02}' for index in range(1,29))
QUICK=('J-01','J-02','J-10','J-11','J-13')
ASSERTIONS={'visible','requests','state','console'}
# The unsupported Marquee rename and automatic artwork replacement have retired.
# Artwork preservation, current updates and filtered settings remain required.
RETIRED_PART_A=frozenset({'1.1','1.2','1.3','1.5','1.6','1.7'})
PART_A={f'{phase}.{number}' for phase,count in [(0,8),(1,12),(2,13),(3,8),(4,12),(5,6)] for number in range(1,count+1)}-RETIRED_PART_A
RETIRED_CONTROL_MANIFESTS={f'tools/controls/server/{identifier}.json':identifier
                           for identifier in RETIRED_PART_A|{'B5.downloaded-image'}}


def retired_control_manifest(root: Path, path: Path, record: object) -> bool:
    """Exclude only the exact preserved historical manifests."""
    try:
        relative=path.relative_to(root).as_posix()
    except ValueError:
        return False
    return isinstance(record,dict) and RETIRED_CONTROL_MANIFESTS.get(relative)==record.get('id') and relative in RETIRED_CONTROL_MANIFESTS


def required_servers() -> tuple[str,...]:
    path=ROOT/'tools/rig/runtime-registry.json'
    data=json.loads(path.read_text(encoding='utf-8'))
    servers=[]
    for entry in data.get('servers',[]):
        if entry.get('channel')!='stable':continue
        minor=entry.get('minor')
        if not isinstance(minor,str) or not re.fullmatch(r'12\.\d+',minor) or entry.get('required') is not True:
            raise ValueError('Every registered stable 12.x minor must be required')
        servers.append(minor)
    if len(set(servers))!=len(servers) or not {'12.0','12.1','12.2'}<=set(servers):raise ValueError('Required runtime registry is incomplete or duplicated')
    return tuple(sorted(servers,key=lambda value:tuple(map(int,value.split('.')))))


def required_binding_servers() -> tuple[str,...]:
    """The ABI matrix includes Jellyfin 12.4 independently of journey qualification."""
    return tuple(sorted({*required_servers(),'12.4'},key=lambda value:tuple(map(int,value.split('.')))))


def required_journey_runs(level: int, rig: dict) -> set[tuple]:
    if level==1:return {('12.2','chromium','desktop',journey,1) for journey in QUICK}
    servers=required_servers()
    layouts=json.loads((ROOT/'tools/rig/runtime-registry.json').read_text(encoding='utf-8')).get('layouts',[])
    if not isinstance(layouts,list) or len(set(layouts))!=len(layouts) or set(layouts)!=set(LAYOUTS):
        raise ValueError('All five actual offered native layouts must be registered explicitly')
    environments=set(product(servers,ENGINES,layouts))
    # A discovered legacy layout adds requirements; observed output can never
    # remove one of the required baseline server/engine/layout combinations.
    offered=rig.get('offered_layouts',{})
    for server,layouts in (offered if isinstance(offered,dict) else {}).items():
        minor='.'.join(str(server).split('.')[:2])
        if minor in servers and isinstance(layouts,list) and 'legacy' in [str(value).lower() for value in layouts]:
            raise ValueError('Legacy layout aliases cannot substitute for desktop-legacy and mobile-legacy')
    return {(*environment,journey,repetition) for environment in environments for journey in JOURNEYS for repetition in (1,2,3)}


def expected_control_ids(root: Path) -> set[str]:
    # These current-candidate lifecycle controls are mandatory even if their
    # manifest is accidentally removed from the tree.
    expected=set(PART_A)|{'M4.single-home-root','M4.settings-recovery','M4.account-ownership'}
    for path in (root/'tools/controls').rglob('*.json'):
        record=json.loads(path.read_text(encoding='utf-8'))
        if retired_control_manifest(root,path,record):continue
        if isinstance(record,dict) and {'id','file','before','after','suite'}<=record.keys():expected.add(record['id'])
    return expected


def records(proof: dict) -> list[dict]:
    tests=proof.get('tests',[])
    return tests if isinstance(tests,list) and all(isinstance(test,dict) for test in tests) else []


def trace(root: Path, reference: dict) -> tuple[dict,list[str]]:
    if not isinstance(reference,dict):return {},['hash-bound trace reference missing']
    try:
        path=confined(root,reference['path'])
        if not path.is_file() or sha256(path)!=reference['sha256']:return {},['raw trace is missing or changed: '+reference['path']]
        data=json.loads(path.read_text(encoding='utf-8'))
        if not isinstance(data,dict):return {},['raw trace must be an object']
        return data,[]
    except (KeyError,OSError,ValueError,TypeError):return {},['invalid raw trace reference']


def journey_counts(proof: dict, level: int, root: Path=ROOT) -> tuple[dict,list[str]]:
    required=required_journey_runs(level,proof);seen=set();errors=[];raw_cache={}
    for test in records(proof):
        if not test.get('journey'):continue
        environment=test.get('environment',{})
        if not isinstance(environment,dict):errors.append('Journey environment missing: '+str(test.get('name')));continue
        server='.'.join(str(environment.get('server','')).split('.')[:2])
        engine=str(environment.get('engine','')).lower();layout=str(environment.get('layout','')).lower()
        if engine=='chrome':engine='chromium'
        repetition=test.get('repetition')
        if not isinstance(repetition,int) or isinstance(repetition,bool):errors.append('Journey repetition missing: '+str(test.get('name')));continue
        key=(server,engine,layout,test['journey'],repetition)
        if key not in required:continue
        if test.get('passed') is not True:errors.append('A required journey failed: '+str(key));continue
        assertions=test.get('assertions',[])
        if not isinstance(assertions,list) or any(not isinstance(value,str) for value in assertions) or not ASSERTIONS<=set(assertions):errors.append('Journey lacks four assertion kinds: '+str(key));continue
        raw_errors=journey_proof_errors(root,test,proof,raw_cache)
        if raw_errors:errors.extend(str(key)+': '+issue for issue in raw_errors);continue
        if key in seen:errors.append('Duplicate journey repetition cannot inflate completion: '+str(key))
        seen.add(key)
    missing=required-seen
    environments={key[:3] for key in required}
    complete_environments=[environment for environment in sorted(environments) if all(key in seen for key in required if key[:3]==environment)]
    if missing:errors.append(f'{len(missing)}/{len(required)} required journey repetitions have no passing execution')
    per_group={key[:4] for key in required}
    repetitions=min((sum(key in seen for key in required if key[:4]==group) for group in per_group),default=0)
    return {'journey_repetitions':repetitions,'journey_runs_verified':len(seen),'journey_runs_required':len(required),
            'environments_verified':complete_environments,'environments_required':[list(value) for value in sorted(environments)],
            'missing_journey_runs':[{'server':s,'engine':e,'layout':l,'journey':j,'repetition':r} for s,e,l,j,r in sorted(missing)]},errors


RESOURCE_COUNTERS=('listeners','observers','timeouts','intervals')
NATIVE_TIMER_FIELDS={'id','delayMs','scriptUrl','line','column','sourceSha256'}
NATIVE_TIMER_SAMPLES={'firstNativeTimeouts','nativeTimeouts'}
NATIVE_IMAGE_OBSERVER_SAMPLES={'firstNativeImageObservers','nativeImageObservers'}
NATIVE_LOGIN_LISTENER_SAMPLES=('firstNativeLoginListeners','nativeLoginListeners')
NATIVE_DETAILS_LISTENER_SAMPLES=('firstNativeDetailsListeners','nativeDetailsListeners')


def _featured_rotation(row):
    if not isinstance(row,list) or len(row)!=4:
        return False
    stationary,paused,active,slides=row
    return (type(stationary) is bool and type(paused) is bool and isinstance(slides,list)
            and (type(active) is int and 0<=active<len(slides) if slides else active is None)
            and all(isinstance(slide,list) and len(slide)==2 and isinstance(slide[0],str) and slide[0]
                    and type(slide[1]) is bool for slide in slides))


def _native_login_view(rows):
    if not isinstance(rows, list) or not rows:
        return False
    fields = {'visible', 'initialized', 'forms', 'users', 'inputs', 'buttons', 'header', 'drawer', 'tabs'}
    def flags(values, length, nullable=False):
        return (isinstance(values, list) and len(values) == length
                and all(type(value) is bool or nullable and value is None for value in values))
    for row in rows:
        if (not isinstance(row, dict) or set(row) != fields
                or type(row['visible']) is not bool or type(row['initialized']) is not bool
                or not flags(row['forms'], 2, True) or not flags(row['inputs'], 3, True)):
            return False
        users = row['users']
        if (not isinstance(users, list) or any(not isinstance(uid, str) or not re.fullmatch(r'[a-f0-9]{32}', uid) for uid in users)
                or len(set(users)) != len(users)):
            return False
        if (not isinstance(row['buttons'], list) or len(row['buttons']) != 6
                or any(button is not None and not flags(button, 2) for button in row['buttons'])):
            return False
        if not isinstance(row['header'], list) or any(not flags(header, 3) for header in row['header']):
            return False
        if not isinstance(row['tabs'], list) or any(not isinstance(tab, list) or len(tab) != 3
                or not flags(tab[:2], 2) or type(tab[2]) is not bool and tab[2] is not None for tab in row['tabs']):
            return False
        if not isinstance(row['drawer'], list):
            return False
        for drawer in row['drawer']:
            if not isinstance(drawer, list) or len(drawer) != 3 or not flags(drawer[:2], 2) or not isinstance(drawer[2], list):
                return False
            for link in drawer[2]:
                if (not isinstance(link, list) or len(link) != 3 or not flags(link[1:], 2)
                        or link[0] is not None and (not isinstance(link[0], str) or not link[0])):
                    return False
    return True


def _stable_resource_sample(sample):
    document=sample['document'];view=sample['view'];user=sample['userId']
    if (sample['status']!='sampled' or sample['forcedGC'] is not True or not isinstance(document,list)
            or len(document)!=4 or not all(isinstance(key,str) and key for key in document[:3])
            or type(document[3]) not in (int,float) or not math.isfinite(document[3])
            or not isinstance(user,str) or not user or document[2:]!=[view['url'],view['timeOrigin']]
            or set(view)-{'nativeTooltips','nativeLogin'}!={'url','timeOrigin','viewport','visibility','surfaces','featuredRotation','rows','nativeBackdropFades'}):
        raise ValueError('resource sample lacks stable document, actor or view evidence')
    if 'nativeTooltips' in view and (type(view['nativeTooltips']) is not int or view['nativeTooltips']<1):
        raise ValueError('resource sample has invalid native tooltip evidence')
    if 'nativeLogin' in view and not _native_login_view(view['nativeLogin']):
        raise ValueError('resource sample has invalid native Login view evidence')
    if view['nativeBackdropFades']!=[]:
        raise ValueError('resource sample includes an active native backdrop transition')
    rotation=view['featuredRotation']
    if (not isinstance(rotation,list) or not all(_featured_rotation(row) for row in rotation)
            or sample.get('firstFeaturedRotation',[])!=rotation):
        raise ValueError('resource sample has invalid Featured rotation evidence')
    for counts in (sample['firstCounts'],sample['counts']):
        if (set(counts)!=set(RESOURCE_COUNTERS) or any(type(counts[name]) is not int or
                not 0<=counts[name]<=2**53-1 for name in RESOURCE_COUNTERS)):
            raise ValueError('resource sample has invalid native counters')
    if sample['firstCounts']!=sample['counts']:
        raise ValueError('resource sample changed during measurement')
    return document,user,view


def _timer_location(row, hash_field):
    location=(row['line'],row['column'],row['delayMs'])
    digest=row[hash_field]
    if (any(type(value) is not int or not 0<=value<=2**53-1 for value in location)
            or not isinstance(digest,str) or not re.fullmatch(r'[0-9a-f]{64}',digest)):
        raise ValueError('native timeout source location or SHA-256 is invalid')
    callers=row.get('callers',[])
    if 'callers' in row and (not isinstance(callers,list) or len(callers)!=3
            or any(not isinstance(frame,list) or len(frame)!=2
                   or any(type(value) is not int or not 0<=value<=2**53-1 for value in frame) for frame in callers)):
        raise ValueError('native timeout caller frames are invalid')
    return (*location,digest,tuple(tuple(frame) for frame in callers))


def _native_timer_sources(root):
    try:
        rows=json.loads((root/'tools/rig/runtime-registry.json').read_text(encoding='utf-8'))['seededTimerSources']
    except (OSError,ValueError,KeyError,TypeError) as error:
        raise ValueError('native timeout source registry is missing or invalid') from error
    if not isinstance(rows,list) or not rows:
        raise ValueError('native timeout source registry does not declare any pinned sources')
    pins=set()
    for row in rows:
        if (not isinstance(row,dict) or set(row)-{'callers'}!={'file','line','column','delayMs','sha256'}
                or not isinstance(row['file'],str) or not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._@-]*\.js',row['file'])):
            raise ValueError('native timeout registry contains an invalid source pin')
        pin=(row['file'],*_timer_location(row,'sha256'))
        if pin in pins:
            raise ValueError('native timeout registry contains duplicate source pins')
        pins.add(pin)
    return pins


def _active_native_timeouts(rows,sample,pins):
    if not isinstance(rows,list) or len(rows)>sample['counts']['timeouts']:
        raise ValueError('native timeout registrations exceed the measured count or have invalid shape')
    view=urlsplit(sample['view']['url'])
    base,web,_=view.path.rpartition('/web/')
    if not web or view.scheme not in ('http','https') or not view.hostname or view.username is not None:
        raise ValueError('native timeout sample has no Jellyfin web origin and Base URL')
    active={}
    for row in rows:
        if (not isinstance(row,dict) or set(row)-{'callers'}!=NATIVE_TIMER_FIELDS or type(row['id']) is not int
                or not 0<row['id']<=2**53-1 or not isinstance(row['scriptUrl'],str)):
            raise ValueError('native timeout registration has invalid fields')
        identifier=row['id'];script=urlsplit(row['scriptUrl']);basename=script.path.rsplit('/',1)[-1];file=unquote(basename)
        if (basename not in (file,file.replace('@','%40'))
                or row['scriptUrl']!=f'{view.scheme}://{view.netloc}{base}/web/{basename}'):
            raise ValueError('native timeout registration belongs to a different web origin or Base URL')
        if (file,*_timer_location(row,'sourceSha256')) not in pins or identifier in active:
            raise ValueError('native timeout registration is unpinned or repeats an active ID')
        active[identifier]=row
    return active


def _native_timeout_delta(before,after,root):
    if not NATIVE_TIMER_SAMPLES&(before.keys()|after.keys()):return 0
    pins=_native_timer_sources(root)
    registrations=[]
    for sample in (before,after):
        if not NATIVE_TIMER_SAMPLES<=sample.keys():
            raise ValueError('native timeout reconciliation requires both samples at both checkpoints')
        first=_active_native_timeouts(sample['firstNativeTimeouts'],sample,pins)
        active=_active_native_timeouts(sample['nativeTimeouts'],sample,pins)
        if first!=active or sample['firstNativeTimeouts']!=sample['nativeTimeouts']:
            raise ValueError('native timeout registrations changed during measurement')
        registrations.append(active)
    prior,current=registrations
    if any(prior[key]!=current[key] for key in prior.keys()&current.keys()):
        raise ValueError('an active native timeout ID changed its registration details')
    return len(current)-len(prior)


def _login_resource_web_prefix(sample):
    view=sample['view'];url=urlsplit(view['url']);base,web,_=url.path.rpartition('/web/')
    if (not web or url.scheme not in ('http','https') or not url.hostname or url.username is not None
            or url.fragment.partition('?')[0]!='/login'
            or not any(row['visible'] and row['initialized'] for row in view.get('nativeLogin',[]))):
        raise ValueError('native Login resources must belong to the measured Login document')
    return f'{url.scheme}://{url.netloc}{base}/web/'


def _native_image_observer_delta(before,after,raw,root):
    if not NATIVE_IMAGE_OBSERVER_SAMPLES&(before.keys()|after.keys()):return 0
    details=urlsplit(after['view']['url']).fragment.partition('?')[0]=='/details'
    web=_details_resource_web_prefix(after) if details else _login_resource_web_prefix(after)
    try:
        pin=json.loads((root/'tools/rig/runtime-registry.json').read_text(encoding='utf-8'))['seededImageObserverSource']
        if (set(pin)!={'file','line','column','sha256'} or not re.fullmatch(r'\d+\.[a-f0-9]+\.chunk\.js',pin['file'])
                or not re.fullmatch(r'[a-f0-9]{64}',pin['sha256'])
                or any(type(pin[key]) is not int or pin[key]<0 for key in ('line','column'))):
            raise ValueError('invalid native image observer source')
    except (OSError,ValueError,KeyError,TypeError) as error:
        raise ValueError('native image observer source registry is missing or invalid') from error
    source={'scriptUrl':web+pin['file'],
            'line':pin['line'],'column':pin['column'],'sourceSha256':pin['sha256']}
    def active(sample):
        if not NATIVE_IMAGE_OBSERVER_SAMPLES<=sample.keys():
            raise ValueError('native image observers require both reads at both checkpoints')
        first=sample['firstNativeImageObservers'];last=sample['nativeImageObservers']
        if not isinstance(first,list) or first!=last or len(first)>sample['counts']['observers']:
            raise ValueError('native image observer registrations changed during measurement')
        ids=[]
        for row in first:
            if (not isinstance(row,dict) or type(row.get('id')) is not int or not 0<row['id']<=2**53-1
                    or any(type(row.get(key)) is not type(value) or row[key]!=value for key,value in source.items())
                    or set(row)!={'id',*source}):
                raise ValueError('native image observer registration has an unpinned callsite')
            ids.append(row['id'])
        if ids!=sorted(set(ids)):
            raise ValueError('native image observer registrations repeat or reorder an active ID')
        return set(ids)
    prior,current=active(before),active(after)
    if prior==current:return 0
    if details:
        # The stock comparison retained the same three observers and added five.
        matched=(type(raw['seed']) is int and raw['seed']==187 and len(prior)==3 and len(current)==8
                 and prior<current and _details_history_matches(before,after,raw))
    else:
        steps=raw['steps'][after['baseline']:]
        matched=not prior and len(current)==5 and any(step.get('action') in ('back','forward') for step in steps)
    if not matched:
        raise ValueError('native image observer change differs from the recorded history transition')
    return len(current)-len(prior)


def _history_listener_site(row):
    fields={'scriptUrl','sourceSha256','scope','line','column'}
    if (not isinstance(row,dict) or set(row)-{'type','count','increase'}!=fields
            or any(not isinstance(row.get(key),str) for key in ('scriptUrl','sourceSha256','scope'))
            or row['scope'] not in ('document','window','detached')
            or any(type(row.get(key)) is not int or not 0<=row[key]<=2**53-1 for key in ('line','column'))
            or ('type' in row and (not isinstance(row['type'],str) or not re.fullmatch(r'[A-Za-z][\w-]*',row['type'])))):
        raise ValueError('invalid native listener callsite')
    return row['scope'],row['scriptUrl'],row['sourceSha256'],row['line'],row['column'],row.get('type')


def _details_resource_web_prefix(sample):
    view=sample['view'];url=urlsplit(view['url']);base,web,_=url.path.rpartition('/web/')
    route,_,query=url.fragment.partition('?')
    item=dict(parse_qsl(query)).get('id','')
    if (not web or url.scheme not in ('http','https') or not url.hostname or url.username is not None
            or route!='/details' or not re.fullmatch(r'[0-9a-fA-F]{32}',item)
            or len(view['surfaces'])!=6 or sum(row[0] is True for row in view['surfaces'][5])!=1):
        raise ValueError('native Details listeners must belong to the visible item page')
    return f'{url.scheme}://{url.netloc}{base}/web/'


def _details_history_matches(before,after,raw):
    steps=raw['steps'];phase=before['phase']
    if (type(phase) is not int or not 0<=phase<len(steps)-2 or steps[phase]['action']!='reload'
            or [step['action'] for step in steps[-2:]]!=['back','forward']
            or any(step['action'] not in ('hide','wait') for step in steps[phase+1:-2])):
        return False
    def observed_url(index):return raw['results'][index]['observation']['snapshot']['url']
    details=after['view']['url'];home=urlsplit(observed_url(-2))
    return (observed_url(phase)==details==observed_url(-1)
            and home.fragment.partition('?')[0]=='/home'
            and home._replace(fragment='')==urlsplit(details)._replace(fragment=''))


def _native_history_listener_delta(before,after,raw,root,*,details=False):
    first_key,last_key=NATIVE_DETAILS_LISTENER_SAMPLES if details else NATIVE_LOGIN_LISTENER_SAMPLES
    sample_keys={first_key,last_key}
    if not sample_keys&(before.keys()|after.keys()):return 0
    web=_details_resource_web_prefix(after) if details else _login_resource_web_prefix(after)
    pins={}
    try:
        sources=json.loads((root/'tools/rig/runtime-registry.json').read_text(encoding='utf-8'))['seededLoginListenerSources']
        for source in sources:
            if (set(source)!={'file','sha256','callsites'} or not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._-]*\.js',source['file'])
                    or not re.fullmatch(r'[a-f0-9]{64}',source['sha256']) or not source['callsites']):
                raise ValueError('invalid listener source pin')
            for row in source['callsites']:
                if set(row)-{'type','alternateIncrease'}!={'scope','line','column','increase'} or type(row['increase']) is not int or row['increase']<1:
                    raise ValueError('invalid listener callsite pin')
                site=_history_listener_site(dict({key:value for key,value in row.items() if key!='alternateIncrease'},
                                               scriptUrl=web+source['file'],sourceSha256=source['sha256']))
                if site in pins:raise ValueError('duplicate listener callsite pin')
                increase=row['increase']
                alternate=row.get('alternateIncrease',increase)
                if 'alternateIncrease' in row and (row['scope']!='detached' or type(alternate) is not int or alternate!=increase+1):
                    raise ValueError('invalid detached listener count variant')
                if not details or row['scope']=='detached':
                    pins[site]=(increase,) if details else (increase,alternate)
        if not pins:raise ValueError('missing listener callsite pins')
    except (OSError,ValueError,KeyError,TypeError) as error:
        raise ValueError('native listener source registry is missing or invalid') from error
    def active(sample):
        if not sample_keys<=sample.keys():
            raise ValueError('native listeners require both reads at both checkpoints')
        first=sample[first_key];last=sample[last_key]
        if not isinstance(first,list) or first!=last or len(first)>len(pins):
            raise ValueError('native listener inventory changed during measurement')
        result={}
        for row in first:
            site=_history_listener_site(row)
            if (site not in pins or site in result or 'increase' in row or type(row.get('count')) is not int
                    or not 0<row['count']<=sample['counts']['listeners']):
                raise ValueError('native listener inventory includes an unpinned or duplicate callsite')
            result[site]=row['count']
        if sum(result.values())>sample['counts']['listeners']:
            raise ValueError('native listener inventory exceeds the recorded listener count')
        return result
    prior,current=active(before),active(after)
    if prior==current:return 0
    deltas={site:current.get(site,0)-prior.get(site,0) for site in pins}
    history_matches=(_details_history_matches(before,after,raw) if details else
                     any(step.get('action') in ('back','forward') for step in raw['steps'][after['baseline']:]))
    if not history_matches or any(delta not in pins[site] for site,delta in deltas.items()):
        raise ValueError('native listener ownership differs from the recorded history transition')
    return sum(deltas.values())


def _validate_native_tooltip_exits(samples, steps):
    for sample in samples:
        if 'nativeTooltipExit' not in sample:
            continue
        proof=sample['nativeTooltipExit']
        before=_stable_resource_sample(proof['before'])
        after=_stable_resource_sample(sample)
        closed_view=dict(before[2])
        if (set(proof)!={'before','pointer','drainMs'} or proof['pointer']!=[-1,-1] or proof['drainMs']!=850
                or closed_view.pop('nativeTooltips',None)!=1 or (before[0],before[1],closed_view)!=after):
            raise ValueError('native tooltip exit lacks the original stable view or exact pointer and drain evidence')
        if sample['phase']!='final' and (sample['phase']!=len(steps)-1 or steps[-1]['action']=='hover'
                or closed_view['surfaces'][4:5]!=[[]] or sample['baseline'] is not None):
            raise ValueError('native tooltip exit is outside the last generated checkpoint without a preview')


def _validate_native_favorite_settlement(raw, baseline, final, root):
    proof=final['nativeFavoriteSettlement'];before=proof['before']
    fields={'before','startedAt','timersClearedAt','sampleFinishedAt','requestCount'}
    clocks=[raw['finalObservation']['at'],proof['startedAt'],proof['timersClearedAt'],proof['sampleFinishedAt']]
    if (set(proof)!=fields or final['phase']!='final' or 'nativeStylesheetSettlement' in final or 'nativeTooltipExit' in final
            or any(type(value) is not int or value<0 for value in clocks) or clocks!=sorted(clocks)
            or not 0<clocks[2]-clocks[1]<=10000 or clocks[2]>=clocks[3]
            or type(proof['requestCount']) is not int or proof['requestCount']!=len(raw['requests'])
            or any(row['at']>=clocks[1] for row in raw['requests'])):
        raise ValueError('native Favorite drain is outside the bounded original final checkpoint')
    if (_stable_resource_sample(before)!=_stable_resource_sample(final)
            or urlsplit(final['view']['url']).fragment.split('?')[0]!='/details'
            or before['counts']['listeners']<=baseline['counts']['listeners']
            or before['counts']['observers']<=baseline['counts']['observers']
            or final['counts']['observers']!=baseline['counts']['observers']):
        raise ValueError('native Favorite drain did not preserve the original Details scope and measured observer increase')
    pins=_native_timer_sources(root)

    def paired(sample):
        timers=_active_native_timeouts(sample['nativeTimeouts'],sample,pins)
        if sample['firstNativeTimeouts']!=sample['nativeTimeouts']:
            raise ValueError('native Favorite drain needs stable, paired timer observations')
        return timers

    def favorite(row):
        return row['delayMs']==10000 and re.fullmatch(r'65126\.[a-f0-9]{20}\.chunk\.js',urlsplit(row['scriptUrl']).path.rsplit('/',1)[-1])

    original,current,first=paired(before),paired(final),paired(baseline)
    pending={key:row for key,row in original.items() if favorite(row)}
    if (len(pending)!=4 or pending!={key:row for key,row in first.items() if favorite(row)}
            or current!={key:row for key,row in original.items() if key not in pending}
            or before['counts']['timeouts']-final['counts']['timeouts']!=len(pending)):
        raise ValueError('native Favorite drain did not retire exactly the original pinned timer IDs')


def _validate_favorite_row_settlement(raw, sample):
    proof=sample['favoriteRowSettlement'];before=proof['before'];requests=raw['requests']
    start,end=proof['requestRange'];started,settled,finished=sample['sampleStartedAt'],proof['settledAt'],sample['sampleFinishedAt']
    document,user,view=_stable_resource_sample(sample)
    pending=before['status']=='unmatched' and before['reason']=='native work pending'
    during_pair=(before['status']=='unstable' and before['reason']=='resource counters or native work changed during sample'
                 and before.get('firstCounts')==before.get('counts')==sample['counts'])
    if (set(proof)!={'before','requestRange','settledAt'} or sample['phase']!='pre-final'
            or raw['steps'][-1]['action']!='favorite' or not (pending or during_pair)
            or (before['document'],before['userId'],before['view'])!=(document,user,view)
            or urlsplit(view['url']).fragment.split('?')[0]!='/home' or not any(visible for visible,_ in view['surfaces'][0])
            or any(type(value) is not int for value in (start,end,started,settled,finished))
            or not 0<=start<end<=raw['finalObservation']['browserRequestCount']<=len(requests)
            or not started<settled<finished or settled-started>1000
            or any(started<=row['at']<=settled for row in requests[:start]+requests[end:])):
        raise ValueError('Favorite row refresh did not preserve the original pre-final Home and request boundary')
    base=urlsplit(view['url']);mount,marker,_=base.path.rpartition('/web/')
    if not marker:
        raise ValueError('Favorite row refresh lacks a native web mount')
    urls={mount+path for path in ('/Items','/UserItems/Resume','/Shows/NextUp')}
    asset=(base.scheme,base.netloc,mount+'/web/velvetfin/velvetfin.js')
    for row in requests[start:end]:
        endpoint=urlsplit(row['url']);identifier=row.get('nativeRequestId');guid=row.get('requestGuid')
        actors=[value.replace('-','').lower() for key,value in parse_qsl(endpoint.query,keep_blank_values=True) if key.lower()=='userid']
        native=[request for request in raw['nativeFaultRequests'] if request['requestId']==identifier]
        if (not identifier or not guid or len(native)!=1
                or sum(request.get('nativeRequestId')==identifier or request.get('requestGuid')==guid for request in requests)!=1
                or (endpoint.scheme,endpoint.netloc)!=(base.scheme,base.netloc) or endpoint.path not in urls or endpoint.fragment
                or row['method']!='GET' or row['status']!=200 or not started<=row['at']<=settled or actors!=[user]
                or (native[0]['method'],native[0]['url'],native[0]['frameId'],native[0]['loaderId'])!=('GET',row['url'],*document[:2])):
            raise ValueError('Favorite row refresh lacks an exact successful request from the same actor and document')
        initiator=native[0]['initiator'];stack=initiator.get('stack');callers=set()
        for _ in range(64):
            if not stack:break
            for frame in stack['callFrames']:
                script=urlsplit(frame['url'])
                if (script.scheme,script.netloc,script.path)==asset and '#' not in frame['url']:
                    callers.add(frame['functionName'])
            stack=stack.get('parent')
        if initiator['type']!='script' or not {'getJSON','refreshHomeFeed','applyUserStateNotification'}<=callers:
            raise ValueError('Favorite row refresh belongs to a different caller')


def _validate_native_stylesheet_settlements(samples, raw):
    for sample in samples:
        if 'nativeStylesheetSettlement' not in sample:continue
        proof=sample['nativeStylesheetSettlement'];before=proof['before'];request=proof['request'];timing=proof['timing']
        fields={'before','requestIndex','request','timing','bracketStartedAt','bracketFinishedAt',
                'settleStartedAt','settleFinishedAt','sampleStartedAt','sampleFinishedAt'}
        marks=[proof[key] for key in ('bracketStartedAt','bracketFinishedAt','settleStartedAt',
                                      'settleFinishedAt','sampleStartedAt','sampleFinishedAt')]
        start,end,settle_start,settle_end,sample_start,sample_end=marks
        if (sample['phase']!='final' or set(proof)!=fields or before['status']!='unstable'
                or before['reason']!='resource counters or native work changed during sample'
                or any(type(mark) is not int or mark<0 for mark in marks) or marks!=sorted(marks)
                or start>=end or sample_start>=sample_end or settle_end-settle_start<50
                or settle_end-settle_start>500 or raw['finalObservation']['at']>start):
            raise ValueError('native stylesheet settlement is outside its original and independent final brackets')
        prior=dict(before,status='sampled')
        if (_stable_resource_sample(prior)!=_stable_resource_sample(sample) or before['counts']!=sample['counts']
                or before.get('nativeArtwork')!=sample.get('nativeArtwork')):
            raise ValueError('native stylesheet settlement changed the original measured scope or counters')
        guid=request['requestGuid'];native=request['nativeRequestId'];index=proof['requestIndex']
        actual=[row for row in raw['requests'] if row.get('requestGuid')==guid or row.get('nativeRequestId')==native]
        page=urlsplit(sample['view']['url']);web=page.path.rpartition('/web/')[0]+'/web/'
        endpoint=urlsplit(request['url'])
        if (not guid or not native or type(index) is not int or index<0 or len(raw['requests'])!=index+1
                or raw['finalObservation']['browserRequestCount']>index or len(actual)!=1 or actual[0]!=request
                or raw['requests'][index]!=request or request['method']!='GET' or request['type']!='stylesheet'
                or request['status']!=200 or not re.fullmatch(r'text/css(?:;[^\r\n]*)?',request['contentType'])
                or (endpoint.scheme,endpoint.netloc)!=(page.scheme,page.netloc) or endpoint.query or endpoint.fragment
                or not endpoint.path.startswith(web) or not re.fullmatch(r'\d+\.[a-f0-9]{20}\.css',endpoint.path[len(web):])
                or type(request['at']) is not int or not start<=request['at']<=end):
            raise ValueError('native stylesheet settlement lacks the exact single browser request')
        completion=request.get('stylesheetCompletion')
        if (set(timing)!={'startTime','responseEnd'} or any(type(value) not in (int,float) or not math.isfinite(value) for value in timing.values())
                or timing['responseEnd']<0 or abs(timing['startTime']-request['at'])>200
                or timing['startTime']+timing['responseEnd']>end
                or not isinstance(completion,dict) or set(completion)!={'finishedAt','timing'} or completion['timing']!=timing
                or type(completion['finishedAt']) is not int or not request['at']<=completion['finishedAt']<=end):
            raise ValueError('native stylesheet settlement lacks its native request completion timing')


def _validate_native_artwork(samples, root):
    keys=('firstNativeArtwork','nativeArtwork')
    pending_reason='native artwork transition pending'
    checkpoints=[*samples,*(sample['nativeTooltipExit']['before'] for sample in samples if 'nativeTooltipExit' in sample),
                 *(sample['nativeStylesheetSettlement']['before'] for sample in samples if 'nativeStylesheetSettlement' in sample)]
    if not any(sample.get('reason')==pending_reason or any(key in sample for key in keys) for sample in checkpoints):
        return
    try:
        pin=json.loads((root/'tools/rig/runtime-registry.json').read_text(encoding='utf-8'))['seededArtworkSource']
    except (OSError,ValueError,KeyError,TypeError) as error:
        raise ValueError('native artwork source registry is missing or invalid') from error
    if (not isinstance(pin,dict) or set(pin)!={'file','sha256','line','column','type'}
            or not isinstance(pin['file'],str) or not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._@-]*\.js',pin['file'])
            or not isinstance(pin['sha256'],str) or not re.fullmatch('[0-9a-f]{64}',pin['sha256'])
            or any(type(pin[key]) is not int or pin[key]<0 for key in ('line','column'))
            or pin['type']!='animationend'):
        raise ValueError('native artwork source registry is missing or invalid')
    source={key:value for key,value in pin.items() if key!='sha256'};source['sourceSha256']=pin['sha256']

    def unproven(witness,view):
        if (not isinstance(witness,dict) or set(witness)-{'hiddenHome'}!=set(source)|{'pending'}
                or any(type(witness[key]) is not type(value) or witness[key]!=value for key,value in source.items())):
            raise ValueError('native artwork witness does not match the pinned callback')
        nodes=witness['pending']
        if (not isinstance(nodes,list) or any(type(node) is not int or not 0<node<=2**53-1 for node in nodes)
                or nodes!=sorted(set(nodes))):
            raise ValueError('native artwork witness has invalid callback targets')
        hidden=witness.get('hiddenHome',[])
        if not isinstance(hidden,list):
            raise ValueError('native artwork witness has invalid hidden Home targets')
        if hidden:
            url=urlsplit(view['url']);surfaces=view['surfaces']
            if url.fragment.split('?')[0]!='/home' or not surfaces or len(surfaces[0])!=1 or surfaces[0][0][0] is not True:
                raise ValueError('native hidden artwork witness does not belong to mounted Home')
        hidden_ids=[]
        for target in hidden:
            if (not isinstance(target,dict)
                    or set(target)!={'backendNodeId','tag','sectionClass','sectionDisplay','fadeClass','animations','painted'}
                    or type(target['backendNodeId']) is not int or target['backendNodeId'] not in nodes
                    or target['tag']!='A' or target['sectionClass']!='sections homeSectionsContainer'
                    or target['sectionDisplay']!='none' or target['fadeClass'] not in ('lazy-image-fadein','lazy-image-fadein-fast')
                    or type(target['animations']) is not int or target['animations']!=0 or target['painted'] is not True):
                raise ValueError('native artwork witness has invalid hidden Home targets')
            hidden_ids.append(target['backendNodeId'])
        if hidden_ids!=sorted(set(hidden_ids)):
            raise ValueError('native artwork witness has invalid hidden Home targets')
        return set(nodes)-set(hidden_ids)

    for sample in checkpoints:
        if sample['status']=='sampled':
            if not all(key in sample for key in keys):
                raise ValueError('native artwork remained pending or lacked a paired witness during sampling')
            first,last=(sample[key] for key in keys)
            first_unproven,last_unproven=(unproven(witness,sample['view']) for witness in (first,last))
            if first_unproven or last_unproven or first!=last:
                raise ValueError('native artwork remained pending or lacked a paired witness during sampling')
        elif sample.get('reason')==pending_reason and not unproven(sample.get('nativeArtwork'),sample.get('view')):
            raise ValueError('skipped artwork checkpoint lacks an unproven native callback')


def _native_notification_delta(before, after, root):
    keys=('firstNativeNotifications','nativeNotifications')
    if not any(key in sample for sample in (before,after) for key in keys):
        return 0
    try:
        pin=json.loads((root/'tools/rig/runtime-registry.json').read_text(encoding='utf-8'))['seededNotificationSource']
    except (OSError,ValueError,KeyError,TypeError) as error:
        raise ValueError('native notification source registry is missing or invalid') from error
    if (not isinstance(pin,dict) or set(pin)!={'file','sha256','line','column','types'}
            or not isinstance(pin['file'],str) or not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._@-]*\.js',pin['file'])
            or not isinstance(pin['sha256'],str) or not re.fullmatch('[0-9a-f]{64}',pin['sha256'])
            or any(type(pin[key]) is not int or not 0<=pin[key]<=2**53-1 for key in ('line','column'))
            or pin['types']!=['click','keydown']):
        raise ValueError('native notification source registry is missing or invalid')
    source={key:value for key,value in pin.items() if key!='sha256'};source['sourceSha256']=pin['sha256']

    def observed(witness, listener_count):
        if (not isinstance(witness,dict) or set(witness)-{'documentBackendNodeId'}!=set(source)|{'pending'}
                or any(type(witness[key]) is not type(value) or witness[key]!=value for key,value in source.items())):
            raise ValueError('native notification witness does not match the pinned callback')
        pending=witness['pending'];target=witness.get('documentBackendNodeId')
        if pending==[] and 'documentBackendNodeId' not in witness:return None
        if (type(target) is not int or not 0<target<=2**53-1 or listener_count<2
                or not isinstance(pending,list) or len(pending)!=2):
            raise ValueError('native notification witness does not identify one document callback pair')
        for registration,event in zip(pending,source['types']):
            if (not isinstance(registration,dict) or set(registration)!={'type','backendNodeId'}
                    or registration['type']!=event or type(registration['backendNodeId']) is not int
                    or registration['backendNodeId']!=target):
                raise ValueError('native notification pair does not share the inspected document')
        return target

    targets=[]
    for sample in (before,after):
        if not any(key in sample for key in keys):continue
        if not all(key in sample for key in keys):
            raise ValueError('native notification attribution needs paired observations')
        first,last=(observed(sample[key],sample['counts']['listeners']) for key in keys)
        if first!=last or sample[keys[0]]!=sample[keys[1]]:
            raise ValueError('native notification callbacks changed during measurement')
        targets.append(last)
    if len(targets)!=2:return 0
    old,new=targets
    if old is not None and new is not None and old!=new:
        raise ValueError('native notification callback target changed in the same document')
    return 2*(int(new is not None)-int(old is not None))


def _settled_checkpoint_boundary(raw, previous, evidence, extra_fields=()):
    request_id=evidence['requestId']
    timeline=[evidence[field] for field in ('pendingAt','settleStartedAt','settleFinishedAt','sampleStartedAt','sampleFinishedAt')]
    pending,settle_started,settle_finished,sample_started,sample_finished=timeline
    step_at=raw['results'][-1]['observation']['at']
    final_started=raw['settlement']['startedAt'];final_finished=raw['settlement']['finishedAt']
    current_started=raw['finalObservation']['startedAt']
    times=[step_at,*timeline,final_started,final_finished,current_started]
    if (previous['status']!='unmatched' or previous['reason']!='native work pending'
            or not isinstance(request_id,str) or not request_id
            or set(evidence)!={'requestId','pendingAt','settleStartedAt','settleFinishedAt','sampleStartedAt','sampleFinishedAt',*extra_fields}
            or any(type(value) is not int or value<0 for value in times) or times!=sorted(times)
            or sample_started==sample_finished):
        raise ValueError('resource checkpoint is outside the original native settlement boundary')
    return pending,settle_started,settle_finished


def _settings_settled_checkpoint(raw, previous, sample, document):
    evidence=sample['settingsSettlement'];request_id=evidence['requestId']
    pending,settle_started,settle_finished=_settled_checkpoint_boundary(raw,previous,evidence)
    endpoint=urlsplit(document[2]);base,web,_=endpoint.path.rpartition('/web/')
    url=endpoint._replace(path=base+'/Velvetfin/Settings',query='',fragment='').geturl()
    faults=[row for row in raw['faults'] if row.get('nativeRequestId')==request_id]
    browser=[row for row in raw['requests'] if row.get('nativeRequestId')==request_id]
    native=[row for row in raw['nativeFaultRequests'] if row.get('requestId')==request_id]
    responses=[row for row in raw['faultResponses'] if row.get('requestId')==request_id]
    if not web or any(len(rows)!=1 for rows in (faults,browser,native,responses)):
        raise ValueError('Settings resource checkpoint lacks an exact native request and response')
    fault,request,protocol,response=faults[0],browser[0],native[0],responses[0]
    if (any(row['method']!='GET' or row['url']!=url for row in (fault,request,protocol,response))
            or fault['kind']!='delay' or fault.get('error') or not fault['requestGuid']
            or request['requestGuid']!=fault['requestGuid']
            or any([row['frameId'],row['loaderId']]!=document[:2] for row in (protocol,response))
            or request['status']!=200 or response['status']!=200
            or not fault['at']<=pending<fault['completedAt'] or fault['completedAt']<settle_started
            or not pending<response['at']<=settle_finished or fault['completedAt']>settle_finished):
        raise ValueError('Settings resource checkpoint does not follow the exact delayed GET on the final document')


def _retired_views_settled_checkpoint(raw, previous, sample, signature):
    from discovery_evidence import _owned_fault_frames, native_document_identity

    evidence=sample['retiredViewsSettlement'];request_id=evidence['requestId']
    pending,settle_started,settle_finished=_settled_checkpoint_boundary(raw,previous,evidence,('retirement',))
    document,user,_=signature
    settlement=raw['settlement']
    if _stable_resource_sample(sample)!=signature or evidence['sampleFinishedAt']>=settlement['startedAt']:
        raise ValueError('retired UserViews baseline must be a separate reading of the final document and visible state')
    retirement=evidence['retirement'];guid=retirement['requestGuid']
    faults=[row for row in raw['faults'] if row['at']<=pending<row['completedAt']]
    browser=[row for row in raw['requests'] if row.get('nativeRequestId')==request_id or row.get('requestGuid')==guid]
    native=[row for row in raw['nativeFaultRequests'] if row['requestId']==request_id]
    retired=[row for row in settlement['retiredDocumentRequests'] if row.get('nativeRequestId')==request_id or row.get('requestGuid')==guid]
    if any(len(rows)!=1 for rows in (faults,browser,native,retired)) or retired[0]!=retirement:
        raise ValueError('retired UserViews checkpoint lacks one outstanding fault and its exact native retirement')
    fault,request,protocol=faults[0],browser[0],native[0]
    endpoint=urlsplit(fault['url']);page=urlsplit(document[2]);mount,web,_=page.path.rpartition('/web/')
    owner=fault['requestedUserId'];actor=lambda value:value.replace('-','').lower()
    query=parse_qsl(endpoint.query,keep_blank_values=True)
    if (not web or not guid or not owner or actor(owner)==user or len(query)!=1 or query[0][0]!='userId'
            or actor(query[0][1])!=actor(owner) or (endpoint.scheme,endpoint.netloc)!=(page.scheme,page.netloc)
            or endpoint.path!=mount+'/UserViews' or endpoint.fragment or fault['kind']!='reorder'
            or any(row['method']!='GET' or row['url']!=fault['url'] for row in (fault,request,protocol))
            or any(row['nativeRequestId']!=request_id or row['requestGuid']!=guid for row in (fault,request,retirement))
            or protocol['frameId']!=document[0] or retirement['frameId']!=document[0]
            or not protocol['loaderId'] or protocol['loaderId']!=retirement['loaderId']
            or retirement['loaderId']==document[1] or retirement['replacementLoaderId']!=document[1]
            or request['type']!='fetch' or retirement['type']!='Fetch' or 'status' in request
            or any(row['requestId']==request_id for row in raw['faultResponses'])
            or not _owned_fault_frames(protocol['initiator'],endpoint,mount,{'getJSON',''})):
        raise ValueError('retired UserViews checkpoint is tied to a different request, loader or caller')
    terminal=retirement['terminal'];step=raw['results'][-1]['observation']
    sent=protocol['requestTimestamp'];wall=protocol['requestWallTime'];ended=terminal['timestamp']
    if (terminal['method']!='Tracing.ResourceFinish' or terminal['didFail'] is not True or terminal['nativeRequestId']!=request_id
            or any(type(terminal[key]) is not int or terminal[key]<1 for key in ('rendererPid','rendererTid'))
            or not all(type(value) in (int,float) and math.isfinite(value) for value in (sent,wall,ended))
            or terminal['requestTimestamp']!=sent or ended<sent):
        raise ValueError('retired UserViews checkpoint lacks the original renderer cancellation')
    terminal_at=(wall+ended-sent)*1000
    completions=[row for row in settlement['faultEvents'] if row['id']==fault['id']]
    duration=fault['plannedDelayMs'];received=fault['responseReceivedAt'];delivered=fault['deliveredAt'];completed=fault['completedAt']
    if (fault.get('error') or fault['responseStatus']!=200 or type(duration) is not int or not 100<=duration<=30000
            or any(type(value) is not int for value in (request['at'],fault['at'],received,delivered,completed))
            or not request['at']<=fault['at']<=received<=terminal_at<=step['at']
            or not pending<=settle_started<=delivered<=completed<=settle_finished or delivered<received+duration
            or len(completions)!=1 or completions[0].get('error')
            or any(completions[0][key]!=fault[key] for key in ('kind','at','deliveredAt','completedAt'))):
        raise ValueError('retired UserViews checkpoint does not follow the original fault delivery and settlement')
    old=[];current=[]
    for row in raw['lifecycle']['documents']:
        snapshot=row['current'];identity=native_document_identity(row['nativeDocument'],snapshot)
        if not identity:continue
        if identity[:2]==(document[0],retirement['loaderId']):old.append((identity,snapshot))
        if list(identity)==document:current.append(snapshot)
    native_actor=step['nativeCurrentUser'];step_dom=step['snapshot']
    if (len(old)!=1 or len(current)!=1 or actor(old[0][1]['userId'])!=actor(owner)
            or not old[0][0][3]<=fault['at']<=old[0][1]['at']<terminal_at
            or not old[0][0][3]<document[3]<=terminal_at
            or not evidence['sampleFinishedAt']<=current[0]['at']<=settlement['startedAt']
            or native_actor['status']!=200 or step_dom['url']!=document[2]
            or any(actor(value)!=user for value in (step['userId'],step_dom['userId'],native_actor['returnedUserId'],current[0]['userId']))):
        raise ValueError('retired UserViews checkpoint lacks the previous and replacement document owners')


def _home_views_failure(raw, evidence, last, before, document, uid):
    from discovery_evidence import _network_fault_diagnostic_pairs, _network_library_warning_indices
    if (not isinstance(evidence,dict) or set(evidence)!={'faultIndex','warningIndex'}
            or any(type(evidence[key]) is not int or evidence[key]<0 for key in evidence)):
        raise ValueError('Home error recovery lacks an exact native UserViews fault and warning reference')
    message='[Velvetfin] library list unavailable; feeds wait until retry'
    errors,_=_network_fault_diagnostic_pairs(raw)
    if errors:raise ValueError('Home error recovery lacks canonical native network diagnostic pairs')
    warning_pairs={}
    _network_library_warning_indices(raw,message,warning_pairs)
    page=urlsplit(document[2]);mount=page.path.rpartition('/web/')[0];matches=[]
    for request_id,warning_index in warning_pairs.items():
        index,event=next((index,event) for index,event in enumerate(raw['faults']) if event.get('nativeRequestId')==request_id)
        native=next(row for row in raw['nativeFaultRequests'] if row['requestId']==request_id)
        endpoint=urlsplit(event['url']);actor=parse_qsl(endpoint.query,keep_blank_values=True)[0][1]
        if ((endpoint.scheme,endpoint.netloc,endpoint.path)==(page.scheme,page.netloc,mount+'/UserViews')
                and actor.replace('-','').lower()==uid and [native['frameId'],native['loaderId']]==document[:2]
                and document[3]<=event['at']<=last['at'] and event['completedAt']<=last['at']
                and native['loadingFailure']['at']<=last['at'] and raw['rawDiagnostics']['console'][warning_index]['at']<=last['at']
                and event['completedAt']<=before['at']):
            matches.append((index,warning_index))
    if not matches or (evidence['faultIndex'],evidence['warningIndex'])!=max(matches,key=lambda pair:pair[1]):
        raise ValueError('Home error recovery is not the latest exact current-document UserViews network pair')


def _home_completion_checkpoint(raw, previous, sample, signature):
    from discovery_evidence import native_document_identity, _first_completion_valid
    proof=sample['homeCompletion']
    fields={'sourcePhase','lastObservationAt','recoveryIndex','before','firstCompletion','confirmation',
            'settlement','completionSettlement','deadline','sampleStartedAt','sampleFinishedAt'}
    integer=lambda value:type(value) is int and 0<=value<=2**53-1
    actor=lambda value:value.replace('-','').lower()
    if not isinstance(raw['results'],list) or not raw['results'] or len(raw['results'])!=len(raw['steps']):
        raise ValueError('Home completion lacks the actual last generated observation')
    last=raw['results'][-1]['observation'];uid=signature[1]
    if sample['status']=='sampled':
        _stable_resource_sample(sample)
    elif sample['status'] not in ('unstable','unmatched'):
        raise ValueError('Home completion has an unsupported resource measurement status')
    if (set(proof)-{'viewsFailure'}!=fields or type(proof['sourcePhase']) is not int or proof['sourcePhase']!=len(raw['steps'])-1
            or previous['phase']!=proof['sourcePhase'] or not integer(proof['lastObservationAt'])
            or proof['lastObservationAt']!=last['at'] or last['nativeCurrentUser']['status']!=200
            or any(actor(value)!=uid for value in (last['userId'],last['nativeCurrentUser']['returnedUserId']))
            or previous['document']!=signature[0] or sample['document']!=signature[0] or sample['userId']!=uid
            or type(sample['document'][3]) not in (int,float)
            or sample['view']['url']!=signature[0][2] or type(sample['view']['timeOrigin']) not in (int,float)
            or sample['view']['timeOrigin']!=signature[0][3]):
        raise ValueError('Home completion is not bound to the last generated document and actor')

    def root(snapshot,ready=False):
        visible=[row for row in snapshot['roots'] if row.get('visible') is True]
        if (not integer(snapshot['at']) or snapshot['url']!=signature[0][2] or actor(snapshot['userId'])!=uid or len(visible)!=1):
            raise ValueError('Home completion snapshot lacks one current native owner')
        row=visible[0]
        if (not integer(row['id']) or row['id']==0 or actor(row['owner'])!=uid
                or type(row['renderPending']) is not bool or type(row['errorRows']) is not int or row['errorRows']<0
                or not isinstance(row['pendingRows'],list)
                or any(not isinstance(key,str) or not key for key in row['pendingRows'])
                or not isinstance(row['rows'],dict) or any(not isinstance(key,str) or not key or not isinstance(items,list)
                    or any(not isinstance(item,str) or not item for item in items) for key,items in row['rows'].items())):
            raise ValueError('Home completion root readiness is missing or malformed')
        if ready and (type(row['hero']) is not int or row['hero']!=1 or type(row['errorRows']) is not int or row['errorRows']!=0
                      or row['renderPending'] is not False or row['pendingRows']!=[]):
            raise ValueError('Home completion did not reach a healthy finished render')
        return row

    pending=root(last['snapshot'])
    if not (pending['renderPending'] or pending['pendingRows']):
        raise ValueError('Home completion has no pending last generated render')
    reads=[proof[key] for key in ('before','firstCompletion','confirmation')]
    for read,fields in zip(reads,({'snapshot','nativeDocument'},{'snapshot','nativeDocument','acquiredAt'},{'snapshot','nativeDocument'})):
        if set(read)!=fields or native_document_identity(read['nativeDocument'],read['snapshot'])!=tuple(previous['document']):
            raise ValueError('Home completion lacks independent same-document native brackets')
    before,first,confirmed=[root(read['snapshot'],index>0) for index,read in enumerate(reads)]
    if (any(row['id']!=pending['id'] for row in (before,first,confirmed))
            or any(items and not confirmed['rows'].get(key) for key,items in first['rows'].items())):
        raise ValueError('Home completion changed its root or lost completed row families')
    if before['errorRows']:
        if not pending['errorRows'] or 'viewsFailure' not in proof:
            raise ValueError('Home starting error rows have no controlled current-document network cause')
        _home_views_failure(raw,proof['viewsFailure'],last,reads[0]['snapshot'],previous['document'],uid)
    elif 'viewsFailure' in proof:raise ValueError('A healthy Home start cannot borrow a network-failure proof')

    original=proof['settlement'];completed=proof['completionSettlement'];deadline=proof['deadline']
    recovery_index=proof['recoveryIndex'];cap=original['deadline']
    if recovery_index is not None:
        recoveries=raw['lifecycle']['recoveries']
        if type(recovery_index) is not int or not 0<=recovery_index<len(recoveries):
            raise ValueError('Home completion references no actual recovery window')
        recovery=recoveries[recovery_index]
        if (not integer(recovery['deadline']) or any(actor(recovery[key]['userId'])!=uid for key in ('before','after'))
                or native_document_identity(recovery['beforeNativeDocument'],recovery['before'])!=tuple(previous['document'])
                or native_document_identity(recovery['afterNativeDocument'],recovery['after'])!=tuple(previous['document'])
                or ('firstCompletion' in recovery and not _first_completion_valid(raw,recovery))):
            raise ValueError('Home completion references an unproved recovery window')
        cap=min(cap,recovery['deadline'])
    if not integer(deadline) or deadline<=0 or deadline!=cap or original['deadline']!=original['startedAt']+35000:
        raise ValueError('Home completion extended or replaced its original deadline')
    events=[{key:event[key] for key in ('id','kind','at','completedAt','deliveredAt','error') if key in event} for event in raw['faults']]
    if any(event.get('error') or not integer(event['at']) or not integer(event['completedAt'])
           or event['completedAt']<event['at'] for event in events):
        raise ValueError('Home completion has incomplete original fault events')
    for receipt in (original,completed):
        required={'startedAt','finishedAt','deadline','complete','pendingRequests','faultEvents','observations'}
        observations=receipt['observations']
        if (set(receipt)-{'retiredDocumentRequests'}!=required or receipt['complete'] is not True or receipt['pendingRequests']!=[]
                or receipt['faultEvents']!=events or not all(integer(receipt[key]) for key in ('startedAt','finishedAt','deadline'))
                or not receipt['startedAt']<=receipt['finishedAt']<=receipt['deadline'] or not isinstance(observations,list) or not observations
                or any(not integer(row['at']) or not receipt['startedAt']<=row['at']<=receipt['finishedAt']
                       or not isinstance(row['faultEvents'],list) or not isinstance(row['pendingRequests'],list) for row in observations)
                or [row['at'] for row in observations]!=sorted(row['at'] for row in observations)
                or observations[-1]['faultEvents']!=events or observations[-1]['pendingRequests']!=[]
                or any(event['completedAt']>observations[-1]['at'] for event in events)):
            raise ValueError('Home completion lacks actual completed native settlement receipts')
    acquired=reads[1]['acquiredAt'];sample_start=proof['sampleStartedAt'];sample_end=proof['sampleFinishedAt']
    times=[last['at'],original['startedAt'],original['finishedAt'],reads[0]['nativeDocument']['before']['startedAt'],
           reads[0]['nativeDocument']['after']['finishedAt'],reads[1]['nativeDocument']['before']['startedAt'],
           reads[1]['nativeDocument']['after']['finishedAt'],acquired,completed['startedAt'],completed['finishedAt'],
           reads[2]['nativeDocument']['before']['startedAt'],reads[2]['nativeDocument']['after']['finishedAt'],sample_start,sample_end,
           raw['settlement']['startedAt'],raw['settlement']['finishedAt'],raw['finalObservation']['startedAt']]
    if (not all(integer(value) for value in times) or times!=sorted(times) or acquired>reads[2]['nativeDocument']['before']['startedAt']
            or reads[2]['nativeDocument']['dom']['performanceStartedAt']<=reads[1]['nativeDocument']['dom']['performanceFinishedAt']
            or reads[1]['snapshot']['at']>=reads[2]['snapshot']['at'] or sample_start>=sample_end or sample_end>deadline
            or completed['deadline']!=deadline):
        raise ValueError('Home completion reused a read or escaped its original settlement chronology')
    rows=sample['view']['rows']
    if (not isinstance(rows,list) or len(rows)!=len(confirmed['rows']) or any(not isinstance(row,list) or len(row)!=3
            or not isinstance(row[0],str) or row[0] not in confirmed['rows'] or type(row[1]) is not bool
            or type(row[2]) is not int or row[2]!=len(confirmed['rows'][row[0]]) or row[2]>0 and row[1] is not True for row in rows)
            or len({row[0] for row in rows})!=len(rows)):
        raise ValueError('Home resource rows differ from the completed native snapshot')


def _validate_retired_home_reads(raw, samples):
    """Rejoin retired POST claims to the browser ledger and native documents."""
    settlement = raw['settlement']
    requests = raw.get('requests', [])
    browser_posts = [request for request in requests if request.get('method') == 'POST']
    post_ids = {request['nativeRequestId'] for request in browser_posts if request.get('nativeRequestId')}
    post_guids = {request['requestGuid'] for request in browser_posts if request.get('requestGuid')}
    claims = [
        claim for sample in (settlement, *settlement.get('observations', []), *samples)
        for claim in sample.get('retiredDocumentRequests', [])
        if claim.get('method') == 'POST' or claim.get('nativeRequestId') in post_ids or claim.get('requestGuid') in post_guids
    ]
    if not claims:
        return

    from discovery_evidence import native_document_identity

    documents = {}
    for row in raw['lifecycle']['documents']:
        identity = native_document_identity(row['nativeDocument'], row['current'])
        if identity:
            documents.setdefault(identity[:2], set()).add(identity)

    def finite(value):
        return type(value) in (int, float) and math.isfinite(value)

    verified = {}
    for claim in claims:
        native_id, guid = claim['nativeRequestId'], claim['requestGuid']
        if native_id in verified:
            if verified[native_id] != claim:
                raise ValueError('Retired HomeReads POST evidence changed between checkpoints')
            continue
        matching = [
            request for request in requests
            if request.get('nativeRequestId') == native_id or request.get('requestGuid') == guid
        ]
        if not native_id or not guid or len(matching) != 1:
            raise ValueError('Retired HomeReads POST lacks a unique browser request')
        request = matching[0]
        if (request['nativeRequestId'], request['requestGuid'], request['method'], request['type']) != (native_id, guid, 'POST', 'fetch') or (
                claim['method'], claim['type']) != ('POST', 'Fetch'):
            raise ValueError('Retired HomeReads POST differs from the browser request')

        frame, previous, replacement = claim['frameId'], claim['loaderId'], claim['replacementLoaderId']
        prior, current = documents.get((frame, previous), set()), documents.get((frame, replacement), set())
        if previous == replacement or len(prior) != 1 or len(current) != 1:
            raise ValueError('Retired HomeReads POST lacks its replaced native document')
        old, new = next(iter(prior)), next(iter(current))
        endpoint, before, after = map(urlsplit, (request['url'], old[2], new[2]))
        mount, web, _ = before.path.rpartition('/web/')
        if (not web or endpoint.path != mount + '/Velvetfin/HomeReads' or endpoint.query or endpoint.fragment
                or (endpoint.scheme, endpoint.netloc) != (before.scheme, before.netloc)
                or (endpoint.scheme, endpoint.netloc) != (after.scheme, after.netloc)
                or not finite(request['at']) or not finite(settlement['finishedAt'])
                or not old[3] <= request['at'] <= new[3] <= settlement['finishedAt']):
            raise ValueError('Retired HomeReads POST escaped its native route or document chronology')
        queries = json.loads(request['body'])
        if (not isinstance(queries, list) or not 1 <= len(queries) <= 8
                or any(not isinstance(query, dict) or set(query) != {'operation', 'parameters'}
                       or query['operation'] not in ('UserViews', 'Items', 'UserItems/Resume', 'Shows/NextUp')
                       or not isinstance(query['parameters'], dict)
                       or any(not isinstance(value, str) for value in query['parameters'].values()) for query in queries)):
            raise ValueError('Retired HomeReads POST is not a batch of supported reads')

        terminal = claim['terminal']
        timestamp = terminal['timestamp']
        if not finite(timestamp) or timestamp < 0:
            raise ValueError('Retired HomeReads POST has an invalid native terminal time')
        if terminal['method'] == 'Tracing.ResourceFinish':
            if (terminal['nativeRequestId'] != native_id or type(terminal['didFail']) is not bool
                    or not finite(terminal['requestTimestamp']) or not 0 <= terminal['requestTimestamp'] <= timestamp
                    or any(type(terminal[key]) is not int or terminal[key] < 1 for key in ('rendererPid', 'rendererTid'))):
                raise ValueError('Retired HomeReads POST does not match its renderer terminal')
        elif (terminal['method'] not in ('Network.loadingFinished', 'Network.loadingFailed')
              or set(terminal) - {'method', 'timestamp', 'canceled'}
              or 'canceled' in terminal and type(terminal['canceled']) is not bool):
            raise ValueError('Retired HomeReads POST lacks a valid native terminal')
        verified[native_id] = claim


def fault_resource_errors(raw, root=ROOT):
    """Replay the seeded fault run's final resources from its exact stable baseline."""
    try:
        settlement=raw['settlement']
        if settlement['complete'] is not True or settlement['pendingRequests']!=[]:
            raise ValueError('native work did not settle before the final resource sample')
        samples=raw['resourceObservations']
        phases=['initial',*range(len(raw['steps'])),'final']
        extra=[row['phase'] for row in samples[len(raw['steps'])+1:-1]] if isinstance(samples,list) else []
        allowed=([],['settings-settled'],['retired-views-settled'],['home-complete'],
                 ['settings-settled','home-complete'],['retired-views-settled','home-complete'])
        pre_final=extra[-1:]==['pre-final']
        preceding=extra[:-1] if pre_final else extra
        settled_phase=preceding[0] if preceding and preceding[0]!='home-complete' else None
        if preceding not in allowed:raise ValueError('resource checkpoint inventory differs from executed steps')
        phases[-1:-1]=extra
        if (not isinstance(samples,list) or len(samples)!=len(phases) or
                any(type(row['phase']) is not type(phase) or row['phase']!=phase for row,phase in zip(samples,phases))):
            raise ValueError('resource checkpoint inventory differs from executed steps')
        _validate_retired_home_reads(raw, samples)
        if pre_final:
            sample=samples[-2]
            times=[settlement['startedAt'],settlement['finishedAt'],sample['sampleStartedAt'],
                   sample['sampleFinishedAt'],raw['finalObservation']['startedAt']]
            if (not all(type(value) in (int,float) and math.isfinite(value) and 0<=value<=2**53-1 for value in times)
                    or times!=sorted(times)):
                raise ValueError('pre-final resource sample is outside its settled independent boundary')
        for sample in samples:
            if 'favoriteRowSettlement' in sample:
                _validate_favorite_row_settlement(raw,sample)
        for sample in samples:
            if 'beforeFeaturedAdvance' not in sample:continue
            before=sample['beforeFeaturedAdvance']
            last_hover=sample['phase']==len(raw['steps'])-1 and raw['steps'][-1]['action']=='hover'
            surfaces=sample['view']['surfaces']
            pre_final_preview=(sample['phase']=='pre-final' and isinstance(surfaces,list) and len(surfaces)==6
                               and isinstance(surfaces[4],list) and len(surfaces[4])==1
                               and isinstance(surfaces[4][0],list) and len(surfaces[4][0])==2
                               and surfaces[4][0][0] is True)
            if (not (last_hover or pre_final_preview) or sample['status']!='sampled'
                    or not _featured_rotation(before) or any(before[:2]) or len(before[3])<2):
                raise ValueError('Featured advance does not belong to its resource checkpoint')
            index,slides=before[2:]
            advance=(index+1)%len(slides);following=(advance+1)%len(slides)
            warmed=[[item,deferred and i not in (advance,following)] for i,(item,deferred) in enumerate(slides)]
            if sample['view']['featuredRotation']!=[[False,False,advance,warmed]]:
                raise ValueError('Featured advance did not settle the expected title and warmed slides')
        _validate_native_tooltip_exits(samples,raw['steps'])
        _validate_native_artwork(samples,root)
        _validate_native_stylesheet_settlements(samples,raw)
        final=samples[-1];signature=_stable_resource_sample(final)
        settled_index=len(raw['steps'])+1
        if settled_phase=='settings-settled':_settings_settled_checkpoint(raw,samples[settled_index-1],samples[settled_index],signature[0])
        if settled_phase=='retired-views-settled':_retired_views_settled_checkpoint(raw,samples[settled_index-1],samples[settled_index],signature)
        if any(('homeCompletion' in sample)!=(sample['phase']=='home-complete') for sample in samples):
            raise ValueError('Home completion proof is outside its checkpoint')
        if 'home-complete' in preceding:
            home_index=len(raw['steps'])+1+preceding.index('home-complete')
            _home_completion_checkpoint(raw,samples[len(raw['steps'])],samples[home_index],signature)
        if 'nativeTooltips' in signature[2]:
            raise ValueError('final resources include an open native tooltip')
        current=raw['finalObservation'];native=current['nativeCurrentUser'];snapshot=current['snapshot']
        def actor(value):return value.replace('-','').lower()
        if (native['status']!=200 or any(actor(value)!=signature[1] for value in
                [current['userId'],native['returnedUserId'],snapshot['userId']]) or snapshot['url']!=signature[2]['url']):
            raise ValueError('final resource sample belongs to a different native actor or view')
        baseline=next((index for index,sample in enumerate(samples[:-1])
                       if sample['status']=='sampled' and _stable_resource_sample(sample)==signature),None)
        if baseline is None or type(final['baseline']) is not int or final['baseline']!=baseline:
            raise ValueError('final resource sample has no exact first matching baseline')
        if samples[baseline]['baseline'] is not None:
            raise ValueError('first matching resource sample is not an independent baseline')
        if any('nativeFavoriteSettlement' in sample for sample in samples[:-1]):
            raise ValueError('native Favorite drain is outside the final checkpoint')
        if 'nativeFavoriteSettlement' in final:
            _validate_native_favorite_settlement(raw,samples[baseline],final,root)
        baseline_artwork=samples[baseline].get('nativeArtwork',{}).get('hiddenHome',[])
        if final.get('nativeArtwork',{}).get('hiddenHome',[])!=baseline_artwork:
            raise ValueError('native hidden Home artwork changed from the resource baseline')
        delta={name:final['counts'][name]-samples[baseline]['counts'][name] for name in RESOURCE_COUNTERS}
        recorded=final['delta']
        if set(recorded)!=set(delta) or any(type(recorded[name]) is not int for name in delta) or recorded!=delta:
            raise ValueError('recorded resource deltas differ from the native counts')
        native_timeouts=_native_timeout_delta(samples[baseline],final,root)
        before=samples[baseline]
        native_listeners=(_native_notification_delta(before,final,root)
                          +_native_history_listener_delta(before,final,raw,root)
                          +_native_history_listener_delta(before,final,raw,root,details=True))
        native_observers=_native_image_observer_delta(before,final,raw,root)
        unresolved={'listeners':delta['listeners']-native_listeners,'observers':delta['observers']-native_observers,
                    'timeouts':delta['timeouts']-native_timeouts,'intervals':delta['intervals']}
        if any(unresolved.values()):
            raise ValueError(f'renderer resources did not return to baseline: {unresolved} (raw delta: {delta})')
        return []
    except ValueError as error:
        return [str(error)]
    except (KeyError,TypeError,AttributeError,OverflowError):
        return ['native resource baseline evidence is missing or malformed']


def fault_counts(root: Path, proof: dict, level: int) -> tuple[dict,list[str]]:
    seeds=set();errors=[];events=0
    for test in records(proof):
        if 'seed' not in test:continue
        seed=test.get('seed')
        if not isinstance(seed,int) or isinstance(seed,bool):errors.append('Fault seed must be an integer');continue
        raw,issues=trace(root,test.get('trace'))
        if issues:errors.extend(f'Fault seed {seed}: '+issue for issue in issues);continue
        steps=raw.get('steps');results=raw.get('results')
        if test.get('passed') is not True or raw.get('passed') is not True or raw.get('failure'):
            errors.append(f'Fault seed {seed} did not pass');continue
        if raw.get('seed')!=seed or not isinstance(steps,list) or not steps or not isinstance(results,list) or len(results)!=len(steps):
            errors.append(f'Fault seed {seed} has an incomplete or mismatched execution trace');continue
        if any(not isinstance(item,dict) or not isinstance(item.get('dom'),dict) or not item['dom'] for item in results):
            errors.append(f'Fault seed {seed} lacks per-step invariant observations');continue
        resource_errors=fault_resource_errors(raw,root)
        if resource_errors:
            errors.extend(f'Fault seed {seed}: '+issue for issue in resource_errors);continue
        seeds.add(seed)
        if isinstance(raw.get('faults'),list):events+=len(raw['faults'])
    minimum=1000 if level>=3 else 200 if level==2 else 0
    if len(seeds)<minimum:errors.append(f'Only {len(seeds)}/{minimum} distinct fault seeds have passing raw traces')
    if minimum and not events:errors.append('No actual injected fault events were recorded')
    if proof.get('fault_conditions') is not None and proof['fault_conditions']!=len(seeds):errors.append('Claimed fault count disagrees with distinct passing seed traces')
    return {'fault_conditions':len(seeds),'fault_seeds_executed':sorted(seeds),'injected_fault_events':events},errors


def server_assertion_failures(log: str, exit_code: int) -> list[str]:
    if type(exit_code) is not int or exit_code not in (0, 1):
        raise ValueError('server runner exited abnormally')

    lines = log.rstrip('\r\n').splitlines()
    failures = [line[5:] for line in lines if line.startswith('FAIL ') and line[5:].strip()]
    passed = any(line.startswith('PASS ') and line[5:].strip() for line in lines)
    summaries = [line for line in lines if line == 'ALL PASS' or re.fullmatch(r'\d+ FAILURES', line)]
    expected = 'ALL PASS' if exit_code == 0 else f'{len(failures)} FAILURES'
    if (not lines or lines[-1] != expected or summaries != [expected]
            or (exit_code == 0 and (not passed or failures)) or (exit_code == 1 and not failures)):
        raise ValueError('server runner did not finish assertions')
    return failures


def xunit_server_assertion_failures(raw_trx: str, exit_code: int, test_method: str | None = None) -> list[str]:
    if type(exit_code) is not int or exit_code not in (0, 1):
        raise ValueError('server xUnit runner exited abnormally')

    namespace = {'t': 'http://microsoft.com/schemas/VisualStudio/TeamTest/2010'}
    try:
        run = ET.fromstring(raw_trx)
    except ET.ParseError as error:
        raise ValueError('server xUnit TRX is unreadable') from error

    summaries = run.findall('t:ResultSummary', namespace)
    counters = run.findall('t:ResultSummary/t:Counters', namespace)
    rows = run.findall('t:Results/t:UnitTestResult', namespace)
    if (run.tag != '{' + namespace['t'] + '}TestRun' or len(summaries) != 1 or len(counters) != 1
            or not rows or summaries[0].get('outcome') != ('Completed' if exit_code == 0 else 'Failed')):
        raise ValueError('server xUnit TRX did not finish')

    names = [row.get('testName', '') for row in rows]
    if (any(not name.strip() for name in names) or len(set(names)) != len(rows)
            or any(row.get('outcome') not in ('Passed', 'Failed') for row in rows)):
        raise ValueError('server xUnit TRX has incomplete or duplicate results')
    failed = [row for row in rows if row.get('outcome') == 'Failed']
    required = dict(total=len(rows), executed=len(rows), passed=len(rows)-len(failed), failed=len(failed))
    counts = counters[0].attrib
    if (any(counts.get(key) != str(value) for key,value in required.items())
            or any(value != '0' for key,value in counts.items() if key not in required)
            or bool(failed) != (exit_code == 1)):
        raise ValueError('server xUnit TRX counters do not match the results')

    if test_method is not None:
        test_id = rows[0].get('testId')
        methods = [test.find('t:TestMethod', namespace) for test in run.findall('t:TestDefinitions/t:UnitTest', namespace)
                   if test_id and test.get('id') == test_id]
        if (len(rows) != 1 or len(methods) != 1 or methods[0] is None
                or methods[0].get('className', '') + '.' + methods[0].get('name', '') != test_method):
            raise ValueError('server xUnit TRX did not run the selected test method')

    for row in failed:
        message = row.findtext('t:Output/t:ErrorInfo/t:Message', '', namespace)
        stack = row.findtext('t:Output/t:ErrorInfo/t:StackTrace', '', namespace)
        if not stack.strip() or not re.match(r'Assert\.[A-Za-z][A-Za-z0-9]*\(\) Failure(?=[:\r\n]|$)', message):
            raise ValueError('server xUnit failed outside an assertion')
    return [row.get('testName') for row in failed]


def assertion_failures(log: str,suite: str) -> list[str]:
    if suite=='unit':
        # Each TAP result owns only the immediately following YAML diagnostic at
        # its indentation level. Never borrow an assertion from another result.
        # The paired reporter can write its column-zero side-channel between a
        # TAP result and its YAML. Remove only those lines from the TAP view;
        # parse the structured events separately from the original log below.
        tap_log=re.sub(r'^VF_MUTATION_ASSERTION [^\r\n]*(?:\r?\n|$)','',log,flags=re.M)
        result_re=re.compile(r'^(?P<indent> *)not ok \d+ - (?P<name>[^\r\n]+)$',re.M)
        # Node's TAP reporter escapes backslashes and hash routes in names.
        rows=[(row,re.sub(r'\\([\\#])',r'\1',row.group('name'))) for row in result_re.finditer(tap_log)]
        names=[];eligible=set()
        for row,name in rows:
            depth=len(row.group('indent'))+2
            remaining=tap_log[row.end():]
            opening=re.match(r'\r?\n {N}---\s*\r?\n'.replace('{N}','{'+str(depth)+'}'),remaining)
            if not opening:continue
            body_start=opening.end()
            end_re=re.compile(r'^ {N}\.\.\.\s*$'.replace('{N}','{'+str(depth)+'}'),re.M)
            closing=end_re.search(remaining,body_start)
            if not closing:continue
            body=remaining[body_start:closing.start()]
            # Diagnostics are bounded by their own terminator; reject malformed
            # blocks containing a sibling or ancestor result/subtest header.
            boundary=re.compile(r'^( {0,N})(?:not ok \d+ - |ok \d+ - |# Subtest:)'.replace('N',str(len(row.group('indent')))),re.M)
            if boundary.search(body):continue
            parent_re=re.compile(r'^ {N}failureType:\s*[\'\"]?subtestsFailed[\'\"]?\s*$'.replace('{N}','{'+str(depth)+'}'),re.M)
            if parent_re.search(body):continue
            # Fallback is only for assertion metadata omitted by serialization.
            # Explicit infrastructure or lifecycle failures contradict that proof.
            def own_field(key):
                prefix=re.compile(r'^ {N}'.replace('{N}','{'+str(depth)+'}')+re.escape(key)+r':\s*(.*?)\s*$',re.M)
                matches=prefix.findall(body)
                return None if not matches else matches[0].strip().strip("'\"") if len(matches)==1 else ''
            failure_type=own_field('failureType');code=own_field('code')
            if failure_type in (None,'testCodeFailure') and code=='ERR_ASSERTION':names.append(name)
            if failure_type in (None,'testCodeFailure') and code in (None,'ERR_TEST_FAILURE','ERR_ASSERTION'):
                eligible.add(name)
        # Circular metadata can make TAP omit the assertion code. The paired
        # reporter emits only real testCodeFailure/ERR_ASSERTION events; require
        # one unambiguous failing TAP result with the same name as that event.
        counts=Counter(name for _,name in rows)
        events={}
        for encoded in re.findall(r'^VF_MUTATION_ASSERTION (.+)$',log,re.M):
            try:
                event=json.loads(encoded);name=event.get('name')
                if isinstance(name,str):events.setdefault(name,[]).append(event)
            except (ValueError,AttributeError,TypeError):continue
        for name,matching in events.items():
            if len(matching)==1 and matching[0].get('code')=='ERR_ASSERTION' and counts.get(name)==1 and name in eligible:
                names.append(name)
        return list(dict.fromkeys(names))
    return re.findall(r'^(?:FAIL |FAIL: )(.+)$',log,re.M)


def control_counts(root: Path, proof: dict) -> tuple[dict,list[str]]:
    expected=expected_control_ids(root);caught=set();errors=[]
    manifests={}
    for path in (root/'tools/controls').rglob('*.json'):
        manifest=json.loads(path.read_text(encoding='utf-8'))
        if retired_control_manifest(root,path,manifest):continue
        if isinstance(manifest,dict) and {'id','suite','before','file'}<=manifest.keys():manifests[manifest['id']]=manifest
    for test in records(proof):
        control=test.get('control')
        if control not in expected:
            if control is not None:errors.append('Unknown known-broken control: '+str(control))
            continue
        names=test.get('caught_by')
        if test.get('passed') is not True or not isinstance(names,list) or not names or any(not isinstance(name,str) or not name for name in names):
            errors.append('Control lacks a named assertion kill: '+control);continue
        try:
            path=confined(root,test['log'])
            if not path.is_file() or sha256(path)!=test['logSha256']:raise ValueError('stale log')
            log=path.read_text(encoding='utf-8')
            manifest=manifests.get(control,{})
            suite=manifest.get('suite','server')
            if suite=='server' and 'xunit_test' in manifest:
                method=manifest['xunit_test']
                if not isinstance(method,str) or not method:raise ValueError('invalid xUnit selector')
                failures=xunit_server_assertion_failures(log,test.get('exit_code'),method)
                pattern=manifest.get('failure_pattern','')
                if any(name not in failures or not re.search(pattern,name) for name in names):raise ValueError('named xUnit assertion absent')
            else:
                failures=server_assertion_failures(log,test.get('exit_code')) if suite=='server' else assertion_failures(log,suite)
                if any(not any(failure==name or failure.startswith(name+' ') for failure in failures) for name in names):raise ValueError('named failure absent from log')
        except (KeyError,ValueError,OSError,TypeError):errors.append('Control assertion log is missing, changed or does not contain its claimed failure: '+control);continue
        if control in caught:errors.append('Duplicate control cannot inflate completion: '+control)
        caught.add(control)
    missing=expected-caught
    if missing:errors.append('Known-broken controls not caught: '+', '.join(sorted(missing)))
    if proof.get('controls_caught') is not None and proof['controls_caught']!=len(caught):errors.append('Claimed control count disagrees with actual assertion kills')
    if proof.get('controls_total') is not None and proof['controls_total']!=len(expected):errors.append('Control denominator omits required patches')
    return {'controls_total':len(expected),'controls_caught':len(caught),'controls_not_caught':sorted(missing)},errors


def derive_counts(root: Path, proofs: dict, level: int) -> tuple[dict,list[str]]:
    summary,errors=journey_counts(proofs.get('rig',{}),level,root)
    if level>=2:
        values,issues=fault_counts(root,proofs.get('faults',{}),level);summary.update(values);errors+=issues
        values,issues=control_counts(root,proofs.get('controls',{}));summary.update(values);errors+=issues
    return summary,errors


def validate_level_counts(root: Path, level_receipt: dict, level: int) -> list[str]:
    proofs={};errors=[]
    lanes=level_receipt.get('lanes',{})
    if not isinstance(lanes,dict):return ['Missing concrete lane references for completion counts']
    for lane in ['rig','faults','controls'] if level>=2 else ['rig']:
        lane_record=lanes.get(lane,{})
        references=lane_record.get('evidence',[]) if isinstance(lane_record,dict) else []
        if not isinstance(references,list) or len(references)!=1:errors.append('Completion lane requires one concrete receipt: '+lane);continue
        try:
            proof=json.loads(confined(root,references[0]).read_text(encoding='utf-8'))
            if not isinstance(proof,dict):raise ValueError('lane must be an object')
            proofs[lane]=proof
        except (ValueError,TypeError,OSError):errors.append('Cannot read completion lane: '+lane)
    try:derived,issues=derive_counts(root,proofs,level);errors+=issues
    except (ValueError,TypeError,KeyError,AttributeError,OSError) as error:return errors+['Invalid raw completion evidence: '+str(error)]
    for field in ['journey_repetitions']+(['fault_conditions','controls_total','controls_caught'] if level>=2 else []):
        if level_receipt.get(field)!=derived.get(field):errors.append('Top-level completion count lacks matching named executions: '+field)
    return errors

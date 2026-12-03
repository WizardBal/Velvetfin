"""Independently validate the actual J11 phase observations for one environment."""
from __future__ import annotations

def norm(value):
    return str(value or '').replace('-', '').lower()

def errors(observation, environment, expected_restricted=None):
    failures=[]
    def need(condition,message):
        if not condition: failures.append(message)
    try:
        proof=observation['hiddenLibraryProof'];actual=observation['environment']
        need(all(actual.get(k)==environment.get(k) for k in ('engine','layout')),'J11 foreign browser environment')
        actor=(observation['setup']['bootstrap']['userId']);need(bool(norm(actor)) and norm(actor)==norm(proof['identity']),'J11 actor differs from initial native session')
        restricted=observation['restrictedEvidence'];restricted_proof=restricted['proof'];restricted_setup=restricted['setup'];restricted_raw=restricted['rawDiagnostics']
        restricted_id=norm(restricted_proof['identity']);need(bool(expected_restricted) and restricted_id==norm(expected_restricted) and restricted_id==norm(restricted_setup['bootstrap']['userId']) and restricted_id!=norm(actor),'J11 restricted actor is not the owned one-library session')
        need(restricted_setup.get('passed') is True and restricted.get('unexpected')==[] and isinstance(restricted_raw,dict),'J11 restricted actor diagnostics are incomplete')
        permitted={norm(value) for value in restricted_proof['allowed']+restricted_proof['views']}
        need(len(restricted_proof['views'])==1 and bool(restricted_proof['rendered']) and all(norm(value) in permitted for value in restricted_proof['rendered']),'J11 restricted actual home or server authorization missing')
        libraries=proof['libraries'];need(isinstance(libraries,list),'J11 library inventory missing')
        ids=[norm(lib['id']) for lib in libraries];need(all(ids) and len(ids)==len(set(ids)),'J11 duplicate or invalid library identity')
        def oracle(hidden):
            excluded=set();allowed=set();hidden={norm(x) for x in hidden}
            for lib in libraries:
                values={norm(item['id']) for item in lib['items']};need('' not in values,'J11 invalid inventory item')
                (excluded if norm(lib['id']) in hidden else allowed).update(values)
            return allowed,excluded-allowed
        if actual['layout']=='tv':
            tv=proof['tvNative'];allowed,_=oracle([]);allowed.update(ids)
            need(proof['scope']['tv'] is True and tv['custom']==0 and all(norm(x) in allowed for x in tv['native']),'J11 TV native preservation or authorization missing')
            need(any('not offered' in x for x in proof['coverageGaps']),'J11 TV custom scope missing')
            return failures
        initial=proof['initial'];expected_initial=(initial['prefs'].get('libsHidden','').split(',') if initial['prefs'].get('libsCustom')=='1' else initial['defaultHidden'].split(','));expected_initial=[x for x in expected_initial if x]
        phases=proof['phases'];need([p['name'] for p in phases]==['configured','admin-default','personal','follow-default'],'J11 required phase sequence is incomplete')
        if len(phases)!=4:return failures
        default=proof['adminDefaultReadback'];default_ids=[norm(x) for x in default['userSettings']]
        need(len(default_ids)==1 and norm(default['configuration'])==default_ids[0] and default_ids[0] in ids,'J11 admin default readback differs')
        personal=phases[2]['prefs'];personal_ids=[norm(x) for x in personal.get('libsHidden','').split(',') if x]
        need(personal.get('libsCustom')=='1' and len(personal_ids)==1 and personal_ids[0] in ids and personal_ids!=default_ids,'J11 personal readback differs')
        need(phases[1]['prefs'].get('libsCustom')!='1' and phases[3]['prefs'].get('libsCustom')!='1','J11 default-following readback differs')
        behaviours=observation.get('behaviorIds')
        scope=proof.get('settingsPolicy')
        if not isinstance(scope,dict):
            failures.append('J11 settings policy evidence missing')
        else:
            def settings_ids(field):
                values=scope.get(field)
                return [norm(value) for value in values] if isinstance(values,list) and all(isinstance(value,str) for value in values) else None
            elapsed=scope.get('elapsedMs')
            need(settings_ids('before')==default_ids and settings_ids('restricted')==[] and settings_ids('restored')==default_ids,
                 'J11 settings policy did not omit and restore the exact default library')
            need(settings_ids('restrictedViews')==personal_ids and scope.get('adminUnchanged') is True,
                 'J11 settings policy lacks isolation or the native folder restriction')
            need(type(elapsed) in (int,float) and 0<=elapsed<300000,'J11 settings policy was not checked inside the warm cache window')
            warm=scope.get('warmRestricted')
            warm_declared=isinstance(behaviours,list) and 'VF-0350' in behaviours
            if warm_declared or 'warmRestricted' in scope:
                repeated=warm if isinstance(warm,dict) else {}
                first,repeat=repeated.get('first'),repeated.get('repeat')
                before,after=repeated.get('policyBefore'),repeated.get('policyAfter')
                enabled=before.get('EnabledFolders') if isinstance(before,dict) else None
                need(warm_declared and isinstance(first,dict) and first==repeat and first.get('defaultHidden')==[],
                     'J11 warm restricted Settings reads are missing or disagree')
                need(isinstance(before,dict) and before==after and before.get('EnableAllFolders') is False and
                     isinstance(enabled,list) and all(isinstance(item,str) for item in enabled) and
                     [norm(item) for item in enabled]==personal_ids,'J11 warm restricted Settings native policy changed or is unproven')
        need(isinstance(behaviours,list) and all(value in behaviours for value in ('VF-0018','VF-0471')),
             'J11 settings policy behavior IDs missing')
        def check_observations(entries,hidden,label,required):
            allowed,forbidden=oracle(hidden)
            if required:need(bool(forbidden) and bool(allowed),'J11 '+label+' lacks exclusive hidden and visible server media')
            home=[x for x in entries if x.get('surface')=='home'];hovers=[x for x in entries if x.get('surface')=='hover'];feeds=[x for x in entries if x.get('surface')=='feed']
            need(len(home)==1 and len(hovers)==1,'J11 '+label+' home or hover observation missing')
            if required:need(bool(feeds) and bool(home and home[0].get('items')),'J11 '+label+' lacks observed media or feed')
            for feed in feeds:
                pages=feed.get('pagesObserved');need(isinstance(pages,list) and 1<=len(pages)<=2 and all(isinstance(page,list) for page in pages) and feed.get('items')==[item for page in pages for item in page] and type(feed.get('continuation')) is bool,'J11 '+label+' bounded feed observations missing')
            if home and hovers:
                read=home[0].get('homeRead') or {};reads=read.get('reads') or []
                need(read.get('activeRoots')==1 and read.get('skeletons')==0 and isinstance(read.get('timeOrigin'),(int,float)) and read['timeOrigin']>0,'J11 '+label+' current settled home missing')
                need(any('/Velvetfin/Settings' in row.get('url','') and row.get('status')==200 for row in reads) and any('/DisplayPreferences/velvetfin' in row.get('url','') and row.get('status')==200 for row in reads),'J11 '+label+' fresh settings/preferences reads missing')
                pointer=home[0].get('pointer',{}).get('fineHover');need(type(pointer) is bool,'J11 '+label+' pointer capability missing')
                hover=hovers[0]
                if required and str(actual['layout']).startswith('desktop'):need(pointer is True,'J11 '+label+' desktop fine-pointer capability missing')
                if pointer and required:need(bool(hover.get('cardId')) and norm(hover.get('cardId')) in allowed and norm(hover.get('cardId'))==norm(hover.get('popupId')) and any(norm(item.get('id'))==norm(hover.get('cardId')) for item in hover.get('items',[])),'J11 '+label+' actual fine-pointer hover missing')
                if pointer is False:need(hover.get('offered') is False and hover.get('reason')=='Browser reports no fine hover pointer','J11 '+label+' unavailable hover lacks capability evidence')
            for entry in entries:
                for item in entry.get('items',[]):need(norm(item.get('id')) in allowed and norm(item.get('id')) not in forbidden,'J11 '+label+' exposes hidden or unauthorized media')
            return allowed,forbidden
        for index,hidden in enumerate([expected_initial,default_ids,personal_ids,default_ids]):
            phase=phases[index];allowed,forbidden=check_observations(phase['observations'],hidden,phase['name'],index>0)
            need(set(phase['oracle']['allowed'])==allowed and set(phase['oracle']['forbidden'])==forbidden and set(phase['oracle']['hidden'])=={norm(x) for x in hidden},'J11 '+phase['name']+' server inventory oracle differs')
        restored=proof['restored'];need(norm(restored['identity'])==norm(actor) and restored['defaultHidden']==initial['defaultHidden'] and restored['prefs']==initial['prefs'],'J11 restore readback or actor differs')
        check_observations(restored['observations'],expected_initial,'restored',False)
        origins=[p['observations'][0]['homeRead']['timeOrigin'] for p in phases]+[restored['observations'][0]['homeRead']['timeOrigin']]
        need(len(origins)==len(set(origins)),'J11 phases reused a stale home document')
        search=proof['nativeSearch'];need('#/search' in search['url'] and search['customHomeOrFeed']==0,'J11 native search scope differs')
    except (TypeError,ValueError,KeyError,AttributeError,IndexError):failures.append('J11 required raw phase, inventory, scope or restoration evidence malformed')
    return failures

def coverage_gaps(tests, required):
    """Require each J11 environment/repetition from passed, independently checked records."""
    seen=set()
    for test in tests:
        if test.get('journey')!='J-11' or test.get('passed') is not True:continue
        env=test.get('environment') or {}
        seen.add((str(env.get('server','')),env.get('engine'),env.get('layout'),'J-11',test.get('repetition')))
    missing=set(required)-seen
    return ['J11 missing independently checked required environment/repetition: '+str(value) for value in sorted(missing)]

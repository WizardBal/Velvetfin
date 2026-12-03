const { within } = require('../../tools/test_support.cjs');
const {test}=require('node:test'),assert=require('node:assert/strict');
const {runtime}=require('../../tools/dom_runtime.cjs');
// The real-server VF-0220 repro holds the actual because-history response,
// changes the native account, then delivers that old successful response.
for(const change of ['user','client','server'])test('VF-0220 stale Because history cannot issue Similar under a changed '+change,async t=>{
 const f=await runtime(t);await f.PrivateSettings.load();let release,entered;
 const pending=new Promise(resolve=>release=resolve),started=new Promise(resolve=>entered=resolve),requests=[];
 const original=f.client.getJSON;
 f.client.getJSON=url=>{const parsed=new URL(url);requests.push({url,path:parsed.pathname,uid:parsed.searchParams.get('userId')});if(parsed.pathname==='/Items'&&parsed.searchParams.get('Fields')==='SeriesName'){entered();return pending;}if(parsed.pathname.endsWith('/Similar'))return Promise.resolve({Items:[]});return original(url)};
 const before=f.Data.because(120);await within(started, 10000, 'Waiting for started in check_async_ownership.cjs');
 if(change==='user')f.setUser('other');else if(change==='client')f.w.ApiClient={...f.client};else f.client.serverId=()=> 'other-server';
 release({Items:[{Id:'old-private-title',Name:'Old private title',Type:'Movie',UserData:{IsFavorite:true}}]});
 const result=await before;
 assert.deepEqual(requests.filter(request=>request.path.endsWith('/Similar')),[],'a stale old actor must stop before issuing the next request');
 assert.equal(result,null,'stale history cannot seed recommendations for another actor');
});

for(const change of ['user','server'])test('VF-0220 stale Items completion cannot repaint current actor controls after '+change,async t=>{
 const f=await runtime(t);await f.PrivateSettings.load();let release;f.client.getJSON=()=>new Promise(resolve=>release=resolve);
 const pending=f.Data.query({IncludeItemTypes:'Movie'});await Promise.resolve();
 if(change==='user')f.setUser('other');else f.client.serverId=()=> 'other-server';
 const current={Id:'same-title',Name:'Current title',Type:'Movie',UserData:{IsFavorite:true}},button=f.favButton(current,'current');f.document.body.append(button);f.UserState.set(current,{IsFavorite:true});
 release({Items:[{Id:'same-title',Name:'Previous actor response',Type:'Movie',UserData:{IsFavorite:false}}]});
 const items=await pending;
 assert.equal(button.getAttribute('aria-pressed'),'true','stale server data must not overwrite this actor\u2019s successful state');
 assert.equal(items.length,0,'the caller cannot continue from a stale item list');
});

const gate=()=>{let resolve;const promise=new Promise(done=>resolve=done);return{promise,resolve}};

test('M-4 a retired view cannot arm a runtime scheduler job',async t=>{
 const f=await runtime(t),parent=new f.w.AbortController(),view=f.createViewLifetime(parent.signal);
 parent.abort();
 const before=new Set(f.timers.keys()),job=f.createDeferredJob(view.signal);
 let ran=false;
 job.schedule(20,()=>{ran=true;});
 assert.equal(job.pending,false,'a retired view cannot admit a new job');
 assert.deepEqual(new Set(f.timers.keys()),before,'a retired view cannot register another timeout');
 await f.advance(20);
 assert.equal(ran,false);
});

test('M-4 a view created after its session retires cannot wait on the session’s shared response',async t=>{
 const f=await runtime(t),parent=new f.w.AbortController(),response=gate();
 t.after(()=>response.resolve());
 parent.abort();
 const view=f.createViewLifetime(parent.signal);
 assert.equal(view.signal.aborted,true);

 let settled=false;
 const retired=f.waitForView(response.promise,view.signal).then(result=>{settled=true;return result;});
 const active=f.waitForView(response.promise,new f.w.AbortController().signal);
 await f.flush();
 assert.equal(settled,true,'a late view must settle before the native response');
 assert.equal(await retired,undefined);
 const envelope={Items:[f.movies[0]]};
 response.resolve(envelope);
 assert.equal(await active,envelope);
});

function pauseMethod(object,name,response,{accept=()=>true,fallback=()=>[]}={}){
 const held=gate(),entered=gate(),calls=[];let used=false;
 object[name]=(...args)=>{calls.push(args);if(!used&&accept(...args)){used=true;entered.resolve();return held.promise}return Promise.resolve(fallback(...args))};
 return{entered:entered.promise,calls,resume:()=>held.resolve(response)};
}
const emptyPage=result=>{assert.equal(result.items.length,0);assert.equal(result.done,true);assert.equal(result.next,17)};
const scenarios=[];
test('a synchronous account switch during hidden preference lookup stops a row request',async t=>{
 const f=await runtime(t);await f.PrivateSettings.load();f.Visibility.ready=async()=>{};f.Visibility.hidden=()=>{f.setUser('other');return [];};let queries=0;f.Data.query=async()=>{queries++;return[]};assert.equal((await f.Data.items({Limit:4})).length,0);assert.equal(queries,0);
});
for(const method of ['items','page','hero','continueWatching','recent','genreList'])scenarios.push({name:method+' stops after awaited visibility readiness',build(f){const hold=pauseMethod(f.Visibility,'ready',undefined);let queries=0;f.Data.query=async()=>{queries++;return[]};const baseline=f.requests.length;const args=method==='items'?[{Limit:4}]:method==='page'?[{},17,4]:[];return{...hold,pending:f.Data[method](...args),check(result){assert.equal(queries,0);assert.equal(f.requests.length,baseline);if(method==='page')emptyPage(result);else assert.equal(result.length,0)}}}});
for(const method of ['items','page','genreList'])scenarios.push({name:method+' stops after actual getViews visibility preparation',build(f){f.Prefs.values.libsHidden=['hidden'];f.Visibility.ready=async()=>{};f.Visibility.builtAt=f.w.Date.now();const hold=pauseMethod(f.Visibility,'getViews',[{Id:'visible',CollectionType:'movies'}]);let queries=0;f.Data.query=async()=>{queries++;return[]};const baseline=f.requests.length;return{...hold,pending:method==='items'?f.Data.items({Limit:4}):method==='page'?f.Data.page({},17,4):f.Data.genreList(),check(result){assert.equal(queries,0);assert.equal(f.requests.length,baseline);if(method==='page')emptyPage(result);else assert.equal(result.length,0)}}}});
scenarios.push({name:'items stops after its visible-membership verification wait',build(f){f.Prefs.values.libsHidden=['hidden'];f.Visibility.index=new f.w.Set(['hidden']);f.Visibility.builtAt=f.w.Date.now();f.Visibility.ready=async()=>{};f.Visibility.visibleLibsFor=async()=>[{Id:'one'},{Id:'two'},{Id:'three'}];const hold=pauseMethod(f.Visibility,'verified',[{Id:'unindexed'}]);let queries=0;f.Data.query=async()=>{queries++;return[{Id:'unindexed'}]};return{...hold,pending:f.Data.items({Limit:4}),check(result){assert.equal(queries,1);assert.equal(result.length,0)}}}});
for(const method of ['items','page'])for(const mode of ['parents','unknown-explicit-parent'])scenarios.push({name:method+' stops after awaited '+mode+' selection',build(f){f.Prefs.values.libsHidden=mode==='parents'?['hidden']:[];f.Visibility.ready=async()=>{};f.Visibility.builtAt=f.w.Date.now();if(mode!=='parents')f.Visibility.unknown.add('hidden');const hold=pauseMethod(f.Visibility,'visibleLibsFor',[{Id:'visible'},{Id:'second'},{Id:'third'}]);let queries=0;f.Data.query=async()=>{queries++;return[]};const baseline=f.requests.length,params=mode==='parents'?{}:{ParentId:'visible'};return{...hold,pending:method==='items'?f.Data.items(params):f.Data.page(params,17,4),check(result){assert.equal(queries,0);assert.equal(f.requests.length,baseline);if(method==='page')emptyPage(result);else assert.equal(result.length,0)}}}});
for(const method of ['items','page'])scenarios.push({name:method+' discards a completed old-account media read',build(f){f.Prefs.values.libsHidden=['hidden'];f.Visibility.ready=async()=>{};f.Visibility.builtAt=f.w.Date.now();f.Visibility.visibleLibsFor=async()=>[{Id:'one'},{Id:'two'}];const hold=pauseMethod(f.Data,'query',[{Id:'old-parent-item',Type:'Movie'}],{fallback:()=>[{Id:'old-second',Type:'Movie'}]});return{...hold,pending:method==='items'?f.Data.items({Limit:4}):f.Data.page({},17,4,null),check(result){if(method==='items')assert.equal(result.length,0);else emptyPage(result)}}}});
scenarios.push({name:'items discards a direct query completion',build(f){const hold=pauseMethod(f.Data,'query',[{Id:'old-item',Type:'Movie'}]);return{...hold,pending:f.Data.items({Limit:4}),check(result){assert.equal(result.length,0)}}}});
for(const method of ['items','pageFiltered','allServiceTitles'])scenarios.push({name:method+' cannot dispatch another server page from an old response',build(f){f.Prefs.values.libsHidden=['hidden'];f.Visibility.ready=async()=>{};f.Visibility.builtAt=f.w.Date.now();f.Visibility.visibleLibsFor=async()=>[{Id:'one'},{Id:'two'},{Id:'three'}];f.Visibility.index=new f.w.Set(['hidden']);const hold=pauseMethod(f.Data,method==='allServiceTitles'?'items':'query',Array.from({length:method==='allServiceTitles'?1000:method==='pageFiltered'?100:20},()=>({Id:'hidden'})));return{...hold,pending:method==='items'?f.Data.items({Limit:4}):method==='pageFiltered'?f.Data.pageFiltered({},17,4):f.Data.allServiceTitles(),check(result){assert.equal(hold.calls.length,1,'no subsequent request may use the new actor');if(method==='pageFiltered')emptyPage(result);else assert.equal(result.length,0)}}}});
scenarios.push({name:'page discards its completed raw HTTP envelope',build(f){const hold=pauseMethod(f.client,'getJSON',{Items:[{Id:'old-item'}],TotalRecordCount:100});return{...hold,pending:f.Data.page({},17,4),check:emptyPage}}});
for(const stage of ['episode-page','series-id-join','series-response'])scenarios.push({name:'recent stops at '+stage+' continuation',build(f){const episode={Id:'old-episode',Type:'Episode',SeriesId:'old-series',PremiereDate:'2026-10-01'};let joins=0;let hold;
 if(stage==='series-response'){f.Data.items=async query=>query.IncludeItemTypes==='Episode'?[episode]:[];hold=pauseMethod(f.Data,'query',[{Id:'old-series',Type:'Series'}]);}
 else{hold=pauseMethod(f.Data,'items',stage==='episode-page'?Array.from({length:200},()=>episode):[episode],{accept:query=>query.IncludeItemTypes==='Episode'});f.Data.query=async()=>{joins++;return[{Id:'old-series',Type:'Series'}]};}
 return{...hold,pending:f.Data.recent(stage==='episode-page'?undefined:{episodes:2}),check(result){assert.equal(result.length,0);assert.equal(joins,0);if(stage==='episode-page')assert.equal(hold.calls.filter(args=>args[0].IncludeItemTypes==='Episode').length,1)}}}});
for(const stage of ['collection-search','collection-items','favorites-empty','tag-empty','fallback-response'])scenarios.push({name:'hero stops at '+stage+' before fallback or old collection continuation',build(f){f.CFG.heroCollection='Personal';f.CFG.heroTag='Personal';let items=0,query=0,hold;
 if(stage==='collection-search'){hold=pauseMethod(f.Data,'query',[{Id:'old-collection',Name:'Personal'}]);f.Data.items=async()=>{items++;return[]};}
 else if(stage==='collection-items'){f.Data.query=async params=>{query++;if(query===1)return[{Id:'old-collection',Name:'Personal'}];return holdWait.promise};const holdWait=gate(),entered=gate();const original=f.Data.query;f.Data.query=params=>{if(query===1)entered.resolve();return original(params)};hold={entered:entered.promise,resume:()=>holdWait.resolve([f.movies[0]])};f.Data.items=async()=>{items++;return[]};}
 else{if(stage==='fallback-response')f.CFG.heroTag='';hold=pauseMethod(f.Data,'items',stage==='fallback-response'?[f.movies[0]]:[]);}
 return{...hold,pending:f.Data.hero(stage.startsWith('collection')?'collection':stage==='favorites-empty'?'favorites':'tag'),check(result){assert.equal(result.length,0);if(stage==='collection-search')assert.equal(hold.calls.length,1);if(stage==='collection-items')assert.equal(query,2);if(stage.startsWith('collection'))assert.equal(items,0);else assert.equal(hold.calls.length,1);assert.equal(f.HeroSeen.read('other').length,0)}}}});
scenarios.push({name:'genre metadata cannot replace current actor cache',build(f){f.Visibility.ready=async()=>{};f.Visibility.visibleLibsFor=async()=>[{Id:'library'}];f.Data.items=async()=>[];const hold=pauseMethod(f.client,'getJSON',{Items:[{Id:'old-genre',Name:'Old genre'}]});return{...hold,pending:f.Data.genreList(),check(result){assert.equal(result.length,0);assert(!f.Data.genreIds.has('Old genre'))}}}});
scenarios.push({name:'genreId cannot return an ID after awaited metadata ownership changes',build(f){f.Data.genreIds.set('Old genre','old-genre');f.Data.genresFor=null;const hold=pauseMethod(f.Data,'genreList',[]);return{...hold,pending:f.Data.genreId('Old genre'),check(result){assert.equal(result,null)}}}});
scenarios.push({name:'genre cannot dispatch Items after its ID lookup changes actor',build(f){const hold=pauseMethod(f.Data,'genreId','old-genre');let calls=0;f.Data.items=async()=>{calls++;return[]};return{...hold,pending:f.Data.genre('Old genre'),check(result){assert.equal(calls,0);assert.equal(result.length,0)}}}});
for(const method of ['continueWatching','nextUpFor'])scenarios.push({name:method+' drops completed old episode envelopes',build(f){const hold=pauseMethod(f.client,'getJSON',{Items:[{Id:'old-episode',Type:'Episode',SeriesId:'old-show'}]},{fallback:()=>({Items:[]})});return{...hold,pending:f.Data[method](method==='nextUpFor'?'old-show':undefined),check(result){if(method==='nextUpFor')assert.equal(result,null);else assert.equal(result.length,0)}}}});
scenarios.push({name:'because drops completed Similar response and its old watched-title label',build(f){f.Data.items=async()=>[{Id:'old-private-title',Name:'Private history',Type:'Movie'}];const hold=pauseMethod(f.client,'getJSON',{Items:[{Id:'old-similar',Type:'Movie'}]});return{...hold,pending:f.Data.because(120),check(result){assert.equal(result,null)}}}});
// Runs beyond the server run. Each is the only test that fails when its guard skips that one field.
const alsoRun={
 'items stops after awaited visibility readiness':['user','client'],
 'page stops after awaited visibility readiness':['user','client'],
 'hero stops after awaited visibility readiness':['client'],
 'continueWatching stops after awaited visibility readiness':['user','client'],
 'recent stops after awaited visibility readiness':['client'],
 'genreList stops after awaited visibility readiness':['user','client'],
 'page stops after actual getViews visibility preparation':['user','client'],
 'items stops after its visible-membership verification wait':['user','client'],
 'items stops after awaited parents selection':['user','client'],
 'items stops after awaited unknown-explicit-parent selection':['user','client'],
 'page stops after awaited unknown-explicit-parent selection':['user','client'],
 'items cannot dispatch another server page from an old response':['client'],
 'pageFiltered cannot dispatch another server page from an old response':['client'],
 'allServiceTitles cannot dispatch another server page from an old response':['client'],
 'page discards its completed raw HTTP envelope':['user','client'],
 'recent stops at episode-page continuation':['client'],
 'recent stops at series-response continuation':['user','client'],
 'hero stops at collection-search before fallback or old collection continuation':['user','client'],
 'hero stops at collection-items before fallback or old collection continuation':['user','client'],
 'hero stops at favorites-empty before fallback or old collection continuation':['user','client'],
 'hero stops at fallback-response before fallback or old collection continuation':['user','client'],
 'genreId cannot return an ID after awaited metadata ownership changes':['user','client'],
 'genre cannot dispatch Items after its ID lookup changes actor':['user','client'],
 'continueWatching drops completed old episode envelopes':['user','client'],
 'because drops completed Similar response and its old watched-title label':['user','client'],
};
for(const scenario of scenarios)for(const change of [...(alsoRun[scenario.name]||[]),'server'])test('VF-0220 '+scenario.name+'; actor change='+change,async t=>{
 const f=await runtime(t);await f.PrivateSettings.load();const proof=scenario.build(f);await within(proof.entered, 10000, 'Waiting for proof.entered in check_async_ownership.cjs');
 if(change==='user')f.setUser('other');else if(change==='client')f.w.ApiClient={...f.client};else f.client.serverId=()=> 'other-server';
 proof.resume();const result=await proof.pending;proof.check(result);
});

test('VF-0220 unavailable startup API and a missing server method have stable null server scope',async t=>{
 const f=await runtime(t);const client=f.client;delete client.serverId;
 const incomplete=f.Data.scope();assert.equal(incomplete.client,client);assert.equal(incomplete.uid,'viewer');assert.equal(incomplete.server,null);assert(f.Data.sessionLifetime.isActive(incomplete));
 f.w.ApiClient=null;const absent=f.Data.scope();assert.equal(absent.client,null);assert.equal(absent.uid,null);assert.equal(absent.server,null);assert(!f.Data.sessionLifetime.isActive(incomplete));assert(f.Data.sessionLifetime.isActive(absent));
});
for(const [method,wait]of [['items',2],['page',2]])for(const change of ['user','client','server'])test('VF-0220 '+method+' stops on visibility preparation wait '+wait+'; actor change='+change,async t=>{
 const f=await runtime(t);await f.PrivateSettings.load();f.Prefs.values.libsHidden=['hidden'];f.Visibility.builtAt=method==='items'?0:f.w.Date.now();
 const held=gate(),entered=gate();let calls=0,queries=0,views=0;f.Visibility.ready=()=>++calls===wait?(entered.resolve(),held.promise):Promise.resolve();f.Visibility.visibleLibsFor=async()=>{views++;return[{Id:'visible'}]};f.Data.query=async()=>{queries++;return[]};
 const pending=method==='items'?f.Data.items({Limit:4}):f.Data.page({},17,4);await within(entered.promise, 10000, 'Waiting for entered.promise in check_async_ownership.cjs');
 if(change==='user')f.setUser('other');else if(change==='client')f.w.ApiClient={...f.client};else f.client.serverId=()=> 'other-server';held.resolve();
 const result=await pending;assert.equal(queries,0);assert.equal(views,0);if(method==='page')emptyPage(result);else assert.equal(result.length,0);
});
test('VF-0220 an unchanged actor may page an explicitly authorized parent while another hidden index is unavailable',async t=>{
 const f=await runtime(t);await f.PrivateSettings.load();f.Visibility.ready=async()=>{};f.Prefs.values.libsHidden=['hidden'];f.Visibility.unknown.add('hidden');f.Visibility.visibleLibsFor=async()=>[{Id:'visible'}];let queries=0;
 f.client.getJSON=async url=>{queries++;const query=new URL(url).searchParams;assert.equal(query.get('ParentId'),'visible');assert.equal(query.get('userId'),'viewer');return {Items:[{Id:'allowed'}],TotalRecordCount:1}};
 const result=await f.Data.page({ParentId:'visible'},0,4);assert.equal(queries,1);assert.equal(result.items[0].Id,'allowed');assert.equal(result.done,true);assert.equal(result.next,1);
});

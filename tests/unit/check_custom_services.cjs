const { within } = require('../../tools/test_support.cjs');
const {test}=require('node:test'),assert=require('node:assert/strict');
const {runtime}=require('../../tools/dom_runtime.cjs');
const ids=groups=>Object.fromEntries(groups.map(group=>[group.key,Array.from(group.shows,item=>item.Id)]));
const scopeScan=(f,items)=>async scan=>{f.Visibility.captureRevision(scan,f.Data.scope());return items;};
const setting=(f,value)=>{f.Prefs.values.serviceGroups=value;};

test('custom ordering controls groups and fingerprints without changing browse identity',async t=>{
 const f=await runtime(t),custom={'custom-z':{name:'Zed',aliases:['Zed']},'custom-a':{name:'Alpha',aliases:['Alpha']}};
 f.Data.allServiceTitles=scopeScan(f,[{Id:'z',Tags:['Zed']},{Id:'a',Tags:['Alpha']}]);
 setting(f,{hidden:[],custom});let groups=await f.Services.groups();assert.deepEqual(Array.from(groups,g=>g.key),['custom-a','custom-z']);
 const before=f.Services.fingerprint(),browse=f.BROWSE.resolve('service:custom-a');assert(browse);
 setting(f,{hidden:[],custom,order:['custom-z','custom-a']});assert.notEqual(f.Services.fingerprint(),before);
 groups=await f.Services.groups();assert.deepEqual(Array.from(groups,g=>g.key),['custom-z','custom-a']);assert.deepEqual(Array.from(groups[1].shows,x=>x.Id),['a']);assert(f.BROWSE.resolve('service:custom-a'));
 setting(f,{hidden:['custom-z'],custom,order:['custom-z','custom-a']});groups=await f.Services.groups();assert.deepEqual(Array.from(groups,g=>g.key),['custom-a']);
 setting(f,{hidden:[],custom,order:['custom-z','custom-a']});groups=await f.Services.groups();assert.deepEqual(Array.from(groups,g=>g.key),['custom-z','custom-a']);
});
const serviceField=(f,label)=>f.document.querySelector('.mqx-scrim:not(.is-leaving) [aria-label="'+label+'"]');
const serviceButton=(f,text)=>[...f.document.querySelectorAll('.mqx-scrim:not(.is-leaving) button')].find(button=>button.textContent.trim()===text);
async function serviceEditorPanel(f){await f.Customize.show();const section=f.document.querySelector('[aria-controls="mqx-sec-service-groups"]');if(section.getAttribute('aria-expanded')==='false')section.click();}

test('custom studios and tags group movies and series, overlap, and retain unmatched titles in Other',async t=>{
 const f=await runtime(t);const titles=[
  {Id:'shared',Type:'Series',Studios:[{Name:'Netflix'},{Name:'BBC  One'}],Tags:['bbc   iplayer']},
  {Id:'tagged',Type:'Movie',Studios:[],Tags:['BBC IPLAYER']},
  {Id:'hidden-builtin',Type:'Movie',Studios:[{Name:'HBO'}],Tags:[]},
  {Id:'independent',Type:'Series',Studios:[{Name:'Independent'}],Tags:[]},
  {Id:'no-metadata',Type:'Movie'},
 ];
 setting(f,{hidden:['hbo'],custom:{'custom-bbc':{name:'BBC',aliases:[' BBC One ','BBC iPlayer']}}});f.Data.allServiceTitles=scopeScan(f,titles);
 const groups=await f.Services.groups(),byId=ids(groups);
 assert.deepEqual(byId.netflix,['shared']);assert.deepEqual(byId['custom-bbc'],['shared','tagged']);assert.deepEqual(byId.networks,['independent','no-metadata']);assert(!byId.hbo);
 assert.equal(f.Services.countLabel(1),'1 title');assert.equal(f.Services.countLabel(2),'2 titles');
 const discovered=await f.Services.discover();assert(discovered.studios.includes('BBC One'));assert(discovered.tags.includes('bbc iplayer'));assert(!discovered.tags.includes('BBC IPLAYER'));
});

test('hidden custom and built-in groups stay recognized for Other and stale deep links are rejected',async t=>{
 const f=await runtime(t);setting(f,{hidden:['netflix','custom-bbc'],custom:{'custom-bbc':{name:'BBC',aliases:['BBC']}}});
 f.Data.allServiceTitles=scopeScan(f,[{Id:'a',Type:'Series',Tags:['Netflix']},{Id:'b',Type:'Movie',Tags:['BBC']},{Id:'c',Type:'Movie',Tags:['other']}]);
 assert.deepEqual(ids(await f.Services.groups()),{networks:['c']});assert.equal(f.BROWSE.resolve('service:netflix'),null);assert.equal(f.BROWSE.resolve('service:custom-bbc'),null);
 setting(f,{hidden:[],custom:{'custom-bbc':{name:'BBC',aliases:['BBC']}}});const definition=f.BROWSE.resolve('service:custom-bbc');assert(definition&&definition.types);assert.deepEqual(Array.from(await definition.source.window(),item=>item.Id),['b']);
 setting(f,{hidden:[],custom:{}});assert.equal(f.BROWSE.resolve('service:custom-bbc'),null);await assert.rejects(definition.source.window(),error=>error.name==='VisibilityChangedError');
});

test('service browse rejects a pending result if service choices change while it loads',async t=>{
 const f=await runtime(t),definition=f.BROWSE.resolve('service:netflix');f.Home.cache=null;let release,started;
 const entered=new Promise(resolve=>{started=resolve;});f.Services.groups=()=>new Promise(resolve=>{release=resolve;started();});const pending=definition.source.window();await within(entered, 10000, 'Waiting for entered in check_custom_services.cjs');
 setting(f,{hidden:['netflix'],custom:{}});release([{key:'netflix',shows:[{Id:'stale'}]}]);
 await assert.rejects(pending,error=>error.name==='VisibilityChangedError');
});

for(const surface of ['Home rows','Browse','Home refresh'])test('M-4 retiring '+surface+' releases the shared Services catalog wait',async t=>{
 const f=await runtime(t,{home:true,config:{rows:[]}}),page=f.document.querySelector('#indexPage'),tab=page.querySelector('#homeTab');
 f.Home.unmount(tab);f.Data.hero=async()=>[];f.Services.invalidate();setting(f,{hidden:[],custom:{}});
 f.Prefs.rowsOn=()=>surface==='Home rows'?['services']:[];f.Prefs.serviceStyle=()=> 'rows';
 let begin,resume,scans=0,groupCalls=0,settled=false,reason;
 const entered=new Promise(resolve=>{begin=resolve;}),held=new Promise(resolve=>{resume=resolve;});
 const titles=[{Id:'shared-service-title',Type:'Series',Tags:['Netflix']}],view=new f.w.AbortController();
 f.Data.allServiceTitles=async scan=>{scans++;f.Visibility.captureRevision(scan,f.Data.scope());begin();await held;return titles;};
 const track=pending=>{void pending.then(()=>{settled=true;},error=>{settled=true;reason=error.name;});return pending;};
 const groups=f.Services.groups;
 f.Services.groups=function(...args){groupCalls++;const pending=groups.apply(this,args);return surface==='Home rows'?track(pending):pending;};
 try{
  await f.Home.show(page);
  if(surface==='Browse')track(f.BROWSE.resolve('service:netflix').source.window(view.signal));
  if(surface==='Home refresh')track(f.Services.refreshRows(f.Home.root));
  await within(entered,10000,'Waiting for the shared Services catalog');
  const current=f.Services.catalog();
  if(surface==='Browse')view.abort();else f.Home.unmount(tab);
  await f.flush();const beforeDelivery=settled;
  resume();assert.deepEqual(Array.from((await current).titles,item=>item.Id),['shared-service-title']);await f.flush();
  assert.equal(scans,1,'a current consumer reuses the same catalog');
  assert.equal(beforeDelivery,true,'a retired view stops waiting before the catalog arrives');
  assert.equal(reason,'StaleSessionError');
  assert.equal(f.Services.cache,null,'a retired view does not publish service groups');
  if(surface==='Home refresh')assert.equal(groupCalls,0,'a retired refresh does not start the second grouping step');
  assert.deepEqual(ids(await groups.call(f.Services)),{netflix:['shared-service-title']});
 }finally{resume();}
});

test('small configured service groups render in rows and empty groups remain absent',async t=>{
 const f=await runtime(t);const one={key:'custom-bbc',name:'BBC',shows:[{...f.series[0]}]};const placeholder=f.el('div');f.document.body.append(placeholder);f.Services.render(placeholder,[one],'rows');await f.flush();
 assert(f.document.querySelector('[data-row="svc-custom-bbc"]'));assert(f.document.body.textContent.includes('1 title'));
 setting(f,{hidden:[],custom:{'custom-empty':{name:'Empty',aliases:['no-match']}}});f.Data.allServiceTitles=scopeScan(f,[]);assert.equal((await f.Services.groups()).length,0);
});

test('service metadata scan pages over movies and series without fetching episodes',async t=>{
 const f=await runtime(t),calls=[];f.Data.items=async(params,scan)=>{calls.push(params);return Array.from({length:params.StartIndex===0?1000:params.StartIndex===1000?2:0},(_,i)=>({Id:String(params.StartIndex+i)}));};
 const result=await f.Data.allServiceTitles();assert.equal(result.length,1002);assert.equal(calls.length,2);assert.deepEqual(calls.map(x=>x.StartIndex),[0,1000]);assert(calls.every(x=>x.IncludeItemTypes==='Movie,Series'&&x.Fields.includes('Studios')&&x.Fields.includes('Tags')&&x.Limit===1000));
});

test('service scans fail closed at their result and raw scan limits',async t=>{
 const f=await runtime(t),batch=Array.from({length:1000},(_,i)=>({Id:String(i)}));
 f.Data.items=async()=>batch;
 await assert.rejects(f.Data.allServiceTitles(),/exceeds the supported scan limit/);
 f.Data.items=async(_params,scan)=>{scan.done=false;return [];};
 await assert.rejects(f.Data.allServiceTitles(),/could not advance/);
 f.Data.items=async(_params,scan)=>{scan.done=false;scan.rawStart=1000000;return [];};
 await assert.rejects(f.Data.allServiceTitles(),/exceeds the supported scan limit/);
 let reads=0;f.Data.items=async(_params,scan)=>{scan.done=false;scan.rawStart=++reads;return [];};
 await assert.rejects(f.Data.allServiceTitles(),/exceeds the supported scan limit/);assert.equal(reads,1000);
});

test('service discovery ignores malformed names and malformed stored groups',async t=>{
 const f=await runtime(t);setting(f,{hidden:['custom-empty','unknown'],custom:{
  'custom-null':null,'custom-badname':{name:'',aliases:['x']},'custom-badaliases':{name:'Bad',aliases:null},
  'custom-empty':{name:'Empty',aliases:[null,'  ']},'custom-good':{name:'  BBC  One ',aliases:[' BBC ',null,'bbc']}
 }});
 assert.deepEqual(Array.from(f.Services.settings().custom,g=>g.key),['custom-good']);
 f.Data.allServiceTitles=scopeScan(f,[{Id:'one',Studios:[null,{Name:12},{Name:' BBC '}],Tags:[null,3,'BBC','  bbc  ']}]);
 const detected=await f.Services.discover();assert.deepEqual(Array.from(detected.studios),['BBC']);assert.deepEqual(Array.from(detected.tags),['BBC']);
 assert.deepEqual(ids(await f.Services.groups()),{'custom-good':['one']});
});

test('service discovery is unavailable without an authenticated client',async t=>{
 const f=await runtime(t);f.setUser('');await assert.rejects(f.Services.catalog(),error=>error.name==='VisibilityChangedError');await assert.rejects(f.Services.discover(),error=>error.name==='VisibilityChangedError');
});

test('service discovery retries a transient visibility change once, without crossing accounts',async t=>{
 const f=await runtime(t),scope=f.Data.scope(),scan={};f.Visibility.captureRevision(scan,scope);let calls=0;
 f.Services.catalog=async()=>{if(++calls===1)throw new f.VisibilityChangedError();return{scope,scan,titles:[{Tags:['Public']}]};};
 assert.deepEqual(Array.from((await f.Services.discover()).tags),['Public']);assert.equal(calls,2);
 calls=0;f.Services.catalog=async()=>{calls++;f.setUser('other');throw new f.VisibilityChangedError();};
 await assert.rejects(f.Services.discover(),error=>error.name==='VisibilityChangedError');assert.equal(calls,1);
});

test('M-4 aborting service discovery releases its wait while the shared scan completes', async t => {
 const f = await runtime(t);
 const lifetime = new f.w.AbortController();
 let release, calls = 0, cancelled;
 f.Data.allServiceTitles = scan => {
  calls++;
  f.Visibility.captureRevision(scan, f.Data.scope());
  return new Promise(resolve => { release = resolve; });
 };
 const retired = f.Services.discover({signal: lifetime.signal}).then(
  () => { cancelled = false; }, error => { cancelled = error.name; }
 );
 const active = f.Services.discover();
 await f.flush();
 assert.equal(calls, 1);
 lifetime.abort();
 try {
  await f.flush();
  assert.equal(cancelled, 'StaleSessionError', 'the retired caller settles before the native scan');
  assert.equal(calls, 1, 'the current caller keeps the original scan');
 } finally {
  release([{Id: 'active', Tags: ['Current tag']}]);
  await retired;
  await active;
 }
 assert.deepEqual(Array.from((await active).tags), ['Current tag']);
 assert.equal(calls, 1);
});

test('M-4 a retired service discovery cannot start or retry a catalog read', async t => {
 const f = await runtime(t);
 const lifetime = new f.w.AbortController();
 let fail, calls = 0;
 f.Services.catalog = () => {
  calls++;
  return new Promise((resolve, reject) => { fail = reject; });
 };
 const retired = f.Services.discover({signal: lifetime.signal}).then(
  () => 'completed', error => error.name
 );
 assert.equal(calls, 1);
 lifetime.abort();
 fail(new f.VisibilityChangedError());
 await f.flush();
 assert.equal(calls, 1, 'retirement prevents the visibility retry');
 assert.equal(await retired, 'StaleSessionError');
 const aborted = f.Services.discover({force: true, signal: lifetime.signal});
 await assert.rejects(aborted, {name: 'StaleSessionError'});
 assert.equal(calls, 1, 'an already retired request cannot force a refresh');
});

test('a forced catalog scan supersedes an older in-flight scan without restoring stale data',async t=>{
 const f=await runtime(t);let oldRelease,newRelease,calls=0;
 f.Data.allServiceTitles=scan=>{f.Visibility.captureRevision(scan,f.Data.scope());return new Promise(resolve=>{if(++calls===1)oldRelease=resolve;else newRelease=resolve;});};
 const old=f.Services.discover();await f.flush();assert(oldRelease);
 const fresh=f.Services.discover({force:true});await f.flush();assert(newRelease);
 newRelease([{Id:'new',Studios:[{Name:'New studio'}]}]);assert.deepEqual(Array.from((await fresh).studios),['New studio']);
 oldRelease([{Id:'old',Studios:[{Name:'Old studio'}]}]);assert.deepEqual(Array.from((await old).studios),['New studio']);
 assert.deepEqual(Array.from((await f.Services.discover()).studios),['New studio']);assert.equal(calls,2);
});

test('service row refresh cannot combine a previous catalog with groups from a newer visibility revision',async t=>{
 const f=await runtime(t),root=f.el('div'),readGroups=f.Services.groups;
 await f.Visibility.ready();
 const previous=await f.Services.catalog();
 let startGroups,finishGroups;
 const groupsStarted=new Promise(resolve=>{startGroups=resolve;});
 const allowGroups=new Promise(resolve=>{finishGroups=resolve;});
 f.Services.groups=async function(){
  startGroups();
  await allowGroups;
  return readGroups.call(this);
 };
 const pending=f.Services.refreshRows(root);
 const rejected=assert.rejects(pending,{name:'VisibilityChangedError'});
 try{
  await within(groupsStarted,10000,'Waiting for service row groups');
  f.Visibility.reset();
 }finally{finishGroups();}
 await rejected;
 assert.equal(f.Visibility.isCurrentRevision(previous.scan),false);
 assert.equal(root._mqServiceRefresh,undefined);

 f.Services.groups=readGroups;
 const fresh=await f.Services.refreshRows(root);
 assert.notEqual(fresh.scan,previous.scan);
 assert.equal(f.Visibility.isCurrentRevision(fresh.scan),true);
 assert(fresh.groups.length>0);
});

test('service bar tabs support roving keyboard selection in both directions',async t=>{
 const f=await runtime(t),slot=f.el('div');f.document.body.append(slot);
 const groups=['One','Two','Three'].map((name,i)=>({key:'custom-'+i,name,shows:[]}));f.Services.render(slot,groups,'bar');
 const tabs=Array.from(f.document.querySelectorAll('[role="tab"]')),bar=f.document.querySelector('[role="tablist"]'),panel=f.document.querySelector('[role="tabpanel"]');
 function press(index,key){tabs[index].focus();const event=new f.w.KeyboardEvent('keydown',{key,bubbles:true,cancelable:true});tabs[index].dispatchEvent(event);return event;}
 assert.equal(tabs[0].getAttribute('aria-selected'),'true');assert.equal(panel.getAttribute('aria-labelledby'),tabs[0].id);
 assert(press(0,'ArrowRight').defaultPrevented);assert.equal(f.document.activeElement,tabs[1]);assert.equal(tabs[1].tabIndex,0);
 press(1,'ArrowLeft');assert.equal(f.document.activeElement,tabs[0]);press(0,'End');assert.equal(f.document.activeElement,tabs[2]);
 press(2,'Home');assert.equal(f.document.activeElement,tabs[0]);assert(!press(0,'Escape').defaultPrevented);
 bar.style.direction='rtl';press(0,'ArrowRight');assert.equal(f.document.activeElement,tabs[2]);press(2,'ArrowLeft');assert.equal(f.document.activeElement,tabs[0]);
 assert.equal(panel.getAttribute('aria-labelledby'),tabs[0].id);
});

test('service creation handles unavailable randomness and duplicate identifiers without losing the draft',async t=>{
 const f=await runtime(t,{home:true}),id='custom-'+'00'.repeat(16);
 assert(await f.Prefs.save({serviceGroups:{custom:{[id]:{name:'Existing',aliases:['Existing']}},hidden:{}}}));
 await serviceEditorPanel(f);serviceButton(f,'Add service').click();serviceField(f,'Service name').value='New service';
 const original=f.w.crypto.getRandomValues.bind(f.w.crypto);
 f.w.crypto.getRandomValues=()=>{throw Error('randomness unavailable');};serviceButton(f,'Save service').click();
 assert.match(f.document.querySelector('.mqx-service-error').textContent,/could not be created/i);assert.equal(serviceField(f,'Service name').value,'New service');
 f.w.crypto.getRandomValues=bytes=>{bytes.fill(0);return bytes;};serviceButton(f,'Save service').click();
 assert.match(f.document.querySelector('.mqx-service-error').textContent,/could not be created/i);assert.equal(serviceField(f,'Service name').value,'New service');
 f.w.crypto.getRandomValues=original;serviceButton(f,'Save service').click();assert(serviceField(f,'Show New service'));assert(serviceField(f,'Show Existing'));
});

test('service suggestions handle missing values and preserve an explicitly entered service name',async t=>{
 const f=await runtime(t,{home:true});f.Services.discover=async()=>({studios:['BBC One'],tags:null});await serviceEditorPanel(f);
 serviceField(f,'Show Netflix').click();serviceField(f,'Show Netflix').click();serviceButton(f,'Add service').click();
 const search=serviceField(f,'Search detected metadata');search.dispatchEvent(new f.w.Event('input',{bubbles:true}));
 serviceField(f,'Service name').value='BBC';serviceButton(f,'Find detected names').click();await f.flush();
 const select=serviceField(f,'Detected metadata names');select.selectedIndex=-1;serviceButton(f,'Add selected match').click();assert.equal(serviceField(f,'Matching metadata names').value,'');
 select.value='BBC One';serviceButton(f,'Add selected match').click();assert.equal(serviceField(f,'Service name').value,'BBC');assert.equal(serviceField(f,'Matching metadata names').value,'BBC One');
});

test('M-4 closing the service editor or Customize retires only its own discovery request', async t => {
 const f = await runtime(t, {home: true});
 const pending = [];
 f.Services.discover = ({signal}) => new Promise(resolve => { pending.push({signal, resolve}); });
 await serviceEditorPanel(f);
 serviceButton(f, 'Add service').click();
 serviceButton(f, 'Find detected names').click();
 assert.equal(pending[0].signal?.aborted, false, 'the editor owns its active discovery');
 serviceButton(f, 'Cancel').click();
 assert.equal(pending[0].signal.aborted, true);
 serviceButton(f, 'Add service').click();
 serviceButton(f, 'Find detected names').click();
 assert.equal(pending[1].signal.aborted, false);
 pending[0].resolve({tags: ['Previous draft']});
 await f.flush();
 assert.equal(serviceField(f, 'Detected metadata names').options.length, 0);
 assert.equal(serviceButton(f, 'Find detected names').disabled, true);
 f.document.querySelector('.mqx-panel .mqx-x').click();
 assert.equal(pending[1].signal.aborted, true);
 assert.equal(f.document.querySelector('.mqx-panel'), null);
 pending[1].resolve({tags: ['Closed panel']});
 await f.flush();
});

test('the custom service limit disables adding another group',async t=>{
 const f=await runtime(t,{home:true}),custom={};for(let i=0;i<40;i++)custom['custom-'+i]={name:'Service '+i,aliases:['Alias '+i]};
 assert(await f.Prefs.save({serviceGroups:{custom,hidden:{}}}));await serviceEditorPanel(f);const add=serviceButton(f,'Add service');assert.equal(add.disabled,true);
 add.dispatchEvent(new f.w.MouseEvent('click',{bubbles:true}));serviceField(f,'Service name').value='Forty first';serviceButton(f,'Save service').click();
 assert.match(f.document.querySelector('.mqx-service-error').textContent,/maximum of 40/i);assert.equal(serviceField(f,'Service name').value,'Forty first');
 serviceButton(f,'Cancel').click();serviceButton(f,'Done').click();await f.flush();assert.equal(Object.keys(f.Prefs.values.serviceGroups.custom).length,40);
});

test('array-valued custom patches do not replace stored service groups',async t=>{
 const f=await runtime(t);assert(await f.Prefs.save({serviceGroups:{custom:{'custom-bbc':{name:'BBC',aliases:['BBC']}},hidden:{}}}));
 assert(await f.Prefs.save({serviceGroups:{custom:[],hidden:{netflix:true}}}));assert.equal(f.Prefs.values.serviceGroups.custom['custom-bbc'].name,'BBC');assert(f.Prefs.values.serviceGroups.hidden.includes('netflix'));
});

test('catalog and discovery share a scan and reject old actor or hidden-library results',async t=>{
 const f=await runtime(t);let release,calls=0;f.Data.allServiceTitles=scan=>{calls++;f.Visibility.captureRevision(scan,f.Data.scope());return new Promise(resolve=>release=resolve);};
 const discover=f.Services.discover(),groups=f.Services.groups();await Promise.resolve();assert.equal(calls,1);f.setUser('other');release([{Id:'old',Studios:[{Name:'Private Studio'}],Tags:['Secret Tag']}]);
 await assert.rejects(discover,error=>error.name==='VisibilityChangedError');await assert.rejects(groups,error=>error.name==='VisibilityChangedError');assert.equal(f.Services.catalogCache,undefined);
});

test('an invalidated old catalog completion cannot clear a replacement scan',async t=>{
 const f=await runtime(t),pending=[];f.Data.allServiceTitles=scan=>{f.Visibility.captureRevision(scan,f.Data.scope());return new Promise(resolve=>pending.push(resolve));};
 const old=f.Services.discover();await Promise.resolve();f.Services.invalidate();const fresh=f.Services.discover();await Promise.resolve();assert.equal(pending.length,2);
 pending[0]([{Id:'old',Tags:['old']}]);await Promise.resolve();const shared=f.Services.discover();await Promise.resolve();assert.equal(pending.length,2);
 pending[1]([{Id:'new',Tags:['new']}]);assert.deepEqual(Array.from((await old).tags),['new']);assert.deepEqual(Array.from((await fresh).tags),['new']);assert.deepEqual(Array.from((await shared).tags),['new']);
});

test('changing group choices during an in-flight scan cannot cache obsolete groups',async t=>{
 const f=await runtime(t);let release;f.Data.allServiceTitles=scan=>{f.Visibility.captureRevision(scan,f.Data.scope());return new Promise(resolve=>release=resolve);};
 setting(f,{hidden:[],custom:{}});const pending=f.Services.groups();await Promise.resolve();setting(f,{hidden:[],custom:{'custom-bbc':{name:'BBC',aliases:['BBC']}}});
 release([{Id:'bbc',Type:'Movie',Tags:['BBC']}]);await assert.rejects(pending,error=>error.name==='VisibilityChangedError');assert.equal(f.Services.cache,undefined);assert.deepEqual(ids(await f.Services.groups()),{'custom-bbc':['bbc']});
});

test('account changes cannot resolve the previous person’s custom group before the monitor runs',async t=>{
 const f=await runtime(t);setting(f,{hidden:[],custom:{'custom-private':{name:'Private label',aliases:['private']}}});
 assert(f.BROWSE.resolve('service:custom-private'));f.setUser('other');assert.equal(f.BROWSE.resolve('service:custom-private'),null);assert(!f.Services.definitions().some(group=>group.name==='Private label'));
});

test('remembered service pages include current choices in their context',async t=>{
 const f=await runtime(t);f.Browse.key=null;const ordinary=f.Browse.context();
 setting(f,{hidden:[],custom:{'custom-bbc':{name:'BBC',aliases:['BBC']}}});const initial=f.Browse.context('service:custom-bbc');
 setting(f,{hidden:[],custom:{'custom-bbc':{name:'BBC',aliases:['BBC One']}}});assert.notEqual(f.Browse.context('service:custom-bbc'),initial);assert.equal(f.Browse.context(),ordinary);
});

test('library changes and failed metadata scans invalidate shared caches and allow retry',async t=>{
 const f=await runtime(t);let calls=0;f.Data.allServiceTitles=async scan=>{calls++;f.Visibility.captureRevision(scan,f.Data.scope());if(calls===1)throw Error('offline');return [{Id:'x',Type:'Movie',Tags:['Hulu']}];};
 await assert.rejects(f.Services.discover(),/offline/);assert.equal(f.Services.catalogCache,undefined);assert.deepEqual(ids(await f.Services.groups()),{hulu:['x']});assert.equal(calls,2);
 await f.Services.discover();assert.equal(calls,2);f.Services.invalidate();await f.Services.discover();assert.equal(calls,3);
});

function limitedLibraries(f, count=2) {
 const views=Array.from({length:count},(_,i)=>({Id:'visible'+i,CollectionType:i?'tvshows':'movies'}));
 f.Visibility.hidden=()=>['hidden'];f.Visibility.settingsKnown=()=>true;f.Visibility.ready=async()=>{};
 f.Visibility.views=views;f.Visibility.viewsAt=f.w.Date.now();f.Visibility.viewsFor='viewer';f.Visibility.viewsOwner=f.client;f.Visibility.viewsServer='server';f.Visibility.index=new f.w.Set(['hidden-item']);f.Visibility.builtAt=f.w.Date.now();
 f.Visibility.visibleLibsFor=async()=>views;f.Data.emptyParent=async()=>false;
 return views;
}

function serviceInventory(f,items){
 const original=f.client.getJSON;
 f.client.getJSON=async url=>{const q=new URL(url).searchParams,parent=q.get('ParentId');if(parent&&q.get('EnableTotalRecordCount')==='true'){
  const all=parent==='visible0'?items:[],start=Number(q.get('StartIndex')||0),limit=Number(q.get('Limit')||500);
  return{Items:all.slice(start,start+limit),TotalRecordCount:all.length};
 }return original(url);};
}

test('paged discovery across two visible libraries excludes hidden-library metadata',async t=>{
 const f=await runtime(t),views=limitedLibraries(f),calls=[];
 const rows=views.map((view,n)=>Array.from({length:n?650:600},(_,i)=>({Id:view.Id+'-'+i,Type:n?'Series':'Movie',DateCreated:'2026-01-01',Studios:[{Name:n?'Visible TV':'Visible Movies'}],Tags:['public']})));
 f.Data.query=async params=>{calls.push(params);const index=views.findIndex(v=>v.Id===params.ParentId);assert(index>=0,'hidden or unowned library was queried');return rows[index].slice(0,params.Limit);};
 const groups=await f.Services.groups(),other=groups.find(g=>g.key==='networks');assert.equal(other.shows.length,1250);assert.equal(new Set(other.shows.map(x=>x.Id)).size,1250);
 const found=await f.Services.discover();assert.deepEqual(Array.from(found.studios),['Visible Movies','Visible TV']);assert.deepEqual(Array.from(found.tags),['public']);assert(calls.some(q=>q.Limit===2000));assert(calls.every(q=>q.ParentId!=='hidden'));
});

test('sparse global paging continues past hidden items without exposing their metadata',async t=>{
 const f=await runtime(t);limitedLibraries(f,3);const raw=Array.from({length:2500},(_,i)=>({Id:(i%2?'visible-':'hidden-')+i,Type:i%3?'Movie':'Series',DateCreated:'2026-01-01',Studios:[{Name:i%2?'Public network':'Secret network'}],Tags:[i%2?'public':'secret']}));
 serviceInventory(f,raw.filter(x=>x.Id.startsWith('visible-')));
 f.Visibility.index=new f.w.Set(raw.filter(x=>x.Id.startsWith('hidden-')).map(x=>x.Id.replace(/-/g,'')));const calls=[];
 f.Data.query=async params=>{calls.push(params);assert(!params.ParentId);return raw.slice(params.StartIndex,params.StartIndex+params.Limit);};
 const found=await f.Services.discover();assert.deepEqual(Array.from(found.studios),['Public network']);assert.deepEqual(Array.from(found.tags),['public']);
 const other=(await f.Services.groups()).find(g=>g.key==='networks');assert.equal(other.shows.length,1250);assert(other.shows.every(x=>x.Id.startsWith('visible-')));assert(calls.length>=2);
});

test('very sparse scans continue after a short visible page while raw pages remain',async t=>{
 const f=await runtime(t);limitedLibraries(f,3);const raw=Array.from({length:30000},(_,i)=>({Id:'item'+i,Type:'Movie',Tags:[i%100?'secret':'public']}));
 serviceInventory(f,raw.filter((_,i)=>i%100===0));
 f.Visibility.index=new f.w.Set(raw.filter((_,i)=>i%100).map(x=>x.Id));const calls=[];
 f.Data.query=async params=>{calls.push(params.StartIndex);return raw.slice(params.StartIndex,params.StartIndex+params.Limit);};
 const found=await f.Services.discover();assert.deepEqual(Array.from(found.tags),['public']);
 const other=(await f.Services.groups()).find(g=>g.key==='networks');assert.equal(other.shows.length,300);assert(calls.length>10,'raw scan did not move past the per-page safety window');
});

test('single visible-library failure is not cached and a later retry succeeds',async t=>{
 const f=await runtime(t),views=limitedLibraries(f,1);let offline=true,calls=0;
 f.Data.query=async params=>{calls++;assert.equal(params.ParentId,views[0].Id);if(offline)throw Error('library offline');return [{Id:'visible',Type:'Movie',Studios:[{Name:'BBC'}],Tags:[]}];};
 await assert.rejects(f.Services.discover(),/library offline/);assert(!f.Services.catalogCache);assert(!f.Services.cache);
 offline=false;assert.deepEqual(Array.from((await f.Services.discover()).studios),['BBC']);assert.equal(calls,2);
});

test('one failed library rejects a multi-library scan rather than caching partial metadata',async t=>{
 const f=await runtime(t),views=limitedLibraries(f,2);let offline=true;
 f.Data.query=async params=>{if(params.ParentId===views[1].Id&&offline)throw Error('second library offline');return [{Id:params.ParentId,Type:'Movie',Tags:[params.ParentId]}];};
 await assert.rejects(f.Services.discover(),/second library offline/);assert(!f.Services.catalogCache);offline=false;
 assert.deepEqual(Array.from((await f.Services.discover()).tags),['visible0','visible1']);
});

test('a non-strict single-library scan exposes a failed read and can recover', async t => {
 const f = await runtime(t);
 limitedLibraries(f, 1);
 const failure = new Error('library offline');
 const params = { IncludeItemTypes: 'Movie,Series', Limit: 10 };
 const scan = {};
 f.Data.query = async () => { throw failure; };
 await assert.rejects(f.Data.items(params, scan), error => error === failure);
 assert(!scan.invalid, 'an ordinary parent failure allows the same scan to recover');

 f.Data.query = async () => [{ Id: 'visible', Type: 'Movie' }];
 const recovered = await f.Data.items(params, scan);
 assert.deepEqual(Array.from(recovered, item => item.Id), ['visible']);
});

test('visibility changes between pages discard the partial catalog and retry discovery',async t=>{
 const f=await runtime(t),views=limitedLibraries(f);let changed=false,calls=0;
 f.Data.query=async params=>{calls++;if(params.Limit>1000&&!changed){changed=true;f.Visibility.views=f.Visibility.views.concat({Id:'added',CollectionType:'movies'});}const n=views.findIndex(v=>v.Id===params.ParentId);return Array.from({length:600},(_,i)=>({Id:n+'-'+i,Type:n?'Series':'Movie',DateCreated:'2026-01-01',Tags:['visible']}));};
 assert.deepEqual(Array.from((await f.Services.discover()).tags),['visible']);assert(changed&&calls>2,'a fresh scan follows the invalidated one');assert(f.Services.catalogCache);assert.equal(f.Services.cache,undefined);
});

test('L-23 a pending service page cannot publish after its native parent identity changes',async t=>{
 let startPage,finishPage;
 const pageStarted=new Promise(resolve=>{startPage=resolve;});
 const pendingPage=new Promise(resolve=>{finishPage=resolve;});
 const parentId='a'.repeat(32),otherId='b'.repeat(32),hiddenId='c'.repeat(32);
 const nativeViews=[{Id:parentId,CollectionType:'movies'},{Id:otherId,CollectionType:'tvshows'},{Id:hiddenId,CollectionType:'movies'}];
 const f=await runtime(t,{response:(route,query)=>{
  if(route==='UserViews')return {Items:nativeViews};
  if(route!=='Items'||query.get('EnableTotalRecordCount')!=='true')return;
  if(query.get('ParentId')===parentId){
   startPage();
   return pendingPage;
  }
  if(query.get('ParentId')===otherId)return {Items:[],TotalRecordCount:0};
 }});
 await f.PrivateSettings.load();
 f.Prefs.values.libsHidden=[hiddenId];
 await f.Visibility.ready();
 const scan={},requestsBefore=f.requests.length;
 const pending=f.Data.allServiceTitles(scan);
 const rejected=assert.rejects(pending,{name:'VisibilityChangedError'});
 try{
  await within(pageStarted,10000,'Waiting for the visible catalog parent');
  const retained=f.Visibility.views.find(view=>view.Id===parentId);
  assert(retained);
  retained.Id='d'.repeat(32);
  assert(f.Visibility.isCurrentRevision(scan),'the view array and visibility generation remain current');
 }finally{
  finishPage({Items:[{Id:'retired-catalog-item',Type:'Movie'}],TotalRecordCount:1});
 }
 await rejected;
 assert.equal(scan.invalid,true);
 assert.equal(f.Items.get('retired-catalog-item'),undefined);
 assert.deepEqual(f.requests.slice(requestsBefore).filter(request=>request.route==='Items')
  .map(request=>request.query.ParentId).sort(),[parentId,otherId]);
});

for(const filter of ['all libraries','visible parents'])test('M-4 retiring a Services scan releases its '+filter+' read',async t=>{
 const parent='a'.repeat(32),other='b'.repeat(32),hidden='c'.repeat(32);
 const views=[{Id:parent,CollectionType:'movies'},{Id:other,CollectionType:'tvshows'},{Id:hidden,CollectionType:'movies'}];
 const late={Id:'retired-service-title',Type:'Movie',Tags:['Netflix']};
 let begin,finish,reads=0,error;
 const entered=new Promise(resolve=>{begin=resolve;});
 const held=new Promise(resolve=>{finish=resolve;});
 const f=await runtime(t,{response:(route,query)=>{
  if(route==='UserViews')return {Items:views};
  if(route!=='Items'||!query.get('Fields')?.includes('Studios,Tags'))return;
  reads++;
  if(query.get('ParentId')===other)return {Items:[],TotalRecordCount:0};
  begin();
  return held;
 }});
 await f.PrivateSettings.load();
 if(filter==='visible parents')f.Prefs.values.libsHidden=[hidden];
 await f.Visibility.ready();
 const lifetime=new f.w.AbortController(),scan={};
 const pending=f.Data.allServiceTitles(scan,lifetime.signal).catch(rejection=>{error=rejection;});
 try{
  await within(entered,10000,'Waiting for the native Services catalog');
  lifetime.abort();
  await f.flush();
  assert.equal(error?.name,'StaleSessionError','the scan rejects before Jellyfin delivers the held response');
  assert.equal(scan.servicePaging,undefined,'retirement releases the buffered parent windows');
 }finally{
  finish({Items:[late],TotalRecordCount:1});
  await pending;
 }
 await f.flush();
 assert.equal(reads,filter==='visible parents'?2:1);
 assert.deepEqual(Object.getOwnPropertySymbols(late),[],'the retired response is never stamped');
 assert.equal(f.Items.get(late.Id),undefined);
});

for(const retirement of ['catalog invalidation','account change'])test('M-4 '+retirement+' releases the shared native catalog',async t=>{
 const oldTitle={Id:'private-service-title',Type:'Movie',Tags:['Private tag']};
 const newTitle={Id:'current-service-title',Type:'Movie',Tags:['Netflix']};
 let begin,finish,reads=0,error;
 const entered=new Promise(resolve=>{begin=resolve;});
 const held=new Promise(resolve=>{finish=resolve;});
 const f=await runtime(t,{response:(route,query)=>{
  if(route!=='Items'||!query.get('Fields')?.includes('Studios,Tags'))return;
  if(++reads!==1)return {Items:[newTitle],TotalRecordCount:1};
  begin();
  return held;
 }});
 await f.PrivateSettings.load();
 await f.Visibility.ready();
 const retired=f.Services.catalog().catch(rejection=>{error=rejection;});
 try{
  await within(entered,10000,'Waiting for the old catalog');
  if(retirement==='account change'){
   f.setUser('next');
   f.w.dispatchEvent(new f.w.Event('popstate'));
  }else f.Services.invalidate();
  await f.flush();
  assert.equal(error?.name,'VisibilityChangedError','shared waiters are released before the old native result');
  assert.deepEqual(Array.from((await f.Services.discover()).tags),['Netflix']);
  assert.equal(reads,2,'the current catalog reads once');
 }finally{
  finish({Items:[oldTitle],TotalRecordCount:1});
  await retired;
 }
 await f.flush();
 assert.deepEqual(Array.from(f.Services.catalogCache.titles,item=>item.Id),[newTitle.Id]);
 assert.deepEqual(Object.getOwnPropertySymbols(oldTitle),[]);
 assert.equal(f.Items.get(oldTitle.Id),undefined);
});

test('L-23 a numeric string native Services count cannot publish a partial catalog',async t=>{
 const parent='a'.repeat(32),other='b'.repeat(32),hidden='c'.repeat(32);
 const views=[{Id:parent,CollectionType:'movies'},{Id:other,CollectionType:'tvshows'},{Id:hidden,CollectionType:'movies'}];
 const movie={Id:'native-service-title',Type:'Movie',Tags:['Native catalog tag']};
 let malformed=true;
 const f=await runtime(t,{response:(route,query)=>{
  if(route==='UserViews')return {Items:views};
  if(route!=='Items'||query.get('EnableTotalRecordCount')!=='true')return;
  if(query.get('ParentId')===parent)return {Items:[movie],TotalRecordCount:malformed?'1':1};
  if(query.get('ParentId')===other)return {Items:[],TotalRecordCount:0};
 }});
 await f.PrivateSettings.load();
 f.Prefs.values.libsHidden=[hidden];
 await f.Visibility.ready();
 const accepted=[],accept=f.UserState.accept;
 f.UserState.accept=function (item){accepted.push(item);return accept.call(this,item);};

 await assert.rejects(f.Services.discover(),error=>error.restartPaging===true &&
  error.message==='Service catalog inventory changed or was incomplete');
 assert(!f.Services.catalogCache);
 assert.deepEqual(accepted,[]);
 malformed=false;
 assert.deepEqual(Array.from((await f.Services.discover()).tags),['Native catalog tag']);
 assert.deepEqual(accepted,[movie]);
 assert.equal(accepted[0],movie);
});

test('L-19 a duplicate title from one native parent cannot publish a partial Services catalog',async t=>{
 const parent='a'.repeat(32),other='b'.repeat(32),hidden='c'.repeat(32);
 const views=[{Id:parent,CollectionType:'movies'},{Id:other,CollectionType:'tvshows'},{Id:hidden,CollectionType:'movies'}];
 const movie={Id:'native-service-movie',Type:'Movie',Tags:['Netflix']};
 const series={Id:'native-service-series',Type:'Series',Tags:['Hulu']};
 let repeated=true;
 const f=await runtime(t,{response:(route,query)=>{
  if(route==='UserViews')return {Items:views};
  if(route!=='Items'||query.get('EnableTotalRecordCount')!=='true')return;
  if(query.get('ParentId')===other)return {Items:[],TotalRecordCount:0};
  assert.equal(query.get('ParentId'),parent,'the hidden parent is excluded');
  return {Items:[movie,repeated?movie:series],TotalRecordCount:2};
 }});
 await f.PrivateSettings.load();
 f.Prefs.values.libsHidden=[hidden];
 await f.Visibility.ready();
 const accepted=[],accept=f.UserState.accept;
 f.UserState.accept=function(item){accepted.push(item);return accept.call(this,item);};

 await assert.rejects(f.Services.discover(),error=>error.restartPaging===true &&
  error.message==='Service catalog inventory repeated or omitted identifiers');
 assert(!f.Services.catalogCache);
 assert.deepEqual(accepted,[],'the rejected window publishes no titles');

 repeated=false;
 assert.deepEqual(Array.from((await f.Services.discover()).tags),['Hulu','Netflix']);
 assert.deepEqual(accepted,[movie,series]);
});

test('expired service catalogs release their groups and matching home reference and rescan on demand',async t=>{
 const f=await runtime(t,{intervalClock:true});let calls=0;f.Data.allServiceTitles=async scan=>{calls++;f.Visibility.captureRevision(scan,f.Data.scope());return Array.from({length:10000},(_,i)=>({Id:String(i),Tags:['Hulu']}));};
 const groups=await f.Services.groups(),catalog=f.Services.catalogCache;f.Home.cache={rows:{services:groups}};
 await f.advance(299999);assert.equal(f.Services.catalogCache,catalog);assert.equal(f.Services.cache.groups,groups);
 await f.advance(1);assert.equal(f.Services.catalogCache,null);assert.equal(f.Services.cache,null);assert.equal(f.Home.cache.rows.services,undefined);
 assert.equal((await f.Services.groups())[0].shows.length,10000);assert.equal(calls,2);
});

async function scheduledCatalogTimer(f,load){
 if(!f.document.hidden){
  Object.defineProperty(f.document,'hidden',{configurable:true,value:true});
  f.document.dispatchEvent(new f.w.Event('visibilitychange'));
 }
 const before=new Set(f.timers.keys()),result=await load(),at=f.w.Date.now()+300000;
 const timers=[...f.timers].filter(([id,task])=>!before.has(id)&&task.at===at);
 assert.equal(timers.length,1,'a hidden document gets one exact deadline wakeup for the catalog');
 return [result,...timers[0]];
}

test('old service expiry cannot clear a replacement actor or unrelated home groups',async t=>{
 const f=await runtime(t);let calls=0;f.Data.allServiceTitles=async scan=>{calls++;f.Visibility.captureRevision(scan,f.Data.scope());return [{Id:String(calls),Tags:['Hulu']}];};
 const [,,oldTimer]=await scheduledCatalogTimer(f,()=>f.Services.groups()),old=f.Services.catalogCache;
 f.Services.invalidate();f.setUser('other');const fresh=await f.Services.groups(),entry=f.Services.catalogCache;f.Home.cache={rows:{services:[{key:'newer'}]}};
 oldTimer.fn();assert.equal(f.Services.catalogCache,entry);assert.equal(f.Services.cache.groups,fresh);assert.equal(f.Home.cache.rows.services[0].key,'newer');
 await f.advance(300000);assert.equal(f.Services.catalogCache,null);assert.equal(f.Home.cache.rows.services[0].key,'newer');assert.notEqual(entry,old);
});


test('M-4 a retired Services expiry never reenters the owner when its native clear is lost',async t=>{
 const f=await runtime(t),services=f.Services;
 f.Data.allServiceTitles=scopeScan(f,[{Id:'catalog-item',Tags:['Hulu']}]);
 const [,oldTimer]=await scheduledCatalogTimer(f,()=>services.groups());
 await f.advance(1);
 const clear=f.w.clearTimeout;let canceled=false;
 f.w.clearTimeout=function(id){if(id===oldTimer){canceled=true;return;}return clear.call(this,id);};
 services.invalidate();
 assert(canceled,'retiring the job must ask the browser to cancel its native timer');
 const [groups,newTimer]=await scheduledCatalogTimer(f,()=>services.groups()),catalog=services.catalogCache;
 f.w.clearTimeout=clear;
 let expiry=services.catalogExpiry,reads=0;
 Object.defineProperty(services,'catalogExpiry',{
  configurable:true,get(){reads++;return expiry;},set(value){expiry=value;}
 });
 await f.advance(299999);
 assert(!f.timers.has(oldTimer),'the already dequeued timer was delivered');
 assert.equal(reads,0,'a retired deadline must not enter the current catalog owner');
 assert(f.timers.has(newTimer),'the replacement retains its own native deadline');
 assert.equal(services.catalogCache,catalog);
 assert.equal(services.cache.groups,groups);
 await f.advance(1);
 assert.equal(services.catalogCache,null,'the replacement expires at its own five-minute deadline');
 assert.equal(services.cache,null);
});

test('catalog expiry releases home groups even after group cache invalidation',async t=>{
 const f=await runtime(t,{intervalClock:true});f.Data.allServiceTitles=scopeScan(f,[{Id:'x',Tags:['Hulu']}]);
 const groups=await f.Services.groups();f.Home.cache={rows:{services:groups}};f.Services.invalidateGroups();
 await f.advance(300000);assert.equal(f.Services.catalogCache,null);assert.equal(f.Home.cache.rows.services,undefined);
});

test('a completed Services catalog replacement ignores expiry of the old entry',async t=>{
 const f=await runtime(t),services=f.Services;
 f.Data.allServiceTitles=scopeScan(f,[{Id:'original',Tags:['Hulu']}]);
 await services.groups();const old=services.catalogCache;
 f.Data.allServiceTitles=scopeScan(f,[{Id:'replacement',Tags:['Hulu']}]);
 const replacement=await services.catalog({force:true});
 const groups=await services.groups();
 assert.notEqual(replacement,old);
 services.expireCatalog(old);
 assert(services.catalogCache===replacement,'expiry of the old entry must not clear the current catalog');
 assert(services.cache.groups===groups,'expiry of the old entry must not discard the current groups');
});

test('expiry leaves a closed service browse backed by a different show array untouched',async t=>{
 const f=await runtime(t,{intervalClock:true});f.Data.allServiceTitles=scopeScan(f,[{Id:'old',Tags:['Hulu']}]);await f.Services.groups();
 const shows=[{Id:'new'}],last={key:'service:hulu',actor:f.Data.scope(),state:{all:shows,items:shows.slice()}};f.Browse.last=last;
 await f.advance(300000);assert.equal(f.Services.catalogCache,null);assert.equal(f.Browse.last,last);
});

test('catalog invalidation releases a matching closed service browse and preserves an active one until detach',async t=>{
 const f=await runtime(t);f.Data.allServiceTitles=scopeScan(f,[{Id:'x',Tags:['Hulu']}]);
 let shows=(await f.Services.groups())[0].shows,state={all:shows,items:shows.slice()};f.Browse.last={key:'service:hulu',actor:f.Data.scope(),state};
 f.Services.invalidate();assert.equal(f.Browse.last,null);
 shows=(await f.Services.groups())[0].shows;state={all:shows,items:shows.slice()};const node=f.el('div');f.document.body.append(node);
 f.Browse.node=node;f.Browse.state=state;f.Browse.last={key:'service:hulu',actor:f.Data.scope(),state};f.Services.invalidate();
 assert.equal(f.Browse.last.state,state);assert.equal(f.Browse.state,state);f.Browse.detach();assert.equal(f.Browse.last,null);
});

test('mounted service bar and tiles retain capped previews while displaying the full count',async t=>{
 const f=await runtime(t),shows=Array.from({length:275},(_,i)=>({...f.movies[0],Id:'x'+i}));
 for(const style of ['bar','tiles']){
  const slot=f.el('div');f.document.body.append(slot);const seen=[];const original=f.Services.showsTrack;
  f.Services.showsTrack=group=>{seen.push(group);return f.el('div');};
  f.Services.render(slot,[{key:'netflix',name:'Netflix',shows}],style);
  const section=f.document.querySelector('.mqh-services--'+style);if(style==='tiles')section.querySelector('.mqh-svc-tile').click();
  assert.equal(seen.length,1);assert.notEqual(seen[0].shows,shows);assert.equal(seen[0].shows.length,250);assert.equal(seen[0].count,275);
  assert.match(section.textContent,/275 titles/);let opened;const oldOpen=f.Browse.open;f.Browse.open=key=>{opened=key;};
  section.querySelector('.mqh-svc-all').click();await f.flush();assert.equal(opened,'service:netflix');
  f.Browse.open=oldOpen;f.Services.showsTrack=original;section.remove();
 }
});

test('service editor restores focus after saving, cancelling, and removing rows',async t=>{
 const f=await runtime(t,{home:true});await serviceEditorPanel(f);
 const add=serviceButton(f,'Add service');add.focus();add.click();
 const name=serviceField(f,'Service name');name.value='Focus example';const save=serviceButton(f,'Save service');save.focus();save.click();
 let edit=serviceField(f,'Edit service Focus example');assert.equal(f.document.activeElement,edit);
 edit.click();const cancel=serviceButton(f,'Cancel');cancel.focus();cancel.click();assert.equal(f.document.activeElement,edit);
 const remove=serviceField(f,'Remove service Focus example');remove.focus();remove.click();assert.equal(f.document.activeElement,add);
});

test('closing a focused editor with a disabled Add button falls back to the section heading',async t=>{
 const f=await runtime(t,{home:true}),custom={};for(let i=0;i<40;i++)custom['custom-'+i]={name:'Service '+i,aliases:['Alias '+i]};
 assert(await f.Prefs.save({serviceGroups:{custom,hidden:{}}}));await serviceEditorPanel(f);
 const edit=serviceField(f,'Edit service Service 0');edit.focus();edit.click();edit.remove();
 const cancel=serviceButton(f,'Cancel');cancel.focus();cancel.click();assert.equal(f.document.activeElement,f.document.querySelector('[aria-controls="mqx-sec-service-groups"]'));
});

test('saving an editor does not steal focus from a different panel control',async t=>{
 const f=await runtime(t,{home:true});await serviceEditorPanel(f);serviceButton(f,'Add service').click();serviceField(f,'Service name').value='Pointer example';
 const done=serviceButton(f,'Done');done.focus();serviceButton(f,'Save service').click();assert.equal(f.document.activeElement,done);
});

test('successful pending save restores opener when the pending Close had focus',async t=>{
 const f=await runtime(t,{home:true}),opener=f.document.querySelector('.headerUserButton');opener.focus();await serviceEditorPanel(f);
 serviceField(f,'Show Netflix').click();let settle;f.Prefs.save=()=>new Promise(resolve=>{settle=resolve;});
 const done=serviceButton(f,'Done');done.focus();done.click();await f.advance(15000);
 const pending=f.document.querySelector('.mqx-service-pending-close');assert.equal(pending.hidden,false);pending.focus();settle(true);await f.flush();
 assert.equal(f.document.activeElement,opener);
});

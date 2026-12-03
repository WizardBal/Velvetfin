const { test } = require('node:test'), assert = require('node:assert/strict');
const { runtime } = require('../../tools/dom_runtime.cjs');
const button = (f, text) => [...f.document.querySelectorAll('.mqx-scrim:not(.is-leaving) button')].find(node => node.textContent.trim() === text);
const click = (f, text) => { const node = button(f, text); assert(node, 'missing button '+text); node.click(); };
const field = (f, label) => f.document.querySelector('.mqx-scrim:not(.is-leaving) [aria-label="'+label+'"]');
const toggle = (f, label) => { const node = field(f, 'Show '+label); assert(node); node.click(); };
async function panel(f) { await f.Customize.show(); const header=f.document.querySelector('[aria-controls="mqx-sec-service-groups"]'); assert(header); if(header.getAttribute('aria-expanded')==='false') header.click(); }

test('service groups sanitize bad metadata and preserve independent defaults', async t => {
 const f=await runtime(t), p=f.Prefs;
 assert.equal(JSON.stringify(p.blank().serviceGroups),'{"hidden":[],"custom":{},"order":[]}');
 for(const raw of ['not-json','null','[]','"text"']) assert.equal(JSON.stringify(p.decode({CustomPrefs:{serviceGroups:raw}}).serviceGroups),'{"hidden":[],"custom":{},"order":[]}');
 const result=p.sanitize({serviceGroups:{hidden:['netflix','netflix','custom-bbc','unknown'],custom:{'custom-bbc':{name:'  BBC  ',aliases:[' BBC One ','BBC   One','bbc one','<b>safe</b>']},'__proto__':{name:'bad',aliases:['bad']},'custom-bad':{name:'',aliases:['x']}}}}).serviceGroups;
 assert.equal(JSON.stringify(result),'{"hidden":["netflix","custom-bbc"],"custom":{"custom-bbc":{"name":"BBC","aliases":["BBC One","<b>safe</b>"]}},"order":["custom-bbc"]}');
});

test('custom order normalizes legacy and malformed choices and merges concurrent additions', async t => {
 const custom={'custom-z':{name:'Zed',aliases:['Zed']},'custom-a':{name:'Alpha',aliases:['Alpha']},'custom-b':{name:'Beta',aliases:['Beta']}};
 let server={serviceGroups:JSON.stringify({hidden:[],custom,future:'keep'})};
 const f=await runtime(t,{home:true,response:route=>route==='DisplayPreferences/velvetfin'?{CustomPrefs:{...server}}:undefined,beforeRun(w,c){c.ajax=async options=>{server=JSON.parse(options.data).CustomPrefs;};}});
 assert.deepEqual(Array.from(f.Prefs.sanitize({serviceGroups:{custom}}).serviceGroups.order),['custom-a','custom-b','custom-z']);
 assert.deepEqual(Array.from(f.Prefs.sanitize({serviceGroups:{custom,order:['custom-z','unknown','custom-z','custom-a']}}).serviceGroups.order),['custom-z','custom-a','custom-b']);
 assert.deepEqual(Array.from(f.Prefs.sanitize({serviceGroups:{custom,order:'bad'}}).serviceGroups.order),['custom-a','custom-b','custom-z']);
 server.serviceGroups=JSON.stringify({hidden:[],custom:{...custom,'custom-new':{name:'New',aliases:['New']}},future:'keep'});
 assert(await f.Prefs.save({serviceGroups:{order:['custom-z','custom-a','custom-b'],custom:{'custom-b':null},hidden:{}}}));
 const saved=JSON.parse(server.serviceGroups);assert.deepEqual(saved.order,['custom-z','custom-a','custom-new']);assert.equal(saved.future,'keep');
 await panel(f);assert.deepEqual([...f.document.querySelectorAll('.mqx-service-group')].map(row=>row.getAttribute('data-service-id')),saved.order);
});

for (const order of [undefined]) test('adding and deleting preserve the displayed order for '+String(order)+' saved order', async t => {
 const custom={'custom-z':{name:'Zed',aliases:['Zed']},'custom-a':{name:'Alpha',aliases:['Alpha']}};
 let server={serviceGroups:JSON.stringify({hidden:[],custom,order})};
 const f=await runtime(t,{home:true,response:route=>route==='DisplayPreferences/velvetfin'?{CustomPrefs:{...server}}:undefined,beforeRun(w,c){c.ajax=async options=>{server=JSON.parse(options.data).CustomPrefs;};}});
 await f.Prefs.load(true);await panel(f);click(f,'Add service');field(f,'Service name').value='New service';click(f,'Save service');
 const draft=[...f.document.querySelectorAll('.mqx-service-group')].map(row=>row.getAttribute('data-service-id'));
 assert.deepEqual(draft.slice(0,2),['custom-a','custom-z']);const added=draft[2];assert(added);
 // Another session adds a group and changes the order before this draft saves.
 server.serviceGroups=JSON.stringify({hidden:[],custom:{...custom,'custom-other':{name:'Other service',aliases:['Other service']}},order:['custom-z','custom-a','custom-other']});
 click(f,'Done');await f.flush();let saved=JSON.parse(server.serviceGroups);assert.deepEqual(saved.order,['custom-z','custom-a','custom-other',added]);
 await panel(f);field(f,'Remove service Alpha').click();click(f,'Done');await f.flush();saved=JSON.parse(server.serviceGroups);assert.deepEqual(saved.order,['custom-z','custom-other',added]);assert(!saved.custom['custom-a']);
});

test('adding a service retains the displayed legacy order after save and reload', async t => {
 const custom={'custom-z':{name:'Zed',aliases:['Zed']},'custom-a':{name:'Alpha',aliases:['Alpha']}};
 let server={serviceGroups:JSON.stringify({hidden:[],custom})};
 const f=await runtime(t,{home:true,response:route=>route==='DisplayPreferences/velvetfin'?{CustomPrefs:{...server}}:undefined,beforeRun(w,c){c.ajax=async options=>{server=JSON.parse(options.data).CustomPrefs;};}});
 await f.Prefs.load(true);await panel(f);click(f,'Add service');field(f,'Service name').value='New service';click(f,'Save service');
 const draft=[...f.document.querySelectorAll('.mqx-service-group')].map(row=>row.getAttribute('data-service-id'));assert.deepEqual(draft.slice(0,2),['custom-a','custom-z']);
 click(f,'Done');await f.flush();assert.deepEqual(JSON.parse(server.serviceGroups).order,draft);
 await f.Prefs.load(true);await panel(f);assert.deepEqual([...f.document.querySelectorAll('.mqx-service-group')].map(row=>row.getAttribute('data-service-id')),draft);
});

test('an explicit custom service reorder takes precedence over another saved order', async t => {
 const custom={
  'custom-one':{name:'One',aliases:['One']},
  'custom-two':{name:'Two',aliases:['Two']},
  'custom-three':{name:'Three',aliases:['Three']}
 };
 const before=['custom-one','custom-two','custom-three'];
 const requested=['custom-two','custom-one','custom-three'];
 let server={serviceGroups:JSON.stringify({hidden:[],custom,order:before})};
 const f=await runtime(t,{home:true,response:route=>route==='DisplayPreferences/velvetfin'?{CustomPrefs:{...server}}:undefined,
  beforeRun(w,c){c.ajax=async options=>{server=JSON.parse(options.data).CustomPrefs;};}});
 await f.Prefs.load(true);
 server.serviceGroups=JSON.stringify({hidden:[],custom,order:['custom-three','custom-two','custom-one']});
 assert(await f.Prefs.save({serviceGroups:{order:requested,orderBase:before}}));
 assert.deepEqual(JSON.parse(server.serviceGroups).order,requested);
 await panel(f);
 assert.deepEqual([...f.document.querySelectorAll('.mqx-service-group')].map(row=>row.getAttribute('data-service-id')),requested);
});

test('per-group patches merge concurrent edits and preserve unrelated and future fields', async t => {
 let server={serviceGroups:JSON.stringify({hidden:['hulu'],custom:{'custom-bbc':{name:'BBC',aliases:['BBC']}},future:'keep'}),opaque:'keep'};
 const f=await runtime(t,{response:route=>route==='DisplayPreferences/velvetfin'?{CustomPrefs:{...server}}:undefined,beforeRun(w,c){c.ajax=async options=>{server=JSON.parse(options.data).CustomPrefs;};}});
 assert(await f.Prefs.save({serviceGroups:{hidden:{netflix:true},custom:{'custom-other':{name:'Other service',aliases:['Other TV']}}}}));
 let state=JSON.parse(server.serviceGroups);assert.deepEqual(state.hidden,['hulu','netflix']);assert.equal(state.custom['custom-bbc'].name,'BBC');assert.equal(state.custom['custom-other'].name,'Other service');assert.equal(state.future,'keep');assert.equal(server.opaque,'keep');
 server.serviceGroups=JSON.stringify({...state,hidden:['hulu','netflix','custom-other'],custom:{...state.custom,'custom-new':{name:'New',aliases:['New']}}});
 assert(await f.Prefs.save({serviceGroups:{hidden:{hulu:false},custom:{'custom-other':null}}}));state=JSON.parse(server.serviceGroups);
 assert.deepEqual(state.hidden,['netflix']);assert(!state.custom['custom-other']);assert(state.custom['custom-new']);assert(state.custom['custom-bbc']);
});

test('unreadable stored group choices are preserved and block only group changes', async t => {
 for(const raw of ['not-json','[]','null','{"hidden":"bad"}','{"custom":[]}']) {
  let server={serviceGroups:raw,opaque:'keep'}, writes=0;
  const f=await runtime(t,{response:route=>route==='DisplayPreferences/velvetfin'?{CustomPrefs:{...server}}:undefined,beforeRun(w,c){c.ajax=async options=>{writes++;server=JSON.parse(options.data).CustomPrefs;};}});
  assert.equal(await f.Prefs.save({serviceGroups:{hidden:{netflix:true},custom:{}}}),false);assert.equal(writes,0);assert.equal(server.serviceGroups,raw);
  assert(await f.Prefs.save({motion:'off'}));assert.equal(server.serviceGroups,raw);assert.equal(server.opaque,'keep');
 }
});

test('Customize hides built-ins, creates a service and saves on Done', async t => {
 const f=await runtime(t,{home:true});await panel(f);toggle(f,'Netflix');toggle(f,'Other');click(f,'Add service');
 field(f,'Service name').value=' BBC ';field(f,'Matching metadata names').value=' BBC One\nbbc   one\nBBC Two';click(f,'Done');await f.flush();
 const state=f.Prefs.values.serviceGroups, id=Object.keys(state.custom)[0];assert.match(id,/^custom-[a-z0-9]+$/);assert.equal(JSON.stringify(state.hidden),'["netflix","networks"]');assert.equal(JSON.stringify(state.custom[id]),'{"name":"BBC","aliases":["BBC One","BBC Two"]}');
 assert(f.requests.some(r=>r.route==='save'));f.Prefs.loadedFor=null;await f.Prefs.load(true);assert.equal(f.Prefs.values.serviceGroups.custom[id].name,'BBC');
 await panel(f);assert.equal(field(f,'Show BBC').getAttribute('aria-checked'),'true');toggle(f,'BBC');click(f,'Done');await f.flush();assert(f.Prefs.values.serviceGroups.hidden.includes(id));
});

test('detected names are searched, labeled, deduplicated and added as text', async t => {
 const f=await runtime(t,{home:true});f.Services.discover=async()=>({studios:['BBC One','<img src=x onerror=alert(1)>'],tags:['bbc one','BBC iPlayer']});
 await panel(f);click(f,'Add service');click(f,'Find detected names');await f.flush();const search=field(f,'Search detected metadata'), select=field(f,'Detected metadata names');
 assert([...select.options].some(o=>o.textContent==='BBC One (Studio/network / Tag)'));assert.equal(select.querySelector('img'),null);
 search.value='iplayer';search.dispatchEvent(new f.w.Event('input',{bubbles:true}));assert.equal(select.options.length,1);assert.match(select.options[0].textContent,/BBC iPlayer \(Tag\)/);
 select.value='BBC iPlayer';click(f,'Add selected match');assert.equal(field(f,'Service name').value,'BBC iPlayer');assert.equal(field(f,'Matching metadata names').value,'BBC iPlayer');
 click(f,'Done');await f.flush();const value=Object.values(f.Prefs.values.serviceGroups.custom)[0];assert.equal(value.name,'BBC iPlayer');assert.equal(JSON.stringify(value.aliases),'["BBC iPlayer"]');
});

test('discovery failure can retry and dismissed or switched-account results never render', async t => {
 const f=await runtime(t,{home:true});let attempts=0,resolve;
 f.Services.discover=()=>{if(++attempts===1)return Promise.reject(Error('offline'));return new Promise(done=>{resolve=done;});};
 await panel(f);click(f,'Add service');click(f,'Find detected names');await f.flush();assert.match(f.document.querySelector('[role="status"]').textContent,/unavailable/i);click(f,'Retry detected names');assert(resolve);
 f.Customize.dismiss();resolve({studios:['private old name'],tags:[]});await f.flush();assert(!f.document.body.textContent.includes('private old name'));
 f.Services.discover=()=>new Promise(done=>{resolve=done;});await panel(f);click(f,'Add service');click(f,'Find detected names');f.setUser('other');resolve({studios:['private previous account'],tags:[]});await f.flush();assert(!f.document.body.textContent.includes('private previous account'));
});

test('service validation reports invalid or duplicate names and cancelling discards drafts', async t => {
 const f=await runtime(t,{home:true});await panel(f);click(f,'Add service');click(f,'Done');assert.match(f.document.querySelector('[role="alert"]').textContent,/service name/i);
 field(f,'Service name').value='Netflix';click(f,'Save service');assert.match(f.document.querySelector('[role="alert"]').textContent,/already exists/i);
 const name=field(f,'Service name');
 name.value='  oThEr  ';click(f,'Save service');
 const duplicate=f.document.querySelector('[role="alert"]:not([hidden])');
 assert(duplicate,'Other must be rejected as a built-in service name');assert.match(duplicate.textContent,/already exists/i);assert.equal(name.value,'  oThEr  ');
 field(f,'Service name').value='X'.repeat(81);click(f,'Save service');assert.match(f.document.querySelector('[role="alert"]').textContent,/80/);
 field(f,'Service name').value='Service';field(f,'Matching metadata names').value=Array.from({length:21},(_,i)=>'alias '+i).join('\n');click(f,'Save service');assert.match(f.document.querySelector('[role="alert"]').textContent,/20/);
 click(f,'Cancel');click(f,'Done');await f.flush();assert.equal(Object.keys(f.Prefs.values.serviceGroups.custom).length,0);assert(!f.requests.some(r=>r.route==='save'));
});

test('renaming and removing a custom service preserve unrelated groups', async t => {
 const f=await runtime(t,{home:true});await f.Prefs.save({serviceGroups:{custom:{'custom-one':{name:'One',aliases:['One']},'custom-two':{name:'Two',aliases:['Two']}},hidden:{'custom-one':true}}});
 await panel(f);field(f,'Edit service One').click();field(f,'Service name').value='Renamed';field(f,'Matching metadata names').value='Alias';click(f,'Save service');field(f,'Remove service Two').click();click(f,'Done');await f.flush();
 assert.equal(f.Prefs.values.serviceGroups.custom['custom-one'].name,'Renamed');assert(!f.Prefs.values.serviceGroups.custom['custom-two']);assert(f.Prefs.values.serviceGroups.hidden.includes('custom-one'));
});

test('service save failure retains editable choices, prevents duplicate writes and allows retry', async t => {
 let calls=0, rejectFirst, saved;
 const f=await runtime(t,{home:true});f.client.ajax=options=>{calls++;if(calls===1)return new Promise((resolve,reject)=>{rejectFirst=reject;});saved=JSON.parse(options.data).CustomPrefs;return Promise.resolve({});};
 await panel(f);click(f,'Add service');field(f,'Service name').value='BBC';click(f,'Done');await f.flush();
 assert.equal(calls,1);assert.equal(button(f,'Saving…').disabled,true);assert(field(f,'Show BBC'));f.document.querySelector('[aria-label="Close"]').click();assert(f.document.querySelector('.mqx-panel'));
 rejectFirst(Error('offline'));await f.flush();assert(f.document.querySelector('.mqx-panel'));assert.match(f.document.querySelector('.mqx-service-save-error').textContent,/could not be saved/i);assert(field(f,'Show BBC'));
 click(f,'Done');await f.flush();assert.equal(calls,2);assert(!f.document.querySelector('.mqx-scrim:not(.is-leaving)'));const parsed=JSON.parse(saved.serviceGroups);assert.equal(Object.values(parsed.custom)[0].name,'BBC');
});

test('account switch while service save is pending closes the old draft without applying it to the new account', async t => {
 let release;const writes=[];const f=await runtime(t,{home:true});f.client.ajax=options=>{writes.push(options.url);return new Promise(resolve=>{release=resolve;});};
 await panel(f);click(f,'Add service');field(f,'Service name').value='BBC';click(f,'Done');await f.flush();assert(release);assert.equal(writes.length,1);
 f.setUser('other');for(const tick of f.intervals)tick();release({});await f.flush();assert(!f.document.querySelector('.mqx-scrim:not(.is-leaving)'));assert.equal(new URL(writes[0]).searchParams.get('userId'),'viewer');assert.equal(Object.keys(f.Prefs.values.serviceGroups.custom).length,0);
});

for(const outcome of ['success','failure']) test('a hung service save permits explicit dismissal and handles late '+outcome, async t => {
 let finish,fail,calls=0,refreshes=0,invalidations=0;
 const f=await runtime(t,{home:true});f.client.ajax=()=>{calls++;return new Promise((resolve,reject)=>{finish=resolve;fail=reject;});};
 f.Home.refreshAll=()=>{refreshes++;};f.Services.invalidateGroups=()=>{invalidations++;};
 await panel(f);click(f,'Add service');field(f,'Service name').value='BBC';click(f,'Done');await f.flush();assert.equal(calls,1);
 const dismiss=f.document.querySelector('.mqx-service-pending-close');assert(dismiss.hidden);await f.advance(14999);assert(dismiss.hidden);
 await f.advance(1);assert(!dismiss.hidden&&!dismiss.disabled);const message=f.document.querySelector('.mqx-service-save-error').textContent;assert.match(message,/taking longer/i);assert.match(message,/cannot be canceled/i);assert.doesNotMatch(message,/could not be saved/i);
 f.document.querySelector('.mqx-done').dispatchEvent(new f.w.MouseEvent('click',{bubbles:true}));assert.equal(calls,1,'pending write must not be duplicated');dismiss.click();assert(!f.document.querySelector('.mqx-scrim:not(.is-leaving)'));
 if(outcome==='success')finish({});else fail(Error('offline'));await f.flush();assert.equal(calls,1);
 if(outcome==='success'){assert.equal(refreshes,1);assert.equal(invalidations,1);assert.equal(Object.values(f.Prefs.values.serviceGroups.custom)[0].name,'BBC');}
 else {assert.equal(refreshes,0);assert.equal(invalidations,0);assert.equal(Object.keys(f.Prefs.values.serviceGroups.custom).length,0);}
});

for(const outcome of ['success','failure']) test('reopening the same account while a dismissed save is pending shows a closable status and recovers after late '+outcome, async t => {
 let finish,fail,calls=0;const f=await runtime(t,{home:true});
 f.client.ajax=()=>{calls++;return new Promise((resolve,reject)=>{finish=resolve;fail=reject;});};
 await panel(f);click(f,'Add service');field(f,'Service name').value='BBC';click(f,'Done');await f.flush();await f.advance(15000);f.document.querySelector('.mqx-service-pending-close').click();await f.advance(700);await f.flush();
 await f.Customize.show();assert.match(f.document.querySelector('[role="status"]').textContent,/still pending/i);assert(button(f,'Close'));assert.equal(calls,1);
 click(f,'Close');assert(!f.document.querySelector('.mqx-panel'));await f.advance(700);await f.flush();await f.Customize.show();assert.match(f.document.querySelector('[role="status"]').textContent,/cannot be canceled/i);
 if(outcome==='success')finish({});else fail(Error('offline'));await f.flush();assert.equal(f.Prefs.pendingSaves,0);assert.equal(f.Prefs.saveQueues.length,0);await f.advance(500);await f.flush();
 assert(f.document.querySelector('[aria-controls="mqx-sec-service-groups"]'),'normal Customize returns after pending write settles');assert.equal(calls,1);
});

for(const change of ['user','endpoint','server']) test('a hung save cannot block a replacement '+change+' actor from loading and saving', {timeout:3000}, async t => {
 let release,first=true;const f=await runtime(t),writes=[];const original=f.client;
 original.ajax=options=>{writes.push(options.url);if(first){first=false;return new Promise(resolve=>{release=resolve;});}return Promise.resolve({});};
 const old=f.Prefs.save({motion:'off'}),oldWrite=f.Prefs.saving;await f.flush();assert(release);assert.equal(f.Prefs.pendingSaves,1);
 if(change==='user')f.setUser('other');else if(change==='endpoint')f.w.ApiClient={...original,getUrl:(...args)=>original.getUrl(...args).replace('jellyfin.test','other.test')};else original.serverId=()=> 'other-server';
 await f.Prefs.load(true);assert(await f.Prefs.save({theme:'off'}));assert.equal(writes.length,2);assert.equal(f.Prefs.pendingSaves,1);
 assert.equal(await old,false,'the retired caller returns while its native write is still held');
 assert.equal(f.Prefs.pendingSaves,1,'the retired native write still owns its queue');
 release({});assert.equal(await oldWrite,false);assert.equal(f.Prefs.pendingSaves,0);assert.equal(f.Prefs.saveQueues.length,0);assert.equal(f.Prefs.values.theme,'off');
});

for(const replacement of [true]) test('same-record writes serialize across retired actors and replacement client '+replacement, {timeout:3000}, async t => {
 const records=new Map(),writes=[],reads=[];let release;
 const f=await runtime(t);const original=f.client;
 const key=url=>{const u=new URL(url);return u.origin+u.pathname+'?userId='+u.searchParams.get('userId');};
 original.getJSON=async url=>{reads.push(key(url));return structuredClone(records.get(key(url))||{CustomPrefs:{}});};
 original.ajax=options=>{const id=key(options.url),payload=JSON.parse(options.data);writes.push(id);if(writes.length===1)return new Promise(resolve=>{release=()=>{records.set(id,payload);resolve({});};});records.set(id,payload);return Promise.resolve({});};
 const owner=f.Prefs.scope(),old=f.Prefs.save({motion:'off'});await f.flush();assert(release);
 f.setUser('other');assert(await f.Prefs.save({theme:'off'}));
 original.serverId=()=> 'other-server';original.getUrl=(path,params)=>{const u=new URL(path,'https://other.test/');for(const [k,v] of Object.entries(params||{}))u.searchParams.set(k,v);return u.href;};
 assert(await f.Prefs.save({home:'off'}));
 original.serverId=()=>owner.server;original.getUrl=(path,params)=>{const u=new URL(path,'https://jellyfin.test/');for(const [k,v] of Object.entries(params||{}))u.searchParams.set(k,v);return u.href;};
 f.setUser('viewer');if(replacement)f.w.ApiClient={...original,getUrl:(...args)=>original.getUrl(...args)+'&api_key=fresh-session'};
 const current=f.Prefs.scope();assert.equal(f.Prefs.sessionLifetime.isActive(owner),false);assert.notEqual(current.ownerGeneration,owner.ownerGeneration);
 const before=reads.length,next=f.Prefs.save({hero:'latest'});await f.flush();assert.equal(writes.length,3);assert.equal(reads.length,before,'fresh read waits for the old POST');
 release();assert.equal(await old,false,'retired actor cannot publish UI values');assert(await next);assert.equal(writes.length,4);
 await f.Prefs.load(true);assert.equal(f.Prefs.values.hero,'latest');assert.equal(f.Prefs.values.motion,'off');assert(f.Prefs.sessionLifetime.isActive(f.Prefs.loadedScope));assert.equal(f.Prefs.pendingSaves,0);assert.equal(f.Prefs.saveQueues.length,0);
});

test('a rejected retired write releases the same-record lane for a fresh merge', {timeout:3000}, async t => {
 let reject,posts=0,record={CustomPrefs:{opaque:'preserved'}};const f=await runtime(t);
 f.client.getJSON=async()=>structuredClone(record);
 f.client.ajax=options=>{if(++posts===1)return new Promise((_,fail)=>{reject=fail;});record=JSON.parse(options.data);return Promise.resolve({});};
 const old=f.Prefs.save({motion:'off'});await f.flush();assert(reject);
 f.setUser('other');f.Prefs.scope();f.setUser('viewer');const next=f.Prefs.save({hero:'latest'});await f.flush();assert.equal(posts,1);
 reject(Error('server rejected old request'));assert.equal(await old,false);assert(await next);assert.equal(posts,2);
 await f.Prefs.load(true);assert.equal(f.Prefs.values.hero,'latest');assert.equal(f.Prefs.values.motion,'on');assert.equal(record.CustomPrefs.opaque,'preserved');assert.equal(f.Prefs.pendingSaves,0);
});

test('a dismissed pending service write does not block another account and is rejoined when returning', {timeout:5000}, async t => {
 const profiles={viewer:{},other:{}};let release,viewerWrites=0,otherWrites=0;
 const f=await runtime(t,{home:true,response:(route,query)=>route==='DisplayPreferences/velvetfin'?{CustomPrefs:{...profiles[query.get('userId')]}}:undefined});
 f.client.ajax=options=>{const uid=new URL(options.url).searchParams.get('userId'),payload=JSON.parse(options.data).CustomPrefs;if(uid==='viewer'){viewerWrites++;return new Promise(resolve=>{release=()=>{profiles.viewer=payload;resolve({});};});}otherWrites++;profiles.other=payload;return Promise.resolve({});};
 await panel(f);click(f,'Add service');field(f,'Service name').value='BBC';click(f,'Done');await f.flush();assert(release);
 f.setUser('other');for(const tick of f.intervals)tick();await f.flush();assert(!f.document.querySelector('.mqx-panel'));await panel(f);click(f,'Add service');field(f,'Service name').value='Other account';click(f,'Done');await f.flush();assert.equal(otherWrites,1);
 f.setUser('viewer');for(const tick of f.intervals)tick();await f.flush();await f.Customize.show();assert.match(f.document.querySelector('[role="status"]').textContent,/still pending/i);assert.equal(viewerWrites,1);
 release();await f.flush();await f.advance(500);await f.flush();assert(field(f,'Show BBC'));assert.equal(viewerWrites,1);assert.equal(otherWrites,1);assert.equal(f.Prefs.pendingSaves,0);assert.equal(f.Prefs.saveQueues.length,0);
});

test('dismissing a slow preference read prevents a later write and stale migration', async t => {
 const f=await runtime(t,{home:true});let release,posts=0;await panel(f);click(f,'Add service');field(f,'Service name').value='BBC';
 const previous=f.client.getJSON;f.client.getJSON=url=>new URL(url).pathname.endsWith('/velvetfin')?new Promise(resolve=>{release=resolve;}):previous(url);f.client.ajax=async()=>{posts++;};
 click(f,'Done');await f.flush();assert(release);await f.advance(15000);f.document.querySelector('.mqx-service-pending-close').click();release({CustomPrefs:{}});await f.flush();assert.equal(posts,0);assert.equal(f.Prefs.pendingSaves,0);assert.equal(f.Prefs.saveQueues.length,0);
});

test('an already dismissed save owner cannot initiate a preference read', async t => {
 const f=await runtime(t);const before=f.requests.length;assert.equal(await f.Prefs.save({serviceGroups:{hidden:{netflix:true},custom:{}}},()=>false),false);assert.equal(f.requests.length,before);assert.equal(f.Prefs.pendingSaves,0);
});

test('concurrent limit and duplicate-name conflicts reject without overwriting the server', async t => {
 const groups={};for(let i=0;i<40;i++)groups['custom-'+i]={name:'Service '+i,aliases:['Alias '+i]};
 let server={serviceGroups:JSON.stringify({hidden:[],custom:groups}),opaque:'keep'},writes=0;
 const f=await runtime(t,{response:route=>route==='DisplayPreferences/velvetfin'?{CustomPrefs:{...server}}:undefined,beforeRun(w,c){c.ajax=async options=>{writes++;server=JSON.parse(options.data).CustomPrefs;};}});
 assert.equal(await f.Prefs.save({serviceGroups:{custom:{'custom-new':{name:'BBC',aliases:['BBC']}},hidden:{}}}),false);assert.equal(writes,0);assert.equal(Object.keys(JSON.parse(server.serviceGroups).custom).length,40);
 assert.equal(await f.Prefs.save({serviceGroups:{custom:{'custom-0':{name:'service 1',aliases:['New']}},hidden:{}}}),false);assert.equal(writes,0);assert.equal(server.opaque,'keep');
 assert(await f.Prefs.save({serviceGroups:{custom:{'custom-0':null,'custom-new':{name:'BBC',aliases:['BBC']}},hidden:{}}}));assert.equal(writes,1);assert.equal(Object.keys(JSON.parse(server.serviceGroups).custom).length,40);
});

test('real discovery feeds the chooser and reuses the actor-scoped catalog after a group save', async t => {
 const f=await runtime(t,{home:true});f.series[0].Studios=[{Name:'BBC One'}];f.movies[0].Tags=['BBC iPlayer'];f.Services.invalidate();
 await panel(f);click(f,'Add service');click(f,'Find detected names');await f.flush();
 const select=field(f,'Detected metadata names');assert([...select.options].some(option=>option.textContent==='BBC One (Studio/network)'));assert([...select.options].some(option=>option.textContent==='BBC iPlayer (Tag)'));
 const scans=()=>f.requests.filter(request=>request.route==='Items'&&String(request.query.Fields).includes('Studios,Tags')).length;
 const before=scans();assert(before>0);select.value='BBC One';click(f,'Add selected match');click(f,'Done');await f.flush();
 const groups=await f.Services.groups();assert(groups.some(group=>group.name==='BBC One'&&group.shows.some(item=>item.Id===f.series[0].Id)));assert.equal(scans(),before,'saving personal groups should regroup the still-valid catalog');
});

test('refresh detected names scans again immediately and replaces changed metadata', async t => {
 const f=await runtime(t,{home:true});f.series[0].Studios=[{Name:'Old studio'}];f.Services.invalidate();
 await panel(f);click(f,'Add service');click(f,'Find detected names');await f.flush();
 const select=field(f,'Detected metadata names'),scans=()=>f.requests.filter(request=>request.route==='Items'&&String(request.query.Fields).includes('Studios,Tags')).length;
 assert([...select.options].some(option=>option.value==='Old studio'));const before=scans();
 f.series[0].Studios=[{Name:'New studio'}];click(f,'Refresh detected names');await f.flush();
 assert(scans()>before);assert([...select.options].some(option=>option.value==='New studio'));assert(![...select.options].some(option=>option.value==='Old studio'));
 const after=scans();await f.Services.discover();assert.equal(scans(),after,'ordinary discovery reuses the refreshed catalog');
});

test('refresh results do not render after an account switch', async t => {
 const f=await runtime(t,{home:true});await panel(f);click(f,'Add service');click(f,'Find detected names');await f.flush();
 let release;f.Data.allServiceTitles=scan=>{f.Visibility.captureRevision(scan,f.Data.scope());return new Promise(resolve=>{release=resolve;});};
 click(f,'Refresh detected names');await f.flush();assert(release);f.setUser('other');
 release([{Id:'private',Studios:[{Name:'Previous account studio'}]}]);await f.flush();
 assert(!f.document.body.textContent.includes('Previous account studio'));
});

test('real discovery invalidated by account or hidden-library changes does not reveal stale names', async t => {
 for(const change of ['account','hidden']) {
  const f=await runtime(t,{home:true});await panel(f);click(f,'Add service');f.Services.invalidate();let release,calls=0;
  f.Data.allServiceTitles=scan=>{f.Visibility.captureRevision(scan,f.Data.scope());if(++calls>1)return Promise.reject(new f.VisibilityChangedError());return new Promise(resolve=>{release=resolve;});};
  click(f,'Find detected names');await f.flush();assert(release);
  if(change==='account')f.setUser('other');else f.Prefs.values.libsHidden=['movies'];
  release([{Id:'private',Type:'Movie',Studios:[{Name:'Previous private name'}],Tags:['Private tag']}]);await f.flush();
  assert(!f.document.body.textContent.includes('Previous private name'));assert(!f.document.body.textContent.includes('Private tag'));
  if(change==='hidden')assert.match(f.document.querySelector('[role="status"]').textContent,/unavailable/i);
 }
});

test('invalid service patches cannot write and unknown hidden IDs are ignored', async t => {
 const f=await runtime(t), invalid=[null,[], 'bad', {custom:{'custom-a':42}}, {custom:{'custom-a':{name:'Valid',aliases:[null]}}}, {custom:{'custom-a':{name:'Valid',aliases:['x'.repeat(81)]}}}, {custom:{'custom-a':{name:'Valid',aliases:Array.from({length:21},(_,i)=>'alias '+i)}}}, {custom:{'custom-a':{name:'Valid',aliases:[' ','']}}}];
 for(const value of invalid){assert.equal(await f.Prefs.save({serviceGroups:value}),false);assert(!f.requests.some(r=>r.route==='save'));}
 assert(await f.Prefs.save({serviceGroups:{hidden:{unknown:true,netflix:true},custom:{}}}));
 assert.equal(JSON.stringify(f.Prefs.values.serviceGroups.hidden),'["netflix"]');
});

test('detected choices reject duplicates, oversize names and additions above the alias limit', async t => {
 const f=await runtime(t,{home:true});f.Services.discover=async()=>({studios:['','X'.repeat(81),'BBC','bbc',...Array.from({length:101},(_,i)=>'Station '+i)],tags:['BBC']});
 await panel(f);click(f,'Add service');click(f,'Find detected names');await f.flush();
 const select=field(f,'Detected metadata names'), search=field(f,'Search detected metadata');
 assert.equal(select.options.length,100);assert.match(f.document.querySelector('[role="status"]').textContent,/Showing 100 of 102/);
 search.value='BBC';search.dispatchEvent(new f.w.Event('input',{bubbles:true}));assert.equal(select.options.length,1);select.value='BBC';
 field(f,'Service name').value='Custom';field(f,'Matching metadata names').value=' bbc ';click(f,'Add selected match');assert.match(f.document.querySelector('[role="alert"]').textContent,/already listed/i);
 field(f,'Matching metadata names').value=Array.from({length:20},(_,i)=>'alias '+i).join('\n');click(f,'Add selected match');assert.match(f.document.querySelector('[role="alert"]').textContent,/at most 20/i);
 field(f,'Matching metadata names').value='X'.repeat(81);click(f,'Save service');assert.match(f.document.querySelector('[role="alert"]').textContent,/at most 80/i);
 search.value='no result';search.dispatchEvent(new f.w.Event('input',{bubbles:true}));assert.match(f.document.querySelector('[role="status"]').textContent,/No matching names/);
});

test('removing the service currently being edited closes its draft', async t => {
 const f=await runtime(t,{home:true});assert(await f.Prefs.save({serviceGroups:{custom:{'custom-one':{name:'One',aliases:['One']}},hidden:{}}}));
 await panel(f);field(f,'Edit service One').click();field(f,'Service name').value='Unsaved';field(f,'Remove service One').click();
 assert(f.document.querySelector('.mqx-service-editor').hidden);click(f,'Done');await f.flush();assert.equal(Object.keys(f.Prefs.values.serviceGroups.custom).length,0);
});

test('successful service save clears and closes an active service browse', async t => {
 const f=await runtime(t,{home:true});let closed=0,invalidations=0,refreshes=0;
 f.Browse.last={key:'service:netflix'};f.Browse.key='service:netflix';f.Browse.isOpen=()=>true;f.Browse.close=opts=>{assert.equal(opts.fromUrl,true);closed++;};f.Services.invalidateGroups=()=>{invalidations++;};f.Home.refreshAll=()=>{refreshes++;};
 await panel(f);toggle(f,'Netflix');click(f,'Done');await f.flush();assert.equal(f.Browse.last,null);assert.equal(closed,1);assert.equal(invalidations,1);assert.equal(refreshes,1);
});

test('M-2 a service save leaves an unrelated open Browse feed and its cache in place',async t=>{
 const f=await runtime(t,{home:true});f.Browse.open('latestMovies');await f.flush();
 const node=f.Browse.node,last=f.Browse.last;assert(node?.isConnected);
 let invalidations=0,refreshes=0;
 const invalidate=f.Services.invalidateGroups;
 f.Services.invalidateGroups=function(){assert.equal(this,f.Services);invalidations++;return invalidate.call(this);};
 f.Home.refreshAll=function(){assert.equal(this,f.Home);refreshes++;};
 await panel(f);toggle(f,'Netflix');click(f,'Done');await f.flush();
 assert.equal(invalidations,1);assert.equal(refreshes,1);
 assert.equal(f.Browse.node,node);assert.equal(f.Browse.last,last);assert(f.Browse.isOpen());
});

test('resetting the look validates an open service draft before saving', async t => {
 const f=await runtime(t,{home:true,config:{userLook:true}});await panel(f);click(f,'Add service');
 click(f,'Reset look to default');assert.match(f.document.querySelector('[role="alert"]').textContent,/service name/i);assert(f.document.querySelector('.mqx-panel'));assert(!f.requests.some(r=>r.route==='save'));
 field(f,'Service name').value='BBC';click(f,'Reset look to default');await f.flush();assert.equal(Object.values(f.Prefs.values.serviceGroups.custom)[0].name,'BBC');
 await f.advance(200);await f.flush();assert(f.document.querySelector('.mqx-panel'),'the reset reopens Customize after a successful save');
});

test('resetting the look retains service choices and reports a failed save for retry', async t => {
 const f=await runtime(t,{home:true,config:{userLook:true}});let calls=0;
 f.client.ajax=async()=>{if(++calls===1)throw Error('offline');return {};};
 await panel(f);click(f,'Add service');field(f,'Service name').value='BBC';click(f,'Reset look to default');await f.flush();
 assert.equal(calls,1);assert(field(f,'Show BBC'));assert.match(f.document.querySelector('.mqx-service-save-error').textContent,/could not be saved/i);assert(f.document.querySelector('.mqx-panel'));
 click(f,'Done');await f.flush();assert.equal(calls,2);assert.equal(Object.values(f.Prefs.values.serviceGroups.custom)[0].name,'BBC');await f.advance(200);await f.flush();assert(!f.document.querySelector('.mqx-panel'),'a retry must not reuse the failed reset reopen');
});

test('a collapsed service draft reveals and focuses its validation error on Done', async t => {
 const f=await runtime(t,{home:true,config:{userLook:true}});await panel(f);click(f,'Add service');
 const header=f.document.querySelector('[aria-controls="mqx-sec-service-groups"]'),body=f.document.querySelector('#mqx-sec-service-groups');header.click();assert(body.hidden);
 click(f,'Done');const error=f.document.querySelector('.mqx-service-error');assert.equal(header.getAttribute('aria-expanded'),'true');assert(!body.hidden&&!error.hidden);assert.match(error.textContent,/service name/i);assert.equal(f.document.activeElement,error);assert(!f.requests.some(r=>r.route==='save'));
 field(f,'Service name').value='BBC';click(f,'Done');await f.flush();assert.equal(Object.values(f.Prefs.values.serviceGroups.custom)[0].name,'BBC');
});

test('a blocked reset does not reopen after the service draft is corrected and saved', async t => {
 const f=await runtime(t,{home:true,config:{userLook:true}});await panel(f);click(f,'Add service');
 const header=f.document.querySelector('[aria-controls="mqx-sec-service-groups"]');header.click();click(f,'Reset look to default');
 assert.equal(header.getAttribute('aria-expanded'),'true');assert.equal(f.document.activeElement,f.document.querySelector('.mqx-service-error'));
 field(f,'Service name').value='BBC';click(f,'Done');await f.flush();await f.advance(200);await f.flush();assert(!f.document.querySelector('.mqx-panel'));
});

test('a duplicate final service name blocks reset and focuses the error without reopening on retry', async t => {
 const f=await runtime(t,{home:true,config:{userLook:true}});
 assert(await f.Prefs.save({serviceGroups:{custom:{'custom-one':{name:'One',aliases:['One']},'custom-two':{name:'Two',aliases:['Two']}},hidden:{}}}));
 await panel(f);field(f,'Edit service One').click();field(f,'Service name').value='Two';click(f,'Save service');click(f,'Reset look to default');
 const error=f.document.querySelector('.mqx-service-save-error');assert(!error.hidden);assert.match(error.textContent,/name/i);assert.equal(f.document.activeElement,error);
 field(f,'Edit service Two').click();field(f,'Service name').value='Three';click(f,'Save service');click(f,'Done');await f.flush();await f.advance(200);await f.flush();assert(!f.document.querySelector('.mqx-panel'));
});

test('a reset save settling after an account switch cannot reopen Customize', async t => {
 const f=await runtime(t,{home:true,config:{userLook:true}});let release;f.client.ajax=()=>new Promise(resolve=>{release=resolve;});
 await panel(f);click(f,'Add service');field(f,'Service name').value='BBC';click(f,'Reset look to default');await f.flush();assert(release);
 f.setUser('other');for(const tick of f.intervals)tick();release({});await f.flush();await f.advance(200);await f.flush();assert(!f.document.querySelector('.mqx-panel'));assert.equal(Object.keys(f.Prefs.values.serviceGroups.custom).length,0);
});

for(const timing of ['delay','load']) test('reset does not reopen after navigating away and back during '+timing, async t => {
 const f=await runtime(t,{home:true,config:{userLook:true}});await panel(f);click(f,'Add service');field(f,'Service name').value='BBC';click(f,'Reset look to default');await f.flush();
 let release;
 if(timing==='load') {
  const original=f.Prefs.load.bind(f.Prefs);f.Prefs.load=(...args)=>new Promise(resolve=>{release=()=>resolve(original(...args));});
  await f.advance(200);await f.flush();assert(release);
 }
 const originalUrl=f.w.location.href,otherUrl=originalUrl+'#other';
 f.w.dispatchEvent(new f.w.HashChangeEvent('hashchange',{oldURL:originalUrl,newURL:otherUrl}));
 f.w.dispatchEvent(new f.w.HashChangeEvent('hashchange',{oldURL:otherUrl,newURL:originalUrl}));
 if(release)release();else await f.advance(200);
 await f.flush();assert(!f.document.querySelector('.mqx-panel'));
});

test('reset does not reopen after navigating away and back while its save is pending', async t => {
 const f=await runtime(t,{home:true,config:{userLook:true}});let release;f.client.ajax=()=>new Promise(resolve=>{release=resolve;});
 await panel(f);click(f,'Add service');field(f,'Service name').value='BBC';click(f,'Reset look to default');await f.flush();assert(release);
 const originalUrl=f.w.location.href,otherUrl=originalUrl+'#other';
 f.w.dispatchEvent(new f.w.HashChangeEvent('hashchange',{oldURL:originalUrl,newURL:otherUrl}));
 f.w.dispatchEvent(new f.w.HashChangeEvent('hashchange',{oldURL:otherUrl,newURL:originalUrl}));
 release({});await f.flush();await f.advance(200);await f.flush();assert(!f.document.querySelector('.mqx-panel'));assert.equal(Object.values(f.Prefs.values.serviceGroups.custom)[0].name,'BBC');
});

test('service IDs fail safely when secure randomness is unavailable or collides', async t => {
 const f=await runtime(t,{home:true}),existing='custom-'+'00'.repeat(16);
 assert(await f.Prefs.save({serviceGroups:{custom:{[existing]:{name:'Existing',aliases:['Existing']}},hidden:{}}}));
 const random=f.w.crypto.getRandomValues.bind(f.w.crypto);f.w.crypto.getRandomValues=()=>{throw Error('unavailable');};
 await panel(f);click(f,'Add service');field(f,'Service name').value='BBC';click(f,'Save service');assert.match(f.document.querySelector('[role="alert"]').textContent,/could not be created/i);
 f.w.crypto.getRandomValues=bytes=>bytes.fill(0);click(f,'Save service');assert.match(f.document.querySelector('[role="alert"]').textContent,/could not be created/i);
 f.w.crypto.getRandomValues=random;click(f,'Save service');click(f,'Done');await f.flush();assert.equal(Object.keys(f.Prefs.values.serviceGroups.custom).length,2);assert.equal(f.Prefs.values.serviceGroups.custom[existing].name,'Existing');
});

test('the 40-service limit disables creating another group without changing saved groups', async t => {
 const f=await runtime(t,{home:true}),custom={};for(let i=0;i<40;i++)custom['custom-'+i]={name:'Service '+i,aliases:['Alias '+i]};
 assert(await f.Prefs.save({serviceGroups:{custom,hidden:{}}}));await panel(f);assert(button(f,'Add service').disabled);toggle(f,'Netflix');toggle(f,'Netflix');click(f,'Done');await f.flush();
 assert.equal(Object.keys(f.Prefs.values.serviceGroups.custom).length,40);assert(!f.Prefs.values.serviceGroups.hidden.includes('netflix'));
});

test('a service save completing after an unobserved account switch closes the old panel', async t => {
 const f=await runtime(t,{home:true});let release;f.client.ajax=()=>new Promise(resolve=>{release=resolve;});
 await panel(f);click(f,'Add service');field(f,'Service name').value='BBC';click(f,'Done');await f.flush();f.setUser('other');release({});await f.flush();
 assert(!f.document.querySelector('.mqx-panel'));assert.equal(Object.keys(f.Prefs.values.serviceGroups.custom).length,0);
});

test('pending Customize traps Tab, dismisses on Escape, and closes after an account switch', async t => {
 const f=await runtime(t,{home:true});let release;f.client.ajax=()=>new Promise(resolve=>{release=resolve;});
 const save=f.Prefs.save({motion:'off'}),write=f.Prefs.saving;await f.flush();assert(release);await f.Customize.show();
 assert.match(f.document.querySelector('[role="status"]').textContent,/still pending/i);const close=button(f,'Close');assert.equal(f.document.activeElement,close);
 const tab=new f.w.KeyboardEvent('keydown',{key:'Tab',bubbles:true,cancelable:true});f.document.dispatchEvent(tab);assert(tab.defaultPrevented);assert.equal(f.document.activeElement,close);
 f.document.dispatchEvent(new f.w.KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true}));assert(f.document.querySelector('.mqx-panel'));
 f.document.dispatchEvent(new f.w.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));assert(!f.document.querySelector('.mqx-panel'));close.click();
 await f.advance(700);await f.flush();await f.Customize.show();assert(f.document.querySelector('.mqx-panel'));f.setUser('other');await f.advance(500);assert(!f.document.querySelector('.mqx-panel'));
 assert.equal(await save,false,'the previous Customize caller can settle before the server responds');
 release({});assert.equal(await write,false);await f.flush();
 assert(!f.document.querySelector('.mqx-panel'),'late completion cannot reopen Customize');
});

test('Tab remains trapped while all service-save controls are disabled', async t => {
 const f=await runtime(t,{home:true});let release;f.client.ajax=()=>new Promise(resolve=>{release=resolve;});
 await panel(f);click(f,'Add service');field(f,'Service name').value='BBC';click(f,'Done');await f.flush();assert(release);
 const tab=new f.w.KeyboardEvent('keydown',{key:'Tab',bubbles:true,cancelable:true});f.document.dispatchEvent(tab);assert(tab.defaultPrevented);assert(f.document.querySelector('.mqx-panel'));
 release({});await f.flush();assert(!f.document.querySelector('.mqx-panel'));
});

test('an unexpected rejected save preserves the service editor for retry', async t => {
 const f=await runtime(t,{home:true});const save=f.Prefs.save.bind(f.Prefs);let calls=0;
 f.Prefs.save=(...args)=>++calls===1?Promise.reject(Error('unexpected failure')):save(...args);
 await panel(f);click(f,'Add service');field(f,'Service name').value='BBC';click(f,'Done');await f.flush();assert.match(f.document.querySelector('.mqx-service-save-error').textContent,/could not be saved/i);assert(field(f,'Show BBC'));
 click(f,'Done');await f.flush();assert.equal(calls,2);assert.equal(Object.values(f.Prefs.values.serviceGroups.custom)[0].name,'BBC');
});

test('a canceled owner ignores a late current-preference response', async t => {
 const f=await runtime(t);let accepted=true,release,writes=0;
 f.client.getJSON=()=>new Promise(resolve=>{release=resolve;});
 f.client.ajax=async()=>{writes++;};
 const pending=f.Prefs.readRecord('viewer',()=>accepted);await f.flush();assert(release);accepted=false;release({CustomPrefs:{motion:'off'}});assert.equal(await pending,null);assert.equal(writes,0);
});

test('Escape cannot dismiss an in-flight service save; explicit timeout dismissal is idempotent', async t => {
 const f=await runtime(t,{home:true});let release,writes=0;f.client.ajax=()=>{writes++;return new Promise(resolve=>{release=resolve;});};
 await panel(f);click(f,'Add service');field(f,'Service name').value='BBC';click(f,'Done');await f.flush();
 f.document.dispatchEvent(new f.w.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));assert(f.document.querySelector('.mqx-panel'));assert.equal(writes,1);
 await f.advance(15000);const dismiss=f.document.querySelector('.mqx-service-pending-close');assert(!dismiss.hidden);dismiss.click();dismiss.click();assert(!f.document.querySelector('.mqx-panel'));
 release({});await f.flush();assert.equal(writes,1);assert.equal(f.Prefs.pendingSaves,0);
});

test('a pending-save timeout does not display an old-account warning after the account changes', async t => {
 const f=await runtime(t,{home:true});let release;f.client.ajax=()=>new Promise(resolve=>{release=resolve;});
 await panel(f);click(f,'Add service');field(f,'Service name').value='BBC';click(f,'Done');await f.flush();const error=f.document.querySelector('.mqx-service-save-error'),dismiss=f.document.querySelector('.mqx-service-pending-close');
 const initial=error.textContent;f.setUser('other');await f.advance(15000);assert.equal(error.textContent,initial);assert.doesNotMatch(error.textContent,/taking longer/i);assert(dismiss.hidden);release({});await f.flush();assert(!f.document.querySelector('.mqx-panel'));
});

test('an already-queued pending-dialog check cannot revive a dismissed panel', async t => {
 const f=await runtime(t,{home:true});let release;f.client.ajax=()=>new Promise(resolve=>{release=resolve;});
 const save=f.Prefs.save({motion:'off'});await f.flush();await f.Customize.show();
 const check=[...f.timers.values()].find(task=>task.at===f.w.Date.now()+500);assert(check,'missing pending-dialog timer');
 click(f,'Close');assert(!f.document.querySelector('.mqx-panel'));check.fn();assert(!f.document.querySelector('.mqx-panel'));release({});await save;
});

test('a duplicate pending-dialog callback cannot leave an extra polling timer', async t => {
 const f=await runtime(t,{home:true});let release;f.client.ajax=()=>new Promise(resolve=>{release=resolve;});
 const save=f.Prefs.save({motion:'off'});await f.flush();await f.Customize.show();
 const polls=()=>[...f.timers].filter(([,task])=>task.at===f.w.Date.now()+500);
 const pending=polls();assert.equal(pending.length,1);
 const [[id,check]]=pending;f.timers.delete(id);
 check.fn();check.fn();
 assert.equal(polls().length,1,'only one successor checks the pending save');
 click(f,'Close');assert.equal(polls().length,0);
 release({});await save;
});

for (const retiredBy of ['navigation', 'silent navigation', 'a replacement session']) {
 test('M-4 the pending Customize status retires on ' + retiredBy, async t => {
  const f = await runtime(t, {home: true});
  let release;
  f.client.ajax = () => new Promise(resolve => { release = resolve; });
  const save = f.Prefs.save({ motion: 'off' });
  try {
   await f.flush();
   assert(release, 'the native write is still pending');
   await f.Customize.show();
   const pending = f.document.querySelector('.mqx-panel');
   assert.match(pending.querySelector('[role="status"]').textContent, /still pending/i);
   const poll = [...f.timers].find(([, task]) => task.at === f.w.Date.now() + 500);
   assert(poll, 'the pending status owns one poll');

   if (retiredBy !== 'a replacement session') {
    const oldURL = f.w.location.href;
    const state = { ...f.w.history.state, nativeView: 'search' };
    const back = t.mock.method(f.w.history, 'back', () => {});
    f.w.history.replaceState(state, '', '#/search');
    if (retiredBy === 'navigation') {
     f.w.dispatchEvent(new f.w.HashChangeEvent('hashchange', { oldURL, newURL: f.w.location.href }));
    } else {
     await f.advance(500);
    }
    assert.equal(back.mock.calls.length, 0, 'retiring the dialog cannot navigate away from the new page');
    assert.deepEqual(f.w.history.state, state, 'the new page keeps native history state');
   } else {
    f.setUser('other');
    await f.Prefs.load(true);
    assert.equal(f.Prefs.loadedFor, 'other');
   }
   assert(!pending.isConnected, 'the waiting status leaves as soon as retirement is observed');
   assert.equal(f.Customize.open, false);
   assert(!f.timers.has(poll[0]), 'the retired panel releases its poll');
   poll[1].fn();
   release({});
   await save;
   await f.flush();
   assert(!f.document.querySelector('.mqx-panel'), 'late completion must not reopen Customize');
   await f.Customize.show();
   assert(f.document.querySelector('.mqx-panel #mqx-title'), 'the current view can open Customize explicitly');
  } finally {
   release?.({});
   await save;
  }
 });
}

test('an already-queued timeout is harmless after the service save completes', async t => {
 const f=await runtime(t,{home:true});let release;f.client.ajax=()=>new Promise(resolve=>{release=resolve;});
 await panel(f);click(f,'Add service');field(f,'Service name').value='BBC';click(f,'Done');await f.flush();
 const timeout=[...f.timers.values()].find(task=>task.at===f.w.Date.now()+15000);assert(timeout,'missing service-save timeout');const error=f.document.querySelector('.mqx-service-save-error');
 release({});await f.flush();assert(!f.document.querySelector('.mqx-panel'));const initial=error.textContent;timeout.fn();assert.equal(error.textContent,initial);assert.doesNotMatch(error.textContent,/taking longer/i);assert(!f.document.querySelector('.mqx-panel'));
});

test('a failed save cannot show its queued timeout during the next save', async t => {
 const f=await runtime(t,{home:true});
 let rejectFirst, finishRetry, calls=0;
 f.Prefs.save=()=>++calls===1?new Promise((_,reject)=>{rejectFirst=reject;}):new Promise(resolve=>{finishRetry=resolve;});
 await panel(f);click(f,'Add service');field(f,'Service name').value='BBC';click(f,'Done');
 const first=[...f.timers.values()].find(task=>task.at===f.w.Date.now()+15000);
 assert(first,'missing first save timeout');
 await f.advance(10000);rejectFirst(Error('fixture save failed'));await f.flush();
 const error=f.document.querySelector('.mqx-service-save-error'),dismiss=f.document.querySelector('.mqx-service-pending-close');
 assert.match(error.textContent,/could not be saved/i);
 click(f,'Done');assert.equal(calls,2);await f.advance(5000);first.fn();
 assert.match(error.textContent,/^Saving settings/,'the retry still owns the saving message');
 assert(dismiss.hidden,'the retry cannot be dismissed before its own deadline');
 await f.advance(9999);assert(dismiss.hidden);
 await f.advance(1);assert(!dismiss.hidden);assert.match(error.textContent,/taking longer/i);
 finishRetry(true);await f.flush();assert(!f.document.querySelector('.mqx-panel'));
});

test('stale pending-dialog cleanup preserves a replacement dialog owner', async t => {
 const f=await runtime(t,{home:true});let release;f.client.ajax=()=>new Promise(resolve=>{release=resolve;});
 const save=f.Prefs.save({motion:'off'});await f.flush();await f.Customize.show();
 const oldDismiss=f.Customize.dismiss,oldPanel=f.document.querySelector('.mqx-panel');assert(oldPanel);
 const replacementPanel=f.document.createElement('div');replacementPanel.className='mqx-panel';f.document.body.append(replacementPanel);
 const replacementDismiss=()=>replacementPanel.remove();f.Customize.dismiss=replacementDismiss;f.Customize.open=true;
 oldDismiss();assert(!oldPanel.isConnected);assert(replacementPanel.isConnected);assert.equal(f.Customize.dismiss,replacementDismiss);assert.equal(f.Customize.open,true);
 replacementDismiss();f.Customize.dismiss=null;f.Customize.open=false;release({});await save;
});

test('a replaced service draft ignores the former draft discovery ticket', async t => {
 const f=await runtime(t,{home:true}),requests=[];
 f.Services.discover=()=>new Promise(resolve=>requests.push(resolve));
 await panel(f);
 click(f,'Add service');click(f,'Find detected names');await f.flush();
 click(f,'Cancel');click(f,'Add service');click(f,'Find detected names');await f.flush();
 assert.equal(requests.length,2);
 const chooser=field(f,'Detected metadata names'),status=f.document.querySelector('.mqx-service-editor [role="status"]');
 requests[0]({studios:['Former draft'],tags:[]});await f.flush();
 assert(chooser.hidden,'a superseded discovery must not reveal its choices');
 assert(![...chooser.options].some(option=>option.value==='Former draft'));
 assert.equal(status.textContent,'Loading detected names…');
 assert(button(f,'Find detected names').disabled);
 requests[1]({studios:[],tags:['Current draft']});await f.flush();
 assert(!chooser.hidden);
 assert.deepEqual([...chooser.options].map(option=>option.value),['Current draft']);
 assert(!button(f,'Refresh detected names').disabled);
});

test('a dismissed successful save may finish but cannot refresh a replacement actor',async t=>{
 const f=await runtime(t,{home:true});let finish,posts=0,refreshes=0,invalidations=0;
 f.Home.refreshAll=()=>{refreshes++;};f.Services.invalidateGroups=()=>{invalidations++;};
 f.Prefs.save=()=>{posts++;return new Promise(resolve=>{finish=resolve;});};
 await panel(f);click(f,'Add service');field(f,'Service name').value='Local';click(f,'Done');await f.flush();
 assert.equal(posts,1);await f.advance(15000);f.document.querySelector('.mqx-service-pending-close').click();
 assert(!f.Customize.open);f.setUser('other');finish(true);await f.flush();
 assert.equal(posts,1);assert.equal(invalidations,0);assert.equal(refreshes,0);
});

test('a rejected pending save restores focus to its error for retry',async t=>{
 const f=await runtime(t,{home:true});let fail;
 f.client.ajax=()=>new Promise((resolve,reject)=>{fail=reject;});
 await panel(f);click(f,'Add service');field(f,'Service name').value='Local';
 button(f,'Done').focus();click(f,'Done');await f.flush();assert(fail);
 const error=f.document.querySelector('.mqx-service-save-error');
 assert.equal(f.document.activeElement,error);
 await f.advance(15000);
 const pendingClose=f.document.querySelector('.mqx-service-pending-close');pendingClose.focus();
 assert.equal(f.document.activeElement,pendingClose);
 fail(Error('offline'));await f.flush();
 assert.equal(f.document.activeElement,error);assert.match(error.textContent,/could not be saved/i);
 assert(!button(f,'Done').disabled);
});

test('Customize stops before UserViews when ownership changes during private settings',async t=>{
 const f=await runtime(t,{home:true});let release,viewReads=0;
 f.Prefs.load=async()=>f.Prefs.values;
 f.PrivateSettings.load=()=>new Promise(resolve=>{release=resolve;});
 f.Visibility.feedViews=async()=>{viewReads++;return [];};
 const showing=f.Customize.show();await f.flush();assert(release);
 f.setUser('other');release();await showing;
 assert.equal(viewReads,0);assert(!f.Customize.open);assert(!f.document.querySelector('.mqx-panel'));
});

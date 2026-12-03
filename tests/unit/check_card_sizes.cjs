const {test}=require('node:test'),assert=require('node:assert/strict');
const {runtime}=require('../../tools/dom_runtime.cjs');
const group=(f,label)=>f.document.querySelector('.mqx-scrim:not(.is-leaving) [aria-label="'+label+'"]');
const choose=(f,label,value)=>{const button=[...group(f,label).querySelectorAll('[role=radio]')].find(x=>x.textContent===value);assert(button);button.click();};
const done=f=>f.document.querySelector('.mqx-scrim:not(.is-leaving) .mqx-done').click();

test('Customize orientation buttons clear the previous ARIA selection without moving focus',async t=>{
 const f=await runtime(t,{home:true});await f.Customize.show();
 const orientation=group(f,'Home card orientation');
 const [vertical,horizontal]=orientation.querySelectorAll('[role="radio"]');
 assert.deepEqual([...orientation.querySelectorAll('[aria-checked="true"]')],[vertical]);
 horizontal.focus();horizontal.click();
 assert.deepEqual([...orientation.querySelectorAll('[aria-checked="true"]')],[horizontal]);
 assert.equal(f.document.activeElement,horizontal);
 done(f);await f.flush();
 assert.equal(f.Prefs.values.homeOrientation,'horizontal');
});

test('five independently saved card sizes survive reload and stay scoped to each account',async t=>{
 const f=await runtime(t,{home:true});await f.Customize.show();
 const labels=['Home cards','Browse and See all cards','Library cards','Season cards','Episode cards'];
 for(const label of labels)assert.equal(group(f,label).querySelector('[aria-checked=true]').textContent,'Medium');
 choose(f,labels[0],'Small');choose(f,labels[2],'Large');choose(f,labels[4],'Large');done(f);await f.flush();
 assert.equal(f.document.documentElement.getAttribute('data-mq-size-home'),'small');assert.equal(f.document.documentElement.getAttribute('data-mq-size-library'),'large');assert.equal(f.document.documentElement.getAttribute('data-mq-size-episodes'),'large');assert.equal(f.document.documentElement.getAttribute('data-mq-size-seasons'),null);
 f.Prefs.loadedFor=null;await f.Prefs.load(true);assert.equal(JSON.stringify(f.Prefs.values.cardSizes),JSON.stringify({home:'small',library:'large',episodes:'large'}));
 f.setUser('other');for(const tick of f.intervals)tick();await f.flush();assert.equal(f.document.documentElement.getAttribute('data-mq-size-home'),null);assert.equal(f.document.documentElement.getAttribute('data-mq-size-library'),null);await f.Customize.show();assert.equal(group(f,labels[0]).querySelector('[aria-checked=true]').textContent,'Medium');choose(f,labels[3],'Small');done(f);await f.flush();assert.equal(f.document.documentElement.getAttribute('data-mq-size-seasons'),'small');
 f.setUser('viewer');for(const tick of f.intervals)tick();await f.flush();assert.equal(f.document.documentElement.getAttribute('data-mq-size-home'),'small');assert.equal(f.document.documentElement.getAttribute('data-mq-size-seasons'),null);
});

test('malformed, unknown and prototype-like saved card sizes use safe defaults',async t=>{
 const f=await runtime(t),p=f.Prefs;
 for(const raw of ['not-json','[]','null','{"home":"huge","browse":null,"library":"__proto__","seasons":"small","episodes":"large","other":"large"}']){
  const value=p.decode({CustomPrefs:{cardSizes:raw}}).cardSizes;
  assert.equal(JSON.stringify(value),raw.startsWith('{')?'{"seasons":"small","episodes":"large"}':'{}');
 }
 const sanitized=p.sanitize({cardSizes:{home:'small',browse:'medium',library:'large',seasons:1,episodes:'constructor'}}).cardSizes;
 assert.equal(JSON.stringify(sanitized),'{"home":"small","browse":"medium","library":"large"}');
});

test('dismissal and account changes do not apply or save uncommitted size choices',async t=>{
 const f=await runtime(t,{home:true});await f.Customize.show();choose(f,'Home cards','Large');f.Customize.dismiss();await f.flush();assert.equal(f.document.documentElement.getAttribute('data-mq-size-home'),null);assert(!f.requests.some(r=>r.route==='save'));
 await f.Customize.show();choose(f,'Library cards','Small');f.setUser('other');done(f);await f.flush();assert(!f.requests.some(r=>r.route==='save'));assert.equal(f.document.documentElement.getAttribute('data-mq-size-library'),null);
});

test('medium restores a selected category while preserving other choices',async t=>{
 const f=await runtime(t,{home:true});await f.Customize.show();choose(f,'Home cards','Large');choose(f,'Episode cards','Small');done(f);await f.flush();
 await f.Customize.show();choose(f,'Home cards','Medium');done(f);await f.flush();assert.equal(f.document.documentElement.getAttribute('data-mq-size-home'),null);assert.equal(f.document.documentElement.getAttribute('data-mq-size-episodes'),'small');
});

test('size controls track the availability of Home, Look and TV layouts',async t=>{
 const f=await runtime(t,{home:true,config:{userHomeOptOut:true,userThemeOptOut:true}});await f.Customize.show();
 const hidden=label=>group(f,label).closest('.mqx-field').hidden;
 assert(!hidden('Home cards'));assert(!hidden('Library cards'));
 f.document.querySelector('[aria-label="Velvetfin home"]').click();assert(hidden('Home cards'));assert(hidden('Browse and See all cards'));assert(!hidden('Library cards'));
 f.document.querySelector('[aria-label="Velvetfin look"]').click();assert(hidden('Library cards'));assert(hidden('Season cards'));assert(hidden('Episode cards'));assert(f.document.getElementById('mqx-sec-card-sizes').parentElement.hidden);
 f.document.querySelector('[aria-label="Velvetfin home"]').click();assert(!hidden('Home cards'));assert(!f.document.getElementById('mqx-sec-card-sizes').parentElement.hidden);f.Customize.dismiss();
 const themeOnly=await runtime(t,{config:{home:false,theme:true}});await themeOnly.Customize.show();assert(group(themeOnly,'Home cards').closest('.mqx-field').hidden);assert(!group(themeOnly,'Season cards').closest('.mqx-field').hidden);
 const homeOnly=await runtime(t,{home:true,config:{theme:false}});await homeOnly.Customize.show();assert(!group(homeOnly,'Home cards').closest('.mqx-field').hidden);assert(group(homeOnly,'Library cards').closest('.mqx-field').hidden);
 const tv=await runtime(t,{home:true});tv.document.documentElement.classList.add('layout-tv');await tv.Customize.show();assert(tv.document.getElementById('mqx-sec-card-sizes').parentElement.hidden);
});

test('a failed preference save leaves the previously applied sizes intact',async t=>{
 const f=await runtime(t,{home:true});await f.Prefs.save({cardSizes:{home:'small'}});await f.flush();assert.equal(f.document.documentElement.getAttribute('data-mq-size-home'),'small');
 f.client.ajax=async()=>{throw Error('offline')};await f.Customize.show();choose(f,'Home cards','Large');done(f);await f.flush();assert.equal(f.document.documentElement.getAttribute('data-mq-size-home'),'small');assert.equal(f.Prefs.values.cardSizes.home,'small');
});

test('larger Home or Browse artwork is requested at increased resolution with a bounded width',async t=>{
 const f=await runtime(t),base=f.cardWidth('landscape');f.Prefs.values.cardSizes.home='large';assert.equal(f.cardWidth('landscape'),base*1.25);
 f.Prefs.values.cardSizes={browse:'large'};assert.equal(f.cardWidth('landscape'),base*1.25);f.Prefs.values.cardSizes={home:'small',browse:'small'};assert.equal(f.cardWidth('landscape'),base);
 Object.defineProperty(f.w,'innerWidth',{value:9000,configurable:true});f.w.dispatchEvent(new f.w.Event('resize'));f.Prefs.values.cardSizes={home:'large'};assert.equal(f.cardWidth('landscape'),900);
});

test('concurrent changes to different card categories merge from the newest server record',async t=>{
 let server={cardSizes:JSON.stringify({home:'small',future:'unrecognized'}),opaque:'unchanged'};
 const f=await runtime(t,{home:true,response:(route)=>route==='DisplayPreferences/velvetfin'?{CustomPrefs:{...server}}:undefined,beforeRun(w,client){client.ajax=async options=>{server=JSON.parse(options.data).CustomPrefs;};}});
 await f.Customize.show();choose(f,'Home cards','Large');server.cardSizes=JSON.stringify({home:'small',episodes:'small',future:'unrecognized'});done(f);await f.flush();
 assert.equal(server.cardSizes,JSON.stringify({home:'large',episodes:'small',future:'unrecognized'}));assert.equal(server.opaque,'unchanged');assert.equal(f.Prefs.values.cardSizes.episodes,'small');
 await f.Customize.show();choose(f,'Home cards','Medium');server.cardSizes=JSON.stringify({home:'large',episodes:'large',future:'unrecognized'});done(f);await f.flush();
 assert.equal(server.cardSizes,JSON.stringify({episodes:'large',future:'unrecognized'}));assert.equal(f.document.documentElement.getAttribute('data-mq-size-home'),null);assert.equal(f.document.documentElement.getAttribute('data-mq-size-episodes'),'large');
});

test('saving a size recovers safely from invalid serialized records without replacing unrelated preferences',async t=>{
 for(const raw of ['[]','null','"string"','not-json']){
  let server={cardSizes:raw,opaque:'preserved'};
  const f=await runtime(t,{response:route=>route==='DisplayPreferences/velvetfin'?{CustomPrefs:{...server}}:undefined,beforeRun(w,client){client.ajax=async options=>{server=JSON.parse(options.data).CustomPrefs;};}});
  assert(await f.Prefs.save({cardSizes:{home:'large'}}));assert.equal(server.cardSizes,'{"home":"large"}');assert.equal(server.opaque,'preserved');
 }
});

test('invalid size patches preserve saved categories and explicit medium restores the default',async t=>{
 let server={cardSizes:'{"home":"small","library":"large","episodes":"small","future":"keep"}'};
 const f=await runtime(t,{response:route=>route==='DisplayPreferences/velvetfin'?{CustomPrefs:{...server}}:undefined,beforeRun(w,client){client.ajax=async options=>{server=JSON.parse(options.data).CustomPrefs;};}});
 assert(await f.Prefs.save({cardSizes:{home:'invalid',library:'medium',episodes:null}}));
 assert.equal(server.cardSizes,'{"home":"small","future":"keep"}');assert.equal(f.Prefs.values.cardSizes.home,'small');assert.equal(f.Prefs.values.cardSizes.library,undefined);assert.equal(f.Prefs.values.cardSizes.episodes,undefined);
});

test('F-16 each page takes its step from the one shared scale',async t=>{
 const f=await runtime(t,{home:true});await f.Prefs.save({cardSizes:{home:'small',seasons:'x-large'}});await f.flush();
 const style=f.document.documentElement.style;
 assert.equal(style.getPropertyValue('--mq-cols-home'),'var(--mq-cols-small)');
 assert.equal(style.getPropertyValue('--mq-cols-seasons'),'var(--mq-cols-x-large)');
 assert.equal(style.getPropertyValue('--mq-cols-library'),'var(--mq-cols-medium)','an unset page uses medium');
});

test('Medium immediately removes the category from the Customize size summary',async t=>{
 const f=await runtime(t,{home:true});await f.Customize.show();
 const summary=f.document.querySelector('[aria-controls="mqx-sec-card-sizes"] .mqx-sec-summary');
 assert.equal(summary.textContent,'Default sizes');
 choose(f,'Home cards','Large');assert.equal(summary.textContent,'1 size changed');
 choose(f,'Episode cards','Small');assert.equal(summary.textContent,'2 sizes changed');
 choose(f,'Home cards','Medium');assert.equal(summary.textContent,'1 size changed');
 choose(f,'Episode cards','Medium');assert.equal(summary.textContent,'Default sizes');
});

test('U-24 Details cards size defaults to Medium, syncs root vars, persists per account, and tracks Look/TV',async t=>{
 const f=await runtime(t,{home:true,config:{userThemeOptOut:true}});await f.Customize.show();
 const details=group(f,'Details cards');assert(details,'Details cards radio group exists in Customize');
 assert.equal(details.querySelector('[aria-checked="true"]').textContent,'Medium');
 choose(f,'Details cards','Large');done(f);await f.flush();
 const root=f.document.documentElement;
 assert.equal(root.getAttribute('data-mq-size-details'),'large');
 assert.equal(root.style.getPropertyValue('--mq-size-details'),'1.25');
 assert.equal(root.style.getPropertyValue('--mq-cols-details'),'var(--mq-cols-large)');
 f.Prefs.loadedFor=null;await f.Prefs.load(true);
 assert.equal(f.Prefs.values.cardSizes.details,'large');
 f.setUser('other');for(const tick of f.intervals)tick();await f.flush();
 assert.equal(root.getAttribute('data-mq-size-details'),null);
 await f.Customize.show();
 assert.equal(group(f,'Details cards').closest('.mqx-field').hidden,false);
 f.document.querySelector('[aria-label="Velvetfin look"]').click();
 assert.equal(group(f,'Details cards').closest('.mqx-field').hidden,true);
 f.Customize.dismiss();
 f.setUser('viewer');for(const tick of f.intervals)tick();await f.flush();
 assert.equal(root.getAttribute('data-mq-size-details'),'large');
 await f.Customize.show();choose(f,'Details cards','Medium');done(f);await f.flush();
 assert.equal(root.getAttribute('data-mq-size-details'),null);
});

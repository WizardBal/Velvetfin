const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {JSDOM}=require('../../tools/test-deps/node_modules/jsdom');
const admin=require('../../tools/admin_source.cjs');
const ranges={cornerRadius:{min:0,max:32},glassBlur:{min:0,max:48},hoverScalePercent:{min:100,max:115},detailsHeroHeight:{min:40,max:90},glassOpacityPercent:{min:0,max:100},backdropShadePercent:{min:0,max:100},heroCount:{min:1,max:12},heroSeconds:{min:0,max:60}};
const heroChoices=[['auto','Balanced mix',true],['latest','Newly added',true],['favorites','My List',false],['random','Surprise me',true],['collection','Featured collection',false],['tag','Featured tag',false]].map(([key,label,unwatchedOnly])=>({key,label,unwatchedOnly}));
async function fixture(t,{failures=0,saveError=false,schema={ranges,heroChoices},config={},read,write,libraries}={}){
 const file=admin.file,html=fs.readFileSync(file,'utf8');
 const dom=new JSDOM(html,{runScripts:'outside-only',url:'https://jellyfin.test/web/#/configurationpage'}),w=dom.window,calls=[];
 const saved={HomeEnabled:true,ThemeEnabled:true,AllowUserLook:true,EnglishLogos:true,Rows:'continue,mylist',HeroSource:'auto',ServiceStyle:'bar',Background:'graphite',PlayButton:'white',Font:'inter',AccentColor:'#123456',HeroCount:7,HeroSeconds:9,CornerRadius:14,GlassBlur:24,HoverScalePercent:106,DetailsHeroHeight:72,GlassOpacityPercent:62,BackdropShadePercent:90,...config};
 w.console={...console,error(){}};w.Dashboard={showLoadingMsg(){},hideLoadingMsg(){},alert(value){calls.push({alert:value});return Promise.resolve();},processPluginConfigurationUpdateResult(value){calls.push({result:value});}};
 w.ApiClient={getUrl:x=>x,getPluginConfiguration:async()=>{calls.push({read:true});if(failures-->0)throw Error('settings unavailable');return read?read({...saved}):{...saved};},getJSON:async url=>url.includes('Velvetfin/Schema')?schema:libraries?libraries():[],updatePluginConfiguration:async(id,value)=>{calls.push({write:value});if(saveError)throw Error('save unavailable');if(write)await write(value);Object.assign(saved,value);return {};}};
 const source=admin.source();
 vm.runInContext(require('../../tools/instrument.cjs').instrument(source,file),dom.getInternalVMContext(),{filename:file});require('../../tools/instrument.cjs').collect(w);t.after(()=>w.close());
 const page=w.document.querySelector('#velvetfinConfigPage'),flush=async()=>{for(let i=0;i<12;i++)await new Promise(r=>setImmediate(r));};
 const event=(node,type)=>node.dispatchEvent(new w.Event(type,{bubbles:true,cancelable:true}));event(page,'pageshow');await flush();
 return {w,page,saved,calls,event,flush};
}
// proves: VF-0054
test('VF-0054 failed admin read disables Save and forced submit cannot clear settings; Retry recovers',async t=>{
 const f=await fixture(t,{failures:1}),save=f.page.querySelector('[type="submit"]');assert(save.disabled);
 f.event(f.page.querySelector('form'),'submit');await f.flush();assert(!f.calls.some(x=>x.write));
 const retry=f.page.querySelector('[data-velvetfin-retry]');assert(retry&&!retry.closest('[hidden]'));retry.click();await f.flush();assert(!save.disabled);assert.equal(f.page.querySelector('#mqAccentColor').value,'#123456');
});
// proves: VF-0055
test('VF-0055 admin save failure has a visible reason and retains entered values',async t=>{
 const f=await fixture(t,{saveError:true}),input=f.page.querySelector('#mqHeroTag');input.value='Keep my entry';f.event(f.page.querySelector('form'),'submit');await f.flush();
 assert(f.calls.some(x=>x.alert&&JSON.stringify(x.alert).includes('save unavailable')));assert.equal(input.value,'Keep my entry');assert(!f.page.querySelector('[type="submit"]').disabled);
});
test('admin load and save show HTTP status text when an error has no message',async t=>{
 const unavailable={statusText:'Service Unavailable'};const load=await fixture(t,{read:()=>{throw unavailable;}});assert(load.page.querySelector('[data-velvetfin-load-reason]').textContent.includes('Service Unavailable'));
 const save=await fixture(t,{write:()=>{throw unavailable;}});save.event(save.page.querySelector('form'),'submit');await save.flush();assert(save.calls.some(call=>call.alert&&JSON.stringify(call.alert).includes('Service Unavailable')));
});
test('admin load and save use a generic reason for an empty error',async t=>{
 const load=await fixture(t,{read:()=>{throw null;}});assert(load.page.querySelector('[data-velvetfin-load-reason]').textContent.includes('Unknown error'));
 const save=await fixture(t,{write:()=>{throw null;}});save.event(save.page.querySelector('form'),'submit');await save.flush();assert(save.calls.some(call=>call.alert&&JSON.stringify(call.alert).includes('Unknown error')));
});
// proves: VF-0056
test('VF-0056 sliders read shared server limits and untouched clamped values round trip',async t=>{
 const f=await fixture(t,{config:{CornerRadius:99}});
 for(const [key,range]of Object.entries(ranges)){const input=f.page.querySelector('#mq'+key[0].toUpperCase()+key.slice(1));assert.equal(Number(input.min),range.min,key);assert.equal(Number(input.max),range.max,key);}
 f.event(f.page.querySelector('form'),'submit');await f.flush();assert.equal(f.calls.find(x=>x.write).write.CornerRadius,99);
 const radius=f.page.querySelector('#mqCornerRadius');radius.value='10';f.event(radius,'input');f.event(f.page.querySelector('form'),'submit');await f.flush();assert.equal(f.calls.filter(x=>x.write).at(-1).write.CornerRadius,10);
});
// proves: VF-0056
test('VF-0056 unavailable shared settings schema keeps Save disabled',async t=>{
 const f=await fixture(t,{schema:{}});assert(f.page.querySelector('[type="submit"]').disabled);f.event(f.page.querySelector('form'),'submit');await f.flush();assert(!f.calls.some(x=>x.write));
});
// proves: VF-0059
// proves: VF-0345
test('VF-0059 dashboard Featured choices use canonical labels and unwatched descriptions',async t=>{
 const f=await fixture(t);for(const choice of heroChoices){const option=f.page.querySelector('#mqHeroSource option[value="'+choice.key+'"]');assert(option);assert(option.textContent.includes(choice.label));assert.equal(option.textContent.includes('unwatched only'),choice.unwatchedOnly);}
});
// proves: VF-0473
test('VF-0473 dashboard uses the published Balanced mix and Newly added wording',async t=>{
 const schema=require('../../tools/settings_fixture.cjs'),f=await fixture(t,{schema});
 assert.equal(f.page.querySelector('#mqHeroSource option[value="auto"]').textContent,'Balanced mix');
 assert.equal(f.page.querySelector('#mqHeroSource option[value="latest"]').textContent,'Newly added (unwatched only)');
});
test('S-09 native Featured wording verification reads the shared Schema endpoint',async t=>{
 const schema=require('../../tools/settings_fixture.cjs'),f=await fixture(t,{schema});
 const {verify}=require('../../plugin/tools/rig/e2e/featured-wording');
 const base='https://jellyfin.test/jellyfin/',schemaUrl=base+'Velvetfin/Schema',requests=[];
 f.w.ApiClient.getUrl=route=>new URL(route,base).href;
 f.w.ApiClient.getJSON=async url=>{
  requests.push(url);
  if(url!==schemaUrl)throw Error('HTTP 404 for '+url);
  return schema;
 };
 const evidence={dom:[]};
 await verify({evaluate:(fn,arg)=>f.w.eval('('+fn+')')(arg)},'#mqHeroSource',evidence);
 assert.deepEqual(requests,[schemaUrl]);
 assert.deepEqual(evidence.behaviorIds,['VF-0473']);
 assert.equal(evidence.dom[0].featuredWording.labels.auto,'Balanced mix');
 assert.equal(evidence.dom[0].featuredWording.labels.latest,'Newly added (unwatched only)');
});
const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};};
for(const settle of ['resolve','reject'])test('VF-0054 stale admin load '+settle+' cannot replace a newer successful load',async t=>{
 const old=deferred();let calls=0;const f=await fixture(t,{read:config=>++calls===1?old.promise:config});
 f.event(f.page,'pageshow');await f.flush();old[settle](settle==='resolve'?{AccentColor:'#999999'}:Error('obsolete failure'));await f.flush();
 assert(!f.page.querySelector('[type="submit"]').disabled);assert.equal(f.page.querySelector('#mqAccentColor').value,'#123456');assert(f.page.querySelector('[data-velvetfin-load-error]').hidden);
});
test('VF-0054 obsolete library completion cannot enable Save during the newest load',async t=>{
 const old=deferred(),next=deferred();let reads=0,libs=0;const f=await fixture(t,{read:config=>++reads===2?next.promise:config,libraries:()=>++libs===1?old.promise:[]});
 f.event(f.page,'pageshow');await f.flush();old.resolve([]);await f.flush();assert(f.page.querySelector('[type="submit"]').disabled);
 next.resolve({...f.saved});await f.flush();assert(!f.page.querySelector('[type="submit"]').disabled);
});
for(const invalid of [null,{min:null,max:32},{min:0},{min:33,max:32}])test('VF-0056 invalid numeric limits fail closed '+JSON.stringify(invalid),async t=>{
 const f=await fixture(t,{schema:{ranges:{...ranges,cornerRadius:invalid},heroChoices}});assert(f.page.querySelector('[type="submit"]').disabled);assert(!f.page.querySelector('[data-velvetfin-load-error]').hidden);
});
test('VF-0056 invalid edited numbers preserve the saved number',async t=>{
 const f=await fixture(t),input=f.page.querySelector('#mqHeroCount');input.type='text';input.value='invalid';f.event(input,'input');f.event(f.page.querySelector('form'),'submit');await f.flush();assert.equal(f.calls.find(x=>x.write).write.HeroCount,7);
});
test('VF-0056 edits made during a slow save remain dirty for the next save',async t=>{
 const pending=deferred();let writes=0;const f=await fixture(t,{write:()=>++writes===1?pending.promise:Promise.resolve()});const input=f.page.querySelector('#mqCornerRadius'),form=f.page.querySelector('form');
 input.value='10';f.event(input,'input');f.event(form,'submit');await f.flush();f.event(form,'submit');assert.equal(f.calls.filter(x=>x.write).length,1);
 input.value='11';f.event(input,'input');pending.resolve();await f.flush();f.event(form,'submit');await f.flush();assert.equal(f.calls.filter(x=>x.write).at(-1).write.CornerRadius,11);
});
module.exports={ranges,heroChoices};

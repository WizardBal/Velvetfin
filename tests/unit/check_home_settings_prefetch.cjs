const { within } = require('../../tools/test_support.cjs');
const {test}=require('node:test'),assert=require('node:assert/strict');
const {runtime}=require('../../tools/dom_runtime.cjs');
const gate=()=>{let resolve;const promise=new Promise(done=>resolve=done);return {promise,resolve};};
function prepare(f){
 const tab=f.document.querySelector('#homeTab');f.Home.unmount(tab);f.Home.cache=null;
 Object.assign(f.PrivateSettings,{loadedFor:null,loadedScope:null,activeScope:null,loading:null,failedAt:0,failedScope:null,defaultHidden:null});
 const prefs=gate(),settings=gate(),started=gate(),original=f.client.getJSON;let reads=0;
 f.Prefs.load=()=>prefs.promise;
 f.client.getJSON=url=>{if(new URL(url).pathname==='/Velvetfin/Settings'){reads++;started.resolve();return settings.promise;}return original(url);};
 return {page:f.document.getElementById('indexPage'),prefs,settings,started:started.promise,reads:()=>reads};
}
// proves: VF-0465
test('home overlaps settings with preferences and coalesces overlapping shows',async t=>{
 const f=await runtime(t,{home:true}),p=prepare(f);
 const first=f.Home.show(p.page),second=f.Home.show(p.page);await within(p.started, 10000, 'Waiting for p.started in check_home_settings_prefetch.cjs');
 assert.equal(p.reads(),1,'one settings request starts while preferences are pending');
 p.prefs.resolve();await Promise.all([first,second]);assert.equal(p.reads(),1);
 p.settings.resolve({defaultHidden:[]});await f.flush();
});
// proves: VF-0465
test('personal home opt-out takes effect without waiting for speculative settings',async t=>{
 const f=await runtime(t,{home:true}),p=prepare(f);f.CFG.userHomeOptOut=true;f.Prefs.values.home='off';
 const shown=f.Home.show(p.page);await within(p.started, 10000, 'Waiting for p.started in check_home_settings_prefetch.cjs');assert.equal(p.reads(),1);p.prefs.resolve();await shown;
 assert.equal(f.Home.root,null);assert(!f.document.documentElement.classList.contains('mqh-home'));
 p.settings.resolve({defaultHidden:[]});await f.flush();assert.equal(f.Home.root,null);
});
// proves: VF-0465
test('no speculative settings request for other-page home',async t=>{
 const f=await runtime(t,{home:true}),p=prepare(f);
 const other=p.page.cloneNode(false);p.page.before(other);
 const shown=f.Home.show(p.page);await Promise.resolve();assert.equal(p.reads(),0);p.prefs.resolve();await shown;assert.equal(p.reads(),0);
});
// proves: VF-0465
test('geometry-hidden Home may warm reads but cannot mount or write',async t=>{
 const f=await runtime(t,{home:true}),p=prepare(f);f.Visibility.reset();f.requests.length=0;
 Object.defineProperty(p.page,'offsetParent',{value:null});
 const shown=f.Home.show(p.page);await within(p.started, 10000, 'Waiting for p.started in check_home_settings_prefetch.cjs');assert.equal(p.reads(),1,'settings read begins without a geometry check');
 await f.flush();assert.equal(f.requests.filter(r=>r.route==='UserViews').length,0,'geometry-hidden home cannot warm views');
 assert.equal(f.Home.root,null);assert.equal(p.page.querySelector('.mqh-root'),null);
 p.prefs.resolve();await shown;assert.equal(f.Home.root,null);assert.equal(p.page.querySelector('.mqh-root'),null);
 p.settings.resolve({defaultHidden:[]});await f.flush();
 assert.equal(f.Home.root,null);assert.equal(p.page.querySelector('.mqh-root'),null);
 assert.equal(f.requests.filter(r=>r.route==='save').length,0,'speculative reads do not write preferences');
});
// proves: VF-0465
for(const change of ['user','hidden'])test('late speculative settings cannot mount a stale '+change+' home',async t=>{
 const f=await runtime(t,{home:true}),p=prepare(f);const shown=f.Home.show(p.page);await within(p.started, 10000, 'Waiting for p.started in check_home_settings_prefetch.cjs');assert.equal(p.reads(),1);
 if(change==='user')f.setUser('other');else p.page.classList.add('hide');
 p.prefs.resolve();await shown;p.settings.resolve({defaultHidden:['private'],heroCollection:'private'});await f.flush();
 assert.equal(f.Home.root,null);if(change!=='hidden'){assert.equal(f.PrivateSettings.loadedFor,null);assert.notEqual(f.CFG.heroCollection,'private');}
});
// proves: VF-0465, VF-0024
test('an immediate actor change cancels the speculative settings read before dispatch',async t=>{
 const f=await runtime(t,{home:true}),p=prepare(f);const shown=f.Home.show(p.page);f.setUser('other');
 await Promise.resolve();assert.equal(p.reads(),0);p.prefs.resolve();await shown;
 assert.equal(p.reads(),0);assert.equal(f.Home.root,null);assert.equal(f.PrivateSettings.loadedFor,null);
});

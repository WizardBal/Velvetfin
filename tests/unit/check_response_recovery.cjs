const { within } = require('../../tools/test_support.cjs');
const {test}=require('node:test'),assert=require('node:assert/strict');
const {runtime}=require('../../tools/dom_runtime.cjs');
// proves: VF-0021
for(const payload of [null,[],{},{defaultHidden:[1]},{defaultHidden:[],textTitles:42},{defaultHidden:[],textTitles:[1]},{defaultHidden:[],heroCollection:42},{defaultHidden:[],heroTag:42}])test('VF-0021 malformed private settings stay unknown: '+JSON.stringify(payload),async t=>{
 let broken=true;const f=await runtime(t,{home:true,response:route=>route==='Velvetfin/Settings'?(broken?payload:{defaultHidden:[]}):undefined});
 assert.equal(f.PrivateSettings.loadedFor,null);assert.equal(f.PrivateSettings.defaultHidden,null);
 assert(!f.requests.some(x=>x.route==='Items'));broken=false;await f.advance(30000);await f.flush();
 assert.equal(f.PrivateSettings.loadedFor,'viewer');assert(f.requests.some(x=>x.route==='Items'));
});
// proves: VF-0021
test('VF-0021 legacy-cased valid settings still use the same typed visibility contract',async t=>{
 const f=await runtime(t,{response:route=>route==='Velvetfin/Settings'?{DefaultHidden:[],TextTitles:['movie0'],HeroCollection:'Collection',HeroTag:'Tag'}:undefined});
 await f.PrivateSettings.load();assert.equal(f.PrivateSettings.loadedFor,'viewer');assert(f.PrivateSettings.textTitles.has('movie0'));assert.equal(f.CFG.heroCollection,'Collection');assert.equal(f.CFG.heroTag,'Tag');
});
// proves: VF-0024
for(const change of ['client'])test('VF-0024 late failed settings cannot set another owner retry delay '+change,async t=>{
 const f=await runtime(t);let reject,entered;const started=new Promise(resolve=>entered=resolve);f.PrivateSettings.loadedFor=null;f.PrivateSettings.failedAt=0;f.client.getJSON=()=>new Promise((_,no)=>{reject=no;entered();});const pending=f.PrivateSettings.load();await within(started, 10000, 'Waiting for started in check_response_recovery.cjs');
 f.w.ApiClient={...f.client};reject(Error('obsolete request'));await pending;assert.equal(f.PrivateSettings.failedAt,0);
});
// proves: VF-0024
test('VF-0024 late successful settings from a replaced client cannot confirm visibility',async t=>{
 const f=await runtime(t);let resolve,entered;const started=new Promise(yes=>entered=yes);f.PrivateSettings.loadedFor=null;f.PrivateSettings.defaultHidden=null;f.client.getJSON=()=>new Promise(yes=>{resolve=yes;entered();});const pending=f.PrivateSettings.load();await within(started, 10000, 'Waiting for started in check_response_recovery.cjs');f.w.ApiClient={...f.client};resolve({defaultHidden:['secret']});await pending;assert.equal(f.PrivateSettings.defaultHidden,null);assert.equal(f.PrivateSettings.loadedFor,null);
});
// proves: VF-0021
for(const payload of [{},{Items:null}])test('VF-0021 malformed library list is rejected without caching an empty list: '+JSON.stringify(payload),async t=>{
 let broken=true;const f=await runtime(t,{response:route=>route==='UserViews'&&broken?payload:undefined});
 await assert.rejects(f.Visibility.getViews(),/response/i);assert.equal(f.Visibility.views,null);broken=false;
 const views=await f.Visibility.getViews();assert.equal(views.length,2);
});
// proves: VF-0021
for(const payload of [{}])test('VF-0021 malformed item results reject rather than becoming a cached empty row: '+JSON.stringify(payload),async t=>{
 let broken=true;const f=await runtime(t,{response:route=>route==='Items'&&broken?payload:undefined});
 await f.Prefs.load();await f.PrivateSettings.load();await assert.rejects(f.Data.items({IncludeItemTypes:'Movie',Limit:3}),/response/i);
 broken=false;const items=await f.Data.items({IncludeItemTypes:'Movie',Limit:3});assert.equal(items.length,3);
});

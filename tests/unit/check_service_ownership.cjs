const {test}=require('node:test'),assert=require('node:assert/strict');
const {runtime}=require('../../tools/dom_runtime.cjs');
for(const kind of ['user','client'])test('VF-0220 streaming groups cannot publish or return a previous '+kind+' result',async t=>{
 const f=await runtime(t);let release;f.Data.allServiceTitles=()=>new Promise(resolve=>release=resolve);const pending=f.Services.groups();
 if(kind==='user')f.setUser('other');else f.w.ApiClient={...f.client};
 release(f.series);await assert.rejects(pending,error=>error.name==='VisibilityChangedError');assert.equal(f.Services.cache,undefined);
});
test('VF-0220 streaming groups do not read metadata after signout or before an API is available',async t=>{
 const f=await runtime(t);let calls=0;f.Data.allServiceTitles=async()=>{calls++;return f.series;};f.setUser(null);assert.equal((await f.Services.groups()).length,0);f.w.ApiClient=null;assert.equal((await f.Services.groups()).length,0);assert.equal(calls,0);
});

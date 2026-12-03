const { within } = require('../../tools/test_support.cjs');
'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {runtime}=require('../../tools/dom_runtime.cjs');

for(const change of ['user','client','server'])test('settings read does not dispatch after immediate '+change+' replacement',async t=>{
 const f=await runtime(t);let urls=0,reads=0;const getUrl=f.client.getUrl;
 f.client.getUrl=(...args)=>{urls++;return getUrl(...args)};f.client.getJSON=async()=>{reads++;return{defaultHidden:[]}};
 const pending=f.PrivateSettings.load();
 if(change==='user')f.setUser('other');else if(change==='client')f.w.ApiClient={...f.client};else f.client.serverId=()=> 'other-server';
 await pending;assert.equal(urls,0);assert.equal(reads,0);assert.equal(f.PrivateSettings.loading,null);
 assert.equal(f.PrivateSettings.failedAt,0);assert.equal(f.PrivateSettings.loadedFor,null);
});

test('synchronous settings URL failure is throttled and recovers after the retry window',async t=>{
 const f=await runtime(t),getUrl=f.client.getUrl;let calls=0;
 f.client.getUrl=(...args)=>{calls++;throw Error('URL unavailable');};
 const first=f.PrivateSettings.load();assert.equal(f.PrivateSettings.load(),first);
 await first;assert.equal(f.PrivateSettings.loading,null);assert.equal(calls,1);
 await f.PrivateSettings.load();await f.advance(999);await f.PrivateSettings.load();assert.equal(calls,1);
 f.client.getUrl=(...args)=>{calls++;return getUrl(...args);};
 await f.advance(1);await f.PrivateSettings.load();assert.equal(calls,2);
 assert.equal(f.PrivateSettings.loadedFor,'viewer');assert.deepEqual([...f.PrivateSettings.defaultHidden],[]);
});

test('an obsolete failure cannot clear the replacement actor request or impose its backoff',async t=>{
 const f=await runtime(t);let rejectOld,resolveNew,enteredOld,enteredNew;
 const oldStarted=new Promise(resolve=>enteredOld=resolve),newStarted=new Promise(resolve=>enteredNew=resolve);
 f.client.getJSON=()=>f.client.getCurrentUserId()==='viewer'
  ? new Promise((resolve,reject)=>{rejectOld=reject;enteredOld();})
  : new Promise(resolve=>{resolveNew=resolve;enteredNew();});
 const old=f.PrivateSettings.load();await within(oldStarted, 10000, 'Waiting for oldStarted in check_private_settings_retry.cjs');f.setUser('other');
 const replacement=f.PrivateSettings.load();await within(newStarted, 10000, 'Waiting for newStarted in check_private_settings_retry.cjs');rejectOld(Error('old actor failed'));await old;
 assert.equal(f.PrivateSettings.loading.promise,replacement);assert.equal(f.PrivateSettings.failedAt,0);
 assert.equal(f.PrivateSettings.load(),replacement);resolveNew({defaultHidden:['movies']});await replacement;
 assert.equal(f.PrivateSettings.loading,null);assert.equal(f.PrivateSettings.loadedFor,'other');
 assert.deepEqual([...f.PrivateSettings.defaultHidden],['movies']);
});

test('private settings prefer present camelCase fields and replace the normalized title set',async t=>{
 const f=await runtime(t);
 const oldTitles=f.PrivateSettings.textTitles;
 oldTitles.add('previous');
 const rawUser={id:'raw-user'},calls=[],route='Velvetfin/Settings',url='/native-settings';
 const native={...f.client,getCurrentUserId(){return rawUser;}};
 native.getUrl=function(...args){calls.push(['url',this,...args]);return url;};
 native.getJSON=function(...args){calls.push(['json',this,...args]);return {
  defaultHidden:[],DefaultHidden:['legacy-hidden'],
  textTitles:['A-B'],TextTitles:['Legacy'],
  heroCollection:'',HeroCollection:'Legacy Collection',
  heroTag:'Selected Tag',HeroTag:'Legacy Tag'
 };};
 f.w.ApiClient=native;
 const pending=f.PrivateSettings.load(),request=f.PrivateSettings.loading;
 assert.equal(calls.length,0,'native reads start after rechecking the owner');
 assert.equal(request.uid,rawUser);
 assert.equal(request.scope.uid,rawUser);
 assert.equal(request.scope.client,native);
 await pending;
 assert.deepEqual(calls.map(([method,,...args])=>[method,...args]),[['url',route],['json',url]]);
 assert(calls.every(([,receiver])=>receiver===native),'transport calls keep the original client receiver');
 assert.equal(f.PrivateSettings.loadedFor,rawUser);
 assert.equal(f.PrivateSettings.loadedScope,request.scope);
 assert.deepEqual([...f.PrivateSettings.defaultHidden],[]);
 assert.notEqual(f.PrivateSettings.textTitles,oldTitles);
 assert.deepEqual([...f.PrivateSettings.textTitles],['ab']);
 assert.equal(f.CFG.heroCollection,'');
 assert.equal(f.CFG.heroTag,'Selected Tag');
});

test('a malformed present hidden-library field fails closed even when its PascalCase alias is valid',async t=>{
 const f=await runtime(t);
 f.client.getJSON=async()=>({defaultHidden:null,DefaultHidden:[],heroTag:'Must stay unpublished',textTitles:['A-B']});
 await f.PrivateSettings.load();
 assert.equal(f.PrivateSettings.loadedFor,null);
 assert.equal(f.PrivateSettings.defaultHidden,null);
 assert.equal(f.PrivateSettings.textTitles.size,0);
 assert.equal(f.CFG.heroTag,'');
 assert.equal(f.PrivateSettings.failedAt,f.w.Date.now()+1000);
});

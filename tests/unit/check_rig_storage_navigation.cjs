'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const http=require('node:http');
const vm=require('node:vm');
const {launch,installUiFixture}=require('../../plugin/tools/rig/e2e/playwright');

test('HTTP storage errors still propagate while opaque documents never access storage',()=>{
 const run=protocol=>vm.runInNewContext('('+String(installUiFixture)+')({layout:"desktop",uiLanguage:"en"})',{
  location:{protocol},window:{},addEventListener(){},localStorage:{setItem(){throw new Error('actual storage denied');}}
 });
 assert.doesNotThrow(()=>run('about:'));
 assert.throws(()=>run('http:'),/actual storage denied/);
 assert.throws(()=>run('https:'),/actual storage denied/);
});

for(const engine of ['chromium','firefox','webkit'])test(engine+' real blank-to-owned-HTTP navigation initializes storage without exceptions',{timeout:90000},async()=>{
 const server=http.createServer((request,response)=>{if(request.url==='/held'){server.emit('held',response);return;}response.writeHead(200,{'content-type':'text/html'});response.end('<!doctype html><title>Owned fixture</title>');});
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
 const base='http://127.0.0.1:'+server.address().port+'/',browser=await launch({engine,base,layout:'desktop'});
 try{
  const page=await browser.newPage();
  for(let cycle=0;cycle<2;cycle++){
   await page.navigate('about:blank');await page.navigate(base);
   assert.deepEqual(await page.raw.evaluate(()=>({layout:localStorage.getItem('layout'),language:localStorage.getItem('language'),fixtureLanguage:window.__vfUiLanguage})),{layout:'desktop',language:'en',fixtureLanguage:'en'});
  }
  const firstReceived=new Promise(resolve=>server.once('held',resolve));let requested=page.raw.waitForRequest(base+'held');await page.raw.evaluate(()=>{fetch('/held').catch(()=>{});});const previous=await requested;await firstReceived;
  assert.equal(page.pending.get('GET '+base+'held'),1);
  await page.navigate('about:blank');assert.equal(page.pending.has('GET '+base+'held'),false);
  await page.navigate(base);const received=new Promise(resolve=>server.once('held',resolve));requested=page.raw.waitForRequest(base+'held');await page.raw.evaluate(()=>{fetch('/held').catch(()=>{});});const current=await requested,heldResponse=await received;
  assert.equal(page.pending.get('GET '+base+'held'),1);page.finishPending(previous);assert.equal(page.pending.get('GET '+base+'held'),1,'late completion from old document must not retire the new request');
  const finished=page.raw.waitForEvent('requestfinished',{predicate:request=>request===current});heldResponse.end('ok');await finished;assert.equal(page.pending.has('GET '+base+'held'),false);
  assert.deepEqual(page.exceptions,[]);
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
});

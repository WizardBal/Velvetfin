/* Isolated browser regression; no Jellyfin server, native source patch, or gate allowance. */
'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),path=require('node:path');
const root=path.resolve(__dirname,'../..');
process.env.PLAYWRIGHT_BROWSERS_PATH=path.join(root,'.test-results/playwright-browsers');
const playwright=require(path.join(root,'tools/test-deps/node_modules/playwright'));
const observer=require('../../plugin/tools/rig/e2e/native-hls-observer');
const engines=(process.env.VF_HLS_OBSERVER_ENGINES||'chromium').split(',').filter(Boolean);
for(const engine of engines)test('native Blob and Worker forwarding on '+engine,async()=>{
 assert(['chromium','firefox','webkit'].includes(engine),'unsupported requested browser');
 const browser=await playwright[engine].launch({headless:true});let context;
 try{
  context=await browser.newContext();const raw=await context.newPage();await raw.goto('data:text/html,<title>first</title>');
  const before=await raw.evaluate(()=>{window.__nativeWorker=Worker;window.__nativeCreate=URL.createObjectURL;return{installed:!!window.__vfNativeHlsObservation};});assert.equal(before.installed,false);
  const adapter={context,raw};await observer.attach(adapter);await observer.attach(adapter);
  const sameDocument=await raw.evaluate(async()=>{
   location.hash='details';const nativePrototype=Worker.prototype===window.__nativeWorker.prototype;
   const blob=new Blob(['throw new Error("native-worker-regression")'],{type:'text/javascript'}),url=URL.createObjectURL(blob),worker=new Worker(url);
   const nativeInstance=worker instanceof window.__nativeWorker;
   const event=await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('worker error not delivered')),10000);worker.addEventListener('error',event=>{clearTimeout(timer);const row={message:event.message,filename:event.filename,defaultPrevented:event.defaultPrevented,isTrusted:event.isTrusted};event.preventDefault();resolve(row);},{once:true});});
   worker.terminate();URL.revokeObjectURL(url);return{nativePrototype,nativeInstance,event,url,observation:window.__vfNativeHlsObservation};
  });
  assert.equal(sameDocument.nativePrototype,true);assert.equal(sameDocument.nativeInstance,true);assert.equal(sameDocument.event.defaultPrevented,false);assert.equal(sameDocument.event.isTrusted,true);assert.match(sameDocument.event.message,/native-worker-regression/);
  const first=await observer.snapshot(adapter);assert.equal(first.workers.length,1);assert.equal(first.workers[0].url,sameDocument.url);assert.equal(first.workers[0].errors.length,1);assert.equal(first.workers[0].errors[0].trusted,true);assert.equal(first.blobs.length,1);assert.equal(first.blobs[0].state,'captured');assert.equal(Buffer.from(first.blobs[0].base64,'base64').toString(),'throw new Error("native-worker-regression")');
  await raw.goto('data:text/html,<title>second</title>');const next=await raw.evaluate(()=>({installed:!!window.__vfNativeHlsObservation}));
  assert.equal(next.installed,true);assert.equal((await observer.snapshot(adapter)).workers.length,0);
 }finally{if(context)await context.close();await browser.close();}
});

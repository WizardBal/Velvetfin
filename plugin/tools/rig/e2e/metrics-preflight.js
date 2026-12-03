/* Actual compiled-client metric fidelity preflight; this is not a budget or release pass. */
'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {launch,sleep,ROOT}=require('./playwright'),{signIn}=require('./run');
const {snapshot,nativeSession}=require('./metrics'),{beginCapture}=require('./performance-capture');
const bootstrapSession=require('./native-session');
const arg=name=>process.argv[process.argv.indexOf('--'+name)+1],sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
async function main(){
 const base=arg('base'),output=arg('output'),identity=JSON.parse(fs.readFileSync(arg('identity-file'),'utf8')),browser=await launch({base,engine:'chromium',layout:'desktop',pidFile:arg('pid-file')});let page,capture;
 const record={schema_version:1,scope:'Actual Chromium metric fidelity on the installed compiled candidate; no budget pass is implied.',passed:false,identity};
 try{
  page=await bootstrapSession.createPage({browser,base,user:arg('user'),password:arg('password')});capture=await beginCapture(page);await page.navigate(new URL('web/#/home',base).href);await bootstrapSession.verify(page);record.setup=bootstrapSession.setupRecord(page);record.setup.unexpected=bootstrapSession.setupUnexpected(page,record.setup);assert.equal(record.setup.unexpected.length,0,'native metric setup has an unwaived diagnostic');const scope=await nativeSession(page);await scope.session.send('Emulation.setCPUThrottlingRate',{rate:1});await capture.armReload();await page.reload();
  await page.waitFor(()=>window.__vfMetrics?.heroVisibilityMethod==='native-element-timing'&&typeof window.__vfMetrics?.rowVisibleMs==='number',{timeout:15000});await sleep(500);
  const raw=await snapshot(page),network=capture.snapshotAt(raw);network.scriptHashes=await capture.scriptHashesAfterSample();record.raw=raw;record.network=network;
  assert(raw.metrics.elementTiming.entries.some(entry=>entry.identifier==='velvetfin-hero'&&entry.renderTime>0&&entry.intersectionRect.width>0));assert.equal(raw.metrics.heroVisibilityMethod,'native-element-timing');assert(raw.metrics.heroRafVisibleMs>0);assert(raw.native.capabilities.heap&&raw.native.capabilities.dom&&raw.native.capabilities.listeners);assert(raw.native.heap.usedSize>0);assert(raw.native.dom.nodes>0);assert(raw.native.dom.jsEventListeners>=0);assert(raw.resources.every(value=>typeof value.startTime==='number'&&typeof value.responseEnd==='number'));assert(network.primary.loaderId);assert(network.mainDocument.requests.every(value=>value.loaderId===network.primary.loaderId));assert(network.otherDocuments.requests.length>0);assert(network.scopeComplete,network.scopeGaps.join('; '));
  const expected=sha(fs.readFileSync(path.join(ROOT,'plugin/src/Jellyfin.Plugin.Velvetfin/Assets/velvetfin.js'))),script=network.scriptHashes.find(value=>new URL(value.url,base).pathname.endsWith('/velvetfin/velvetfin.js'));assert(script,'Native debugger must identify the actually parsed plugin script');assert.equal(script.sha256,expected,'Actually parsed compiled script bytes must match the current sealed source');record.actualScript=script;record.passed=true;
 }catch(error){record.error=String(error.stack||error);throw error;}
 finally{if(capture)await capture.close().catch(error=>record.cleanupError=String(error));if(page){record.diagnostics={console:page.console,exceptions:page.exceptions,badResponses:page.badResponses,sockets:page.sockets,handshakes:page.bootstrapHandshakes};await bootstrapSession.detach(page);}fs.writeFileSync(path.join(output,'metrics-preflight.json'),JSON.stringify(record,null,2)+'\n');if(page)await page.context.close();await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});

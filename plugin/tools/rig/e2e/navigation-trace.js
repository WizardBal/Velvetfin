/* Observation-only Chromium tracepoints in the served production script. They
 * record the real native renderer callback; no production export, response,
 * method, return value or metadata is replaced. */
'use strict';
const crypto=require('node:crypto');
async function libraryTrace(page){
 if(page.rigEnvironment.engine!=='chromium')return null;
 const session=await page.context.newCDPSession(page.raw),scripts=[];
 session.on('Debugger.scriptParsed',script=>scripts.push(script));
 await session.send('Debugger.enable');
 const script=scripts.find(script=>/\/velvetfin\/velvetfin\.js(?:\?|$)/i.test(script.url));
 if(!script)throw Error('served production script not found for native library trace');
 const {scriptSource}=await session.send('Debugger.getScriptSource',{scriptId:script.scriptId});
 const lines=scriptSource.split('\n'),lineNumber=lines.findIndex(line=>line.includes('const html = original.apply(this, arguments);'));
 if(lineNumber<0)throw Error('unique native renderer callback trace location not found');
 if(lines.filter(line=>line.includes('const html = original.apply(this, arguments);')).length!==1)throw Error('ambiguous native renderer trace location');
 await page.raw.evaluate(()=>window.__navigationLibraryTrace=[]);
 await page.context.addInitScript(()=>window.__navigationLibraryTrace=[]);
 const condition=`(()=>{const rows=globalThis.__navigationLibraryTrace;if(!rows||rows.length>1000)return false;try{const entry={kind:'native-renderer',at:Date.now(),uid:userId(),server:api()&&api().serverId(),pageId:page.id,pageHidden:page.classList.contains('hide'),pageConnected:page.isConnected,itemIds:Array.isArray(items)?items.map(item=>item.Id):[],beforeListIds:Array.from(LibraryHover.lists.keys())};rows.push(entry);queueMicrotask(()=>{entry.afterAt=Date.now();entry.afterListIds=Array.from(LibraryHover.lists.keys());entry.afterItemIds=Array.from(Items.keys());entry.afterUid=userId();});}catch(error){rows.push({at:Date.now(),traceError:String(error.stack||error)});}return false;})()`;
 const point=await session.send('Debugger.setBreakpointByUrl',{url:script.url,lineNumber,columnNumber:0,condition});
 const actorStart=lines.findIndex(line=>line.includes('function userId() {')),sampleLine=actorStart+1;
 if(actorStart<0||!lines[sampleLine].includes('const client = api();'))throw Error('actor helper sampling tracepoint not found');
 const sampleCondition=`(()=>{if(!globalThis.__navigationCacheSampling){globalThis.__navigationCacheSampling=true;const sample=()=>{const rows=globalThis.__navigationLibraryTrace;if(rows&&rows.length<1000){const owner=api();rows.push({kind:'cache-sample',at:Date.now(),uid:owner&&owner.getCurrentUserId?owner.getCurrentUserId():null,listIds:Array.from(LibraryHover.lists.keys()),itemIds:Array.from(Items.keys())});}};sample();globalThis.__navigationCacheSampling=setInterval(sample,100);}return false;})()`;
 const sampling=await session.send('Debugger.setBreakpointByUrl',{url:script.url,lineNumber:sampleLine,columnNumber:0,condition:sampleCondition});
 return{source:{url:script.url,sha256:crypto.createHash('sha256').update(scriptSource).digest('hex'),requestedLine:lineNumber+1,actualLine:point.locations[0]?.lineNumber+1,samplingLine:sampling.locations[0]?.lineNumber+1,method:'Observation-only Chromium URL tracepoints survive real native document navigation: actual wrapper arguments/post-callback maps plus100ms read-only cache sampling from the lexical actor helper; conditions always false. No methods, responses, return values or production cache entries are changed.'},async collect(){return{source:this.source,events:await page.raw.evaluate(()=>window.__navigationLibraryTrace||[])}},async close(){await page.raw.evaluate(()=>clearInterval(window.__navigationCacheSampling));await session.detach()}};
}
function assertLibraryOrigin(trace,held,secondUserId,authorizedIds){
 if(!trace)throw Error('native library private-cache assertion requires Chromium trace evidence');
 const privateIds=held.actualResponseItemIds.filter(id=>!authorizedIds.has(id.toLowerCase()));
 if(!privateIds.length)throw Error('held native library response contains no first-account-only item');
 if(trace.events.some(event=>event.traceError))throw Error('native renderer observation failed');
 const callbacks=trace.events.filter(event=>event.kind==='native-renderer'&&event.at>=held.releasedAt&&event.itemIds.some(id=>privateIds.includes(id)));
 const samples=trace.events.filter(event=>event.kind==='cache-sample'&&event.at>=held.releasedAt&&event.uid===secondUserId);
 if(!samples.length)throw Error('second-account post-response cache observations missing');
 if(samples.some(event=>event.listIds.concat(event.itemIds).some(id=>privateIds.includes(id))))throw Error('first-account-only native response present in second-account Velvetfin cache');
 for(const event of callbacks){
  if(event.uid!==secondUserId||event.afterUid!==secondUserId)throw Error('native library callback was not observed under the second account');
  if(!Array.isArray(event.afterListIds)||!Array.isArray(event.afterItemIds))throw Error('native library post-callback cache snapshot missing');
  if(event.afterListIds.some(id=>privateIds.includes(id))||event.afterItemIds.some(id=>privateIds.includes(id)))throw Error('first-account-only native response contaminated second-account Velvetfin metadata cache');
 }
 return{privateResponseIds:privateIds,callbacks,samples,nativeOldCallbackExecuted:callbacks.length>0,outcome:callbacks.length?'Actual old native callback executed under the second account and left its private caches clean.':'Native controller did not invoke its old renderer after response release; repeated second-account cache observations contain no old private item. This is not a browser reproduction of the stale-wrapper unit defect.',passed:true};
}
module.exports={libraryTrace,assertLibraryOrigin};

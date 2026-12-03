'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {mutateResponse}=require('../../plugin/tools/rig/e2e/server-string-corpus');
const {deliveryMatches,mutationHeaders}=require('../../plugin/tools/rig/e2e/server-string-proof');
const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
function observation(){
 const input=Buffer.from(JSON.stringify({Items:[{Id:'actual-item',Name:'original'}]}));
 const changed=mutateResponse('names',JSON.parse(input),1,0,{ids:['actual-item']}),output=Buffer.from(JSON.stringify(changed.dto));
 const record={id:'names/01',family:'names',valueIndex:1,precondition:{selectedId:'actual-item'}};
 const delivery={caseId:record.id,status:200,method:'GET',mutationId:'unique-mutation',url:'http://127.0.0.1/Items',at:1000,fulfilledAt:1003,upstreamBytes:input.length,upstreamSha256:sha(input),mutatedBytes:output.length,mutatedSha256:sha(output),mutation:changed.receipt};
 const response={caseId:record.id,status:200,method:'GET',mutationId:delivery.mutationId,url:delivery.url,at:1002,bytes:output.length,sha256:sha(output),digestHeader:sha(output),nativeBody:{readBy:'direct native CDP Network.getResponseBody; no HTTP refetch',noRefetch:true,durableMessages:true,complete:true,requestId:'native-request',loaderId:'native-loader',requestLoaderId:'native-loader'},nativeHeaders:{'x-velvetfin-b5-case':record.id,'x-velvetfin-b5-mutation':delivery.mutationId,'x-velvetfin-b5-body-sha256':sha(output)}};return{record,delivery,response};
}
test('B5 helper correlates a scoped changed DTO with the exact observed browser response',()=>{const x=observation();assert.equal(deliveryMatches(x.record,x.delivery,x.response),true);});
for(const [name,change] of [
 ['foreign DTO owner',x=>x.delivery.mutation.selectedIds=['other']],
 ['unscoped mutation',x=>x.delivery.mutation.allRegisteredTargets=true],
 ['different case',x=>x.response.caseId='tags/01'],
 ['different value',x=>x.delivery.mutation.valueIndex=2],
 ['no changed fields',x=>x.delivery.mutation.changedCount=0],
 ['changed-path denominator mismatch',x=>x.delivery.mutation.changedCount=2],
 ['foreign changed path',x=>x.delivery.mutation.changedPaths[0].identityTrail=['other']],
 ['unchanged field',x=>x.delivery.mutation.changedPaths[0].after='original'],
 ['different corpus value',x=>x.delivery.mutation.changedPaths[0].after='not the selected boundary'],
 ['unregistered changed field',x=>x.delivery.mutation.changedPaths[0].path=['Items',0,'UserData']],
 ['inherited target index',x=>x.delivery.mutation.targetIndex='__proto__'],
 ['uncompleted fulfilment',x=>delete x.delivery.fulfilledAt],
 ['body read failure',x=>x.response.bodyError='body unavailable'],
 ['forged body digest',x=>x.response.sha256='0'.repeat(64)],
 ['foreign observed digest header',x=>x.response.digestHeader='0'.repeat(64)],
 ['unproven native body reader',x=>delete x.response.nativeBody],
 ['fallback-capable body read',x=>x.response.nativeBody.noRefetch=false],
 ['mismatched native loader',x=>x.response.nativeBody.loaderId='other-loader'],
 ['different body length',x=>x.response.bytes++],
 ['prior response',x=>x.response.at=999],
 ['unrelated later response',x=>x.response.at=30004],
 ['different request',x=>x.response.url+='?other'],
 ['different transport method',x=>x.response.method='POST'],
 ['non-200 transport',x=>x.response.status=403],
 ['different mutation marker',x=>x.response.mutationId='foreign']
])test('B5 helper rejects '+name,()=>{const x=observation();change(x);assert.equal(deliveryMatches(x.record,x.delivery,x.response),false);});
test('B5 changed-body headers discard stale encoding, validators and lengths without altering source headers',()=>{
 const original={'Content-Encoding':'gzip','Transfer-Encoding':'chunked',ETag:'old','Last-Modified':'yesterday','Content-Length':'999','Content-Type':'text/plain','X-Native':'preserved'},bytes=Buffer.from('{"Name":"x"}'),headers=mutationHeaders(original,'names/01','unique',bytes);
 assert.equal(headers['content-length'],String(bytes.length));assert.equal(headers['content-type'],'application/json; charset=utf-8');assert.equal(headers['x-native'],'preserved');assert.equal(headers['x-velvetfin-b5-body-sha256'],sha(bytes));assert.equal(headers['cache-control'],'no-store');for(const key of ['content-encoding','transfer-encoding','etag','last-modified'])assert.equal(headers[key],undefined);assert.equal(original.ETag,'old');
});
async function domObservation(html,value,empty=false,original='original',native=false,selector='#surface',omissionContainer=null){
 const {JSDOM}=require('../../tools/test-deps/node_modules/jsdom'),{literal}=require('../../plugin/tools/rig/e2e/server-string-browser');
 const dom=new JSDOM('<!doctype html><body><section id="surface">'+html+'</section></body>',{runScripts:'outside-only'});
 try{dom.window.HTMLElement.prototype.getBoundingClientRect=()=>({width:100,height:20});const page={raw:{evaluate:(fn,args)=>dom.window.eval('('+fn.toString()+')('+JSON.stringify(args)+')')}};return await literal(page,selector,value,empty,original,native,omissionContainer);}finally{dom.window.close();}
}
test('B5 DOM helper requires the precise literal leaf rather than markup or a surrounding substring',async()=>{
 assert.equal((await domObservation('<strong>x</strong>','x')).matched,true);
 assert.equal((await domObservation('<strong>prefix x suffix</strong>','x')).matched,false);
 assert.equal((await domObservation('<strong><b>x</b></strong>','<b>x</b>')).matched,false);
 assert.equal((await domObservation('<strong>&lt;b&gt;x&lt;/b&gt;</strong>','<b>x</b>')).matched,true);
});
test('B5 DOM helper does not let an unrelated empty input hide the original label',async()=>{
 const view=await domObservation('<input value=""><span>original</span>','',true);assert.equal(view.matched,false);assert.equal(view.emptyOutcome,null);
});
test('B5 DOM helper records explicit omission only after the original label disappears',async()=>{
 const view=await domObservation('<span></span>','   ',true);assert.equal(view.oldLabelCount,0);assert.equal(view.emptyOutcome.containerPresent,true);
 assert.equal((await domObservation('<span>another owned label</span>','   ',true)).emptyOutcome,null);
});
test('B5 DOM helper detects an executable sibling even beside a matching literal leaf',async()=>{
 const view=await domObservation('<span>x</span><style>body{display:none}</style>','x');assert.equal(view.matched,true);assert.equal(view.unsafeDescendants,1);assert.equal(view.body.display,'none');
});
test('B5 native omission retains the specific native container without demanding unrelated labels disappear',async()=>{
 const view=await domObservation('<span>unrelated native field</span>','',true,'original',true);assert.equal(view.oldLabelCount,0);assert.equal(view.emptyOutcome.containerPresent,true);
});
test('B5 empty overview may omit its node only inside the retained specific consumer and without its original label',async()=>{
 const omitted=await domObservation('<span>another popup field</span>','',true,'original',false,'.overview','#surface');assert.equal(omitted.emptyOutcome.fieldNodeOmitted,true);assert.equal(omitted.emptyOutcome.containerSelector,'#surface');
 assert.equal((await domObservation('<span>original</span>','',true,'original',false,'.overview','#surface')).emptyOutcome,null);
 assert.equal((await domObservation('<span>other</span>','x',false,'original',false,'.overview','#surface')).emptyOutcome,null);
 assert.equal((await domObservation('<span>other</span>','',true,'original',false,'.overview','#missing')).emptyOutcome,null);
});
function native204(){
 const url='http://127.0.0.1/web/../Sessions/Capabilities/Full',request={nativeRequestGuid:'request@actual',nativeResponseGuid:'response@actual',url,method:'POST',status:204,at:1000,responseObservedAt:1005,transportFailedAt:1006,transportFailure:'net::ERR_ABORTED',initiatorStack:'at http://127.0.0.1/web/node_modules.jellyfin-apiclient.bundle.js:2:1\nat http://127.0.0.1/web/main.jellyfin.bundle.js:2:1'};
 return{native204Base:'http://127.0.0.1/',requests:[request],failedRequests:[{url,method:'POST',error:'net::ERR_ABORTED',nativeRequestGuid:request.nativeRequestGuid,nativeResponseGuid:request.nativeResponseGuid}],native204Observations:[{kind:'native-successful-204-no-content',url,method:'POST',status:204,bodyIsNull:true,bodyUsed:false,nativeUIBodyReadClaimed:false,startedAt:1000,fulfilledAt:1005}],console:[],exceptions:[],badResponses:[],unhandledRejections:[]};
}
test('B5 exact native no-content204 limitation cannot waive a console/HTTP/exception/rejection error',()=>{
 const {rawClean,native204Limitations}=require('../../plugin/tools/rig/e2e/server-string-browser'),raw=native204();assert.equal(native204Limitations(raw).length,1);assert.equal(rawClean({},raw),true);
 for(const field of ['console','exceptions','badResponses','unhandledRejections']){const changed=structuredClone(raw);changed[field]=[{type:'error',status:500}];assert.equal(rawClean({},changed),false,field);}
});
for(const [name,edit]of[
 ['unknown endpoint',r=>r.failedRequests[0].url='http://127.0.0.1/Items'],['non204 response',r=>r.requests[0].status=200],['missing response identity',r=>delete r.requests[0].nativeResponseGuid],['foreign request',r=>r.failedRequests[0].nativeRequestGuid='request@foreign'],['plugin initiator',r=>r.requests[0].initiatorStack+='\nat http://127.0.0.1/velvetfin/velvetfin.js:1:1'],['unknown initiator',r=>r.requests[0].initiatorStack=''],['generic network fault',r=>r.failedRequests[0].error='net::ERR_FAILED'],['unproven null body',r=>r.native204Observations[0].bodyIsNull=false],['ambiguous native response',r=>r.native204Observations.push({...r.native204Observations[0]})]
])test('B5 native204 classifier still rejects '+name,()=>{const {rawClean}=require('../../plugin/tools/rig/e2e/server-string-browser'),raw=native204();edit(raw);assert.equal(rawClean({},raw),false);});
test('B5 native204 TEST observer preserves original fetch Promise/Response/receiver/arguments and never reads body',async()=>{
 const vm=require('node:vm'),{install}=require('../../plugin/tools/rig/e2e/native-no-content-observer'),records=[],response=new Response(null,{status:204});response.text=()=>{throw Error('Observer must not read body');};const original=Promise.resolve(response),receiver={},options={method:'POST'},address='http://127.0.0.1/Sessions/Capabilities/Full';let actual;
 const window={fetch:function(...args){actual={receiver:this,args};return original;},__velvetfinObserveNative204:row=>{records.push(row);return Promise.resolve();}};vm.runInNewContext('('+install.toString()+')({origin:"http://127.0.0.1"})',{window,URL,location:{href:'http://127.0.0.1/web/'}});
 assert.equal(window.fetch.call(receiver,address,options),original);assert.equal(await original,response);await Promise.allSettled([...window.__velvetfinNative204Pending]);assert.equal(actual.receiver,receiver);assert.equal(actual.args[0],address);assert.equal(actual.args[1],options);assert.equal(records.length,1);assert.equal(records[0].bodyIsNull,true);assert.equal(response.bodyUsed,false);
});
test('B5 fixture preference ACK observer is restricted to the exact authenticated person and client',async()=>{
 const vm=require('node:vm'),{install}=require('../../plugin/tools/rig/e2e/native-no-content-observer'),records=[],response=new Response(null,{status:204}),promise=Promise.resolve(response),window={fetch:()=>promise,__velvetfinObserveNative204:row=>{records.push(row);return Promise.resolve();}};
 vm.runInNewContext('('+install.toString()+')({origin:"http://127.0.0.1",userId:"fixture-user"})',{window,URL,location:{href:'http://127.0.0.1/web/'}});
 const url='http://127.0.0.1/DisplayPreferences/velvetfin?userId=fixture-user&client=velvetfin';assert.equal(window.fetch(url,{method:'POST'}),promise);await Promise.allSettled([...window.__velvetfinNative204Pending]);assert.equal(records[0].operation,'explicit-fixture-preference-write-ack');assert.deepEqual([...records[0].cloneBytes],[]);assert.equal(response.bodyUsed,false);
 window.fetch(url.replace('fixture-user','someone-else'),{method:'POST'});window.fetch(url.replace('client=velvetfin','client=other'),{method:'POST'});await Promise.allSettled([...window.__velvetfinNative204Pending]);assert.equal(records.length,1);
});

// Synthetic geometry only; native button/page-scroll observations are retained in each actual case.
test('B5 native horizontal cards require complete baseline, actual page probe and same-card native control restoration',()=>{
 const {geometryErrors}=require('../../plugin/tools/rig/e2e/server-string-geometry'),row={index:0,id:'native-row',cardCount:12,overflowX:'hidden',box:{left:0,right:1366,width:1366}},base={viewport:{width:1366,scrollWidth:1951},rows:[row],wide:[{scroller:0}],labels:[{box:{width:100,left:20,right:120},clientWidth:100,scrollWidth:100}]},probe={before:{x:0,y:500},attempted:{x:0,y:500},restored:{x:0,y:500}},navigation=[{index:0,cardId:'actual-offscreen',afterCardId:'actual-offscreen',beforeTransform:'matrix(1,0,0,1,0,0)',afterTransform:'matrix(1,0,0,1,-1000,0)',restoredTransform:'matrix(1,0,0,1,0,0)',exposed:true,restored:true}];
 assert.deepEqual(geometryErrors(base,structuredClone(base),probe,navigation),[]);
 for(const edit of[x=>x.changed.wide[0].scroller=-1,x=>x.changed.viewport.scrollWidth++,x=>x.changed.viewport.scrollWidth+=3,x=>x.changed.labels[0].scrollWidth=400,x=>x.changed.rows[0].overflowX='visible',x=>x.probe.attempted.x=500,x=>x.probe.restored.y=0,x=>x.navigation[0].afterCardId='other',x=>x.navigation[0].restored=false]){
  const x={changed:structuredClone(base),probe:structuredClone(probe),navigation:structuredClone(navigation)};edit(x);if(x.changed.viewport.scrollWidth===1952)assert.deepEqual(geometryErrors(base,x.changed,x.probe,x.navigation),[]);else assert(geometryErrors(base,x.changed,x.probe,x.navigation).length,edit.toString());
 }
 const truncated=structuredClone(base);truncated.labels[0].scrollWidth=400;truncated.labels[0].overflowX='hidden';truncated.labels[0].textOverflow='ellipsis';assert.deepEqual(geometryErrors(base,truncated,probe,navigation),[]);
});

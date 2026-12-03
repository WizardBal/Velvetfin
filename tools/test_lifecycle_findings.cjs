'use strict';
const{test}=require('node:test'),assert=require('node:assert/strict'),{qualify}=require('../plugin/tools/rig/e2e/lifecycle-findings');
const result=(id,actual)=>({lifecycle:{checks:[{id,passed:false,actual}]}});
function recovery(){
 const url='http://127.0.0.1:8197/web/#/home',before={at:300,url,userId:'actor',roots:[{visible:true,hero:1,errorRows:0,rows:{recent:['owned']}}]},after={...before,at:10500,roots:[{visible:true,hero:1,errorRows:0,rows:{}}]},body=Buffer.from('{"error":"injected rig fault"}'),sha=require('node:crypto').createHash('sha256').update(body).digest('hex');
 const document=snapshot=>{const at=snapshot.at,frame={frameTree:{frame:{id:'main',loaderId:'loader',url:'http://127.0.0.1:8197/web/',urlFragment:'#/home'}}};return{schema:'native-document-observation/v1',supported:true,errors:[],before:{method:'Page.getFrameTree',params:{},startedAt:at-2,finishedAt:at-1,response:structuredClone(frame)},dom:{startedAt:at-1,finishedAt:at+1,timeOrigin:100,documentStartedAt:100,performanceStartedAt:at-101,performanceFinishedAt:at-99,url,topLevel:true,snapshot:structuredClone(snapshot)},after:{method:'Page.getFrameTree',params:{},startedAt:at+1,finishedAt:at+2,response:structuredClone(frame)}};};
 const event={id:1,kind:'status',status:503,method:'GET',url:'http://127.0.0.1:8197/Velvetfin/Settings',at:200,completedAt:205,nativeRequestId:'native',requestGuid:'request@one',bodySha256:sha,nativeInitiator:{frameId:'main',loaderId:'loader'}};
 const r=result('home-recovers-after-clear',{baselineKnown:true,navigationDuringWindow:false,consumed:[event],clearedAt:305,observedAt:10510,deadline:10305,expectedRows:['recent'],before,after,beforeNativeDocument:document(before),afterNativeDocument:document(after)});r.faults=[event];r.requests=[{requestGuid:'request@one',nativeRequestId:'native',url:event.url,method:'GET',status:503}];r.nativeFaultRequests=[{requestId:'native',frameId:'main',loaderId:'loader',url:event.url,method:'GET'}];r.faultResponses=[{requestId:'native',frameId:'main',loaderId:'loader',url:event.url,method:'GET',status:503,faultId:'1',headers:{'x-velvetfin-test-fault':'1'},at:206,sha256:sha,bytes:body.length,base64:body.toString('base64'),nativeBody:{requestId:'native',loaderId:'loader',requestLoaderId:'loader',requestFrameId:'main',complete:true,noRefetch:true,durableMessages:true,readBy:'direct native CDP Network.getResponseBody; no HTTP refetch'}}];return r;
}
test('fresh sign-in sensitivity cannot be replaced by a switch, missing root or setup failure',()=>{
 const id='initial-home-mount',r=result(id,{phase:'fresh-context',roots:[{},{}]});assert(qualify(r,id));r.lifecycle.checks[0].actual.phase='account-switch';assert(!qualify(r,id));r.lifecycle.checks[0].actual={phase:'fresh-context',roots:[]};assert(!qualify(r,id));r.setupFailure={phase:'auth'};assert(!qualify(r,id));
});
test('a settings recovery discovery requires a known baseline and an actual completed injected failure',()=>{
 const id='home-recovers-after-clear',r=recovery();assert(qualify(r,id));r.lifecycle.checks[0].actual.baselineKnown=false;assert(!qualify(r,id));r.lifecycle.checks[0].actual.baselineKnown=true;r.lifecycle.checks[0].actual.navigationDuringWindow=true;assert(!qualify(r,id));
});

test('source sensitivity refuses URL-only same-URL reload and mismatched original fault loader',()=>{
 for(const change of [a=>delete a.beforeNativeDocument,a=>a.afterNativeDocument.after.response.frameTree.frame.loaderId='reload',a=>a.afterNativeDocument.dom.timeOrigin=101]){const r=recovery();change(r.lifecycle.checks[0].actual);assert(!qualify(r,'home-recovers-after-clear'));}
 const r=recovery();r.faultResponses[0].nativeBody.loaderId='old-loader';r.faultResponses[0].nativeBody.requestLoaderId='old-loader';assert(!qualify(r,'home-recovers-after-clear'));
});
test('source sensitivity requires an actual failed same-document snapshot after its deadline and exact native response bytes',()=>{
 for(const change of [r=>r.lifecycle.checks[0].actual.after.at=10299,r=>r.faultResponses[0].sha256='0'.repeat(64),r=>r.faultResponses[0].nativeBody.requestFrameId='other',r=>r.nativeFaultRequests[0].frameId='other',r=>r.faultResponses[0].status=200]){const r=recovery();change(r);assert(!qualify(r,'home-recovers-after-clear'));}
 const r=recovery();r.lifecycle.checks[0].actual.consumed[0].kind='malformed';assert(!qualify(r,'home-recovers-after-clear'),'Malformed causes remain outside this approved change');
});
test('late-account sensitivity requires the wrong rendered item to come from the old refresh response',()=>{
 const id='current-account-home',r=result(id,{userId:'b',snapshot:{at:200},wrong:[{id:'wrong'}]});r.faults=[{kind:'reorder',responseStatus:200,requestedUserId:'a',deliveredAt:150,responseItemIds:['wrong'],initiatorStack:'at Object.refreshLive (velvetfin.js:1)'}];assert(qualify(r,id));r.faults[0].responseItemIds=['different'];assert(!qualify(r,id));r.faults[0].responseItemIds=['wrong'];r.faults[0].requestedUserId='b';assert(!qualify(r,id));r.faults[0].requestedUserId='a';r.faults[0].deliveredAt=250;assert(!qualify(r,id));r.faults[0].deliveredAt=150;r.faults[0].initiatorStack='native controller';assert(!qualify(r,id));
});

/* Experimental evidence audit only. Never alters diagnostic outcomes. */
'use strict';
const crypto=require('node:crypto');
const sha=value=>crypto.createHash('sha256').update(value).digest('hex');
const pins={sdk:'3099b14b90b3940b4917108b630adbe250fc29b4f2d19d6737f46487aaf941fe',axios:'d5af675fc6041e78db9918bd9464db7f4410fc51f484736a8bf296828920e34d',main:'5ddd1a9db7171efe85d499687015c9c9b3fe9cda5822b9e1ea83b3907a22477e'};
const array=x=>Array.isArray(x)?x:[];
const unique=(xs,fn)=>{const found=array(xs).filter(fn);return found.length===1?found[0]:null;};
const uid=x=>String(x||'').replace(/-/g,'').toLowerCase();
function scripts(trace,base){
 const proven=new Map();
 for(const script of array(trace.scripts)){
  const pin=pins[script.kind],command=unique(trace.commands,x=>x.method==='Debugger.getScriptSource'&&x.params?.scriptId===script.scriptId),source=unique(trace.sources,x=>x.kind===script.kind&&x.url===script.url&&x.status===200);
  let url,bytes;try{url=new URL(script.url);bytes=Buffer.from(source?.base64||'','base64');}catch{continue;}
  if(!pin||url.origin!==base.origin||url.pathname!==base.pathname+'web/'+({sdk:'node_modules.%40jellyfin.sdk.bundle.js',axios:'node_modules.axios.bundle.js',main:'main.jellyfin.bundle.js'}[script.kind])||!source||!command||command.error||typeof command.response?.scriptSource!=='string'||sha(Buffer.from(command.response.scriptSource))!==pin||sha(bytes)!==pin||source.sha256!==pin||script.sha256!==pin||source.bytes!==bytes.length||command.startedAt>command.completedAt)continue;
  proven.set(script.scriptId,script);
 }
 return proven;
}
function resolvedInitiator(row){
 const original=row.initiator||{},resolved=row.resolvedInitiator||original,reads=array(row.parentReads),used=new Set(),other=value=>Object.fromEntries(Object.entries(value).filter(([key])=>key!=='stack')),withoutParent=value=>Object.fromEntries(Object.entries(value).filter(([key])=>key!=='parent'));
 if(JSON.stringify(other(original))!==JSON.stringify(other(resolved)))return null;let left=original.stack,right=resolved.stack,depth=0;
 while(left||right){if(++depth>64||!left||!right||JSON.stringify(withoutParent(left))!==JSON.stringify(withoutParent(right)))return null;if(left.parent){left=left.parent;right=right.parent;continue;}if(left.parentId){const matches=reads.map((value,index)=>({value,index})).filter(({value})=>value.method==='Debugger.getStackTrace'&&JSON.stringify(value.params)==JSON.stringify({stackTraceId:left.parentId}));if(matches.length!==1||used.has(matches[0].index))return null;used.add(matches[0].index);left=matches[0].value.response?.stackTrace;right=right.parent;continue;}if(right.parent)return null;left=right=null;}
 return used.size===reads.length?resolved:null;
}
function nativeStack(initiator,proven,required){
 if(initiator?.type!=='script'||!initiator.stack)return false;let stack=initiator.stack,depth=0;const kinds=new Set();
 while(stack){if(++depth>64||stack.parentId&&!stack.parent||!Array.isArray(stack.callFrames)||!stack.callFrames.length)return false;for(const frame of stack.callFrames){const script=proven.get(frame.scriptId);if(!script||frame.url!==script.url||!Number.isInteger(frame.lineNumber)||!Number.isInteger(frame.columnNumber))return false;kinds.add(script.kind);}stack=stack.parent;}
 return kinds.has(required);
}
function audit(raw,bootstrap,authority){
 const problems=[],startup=[],logout=[];const trace=raw?.nativeAuthTrace;let base;
 try{base=new URL(authority.base);}catch{return{startup,logout,problems:['Owned authority missing']};}
 if(authority?.engine!=='chromium'||authority?.serverVersion!=='12.2'||!authority?.verifiedSourceBytes||!trace||trace.schema!=='native-auth-cdp/v1'||array(trace.errors).length||raw.nativeAuthTraceError)return{startup,logout,problems:['Actual pinned Chromium trace or owned source authority missing']};
 const proven=scripts(trace,base),actor=uid(bootstrap?.userId),server=uid(bootstrap?.serverId),token=bootstrap?.tokenSha256;
 if(!actor||!server||!/^[a-f0-9]{64}$/.test(token||'')||uid(bootstrap?.nativeIdentity?.uid)!==actor||uid(bootstrap?.nativeIdentity?.serverId)!==server)problems.push('Actual initial identity differs');
 const current=(user,tok,after)=>array(raw.authenticationCurrentUsers).some(row=>uid(row.userId)===uid(user)&&row.status===200&&row.at>=after&&row.bodyArtifact&&array(raw.authenticationRequests).some(req=>req.requestGuid===row.requestGuid&&req.tokens.some(t=>t.sha256===tok)));
 const healthy=(tok,after)=>array(trace.sockets).some(row=>row.kind==='created'&&row.at>=after&&row.tokens?.length===1&&row.tokens[0].sha256===tok&&array(trace.sockets).some(x=>x.kind==='handshake'&&x.requestId===row.requestId&&x.status===101)&&array(trace.sockets).some(x=>{if(x.kind!=='frame'||x.requestId!==row.requestId||x.opcode!==1)return false;try{return JSON.parse(x.payloadData).MessageType==='KeepAlive';}catch{return false;}}));
 for(const action of array(raw.authenticationActions)){
  if(!action.completed||!Number.isFinite(action.start)||!Number.isFinite(action.completedAt)||action.completedAt<action.start)continue;
  if(action.kind==='sign-in'){
   const responses=array(raw.authenticationResponses).filter(row=>row.status===200&&row.at>=action.start&&row.at<=action.completedAt+1000&&uid(row.fields?.userId)===uid(action.userId)&&uid(row.fields?.serverId)===server&&row.fields?.tokenSha256===action.tokenSha256&&row.bodyArtifact);
   if(responses.length!==1||!current(action.userId,action.tokenSha256,action.start)||!healthy(action.tokenSha256,action.start))continue;
   for(const socket of array(trace.sockets).filter(x=>x.kind==='created'&&x.at>=action.start&&x.at<=action.completedAt&&x.url===base.origin.replace(/^http/,'ws')+base.pathname+'socket'&&x.tokens?.length===0&&nativeStack(resolvedInitiator(x),proven,'sdk'))){
    const error=unique(trace.sockets,x=>x.kind==='error'&&x.requestId===socket.requestId&&/Unexpected response code: 403/.test(x.errorMessage||''));if(!error)continue;
    const rows=array(raw.sockets).map((row,index)=>({row,index})).filter(({row})=>row.url===socket.url&&Math.abs(row.createdAt-socket.at)<100&&row.errors?.length===1&&/Unexpected response code: 403/.test(row.errors[0]));if(rows.length===1)startup.push({socketIndex:rows[0].index,actionStart:action.start,requestId:socket.requestId});
   }
  }
  if(action.kind==='sign-out'&&action.tokenSha256&&action.userId){
   const revoke=unique(trace.requests,x=>x.method==='POST'&&x.url===base.origin+base.pathname+'Sessions/Logout'&&x.wallTime*1000>=action.start&&x.wallTime*1000<=action.completedAt),done=revoke&&unique(trace.responses,x=>x.requestId===revoke.requestId&&[200,204].includes(x.status));if(!done)continue;
   const later=unique(raw.authenticationActions,x=>x.kind==='sign-in'&&x.completed&&x.start>=action.start&&uid(x.userId)!==uid(action.userId));if(!later||!current(later.userId,later.tokenSha256,later.start)||!healthy(later.tokenSha256,later.start))continue;
   for(const request of array(raw.requests).filter(x=>x.status===401&&x.method==='GET')){const cdp=unique(trace.requests,x=>x.requestId===request.nativeRequestId&&x.url===request.url),response=cdp&&unique(trace.responses,x=>x.requestId===cdp.requestId&&x.status===401),header=unique(raw.authenticationRequests,x=>x.requestGuid===request.requestGuid);if(!cdp||!response||!header||!header.tokens.length||header.tokens.some(x=>x.sha256!==action.tokenSha256)||!nativeStack(resolvedInitiator(cdp),proven,'axios')||cdp.timestamp>=done.timestamp||response.timestamp<done.timestamp||cdp.wallTime*1000<action.start)continue;logout.push({requestGuid:request.requestGuid,requestId:cdp.requestId,actionStart:action.start});}
  }
 }
 // These candidate joins are intentionally not accepted by any diagnostic gate.
 problems.push('Experimental audit requires fresh native positive and negative controls');
 return{startup,logout,problems};
}
module.exports={audit,scripts,nativeStack,resolvedInitiator,pins};

/* Native CDP handshake evidence for one exact owned restart. */
'use strict';
const {restartErrors,sha}=require('./availability-faults');
const finite=x=>typeof x==='number'&&Number.isFinite(x);
const RESET='Error during WebSocket handshake: net::ERR_CONNECTION_RESET';
const NO_HTTP='native CDP error message; HTTP headers/status response not observed';
const closeInTime=(a,b)=>finite(a)&&finite(b)&&Math.abs(a-b)<=250;
function identity(address){const url=new URL(address),keys=[...url.searchParams.keys()].filter(key=>/^(api_?key|token|access_token)$/i.test(key));const values=keys.map(key=>url.searchParams.get(key));for(const key of keys)url.searchParams.set(key,'REDACTED');return{url:url.href,urlSha256:sha(Buffer.from(address)),tokenSha256:keys.length===1&&values[0]?sha(Buffer.from(values[0])):null};}
function rejected(row){if(row?.response?.status===503)return row.response;if(row?.response)return null;return(row?.errors||[]).find(event=>event.event==='Network.webSocketFrameError'&&event.requestId===row.requestId&&event.errorMessage==='Error during WebSocket handshake: Unexpected response code: 503'&&event.statusSource==='native CDP error message; HTTP headers/status response not observed')||null;}
function epoch(row,event=row.response||rejected(row)){return row.request.wallTime*1000+(event.timestamp-row.request.timestamp)*1000;}
const sameSocket=(a,b)=>a.url===b?.url&&a.urlSha256===b.urlSha256&&a.tokenSha256===b.tokenSha256;
const inStopWindow=(proof,at)=>finite(at)&&proof.controlResponse.stopRequestedAt<=at&&at<=proof.controlResponse.oldProcess.observedExitedAt;
const onlyReset=messages=>Array.isArray(messages)&&messages.length===1&&messages[0]===RESET;
const noSocketFrames=socket=>socket.sentFrames===0&&socket.receivedFrames===0&&Array.isArray(socket.messageTypes)&&!socket.messageTypes.length;

function uniqueBrowserSocket(sockets,row){
 if(!Array.isArray(sockets))return null;
 const candidates=sockets.filter(socket=>socket.url===row.url&&closeInTime(socket.createdAt,row.request.wallTime*1000));
 const ids=sockets.filter(socket=>socket.nativeCdpRequestId===row.requestId);
 return candidates.length===1&&ids.length===1&&candidates[0]===ids[0]?ids[0]:null;
}

function ownedReset(proof,row,failed){
 if(proof.controlRequest.action!=='restart'||!row.requestId||row.requestId===proof.failedHandshakeId||
    row.requestId===proof.recoveryHandshakeId||!sameSocket(row,failed)||row.response!=null||
    !Array.isArray(row.frames)||row.frames.length||!Array.isArray(row.errors)||row.errors.length!==1)return null;
 const error=row.errors[0],request=row.request;
 if(error?.event!=='Network.webSocketFrameError'||error.requestId!==row.requestId||error.errorMessage!==RESET||
    error.statusSource!==NO_HTTP||!finite(request?.wallTime)||!finite(request.timestamp)||
    !finite(error.timestamp)||!finite(row.closed?.timestamp)||request.timestamp>error.timestamp||error.timestamp>row.closed.timestamp||
    !inStopWindow(proof,request.wallTime*1000)||!inStopWindow(proof,epoch(row,error))||!inStopWindow(proof,epoch(row,row.closed)))return null;
 const socket=uniqueBrowserSocket(proof.nativeSockets,row);
 if(!socket||!onlyReset(socket.errors)||!noSocketFrames(socket)||!closeInTime(socket.closedAt,epoch(row,row.closed))||
    !inStopWindow(proof,socket.createdAt)||!inStopWindow(proof,socket.closedAt)||socket.createdAt>socket.closedAt||
    proof.handshakes.filter(other=>other.url===socket.url&&closeInTime(socket.createdAt,other.request?.wallTime*1000)).length!==1)return null;
 return {row,error,socket};
}

function resetConsole(proof,observed,{row,error}){
 if(observed.type!=='error'||!inStopWindow(proof,observed.at)||!closeInTime(observed.at,epoch(row,error)))return false;
 const match=/^WebSocket connection to '([^']+)' failed: Error during WebSocket handshake: net::ERR_CONNECTION_RESET$/.exec(observed.text||'');
 if(!match)return false;
 try{
  const source=new URL(observed.url),base=new URL(proof.base),sdk=base.pathname.replace(/\/$/,'')+'/web/node_modules.@jellyfin.sdk.bundle.js';
  return source.origin===base.origin&&!source.username&&!source.password&&decodeURIComponent(source.pathname)===sdk&&identity(match[1]).urlSha256===row.urlSha256;
 }catch{return false;}
}

function resetSocket(observed,saved){
 return observed&&observed.nativeCdpRequestId===saved.nativeCdpRequestId&&observed.url===saved.url&&
  observed.createdAt===saved.createdAt&&observed.closedAt===saved.closedAt&&
  noSocketFrames(observed)&&onlyReset(observed.errors);
}

function expectedReset(page,entry,proof,failed){
 const socketDiagnostic=Array.isArray(entry.errors);
 if(socketDiagnostic?!onlyReset(entry.errors):entry.type!=='error'||!entry.text?.endsWith(RESET))return false;
 const recovered=proof.handshakes.find(row=>row.requestId===proof.recoveryHandshakeId),recoveredAt=epoch(recovered);
 // Every selected 503 has a copy of the same ledger. Only its first explicit
 // owned 503 can account for a reset diagnostic from that ledger.
 const first=proof.handshakes.find(row=>rejected(row)&&sameSocket(row,failed)&&
  epoch(row)>=proof.controlResponse.stopRequestedAt&&epoch(row)<recoveredAt);
 if(first!==failed||!Array.isArray(page.console))return false;
 const matches=proof.handshakes.filter(row=>{
  const reset=ownedReset(proof,row,failed);
  return reset&&resetSocket(uniqueBrowserSocket(page.sockets,row),reset.socket)&&
   page.console.filter(observed=>resetConsole(proof,observed,reset)).length===1&&
   (socketDiagnostic?resetSocket(entry,reset.socket):resetConsole(proof,entry,reset));
 });
 return matches.length===1;
}

async function observe(page){
 const session=await page.context.newCDPSession(page.raw),handshakes=[],byId=new Map();
 const obtain=id=>{if(!byId.has(id)){const row={requestId:id,frames:[],errors:[]};byId.set(id,row);handshakes.push(row);}return byId.get(id);};
 session.on('Network.webSocketCreated',event=>Object.assign(obtain(event.requestId),identity(event.url),{createdObservedAt:Date.now(),initiator:event.initiator}));
 session.on('Network.webSocketWillSendHandshakeRequest',event=>obtain(event.requestId).request={timestamp:event.timestamp,wallTime:event.wallTime,headersSha256:Object.fromEntries(Object.entries(event.request.headers).map(([key,value])=>[key.toLowerCase(),sha(Buffer.from(String(value)))]))});
 session.on('Network.webSocketHandshakeResponseReceived',event=>obtain(event.requestId).response={event:'Network.webSocketHandshakeResponseReceived',timestamp:event.timestamp,status:event.response.status,headers:event.response.headers});
 session.on('Network.webSocketFrameReceived',event=>obtain(event.requestId).frames.push({timestamp:event.timestamp,opcode:event.response.opcode,bytes:Buffer.byteLength(event.response.payloadData),payloadSha256:sha(Buffer.from(event.response.payloadData))}));
 session.on('Network.webSocketFrameError',event=>obtain(event.requestId).errors.push({event:'Network.webSocketFrameError',requestId:event.requestId,timestamp:event.timestamp,errorMessage:event.errorMessage,statusSource:NO_HTTP}));
 session.on('Network.webSocketClosed',event=>obtain(event.requestId).closed={timestamp:event.timestamp});
 await session.send('Network.enable');
 return{handshakes,join(){for(const row of handshakes){if(!row.request||!row.url)continue;const matches=page.sockets.filter(socket=>socket.url===row.url&&Math.abs(socket.createdAt-row.request.wallTime*1000)<=250);if(matches.length===1&&handshakes.filter(other=>other.request&&other.url===row.url&&Math.abs(matches[0].createdAt-other.request.wallTime*1000)<=250).length===1)matches[0].nativeCdpRequestId=row.requestId;}},async close(){await session.detach();}};
}
function errors(p){
 const result=restartErrors(p),need=(ok,message)=>{if(!ok)result.push(message);};
 try{
  need(p.schema==='availability-websocket/v1','socket schema');
  const c=p.controlResponse,base=new URL(p.base),origin=base.origin.replace(/^http/,'ws'),prefix=base.pathname.replace(/\/$/,'');
  const rows=p.handshakes,failed=rows.find(row=>row.requestId===p.failedHandshakeId);
  need(Array.isArray(rows)&&new Set(rows.map(row=>row.requestId)).size===rows.length,'all unique native handshake IDs');
  for(const row of rows){
   if(!row.request&&!row.response&&!row.errors.length)continue;
   const url=new URL(row.url);need(url.origin===origin&&url.pathname===prefix+'/socket'&&/^[a-f0-9]{64}$/.test(row.tokenSha256)&&/^[a-f0-9]{64}$/.test(row.urlSha256),'owned tokenized native socket URL');
   const response=row.response||rejected(row);
   const reset=row.errors.some(event=>event.errorMessage===RESET);
   need(reset?!!ownedReset(p,row,failed):finite(row.request?.timestamp)&&finite(row.request?.wallTime)&&
    finite(response?.timestamp)&&response.timestamp>=row.request.timestamp,'actual native handshake chronology');
  }
  const successes=rows.filter(row=>row.response?.status===101&&epoch(row)>=c.stopRequestedAt).sort((a,b)=>epoch(a)-epoch(b)),first=successes[0];
  need(first&&first.requestId===p.recoveryHandshakeId&&JSON.stringify(p.postStop101Ids)===JSON.stringify(successes.map(row=>row.requestId)),'first and all post-stop native101 handshakes');
  need(failed&&rejected(failed)&&epoch(failed)>=c.stopRequestedAt&&epoch(failed)<epoch(first),'exact503 before first native recovery');
  if(p.controlRequest.action==='upgrade')need(epoch(failed)<=c.completedAt,'upgrade socket failure occurred before owned control completion');
  need(first.requestId!==failed.requestId&&first.url===failed.url&&first.urlSha256===failed.urlSha256&&first.tokenSha256===failed.tokenSha256,'same original token and exact socket URL');
  need(p.authority?.before?.userId&&p.authority.before.serverId&&p.authority.before.tokenSha256===failed.tokenSha256&&JSON.stringify(p.authority.before)===JSON.stringify(p.authority.after),'unchanged real authenticated authority');
  need(!first.errors.length&&!first.closed,'recovered native CDP socket is live and error-free');
  need(finite(failed.closed?.timestamp)&&failed.closed.timestamp>=(failed.response||rejected(failed)).timestamp,'failed native CDP socket actually closed');
  const frames=first.frames.filter(frame=>finite(frame.timestamp)&&frame.timestamp>=first.response.timestamp&&Number.isInteger(frame.bytes)&&frame.bytes>0&&/^[a-f0-9]{64}$/.test(frame.payloadSha256));
  need(frames.length>0&&Math.min(...frames.map(frame=>epoch(first,frame)))-c.stopRequestedAt<=90000&&epoch(first)>=c.newProcess.startEpochMs,'actual received frame within bounded replacement recovery');
  need(finite(p.observedAt)&&p.observedAt>=c.completedAt&&p.observedAt>=c.healthyAt&&p.observedAt-c.stopRequestedAt<=90000,'live recovery observed after completed healthy control');
  const failedSockets=p.nativeSockets.filter(socket=>socket.nativeCdpRequestId===failed.requestId),live=p.nativeSockets.filter(socket=>socket.nativeCdpRequestId===first.requestId);
  need(failedSockets.length===1&&failedSockets[0].url===failed.url&&failedSockets[0].errors?.length===1&&failedSockets[0].errors[0]==='Error during WebSocket handshake: Unexpected response code: 503'&&finite(failedSockets[0].closedAt)&&failedSockets[0].closedAt>=failedSockets[0].createdAt&&failedSockets[0].closedAt<=p.observedAt&&Math.abs(failedSockets[0].createdAt-failed.request.wallTime*1000)<=250,'unique actual failed native socket');
  need(live.length===1&&live[0].url===first.url&&!live[0].closedAt&&!live[0].errors?.length&&live[0].receivedFrames>0&&Math.abs(live[0].createdAt-first.request.wallTime*1000)<=250,'unique live native socket with frames');
 }catch(error){result.push('incomplete native socket proof: '+error.message);}
 return result;
}
function expected(page,entry){return(page.expectedAvailabilitySocketFaults||[]).some(p=>{
 if(errors(p).length)return false;const failed=p.handshakes.find(row=>row.requestId===p.failedHandshakeId),at=epoch(failed);
 if(expectedReset(page,entry,p,failed))return true;
 if(Array.isArray(entry.errors))return entry.nativeCdpRequestId===failed.requestId&&entry.url===failed.url&&entry.errors.length===1&&entry.errors[0]==='Error during WebSocket handshake: Unexpected response code: 503';
 const match=/^WebSocket connection to '([^']+)' failed: Error during WebSocket handshake: Unexpected response code: 503$/.exec(entry.text||'');if(!match||entry.type!=='error'||!finite(entry.at)||Math.abs(entry.at-at)>250)return false;
 try{const source=new URL(entry.url),base=new URL(p.base);return source.origin===base.origin&&source.pathname.startsWith(base.pathname.replace(/\/$/,'')+'/web/node_modules.')&&/@jellyfin\.sdk\.bundle\.js/.test(decodeURIComponent(source.pathname))&&identity(match[1]).urlSha256===failed.urlSha256;}catch{return false;}
});}
module.exports={observe,errors,expected,identity,epoch,rejected};

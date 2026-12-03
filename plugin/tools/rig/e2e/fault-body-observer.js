/* Endpoint-fixture observation only. These bytes are read by this TEST observer,
 * not evidence that the native UI consumed an error Response's body. */
'use strict';
function install(config){
 const signature=JSON.stringify(config);if(window.__vfFaultBodyCapture){if(window.__vfFaultBodyCapture.signature!==signature)throw Error('another fault-body observer already owns this document');return;}
 const upstream=window.fetch,state={signature,config,records:[],tasks:[],transportErrors:[]};window.__vfFaultBodyCapture=state;
 window.fetch=function(...args){
  const promise=upstream.apply(this,args);let requestedUrl,method;
  try{requestedUrl=new URL(typeof args[0]==='string'||args[0] instanceof URL?args[0]:args[0].url,location.href);method=String(args[1]?.method||args[0]?.method||'GET').toUpperCase();}catch{return promise;}
  if(requestedUrl.origin!==config.origin||method!==config.method||!new RegExp(config.pattern).test(requestedUrl.href))return promise;
  // Preserve the exact upstream Promise and Response. Only the independently
  // marked owned JSON status response is cloned; no await precedes its consumer.
  promise.then(response=>{
   const type=(response.headers.get('content-type')||'').split(';')[0].trim().toLowerCase(),marker=response.headers.get('x-velvetfin-test-fault'),digest=response.headers.get('x-velvetfin-test-body-sha256');
   const ackUrl=new URL(response.url),ack=config.purpose==='confirmed-preferences-write-malformed-ack'&&config.status===200&&method==='POST'&&response.status===200&&ackUrl.pathname===config.preferencePath&&ackUrl.searchParams.get('client')==='velvetfin'&&ackUrl.searchParams.get('userId')===config.userId&&response.headers.get('x-velvetfin-test-upstream-status')==='204';
   if((![401,503].includes(response.status)&&!ack)||response.status!==config.status||marker!==String(config.ruleId)||digest!==config.digest||type!=='application/json'||new URL(response.url).origin!==config.origin||!new RegExp(config.pattern).test(response.url))return;
   const row={kind:'test-observer-native-response-clone',nativeUIBodyReadClaimed:false,ruleId:marker,digestHeader:digest,url:response.url,method,status:response.status,contentType:type,purpose:ack?config.purpose:undefined,upstreamStatus:ack?204:undefined,startedAt:Date.now(),bodyUsedBefore:response.bodyUsed,complete:false};state.records.push(row);
   let clone;try{clone=response.clone();}catch(error){row.error=String(error.message);row.bodyUsedAfter=response.bodyUsed;row.finishedAt=Date.now();return;}
   const task=clone.arrayBuffer().then(async buffer=>{row.bytesReadByObserver=buffer.byteLength;const hash=await crypto.subtle.digest('SHA-256',buffer);row.sha256=[...new Uint8Array(hash)].map(value=>value.toString(16).padStart(2,'0')).join('');if(row.sha256!==config.digest)throw Error('actual clone body digest differs from its marked injected digest');row.complete=true;}).catch(error=>{row.error=String(error.message);}).finally(()=>{row.bodyUsedAfter=response.bodyUsed;row.finishedAt=Date.now();});state.tasks.push(task);
  },error=>{state.transportErrors.push({url:requestedUrl.href,method,at:Date.now(),error:String(error?.message||error),scope:'Actual matching upstream Fetch rejection; never accepted as an HTTP-body proof.'});});
  return promise;
 };
}
async function collect(){const state=window.__vfFaultBodyCapture;if(!state)return null;for(let pass=0;pass<10;pass++){const size=state.tasks.length;await Promise.allSettled(state.tasks.slice());await new Promise(resolve=>setTimeout(resolve,0));if(size===state.tasks.length)return{config:state.config,records:state.records,transportErrors:state.transportErrors};}throw Error('fault-body observation did not settle');}
function errors(capture,config){
 const result=[];if(!capture)return['missing marked JSON body observer'];if(capture.transportErrors?.length)result.push('matching upstream Fetch rejected');if(!capture.records?.length)result.push('no actual marked native Fetch clone was observed');
 for(const row of capture.records||[]){let validUrl=false,ack=false;try{const url=new URL(row.url);validUrl=url.origin===config.origin&&new RegExp(config.pattern).test(row.url);ack=config.purpose==='confirmed-preferences-write-malformed-ack'&&row.purpose===config.purpose&&config.status===200&&row.status===200&&row.method==='POST'&&row.upstreamStatus===204&&url.pathname===config.preferencePath&&url.searchParams.get('client')==='velvetfin'&&url.searchParams.get('userId')===config.userId;}catch{}
  if(row.kind!=='test-observer-native-response-clone'||row.nativeUIBodyReadClaimed!==false||row.ruleId!==String(config.ruleId)||row.status!==config.status||(![401,503].includes(row.status)&&!ack)||row.method!==config.method||row.contentType!=='application/json'||row.digestHeader!==config.digest||row.sha256!==config.digest||!validUrl||row.complete!==true||row.error||!(row.bytesReadByObserver>0)||!Number.isFinite(row.startedAt)||!Number.isFinite(row.finishedAt)||row.finishedAt<row.startedAt||typeof row.bodyUsedBefore!=='boolean'||typeof row.bodyUsedAfter!=='boolean')result.push('marked clone witness is mismatched, unfinished or failed');
 }return result;
}
module.exports={install,collect,errors};

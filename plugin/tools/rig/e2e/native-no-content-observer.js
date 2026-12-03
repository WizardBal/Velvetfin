'use strict';
/* TEST observation only: no body read, extra HTTP, or changed native Promise. */
function install({origin,userId}){
 const original=window.fetch,pending=new Set();window.__velvetfinNative204Pending=pending;
 window.fetch=function(...args){
  const requested=args[0],options=args[1]||{},address=typeof requested==='string'?requested:requested?.url;
  const method=String(options.method||requested?.method||'GET').toUpperCase(),startedAt=Date.now();
  const promise=original.apply(this,args);
  if(method==='POST'&&address){let target;try{target=new URL(address,location.href);}catch{}const preference=target&&userId&&/\/DisplayPreferences\/velvetfin$/.test(target.pathname)&&target.searchParams.get('userId')===userId&&target.searchParams.get('client')==='velvetfin';if(target?.origin===origin&&(/\/Sessions\/Capabilities\/Full$/.test(target.pathname)||preference)){
   const observation=promise.then(async response=>{if(response.status!==204)return;const row={kind:'native-successful-204-no-content',operation:preference?'explicit-fixture-preference-write-ack':'native-capabilities-ack',url:response.url||target.href,method,status:response.status,startedAt,fulfilledAt:Date.now(),bodyIsNull:response.body===null,bodyType:typeof response.body,bodyUsed:response.bodyUsed,headers:Object.fromEntries(response.headers.entries()),nativeUIBodyReadClaimed:false};try{row.cloneBytes=[...new Uint8Array(await response.clone().arrayBuffer())];row.originalBodyUsedAfterClone=response.bodyUsed;}catch(error){row.cloneError=String(error.message);}return window.__velvetfinObserveNative204(row);},()=>{}).catch(()=>{});
   pending.add(observation);observation.finally(()=>pending.delete(observation));
  }}return promise;
 };
}
module.exports={install};

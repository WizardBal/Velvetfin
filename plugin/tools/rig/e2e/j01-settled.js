/* Functional cross-engine readiness. Not CDP, not performance qualification. */
'use strict';
const {performance}=require('node:perf_hooks');
const {sleep}=require('./playwright');
async function wait(page,{userId,serverId,empty=false,timeout=30000}={}){
 const started=performance.now(),events=[],samples=[],pending=new Map();let closed=false;
 const describe=r=>({id:r._guid,method:r.method(),url:r.url()});
 const start=r=>{const row={kind:'start',at:performance.now(),...describe(r)};events.push(row);pending.set(row.id,row);};
 const end=(r,kind)=>{const row={kind,at:performance.now(),...describe(r)};events.push(row);pending.delete(row.id);};
 const finish=r=>end(r,'finished'),fail=r=>end(r,'failed');
 page.raw.on('request',start);page.raw.on('requestfinished',finish);page.raw.on('requestfailed',fail);
 for(const r of page.pendingByRequest.keys()){const row={kind:'initial',at:started,...describe(r)};pending.set(row.id,row);}
 const initial=[...pending.values()];let quietAt=null,key=null,lastCount=null;
 try{while(performance.now()-started<timeout){
  const before=performance.now();const dom=await page.evaluate(()=>{
   const visible=image=>{if(!image?.complete||!image.naturalWidth||!image.naturalHeight)return false;const r=image.getBoundingClientRect();let opacity=1;for(let n=image;n&&n.nodeType===1;n=n.parentElement){const s=getComputedStyle(n);if(s.display==='none'||s.visibility!=='visible')return false;opacity*=Number(s.opacity);}return opacity>=.999&&r.width>0&&r.height>0&&r.bottom>0&&r.right>0&&r.top<innerHeight&&r.left<innerWidth;};
   return {url:location.href,timeOrigin:performance.timeOrigin,userId:window.ApiClient?.getCurrentUserId?.()||null,serverId:window.ApiClient?.serverId?.()||null,root:!!document.querySelector('.mqh-root'),hero:visible(document.querySelector('.mqh-slide.is-active .mqh-slide-art img')),row:visible(document.querySelector('.mqh-row .mqh-card[data-id] img')),media:document.querySelectorAll('.mqh-root .mqh-card[data-id]:not(.mqh-row[data-row="libraries"] .mqh-card)').length,slides:document.querySelectorAll('.mqh-slide[data-id]').length};
  });const at=performance.now(),ids=[...pending.keys()].sort(),count=events.length,current=JSON.stringify([dom.url,dom.timeOrigin,dom.userId,dom.serverId]);
  const ready=dom.root&&String(dom.userId).toLowerCase()===String(userId).toLowerCase()&&String(dom.serverId)===String(serverId)&&(empty?!dom.media&&!dom.slides:dom.hero&&dom.row);
  if(!ready||ids.length||key!==current||lastCount!==count)quietAt=ready&&!ids.length?at:null;
  samples.push({before,at,dom,pending:ids,eventCount:count,ready,quietAt});key=current;lastCount=count;
  if(quietAt!==null&&at-quietAt>=500)return{schema:'j01-playwright-functional-settled/v1',started,finished:at,quietMs:500,timeout,empty,expected:{userId,serverId},initial,events,samples,limitations:['Playwright request lifecycle and sampled DOM only; worker ownership and async source ancestry unavailable.','Functional reload barrier; not CDP v3 or performance qualification.']};
  await sleep(50);
 }throw Error('Functional J01 readiness did not settle with same actor/document and zero pending requests');}
 finally{if(!closed){page.raw.off('request',start);page.raw.off('requestfinished',finish);page.raw.off('requestfailed',fail);closed=true;}}
}
module.exports={wait};

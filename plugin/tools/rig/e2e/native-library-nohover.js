'use strict';
// Exercise the real native library card when hover is unavailable.
const assert=(value,message)=>{if(!value)throw Error(message);};
const previewSelector='.mqh-pop,.mq-pop,.mqh-preview';
const normalize=value=>String(value||'').replace(/-/g,'').toLowerCase();
async function run(page,base,e,card,caps,{apiGet,credentials}){
 const useTouch=page.rigEnvironment?.hasTouch===true||caps.maxTouchPoints>0;
 const proof=e.libraryPreview={schema:'native-library-preview/v1',capabilities:caps,applicable:false,status:'not-applicable',reason:'fine-hover-unavailable',interaction:{status:'in-progress'}};
 const id=await card.getAttribute('data-id');assert(id,'native library card has no ID');
 proof.interaction.cardId=id;
 // Retain bounded, sanitized native DOM facts even when no supported link exists.
 // Test the native title link specifically; artwork now opens the touch preview.
 const diagnostics=await card.evaluate((card,id)=>{
  const nodes=Array.from(card.querySelectorAll('a,button,[data-action],[role],.cardImageContainer')).slice(0,80);
  const anchors=Array.from(card.querySelectorAll('a[href]'));
  const normalize=value=>String(value||'').replace(/-/g,'').toLowerCase();
  function visible(node){
   const box=node.getBoundingClientRect();if(box.width<=0||box.height<=0)return false;
   for(let n=node;n&&n.nodeType===1;n=n.parentElement){const style=getComputedStyle(n);if(n.hidden||style.display==='none'||style.visibility==='hidden'||Number(style.opacity)===0)return false;}
   return true;
  }
  return {totalCandidates:card.querySelectorAll('a,button,[data-action],[role],.cardImageContainer').length,truncated:card.querySelectorAll('a,button,[data-action],[role],.cardImageContainer').length>80,
   nodes:nodes.map(node=>{
    let route=null,sameOrigin=false,hasId=false,idMatches=false;
    const href=node.tagName==='A'?node.getAttribute('href'):null;
    if(href)try{const url=new URL(href,location.href),hash=url.hash,parts=hash.split('?');sameOrigin=url.origin===location.origin;route=parts[0]||null;
     const targetId=new URLSearchParams(parts.slice(1).join('?')).get('id');hasId=!!targetId;idMatches=normalize(targetId)===normalize(id);
    }catch(_){}
    return {tag:node.tagName,classes:Array.from(node.classList).slice(0,20),action:(node.getAttribute('data-action')||'').slice(0,60)||null,
     role:(node.getAttribute('role')||'').slice(0,60)||null,visible:visible(node),anchorIndex:anchors.indexOf(node),
     titleLink:!!node.closest('.cardText'),sameOrigin,route,hasId,idMatches};
   })};
 },id);
 proof.interaction.cardDiagnostics=diagnostics;
 const candidates=diagnostics.nodes.filter(node=>node.tag==='A'&&node.anchorIndex>=0&&node.visible&&node.sameOrigin&&node.route==='#/details'&&node.idMatches);
 const selected=candidates.find(node=>node.titleLink)||(useTouch?null:candidates[0]);
 if(!selected&&useTouch){proof.interaction.status='not-applicable';proof.interaction.reason='no visible native title details link';return;}
 assert(selected,'no visible same-origin native details anchor for the selected card; see sanitized cardDiagnostics');
 const target=card.locator('a[href]').nth(selected.anchorIndex);await target.waitFor({state:'visible',timeout:30000});
 // Recheck the actual node after locator resolution; never tap a play action or a different item.
 const current=await target.evaluate((node,id)=>{try{const url=new URL(node.getAttribute('href'),location.href),parts=url.hash.split('?'),targetId=new URLSearchParams(parts.slice(1).join('?')).get('id');
  const normalize=value=>String(value||'').replace(/-/g,'').toLowerCase();return node.tagName==='A'&&url.origin===location.origin&&parts[0]==='#/details'&&normalize(targetId)===normalize(id)&&node.getAttribute('data-action')!=='play'&&node.getAttribute('data-action')!=='resume';}catch(_){return false;}},id);
 assert(current,'native details anchor changed before interaction');
 const creds=await credentials(page),actor=await page.raw.evaluate(()=>window.ApiClient?.getCurrentUserId?.()||null);
 assert(actor&&creds?.UserId&&normalize(actor)===normalize(creds.UserId),'native library actor differs from the authenticated request actor');
 const oracle=await apiGet(base,creds,`/Users/${encodeURIComponent(creds.UserId)}/Items/${encodeURIComponent(id)}`);
 assert(oracle&&normalize(oracle.Id)===normalize(id),'native library card is not the selected accessible item');
 Object.assign(proof.interaction,{requestActor:creds.UserId,oracleItemMatched:true,target:{tag:selected.tag,titleLink:selected.titleLink,route:selected.route,sameOrigin:selected.sameOrigin,idMatches:selected.idMatches},
  input:useTouch?'native-touch-tap':'native-pointer-click'});
 const requestStart=page.requests.length;
 await page.raw.evaluate(({previewSelector})=>{
  const trace={events:[],insertions:0};
  trace.listener=event=>{const card=event.target?.closest?.('.card[data-id]');trace.events.push({type:event.type,trusted:event.isTrusted,cardId:card?.dataset.id||null});};
  for(const type of ['touchstart','touchend','click'])document.addEventListener(type,trace.listener,true);
  trace.observer=new MutationObserver(records=>{for(const record of records)for(const node of record.addedNodes)if(node.nodeType===1&&(node.matches(previewSelector)||node.querySelector(previewSelector)))trace.insertions++;});
  trace.observer.observe(document,{childList:true,subtree:true});window.__vfNativeNoHover=trace;
 },{previewSelector});
 try{
  const initial=await page.raw.evaluate(previewSelector=>document.querySelectorAll(previewSelector).length,previewSelector);
  assert(initial===0,'unexpected hover preview already exists before native card interaction');
  await target.scrollIntoViewIfNeeded();
  if(useTouch)await target.tap();else await target.click();
  await page.waitFor(expected=>{const hash=location.hash,query=hash.includes('?')?hash.slice(hash.indexOf('?')+1):'';return /^#\/details(?:\?|$)/.test(hash)&&new URLSearchParams(query).get('id')?.replace(/-/g,'').toLowerCase()===expected.replace(/-/g,'').toLowerCase()&&document.querySelector('#itemDetailPage:not(.hide)');},{timeout:30000},id);
  await page.raw.evaluate(()=>new Promise((resolve,reject)=>{
   let first,second;const timer=setTimeout(()=>{cancelAnimationFrame(first);cancelAnimationFrame(second);reject(Error('Timed out waiting for native card interaction frames'));},10000);
   first=requestAnimationFrame(()=>{second=requestAnimationFrame(()=>{clearTimeout(timer);resolve();});});
  }));
  proof.interaction.details=await page.raw.evaluate(({previewSelector,id})=>{const parts=location.hash.split('?'),selected=new URLSearchParams(parts.slice(1).join('?')).get('id');
   return {route:parts[0],idMatches:String(selected||'').replace(/-/g,'').toLowerCase()===id.replace(/-/g,'').toLowerCase(),actor:window.ApiClient?.getCurrentUserId?.()||null,
    nativeDetail:!!document.querySelector('#itemDetailPage:not(.hide)'),previewCount:document.querySelectorAll(previewSelector).length,
    previewInsertions:window.__vfNativeNoHover.insertions,events:window.__vfNativeNoHover.events.slice()};},{previewSelector,id});
  const detail=proof.interaction.details;
  assert(normalize(detail.actor)===normalize(actor)&&detail.nativeDetail&&detail.idMatches,'native details lost the selected item or current actor');
  assert(detail.previewCount===0&&detail.previewInsertions===0,'hover preview was created on a non-fine-pointer profile');
  if(useTouch)assert(['touchstart','touchend'].every(type=>detail.events.some(event=>event.type===type&&event.trusted&&normalize(event.cardId)===normalize(id))),'native touch tap did not deliver trusted events to the selected card');
  else assert(detail.events.some(event=>event.type==='click'&&event.trusted&&normalize(event.cardId)===normalize(id)),'native pointer click did not reach the selected card');
  const itemRequests=page.requests.slice(requestStart).filter(request=>{
   if(request.method!=='GET')return false;const url=new URL(request.url);return normalize(url.pathname).includes(normalize(id));
  }).map(request=>{const url=new URL(request.url),actorId=url.searchParams.get('userId')||url.searchParams.get('UserId')||url.pathname.match(/\/Users\/([a-f0-9-]{32,36})(?:\/|$)/i)?.[1]||null;
   return {actor:actorId,status:request.status||null};});
  assert(itemRequests.every(request=>!request.actor||normalize(request.actor)===normalize(actor)),'native selected-item request belongs to another actor');
  proof.interaction.nativeItemRequests=itemRequests;proof.interaction.actorBearingRequests=itemRequests.filter(request=>request.actor).length;
  await page.raw.goBack();
  await page.waitFor(expected=>/^#\/movies(?:\?|$)/.test(location.hash)&&Array.from(document.querySelectorAll('.libraryPage:not(.hide):not(#indexPage) .card[data-id]')).some(card=>card.dataset.id?.replace(/-/g,'').toLowerCase()===expected.replace(/-/g,'').toLowerCase()),{timeout:30000},id);
  proof.interaction.returned=await page.raw.evaluate(({previewSelector})=>({route:location.hash.split('?')[0],actor:window.ApiClient?.getCurrentUserId?.()||null,previewCount:document.querySelectorAll(previewSelector).length,previewInsertions:window.__vfNativeNoHover.insertions}),{previewSelector});
  assert(normalize(proof.interaction.returned.actor)===normalize(actor)&&proof.interaction.returned.previewCount===0&&proof.interaction.returned.previewInsertions===0,'native Back lost actor or created a hover preview');
  proof.interaction.status='pass';
 }finally{
  await page.raw.evaluate(()=>{const t=window.__vfNativeNoHover;if(!t)return;for(const type of ['touchstart','touchend','click'])document.removeEventListener(type,t.listener,true);t.observer.disconnect();delete window.__vfNativeNoHover;}).catch(()=>{});
 }
}
module.exports={run};

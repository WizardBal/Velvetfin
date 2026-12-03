'use strict';

// Selection and scrolling happen in one browser task, so replacement cannot
// detach the selected skeleton between those operations.
async function waitForHomeRow(raw, {userId,serverId,timeout=30000}={}){
 if(!userId)throw Error('Home wait requires the signed-in user ID');
 if(!serverId)throw Error('Home wait requires the signed-in server ID');
 const result=await raw.evaluate(async ({userId,serverId,timeout})=>{
  const started=Date.now(),url=location.href,doc=document,timeOrigin=performance.timeOrigin,ids=new WeakMap(),transitions=[];let nextId=0,last='',stableRow=null,stableCard=null,stableArt=null,stable=0,owner=null,identityEstablished=false;
  const id=node=>{if(!node)return null;if(!ids.has(node))ids.set(node,++nextId);return ids.get(node);};
  const visible=node=>{if(!node||!node.isConnected||!node.getClientRects().length)return false;const style=getComputedStyle(node),r=node.getBoundingClientRect();return style.display!=='none'&&style.visibility==='visible'&&Number(style.opacity)>0&&r.width>0&&r.height>0;};
  const inViewport=node=>{if(!visible(node))return false;const r=node.getBoundingClientRect();return r.bottom>0&&r.right>0&&r.top<innerHeight&&r.left<innerWidth;};
  const describe=node=>node?{id:id(node),className:node.className,text:node.textContent.trim().slice(0,500),cards:node.querySelectorAll('.mqh-card[data-id]').length,visible:visible(node),connected:node.isConnected}:null;
  const normal=value=>String(value||'').replace(/-/g,'').toLowerCase();
  while(Date.now()-started<timeout){
   if(document!==doc||performance.timeOrigin!==timeOrigin||location.href!==url||!/^#\/home(?:[/?]|$)/i.test(location.hash))return {ok:false,reason:'Home document or route changed',url:location.href,transitions};
   const actor=window.ApiClient?.getCurrentUserId?.()||null,currentServer=window.ApiClient?.serverId?.()||null;
   const roots=[...document.querySelectorAll('#indexPage:not(.hide) #homeTab:not(.hide) > .mqh-root')].filter(visible);
   const root=roots[0],index=root?.closest('#indexPage'),tab=root?.parentElement;
   const rows=root?[...root.querySelectorAll('.mqh-row[data-row="latestMovies"]')].filter(visible):[],row=rows[0];
   const errors=root?[...root.querySelectorAll('.mqh-load-error')].filter(visible).map(describe):[];
   const card=row&&[...row.querySelectorAll('.mqh-card[data-id]')].find(visible);
   const art=card&&[...card.querySelectorAll('.mqh-art')].find(visible);
   const snapshot={actor,serverId:currentServer,identityEstablished,index:describe(index),tab:describe(tab),roots:roots.map(describe),rows:rows.map(describe),root:describe(root),row:describe(row),card:describe(card),art:describe(art),cardInViewport:inViewport(card),artInViewport:inViewport(art),errors};
   const key=JSON.stringify(snapshot);if(key!==last){transitions.push({ms:Date.now()-started,...snapshot});if(transitions.length>100)transitions.shift();last=key;}
   const fail=reason=>({ok:false,reason,url:location.href,transitions});
   if(actor&&normal(actor)!==normal(userId))return fail('Home actor changed or unavailable');
   if(currentServer&&normal(currentServer)!==normal(serverId))return fail('Home server changed or unavailable');
   if(!actor||!currentServer){
    if(identityEstablished||roots.length)return fail(!actor?'Home actor changed or unavailable':'Home server changed or unavailable');
    await new Promise(resolve=>setTimeout(resolve,100));continue;
   }
   identityEstablished=true;
   if(roots.length>1||rows.length>1)return fail('Duplicate active Home roots or rows');
   if(owner&&(!root||root!==owner.root||index!==owner.index||tab!==owner.tab))return fail('Home owner remounted or disappeared');
   if(root&&!owner)owner={root,index,tab};
   if(errors.length)return {ok:false,reason:'Visible Home load error',url:location.href,transitions};
   if(row)row.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'});
   if(row&&card&&art&&inViewport(card)&&inViewport(art)&&row===stableRow&&card===stableCard&&art===stableArt)stable++;else{stableRow=row;stableCard=card;stableArt=art;stable=row&&card&&art&&inViewport(card)&&inViewport(art)?1:0;}
   if(stable>=3)return {ok:true,url:location.href,transitions};
   await new Promise(resolve=>setTimeout(resolve,100));
  }
  return {ok:false,reason:'Timed out waiting for stable visible Home row and cards',url:location.href,transitions};
 },{userId,serverId,timeout});
 if(!result.ok){const error=Error(result.reason);error.homeRowState=result;throw error;}
 return result;
}
module.exports={waitForHomeRow};

'use strict';
const normalize=value=>String(value||'').replace(/-/g,'').toLowerCase();
function resumeRank(items,id){if(!normalize(id))return null;const index=(Array.isArray(items)?items:[]).findIndex(item=>normalize(item?.Id)===normalize(id));return index<0?null:index+1;}
// This is only a raw Resume API precondition: Home subsequently filters and deduplicates.
function qualifiesRawResumeWindow(items,id){const rank=resumeRank(items,id);return rank!==null&&rank<=24;}
// Passed directly to Playwright's page.evaluate; keep this function self-contained.
function captureContinueDom({id,expectedUser,expectedServer}){
 const key=Symbol.for('velvetfin.rig.continue.root-identity');if(!window[key])window[key]={ids:new WeakMap(),next:0};const tracker=window[key];
 const identity=node=>{if(!node)return null;if(!tracker.ids.has(node))tracker.ids.set(node,++tracker.next);return tracker.ids.get(node);};
 const rect=node=>node?node.getBoundingClientRect().toJSON():null;
 function visible(node){if(!node||!node.isConnected)return false;const r=node.getBoundingClientRect();if(r.width<=0||r.height<=0)return false;for(let n=node;n&&n.nodeType===1;n=n.parentElement){const style=getComputedStyle(n);if(n.hidden||style.display==='none'||style.visibility==='hidden'||Number(style.opacity)===0)return false;}return true;}
 const roots=[...document.querySelectorAll('#indexPage:not(.hide) #homeTab:not(.hide) > .mqh-root')].filter(visible),root=roots.length===1?roots[0]:null;
 const rows=root?[...root.querySelectorAll('.mqh-row[data-row="continue"]')]:[],row=rows[0],cards=row?[...row.querySelectorAll('.mqh-card[data-id]')]:[];
 const norm=value=>String(value||'').replace(/-/g,'').toLowerCase(),card=cards.find(n=>norm(n.dataset.id)===norm(id)),art=card?.querySelector('.mqh-art');
 if(rows.length===1&&row&&visible(row))row.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'});if(card&&visible(card))card.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'});
 const bounds=art?.getBoundingClientRect(),inViewport=!!bounds&&bounds.bottom>0&&bounds.right>0&&bounds.top<innerHeight&&bounds.left<innerWidth;
 const actor=window.ApiClient?.getCurrentUserId?.()||null,server=window.ApiClient?.serverId?.()||null;
 return {actor,server,actorMatches:norm(actor)===norm(expectedUser)&&!!actor,serverMatches:norm(server)===norm(expectedServer)&&!!server,root:!!root,rootCount:roots.length,rootId:identity(root),rowCount:rows.length,rowClass:row?.className||null,rowVisible:visible(row),rowRect:rect(row),cardIds:cards.map(n=>n.dataset.id),cardRect:rect(card),artRect:rect(art),artVisible:visible(art),artInViewport:inViewport,hashPath:location.hash.split('?')[0],timeOrigin:performance.timeOrigin,errors:root?[...root.querySelectorAll('.mqh-load-error')].map(n=>({row:n.getAttribute('data-row'),text:n.textContent?.trim().slice(0,300)})):[],scrollY:window.scrollY};
}
function classify(state,id){
 if(state.rootCount>1)return 'duplicate-home-roots';if(!state.root)return 'home-root-missing';if(state.rowCount>1)return 'duplicate-continue-rows';if(!state.rowCount)return 'continue-absent-or-suppressed';
 const classes=String(state.rowClass||'').split(/\s+/);if(classes.includes('mqh-load-error'))return 'continue-load-error';if(classes.includes('mqh-skel'))return 'continue-skeleton';if(!state.rowVisible)return 'continue-hidden';
 if(!state.cardIds?.length)return 'continue-empty';if(!normalize(id)||!state.cardIds.some(value=>normalize(value)===normalize(id)))return 'expected-item-absent';if(!state.artVisible)return 'expected-art-hidden';if(!state.artInViewport)return 'expected-art-outside-viewport';return 'ready';
}
async function waitContinue({snapshot,id,delay,now=Date.now,timeout=30000}){
 const started=now(),states=[];let last='',origin=null,rootId=null;
 const fail=reason=>{const error=Error(reason);error.continueStates=states;throw error;};
 while(now()-started<timeout){
  const state=await snapshot();state.status=classify(state,id);const key=JSON.stringify(state);if(key!==last){states.push({ms:now()-started,...state});if(states.length>100)states.shift();last=key;}
  if(!state.actorMatches||!state.serverMatches)fail('Continue row actor/server changed');
  if(!/^#\/home(?:\.html)?\/?$/i.test(state.hashPath||''))fail('Continue row route changed');
  if(origin!==null&&state.timeOrigin!==origin)fail('Continue row document changed');if(origin===null)origin=state.timeOrigin;
  if(state.rootCount>1)fail('duplicate-home-roots');if(rootId!==null&&state.rootId!==rootId)fail('Continue Home root remounted or disappeared');if(rootId===null&&state.rootId!==null)rootId=state.rootId;
  if(state.status==='ready')return {states};if(state.status==='continue-load-error'||state.status==='duplicate-continue-rows')fail(state.status);
  await delay(200);
 }
 fail('Continue row timed out');
}
module.exports={resumeRank,qualifiesRawResumeWindow,captureContinueDom,classify,waitContinue};

'use strict';
// Serializable browser callbacks. These record observable DOM state, not private Pop state.
function describeElement(node) {
 if (!(node instanceof Element)) return null;
 const rect=node.getBoundingClientRect(),card=node.closest('.card[data-id]'),page=node.closest('.libraryPage');
 return {tag:node.tagName,id:node.id||null,className:String(node.className||'').slice(0,300),action:node.getAttribute('data-action'),card:card?{id:card.getAttribute('data-id'),type:card.getAttribute('data-type'),className:String(card.className).slice(0,300)}:null,page:page?{id:page.id,className:String(page.className).slice(0,300)}:null,rect:{x:rect.x,y:rect.y,width:rect.width,height:rect.height}};
}

function nativeArtworkLink(hit, artwork) {
 if (!hit || !artwork) return null;
 const card=artwork.closest('.card[data-id]'),link=hit.closest('a[href]');
 if (!card || !link || link.closest('.card[data-id]')!==card) return null;
 const action=link.getAttribute('data-action');
 if (action && action!=='link' || link.hasAttribute('download') || link.target && link.target.toLowerCase()!=='_self' ||
     link.closest('.cardText, .cardFooter, .mqh-meta-line') || hit.closest('button,input,select,textarea,[contenteditable]')) return null;
 const scalable=artwork.closest('.cardScalable');
 if (link!==artwork && !artwork.contains(link) && (!scalable || link.parentElement!==scalable ||
     scalable.querySelector(':scope > .cardContent > .cardImageContainer')!==artwork)) return null;
 const href=new URL(link.href,location.href),parts=href.hash.split('?'),params=new URLSearchParams(parts.slice(1).join('?'));
 const id=card.getAttribute('data-id'),normalize=value=>String(value||'').replace(/-/g,'').toLowerCase();
 if (href.origin!==location.origin || href.username || href.password || parts[0].toLowerCase()!=='#/details' || !id ||
     params.getAll('id').length!==1 || normalize(params.get('id'))!==normalize(id)) return null;
 return {id,linkHash:href.hash,sibling:link!==artwork,action};
}
function captureNativeTap({point,describeSource,linkSource}) {
 const describe=(0,eval)('('+describeSource+')'),target=document.querySelector('.mqh-library-page:not(.hide) .card[data-type="Movie"] .cardImageContainer'),hit=document.elementFromPoint(point.x,point.y),page=target?.closest('.libraryPage');
 const link=linkSource?(0,eval)('('+linkSource+')')(hit,target):null;
 return {point,hash:location.hash,hashPath:location.hash.split('?')[0],timeOrigin:performance.timeOrigin,actor:window.ApiClient?.getCurrentUserId?.()||null,server:window.ApiClient?.serverId?.()||null,link,viewport:{width:innerWidth,height:innerHeight},documentHidden:document.hidden,htmlClasses:document.documentElement.className,target:describe(target),hit:describe(hit),hitWithinTarget:!!(target&&hit&&target.contains(hit)),pageConnected:!!page?.isConnected,pageHidden:!!page?.classList.contains('hide'),libraryPageMarked:!!page?.classList.contains('mqh-library-page'),previewCount:document.querySelectorAll('.mqh-pop--touch').length};
}
// Capture the trusted click even when the synchronous preview consumes it.
// Browser Details and retained link identity establish the actual navigation.
function installNativeClickCapture() {
 document.addEventListener('click',e=>{
  if(window.__vfTouchPhase!=='native-library')return;
  const target=e.target instanceof Element?e.target:null,card=target?.closest('.card[data-id]'),link=target?.closest('a[href]'),hashPath=location.hash.split('?')[0],timestamp=performance.now();
  let linkHash=null;
  if(link)try{const url=new URL(link.href,location.href);if(url.origin===location.origin&&!url.username&&!url.password)linkHash=url.hash;}catch{}
  queueMicrotask(()=>window.__vfRecordTouch({type:'click',trusted:e.isTrusted,detail:e.detail,defaultPrevented:e.defaultPrevented,phase:'native-library',hashPath,timestamp,documentTimeOrigin:performance.timeOrigin,target:target?{tag:target.tagName,id:target.id||null,className:String(target.className||'').slice(0,300),action:target.getAttribute('data-action'),cardId:card?.getAttribute('data-id')||null,linkHash}:null}).catch(()=>{}));
 },true);
 document.addEventListener('keydown',e=>{
  if(window.__vfTouchPhase!=='native-library-escape'||e.key!=='Escape')return;
  window.__vfRecordTouch({type:'keydown',key:e.key,trusted:e.isTrusted,defaultPrevented:e.defaultPrevented,phase:'native-library-escape',
   documentTimeOrigin:performance.timeOrigin,hashPath:location.hash.split('?')[0]}).catch(()=>{});
 });
}
function observeNativePreview() {
 let insertions=0;
 const selector='.mqh-pop--touch';
 const observer=new MutationObserver(records=>{
  for(const record of records)for(const node of record.addedNodes){
   if(node.nodeType===1&&(node.matches(selector)||node.querySelector(selector)))insertions++;
  }
 });
 observer.observe(document,{childList:true,subtree:true});
 window.__vfNativePreview={count:()=>insertions,disconnect:()=>observer.disconnect()};
}
function nativeTapOutcome(detailsOnly=false) {
 const previews=[...document.querySelectorAll('.mqh-pop--touch:not(.is-leaving)')].filter(node=>{
  const rect=node.getBoundingClientRect();return rect.width>0&&rect.height>0&&getComputedStyle(node).visibility!=='hidden';
 });
 const hash=location.hash,detailRoute=hash.split('?')[0].toLowerCase()==='#/details';
 const nativeDetails=detailRoute&&!!document.querySelector('#itemDetailPage:not(.hide)');
 if (!nativeDetails&&(detailsOnly||!previews.length)) return null;
 return {hash,timeOrigin:performance.timeOrigin,actor:window.ApiClient?.getCurrentUserId?.()||null,server:window.ApiClient?.serverId?.()||null,
  previews:previews.map(node=>node.getAttribute('data-id')),nativeDetails,previewInsertions:window.__vfNativePreview?.count()??null};
}
function sameDetailsLink(actual,expected) {
 const parse=hash=>{const [route,...query]=hash.split('?'),params=new URLSearchParams(query.join('?'));params.sort();return [route,params.toString()];};
 const a=parse(actual),b=parse(expected);
 return a[0]==='#/details'&&a[0]===b[0]&&a[1]===b[1];
}
function nativeGestureMatches(events,source) {
 const selected=events.filter(e=>e.phase==='native-library');
 if(selected.some(e=>e.documentTimeOrigin!==source.timeOrigin))return false;
 const clicks=selected.filter(e=>e.type==='click');
 return ['touchstart','touchend'].every(type=>{
  const touches=selected.filter(e=>e.type===type);return touches.length===1&&touches[0].trusted&&touches[0].cardId===source.link.id;
 })&&clicks.length===1&&clicks[0].trusted&&clicks[0].detail===1&&clicks[0].target?.cardId===source.link.id&&
  clicks[0].target.linkHash===source.link.linkHash&&clicks[0].hashPath===source.hashPath;
}
function beginNativeScroll() {
 const selector='.mqh-pop--touch',popup=document.querySelector(selector),root=popup?.closest('.mqh-root');
 const rect=popup?.getBoundingClientRect(),distance=96,viewport={width:innerWidth,height:innerHeight};
 const details={point:null,distance,popup:rect?.toJSON(),viewport,attempts:[]};
 if(!root||!rect)return details;
 const doc=document.scrollingElement;
 const candidates=[];
 for(let node=root;node&&node!==document.body&&node!==doc;node=node.parentElement){
  const style=getComputedStyle(node);
  if(/^(auto|scroll|overlay)$/.test(style.overflowY))candidates.push(node);
 }
 if(doc)candidates.push(doc);
 const descriptor=node=>({kind:node===doc?'document':'ancestor',tag:node.tagName,id:node.id||null,classes:String(node.className||'').slice(0,160),
  overflowY:getComputedStyle(node).overflowY,top:node.scrollTop,range:Math.max(0,node.scrollHeight-node.clientHeight)});
 details.candidates=candidates.map(descriptor);
 const avoid='.mqh-pop,.mqh-pop--touch,button,a,input,select,textarea,[role=button],[contenteditable],header,.skinHeader';
 function startTarget(x,y,owner){
  // Touch moves keep the initial target even if the finger crosses the preview.
  const hit=document.elementFromPoint(x,y);
  if(!hit)return {reason:'no-hit'};
  const descriptor={tag:hit.tagName,classes:String(hit.className||'').slice(0,160)};
  if(hit.closest(avoid))return {...descriptor,reason:'preview-or-control'};
  if(!owner.contains(hit))return {...descriptor,reason:'different-owner'};
  for(let node=hit;node;node=node.parentElement){
   const style=getComputedStyle(node),actions=(style.touchAction||'').split(/\s+/).filter(Boolean);
   if(actions.includes('none')||(actions.length&&actions.every(action=>['pan-x','pan-left','pan-right','pinch-zoom'].includes(action))))return {...descriptor,reason:'touch-action'};
   if(node===owner)return descriptor;
   const delegatesToDocument=node===document.body&&owner===doc&&getComputedStyle(doc).overflowY==='visible';
   if(!delegatesToDocument&&/^(auto|scroll|overlay)$/.test(style.overflowY)&&node.scrollHeight>node.clientHeight+1){
    return {...descriptor,reason:'nested-scroller',nested:{tag:node.tagName,id:node.id||null,classes:String(node.className||'').slice(0,160),top:node.scrollTop,range:node.scrollHeight-node.clientHeight}};
   }
  }
  return {...descriptor,reason:'different-owner'};
 }
 const xs=[innerWidth/2,(rect.right+innerWidth)/2,rect.left/2,innerWidth/4,innerWidth*.75,4,innerWidth-4];
 const ys=[innerHeight-40,innerHeight*.82,innerHeight*.67,innerHeight*.5,innerHeight*.34,innerHeight-30];
 let selected;
 for(const node of candidates){
  if(node.scrollHeight-node.clientHeight-node.scrollTop<=1)continue;
  for(const y of ys)for(const x of xs){
   if(selected||x<4||x>innerWidth-4||y-distance<8)continue;
   const target=startTarget(Math.round(x),Math.round(y),node);
   details.attempts.push({x:Math.round(x),y:Math.round(y),candidate:candidates.indexOf(node),...target});
   if(!target.reason){details.point={x:Math.round(x),y:Math.round(y)};details.startTarget=target;selected=node;}
  }
  if(selected)break;
 }
 if(!selected)return details;
 details.scroller=descriptor(selected);
 const before={top:selected.scrollTop,windowY:scrollY,href:location.href,timeOrigin:performance.timeOrigin,actor:window.ApiClient?.getCurrentUserId?.()||null,
  server:window.ApiClient?.serverId?.()||null};
 const events=[];
 const listener=event=>{
  const owned=event.target===selected||(selected===doc&&event.target===document);
  if(events.length>=24){if(!owned)return;events.shift();}
  events.push({owned,trusted:event.isTrusted,top:owned?selected.scrollTop:null,target:event.target===document?'document':event.target?.id||event.target?.tagName||null});
 };
 window.addEventListener('scroll',listener,{capture:true,passive:true});
 window.__vfNativeScroll={
  read:()=>({before,after:{top:selected.scrollTop,windowY:scrollY,href:location.href,timeOrigin:performance.timeOrigin,
   actor:window.ApiClient?.getCurrentUserId?.()||null,server:window.ApiClient?.serverId?.()||null},events:events.slice(),
   connected:selected.isConnected,previewPresent:!!document.querySelector(selector)}),
  close:()=>window.removeEventListener('scroll',listener,true)
 };
 return details;
}
function readNativeScroll(requireMovement=false) {
 const proof=window.__vfNativeScroll?.read();
 if(!proof||requireMovement&&(!proof.connected||proof.after.top<=proof.before.top+0.5||
   !proof.events.some(event=>event.owned&&event.trusted&&event.top>proof.before.top+0.5)))return null;
 return proof;
}
module.exports={describeElement,nativeArtworkLink,captureNativeTap,installNativeClickCapture,observeNativePreview,nativeTapOutcome,sameDetailsLink,nativeGestureMatches,beginNativeScroll,readNativeScroll};

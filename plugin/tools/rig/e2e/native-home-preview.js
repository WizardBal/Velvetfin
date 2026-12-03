'use strict';
// Native Home-preview phase for a real fine-pointer/non-TV J-16 session.
// The behavior ID is emitted only after every applicable assertion passes.
const {createTrace,pointerMoveLayouts}=require('./performance-timeline-trace');
const assert=(value,message)=>{if(!value)throw Error(message);};
const homeSelector='#indexPage:not(.hide) #homeTab:not(.hide) > .mqh-root';
const selector=homeSelector+' > .mqh-pop';

async function capabilities(page) {
 return page.raw.evaluate(()=>({fineHover:matchMedia('(hover: hover) and (pointer: fine)').matches,
  tv:document.documentElement.classList.contains('layout-tv'),maxTouchPoints:navigator.maxTouchPoints}));
}

async function snapshot(page,label) {
 return page.raw.evaluate(({selector,label})=>{
  const p=document.querySelector(selector),root=p?.closest('.mqh-root');
  if(!p||!root)return {label,missing:true,viewport:{width:innerWidth,height:innerHeight},scroll:{x:scrollX,y:scrollY}};
  const rect=n=>n.getBoundingClientRect().toJSON(),box=rect(p),style=getComputedStyle(p),clips=[];
  for(let n=p.parentElement;n&&n!==document.documentElement;n=n.parentElement){
   const cs=getComputedStyle(n),b=n.getBoundingClientRect();
   if(/^(hidden|clip|scroll|auto)$/.test(cs.overflowX))clips.push({left:b.left+n.clientLeft,right:b.left+n.clientLeft+n.clientWidth});
  }
  const controls=Array.from(p.querySelectorAll('.mqh-pop-actions button,.mqh-pop-actions a')).map(node=>{
   const b=node.getBoundingClientRect(),x=b.left+b.width/2,y=b.top+b.height/2;
   const target=x>=0&&x<innerWidth&&y>=0&&y<innerHeight?document.elementFromPoint(x,y):null;
   return {box:b.toJSON(),disabled:!!node.disabled,visible:getComputedStyle(node).visibility==='visible',hit:!!target&&(target===node||node.contains(target))};
  });
  return {label,missing:false,owner:'home',classes:p.className,itemId:p.dataset.id||null,box,root:rect(root),clips,
   viewport:{width:innerWidth,height:innerHeight},scroll:{x:scrollX,y:scrollY},offsetHeight:p.offsetHeight,
   scrollHeight:p.scrollHeight,clientHeight:p.clientHeight,position:style.position,opacity:Number(style.opacity),transform:style.transform,
   animations:p.getAnimations().map(a=>({name:a.animationName||null,state:a.playState,currentTime:a.currentTime})),
   metadata:{overviewVisible:!!p.querySelector('.mqh-pop-overview:not([hidden])'),genreCount:p.querySelectorAll('.mqh-pop-genres span').length},controls};
 },{selector,label});
}

function assertBounds(sample){
 assert(!sample.missing,'owned Home preview disappeared');const b=sample.box,v=sample.viewport;
 assert(b.width>0&&b.height>0,'Home preview has no visible geometry');
 assert(b.left>=-0.5&&b.top>=-0.5&&b.right<=v.width+0.5&&b.bottom<=v.height+0.5,'Home preview outside viewport: '+JSON.stringify({box:b,viewport:v}));
 for(const clip of sample.clips)assert(b.left>=clip.left-0.5&&b.right<=clip.right+0.5,'Home preview clipped horizontally: '+JSON.stringify({box:b,clip}));
}

// Track the real scroll targets before Playwright scrolls the native card into view.
async function settleCardScroll(page,card){
 try {
  await card.evaluate(node=>{
   const parents=[];for(let n=node.parentElement;n;n=n.parentElement)if(n.scrollHeight>n.clientHeight||n.scrollWidth>n.clientWidth)parents.push(n);
   const trace={parents,before:parents.map(n=>({x:n.scrollLeft,y:n.scrollTop})),seen:[],documentY:scrollY};
   trace.listener=e=>{trace.seen.push({target:e.target,trusted:e.isTrusted,x:e.target?.scrollLeft,y:e.target?.scrollTop,windowY:scrollY});};
   window.__vfPreviewScroll=trace;window.addEventListener('scroll',trace.listener,{capture:true,passive:true});
  });
  await card.scrollIntoViewIfNeeded();
  const changed=await page.raw.evaluate(()=>{
   const t=window.__vfPreviewScroll;return {documentYBefore:t.documentY,documentYAfter:scrollY,
    changed:t.parents.map((n,i)=>({index:i,changed:n.scrollLeft!==t.before[i].x||n.scrollTop!==t.before[i].y})).filter(x=>x.changed).map(x=>x.index)};
  });
  if(changed.changed.length||changed.documentYBefore!==changed.documentYAfter)await page.raw.waitForFunction(changed=>{
   const t=window.__vfPreviewScroll;
   return changed.changed.every(i=>t.seen.some(e=>(e.target===t.parents[i]||(e.target===document&&t.parents[i]===document.scrollingElement))&&e.trusted)) &&
    (changed.documentYBefore===changed.documentYAfter||t.seen.some(e=>(e.target===document||e.target===document.scrollingElement)&&e.trusted));
  },changed,{timeout:10000});
  await page.raw.evaluate(()=>new Promise((resolve,reject)=>{
   let first,second;const timer=setTimeout(()=>{cancelAnimationFrame(first);cancelAnimationFrame(second);reject(Error('Timed out waiting for scroll-settlement frames'));},10000);
   first=requestAnimationFrame(()=>{second=requestAnimationFrame(()=>{clearTimeout(timer);resolve();});});
  }));
  return await page.raw.evaluate(()=>{const t=window.__vfPreviewScroll;
   return {events:t.seen.map(e=>({trusted:e.trusted,document:e.target===document||e.target===document.scrollingElement,windowY:e.windowY})),before:t.documentY,after:scrollY};});
 } finally {
  // A failed scroll, timeout or evaluation must never leave test listeners behind.
  await page.raw.evaluate(()=>{const t=window.__vfPreviewScroll;if(t){window.removeEventListener('scroll',t.listener,true);delete window.__vfPreviewScroll;}}).catch(()=>{});
 }
}

// Scroll a real external ancestor (or the document) and await its native event.
async function scrollOutside(page){
 return page.raw.evaluate(({selector})=>new Promise((resolve,reject)=>{
  const p=document.querySelector(selector);if(!p){reject(Error('Home preview disappeared before outer scroll'));return;}
  const candidates=[];for(let n=p.parentElement;n&&n!==document.documentElement;n=n.parentElement)candidates.push(n);
  const doc=document.scrollingElement;if(doc&&!candidates.includes(doc))candidates.push(doc);
  let selected=null;
  // Prefer vertical scrolling, then horizontal tracks. The selected node is an
  // ancestor of the popup, never the popup or one of its descendants.
  for(const axis of ['y','x']){
   for(const node of candidates){
    const isDoc=node===doc,style=getComputedStyle(node),overflow=axis==='y'?style.overflowY:style.overflowX;
    if(!isDoc&&node===document.body)continue; // Body overflow may propagate to the viewport.
    if(!isDoc&&!/^(auto|scroll|overlay)$/.test(overflow))continue;
    const max=axis==='y'?node.scrollHeight-node.clientHeight:node.scrollWidth-node.clientWidth;
    if(max<=1)continue;
    const before=axis==='y'?node.scrollTop:node.scrollLeft,rtl=axis==='x'&&style.direction==='rtl';
    const target=rtl?(before>-max+0.5?Math.max(-max,before-150):Math.min(0,before+150)):
     (before<max-0.5?Math.min(max,before+150):Math.max(0,before-150));
    if(Math.abs(target-before)>0.5){selected={node,isDoc,axis,before,target,max,tag:node.tagName,classes:node.className};break;}
   }
   if(selected)break;
  }
  if(!selected){reject(Error('No scrollable external ancestor or document for popup close check'));return;}
  let timer;
  const cleanup=()=>{clearTimeout(timer);window.removeEventListener('scroll',listener,true);};
  const listener=e=>{
   if(!(e.target===selected.node||(selected.isDoc&&e.target===document)))return;
   const after=selected.axis==='y'?selected.node.scrollTop:selected.node.scrollLeft;
   if(Math.abs(after-selected.before)<0.5)return;
   cleanup();resolve({kind:selected.isDoc?'document':'ancestor',axis:selected.axis,tag:selected.tag,classes:selected.classes,
    before:selected.before,target:selected.target,max:selected.max,after,trusted:e.isTrusted,popupPresent:!!document.querySelector(selector)});
  };
  window.addEventListener('scroll',listener,true);
  timer=setTimeout(()=>{cleanup();reject(Error('Timed out waiting for native external scroll event'));},10000);
  try {
   const opts=selected.axis==='y'?{top:selected.target,behavior:'instant'}:{left:selected.target,behavior:'instant'};
   if(selected.isDoc)window.scrollTo(opts);else selected.node.scrollTo(opts);
  }catch(error){cleanup();reject(error);}
 }),{selector});
}

async function traceClosedPointer(page){
 const observer=await page.raw.locator(homeSelector).evaluateHandle(root=>{
  const interactive='.mqh-card,.mqh-pop,button,a,input,select,textarea,[role="button"]';
  const onHomeSpace=target=>target instanceof Element&&root.contains(target)&&!target.closest(interactive);
  const bounds=root.getBoundingClientRect();
  const pointCount=6,spacing=6;
  let points=[];
  // Keep the movement inside visible Home space where it cannot open a card.
  for(let y=Math.max(8,Math.ceil(bounds.top));!points.length&&y<Math.min(innerHeight,bounds.bottom);y+=12){
   for(let x=Math.max(8,Math.ceil(bounds.left));x+(pointCount-1)*spacing<Math.min(innerWidth,bounds.right);x+=24){
    const row=Array.from({length:pointCount},(_,i)=>({x:x+i*spacing,y}));
    if(row.every(point=>onHomeSpace(document.elementFromPoint(point.x,point.y)))){points=row;break;}
   }
  }
  if(!points.length||root.querySelector('.mqh-pop'))throw Error('No clear Home pointer path with the preview closed');
  const moves=[];
  const listener=event=>moves.push({x:event.clientX,y:event.clientY,trusted:event.isTrusted,
   mouse:event.pointerType==='mouse',closedHome:onHomeSpace(event.target)&&!root.querySelector('.mqh-pop')});
  root.addEventListener('pointermove',listener,{capture:true,passive:true});
  return {points,moves,stop:()=>root.removeEventListener('pointermove',listener,true)};
 });
 try{
  const points=await observer.evaluate(state=>state.points);
  const last=points.at(-1);
  await page.raw.mouse.move(last.x,last.y);
  await observer.evaluate(state=>{state.moves.length=0;});
  const session=await page.context.newCDPSession(page.raw);
  const trace=createTrace(session,{categories:['devtools.timeline']});
  try{
   await trace.start();
   for(const point of points)await page.raw.mouse.move(point.x,point.y);
   const {data}=await trace.finish();
   const moves=await observer.evaluate(state=>state.moves);
   const trustedHomeMoves=moves.filter((move,i)=>move.trusted&&move.mouse&&move.closedHome&&
    move.x===points[i]?.x&&move.y===points[i]?.y).length;
   return {expected:points.length,observed:moves.length,trustedHomeMoves,...pointerMoveLayouts(data)};
  }finally{
   try{await trace.cleanup();}finally{await session.detach();}
  }
 }finally{
  try{await observer.evaluate(state=>state.stop());}finally{await observer.dispose();}
 }
}

async function run(page,base,e,{apiGet,credentials}){
 const caps=await capabilities(page);
 const proof=e.homePreview={schema:'native-home-preview/v1',capabilities:caps,applicable:!caps.tv&&caps.fineHover,status:'in-progress',samples:[]};
 if(!proof.applicable){proof.status='not-applicable';proof.reason=caps.tv?'tv-layout':'fine-hover-unavailable';return;}
 const card=page.raw.locator(homeSelector+' .mqh-card[data-id][data-type]:not(.mqh-card--library)').filter({visible:true}).first();
 await card.waitFor({state:'visible',timeout:30000});
 proof.initialScroll=await settleCardScroll(page,card);
 if(page.rigEnvironment?.engine==='chromium'){
  const counts=proof.closedPointer=await traceClosedPointer(page);
  assert(counts.observed===counts.expected&&counts.trustedHomeMoves===counts.expected&&counts.moves===counts.expected,
   'Trace missed a trusted closed-preview Home mouse movement: '+JSON.stringify(counts));
  assert(counts.movesWithLayout===0,'Closed-preview Home pointermove forced layout: '+JSON.stringify(counts));
 }
 const id=await card.getAttribute('data-id');assert(id,'Home preview card has no item ID');
 const creds=await credentials(page),actor=await page.raw.evaluate(()=>window.ApiClient?.getCurrentUserId?.()||null);
 assert(actor&&creds?.UserId&&actor.toLowerCase()===creds.UserId.toLowerCase(),'Home preview metadata oracle actor differs from the browser actor');
 const item=await apiGet(base,creds,`/Users/${encodeURIComponent(creds.UserId)}/Items/${encodeURIComponent(id)}`);
 assert(item&&String(item.Id).replace(/-/g,'').toLowerCase()===id.replace(/-/g,'').toLowerCase(),'server metadata does not match the hovered card');
 const expected={id,overview:item.Overview||'',genres:(item.Genres||[]).slice(0,3)};
 proof.metadataOracle={matchedActor:true,hasOverview:!!expected.overview,genreCount:expected.genres.length};
 const requestStart=page.requests.length;
 await card.hover();
 await page.raw.waitForFunction(({selector,id})=>{const p=document.querySelector(selector);if(!p||p.dataset.id?.replace(/-/g,'').toLowerCase()!==id.replace(/-/g,'').toLowerCase())return false;
  const b=p.getBoundingClientRect(),s=getComputedStyle(p);return b.width>0&&b.height>0&&s.display!=='none'&&s.visibility!=='hidden'&&Number(s.opacity)>0;
 },{selector,id},{timeout:15000});
 let opening=await snapshot(page,'opening');proof.samples.push(opening);assertBounds(opening);
 await page.raw.waitForFunction(selector=>{const p=document.querySelector(selector);return !!p&&p.getAnimations().filter(a=>a.animationName==='mqh-pop-in').every(a=>a.playState==='finished');},selector,{timeout:10000});
 let settled=await snapshot(page,'animation-settled');proof.samples.push(settled);assertBounds(settled);
 await page.raw.waitForFunction(({selector,expected})=>{
  const p=document.querySelector(selector),overview=p?.querySelector('.mqh-pop-overview'),genres=p?.querySelector('.mqh-pop-genres');
  if(!p||!overview||!genres)return false;
  const actualGenres=Array.from(genres.querySelectorAll('span')).map(n=>n.textContent);
  return overview.textContent===expected.overview&&overview.hidden===!expected.overview&&JSON.stringify(actualGenres)===JSON.stringify(expected.genres)&&genres.hidden===!expected.genres.length;
 },{selector,expected},{timeout:15000});
 const metadata=await snapshot(page,'server-metadata-matched');proof.samples.push(metadata);assertBounds(metadata);
 proof.metadataOracle.uiMatched=true;
 proof.metadataOracle.browserItemReads=page.requests.slice(requestStart).filter(r=>{
  const u=new URL(r.url),parts=u.pathname.toLowerCase().split('/').filter(Boolean),i=parts.lastIndexOf('items');
  return r.method==='GET'&&i>=0&&parts[i+1]?.replace(/-/g,'')===id.toLowerCase().replace(/-/g,'');
 }).map(r=>({at:r.at,status:r.status||null}));
 assert(metadata.controls.some(c=>!c.disabled&&c.visible&&c.hit),'no preview action is hit-testable');
 // The action is intentionally not activated; it must remain a usable native target.
 proof.actionHit=true;
 proof.outerScroll={status:'in-progress'};
 const scroll=await scrollOutside(page);
 proof.outerScroll={status:'observed',event:scroll};
 assert(scroll.trusted&&Math.abs(scroll.after-scroll.before)>0.5&&!scroll.popupPresent,'native external scroll did not close the Home preview');
 proof.status='pass';
 // proves: VF-0480
 e.behaviorIds=[...new Set([...e.behaviorIds,'VF-0480'])];
}
module.exports={run,capabilities};

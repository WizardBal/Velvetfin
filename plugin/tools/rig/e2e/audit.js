'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');const {ROOT}=require('./playwright');
const selectors=['.mqh-root','.mqx-panel','.mqx-hbtn','.mqh-pop','.mqh-browse','.mq-track-menu','.mq-detail-modal'];
async function audit(page){
 if(!await page.raw.evaluate(()=>!!window.axe))await page.raw.addScriptTag({path:path.join(ROOT,'tools/test-deps/node_modules/axe-core/axe.min.js')});
 return page.raw.evaluate(async selectors=>{
  const result=await axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa','wcag22aa']},resultTypes:['violations']});
  const owned=[],native=[],classificationErrors=[],scope=selectors.join(',');
  function resolve(target){
   if(!Array.isArray(target)||target.length!==1)throw Error('Unsupported or malformed axe target (frame paths are not supported)');
   const chain=typeof target[0]==='string'?[target[0]]:target[0];
   if(!Array.isArray(chain)||!chain.length||chain.some(part=>typeof part!=='string'||!part.trim()))throw Error('Malformed axe selector chain');
   let root=document,element;
   for(let index=0;index<chain.length;index++){
    const matches=root.querySelectorAll(chain[index]);
    if(matches.length!==1)throw Error('Axe selector resolved to '+matches.length+' nodes at stage '+index);
    element=matches[0];
    if(index<chain.length-1){if(!element.shadowRoot)throw Error('Axe target requires an unavailable open shadow root');root=element.shadowRoot;}
   }
   return element;
  }
  function isOwned(element){
   for(let current=element;current;){if(current.nodeType===Node.ELEMENT_NODE&&current.matches(scope))return true;current=current.parentNode||(current instanceof ShadowRoot?current.host:null);}
   return false;
  }
  for(const violation of result.violations)for(const node of violation.nodes){
   const entry={id:violation.id,impact:violation.impact,help:violation.help,target:node.target,html:node.html,summary:node.failureSummary};
   try{(isOwned(resolve(node.target))?owned:native).push(entry);}catch(error){classificationErrors.push({...entry,error:String(error.message||error)});}
  }
  return{passed:!owned.length&&!classificationErrors.length,ownedViolations:owned,nativeViolations:native,classificationErrors,url:location.href,engine:navigator.userAgent};
 },selectors);
}
async function geometry(page,{touch=false}={}){return page.raw.evaluate(({selectors,touch})=>{
 const faults=[],visible=x=>{const b=x.getBoundingClientRect(),s=getComputedStyle(x);return b.width>0&&b.height>0&&s.visibility!=='hidden'&&s.display!=='none';};
 const htmlStyle=getComputedStyle(document.documentElement),bodyStyle=document.body&&getComputedStyle(document.body);
 const propagated=document.compatMode==='CSS1Compat'&&!!bodyStyle&&bodyStyle.display!=='none'&&htmlStyle.overflowX==='visible'&&htmlStyle.overflowY==='visible'&&htmlStyle.contain==='none'&&bodyStyle.contain==='none';
 const effectiveOverflowX=propagated?bodyStyle.overflowX:htmlStyle.overflowX;
 const userClipped=propagated&&['hidden','clip'].includes(effectiveOverflowX);
 const viewportOverflow={documentWidth:document.documentElement.scrollWidth,viewportWidth:innerWidth,scrollX,compatMode:document.compatMode,html:{overflowX:htmlStyle.overflowX,overflowY:htmlStyle.overflowY,display:htmlStyle.display,contain:htmlStyle.contain},body:bodyStyle?{overflowX:bodyStyle.overflowX,overflowY:bodyStyle.overflowY,display:bodyStyle.display,contain:bodyStyle.contain}:null,propagated,effectiveOverflowX,userClipped};
 let overflowDiagnostic=null;
 if(document.documentElement.scrollWidth>innerWidth+2&&(!userClipped||viewportOverflow.scrollX!==0)){
  const describe=n=>{const s=getComputedStyle(n),b=n.getBoundingClientRect();return{tag:n.tagName,id:n.id,className:typeof n.className==='string'?n.className:'',box:b.toJSON(),scrollWidth:n.scrollWidth,clientWidth:n.clientWidth,overflowX:s.overflowX,position:s.position,transform:s.transform,owned:!!n.closest(selectors.join(','))};};
  const outside=Array.from(document.querySelectorAll('body *')).filter(n=>{if(!visible(n))return false;const b=n.getBoundingClientRect(),s=getComputedStyle(n);return b.right>innerWidth+2||b.left < -2||(s.overflowX==='visible'&&n.scrollWidth>n.clientWidth+2);}).map(n=>{const ancestors=[];for(let p=n.parentElement;p&&p!==document.documentElement;p=p.parentElement)ancestors.push(describe(p));return{...describe(n),ancestors};}).sort((a,b)=>Math.max(b.box.right-innerWidth,-b.box.left,b.scrollWidth-b.clientWidth)-Math.max(a.box.right-innerWidth,-a.box.left,a.scrollWidth-a.clientWidth));
  const scroller=document.scrollingElement,original=scroller.scrollLeft;scroller.scrollLeft=original+32;const positive=scroller.scrollLeft;scroller.scrollLeft=original-32;const negative=scroller.scrollLeft;scroller.scrollLeft=original;
  overflowDiagnostic={root:describe(document.documentElement),body:describe(document.body),scroller:describe(scroller),scrollProbe:{original,positive,negative,restored:scroller.scrollLeft},outsideCount:outside.length,outside:outside.slice(0,80)};
 }
 if((viewportOverflow.documentWidth>innerWidth+2&&!userClipped)||viewportOverflow.scrollX!==0)faults.push({kind:'page-horizontal-overflow',width:viewportOverflow.documentWidth,viewport:innerWidth,scrollX:viewportOverflow.scrollX,diagnostic:overflowDiagnostic});
 const ownedBounds=selectors.concat(['.mqx-panel button','.mqh-hero-controls button','.mqh-slide.is-active .mqh-actions button']).join(',');
 for(const node of document.querySelectorAll(ownedBounds))if(visible(node)){const b=node.getBoundingClientRect();if(b.left < -2||b.right>innerWidth+2)faults.push({kind:'owned-outside-viewport',tag:node.tagName,className:typeof node.className==='string'?node.className:'',box:b.toJSON()});}
 for(const row of document.querySelectorAll('.mqh-row .mqh-track')){const cards=Array.from(row.querySelectorAll('.mqh-card')).filter(visible).map(x=>x.getBoundingClientRect());for(let i=1;i<cards.length;i++){const a=cards[i-1],b=cards[i];if(Math.min(a.right,b.right)-Math.max(a.left,b.left)>1&&Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>1)faults.push({kind:'overlapping-cards',row:row.closest('[data-row]')?.dataset.row,index:i});}}
 for(const p of document.querySelectorAll('.mqh-pop,.mq-track-menu'))if(visible(p)){const b=p.getBoundingClientRect();if(b.left<-.5||b.right>innerWidth+.5||b.top<-.5||b.bottom>innerHeight+.5)faults.push({kind:'popup-outside-viewport',box:b.toJSON()});}
 if(touch){
  const interactive='button,a[href],[role="button"],input,select,textarea';
  const ownedControls=selectors.flatMap(root=>[root+':is('+interactive+')',root+' :is('+interactive+')']).join(',');
  for(const control of document.querySelectorAll(ownedControls)){
   if(!visible(control)||control.closest('[aria-hidden=true]'))continue;
   let b=control.getBoundingClientRect();
   // Native checkbox/radio labels genuinely activate their associated input.
   // Count a visible large label when the input itself is smaller.
   if(control.matches('input[type="checkbox"],input[type="radio"]')&&(b.width<43.5||b.height<43.5)){
    const label=Array.from(control.labels||[]).find(node=>{
      if(!visible(node)||node.closest('[aria-hidden=true]')||getComputedStyle(node).pointerEvents==='none')return false;
      const box=node.getBoundingClientRect();
      if(box.width<43.5||box.height<43.5||box.left<0||box.top<0||box.right>innerWidth||box.bottom>innerHeight)return false;
      // Sample the label's actual area so clipped or covered labels cannot excuse a small input.
      return [.02,.5,.98].every(fx=>[.02,.5,.98].every(fy=>{
       const hit=document.elementFromPoint(box.left+box.width*fx,box.top+box.height*fy);
       return !!hit&&(hit===node||node.contains(hit));
      }));
     });
    if(label)b=label.getBoundingClientRect();
   }
   if(b.width<43.5||b.height<43.5)faults.push({kind:'small-touch-target',name:control.getAttribute('aria-label')||control.textContent.trim(),width:b.width,height:b.height});
  }
 }
 const result={passed:!faults.length,faults,viewport:{width:innerWidth,height:innerHeight},viewportOverflow,overflowDiagnostic,direction:document.dir,ownedElements:document.querySelectorAll(selectors.join(',')).length};
 if(window.__vfPopupGeometry) result.popupDiagnostic={atAudit:window.__vfPopupGeometry.capture('geometry-audit'),events:window.__vfPopupGeometry.events.slice()};
 return result;
 },{selectors,touch});}
function screenshotEntry(file,journey,engine,layout,step){const bytes=fs.readFileSync(file),run=process.env.VELVETFIN_RIG_RUN,retained=run?path.join(ROOT,'.test-results/rig-receipts',path.basename(run),path.relative(run,file)):file;return{journey,engine,layout,step,path:retained,capturedPath:file,sha256:crypto.createHash('sha256').update(bytes).digest('hex'),approval:'pending',reason:'Initial candidate screenshot requires deliberate human approval.'};}
module.exports={audit,geometry,screenshotEntry};

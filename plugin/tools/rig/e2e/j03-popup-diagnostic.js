'use strict';
// Optional test-only J-03 diagnostic. No production hooks or acceptance changes.
// Add install to the document-start scripts, then collect snapshot() with the
// geometry result at recordStep; the audit's existing assertion remains intact.
function install() {
 const state = window.__vfPopupGeometry = {events:[]};
 const selector = '.mqh-pop,.mq-track-menu';
 function rect(node) { return node ? node.getBoundingClientRect().toJSON() : null; }
 function describe(p) {
  const style = getComputedStyle(p), owner = p.closest('.mqh-root,.mqh-library-page,.libraryPage');
  return {kind:p.matches('.mq-track-menu')?'track-menu':p.classList.contains('mqh-pop--library')?'library-preview':'home-preview-or-other',
   classes:p.className, owner:owner ? {id:owner.id,classes:owner.className,box:rect(owner)} : null,
   parent:p.parentElement ? {id:p.parentElement.id,classes:p.parentElement.className} : null,
   box:rect(p),offsetHeight:p.offsetHeight,position:style.position,transform:style.transform,
   animationName:style.animationName,animationPlayState:style.animationPlayState,opacity:style.opacity};
 }
 function capture(reason) {
  const record = {reason,at:performance.now(),viewport:{width:innerWidth,height:innerHeight},
   scroll:{x:scrollX,y:scrollY},popups:Array.from(document.querySelectorAll(selector),describe)};
  state.events.push(record); if (state.events.length>200) state.events.shift();
  return record;
 }
 state.capture = capture;
 new MutationObserver(records => {
  if (records.some(r => (r.target.nodeType===1?r.target:r.target.parentElement)?.closest?.(selector) ||
   Array.from(r.addedNodes).some(n=>n.nodeType===1&&(n.matches(selector)||n.querySelector(selector))) ||
   Array.from(r.removedNodes).some(n=>n.nodeType===1&&(n.matches(selector)||n.querySelector(selector))))) capture('popup-dom-change');
 }).observe(document,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['class','style','hidden']});
 for (const type of ['scroll','animationstart','animationend','animationcancel']) addEventListener(type, e=>{
  if (type==='scroll' || e.target?.closest?.(selector)) capture(type);
 },true);
}
function snapshot() { const s=window.__vfPopupGeometry; return s ? {atAudit:s.capture('geometry-audit'),events:s.events.slice()} : null; }
module.exports={install,snapshot};

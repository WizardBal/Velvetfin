/* Exact native lifecycle regression; external services are module boundaries.
 * Actual viewport/menu behavior is measured in the native browser diagnostic. */
'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {runtime}=require('../../tools/dom_runtime.cjs');
const {nativeSnapshot}=require('../../tools/native_snapshot.cjs');
function installNative(w){
 const file=path.join(__dirname,'../../tools/fixtures/jellyfin/multiSelect-12.2.chunk.js'),bytes=nativeSnapshot(fs.readFileSync(file));assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'),'63604d28cc8b7e4654edb28bcbde4e6aba107548bb77d737f244e8cadb89dea7');
 w.eval(bytes.toString('utf8'));const modules=w.webpackChunk.at(-1)[1],exports={};
 const dom={addEventListener:(node,...args)=>node.addEventListener(...args),removeEventListener:(node,...args)=>node.removeEventListener(...args)};
 const load=id=>id===34789?{A:{touch:false,safari:false}}:id===36300?{Ay:dom}:{};load.d=(target,values)=>{for(const [key,get]of Object.entries(values))Object.defineProperty(target,key,{get});};load.dn=()=>{};
 modules[35308]({},exports,load);const MultiSelect=exports.default;
 const text=fs.readFileSync(path.join(__dirname,'../../tools/fixtures/jellyfin/items-container.js'),'utf8').replace(/^import[^\n]*\r?\n/gm,'').replace(/\bimport\(/g,'loadNativeModule(');
 const build=w.eval('(function(deps){const {layoutManager,browser,itemShortcuts,ServerConnections,OutboundWebSocketMessageType,Events,playbackManager,loadNativeModule}=deps;let prototype;const document={registerElement:(name,options)=>{prototype=options.prototype;}};'+text+';return prototype;})');
 const prototype=build({layoutManager:{desktop:true,mobile:false,tv:false},browser:{touch:false},itemShortcuts:{on(){},off(){}},ServerConnections:{currentApiClient:()=>({subscribe:()=>()=>{}})},OutboundWebSocketMessageType:new Proxy({},{get:(_,key)=>key}),Events:{on(){},off(){}},playbackManager:{},loadNativeModule:async()=>({default:MultiSelect})});
 class NativeItems extends w.HTMLDivElement{
  constructor(){super();this.nativeListenerSets=new Map();this.nativeAttaches=0;}
  addEventListener(type,fn,options){if(!this.nativeListenerSets.has(type))this.nativeListenerSets.set(type,new Set());this.nativeListenerSets.get(type).add(fn);super.addEventListener(type,fn,options);}
  removeEventListener(type,fn,options){this.nativeListenerSets.get(type)?.delete(fn);super.removeEventListener(type,fn,options);}
  connectedCallback(){if(!this.nativeCreated){this.nativeCreated=true;this.createdCallback();}this.nativeAttaches++;this.attachedCallback();}
  disconnectedCallback(){this.detachedCallback();}
 }
 for(const key of Object.getOwnPropertyNames(prototype))Object.defineProperty(NativeItems.prototype,key,Object.getOwnPropertyDescriptor(prototype,key));w.customElements.define('emby-itemscontainer',NativeItems,{extends:'div'});
}
test('collection open/close retains inline Cast native queries, controllers and listener sets across three cycles',async t=>{
 const f=await runtime(t,{beforeRun:w=>installNative(w)}),page=f.document.querySelector('#itemDetailPage'),cast=page.querySelector('#castCollapsible'),container=cast.querySelector('[is="emby-itemscontainer"]');
 const card=f.document.createElement('div');card.className='card';card.dataset.id='person';const link=f.document.createElement('a');link.href='#/details?id=person';link.textContent='Native person';card.append(link);container.append(card);cast.classList.remove('hide');
 const detailLink=f.document.createElement('a');detailLink.href='#/details?id=meta';detailLink.textContent='Meta link';page.querySelector('.itemDetailsGroup').append(detailLink);
 f.Details.prepare(page,{id:f.movies[0].Id});f.Details.apply(f.movies[0]);await f.flush();const baseline={controller:container.multiSelect,click:container.multiSelect.onContainerClick,destroy:container.multiSelect.destroy,attaches:container.nativeAttaches,touchcancel:container.nativeListenerSets.get('touchcancel').size},observations=[];
 assert.equal(cast.parentNode.className,'mq-detail-inline-cast','Cast stays mounted inline after Details enhancement');
 const opener=page.querySelector('.mq-detail-collection-button[aria-controls$="-details"]');
 const section=page.querySelector('.mq-detail-extra-body');
 for(let cycle=1;cycle<=3;cycle++){
  f.Details.openCollection(page,section,opener);assert(f.Details.modal,'Details collection modal must open');await f.flush();observations.push({cycle,phase:'open',pageQuery:page.querySelector('#castContent')===container,controller:container.multiSelect===baseline.controller,click:container.multiSelect.onContainerClick===baseline.click,destroy:container.multiSelect.destroy===baseline.destroy,attaches:container.nativeAttaches,touchcancel:container.nativeListenerSets.get('touchcancel').size,overlayInert:f.Details.modal.overlay.inert,card:container.querySelector('.card')===card,link:card.querySelector('a')===link});
  f.Details.closeModal();await f.flush();observations.push({cycle,phase:'closed',pageQuery:page.querySelector('#castContent')===container,controller:container.multiSelect===baseline.controller,click:container.multiSelect.onContainerClick===baseline.click,destroy:container.multiSelect.destroy===baseline.destroy,attaches:container.nativeAttaches,touchcancel:container.nativeListenerSets.get('touchcancel').size,card:container.querySelector('.card')===card,link:card.querySelector('a')===link});
 }
 t.diagnostic(JSON.stringify({baseline:{attaches:baseline.attaches,touchcancel:baseline.touchcancel},observations}));assert(observations.every(row=>row.pageQuery&&row.controller&&row.click&&row.destroy&&row.card&&row.link&&row.attaches===baseline.attaches&&row.touchcancel===baseline.touchcancel&&row.overlayInert!==true),'Opening/closing a collection must not rerun native lifecycle, detach page-local cards, replace native controllers, or add native listeners');
});

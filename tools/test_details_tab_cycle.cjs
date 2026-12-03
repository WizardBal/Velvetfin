'use strict';
// proves: VF-0383
const {test}=require('node:test'),assert=require('node:assert/strict');
const {runtime}=require('./dom_runtime.cjs');
async function opened(t){
 const f=await runtime(t),page=f.document.querySelector('#itemDetailPage'),cast=page.querySelector('#castCollapsible'),container=cast.querySelector('[is="emby-itemscontainer"]'),castCard=f.document.createElement('div');castCard.className='card';castCard.dataset.id='native-person';
 const card=f.document.createElement('div');card.className='card';card.dataset.id='modal-item';
 const image=f.document.createElement('a');image.className='cardImageContainer itemAction';image.href='#/details?id=native-person';image.textContent='Native image';const play=f.document.createElement('button');play.textContent='Native action';const title=f.document.createElement('a');title.href=image.getAttribute('href');title.textContent='Native title';const disabled=f.document.createElement('button');disabled.disabled=true;disabled.textContent='Disabled native action';card.append(image,play,title,disabled);page.querySelector('.itemDetailsGroup').append(card);container.append(castCard);cast.classList.remove('hide');
 const controller={onContainerClick(){},destroy(){}};container.multiSelect=controller;f.Details.prepare(page,{id:f.movies[0].Id});f.Details.apply(f.movies[0]);await f.flush();const section=page.querySelector('.mq-detail-extra-body'),opener=page.querySelector('.mq-detail-collection-button[aria-controls$="-details"]');f.Details.openCollection(page,section,opener);assert(f.Details.modal);return{...f,page,container,castContainer:container,modalCard:card,controller,image,play,title,opener,close:f.Details.modal.panel.querySelector('.mq-detail-modal-close')};
}
function key(f,value,shiftKey=false){const event=new f.w.KeyboardEvent('keydown',{key:value,shiftKey,bubbles:true,cancelable:true});f.document.activeElement.dispatchEvent(event);return event;}
test('VF-0383 every modal Tab advances through native image links and actions without browser default traversal',async t=>{
 const f=await opened(t),nodes=[f.close,f.image,f.play,f.title];assert.equal(f.document.activeElement,f.close);
 for(let round=0;round<2;round++)for(const target of [f.image,f.play,f.title,f.close]){const event=key(f,'Tab');assert(event.defaultPrevented,'The owned modal manages intermediate Tab as well as its boundaries');assert.equal(f.document.activeElement,target);}
 for(const target of [f.title,f.play,f.image,f.close]){assert(key(f,'Tab',true).defaultPrevented);assert.equal(f.document.activeElement,target);}
 assert.equal(f.castContainer.multiSelect,f.controller);assert.equal(f.modalCard.querySelector('.cardImageContainer'),f.image);assert.equal(f.image.getAttribute('href'),'#/details?id=native-person');assert.equal(f.title.getAttribute('href'),f.image.getAttribute('href'));assert(nodes.every(node=>node.isConnected));
});
test('VF-0383 a nonempty modal recovers forward and reverse Tab from the outside document focus slot',async t=>{
 const f=await opened(t);f.close.blur();assert(!f.Details.modal.panel.contains(f.document.activeElement));assert(key(f,'Tab',true).defaultPrevented);assert.equal(f.document.activeElement,f.title);f.title.blur();assert(key(f,'Tab').defaultPrevented);assert.equal(f.document.activeElement,f.close);
});
test('VF-0383 focusing our outside overlay returns to the modal without consuming unrelated keys',async t=>{
 const f=await opened(t),overlay=f.Details.modal.overlay;overlay.tabIndex=-1;overlay.focus();assert.equal(f.document.activeElement,f.close);assert(!key(f,'ArrowRight').defaultPrevented);assert(f.Details.modal);assert(key(f,'Tab').defaultPrevented);assert.equal(f.document.activeElement,f.image);
});
test('VF-0383 native item dialogs own Tab and Escape; our Escape then restores opener and inert state',async t=>{
 const f=await opened(t),modal=f.Details.modal,host=f.document.createElement('div'),dialog=f.document.createElement('div'),nativeButton=f.document.createElement('button');host.className='dialogContainer';dialog.className='dialog';nativeButton.textContent='Native menu action';dialog.append(nativeButton);host.append(dialog);f.document.body.append(host);nativeButton.focus();assert.equal(f.document.activeElement,nativeButton);
 assert(!key(f,'Tab').defaultPrevented);assert.equal(f.document.activeElement,nativeButton);assert(!key(f,'Escape').defaultPrevented);assert.equal(f.Details.modal,modal);host.remove();assert(key(f,'Escape').defaultPrevented);assert.equal(f.Details.modal,null);assert.equal(f.document.activeElement,f.opener);assert(modal.inert.every(entry=>entry.node.inert===entry.value));assert.equal(f.container.multiSelect,f.controller);assert.equal(f.image.getAttribute('href'),'#/details?id=native-person');
});

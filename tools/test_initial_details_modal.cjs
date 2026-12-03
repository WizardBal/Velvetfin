/* Causal native run205: first Details grid is closed by initial actor adoption. */
'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {runtime}=require('./dom_runtime.cjs');
async function opened(t){
 const f=await runtime(t,{initialUser:null});assert.equal(f.Home.root,null);f.setUser('viewer');
 assert.equal(f.Prefs.displayThemeOn(),false,'initial sign-in cannot reuse the signed-out theme owner');
 await f.Prefs.load(true);assert(f.Prefs.hasCurrentValues());assert(f.Prefs.sessionLifetime.isActive(f.Prefs.themeScope));
 const page=f.document.querySelector('#itemDetailPage'),cast=page.querySelector('#castCollapsible'),container=cast.querySelector('[is="emby-itemscontainer"]'),card=f.document.createElement('div');card.className='card';card.dataset.id='real-person-fixture';container.append(card);cast.classList.remove('hide');
 f.Details.prepare(page,{id:f.movies[0].Id});f.Details.apply(f.movies[0]);await f.flush();const section=page.querySelector('.mq-detail-extra-body'),opener=page.querySelector('.mq-detail-collection-button[aria-controls$="-details"]');f.Details.openCollection(page,section,opener);assert(f.Details.modal);assert(f.Data.sessionLifetime.isActive(page._mqDetailActor));return f;
}
test('VF-0383 initial current-person Details grid survives the first actor-monitor observation',async t=>{
 const f=await opened(t),modal=f.Details.modal;for(const tick of f.intervals)tick();await f.flush();
 assert.equal(f.Details.modal,modal,'Initial adoption must retain the already-open current-person native grid');assert(!modal.panel.hidden);assert.equal(modal.opener.getAttribute('aria-expanded'),'true');
});
test('VF-0383 a real actor change still closes the old Details grid and restores inert state',async t=>{
 const f=await opened(t),modal=f.Details.modal;f.setUser('different-person');for(const tick of f.intervals)tick();await f.flush();assert.equal(f.Details.modal,null);assert(modal.panel.hidden);assert(!f.document.documentElement.classList.contains('mq-detail-modal-open'));assert(modal.inert.every(entry=>entry.node.inert===entry.value));
});
test('VF-0383 a current grid cannot retain an old-person Home during initial adoption',async t=>{
 const f=await opened(t),modal=f.Details.modal,old=f.document.createElement('div');old.className='mqh-root';old._mqUser='old-person';old._mqActor={uid:'old-person',client:f.client,server:'server'};f.document.body.append(old);f.Home.root=old;for(const tick of f.intervals)tick();await f.flush();assert(!old.isConnected);assert.equal(f.Details.modal,null);assert(modal.panel.hidden);
});

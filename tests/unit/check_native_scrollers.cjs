const {test}=require('node:test'),assert=require('node:assert/strict');const {runtime}=require('../../tools/dom_runtime.cjs');
for(const deferred of [false,true])test('moving native scrollers preserves one valid button pair through theme restoration; imports deferred='+deferred,async t=>{
 const f=await runtime(t);const native=require('../../tools/native_scrollers.cjs').install(f,{deferred});t.after(native.stop);await f.flush();
 const page=f.document.querySelector('#itemDetailPage');f.Details.prepare(page,{id:f.episode.Id});f.Details.apply(f.episode);f.Prefs.values.theme='off';f.Prefs.apply();f.Prefs.values.theme='on';f.Prefs.apply();native.release();await f.flush();
 assert.deepEqual(native.errors,[],'Native attached/detached callbacks must not throw when sections move');
 for(const scroller of page.querySelectorAll('[is="emby-scroller"]')){assert.equal(scroller.previousElementSibling?.getAttribute('is'),'emby-scrollbuttons');assert.equal(scroller.parentNode.querySelectorAll(':scope > [is="emby-scrollbuttons"]').length,1);assert.equal(scroller.previousElementSibling.scroller,scroller);}
 f.Prefs.values.theme='off';f.Prefs.apply();await f.flush();assert.deepEqual(native.errors,[]);for(const button of page.querySelectorAll('[is="emby-scrollbuttons"]'))assert.equal(typeof button.nextSibling.addScrollEventListener,'function');
});
test('scroller insertion guard forwards unrelated HTML and waits for native button upgrade',async t=>{
 const f=await runtime(t),section=f.el('section'),scroller=f.el('div',{is:'emby-scroller'});section.append(scroller);f.document.body.append(section);f.Details.prepareMovedScrollers(section);
 scroller.insertAdjacentHTML('afterbegin','<strong>Content</strong>');assert.equal(scroller.textContent,'Content');scroller.insertAdjacentHTML('beforebegin','<span>Other markup</span>');assert.equal(scroller.previousElementSibling.tagName,'SPAN');
 const markup='<div is="emby-scrollbuttons" class="emby-scrollbuttons"></div>';scroller.insertAdjacentHTML('beforebegin',markup);scroller.insertAdjacentHTML('beforebegin',markup);assert.equal(section.querySelectorAll('[is="emby-scrollbuttons"]').length,1);
});

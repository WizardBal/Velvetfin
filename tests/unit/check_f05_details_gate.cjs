'use strict';
// Retained Jellyfin details.html DOM; computed geometry is checked in the browser companion.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {runtime}=require('../../tools/dom_runtime.cjs');
const {assetPath}=require('../../tools/test_assets.cjs');
async function details(t,entry='runtime'){
 const f=await runtime(t,{beforeRun(w){if(entry==='boot-first')w.eval(fs.readFileSync(assetPath('boot.js',__filename),'utf8'));}});
 const theme=f.document.createElement('style');theme.textContent=['theme-core.css','details.css'].map(name=>fs.readFileSync(assetPath(name,__filename),'utf8')).join('\n');
 const style=f.document.createElement('style');style.textContent='.hide,[hidden]{display:none!important}'+fs.readFileSync(assetPath('home.css',__filename),'utf8');
 f.document.head.append(theme,style);
 f.w.location.hash='#/details?id=movie0';f.w.dispatchEvent(new f.w.Event('hashchange'));
 const page=f.document.getElementById('itemDetailPage'),overview=page.querySelector('.overview'),tracks=page.querySelector('.trackSelections');
 overview.textContent='Native synopsis remains live.';tracks.classList.remove('hide');
 for(const name of ['Audio','Subtitles']){const select=tracks.querySelector('.select'+name);select.parentNode.classList.remove('hide');select.innerHTML='<option value="en">English</option><option value="ja">Japanese</option>';}
 const order=[...tracks.parentNode.childNodes],parent=tracks.parentNode,select=tracks.querySelector('.selectAudio');
 f.Details.prepare(page,{id:f.movies[0].Id});f.Details.apply(f.movies[0]);await f.flush();
 return {...f,page,overview,tracks,parent,order,select,link:f.document.getElementById('velvetfin-theme')};
}
for(const entry of ['boot-first'])test('F05 '+entry+' metadata keeps the look and one live synopsis and track set, optout restores native nodes',async t=>{
 const f=await details(t,entry),record=f.page._mqDetailLayout;
 assert(f.document.documentElement.classList.contains('mq-look-on'));assert(record);
 const wrapper=f.document.createElement('div');wrapper.className='dialogContainer';f.document.body.append(wrapper);await f.flush();
 const form=f.document.createElement('form');form.className='editItemMetadataForm editMetadataForm';wrapper.append(form);await f.flush();assert.equal(f.link.disabled,false,'metadata keeps the Details stylesheet on');
 assert.equal(f.page._mqDetailLayout,record);assert.equal(f.w.getComputedStyle(f.overview).display,'none');
 assert.equal(f.page.querySelectorAll('.mq-detail-synopsis').length,1);assert.equal(f.page.querySelectorAll('.selectAudioContainer > .mq-track-control,.selectSubtitlesContainer > .mq-track-control').length,2);assert.equal(f.w.getComputedStyle(f.select).display,'none');
 f.overview.textContent='Metadata refresh';await f.flush();assert.equal(f.page.querySelector('.mq-detail-synopsis-preview').textContent,'Metadata refresh');
 f.Prefs.values=Object.assign(f.Prefs.blank(),{theme:'off'});f.Prefs.apply();await f.flush();
 assert(!f.document.documentElement.classList.contains('mq-look-on'));assert(!f.page._mqDetailLayout);assert.equal(f.tracks.parentNode,f.parent);assert.deepEqual([...f.parent.childNodes],f.order);assert.equal(f.page.querySelector('.selectAudio'),f.select);assert.notEqual(f.w.getComputedStyle(f.overview).display,'none');
 wrapper.remove();await f.flush();assert.equal(f.link.disabled,true,'closing metadata cannot bypass personal optout');
});
test('F05 theme and native playback keep the Details look',async t=>{
 const f=await details(t),theme=f.document.createElement('video');Object.defineProperty(theme,'currentSrc',{value:'blob:theme'});f.page.querySelector('.itemBackdrop').append(theme);
 for(const name of ['loadstart','play','pause'])theme.dispatchEvent(new f.w.Event(name));assert.equal(f.link.disabled,false);
 const holder=f.document.createElement('div'),player=f.document.createElement('video');holder.className='videoPlayerContainer';holder.append(player);f.document.body.append(holder);player.dispatchEvent(new f.w.Event('loadstart'));assert.equal(f.link.disabled,false);
 player.dispatchEvent(new f.w.Event('pause'));f.Prefs.apply();assert.equal(f.link.disabled,false);
 theme.dispatchEvent(new f.w.Event('ended'));assert.equal(f.link.disabled,false,'theme completion keeps the look');holder.remove();await f.flush();assert.equal(f.link.disabled,false);
});
test('F05 stale account and title callbacks cannot retain the enhanced layout',async t=>{
 const f=await details(t);f.setUser('other');f.Details.syncLayout(f.page);assert(!f.page._mqDetailLayout);assert.equal(f.page.querySelectorAll('.mq-track-control,.mq-detail-synopsis').length,0);
 f.Details.prepare(f.page,{id:'new-title'});f.Details.apply(f.movies[0]);assert(!f.page._mqDetailLayout);assert(!f.page.classList.contains('mq-detail-known'));
});

const lookSwitch=f=>f.document.querySelector('.mqx-panel [aria-label="Velvetfin look"]');
test('F05 live Customize Off/On previews own Details across async repaint and cancel without persistence',async t=>{
 const f=await details(t);await f.Customize.show();const before=JSON.stringify(f.Prefs.values),cached=f.w.localStorage.getItem('velvetfin:look:viewer'),saves=f.requests.filter(r=>r.route==='save').length;
 lookSwitch(f).click();assert.equal(f.Prefs.themeOn(),true,'saved preference remains On');assert.equal(f.Prefs.displayThemeOn(),false);assert(!f.page._mqDetailLayout);assert(!f.document.documentElement.classList.contains('mq-look-on'));assert.equal(f.link.disabled,true);
 f.Prefs.apply();f.Details.apply(f.movies[0]);await f.flush();assert(!f.page._mqDetailLayout,'async current-title/pref refresh cannot cancel the active Off draft');
 lookSwitch(f).click();assert(f.page._mqDetailLayout);assert(f.document.documentElement.classList.contains('mq-look-on'));assert.equal(f.link.disabled,false);
 lookSwitch(f).click();f.document.querySelector('.mqx-x').click();await f.flush();assert(f.page._mqDetailLayout);assert.equal(f.Prefs.lookPreview,null);assert.equal(JSON.stringify(f.Prefs.values),before);assert.equal(f.w.localStorage.getItem('velvetfin:look:viewer'),cached);assert.equal(f.requests.filter(r=>r.route==='save').length,saves);
});
test('F05 Customize On from saved Off cancels to native or saves the new layout',async t=>{
 const f=await details(t);await f.Prefs.save({theme:'off'});await f.Customize.show();const saves=f.requests.filter(r=>r.route==='save').length;
 lookSwitch(f).click();assert.equal(f.Prefs.themeOn(),false);assert.equal(f.Prefs.displayThemeOn(),true);assert(f.page._mqDetailLayout);f.Prefs.apply();await f.flush();assert(f.page._mqDetailLayout);
 f.document.dispatchEvent(new f.w.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));await f.flush();assert(!f.page._mqDetailLayout);assert.equal(f.Prefs.lookPreview,null);assert.equal(f.Prefs.values.theme,'off');assert.equal(f.requests.filter(r=>r.route==='save').length,saves);
 await f.Customize.show();lookSwitch(f).click();f.document.querySelector('.mqx-done').click();await f.Prefs.saving;await f.flush();assert.equal(f.Prefs.values.theme,'on');assert.equal(f.Prefs.lookPreview,null);assert(f.page._mqDetailLayout);assert.equal(f.link.disabled,false);
});
for(const change of ['person','server','client'])for(const draft of ['off','colour'])test('F05 stale '+change+' '+draft+' preview releases its draft and cannot own retained Details',async t=>{
 const f=await details(t);await f.Customize.show();const color=f.document.querySelector('.mqx-color');color.value='#123456';color.dispatchEvent(new f.w.Event('input',{bubbles:true}));assert.equal(f.document.documentElement.style.getPropertyValue('--mq-accent-rgb'),'18 52 86');lookSwitch(f).click();
 // Restore a visible draft colour while the saved preference stays On.
 if(draft==='colour')lookSwitch(f).click();assert.equal(f.link.disabled,draft==='off');
 if(change==='person')f.setUser('other');else if(change==='server')f.client.serverId=()=> 'other-server';else f.w.ApiClient={...f.client};
 f.document.dispatchEvent(new f.w.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));assert.equal(f.Prefs.lookPreview,null);assert(!f.page._mqDetailLayout);assert.equal(f.page.querySelectorAll('.mq-detail-synopsis,.mq-track-control').length,0);assert.equal(f.requests.filter(r=>r.route==='save').length,0);assert.equal(f.document.documentElement.style.getPropertyValue('--mq-accent-rgb'),'','retired actor colour clears synchronously');assert.equal(f.link.disabled,true,'unconfirmed next actor cannot inherit the retired theme gate');
 assert.equal(f.Prefs.displayThemeOn(),false);assert(!f.document.documentElement.classList.contains('mq-look-on'));
 f.Prefs.apply();assert.equal(f.link.disabled,true,'reapplying retired preferences cannot enable the next actor theme');assert(!f.page._mqDetailLayout);
 await f.Prefs.load(true);assert(f.Prefs.sessionLifetime.isActive(f.Prefs.themeScope));assert.equal(f.link.disabled,false,'an authenticated current-owner read can enable its saved look');assert(!f.page._mqDetailLayout,'confirming preferences cannot revive the retired actor Details');assert.equal(f.page.querySelectorAll('.mq-detail-synopsis,.mq-track-control').length,0);assert.equal(f.requests.filter(r=>r.route==='save').length,0);
});

test('F05 stale preview dismissal honors already-confirmed next-actor choices',async t=>{
 const f=await details(t);await f.Customize.show();const color=f.document.querySelector('.mqx-color');color.value='#123456';color.dispatchEvent(new f.w.Event('input',{bubbles:true}));
 f.setUser('other');f.Prefs.values=Object.assign(f.Prefs.blank(),{theme:'off'});f.Prefs.loadedFor='other';f.Prefs.loadedScope=f.Prefs.scope();f.Prefs.unconfirmed=false;
 f.document.dispatchEvent(new f.w.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));assert.equal(f.Prefs.lookPreview,null);assert(!f.page._mqDetailLayout);assert.equal(f.link.disabled,true,'confirmed current-person optout wins over dashboard default');assert.equal(f.document.documentElement.style.getPropertyValue('--mq-accent-rgb'),'');
});

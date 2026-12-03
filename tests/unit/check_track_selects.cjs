const {test}=require('node:test'),assert=require('node:assert/strict');
const {runtime}=require('../../tools/dom_runtime.cjs');
function key(f,node,value){const e=new f.w.KeyboardEvent('keydown',{key:value,bubbles:true,cancelable:true});node.dispatchEvent(e);return e;}
async function fixture(t,html='<option value="ja">Japanese — Stereo</option><option value="en" selected>English — 5.1</option>'){
 const f=await runtime(t),tracks=f.document.querySelector('.trackSelections'),select=tracks.querySelector('.selectAudio'),field=select.parentElement;
 tracks.classList.remove('hide');field.classList.remove('hide');select.setAttribute('label','Audio');select.innerHTML=html;
 const cleanup=f.TrackSelects.mount(tracks);await f.flush();
 return {...f,tracks,select,field,cleanup,button:field.querySelector('.mq-track-control'),menu:field.querySelector('.mq-track-menu')};
}
test('track dropdown mirrors selection, keeps its native node, dispatches one change and dismisses',async t=>{
 const f=await fixture(t);let changes=0;const ancestorTargets=[];f.select.addEventListener('change',()=>changes++);
 f.tracks.addEventListener('change',event=>ancestorTargets.push(event.target));
 assert.equal(f.button.textContent,'AudioEnglish — 5.1');assert.equal(f.button.getAttribute('role'),'combobox');
 f.button.click();assert.equal(f.button.getAttribute('aria-expanded'),'true');assert.equal(f.menu.querySelector('[aria-selected="true"]').textContent,'English — 5.1');
 f.menu.querySelector('[role="option"]').click();await f.flush();assert.equal(f.select.value,'ja');assert.equal(changes,1);assert.deepEqual(ancestorTargets,[f.select]);assert(f.menu.hidden);assert.equal(f.button.title,'Japanese — Stereo');
 f.button.click();f.menu.querySelector('[aria-selected="true"]').click();assert.equal(changes,1);assert.deepEqual(ancestorTargets,[f.select]);
 f.button.click();f.button.click();assert(f.menu.hidden);assert(!f.button.hasAttribute('aria-activedescendant'));
 f.cleanup();assert(!f.field.classList.contains('mq-track-enhanced'));assert.equal(f.field.querySelector('select'),f.select);assert(!f.field.querySelector('button'));
});
for(const reopen of [false,true]){
 test(`M-4 a retired track option cannot change the native select ${reopen?'after reopening':'after closing'}`,async t=>{
  const f=await fixture(t),changes=[];
  const outside=f.el('button',{type:'button'});f.document.body.append(outside);
  f.tracks.addEventListener('change',event=>changes.push(event.target));
  f.button.click();
  const retired=f.menu.querySelector('[role="option"]');
  key(f,f.button,'Escape');outside.focus();
  if(reopen)f.button.click();

  retired.click();
  assert.equal(f.select.value,'en');assert.deepEqual(changes,[]);
  assert.equal(f.menu.hidden,!reopen);assert.equal(f.document.activeElement,outside);

  if(!reopen)f.button.click();
  f.menu.querySelector('[role="option"]').click();
  assert.equal(f.select.value,'ja');assert.deepEqual(changes,[f.select]);assert(f.menu.hidden);
  f.cleanup();
 });
}
test('M-4 restoring native tracks retires all companion button listeners',async t=>{
 const f=await fixture(t);
 f.button.click();f.cleanup();
 assert(f.select.isConnected);assert(!f.button.isConnected);assert(!f.TrackSelects.active);
 f.button.click();assert(!f.TrackSelects.active);
 for(const pressed of [' ','ArrowDown']){
  assert(!key(f,f.button,pressed).defaultPrevented);assert(!f.TrackSelects.active);
 }
 const released=new f.w.KeyboardEvent('keyup',{key:' ',cancelable:true});
 f.button.dispatchEvent(released);assert(!released.defaultPrevented);
});
test('M-4 a retired track button cannot displace the replacement menu on the same select',async t=>{
 const f=await fixture(t);f.cleanup();
 const dispose=f.TrackSelects.mount(f.tracks);
 const button=f.field.querySelector('.mq-track-control'),menu=f.field.querySelector('.mq-track-menu');
 button.click();assert(!menu.hidden);
 f.button.click();key(f,f.button,'ArrowDown');
 assert(!menu.hidden);assert(menu.querySelector('.mq-track-current').textContent.includes('English'));
 menu.querySelector('[role="option"]').click();assert.equal(f.select.value,'ja');assert(menu.hidden);
 dispose();
});
test('T-PERF-6 a track menu registers one click handler and releases it with the option rows',async t=>{
 const f=await fixture(t,'<option value="en" selected>English</option><option value="ja">Japanese</option><option disabled>Unavailable</option>');
 const prototype=f.w.EventTarget.prototype,add=prototype.addEventListener,remove=prototype.removeEventListener;
 const activeClicks=new Map();
 prototype.addEventListener=function(type,listener,options){
  if(type==='click'&&this.matches?.('.mq-track-menu,.mq-track-option'))activeClicks.set(listener,this);
  return add.call(this,type,listener,options);
 };
 prototype.removeEventListener=function(type,listener,options){
  if(type==='click')activeClicks.delete(listener);
  return remove.call(this,type,listener,options);
 };
 t.after(()=>{prototype.addEventListener=add;prototype.removeEventListener=remove;});
 for(const dismiss of ['escape','selection']){
  f.button.click();
  assert.deepEqual([...activeClicks.values()],[f.menu]);
  assert.equal(f.menu.children.length,3);
  f.menu.click();f.menu.querySelector('[aria-disabled="true"] span').click();
  f.menu.querySelector('[role="option"] span').firstChild.dispatchEvent(new f.w.MouseEvent('click',{bubbles:true}));
  assert(!f.menu.hidden);assert.equal(f.select.value,'en');
  if(dismiss==='escape')key(f,f.button,'Escape');
  else f.menu.querySelectorAll('[role="option"]')[1].querySelector('span').click();
  assert(f.menu.hidden);assert.equal(f.menu.children.length,0);assert.equal(activeClicks.size,0);
 }
 assert.equal(f.select.value,'ja');f.cleanup();
});
test('keyboard navigation wraps, skips disabled/hidden options and supports Home/End, Escape, Enter, Space and Tab',async t=>{
 const f=await fixture(t,'<option disabled>Unavailable</option><optgroup label="Disabled group" disabled><option>Disabled group track</option></optgroup><option hidden>Hidden</option><option value="a">A</option><option value="b" selected>B</option><option value="c">C</option>');
 key(f,f.button,'ArrowDown');assert(f.TrackSelects.active);assert.equal(f.menu.querySelector('.mq-track-current').textContent,'C');
 key(f,f.button,'ArrowDown');assert.equal(f.menu.querySelector('.mq-track-current').textContent,'A');
 key(f,f.button,'ArrowUp');assert.equal(f.menu.querySelector('.mq-track-current').textContent,'C');
 key(f,f.button,'Home');assert.equal(f.menu.querySelector('.mq-track-current').textContent,'A');key(f,f.button,'End');assert.equal(f.menu.querySelector('.mq-track-current').textContent,'C');
 key(f,f.button,'Enter');await f.flush();assert.equal(f.select.value,'c');assert(f.menu.hidden);
 key(f,f.button,'Home');key(f,f.button,' ');await f.flush();assert.equal(f.select.value,'a');
 f.button.click();key(f,f.button,'x');assert(!f.menu.hidden);key(f,f.button,'Escape');assert(f.menu.hidden);
 f.button.click();assert(!key(f,f.button,'Tab').defaultPrevented);assert(f.menu.hidden);
 f.button.click();assert.equal(f.menu.querySelectorAll('[role="option"]').length,5);f.menu.querySelector('[aria-disabled="true"]').click();assert(!f.menu.hidden);f.cleanup();
});
test('native asynchronous option/label/disabled updates, replacement, empty values and disconnected controls stay synchronized',async t=>{
 const f=await fixture(t);const label=f.el('label',{class:'selectLabel',text:'Audio language'});f.field.prepend(label);await f.flush();assert(f.button.textContent.startsWith('Audio language'));
 f.button.click();f.select.disabled=true;await f.flush();assert(f.menu.hidden&&f.button.disabled);
 f.select.disabled=false;f.select.innerHTML='';await f.flush();assert(f.button.disabled&&f.button.textContent.endsWith('—'));
 f.TrackSelects.open({...{select:f.select,button:f.button,menu:f.menu,field:f.field}});assert(!f.TrackSelects.active);
 f.select.innerHTML='<option value="off">Off</option>';f.select.selectedIndex=-1;await f.flush();f.button.click();assert.equal(f.menu.querySelector('.mq-track-current').textContent,'Off');f.TrackSelects.close();
 const replacement=f.select.cloneNode(true);f.select.replaceWith(replacement);await f.flush();assert.equal(f.field.querySelectorAll('.mq-track-control').length,1);assert(!f.button.isConnected);
 const newButton=f.field.querySelector('.mq-track-control');newButton.click();assert(f.TrackSelects.active);f.cleanup();assert(!f.TrackSelects.active);assert(!newButton.isConnected);f.TrackSelects.open({select:f.select});assert(!f.TrackSelects.active);
});
test('open dropdowns close on outside click/focus, resize, page scroll and navigation; list scrolling stays usable',async t=>{
 const f=await fixture(t);
 for(const [node,type] of [[f.document.body,'pointerdown'],[f.document.body,'focusin'],[f.w,'resize'],[f.document,'scroll'],[f.tracks,'viewbeforehide']]){
  f.button.click();assert(f.TrackSelects.active);node.dispatchEvent(new f.w.Event(type,{bubbles:true}));assert(!f.TrackSelects.active,type);
 }
 f.button.click();for(const type of ['pointerdown','focusin','scroll'])f.menu.dispatchEvent(new f.w.Event(type,{bubbles:true}));assert(f.TrackSelects.active);
 f.cleanup();
});
test('menus flip to stay visible, identify labels safely and ignore unmounted/disabled/empty selectors',async t=>{
 const f=await fixture(t);f.button.getBoundingClientRect=()=>({top:740,bottom:780});f.w.innerHeight=800;Object.defineProperty(f.menu,'scrollHeight',{value:400});f.button.click();assert(f.menu.classList.contains('mq-track-menu-above'));assert.equal(f.menu.style.maxBlockSize,'288px');f.TrackSelects.close();
 f.select.disabled=true;f.TrackSelects.open({select:f.select});assert(!f.TrackSelects.active);f.select.disabled=false;
 f.select.innerHTML='<option disabled selected>Only disabled</option>';await f.flush();f.button.click();assert(!f.TrackSelects.active);key(f,f.button,'ArrowDown');assert(!f.TrackSelects.active);
 f.select.removeAttribute('label');f.select.setAttribute('aria-label','Language');await f.flush();assert(f.button.textContent.startsWith('Language'));f.select.removeAttribute('aria-label');await f.flush();assert(f.button.textContent.startsWith('Track'));
 const stray=f.el('select');f.tracks.append(stray);await f.flush();assert(!stray.nextSibling);f.cleanup();
});
test('a vertical track menu chooses the available physical side and caps its block size',async t=>{
 const f=await fixture(t);
 f.w.innerWidth=260;
 f.w.innerHeight=120;
 f.button.getBoundingClientRect=()=>({left:28,right:64,top:30,bottom:70});
 Object.defineProperty(f.menu,'scrollWidth',{value:400});
 for(const [mode,flipped] of [['vertical-rl',true],['vertical-lr',false],['sideways-rl',true],['sideways-lr',false]]){
  f.button.style.writingMode=mode;
  f.button.click();
  assert.equal(f.menu.classList.contains('mq-track-menu-above'),flipped,mode);
  assert.equal(f.menu.style.maxBlockSize,'184px',mode);
  f.TrackSelects.close();
 }
 f.cleanup();
});
test('details without track markup still arrange and restore cleanly',async t=>{
 const f=await runtime(t),page=f.document.querySelector('#itemDetailPage');page.querySelector('.trackSelections').remove();f.Details.prepare(page,{id:f.episode.Id});f.Details.apply(f.episode);assert(page.classList.contains('mq-detail-layout'));f.Details.restore(page);assert(!page.classList.contains('mq-detail-layout'));
});

'use strict';
// The Cast button on previews: a quick look that reads nothing until clicked, opens nothing, and leaves the page alone.
const {test}=require('node:test'),assert=require('node:assert/strict');
const {runtime}=require('../../tools/dom_runtime.cjs');

async function open(t,people,type='Movie'){
 const f=await runtime(t,{home:true}),card=f.document.querySelector('.mqh-row .mqh-card[data-type="Movie"]:not(.mqh-card--library)');assert(card,'Home has a film');
 const reads=[];const answer={value:{People:people}};
 f.client.getItem=async(_uid,id)=>{reads.push(id);return answer.value;};
 f.Pop.open(card);await f.flush();reads.length=0; // A preview may read its own description; Cast must add nothing.
 const preview=f.Pop.node,button=preview.querySelector('[title="Cast"]');
 assert(button,'the preview has a Cast button');
 assert.equal(preview.querySelector('.mqh-pop-actions [title="Open details"]'),null,'redundant action-bar i button is removed');
 assert.equal(preview.querySelector('[title="Info"]'),null,'no Info modal button remains');
 assert.equal(preview.querySelector('.mqh-spacer'),null,'action-bar spacer is removed');
 assert(preview.querySelector('.mqh-pop-overview'),'card description stays directly in the preview body');
 assert.equal(preview.querySelectorAll('.mqh-pop-actions .mqh-icon').length,5,'five centered action buttons remain');
 assert.equal(button.nextElementSibling.getAttribute('title'),'More options','it sits beside More options');
 return {...f,card,preview,button,reads,answer};
}
const scrim=f=>f.document.querySelector('.mqh-cast-scrim');
const people=[{Id:'a',Name:'Ann Actor',Role:'Lead',Type:'Actor'},{Id:'d',Name:'Dan Director',Type:'Director'},{Id:'g',Name:'Gia Guest',Role:'Neighbour',Type:'GuestStar'}];

test('M-4 an old Cast button cannot open a panel from the replacement preview', async t => {
 const f = await open(t, people);
 f.Pop.close(true);
 const replacement = f.Pop.open(f.card);
 assert(replacement?.isConnected);
 await f.flush();
 f.reads.length = 0;

 f.button.click();
 await f.flush();
 assert.equal(scrim(f), null, 'the detached Cast control cannot open a panel');
 assert.deepEqual(f.reads, [], 'the old control cannot start a cast lookup');

 replacement.querySelector('[title="Cast"]').click();
 await f.flush();
 assert(scrim(f));
 assert.equal(f.reads.length, 1);
});

test('M-7 the Cast dialog covers the library preview with the shared layer or its fallback',async t=>{
 const f=await open(t,people);
 f.button.click();
 await f.flush();
 const fs=require('node:fs'),path=require('node:path');
 process.env.PLAYWRIGHT_BROWSERS_PATH=path.resolve(__dirname,'../../.test-results/playwright-browsers');
 require('../../tools/browser/offline_launch.cjs');
 const {chromium}=require('../../tools/test-deps/node_modules/playwright');
 const browser=await chromium.launch({headless:true});t.after(()=>browser.close());
 const page=await browser.newPage();
 await page.setContent('<div id="preview" style="position:fixed;inset:0;z-index:2000"></div>'+scrim(f).outerHTML);
 const css=require('../../tools/test_assets.cjs').assetPath('home.css');
 const stylesheet=await page.addStyleTag({content:fs.readFileSync(css,'utf8')});
 const sizes=await stylesheet.evaluate(node=>{
  const rules=Array.from(node.sheet.cssRules);
  return ['.mqh-cast','.mqh-cast-close','.mqh-cast-close svg','.mqh-cast-face'].map(selector=>{
   const element=document.querySelector(selector),rule=rules.find(entry=>entry.selectorText===selector).style;
   const box=()=>{const {width,height}=element.getBoundingClientRect();return [width,height];};
   const properties=['inline-size',selector==='.mqh-cast'?'max-block-size':'block-size'];
   const values=properties.map(property=>rule.getPropertyValue(property)),original=box();
   const changed=properties.map((property,index)=>{
    rule.setProperty(property,selector==='.mqh-cast'?(index===0?'260px':'80px'):'18px');
    try{return box()[index];}finally{if(values[index])rule.setProperty(property,values[index]);else rule.removeProperty(property);}
   });
   return {values,original,changed,restored:box()};
  });
 });
 assert.deepEqual(sizes.map(size=>size.values),[
  ['min(40rem, 100%)','min(34rem, 100%)'],['44px','44px'],['22px','22px'],['3rem','3rem']
 ],'the panel, controls and avatars use logical dimensions');
 assert.equal(sizes[0].original[0],640,'the dialog uses its desktop size cap');
 assert.deepEqual(sizes.slice(1).map(size=>size.original),[[44,44],[22,22],[48,48]]);
 assert.deepEqual(sizes.map(size=>size.changed),[[260,80],[18,18],[18,18],[18,18]]);
 for(const size of sizes)assert.deepEqual(size.restored,size.original);
 await page.setViewportSize({width:320,height:700});
 assert.equal((await page.locator('.mqh-cast').boundingBox()).width,288,'the same dialog fits between both phone gutters');
 await page.setViewportSize({width:320,height:220});
 const containment=await stylesheet.evaluate(node=>{
  const rules=Array.from(node.sheet.cssRules),list=document.querySelector('.mqh-cast-list');
  const labels=Array.from(document.querySelectorAll('.mqh-cast-head span,.mqh-cast-person strong,.mqh-cast-role'));
  for(const label of labels)label.textContent='A very long cast title or role '.repeat(20);
  for(let duplicate=0;duplicate<12;duplicate++)list.append(list.firstElementChild.cloneNode(true));
  const textRule=rules.find(entry=>entry.selectorText?.startsWith('.mqh-cast-head span,')).style;
  const listRule=rules.find(entry=>entry.selectorText==='.mqh-cast-list').style;
  const value=textRule.minInlineSize;
  const truncation=()=>labels.map(label=>label.clientWidth>0&&label.scrollWidth>label.clientWidth&&getComputedStyle(label).textOverflow==='ellipsis');
  const widths=labels.map(label=>label.getBoundingClientRect().width),original=truncation();
  textRule.minInlineSize='400px';
  let enlarged;
  try{enlarged=labels.map(label=>label.getBoundingClientRect().width);}finally{textRule.minInlineSize=value;}
  const {overflowX,overflowY}=getComputedStyle(list);
  return {value,original,widths,enlarged,restored:truncation(),overflow:listRule.overflow,overflowX,overflowY,
   blockOverflow:list.scrollHeight>list.clientHeight,inlineOverflow:list.scrollWidth>list.clientWidth};
 });
 assert.equal(containment.value,'0px','long names and roles can shrink along the inline axis');
 assert(containment.original.every(Boolean));
 assert(containment.enlarged.every((width,index)=>width>containment.widths[index]));
 assert.deepEqual(containment.restored,containment.original);
 assert.deepEqual([containment.overflow,containment.overflowX,containment.overflowY],['auto','auto','auto']);
 assert(containment.blockOverflow&&!containment.inlineOverflow,'long text stays in the scrollable list without creating sideways overflow');
 await page.locator('.mqh-cast-list').hover();
 await page.mouse.wheel(0,120);
 await page.waitForFunction(()=>document.querySelector('.mqh-cast-list').scrollTop>0);
 assert.equal(await page.evaluate(()=>scrollY),0,'the wheel moves the cast list and leaves the page in place');
 const layer=()=>page.evaluate(()=>[
  getComputedStyle(document.querySelector('.mqh-cast-scrim')).zIndex,
  document.elementFromPoint(8,8)?.classList.contains('mqh-cast-scrim')
 ]);
 assert.deepEqual(await layer(),['3000',true]);
 await page.evaluate(()=>document.documentElement.style.setProperty('--mq-layer-cast-dialog','1900'));
 assert.deepEqual(await layer(),['1900',false],'the shared layer controls priority over the preview');
 const removed=await stylesheet.evaluate(node=>{
  document.documentElement.style.removeProperty('--mq-layer-cast-dialog');
  const index=Array.from(node.sheet.cssRules).findIndex(rule=>rule.name==='velvetfin.tokens');
  if(index<0)return false;
  node.sheet.deleteRule(index);
  return getComputedStyle(document.documentElement).getPropertyValue('--mq-layer-cast-dialog')==='';
 });
 assert.equal(removed,true,'removing the token layer leaves no Cast variable');
 assert.deepEqual(await layer(),['3000',true],'the numeric fallback still covers the preview without the token layer');
});

test('B-01 nothing is read until Cast is clicked, and it lists clickable Person links',async t=>{
 const f=await open(t,people);assert.deepEqual(f.reads,[],'previews stay light');
 const svg=f.button.querySelector('svg');
 assert.equal(svg.namespaceURI,'http://www.w3.org/2000/svg');
 assert.equal(svg.getAttribute('viewBox'),'0 0 24 24');
 assert.equal(svg.getAttribute('aria-hidden'),'true');
 assert.equal(svg.getAttribute('focusable'),'false');
 assert.deepEqual(Array.from(svg.children,node=>[node.localName,Object.fromEntries(Array.from(node.attributes,attribute=>[attribute.name,attribute.value]))]),[
  ['circle',{cx:'9',cy:'8.5',r:'3.5',fill:'none',stroke:'currentColor','stroke-width':'1.9'}],
  ['path',{d:'M2.8 19.5c.6-3.5 3.1-5.4 6.2-5.4s5.6 1.9 6.2 5.4',fill:'none',stroke:'currentColor','stroke-width':'1.9','stroke-linecap':'round'}],
  ['path',{d:'M15.4 5.3a3.5 3.5 0 0 1 0 6.4M17.5 14.6c2 .7 3.2 2.4 3.7 4.9',fill:'none',stroke:'currentColor','stroke-width':'1.9','stroke-linecap':'round'}],
 ]);
 f.button.click();await f.flush();
 assert.equal(f.reads.length,1);assert.equal(f.reads[0],f.card.getAttribute('data-id'));
 assert.deepEqual(Array.from(scrim(f).querySelectorAll('strong')).map(n=>n.textContent),['Ann Actor','Gia Guest'],'crew are left out');
 assert.equal(scrim(f).querySelector('.mqh-cast-role').textContent,'Lead');
 const links=Array.from(scrim(f).querySelectorAll('.mqh-cast-link.itemAction'));
 assert.equal(links.length,2,'actors with IDs render clickable Person links');
 assert.equal(links[0].getAttribute('data-action'),'link');
 assert.equal(links[0].getAttribute('data-type'),'Person');
 assert.equal(links[0].getAttribute('data-id'),'a');
 assert.equal(links[0].getAttribute('href'),'#/details?id=a&serverId=server');
 assert.equal(scrim(f).querySelector('[hidden].mqh-cast-status')!==null,true,'the loading message has gone');
});

test('B-01 a title with no cast says so',async t=>{
 const f=await open(t,[{Id:'d',Name:'Dan Director',Type:'Director'}]);f.button.click();await f.flush();
 assert.equal(scrim(f).querySelector('.mqh-cast-status').textContent,'No cast listed');assert.equal(scrim(f).querySelector('li'),null);
});

test('B-01 a failed read says so and can still be closed',async t=>{
 const f=await open(t,[]);f.client.getItem=async()=>{throw Error('offline');};f.button.click();await f.flush();
 assert.match(scrim(f).querySelector('.mqh-cast-status').textContent,/could not be loaded/);
 scrim(f).querySelector('.mqh-cast-close').click();assert.equal(scrim(f),null);
});

test('B-01 an episode prefers its own guest/episode cast and falls back to its series cast when empty',async t=>{
 const guest=[{Id:'g1',Name:'Edith EpisodeGuest',Role:'Guest Star',Type:'GuestStar'}];
 {
  const f=await open(t,people);f.Pop.close(true);
  const episode={...f.episode,SeriesId:'the-series',SeriesName:'The Series',Overview:'Already known'};f.remember(episode);f.card.setAttribute('data-id',episode.Id);
  f.client.getItem=async(_uid,id)=>{f.reads.push(id);return id===episode.Id?{People:guest}:{People:people};};
  f.Pop.open(f.card);await f.flush();f.reads.length=0;
  f.Pop.node.querySelector('[title="Cast"]').click();await f.flush();
  assert.deepEqual(f.reads,[episode.Id]);
  assert.deepEqual(Array.from(scrim(f).querySelectorAll('strong'),n=>n.textContent),['Edith EpisodeGuest']);
 }
 {
  const f=await open(t,people);f.Pop.close(true);
  const episode={...f.episode,SeriesId:'the-series',SeriesName:'The Series',Overview:'Already known'};f.remember(episode);f.card.setAttribute('data-id',episode.Id);
  f.client.getItem=async(_uid,id)=>{f.reads.push(id);return id===episode.Id?{People:[{Id:'d',Name:'Dan Director',Type:'Director'}]}:{People:people};};
  f.Pop.open(f.card);await f.flush();f.reads.length=0;
  f.Pop.node.querySelector('[title="Cast"]').click();await f.flush();
  assert.deepEqual(f.reads,[episode.Id,'the-series']);
  assert.deepEqual(Array.from(scrim(f).querySelectorAll('strong'),n=>n.textContent),['Ann Actor','Gia Guest']);
  assert.equal(scrim(f).querySelector('.mqh-cast-head span').textContent,'The Series');
 }
 {
  const f=await open(t,people);f.Pop.close(true);
  const season={Id:'season-1',Type:'Season',Name:'Season 1',SeriesId:'the-series',SeriesName:'The Series',Overview:'Already known'};
  f.remember(season);f.card.setAttribute('data-id',season.Id);f.Pop.open(f.card);await f.flush();
  f.reads.length=0;f.Pop.node.querySelector('[title="Cast"]').click();await f.flush();
  assert.deepEqual(f.reads,['the-series']);
 }
});

test('B-01 Cast defers the native method with the captured raw user and exact client receiver',async t=>{
 const f=await open(t,people),uid={toString(){throw Error('Cast must not coerce the actor');}};
 const calls=[];
 f.client.getItem=function(...args){calls.push({receiver:this,args});return Promise.resolve({People:people});};
 f.setUser(uid);
 f.button.click();
 assert.deepEqual(calls,[],'click keeps the existing promise boundary before native dispatch');
 await f.flush();
 assert.equal(calls.length,1);
 assert.equal(calls[0].receiver,f.client);
 assert.equal(calls[0].args.length,2);
 assert.equal(calls[0].args[0],uid);
 assert.equal(calls[0].args[1],f.card.getAttribute('data-id'));
 assert.deepEqual(Array.from(scrim(f).querySelectorAll('strong'),node=>node.textContent),['Ann Actor','Gia Guest']);
});

test('B-01 Escape closes the panel and leaves the preview up behind it',async t=>{
 const f=await open(t,people);f.button.click();await f.flush();
 assert(f.Pop.menu,'the preview is held open');await f.advance(1000);assert.equal(f.Pop.node,f.preview);
 f.document.dispatchEvent(new f.w.KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));
 assert.equal(scrim(f),null);assert.equal(f.Pop.node,f.preview,'same preview, same place');assert.equal(f.Pop.menu,null);
 assert.equal(f.document.activeElement,f.button,'focus returns to the Cast button');
});

test('B-01 a click outside closes it, and a click inside does not',async t=>{
 const f=await open(t,people);f.button.click();await f.flush();
 const press=node=>{for(const type of ['pointerdown','click'])node.dispatchEvent(new f.w.MouseEvent(type,{bubbles:true}));};
 press(scrim(f).querySelector('.mqh-cast'));assert(scrim(f));press(scrim(f));assert.equal(scrim(f),null);
});

test('B-01 a slow answer after closing writes nothing, and a second click cannot open two',async t=>{
 const f=await open(t,people);let finish;f.client.getItem=()=>new Promise(resolve=>{finish=resolve;});
 f.button.click();f.button.click();assert.equal(f.document.querySelectorAll('.mqh-cast-scrim').length,1);
 const stale=scrim(f);await f.flush();f.Pop.close(true);assert.equal(scrim(f),null,'a preview that has to go takes the panel with it');
 finish({People:people});await f.flush();assert.equal(stale.querySelector('li'),null);
});

test('M-4 closing Cast before native dispatch skips the read and a replacement still loads',async t=>{
 const f=await open(t,people);
 f.button.click();
 const retired=scrim(f);
 retired.querySelector('.mqh-cast-close').click();
 assert.equal(scrim(f),null);
 await f.flush();
 assert.deepEqual(f.reads,[],'a retired Cast panel cannot start a native read');
 f.button.click();await f.flush();
 assert.notEqual(scrim(f),retired);
 assert.deepEqual(f.reads,[f.card.getAttribute('data-id')]);
 assert.equal(scrim(f).querySelector('strong').textContent,'Ann Actor');
});

test('M-4 a retired Cast panel cannot dismiss its replacement or consume scroll', async t => {
 const f = await open(t, people);
 const clickOutside = node => {
  for (const type of ['pointerdown', 'click']) node.dispatchEvent(new f.w.MouseEvent(type, { bubbles: true }));
 };
 const wheel = node => {
  const event = new f.w.WheelEvent('wheel', { bubbles: true, cancelable: true });
  node.dispatchEvent(event);
  return event.defaultPrevented;
 };
 f.button.click();
 const retired = scrim(f), retiredClose = retired.querySelector('.mqh-cast-close');
 retiredClose.click();
 assert.equal(scrim(f), null);
 f.button.click();
 await f.flush();
 const current = scrim(f), currentClose = current.querySelector('.mqh-cast-close');
 assert.notEqual(current, retired);

 retiredClose.click();
 assert.equal(scrim(f), current, 'a retired Close click keeps the current Cast panel open');
 clickOutside(retired);
 assert.equal(scrim(f), current, 'a retired outside click keeps the current Cast panel open');
 assert.equal(f.document.activeElement, currentClose, 'focus stays inside the current dialog');
 assert.equal(wheel(retired), false, 'a retired scrim cannot consume scroll');
 assert.equal(wheel(current), true, 'the active scrim still prevents background scrolling');
 clickOutside(current);
 assert.equal(scrim(f), null);
 assert.equal(f.document.activeElement, f.button);
});

test('B-01 wheeling over the dimmed page does not move it, while the list still scrolls',async t=>{
 const f=await open(t,people);f.button.click();await f.flush();
 const wheel=node=>{const event=new f.w.WheelEvent('wheel',{bubbles:true,cancelable:true});node.dispatchEvent(event);return event.defaultPrevented;};
 assert.equal(wheel(scrim(f)),true);assert.equal(wheel(scrim(f).querySelector('.mqh-cast-list')),false);
});

test('B-01 Tab stays inside the panel, and other keys do nothing',async t=>{
 const f=await open(t,people);f.button.click();await f.flush();
 const close=scrim(f).querySelector('.mqh-cast-close'),links=Array.from(scrim(f).querySelectorAll('.mqh-cast-link'));
 const press=(key,shiftKey=false)=>{const event=new f.w.KeyboardEvent('keydown',{key,shiftKey,bubbles:true,cancelable:true});f.document.dispatchEvent(event);return event.defaultPrevented;};
 assert.equal(f.document.activeElement,close,'focus starts on Close');
 assert.equal(press('Tab'),true);assert.equal(f.document.activeElement,links[0]);
 assert.equal(press('Tab'),true);assert.equal(f.document.activeElement,links[1]);
 assert.equal(press('Tab'),true);assert.equal(f.document.activeElement,close);
 assert.equal(press('Tab',true),true);assert.equal(f.document.activeElement,links[1]);
 assert.equal(press('Tab'),true);assert.equal(f.document.activeElement,close);
 assert.equal(press('a'),false);assert.equal(f.document.activeElement,close);
});

test('B-01 an actor can have a picture, or no picture, name or role',async t=>{
 const f=await open(t,[{Id:'pic',Name:'Pia Pictured',Type:'Actor',PrimaryImageTag:'tag'},{Id:'bare',Type:'Actor'}]);f.button.click();await f.flush();
 const [pictured,bare]=scrim(f).querySelectorAll('li');
 assert.equal(pictured.querySelector('.mqh-cast-face').tagName,'IMG');
 assert.equal(bare.querySelector('.mqh-cast-face').textContent,'?');assert.equal(bare.querySelector('strong').textContent,'');
 assert.equal(bare.querySelector('.mqh-cast-role'),null,'no empty role line');
});

test('B-01 a title the server cannot find says there is no cast',async t=>{
 const f=await open(t,people);f.answer.value=null;f.button.click();await f.flush();
 assert.equal(scrim(f).querySelector('.mqh-cast-status').textContent,'No cast listed');
});

test('B-01 a failed read after closing writes nothing',async t=>{
 const f=await open(t,people);let fail;f.client.getItem=()=>new Promise((_,reject)=>{fail=reject;});
 const debug=t.mock.method(f.w.console,'debug',()=>{});
 f.button.click();const stale=scrim(f);await f.flush();stale.querySelector('.mqh-cast-close').click();
 fail(Error('offline'));await f.flush();assert.equal(stale.querySelector('.mqh-cast-status').textContent,'Loading…');
 assert.equal(debug.mock.calls.some(({arguments:args})=>args[0]==='[Velvetfin] cast unavailable'),false);
});

test('B-01 an episode without a series name shows its own',async t=>{
 const f=await open(t,people);f.Pop.close(true);
 const episode={...f.episode,SeriesId:'the-series',SeriesName:undefined,Name:'The Pilot',Overview:'Already known'};f.remember(episode);f.card.setAttribute('data-id',episode.Id);f.Pop.open(f.card);await f.flush();
 f.Pop.node.querySelector('[title="Cast"]').click();await f.flush();
 assert.equal(scrim(f).querySelector('.mqh-cast-head span').textContent,'The Pilot');
});

test('B-01 once the Cast button has gone, closing leaves focus alone and the preview can leave',async t=>{
 const f=await open(t,people);f.button.click();await f.flush();
 const close=scrim(f).querySelector('.mqh-cast-close'),errors=[];f.button.remove();
 f.w.addEventListener('error',event=>errors.push(event.message));
 close.click();close.click();assert.equal(scrim(f),null);assert.deepEqual(errors,[],'a second close is harmless');
 assert.equal(f.document.activeElement,f.document.body);assert.equal(f.Pop.node,f.preview);
 await f.advance(2000);await f.flush();assert.equal(f.Pop.node,null,'nothing holds the preview now');
});

test('B-01 a collection has no actors of its own, so its preview has no Cast button',async t=>{
 const f=await runtime(t,{home:true}),card=f.document.querySelector('.mqh-row .mqh-card[data-type="Movie"]:not(.mqh-card--library)');
 f.remember({...f.movies[0],Id:'set',Type:'BoxSet',Overview:'Already known'});card.setAttribute('data-id','set');f.Pop.open(card);await f.flush();
 assert(f.Pop.node.querySelector('[title="Open details"]'),'the preview is up');assert.equal(f.Pop.node.querySelector('[title="Cast"]'),null);
});

test('B-01 a retained cast response cannot show a retired actor’s people',async t=>{
 const f=await open(t,people);
 let finish;
 const pending=new Promise(resolve=>{finish=resolve;});
 f.client.getItem=()=>pending;
 f.button.click();
 const retired=scrim(f),status=retired.querySelector('.mqh-cast-status');
 await f.flush();
 f.setUser('other'); // The monitor has not reconciled the panel yet.
 finish({People:people});await f.flush();
 assert.equal(scrim(f),retired,'the actor check runs before the retained panel is reconciled');
 assert.equal(retired.querySelector('li'),null);
 assert.equal(status.textContent,'Loading…');
});

test('M-4 a retained Cast rejection cannot change the former account’s panel or log a failure',async t=>{
 const f=await open(t,people),debug=t.mock.method(f.w.console,'debug',()=>{});
 let fail;
 f.client.getItem=()=>new Promise((_,reject)=>{fail=reject;});
 f.button.click();
 const retired=scrim(f),status=retired.querySelector('.mqh-cast-status');
 await f.flush();
 f.setUser('other'); // The native actor changed before the monitor reconciled the panel.
 fail(Error('old cast read'));await f.flush();
 assert.equal(scrim(f),retired);
 assert.equal(status.textContent,'Loading…');
 assert.equal(debug.mock.calls.some(({arguments:args})=>args[0]==='[Velvetfin] cast unavailable'),false);
});

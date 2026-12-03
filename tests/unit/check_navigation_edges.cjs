const {test}=require('node:test'),assert=require('node:assert/strict');
const {runtime}=require('../../tools/dom_runtime.cjs');
const event=(f,node,type,props={})=>{const e=new f.w.Event(type,{bubbles:true,cancelable:true});Object.assign(e,props);node.dispatchEvent(e);return e;};
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
test('Customize switches, library resets and keyboard focus loop save consistent account preferences',async t=>{
 const f=await runtime(t,{home:true});await f.Customize.show();await f.flush();await f.Customize.show();let panel=f.document.querySelector('.mqx-panel');
 const focus=[...panel.querySelectorAll('button,input')];focus[0].focus();event(f,f.document,'keydown',{key:'Tab',shiftKey:true});assert.equal(f.document.activeElement,focus.at(-1));event(f,f.document,'keydown',{key:'Tab'});assert.equal(f.document.activeElement,focus[0]);
 const home=panel.querySelector('[aria-label="Velvetfin home"]');home.click();home.click();const rows=panel.querySelectorAll('[aria-label="Feeds"] [role="switch"]');rows[0].click();rows[0].click();
 const libs=panel.querySelectorAll('[aria-label="Libraries"] button');libs[0].click();libs[0].click();panel.querySelector('#mqx-sec-libraries .mqx-link').click();assert([...libs].every(b=>b.getAttribute('aria-pressed')==='true'));
 const theme=panel.querySelector('[aria-label="Velvetfin look"]');theme.click();theme.click();panel.querySelector('.mqx-done').click();await f.advance(180);assert(!panel.isConnected);
 await f.Customize.show();await f.flush();panel=f.document.querySelector('.mqx-panel');const swatch=panel.querySelector('.mqx-swatch');swatch.click();panel.querySelector('#mqx-sec-look .mqx-link').click();await f.advance(200);await f.flush();assert(f.Customize.open);assert.equal(f.Prefs.values.look,null);
 const scrim=f.document.querySelector('.mqx-scrim:not(.is-leaving)');event(f,scrim.querySelector('.mqx-panel'),'click');assert(f.Customize.open);event(f,scrim,'pointerdown');event(f,scrim,'click');assert(!f.Customize.open);await f.advance(180);
});
test('Customize keeps defaults instead of redundant hidden overrides and handles an unavailable library list',async t=>{
 const f=await runtime(t,{home:true});await f.Customize.show();await f.flush();const chips=f.document.querySelectorAll('[aria-label="Libraries"] button');chips[0].click();chips[0].click();f.document.querySelector('.mqx-done').click();await f.flush();assert.equal(f.Prefs.values.libsHidden,null);
 const g=await runtime(t,{config:{userLook:false,userThemeOptOut:false,userHomeOptOut:false},response:route=>{if(route==='UserViews')throw Error('offline');}});await g.Customize.show();assert(g.document.querySelector('.mqx-panel'));assert(!g.document.querySelector('[aria-label="Libraries"]'));g.document.querySelector('.mqx-done').click();
});
test('feed restoration preserves loaded cards and scroll, and user input cancels restoration attempts',async t=>{
 const f=await runtime(t,{home:true,autoIntersect:false});const opener=f.el('button',{text:'See all'});f.Home.root.append(opener);opener.focus();f.Browse.open('because');await f.flush();assert(f.Browse.state.title);const first=f.Browse.node.querySelector('.mqh-card');assert(first);
 f.w.scrollY=420;f.Browse.onScroll();assert.equal(f.Browse.last.scrollY,420);event(f,first.querySelector('.itemAction'),'click');assert(f.Browse.frozen);
 f.Browse.detach();f.Browse.open('because',{fromUrl:true});await f.flush();assert.equal(f.Browse.state.items[0].Id,first.dataset.id);assert(f.Browse.frozen);event(f,f.w,'wheel');assert(!f.Browse.frozen);await f.advance(800);
 f.Browse.sync({shown:true});assert(f.Browse.frozen);await f.advance(800);assert(!f.Browse.frozen);f.Browse.close({fromUrl:true});assert.equal(f.document.activeElement,opener);
});
test('Back button and missing history fallbacks leave the correct home mounted',async t=>{
 const f=await runtime(t,{home:true});f.Browse.open('latestMovies');await f.flush();f.w.history.back=()=>{};f.Browse.node.querySelector('.mqh-browse-back').click();assert(f.Browse.node);await f.advance(700);assert.equal(f.Browse.node,null);
 f.w.location.hash='unsupported';assert.equal(f.Browse.hashParts(),null);assert.equal(f.Browse.setUrl('latestMovies',true),false);f.w.history.replaceState({},'', '#/home');const push=f.w.history.pushState;f.w.history.pushState=()=>{throw Error('blocked');};assert.equal(f.Browse.setUrl('latestMovies',true),false);f.w.history.pushState=push;
 f.w.history.replaceState({},'','#/home?mq=unknown');f.Browse.open('unknown');assert.equal(f.Browse.urlKey(),null);
 f.w.sessionStorage.setItem('velvetfin:browse:server:viewer:latestMovies','{broken');assert.equal(f.Browse.fresh('latestMovies',f.BROWSE.resolve('latestMovies')).sort,'added');
});
test('M-3 Browse push and replace preserve native query parameters and history state',async t=>{
 const f=await runtime(t),{history,location}=f.w;
 const state={native:{page:'home'},scroll:42},url='/web/?layout=legacy#/home?tab=1&filter=a&filter=b';
 history.replaceState(state,'',url);
 const start=history.length;
 assert.equal(f.Browse.urlKey(),null);
 assert.equal(f.Browse.setUrl('service:tv+kids',true),true);
 assert.equal(history.length,start+1);
 assert.equal(location.pathname+location.search+location.hash,url+'&mq=service%3Atv%2Bkids');
 assert.equal(f.Browse.urlKey(),'service:tv+kids');
 assert.equal(history.state.mqBrowse,'service:tv+kids');
 assert.deepEqual(history.state.native,state.native);assert.equal(history.state.scroll,42);
 assert(!Object.hasOwn(state,'mqBrowse'),'push does not mutate the previous history state');

 assert.equal(f.Browse.setUrl('recent',false),true);
 assert.equal(history.length,start+1);
 assert.equal(location.pathname+location.search+location.hash,url+'&mq=recent');
 const retained=history.state;
 assert.equal(retained.mqBrowse,'recent');
 assert.equal(f.Browse.setUrl(null,false),true);
 assert.equal(history.length,start+1);
 assert.equal(location.pathname+location.search+location.hash,url);
 assert.equal(f.Browse.urlKey(),null);
 assert(!Object.hasOwn(history.state,'mqBrowse'));
 assert.deepEqual(history.state.native,state.native);assert.equal(history.state.scroll,42);
 assert.equal(retained.mqBrowse,'recent','replace does not mutate the previous history state');
});
test('hash and view lifecycle keep native menus on feeds, detach navigation, and restore on return',async t=>{
 const f=await runtime(t,{home:true});f.w.history.replaceState({},'','#/home?mq=latestMovies');event(f,f.w,'hashchange');await f.flush();assert.equal(f.Browse.key,'latestMovies');
 f.Browse.sync({shown:true});await f.advance(800);f.w.scrollY=123;event(f,f.w,'scroll');assert.equal(f.Browse.last.scrollY,123);const card=f.Browse.node.querySelector('.mqh-card'),menu=f.el('button',{class:'itemAction','data-action':'menu'});card.append(menu);event(f,menu,'click');assert(!f.Browse.frozen);
 f.w.history.replaceState({},'','#/details?id=title');event(f,f.w,'popstate');assert(f.Browse.node);f.w.history.replaceState({},'','#/home');event(f,f.w,'popstate');assert.equal(f.Browse.node,null);
 f.Prefs.values.home='off';f.w.history.replaceState({},'','#/home?mq=latestMovies');f.Browse.sync();assert.equal(f.Browse.node,null);
});
test('stale feed responses and failures cannot populate a replacement feed',async t=>{
 const f=await runtime(t,{home:true,autoIntersect:false});for(const reject of [false,true]){const gate=deferred();const old=f.Data.page;f.Data.page=()=>gate.promise;f.Browse.open('latestMovies');await f.flush();f.Browse.detach();if(reject)gate.reject(Error('offline'));else gate.resolve({items:[],next:0,done:true,total:0});await f.flush();assert.equal(f.Browse.state,null);f.Data.page=old;}
 const gate=deferred();f.Data.because=()=>gate.promise;f.Browse.open('because');await f.flush();f.Browse.detach();gate.resolve({title:'Old title',items:f.movies});await f.flush();assert.equal(f.Browse.state,null);
});
test('IntersectionObserver fallback loads all feed pages without a stuck loading placeholder',async t=>{
 const f=await runtime(t,{home:true,beforeRun:w=>{delete w.IntersectionObserver;}});f.Browse.open('latestMovies');await f.flush();assert.equal(f.Browse.state.done,true);assert.equal(f.Browse.state.items.length,60);assert(f.document.querySelector('.mqh-browse-end').textContent.includes('everything'));
});
test('detail modals trap focus, defer to native menus, reveal lazy media and restore page interaction',async t=>{
 const f=await runtime(t);const page=f.document.querySelector('#itemDetailPage');f.Details.prepare(page,{id:'movie0'});f.Details.apply(f.movies[0]);const section=page.querySelector('.mq-detail-extra-body');section.querySelector('.itemDetailsGroup').innerHTML='<div class="card"><a href="#actor">Actor</a><img data-src="/portrait"><div data-src="/backdrop"></div><img data-src=""></div>';await f.flush();const button=[...page.querySelectorAll('.mq-detail-collection-button')].find(n=>n.textContent==='Details');
 button.click();assert(f.Details.modal);const panel=f.Details.modal.panel,close=f.Details.modal.cleanup;assert(section.querySelector('img').src.endsWith('/portrait'));assert(section.querySelector('[data-src="/backdrop"]').style.backgroundImage);
 const first=panel.querySelector('button'),last=panel.querySelector('a');first.focus();event(f,f.document,'keydown',{key:'Tab',shiftKey:true});assert.equal(f.document.activeElement,last);event(f,f.document,'keydown',{key:'Tab'});assert.equal(f.document.activeElement,first);event(f,f.document,'keydown',{key:'ArrowDown'});
 const native=f.el('div',{class:'dialogContainer'},f.el('div',{class:'dialog'}));f.document.body.append(native);event(f,f.document,'keydown',{key:'Escape'});assert(f.Details.modal);native.remove();event(f,page,'focusin');assert.equal(f.document.activeElement,first);
 f.document.activeElement.blur();event(f,f.document,'keydown',{key:'Tab'});assert.equal(f.document.activeElement,first);const overlay=f.Details.modal.overlay;event(f,overlay,'click');assert(f.Details.modal);event(f,overlay,'pointerdown');event(f,overlay,'click');assert.equal(f.Details.modal,null);assert(!page.inert);
});
test('episode detail layout moves native sibling episodes into the grid and restores exact nodes on opt-out',async t=>{
 const f=await runtime(t);const page=f.document.querySelector('#itemDetailPage'),native=page.querySelector('.moreFromSeasonSection'),parent=native.parentNode;f.Details.prepare(page,{id:f.episode.Id});f.Details.apply(f.episode);assert(page.classList.contains('mq-detail-episode'));assert.equal(native.parentNode.className,'mq-detail-episodes');
 f.Prefs.values.theme='off';f.Prefs.apply();assert.equal(native.parentNode,parent);assert(!page.classList.contains('mq-detail-episode'));f.Prefs.values.theme='on';f.Prefs.apply();assert(page.classList.contains('mq-detail-episode'));f.Details.prepare(page,{id:'movie0'});f.Details.apply(f.movies[0]);assert(!page.classList.contains('mq-detail-episode'));
});

test('library reset follows an administrator default that changed after opening Customize',async t=>{
 const f=await runtime(t,{home:true});assert(await f.Prefs.save({libsHidden:[]}));await f.Customize.show();
 const chips=[...f.document.querySelectorAll('[aria-label="Libraries"] button')];
 const summary=f.document.querySelector('[aria-controls="mqx-sec-libraries"] .mqx-sec-summary');
 assert.deepEqual(chips.map(chip=>chip.getAttribute('aria-pressed')),['true','true']);
 f.PrivateSettings.defaultHidden=['M-O-V-I-E-S'];
 f.document.querySelector('#mqx-sec-libraries .mqx-link').click();
 assert.deepEqual(chips.map(chip=>chip.getAttribute('aria-pressed')),['false','true']);
 assert.equal(summary.textContent,'1 of 2 in your feeds');
 f.document.querySelector('.mqx-done').click();await f.flush();
 assert.equal(f.Prefs.values.libsHidden,null);
});

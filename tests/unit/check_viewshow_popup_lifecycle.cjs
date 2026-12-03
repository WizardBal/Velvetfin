const {test}=require('node:test'),assert=require('node:assert/strict');
const {runtime}=require('../../tools/dom_runtime.cjs');

const {card: libraryCard} = require('../../tools/fixtures/jellyfin/library-card.cjs');

test('T-RACE-9 preview input is idle without a view and resumes once on return',async t=>{
 const f=await runtime(t,{home:true}),page=f.document.getElementById('indexPage');
 const root=page.querySelector('.mqh-root'),art=root.querySelector('.mqh-card .mqh-art');
 assert(root&&art);
 const login=f.el('div',{id:'loginPage',class:'page'});f.document.body.append(login);
 let moves=0;f.Pop.queueHover=()=>{moves++;};
 const move=target=>{
  const event=new f.w.MouseEvent('pointermove',{bubbles:true,clientX:40,clientY:50});
  Object.defineProperty(event,'pointerType',{value:'mouse'});target.dispatchEvent(event);
 };
 f.Pop.attach(root);move(art);assert.equal(moves,1);
 f.w.history.replaceState(null,'','#/login');login.dispatchEvent(new f.w.CustomEvent('viewshow',{bubbles:true}));
 assert.equal(f.Pop.root,null);
 assert.equal(f.Pop.pointer,null);
 move(login);assert.equal(f.Pop.pointer,null);assert.equal(moves,1,'Login receives no preview work');
 f.w.history.replaceState(null,'','#/home');
 f.Pop.attach(root);f.Pop.attach(root);move(art);
 assert.equal(moves,2,'returning to the same native view installs one working listener');
 assert.equal(f.Pop.pointer.x,40);
});

for (const [retirement, lateEvent] of [['hidden', 'viewshow'], ['detached', 'viewshow'], ['detached', 'viewbeforeshow']]) {
 test('M-6 delayed ' + retirement + ' library ' + lateEvent + ' preserves the current native preview', async t => {
  const f = await runtime(t);
  const view = (id, itemId) => {
   const page = f.el('section', { id, class: 'page libraryPage' });
   const host = f.el('div', { class: 'itemsContainer' });
   host.innerHTML = libraryCard(itemId, 'Movie');
   const card = host.firstElementChild;
   const art = card.querySelector('.cardContent > .cardImageContainer');
   for (const node of [page, host]) {
    node.getBoundingClientRect = () => ({ left: 0, top: 80, right: 1024, bottom: 768, width: 1024, height: 688 });
    Object.defineProperty(node, 'clientWidth', { value: 1024 });
   }
   card.getBoundingClientRect = art.getBoundingClientRect = () =>
    ({ left: 24, top: 100, right: 200, bottom: 364, width: 176, height: 264 });
   page.append(host);
   return { page, card, art };
  };
  const old = view('moviesPage', 'movie0'), current = view('otherMoviesPage', 'movie1');
  const removalOwner = f.el('div');
  removalOwner.append(old.page);
  f.document.body.append(removalOwner, current.page);
  const shown = (type = 'viewshow') => new f.w.CustomEvent(type, { bubbles: true });
  f.w.location.hash = '#/movies?topParentId=first&mqClassic=1';
  old.page.dispatchEvent(shown());
  assert(f.Pop.root === old.page);
  old.page.dispatchEvent(new f.w.CustomEvent('viewbeforehide', { bubbles: true }));
  if (retirement === 'hidden' || lateEvent === 'viewbeforeshow') old.page.classList.add('hide');
  else removalOwner.addEventListener(lateEvent, () => old.page.remove(), { once: true });

  f.w.location.hash = '#/movies?topParentId=second&mqClassic=1';
  current.page.dispatchEvent(shown());
  await f.flush();
  assert(f.Pop.root === current.page, 'the current native library becomes the preview surface');
  f.LibraryHover.capture([{ ...f.movies[1], Overview: 'Current library movie' }]);
  f.document.elementFromPoint = () => current.art;
  const enter = () => {
   const pointer = new f.w.MouseEvent('pointerover', { bubbles: true, clientX: 50, clientY: 100 });
   Object.defineProperty(pointer, 'pointerType', { value: 'mouse' });
   current.art.dispatchEvent(pointer);
  };
  enter();
  await f.advance(500);
  assert(f.Pop.node?.isConnected && f.Pop.card === current.card, 'the current library card opens its real preview');
  const popup = f.Pop.node;

  if (lateEvent === 'viewbeforeshow') {
   // Capture removal keeps the original path to document before the runtime sees the event.
   f.w.addEventListener(lateEvent, () => old.page.remove(), { capture: true, once: true });
  }
  old.page.dispatchEvent(shown(lateEvent));
  if (retirement === 'detached') assert.equal(old.page.isConnected, false);
  assert(f.Pop.root === current.page, 'the retired view cannot replace the current native library');
  assert(f.Pop.node === popup && popup.isConnected, 'the retired event cannot dismiss the current preview');

  f.Pop.close(true);
  enter();
  await f.advance(500);
  assert(f.Pop.node?.isConnected && f.Pop.card === current.card, 'native pointer dwell still works on the current library');

  if (lateEvent === 'viewbeforeshow') {
   const next = view('cachedMoviesPage', 'movie0');
   next.page.classList.add('hide');
   f.document.body.append(next.page);
   f.w.location.hash = '#/movies?topParentId=cached&mqClassic=1';
   next.page.dispatchEvent(shown('viewbeforeshow'));
   assert.equal(f.Pop.node, null, 'a connected cached library closes the outgoing preview before reveal');
   assert(next.page.classList.contains('mqh-library-page'), 'a connected cached library prepares while still hidden');
   next.page.classList.remove('hide');
   next.page.dispatchEvent(shown());
   assert.equal(f.Pop.root, next.page, 'the revealed cached library owns the preview');
  }
 });
}


for(const route of ['#/home','#/home?mq=latestMovies']) test('F-03 delayed Details viewshow preserves returned Home preview: '+route,async t=>{
 const f=await runtime(t,{home:true});f.w.location.hash=route;
 const home=f.document.getElementById('indexPage'),root=home.querySelector('.mqh-root');
 assert(root);f.Pop.attach(root);
 if(route.includes('?mq=')) { await f.Browse.open('latestMovies');await f.flush();assert(f.Browse.node); }
 const details=f.document.createElement('section');details.id='itemDetailPage';f.document.body.append(details);
 let hides=0;f.Home.hide=()=>hides++;
 details.dispatchEvent(new f.w.Event('viewshow',{bubbles:true}));
 assert.equal(f.Pop.root,root,'late Details event detached the returned Home');assert.equal(hides,0);
 const card=(route.includes('?mq=') ? f.Browse.node : root).querySelector('.mqh-card[data-id]'),art=card.querySelector('.mqh-art');
 let opened=null;f.Pop.open=target=>{opened=target;};f.document.elementFromPoint=()=>art;
 const over=new f.w.MouseEvent('pointerover',{bubbles:true,clientX:50,clientY:50});Object.defineProperty(over,'pointerType',{value:'mouse'});art.dispatchEvent(over);
 await f.advance(500);await f.flush();assert.equal(opened,card,'returned Home still handles real dwell events');
 f.w.location.hash='#/details?id=movie0';details.dispatchEvent(new f.w.Event('viewshow',{bubbles:true}));
 assert.equal(f.Pop.root,null);assert.equal(hides,1,'a current Details event must still hide Home');
});

test('a delayed Details viewshow cannot detach the active library preview',async t=>{
 const f=await runtime(t,{home:true});f.w.location.hash='#/movies?topParentId=movies&mqClassic=1';
 const page=f.document.createElement('section');page.id='moviesPage';page.className='libraryPage';
 page.innerHTML='<div class="itemsContainer"><div class="card" data-id="movie0" data-type="Movie"><div class="cardContent"><div class="cardImageContainer"></div></div></div></div>';
 f.document.body.append(page);const art=page.querySelector('.cardImageContainer'),card=art.closest('.card');
 const details=f.document.createElement('section');details.id='itemDetailPage';f.document.body.append(details);
 let hides=0;f.Home.hide=()=>hides++;
 page.dispatchEvent(new f.w.Event('viewshow',{bubbles:true}));assert.equal(f.Pop.root,page);const before=hides;
 details.dispatchEvent(new f.w.Event('viewshow',{bubbles:true}));assert.equal(f.Pop.root,page);assert.equal(hides,before,'stale Details event changed active surface');
 let opened=null;f.Pop.open=target=>{opened=target;};f.document.elementFromPoint=()=>art;
 const over=new f.w.MouseEvent('pointerover',{bubbles:true,clientX:50,clientY:50});Object.defineProperty(over,'pointerType',{value:'mouse'});art.dispatchEvent(over);await f.advance(500);await f.flush();assert.equal(opened,card,'pointer dwell did not reach the active library card');
 f.w.location.hash='#/details?id=movie0';details.dispatchEvent(new f.w.Event('viewshow',{bubbles:true}));assert.equal(f.Pop.root,null);assert.equal(hides,before+1,'current Details route was ignored');
 f.w.location.hash='#/movies?topParentId=movies&mqClassic=1';page.dispatchEvent(new f.w.Event('viewshow',{bubbles:true}));assert.equal(f.Pop.root,page,'library did not reattach after Details');
});

test('hidden or detached Details events do not detach a preview for a current library',async t=>{
 const f=await runtime(t);f.w.location.hash='#/movies?topParentId=movies&mqClassic=1';
 const page=f.document.createElement('section');page.id='moviesPage';page.className='libraryPage';f.document.body.append(page);page.dispatchEvent(new f.w.Event('viewshow',{bubbles:true}));assert.equal(f.Pop.root,page);
 f.w.location.hash='#/details?id=movie0';
 const hidden=f.document.createElement('section');hidden.id='itemDetailPage';hidden.className='hide';f.document.body.append(hidden);hidden.dispatchEvent(new f.w.Event('viewshow',{bubbles:true}));assert.equal(f.Pop.root,page,'hidden Details event was applied');
 const wrapper=f.document.createElement('div'),detached=f.document.createElement('section');detached.id='itemDetailPage';wrapper.append(detached);f.document.body.append(wrapper);
 // Removing the target during bubbling retains the original event path to document.
 wrapper.addEventListener('viewshow',()=>detached.remove(),{once:true});detached.dispatchEvent(new f.w.Event('viewshow',{bubbles:true}));assert.equal(f.Pop.root,page,'detached Details event was applied');
});

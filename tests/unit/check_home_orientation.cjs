const {test}=require('node:test'),assert=require('node:assert/strict');
const {runtime}=require('../../tools/dom_runtime.cjs');

test('orientation defaults retain existing Velvetfin preferences',async t=>{
 const old={CustomPrefs:{home:'off',motion:'off',unknown:'retained'}};
 const f=await runtime(t,{response:route=>route==='DisplayPreferences/velvetfin'?old:undefined});
 await f.Prefs.load(true);assert.equal(f.Prefs.values.homeOrientation,'vertical');assert.equal(f.Prefs.values.home,'off');
 assert.equal(await f.Prefs.save({motion:'on'}),true);assert.equal(JSON.parse(f.requests.filter(x=>x.route==='save').at(-1).options.data).CustomPrefs.unknown,'retained');
 assert.equal(f.Prefs.sanitize({homeOrientation:'sideways'}).homeOrientation,'vertical');
});

test('orientation and X-Large save independently per account and preserve unrelated keys',async t=>{
 const f=await runtime(t);await f.Prefs.load(true);assert.equal(await f.Prefs.save({homeOrientation:'horizontal',cardSizes:{home:'x-large',browse:'x-large',library:'x-large',seasons:'x-large',episodes:'x-large'}}),true);
 const saved=JSON.parse(f.requests.filter(x=>x.route==='save').at(-1).options.data).CustomPrefs;assert.equal(saved.homeOrientation,'horizontal');assert.deepEqual(Object.values(JSON.parse(saved.cardSizes)),Array(5).fill('x-large'));
 f.setUser('other');await f.Prefs.load(true);assert.equal(f.Prefs.values.homeOrientation,'vertical');assert.equal(Object.keys(f.Prefs.values.cardSizes).length,0);
 assert.equal(await f.Prefs.save({motion:'off'}),true);f.setUser('viewer');await f.Prefs.load(true);assert.equal(f.Prefs.values.homeOrientation,'horizontal');assert.equal(f.Prefs.values.cardSizes.home,'x-large');
});

test('Continue Watching stays landscape with the episode still; other home rows follow orientation and See all stays portrait',async t=>{
 const f=await runtime(t);await f.Prefs.load(true);const item={...f.episode,SeriesPrimaryImageTag:'seriesposter',UserData:{PlaybackPositionTicks:100,PlayedPercentage:25}};
 const src=node=>{const art=node.querySelector('img');assert(art);return art.getAttribute('data-mqh-src')||art.getAttribute('src');};
 for(const orientation of ['vertical','horizontal']){
  f.Prefs.values.homeOrientation=orientation;
  // An episode has only a 16:9 still, so Continue Watching never switches to the series poster.
  const row=f.buildRow('continue','continue','Continue',null,'continue'),skel=f.skeletonRow('continue','landscape'),card=f.cardsFor([item],'continue')[0];
  assert(!row.classList.contains('mqh-row--poster'),orientation);assert(row.classList.contains('mqh-row--landscape'),orientation);assert(!skel.classList.contains('mqh-row--poster'),orientation);
  assert(card.querySelector('.mqh-meta-line'));assert(card.querySelector('.mqh-bar'));assert.equal(card.querySelector('button').getAttribute('data-action'),'resume');
  assert.match(src(card),/Items\/episode\/Images\/Primary/,orientation);assert.doesNotMatch(src(card),/Items\/show0\//,orientation);
  assert.equal(f.buildRow('recent','landscape','Recent',null,'recent').classList.contains('mqh-row--poster'),orientation==='vertical');
  assert.equal(f.skeletonRow('recent','landscape').classList.contains('mqh-row--poster'),orientation==='vertical');
  assert(!f.buildRow('libraries','library','Libraries').classList.contains('mqh-row--poster'));
  for(const key of ['recent','decade:2020','genre:Drama']){const def=f.BROWSE.resolve(key);assert(def);assert.equal(def.kind,'poster');assert.match(src(f.cardsFor([item],def.kind,{poster:true})[0]),/Primary/);}
 }
});

test('the Continue Watching See all page uses a landscape grid with episode stills',async t=>{
 const f=await runtime(t,{home:true});f.Browse.open('continue');await f.flush();
 assert.equal(f.BROWSE.resolve('continue').kind,'continue');
 const grid=f.Browse.node._ui.grid;assert(grid.classList.contains('mqh-grid'));assert(!grid.classList.contains('mqh-grid--poster'));
 assert(!f.Browse.node.querySelector('.mqh-grid--poster'),'no portrait skeleton grid either');
 f.Browse.open('recent');await f.flush();assert(f.Browse.node._ui.grid.classList.contains('mqh-grid--poster'),'other feeds stay portrait');
});

test('failed orientation and size save remains open for retry and retains the draft',async t=>{
 let calls=0,saved;const f=await runtime(t,{home:true});f.client.ajax=async options=>{if(++calls===1)throw Error('offline');saved=JSON.parse(options.data).CustomPrefs;};
 await f.Customize.show();const group=label=>f.document.querySelector('[aria-label="'+label+'"]');
 const choose=(label,value)=>{const node=[...group(label).querySelectorAll('[role="radio"]')].find(x=>x.textContent.trim()===value);assert(node);node.click();};
 choose('Home card orientation','Horizontal');choose('Home cards','X-Large');
 const done=()=>f.document.querySelector('.mqx-done').click();done();await f.flush();
 assert(f.document.querySelector('.mqx-panel'));assert.match(f.document.querySelector('.mqx-service-save-error').textContent,/could not be saved/i);
 assert.equal(f.Prefs.values.homeOrientation,'vertical');assert.equal(group('Home card orientation').querySelector('[aria-checked="true"]').textContent.trim(),'Horizontal');
 done();await f.flush();assert.equal(calls,2);assert.equal(saved.homeOrientation,'horizontal');assert.equal(JSON.parse(saved.cardSizes).home,'x-large');assert(!f.document.querySelector('.mqx-scrim:not(.is-leaving)'));
});

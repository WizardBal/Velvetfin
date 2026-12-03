const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {runtime}=require('../../tools/dom_runtime.cjs');
const {legacyCard}=require('../../tools/fixtures/jellyfin/library-card.cjs');
const upstream=fs.readFileSync(path.join(__dirname,'../../tools/fixtures/jellyfin/items-container.js'),'utf8');
const refresh=upstream.slice(upstream.indexOf('ItemsContainerPrototype.refreshItems = function () {'),upstream.indexOf('ItemsContainerPrototype.notifyRefreshNeeded = function'));
const fetched=upstream.slice(upstream.indexOf('function onDataFetched(result) {'),upstream.indexOf('\nfunction setFocus('));
function nativeRefresh(f){const calls={images:0,intervals:0};const fn=vm.compileFunction('const ItemsContainerPrototype={};\n'+refresh+'\n'+fetched+'\nreturn ItemsContainerPrototype.refreshItems;',['document','imageLoader','setFocus','resetRefreshInterval'],{parsingContext:f.context})(f.document,{lazyChildren(){calls.images++;}},()=>{},()=>{calls.intervals++;});return{fn,calls};}
function fixture(f){f.w.location.hash='#/movies?topParentId=movies&mqClassic=1';const page=f.el('section',{id:'moviesPage',class:'libraryPage'}),container=f.el('div',{class:'itemsContainer'});page.append(container);f.document.body.append(page);const native=items=>legacyCard(items[0].Id,'Movie','/Items/'+items[0].Id+'/Images/Primary?tag=poster');container.getItemsHtml=native;return{page,container,native};}
async function confirmActor(f){await f.Prefs.load();assert(f.Prefs.hasCurrentValues());assert(f.Prefs.sessionLifetime.isActive(f.Prefs.loadedScope));assert(f.Prefs.sessionLifetime.isActive(f.Prefs.themeScope));assert(f.Prefs.themeOn());}
function change(f){f.setUser('other');}
for(const kind of ['user'])test('VF-0220 native library completion cannot capture previous '+kind+' metadata through its renderer after await',async t=>{
 const f=await runtime(t),{page,container,native}=fixture(f),upstream=nativeRefresh(f);let release;
 container.fetchData=()=>new Promise(resolve=>release=resolve);f.LibraryHover.prepare(page);
 const pending=upstream.fn.call(container);change(f);await confirmActor(f);f.LibraryHover.prepare(page);f.LibraryHover.scope();
 const item={...f.movies[0],Id:'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',Overview:'Private old account synopsis'};release({Items:[item]});await pending;
 assert.equal(container.innerHTML,native([item]),'upstream native HTML remains unchanged');assert.equal(upstream.calls.images,1);assert.equal(upstream.calls.intervals,1);
 assert(!f.LibraryHover.lists.has(item.Id),'the old native response cannot become current-account hover metadata');
 f.LibraryHover.prepare(page);
 const current={...f.movies[1],Id:'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',Overview:'Current account synopsis'};container.fetchData=async()=>({Items:[current]});await upstream.fn.call(container);
 assert(f.LibraryHover.lists.has(current.Id),'fresh current-account native rendering still supplies hover metadata');assert(container.innerHTML.includes('data-mqh-landscape-src'));
});
test('VF-0220 a captured native renderer callback is inert for Velvetfin after an actor change',async t=>{
 const f=await runtime(t),{page,container,native}=fixture(f);f.LibraryHover.prepare(page);const previous=container.getItemsHtml;
 f.setUser('other');f.LibraryHover.scope();const item={...f.movies[0],Id:'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'};
 assert.equal(previous.call(container,[item]),native([item]));assert(!f.LibraryHover.lists.has(item.Id));
 await confirmActor(f);f.LibraryHover.prepare(page);
 assert.equal(previous.call(container,[item]),native([item]),'retired callback stays inert after new preferences load');assert(!f.LibraryHover.lists.has(item.Id));
 const current=container.getItemsHtml;assert.notEqual(current,previous);assert(current.call(container,[item]).includes('data-mqh-landscape-src'));
});
test('VF-0220 native fetch wrappers preserve receivers arguments result identity and rejection',async t=>{
 const f=await runtime(t),{page,container}=fixture(f);f.LibraryHover.prepare(page);assert.equal(container.fetchData,undefined);
 const upstream=nativeRefresh(f);await upstream.fn.call(container);assert.equal(upstream.calls.images,0);
 const result={Items:[f.movies[0]]};let calls=0;container.fetchData=function(first,second){assert.equal(this,container);assert.equal(first,'one');assert.equal(second,2);calls++;return Promise.resolve(result);};
 const wrapped=container.fetchData;assert.equal(container.fetchData,wrapped);assert.equal(await wrapped.call(container,'one',2),result);assert.equal(calls,1);
 const failure=Error('native request failed');container.fetchData=()=>Promise.reject(failure);await assert.rejects(container.fetchData(),error=>error===failure);
 container.fetchData=null;assert.equal(container.fetchData,null);
});
for(const result of [null,{},[]])test('VF-0220 native fetch result shapes remain unchanged '+JSON.stringify(result),async t=>{
 const f=await runtime(t),{page,container}=fixture(f);container.fetchData=()=>Promise.resolve(result);f.LibraryHover.prepare(page);assert.equal(await container.fetchData(),result);
});
test('VF-0220 a locked native fetch contract is left untouched',async t=>{
 const f=await runtime(t),{page,container}=fixture(f),original=container.getItemsHtml;const native=()=>Promise.resolve({Items:[]});Object.defineProperty(container,'fetchData',{configurable:false,value:native});
 f.LibraryHover.prepare(page);assert.equal(container.fetchData,native);assert.equal(container.getItemsHtml,original);assert(!f.LibraryHover.containers.has(container));
});
test('VF-0220 current actor native libraries may still prepare artwork before a hidden page is shown',async t=>{
 const f=await runtime(t),{page,container,native}=fixture(f);f.LibraryHover.prepare(page);page.classList.add('hide');const item={...f.movies[0],Id:'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'};
 const html=container.getItemsHtml([item]);assert(html.includes('data-mqh-landscape-src'));assert(f.LibraryHover.lists.has(item.Id));assert.equal(page.classList.contains('hide'),true);
});

const {test}=require('node:test'),assert=require('node:assert/strict');
const {runtime}=require('../../tools/dom_runtime.cjs');

for (const transition of ['hidden', 'reopened', 'unprepared']) {
    test('M-6 a native Details read from a ' + transition + ' view cannot change the current layout', async t => {
        let release, current, calls = 0;
        const held = new Promise(resolve => { release = resolve; });
        t.after(() => release(null));
        const f = await runtime(t, { beforeRun(_window, client, items) {
            current = { ...items[0], BackdropImageTags: ['current-art'] };
            client.getItem = function (uid, id) {
                assert.equal(this, client);
                assert.equal(uid, 'viewer');
                assert.equal(id, 'movie0');
                return ++calls === 1 ? held : Promise.resolve(current);
            };
        } });
        const retired = { ...f.movies[0], BackdropImageTags: [] };
        const page = f.document.querySelector('#itemDetailPage');
        const prepare = () => {
            f.w.history.replaceState(null, '', '#/details?id=movie0');
            page.dispatchEvent(new f.w.CustomEvent('viewbeforeshow', { bubbles: true, detail: { params: { id: 'movie0' } } }));
        };

        if (transition !== 'unprepared') prepare();
        const pending = f.client.getItem('viewer', 'movie0');
        if (transition !== 'unprepared') {
            page.dispatchEvent(new f.w.Event('viewbeforehide', { bubbles: true }));
            page.classList.add('hide');
            f.w.history.replaceState(null, '', '#/home');
        }

        if (transition !== 'hidden') {
            page.classList.remove('hide');
            prepare();
            assert.equal(await f.client.getItem('viewer', 'movie0'), current);
            assert.equal(page._mqDetailItem, current);
            assert(page.classList.contains('mq-detail-hero'));
        }
        const layout = page._mqDetailLayout;
        const item = page._mqDetailItem;
        release(retired);
        assert.equal(await pending, retired, 'Jellyfin still receives its exact response');
        assert(f.UserState.isCurrentRevision(f.stateRequest(retired)), 'the current actor still owns the returned UserData');
        assert.equal(page._mqDetailLayout, layout, 'a retired or unowned read cannot change the retained DOM');
        assert.equal(page._mqDetailItem, item, 'a retired or unowned read cannot replace the prepared metadata');
        assert.equal(page.classList.contains('mq-detail-hero'), transition !== 'hidden');
        assert.equal(calls, transition === 'hidden' ? 1 : 2, 'the guard does not issue a replacement request');
    });
}

function change(f,kind){if(kind==='user')f.setUser('other-viewer');else if(kind==='server')f.client.serverId=()=> 'other-server';else if(kind==='client')f.w.ApiClient={...f.client,getItem:async()=>null};else f.setUser(null);}
function known(f){const page=f.document.querySelector('#itemDetailPage');f.Details.prepare(page,{id:'movie0'});f.Details.apply(f.movies[0]);assert(page._mqDetailLayout);return page;}
function cleared(page,native,ribbonParent){assert.equal(page._mqDetailItem,null,'old metadata must be discarded synchronously');assert.equal(page._mqDetailVideo,false);assert.equal(page._mqDetailLayout,null);assert(!page.classList.contains('mq-detail-known'));assert(!page.classList.contains('mq-detail-hero'));assert.equal(page.querySelector('.detailRibbon'),native);assert.equal(native.parentNode,ribbonParent,'native ribbon must return to its original container');}
for(const kind of ['user','client','server']){
 test('VF-0247 details pending getItem keeps native result but rejects obsolete '+kind+' enhancement',async t=>{
  const f=await runtime(t);let release;f.client.getItem=()=>new Promise(resolve=>release=resolve);const page=f.document.querySelector('#itemDetailPage');f.Details.prepare(page,{id:'movie0'});const waiting=f.client.getItem('viewer','movie0');change(f,kind);f.Details.prepare(page,{id:'movie0'});release(f.movies[0]);assert.equal(await waiting,f.movies[0]);assert(!page._mqDetailItem);assert(!page.classList.contains('mq-detail-known'));
 });
}
for(const [operation,kind] of [['syncLayout','client'],['syncLayout','server'],['syncLayout','signout'],['refreshTheme','server'],['prepare','client'],['prepare','server'],['prepare','signout']]){
 test('VF-0244 details '+operation+' discards cached metadata immediately on '+kind,async t=>{
  const f=await runtime(t),page=f.document.querySelector('#itemDetailPage'),native=page.querySelector('.detailRibbon'),parent=native.parentNode;known(f);change(f,kind);if(operation==='refreshTheme')f.Details.refreshTheme();else if(operation==='prepare')f.Details.prepare(page,{id:'movie0'});else f.Details.syncLayout(page);cleared(page,native,parent);
 });
}
for(const kind of ['server']){
 test('VF-0244 details direct apply cannot use the previous '+kind+' prepared actor',async t=>{
  const f=await runtime(t),page=f.document.querySelector('#itemDetailPage');f.Details.prepare(page,{id:'movie0'});change(f,kind);f.Details.apply(f.movies[0]);assert(!page._mqDetailItem);assert(!page.classList.contains('mq-detail-known'));
 });
}
for(const kind of ['client','server','signout']){
 test('VF-0244 old collection button cannot open prior '+kind+' metadata',async t=>{
  const f=await runtime(t),page=f.document.querySelector('#itemDetailPage'),native=page.querySelector('.detailRibbon'),parent=native.parentNode;known(f);const entry=page._mqDetailLayout.collections[0],button=page.querySelector('[aria-controls="'+entry.panel.id+'"]');change(f,kind);f.Details.openCollection(page,entry.section,button);assert.equal(f.Details.modal,null);cleared(page,native,parent);
 });
 test('VF-0244 old synopsis observer cannot keep prior '+kind+' layout alive',async t=>{
  const f=await runtime(t),page=f.document.querySelector('#itemDetailPage'),native=page.querySelector('.detailRibbon'),parent=native.parentNode;known(f);change(f,kind);page.querySelector('.overview').append(f.document.createTextNode(' late old account text'));await f.flush();cleared(page,native,parent);
 });
}
test('VF-0244 getItem with an explicit different requested user does not authorize current details enhancement',async t=>{
 const f=await runtime(t),page=f.document.querySelector('#itemDetailPage');f.Details.prepare(page,{id:'movie0'});assert.equal(await f.client.getItem('another-user','movie0'),f.movies[0]);assert(!page._mqDetailItem);assert(!page.classList.contains('mq-detail-known'));
});
test('VF-0244 the current owner still receives its native result and theme layout without extra request',async t=>{
 const f=await runtime(t),page=f.document.querySelector('#itemDetailPage');f.Details.prepare(page,{id:'movie0'});assert.equal(await f.client.getItem('viewer','movie0'),f.movies[0]);const record=page._mqDetailLayout;f.Details.refreshTheme();assert.equal(page._mqDetailLayout,record);assert.equal(page._mqDetailItem,f.movies[0]);assert.equal(f.requests.filter(row=>row.route==='Items').length,0);
});
function holdDetailsStyles(f) {
 const link=f.el('link',{id:'velvetfin-details',rel:'stylesheet'});
 const listeners=new Set(),add=link.addEventListener,remove=link.removeEventListener;
 let sheet=null;
 Object.defineProperty(link,'sheet',{get:()=>sheet});
 link.addEventListener=function(type,listener,options){listeners.add(listener);return add.call(this,type,listener,options);};
 link.removeEventListener=function(type,listener,options){listeners.delete(listener);return remove.call(this,type,listener,options);};
 f.document.head.append(link);
 return {link,listeners,deliver(type='load'){
  if(type==='load')sheet={};
  link.dispatchEvent(new f.w.Event(type));
 }};
}

test('T-PERF-1 Details keeps its native layout until its late stylesheet loads', async t => {
 const f=await runtime(t),page=f.document.querySelector('#itemDetailPage'),item=f.movies[0],pending=holdDetailsStyles(f);
 const ribbon=page.querySelector('.detailRibbon'),nativeParent=ribbon.parentNode;
 f.Details.prepare(page,{id:item.Id});
 f.Details.apply(item);
 assert.equal(page._mqDetailItem,item,'item metadata stays available while the stylesheet loads');
 assert(!page.classList.contains('mq-detail-layout'),'the unloaded stylesheet must not leave moved native controls');
 assert.equal(ribbon.parentNode,nativeParent);
 f.Details.syncLayout(page);
 assert.equal(pending.listeners.size,2,'reapplying the same view does not duplicate stylesheet callbacks');
 pending.deliver();
 assert.equal(pending.listeners.size,0);
 assert(page.classList.contains('mq-detail-layout'),'the same Details page adopts the layout on load');
 assert.equal(ribbon.closest('.mq-detail-intro')!==null,true);
 assert.match(page._mqDetailLayout.background.style.backgroundImage,/Backdrop/i);
});
for(const completion of ['hide','error'])test('T-PERF-1 Details drops the stylesheet wait on '+completion,async t=>{
 const f=await runtime(t),page=f.document.querySelector('#itemDetailPage'),item=f.movies[0],pending=holdDetailsStyles(f);
 f.Details.prepare(page,{id:item.Id});
 f.Details.apply(item);
 assert.equal(pending.listeners.size,2);
 if(completion==='hide')f.Details.hide(page);
 else pending.deliver('error');
 assert.equal(pending.listeners.size,0,'no stylesheet callback remains after retirement or failure');
 pending.deliver();
 assert(!page.classList.contains('mq-detail-layout'),'a late delivery does not promote the retired or failed wait');
 f.Details.prepare(page,{id:item.Id});
 f.Details.apply(item);
 assert(page.classList.contains('mq-detail-layout'),'a new visit uses the already available stylesheet');
});
test('T-PERF-1 a late Details stylesheet respects a look opt-out during download',async t=>{
 const f=await runtime(t),page=f.document.querySelector('#itemDetailPage'),item=f.movies[0],pending=holdDetailsStyles(f);
 f.w.history.replaceState(null,'','#/details?id=movie0');
 f.Details.prepare(page,{id:item.Id});
 f.Details.apply(item);
 assert.equal(pending.listeners.size,2);
 assert.equal(await f.Prefs.save({theme:'off'}),true);
 assert.equal(pending.link.disabled,true);
 pending.deliver();
 assert.equal(pending.listeners.size,0);
 assert(!page.classList.contains('mq-detail-layout'));
 assert.equal(await f.Prefs.save({theme:'on'}),true);
 assert(page.classList.contains('mq-detail-layout'),'opting in reuses the loaded stylesheet');
});
for (const retire of ['hide', 'abort']) test(`M-4 a retained Details page rejects metadata after ${retire}`, async t => {
 const f = await runtime(t), page = known(f), original = page._mqDetailItem;
 const backdrop = page._mqDetailLayout.background;
 const initialArtwork = backdrop.style.backgroundImage;
 const late = { ...original, BackdropImageTags: ['replacement-after-hide'] };
 if (retire === 'hide') f.Details.hide(page);
 else f.Details.lifetime.abort();
 assert(page.isConnected, 'Jellyfin retains the old page for Back');
 f.Details.apply(late);
 assert.equal(page._mqDetailItem === original, true, 'a retired view cannot accept a same-title reply');
 assert.equal(backdrop.style.backgroundImage, initialArtwork);

 f.Details.prepare(page, { id: original.Id });
 f.Details.apply(late);
 assert.equal(page._mqDetailItem === late, true);
 assert.match(backdrop.style.backgroundImage, /replacement-after-hide/);
});
test('Details reuses a cached numeric item ID and requests its native backdrop',async t=>{
 const f=await runtime(t),page=f.document.querySelector('#itemDetailPage');
 const item={...f.movies[0],Id:417,BackdropImageTags:['cached-backdrop']};
 const getUrl=f.client.getUrl,artwork=[];
 f.client.getUrl=function(path,params){
  if(path.includes('/Images/Backdrop'))artwork.push({receiver:this,path,params});
  return getUrl.call(this,path,params);
 };
 f.remember(item);
 f.Details.prepare(page,{id:'417'});
 assert.equal(page._mqDetailItem,item);
 assert.equal(item.Id,417);
 assert(page.classList.contains('mq-detail-hero'));
 assert.equal(artwork.length,1);
 assert.equal(artwork[0].receiver,f.client);
 assert.equal(artwork[0].path,'Items/417/Images/Backdrop');
 assert.equal(artwork[0].params.tag,'cached-backdrop');
});
test('Details watches a copied native method through the replacement client and preserves every argument',async t=>{
 const f=await runtime(t),page=f.document.querySelector('#itemDetailPage'),calls=[],extra={include:'artwork'};
 const original=function (...args){calls.push({receiver:this,args});return Promise.resolve(f.movies[0]);};
 f.client.getItem=original;
 f.Details.prepare(page,{id:'movie0'});
 const retired=f.client.getItem;
 const replacement={...f.client};
 f.w.ApiClient=replacement;
 f.Details.prepare(page,{id:'movie0'});
 assert.equal(f.client.getItem,original,'old client restores its exact method');
 assert.notEqual(replacement.getItem,retired);
 assert.equal(await replacement.getItem('viewer','movie0',extra),f.movies[0]);
 assert.equal(calls.length,1);
 assert.equal(calls[0].receiver,replacement);
 assert.deepEqual(calls[0].args,['viewer','movie0',extra]);
 assert.equal(calls[0].args[2],extra);
 assert.equal(page._mqDetailItem,f.movies[0]);
 f.w.ApiClient=f.client;
 f.Details.prepare(page,{id:'movie0'});
 assert.equal(replacement.getItem,original,'replacement also restores the original method after retirement');
});
test('VF-0244 details without an authenticated prepared actor never adopts metadata or opens a collection',async t=>{
 const f=await runtime(t),page=f.document.querySelector('#itemDetailPage');f.Details.apply(f.movies[0]);assert(!page._mqDetailItem);f.setUser(null);f.Details.prepare(page,{id:'movie0'});f.Details.apply(f.movies[0]);assert(!page._mqDetailItem);f.Details.openCollection(page,page.querySelector('.overview'),page.querySelector('button'));assert.equal(f.Details.modal,null);f.Details.prepare(page,{id:'movie0'});f.Details.syncLayout(page);assert.equal(page._mqDetailActor,null);assert(!page._mqDetailItem);
});
test('VF-0244 a stale logo mutation restores native details without restyling prior-account artwork',async t=>{
 const f=await runtime(t),page=f.document.querySelector('#itemDetailPage'),native=page.querySelector('.detailRibbon'),parent=native.parentNode;known(f);change(f,'server');page.querySelector('.detailLogo').style.backgroundImage='url(/late-old-artwork)';await f.flush();cleared(page,native,parent);
});

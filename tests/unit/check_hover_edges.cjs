const {test}=require('node:test'),assert=require('node:assert/strict');const {runtime}=require('../../tools/dom_runtime.cjs');
const {card:libraryCard,legacyCard}=require('../../tools/fixtures/jellyfin/library-card.cjs');
const event=(f,node,type,props={})=>{const e=new f.w.Event(type,{bubbles:true,cancelable:true});if(type.startsWith('pointer'))e.pointerType='mouse';Object.assign(e,props);node.dispatchEvent(e);return e;};
async function fixture(t){const f=await runtime(t);f.w.location.hash='#/movies?topParentId=movies&mqClassic=1';const page=f.el('div',{id:'moviesPage',class:'libraryPage page'}),host=f.el('div',{class:'itemsContainer'});page.append(host);f.document.body.append(page);f.LibraryHover.prepare(page);f.Pop.attach(page);host.innerHTML=libraryCard('movie0','Movie');const card=host.firstElementChild;f.LibraryHover.capture(f.movies);f.document.elementFromPoint=()=>card;f.Pop.pointer={x:200,y:200};return {...f,page,host,card};}
test('library capture is bounded, rejects incomplete identities and reflects native live user-state buttons',async t=>{
 const f=await fixture(t);f.LibraryHover.capture([null,{},...Array.from({length:1001},(_,i)=>({Id:'bounded'+i}))]);assert.equal(f.LibraryHover.lists.size,1000);assert(!f.LibraryHover.lists.has('bounded0'));
 f.LibraryHover.capture([f.movies[0]]);for(const [is,attr]of [['emby-playstatebutton','data-played'],['emby-ratingbutton','data-isfavorite']]){const button=f.el('button',{is,[attr]:'true'});f.card.append(button);}const item=f.LibraryHover.peek(f.card);assert(item.UserData.Played);assert(item.UserData.IsFavorite);
 f.setUser(null);assert.equal(f.LibraryHover.peek(f.card),null);assert.equal(await f.LibraryHover.load(f.card),null);f.w.ApiClient=null;assert.equal(await f.LibraryHover.load(f.card),null);assert.equal(f.Pop.cardFor(null),null);assert.equal(f.Pop.cardFor({}),null);
});
test('M-5 native controls only change the preview for their own library card', async t => {
    const f = await fixture(t);
    const item = { ...f.movies[0], Overview: '', UserData: { Played: false, IsFavorite: true } };
    f.client.getItems = async () => ({ Items: [item] });
    f.UserState.watchLists(f.client);
    const { Items: [native] } = await f.client.getItems('viewer', {});
    const token = f.stateRequest(native);
    assert(token);
    f.LibraryHover.capture([native]);

    const snapshot = f.LibraryHover.lists.get(item.Id);
    const played = f.el('button', { is: 'emby-playstatebutton', 'data-played': 'true' });
    const favorite = f.el('button', { is: 'emby-ratingbutton', 'data-isfavorite': 'false' });
    f.card.append(played, favorite);
    const first = f.LibraryHover.peek(f.card);
    assert.equal(first.UserData.Played, true);
    assert.equal(first.UserData.IsFavorite, false);
    assert.equal(f.stateRequest(first), token);

    f.host.insertAdjacentHTML('beforeend', libraryCard(item.Id, item.Type));
    const otherCard = f.host.lastElementChild;
    otherCard.append(f.el('button', { is: 'emby-playstatebutton' }));
    const second = f.LibraryHover.peek(otherCard);
    assert.equal(second.UserData.Played, false, 'a different card must not inherit the first card’s watched value');
    assert.equal(second.UserData.IsFavorite, true, 'absent native controls keep the captured favorite value');
    assert.notEqual(second, snapshot);
    assert.notEqual(second.UserData, snapshot.UserData);
    assert.deepEqual(Object.getOwnPropertyDescriptor(second.UserData, '__mqUnknown'),
        Object.getOwnPropertyDescriptor(snapshot.UserData, '__mqUnknown'));

    let metadataReads = 0;
    f.client.getItem = async () => { metadataReads++; return native; };
    assert.equal(await f.LibraryHover.load(otherCard), snapshot, 'complete cached metadata preserves its identity');
    assert.equal(metadataReads, 0, 'cached enrichment does not read the item again');
    assert.equal(snapshot.UserData.Played, false);
    assert.equal(snapshot.UserData.IsFavorite, true);
});
test('card transforms preserve unrecognized image identities and safe no-art fallbacks',async t=>{
 const f=await fixture(t);const html=id=>legacyCard(id,'Movie','/Items/'+id+'/Images/Primary');
 for(const [markup,items]of [[html('other'),[f.movies[0]]],[html('empty'),[{Id:'empty',Type:'Movie'}]],[libraryCard(f.movies[0].Id,'Movie'),[f.movies[0]]]]){const output=f.LibraryHover.cardsHtml(markup,items);assert(!output.includes('data-mqh-native-src'));}
 const container=f.el('div',{class:'itemsContainer'});Object.defineProperty(container,'getItemsHtml',{configurable:false,value:()=>''});f.page.append(container);f.LibraryHover.prepare(f.page);assert(!f.LibraryHover.containers.has(container));f.LibraryHover.prepare(f.document.body);
 f.host.insertAdjacentHTML('beforeend',legacyCard('movie1','Movie','/wide'));const image=f.host.querySelector('a.cardImageContainer.lazy');image.setAttribute('data-mqh-native-src','/native');image.setAttribute('data-mqh-landscape-src','/wide');f.LibraryHover.syncArtwork(f.page,true);assert.equal(image.dataset.src,'/wide');image.removeAttribute('data-mqh-landscape-src');f.LibraryHover.syncArtwork(f.page,true);assert.equal(image.dataset.src,'/wide');
 f.Prefs.values.theme='off';f.LibraryHover.refresh();assert.equal(f.Pop.root,null);f.Prefs.values.theme='on';f.LibraryHover.refresh();assert.equal(f.Pop.root,f.page);
});
test('home preview opens through pointer dwell, closes on leaving and keeps focus-safe menu anchors',async t=>{
 const f=await runtime(t,{home:true});const card=f.document.querySelector('.mqh-card[data-id]');assert(card);f.document.elementFromPoint=()=>card;const props={pointerType:'mouse',clientX:100,clientY:100};event(f,card,'pointerover',props);await f.advance(480);assert(f.Pop.node);const popup=f.Pop.node;
 event(f,card,'pointerover',props);assert.equal(f.Pop.node,popup);event(f,popup,'pointerenter');event(f,card,'pointerout',{relatedTarget:card.querySelector('a')});assert.equal(f.Pop.node,popup);event(f,card,'pointerout',{relatedTarget:popup});assert.equal(f.Pop.node,popup);event(f,popup,'pointerleave',{relatedTarget:card});assert.equal(f.Pop.node,popup);
 event(f,card,'pointerout',{relatedTarget:f.Home.root});await f.advance(120);assert.equal(f.Pop.node,null);assert(popup.classList.contains('is-leaving'));await f.advance(170);assert(!popup.isConnected);
 f.Pop.open(card);assert(f.Pop.node);event(f,f.Home.root,'pointermove',props);await f.advance(120);assert.equal(f.Pop.node,null);
});
test('native preview keeps metadata, progress, badges and watched counts synchronized without replacing controls',async t=>{
 const f=await fixture(t);const item={...f.movies[0],OfficialRating:'PG',Genres:['Drama','Mystery'],Overview:'A description',UserData:{PlaybackPositionTicks:600000000,UnplayedItemCount:4,Played:false}};
 f.UserState.set(item,item.UserData);f.card.append(f.el('span',{class:'countIndicator',text:'4'}),f.el('span',{class:'playedIndicator',text:'✓'}));const node=f.Pop.show(f.card,item,true);assert(node);assert(!node.querySelector('.has-logo'));assert.equal(node.querySelector('.mqh-pop-title')?.textContent,item.Name);assert(node.querySelector('.has-progress'));const play=node.querySelector('[data-action="resume"]');f.Pop.updateInfo(node,{...item,Genres:['Comedy'],Overview:'Updated'});assert.equal(node.querySelector('.mqh-pop-overview').textContent,'Updated');assert.equal(node.querySelector('.mqh-pop-genres').textContent,'Comedy');assert.equal(node.querySelector('[data-action="resume"]'),play);
 f.client.markPlayed=async()=>({UnplayedItemCount:0});node.querySelector('.mqh-watched').click();await f.flush();assert(node.querySelector('.mqh-native-count').hidden);assert(!node.querySelector('.mqh-native-watched').hidden);
 f.client.markUnplayed=async()=>({UnplayedItemCount:3});node.querySelector('.mqh-watched').click();await f.flush();assert.equal(node.querySelector('.mqh-native-count').textContent,'3');assert(!node.querySelector('.mqh-native-count').hidden);assert(node.querySelector('.mqh-native-watched').hidden);f.Pop.updateInfo(node,{Id:item.Id});assert(node.querySelector('.mqh-pop-genres').hidden);
});
for (const nativeRemoval of [true, false]) test(`M-4 a ${nativeRemoval ? 'detached' : 'closing'} native preview ignores metadata that can still enrich its successor`, async t => {
    const f = await fixture(t);
    f.REDUCED_MOTION.matches = false;
    const snapshot = { ...f.movies[0] };
    delete snapshot.Overview;
    f.LibraryHover.capture([snapshot]);
    const getItem = f.client.getItem;
    let finish, reads = 0;
    f.client.getItem = (user, id) => {
        if (id !== snapshot.Id) return getItem(user, id);
        reads++;
        return new Promise(resolve => { finish = resolve; });
    };

    const retired = f.Pop.open(f.card);
    assert(retired?.isConnected, 'the cached snapshot opens while its metadata is pending');
    const retiredOverview = retired.querySelector('.mqh-pop-overview');
    assert.equal(retiredOverview.textContent, '');
    if (nativeRemoval) {
        retired.remove();
        assert.equal(f.Pop.node === retired, true, 'native removal can precede the preview watcher');
    } else {
        f.Pop.close();
        assert.equal(retired.isConnected, true, 'the outgoing animation is still mounted');
        assert.equal(f.Pop.node, null);
    }

    const pageKey = f.Pop.pageKey;
    let routeReads = 0;
    f.Pop.pageKey = () => { routeReads++; return pageKey(); };

    await f.flush();
    assert.equal(reads, 1);
    finish({ ...snapshot, Overview: 'The shared synopsis' });
    await f.flush();
    assert.equal(retiredOverview.textContent, '', 'a removed popup must never be enriched');
    assert.equal(routeReads, 0, 'a retired popup no longer inspects the current route when metadata arrives');

    const current = f.Pop.open(f.card);
    assert(current?.isConnected);
    await f.flush();
    assert.equal(current.querySelector('.mqh-pop-overview').textContent, 'The shared synopsis');
    assert.equal(reads, 1, 'the next preview can reuse the actor-owned response');
});
test('favorite failures roll back state and repeated clicks share the pending save',async t=>{
 const f=await runtime(t);const item={Id:'favorite',Name:'Favorite',UserData:{IsFavorite:false}};const button=f.favButton(item,'favorite',true,false);f.document.body.append(button);f.client.ajax=async()=>{throw Error('offline');};button.click();await f.flush();assert.equal(item.UserData.IsFavorite,false);assert.equal(button.getAttribute('aria-pressed'),'false');
 let complete;f.client.ajax=()=>new Promise(resolve=>complete=resolve);button.click();event(f,button,'click');assert(button.disabled);complete({});await f.flush();assert.equal(button.getAttribute('aria-pressed'),'true');button.click();complete({});await f.flush();assert.equal(item.UserData.IsFavorite,false);
});
test('M-4 a leaving preview cannot submit Favorite or Watched writes', async t => {
    const f = await fixture(t);
    const item = f.movies[0];
    f.UserState.set(item, { IsFavorite: false, Played: false });
    const popup = f.Pop.open(f.card);
    assert(popup?.isConnected);
    await f.flush();
    let favorites = 0;
    let watched = 0;
    f.client.ajax = async () => { favorites++; };
    f.client.markPlayed = async () => { watched++; return { Played: true }; };

    f.Pop.close();
    assert(popup.isConnected && popup.classList.contains('is-leaving'), 'the transition still displays the retired DOM');
    popup.querySelector('[aria-label="Favorites"]').click();
    popup.querySelector('.mqh-watched').click();
    await f.flush();
    assert.equal(favorites, 0, 'the leaving Favorite control cannot save');
    assert.equal(watched, 0, 'the leaving Watched control cannot save');

    const current = f.Pop.open(f.card);
    assert(current?.isConnected);
    await f.flush();
    current.querySelector('[aria-label="Favorites"]').click();
    current.querySelector('.mqh-watched').click();
    await f.flush();
    assert.equal(favorites, 1);
    assert.equal(watched, 1);
});

test('M-4 a leaving preview releases its pending artwork callbacks', async t => {
    const f = await fixture(t);
    f.LibraryHover.capture([{ ...f.movies[0], ImageTags: { Logo: 'logo' } }]);
    const popup = f.Pop.open(f.card);
    assert(popup?.isConnected);
    const art = popup.querySelector('.mqh-art');
    const backdrop = art.querySelector('img:not(.mqh-art-logo)');
    const logo = art.querySelector('.mqh-art-logo');
    assert(backdrop?.getAttribute('src') && logo?.getAttribute('src'));

    f.Pop.close();
    assert(popup.isConnected && popup.classList.contains('is-leaving'));
    const retiredImage = f.img(backdrop.getAttribute('src'), 'mqh-img', '', popup._mqContentLifetime.signal);
    assert(!retiredImage.hasAttribute('src'), 'a retired lifetime cannot start a new image');
    event(f, backdrop, 'load');
    event(f, logo, 'error');
    assert(!backdrop.classList.contains('is-loaded'), 'a late load cannot paint the leaving preview');
    assert.equal(art.querySelector('.mqh-art-logo'), logo, 'a late error cannot replace the leaving artwork');

    const current = f.Pop.open(f.card);
    assert(current?.isConnected);
    const currentBackdrop = current.querySelector('.mqh-art img:not(.mqh-art-logo)');
    const removals = [], remove = currentBackdrop.removeEventListener;
    currentBackdrop.removeEventListener = function(type, ...args) {
        removals.push(type);
        return remove.call(this, type, ...args);
    };
    event(f, currentBackdrop, 'load');
    event(f, current.querySelector('.mqh-art-logo'), 'error');
    assert(currentBackdrop.classList.contains('is-loaded'));
    assert.equal(current.querySelector('.mqh-art-text').textContent, f.movies[0].Name);
    f.Pop.close(true);
    assert.deepEqual(removals, ['load', 'error'], 'settled artwork no longer needs retirement');
});

for (const [field, makeButton, method, attribute, inactive] of [
    ['IsFavorite', (f, item) => f.favButton(item, 'favorite', true, false), 'ajax', 'aria-pressed', 'false'],
    ['Played', (f, item) => f.watchedButton(item), 'markPlayed', 'aria-label', 'Mark as watched']
]) test(`M-4 ${field} controls stop waiting for a native write on sign-out`, async t => {
    const f = await runtime(t);
    const item = { Id: 'pending-title', Name: 'Title', UserData: { IsFavorite: false, Played: false } };
    const button = makeButton(f, item);
    f.document.body.append(button);
    let finish;
    let calls = 0;
    f.client[method] = () => {
        calls++;
        return new Promise(resolve => { finish = resolve; });
    };
    button.click();
    assert.equal(calls, 1);
    assert.equal(button.disabled, true);

    f.setUser(null);
    f.w.dispatchEvent(new f.w.Event('hashchange'));
    await f.flush();
    assert.equal(button.disabled, false, 'sign-out releases the control while the native request is unresolved');

    f.setUser('other');
    f.w.dispatchEvent(new f.w.Event('hashchange'));
    await f.flush();
    const currentItem = { ...item, UserData: { IsFavorite: false, Played: false } };
    f.client.getItem = async (user, id) => user === 'other' && id === item.Id ? currentItem : null;
    const replacement = makeButton(f, currentItem);
    f.document.body.append(replacement);
    await f.flush();
    assert.equal(replacement.getAttribute(attribute), inactive);
    finish({ [field]: true });
    await f.flush();
    assert.equal(replacement.getAttribute(attribute), inactive, 'the previous response cannot repaint this account');
});
test('stale hover roots ignore pointer and context events; missing or offscreen cards never create a preview',async t=>{
 const f=await fixture(t);const old=f.page;const newPage=f.el('div',{class:'libraryPage page'});f.document.body.append(newPage);f.Pop.attach(newPage);for(const type of ['pointerover','pointerout','contextmenu'])event(f,old,type,{pointerType:'mouse'});assert.equal(f.Pop.node,null);event(f,newPage,'contextmenu');
 assert.equal(f.Pop.show(f.card,f.movies[0],true),null);f.Pop.attach(f.page);const orphan=f.el('div',{class:'card','data-id':'movie0','data-type':'Movie'});f.page.append(orphan);assert.equal(f.Pop.show(orphan,f.movies[0],true),null);
 f.card.querySelector('.cardContent > .cardImageContainer').getBoundingClientRect=()=>({left:-300,right:-1,width:300,top:100,height:169});assert.equal(f.Pop.show(f.card,f.movies[0],true),undefined);f.card.remove();assert.equal(f.Pop.show(f.card,f.movies[0],true),null);
 f.Pop.open(f.el('div',{class:'mqh-card','data-id':'missing'}));assert.equal(f.Pop.node,null);f.Pop.root=null;f.Pop.open(f.el('div',{class:'mqh-card','data-id':'movie0'}));assert.equal(f.Pop.node,null);
});
test('pending dwell cancels after hidden tabs, removed roots or movement onto empty space',async t=>{
 const f=await fixture(t);f.Pop.queueHover(f.card);f.Pop.scrolling=true;await f.advance(480);assert.equal(f.Pop.node,null);f.Pop.scrolling=false;
 f.Pop.queueHover(f.card);f.Pop.root=null;await f.advance(480);assert.equal(f.Pop.node,null);f.Pop.attach(f.page);f.Pop.queueHover(f.card);f.Pop.pointer=null;await f.advance(480);assert.equal(f.Pop.node,null);
 f.Pop.pointer={x:200,y:200};f.Pop.open(f.card);await f.flush();assert(f.Pop.node);f.Pop.queueHover(f.page);await f.advance(120);assert.equal(f.Pop.node,null);f.Pop.holdForMenu();assert.equal(f.Pop.menu,null);
});
test('menu dismissal releases detached card anchors and stale navigation timers safely',async t=>{
 const f=await fixture(t);f.Pop.show(f.card,f.movies[0],true);f.Pop.holdForMenu();const dialog=f.el('div',{class:'actionSheet'});f.document.body.append(dialog);event(f,dialog,'open');f.card.remove();event(f,dialog,'close');assert.equal(f.Pop.node,null);assert.equal(f.Pop.menu,null);
 f.Pop.watchNavigation();await f.advance(100);assert.equal(f.Pop.navigationTimer,null);
});
test('F-04 preview avoids duplicate title overlays on posters and thumbs while always showing localized body titles', async t => {
    const f = await fixture(t);
    const assertArt = (node, { logo = false, text = false, body }) => {
        const art = node.querySelector('.mqh-art');
        assert.equal(art.classList.contains('has-logo'), logo);
        assert.equal(Boolean(art.querySelector('.mqh-art-logo')), logo);
        assert.equal(art.classList.contains('has-text'), text);
        assert.equal(Boolean(art.querySelector('.mqh-art-text')), text);
        assert.equal(node.querySelector('.mqh-pop-title')?.textContent, body);
    };

    const portraitMovie = { Id: 'mov-portrait', Name: 'Localized Movie', Type: 'Movie', ImageTags: { Primary: 'p1', Logo: 'l1' }, BackdropImageTags: ['b1'], UserData: {} };
    assertArt(f.Pop.build(portraitMovie, null, true), { logo: false, text: false, body: 'Localized Movie' });

    const thumbMovie = { Id: 'mov-thumb', Name: 'Thumb Movie', Type: 'Movie', ImageTags: { Thumb: 't1', Logo: 'l2' }, UserData: {} };
    assertArt(f.Pop.build(thumbMovie, null, false), { logo: false, text: false, body: 'Thumb Movie' });

    const primaryOnlyMovie = { Id: 'mov-prim', Name: 'Poster Fallback Movie', Type: 'Movie', ImageTags: { Primary: 'p2', Logo: 'l3' }, UserData: {} };
    assertArt(f.Pop.build(primaryOnlyMovie, null, false), { logo: false, text: false, body: 'Poster Fallback Movie' });

    const backdropWithLogo = { Id: 'mov-bd-logo', Name: 'Foreign Anime Title', Type: 'Movie', ImageTags: { Logo: 'l4' }, BackdropImageTags: ['b4'], UserData: {} };
    assertArt(f.Pop.build(backdropWithLogo, null, false), { logo: true, text: false, body: 'Foreign Anime Title' });

    const backdropNoLogo = { Id: 'mov-bd-plain', Name: 'Backdrop Movie', Type: 'Movie', ImageTags: {}, BackdropImageTags: ['b5'], UserData: {} };
    assertArt(f.Pop.build(backdropNoLogo, null, false), { logo: false, text: false, body: 'Backdrop Movie' });

    const epPortraitSeries = { Id: 'ep-series-poster', Name: 'Pilot', SeriesName: 'Anime Show', SeriesId: 'ser-1', SeriesPrimaryImageTag: 'sp1', Type: 'Episode', ParentIndexNumber: 1, IndexNumber: 1, ImageTags: { Primary: 'ep1' }, ParentLogoItemId: 'ser-1', ParentLogoImageTag: 'pl1', UserData: {} };
    assertArt(f.Pop.build(epPortraitSeries, null, true), { logo: false, text: false, body: 'Anime Show · Pilot' });

    const epStill = { Id: 'ep-still', Name: 'Second Episode', SeriesName: 'Show Two', SeriesId: 'ser-2', Type: 'Episode', ParentIndexNumber: 1, IndexNumber: 2, ImageTags: { Primary: 'ep2' }, ParentLogoItemId: 'ser-2', ParentLogoImageTag: 'pl2', UserData: {} };
    assertArt(f.Pop.build(epStill, null, false), { logo: true, text: false, body: 'Show Two · Second Episode' });
    assertArt(f.Pop.build(epStill, null, true), { logo: true, text: false, body: 'Show Two · Second Episode' });
    assertArt(f.Pop.build(epStill, f.card, false), { logo: true, text: false, body: 'Show Two · Second Episode' });

    const epParentThumb = { Id: 'ep-thumb', Name: 'Clip Show', SeriesName: 'Show Three', SeriesId: 'ser-3', Type: 'Episode', ParentThumbItemId: 'ser-3', ParentThumbImageTag: 'pt3', ParentLogoItemId: 'ser-3', ParentLogoImageTag: 'pl3', UserData: {} };
    assertArt(f.Pop.build(epParentThumb, null, false), { logo: false, text: false, body: 'Show Three · Clip Show' });

    const epNoSeries = { Id: 'ep-solo', Name: 'Standalone Special', Type: 'Episode', ImageTags: {}, UserData: {} };
    assertArt(f.Pop.build(epNoSeries, null, false), { logo: false, text: true, body: 'Standalone Special' });

    const epSameName = { Id: 'ep-same', Name: 'Duplicate Name', SeriesName: 'Duplicate Name', Type: 'Episode', ImageTags: { Primary: 'ep5' }, UserData: {} };
    assertArt(f.Pop.build(epSameName, null, false), { logo: false, text: false, body: 'Duplicate Name' });

    const bareMovie = { Id: 'mov-bare', Name: 'Imageless Film', Type: 'Movie', ImageTags: {}, UserData: {} };
    assertArt(f.Pop.build(bareMovie, null, false), { logo: false, text: true, body: 'Imageless Film' });
});
test('P-2 portrait and native library previews stay compact on 1080p and 768p viewports while still expanding above source cards', async t => {
    const f = await fixture(t);
    const widthOf = node => parseFloat(node.style.getPropertyValue('--pop-w'));
    const home = f.el('div', { class: 'mqh-root' });
    const posterRow = f.el('div', { class: 'mqh-row mqh-row--poster' });
    const landscapeRow = f.el('div', { class: 'mqh-row mqh-row--landscape' });
    const makeHomeCard = (id, width, height) => {
        const card = f.el('div', { class: 'mqh-card', 'data-id': id });
        const art = f.el('div', { class: 'mqh-art' });
        art.getBoundingClientRect = () => ({ left: 100, right: 100 + width, top: 100, bottom: 100 + height, width, height });
        card.append(art);
        return card;
    };
    const posterCard = makeHomeCard('movie0', 215, 323);
    const smallPosterCard = makeHomeCard('movie1', 170, 255);
    const landscapeCard = makeHomeCard('movie2', 240, 135);
    posterRow.append(posterCard, smallPosterCard);
    landscapeRow.append(landscapeCard);
    home.append(posterRow, landscapeRow);
    f.document.body.append(home);

    const setViewport = (width, height) => {
        f.w.innerWidth = width;
        f.w.innerHeight = height;
    };

    f.Pop.attach(home);
    setViewport(1920, 940);
    const desktopPortrait = f.Pop.show(posterCard, f.movies[0], false);
    assert(widthOf(desktopPortrait) > 215 && widthOf(desktopPortrait) <= 290, `desktop portrait width ${desktopPortrait.style.getPropertyValue('--pop-w')}`);

    const desktopLandscape = f.Pop.show(landscapeCard, f.movies[2], false);
    assert.equal(widthOf(desktopLandscape), 360);

    setViewport(1366, 650);
    const laptopPortrait = f.Pop.show(smallPosterCard, f.movies[1], false);
    assert(widthOf(laptopPortrait) > 170 && widthOf(laptopPortrait) <= 265, `laptop portrait width ${laptopPortrait.style.getPropertyValue('--pop-w')}`);

    f.Pop.attach(f.page);
    setViewport(1000, 720);
    f.card.querySelector('.cardContent > .cardImageContainer').getBoundingClientRect = () => ({ left: 100, right: 340, top: 100, bottom: 460, width: 240, height: 360 });
    const nativePreview = f.Pop.show(f.card, f.movies[0], true);
    assert(widthOf(nativePreview) > 240 && widthOf(nativePreview) <= 305, `native preview width ${nativePreview.style.getPropertyValue('--pop-w')}`);
});

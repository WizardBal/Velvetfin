/* Real Jellyfin season renderer + listview HTML + production Velvetfin wiring/CSS.
   Only API, media-info, translation and router services are test boundaries. */
const testQuery = new URLSearchParams(location.search);
const episodeCount = Number(testQuery.get('count') || 10);
const mobile = document.documentElement.classList.contains('layout-mobile');
const tv = document.documentElement.classList.contains('layout-tv');
const escapeText = value => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const episodeItems = Array.from({length:episodeCount},(_,i)=>({
    Id:'episode'+i,ServerId:'server',Type:'Episode',MediaType:'Video',SeriesId:'series',
    ParentIndexNumber:i===0?0:1,IndexNumber:i+1,IsFolder:false,
    Name:i===1?'A very long episode title 日本語 العربية '.repeat(3):'Episode '+(i+1)+' — A new adventure',
    Overview:'A full episode synopsis which should not obscure its title or native controls.',
    ImageTags:i===2?{}:{Primary:'still'},RunTimeTicks:14400000000,
    UserData:{Played:i%3===0,IsFavorite:i%4===0,PlaybackPositionTicks:i%2?3000000000:0}
}));
const seasonItem={Id:'season',Type:'Season',Name:'Season 1',SeriesName:'Season regression',SeriesId:'series',ServerId:'server',ParentBackdropItemId:'series',ParentBackdropImageTags:['art']};
const routes=[],sheets=[],requests=[];
let deliverEpisodes;
ApiClient.getEpisodes=(id,options)=>{requests.push({kind:'episodes',id,options});return new Promise(resolve=>{deliverEpisodes=resolve;});};
ApiClient.getScaledImageUrl=()=> 'backdrop.svg';
ApiClient.getItem=async(_,id)=> id==='season'?seasonItem:episodeItems.find(item=>item.Id===id);
ApiClient.getCurrentUser=async()=>({Id:'viewer',Policy:{IsAdministrator:false}});
const enums=new Proxy({}, {get:(_,key)=>key});
const dependencies={
    DOMPurify:{sanitize:html=>html},escapeHtml:escapeText,markdownIt:()=>({render:text=>'<p>'+escapeText(text)+'</p>'}),
    ItemAction:new Proxy({}, {get:(_,key)=>String(key).toLowerCase()}),
    getDefaultBackgroundClass:()=> 'defaultBackground',layoutManager:{mobile,tv,desktop:!mobile&&!tv},
    globalize:{translate:(key,...args)=>key==='ValueSpecialEpisodeName'?'Special: '+args[0]:key==='ValueDiscNumber'?'Disc '+args[0]:key},ServerConnections:{getApiClient:()=>ApiClient,getApi:()=>({})},
    mediaInfo:{getPrimaryMediaInfoHtml:()=>'<span>24m</span>'},
    indicators:{getPlayedIndicatorHtml:item=>item.UserData.Played?'<span class="playedIndicator">✓</span>':'',getProgressBarHtml:()=>'',getTimerIndicator:()=>''},
    cardBuilder:{getDefaultText:()=>'<span class="cardImageIcon">▣</span>'},datetime:{},
    CollectionType:{Livetv:'livetv'},BaseItemKind:enums,LocationType:{},RecordingStatus:{},MediaType:{},
    appHost:{supports:()=>false},AppFeature:{},getPlaylistApi:()=>({}),
    appRouter:{showItem:item=>routes.push(item)},
    userSettings:{getSortValuesLegacy:()=>({sortBy:'SortName',sortOrder:'Ascending'})},
    playbackManager:{canPlay:()=>true,canQueue:()=>true,getCurrentPlayer:()=>null,play(){}},
    loadNativeModule:async()=>({show:options=>sheets.push(options)})
};
dependencies.itemHelper=VelvetfinNativeTest.createItemHelper(dependencies);
dependencies.listView=VelvetfinNativeTest.createListView(dependencies);
dependencies.LIST_VIEW_TYPES=['Season','MusicAlbum','Playlist'];
dependencies.imageLoader={lazyChildren:container=>container.querySelectorAll('[data-src]').forEach(image=>{image.style.backgroundImage='url('+JSON.stringify(image.dataset.src)+')';})};
dependencies.enableScrollX=()=>!tv;
const renderChildren=VelvetfinNativeTest.createDetailsRenderer(dependencies);
const native=VelvetfinNativeTest.create(dependencies);
const page=document.getElementById('itemDetailPage');
page.querySelectorAll('.itemsContainer').forEach(container=>container.addEventListener('click',native.onClick));
page.querySelectorAll('.itemName').forEach(el=>el.textContent='Season regression');
page.querySelector('.detailLogo').classList.add('hide');
page.querySelector('.overview').textContent='Episode tiles retain their native labels, play buttons and menus.';
const results=[];
function check(ok,message){results.push({ok:!!ok,message});if(!ok)throw new Error(message);}
function visible(element){if(!element)return false;const r=element.getBoundingClientRect();const style=getComputedStyle(element);return r.width>0&&r.height>0&&style.display!=='none'&&style.visibility!=='hidden';}

function checkEpisodeGridTracks(container) {
    const theme = document.querySelector('link[href="details.css"]').sheet;
    const configured = [...theme.cssRules].find(rule => rule.style?.getPropertyValue('grid-template-columns').includes('--mq-ep-cols') &&
        container.matches(rule.selectorText));
    check(configured, 'The enhanced episode grid owns its configured responsive track');
    const root = document.documentElement, originalSize = root.getAttribute('data-mq-size-episodes');
    const columnCount = () => getComputedStyle(container).gridTemplateColumns.trim().split(/\s+/).length;
    const tracks = configured.style.getPropertyValue('grid-template-columns');
    try {
        root.setAttribute('data-mq-size-episodes', 'large');
        const expanded = columnCount();
        configured.style.removeProperty('grid-template-columns');
        const fallback = columnCount();
        check(expanded >= 2 && fallback > expanded, 'Configured large episode tiles take fewer tracks than the native-width fallback');
        configured.style.setProperty('grid-template-columns', tracks);
        check(columnCount() === expanded, 'Restoring the responsive width restores the original track count');
    } finally {
        configured.style.setProperty('grid-template-columns', tracks);
        if (originalSize === null) root.removeAttribute('data-mq-size-episodes');
        else root.setAttribute('data-mq-size-episodes', originalSize);
    }
}

function checkEpisodeTileCascade(image) {
    const theme = document.querySelector('link[href="details.css"]').sheet;
    const rules = [...theme.cssRules];
    const selectorTail = '.listItem[data-type="Episode"] .listItemImage';
    const rule = rules.find(entry => entry.selectorText?.endsWith(selectorTail) && image.matches(entry.selectorText));
    const properties = [['inline-size', 'width'], ['block-size', 'height'], ['margin', 'margin']];
    check(rule && properties.every(([property]) => rule.style.getPropertyValue(property) && !rule.style.getPropertyPriority(property)),
        'Episode thumbnail geometry uses normal cascade priority');
    // At desktop width all three stock dimensions differ, including the large-image margin.
    if (innerWidth !== 1440) return;
    const native = document.querySelector('link[href="listview.css"]').sheet;
    const late = document.createElement('style');
    late.textContent = Array.from(native.cssRules, entry => entry.cssText).join('\n');
    const read = () => {
        const {width, height} = image.getBoundingClientRect(), style = getComputedStyle(image);
        return {width, height, margin: parseFloat(style.marginRight)};
    };
    const early = read();
    document.head.append(late);
    try {
        const geometry = read();
        check(properties.every(([, dimension]) => Math.abs(geometry[dimension] - early[dimension]) < 0.1) && geometry.margin === 0,
            'Late native list CSS keeps the full thumbnail geometry and zero margin');
        for (const [property, dimension] of properties) {
            const value = rule.style.removeProperty(property);
            const stock = read();
            rule.style.setProperty(property, value);
            check(Math.abs(stock[dimension] - geometry[dimension]) > 1, 'Omitting the normal thumbnail ' + property + ' restores native geometry');
        }
        const tile = image.closest('.listItem');
        check(getComputedStyle(tile).flexDirection === 'column', 'The native Episode wrapper keeps its vertical flow');
        for (const [node, property, themed, stock] of [
            [tile.querySelector('.listItem-content'), 'flex-direction', 'column', 'row'],
            [tile.querySelector('.listViewUserDataButtons'), 'flex-wrap', 'wrap', 'nowrap']
        ]) {
            const owner = rules.find(entry => entry.style?.getPropertyValue(property) && node.matches(entry.selectorText));
            const readLayout = () => getComputedStyle(node).getPropertyValue(property);
            check(owner && readLayout() === themed, node.classList.item(0) + ' keeps the enhanced tile layout over late stock styles');
            const value = owner.style.removeProperty(property);
            try {
                const actual = readLayout();
                check(actual === stock, 'Omitting ' + property + ' on ' + node.className + ' restores ' + stock + ', found ' + actual);
            } finally {
                owner.style.setProperty(property, value);
            }
        }
    } finally {
        late.remove();
    }
}

function checkTileAxes(tile) {
    const container = tile.parentElement;
    const content = tile.querySelector('.listItem-content');
    const image = tile.querySelector('.listItemImage');
    const body = tile.querySelector('.listItemBody');
    const read = () => {
        const card = getComputedStyle(tile), details = getComputedStyle(content);
        const art = getComputedStyle(image), text = getComputedStyle(body);
        return {
            limits: [card.minInlineSize, details.minInlineSize, art.minInlineSize, art.minBlockSize, text.minInlineSize],
            textInsets: [text.paddingBlockStart, text.paddingBlockEnd, text.paddingInlineStart],
            artInline: parseFloat(art.inlineSize), available: parseFloat(details.inlineSize)
        };
    };
    const usual = read(), original = container.style.cssText;
    try {
        container.style.writingMode = 'vertical-rl';
        container.style.inlineSize = '420px';
        const rotated = read();
        check(rotated.limits.every((value, i) => value === usual.limits[i]), 'Season tile minimums follow the writing mode');
        check(rotated.textInsets.every((value, i) => value === usual.textInsets[i]), 'Season title spacing follows the writing mode');
        check(rotated.available > 0 && Math.abs(rotated.artInline - rotated.available) < 0.1, 'Season thumbnail fills the tile inline size');
    } finally {
        container.style.cssText = original;
    }
}

function checkSynopsisCascade(tile) {
    const nodes = ['.listItem-overview', '.listItem-bottomoverview'].map(selector => tile.querySelector(selector));
    check(nodes.every(node => node?.textContent.includes(episodeItems[0].Overview)), 'Native renderer retains both complete episode synopses');
    const theme = document.querySelector('link[href="details.css"]').sheet;
    const rule = Array.from(theme.cssRules).find(entry => entry.style?.getPropertyValue('display') === 'none' &&
        nodes.every(node => node.matches(entry.selectorText)));
    check(rule && !rule.style.getPropertyPriority('display'), 'Episode synopsis suppression uses normal cascade priority');
    const native = document.querySelector('link[href="listview.css"]').sheet;
    const late = document.createElement('style');
    late.textContent = Array.from(native.cssRules, entry => entry.cssText).join('\n');
    const read = () => nodes.map(node => getComputedStyle(node).display);
    document.head.append(late);
    try {
        check(read().every(display => display === 'none'), 'Late native list CSS keeps both themed synopsis copies hidden');
        const hidden = [matchMedia('(max-width: 50em)').matches, matchMedia('(min-width: 50em)').matches];
        rule.style.removeProperty('display');
        const stock = read();
        check(stock.every((display, index) => (display === 'none') === hidden[index]), 'Omitting the normal rule restores the native synopsis breakpoint');
        return {nodes, stock};
    } finally {
        rule.style.setProperty('display', 'none');
        late.remove();
    }
}

async function runChecks(){
    await window.nativeScrollersReady;
    const {Details,Prefs}=testVelvetfin;
    if(testQuery.get('theme')==='off'){Prefs.values=Object.assign(Prefs.blank(),{theme:'off'});Prefs.apply();}
    Details.prepare(page,{id:'season'});
    // Just as the native controller does: the existing item response sets up the layout.
    const item=await ApiClient.getItem('viewer','season');
    renderChildren(page,item);
    check(page.querySelectorAll('.listItem').length===0,'Pending episode response does not create fake or clipped placeholder items');
    const start=performance.now();
    const delay=Number(testQuery.get('delay')||0);
    if(delay)await new Promise(resolve=>setTimeout(resolve,delay));
    deliverEpisodes({Items:episodeItems});
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    const container=page.querySelector('#listChildrenCollapsible .itemsContainer');
    check(!window.nativeScrollerErrors.length,'Native scroll component lifecycle completes without exceptions');
    const tiles=[...container.querySelectorAll('.listItem')];
    check(requests.length===1,'Only the native episode-list request runs');
    check(tiles.length===episodeCount,'Every episode is retained in server order, including empty/large seasons');
    const themed=!tv&&testQuery.get('theme')!=='off';
    if(themed&&tiles.length){
        check(getComputedStyle(container).display==='grid','Native episode list becomes an episode grid');
        if(!testQuery.has('baseline')){
            checkEpisodeTileCascade(tiles[0].querySelector('.listItemImage'));
            if(innerWidth===1440){
                checkEpisodeGridTracks(container);
                checkTileAxes(tiles[0]);
            }
        }
        const synopsis=testQuery.has('baseline')?null:checkSynopsisCascade(tiles[0]);
        for(const [i,tile] of tiles.entries()){
            const image=tile.querySelector('.listItemImage'),body=tile.querySelector('.listItemBody');
            const rect=tile.getBoundingClientRect(),ir=image.getBoundingClientRect(),br=body.getBoundingClientRect();
            check(ir.width>=Math.min(220,innerWidth*.6)&&Math.abs(ir.width/ir.height-16/9)<.03,'Episode '+(i+1)+' has a wide 16:9 image rather than a vertical slice');
            check(visible(body)&&br.left>=rect.left&&br.right<=rect.right+1&&br.bottom<=rect.bottom+1,'Episode '+(i+1)+' title stays visible inside its card');
            check(body.textContent.includes(episodeItems[i].Name),'Episode '+(i+1)+' keeps its complete native title');
            const controls=tile.querySelector('.listViewUserDataButtons');
            check(visible(controls),'Episode '+(i+1)+' keeps accessible native controls');
            check(getComputedStyle(tile).backgroundColor!=='rgba(0, 0, 0, 0)','Episode '+(i+1)+' has an individual dark card background');
        }
        check(document.documentElement.scrollWidth<=innerWidth+1,'No horizontal overflow, including long/non-Latin titles');
        const info=tiles[0].querySelector('[data-action="link"]');
        info.click();
        await Promise.resolve();await Promise.resolve();
        check(routes.at(-1)?.Id==='episode0','Native details action resolves the original episode identity');
        const more=tiles[0].querySelector('[data-action="menu"]');more.click();
        for(let i=0;i<12;i++)await Promise.resolve();
        check(sheets.at(-1)?.item?.Id==='episode0','Native more menu receives the original episode identity');
        Prefs.values=Object.assign(Prefs.blank(),{theme:'off'});Prefs.apply();
        check(!page.classList.contains('mq-detail-layout'),'Theme opt-out restores native layout');
        check(container.closest('#listChildrenCollapsible')?.closest('.detailPagePrimaryContainer'),'Native list section returns to its original parent');
        check(container.querySelector('.listItem')===tiles[0],'Theme opt-out preserves live episode nodes and controls');
        if(synopsis)check(synopsis.nodes.every((node,index)=>tiles[0].contains(node)&&getComputedStyle(node).display===synopsis.stock[index]),
            'Theme opt-out restores the native synopsis breakpoint on the same nodes');
        if(!testQuery.has('restore')){Prefs.values=Prefs.blank();Prefs.apply();}
    }else if(!themed){check(!page.classList.contains('mq-detail-layout'),'TV and theme-off use native layout');}
    if(testQuery.has('scrolledModal')){
        page.style.contain='layout style';document.body.style.minHeight='2600px';
        const cast=page.querySelector('#castCollapsible');cast.classList.remove('hide');
        const card=document.createElement('div');card.className='card portraitCard';card.textContent='Test person';cast.querySelector('#castContent').append(card);
        await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
        window.scrollTo(0,600);await new Promise(resolve=>requestAnimationFrame(resolve));
        const opener=[...page.querySelectorAll('.mq-detail-collection-button')].find(button=>button.textContent.includes('Details'));
        // Let production CSS own the Details overlay; the fixture shim still hides native nodes.
        const shim=[...document.querySelectorAll('style')].find(style=>style.textContent.includes('.hide,[hidden]{display:none!important}'));
        shim.textContent=shim.textContent.replace('.hide,[hidden]{display:none!important}', '.hide,[hidden]:not(.mq-detail-storage){display:none!important}');
        const storage=page.querySelector('.mq-detail-storage');
        check(storage.hidden&&getComputedStyle(storage).display==='none','Closed Details storage takes no layout space');
        opener.click();await new Promise(resolve=>requestAnimationFrame(resolve));
        const overlay=document.querySelector('.mq-detail-overlay:not([hidden])'),panel=overlay.querySelector('.mq-detail-modal:not([hidden])');
        // The broken control restores page containment while retaining the same
        // live grid, scroll position and native lifecycle as the positive case.
        if(testQuery.has('modalBaseline'))page.style.setProperty('contain','layout style','important');
        const rect=overlay.getBoundingClientRect(),bounds=panel.getBoundingClientRect();
        check(Math.abs(rect.top)<1&&Math.abs(rect.height-innerHeight)<2,'Scrolled details modal overlay covers the viewport despite native page containment');
        check(Math.abs(bounds.top+bounds.height/2-innerHeight/2)<2,'Scrolled Details modal is centred in the viewport');
        panel.querySelector('.mq-detail-modal-close').click();check(!Details.modal,'Scrolled modal closes through its X control');
        check(overlay===storage&&storage.hidden&&getComputedStyle(storage).display==='none','Closing hides the same Details storage');
        check(getComputedStyle(page).contain==='layout style','Closing the modal restores native page containment');
    }
    document.getElementById('testResult').textContent='PASS: '+results.length+' checks; '+episodeCount+' episodes; '+innerWidth+'px; delay '+delay+'ms; response-to-layout '+(performance.now()-start-delay).toFixed(1)+'ms';
    return {results,width:innerWidth,count:episodeCount,delay};
}
runChecks().then(report=>parent.postMessage({type:'velvetfin-season-test',ok:true,report},location.origin)).catch(error=>{document.getElementById('testResult').textContent='FAIL: '+error.message;parent.postMessage({type:'velvetfin-season-test',ok:false,message:error.message,results},location.origin);});

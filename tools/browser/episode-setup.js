/* Actual Jellyfin renderMoreFromSeason controller and a sanitized native card
   snapshot; native action delegation and all Velvetfin code/styles run unchanged. */
(function () {
const q=new URLSearchParams(location.search),count=Number(q.get('count')||11);
const page=document.querySelector('#itemDetailPage'),requests=[],routes=[],checks=[];
const escapeText=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const episode={Id:'episode2',Type:q.get('mediaType')||'Episode',Name:'A new beginning 日本語 العربية '.repeat(3),SeriesId:'series',SeasonId:q.has('orphan')?null:'season',SeasonName:'Season 2',SeriesName:'Series title',ServerId:'server',ParentBackdropItemId:'series',ParentBackdropImageTags:['art']};
const items=Array.from({length:count},(_,i)=>({...episode,Id:'episode'+i,IndexNumber:i+1,ParentIndexNumber:2,Name:i===2?episode.Name:'Episode '+(i+1)}));
let deliver;
ApiClient.getEpisodes=(id,options)=>{requests.push({id,options});return new Promise(resolve=>deliver=resolve);};
ApiClient.getItem=async()=>episode;
const deps={globalize:{translate:(key,value)=>'More from '+value},cardBuilder:{buildCards(list,options){
    options.itemsContainer.innerHTML=list.map(item=>nativeEpisodeCardTemplate.replace(/__ID__/g,item.Id).replace(/__NAME__/g,escapeText(item.Name))).join('');
    options.parentContainer.querySelector('[is="emby-scroller"]').classList.add('emby-scroller');
}}};
const render=VelvetfinNativeTest.createMoreFromSeason(deps);
function check(ok,message){checks.push({ok:!!ok,message});if(!ok)throw Error(message);}
function visible(n){return n&&n.getBoundingClientRect().width>0&&n.getBoundingClientRect().height>0&&getComputedStyle(n).display!=='none';}
function checkEpisodeHeading(){
    const title=page.querySelector('.itemName.subtitle'),series=page.querySelector('.parentName');
    const rem=Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
    const pixels=node=>Number.parseFloat(getComputedStyle(node).fontSize);
    const expected=Math.max(rem*1.5,Math.min(innerWidth*.026,rem*2.5));
    check(visible(title)&&pixels(title)>=22&&Math.abs(pixels(title)-expected)<.02,'Episode title uses the configured readable heading size');
    check(visible(series)&&Math.abs(pixels(series)-rem)<.02&&getComputedStyle(series).opacity==='0.82','Series label stays smaller and readable');
    const theme=document.querySelector('link[href="details.css"]').sheet;
    const rule=[...theme.cssRules].find(rule=>rule.selectorText&&title.matches(rule.selectorText)&&rule.style.getPropertyValue('font-size'));
    check(rule&&rule.style.getPropertyPriority('font-size')==='','The Episode heading wins at normal priority');
    const size=rule.style.removeProperty('font-size');
    try{check(Math.abs(pixels(title)-expected)>.5,'Omitting the Episode rule exposes native subtitle sizing');}
    finally{rule.style.setProperty('font-size',size);}
    check(Math.abs(pixels(title)-expected)<.02,'Restoring the Episode rule restores the heading size');
}
async function run(){
    await window.nativeScrollersReady;
    page.querySelector('.nameContainer').innerHTML=episode.Type==='Episode'?'<h1 class="parentName"><a href="#series">Series title</a></h1><h3 class="itemName infoText subtitle">Season 2 · Episode 3 — '+escapeText(episode.Name)+'</h3>':'<h1 class="itemName parentNameLast">Movie title</h1>';
    page.querySelector('.detailLogo').classList.add('hide');page.querySelector('.overview').textContent=Array.from({length:80},(_,i)=>'Word'+i).join(' ');
    const tracks=page.querySelector('.trackSelections');tracks.classList.remove('hide');const nativeParent=tracks.parentNode;
    const values={Video:['video','1080p — HEVC — HDR10'],Audio:['en',q.has('longTracks')?'日本語 العربية — English commentary — Dolby TrueHD 7.1 '.repeat(6):'English — 5.1'],Subtitles:[q.get('subtitles')==='off'?'off':'en',q.get('subtitles')==='off'?'Off':'English — Full']};
    for(const [name,[value,text]] of Object.entries(values)){
        const field=tracks.querySelector('.select'+name+'Container'),select=field.querySelector('select');field.classList.remove('hide');select.id='track-'+name;select.innerHTML='<option value="'+value+'">'+escapeText(text)+'</option>';select.value=value;select.disabled=name==='Video';
        // Native emby-select's rendered label/arrow structure, using the original live select node.
        const label=document.createElement('label');label.className='selectLabel';label.htmlFor=select.id;label.textContent=name;field.prepend(label);const arrow=document.createElement('div');arrow.className='selectArrowContainer';field.append(arrow);arrow.append(select);const chevron=document.createElement('span');chevron.className='selectArrow';chevron.textContent='⌄';arrow.append(chevron);
        if(name!=='Video'){const alternative=document.createElement('option');alternative.value='alternative';alternative.textContent=name==='Audio'?'Japanese — Stereo':'Off';select.append(alternative);}
    }
    let audioChanges=0;tracks.querySelector('.selectAudio').addEventListener('change',()=>audioChanges++);
    const play=page.querySelector('.btnPlay');play.classList.remove('hide');play.textContent='▶ Play';
    if(q.get('theme')==='off'){testVelvetfin.Prefs.values=Object.assign(testVelvetfin.Prefs.blank(),{theme:'off'});testVelvetfin.Prefs.apply();}
    if(q.has('scrollerGuardOff'))testVelvetfin.Details.prepareMovedScrollers=()=>{};
    testVelvetfin.Details.prepare(page,{id:episode.Id});await ApiClient.getItem('viewer',episode.Id);render(page,episode,ApiClient);
    if(deliver){if(q.has('delay'))await new Promise(r=>setTimeout(r,Number(q.get('delay'))));deliver({Items:items});}
    if(q.has('scrollerDelay')){
        await new Promise(resolve=>setTimeout(resolve,0));
        testVelvetfin.Prefs.values=Object.assign(testVelvetfin.Prefs.blank(),{theme:'off'});testVelvetfin.Prefs.apply();
        await new Promise(resolve=>setTimeout(resolve,0));
        testVelvetfin.Prefs.values=testVelvetfin.Prefs.blank();testVelvetfin.Prefs.apply();await new Promise(resolve=>setTimeout(resolve,0));window.releaseScrollerImports();
    }
    await new Promise(r=>setTimeout(r,150));await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
    const themed=q.get('theme')!=='off'&&!document.documentElement.classList.contains('layout-tv');
    const section=page.querySelector('.moreFromSeasonSection'),container=section.querySelector('.itemsContainer');
    for(const scroller of page.querySelectorAll('[is="emby-scroller"]')){
        if(typeof scroller.getScrollSlider!=='function')continue;
        const pairs=scroller.parentNode.querySelectorAll(':scope > [is="emby-scrollbuttons"]');
        check(pairs.length<=1,'Each native scroller retains at most one scroll button pair after reattachment');
    }
    check(!window.nativeScrollerErrors.length,'Native scroller callbacks do not throw');
    check(requests.length===(q.has('orphan')||episode.Type!=='Episode'?0:1),'Only native sibling-episode request runs; missing season metadata adds no request');
    if(themed){
        check(page.classList.contains('mq-detail-layout'),'Media has the shared modern detail layout');
        if(episode.Type==='Episode')checkEpisodeHeading();
        check(document.documentElement.scrollWidth<=innerWidth+1,'Episode page has no horizontal overflow');
        if(count>=2&&!q.has('orphan')&&episode.Type==='Episode'){
            check(section.parentNode.classList.contains('mq-detail-episodes'),'Native sibling section joins the common grid area');
            check(getComputedStyle(container).display==='grid','Other episodes use a grid instead of a scroller');
            check(getComputedStyle(container).transform==='none','Delayed native autoscroll cannot offset the grid');
            const frame=container.closest('[is="emby-scroller"]'),frameStyle=getComputedStyle(frame);
            check(frameStyle.overflowX==='visible'&&frameStyle.overflowY==='visible'&&frame.clientHeight+1>=container.getBoundingClientRect().height,
             'The native sibling frame expands to fit the complete grid');
            check(visible(section.querySelector('.sectionTitle')),'The Episode page retains its native section heading');
            check([...section.querySelectorAll('.emby-scrollbuttons')].every(buttons=>getComputedStyle(buttons).display==='none'),
             'The sibling grid hides the unused native scroll buttons');
            if(document.documentElement.classList.contains('layout-mobile')&&innerWidth<=480){
                const grid=getComputedStyle(container),rem=parseFloat(getComputedStyle(document.documentElement).fontSize);
                check(grid.gridTemplateColumns.trim().split(/\s+/).length===1,'Narrow phone siblings keep the configured single Episode track');
                check(Math.abs(parseFloat(grid.columnGap)-rem*.75)<.02,'The phone grid retains its compact gap');
            }
            for(const card of container.querySelectorAll('.card')){
                const image=card.querySelector('.cardImageContainer'),text=card.querySelector('.cardText'),rect=card.getBoundingClientRect();
                check(visible(image)&&image.getBoundingClientRect().width>200,'Sibling image is a landscape tile');
                check(visible(text)&&text.getBoundingClientRect().right<=rect.right+1,'Sibling title fits its dark card');
            }
        }else check(section.classList.contains('hide'),'Empty, single-episode and orphan sections stay hidden');
        check(visible(tracks)&&tracks.parentNode.classList.contains('mq-detail-intro')&&!tracks.closest('[role="dialog"]'),'Track settings are visible inline without opening a dialog');
        check(!page.querySelector('.mq-detail-modal--playback')&&![...page.querySelectorAll('.mq-detail-collection-button')].some(b=>b.textContent.includes('Playback options')),'No playback-options modal or entry button exists');
        for(const [name,[value,text]] of Object.entries(values)){
            const select=tracks.querySelector('.select'+name),field=select.closest('.selectContainer'),label=field.querySelector('label');
            const button=field.querySelector('.mq-track-control'),valueNode=button.querySelector('.mq-track-value'),chevron=button.querySelector('svg');
            if(name==='Video'){
                check(button.disabled&&!visible(field)&&!visible(button)&&valueNode.textContent===text&&select.value===value&&getComputedStyle(chevron).visibility==='hidden','Fixed video track stays hidden while retaining its native value');
                continue;
            }
            // proves: VF-0303
            check(visible(button)&&button.textContent.includes(name)&&valueNode.textContent===text&&select.value===value,(name==='Subtitles'&&value==='off'?'VF-0303 ':'')+name+' label and active setting are visible on the original page');
            check(!visible(select)&&!visible(label)&&!visible(field.querySelector('.selectArrow')),name+' native popup and arrow cannot overlap the new control');
            const rect=button.getBoundingClientRect(),bounds=field.getBoundingClientRect(),arrow=chevron.getBoundingClientRect();check(rect.left>=bounds.left-1&&rect.right<=bounds.right+1&&bounds.right<=innerWidth+1&&bounds.left>=-1,name+' field fits its row and viewport');
            check(Math.abs((arrow.top+arrow.height/2)-(rect.top+rect.height/2))<1,name+' chevron is vertically centered');
            check(rect.width<=576&&rect.width<innerWidth*0.95,name+' row has bounded content width');
            // Native pointer and keyboard activation bring the focused control
            // into view first. A programmatic click on an offscreen control is
            // not the viewport geometry a person can activate on a short phone.
            button.scrollIntoView({block:'nearest',inline:'nearest'});
            await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
            button.click();const menu=field.querySelector('.mq-track-menu'),menuRect=menu.getBoundingClientRect();
            const rtl=getComputedStyle(button).direction==='rtl';
            const alignRight=rtl!==menu.classList.contains('mq-track-menu-end');
            const aligned=alignRight?Math.abs(menuRect.right-rect.right)<1:Math.abs(menuRect.left-rect.left)<1;
            check(visible(menu)&&menuRect.width>=rect.width-1&&aligned&&menuRect.left>=-1&&menuRect.right<=innerWidth+1,name+' dropdown aligns with its pill inside the viewport');
            check(parseFloat(getComputedStyle(menu).borderRadius)>=10&&menuRect.bottom<=innerHeight+1&&menuRect.top>=0,name+' menu is rounded and fits the visible viewport');
            check(menu.querySelector('[aria-selected="true"]').textContent===text,name+' selected option is identified in its menu');
            menu.querySelector('[role="option"]:last-child').click();await new Promise(r=>setTimeout(r,0));
            check(select.value==='alternative'&&valueNode.textContent===(name==='Audio'?'Japanese — Stereo':'Off')&&menu.hidden,name+' menu selection updates the native control and visible value');
            select.value=value;select.dispatchEvent(new Event('change',{bubbles:true}));
        }
        // proves: VF-0304
        tracks.querySelector('.selectAudio').dispatchEvent(new Event('change',{bubbles:true}));check(audioChanges===3&&!testVelvetfin.Details.modal,'VF-0304 Inline audio changes retain native events and mirrored values without opening a modal');
        const synopsis=page.querySelector('.mq-detail-synopsis-preview');
        check(synopsis.textContent.split(/\s+/).length===80&&!page.querySelector('.mq-detail-synopsis button'),'Episode synopsis remains complete and inline without a Read more button');
        check(getComputedStyle(synopsis).whiteSpace==='pre-wrap'&&!testVelvetfin.Details.modal,'Episode synopsis preserves paragraph breaks without opening a modal');
        const audio=tracks.querySelector('.selectAudio');testVelvetfin.Prefs.values=Object.assign(testVelvetfin.Prefs.blank(),{theme:'off'});testVelvetfin.Prefs.apply();check(tracks.parentNode===nativeParent&&tracks.querySelector('.selectAudio')===audio&&audio.value===values.Audio[0],'Theme opt-out restores the same native controls and selected values');testVelvetfin.Prefs.values=testVelvetfin.Prefs.blank();testVelvetfin.Prefs.apply();
    }else check(!page.classList.contains('mq-detail-layout'),'TV and theme opt-out keep the native episode layout');
    document.querySelector('#testResult').textContent='PASS: '+checks.length+' episode-page checks';return {results:checks};
}
run().then(report=>parent.postMessage({type:'velvetfin-season-test',ok:true,report},location.origin)).catch(error=>{document.querySelector('#testResult').textContent='FAIL: '+error.message;parent.postMessage({type:'velvetfin-season-test',ok:false,message:error.message,results:checks},location.origin);});
})();

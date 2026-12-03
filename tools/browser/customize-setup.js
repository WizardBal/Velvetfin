/* Production Customize/Prefs/styles; only Jellyfin storage and library services are fixture boundaries. */
(async function(){
const checks=[];const check=(ok,message)=>{checks.push({ok:!!ok,message});if(!ok)throw Error(message);};
const settle=async()=>{await new Promise(r=>setTimeout(r,300));};
const waitForReady=async ready=>{
 const deadline=performance.now()+1500;
 while(!ready()&&performance.now()<deadline)await new Promise(resolve=>setTimeout(resolve,16));
};
const panel=()=>document.querySelector('.mqx-scrim:not(.is-leaving) .mqx-panel');
const openPanelReady=()=>{
 const node=panel();
 return !!node?.getClientRects().length&&node.getAnimations().every(animation=>!animation.pending&&animation.playState!=='running');
};
const switchFor=key=>panel().querySelector('[data-feed="'+key+'"] [role="switch"]');
try{
 const legacy=document.querySelector('#legacy-header'),initial=legacy.querySelector('.mqx-hbtn');check(!!initial,'Customize is initially attached to the native legacy header');
 const modern=document.createElement('div');modern.innerHTML=nativeModernHeader;document.body.append(modern);legacy.style.display='none';
 if(q.has('noActionBox'))modern.querySelector('[aria-controls="app-user-menu"]').parentElement.previousElementSibling.remove();
 const retainedIn=header=>header.querySelector('.mqx-hbtn')===initial&&initial.getClientRects().length>0;
 await waitForReady(()=>retainedIn(modern));
 let button=modern.querySelector('.mqx-hbtn');
 check(button===initial&&button.getClientRects().length>0,'Customize appears in active React header after hidden legacy handoff');
 // proves: VF-0373
 check(document.querySelectorAll('.mqx-hbtn').length===1,'VF-0373 Header handoff retains one visible button and its original click handler');
 const rect=button.getBoundingClientRect(),avatar=modern.querySelector('[aria-controls="app-user-menu"]').getBoundingClientRect();
 check(rect.left>=0&&rect.right<=innerWidth+1&&(rect.right<=avatar.left+1||avatar.right<=rect.left+1),'Customize fits beside the avatar without overlap');
 modern.style.display='none';legacy.style.display='block';await waitForReady(()=>retainedIn(legacy));check(retainedIn(legacy),'Attribute-only visibility change returns the button to the active legacy header');
 modern.style.display='block';legacy.style.display='none';await waitForReady(()=>retainedIn(modern));check(retainedIn(modern),'Revealing React returns the same working control');
 const next=document.createElement('div');next.innerHTML=nativeModernHeader;modern.replaceWith(next);await waitForReady(()=>next.querySelector('.mqx-hbtn'));button=next.querySelector('.mqx-hbtn');check(!!button&&document.querySelectorAll('.mqx-hbtn').length===1,'Replacing the React header creates exactly one control');
 // Model the fixed MUI snackbar layer; put it before the scrim to catch ties
 // that appear correct only because a snackbar was appended later.
 const toast=document.createElement('div');toast.className='MuiSnackbar-root';toast.textContent='Saved';
 Object.assign(toast.style,{position:'fixed',zIndex:'1400',left:'20px',top:'80px',width:'100px',height:'40px',background:'#fff',color:'#000'});document.body.append(toast);
 const nativeKeyboard=typeof window.__velvetfinPressCustomize==='function';
 if(nativeKeyboard)await window.__velvetfinPressCustomize();else button.click();
 await waitForReady(openPanelReady);
 // proves: VF-0322
 check(openPanelReady()&&!!button.getAttribute('aria-label'),(nativeKeyboard&&innerWidth<700?'VF-0322 ':'')+'Named Customize button opens with production code'+(nativeKeyboard?' through native Enter activation':''));
 const toastOnTop=()=>document.elementFromPoint(70,100)===toast;
 check(toastOnTop(),'C-07 Snackbar remains above Customize when inserted before the scrim');
 document.body.append(toast);check(toastOnTop(),'C-07 Snackbar remains above Customize when inserted after the scrim');
 toast.remove();check(!!document.elementFromPoint(70,100)?.closest('.mqx-scrim'),'C-07 Customize scrim still covers the page behind the snackbar');
 if(nativeKeyboard&&innerWidth<700)check(getComputedStyle(button.querySelector('.mqx-hbtn-label')).display==='none','VF-0322 Phone Customize remains icon-only with an accessible name after keyboard activation');
 const size=(node,width,height)=>{
  const rect=node.getBoundingClientRect();return Math.abs(rect.width-width)<0.1&&Math.abs(rect.height-height)<0.1;
 };
 const touch=matchMedia('(hover: none), (pointer: coarse), (any-pointer: coarse)').matches;
 const close=panel().querySelector('.mqx-x');
 check(size(close,touch?44:32,touch?44:32),'Close retains its pointer or touch target');
 check(size(close.querySelector('svg'),16,16),'Close glyph stays 16 pixels square');
 const sections=[...panel().querySelectorAll('.mqx-body > .mqx-sec')];
 check(sections.length>=2,'Customize shows neighboring settings sections');
 for(const [index,section] of sections.entries()){
  const title=section.querySelector('.mqx-sec-title > strong'),summary=section.querySelector('.mqx-sec-title > .mqx-sec-summary');
  const heading=section.querySelector('.mqx-sec-head'),icon=heading.querySelector('.mqx-sec-icon');
  check(Math.abs(heading.getBoundingClientRect().width-section.getBoundingClientRect().width)<0.1,'Section control spans its card: '+title.textContent);
  check(size(icon,34,34)&&size(icon.querySelector('svg'),19,19),'Section icon retains its tile and glyph size: '+title.textContent);
  check(Math.abs(summary.getBoundingClientRect().top-title.getBoundingClientRect().bottom-2)<0.1,'Section summary has two pixels of space below the title: '+title.textContent);
  if(index+1<sections.length){
   const gap=sections[index+1].getBoundingClientRect().top-section.getBoundingClientRect().bottom;
   check(Math.abs(gap-8)<0.1,'Section has eight pixels of space before the next section: '+title.textContent);
  }
 }
 const featured=panel().querySelector('[aria-label="Featured titles"]');check(featured&&featured.options.length===4&&featured.value==='random','Featured titles has four personal choices and follows the Surprise me dashboard default');const fr=featured.getBoundingClientRect(),pr=panel().getBoundingClientRect();check(fr.width>0&&fr.height>0&&fr.left>=pr.left&&fr.right<=pr.right+1,'Featured selector stays within the panel on narrow layouts');
 let feeds=panel().querySelector('#mqx-sec-feeds');check(feeds.hidden,'Feed descriptions are collapsed on first opening');
 panel().querySelector('[aria-controls="mqx-sec-home"]').click();panel().querySelector('[aria-controls="mqx-sec-feeds"]').click();await settle();
 check(!feeds.hidden,'Feeds is a dedicated expandable section');
 const bounds=panel().getBoundingClientRect();check(bounds.left>=-1&&bounds.right<=innerWidth+1&&bounds.bottom<=innerHeight+1,'Customize fits the viewport');
 check(panel().scrollWidth<=panel().clientWidth+1&&document.documentElement.scrollWidth<=innerWidth+1,'Customize has no horizontal overflow');
 check(feeds.querySelectorAll('[role="switch"]').length===12,'Every configured feed has one toggle');
 check(switchFor('latestMovies').getAttribute('aria-label')==='Newly Added Movies'&&switchFor('latestShows').getAttribute('aria-label')==='Newly Added Episodes'&&switchFor('recent').getAttribute('aria-label')==='Released This Year','Feed names match the selected convention');
 for(const row of feeds.querySelectorAll('[data-feed]')){
  const title=row.querySelector('strong'),hint=row.querySelector('.mqx-line-text span'),button=row.querySelector('[role="switch"]');const titleRect=title.getBoundingClientRect(),buttonRect=button.getBoundingClientRect(),hintStyle=getComputedStyle(hint);
  check(titleRect.right<=buttonRect.left+1||buttonRect.right<=titleRect.left+1,'Feed title and toggle never overlap: '+row.dataset.feed);
  check(hint.getBoundingClientRect().height<=parseFloat(hintStyle.lineHeight)*2+1&&parseFloat(hintStyle.fontSize)<parseFloat(getComputedStyle(title).fontSize),'Description stays compact and secondary: '+row.dataset.feed);
  check(Math.abs(hint.getBoundingClientRect().top-titleRect.bottom-2)<0.1,'Feed description has two pixels of space below the title: '+row.dataset.feed);
  check(button.getAttribute('aria-describedby')===hint.id&&hint.textContent.length<40,'Toggle exposes its concise description: '+row.dataset.feed);
  check(row.getBoundingClientRect().height>=44,'Feed row has touch spacing: '+row.dataset.feed);
 }
 const layout=feeds.querySelector('.mqx-feed-layout');check(layout.querySelectorAll('[role="radio"]').length===3,'Service appearance has no competing Off option');
 // proves: VF-0307
 switchFor('services').click();check(layout.hidden&&switchFor('services').isConnected&&switchFor('services').getClientRects().length>0,'VF-0307 Streaming services toggle remains available while its layout options are hidden');switchFor('services').click();check(!layout.hidden,'Streaming services can be turned on from the same toggle');
 switchFor('latestMovies').click();panel().querySelector('.mqx-done').click();await settle();check(!Velvetfin.prefs.rowsOn().includes('latestMovies')&&savedPreferences.get('viewer').rowsOff.includes('latestMovies'),'Feed choice saves to this account');
 await Velvetfin.customize();await settle();check(switchFor('latestMovies').getAttribute('aria-checked')==='false','Reopening retains the feed choice');
 panel().querySelector('[aria-label="Reset feeds to defaults"]').click();check([...panel().querySelectorAll('#mqx-sec-feeds [role="switch"]')].every(b=>b.getAttribute('aria-checked')==='true'),'Reset visibly restores the feed defaults');
 panel().querySelector('.mqx-done').click();await settle();check(Velvetfin.prefs.rowsOn().length===12,'Reset saves restored defaults');
 await Velvetfin.customize();await settle();
 document.querySelector('#testResult').textContent='PASS: '+checks.length+' Customize checks';parent.postMessage({type:'velvetfin-season-test',ok:true,report:{results:checks}},location.origin);
}catch(error){document.querySelector('#testResult').textContent='FAIL: '+error.message;parent.postMessage({type:'velvetfin-season-test',ok:false,message:error.message,results:checks},location.origin);}
})();

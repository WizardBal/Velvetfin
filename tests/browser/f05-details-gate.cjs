'use strict';
// Real browser controls over Jellyfin's retained Details template/CSS, with fixture
// metadata and media lifecycle events. This is not a native server playback journey.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const {spawnSync}=require('node:child_process');
const root=path.resolve(__dirname,'../..'),base=path.join(root,'.test-results');
process.env.PLAYWRIGHT_BROWSERS_PATH=path.join(base,'playwright-browsers');require('../../tools/browser/offline_launch.cjs');
const engines=require('../../tools/test-deps/node_modules/playwright');
const {legacyCard}=require('../../tools/fixtures/jellyfin/library-card.cjs');
const {nativeFiles,nativeDetailsStyles}=require('../../tools/browser/f14-search-inputs.cjs');
const setup=`
const page=document.getElementById('itemDetailPage'),V=window.testVelvetfin;
window.f05Changes=0;window.f05PlayClicks=0;window.f05Saves=[];window.f05Saved={};
ApiClient.getJSON=async()=>({CustomPrefs:window.f05Saved,defaultHidden:[],Items:[]});
ApiClient.ajax=async options=>{window.f05Saved=JSON.parse(options.data).CustomPrefs;window.f05Saves.push(window.f05Saved);return {};};
const overview=page.querySelector('.overview');overview.textContent='One native synopsis, preserved through metadata refresh.';
const tracks=page.querySelector('.trackSelections');tracks.classList.remove('hide');
for(const name of ['Audio','Subtitles']){
 const field=tracks.querySelector('.select'+name+'Container'),select=field.querySelector('select');
 field.classList.remove('hide');select.setAttribute('label',name);
 select.id='embyselect'+name;select.classList.add('emby-select','emby-select-withcolor');
 const label=document.createElement('label');label.className='selectLabel';label.htmlFor=select.id;label.textContent=name;field.insertBefore(label,select);
 // Native emby-select inserts the arrow as a sibling after the live select.
 field.insertAdjacentHTML('beforeend','<div class="selectArrowContainer"><div style="visibility:hidden;display:none;">0</div><span class="selectArrow material-icons keyboard_arrow_down" aria-hidden="true"></span></div>');
 select.innerHTML='<option value="en">English</option><option value="ja">Japanese</option>';select.addEventListener('change',()=>window.f05Changes++);
}
window.f05Native={overview,tracks,audio:tracks.querySelector('.selectAudio'),audioChildren:[...tracks.querySelector('.selectAudioContainer').children],
 parent:tracks.parentNode,order:[...tracks.parentNode.childNodes]};
page.querySelector('.detailLogo').classList.add('hide');page.querySelector('.nameContainer').innerHTML='<h1 class="itemName parentNameLast">Fixture movie</h1>';
const item={Id:'fixture-movie',Type:'Movie',Name:'Fixture movie',ServerId:'server',BackdropImageTags:['art']};
ApiClient.getItem=async()=>item;
const bar=document.createElement('div');bar.className='fixture-controls';bar.innerHTML='<button id="metadata">Edit Metadata</button><button id="theme-video">Theme video</button><button id="playback">Start playback</button><button id="optout">Look off</button><button id="customize">Customize</button>';
document.body.prepend(bar);
document.getElementById('metadata').onclick=()=>{const wrapper=document.createElement('div');wrapper.className='dialogContainer';wrapper.innerHTML='<div class="dialog"><form class="editItemMetadataForm editMetadataForm"><label>Overview <input id="metadata-overview" value="Saved metadata synopsis"></label><button id="save-metadata" type="submit">Save</button></form></div>';document.body.append(wrapper);wrapper.querySelector('form').onsubmit=e=>{e.preventDefault();overview.textContent=wrapper.querySelector('input').value;wrapper.remove();};};
document.getElementById('theme-video').onclick=()=>{const video=document.createElement('video');video.className='themeVideo';Object.defineProperty(video,'currentSrc',{value:'blob:fixture-theme'});page.querySelector('.itemBackdrop').append(video);video.dispatchEvent(new Event('loadstart'));video.dispatchEvent(new Event('play'));};
document.getElementById('playback').onclick=()=>{page.classList.add('hide');const holder=document.createElement('section');holder.id='videoOsdPage';holder.className='videoPlayerContainer';holder.innerHTML='<video></video><button id="pause">Pause</button><button id="exit">Exit</button>';document.body.append(holder);const video=holder.querySelector('video');Object.defineProperty(video,'currentSrc',{value:'blob:fixture-playback'});holder.dispatchEvent(new Event('viewshow',{bubbles:true}));video.dispatchEvent(new Event('play'));holder.querySelector('#pause').onclick=()=>{window.f05PlayClicks++;video.dispatchEvent(new Event('pause'));};holder.querySelector('#exit').onclick=()=>{holder.remove();page.classList.remove('hide');page.dispatchEvent(new Event('viewshow',{bubbles:true}));};};
document.getElementById('customize').onclick=()=>V.Customize.show();
document.getElementById('optout').onclick=()=>{V.Prefs.values=Object.assign(V.Prefs.blank(),{theme:'off'});V.Prefs.apply();};
V.Details.prepare(page,{id:item.Id});ApiClient.getItem('viewer',item.Id).then(()=>{page.dispatchEvent(new Event('viewshow',{bubbles:true}));window.f05Ready=true;});
`;
async function invariant(page){return page.evaluate(()=>{
 const visible=node=>{const r=node.getBoundingClientRect();return r.width>0&&r.height>0&&getComputedStyle(node).visibility!=='hidden';};
 const detail=document.getElementById('itemDetailPage');return {synopses:[...detail.querySelectorAll('.overview,.mq-detail-synopsis')].filter(visible).length,
 tracks:[...detail.querySelectorAll('.selectAudio,.selectSubtitles,.selectAudioContainer > .mq-track-control,.selectSubtitlesContainer > .mq-track-control')].filter(visible).length,
 primary:getComputedStyle(detail.querySelector('.detailPagePrimaryContainer')).display,
 button:getComputedStyle(detail.querySelector('.mq-detail-collection-button')).borderRadius,
 backdrop:getComputedStyle(detail.querySelector('.mq-detail-backdrop')).position};
});}
async function assertNativeTrackChildren(page){
 const nativeCss=fs.readFileSync(path.join(root,nativeDetailsStyles.details),'utf8');
 const rules=nativeCss.match(/(?<![^{}])\s*\.(?:emby-select(?:\[disabled\]\+\.selectArrowContainer)?|selectLabel|selectArrowContainer)\{[^{}]+\}/g);
 assert.equal(rules?.length,4,'retained Jellyfin select, label and arrow rules are present');
 const stock=await page.addStyleTag({content:rules.join('\n')});
 try{
  const proof=await page.locator('.selectAudioContainer.mq-track-enhanced').evaluate(field=>{
   const children=window.f05Native.audioChildren,custom=field.querySelector('.mq-track-ui');
   const rules=[...document.querySelector('link[href="details.css"]').sheet.cssRules];
   const rule=rules.find(rule=>rule.selectorText?.includes('.mq-track-enhanced > :not(.mq-track-ui)')&&
    children.every(node=>node.matches(rule.selectorText))&&rule.style.getPropertyValue('display')==='none');
   const margin=rules.find(rule=>rule.selectorText&&field.matches(rule.selectorText)&&rule.style.getPropertyValue('margin'));
   if(!rule||!margin||!custom||children.some(node=>node.parentElement!==field))throw Error('Missing the owned track rule or its retained native siblings');
   const read=()=>({native:children.map(node=>getComputedStyle(node).display),custom:custom.getClientRects().length>0});
   const hidden=read(),value=rule.style.getPropertyValue('display'),priority=rule.style.getPropertyPriority('display');
   let omitted;
   rule.style.removeProperty('display');
   try{omitted=read();}finally{rule.style.setProperty('display',value,priority);}
   return {priority,hidden,omitted,restored:read(),inline:children.map(node=>node.style.display),
    marginPriority:margin.style.getPropertyPriority('margin')};
  });
  assert.equal(proof.priority,'','the native track select, label and arrow hide at normal priority');
  assert.deepEqual(proof.hidden,{native:['none','none','none'],custom:true});
  assert.deepEqual(proof.inline,['','',''],'the retained native siblings have no inline display override');
  assert.deepEqual(proof.omitted,{native:['block','block','block'],custom:true},'omitting only display restores the stock track children');
  assert.deepEqual(proof.restored,proof.hidden);
  assert.equal(proof.marginPriority,'important','the wrapper margin still overrides Jellyfin’s important margin');
 }finally{await stock.evaluate(node=>node.remove());}
}
async function assertTrackDimensions(page){
 const sizes=await page.locator('.selectAudioContainer.mq-track-enhanced').evaluate(field=>{
  const tracks=field.closest('.trackSelections');
  const button=field.querySelector('.mq-track-control'),option=field.querySelector('.mq-track-option');
  const style=node=>getComputedStyle(node);
  const read=()=>{
   const group=style(tracks),control=style(button),wrapper=style(field),row=style(option);
   const glyphs=[button,option].map(node=>{
    const icon=style(node.querySelector('svg'));
    return [icon.blockSize,icon.inlineSize];
   });
   return {limits:[group.maxInlineSize,wrapper.maxInlineSize,wrapper.minInlineSize,
    control.maxInlineSize,control.minBlockSize,row.minBlockSize,style(option.querySelector('span')).minInlineSize],
    spacing:[group.marginBlockStart,group.marginBlockEnd,control.paddingBlockStart,control.paddingInlineStart,
     row.paddingBlockStart,row.paddingInlineStart],
    buttonFits:parseFloat(control.inlineSize)<=parseFloat(wrapper.inlineSize)+0.02,glyphs};
  };
  const usual=read(),writingMode=tracks.style.writingMode;
  try{tracks.style.writingMode='vertical-rl';return {usual,rotated:read()};}
  finally{tracks.style.writingMode=writingMode;}
 });
 assert.deepEqual(sizes.rotated.limits,sizes.usual.limits,'track field and row limits follow the writing mode');
 assert.deepEqual(sizes.rotated.spacing,sizes.usual.spacing,'track spacing follows the writing mode');
 assert(sizes.usual.buttonFits&&sizes.rotated.buttonFits,'the trigger stays inside the retained native field');
 assert.deepEqual(sizes.rotated.glyphs,sizes.usual.glyphs,'the chevron and selected check retain their logical sizes');
}
async function assertTrackPointerStyles(page,button){
 const read=()=>button.evaluate(node=>{
  const style=getComputedStyle(node),icon=getComputedStyle(node.querySelector('svg'));
  return {border:style.borderColor,background:style.backgroundColor,visibility:icon.visibility,transform:icon.transform};
 });
 await page.mouse.move(0,0);
 const idle=await read();
 assert.equal(idle.visibility,'visible');
 assert.equal(idle.transform,'none');
 await button.hover();
 const hover=await read();
 assert.notEqual(hover.background,idle.background,'enabled track buttons show a hover surface');
 assert.notEqual(hover.border,idle.border,'enabled track buttons show a hover border');
 await button.evaluate(node=>{node.disabled=true;});
 try{
  const disabled=await read();
  assert.deepEqual(disabled,{...idle,visibility:'hidden'},'disabled tracks keep their resting paint and hide the chevron under the pointer');
 }finally{await button.evaluate(node=>{node.disabled=false;});}
}
async function assertTrackMenuFitsViewport(page,writingMode){
 const field=page.locator('.selectAudioContainer.mq-track-enhanced');
 const button=field.locator('.mq-track-control');
 const original=await field.evaluate((node,mode)=>{
  const previous=node.style.cssText;
  const edge=mode==='vertical-rl'?'left':'right';
  node.style.cssText=`position:fixed;${edge}:20px;top:180px;writing-mode:${mode};z-index:500`;
  const select=node.querySelector('select');
  for(let index=1;index<=15;index++){
   const option=new Option(`Extra audio ${index}`,`extra-${index}`);
   option.dataset.geometryFixture='true';
   select.add(option);
  }
  return previous;
 },writingMode);
 try{
  await button.click();
  const menu=field.locator('.mq-track-menu');
  const bounds=await menu.evaluate((node,mode)=>{
   const field=node.parentElement.getBoundingClientRect(),menu=node.getBoundingClientRect();
   const oppositeSide=mode==='vertical-rl'?menu.left>field.right:menu.right<field.left;
   return {flipped:node.classList.contains('mq-track-menu-above'),oppositeSide,
    fitsViewport:menu.left>=0&&menu.right<=innerWidth&&menu.top>=0&&menu.bottom<=innerHeight,
    sameInline:Math.abs(menu.height-field.height)<.1,
    contentOverflows:node.scrollWidth>node.clientWidth,blockLimit:getComputedStyle(node).maxBlockSize};
  },writingMode);
  assert.deepEqual(bounds,{flipped:true,oppositeSide:true,fitsViewport:true,sameInline:true,contentOverflows:true,blockLimit:'288px'},writingMode);
  await button.press('End');
  const highlighted=await menu.evaluate((node,mode)=>{
   const active=node.querySelector('.mq-track-current');
   const bounds=node.getBoundingClientRect(),row=active.getBoundingClientRect();
   const scrolled=mode==='vertical-rl'?node.scrollLeft<0:node.scrollLeft>0;
   return {text:active.textContent,scrolled,visible:row.left>=bounds.left-1&&row.right<=bounds.right+1};
  },writingMode);
  assert.deepEqual(highlighted,{text:'Extra audio 15',scrolled:true,visible:true},writingMode);
  await button.press('Escape');
  assert(await menu.isHidden());
 }finally{
  await field.evaluate((node,css)=>{
   node.style.cssText=css;
   for(const option of node.querySelectorAll('option[data-geometry-fixture]'))option.remove();
  },original);
 }
}
async function assertOuterCardSizing(panel,nativeCss){
 const proof=await panel.evaluate((panel,nativeCss)=>{
  const grid=panel.querySelector('.itemsContainer'),card=grid.querySelector('.card');
  const nativeProperties=['width','max-width','margin'];
  const properties=['inline-size','max-inline-size','margin'];
  const native=new CSSStyleSheet();native.replaceSync(nativeCss);
  const matchingRules=rules=>[...rules].flatMap(rule=>{
   if(rule instanceof CSSMediaRule){
    const children=matchingRules(rule.cssRules);
    return children.length?['@media '+rule.conditionText+' { '+children.join('\n')+' }']:[];
   }
   return rule.style&&nativeProperties.some(property=>rule.style.getPropertyValue(property))&&card.matches(rule.selectorText)?[rule.cssText]:[];
  });
  const stock=document.createElement('style');stock.textContent=matchingRules(native.cssRules).join('\n');
  document.head.append(stock);
  try{
   const owned=[...document.querySelector('link[href="details.css"]').sheet.cssRules].find(rule=>
    rule.selectorText?.includes('.mq-detail-modal-body')&&card.matches(rule.selectorText)&&
    properties.every(property=>rule.style.getPropertyValue(property)));
   if(!owned)throw Error('Missing outer Details card geometry rule');
   const read=()=>{
    const style=getComputedStyle(card);
    return {width:card.getBoundingClientRect().width,track:parseFloat(getComputedStyle(grid).gridTemplateColumns),maxWidth:style.maxWidth,
     margins:[style.marginTop,style.marginRight,style.marginBottom,style.marginLeft].map(Number.parseFloat)};
   };
   const expected=read(),priorities=[],omitted=[];
   const label=grid.querySelector('.cardText');
   const labelRule=[...document.querySelector('link[href="details.css"]').sheet.cssRules].find(rule=>
    rule.selectorText?.includes('.mq-detail-modal-body')&&label.matches(rule.selectorText)&&rule.style.getPropertyValue('padding-block-start'));
   if(!labelRule)throw Error('Missing the shared Details card label spacing rule');
   const labelInset=()=>parseFloat(getComputedStyle(label).paddingBlockStart);
   const fontUnit=parseFloat(getComputedStyle(document.documentElement).fontSize);
   const labelPadding=labelInset(),padding=labelRule.style.removeProperty('padding-block-start');
   let stockLabelPadding;
   try{stockLabelPadding=labelInset();}finally{labelRule.style.setProperty('padding-block-start',padding);}
   const logical=()=>[getComputedStyle(card).minInlineSize,getComputedStyle(label).paddingBlockStart];
   const usual=logical(),original=grid.style.cssText;
   let rotated;
   try{
    grid.style.writingMode='vertical-rl';
    grid.style.inlineSize='300px';
    const cardStyle=getComputedStyle(card),gridStyle=getComputedStyle(grid);
    rotated={constraints:logical(),size:parseFloat(cardStyle.inlineSize),track:parseFloat(gridStyle.gridTemplateColumns)};
   }finally{grid.style.cssText=original;}
   for(const property of properties){
    const priority=owned.style.getPropertyPriority(property),value=owned.style.getPropertyValue(property);
    priorities.push(priority);owned.style.removeProperty(property);
    try{omitted.push(read());}finally{owned.style.setProperty(property,value,priority);}
   }
   return {stockWidths:stock.textContent.includes('@media')&&stock.textContent.includes('.overflowPortraitCard'),
    expected,priorities,omitted,restored:read(),usual,rotated,labelPadding,stockLabelPadding,restoredLabelPadding:labelInset(),fontUnit};
  }finally{stock.remove();}
 },nativeCss);
 assert(proof.stockWidths,'retained native responsive portrait widths are active in the test');
 assert.deepEqual(proof.priorities,['','',''],'outer Details card width, max-width and margins use normal priority');
 assert(proof.expected.width>0&&Math.abs(proof.expected.width-proof.expected.track)<.1,'the native card fills its exact grid track');
 assert.equal(proof.expected.maxWidth,'none');
 assert.deepEqual(proof.expected.margins,[0,0,0,0]);
 assert.deepEqual(proof.rotated.constraints,proof.usual,'gallery card limits and label padding follow the writing mode');
 assert(Math.abs(proof.labelPadding-proof.fontUnit*.5)<.02,'gallery labels keep the half-rem gap below artwork');
 assert.notEqual(proof.stockLabelPadding,proof.labelPadding,'omitting label spacing restores native padding');
 assert.equal(proof.restoredLabelPadding,proof.labelPadding,'restoring the shared rule restores the label gap');
 assert(proof.rotated.track>0&&Math.abs(proof.rotated.size-proof.rotated.track)<.1,'the rotated card fills its exact inline grid track');
 const [withoutWidth,withoutMax,withoutMargins]=proof.omitted;
 assert(Math.abs(withoutWidth.width-proof.expected.width)>1,'omitting only width restores the native responsive card width');
 assert.deepEqual(withoutWidth,{...proof.expected,width:withoutWidth.width},'the native width control leaves max-width and margins intact');
 assert.deepEqual(withoutMax,proof.expected,'native max-width already permits the full track');
 assert.deepEqual(withoutMargins,proof.expected,'native outer-card margins already resolve to zero');
 assert.deepEqual(proof.restored,proof.expected);
}
async function assertNextUpCardWidth(page,width){
 const nativeFile=nativeFiles(root).main;
 const nativeCss=fs.readFileSync(path.join(root,nativeFile),'utf8');
 const detailCss=fs.readFileSync(path.join(root,nativeDetailsStyles.details),'utf8');
 const boxGutters=detailCss.match(/\[dir=(?:ltr|rtl)\] \.itemsContainer>\.card>\.cardBox\{[^{}]+\}/g);
 assert.equal(boxGutters?.length,2,'the retained Jellyfin Details card-box gutters cover both directions');
 const markup=legacyCard('next-episode','Episode','backdrop.svg')
  .replace('portraitCard','overflowBackdropCard').replace('cardPadder-portrait','cardPadder-overflowBackdrop');
 const proof=await page.locator('.nextUpSection').evaluate((section,{markup,nativeCss,boxGutters})=>{
  section.classList.remove('hide');
  const grid=section.querySelector('.nextUpItems');
  // Jellyfin adds itemsContainer when it upgrades the native items container.
  grid.classList.add('itemsContainer');
  section.dir=getComputedStyle(section).direction;
  grid.innerHTML=markup;
  const card=grid.querySelector('.overflowBackdropCard');
  const box=card.querySelector('.cardBox');
  const title=section.querySelector('.sectionTitle');
  window.f05NextUpCard=card;
  const native=new CSSStyleSheet();
  native.replaceSync(nativeCss);
  const nativeRules=rules=>[...rules].flatMap(rule=>{
   if(rule instanceof CSSMediaRule){
    const children=nativeRules(rule.cssRules);
    return children.length?['@media '+rule.conditionText+' { '+children.join('\n')+' }']:[];
   }
   const nativeWidth=rule.selectorText?.includes('.overflowBackdropCard')&&rule.style.getPropertyValue('width')&&card.matches(rule.selectorText);
   const nativeHeading=rule.selectorText?.includes('.sectionTitle-cards')&&rule.style.getPropertyValue('padding-top')&&title.matches(rule.selectorText);
   const nativeBottom=rule.selectorText?.includes('.cardBox-bottompadded')&&rule.style.getPropertyPriority('margin-bottom')==='important'&&box.matches(rule.selectorText);
   return nativeWidth||nativeHeading||nativeBottom?[rule.cssText]:[];
  });
  const stock=document.createElement('style');
  stock.textContent=[...nativeRules(native.cssRules),...boxGutters].join('\n');
  document.head.append(stock);
  const rules=[...document.querySelector('link[href="details.css"]').sheet.cssRules];
  const owned=rules.find(rule=>
   rule.selectorText?.includes('.mq-detail-next')&&card.matches(rule.selectorText)&&rule.style.getPropertyValue('inline-size'));
  const ownedHeading=rules.find(rule=>rule.selectorText?.includes('.mq-detail-next')&&title.matches(rule.selectorText)&&
   rule.style.getPropertyValue('margin-block'));
  const ownedBox=rules.find(rule=>rule.selectorText?.includes('.mq-detail-next')&&box.matches(rule.selectorText)&&
   rule.style.getPropertyValue('margin'));
  if(!owned||!ownedHeading||!ownedBox)throw Error('Missing the enhanced Next Up card, heading or artwork box rule');
  const widthOf=()=>card.getBoundingClientRect().width;
  const enhancedWidth=widthOf();
  const container=getComputedStyle(grid);
  const contentWidth=grid.getBoundingClientRect().width-
   ['paddingLeft','paddingRight','borderLeftWidth','borderRightWidth'].reduce((sum,key)=>sum+parseFloat(container[key]),0);
  const panel=section.closest('.mq-detail-next');
  const originalStyle=panel.style.cssText;
  const headingInsets=()=>{
   const style=getComputedStyle(title);
   return [style.marginBlockStart,style.marginBlockEnd,style.paddingBlockStart,style.paddingBlockEnd].map(Number.parseFloat);
  };
  const enhancedHeading=headingInsets(),headingSelector=ownedHeading.selectorText;
  ownedHeading.selectorText=':where('+headingSelector+')';
  const stockHeading=headingInsets();
  ownedHeading.selectorText=headingSelector;
  const restoredHeading=headingInsets(),rem=Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
  const boxMargins=()=>[getComputedStyle(box).marginInlineStart,getComputedStyle(box).marginInlineEnd].map(Number.parseFloat);
  const boxEdges=()=>{
   const style=getComputedStyle(box);
   return [style.marginTop,style.marginRight,style.marginBottom,style.marginLeft].map(Number.parseFloat);
  };
  const enhancedMargins=boxMargins(),enhancedEdges=boxEdges(),boxStyles=ownedBox.style.cssText;
  ownedBox.style.removeProperty('margin');
  let stockMargins,stockEdges;
  try{stockMargins=boxMargins();stockEdges=boxEdges();}finally{ownedBox.style.cssText=boxStyles;}
  const restoredMargins=boxMargins();
  const usual=getComputedStyle(title).marginBlockEnd;
  let rotated;
  try{
   panel.style.writingMode='vertical-rl';
   panel.style.inlineSize='380px';
   const cardStyle=getComputedStyle(card),gridStyle=getComputedStyle(grid);
   rotated={card:parseFloat(cardStyle.inlineSize),grid:parseFloat(gridStyle.inlineSize),
    gap:getComputedStyle(title).marginBlockEnd,max:cardStyle.maxInlineSize,edges:boxEdges()};
  }finally{panel.style.cssText=originalStyle;}
  const priority=owned.style.getPropertyPriority('inline-size'),value=owned.style.removeProperty('inline-size');
  let nativeWidth;
  try{nativeWidth=widthOf();}finally{owned.style.setProperty('inline-size',value,priority);}
  return {enhancedWidth,contentWidth,priority,nativeWidth,restored:widthOf(),hasStockMedia:stock.textContent.includes('@media'),usual,rotated,
   enhancedHeading,stockHeading,restoredHeading,rem,enhancedMargins,stockMargins,restoredMargins,enhancedEdges,stockEdges};
 },{markup,nativeCss,boxGutters});
 assert(proof.hasStockMedia,'the actual native backdrop rules include responsive widths');
 assert.equal(proof.priority,'','the native Next Up artwork card uses normal priority');
 assert(proof.enhancedWidth>0&&Math.abs(proof.enhancedWidth-proof.contentWidth)<.1,'Next Up fills its container');
 assert(proof.rotated.grid>0&&Math.abs(proof.rotated.card-proof.rotated.grid)<.1,'Next Up fills the grid along the inline axis');
 assert.equal(proof.rotated.gap,proof.usual,'the Next Up heading gap follows the block axis');
 assert.deepEqual(proof.enhancedHeading,[0,proof.rem*.75,0,0],'the owned heading gap beats late native margin and padding');
 assert(proof.stockHeading[1]===0&&proof.stockHeading[2]>0,'dropping the selector weight restores Jellyfin heading padding');
 assert.deepEqual(proof.restoredHeading,proof.enhancedHeading);
 assert.deepEqual(proof.enhancedMargins,[0,0],'the native card-artwork box fills both inline edges');
 assert(proof.stockMargins[0]===0&&proof.stockMargins[1]>0,'removing the owned margin exposes the late native end gutter');
 assert(proof.stockEdges[2]>0,'the Jellyfin artwork card has native bottom spacing');
 assert.deepEqual(proof.enhancedEdges,[0,0,proof.stockEdges[2],0],'the native card-artwork box retains its bottom spacing');
 assert.deepEqual(proof.restoredMargins,proof.enhancedMargins);
 assert.deepEqual(proof.rotated.edges,proof.enhancedEdges,'the native card margins follow the same cascade under vertical writing');
 assert.equal(proof.rotated.max,'none','native Next Up width limits are cleared on the inline axis');
 assert(Math.abs(proof.nativeWidth-width*(width===360?.72:.231))<.1,'omitting width restores the exact native responsive width');
 assert.equal(proof.restored,proof.enhancedWidth);
 return {enhancedWidth:proof.enhancedWidth,nativeWidth:proof.nativeWidth,enhancedMargins:proof.enhancedMargins,stockMargins:proof.stockMargins};
}
async function assertNextUpLook(page,proof,enhanced){
 const observed=await page.locator('.nextUpItems .overflowBackdropCard').evaluate(card=>{
  const box=getComputedStyle(card.querySelector('.cardBox'));
  return {retained:card===window.f05NextUpCard,enhanced:!!card.closest('.mq-detail-next'),width:card.getBoundingClientRect().width,
   margins:[box.marginInlineStart,box.marginInlineEnd].map(Number.parseFloat)};
 });
 const width=enhanced?proof.enhancedWidth:proof.nativeWidth;
 assert.equal(observed.retained,true);
 assert.equal(observed.enhanced,enhanced);
 assert(Math.abs(observed.width-width)<.1,'the live Next Up card follows the actual Customize choice');
 assert.deepEqual(observed.margins,enhanced?proof.enhancedMargins:proof.stockMargins,'the native gutter follows the actual Customize choice');
}
async function assertModalScroller(panel,desktop){
 if(desktop)await panel.locator('.emby-scrollbuttons > .emby-scrollbuttons-button').last().waitFor({state:'attached',timeout:5000});
 const proof=await panel.evaluate(panel=>{
  const frame=panel.querySelector('[is="emby-scroller"]'),slider=frame.querySelector('.scrollSlider');
  const rules=[...document.querySelector('link[href="details.css"]').sheet.cssRules];
  const rule=rules.find(rule=>
   rule.selectorText?.includes('.mq-detail-modal-body')&&frame.matches(rule.selectorText)&&
   rule.style.getPropertyValue('overflow')&&rule.style.getPropertyValue('block-size'));
  if(!rule)throw Error('Missing the native Details scroller wrapper rule');
  const hadScrollX=frame.classList.contains('scrollX');
  // The stock scroll engine adds this class on its native-scroll path.
  frame.classList.add('scrollX');
  try{
   const read=()=>{
    const style=getComputedStyle(frame);
    return {overflow:[style.overflowX,style.overflowY],frameHeight:frame.clientHeight,
     contentHeight:slider.getBoundingClientRect().height,inline:[frame.style.overflow,frame.style.height]};
   };
   const enhanced=read(),priorities={},omitted={};
   let fixedHeight;
   for(const property of ['overflow','block-size']){
    const priority=priorities[property]=rule.style.getPropertyPriority(property);
    const value=rule.style.getPropertyValue(property);
    rule.style.removeProperty(property);
    try{
     omitted[property]=read();
     if(property==='block-size'){
      rule.style.setProperty(property,'32px');
      fixedHeight=read();
     }
    }finally{rule.style.setProperty(property,value,priority);}
   }
   const sliderRule=rules.find(rule=>
    rule.selectorText?.includes('.mq-detail-modal-body .itemsContainer')&&slider.matches(rule.selectorText)&&
    rule.style.getPropertyValue('transform'));
   const title=frame.parentElement.querySelector(':scope > h2.sectionTitle');
   const buttons=frame.parentElement.querySelector(':scope > .emby-scrollbuttons');
   const controlsRule=rules.find(rule=>rule.selectorText?.includes('.mq-detail-modal-body .sectionTitle')&&
    title.matches(rule.selectorText)&&(!buttons||buttons.matches(rule.selectorText))&&rule.style.getPropertyValue('display'));
   const width=sliderRule?.style.getPropertyValue('inline-size'),display=controlsRule?.style.getPropertyValue('display');
   if(width!=='100%'||display!=='none')throw Error('Missing the native Details slider width or duplicate controls rule');
   const widthPriority=sliderRule.style.getPropertyPriority('inline-size'),displayPriority=controlsRule.style.getPropertyPriority('display');
   const readWidth=()=>{
    const style=getComputedStyle(frame);
    const available=frame.clientWidth-parseFloat(style.paddingLeft)-parseFloat(style.paddingRight);
    return {available,slider:slider.getBoundingClientRect().width};
   };
   const fullWidth=readWidth();
   let autoWidth,halfWidth;
   sliderRule.style.removeProperty('inline-size');
   try{
    autoWidth=readWidth();
    sliderRule.style.setProperty('inline-size','50%');
    halfWidth=readWidth();
   }finally{sliderRule.style.setProperty('inline-size',width,widthPriority);}
   const readDisplays=()=>[getComputedStyle(title).display,buttons?getComputedStyle(buttons).display:null];
   const hiddenDisplays=readDisplays();
   let stockDisplays;
   controlsRule.style.removeProperty('display');
   try{stockDisplays=readDisplays();}finally{controlsRule.style.setProperty('display',display,displayPriority);}
   const gallery={widthPriority,displayPriority,fullWidth,autoWidth,halfWidth,restoredWidth:readWidth(),
    hiddenDisplays,stockDisplays,restoredDisplays:readDisplays(),inline:[slider.style.width,title.style.display,buttons?.style.display||''],
    buttonCount:buttons?.querySelectorAll('button.emby-scrollbuttons-button').length||0};
   const inlineTransform=slider.style.transform;
   // The retained component writes nowrap; the engine boundary writes the translate.
   slider.style.transform='translateX(-350px)';
   try{
    const style=getComputedStyle(slider);
    return {enhanced,priorities,omitted,fixedHeight,restored:read(),gallery,sliderPriorities:
     ['white-space','transform'].map(property=>sliderRule.style.getPropertyPriority(property)),
     sliderInline:[slider.style.whiteSpace,slider.style.transform],sliderComputed:[style.whiteSpace,style.transform]};
   }finally{slider.style.transform=inlineTransform;}
  }finally{frame.classList.toggle('scrollX',hadScrollX);}
 });
 assert.deepEqual(proof.priorities,{overflow:'','block-size':''},'the native Details scroller wrapper uses normal overflow and size priority');
 const {gallery}=proof;
 assert.deepEqual([gallery.widthPriority,gallery.displayPriority],['',''],'the native Details slider width and duplicate controls use normal priority');
 assert.deepEqual(gallery.inline,['','',''],'native slider width, title and scroll button display have no inline override');
 assert.equal(gallery.buttonCount,desktop?2:0,'only the native desktop scroller mounts both buttons');
 const {available,slider}=gallery.fullWidth;
 assert(available>0&&Math.abs(slider-available)<1,'the native gallery fills its frame');
 assert.deepEqual(gallery.autoWidth,gallery.fullWidth,'native automatic width also fills the frame');
 assert(gallery.halfWidth.available===available&&Math.abs(gallery.halfWidth.slider-available/2)<1,
  'halving only the slider width changes the grid and preserves its frame width');
 assert.deepEqual(gallery.restoredWidth,gallery.fullWidth);
 assert.deepEqual(gallery.hiddenDisplays,['none',desktop?'none':null],'the retained heading and desktop scroll controls stay hidden');
 assert.deepEqual(gallery.stockDisplays,['block',desktop?'flex':null],'omitting only display restores the native heading and scroll controls');
 assert.deepEqual(gallery.restoredDisplays,gallery.hiddenDisplays);
 assert.deepEqual(proof.enhanced.overflow,['visible','visible']);
 assert.deepEqual(proof.enhanced.inline,['',''],'the native desktop and phone wrappers have no inline size or overflow');
 assert(proof.enhanced.contentHeight>32&&proof.enhanced.frameHeight+1>=proof.enhanced.contentHeight,'the expanded scroller fits all of its native card content');
 assert.deepEqual(proof.omitted.overflow,{...proof.enhanced,overflow:['auto','hidden']},'omitting only overflow restores the native scroll frame');
 assert.deepEqual(proof.omitted['block-size'],proof.enhanced,'native auto height already fits the retained slider');
 assert(proof.fixedHeight.frameHeight<proof.enhanced.frameHeight&&proof.fixedHeight.frameHeight<proof.fixedHeight.contentHeight,
  'a fixed height reduces the scroller frame independently of the slider');
 assert.deepEqual(proof.restored,proof.enhanced);
 assert.deepEqual(proof.sliderPriorities,['important','important']);
 assert.deepEqual(proof.sliderInline,['nowrap','translateX(-350px)']);
 assert.deepEqual(proof.sliderComputed,['normal','none'],'native inline whitespace and transform still lose on the inner slider');
}
async function assertDetailsDialogAxes(page){
 const opener=page.getByRole('button',{name:'Details',exact:true});
 await opener.click();
 const panel=page.locator('.mq-detail-modal--details');
 await panel.waitFor({state:'visible'});
 const proof=await panel.evaluate(node=>{
  const head=node.querySelector('.mq-detail-modal-head'),body=node.querySelector('.mq-detail-modal-body');
  const close=head.querySelector('.mq-detail-modal-close'),icon=close.querySelector('svg');
  const group=body.querySelector('.itemDetailsGroup');
  const stock=document.createElement('style');
  stock.textContent='.itemDetailsGroup { margin-top: 1.5em; }';
  const rules=[...document.querySelector('link[href="details.css"]').sheet.cssRules];
  const spacing=rules.find(rule=>rule.selectorText?.includes('.itemDetailsGroup')&&group.matches(rule.selectorText))?.style;
  if(!spacing)throw Error('Missing Details metadata spacing rule');
  const gap=spacing.getPropertyValue('margin-block-start');
  const read=()=>{
   const modalStyle=getComputedStyle(node),headerStyle=getComputedStyle(head),bodyStyle=getComputedStyle(body);
   const buttonStyle=getComputedStyle(close),iconStyle=getComputedStyle(icon);
   return [modalStyle.maxInlineSize,modalStyle.maxBlockSize,headerStyle.borderBlockEndWidth,headerStyle.paddingBlockStart,
    headerStyle.paddingInlineStart,bodyStyle.minBlockSize,bodyStyle.overflowX,bodyStyle.overflowY,
    buttonStyle.blockSize,buttonStyle.inlineSize,iconStyle.blockSize,iconStyle.inlineSize,getComputedStyle(group).marginBlockStart];
  };
  const mode=node.style.writingMode,size=group.style.blockSize;
  document.head.append(stock);
  try{
   group.style.blockSize='1600px';
   const usual=read();
   const expectedGap=parseFloat(getComputedStyle(document.documentElement).fontSize)*0.75;
   const nativeGap=parseFloat(getComputedStyle(group).fontSize)*1.5;
   spacing.removeProperty('margin-block-start');
   const fallback=parseFloat(getComputedStyle(group).marginBlockStart);
   spacing.setProperty('margin-block-start',gap);
   body.scrollTop=64;
   const down=body.scrollTop;
   node.style.writingMode='vertical-rl';
   const rotated=read();
   body.scrollLeft=-64;
   return {usual,rotated,down,left:body.scrollLeft,expectedGap,nativeGap,fallback};
  }finally{
   spacing.setProperty('margin-block-start',gap);
   stock.remove();
   node.style.writingMode=mode;
   group.style.blockSize=size;
   body.scrollTop=0;
   body.scrollLeft=0;
  }
 });
 assert(Math.abs(parseFloat(proof.usual.at(-1))-proof.expectedGap)<0.05,'Details metadata beats the late native margin');
 assert(Math.abs(proof.fallback-proof.nativeGap)<0.05,'the native margin returns without the Details override');
 assert.deepEqual(proof.rotated,proof.usual,'Details dialog includes the same axis limits, header divider and content spacing after rotation');
 assert.deepEqual([proof.down,proof.left],[64,-64],'overflowing metadata scrolls inside the dialog on both block axes');
 await page.keyboard.press('Escape');
 await panel.waitFor({state:'hidden'});
 assert(await opener.evaluate(node=>document.activeElement===node),'Details dialog restores focus to its original launcher');
 await page.waitForFunction(()=>!history.state?.velvetfinPanel);
}
async function assertDetailsDialogStack(page){
 const owner=page.locator('#itemDetailPage');
 await owner.evaluate(node=>node.classList.add('mainAnimatedPage'));
 const native=await page.addStyleTag({content:'.mainAnimatedPage { contain: style size !important; }'});
 const opener=page.getByRole('button',{name:'Details',exact:true});
 const dialog=owner.locator('.mq-detail-modal--details');
 const state=()=>owner.evaluate(node=>[getComputedStyle(node).contain,getComputedStyle(node).zIndex]);
 const scrollLock=()=>page.evaluate(()=>[getComputedStyle(document.documentElement).overflow,
  getComputedStyle(document.body).overflow,getComputedStyle(document.documentElement).scrollbarGutter]);
 try{
  const before=await state();
  const beforeLock=await scrollLock();
  await opener.click();
  await dialog.waitFor({state:'visible'});
  assert.deepEqual(await state(),['none','2000'],'the Details dialog lifts the page and clears late native containment');
  assert.deepEqual(await scrollLock(),['hidden','hidden','stable'],'the modal locks native scrolling and retains the scrollbar gutter');
  const hits=await dialog.evaluate(node=>{
   const overlay=node.closest('.mq-detail-overlay');
   const layer=document.createElement('div');
   layer.style.cssText='position:fixed;inset:0 0 auto;height:12px;z-index:1000';
   document.body.append(layer);
   try{
    const aboveHeader=overlay.contains(document.elementFromPoint(2,2));
    layer.style.zIndex='999999';
    return [aboveHeader,document.elementFromPoint(2,2)===layer];
   }finally{layer.remove();}
  });
  assert.deepEqual(hits,[true,true],'Details covers the header and leaves the native dialog layer above it');
  await page.keyboard.press('Escape');
  await dialog.waitFor({state:'hidden'});
  await page.waitForFunction(()=>!history.state?.velvetfinPanel);
  assert.deepEqual(await state(),before,'closing the Details dialog restores native containment and stacking');
  assert.deepEqual(await scrollLock(),beforeLock,'closing releases both scroll locks and restores the gutter');
 }finally{
  await native.evaluate(node=>node.remove());
  await owner.evaluate(node=>node.classList.remove('mainAnimatedPage'));
 }
}
async function assertNativeTvScroller(page,stockCss){
 const stock=await page.addStyleTag({content:stockCss});
 try{
  const proof=await page.locator('#similarCollapsible [is="emby-scroller"]').evaluate(frame=>{
   const {Details}=window.testVelvetfin,root=document.documentElement;
   const layout=root.classList.contains('layout-desktop')?'layout-desktop':'layout-mobile';
   const item={Id:'fixture-movie',Type:'Movie',Name:'Fixture movie',ServerId:'server',BackdropImageTags:['art']};
   root.classList.replace(layout,'layout-tv');
   frame.classList.add('scrollX');
   // Jellyfin's animated TV scroll engine writes this inline on its frame.
   frame.style.overflow='hidden';
   try{
    Details.apply(item);
    return {enhanced:!!frame.closest('.mq-detail-layout'),overflow:getComputedStyle(frame).overflow,
     scrollbar:getComputedStyle(frame,'::-webkit-scrollbar').display};
   }finally{
    frame.style.removeProperty('overflow');frame.classList.remove('scrollX');
    root.classList.replace('layout-tv',layout);Details.apply(item);
   }
  });
  assert.deepEqual(proof,{enhanced:false,overflow:'hidden',scrollbar:'none'},'TV retains the stock scroll frame and scrollbar behavior');
 }finally{await stock.evaluate(node=>node.remove());}
}
async function assertModalGutters(page,desktop){
 const probeSource=fs.readFileSync(path.join(root,'tools/real/probe-routes.js'),'utf8');
 const start="        if (process.env.VF_DETAILS_MODAL_GUTTERS === '1' && item.name === 'legacy-details-series') {";
 const end="        if (measureScrollFrame && item.name === 'legacy-details-episode') {";
 const first=probeSource.indexOf(start),last=probeSource.indexOf(end,first);
 assert(first>=0&&last>first,'the actual Series card-box probe branch is present');
 const AsyncFunction=Object.getPrototypeOf(async function(){}).constructor;
 const probe=new AsyncFunction('raw','m','rowOf','item','device','process',probeSource.slice(first,last));
 const series=await page.evaluateHandle(markup=>{
  const section=document.getElementById('listChildrenCollapsible');
  const other=document.getElementById('childrenCollapsible');
  const container=section.querySelector('.itemsContainer');
  const original=document.createDocumentFragment();
  const classes=section.className,otherClasses=other.className;
  while(container.firstChild)original.append(container.firstChild);
  container.innerHTML=markup;
  section.classList.remove('hide');other.classList.add('hide');
  return {section,other,container,original,classes,otherClasses,box:container.querySelector('.cardBox')};
 },legacyCard('margin-season','Season','backdrop.svg'));
 try{
  const raw={locator(selector){
   const locator=page.locator(selector);
   return {first:()=>({waitFor:options=>{
    assert.deepEqual(options,{state:'visible',timeout:15000},'the native probe retains its real wait contract');
    return locator.first().waitFor(options);
   }}),evaluateAll:callback=>locator.evaluateAll(callback)};
  }};
  const measure=async()=>{
   const measured={lookClass:true},row={};
   await probe(raw,measured,()=>row,{name:'legacy-details-series'},desktop?'desktop':'phone',
    {env:{VF_DETAILS_MODAL_GUTTERS:'1'}});
   return {measured,row};
  };
  const positive=await measure();
  assert.deepEqual(positive.row,{},'the actual native Series section passes the probe');
  assert.deepEqual(positive.measured.episodeCardBoxes,[{itemId:'margin-season',type:'Season',enhanced:true,margins:[0,0,0,0]}]);
  await series.evaluate(state=>state.box.style.setProperty('margin','7px','important'));
  const broken=await measure();
  assert.match(broken.row.error,/Native Details child card-box margins changed/,'the real probe rejects a painted wrong margin');
 }finally{
  await series.evaluate(state=>{
   state.container.replaceChildren(state.original);
   state.section.className=state.classes;state.other.className=state.otherClasses;
  });
  await series.dispose();
 }
 const nativeFile=nativeFiles(root).main;
 const nativeCss=fs.readFileSync(path.join(root,nativeFile),'utf8');
 const lateRules=nativeCss.match(/(?<![^{}])(?:\[dir=(?:ltr|rtl)\] \.padded-right|(?:\.layout-mobile )?\.verticalSection-extrabottompadding|\.itemsContainer(?:,\.vertical-list)?)\{[^{}]+\}/g);
 assert(lateRules?.some(rule=>rule.startsWith('[dir=ltr] .padded-right{'))&&
  lateRules.some(rule=>rule.startsWith('.verticalSection-extrabottompadding{'))&&
  lateRules.some(rule=>rule.startsWith('.itemsContainer,.vertical-list{')&&rule.includes('display:flex'))&&
  lateRules.includes('.itemsContainer{margin:0 auto}'),'retained Jellyfin gutters and grid rules are present');
 const scrollerRules=nativeCss.match(/(?<![^{}])\s*(?:\.scrollX|\.hiddenScrollX::-webkit-scrollbar,\.layout-tv \.scrollX::-webkit-scrollbar)\{[^{}]+\}/g);
 assert(scrollerRules?.some(rule=>rule.includes('overflow-x:auto;overflow-y:hidden'))&&
  scrollerRules.some(rule=>rule.includes('height:0!important')),'retained Jellyfin scroll frame and TV scrollbar rules are present');
 const scrollButtonsCss=fs.readFileSync(path.join(root,nativeDetailsStyles.scrollButtons),'utf8');
 assert(/\.emby-scrollbuttons\{[^{}]*display:flex/.test(scrollButtonsCss),'retained Jellyfin scroll button display rule is present');
 const namedEpisode=fs.readFileSync(path.join(root,'tools/fixtures/jellyfin/episode-card.html'),'utf8')
  .replaceAll('__ID__','similar-episode').replaceAll('__NAME__','Related episode');
 await page.locator('#similarCollapsible').evaluate((section,markup)=>{
  section.classList.remove('hide');
  const grid=section.querySelector('.itemsContainer');
  // Native item grids can carry the directional gutter utility.
  grid.classList.add('padded-right');
  grid.innerHTML=markup;
  grid.firstElementChild.classList.replace('portraitCard','overflowPortraitCard');
  window.testVelvetfin.Details.apply({Id:'fixture-movie',Type:'Movie',Name:'Fixture movie',ServerId:'server',BackdropImageTags:['art']});
 },legacyCard('similar-movie','Movie','backdrop.svg')+namedEpisode);
 const opener=page.getByRole('button',{name:'More Like This'});
 const panel=page.locator('.mq-detail-modal--similar');
 await opener.click();await panel.waitFor({state:'visible'});
 const stock=await page.addStyleTag({content:[...lateRules,...scrollerRules,scrollButtonsCss].join('\n')});
 try{
   const margins=await panel.evaluate((panel,{markup,nativeCss})=>{
    const detail=document.getElementById('itemDetailPage');
    const holder=document.createElement('div');
    holder.innerHTML=markup;
    const episode=holder.firstElementChild;
    detail.querySelector('.mq-detail-episodes').append(episode);
    try{
     const targets=[detail.querySelector('.trackSelections > .mq-track-enhanced'),
      panel.querySelector('.cardBox'),episode.querySelector('.cardBox')];
     const theme=document.querySelector('link[href="details.css"]');
     const rules=[...theme.sheet.cssRules];
     const owners=targets.map(node=>rules.find(rule=>rule.selectorText&&node.matches(rule.selectorText)&&
      rule.style.getPropertyValue('margin')));
     if(!owners[0]||owners.some(rule=>rule!==owners[0]))return [{shared:false}];
     const native=new CSSStyleSheet();
     native.replaceSync(nativeCss);
     const matchingRules=rules=>[...rules].flatMap(rule=>{
      if(rule instanceof CSSMediaRule){
       const children=matchingRules(rule.cssRules);
       return children.length?['@media '+rule.conditionText+' { '+children.join('\n')+' }']:[];
      }
      return rule.style&&[...rule.style].some(property=>property==='margin'||property.startsWith('margin-'))&&
       targets.some(node=>node.matches(rule.selectorText))?[rule.cssText]:[];
     });
     const nativeMargins=document.createElement('style');
     nativeMargins.textContent=matchingRules(native.cssRules).join('\n');
     if(!nativeMargins.textContent.includes('!important'))throw Error('Pinned native important margin rules are missing');
     const style=owners[0].style;
     const value=style.getPropertyValue('margin'),priority=style.getPropertyPriority('margin');
     const read=()=>targets.map(node=>{
      const style=getComputedStyle(node);
      return [style.marginTop,style.marginRight,style.marginBottom,style.marginLeft].map(Number.parseFloat);
     });
     const results=[];
     try{
      for(const order of ['native first','native last']){
       if(order==='native first')document.head.insertBefore(nativeMargins,theme);
       else document.head.append(nativeMargins);
       const active=read();
       style.removeProperty('margin');
       let omitted;
       try{omitted=read();}finally{style.setProperty('margin',value,priority);}
       results.push({order,shared:true,priority,active,omitted,restored:read()});
      }
     }finally{nativeMargins.remove();}
     return results;
    }finally{episode.remove();}
   },{markup:legacyCard('margin-episode','Episode','backdrop.svg'),nativeCss});
   for(const proof of margins){
    assert(proof.shared,'one declaration owns native track, modal and episode card-box margins');
    assert.equal(proof.priority,'important','native track and bottom-padded card margins retain their priority');
    assert(proof.active.flat().every(value=>value===0),'all three Details targets have zero margins: '+proof.order);
    assert(proof.omitted[0][2]>0,'omitting the shared margin restores native track field spacing: '+proof.order);
    for(const box of proof.omitted.slice(1))assert(box[2]>0,'omitting the shared margin restores native card-box bottom margins: '+proof.order);
    assert.deepEqual(proof.restored,proof.active,'restoring the shared declaration repairs all three targets: '+proof.order);
   }
  const proof=await panel.evaluate(node=>{
   const section=node.querySelector('.mq-detail-modal-body > .verticalSection'),grid=section.querySelector('.itemsContainer');
   const rules=[...document.querySelector('link[href="details.css"]').sheet.cssRules];
   const read=()=>{
    const style=getComputedStyle(grid);
    return [parseFloat(getComputedStyle(section).marginBottom),parseFloat(style.paddingRight),style.display,
     parseFloat(style.marginLeft),parseFloat(style.marginRight)];
   };
   // Leave room on both sides so the native auto margins resolve to a measurable gap.
   const maxWidth=grid.style.getPropertyValue('max-width'),maxWidthPriority=grid.style.getPropertyPriority('max-width');
   grid.style.setProperty('max-width','60%');
   try{
    const expected=read(),priorities=[],without=[];
    for(const [target,property] of [[section,'margin'],[grid,'padding'],[grid,'display'],[grid,'margin']]){
     const rule=rules.find(rule=>rule.selectorText?.includes('.mq-detail-modal-body')&&
      target.matches(rule.selectorText)&&rule.style.getPropertyValue(property));
     if(!rule)throw Error('Missing modal '+property+' reset');
     const priority=rule.style.getPropertyPriority(property), value=rule.style.getPropertyValue(property);
     rule.style.removeProperty(property);
     priorities.push(priority);
     try{without.push(read());}finally{rule.style.setProperty(property,value,priority);}
    }
    return {expected,priorities,without,restored:read()};
   }finally{
    grid.style.setProperty('max-width',maxWidth,maxWidthPriority);
   }
  });
  assert.deepEqual(proof.priorities.slice(0,2),['',''],'the native modal margin and padding resets use normal priority');
  assert.deepEqual(proof.priorities.slice(2),['',''],'the native Details grid display and margin use normal priority');
  assert.deepEqual(proof.expected,[0,0,'grid',0,0],'late stock CSS leaves a flush native grid with no duplicate gutters');
  assert(proof.without[0][0]>0&&proof.without[0][1]===0,'omitting only margin restores the native section gutter');
  assert(proof.without[1][0]===0&&proof.without[1][1]>0,'omitting only padding restores the native grid gutter: '+JSON.stringify(proof));
  assert.deepEqual(proof.without[2],[0,0,'flex',0,0],'omitting only grid display restores native flex without moving the grid');
  const [sectionMargin,gridPadding,display,left,right]=proof.without[3];
  assert(sectionMargin===0&&gridPadding===0&&display==='grid'&&left>0&&Math.abs(left-right)<.1,
   'omitting only grid margin restores native centering without changing display');
  assert.deepEqual(proof.restored,proof.expected);
  await assertOuterCardSizing(panel,nativeCss);
   await assertModalScroller(panel,desktop);
 }finally{
  await stock.evaluate(node=>node.remove());
  await page.keyboard.press('Escape');await panel.waitFor({state:'hidden'});
  await page.waitForFunction(()=>!history.state?.velvetfinPanel);
 }
 assert(await opener.evaluate(node=>document.activeElement===node),'closing the modal restores the native grid opener');
 await assertNativeTvScroller(page,scrollerRules.join('\n'));
}
async function assertModalArtworkFocus(page){
 await page.locator('#castContent').evaluate((container,markup)=>{
  container.closest('#itemDetailPage').style.setProperty('--mq-focus-rgb','231 31 90');
  container.closest('#castCollapsible').classList.remove('hide');
  container.innerHTML=markup;
  const art=container.querySelector('a.cardImageContainer');
  art.addEventListener('click',event=>event.preventDefault());
  art.addEventListener('focusin',()=>{art.dataset.focusEntries=String(Number(art.dataset.focusEntries||0)+1);});
  window.testVelvetfin.Details.apply({Id:'fixture-movie',Type:'Movie',Name:'Fixture movie',ServerId:'server',BackdropImageTags:['art']});
 },legacyCard('cast-person','Person','backdrop.svg'));
 const opener=page.getByRole('button',{name:'Cast & Crew'});
 const panel=page.locator('.mq-detail-modal--cast'),art=panel.locator('a.cardImageContainer');
 const close=panel.getByRole('button',{name:'Close Cast & Crew'});
 const read=()=>art.evaluate(node=>{
  const cardBox=node.closest('.cardBox'),style=getComputedStyle(cardBox);
  const color=document.createElement('span');
  color.style.color=matchMedia('(forced-colors: active)').matches?'Highlight':'rgb(var(--mq-focus-rgb))';
  cardBox.append(color);
  const expected=getComputedStyle(color).color;
  color.remove();
  return {focused:document.activeElement===node,visible:node.matches(':focus-visible'),marked:cardBox.classList.contains('mq-detail-artwork-focus'),
   focusEntries:Number(node.dataset.focusEntries||0),ring:style.outlineStyle==='solid'&&style.outlineWidth==='2px'&&style.outlineOffset==='-2px'&&style.outlineColor===expected};
 });
 await opener.click();await close.waitFor({state:'visible'});
 await page.keyboard.press('Tab');
 assert.deepEqual(await read(),{focused:true,visible:true,marked:true,focusEntries:1,ring:true},'keyboard focus paints the ring on the native card box');
 const normal=await art.evaluate(node=>{
  const box=node.closest('.cardBox'),core=document.querySelector('link[href="theme-core.css"]').sheet;
  const common=[...core.cssRules].find(rule=>rule.style?.getPropertyValue('outline')&&box.matches(rule.selectorText));
  const native=[...core.cssRules].find(rule=>rule.style?.getPropertyValue('outline')&&node.matches(rule.selectorText));
  if(!common)throw Error('Missing the shared native card and Details outline');
  const value=common.style.getPropertyValue('outline'),priority=common.style.getPropertyPriority('outline');
  const read=()=>({width:getComputedStyle(box).outlineWidth,style:getComputedStyle(box).outlineStyle,offset:getComputedStyle(box).outlineOffset});
  const before=read();let unprioritized;
  common.style.setProperty('outline',value);
  try{unprioritized=read();}finally{common.style.setProperty('outline',value,priority);}
  const late=document.createElement('style');late.textContent=[...core.cssRules].map(rule=>rule.cssText).join('\n');document.head.append(late);
  let lateCore;
  try{lateCore=read();}finally{late.remove();}
  return {shared:common===native,priority,before,unprioritized,restored:read(),lateCore};
 });
 assert(normal.shared,'the native artwork link and Details card box use the same base outline declaration');
 assert.equal(normal.priority,'important','native card boxes retain their required outline priority');
 assert.deepEqual(normal.before,{width:'2px',style:'solid',offset:'-2px'});
 assert.equal(normal.unprioritized.style,'none','removing only priority exposes the native card-box outline:none!important reset');
 assert.equal(normal.unprioritized.offset,'-2px','priority removal does not alter the owned inset');
 assert.deepEqual(normal.restored,normal.before);assert.deepEqual(normal.lateCore,normal.before,'a late core sheet cannot replace Details’ inset offset');
 await page.emulateMedia({forcedColors:'active'});
 assert((await read()).ring,'forced colors retain the native card box Highlight ring');
 const forced=await art.evaluate(node=>{
  const box=node.closest('.cardBox'),theme=document.querySelector('link[href="details.css"]').sheet;
  const media=[...theme.cssRules].filter(rule=>rule.conditionText==='(forced-colors: active)');
  const rule=media.flatMap(rule=>[...rule.cssRules]).find(rule=>rule.selectorText?.includes('.mq-detail-artwork-focus')&&box.matches(rule.selectorText));
  if(!rule)throw Error('Missing the exact enhanced Details forced-color owner');
  const property='--mq-focus-color',value=rule.style.getPropertyValue(property),priority=rule.style.getPropertyPriority(property);
  const read=()=>getComputedStyle(box).outlineColor;
  const before=read();let omitted;
  rule.style.removeProperty(property);
  try{omitted=read();}finally{rule.style.setProperty(property,value,priority);}
  return {value,priority,outlinePriority:rule.style.getPropertyPriority('outline'),before,omitted,restored:read()};
 });
 assert.equal(forced.value,'Highlight','the forced Details ring color is local to its exact owner');
 assert.equal(forced.priority,'');assert.equal(forced.outlinePriority,'','the shared normal outline retains the required priority');
 assert.equal(forced.restored,forced.before);
 if(page.context().browser().browserType().name()==='firefox')assert.notEqual(forced.omitted,forced.before,'omitting only the local token removes Firefox’s Highlight ring');
 await page.emulateMedia({forcedColors:'none'});
 await page.keyboard.press('Shift+Tab');
 assert(await close.evaluate(node=>document.activeElement===node&&getComputedStyle(node).outlineStyle==='solid'),'Close keeps its own keyboard outline');
 assert.deepEqual(await read(),{focused:false,visible:false,marked:false,focusEntries:1,ring:false},'moving to another control clears the artwork ring');
 await art.click({position:{x:8,y:8}});
 assert.deepEqual(await read(),{focused:true,visible:false,marked:false,focusEntries:2,ring:false},'pointer focus alone leaves the card box unmarked');
 const inPlaceModality=page.context().browser().browserType().name()==='chromium';
 if(inPlaceModality)await page.keyboard.press('ArrowRight');
 else{await page.keyboard.press('Shift+Tab');await page.keyboard.press('Tab');}
 await art.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
 const focusEntries=inPlaceModality?2:3;
 assert.deepEqual(await read(),{focused:true,visible:true,marked:true,focusEntries,ring:true},inPlaceModality?'keyboard modality reveals the ring without moving focus':'keyboard traversal restores the ring after pointer focus');
 await art.evaluate(node=>node.blur());
 assert.deepEqual(await read(),{focused:false,visible:false,marked:false,focusEntries,ring:false},'blur clears the ring without another focusin');
 await page.keyboard.press('Tab');await page.keyboard.press('Tab');
 assert((await read()).marked,'returning to artwork restores its focus marker');
 await page.keyboard.press('Escape');await panel.waitFor({state:'hidden'});
 assert(await opener.evaluate(node=>document.activeElement===node),'closing returns focus to the exact opener');
 assert(!(await read()).marked,'closing removes the marker from the retained native card');
 await page.waitForFunction(()=>!history.state?.velvetfinPanel);
 await page.locator('#itemDetailPage').evaluate(node=>node.style.removeProperty('--mq-focus-rgb'));
}
for(const engine of ['chromium','firefox','webkit'])test('F05 '+engine+' desktop and phone retain metadata Details, native playback and optout',async()=>{
 fs.mkdirSync(base,{recursive:true});const output=fs.mkdtempSync(path.join(base,'f05-browser-'));let browser,server;
 try{
 const python=process.env.PYTHON||(process.platform==='win32'?'python':'python3');
 const built=spawnSync(python,[path.join(root,'tools/build_browser_tests.py'),'--output',output],{cwd:root,encoding:'utf8'});
 if(built.error||built.status!==0)throw built.error||Error(built.stdout+built.stderr);
 let html=fs.readFileSync(path.join(output,'episode.html'),'utf8').replace('<script src="episode-setup.js"></script>','<script>'+setup+'</script>').replace('<meta charset="utf-8">','<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">');
 html=html.replace('<script src="velvetfin.js">','<script src="boot.js"></script><script src="velvetfin.js">');
 html=html.replace('</style>','\n.fixture-controls{position:relative;z-index:10;display:flex;flex-wrap:wrap;gap:8px;padding:8px}.fixture-controls button{min-height:44px}.dialogContainer{position:fixed;inset:auto 0 0;z-index:999999;background:#222;padding:16px}#videoOsdPage{position:fixed;inset:0;background:black}#videoOsdPage button{margin:16px;padding:12px}\n</style>');
 server=http.createServer((req,res)=>{const url=new URL(req.url,'http://localhost'),name=path.basename(url.pathname);if(name==='index.html'){res.writeHead(200,{'Content-Type':'text/html'});res.end(html);return;}const file=path.join(output,name);if(path.dirname(file)!==output){res.writeHead(403);res.end();return;}fs.readFile(file,(err,data)=>{if(err){res.writeHead(404);res.end();return;}res.writeHead(200,{'Content-Type':({'.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml'})[path.extname(file)]||'application/octet-stream'});res.end(data);});});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin='http://127.0.0.1:'+server.address().port;
 browser=await engines[engine].launch({headless:true});
 for(const width of [1440,360]){
 const page=await browser.newPage({viewport:{width,height:900},hasTouch:width===360});const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.route('**/*',route=>route.request().url().startsWith(origin+'/')?route.continue():route.abort());
 await page.goto(origin+'/web/index.html?layout='+(width===360?'mobile':'desktop')+'#/details?id=fixture-movie');await page.waitForFunction(()=>window.f05Ready);
 await page.waitForFunction(()=>document.querySelectorAll('.mq-track-control').length===4);
 if(engine==='chromium')await assertNativeTrackChildren(page);
 if(engine==='chromium')await assertModalGutters(page,width===1440);
 await assertDetailsDialogAxes(page);
 if(width===1440)await assertDetailsDialogStack(page);
 if((engine==='chromium'||engine==='firefox')&&width===1440)await assertModalArtworkFocus(page);
 const nextUp=engine==='chromium'?await assertNextUpCardWidth(page,width):null;
 const baseline=await invariant(page);assert.equal(baseline.synopses,1);assert.equal(baseline.tracks,2);assert.equal(baseline.backdrop,'fixed');
 const gate=()=>page.evaluate(()=>document.getElementById('velvetfin-theme').disabled);
 const waitForLook=async()=>{
  await page.waitForFunction(()=>['velvetfin-theme','velvetfin-details'].every(id=>{
   const link=document.getElementById(id);
   return link&&!link.disabled&&link.sheet&&!link.sheet.disabled&&link.sheet.cssRules.length>0;
  }));
  await page.locator('#itemDetailPage.mq-detail-layout').waitFor({state:'attached'});
 };
 // Drive the actual Customize controls over Details. Preview must not save.
 async function openLook(){await page.locator('#customize').click();await page.locator('.mqx-panel').waitFor({state:'visible'});const head=page.locator('[aria-controls="mqx-sec-look"]');if(await head.getAttribute('aria-expanded')!=='true')await head.click();}
 const look=()=>page.locator('.mqx-panel [aria-label="Velvetfin look"]');
 const closePanel=async()=>{
  const close=page.locator('.mqx-x');
  const witness=await close.evaluateHandle(button=>{
   const scrim=button.closest('.mqx-scrim'),result={detached:false};
   button.addEventListener('click',()=>{result.detached=!scrim.isConnected;},{once:true});
   return result;
  });
  try{
   await close.click();
   assert((await witness.jsonValue()).detached,'Customize removes the panel during the Close click');
  }finally{await witness.dispose();}
  await page.locator('.mqx-panel').waitFor({state:'detached'});
  await page.waitForFunction(()=>!history.state?.velvetfinPanel);
 };
 await openLook();
 assert.equal(await page.locator('.mqx-panel').evaluate(node=>getComputedStyle(node).animationName),width===360?'mqx-sheet-in':'mqx-in',
  'Customize retains its layout-specific opening animation');
 await look().click();assert.equal(await gate(),true);assert.equal(await page.locator('.mq-detail-layout').count(),0);assert(await page.locator('.overview').isVisible());assert.equal(await page.evaluate(()=>testVelvetfin.Prefs.values.theme),'on');
 assert(await page.locator('.selectAudioContainer').evaluate(field=>window.f05Native.audioChildren.every(
  node=>node.parentElement===field&&getComputedStyle(node).display!=='none')),'personal opt-out restores the same select, label and arrow');
 if(nextUp)await assertNextUpLook(page,nextUp,false);
 await page.evaluate(()=>{testVelvetfin.Prefs.apply();testVelvetfin.Details.apply({Id:'fixture-movie',Type:'Movie',Name:'Fixture movie',ServerId:'server',BackdropImageTags:['art']});});assert.equal(await page.locator('.mq-detail-layout').count(),0,'async refresh must keep draft Off');
 await look().click();assert.equal(await gate(),false);await waitForLook();assert.deepEqual(await invariant(page),baseline);
 if(nextUp)await assertNextUpLook(page,nextUp,true);
 await look().click();await closePanel();await waitForLook();assert.deepEqual(await invariant(page),baseline);assert.equal(await page.evaluate(()=>window.f05Saves.length),0,'cancel must not write draft');
 await openLook();await look().click();await page.locator('.mqx-done').click();await page.locator('.mqx-panel').waitFor({state:'detached'});await page.waitForFunction(()=>!history.state?.velvetfinPanel);assert.equal(await page.evaluate(()=>window.f05Saved.theme),'off');assert.equal(await page.locator('.mq-detail-layout').count(),0);
 await openLook();await look().click();await waitForLook();assert.deepEqual(await invariant(page),baseline);assert.equal(await page.evaluate(()=>testVelvetfin.Prefs.values.theme),'off');await page.keyboard.press('Escape');await page.locator('.mqx-panel').waitFor({state:'detached'});await page.waitForFunction(()=>!history.state?.velvetfinPanel);assert.equal(await page.locator('.mq-detail-layout').count(),0);assert.equal(await page.evaluate(()=>window.f05Saves.length),1,'cancel On from saved Off must not persist');
 await openLook();await look().click();await page.locator('.mqx-done').click();await page.locator('.mqx-panel').waitFor({state:'detached'});await page.waitForFunction(()=>!history.state?.velvetfinPanel);assert.equal(await page.evaluate(()=>window.f05Saved.theme),'on');await waitForLook();assert.deepEqual(await invariant(page),baseline);assert.equal(await page.evaluate(()=>testVelvetfin.Prefs.lookPreview),null);
 await page.locator('#theme-video').click();assert.equal(await gate(),false,'theme media must not acquire player gate');assert.deepEqual(await invariant(page),baseline);
 await page.locator('#metadata').click();assert.equal(await gate(),false,'metadata keeps the Details stylesheet on');assert.deepEqual(await invariant(page),baseline,'metadata must preserve owned Details geometry and controls');
 await page.locator('#save-metadata').click();await page.waitForFunction(()=>!document.getElementById('velvetfin-theme').disabled);await page.waitForFunction(()=>document.querySelector('.mq-detail-synopsis-preview').textContent==='Saved metadata synopsis');
 const track=page.locator('.selectAudioContainer > .mq-track-control');
 if(width===1440)await assertTrackPointerStyles(page,track);
 await track.click();
 if(width===1440){
  await assertTrackDimensions(page);
  assert.deepEqual(await track.evaluate(node=>{
   const icon=getComputedStyle(node.querySelector('svg'));
   return [node.getAttribute('aria-expanded'),icon.transform];
  }),['true','matrix(-1, 0, 0, -1, 0, 0)'],'opening the track menu turns the chevron');
  const checks=await page.locator('.mq-track-menu:not([hidden]) [role="option"]').evaluateAll(options=>options.map(option=>({
   selected:option.getAttribute('aria-selected')==='true',visible:getComputedStyle(option.querySelector('svg')).visibility==='visible'
  })));
  assert.equal(checks.filter(check=>check.selected).length,1);
  assert(checks.every(check=>check.selected===check.visible),'only the selected track shows a check');
 }
 await page.locator('.mq-track-menu:not([hidden]) [role="option"]').nth(1).click();assert.equal(await page.evaluate(()=>window.f05Native.audio.value),'ja');assert.equal(await page.evaluate(()=>window.f05Changes),1);
 if(width===1440)for(const mode of ['vertical-rl','vertical-lr'])await assertTrackMenuFitsViewport(page,mode);
 await page.locator('#playback').click();assert.equal(await gate(),false);assert.equal(await page.locator('#videoOsdPage').evaluate(n=>getComputedStyle(n).position),'fixed');await page.locator('#pause').click();assert.equal(await page.evaluate(()=>window.f05PlayClicks),1);assert.equal(await gate(),false,'paused native player retains the look');await page.locator('#exit').click();await page.waitForFunction(()=>!document.getElementById('velvetfin-theme').disabled);
 await page.locator('#optout').click();assert.equal(await gate(),true);assert.equal(await page.locator('.mq-detail-layout').count(),0);
 assert(await page.evaluate(()=>{const n=window.f05Native;return n.audio===document.querySelector('.selectAudio')&&n.tracks.parentNode===n.parent&&n.order.every((node,i)=>n.parent.childNodes[i]===node)&&!document.documentElement.classList.contains('mq-look-on');}),'optout restores exact live native nodes/order');
 assert(await page.locator('.overview').isVisible());assert(await page.locator('.selectAudio').isVisible());await page.selectOption('.selectAudio','en');assert.equal(await page.evaluate(()=>window.f05Changes),2,'native select keeps its original event listener');assert.deepEqual(errors,[]);
 await page.screenshot({path:path.join(base,'f05-'+engine+'-'+width+'-optout.png')});
 await openLook();await page.locator('.mqx-swatch[aria-label="Ocean"]').click();assert.equal(await page.evaluate(()=>document.documentElement.style.getPropertyValue('--mq-accent-rgb')),'10 132 255');
 await page.evaluate(()=>{
  const original=ApiClient.getJSON;
  const pending=new Promise(resolve=>{window.f05ConfirmReplacement=()=>resolve({CustomPrefs:{theme:'on'},defaultHidden:[],Items:[]});});
  ApiClient.getJSON=(...args)=>ApiClient.getCurrentUserId()==='replacement-person'?pending:original(...args);
  ApiClient.getCurrentUserId=()=> 'replacement-person';
 });await page.keyboard.press('Escape');await page.locator('.mqx-panel').waitFor({state:'detached'});
 assert.equal(await page.evaluate(()=>document.documentElement.style.getPropertyValue('--mq-accent-rgb')),'','retired draft colour clears without waiting for maintenance');assert.equal(await gate(),true,'unconfirmed replacement cannot inherit the retired look');assert.equal(await page.locator('.mq-detail-layout').count(),0);
 await page.evaluate(async()=>{const read=testVelvetfin.Prefs.load(true);window.f05ConfirmReplacement();await read;});
 assert.equal(await gate(),false,'the replacement account can enable its own confirmed look');assert.equal(await page.locator('.mq-detail-layout').count(),0,'confirmation cannot revive the retired Details layout');
 await page.close();
 }
 }finally{if(browser)await browser.close();if(server?.listening)await new Promise(resolve=>server.close(resolve));const target=fs.realpathSync(output),parent=fs.realpathSync(base);if(path.dirname(target)!==parent||!path.basename(target).startsWith('f05-browser-'))throw Error('Unexpected F05 fixture path');fs.rmSync(target,{recursive:true,force:true});}
});

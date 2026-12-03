'use strict';
// Actual Home, Browse and Customize controls with production CSS.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'../..'),assets=path.join(root,'plugin/src/Jellyfin.Plugin.Velvetfin/Assets');
process.env.PLAYWRIGHT_BROWSERS_PATH=path.join(root,'.test-results/playwright-browsers');
const {chromium}=require(path.join(root,'tools/test-deps/node_modules/playwright'));
const mutation=require(path.join(root,'tools/browser/mutation-fixture.cjs'));
const source=fs.readFileSync(require('../test_assets.cjs').assetPath('velvetfin.js',__filename),'utf8');
const customizeJs=fs.readFileSync(require('../test_assets.cjs').assetPath('customize.js',__filename),'utf8');
const browseJs=fs.readFileSync(require('../test_assets.cjs').assetPath('browse.js',__filename),'utf8');
const servicesJs=fs.readFileSync(require('../test_assets.cjs').assetPath('services.js',__filename),'utf8');
const previewJs=fs.readFileSync(require('../test_assets.cjs').assetPath('preview.js',__filename),'utf8');
const css=['home.css','browse.css','customize.css'].map(name=>fs.readFileSync(require('../test_assets.cjs').assetPath(name,__filename),'utf8')).join('\n');
const info=mutation.inspect(source);
const activation=info.guard?'globalThis.__stryker__={activeMutant:'+JSON.stringify(process.env.__STRYKER_ACTIVE_MUTANT__??null)+'};\n':'';
const actualSource=activation+require('../dom_runtime.cjs').buildFullRuntime(source,'touchFixture','Hero,buildRow,Prefs,Data,Customize,Browse,Home,Services');
const labels=['customize','play','list','released','movies'];
function intersects(a,b){return Math.min(a.right,b.right)-Math.max(a.left,b.left)>0.5&&Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>0.5;}
async function fixture(browser,{width,height,rtl}){
 const context=await browser.newContext({viewport:{width,height},hasTouch:true,reducedMotion:'reduce'});
 try{
  const page=await context.newPage();
  await page.route('**/*',route=>{
   const request=new URL(route.request().url());
   if(request.hostname==='fixture.invalid'&&/^\/Items\/[^/]+\/Images\/Primary$/.test(request.pathname)){
    return route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="80" height="120"><rect width="80" height="120" fill="#203040"/></svg>'});
   }
   return route.abort();
  });
  // Home classes and layout rules follow the bundled Jellyfin Web 12.2 home-html chunk and main stylesheet.
  await page.setContent('<!doctype html><html class="layout-desktop"><head><script id="velvetfin-config" type="application/json">{"home":true,"theme":true,"heroSeconds":0}</script></head><body><header class="skinHeader"><div class="headerTop flex align-items-center"><div class="headerLeft"></div><div class="headerRight"><button class="headerUserButton" aria-label="User"></button></div></div></header><div id="indexPage" class="page homePage libraryPage allLibraryPage backdropPage pageWithAbsoluteTabs withTabs hide"><div id="homeTab" class="tabContent pageTabContent is-active"></div></div></body></html>');
  await page.addStyleTag({content:':root{font-size:90%;--mq-bg-rgb:11 12 15;--mq-raised-rgb:30 32 36;--mq-text-rgb:245 245 247;--mq-dim-rgb:180 180 190;--mq-accent-rgb:255 0 100;--mq-font:Arial}*,*::before,*::after{box-sizing:border-box}body{margin:0}'});
  // Jellyfin Web 12.2 native header positioning and flex structure.
  await page.addStyleTag({content:'.skinHeader{border:0;contain:layout style paint;display:flex;flex-direction:column;left:0;padding-left:env(safe-area-inset-left);padding-right:env(safe-area-inset-right);padding-top:env(safe-area-inset-top);position:fixed;right:0;top:0;transition:background .5s ease-in-out;z-index:999}.headerTop{padding:.54em 0}.flex{display:flex}.align-items-center{align-items:center}.headerLeft{display:flex;flex-grow:1;justify-content:flex-start;overflow:hidden}.headerRight{align-items:center;display:flex;justify-content:flex-end}'});
  await page.addStyleTag({content:'.libraryPage{padding-top:7em!important}.libraryPage:not(.noSecondaryNavPage){padding-top:7.5em!important}.pageTabContent:not(.is-active){display:none!important}@media(min-width:100em){.headerTop{padding:.8em .8em}.libraryPage:not(.noSecondaryNavPage){padding-top:4.6em!important}.pageWithAbsoluteTabs:not(.noSecondaryNavPage){padding-top:6.7em!important}}'});
  await page.addStyleTag({content:css});
  await page.evaluate(()=>{window.ApiClient={serverId:()=> 'server',getCurrentUserId:()=> 'viewer',getUrl:p=>'https://fixture.invalid/'+p,
   getJSON:async url=>url.includes('DisplayPreferences/')?{CustomPrefs:{home:'on'}}:url.includes('Velvetfin/Settings')?{defaultHidden:[],textTitles:[],heroCollection:'',heroTag:''}:url.includes('UserViews')?{Items:[{Id:'library',Name:'Movies',CollectionType:'movies'}]}:{Items:[]},ajax:async()=>({})};});
  await page.addScriptTag({content:customizeJs});
  await page.addScriptTag({content:browseJs});
  await page.addScriptTag({content:servicesJs});
  await page.addScriptTag({content:previewJs});
  await page.addScriptTag({content:actualSource});
  await page.evaluate(async rtl=>{
   document.documentElement.dir=rtl?'rtl':'ltr';const {Hero,buildRow,Prefs,Data,Customize,Home}=window.touchFixture;
   if(Prefs.loading)await Prefs.loading.promise;
   document.querySelector('#indexPage').classList.remove('hide');Customize.ensureButton();
   // Let the full runtime mount and finish its owned initial render before
   // replacing its contents with the deterministic geometry fixture.
   await Home.show(document.querySelector('#indexPage'));
   const root=Home.root;if(!root||!root.isConnected)throw Error('Production Home did not mount');
   for(let attempt=0;Home.state(root).pending;attempt++){
    if(attempt>=10)throw Error('Production Home render did not settle');
    await Home.state(root).pending.promise;
   }
   const actor=Data.scope();if(Home.root!==root||!root.isConnected||root._mqUser!==actor.uid||!Data.sessionLifetime.isActive(root._mqActor))throw Error('Production Home has stale ownership');
   Home.hero?.destroy();root.replaceChildren();
   const hero=new Hero(root);root.append(hero.node);root._mqhHero=hero;Home.hero=hero;window.testHero=hero;
   hero.render([{Id:'00112233445566778899aabbccddeeff',Name:'Fixture Movie',Type:'Movie',MediaType:'Video',UserData:{},Genres:[]}]);
   const rows=document.createElement('div');rows.className='mqh-rows';root.append(rows);
   rows.append(buildRow('recent','landscape','Released This Year',null,'recent'),buildRow('latestMovies','landscape','Newly Added Movies',null,'latestMovies'));
  },rtl);
  const selectors={customize:'.mqx-hbtn',play:'.mqh-slide.is-active .mqh-btn--play',list:'.mqh-slide.is-active .mqh-mobile-list, .mqh-slide.is-active .mqh-hero-fav',released:'.mqh-row[data-row="recent"] .mqh-row-link',movies:'.mqh-row[data-row="latestMovies"] .mqh-row-link'};
  const snapshot={};
  for(const label of labels){
   const locator=page.locator(selectors[label]);await locator.waitFor({state:'visible',timeout:10000});await locator.scrollIntoViewIfNeeded();
   snapshot[label]=await locator.evaluate(node=>{const b=node.getBoundingClientRect(),x=b.left+b.width/2,y=b.top+b.height/2,hit=document.elementFromPoint(x,y),row=node.closest('.mqh-row'),track=row?.querySelector('.mqh-track')?.getBoundingClientRect();
    return {viewport:b.toJSON(),document:{left:b.left+scrollX,right:b.right+scrollX,top:b.top+scrollY,bottom:b.bottom+scrollY},hit:!!hit&&(hit===node||node.contains(hit)),trackTop:track?track.top+scrollY:null};});
  }
  const media=await page.evaluate(()=>({coarse:matchMedia('(hover: none), (pointer: coarse), (any-pointer: coarse)').matches,maxTouchPoints:navigator.maxTouchPoints,viewport:{width:innerWidth,height:innerHeight},documentWidth:document.documentElement.scrollWidth}));
  const phases={},serviceOverflow=[];
  async function center(control){
   // Scroll all real ancestors, including snap tracks, before checking geometry.
   // Wait for snap/layout to settle; do not disable clipping or snapping.
   await control.evaluate(node=>node.scrollIntoView({block:'center',inline:'center',behavior:'instant'}));
   await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  }
  async function measure(scope,only){
   const interactive=['button','a[href]','[role="button"]','input','select','textarea'];
   const controls=await page.locator((only?[scope+' '+only]:interactive.map(s=>scope+' '+s)).join(',')).elementHandles();
   assert(controls.length>0&&controls.length<=160,'phase controls missing or unexpectedly large');const observations=[];
   for(const control of controls){
    if(!await control.isVisible()||await control.evaluate(n=>!!n.closest('[aria-hidden="true"]')))continue;
    await center(control);
    // A scroll arrow can become hidden when its own scroll reaches an end.
    if(!await control.isVisible())continue;
    observations.push(await control.evaluate(node=>{
     const b=node.getBoundingClientRect(),x=b.left+b.width/2,y=b.top+b.height/2,hit=document.elementFromPoint(x,y),label=node.closest('label')||Array.from(node.labels||[])[0]||null,lb=label?.getBoundingClientRect();
     const track=node.classList.contains('mqx-switch')?getComputedStyle(node,'::before'):null,thumb=node.classList.contains('mqx-switch')?getComputedStyle(node,'::after'):null;
     return {tag:node.tagName,type:node.getAttribute('type'),role:node.getAttribute('role'),className:String(node.className||''),name:(node.getAttribute('aria-label')||node.textContent.trim()).slice(0,80),
      box:b.toJSON(),hit:!!hit&&(hit===node||node.contains(hit)),hitTarget:hit?{tag:hit.tagName,className:String(hit.className?.baseVal??hit.className??'')}:null,labelBox:lb?.toJSON()||null,
      switchVisual:track&&thumb?{trackHeight:parseFloat(track.height),thumbHeight:parseFloat(thumb.height),thumbTop:parseFloat(thumb.top),trackTransition:track.transitionDuration,thumbTransition:thumb.transitionDuration}:null,viewport:{width:innerWidth,height:innerHeight}};
    }));
   }
   assert(observations.length>0,'phase has no visible owned controls');
   return observations;
  }
  async function recordOverflow(phase){
   serviceOverflow.push(await page.evaluate(phase=>({phase,width:document.documentElement.scrollWidth,viewport:innerWidth,scrollX}),phase));
  }
  // Real service rendering, including all ten groups and every selected panel.
  // Each group has three shows so the rows layout renders every service.
  for(const style of ['bar','tiles','rows']){
   await page.evaluate(style=>{
    const host=document.createElement('div');host.className='service-fixture';document.querySelector('.mqh-rows').append(host);
    const groups=[['netflix','Netflix'],['hbo','HBO Max'],['prime','Prime Video'],['apple','Apple TV'],['hulu','Hulu'],['paramount','Paramount+'],['disney','Disney+'],['showtime','Showtime'],['peacock','Peacock'],['networks','Other']].map(([key,name])=>({key,name,shows:[0,1,2].map(i=>({Id:key+i,Name:name+' '+i,Type:'Series',MediaType:'Video',ImageTags:{Primary:'poster'},UserData:{},Genres:[]}))}));
    window.touchFixture.Services.render(host,groups,style);
   },style);
   if(style==='rows'){
    assert.equal(await page.locator('.mqh-row[data-row^="svc-"] .mqh-row-link').count(),10,'all service row links rendered');
    phases['services-rows']=await measure('.mqh-row[data-row^="svc-"]');
    await recordOverflow('rows');
   }else{
    const selector=style==='bar'?'.mqh-chip':'.mqh-svc-tile';
    const buttons=await page.locator('.mqh-services '+selector).elementHandles();assert.equal(buttons.length,10,'all service selectors rendered');
    phases['services-'+style+'-selectors']=await measure('.mqh-services',selector);
    for(let i=0;i<buttons.length;i++){
     await center(buttons[i]);await buttons[i].click();
     assert.equal(await buttons[i].getAttribute('aria-expanded'),'true','selected service is open');
     assert.equal(await page.locator('.mqh-svc-panel:not([hidden]) .mqh-svc-all').count(),1,'selected service See all rendered');
     if(style==='tiles'){
      assert.equal(await page.locator('.mqh-svc-panel:not([hidden]) .mqh-svc-close').count(),1,'tile close rendered');
      if(i===0){
       const pointer=await buttons[i].evaluate(button=>{
        const card=button.closest('.mqh-card--service'),selector='.mqh-card--service:has(> [aria-expanded="true"])::after';
        const rule=Array.from(document.styleSheets).flatMap(sheet=>Array.from(sheet.cssRules)).find(rule=>rule.selectorText===selector);
        const inline=rule.style.getPropertyValue('inset-inline'),margin=rule.style.getPropertyValue('margin-inline');
        if(!inline||!margin)return {inline,margin};
        const read=()=>{
         const style=getComputedStyle(card,'::after'),matrix=new DOMMatrixReadOnly(style.transform);
         const x=parseFloat(style.left)+parseFloat(style.marginLeft)+parseFloat(style.width)/2+matrix.m41;
         return {x,center:card.getBoundingClientRect().width/2,rotation:matrix.b,scale:Math.hypot(matrix.a,matrix.b)};
        };
        const original=read(),mutations=[];
        for(const [property,value,changed] of [['inset-inline',inline,'0 auto'],['margin-inline',margin,'0']]){
         rule.style.setProperty(property,changed);
         try{mutations.push(read());}finally{rule.style.setProperty(property,value);}
        }
        return {inline,margin,original,mutations,restored:read()};
       });
       assert.equal(pointer.inline,'0px','the selected tile pointer spans the logical inline edges');
       assert.equal(pointer.margin,'auto','inline margins center the selected tile pointer');
       assert(Math.abs(pointer.original.x-pointer.original.center)<.1,'the selected pointer is centered');
       assert(Math.abs(pointer.original.rotation-Math.SQRT1_2*.6)<.001&&Math.abs(pointer.original.scale-.6)<.001,'the pointer keeps its angle and scale');
       for(const changed of pointer.mutations)assert(Math.abs(changed.x-changed.center)>1,'the logical inset and margin each affect centering');
       assert.deepEqual(pointer.restored,pointer.original);
       const placement=await buttons[i].evaluate(button=>{
        const card=button.closest('.mqh-card--service');
        const collage=button.querySelector('.mqh-svc-collage');
        const art=[...collage.querySelectorAll('.mqh-img')];
        const name=button.querySelector('.mqh-svc-name');
        const count=button.querySelector('.mqh-svc-count');
        const read=vertical=>{
         const inline=vertical?'height':'width',block=vertical?'width':'height';
         const start=vertical?'right':'top',end=vertical?'left':'bottom';
         const tile=button.getBoundingClientRect(), frame=collage.getBoundingClientRect(), styles=getComputedStyle(card,'::after');
         const title=getComputedStyle(name);
         return {
          tileShare:tile[inline]/card.getBoundingClientRect()[inline],
          artwork:art.map(node=>{const style=getComputedStyle(node);return [parseFloat(style[inline])/frame[inline],parseFloat(style[start])/frame[block]];}),
          titleGap:(parseFloat(title[end])-1.45*parseFloat(title.fontSize))/tile[block],
          countGap:parseFloat(getComputedStyle(count)[end])/tile[block],
          pointerGap:styles[end],pointerSize:[styles.width,styles.height]
         };
        };
        const horizontal=read(false);
        const {width,height}=card.getBoundingClientRect();
        card.style.width=`${width}px`;
        card.style.height=`${height}px`;
        card.style.writingMode='vertical-rl';
        const vertical=read(true);
        card.style.removeProperty('width');
        card.style.removeProperty('height');
        card.style.removeProperty('writing-mode');
        return {horizontal,vertical};
       });
       for(const geometry of [placement.horizontal,placement.vertical]){
        assert(Math.abs(geometry.tileShare-1)<.01,'Services tile fills the inline space');
        assert.equal(geometry.artwork.length,3,'tile renders three collage posters');
        for(const [index,[size,start]] of geometry.artwork.entries()){
         assert(Math.abs(size-.27)<.01&&Math.abs(start-[.11,.08,.15][index])<.01,'poster size and position follow the writing mode');
        }
        assert(Math.abs(geometry.titleGap-.11)<.01&&Math.abs(geometry.countGap-.11)<.01,'name and count stay near the block end');
        assert.deepEqual(geometry.pointerSize,['14px','14px']);
       }
       assert.equal(placement.vertical.pointerGap,placement.horizontal.pointerGap,'pointer remains the same distance beyond the tile');
      }
     }
     if(i===0){
      const spacing=await page.locator('.mqh-svc-panel:not([hidden])').evaluate(panel=>{
       const services=panel.closest('.mqh-services');
       const head=panel.querySelector('.mqh-svc-panel-head'), more=head.querySelector('.mqh-svc-all');
       const bar=services.querySelector('.mqh-svc-bar');
       const read=vertical=>{
        const start=vertical?'Right':'Top',end=vertical?'Left':'Bottom',inline=vertical?'Top':'Left';
        const value=(node,property)=>parseFloat(getComputedStyle(node)[property]);
        const panelSpacing=[value(panel,'margin'+start),value(head,'padding'+start),value(head,'padding'+inline)];
        if(!bar)return panelSpacing;
        return panelSpacing.concat(value(bar,'padding'+start),value(bar,'padding'+end),
         value(bar,'padding'+inline),value(more,'padding'+start),value(more,'padding'+end));
       };
       const horizontal=read(false);
       services.style.writingMode='vertical-rl';
       const vertical=read(true);
       services.style.removeProperty('writing-mode');
       const overflow=bar?getComputedStyle(bar):null;
       return {horizontal,vertical,scroll:overflow&&[overflow.overflowX,overflow.overflowY],
        titleShown:getComputedStyle(head.querySelector('strong')).display!=='none'};
      });
      for(const [index,expected] of spacing.horizontal.entries()){
       assert(Math.abs(spacing.vertical[index]-expected)<=1/64,`${style} panel spacing ${index} follows the writing mode`);
      }
      if(style==='bar')assert.deepEqual(spacing.scroll,['auto','auto'],'Services bar keeps its scroll container behavior');
      assert.equal(spacing.titleShown,style!=='bar','only the Services bar hides the duplicated title');
     }
     phases['services-'+style+'-panel-'+i]=await measure('.mqh-svc-panel');
     await recordOverflow(style+'-'+i);
    }
   }
   await page.evaluate(()=>document.querySelectorAll('.mqh-services,.mqh-row[data-row^="svc-"]').forEach(n=>n.remove()));
  }
  await page.evaluate(()=>{const f=window.touchFixture;f.Data.recent=async()=>[];f.Browse.open('recent');});
  await page.locator('.mqh-browse-back').waitFor({state:'visible',timeout:10000});
  assert(await page.locator('.mqh-browse .mqh-seg[aria-label="Sort"] button').count()>0,'actual Browse sort controls missing');
  assert(await page.locator('.mqh-browse .mqh-seg[aria-label="Show"] button').count()>0,'actual Browse filter controls missing');
  phases.browse=await measure('.mqh-browse');
  const browseLayout=await page.locator('.mqh-browse').evaluate(browse=>{
   const head=browse.querySelector('.mqh-browse-head'), tools=head.querySelector('.mqh-browse-tools');
   const read=vertical=>{
    const start=vertical?'Right':'Top',end=vertical?'Left':'Bottom',inline=vertical?'Top':'Left';
    const block=vertical?'Width':'Height';
    const value=(node,property)=>parseFloat(getComputedStyle(node)[property]);
    const layout=[value(browse,'min'+block),value(browse,'padding'+start),value(browse,'padding'+end),
     value(head,'margin'+end),value(head,'padding'+inline),
     value(browse.querySelector('.mqh-browse-sub'),'margin'+start),
     value(browse.querySelector('.mqh-browse-foot'),'margin'+start),
     value(browse.querySelector('.mqh-browse-sentinel'),block.toLowerCase())];
    return matchMedia('(max-width: 699px)').matches
     ?layout.concat(value(tools,'margin'+inline),value(tools,'padding'+inline)):layout;
   };
   const horizontal=read(false);
   browse.style.writingMode='vertical-rl';
   const vertical=read(true);
   browse.style.removeProperty('writing-mode');
   const style=getComputedStyle(tools);
   return {horizontal,vertical,scroll:[style.overflowX,style.overflowY,style.overscrollBehaviorX,style.overscrollBehaviorY]};
  });
  assert.equal(browseLayout.horizontal[0],height,'Browse keeps a full viewport of block space');
  assert.equal(browseLayout.horizontal[7],1,'Browse retains its paging sentinel');
  for(const [index,expected] of browseLayout.horizontal.entries()){
   assert(Math.abs(browseLayout.vertical[index]-expected)<=1/64,`Browse spacing ${index} follows the writing mode`);
  }
  if(width<=699)assert.deepEqual(browseLayout.scroll,['auto','auto','contain','auto'],'phone tools keep horizontal scroll and containment');
  await page.evaluate(async()=>{const f=window.touchFixture;f.Browse.close({fromUrl:true});await f.Customize.show();});
  await page.locator('.mqx-panel').waitFor({state:'visible',timeout:10000});
  const touchSizes=await page.locator('.mqx-panel').evaluate(async panel=>{
   await Promise.allSettled(panel.getAnimations().map(animation=>animation.finished));
   const styles=Array.from(document.styleSheets,sheet=>Array.from(sheet.cssRules)).flat();
   const controls=styles.filter(rule=>rule instanceof CSSMediaRule&&matchMedia(rule.conditionText).matches)
    .flatMap(rule=>Array.from(rule.cssRules)).find(rule=>{
     const selectors=rule.selectorText?.split(',').map(selector=>selector.trim());
     return selectors?.includes('.mqx-x')&&selectors.includes('.mqx-done');
    });
   const tests=[['.mqx-x','min-inline-size','width'],['.mqx-done','min-block-size','height']];
   return tests.map(([selector,property,axis])=>{
    const node=panel.querySelector(selector),value=controls.style.getPropertyValue(property);
    const before=node.getBoundingClientRect()[axis];
    controls.style.setProperty(property,'72px');
    let changed;
    try{changed=node.getBoundingClientRect()[axis];}finally{
     if(value)controls.style.setProperty(property,value);else controls.style.removeProperty(property);
    }
    return {selector,axis,value,before,changed,restored:node.getBoundingClientRect()[axis]};
   });
  });
  for(const size of touchSizes){
   assert.equal(size.value,'44px','shared Home and Customize touch targets use logical minimums');
   assert(size.before>=44&&size.before<72&&size.changed>=72,'the shared minimum controls the real button size: '+JSON.stringify(size));
   assert.equal(size.restored,size.before);
  }
  const panelPadding=await page.locator('.mqx-panel :is(.mqx-head, .mqx-foot)').evaluateAll(nodes=>nodes.map(node=>{
   const {direction,paddingInlineStart,paddingInlineEnd,paddingBlockStart,paddingBlockEnd}=getComputedStyle(node);
   return [direction,paddingInlineStart,paddingInlineEnd,paddingBlockStart,paddingBlockEnd];
  }));
  const direction=rtl?'rtl':'ltr';
  assert.deepEqual(panelPadding,[
   [direction,'20px','14px',width<700?'6px':'14px','8px'],
   [direction,'20px','14px','10px','14px']
  ],'Customize puts the same padding on the logical start and end in either direction');
  if(width<700){
   const insets=await page.locator('.mqx-panel').evaluate(panel=>{
    const reference=document.createElement('div');
    reference.style.paddingBottom='env(safe-area-inset-bottom, 0px)';
    panel.after(reference);
    const insets={sheet:getComputedStyle(panel).paddingBottom,viewport:getComputedStyle(reference).paddingBottom};
    reference.remove();
    return insets;
   });
   assert.equal(insets.sheet,insets.viewport,'phone Customize sheet uses exactly the bottom safe area');
  }
  for(const section of await page.locator('.mqx-sec-head').all()){
   const caret=section.locator('.mqx-sec-caret svg');
   const transform=()=>caret.evaluate(node=>getComputedStyle(node).transform);
   if(await section.getAttribute('aria-expanded')==='false'){
    assert.equal(await transform(),'none','collapsed Customize caret points down');
    await section.click();
   }
   assert.equal(await transform(),'matrix(-1, 0, 0, -1, 0, 0)','expanded Customize caret turns up');
  }
  const controlAxes=await page.locator('.mqx-panel').evaluate(panel=>{
   const launch=document.querySelector('.mqx-hbtn');
   const feeds=panel.querySelector('.mqx-feeds');
   const row=feeds.querySelector('.mqx-line + .mqx-line');
   const read=(block,inline,side)=>{
    const size=(node,property)=>parseFloat(getComputedStyle(node)[property]);
    return [size(launch,block.toLowerCase()),size(launch.querySelector('svg'),inline.toLowerCase()),
     size(panel.querySelector('.mqx-sec-caret svg'),inline.toLowerCase()),
     size(row,'min'+block),size(row.querySelector('.mqx-line-text'),'min'+inline),size(row,'border'+side+'Width')];
   };
   const horizontal=read('Height','Width','Top');
   for(const node of [launch,panel])node.style.writingMode='vertical-rl';
   const vertical=read('Width','Height','Right');
   for(const node of [launch,panel])node.style.removeProperty('writing-mode');
   return {horizontal,vertical};
  });
  assert.deepEqual(controlAxes.horizontal,[44,width<700?22:18,20,44,0,1]);
  assert.deepEqual(controlAxes.vertical,controlAxes.horizontal,'Customize trigger, caret and feed rows follow the writing mode');
  const optionLayout=await page.locator('.mqx-panel').evaluate(panel=>{
   const field=panel.querySelector('.mqx-range'),slider=field.querySelector('input');
   const footer=panel.querySelector('.mqx-foot');
   const horizontal={slider:slider.getBoundingClientRect().width,field:field.getBoundingClientRect().width,
    separator:getComputedStyle(footer).borderTopWidth};
   field.style.height='96px';
   field.style.writingMode='vertical-rl';
   footer.style.writingMode='vertical-rl';
   const vertical={slider:slider.getBoundingClientRect().height,field:field.getBoundingClientRect().height,
    separator:getComputedStyle(footer).borderRightWidth};
   field.style.removeProperty('height');
   for(const node of [field,footer])node.style.removeProperty('writing-mode');
   return {horizontal,vertical};
  });
  for(const options of [optionLayout.horizontal,optionLayout.vertical]){
   assert(options.field>44&&Math.abs(options.slider-options.field)<.1,'appearance slider fills its field');
   assert.equal(options.separator,'1px','footer separator follows the block start');
  }
  const panelLayout=await page.locator('.mqx-panel').evaluate(panel=>{
   const body=panel.querySelector('.mqx-body');
   const rules=Array.from(document.styleSheets,sheet=>Array.from(sheet.cssRules)).flat();
   const active=rules.flatMap(rule=>rule instanceof CSSMediaRule&&matchMedia(rule.conditionText).matches?Array.from(rule.cssRules):[rule]);
   const panelRule=active.filter(rule=>rule.selectorText==='.mqx-panel'&&(rule.style.inlineSize||rule.style.width)).at(-1);
   const bodyRule=active.find(rule=>rule.selectorText==='.mqx-body'&&(rule.style.minBlockSize||rule.style.minHeight));
   const grip=active.find(rule=>rule.selectorText==='.mqx-panel::before');
   return {
    width:panelRule.style.inlineSize,maximum:panelRule.style.maxBlockSize,min:bodyRule.style.minBlockSize,overflow:bodyRule.style.overflow,
    grip:grip&&[grip.style.inlineSize,grip.style.blockSize,grip.style.marginBlockStart],
    canScroll:body.scrollHeight>body.clientHeight,inlineOverflow:body.scrollWidth>body.clientWidth,
   };
  });
  assert.equal(panelLayout.width,width<700?'100%':'min(410px, 100%)');
  assert.equal(panelLayout.maximum,width<700?'86dvh':'calc(100dvh - 88px)');
  assert.deepEqual([panelLayout.min,panelLayout.overflow],['0px','auto']);
  if(width<700)assert.deepEqual(panelLayout.grip,['38px','4px','8px']);
  assert(panelLayout.canScroll&&!panelLayout.inlineOverflow,'the expanded Customize controls stay inside the scroll body');
  const body=page.locator('.mqx-panel .mqx-body');
  const fixedPositions=node=>{
   const shell=node.closest('.mqx-panel');
   return [scrollY,...Array.from(shell.querySelectorAll('.mqx-head,.mqx-foot'),element=>element.getBoundingClientRect().top)];
  };
  await body.evaluate(node=>{node.scrollTop=0;});
  const fixed=await body.evaluate(fixedPositions);
  assert.equal(fixed.length,3,'the real header and footer are present');
  await body.hover();await page.mouse.wheel(0,120);
  await page.waitForFunction(()=>document.querySelector('.mqx-panel .mqx-body').scrollTop>0);
  const afterScroll=await body.evaluate(fixedPositions);
  assert.deepEqual(afterScroll,fixed,'scrolling the Customize body leaves the header, footer and page in place');
  phases.customize=await measure('.mqx-panel');
  for(const selector of ['.mqx-select','.mqx-switch','.mqx-seg button','.mqx-chip','.mqx-swatch','.mqx-color','.mqx-range input','.mqx-link','.mqx-done','.mqx-x','.mqx-sec-head'])
   assert(await page.locator('.mqx-panel '+selector).filter({visible:true}).count()>0,'actual Customize control missing: '+selector);
  await mutation.collect(context);return {snapshot,media,phases,serviceOverflow};
 }finally{await context.close();}
}
// proves: VF-0481
test('touch Featured and row navigation controls retain 44px visible hit areas', {timeout:240000},async t=>{
 const browser=await chromium.launch({headless:true});
 try{
  for(const config of [{width:1366,height:768,rtl:false},{width:320,height:740,rtl:false},{width:375,height:812,rtl:false},{width:375,height:812,rtl:true}])await t.test(JSON.stringify(config),async()=>{
   const {snapshot,media,phases,serviceOverflow}=await fixture(browser,config),issues=[];
   if(!media.maxTouchPoints)issues.push({phase:'capability',reason:'actual browser lacks touch points'});
   if(!media.coarse)issues.push({phase:'capability',reason:'actual browser lacks coarse/no-hover capability'});
   if(media.documentWidth>media.viewport.width+2)issues.push({phase:'home',reason:'horizontal overflow',width:media.documentWidth});
   for(const sample of serviceOverflow)if(sample.width>sample.viewport+2||Math.abs(sample.scrollX)>0.5)issues.push({phase:sample.phase,reason:'service document overflow',...sample});
   for(const label of labels){const item=snapshot[label],box=item.viewport;
    if(box.width<44||box.height<44)issues.push({phase:'home',name:label,reason:'small target',width:box.width,height:box.height});
    if(box.left<-.5||box.right>media.viewport.width+.5||box.top<-.5||box.bottom>media.viewport.height+.5||!item.hit)issues.push({phase:'home',name:label,reason:'not visible or hit-testable',box,hit:item.hit});
    if(item.trackTop!==null&&item.document.bottom>item.trackTop+.5)issues.push({phase:'home',name:label,reason:'row track overlap'});}
   for(let i=0;i<labels.length;i++)for(let j=i+1;j<labels.length;j++)if(intersects(snapshot[labels[i]].document,snapshot[labels[j]].document))issues.push({phase:'home',reason:'control overlap',names:[labels[i],labels[j]]});
   for(const [phase,controls] of Object.entries(phases))for(const control of controls){
    const box=control.box;
    // Only checkbox/radio inputs may use a genuinely associated larger label.
    const labelHit=control.tag==='INPUT'&&['checkbox','radio'].includes(control.type)&&control.labelBox&&control.labelBox.width>=44&&control.labelBox.height>=44;
    const direct=control.tag==='BUTTON'||control.tag==='A'||control.role==='button'||control.tag==='INPUT'||control.tag==='SELECT'||control.tag==='TEXTAREA';
    if(direct&&!labelHit&&(box.width<44||box.height<44))issues.push({phase,name:control.name,className:control.className,reason:'small target',width:box.width,height:box.height});
    if(direct&&(box.left<-.5||box.right>control.viewport.width+.5||box.top<-.5||box.bottom>control.viewport.height+.5||!control.hit))issues.push({phase,name:control.name,className:control.className,reason:'not visible or hit-testable',box,hit:control.hit,hitTarget:control.hitTarget});
    if(control.switchVisual&&(control.switchVisual.trackTransition!=='0s'||control.switchVisual.thumbTransition!=='0s'))issues.push({phase,name:control.name,reason:'switch pseudo transition persists under reduced motion',visual:control.switchVisual});
    if(control.switchVisual&&(control.switchVisual.trackHeight!==26||control.switchVisual.thumbHeight!==20||control.switchVisual.thumbTop!==12))issues.push({phase,name:control.name,reason:'switch track or thumb visual geometry changed',visual:control.switchVisual});
   }
   console.log('touch-geometry '+JSON.stringify({config,serviceOverflow,phases,issues}));
   assert.deepEqual(issues,[],'all actual Home, Browse and Customize controls must fit accessible touch areas');
  });
 }finally{await browser.close();}
});

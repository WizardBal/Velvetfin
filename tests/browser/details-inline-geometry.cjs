/* Browser checks for the complete inline synopsis and fixed-header clearance. */
'use strict';
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict'),{spawnSync}=require('node:child_process');
const root=path.resolve(__dirname,'../..'),output=fs.mkdtempSync(path.join(root,'.test-results/details-inline-'));
// One temporary folder per run, gone when the run ends, however it ends.
process.on('exit',()=>{const target=fs.realpathSync(output),parent=fs.realpathSync(path.join(root,'.test-results'));if(path.dirname(target)===parent&&path.basename(target).startsWith('details-inline-'))fs.rmSync(target,{recursive:true,force:true});});
const python=process.env.PYTHON||(process.platform==='win32'?'python':'python3');
const built=spawnSync(python,[path.join(root,'tools/build_browser_tests.py'),'--output',output],{cwd:root,encoding:'utf8'});
if(built.error||built.status!==0)throw built.error||Error(built.stdout+built.stderr);
process.env.PLAYWRIGHT_BROWSERS_PATH=path.join(root,'.test-results/playwright-browsers');
require('../../tools/browser/offline_launch.cjs');
const engines=require('../../tools/test-deps/node_modules/playwright'),engine=process.argv[2]||'chromium';
const types={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.svg':'image/svg+xml','.woff2':'font/woff2'};
const nativeFile=require('../../tools/browser/f14-search-inputs.cjs').nativeFiles(root).main;
const nativeCss=fs.readFileSync(path.join(root,nativeFile),'utf8');
const nativeBackdropRule=nativeCss.match(/(?<![^{}])\.layout-desktop \.itemBackdrop\{[^{}]+\}/)?.[0];
const nativeDetails=fs.readFileSync(path.join(root,'tools/fixtures/jellyfin/details.html'),'utf8');

async function assertLegacyScrollbarSizing(page,label){
 const proof=await page.evaluate(()=>{
  const theme=document.querySelector('link[href="theme-core.css"]').sheet;
  const rule=[...theme.cssRules].find(rule=>rule.selectorText==='::-webkit-scrollbar');
  const scroller=document.createElement('div'),content=document.createElement('div');
  scroller.style.cssText='position:fixed;inset:0 auto auto 0;width:120px;height:110px;overflow:scroll;scrollbar-color:auto';
  content.style.cssText='width:350px;height:360px';
  scroller.append(content);document.body.append(scroller);
  const original=rule.style.cssText;
  const read=()=>{
   const bar=getComputedStyle(scroller,'::-webkit-scrollbar');
   return {size:[bar.width,bar.height],space:[scroller.offsetWidth-scroller.clientWidth,scroller.offsetHeight-scroller.clientHeight]};
  };
  try{
   const normal=read();
   const declared=['inline-size','block-size'].map(prop=>rule.style.getPropertyValue(prop));
   // Give one axis a different size to show the legacy pseudo-element uses the writing mode.
   rule.style.setProperty('block-size','14px');
   const control=read();
   scroller.style.writingMode='vertical-rl';
   const rotated=read();
   scroller.scrollLeft=-20;scroller.scrollTop=30;
   return {normal,declared,control,rotated,position:[scroller.scrollLeft,scroller.scrollTop]};
  }finally{rule.style.cssText=original;scroller.remove();}
 });
 assert.deepEqual(proof.normal.size,['10px','10px'],label+' legacy scrollbar stays ten pixels in both axes');
 assert.deepEqual(proof.declared,['10px','10px'],label+' both dimensions are authored on logical axes');
 assert.deepEqual(proof.control.size,['10px','14px'],label+' the control increases the horizontal bar in the usual layout');
 assert.deepEqual(proof.rotated.size,['14px','10px'],label+' the control increases the vertical bar in the rotated layout');
 const reservesSpace=proof.normal.space.some(Boolean);
 if(reservesSpace){
  assert.deepEqual(proof.normal.space,[10,10],label+' normal scrollbar gutter');
  assert.deepEqual(proof.rotated.space,[14,10],label+' rotated scrollbar gutter');
 }
 assert.deepEqual(proof.position,[-20,30],label+' both axes can still scroll');
 return reservesSpace?7:5;
}

async function assertNativeFallbackHero(page,label,dir){
 const stockTitle=nativeCss.match(/(?<![^{}])\.itemName\{font-weight:600;[^{}]+\}/)?.[0];
 assert(stockTitle&&nativeBackdropRule,'Missing the retained Jellyfin title or backdrop declarations');
 const layouts=await page.evaluate(async ({markup,dir,stockTitle,stockBackdrop})=>{
  const frame=document.createElement('iframe');
  frame.style.cssText='position:fixed;inset:0;width:900px;height:600px;visibility:hidden';
  frame.srcdoc=`<!doctype html><html class="layout-desktop" dir="${dir}"><link rel="stylesheet" href="native.css"><link rel="stylesheet" href="theme-core.css"><link rel="stylesheet" href="details.css"><link rel="stylesheet" href="home.css"><style>body { margin: 0; font: 16px system-ui; } #itemDetailPage { --mq-side: 20px; --mq-hero-height: 500px; } .layout-desktop .detailRibbon { box-sizing: content-box; inline-size: 480px; } .MuiAppBar-root { box-shadow: 0 3px 4px black; }</style><div id="reactRoot"><div class="backdropContainer"><div id="backdropImage0" class="backdropImage displayingBackdropImage"></div></div><div class="backgroundContainer withBackdrop"></div><div class="MuiBox-root"><header class="MuiAppBar-root"></header><main class="MuiBox-root"><div class="mainAnimatedPages">${markup}</div></main></div></div>`;
  const loaded=new Promise(resolve=>frame.addEventListener('load',resolve,{once:true}));
  document.body.append(frame);
  try{
   await loaded;
   const native=frame.contentDocument;
   const detail=native.getElementById('itemDetailPage');
   const late=native.createElement('style');
   late.textContent=':root{--mq-text-rgb:245 245 247;--mq-dim-rgb:152 153 162}'+stockTitle+stockBackdrop;
   native.head.append(late);
   const style=(node,pseudo)=>frame.contentWindow.getComputedStyle(node,pseudo);
   const ownsHero=()=>style(detail).getPropertyValue('--mq-ribbon-height').trim()==='11em';
   const nativeArt=native.querySelector('.displayingBackdropImage');
   const nativeBackground=native.querySelector('.backgroundContainer');
   const fallback=ownsHero(),overlay=style(detail.querySelector('.itemBackdrop'),'::after').content;
   const backdropContainer=nativeArt.parentElement,react=native.getElementById('reactRoot');
   native.body.prepend(backdropContainer);
   const bodyFallback=ownsHero();
   react.prepend(backdropContainer);
   const opaqueDetail=style(nativeBackground).opacity;
   detail.classList.add('hide');
   const opaqueOutside=style(nativeBackground).opacity;
   const otherDetails=native.createElement('div');
   otherDetails.id='itemDetailPage';
   native.body.append(otherDetails);
   const opaqueUnrelated=style(nativeBackground).opacity;
   otherDetails.remove();
   detail.classList.remove('hide');
   const read=()=>{
    const get=selector=>style(detail.querySelector(selector));
    const logo=get('.detailLogo'),ribbon=get('.detailRibbon');
    return [get('.itemBackdrop').blockSize,logo.blockSize,logo.inlineSize,logo.insetBlockStart,
     ribbon.blockSize,ribbon.marginBlockStart,get('.infoWrapper').inlineSize];
   };
   const horizontal=read();
   detail.style.writingMode='vertical-rl';
   const vertical=read();
   detail.style.writingMode='';
   detail.classList.add('mq-detail-known');
   const known=read();
   const knownWithoutArt=ownsHero();
   nativeArt.classList.remove('displayingBackdropImage');
   detail.classList.add('mq-detail-hero');
   const knownHero=ownsHero();
   const names=detail.querySelector('.nameContainer');
   names.innerHTML='<h1 class="itemName parentNameLast">Movie title</h1><h2 class="parentName">Series title</h2>';
   const title=names.querySelector('.itemName'),outside=title.cloneNode(true);
   const logo=detail.querySelector('.detailLogo');
   const hiddenTitle=style(title).display;
   logo.classList.add('mq-logo-dark','hide');
   const visibleTitle=style(title).display,darkFilter=style(logo).filter;
   detail.classList.remove('mq-detail-hero','mq-detail-known');
   const unknownWithoutArt=ownsHero();
   const unrelatedArt=native.createElement('div');
   unrelatedArt.className='displayingBackdropImage';
   detail.after(unrelatedArt);
   const unrelated=ownsHero();
   unrelatedArt.remove();
   nativeArt.classList.add('displayingBackdropImage');
   names.insertAdjacentHTML('beforeend','<span class="musicParentName">Artist</span>');
   const music=ownsHero();
   names.querySelector('.musicParentName').remove();
   native.documentElement.classList.replace('layout-desktop','layout-mobile');
   const mobile=ownsHero();
   detail.after(outside);
   const text=['.itemName','.parentName','.itemMiscInfo','.overview','.tagline','.itemGenres'].map(selector=>{
    const style=frame.contentWindow.getComputedStyle(detail.querySelector(selector));
    return [style.color,style.fontWeight];
   });
   const outsideWeight=frame.contentWindow.getComputedStyle(outside).fontWeight;
   native.documentElement.classList.add('mq-look-on');
   const appBar=native.querySelector('.MuiAppBar-root'),shadow=()=>style(appBar).boxShadow;
   appBar.style.transition='none';
   const stockShadow=shadow();
   detail.classList.add('mq-detail-layout');
   const activeShadow=shadow();
   detail.classList.add('hide');
   const hiddenShadow=shadow();
   otherDetails.classList.add('mq-detail-layout');
   native.body.append(otherDetails);
   const unrelatedShadow=shadow();
   otherDetails.remove();
   detail.classList.remove('hide');
   native.documentElement.classList.remove('mq-look-on');
   const lookOffShadow=shadow();
   native.querySelector('link[href="theme-core.css"]').sheet.disabled=true;
   return {horizontal,vertical,known,text,outsideWeight,stockWeight:style(title).fontWeight,
    activation:[fallback,bodyFallback,knownWithoutArt,knownHero,unknownWithoutArt,unrelated,music,mobile],
    overlay,opaqueDetail,opaqueOutside,opaqueUnrelated,hiddenTitle,visibleTitle,darkFilter,
    stockShadow,appBarShadows:[activeShadow,hiddenShadow,unrelatedShadow,lookOffShadow]};
  }finally{frame.remove();}
 },{markup:nativeDetails,dir,stockTitle,stockBackdrop:nativeBackdropRule});
 // 500px hero, 19vh by 34vw logo, and an 11em overlapping ribbon.
 const expected=['500px','114px','306px','204px','176px','-176px','480px'];
 assert.deepEqual(layouts.horizontal,expected,label+' native fallback hero geometry');
 assert.deepEqual(layouts.vertical,expected,label+' native fallback follows the writing mode');
 assert.notDeepEqual(layouts.known,expected,label+' does not apply the fallback to a known no-art item');
 assert.deepEqual(layouts.text.map(([color])=>color),['rgb(245, 245, 247)','rgb(245, 245, 247)','rgba(245, 245, 247, 0.82)',
  'rgba(245, 245, 247, 0.86)','rgb(245, 245, 247)','rgb(152, 153, 162)'],label+' paints Details text with the expected colors');
 assert.deepEqual([layouts.text[0][1],layouts.text[1][1],layouts.text[2][1],layouts.text[4][1]],
  ['700','700','500','600'],label+' keeps Details typography over the late native stylesheet');
 assert.deepEqual([layouts.outsideWeight,layouts.stockWeight],['600','600'],label+' preserves the native title outside the theme scope');
 assert.deepEqual(layouts.activation,[true,true,false,true,false,false,false,false],label+' applies the desktop hero only to known artwork or the dedicated native backdrop');
 assert.deepEqual([layouts.overlay,layouts.opaqueDetail,layouts.opaqueOutside,layouts.opaqueUnrelated],
  ['""','0','1','1'],label+' only visible Details in the native page wrapper hides the background');
 assert.notEqual(layouts.stockShadow,'none',label+' the native app bar has a visible shadow in the control');
 assert.deepEqual(layouts.appBarShadows,['none',layouts.stockShadow,layouts.stockShadow,layouts.stockShadow],
  label+' shadow suppression follows enhanced Details in the adjacent native main');
 assert.equal(layouts.hiddenTitle,'none',label+' the title stays hidden while its logo is visible');
 assert.notEqual(layouts.visibleTitle,'none',label+' the title is shown when the logo is hidden');
 assert.match(layouts.darkFilter,/brightness\(0\).*invert\(1\)/,label+' dark artwork keeps the original logo treatment');
}

async function assertEnhancedIntroGeometry(page,label){
 assert(nativeBackdropRule,label+' retained native backdrop CSS');
 const result=await page.evaluate(nativeBackdrop=>{
  const detail=document.getElementById('itemDetailPage');
  const backdrop=detail.querySelector('.itemBackdrop');
  const logo=detail.querySelector('.detailLogo');
  const synopsis=detail.querySelector('.mq-detail-synopsis');
  const knownHero=['mq-detail-layout','mq-detail-known','mq-detail-hero'].every(name=>detail.classList.contains(name));
  const read=()=>{
   const style=selector=>getComputedStyle(detail.querySelector(selector));
   const intro=style('.mq-detail-intro'),art=style('.detailLogo');
   const ribbon=style('.detailRibbon'),info=style('.infoWrapper');
   const collections=style('.mq-detail-collections'),button=style('.mq-detail-collection-button');
   const icon=style('.mq-detail-collection-button svg');
   return {axes:[style('.itemBackdrop').blockSize,style('.detailPageWrapperContainer').marginBlockStart,
    intro.maxInlineSize,intro.minInlineSize,art.blockSize,art.marginBlockEnd,art.inlineSize],
    collectionGeometry:[collections.maxInlineSize,collections.marginBlockStart,collections.marginBlockEnd,
     button.paddingBlockStart,button.paddingInlineStart,icon.blockSize,icon.inlineSize],
    infoFits:info.inlineSize===ribbon.inlineSize};
  };
  const previousStyle=detail.style.cssText;
  const logoWasHidden=logo.classList.contains('hide');
  const logoWasDark=logo.classList.contains('mq-logo-dark');
  const readLogoFilters=()=>{
   const root=document.documentElement;
   detail.classList.remove('mq-detail-hero');
   try{
    logo.classList.remove('mq-logo-dark');
    const light=getComputedStyle(logo).filter;
    logo.classList.add('mq-logo-dark');
    const dark=getComputedStyle(logo).filter;
    root.classList.remove('mq-look-on');
    return {light,dark,off:getComputedStyle(logo).filter};
   }finally{
    detail.classList.add('mq-detail-hero');
    root.classList.add('mq-look-on');
    logo.classList.toggle('mq-logo-dark',logoWasDark);
   }
  };
  const title=document.createElement('h1');
  title.className='itemName parentNameLast';
  title.textContent='Movie title';
  detail.querySelector('.mq-detail-intro .nameContainer').append(title);
  const heroRule=[...document.querySelector('link[href="details.css"]').sheet.cssRules].find(rule=>
   rule.style?.getPropertyValue('block-size')==='var(--mq-detail-height)'&&backdrop.matches(rule.selectorText));
  if(!heroRule)throw Error('Missing enhanced Details backdrop sizing rule');
  const heroSelector=heroRule.selectorText;
  const stock=document.createElement('style');
  stock.textContent=nativeBackdrop;
  document.head.append(stock);
  const noArtPadding=()=>{
   detail.classList.remove('mq-detail-hero');
   try{return getComputedStyle(detail.querySelector('.detailPagePrimaryContainer')).paddingBlockStart;}
   finally{detail.classList.add('mq-detail-hero');}
  };
  const ribbonGrows=()=>{
   const info=detail.querySelector('.infoWrapper');
   const before=info.style.minBlockSize;
   try{
    info.style.minBlockSize='240px';
    return parseFloat(getComputedStyle(info.closest('.detailRibbon')).blockSize)>=240;
   }finally{info.style.minBlockSize=before;}
  };
  const synopsisFits=()=>{
   const size=Number.parseFloat(getComputedStyle(synopsis).inlineSize),authored=synopsis.style.inlineSize;
   try{
    synopsis.style.inlineSize='min(100%, 60ch)';
    const expected=Number.parseFloat(getComputedStyle(synopsis).inlineSize);
    return expected>0&&Math.abs(size-expected)<0.02;
   }finally{synopsis.style.inlineSize=authored;}
  };
  try{
   detail.style.inlineSize='720px';
   logo.classList.remove('hide');
   const usual=read();
   const withLogo=getComputedStyle(title).display;
   logo.classList.add('hide');
   const withoutLogo=getComputedStyle(title).display;
   logo.classList.remove('hide');
   heroRule.selectorText=':where('+heroSelector+')';
   const stockBackdrop=getComputedStyle(backdrop).blockSize;
   heroRule.selectorText=heroSelector;
   const restoredBackdrop=getComputedStyle(backdrop).blockSize;
   const inset=noArtPadding();
   const expands=ribbonGrows();
   const synopsisUsual=synopsisFits();
   detail.style.writingMode='vertical-rl';
   return {knownHero,usual,rotated:read(),inset,rotatedInset:noArtPadding(),expands,rotatedExpands:ribbonGrows(),
    synopsisUsual,synopsisRotated:synopsisFits(),withLogo,withoutLogo,stockBackdrop,restoredBackdrop,logoFilters:readLogoFilters()};
  }finally{
   heroRule.selectorText=heroSelector;
   detail.style.cssText=previousStyle;
   logo.classList.toggle('hide',logoWasHidden);
   title.remove();
   stock.remove();
  }
 },nativeBackdropRule);
 assert(result.knownHero,label+' the runtime mounted a known movie with artwork');
 assert.deepEqual(result.rotated.axes,result.usual.axes,label+' the hero and logo retain their logical geometry');
 assert(result.usual.infoFits&&result.rotated.infoFits,label+' movie facts fill the ribbon on the inline axis');
 assert(result.expands&&result.rotatedExpands,label+' the ribbon grows to contain the movie facts');
 assert(result.inset!=='0px'&&result.rotatedInset===result.inset,label+' Details without artwork still clears the header');
 assert(result.rotated.collectionGeometry.every((value,index)=>
  Math.abs(parseFloat(value)-parseFloat(result.usual.collectionGeometry[index]))<=1/64),
 label+' collection buttons follow the writing mode: '+JSON.stringify([result.usual.collectionGeometry,result.rotated.collectionGeometry]));
 assert(result.synopsisUsual&&result.synopsisRotated,label+' the full synopsis follows the logical reading width');
 assert(result.withLogo==='none'&&result.withoutLogo!=='none',label+' hides the plain title only with a visible native logo');
 assert.equal(result.usual.axes[0],result.restoredBackdrop,label+' keeps its full native backdrop sizing after restoration');
 assert.notEqual(result.usual.axes[0],result.stockBackdrop,label+' dropping all selector weight exposes native backdrop sizing');
 assert.deepEqual([result.logoFilters.light,result.logoFilters.off],['none','none'],label+' leaves light artwork and the look-off logo unfiltered');
 assert.match(result.logoFilters.dark,/brightness\(0\).*invert\(1\).*drop-shadow/,label+' dark artwork is treated even without the desktop hero');
}

async function assertNativeSynopsisCascade(page,label){
 const stockRules=nativeCss.match(/(?<![^{}])\.(?:detail-clamp-text|overview-controls)\{[^{}]*display:[^{}]+\}/g);
 if(stockRules?.length!==2)throw Error('Missing retained Jellyfin overview and controls display rules');
 const stock=await page.addStyleTag({content:stockRules.join('\n')});
 try{
  const proof=await page.evaluate(()=>{
   const detail=document.getElementById('itemDetailPage');
   const overview=detail.querySelector('.overview'),controls=detail.querySelector('.overview-controls');
   const primary=detail.querySelector('.detailPagePrimaryContent');
   const intro=detail.querySelector('.mq-detail-intro'),content=intro.querySelector(':scope > .detailSectionContent');
   const desktop=document.documentElement.classList.contains('layout-desktop');
   const rules=[...document.querySelector('link[href="details.css"]').sheet.cssRules];
   overview.classList.add('detail-clamp-text');
   overview.textContent='A retained native overview.';
   const rule=rules.find(rule=>rule.style?.getPropertyValue('display')&&
    rule.selectorText.includes('.mq-detail-intro .overview-controls')&&overview.matches(rule.selectorText)&&controls.matches(rule.selectorText));
   if(!rule)throw Error('Missing owned native overview display rule');
   const displays=()=>[overview,controls].map(node=>getComputedStyle(node).display);
   const enhanced=displays(),priority=rule.style.getPropertyPriority('display'),value=rule.style.removeProperty('display');
   let omitted;
   try{omitted=displays();}finally{rule.style.setProperty('display',value,priority);}
   const restored=displays();
   const flow={display:getComputedStyle(primary).display,after:getComputedStyle(primary,'::after').content,
    clamp:getComputedStyle(overview).webkitLineClamp,
    insets:[getComputedStyle(content).paddingInlineStart,getComputedStyle(content).paddingInlineEnd].map(Number.parseFloat),
    available:intro.getBoundingClientRect().width};
   const flatten=rules.find(rule=>rule.style?.getPropertyValue('display')==='contents'&&primary.matches(rule.selectorText));
   let nativeFlow;
   if(desktop){
    if(!flatten)throw Error('Missing the native Details desktop content flow rule');
    const display=flatten.style.removeProperty('display');
    try{nativeFlow=getComputedStyle(primary).display;}finally{flatten.style.setProperty('display',display);}
   }
   const {Prefs}=window.testVelvetfin,previous=Prefs.values;
   try{
    Prefs.values={...previous,theme:'off'};Prefs.apply();
    return {priority,enhanced,omitted,restored,off:displays(),desktop,flow,nativeFlow,offFlow:getComputedStyle(primary).display,
     nativeRetained:detail.querySelector('.overview')===overview&&detail.querySelector('.overview-controls')===controls&&
      overview.textContent==='A retained native overview.'&&!detail.classList.contains('mq-detail-layout')};
   }finally{Prefs.values=previous;Prefs.apply();}
  });
  assert.equal(proof.priority,'',label+' hides the native synopsis and controls at normal priority');
  assert.deepEqual(proof.enhanced,['none','none'],label+' stays hidden with late stock CSS');
  // Chromium computes the native line clamp as a flow root.
  assert.match(proof.omitted[0],/^(?:-webkit-box|flow-root)$/,label+' returns the stock native synopsis display when omitted');
  assert.equal(proof.omitted[1],'flex',label+' returns stock native controls display when omitted');
  assert.deepEqual(proof.restored,proof.enhanced,label+' restores both displays');
  assert.deepEqual(proof.off,proof.omitted,label+' keeps stock display after personal opt-out');
  assert(proof.nativeRetained,label+' opt-out retains the exact native nodes and text');
  if(proof.desktop){
   assert.deepEqual([proof.flow.display,proof.flow.after,proof.flow.clamp],['contents','none','3'],label+' keeps the desktop content flow and native fallback clamp');
   assert(proof.nativeFlow!=='contents'&&proof.offFlow===proof.nativeFlow,label+' removing that rule or opting out restores the native wrapper');
  }else{
   assert(proof.flow.insets.every(inset=>Math.abs(inset-proof.flow.available*.05)<.1),label+' keeps the five-percent phone content inset');
   assert.equal(proof.flow.display,proof.offFlow,label+' phone retains the native content wrapper');
  }
 }finally{await stock.evaluate(node=>node.remove());}
}

// proves: VF-0346
async function assertLateNativeLogo(page,origin){
 const logo=page.locator('#itemDetailPage .detailLogo');
 const backdrop=page.locator('#itemDetailPage .itemBackdrop');
 await page.route(origin+'/detail-logo-*.svg',route=>{
  const fill=new URL(route.request().url()).pathname.endsWith('-dark.svg')?'#080808':'#f5f5f5';
  return route.fulfill({contentType:'image/svg+xml',body:`<svg xmlns="http://www.w3.org/2000/svg" width="160" height="48"><rect width="160" height="48" fill="${fill}"/></svg>`});
 });
 const previous=await logo.evaluate(node=>({style:node.style.cssText,hidden:node.classList.contains('hide')}));
 const previousBackdrop=await backdrop.evaluate(node=>node.style.backgroundImage);
 const filter=()=>logo.evaluate(node=>getComputedStyle(node).filter);
 const originalFilter=await filter();
 async function setNativeLogo(tone){
  const path='/detail-logo-'+tone+'.svg';
  const response=page.waitForResponse(response=>new URL(response.url()).pathname===path,{timeout:4000});
  await logo.evaluate((node,path)=>{node.classList.remove('hide');node.style.backgroundImage=`url(${path})`;},path);
  assert((await response).ok(),'the native '+tone+' logo response arrives after Details mounts');
 }
 try{
  await setNativeLogo('dark');
  try{await page.waitForFunction(()=>document.querySelector('#itemDetailPage .detailLogo').classList.contains('mq-logo-dark'),null,{timeout:3000});}
  catch(error){throw Error('VF-0346 Details applies the dark-logo treatment after a late native update',{cause:error});}
  assert.match(await filter(),/brightness\(0\).*invert\(1\).*drop-shadow/);
  await backdrop.evaluate(node=>{node.style.backgroundImage='url(/backdrop.svg)';});
  assert.match(await filter(),/brightness\(0\).*invert\(1\)/,'the native backdrop update keeps the dark logo legible');
  await setNativeLogo('light');
  await page.waitForFunction(()=>!document.querySelector('#itemDetailPage .detailLogo').classList.contains('mq-logo-dark'),null,{timeout:3000});
  assert.equal(await filter(),originalFilter,'a later light logo restores its regular Details filter');
 }finally{
  await backdrop.evaluate((node,style)=>{node.style.backgroundImage=style;},previousBackdrop);
  await logo.evaluate((node,state)=>{node.style.cssText=state.style;node.classList.toggle('hide',state.hidden);},previous);
 }
}

async function main(){
 const server=http.createServer((req,res)=>{const file=path.resolve(output,'.'+decodeURIComponent(new URL(req.url,'http://localhost').pathname));
  if(!file.startsWith(output+path.sep)){res.writeHead(403);res.end();return;}fs.readFile(file,(error,bytes)=>{if(error){res.writeHead(404);res.end();return;}res.writeHead(200,{'Content-Type':types[path.extname(file)]||'application/octet-stream'});res.end(bytes);});});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin='http://127.0.0.1:'+server.address().port,browser=await engines[engine].launch({headless:true});let checks=0;
 try{for(const [width,height,layout] of [[320,640,'mobile'],[375,812,'mobile'],[768,1024,'mobile'],[1024,600,'desktop'],[1440,900,'desktop'],[3840,2160,'desktop']])for(const dir of ['ltr','rtl']){
  const page=await browser.newPage({viewport:{width,height}});await page.route('**/*',route=>route.request().url().startsWith(origin+'/')?route.continue():route.abort());
  await page.goto(origin+'/episode.html?layout='+layout+'&dir='+dir+'&mediaType=Movie&count=1');
  await page.waitForFunction(()=>/^(PASS|FAIL):/.test(document.getElementById('testResult').textContent),null,{timeout:30000});
  const fixtureStatus=await page.locator('#testResult').textContent();
  assert(fixtureStatus.startsWith('PASS:'),`${engine} ${width}/${dir}: ${fixtureStatus}`);
  if(width===1440){await assertEnhancedIntroGeometry(page,`${engine} ${width}/${dir}: Details hero`);checks+=12;}
  if(width===1440&&dir==='ltr'){await assertLateNativeLogo(page,origin);checks+=5;}
  const result=await page.evaluate(async stockCss=>{
   const nav=document.querySelector('.previewNav');Object.assign(nav.style,{position:'fixed',top:'0',left:'0',right:'0',height:'64px',boxSizing:'border-box'});window.scrollTo(0,0);
   const detail=document.getElementById('itemDetailPage'),intro=detail.querySelector('.mq-detail-intro'),overview=detail.querySelector('.overview'),synopsis=detail.querySelector('.mq-detail-synopsis-preview');
   const content=Array.from({length:160},(_,i)=>'Word'+i).join(' ')+'\nSecond paragraph.';overview.textContent=content;
   await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
   const now=intro.getBoundingClientRect().top,header=nav.getBoundingClientRect().bottom,style=getComputedStyle(synopsis),rect=synopsis.getBoundingClientRect();
   const detailStyle=getComputedStyle(detail),introStyle=getComputedStyle(intro),synopsisStyle=getComputedStyle(synopsis.parentElement);
   const ownedLayout={height:detailStyle.getPropertyValue('--mq-detail-height').trim(),overlap:detailStyle.getPropertyValue('--mq-detail-overlap').trim(),
    gridColumn:introStyle.gridColumnStart,gridRow:introStyle.gridRowStart,margin:parseFloat(synopsisStyle.marginBlockStart),rem:parseFloat(getComputedStyle(document.documentElement).fontSize)};
   const tracks=intro.querySelector('.trackSelections'),field=tracks.querySelector('.mq-track-enhanced:not(.hide)');
   const tracksStyle=getComputedStyle(tracks),fieldStyle=getComputedStyle(field);
   const introControls={tracksDisplay:tracksStyle.display,fieldDisplay:fieldStyle.display,fieldMargin:fieldStyle.marginBlockEnd,
    nativeDisplay:[...field.children].filter(node=>!node.classList.contains('mq-track-ui')).map(node=>getComputedStyle(node).display),
    overviewDisplay:getComputedStyle(overview).display,overviewControlsDisplay:getComputedStyle(detail.querySelector('.overview-controls')).display,
    padding:parseFloat(tracksStyle.paddingInlineStart),availableWidth:intro.clientWidth};
   const logo=detail.querySelector('.detailLogo');logo.classList.remove('hide');const logoRect=logo.getBoundingClientRect(),logoVisible=getComputedStyle(logo).display!=='none'&&logoRect.height>0;
   detail.style.setProperty('--mq-detail-overlap','clamp(18rem, 38vh, 28rem)');const before=intro.getBoundingClientRect().top;detail.style.removeProperty('--mq-detail-overlap');
   const text=synopsis.textContent,scrollHeight=synopsis.scrollHeight,clientHeight=synopsis.clientHeight,whiteSpace=style.whiteSpace,clamp=style.webkitLineClamp,buttons=detail.querySelectorAll('.mq-detail-synopsis button').length;
   const replacement=document.createElement('div');replacement.className='overview';replacement.textContent='Short replacement synopsis.';overview.replaceWith(replacement);
   await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));const shortText=synopsis.textContent;
   replacement.textContent='';await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));const emptyHidden=detail.querySelector('.mq-detail-synopsis').hidden;
   const next=detail.querySelector('.mq-detail-next'),episodes=detail.querySelector('.mq-detail-episodes'),nextSection=next.querySelector('.nextUpSection');
   const emptyPanels=[getComputedStyle(next).display,getComputedStyle(episodes).display];
   const primary=detail.querySelector('.detailPagePrimaryContainer');
   const columns=()=>getComputedStyle(primary).gridTemplateColumns.split(/\s+/).map(Number.parseFloat);
   const emptyColumns=columns();
   const episodeGrid=episodes.querySelector('#listChildrenCollapsible .itemsContainer');
   const episodeTitle=episodes.querySelector('.moreFromSeasonSection > .sectionTitle');
   const episodeSections=[episodeGrid.closest('.verticalSection'),episodeTitle.closest('.verticalSection')];
   episodeSections.forEach(section=>section.classList.remove('hide'));
   const source=new CSSStyleSheet();
   source.replaceSync(stockCss);
   const paddingRules=rules=>[...rules].flatMap(rule=>{
    if(rule instanceof CSSMediaRule){
     const inner=paddingRules(rule.cssRules);
     return inner.length?['@media '+rule.conditionText+'{'+inner.join('\n')+'}']:[];
    }
    return /^\[dir="?(?:ltr|rtl)"?\] \.padded-right$/.test(rule.selectorText)?[rule.cssText]:[];
   });
   const stock=document.createElement('style');
   stock.textContent=paddingRules(source.cssRules).join('\n');
   document.head.append(stock);
   // The offline fixture's simplified physical gutter would otherwise coexist with native RTL padding.
   const fixtureRule=[...document.querySelectorAll('style')].flatMap(style=>[...(style.sheet?.cssRules||[])])
    .find(rule=>rule.selectorText==='.padded-right'&&rule.style.getPropertyValue('padding-right')==='3.3%');
   const fixturePadding=fixtureRule.style.removeProperty('padding-right');
   const episodeRule=[...document.querySelector('link[href="details.css"]').sheet.cssRules].find(rule=>
    rule.selectorText?.includes('.mq-detail-episodes')&&rule.selectorText.includes('.sectionTitle')&&
    rule.selectorText.includes('.itemsContainer')&&rule.style.getPropertyValue('padding-inline'));
   const padding=()=>[episodeGrid,episodeTitle].map(node=>{
    const style=getComputedStyle(node);
    return [parseFloat(style.paddingLeft),parseFloat(style.paddingRight)];
   });
   const ownedGutters=padding(),priority=episodeRule.style.getPropertyPriority('padding-inline');
   const episodeStyle=getComputedStyle(episodes),episodeLayout={
    panelInsets:[episodeStyle.paddingInlineStart,episodeStyle.paddingInlineEnd].map(Number.parseFloat),
    containerWidth:episodes.parentElement.clientWidth,background:episodeStyle.backgroundColor,
    sectionGaps:episodeSections.map(node=>Number.parseFloat(getComputedStyle(node).marginBlockEnd))};
   const directions=[episodeGrid,episodeTitle].map(node=>({direction:getComputedStyle(node).direction,dir:node.closest('[dir]')?.getAttribute('dir')}));
   const episodePadding=episodeRule.style.getPropertyValue('padding-inline');
   episodeRule.style.removeProperty('padding-inline');
   const stockGutters=padding();
   episodeRule.style.setProperty('padding-inline',episodePadding,priority);
   const restoredGutters=padding();
   fixtureRule.style.setProperty('padding-right',fixturePadding);
   stock.remove();
   episodeSections.forEach(section=>section.classList.add('hide'));
   nextSection.classList.remove('hide');
   const nextStyle=getComputedStyle(next);
   const nextRule=Array.from(document.querySelector('link[href="details.css"]').sheet.cssRules).find(rule=>rule.selectorText?.endsWith(' .nextUpSection')&&nextSection.matches(rule.selectorText));
   const nextMarginPriority=nextRule?.style.getPropertyPriority('margin');
   const readMargins=()=>['marginTop','marginRight','marginBottom','marginLeft'].map(side=>parseFloat(getComputedStyle(nextSection)[side]));
   const sectionMargins=readMargins(),nextMargin=nextRule?.style.removeProperty('margin');
   const nativeSectionMargins=readMargins();
   if(nextMargin)nextRule.style.setProperty('margin',nextMargin,nextMarginPriority);
   const nextLayout={visible:nextStyle.display!=='none'&&next.getBoundingClientRect().width>0,
    gridColumn:nextStyle.gridColumnStart,gridRow:nextStyle.gridRowStart,padding:parseFloat(nextStyle.paddingInlineStart),
    boxSizing:nextStyle.boxSizing,availableWidth:next.parentElement.clientWidth,actualWidth:next.getBoundingClientRect().width,
    sectionMargins,nativeSectionMargins,nextMarginPriority,emptyColumns,populatedColumns:columns()};
   nextSection.classList.add('hide');
   window.testVelvetfin.Details.apply({Id:'episode2',Type:'Movie'});const noArtTop=intro.getBoundingClientRect().top;
   return {now,before,header,ownedLayout,introControls,emptyPanels,nextLayout,episodeLayout,episodeGutters:{priority,ownedGutters,stockGutters,restoredGutters,directions},logoVisible,logoTop:logoRect.top,text,expected:content,scrollHeight,clientHeight,rectHeight:rect.height,whiteSpace,clamp,buttons,shortText,emptyHidden,noArtTop,scrollWidth:document.documentElement.scrollWidth};
  },nativeCss);
  assert(result.text===result.expected,`${engine} ${width}/${dir}: long synopsis was truncated`);assert(result.buttons===0,`${engine} ${width}/${dir}: synopsis still has a button`);
  assert(result.whiteSpace==='pre-wrap'&&result.clamp==='none'&&result.scrollHeight<=result.clientHeight+1&&result.rectHeight>0,`${engine} ${width}/${dir}: inline text is clipped`);
  assert(result.now>=result.header-1,`${engine} ${width}/${dir}: detail content overlaps the fixed header (${result.now}<${result.header})`);
  assert(!result.logoVisible||result.logoTop>=result.header-1,`${engine} ${width}/${dir}: visible logo overlaps the fixed header`);
  assert(result.shortText==='Short replacement synopsis.'&&result.emptyHidden,`${engine} ${width}/${dir}: replaced or empty synopsis was not updated`);
  assert(result.noArtTop>=result.header-1,`${engine} ${width}/${dir}: no-art detail content overlaps the fixed header (${result.noArtTop}<${result.header})`);
  assert(result.scrollWidth<=width+1,`${engine} ${width}/${dir}: horizontal overflow`);
  assert.equal(result.introControls.tracksDisplay,'grid',`${engine} ${width}/${dir}: inline track controls form a grid`);
  assert.deepEqual([result.introControls.fieldDisplay,result.introControls.fieldMargin],['block','0px'],`${engine} ${width}/${dir}: enhanced track fields override native flex and margin`);
  assert(result.introControls.nativeDisplay.length>0&&result.introControls.nativeDisplay.every(display=>display==='none'),`${engine} ${width}/${dir}: native track field children stay hidden`);
  assert.equal(result.introControls.overviewDisplay,'none',`${engine} ${width}/${dir}: native synopsis stays hidden`);
  assert.equal(result.introControls.overviewControlsDisplay,'none',`${engine} ${width}/${dir}: native synopsis controls stay hidden`);
  if(layout==='mobile')assert(Math.abs(result.introControls.padding-result.introControls.availableWidth*0.05)<=1,`${engine} ${width}/${dir}: mobile track controls keep their inset`);
  assert.equal(result.ownedLayout.margin,result.ownedLayout.rem*0.75,`${engine} ${width}/${dir}: synopsis block spacing`);
  if(layout==='desktop'){
   assert.match(result.ownedLayout.height,/^clamp\(22rem, .+, 42rem\)$/,`${engine} ${width}/${dir}: owned Details height token`);
   assert.equal(result.ownedLayout.overlap,'clamp(19rem, 42vh, 30rem)',`${engine} ${width}/${dir}: owned Details overlap token`);
   assert.deepEqual([result.ownedLayout.gridColumn,result.ownedLayout.gridRow],['1','1'],`${engine} ${width}/${dir}: intro starts in the first grid cell`);
  }
  assert.deepEqual(result.emptyPanels,['none','none'],`${engine} ${width}/${dir}: empty Details panels stay hidden`);
  const {priority,ownedGutters,stockGutters,restoredGutters}=result.episodeGutters;
  const label=`${engine} ${width}/${dir}: episode heading and grid gutters`;
  const end=dir==='rtl'?0:1;
  assert.equal(priority,'',label+' use normal priority');
  assert(stockGutters.every(padding=>padding[end]>0&&padding[1-end]===0),label+' omit to stock end padding '+JSON.stringify(result.episodeGutters));
  assert.deepEqual(ownedGutters,layout==='desktop'?[[0,0],[0,0]]:stockGutters,label+' follow the viewport layout');
  assert.deepEqual(restoredGutters,ownedGutters,label+' restore exactly');
  const panels=result.episodeLayout;
  const inlineInset=layout==='desktop'?width*.033:panels.containerWidth*.05;
  assert(panels.panelInsets.every(inset=>Math.abs(inset-inlineInset)<.1),label+' the panel retains its responsive inline gutters');
  assert.equal(panels.background,'rgba(0, 0, 0, 0)',label+' the episode panel stays transparent over the hero');
  if(layout==='desktop')assert(panels.sectionGaps.every(gap=>Math.abs(gap-result.ownedLayout.rem*1.5)<.02),label+' native episode sections keep their block-end gap');
  checks+=layout==='desktop'?3:2;
  assert(result.nextLayout.visible,`${engine} ${width}/${dir}: native Next Up content reveals its panel`);
  assert.deepEqual([result.nextLayout.nextMarginPriority,...result.nextLayout.sectionMargins],['',0,0,0,0],`${engine} ${width}/${dir}: Next Up cancels all four margins at normal priority`);
  assert(Math.abs(result.nextLayout.nativeSectionMargins[0]-result.ownedLayout.rem*1.5)<.02,`${engine} ${width}/${dir}: removing the Next Up margin exposes the late section spacing`);
  if(layout==='desktop'){
   assert.equal(result.nextLayout.padding,result.ownedLayout.rem*1.25,`${engine} ${width}/${dir}: desktop Next Up keeps its inset`);
   if(width>=1100){
    assert.deepEqual([result.nextLayout.gridColumn,result.nextLayout.gridRow],['2','1'],`${engine} ${width}/${dir}: wide Next Up occupies the second grid column`);
    assert.equal(result.nextLayout.emptyColumns.length,1,`${engine} ${width}/${dir}: an empty Next Up panel reserves no second column`);
    const rem=result.ownedLayout.rem,expectedTrack=Math.max(18*rem,Math.min(width*.3,28*rem));
    assert(result.nextLayout.populatedColumns.length===2&&Math.abs(result.nextLayout.populatedColumns[1]-expectedTrack)<.02,
     `${engine} ${width}/${dir}: a populated Next Up panel receives its explicit desktop track`);
    checks+=2;
   }
   else assert(result.nextLayout.boxSizing==='border-box'&&Math.abs(result.nextLayout.actualWidth-Math.min(result.nextLayout.availableWidth,result.ownedLayout.rem*30))<=1,`${engine} ${width}/${dir}: narrow Next Up keeps its width and box sizing`);
  }else assert(Math.abs(result.nextLayout.padding-result.nextLayout.availableWidth*0.05)<=1,`${engine} ${width}/${dir}: mobile Next Up keeps its inset`);
  if(layout==='desktop'){assert(result.now<=result.before+1,`${engine} ${width}/${dir}: content moved down`);if(height>=900)assert(result.now<result.before-1,`${engine} ${width}/${dir}: content did not move up`);}
  await assertNativeSynopsisCascade(page,`${engine} ${width}/${dir}: Details intro synopsis`);
  checks+=2;
  if(width===1440){await assertNativeFallbackHero(page,`${engine} ${width}/${dir}: Details fallback`,dir);checks+=13;}
  if(width===1440&&dir==='ltr')checks+=await assertLegacyScrollbarSizing(page,`${engine}: native fallback scrollbar`);
  checks+=11+(layout==='desktop'&&height>=900?25:layout==='desktop'?24:20);await page.close();
 }}finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
 console.log(`${engine}: ${checks} inline-synopsis and header-geometry checks passed`);
}
main().catch(error=>{console.error(error.stack||error);process.exitCode=1;});

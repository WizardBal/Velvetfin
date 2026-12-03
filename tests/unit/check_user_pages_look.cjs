'use strict';
// F-14 phase B: theme-core.css over jellyfin-web's own stylesheets, in a real browser, on the markup stock renders.
// tools/real/probe-routes.js walks the real pages; this is the quick check of the same rules on every accent and background.
// 12.2 is the pinned runtime, so this fails without it, as the other native checks do.
const {test,before,after}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'../..');
process.env.PLAYWRIGHT_BROWSERS_PATH=path.join(root,'.test-results/playwright-browsers');
require('../../tools/browser/offline_launch.cjs');
const playwright=require('../../tools/test-deps/node_modules/playwright');
const {setup}=require('../../tools/test_support.cjs'),{contrast,surfaces}=require('../../tools/focus_contrast_cases.cjs');
const web=path.join(root,'.test-results/rig-runtime-12.2/jellyfin-web');
const stock=[fs.readdirSync(web).find(name=>/^main\.jellyfin\..+\.css$/.test(name)),'themes/dark/theme.css'].map(name=>fs.readFileSync(path.join(web,name),'utf8')).join('\n');
const asset=name=>fs.readFileSync(require('../../tools/test_assets.cjs').assetPath(name,__filename),'utf8');
const core=asset('theme-core.css');
const lookStyles=core+asset('details.css');
test('T-PERF-1 the Home and look asset bodies fit their gzip budgets', () => {
 const { gzipSync } = require('node:zlib');
 const limits = require('../../tools/perf/budgets.json').shippedGzipBytes;
 for (const [resource, css] of [['home.css', asset('home.css')], ['theme.css', core]]) {
  const bytes = gzipSync(css, { level: 9 }).length;
  assert(bytes <= limits[resource], `${resource} uses ${bytes} gzip bytes before serving, limit ${limits[resource]}`);
 }
});
const ACCENTS=['#e50914','#d6d8de','#0a84ff','#2ec4b6','#bf5af2','#ff8a00'],BACKGROUNDS=['graphite','oled','midnight'];
const {Look}=setup();
const rgb=value=>value.match(/\d+(\.\d+)?/g).slice(0,3).map(Number);
const tokens=look=>Object.entries({...Look.tokens({...look,play:'white',radius:14,blur:24}),'--mq-text-rgb':'245 245 247','--mq-dim-rgb':'152 153 162','--mq-glass':'0.72'}).map(([name,value])=>name+':'+value).join(';');
let browser,page;
before(async()=>{browser=await playwright.chromium.launch({headless:true});});
after(async()=>{await browser.close();});
/** One document for all looks: only the tokens change between them. */
async function open(markup,{width=1280,height=800,layout='layout-desktop',dir='ltr',look=true,engine=browser}={}){
 page=await engine.newPage({viewport:{width,height}});
 // Mirror the opted-in cascade with the route stylesheet already loaded.
 await page.setContent('<!doctype html><html class="'+layout+(look?' mq-look-on':'')+'" dir="'+dir+'"><head><style>'+stock.replace(/<\/style/gi,'')+'</style><style id="tokens"></style>'+(look?'<style id="theme-core">'+lookStyles+'</style>':'')+'<style id="home-styles">'+asset('home.css')+'</style><style>*{transition:none!important}</style></head><body>'+markup+'</body></html>');
 return page;
}
const setLook=(accent,background)=>page.evaluate(css=>{document.getElementById('tokens').textContent=':root{'+css+'}';},tokens({accent,background}));
const computed=(selector,...names)=>page.locator(selector).evaluate((node,names)=>{const style=getComputedStyle(node);return names.map(name=>style.getPropertyValue(name));},names);

test('F-14 native lyrics remain readable without changing line geometry or current-line emphasis',async()=>{
 const lyrics=fs.readFileSync(path.join(web,fs.readdirSync(web).find(name=>/^lyrics\..+\.css$/.test(name))),'utf8');
 const markup='<main id="lyricPage" class="page lyricPage"><div class="lyricsContainer"><div class="lyricsLine pastLyric">Previous lyric</div><div class="lyricsLine">Current lyric</div><div class="lyricsLine futureLyric">Upcoming lyric</div></div></main>';
 for(const look of [true,false])for(const dir of ['ltr','rtl']){
  await open(markup,{look,dir});
  try{
   await page.addStyleTag({content:lyrics});await page.evaluate(()=>{document.documentElement.dataset.theme='dark';});
   const observe=()=>page.locator('.lyricsLine').evaluateAll(nodes=>nodes.map(node=>{const s=getComputedStyle(node),r=node.getBoundingClientRect();return{color:s.color,opacity:Number(s.opacity),text:node.textContent,x:r.x,y:r.y,width:r.width,height:r.height,font:s.font,cursor:s.cursor};}));
   for(const background of BACKGROUNDS){
    await setLook('#e50914',background);await page.evaluate(()=>{document.getElementById('home-styles').sheet.disabled=true;});const before=await observe();await page.evaluate(()=>{document.getElementById('home-styles').sheet.disabled=false;});const after=await observe();
    const surface=look?surfaces(background)[0]:[16,16,16];
    for(let i=0;i<after.length;i++){
     const line=after[i],channels=line.color.match(/[\d.]+/g).map(Number),alpha=(channels[3]??1)*line.opacity,ink=channels.slice(0,3).map((v,j)=>v*alpha+surface[j]*(1-alpha));
     assert(contrast(ink,surface)>=4.5,'Unreadable lyric: '+JSON.stringify({look,dir,background,line,ratio:contrast(ink,surface)}));
     assert.deepEqual({...line,opacity:before[i].opacity},before[i],'lyric geometry, font, colour or content changed');
    }
    assert(after[1].opacity>after[0].opacity&&after[0].opacity>after[2].opacity,'current, previous and future emphasis changed order');
   }
   await page.evaluate(()=>{document.documentElement.dataset.theme='light';});
   const other=await observe();
   assert.deepEqual(other.map(line=>line.opacity),look?[.9,1,.85]:[.7,1,.3],
    'a light native theme uses Velvetfin lyric contrast only when the look is on');
  }finally{await page.close();}
 }
});

test('the real Details action probe captures button paint and its served palette',async()=>{
 const source=fs.readFileSync(path.join(root,'tools/real/probe-routes.js'),'utf8');
 const start="        if (process.env.VF_DETAIL_ACTION_MARGINS === '1' && item.name === 'legacy-details-movie') {";
 const end="        if (process.env.VF_DIRECTION) {";
 const first=source.indexOf(start),last=source.indexOf(end,first);
 assert(first>=0&&last>first,'execute the actual native Details action capture branch');
 const AsyncFunction=Object.getPrototypeOf(async function(){}).constructor;
 const probe=new AsyncFunction('raw','m','rowOf','item','device','process','c','direction',source.slice(first,last));
 await open(fs.readFileSync(path.join(root,'tools/fixtures/jellyfin/details.html'),'utf8'));
 try{
  await setLook('#e50914','graphite');
  await page.evaluate(()=>{
   location.hash='/details?id=paint-movie';
   for(const selector of ['.btnPlay','.btnUserRating'])document.querySelector('#itemDetailPage '+selector).classList.remove('hide');
  });
  const measure=async()=>{
   const measured={},row={};
   await probe(page,measured,()=>row,{name:'legacy-details-movie'},'desktop',
    {env:{VF_DETAIL_ACTION_MARGINS:'1'}},{movie:'paint-movie'},'ltr');
   assert.deepEqual(row,{},'paint capture preserves the native identity, margins and geometry checks');
   return measured.detailActionMargins;
  };
  const proof=await measure();
  assert.deepEqual(proof.paint,{raised:'27 28 34',text:'245 245 247',play:'245 245 247'},'the real branch reads the served palette tokens');
  assert.equal(proof.actions.find(button=>button.action==='btnPlay').background,'rgb(245, 245, 247)');
  assert.equal(proof.actions.find(button=>button.action==='btnUserRating').background,'rgba(255, 255, 255, 0.1)');
  await page.locator('#itemDetailPage .btnUserRating').evaluate(button=>{button.style.backgroundColor='rgb(19 29 39)';});
  assert.equal((await measure()).actions.find(button=>button.action==='btnUserRating').background,'rgb(19, 29, 39)',
   'the actual probe records changed paint rather than deriving it from the token');
 }finally{await page.close();}
});

test('F-14 D the native transparent document leaves playback visible',async()=>{
 await open('<div class="backgroundContainer backgroundContainer-transparent"></div>');
 try{
  await setLook('#e50914','graphite');await page.evaluate(()=>document.documentElement.classList.add('transparentDocument'));
  for(const selector of ['html','body','.backgroundContainer'])assert.equal((await computed(selector,'background-color'))[0],'rgba(0, 0, 0, 0)',selector+' must not cover video');
  await page.evaluate(()=>document.documentElement.classList.remove('transparentDocument'));
  assert.equal((await computed('html','background-color'))[0],'rgb('+Look.tokens({accent:'#e50914',background:'graphite'})['--mq-bg-rgb'].split(' ').join(', ')+')','ordinary pages regain their surface');
 }finally{await page.close();}
});

test('F-14 D playback dialogs keep an opaque readable surface without blur',async()=>{
 await open('<div class="dialog"><button>Subtitles</button></div><div class="MuiDialog-paper">Native dialog</div>');
 try{
  await setLook('#e50914','graphite');
  for(const selector of ['.dialog','.MuiDialog-paper']){
   const [blur]=await computed(selector,'backdrop-filter');
   assert.match(blur,/^blur\([\d.]+px\) saturate\(1\.5\)$/,selector+' retains glass before playback');
  }
  await page.evaluate(()=>document.documentElement.classList.add('transparentDocument'));
  for(const background of BACKGROUNDS){
   await setLook('#e50914',background);
   const [fill,blur]=await computed('.dialog','background-color','backdrop-filter');
   assert.equal(fill,'rgb('+Look.tokens({accent:'#e50914',background})['--mq-raised-rgb'].split(' ').join(', ')+')');
   assert.equal(blur,'none','moving frames must not show through the dialog');
  }
 }finally{await page.close();}
});

test('F-14 D the Up Next countdown uses the readable accent',async()=>{
 await open('<div class="upNextDialog"><span class="upNextDialog-countdownText">Next in 10</span></div>');
 try{
  // Jellyfin can insert its theme again after moving out of the dashboard.
  await page.addStyleTag({content:stock});
  for(const accent of ACCENTS)for(const background of BACKGROUNDS){
   await setLook(accent,background);const ink=rgb((await computed('.upNextDialog-countdownText','color'))[0]);
   assert.deepEqual(ink,Look.tokens({accent,background})['--mq-accent-text-rgb'].split(' ').map(Number));
   for(const surface of surfaces(background))assert(contrast(ink,surface)>=4.5);
  }
 }finally{await page.close();}
});

test('F-14 D metadata Cancel and Reset stay readable on their neutral surfaces',async()=>{
 await open('<div class="dialog" style="height:300px"><form class="editItemMetadataForm editMetadataForm"><div class="formDialogFooter"><button class="raised button-cancel block btnCancel formDialogFooterItem"><span>Cancel</span></button><button class="raised button-reset block btnReset formDialogFooterItem"><span>Reset</span></button></div></form></div>');
 try{
  for(const accent of ACCENTS)for(const background of BACKGROUNDS){
   await setLook(accent,background);
   for(const selector of ['.button-cancel','.button-reset'])for(const state of ['normal','hover','focus']){
    await page.mouse.move(0,0);await page.locator(selector).evaluate(n=>n.blur());
    if(state==='hover')await page.hover(selector,{timeout:5000});
    if(state==='focus')await page.focus(selector);
    const [ink,fill]=await computed(selector,'color','background-color');
    const channels=fill.match(/\d+(\.\d+)?/g).map(Number),opacity=channels[3]??1;
    const base=rgb((await computed('.formDialogFooter','background-color'))[0]);
    const surface=channels.slice(0,3).map((c,i)=>c*opacity+base[i]*(1-opacity));
    assert(contrast(rgb(ink),surface)>=4.5,selector+' '+state+' on '+accent+' '+background);
   }
  }
 }finally{await page.close();}
});

test('desktop Details Play retains its hover lift while phone and reduced motion do not',async()=>{
 const markup='<div class="mainDetailButtons"><button class="detailButton btnPlay" title="Play"><span class="detailButton-content">Play</span></button><button class="detailButton btnReplay" title="Replay"><span class="detailButton-content">Replay</span></button></div>';
 const details=fs.readFileSync(path.join(web,fs.readdirSync(web).find(name=>/^itemDetails\..+\.css$/.test(name))),'utf8');
 const paddings=['padding-top','padding-right','padding-bottom','padding-left'];
 for(const layout of ['layout-desktop','layout-mobile']){
  await open(markup,{layout});
  try{
   await setLook('#e50914','graphite');
   // Native Details CSS can load after the look. Stock does not set content padding,
   // so a normal fixture-only value witnesses the content selector independently.
   await page.addStyleTag({content:details+'\n.detailButton-content{padding:7px}'});
   assert.deepEqual(await computed('.btnReplay',...paddings),['0px','0px','0px','0px'],'non-Play Details actions retain zero outer padding');
   for(const selector of ['.btnPlay .detailButton-content','.btnReplay .detailButton-content']){
    assert.deepEqual(await computed(selector,...paddings),['0px','0px','0px','0px'],'Details action contents retain zero padding');
   }
   const [size,...playPadding]=(await computed('.btnPlay','font-size',...paddings)).map(parseFloat);
   assert(playPadding.every((value,index)=>Math.abs(value-size*[0,1.5,0,1.1][index])<0.01),'Play retains its own pill padding: '+playPadding);
   assert.equal((await computed('.btnPlay','transform'))[0],'none');
   await page.hover('.btnPlay');
   const [transform,filter]=await computed('.btnPlay','transform','filter');
   if(layout==='layout-desktop'){
    assert.match(transform,/^matrix\(1\.04, 0, 0, 1\.04,/,'desktop Play lifts on hover');
    assert.equal(filter,'brightness(1.06)');
   }else assert.equal(transform,'none','phone Play has no hover lift');
   await page.emulateMedia({reducedMotion:'reduce'});
   assert.equal((await computed('.btnPlay','transform'))[0],'none','reduced motion suppresses Play lift');
  }finally{await page.close();}
 }
});

test('desktop Details hero aligns the native ribbon and primary content after stock styles load',async()=>{
 const details=fs.readFileSync(path.join(web,fs.readdirSync(web).find(name=>/^itemDetails\..+\.css$/.test(name))),'utf8');
 const purple=fs.readFileSync(path.join(web,'themes/purplehaze/theme.css'),'utf8');
 const nativeDetails=fs.readFileSync(path.join(__dirname,'../../tools/fixtures/jellyfin/details.html'),'utf8');
 const markup='<div id="reactRoot"><div class="backdropContainer"><div id="backdropImage0" class="backdropImage"></div></div>'+
  '<div class="MuiBox-root"><main><div class="mainAnimatedPages">'+nativeDetails+'</div></main></div></div>';
 const targets=['.detailRibbon','.detailPagePrimaryContent'];
 const edges=['padding-inline-start','padding-inline-end'];
 const readPadding=()=>Promise.all(targets.map(target=>computed('#itemDetailPage '+target,...edges)));
 const readRibbon=()=>computed('#itemDetailPage .detailRibbon','background-color','background-image');
 for(const dir of ['ltr','rtl']){
  let mobileStock;
  for(const [layout,width,look] of [['layout-mobile',390,false],['layout-mobile',390,true],['layout-desktop',1280,false],['layout-desktop',1280,true]]){
   await open(markup,{layout,width,dir,look});
   try{
    await setLook('#e50914','graphite');
    await page.evaluate(direction=>{document.body.dir=direction;},dir);
    await page.addStyleTag({content:stock+'\n'+details+'\n'+purple});
    const stockPadding=await readPadding();
    const stockRibbon=await readRibbon();
    const clear=['rgba(0, 0, 0, 0)','none'];
    if(layout==='layout-mobile'&&look)assert.deepEqual(stockRibbon,clear,'the look clears the phone ribbon independently of artwork');
    else assert.match(stockRibbon[1],/linear-gradient/,'native Purple Haze supplies a visible ribbon gradient');
    await page.locator('#backdropImage0').evaluate(node=>node.classList.add('displayingBackdropImage'));
    const fallback=await readPadding(),fallbackRibbon=await readRibbon();
    await page.locator('#itemDetailPage').evaluate(node=>node.classList.add('mq-detail-known','mq-detail-hero'));
    const known=await readPadding(),knownRibbon=await readRibbon();
    if(layout==='layout-mobile'||!look)assert.deepEqual([fallbackRibbon,knownRibbon],[stockRibbon,stockRibbon],'mobile and look-off ribbon fills do not depend on artwork');
    if(layout==='layout-mobile'){
     if(!look)mobileStock=stockPadding;
     assert.deepEqual([stockPadding,fallback,known],[mobileStock,mobileStock,mobileStock],dir+' mobile Details keeps the native insets');
     continue;
    }
    if(!look)continue;
    assert.deepEqual([fallbackRibbon,knownRibbon],[clear,clear],'desktop artwork leaves the native ribbon transparent');
    const ribbonBackground=await page.locator('#itemDetailPage .detailRibbon').evaluate(ribbon=>[...document.styleSheets]
     .flatMap(sheet=>[...sheet.cssRules])
     .filter(rule=>rule.style?.getPropertyValue('background')==='none'&&ribbon.matches(rule.selectorText))
     .map(rule=>rule.style.getPropertyPriority('background')));
    assert.deepEqual(ribbonBackground,[''],'the artwork ribbon uses one normal background declaration');
    assert(stockPadding.every(([start])=>parseFloat(start)>width*0.3),dir+' native desktop leaves room for its poster');
    for(const [state,insets] of [['backdrop fallback',fallback],['known hero',known]]){
     for(const [index,target] of targets.entries()){
      const side=Math.max(width*0.033,20);
      assert(insets[index].every(value=>Math.abs(parseFloat(value)-side)<0.01),dir+' '+state+' '+target+' uses '+side+'px on both sides, observed '+insets[index]);
     }
    }
    const priorities=await page.evaluate(()=>{
     const item=document.getElementById('itemDetailPage');
     const ribbon=item.querySelector('.detailRibbon'),content=item.querySelector('.detailPagePrimaryContent');
     return [...document.styleSheets].flatMap(sheet=>[...sheet.cssRules])
      .filter(rule=>rule.style?.getPropertyValue('padding-inline')==='var(--mq-side)'&&rule.selectorText&&(ribbon.matches(rule.selectorText)||content.matches(rule.selectorText)))
      .map(rule=>({ribbon:ribbon.matches(rule.selectorText),content:content.matches(rule.selectorText),priority:rule.style.getPropertyPriority('padding-inline')}));
    });
    assert.deepEqual(priorities,[{ribbon:true,content:true,priority:''}],'one normal rule aligns both native Details targets');
    await page.locator('#itemDetailPage').evaluate(node=>node.classList.add('mq-detail-layout'));
    assert.deepEqual(await computed('#itemDetailPage .detailRibbon',...edges),['0px','0px'],'enhanced Details keeps its native ribbon inside the intro grid');
    const ribbonPadding=await page.locator('#itemDetailPage .detailRibbon').evaluate(ribbon=>[...document.getElementById('theme-core').sheet.cssRules]
     .filter(rule=>rule.style?.padding==='0px'&&ribbon.matches(rule.selectorText))
     .map(rule=>rule.style.getPropertyPriority('padding')));
    assert.deepEqual(ribbonPadding,[''],'the enhanced ribbon needs only its normal owned padding rule');
    assert.deepEqual(await computed('#itemDetailPage .detailPagePrimaryContent','display'),['contents'],'enhanced Details keeps primary content in the grid flow');
   }finally{await page.close();}
  }
 }
});

test('M-7 Details uses one normal rule for transparent artwork surfaces',async()=>{
 const details=fs.readFileSync(path.join(web,fs.readdirSync(web).find(name=>/^itemDetails\..+\.css$/.test(name))),'utf8');
 const purple=fs.readFileSync(path.join(web,'themes/purplehaze/theme.css'),'utf8');
 const markup=fs.readFileSync(path.join(__dirname,'../../tools/fixtures/jellyfin/details.html'),'utf8');
 const root='#itemDetailPage',wrapper=root+' .detailPageWrapperContainer';
 const surfaces=[root,wrapper,root+' .detailPagePrimaryContainer',root+' .detailPageSecondaryContainer'];
 const properties=['background-color','background-image'];
 const clear=['rgba(0, 0, 0, 0)','none'];
 for(const layout of ['layout-desktop','layout-mobile']){
  await open(markup,{layout,width:layout==='layout-desktop'?1280:390});
  try{
   await setLook('#e50914','graphite');
   await page.addStyleTag({content:stock+'\n'+details+'\n'+purple});
   await page.evaluate(()=>document.documentElement.classList.add('noBackdropTransparency'));
   const native=await computed(wrapper,...properties);
   assert.notDeepEqual(native,clear,'stock fills an opaque Details wrapper');
   await page.locator(root).evaluate(node=>node.classList.add('mq-detail-layout','mq-detail-known'));
   for(const selector of surfaces)assert.deepEqual(await computed(selector,...properties),clear,selector);
   const rules=await page.evaluate(selectors=>{
    const nodes=selectors.map(selector=>document.querySelector(selector));
    return [...document.getElementById('theme-core').sheet.cssRules]
     .filter(rule=>rule.style?.getPropertyValue('background')==='transparent'&&nodes.some(node=>node.matches(rule.selectorText)))
     .map(rule=>({priority:rule.style.getPropertyPriority('background'),matches:nodes.map(node=>node.matches(rule.selectorText))}));
   },surfaces);
   assert.deepEqual(rules,[{priority:'',matches:surfaces.map(()=>true)}]);
   await page.locator(root).evaluate(node=>node.classList.remove('mq-detail-known'));
   assert.deepEqual(await computed(wrapper,...properties),native,'the stock wrapper returns for unknown Details');
   await page.locator(root).evaluate(node=>node.classList.add('mq-detail-known'));
   await page.evaluate(()=>document.documentElement.classList.remove('mq-look-on'));
   assert.deepEqual(await computed(wrapper,...properties),native,'turning off the look restores the native wrapper');
  }finally{await page.close();}
 }
});

test('F-14 official rating retains its border and padding after native styles load',async()=>{
 const details=fs.readFileSync(path.join(web,fs.readdirSync(web).find(name=>/^itemDetails\..+\.css$/.test(name))),'utf8');
 const purple=fs.readFileSync(path.join(web,'themes/purplehaze/theme.css'),'utf8');
 const markup='<div class="itemMiscInfo"><div id="rating" class="mediaInfoItem mediaInfoText mediaInfoOfficialRating">PG</div><div id="duration" class="mediaInfoItem mediaInfoText">94 min</div></div>';
 for(const [layout,width] of [['layout-desktop',1280],['layout-mobile',390]])for(const look of [true,false]){
  await open(markup,{layout,width,look});
  try{
   await setLook('#e50914','graphite');
   await page.addStyleTag({content:details+'\n'+purple});
   const paddings=['padding-top','padding-right','padding-bottom','padding-left'];
   const [font,...padding]=(await computed('#rating','font-size',...paddings)).map(parseFloat);
   const fractions=look?[0.05,0.45,0.05,0.45]:[0.22,0.5,0.22,0.5];
   assert(padding.every((value,index)=>Math.abs(value-font*fractions[index])<0.01),'the rating has the correct padding after native CSS loads: '+padding);
   const [border,style,color]=await computed('#rating','border-top-width','border-top-style','border-top-color');
   assert.deepEqual([border,style,color],['1px','solid',look?'rgba(245, 245, 247, 0.45)':'rgb(88, 63, 160)'],'the rating has the correct border after native CSS loads');
   const [durationFont,...durationPadding]=(await computed('#duration','font-size',...paddings)).map(parseFloat);
   assert(durationPadding.every((value,index)=>Math.abs(value-durationFont*[0.22,0.5,0.22,0.5][index])<0.01),'other native metadata retains stock padding');
  }finally{await page.close();}
 }
});

test('F-14 episode Season links remain identifiable within the native subtitle',async()=>{
 const markup='<main id="itemDetailPage"><div class="nameContainer"><h1 class="parentName focuscontainer-x"><bdi><a id="series" style="color:inherit" class="button-link itemAction emby-button" href="#series" data-type="Series">Series title</a></bdi></h1><h3 class="itemName infoText subtitle focuscontainer-x"><bdi><a id="season" style="color:inherit" class="button-link itemAction emby-button" href="#season" data-type="Season">Season 1</a> - Episode title</bdi></h3></div></main><h3><a id="other" class="button-link" href="#other" data-type="Season">Unrelated heading</a></h3>';
 for(const look of [false,true])for(const dir of ['ltr','rtl']){
  await open(markup,{look,dir});
  try{
   await setLook('#e50914','graphite');
   await page.addScriptTag({path:path.join(__dirname,'../../tools/test-deps/node_modules/axe-core/axe.min.js')});
   await page.evaluate(()=>{window.seasonClicks=0;window.seasonNode=document.getElementById('season');seasonNode.addEventListener('click',event=>{event.preventDefault();window.seasonClicks++;});});
   const measure=()=>page.locator('#season').evaluate(node=>{const s=getComputedStyle(node),r=node.getBoundingClientRect();return{color:s.color,font:s.font,x:r.x,y:r.y,width:r.width,height:r.height,href:node.getAttribute('href'),text:node.textContent};});
   await page.evaluate(()=>{document.getElementById('home-styles').sheet.disabled=true;});const before=await measure(),otherBefore=await computed('#other','text-decoration-line'),seriesBefore=await computed('#series','text-decoration-line');
   await page.evaluate(()=>{document.getElementById('home-styles').sheet.disabled=false;});
   assert.equal((await computed('#season','text-decoration-line'))[0],'underline','Season must not blend into the episode subtitle');
   assert.deepEqual(await measure(),before,'native text, colour, geometry or destination changed');
   assert.deepEqual(await computed('#series','text-decoration-line'),seriesBefore,'series heading changed');assert.deepEqual(await computed('#other','text-decoration-line'),otherBefore,'unrelated heading changed');
   const audit=await page.evaluate(()=>axe.run('#itemDetailPage',{runOnly:['link-in-text-block']}));assert.equal(audit.violations.length,0);
   await page.locator('#season').click();assert.equal(await page.evaluate(()=>window.seasonClicks),1);assert(await page.evaluate(()=>window.seasonNode===document.getElementById('season')));
  }finally{await page.close();}
 }
});

test('text links are the text colour and underlined, on every accent, and go to accent text on hover',async()=>{
 await open('<main><p id="sentence">Stock help. <a is="emby-linkbutton" class="emby-button button-link" href="#x">Go Home</a></p>'+
  '<a id="mui" class="MuiTypography-root MuiTypography-inherit MuiLink-root MuiLink-underlineAlways" href="#y">Learn how you can contribute.</a><p id="rest">rest</p></main>'+
  // MUI writes the underline in faint primary at runtime; on the real page it reads rgba(229, 9, 20, 0.4) without the look's rule.
  '<style>.MuiLink-underlineAlways{text-decoration-line:underline;text-decoration-color:rgba(var(--jf-palette-primary-mainChannel) / 0.4)}</style>');
 try{
  for(const accent of ACCENTS)for(const background of BACKGROUNDS){
   await setLook(accent,background);
   await page.hover('#rest');
   for(const selector of ['#sentence a','#mui']){
    const [color,line,underline]=await computed(selector,'color','text-decoration-line','text-decoration-color');
    assert.deepEqual(rgb(color),[245,245,247],selector+' reads as text on '+accent);
    assert.equal(line,'underline',selector);
    assert.deepEqual(rgb(underline),rgb(color),selector+' underline follows the text');
    await page.hover(selector);
    const lifted=rgb((await computed(selector,'color'))[0]);
    assert.deepEqual(lifted,Look.tokens({accent,background})['--mq-accent-text-rgb'].split(' ').map(Number),selector+' hover on '+accent);
    for(const surface of surfaces(background))assert(contrast(lifted,surface)>=4.5,selector+' hover contrast on '+accent+' '+background);
    await page.hover('#rest');
   }
  }
 }finally{await page.close();}
});

test('Tags and the IMDb link in Details are data: accent text with no underline, and hover shows one',async()=>{
 // As Details moves them into its dialog, beside the Studio row that stays plain.
 await open('<div class="mq-detail-extra-body"><div class="itemTags focuscontainer-x" style="margin:.7em 0;font-size:92%">Tags: <a id="tag" href="#t" class="button-link emby-button" is="emby-linkbutton">One</a></div><div class="itemExternalLinks focuscontainer-x" style="margin:.7em 0;font-size:92%"><a id="imdb" is="emby-linkbutton" class="button-link emby-button" href="#i" target="_blank">IMDb</a></div><div class="detailsGroupItem"><div class="focuscontainer-x"><span><a id="studio" class="emby-button button-link" href="#s" style="color:inherit">Hulu</a></span></div></div></div><p id="rest">rest</p>');
 try{
  for(const accent of ACCENTS)for(const background of BACKGROUNDS){
   await setLook(accent,background);
   await page.hover('#rest');
   const text=Look.tokens({accent,background})['--mq-accent-text-rgb'].split(' ').map(Number);
   for(const selector of ['#tag','#imdb']){
    const [color,line]=await computed(selector,'color','text-decoration-line');
    assert.deepEqual(rgb(color),text,selector+' on '+accent+' '+background);
    assert.equal(line,'none',selector);
    for(const surface of surfaces(background))assert(contrast(rgb(color),surface)>=4.5,selector+' contrast on '+accent+' '+background);
    await page.hover(selector);
    assert.equal((await computed(selector,'text-decoration-line'))[0],'underline',selector+' shows it is a link on hover');
    await page.hover('#rest');
   }
   assert.equal((await computed('#studio','text-decoration-line'))[0],'none','Studio stays plain');
  }
 }finally{await page.close();}
});

test('native select focus uses its local palette across pinned themes and native stylesheet orders',async()=>{
 const themes=fs.readdirSync(path.join(web,'themes')).filter(name=>fs.existsSync(path.join(web,'themes',name,'theme.css')));
 assert.equal(themes.length,7,'exercise every pinned native theme');
 for(const theme of themes)for(const last of [false,true]){
  await open('<select id="pick" class="emby-select-withcolor emby-select"><option value="kept">One</option></select><button id="rest">Rest</button>');
  try{
   const native=await page.addStyleTag({content:fs.readFileSync(path.join(web,'themes',theme,'theme.css'),'utf8')});
   if(!last)await native.evaluate(node=>document.head.insertBefore(node,document.getElementById('theme-core')));
   await setLook('#e50914','graphite');await page.focus('#pick');
   const rule=await page.evaluate(()=>{
    const style=[...document.getElementById('theme-core').sheet.cssRules].find(rule=>rule.selectorText==='.emby-select-withcolor:focus')?.style;
    return {border:style?.getPropertyValue('border-color'),palette:style?.getPropertyValue('--jf-palette-secondary-main'),priority:style?.getPropertyPriority('--jf-palette-secondary-main')};
   });
   assert.deepEqual(rule,{border:'',palette:'rgb(var(--mq-accent-text-rgb))',priority:''},theme+' uses native priority and the local palette');
   const color=(await computed('#pick','border-top-color'))[0],expected=Look.tokens({accent:'#e50914',background:'graphite'})['--mq-accent-text-rgb'].split(' ').map(Number);
   assert.deepEqual(rgb(color),expected,theme+' '+(last?'last':'first'));
   const omitted=await page.evaluate(()=>{
    const style=[...document.getElementById('theme-core').sheet.cssRules].find(rule=>rule.selectorText==='.emby-select-withcolor:focus').style;
    const value=style.removeProperty('--jf-palette-secondary-main');
    try{return getComputedStyle(document.getElementById('pick')).borderTopColor;}
    finally{style.setProperty('--jf-palette-secondary-main',value);}
   });
   assert.notEqual(omitted,color,'omitting the local palette exposes the native/raw accent');
   assert.equal((await computed('#pick','border-top-color'))[0],color,'restoration recovers the readable border');
   assert.equal(await page.locator('#pick').inputValue(),'kept','focus and the cascade witness preserve the selection');
   await page.focus('#rest');
   assert.equal(await page.locator('#pick').evaluate(node=>getComputedStyle(node).getPropertyValue('--jf-palette-secondary-main')),await page.locator('html').evaluate(node=>getComputedStyle(node).getPropertyValue('--jf-palette-secondary-main')),'the local palette applies only during focus');
  }finally{await page.close();}
 }
});

test('a page heading stock gives no class reads like Please sign in, and other headings are left alone',async()=>{
 await open('<main style="color:var(--jf-palette-text-secondary)"><div class="padded-left padded-right"><h1 id="bold" class="sectionTitle">Please sign in</h1></div>'+
  '<div class="padded-left padded-right"><h1 data-page="dead">Page not found</h1></div><form class="addServerForm"><h1 data-page="add">Connect to Server</h1></form><h2 data-page="pin">Password Reset</h2><h2 id="name" class="username">person</h2>'+
  '<h1 data-page="empty" class="MuiTypography-root MuiTypography-h1">Nothing here.</h1><div class="mq-detail-modal-head"><h2 id="modal-title">Details</h2></div>'+
  // The modern Display settings build their section headings in MUI; the legacy page builds the same ones as .sectionTitle. This is MUI's rule as the real page has it.
  '<style>.MuiTypography-h2{font-weight:300;letter-spacing:normal}</style><div class="userPreferencesPage"><h2 id="settings" class="MuiTypography-root MuiTypography-h2">Localization</h2></div><h2 id="elsewhere" class="MuiTypography-root MuiTypography-h2">Elsewhere</h2></main>');
 try{
  await setLook('#e50914','graphite');
  const [color,weight,spacing]=await computed('#bold','color','font-weight','letter-spacing');
  for(const selector of ['[data-page="dead"]','[data-page="add"]']){
   const [c,w,s]=await computed(selector,'color','font-weight','letter-spacing');
   assert.deepEqual([c,w,s],[color,weight,spacing],selector+' matches the bold pair');
  }
  const [settingsColor,settingsWeight,settingsSpacing,settingsSize]=await computed('#settings','color','font-weight','letter-spacing','font-size');
  assert.deepEqual([settingsColor,settingsWeight],[color,weight],'Display settings match the legacy page');
  assert.equal(Math.round(parseFloat(settingsSpacing)/parseFloat(settingsSize)*1000),-15,'with the same tracking at their own size');
  assert.equal((await computed('#elsewhere','font-weight'))[0],'300','and MUI headings on other pages are left alone');
  for(const selector of ['[data-page="pin"]','#name']){
   const [c,w]=await computed(selector,'color','font-weight');
   assert.deepEqual([c,w],[color,weight],selector+' matches the bold pair');
  }
  const dim=rgb((await computed('main','color'))[0]);
  assert.deepEqual(rgb((await computed('[data-page="empty"]','color'))[0]),dim,'an empty library keeps its quiet heading');
  assert.notEqual((await computed('#modal-title','font-weight'))[0],weight,'a Velvetfin heading with its own name keeps its weight');
 }finally{await page.close();}
});

test('native library button groups join in both directions while standalone buttons keep their shape',async()=>{
 // MUI emits physical corners for the current direction; logical names below
 // express the same native first/last geometry in the two direction cases.
 const mui='<style>.native-group{display:inline-flex}.MuiButton-root{border-radius:4px;border:0 solid;padding:6px 16px}.native-group .MuiButtonGroup-firstButton{border-start-end-radius:0;border-end-end-radius:0;border-inline-end:1px solid #bdbdbd}.native-group .MuiButtonGroup-lastButton{border-start-start-radius:0;border-end-start-radius:0}</style>';
 const button=(id,place,label)=>'<button id="'+id+'" class="MuiButtonBase-root MuiButton-root MuiButton-contained MuiButton-containedPrimary'+(place?' MuiButtonGroup-groupedContainedHorizontal MuiButtonGroup-groupedContainedPrimary MuiButtonGroup-'+place+'Button':'')+'">'+label+'</button>';
 for(const dir of ['ltr','rtl'])for(const look of [true,false]){
  await open(mui+'<div class="MuiButtonGroup-root native-group">'+button('play','first','Play All')+button('shuffle','last','Shuffle')+'</div>'+button('alone','','Play')+
   '<button id="raised" class="emby-button raised">Connect</button><button id="submit" class="emby-button button-submit">Save</button>',{dir,look});
  try{
   await setLook('#e50914','graphite');
   for(const [id,edge] of [['play','end'],['shuffle','start']])assert.deepEqual(await computed('#'+id,'border-start-'+edge+'-radius','border-end-'+edge+'-radius'),['0px','0px'],id+' joins its neighbour with look '+look+' in '+dir);
   const [outer]=await computed('#play','border-start-start-radius');
   assert.equal(outer,look?'999px':'4px','the outer corner uses the selected look');
   assert.equal((await computed('#shuffle','border-start-end-radius'))[0],outer,'both ends have the same radius');
   assert.deepEqual(await computed('#alone','border-start-start-radius','border-start-end-radius','border-end-start-radius','border-end-end-radius'),[outer,outer,outer,outer],'standalone button shape is preserved');
   assert.equal((await computed('#play','border-inline-end-width'))[0],'1px','native divider stays present');
   if(look){
    for(const selector of ['#raised','#submit'])assert.deepEqual(await computed(selector,'border-top-left-radius','border-bottom-right-radius'),['999px','999px']);
    const priorities=await page.evaluate(()=>{
     const standalone=document.getElementById('alone'),first=document.getElementById('play'),last=document.getElementById('shuffle');
     const properties=['border-radius','border-start-end-radius','border-end-end-radius','border-start-start-radius','border-end-start-radius'];
     const rules=[...document.styleSheets].flatMap(sheet=>[...sheet.cssRules]);
     const pill=rules.filter(rule=>rule.style?.getPropertyValue('border-radius')==='999px'&&standalone.matches(rule.selectorText));
     const joined=rules.filter(rule=>rule.selectorText?.includes('.MuiButtonGroup-groupedContainedHorizontal')&&
      (first.matches(rule.selectorText)||last.matches(rule.selectorText)));
     return [pill.flatMap(rule=>properties.filter(name=>rule.style.getPropertyValue(name)).map(name=>rule.style.getPropertyPriority(name))),
      joined.flatMap(rule=>properties.filter(name=>rule.style.getPropertyValue(name)).map(name=>rule.style.getPropertyPriority(name)))];
    });
    assert.deepEqual(priorities,[[''],['','','','']],'the pills and all four joined corners use normal declarations');
   }
  }finally{await page.close();}
 }
});

test('M-7 typography keeps native font and heading resets below normal priority in every theme order',async()=>{
 const themes=fs.readdirSync(path.join(web,'themes')).filter(name=>fs.existsSync(path.join(web,'themes',name,'theme.css')));
 assert.equal(themes.length,7,'exercise every pinned native theme');
 const headings=fs.readFileSync(path.join(web,fs.readdirSync(web).find(name=>/^84501\..+\.css$/.test(name))),'utf8');
 const markup='<style>'+headings+':root{--mq-font:"Inter",system-ui,sans-serif}.native-helper{font-family:"Noto Sans",sans-serif}</style>'+
  '<h1 id="heading" class="sectionTitle">Settings</h1><h2 id="cards" class="sectionTitle-cards">Libraries</h2>'+
  '<p id="help" class="MuiFormHelperText-root native-helper">Choose how the app looks.</p>';
 for(const theme of themes)for(const last of [false,true]){
  await open(markup);
  try{
   const native=await page.addStyleTag({content:fs.readFileSync(path.join(web,'themes',theme,'theme.css'),'utf8')});
   if(!last)await native.evaluate(node=>document.head.insertBefore(node,document.getElementById('theme-core')));
   await setLook('#e50914','graphite');
   const witness=await page.evaluate(()=>{
    const rules=[...document.getElementById('theme-core').sheet.cssRules];
    const helper=document.getElementById('help');
    const heading=document.getElementById('heading');
    const font=rules.find(rule=>rule.style?.getPropertyValue('font-family')==='var(--mq-font)'&&helper.matches(rule.selectorText)).style;
    const weight=rules.find(rule=>rule.style?.getPropertyValue('font-weight')==='650'&&heading.matches(rule.selectorText)).style;
    const controls=[];
    for(const [style,property,node] of [[font,'font-family',helper],[weight,'font-weight',heading]]){
     const read=()=>getComputedStyle(node).getPropertyValue(property);
     const active=read();
     const priority=style.getPropertyPriority(property);
     const value=style.removeProperty(property);
     let omitted;
     try{omitted=read();}finally{style.setProperty(property,value,priority);}
     controls.push({property,priority,active,omitted,restored:read()});
    }
    return {controls,cards:getComputedStyle(document.getElementById('cards')).fontWeight};
   });
   const [font,weight]=witness.controls;
   assert.deepEqual(witness.controls.map(control=>control.priority),['',''],theme+' typography uses normal priority');
   assert.match(font.active,/Inter/);
   assert.equal(font.omitted,'"Noto Sans", sans-serif','removing only the MUI font restores its late native declaration');
   assert.equal(font.restored,font.active);
   assert.deepEqual([weight.active,weight.omitted,weight.restored,witness.cards],['650','400','650','650'],theme+' '+(last?'last':'first')+' retains both real heading weights');
  }finally{await page.close();}
 }
});

test('native filled input corners use normal priority before and after native theme styles',async()=>{
 const themes=fs.readdirSync(path.join(web,'themes')).filter(name=>fs.existsSync(path.join(web,'themes',name,'theme.css')));
 assert.equal(themes.length,7,'exercise every pinned native theme');
 const mui=fs.readFileSync(path.join(web,'node_modules.@mui.material.bundle.js'),'utf8');
 const rootStyle=mui.slice(mui.indexOf('name:"MuiFilledInput",slot:"Root"'));
 assert.match(rootStyle.slice(0,1000),/borderTopLeftRadius:\(t\.vars\|\|t\)\.shape\.borderRadius,borderTopRightRadius:\(t\.vars\|\|t\)\.shape\.borderRadius/,
  'the pinned native filled root rounds only its top corners with the theme shape');
 const nativeRadius='.native-filled{border-top-left-radius:var(--jf-shape-borderRadius,4px);border-top-right-radius:var(--jf-shape-borderRadius,4px)}';
 const markup='<div id="filled" class="MuiInputBase-root MuiFilledInput-root native-filled"><textarea name="customCss">Custom CSS</textarea></div>';
 for(const theme of themes)for(const last of [false,true]){
  await open(markup);
  try{
   const native=await page.addStyleTag({content:nativeRadius+fs.readFileSync(path.join(web,'themes',theme,'theme.css'),'utf8')});
   if(!last)await native.evaluate(node=>document.head.insertBefore(node,document.getElementById('theme-core')));
   await setLook('#e50914','graphite');
   for(const radius of [0,14,28]){
    const witness=await page.evaluate(radius=>{
     document.documentElement.style.setProperty('--mq-radius',radius+'px');
     const node=document.getElementById('filled');
     const read=()=>{
      const style=getComputedStyle(node);
      return [style.borderTopLeftRadius,style.borderTopRightRadius,style.borderBottomRightRadius,style.borderBottomLeftRadius].map(Number.parseFloat);
     };
     const rule=[...document.getElementById('theme-core').sheet.cssRules]
      .find(rule=>rule.selectorText&&node.matches(rule.selectorText)&&rule.style.getPropertyValue('border-radius'));
     const style=rule.style,value=style.getPropertyValue('border-radius'),priority=style.getPropertyPriority('border-radius');
     const active=read();
     style.removeProperty('border-radius');
     let omitted;
     try{omitted=read();}finally{style.setProperty('border-radius',value,priority);}
     return {priority,active,omitted,restored:read()};
    },radius);
    const label=theme+' '+(last?'native last':'native first')+' radius '+radius;
    assert.equal(witness.priority,'','filled input uses normal priority: '+label);
    for(const corners of [witness.active,witness.restored]){
     assert(corners.every(value=>Math.abs(value-radius*0.6)<0.01),'all four corners use the configured radius: '+label);
    }
    assert(witness.omitted.every((value,index)=>Math.abs(value-(index<2?radius*0.7:0))<0.01),
     'removing the actual declaration restores native top corners and square bottom corners: '+label);
   }
   const nativeCorners=await page.evaluate(()=>{
    document.getElementById('theme-core').sheet.disabled=true;
    document.documentElement.classList.remove('mq-look-on');
    const style=getComputedStyle(document.getElementById('filled'));
    return [style.borderTopLeftRadius,style.borderTopRightRadius,style.borderBottomRightRadius,style.borderBottomLeftRadius];
   });
   assert.deepEqual(nativeCorners,['4px','4px','0px','0px'],'personal opt-out retains native corners');
  }finally{await page.close();}
 }
});

test('modern form help follows the look font while native opt-out keeps its font',async()=>{
 // MUI writes this font on the helper itself after the native page mounts.
 const markup='<style>:root{--mq-font:"Inter",system-ui,sans-serif}.native-helper{font-family:"Noto Sans",sans-serif}</style><main class="userPreferencesPage"><p id="help" class="MuiFormHelperText-root native-helper">Choose how the app looks.</p></main>';
 for(const look of [true,false]){
  await open(markup,{look});
  try{
   await setLook('#e50914','graphite');
   const [font]=await computed('#help','font-family');
   if(look){
    const [bodyFont]=await computed('body','font-family');
    assert.match(bodyFont,/Inter/,'the enabled look has its actual font');
    assert.equal(font,bodyFont,'help text must follow the enabled look');
   }else assert.equal(font,'"Noto Sans", sans-serif','native help font is preserved');
  }finally{await page.close();}
 }
});

test('links that are not text in a sentence keep their look',async()=>{
 await open('<h1 class="parentName"><a class="button-link emby-button" href="#a" style="color:inherit">Series name</a></h1>'+
  '<h3 class="parentName musicParentName focuscontainer-x"><a class="button-link emby-button" href="#e" style="color:inherit">Artist</a></h3>'+
  '<div class="detailsGroupItem"><div class="focuscontainer-x"><a class="emby-button button-link" href="#b">Studio</a></div></div>'+
  '<div class="searchSuggestionsList"><div><a class="emby-button button-link" href="#c">Suggestion</a></div></div>'+
  '<div id="row" style="color:rgb(1,2,3)"><a class="MuiLink-root MuiLink-underlineNone clearLink button-flat sectionTitleTextButton" href="#d"><h2 class="sectionTitle">Genre</h2></a></div>');
 try{
  await setLook('#e50914','graphite');
  for(const selector of ['h1 a','h3 a','.detailsGroupItem a','.searchSuggestionsList a','a.clearLink'])assert.equal((await computed(selector,'text-decoration-line'))[0],'none',selector);
  assert.equal((await computed('a.clearLink','color'))[0],'rgb(1, 2, 3)','a row title link takes its colour from the row, for the chevron');
 }finally{await page.close();}
});

test('accent used as text or a thin line reaches 4.5:1 on every accent and background; filled controls keep the accent',async()=>{
 await open('<button id="day" class="emby-tab-button emby-button guide-date-tab-button emby-tab-button-active"><div class="emby-button-foreground">Fri 6</div></button>'+
  '<button id="filled" class="emby-tab-button emby-button guide-date-tab-button show-focus"><div class="emby-button-foreground">Sat 7</div></button>'+
  '<button id="tab" class="emby-tab-button emby-button"><div class="emby-button-foreground">Tab</div></button><a id="flat" class="button-flat emby-button" href="#x">More</a>'+
  '<button id="plainday" class="emby-tab-button emby-button guide-date-tab-button"><div class="emby-button-foreground">Sun 8</div></button><button id="keytab" class="emby-tab-button emby-button show-focus"><div class="emby-button-foreground">Key</div></button>'+
  '<label id="input" class="inputLabel inputLabelFocused">Name</label><label id="select" class="selectLabel selectLabelFocused">Theme</label><label id="area" class="textareaLabel textareaLabelFocused">Notes</label>'+
  '<input id="field" class="emby-input"><textarea id="box" class="emby-textarea"></textarea><select id="pick" class="emby-select-withcolor emby-select"><option>One</option></select>'+
  // The rules MUI writes at runtime, as they read in the real page.
  '<style>.MuiFormLabel-root.Mui-focused,.MuiButton-textPrimary,.MuiButton-outlinedPrimary,.MuiTab-root.Mui-selected{color:var(--jf-palette-primary-main)}.MuiFilledInput-root::after{border-bottom:2px solid var(--jf-palette-primary-main)}.MuiButton-containedPrimary{background-color:var(--jf-palette-primary-main);color:var(--jf-palette-primary-contrastText)}</style>'+
  '<label id="muilabel" class="MuiFormLabel-root Mui-focused">Language</label><div id="muifield" class="MuiFilledInput-root"></div><button id="muitext" class="MuiButton-textPrimary">Text</button><button id="muioutlined" class="MuiButton-outlinedPrimary">Outlined</button><button id="muitab" class="MuiTab-root Mui-selected">Tab</button><button id="muifilled" class="MuiButton-containedPrimary">Filled</button>'+
  // Stock's own rules that read the palette for text and thin lines.
  '<button id="icon" class="paper-icon-button-light"><span class="material-icons">a</span></button><button id="iconfocus" class="paper-icon-button-light show-focus"><span class="material-icons">b</span></button><button id="active" class="buttonActive">Active</button><div id="selected" class="itemSelectionPanel"><label class="checkboxContainer emby-checkbox-label"><input id="multi" type="checkbox" class="emby-checkbox" checked><span></span><span class="checkboxOutline multiSelectCheckboxOutline"></span></label></div>'+
  '<label class="emby-checkbox-label"><input id="unchecked" type="checkbox" class="emby-checkbox"><span class="checkboxLabel">One</span><span class="checkboxOutline"></span></label><label class="emby-checkbox-label"><input id="checked" type="checkbox" class="emby-checkbox" checked><span class="checkboxLabel">Two</span><span class="checkboxOutline"></span></label>'+
  '<label class="mdl-radio show-focus"><input id="radio" type="radio" class="mdl-radio__button"><span class="mdl-radio__circles"><svg><circle id="ring" class="mdl-radio__outer-circle" r="4"></circle><circle id="dot" class="mdl-radio__inner-circle" r="2"></circle></svg><div id="halo" class="mdl-radio__focus-circle"></div></span></label><p id="rest">rest</p>');
 const rest=()=>page.hover('#rest'),read=async(selector,name='color')=>rgb((await computed(selector,name))[0]);
 try{
  for(const accent of ACCENTS)for(const background of BACKGROUNDS){
   await setLook(accent,background);await page.evaluate(()=>document.activeElement.blur());await rest();
   const expected=Look.tokens({accent,background}),text=expected['--mq-accent-text-rgb'].split(' ').map(Number),seen={};
   for(const selector of ['#day .emby-button-foreground','#input','#select','#area','#muilabel','#muitext','#muioutlined','#muitab'])seen[selector]=await read(selector);
   for(const selector of ['#tab','#flat']){await page.hover(selector);seen[selector+':hover']=await read(selector);await rest();}
   for(const selector of ['#field','#box','#pick']){await page.focus(selector);seen[selector+':focus']=await read(selector,'border-top-color');}
   for(const selector of ['#plainday','#keytab']){await page.focus(selector);seen[selector+':focus']=await read(selector+' .emby-button-foreground');}
   await page.hover('#icon');seen['#icon:hover']=await read('#icon');await rest();
   await page.focus('#iconfocus');seen['#iconfocus:focus']=await read('#iconfocus');
   await page.focus('#unchecked');seen['unchecked checkbox focus']=rgb(await page.locator('#unchecked ~ .checkboxOutline').evaluate(node=>getComputedStyle(node).borderTopColor));
   await page.focus('#radio');for(const circle of ['#ring','#dot'])seen[circle+' focus']=await read(circle);
   seen['radio focus halo']=await read('#halo','background-color');
   seen['#active']=await read('#active');seen['#selected']=await read('#selected','border-top-color');
   assert.deepEqual(rgb(await page.locator('#checked ~ .checkboxOutline').evaluate(node=>getComputedStyle(node).backgroundColor)),expected['--mq-accent-rgb'].split(' ').map(Number),'a checked box stays filled with the accent');
   assert.deepEqual(rgb(await page.locator('#multi ~ .checkboxOutline').evaluate(node=>getComputedStyle(node).backgroundColor)),expected['--mq-accent-rgb'].split(' ').map(Number),'and so does a checked box in selection mode, inside the lifted panel');
   await page.evaluate(()=>document.activeElement.blur());
   seen.muiline=rgb(await page.locator('#muifield').evaluate(node=>getComputedStyle(node,'::after').borderBottomColor));
   for(const [name,value] of Object.entries(seen)){
    assert.deepEqual(value,text,name+' on '+accent+' '+background);
    for(const surface of surfaces(background))assert(contrast(value,surface)>=4.5,name+' contrast on '+accent+' '+background);
   }
   assert.deepEqual(await read('#muifilled','background-color'),expected['--mq-accent-rgb'].split(' ').map(Number),'a filled MUI button keeps the accent');
   await page.focus('#filled');
   assert.deepEqual(await read('#filled','background-color'),expected['--mq-accent-rgb'].split(' ').map(Number),'a focused guide day stays filled');
   assert.deepEqual(await read('#filled .emby-button-foreground'),expected['--mq-on-accent-rgb'].split(' ').map(Number),'and keeps its text on the accent');
  }
 }finally{await page.close();}
});

// The three tiles stock draws for an item with no image: a React library card, a legacy card link (Collections on Details,
// #/boxsets) and the Select Server card. Each takes a fixed blue from theme.css, picked by the item's name.
const {card,legacyCard}=require('../../tools/fixtures/jellyfin/library-card.cjs');
const ICON='<span class="cardImageIcon material-icons video_library" aria-hidden="true"></span>';
const tile=(n,mobile=false)=>card('react'+n,'BoxSet',{mobile}).replace('<div class="cardContent"><div class="cardImageContainer coveredImage"></div></div>','<div class="cardContent defaultCardBackground defaultCardBackground'+n+'"><div class="cardImageContainer coveredImage">'+ICON+'<div class="cardText cardDefaultText">Name</div></div></div>');
const link=n=>legacyCard('legacy'+n,'BoxSet','').replace(/class="cardImageContainer coveredImage cardContent itemAction lazy" data-src=""([^>]*)><\/a>/,'class="cardImageContainer coveredImage defaultCardBackground defaultCardBackground'+n+' itemAction"$1>'+ICON+'</a>');
const server=n=>'<div class="card"><div class="cardBox"><div class="cardScalable"><div class="cardContent"><div class="cardImageContainer coveredImage defaultCardBackground defaultCardBackground'+n+'">'+ICON+'</div></div></div></div></div>';
test('legacy Studio fallback labels stay readable without changing artwork, layout or other themes',async()=>{
 const tiles=[1,2,3,4,5].flatMap(n=>[false,true].map(art=>legacyCard('studio'+n+art,'Studio','').replace('itemAction lazy" data-src=""','itemAction defaultCardBackground defaultCardBackground'+n+'"'+(art?' style="background-image:linear-gradient(black,black)"':'')).replace('aria-label="Example"></a>','aria-label="Example"><div class="cardDefaultText cardText">Example Studio</div></a>'))).join('');
 for(const order of ['native-first','native-last']){
  page=await browser.newPage();
  try{
   await page.setContent('<!doctype html><html><head><style>'+stock+'</style>'+(order==='native-first'?'<style id="native"></style><style id="correction">'+asset('home.css')+'</style>':'<style id="correction">'+asset('home.css')+'</style><style id="native"></style>')+'<style>*{transition:none!important}</style></head><body><main style="color:rgba(255,255,255,.7)">'+tiles+'</main></body></html>');
   for(const theme of ['dark','light','appletv','blueradiance','purplehaze','wmc']){
    await page.evaluate(({theme,css})=>{document.documentElement.dataset.theme=theme;document.getElementById('native').textContent=css;document.getElementById('correction').sheet.disabled=true;},{theme,css:fs.readFileSync(path.join(web,'themes',theme,'theme.css'),'utf8')});
    const read=()=>page.locator('a.cardContent').evaluateAll(nodes=>nodes.map(node=>({fill:getComputedStyle(node).backgroundColor,image:getComputedStyle(node).backgroundImage,ink:getComputedStyle(node.querySelector('.cardDefaultText')).color,width:node.getBoundingClientRect().width,height:node.getBoundingClientRect().height,href:node.getAttribute('href')})));
    const before=await read();await page.evaluate(()=>document.getElementById('correction').sheet.disabled=false);const after=await read();
    after.forEach((tile,i)=>{
     const changed=theme==='dark'&&[2,3].includes(Math.floor(i/2)+1)&&i%2===0;
     assert.deepEqual({...tile,ink:before[i].ink},before[i],'legacy artwork, geometry and link stay native');
     assert.equal(tile.ink,changed?'rgb(0, 0, 0)':before[i].ink,'legacy fallback: '+theme+' '+i+' '+order);
     if(changed)assert(contrast(rgb(tile.ink),rgb(tile.fill))>=4.5);
    });
    await page.evaluate(()=>document.documentElement.classList.add('mq-look-on'));assert.deepEqual(await read(),before,'enabled look owns legacy labels');await page.evaluate(()=>document.documentElement.classList.remove('mq-look-on'));
   }
  }finally{await page.close();}
 }
});
test('native fallback labels stay readable with dark opt-out while artwork and other themes stay native',async()=>{
 const tiles=[1,2,3,4,5].flatMap(n=>[false,true].flatMap(mobile=>[false,true].map(art=>tile(n,mobile).replace('class="cardImageContainer coveredImage"','class="cardImageContainer coveredImage"'+(art?' style="background-image:linear-gradient(black,black)"':''))))).join('');
 for(const order of ['native-first','native-last']){
  page=await browser.newPage();
  try{
   await page.setContent('<!doctype html><html><head><style>'+stock+'</style>'+(order==='native-first'?'<style id="native"></style><style id="correction">'+asset('home.css')+'</style>':'<style id="correction">'+asset('home.css')+'</style><style id="native"></style>')+'<style>*{transition:none!important}</style></head><body><main style="color:rgba(255,255,255,.7)">'+tiles+'</main></body></html>');
   // Native centered play controls have their own dark disk even on a light tile.
   await page.evaluate(()=>document.querySelectorAll('.cardContent + a .cardOverlayButton').forEach(button=>{const centered=button.cloneNode(true);centered.classList.add('cardOverlayButton-centered');button.parentNode.prepend(centered);}));
   for(const theme of ['dark','light','appletv','blueradiance','purplehaze','wmc']){
    await page.evaluate(({theme,css})=>{document.documentElement.dataset.theme=theme;document.getElementById('native').textContent=css;document.getElementById('correction').sheet.disabled=true;},{theme,css:fs.readFileSync(path.join(web,'themes',theme,'theme.css'),'utf8')});
    const read=()=>page.locator('.cardContent').evaluateAll(nodes=>nodes.map(node=>({fill:getComputedStyle(node).backgroundColor,image:getComputedStyle(node.querySelector('.cardImageContainer')).backgroundImage,ink:getComputedStyle(node.querySelector('.cardDefaultText')).color,icon:getComputedStyle(node.querySelector('.cardImageIcon')).color,actions:[...node.closest('.card').querySelectorAll('button')].map(button=>getComputedStyle(button).color)})));
    const before=await read();await page.evaluate(()=>{document.getElementById('correction').sheet.disabled=false;});const after=await read();
    after.forEach((tile,i)=>{
     const colour=Math.floor(i/4)+1,artwork=i%2===1,mobile=Math.floor(i/2)%2===1;
     const changed=theme==='dark'&&[2,3].includes(colour)&&!artwork;
     assert.deepEqual({...tile,ink:before[i].ink,actions:before[i].actions},before[i],'artwork/fill/icon stay native: '+theme+' '+i+' '+order);
     assert.equal(tile.ink,changed?'rgb(0, 0, 0)':before[i].ink,'fallback label: '+theme+' '+i+' '+order);
     assert.deepEqual(tile.actions,changed&&mobile?[before[i].actions[0],'rgb(0, 0, 0)']:before[i].actions,'only unshaded mobile actions change: '+theme+' '+i);
     if(changed)assert(contrast(rgb(tile.ink),rgb(tile.fill))>=4.5);
    });
    await page.evaluate(()=>document.documentElement.classList.add('mq-look-on'));assert.deepEqual(await read(),before,'enabled look owns the label');await page.evaluate(()=>document.documentElement.classList.remove('mq-look-on'));
   }
  }finally{await page.close();}
 }
});
test('a tile with no image is the raised surface on every look, and its icon and name read on it',async()=>{
 const numbers=[1,2,3,4,5];
 await open('<main style="color:var(--jf-palette-text-secondary)">'+numbers.flatMap(n=>[tile(n),link(n),server(n)]).join('')+'</main>');
 try{
  for(const background of BACKGROUNDS){
   await setLook('#e50914',background);
   const raised=Look.tokens({accent:'#e50914',background})['--mq-raised-rgb'].split(' ').map(Number);
   const seen=await page.evaluate(()=>[...document.querySelectorAll('.defaultCardBackground')].map(node=>{const icon=node.querySelector('.cardImageIcon'),name=node.querySelector('.cardDefaultText');return {fill:getComputedStyle(node).backgroundColor,icon:getComputedStyle(icon).color,name:name&&getComputedStyle(name).color};}));
   assert.equal(seen.length,15,'all three tiles, all five stock colours');
   for(const one of seen){
    assert.deepEqual(rgb(one.fill),raised,'no stock blue on '+background);
    assert(contrast(rgb(one.icon),raised)>=3,'the icon reads on '+background+': '+one.icon);
    if(one.name)assert.deepEqual(rgb(one.name),[245,245,247],'the name is the text colour on '+background);
   }
  }
 }finally{await page.close();}
});

// The header real pages show in the legacy app, with the Customize button where Customize.ensureButton puts it.
const legacyHeader=()=>fs.readFileSync(path.join(root,'tools/fixtures/jellyfin/header-legacy.html'),'utf8').replace('noHomeButtonHeader','').replace('headerBackButton paper-icon-button-light hide','headerBackButton paper-icon-button-light').replace('headerButton mainDrawerButton','hide headerButton mainDrawerButton').replace('pageTitle pageTitleWithLogo pageTitleWithDefaultLogo">','pageTitle">Page not found');
const customize='<button type="button" class="mqx-hbtn" aria-label="Customize"><svg></svg><span class="mqx-hbtn-label">Customize</span></button>';
async function legacy(options){
 await open(legacyHeader(),options);
 await setLook('#e50914','graphite');
 await page.evaluate(html=>{const person=document.querySelector('.headerRight .headerUserButton');while(person.nextElementSibling)person.nextElementSibling.remove();person.insertAdjacentHTML('beforebegin',html);},customize);
 return page.evaluate(()=>{const box=node=>node.getBoundingClientRect(),right=[...document.querySelector('.headerRight').children].filter(n=>box(n).width),custom=document.querySelector('.mqx-hbtn');return {title:box(document.querySelector('.pageTitle')).width,left:box(right[0]).left,gap:box(right[1]).left-box(right[0]).right,customGap:box(custom).left-box(custom.previousElementSibling).right,customMargin:getComputedStyle(custom).marginInlineStart,lastEdge:innerWidth-box(right.at(-1)).right,tap:[box(custom).width,box(custom).height],name:custom.getAttribute('aria-label'),label:getComputedStyle(custom.querySelector('.mqx-hbtn-label')).display};});
}
test('the Customize button leaves the page title its room in the legacy phone header',async()=>{
 const phone=await legacy({width:412,height:915,layout:'layout-mobile'});await page.close();
 assert(phone.title>=96,'stock has about 113 px, and the title needs about 80 for two lines; got '+phone.title);
 assert.equal(phone.gap,0,'the gaps pay for the button');
 assert.equal(phone.customGap,0,'its own margin too');
 assert(phone.lastEdge>=3,'the person button keeps its distance from the screen edge: '+phone.lastEdge);
 assert(phone.tap.every(side=>side>=44),'tap target '+phone.tap);
 assert.equal(phone.name,'Customize');assert.equal(phone.label,'none');
 const rtl=await legacy({width:412,height:915,layout:'layout-mobile',dir:'rtl'});await page.close();
 assert.equal(rtl.title,phone.title,'right to left too');
});
test('with the look off the legacy phone header keeps stock gaps, as the approved build did',async()=>{
 const off=await legacy({width:412,height:915,layout:'layout-mobile',look:false});await page.close();
 assert(off.gap>=8,'the tighter header belongs to the look: gap '+off.gap);
 assert.equal(off.customMargin,'2px','and so does Customize giving up its own margin');
});
test('the legacy desktop and tablet headers keep stock gaps',async()=>{
 for(const options of [{width:1280,height:800},{width:768,height:1024,layout:'layout-mobile'},{width:412,height:915}]){
  const header=await legacy(options);await page.close();
  assert(header.gap>=8,JSON.stringify(options)+' gap '+header.gap);
 }
});

// One Genres row as stock builds it: a title link, then cards in a row that scrolls by transform and is not clipped.
const LONG='W'.repeat(300);
const cards=Array.from({length:24},(_,i)=>'<div class="card" style="flex:0 0 200px">Card '+i+'</div>').join('');
const row=(title,linked)=>'<div class="verticalSection emby-scroller-container"><div class="sectionTitleContainer sectionTitleContainer-cards'+(linked?' padded-left':'')+'">'+
 (linked?'<a class="MuiLink-root MuiLink-underlineNone clearLink button-flat sectionTitleTextButton" style="display:inline-flex" href="#g"><h2 class="sectionTitle sectionTitle-cards">'+title+'</h2><svg width="24" height="24"></svg></a>':'<h2 class="sectionTitle sectionTitle-cards padded-left" style="display:inline-block">'+title+'</h2>')+
 '</div><div class="emby-scroller"><div class="itemsContainer scrollSlider" style="display:flex">'+cards+'</div></div></div>';
const dataRow=value=>'<div class="detailsGroupItem" style="display:flex"><div style="flex:0 0 100px">Genres</div><div class="focuscontainer-x">'+value+'</div></div>';
const width=()=>page.evaluate(()=>document.documentElement.scrollWidth-innerWidth);
test('native legacy rows and long headings stay within the viewport with the look off',async()=>{
 const nativeCards=Array.from({length:24},(_,i)=>legacyCard('overflow'+i,'Movie','').replace('class="card portraitCard card-hoverable"','class="card portraitCard card-hoverable" style="flex:0 0 200px"')).join('');
 for(const id of ['moviesPage','searchPage','itemDetailPage'])for(const view of [1920,768,412]){
  const section=title=>row(title,true).replace(cards,nativeCards);
  await open('<main id="'+id+'" class="page'+(id==='moviesPage'?' pageWithAbsoluteTabs':'')+'"><h1>Native page</h1>'+section(LONG)+section('Action')+'</main>',{width:view,look:false});
  try{
   assert.equal(await width(),0,id+' '+view+' native document width');
   const heading=await page.locator('.sectionTitle').first().boundingBox();assert(heading.x+heading.width<=view,'long heading remains readable inside the page');
   const short=await page.locator('.sectionTitle').nth(1).evaluate(node=>({width:node.getBoundingClientRect().width,height:node.getBoundingClientRect().height,line:parseFloat(getComputedStyle(node).lineHeight)}));assert(short.width<300&&short.height<=short.line*1.2,'ordinary heading retains its one-line layout');
   assert.equal(await page.locator('.page').evaluate(node=>getComputedStyle(node).overflowY),'visible','clipping sideways must not create a vertical scroll box');
   const card=page.locator('.card').first(),before=await card.boundingBox();await page.locator('.scrollSlider').first().evaluate(node=>node.style.transform='translateX(-200px)');const after=await card.boundingBox();assert.equal(after.width,before.width);assert.equal(Math.round(after.x-before.x),-200,'native transformed rows must remain movable');
   if(id==='itemDetailPage')assert((await page.locator('.emby-scroller-container').evaluateAll(nodes=>nodes.map(node=>getComputedStyle(node).overflowX))).every(value=>value==='visible'),'Details hover must remain free at the inner column edge');
  }finally{await page.close();}
 }
});

test('a long title does not widen a library page, Search or a playlist, and a normal one is untouched',async()=>{
 for(const [view,linked] of [[1920,true],[768,true],[412,true],[412,false]]){
  await open('<div id="moviesPage" class="page pageWithAbsoluteTabs">'+row(LONG,linked)+row('Action',linked)+'</div>',{width:view});
  try{
   await setLook('#e50914','graphite');
   assert.equal(await width(),0,view+' library page, linked '+linked);
   assert.deepEqual(await page.locator('.emby-scroller-container').first().evaluate(node=>{const style=getComputedStyle(node);return [style.overflowX,style.overflowY];}),['clip','visible'],'clipped sideways only: hidden would make a scroller and cut a card lifted on hover');
   const short=page.locator('.sectionTitle').nth(1),line=await short.evaluate(node=>[node.getBoundingClientRect().height,parseFloat(getComputedStyle(node).lineHeight)]);
   assert(line[0]<=line[1]*1.2,'a normal title stays on one line');
   assert((await short.boundingBox()).width<300,'and only as wide as its text');
   const long=await page.locator('.sectionTitle').first().boundingBox();
   assert(long.x+long.width<=view,'the long title wraps inside the page');
  }finally{await page.close();}
 }
 await open('<div id="searchPage" class="page">'+row('Movies',false)+'</div>',{width:1920});
 try{await setLook('#e50914','graphite');assert.equal(await width(),0,'Search rows stay inside the page');}finally{await page.close();}
 await open('<div class="page">'+dataRow('<a class="emby-button button-link" href="#a">é</a>, <a class="emby-button button-link" href="#l">'+LONG+'</a>')+dataRow('<a class="emby-button button-link" href="#n">Action</a>, <a class="emby-button button-link" href="#d">Drama</a>')+'</div>',{width:1920});
 try{
  await setLook('#e50914','graphite');
  assert.equal(await width(),0,'a long genre on a playlist wraps');
  assert((await page.locator('.detailsGroupItem').nth(1).boundingBox()).height<40,'normal values stay on one line');
 }finally{await page.close();}
 await open('<div id="itemDetailPage" class="page"><div class="detailRibbon padded-left padded-right"><div class="infoWrapper"><div class="nameContainer"><h3 class="parentName"><bdi>'+LONG+'</bdi></h3><h1 class="itemName infoText parentNameLast"><bdi>'+LONG+'</bdi></h1></div></div></div></div>',{width:412,height:915,layout:'layout-mobile'});
 try{await setLook('#e50914','graphite');assert.equal(await width(),0,'a long name on Details wraps on a phone');}finally{await page.close();}
 await open('<div id="itemDetailPage" class="page">'+row('Collections',true)+'</div>',{width:1920});
 try{
  await setLook('#e50914','graphite');
  assert.equal((await computed('.emby-scroller-container','overflow-x'))[0],'visible','Details rows are not clipped: their hover would be cut at the column edge');
 }finally{await page.close();}
});

test('the resume bar on a library card follows the accent',async()=>{
 // Stock writes the bar's blue into an emotion class beside the card, in its own style tag. This is that rule, as the real page has it.
 const rail='<div id="legacy-footer" class="innerCardFooter innerCardFooterClear" style="font-size:20px"><div id="legacy-rail" class="itemProgressBar" style="width:160px" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="37.5"><div id="legacy-fill" class="itemProgressBarForeground" style="width:37.5%"></div></div></div>';
 const legacy=legacyCard('legacy-resume','Movie','artwork.svg')
  .replace('class="card portraitCard card-hoverable"','class="card portraitCard card-hoverable" style="width:240px"')
  .replace('aria-label="Example"></a>','style="background-image:linear-gradient(black, white)" aria-label="Example">'+rail+'</a>');
 await open('<style>.css-7njw2e .MuiLinearProgress-bar{border-radius:5px;background-color:#00a4dc}</style><span class="MuiLinearProgress-root itemLinearProgress css-7njw2e" style="display:block;height:4px;width:100px"><span id="bar" class="MuiLinearProgress-bar MuiLinearProgress-bar1 MuiLinearProgress-barColorPrimary MuiLinearProgress-bar1Determinate" style="display:block;height:4px"></span></span>'+legacy+'<div class="listItemImage"><div id="legacy-list-rail" class="itemProgressBar"></div></div>');
 try{
  const nativeRail = fs.readdirSync(web).find(name=>/^hometab\..+\.css$/.test(name));
  await page.addStyleTag({content:fs.readFileSync(path.join(__dirname,'../../tools/fixtures/jellyfin/card.css'),'utf8')});
  await page.addStyleTag({content:fs.readFileSync(path.join(web,nativeRail),'utf8')});
  await page.addStyleTag({content:fs.readFileSync(path.join(web,'themes/purplehaze/theme.css'),'utf8')});
  const artwork=()=>page.locator('[data-id="legacy-resume"] a.cardImageContainer').evaluate(node=>({
   href:node.getAttribute('href'),src:node.dataset.src,image:getComputedStyle(node).backgroundImage
  }));
  const progress=()=>page.locator('#legacy-fill').evaluate(node=>{
   const track=node.parentElement;
   return {width:node.style.width,percent:100*node.getBoundingClientRect().width/track.getBoundingClientRect().width,
    range:['aria-valuemin','aria-valuenow','aria-valuemax'].map(name=>track.getAttribute(name))};
  });
  const assertProgress=async()=>{
   const {width,percent,range}=await progress();
   assert.deepEqual({width,range},{width:'37.5%',range:['0','37.5','100']});
   assert(Math.abs(percent-37.5)<0.05,'expected the visible fill to cover 37.5% of its track, got '+percent);
  };
  const originalArtwork=await artwork();
  assert.match(originalArtwork.image,/^linear-gradient/);
  for(const accent of ['#e50914','#2ec4b6']){
   await setLook(accent,'graphite');
   const fillRgb=Look.tokens({accent,background:'graphite'})['--mq-accent-rgb'].split(' ').map(Number);
   assert.deepEqual(rgb((await computed('#bar','background-color'))[0]),fillRgb);
   assert.deepEqual(rgb((await computed('#legacy-fill','background-color'))[0]),fillRgb,'late native Purple Haze keeps the selected Velvetfin resume fill');
   assert.deepEqual(await computed('#legacy-footer','box-sizing','padding-top','padding-right','padding-bottom','padding-left'),['border-box','0px','12px','12px','12px']);
   const [fill,radius,height,overflowX,overflowY]=await computed('#legacy-rail','background-color','border-top-left-radius','height','overflow-x','overflow-y');
   assert.deepEqual([fill,radius,overflowX,overflowY],['rgba(255, 255, 255, 0.25)','99px','hidden','hidden']);
   assert.equal((await computed('#legacy-list-rail','background-color'))[0],fill,'native list and card progress tracks share the same fill');
   assert(Math.abs(parseFloat(height)-5.6)<0.02,'legacy resume rail height: '+height);
   assert.deepEqual(await artwork(),originalArtwork,'the legacy card keeps its original artwork and link');
   await assertProgress();
  }
  const priorities=await page.locator('#legacy-fill').evaluate(node=>[...document.getElementById('theme-core').sheet.cssRules]
   .filter(rule=>rule.selectorText&&node.matches(rule.selectorText)&&rule.style.getPropertyValue('background-color'))
   .map(rule=>rule.style.getPropertyPriority('background-color')));
  assert.deepEqual(priorities,[''],'one normal declaration owns the legacy resume fill');
  await page.evaluate(()=>{
   document.getElementById('theme-core').sheet.disabled=true;
   document.getElementById('tokens').textContent='';
   document.documentElement.classList.remove('mq-look-on');
  });
  assert.equal((await computed('#legacy-fill','background-color'))[0],'rgb(12, 232, 214)','look-off restores stock Purple Haze');
  assert.deepEqual(await artwork(),originalArtwork);
  await assertProgress();
 }finally{await page.close();}
});

// Sliders are stock's fixed blue in a sheet that loads later. The queue page has them, and so do the subtitle settings and the
// music bar. The thumb has no computed style a test can read, so it is read from the picture, and Firefox draws its own.
const sliders=side=>'<div id="'+side+'" class="mdl-slider-container" style="width:300px"><input type="range" class="mdl-slider mdl-js-slider" value="50"><div class="mdl-slider-background-flex"><div class="mdl-slider-background-lower" style="width:50%"></div></div></div>';
for(const engine of ['chromium','firefox'])test('sliders follow the accent, not the stock blue, on any page, in '+engine,async t=>{
 const queue=fs.readFileSync(path.join(web,fs.readdirSync(web).find(name=>/^playback-queue\..+\.css$/.test(name))),'utf8');
 const owner=engine==='chromium'?browser:await playwright[engine].launch({headless:true});
 // A disposable Firefox browser owns its page and context. Shutting its
 // implicit context separately can race the browser's SessionStore teardown.
 if(owner!==browser)t.after(()=>owner.close());
 const sliderPage=await open('<div id="nowPlayingPage" class="page">'+sliders('queue')+'</div><div id="languagePreferencesPage" class="page">'+sliders('settings')+'</div>'+
  '<div id="live" class="mdl-slider-background-flex"><div class="mdl-slider-background-lower mdl-slider-background-lower-clear" style="width:50%"></div></div>',{engine:owner});
 if(owner===browser)t.after(()=>sliderPage.close());
 await page.addStyleTag({content:queue});
 for(const accent of ['#e50914','#2ec4b6']){
  await setLook(accent,'graphite');
  const expected=Look.tokens({accent,background:'graphite'})['--mq-accent-rgb'].split(' ').map(Number);
  for(const side of ['#queue','#settings']){
   assert.deepEqual(rgb((await computed(side+' input.mdl-slider','color'))[0]),expected);
   assert.deepEqual(rgb((await computed(side+' .mdl-slider-background-lower','background-color'))[0]),expected);
   const shot=(await page.locator(side+' input.mdl-slider').screenshot()).toString('base64');
   const seen=await page.evaluate(async([shot,expected])=>{const image=new Image();image.src='data:image/png;base64,'+shot;await image.decode();const canvas=document.createElement('canvas');canvas.width=image.width;canvas.height=image.height;const context=canvas.getContext('2d');context.drawImage(image,0,0);const data=context.getImageData(0,0,image.width,image.height).data;let accent=0,blue=0;for(let i=0;i<data.length;i+=4){const near=c=>Math.abs(data[i]-c[0])+Math.abs(data[i+1]-c[1])+Math.abs(data[i+2]-c[2])<12;if(near(expected))accent++;if(near([0,164,220]))blue++;}return {accent,blue};},[shot,expected]);
   assert(seen.accent>20,side+' thumb is drawn in the accent: '+JSON.stringify(seen));
   assert.equal(seen.blue,0,side+' and no stock blue is left');
  }
  assert.deepEqual((await computed('#live .mdl-slider-background-lower','background-color'))[0],'rgba(0, 0, 0, 0)','a live position has no filled part, and stays clear');
 }
});

test('the loading spinner and list icons leave stock blue',async()=>{
 const layer=n=>'<div class="mdl-spinner__layer mdl-spinner__layer-'+n+'"><div class="mdl-spinner__circle-clipper mdl-spinner__left"><div class="mdl-spinner__circle mdl-spinner__circleLeft"></div></div><div class="mdl-spinner__circle-clipper mdl-spinner__right"><div class="mdl-spinner__circle mdl-spinner__circleRight"></div></div></div>';
 await open('<div id="spinner" class="docspinner mdl-spinner mdlSpinnerActive">'+[1,2,3,4].map(layer).join('')+'</div>'+
  '<div class="listItem"><span id="folder" class="material-icons listItemIcon folder_open" aria-hidden="true"></span><span id="plain" class="material-icons listItemIcon listItemIcon-transparent person" aria-hidden="true"></span>'+
  '</div>');
 try{
  for(const accent of ACCENTS)for(const background of BACKGROUNDS){
   await setLook(accent,background);
   const expected=Look.tokens({accent,background}),text=expected['--mq-accent-text-rgb'].split(' ').map(Number);
   const spun=await page.evaluate(()=>[...document.querySelectorAll('.mdl-spinner__circle')].map(node=>{const style=getComputedStyle(node);return [style.borderTopColor,node.classList.contains('mdl-spinner__circleLeft')?style.borderLeftColor:style.borderRightColor];}).flat());
   assert.equal(spun.length,16);
   for(const color of spun)assert.deepEqual(rgb(color),text,'the spinner is a thin line, on '+accent+' '+background);
   assert.deepEqual(rgb((await computed('#folder','background-color'))[0]),expected['--mq-accent-rgb'].split(' ').map(Number),'a filled icon keeps the accent');
   assert.deepEqual(rgb((await computed('#folder','color'))[0]),expected['--mq-on-accent-rgb'].split(' ').map(Number),'with its text on the accent');
   assert.deepEqual((await computed('#plain','background-color'))[0],'rgba(0, 0, 0, 0)','a transparent icon stays clear');
  }
 }finally{await page.close();}
});

test('the mark on a Filter button follows the accent, even when stock loads its own rule after the look',async()=>{
 // The legacy pages take .filterIndicator from a chunk that arrives after the look's sheet, so the look has to win on weight, not order.
 const chunk=fs.readFileSync(path.join(web,fs.readdirSync(web).find(name=>/^movies-movies\..+\.css$/.test(name))),'utf8');
 await open('<div class="btnFilter-wrapper btnFilterWithIndicator"><div id="indicator" class="filterIndicator">!</div><button class="btnFilter autoSize paper-icon-button-light"></button></div>'+
  '<button class="btnFilter btnFilterWithBubble paper-icon-button-light"><div id="bubble" class="filterButtonBubble">!</div></button>'+
  // The rule MUI writes at runtime for the modern library's Filter dot, and the SyncPlay dot beside it, which is not a filter.
  '<style>.MuiBadge-colorInfo{background-color:var(--jf-palette-info-main);color:var(--jf-palette-info-contrastText)}.MuiBadge-colorSuccess{background-color:var(--jf-palette-success-main)}</style>'+
  '<span class="MuiBadge-root"><span id="dot" class="MuiBadge-badge MuiBadge-dot MuiBadge-colorInfo"></span></span><span class="MuiBadge-root"><span id="sync" class="MuiBadge-badge MuiBadge-dot MuiBadge-colorSuccess"></span></span>');
 try{
  await page.addStyleTag({content:chunk});
  await setLook('#000000','graphite');
  const untouched=(await computed('#sync','background-color'))[0];
  for(const accent of ACCENTS)for(const background of BACKGROUNDS){
   await setLook(accent,background);
   const expected=Look.tokens({accent,background}),fill=expected['--mq-accent-rgb'].split(' ').map(Number),ink=expected['--mq-on-accent-rgb'].split(' ').map(Number);
   for(const selector of ['#indicator','#bubble','#dot'])assert.deepEqual(rgb((await computed(selector,'background-color'))[0]),fill,selector+' on '+accent+' '+background);
   for(const selector of ['#indicator','#bubble']){
    const ink2=rgb((await computed(selector,'color'))[0]);
    assert.deepEqual(ink2,ink,selector+' keeps its mark readable on '+accent);
    assert(contrast(ink2,fill)>=4.5,selector+' contrast on '+accent);
   }
  }
  assert.equal((await computed('#sync','background-color'))[0],untouched,'SyncPlay keeps its green');
 }finally{await page.close();}
});

test('the Perfect match pill in subtitle search follows the accent, whichever order stock loads in',async()=>{
 // No rig server has a subtitle provider, so this is stock's markup and its own chunk, loaded last as on the real page.
 const chunk=fs.readFileSync(path.join(web,fs.readdirSync(web).find(name=>name.endsWith('.css')&&fs.readFileSync(path.join(web,name),'utf8').includes('.subtitleFeaturePillow'))),'utf8');
 await open('<div class="secondary listItemBodyText"><span id="pill" class="inline-flex align-items-center justify-content-center subtitleFeaturePillow">Perfect match</span></div>');
 try{
  await page.addStyleTag({content:chunk});
  for(const accent of ACCENTS)for(const background of BACKGROUNDS){
   await setLook(accent,background);
   const expected=Look.tokens({accent,background}),fill=expected['--mq-accent-rgb'].split(' ').map(Number);
   assert.deepEqual(rgb((await computed('#pill','background-color'))[0]),fill,'on '+accent+' '+background);
   const ink=rgb((await computed('#pill','color'))[0]);
   assert.deepEqual(ink,expected['--mq-on-accent-rgb'].split(' ').map(Number),'on '+accent);
   assert(contrast(ink,fill)>=4.5,'contrast on '+accent);
  }
 }finally{await page.close();}
});

test('a tap on a list play button leaves no stock blue',async()=>{
 // Without a fine pointer stock's palette rule for these buttons is off, and only its fixed blue is left.
 const touch=await browser.newContext({hasTouch:true,isMobile:true,viewport:{width:412,height:915}});
 await open('<div class="listItem"><div class="listItemImage"><button id="play" is="paper-icon-button-light" class="paper-icon-button-light listItemImageButton itemAction"><span class="material-icons play_arrow"></span></button></div></div><p id="rest">rest</p>',{engine:touch});
 try{
  for(const accent of ['#e50914','#2ec4b6']){
   await setLook(accent,'graphite');
   const expected=Look.tokens({accent,background:'graphite'});
   await page.hover('#play');
   assert.deepEqual(rgb((await computed('#play','color'))[0]),expected['--mq-accent-text-rgb'].split(' ').map(Number));
   assert.deepEqual(rgb((await computed('#play','background-color'))[0]),expected['--mq-accent-rgb'].split(' ').map(Number),'a tint of the accent');
   await page.hover('#rest');
  }
 }finally{await touch.close();}
});

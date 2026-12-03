'use strict';
// F-14 phase C: dashboard.css and theme-core.css over every stylesheet jellyfin-web ships, in a real browser, on the markup stock
// renders. tools/real/probe-routes.js walks the real pages; this is the quick check of the same rules on every accent and background.
// On a real page dashboard.css sits before stock's page chunks, and stock's theme lands before or after theme-core depending on how
// the person got there, so every test puts the chunks last and runs both orders. 12.2 is the pinned runtime, so this fails without it.
const {test,before,after}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'../..');
process.env.PLAYWRIGHT_BROWSERS_PATH=path.join(root,'.test-results/playwright-browsers');
require('../../tools/browser/offline_launch.cjs');
const playwright=require('../../tools/test-deps/node_modules/playwright');
const {setup}=require('../../tools/test_support.cjs'),{contrast,surfaces}=require('../../tools/focus_contrast_cases.cjs');
const web=path.join(root,'.test-results/rig-runtime-12.2/jellyfin-web');
const stockFile=name=>fs.readFileSync(path.join(web,name),'utf8').replace(/<\/style/gi,'');
const cssFiles=fs.readdirSync(web).filter(name=>name.endsWith('.css'));
const main=stockFile(cssFiles.find(name=>/^main\.jellyfin\./.test(name))),dark=stockFile('themes/dark/theme.css');
const chunks=cssFiles.filter(name=>!/^main\.jellyfin\./.test(name)).map(stockFile).join('\n');
const asset=name=>fs.readFileSync(require('../../tools/test_assets.cjs').assetPath(name,__filename),'utf8');
const core=asset('theme-core.css'),home=asset('home.css');
const dashboard=fs.readFileSync(path.join(path.dirname(require('../../tools/test_assets.cjs').assetPath('home.css',__filename)),'dashboard.css'),'utf8');
const ACCENTS=['#e50914','#d6d8de','#0a84ff','#2ec4b6','#bf5af2','#ff8a00'],BACKGROUNDS=['graphite','oled','midnight'];
const ORDERS=['stock theme first','stock theme last'];
const {Look}=setup();
const TEXT='245 245 247',DIM='152 153 162',triple=value=>value.split(' ').map(Number);
const rgb=value=>value.match(/\d+(\.\d+)?/g).slice(0,3).map(Number);
const alpha=value=>{const parts=value.match(/\d+(\.\d+)?/g);return parts.length>3?Number(parts[3]):1;};
const over=(value,surface)=>rgb(value).map((channel,i)=>Math.round(channel*alpha(value)+surface[i]*(1-alpha(value))));
const tokens=look=>Object.entries({...Look.tokens({...look,play:'white',radius:14,blur:24}),'--mq-text-rgb':TEXT,'--mq-dim-rgb':DIM,'--mq-glass':'0.72'}).map(([name,value])=>name+':'+value).join(';');
// What MUI writes at runtime, as the real pages read: the stock palette, then the rules these tests touch.
const MUI=':root,[data-theme="dark"]{--jf-palette-text-secondary:rgba(255,255,255,.7);--jf-palette-text-secondaryChannel:255 255 255;--jf-palette-info-main:#29b6f6;--jf-palette-info-mainChannel:41 182 246;--jf-palette-info-dark:#0288d1;--jf-palette-info-contrastText:rgba(0,0,0,.87);--jf-palette-error-main:#c62828;--jf-palette-error-mainChannel:198 40 40;--jf-palette-error-dark:rgb(138,28,28);--jf-palette-error-contrastText:#fff;--jf-palette-error-contrastTextChannel:255 255 255;--jf-palette-warning-main:#ffa726;--jf-palette-warning-contrastText:rgba(0,0,0,.87);--jf-palette-success-main:#66bb6a;--jf-palette-Alert-infoColor:rgb(184,231,251);--jf-palette-Alert-infoStandardBg:rgb(7,19,24);--jf-palette-Alert-infoIconColor:#29b6f6;--jf-palette-Alert-infoFilledBg:#0288d1;--jf-palette-Alert-infoFilledColor:#fff;--jf-palette-Alert-warningStandardBg:rgb(25,18,7);--jf-palette-Alert-warningColor:rgb(255,226,183);--jf-palette-info-light:#4fc3f7;--jf-palette-info-lightChannel:79 195 247;--jf-palette-info-darkChannel:2 136 209;--jf-palette-LinearProgress-secondaryBg:rgb(0,82,110);--jf-palette-LinearProgress-infoBg:rgb(20,91,123);--jf-palette-Slider-secondaryTrack:rgb(0,82,110);--jf-palette-Slider-infoTrack:rgb(20,91,123);--jf-palette-Switch-primaryDisabledColor:rgb(0,73,98);--jf-palette-Switch-secondaryDisabledColor:rgb(0,73,98);--jf-palette-Switch-infoDisabledColor:rgb(18,81,110);--jf-palette-action-selected:rgba(255,255,255,.16);--jf-palette-action-disabled:rgba(255,255,255,.3);--jf-palette-action-disabledBackground:rgba(255,255,255,.12);--jf-palette-action-hoverOpacity:.08}'+
 '.MuiFormHelperText-root{color:var(--jf-palette-text-secondary)}'+
 '.MuiButton-containedPrimary{background-color:var(--jf-palette-primary-main);color:var(--jf-palette-primary-contrastText)}'+
 '.MuiButton-containedError{background-color:var(--jf-palette-error-main);color:var(--jf-palette-error-contrastText)}.MuiButton-containedError:hover{background-color:var(--jf-palette-error-dark)}'+
 '.MuiButton-containedError.Mui-disabled{background-color:var(--jf-palette-action-disabledBackground);color:var(--jf-palette-action-disabled)}'+
 '.MuiButton-outlinedPrimary{border:1px solid rgba(var(--jf-palette-primary-mainChannel) / .5);color:var(--jf-palette-primary-main)}.MuiButton-outlinedPrimary:hover{background-color:rgba(var(--jf-palette-primary-mainChannel) / var(--jf-palette-action-hoverOpacity))}'+
 '.MuiButton-outlinedPrimary.Mui-disabled{border-color:var(--jf-palette-action-disabledBackground);color:var(--jf-palette-action-disabled)}'+
 '.MuiButton-outlinedError{border:1px solid rgba(var(--jf-palette-error-mainChannel) / .5);color:var(--jf-palette-error-main)}.MuiIconButton-colorError{color:var(--jf-palette-error-main);--IconButton-hoverBg:rgba(var(--jf-palette-error-mainChannel) / var(--jf-palette-action-hoverOpacity))}.MuiIconButton-root:hover{background-color:var(--IconButton-hoverBg)}'+
 '.MuiChip-colorError .MuiChip-deleteIcon{color:rgba(var(--jf-palette-error-contrastTextChannel) / 0.7)}'+
 '.MuiChip-colorInfo{background-color:var(--jf-palette-info-main);color:var(--jf-palette-info-contrastText)}.MuiChip-colorWarning{background-color:var(--jf-palette-warning-main);color:var(--jf-palette-warning-contrastText)}.MuiChip-colorError{background-color:var(--jf-palette-error-main);color:var(--jf-palette-error-contrastText)}'+
 '.MuiChip-colorDefault{background-color:var(--jf-palette-action-selected)}.MuiAvatar-root{background-color:var(--jf-palette-info-main);color:var(--jf-palette-info-contrastText)}'+
 '.MuiAlert-colorInfo{background-color:var(--jf-palette-Alert-infoStandardBg);color:var(--jf-palette-Alert-infoColor)}.MuiAlert-colorInfo .MuiAlert-icon{color:var(--jf-palette-Alert-infoIconColor)}.MuiAlert-colorWarning{background-color:var(--jf-palette-Alert-warningStandardBg);color:var(--jf-palette-Alert-warningColor)}'+
 '.MuiButton-textPrimary{color:var(--jf-palette-primary-main)}.MuiButton-textPrimary:hover{background-color:rgba(var(--jf-palette-primary-mainChannel) / var(--jf-palette-action-hoverOpacity))}.MuiInput-root::after{border-bottom:2px solid var(--jf-palette-primary-main);content:""}'+
 '.MuiTabs-indicator{background-color:var(--jf-palette-primary-main)}.MuiOutlinedInput-root.Mui-focused .MuiOutlinedInput-notchedOutline{border-color:var(--jf-palette-primary-main)}'+
 '.MuiTypography-h1{font-weight:300}.MuiTypography-h3{font-weight:400}.MuiPaper-rounded{border-radius:0}.MuiDialog-paperFullScreen{border-radius:0}';
let browser,page;
before(async()=>{browser=await playwright.chromium.launch({headless:true});});
after(async()=>{await browser.close();});
async function open(markup,{order=ORDERS[0],width=1280,height=800,layout='layout-desktop',existingPage,nativeTheme=dark}={}){
 page=existingPage??await browser.newPage({viewport:{width,height}});
 const sheets=order===ORDERS[0]?[nativeTheme,core]:[core,nativeTheme];
 await page.setContent('<!doctype html><html class="'+layout+' mq-look-on mq-admin" dir="ltr" data-theme="dark"><head><style>'+MUI+'</style><style>'+main+'</style><style id="dashboard">'+dashboard+'</style><style id="tokens"></style><style>'+home+'</style><style>'+chunks+'</style>'+sheets.map(css=>'<style'+(css===core?' id="theme-core"':'')+'>'+css+'</style>').join('')+'<style>*{transition:none!important;animation:none!important}</style></head><body>'+markup+'</body></html>');
 return page;
}
const setLook=(accent,background)=>page.evaluate(css=>{document.getElementById('tokens').textContent=':root{'+css+'}';},tokens({accent,background}));
const computed=(selector,...names)=>page.locator(selector).first().evaluate((node,names)=>{const style=getComputedStyle(node);return names.map(name=>style.getPropertyValue(name));},names);
const expected=(accent,background)=>{const t=Look.tokens({accent,background});return {accent:triple(t['--mq-accent-rgb']),text:triple(t['--mq-accent-text-rgb']),focus:triple(t['--mq-focus-rgb']),bg:triple(t['--mq-bg-rgb']),raised:triple(t['--mq-raised-rgb']),surfaces:surfaces(background)};};

test('F-14 native dashboard grid gutters mirror in RTL without resizing cards or changing native actions',async()=>{
 // Native MuiGrid spacing=3/2 uses a negative left margin and matching child
 // padding, even in RTL. These are the actual 12.x generated grid rules.
 const gridCss='.fixture-page{padding:0 14.4px}.MuiGrid-root{box-sizing:border-box}.MuiGrid-container{display:flex;flex-wrap:wrap}.MuiGrid-spacing-xs-3{width:calc(100% + 24px);margin-left:-24px;margin-top:-24px}.MuiGrid-spacing-xs-3>.MuiGrid-item{padding-left:24px;padding-top:24px}.MuiGrid-spacing-xs-2{width:calc(100% + 16px);margin-left:-16px;margin-top:-16px}.MuiGrid-spacing-xs-2>.MuiGrid-item{padding-left:16px;padding-top:16px}.MuiGrid-grid-xs-12{flex-basis:100%;max-width:100%}@media(min-width:600px){.MuiGrid-grid-sm-6{flex-basis:50%;max-width:50%}}@media(min-width:900px){.MuiGrid-grid-md-7{flex-basis:58.333333%;max-width:58.333333%}.MuiGrid-grid-md-5{flex-basis:41.666667%;max-width:41.666667%}}.fixture-card{height:90px}.fixture-card button{width:100%;height:100%}';
 const card=id=>'<div class="MuiGrid-root MuiGrid-item MuiGrid-grid-xs-12 MuiGrid-grid-sm-6"><div class="MuiPaper-root fixture-card" id="'+id+'"><button onclick="this.dataset.clicks=String(Number(this.dataset.clicks||0)+1)">Open '+id+'</button></div></div>';
 const grid='<div class="MuiGrid-root MuiGrid-container MuiGrid-spacing-xs-2">'+card('movies')+card('series')+'</div>';
 const dashboardGrid='<div class="MuiGrid-root MuiGrid-container MuiGrid-spacing-xs-3"><div class="MuiGrid-root MuiGrid-item MuiGrid-grid-xs-12 MuiGrid-grid-md-7">'+grid+'</div><div class="MuiGrid-root MuiGrid-item MuiGrid-grid-xs-12 MuiGrid-grid-md-5"><div class="MuiPaper-root fixture-card" id="activity"><button>Activity</button></div></div></div>';
 for(const id of ['dashboardPage','mediaLibraryPage','pluginsPage'])for(const width of [412,768,1920])for(const on of [true,false])for(const order of ORDERS){
  const markup='<style>'+gridCss+'</style><main id="'+id+'" class="fixture-page">'+(id==='dashboardPage'?dashboardGrid:grid)+'</main>';
  await open(markup,{order,width,layout:width<900?'layout-mobile':'layout-desktop'});
  try{
   await page.evaluate(on=>{document.documentElement.classList.toggle('mq-look-on',on);document.documentElement.classList.toggle('mq-admin',on);},on);
   const declarations=await page.evaluate(()=>{
    const rules=[...document.styleSheets].flatMap(sheet=>[...sheet.cssRules]);
    return ['margin-inline','padding-inline'].map(property=>{
     const target=property==='margin-inline'?'.MuiGrid-container.MuiGrid-spacing-xs-2':'.MuiGrid-spacing-xs-2 > .MuiGrid-item';
     const rule=rules.find(item=>item.selectorText?.includes('[dir="rtl"]')&&item.selectorText.includes(target));
     const physical=property==='margin-inline'?['margin-left','margin-right']:['padding-left','padding-right'];
     return {property,value:rule?.style.getPropertyValue(property),priority:rule?.style.getPropertyPriority(property),
      physical:physical.map(name=>rule?.style.getPropertyValue(name))};
    });
   });
   assert.deepEqual(declarations.map(({property,priority,physical})=>({property,priority,physical})),[
    {property:'margin-inline',priority:'',physical:['','']},
    {property:'padding-inline',priority:'',physical:['','']}
   ],'the native RTL correction uses normal logical declarations');
   assert.match(declarations[0].value,/^calc\(-1 \* var\(--mq-native-grid-gap\)\) 0(?:px)?$/);
   assert.match(declarations[1].value,/^var\(--mq-native-grid-gap\) 0(?:px)?$/);
   const read=()=>page.evaluate(()=>({
    overflow:document.documentElement.scrollWidth-innerWidth,
    cards:[...document.querySelectorAll('.fixture-card')].map(node=>{
     const rect=node.getBoundingClientRect();
     return {id:node.id,left:rect.left,right:rect.right,width:rect.width,height:rect.height,top:rect.top};
    }),
    grids:[...document.querySelectorAll('.MuiGrid-container')].map(grid=>{
     const style=getComputedStyle(grid);
     return {gap:grid.classList.contains('MuiGrid-spacing-xs-3')?24:16,
      margins:[style.marginLeft,style.marginRight],
      padding:[...grid.children].map(child=>{const item=getComputedStyle(child);return [item.paddingLeft,item.paddingRight];})};
    })
   }));
   const ltr=await read();assert.equal(ltr.overflow,0);
   await page.evaluate(()=>{document.documentElement.dir=document.body.dir='rtl';});
   const rtl=await read();assert.equal(rtl.overflow,0,id+' RTL gutter pushes the document beyond its viewport');
   for(const grid of rtl.grids){
    assert.deepEqual(grid.margins,['0px',-grid.gap+'px']);
    assert(grid.padding.every(value=>value[0]==='0px'&&value[1]===grid.gap+'px'));
   }
   for(let i=0;i<rtl.cards.length;i++){
    const before=ltr.cards[i],after=rtl.cards[i];
    for(const field of ['width','height','top'])assert(Math.abs(before[field]-after[field])<.1,'RTL changed card '+field);
    assert(Math.abs(after.left-(width-before.right))<.1,'card does not mirror its LTR position');
    assert(after.left>=0&&after.right<=width,'card content is offscreen');
   }
   const changeGutter=(property,restore)=>page.evaluate(({property,restore})=>{
    const target=property==='margin-inline'?'.MuiGrid-container.MuiGrid-spacing-xs-2':'.MuiGrid-spacing-xs-2 > .MuiGrid-item';
    const style=[...document.styleSheets].flatMap(sheet=>[...sheet.cssRules])
     .find(rule=>rule.selectorText?.includes('[dir="rtl"]')&&rule.selectorText.includes(target)).style;
    if(restore){style.setProperty(property,restore.value,restore.priority);return;}
    const saved={value:style.getPropertyValue(property),priority:style.getPropertyPriority(property)};
    style.removeProperty(property);
    return saved;
   },{property,restore});
   for(const property of ['margin-inline','padding-inline']){
    const saved=await changeGutter(property);
    try{
     const omitted=await read();
     assert.notDeepEqual(omitted.cards,rtl.cards,'removing '+property+' changes the actual RTL card geometry');
     for(const grid of omitted.grids){
      if(property==='margin-inline')assert.deepEqual(grid.margins,[-grid.gap+'px','0px'],'native left margins return');
      else assert(grid.padding.every(value=>value[0]===grid.gap+'px'&&value[1]==='0px'),'native left padding returns');
     }
    }finally{await changeGutter(property,saved);}
    assert.deepEqual(await read(),rtl,'restoring '+property+' recovers the same RTL layout');
   }
   await page.locator('#movies button').click();assert.equal(await page.locator('#movies button').getAttribute('data-clicks'),'1');
   await page.evaluate(()=>{document.documentElement.dir=document.body.dir='ltr';});
   assert.deepEqual(await read(),ltr,'returning to LTR changes native geometry');
  }finally{await page.close();}
 }
});

test('F-14 native Plugins search reserves the icon gap on the leading side', async () => {
 const stock = '<style>.pluginSearch{position:relative;display:flex;width:240px}.searchIcon{position:absolute;display:flex;align-items:center;height:100%;padding:0 16px;pointer-events:none}.pluginSearch .MuiInputBase-root{flex:1}.pluginSearch .MuiInputBase-input{display:block;box-sizing:border-box;width:100%;border:0;font-size:16px;padding:8px 8px 8px 0;padding-left:calc(1em + 32px)}</style>';
 const field = '<div class="pluginSearch"><div class="searchIcon"><svg width="24" height="24" aria-hidden="true"></svg></div><div class="MuiInputBase-root"><input class="MuiInputBase-input" placeholder="Search"></div></div>';
 for (const on of [true,false]) {
  await open(stock + '<main id="pluginsPage">' + field + '</main><aside>' + field + '</aside>');
  try {
   await page.evaluate(on => {
    document.documentElement.classList.toggle('mq-look-on', on);
    document.documentElement.classList.toggle('mq-admin', on);
   }, on);
   const read = () => page.locator('#pluginsPage input').evaluate(input => {
    const style = getComputedStyle(input), box = input.getBoundingClientRect();
    const icon = input.closest('.pluginSearch').querySelector('svg').getBoundingClientRect();
    const left = parseFloat(style.paddingLeft), right = parseFloat(style.paddingRight);
    const gap = style.direction === 'rtl' ? icon.left - (box.right - right) : box.left + left - icon.right;
    return {gap, width: box.width, textWidth: box.width - left - right};
   });
   const ltr = await read();
   assert.equal(ltr.gap, 8);
   await page.evaluate(() => { document.documentElement.dir = document.body.dir = 'rtl'; });
   assert.deepEqual(await read(), ltr, 'RTL must mirror the icon gap without narrowing the field');
   assert.deepEqual(await computed('aside input','padding-left','padding-right'), ['48px','8px']);
  } finally { await page.close(); }
 }
});

test('F-14 native button icons keep their label gap in RTL without changing button width or loading geometry',async()=>{
 const css='<style>.MuiButton-root{display:inline-flex;align-items:center;padding:6px 16px;white-space:nowrap}.MuiButton-startIcon,.MuiButton-endIcon{display:inherit;width:24px;height:24px}.MuiButton-startIcon{margin-right:8px;margin-left:-4px}.MuiButton-endIcon{margin-right:-4px;margin-left:8px}.MuiButton-sizeSmall>.MuiButton-startIcon{margin-left:-2px}.MuiButton-sizeSmall>.MuiButton-endIcon{margin-right:-2px}.MuiButton-fullWidth.MuiButton-loading>.MuiButton-startIcon{margin-right:-8px;opacity:0}.MuiButton-fullWidth.MuiButton-loading>.MuiButton-endIcon{margin-left:-8px;opacity:0}</style>';
 const icon=side=>'<span class="MuiButton-'+side+'Icon"><svg width="24" height="24"><path d="M0 0h24v24H0z"/></svg></span>';
 const button=(size,side,loading=false)=>'<button id="'+size+side+(loading?'loading':'')+'" class="MuiButton-root MuiButton-size'+size+(loading?' MuiButton-fullWidth MuiButton-loading':'')+'" onclick="this.dataset.clicked=\'yes\'">'+(side==='start'?icon(side):'')+'<span class="label">Library</span>'+(side==='end'?icon(side):'')+'</button>';
 for(const on of [true,false]){
  await open(css+'<main>'+['Small','Medium','Large'].flatMap(size=>['start','end'].map(side=>button(size,side))).join('')+button('Medium','start',true)+button('Medium','end',true)+'</main>');
  try{
   await page.evaluate(on=>{document.documentElement.classList.toggle('mq-look-on',on);document.documentElement.classList.toggle('mq-admin',on);},on);
   const read=()=>page.locator('.MuiButton-root').evaluateAll(nodes=>nodes.map(node=>{
    const icon=node.querySelector('.MuiButton-startIcon,.MuiButton-endIcon'),i=icon.getBoundingClientRect(),label=node.querySelector('.label').getBoundingClientRect(),s=getComputedStyle(icon),rtl=getComputedStyle(node).direction==='rtl',start=icon.classList.contains('MuiButton-startIcon');
    return {id:node.id,width:node.getBoundingClientRect().width,loading:node.classList.contains('MuiButton-loading'),gap:start?(rtl?i.left-label.right:label.left-i.right):(rtl?label.left-i.right:i.left-label.right),margins:[s.marginLeft,s.marginRight]};
   }));
   const ltr=await read();await page.evaluate(()=>{document.documentElement.dir=document.body.dir='rtl';});const rtl=await read();
   for(let i=0;i<rtl.length;i++){
    assert(Math.abs(rtl[i].width-ltr[i].width)<.1,'RTL changed button width');
    if(rtl[i].loading)assert.deepEqual(rtl[i].margins,ltr[i].margins,'loading placeholder geometry changed');
    else {assert(Math.abs(rtl[i].gap-8)<.1,'native RTL icon overlaps its label: '+rtl[i].gap);await page.locator('#'+rtl[i].id).click();assert.equal(await page.locator('#'+rtl[i].id).getAttribute('data-clicked'),'yes');}
   }
   await page.locator('main').evaluate(node=>node.dir='ltr');assert.deepEqual(await read(),ltr,'a local LTR control inherits RTL icon margins');
   await page.locator('main').evaluate(node=>node.removeAttribute('dir'));
   await page.evaluate(()=>{document.documentElement.dir=document.body.dir='ltr';});assert.deepEqual(await read(),ltr);
  }finally{await page.close();}
 }
});

test('F-14 TV profile-link focus keeps its native enlargement without clipping or hiding behind the next card',async()=>{
 const user=id=>'<div class="card squareCard scalableCard squareCard-scalable" data-userid="'+id+'"><div class="cardBox visualCardBox"><div class="cardScalable visualCardBox-cardScalable"><div class="cardPadder cardPadder-square"></div><a id="'+id+'" class="cardContent emby-button show-focus" href="#profile"><div class="cardImage">Profile</div></a></div><div class="cardFooter visualCardBox-cardFooter"><div class="cardText">Example</div></div></div></div>';
 for(const order of ORDERS){
  await open('<main style="padding:80px"><div class="localUsers itemsContainer vertical-wrap">'+user('first')+user('second')+'</div></main>',{order,layout:'layout-tv',width:1920,height:1080});
  try{
   await setLook('#e50914','graphite');
   const slotWidth=await page.locator('#first').evaluate(node=>node.closest('.card').getBoundingClientRect().width);
   await page.keyboard.press('Tab');await page.locator('#first').focus();
   const facts=await page.locator('#first').evaluate(node=>{
    const rect=node.getBoundingClientRect(),card=node.closest('.card').getBoundingClientRect();
    const x=rect.left+1,y=rect.top+rect.height/2,hit=document.elementFromPoint(x,y);
    return {transform:getComputedStyle(node).transform,outsideCard:x<card.left,hit:hit===node||node.contains(hit),focus:node.matches(':focus-visible'),width:card.width};
   });
   assert(facts.focus&&facts.outsideCard,'native enlargement must extend beyond the card for this regression');
   assert.match(facts.transform,/matrix\(1\.2, 0, 0, 1\.2,/);assert(facts.hit,'paint containment clipped the enlarged focus target');
   assert(Number((await computed('#first','z-index'))[0])>=1,'native focused control keeps its stacking');
   const focusCard=await page.locator('#first').evaluate(node=>({z:getComputedStyle(node.closest('.card')).zIndex,width:node.closest('.card').getBoundingClientRect().width}));
   assert(Number(focusCard.z)>=1,'focused card stays above neighboring cards');assert.equal(focusCard.width,slotWidth,'focus does not resize the card slot');
   assert.match(await page.locator('#second').evaluate(node=>getComputedStyle(node.closest('.card')).contain),/\b(paint|content|strict)\b/,'unfocused TV cards retain paint containment');
   await page.locator('#second').focus();
   assert.match(await page.locator('#first').evaluate(node=>getComputedStyle(node.closest('.card')).contain),/\b(paint|content|strict)\b/,'the prior card regains paint containment');
   await page.evaluate(css=>{[...document.styleSheets].find(sheet=>sheet.ownerNode.textContent.replace(/\r\n?/g,'\n')===css.replace(/\r\n?/g,'\n')).disabled=true;document.documentElement.classList.remove('mq-look-on','mq-admin');},core);
   assert.match(await page.locator('#second').evaluate(node=>getComputedStyle(node.closest('.card')).contain),/\b(paint|content|strict)\b/,'personal opt-out keeps native TV paint behavior');
  }finally{await page.close();}
 }
});
/** Each order, each accent on each background. */
async function everyLook(markup,options,work){
 for(const order of ORDERS){
  await open(markup,{...options,order});
  try{for(const accent of ACCENTS)for(const background of BACKGROUNDS){await setLook(accent,background);await work(expected(accent,background),accent+' '+background+', '+order);}}
  finally{await page.close();}
 }
}

test('every rule in dashboard.css is under html.mq-admin, and none touches layout',async()=>{
 page=await browser.newPage();
 await page.setContent('<style>'+dashboard+'</style>');
 const rules=await page.evaluate(()=>{const out=[];(function walk(list){for(const rule of list){if(rule.selectorText)out.push({selector:rule.selectorText,props:[...rule.style]});else if(rule.cssRules)walk(rule.cssRules);}})(document.styleSheets[0].cssRules);return out;});
 await page.close();
 assert(rules.length>=2,'the sheet parsed');
 const sharedPalette=rules.filter(rule=>rule.selector==='html.mq-admin, html.mq-admin[data-theme]');
 assert.equal(sharedPalette.length,1,'one admin palette block owns the shared tokens');
 for(const token of ['--jf-palette-text-secondary','--jf-palette-error-main','--jf-palette-info-main','--mq-accent']){
  assert(sharedPalette[0].props.includes(token),'the shared admin palette supplies '+token);
 }
 const LAYOUT=/^(display|position|top|left|right|bottom|inset|width|height|min-|max-|inline-size|block-size|margin|padding|flex|grid|gap|order|float|clear|table|caption|border-collapse|border-spacing|empty-cells|column|overflow|align|justify|place|box-sizing|font-size|line-height|letter-spacing|vertical-align|white-space|word|text-align|text-indent|transform|translate|scale|rotate|z-index|visibility|contain|aspect-ratio)|^border(-(top|right|bottom|left|block|inline))?(-(start|end))?-(width|style)$/;
 for(const rule of rules){
  for(const part of rule.selector.split(/,(?![^(]*\))/))assert.match(part.trim(),/^(?:html|:where\(html\))\.mq-admin(?:\s|\[|$)/,rule.selector);
  // Two exceptions, and neither a table nor a form: a tab row scrolls rather than hide its last tab, and headings take the section
  // titles' tracking.
  const allowed={'html.mq-admin .MuiTabs-fixed':['overflow-x','overflow-y'],'html.mq-admin :where(.MuiTypography-h1, .MuiTypography-h2, .MuiTypography-h3, h1, h2, h3):where(:not(.MuiListItemText-root *, .listItemBodyText))':['letter-spacing']}[rule.selector]||[];
  assert.deepEqual(rule.props.filter(name=>!name.startsWith('--')&&LAYOUT.test(name)&&!allowed.includes(name)),[],rule.selector+' is paint only');
 }
});

test('F-14 D metadata tree selection and hover use readable palette colours',async()=>{
 // Native jsTree markup and classes from the bundled metadata editor.
 const markup='<div class="jstree jstree-default"><ul class="jstree-container-ul jstree-children jstree-wholerow-ul"><li class="jstree-node"><div id="selected" class="jstree-wholerow jstree-wholerow-clicked"></div><a id="name" class="jstree-anchor jstree-clicked jstree-hovered" href="#">Selected title</a></li><li class="jstree-node"><div id="hovered" class="jstree-wholerow jstree-wholerow-hovered"></div><a class="jstree-anchor jstree-hovered" href="#">Hovered title</a></li><li class="jstree-node"><div id="both" class="jstree-wholerow jstree-wholerow-clicked jstree-wholerow-hovered"></div><a class="jstree-anchor jstree-clicked jstree-hovered" href="#">Selected hovered title</a></li></ul></div><button id="save" class="btnHeaderSave button-accent-flat button-flat"><span>Save</span></button>';
 await everyLook(markup,{},async(look,name)=>{
  const [fill,image]=await computed('#selected','background-color','background-image');
  assert.deepEqual([...rgb(fill),alpha(fill)],[...look.raised,1],'selected surface on '+name);
  assert.equal(image,'none','no stock blue gradient on '+name);
  const [ink]=await computed('#name','color');
  assert.deepEqual(rgb(ink),look.text,'selection uses the lifted accent on '+name);
  assert(contrast(rgb(ink),rgb(fill))>=4.5,'selected text contrast on '+name);
  const [hover]=await computed('#hovered','background-color');
  assert.deepEqual([...rgb(hover),alpha(hover)],[...triple(TEXT),0.12],'neutral hover on '+name);
  const backgrounds = await page.evaluate(() => {
   const nodes = ['selected', 'hovered', 'both'].map(id => document.getElementById(id));
   const rules = [...document.getElementById('dashboard').sheet.cssRules];
   const owners = nodes.map(node => rules.find(rule => rule.selectorText && node.matches(rule.selectorText) &&
    rule.style.getPropertyPriority('background') === 'important'));
   if (owners.some(rule => !rule || rule !== owners[0])) return { shared: false };
   const shared = owners[0].style;
   const token = '--mq-tree-background';
   const selected = rules.find(rule => rule !== owners[0] && rule.selectorText && nodes[0].matches(rule.selectorText) &&
    rule.style.getPropertyValue(token));
   if (!selected) return { shared: true, local: false };
   const property = shared.getPropertyValue('background');
   const priority = shared.getPropertyPriority('background');
   const initial = shared.getPropertyValue(token);
   const selectedValue = selected.style.getPropertyValue(token);
   const read = () => nodes.map(node => getComputedStyle(node).backgroundColor);
   const active = read();
   try {
    shared.removeProperty('background');
    const omitted = read();
    shared.setProperty('background', property, priority);
    selected.style.removeProperty(token);
    const withoutSelected = read();
    selected.style.setProperty(token, selectedValue);
    const tree = nodes[0].closest('.jstree');
    tree.style.setProperty(token, 'rgb(1 2 3)');
    const poisonedAncestor = read();
    shared.removeProperty(token);
    const withoutReset = read();
    shared.setProperty(token, initial);
    tree.style.removeProperty(token);
    return { shared: true, local: true, priority, active, omitted, withoutSelected, poisonedAncestor,
     withoutReset, restored: read(), tokenPriority: shared.getPropertyPriority(token), selectedPriority: selected.style.getPropertyPriority(token) };
   } finally {
    shared.setProperty('background', property, priority);
    shared.setProperty(token, initial);
    selected.style.setProperty(token, selectedValue);
    nodes[0].closest('.jstree').style.removeProperty(token);
   }
  });
  assert.equal(backgrounds.shared,true,'one declaration owns selected, hovered and combined tree backgrounds on '+name);
  assert.equal(backgrounds.local,true,'selected tree rows own a separate local state value on '+name);
  assert.equal(backgrounds.priority,'important','native tree fill priority is retained on '+name);
  assert.deepEqual([backgrounds.tokenPriority,backgrounds.selectedPriority],['',''],'tree state variables use normal priority on '+name);
  assert.deepEqual(backgrounds.active,[fill,hover,fill],'combined selected-hovered state keeps the selected surface on '+name);
  assert.deepEqual(backgrounds.omitted,['rgb(0, 164, 220)','rgb(51, 136, 204)','rgb(0, 164, 220)'],
   'removing the actual shared background reveals native blue states on '+name);
  assert.deepEqual(backgrounds.withoutSelected,[hover,hover,hover],'removing the selected state restores only the local hover default on '+name);
  assert.deepEqual(backgrounds.poisonedAncestor,backgrounds.active,'each tree state resets the inherited component variable on '+name);
  assert.deepEqual(backgrounds.withoutReset,[fill,'rgb(1, 2, 3)',fill],'omitting the local reset exposes inherited poison only on hover on '+name);
  assert.deepEqual(backgrounds.restored,backgrounds.active,'restoring the shared property repairs every state on '+name);
   const control = await page.evaluate(() => {
    const selected = document.getElementById('name');
    const save = document.getElementById('save');
    const rules = [...document.getElementById('dashboard').sheet.cssRules]
     .filter(rule => rule.selectorText && rule.style.getPropertyPriority('color') === 'important');
    const selectedRule = rules.find(rule => selected.matches(rule.selectorText));
    const saveRule = rules.find(rule => save.matches(rule.selectorText));
    if (!selectedRule || selectedRule !== saveRule) return { shared: false };
    const style = selectedRule.style;
    const value = style.getPropertyValue('color');
    const priority = style.getPropertyPriority('color');
    const read = () => [getComputedStyle(selected).color, getComputedStyle(save).color];
    const active = read();
    style.removeProperty('color');
    const omitted = read();
    style.setProperty('color', value, priority);
    return { shared: true, priority, active, omitted, restored: read() };
   });
   assert.equal(control.shared,true,'one declaration owns selected metadata and Save ink on '+name);
   assert.equal(control.priority,'important','the shared ink retains native priority on '+name);
   const expectedInk = 'rgb('+look.text.join(', ')+')';
   assert.deepEqual(control.active,[expectedInk,expectedInk],'both controls use the lifted accent on '+name);
   assert.deepEqual(control.omitted,['rgb(255, 255, 255)','rgb(0, 164, 220)'],
    'removing the shared rule exposes native white hover and blue Save ink on '+name);
   assert.deepEqual(control.restored,control.active,'restoring the shared rule repairs both controls on '+name);
 });
});

test('F-14 native metadata selection and hover remain readable with the look off',async()=>{
 const markup='<div class="metadataEditorPage"><div class="jstree jstree-default"><ul class="jstree-container-ul jstree-children jstree-wholerow-ul">'+['clicked','hovered','clicked jstree-wholerow-hovered'].map((state,i)=>'<li class="jstree-node"><div id="fill'+i+'" class="jstree-wholerow jstree-wholerow-'+state+'"></div><a class="jstree-anchor '+(i===0?'jstree-clicked':i===1?'jstree-hovered':'jstree-clicked jstree-hovered')+'" href="#"><span id="text'+i+'" class="editorNode">Native title</span></a></li>').join('')+'</ul></div></div>';
 for(const order of ORDERS){
  await open(markup,{order});
  try{
   await page.evaluate(source=>{document.documentElement.classList.remove('mq-admin','mq-look-on');for(const sheet of document.styleSheets)if(sheet.ownerNode.textContent.replace(/\r\n?/g,'\n')===source.replace(/\r\n?/g,'\n'))sheet.disabled=true;},core);
   for(const [i,background] of [[0,[0,164,220]],[1,[51,136,204]],[2,[0,164,220]]]){
    const [fill]=await computed('#fill'+i,'background-color'),[ink]=await computed('#text'+i,'color');
    assert.deepEqual(rgb(fill),background,'native blue is preserved: '+order+' '+i);
    assert(contrast(over(ink,background),background)>=4.5,'native metadata contrast: '+order+' '+i+' '+ink+' on '+fill);
   }
  }finally{await page.close();}
 }
});

test('F-14 native metadata blue fill appears before dark hover text is painted',async()=>{
 await open('<div class="metadataEditorPage"><div class="jstree jstree-default"><ul><li><div id="fill" class="jstree-wholerow"></div><a id="ink" class="jstree-anchor">Native title</a></li></ul></div></div>');
 try{
  await page.evaluate(source=>{for(const style of document.querySelectorAll('style'))if(style.textContent==='*{transition:none!important;animation:none!important}')style.remove();document.documentElement.classList.remove('mq-admin','mq-look-on');for(const sheet of document.styleSheets)if(sheet.ownerNode.textContent.replace(/\r\n?/g,'\n')===source.replace(/\r\n?/g,'\n'))sheet.disabled=true;},core);
  const colours=await page.evaluate(async()=>{
   const fill=document.getElementById('fill'),ink=document.getElementById('ink');getComputedStyle(fill).backgroundColor;
   await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
   fill.classList.add('jstree-wholerow-hovered');ink.classList.add('jstree-hovered');
   await new Promise(resolve=>requestAnimationFrame(resolve));
   return {background:getComputedStyle(fill).backgroundColor,ink:getComputedStyle(ink).color};
  });
  assert.equal(alpha(colours.background),1,'dark text must not precede its blue fill');
  assert(contrast(rgb(colours.ink),rgb(colours.background))>=4.5);
 }finally{await page.close();}
});

test('F-14 native metadata item-type icons remain visible on selected and hovered rows',async()=>{
 const markup='<div class="metadataEditorPage"><div class="jstree jstree-default"><ul>'+['clicked','hovered','clicked jstree-wholerow-hovered'].map((state,i)=>'<li><div id="fill'+i+'" class="jstree-wholerow jstree-wholerow-'+state+'"></div><a class="jstree-anchor '+(i===0?'jstree-clicked':i===1?'jstree-hovered':'jstree-clicked jstree-hovered')+'"><div class="editorNode"><span id="type'+i+'" class="material-icons metadataSidebarIcon movie" aria-hidden="true"></span>Native title</div></a></li>').join('')+'</ul></div></div>';
 for(const order of ORDERS){
  await open(markup,{order});
  try{
   await page.evaluate(source=>{document.documentElement.classList.remove('mq-admin','mq-look-on');for(const sheet of document.styleSheets)if(sheet.ownerNode.textContent.replace(/\r\n?/g,'\n')===source.replace(/\r\n?/g,'\n'))sheet.disabled=true;},core);
   for(let i=0;i<3;i++){
    const [fill]=await computed('#fill'+i,'background-color'),[ink]=await computed('#type'+i,'color');
    assert(contrast(over(ink,rgb(fill)),rgb(fill))>=3,'metadata icon contrast: '+order+' '+i+' '+ink+' on '+fill);
   }
  }finally{await page.close();}
 }
});

test('F-14 native information banners stay readable across native theme changes with the look off',async()=>{
 const palettes={dark:['#0288d1','#fff'],light:['#fff3a5','#000'],appletv:['#fff3a5','#000'],blueradiance:['#111','#ddd'],purplehaze:['#dbe6ff','#0e0f2d'],wmc:['#fff3a5','#000']};
 for(const order of ORDERS){
  page=await browser.newPage();
  try{
   await page.setContent('<!doctype html><html><head><style>'+main+'</style>'+(order===ORDERS[0]?'<style id="native"></style><style>'+home+'</style>':'<style>'+home+'</style><style id="native"></style>')+'</head><body><div class="infoBanner">Library settings information</div></body></html>');
   // Change the native theme on the same page, both before and after React installs its palette variables.
   for(const [theme,[background,foreground]] of Object.entries(palettes))for(const mui of [false,true]){
    await page.evaluate(({theme,css,background,foreground,mui})=>{
     document.documentElement.dataset.theme=theme;document.getElementById('native').textContent=css;
     document.documentElement.style.cssText=mui?'--jf-palette-Alert-infoFilledBg:'+background+';--jf-palette-Alert-infoFilledColor:'+foreground:'';
    },{theme,css:stockFile('themes/'+theme+'/theme.css'),background,foreground,mui});
    const [ink,fill]=await computed('.infoBanner','color','background-color');
    const hex=value=>Array.from(Look.hexToRgb(value.length===4?'#'+[...value.slice(1)].map(c=>c+c).join(''):value));
    const expectedFill=hex(background),expectedInk=hex(theme==='dark'?'#000':foreground);
    assert.deepEqual(rgb(fill),expectedFill,theme+' native fill stays unchanged');
    assert.deepEqual(rgb(ink),expectedInk,theme+' keeps its readable native ink, except dark blue');
    assert(contrast(over(ink,expectedFill),expectedFill)>=4.5,theme+' banner contrast: '+order+', palette='+mui);
   }
  }finally{await page.close();}
 }
});

test('F-14 native session fallback cards have readable ink without changing artwork or other themes',async()=>{
 // Native CardMedia sets role=img and an inline background image only when artwork exists.
 const cards=[1,2,3,4,5].flatMap(n=>[false,true].map(art=>'<div class="MuiCardMedia-root defaultCardBackground'+n+'"'+(art?' role="img" style="background-image:linear-gradient(black,black)"':'')+'><div class="MuiStack-root"'+(art?' style="background-color:rgba(0,0,0,.7)"':'')+'><p class="MuiTypography-root">Session device</p></div></div>')).join('');
 for(const order of ORDERS){
  page=await browser.newPage();
  try{
   await page.setContent('<!doctype html><html><head><style>'+main+'</style><style>.MuiPaper-root{color:#fff}</style>'+(order===ORDERS[0]?'<style id="native"></style><style id="correction">'+home+'</style>':'<style id="correction">'+home+'</style><style id="native"></style>')+'</head><body><div class="MuiPaper-root">'+cards+'</div></body></html>');
   for(const theme of ['dark','light','appletv','blueradiance','purplehaze','wmc']){
    await page.evaluate(({theme,css})=>{document.documentElement.dataset.theme=theme;document.getElementById('native').textContent=css;document.getElementById('correction').sheet.disabled=true;}, {theme,css:stockFile('themes/'+theme+'/theme.css')});
    const read=()=>page.locator('.MuiCardMedia-root').evaluateAll(nodes=>nodes.map(node=>({fill:getComputedStyle(node).backgroundColor,image:getComputedStyle(node).backgroundImage,ink:getComputedStyle(node.querySelector('p')).color})));
    const before=await read();
    await page.evaluate(()=>{document.getElementById('correction').sheet.disabled=false;});
    const after=await read();
    after.forEach((card,i)=>{
     const changed=theme==='dark'&&(i===2||i===4);
     assert.equal(card.fill,before[i].fill,'native fill: '+theme+' '+i+' '+order);
     assert.equal(card.image,before[i].image,'native artwork: '+theme+' '+i+' '+order);
     assert.equal(card.ink,changed?'rgb(0, 0, 0)':before[i].ink,'ink: '+theme+' '+i+' '+order);
     if(theme==='dark'&&i%2===0)assert(contrast(rgb(card.ink),rgb(card.fill))>=4.5,'fallback contrast: '+i+' '+order);
    });
    await page.evaluate(()=>document.querySelectorAll('.MuiCardMedia-root[role="img"]').forEach(node=>node.removeAttribute('role')));
    assert.deepEqual(await read(),after,'decorative artwork retains light ink without an image role: '+theme+' '+order);
    await page.evaluate(()=>document.querySelectorAll('.MuiCardMedia-root[style*="background-image"]').forEach(node=>node.setAttribute('role','img')));
    await page.evaluate(()=>document.documentElement.classList.add('mq-look-on'));
    assert.deepEqual(await read(),before,'the correction yields to the enabled look: '+theme+' '+order);
    await page.evaluate(()=>document.documentElement.classList.remove('mq-look-on'));
   }
  }finally{await page.close();}
 }
});

test('F-14 D metadata Save uses the readable accent instead of stock blue',async()=>{
 await everyLook('<button class="btnHeaderSave button-accent-flat button-flat"><span>Save</span></button>',{},async(look,name)=>{
  assert.deepEqual(rgb((await computed('.btnHeaderSave','color'))[0]),look.text,name);
 });
});

test('labels and help text read at stock strength, and pass on every surface',async()=>{
 const markup='<main class="page type-interior"><label id="label" class="inputLabel">Name</label><div id="help" class="fieldDescription">Help</div><p id="mui" class="MuiFormHelperText-root">Help</p><div class="cardBox"><div id="card" class="cardText cardText-secondary">Last seen</div></div><div class="listItem"><div id="row" class="secondary">Second line</div></div><span id="plain" class="checkboxListLabel">Libraries</span></main>';
 await everyLook(markup,{},async(look,name)=>{
  for(const selector of ['#label','#help','#mui','#card','#row','#plain']){
   const [color]=await computed(selector,'color');
   assert.deepEqual([...rgb(color),alpha(color)],[...triple(TEXT),0.7],selector+' on '+name);
   for(const surface of look.surfaces)assert(contrast(over(color,surface),surface)>=4.5,selector+' contrast on '+name);
  }
 });
});

test('a card name reads as strongly as the line under it, at stock strength; a first line and a tile name keep full text',async()=>{
 // The cards on Users and in the wizard's libraries: theme-core dims a plain card line, which put the name below its own second line.
 const markup='<main class="page"><div class="card"><div class="cardBox visualCardBox"><div class="cardFooter visualCardBox-cardFooter"><div id="name" class="cardText">Rig Arabic</div><div id="seen" class="cardText cardText-secondary">Last seen 2 days ago</div></div></div></div><div class="card"><div class="cardBox"><div id="first" class="cardText cardText-first">Movies</div></div></div><div class="defaultCardBackground"><div id="tile" class="cardText cardDefaultText">Device</div></div></main>';
 await everyLook(markup,{},async(look,name)=>{
  const [nameColor]=await computed('#name','color'),[seen]=await computed('#seen','color');
  assert.deepEqual([...rgb(nameColor),alpha(nameColor)],[...triple(TEXT),0.7],'the name on '+name);
  assert.equal(nameColor,seen,'and its second line on '+name);
  for(const surface of look.surfaces)assert(contrast(over(nameColor,surface),surface)>=4.5,'name contrast on '+name);
  for(const selector of ['#first','#tile'])assert.equal((await computed(selector,'color'))[0],'rgb('+TEXT.split(' ').join(', ')+')',selector+' on '+name);
 });
});

test('keyboard focus shows a ring on links and buttons, and none on a field, which has its own line',async()=>{
 const markup='<main class="page"><a id="link" class="MuiButtonBase-root" href="#a">Server</a><button id="button" class="MuiButtonBase-root MuiButton-root">Save</button><button id="legacy" class="raised emby-button">Save</button><div id="tab" role="tab" tabindex="0">Profile</div><input id="field" class="emby-input"></main><header class="MuiAppBar-root"><button id="clipped" class="MuiButtonBase-root MuiIconButton-root">Close</button></header>';
 await everyLook(markup,{},async(look,name)=>{
  await page.evaluate(()=>document.activeElement.blur());
  for(const selector of ['#link','#button','#legacy','#tab']){
   await page.focus(selector);await page.keyboard.press('Shift+Tab');await page.keyboard.press('Tab');
   const [style,width,color]=await computed(selector,'outline-style','outline-width','outline-color');
   assert.deepEqual([style,width],['solid','2px'],selector+' on '+name);
   assert.equal((await computed(selector,'outline-offset'))[0],'2px',selector+' stands off on '+name);
   assert.deepEqual(rgb(color),look.focus,selector+' on '+name);
   for(const surface of look.surfaces)assert(contrast(rgb(color),surface)>=3,selector+' ring contrast on '+name);
  }
  await page.focus('#field');
  assert.equal((await computed('#field','outline-style'))[0],'none','a focused field has no ring on '+name);
   const controls = await page.evaluate(() => {
    const root = document.documentElement;
    const originalLook = root.classList.contains('mq-look-on');
    const coreRules = [...document.getElementById('theme-core').sheet.cssRules];
    const adminRules = [...document.getElementById('dashboard').sheet.cssRules];
    const results = [];
    try {
     for (const lookOn of [true, false]) {
      root.classList.toggle('mq-look-on', lookOn);
      for (const selector of ['#link', '#button', '#legacy', '#tab', '#clipped']) {
       const node = document.querySelector(selector);
       node.focus();
       const rule = coreRules.find(rule => rule.selectorText && node.matches(rule.selectorText) &&
        rule.style.getPropertyPriority('outline') === 'important');
       if (!rule) { results.push({ selector, lookOn, shared: false }); continue; }
       const adminOutline = adminRules.some(rule => rule.selectorText && node.matches(rule.selectorText) &&
        rule.style.getPropertyValue('outline'));
       const style = rule.style;
       const value = style.getPropertyValue('outline');
       const priority = style.getPropertyPriority('outline');
       const read = () => {
        const computed = getComputedStyle(node);
        return [computed.outlineStyle, computed.outlineWidth, computed.outlineColor, computed.outlineOffset];
       };
       const active = read();
       let wrong, omitted;
       try {
        style.setProperty('outline', '1px dotted rgb(1, 2, 3)', priority);
        wrong = read();
        style.removeProperty('outline');
        omitted = read();
       } finally { style.setProperty('outline', value, priority); }
       results.push({ selector, lookOn, shared: rule.selectorText.includes('.card :is('), adminOutline,
        focused: document.activeElement === node && node.matches(':focus-visible'),
        active, wrong, omitted, restored: read() });
      }
     }
    } finally { root.classList.toggle('mq-look-on', originalLook); }
    return results;
   });
   for (const control of controls) {
    const label = control.selector+' with look '+control.lookOn+' on '+name;
    assert.equal(control.shared,true,'the native core outline also owns admin focus: '+label);
    assert.equal(control.adminOutline,false,'admin focus has no duplicate outline: '+label);
    assert(control.focused,'the control has visible keyboard focus: '+label);
    const offset = control.selector === '#clipped' ? '-2px' : '2px';
    assert.deepEqual(control.active,['solid','2px','rgb('+look.focus.join(', ')+')',offset],label);
    assert.deepEqual(control.wrong,['dotted','1px','rgb(1, 2, 3)',offset],
     'changing the actual shared outline changes the painted ring: '+label);
    assert.notDeepEqual(control.omitted.slice(0,2),control.active.slice(0,2),
     'removing the actual shared outline loses the intended ring: '+label);
    assert.deepEqual(control.restored,control.active,'restoration repairs the shared ring: '+label);
   }
 });
});

test('a drawer link, a tab, a card, a filter chip and the top bar keep their whole ring inside what clips them',async()=>{
 // MUI's own clipping, as the real pages have it: the drawer scrolls, a tab row and a row of filter chips scroll sideways, a card's
 // paper hides what passes its rounded edge, and the top bar's buttons touch the top of the screen. A ring drawn outside the element
 // was cut to two lines there, or to one under a card.
 const bar='<header class="MuiAppBar-root" style="position:fixed;top:0;left:0;right:0;height:48px;display:flex;align-items:center;z-index:5"><button id="back" class="MuiButtonBase-root MuiIconButton-root MuiIconButton-colorInherit MuiIconButton-sizeLarge" style="width:46px;height:46px;border-radius:50%;margin-top:1px;align-self:flex-start">B</button><button id="customize" class="mqx-hbtn" style="align-self:flex-start;margin-top:2px;height:44px">Customize</button></header>';
 const markup='<style>.css-paper{overflow-y:auto;width:240px;height:200px}.css-scroller{overflow:hidden;white-space:nowrap}.css-stack{display:flex;gap:8px;overflow-x:auto;padding-bottom:4px}.css-card{overflow:hidden;width:300px}.MuiListItemButton-root{display:flex;padding:8px 16px;width:100%;box-sizing:border-box}.MuiTab-root{display:inline-flex;min-width:90px;padding:12px 16px}.MuiCardActionArea-root{display:block;width:100%;height:150px}.MuiChip-root{display:inline-flex;height:32px;border-radius:16px;padding:0 12px;align-items:center}.MuiChip-colorPrimary{background-color:var(--jf-palette-primary-main);color:var(--jf-palette-primary-contrastText)}</style>'+bar+'<main class="page" style="padding-top:60px"><nav id="drawer" class="MuiPaper-root MuiDrawer-paper css-paper"><ul class="MuiList-root" style="margin:0;padding:0;list-style:none"><li><a id="link" class="MuiButtonBase-root MuiListItemButton-root MuiListItemButton-gutters Mui-selected" href="#b">Branding</a></li><li><a class="MuiButtonBase-root MuiListItemButton-root MuiListItemButton-gutters" href="#u">Users</a></li></ul></nav><div class="MuiTabs-root"><div id="scroller" class="MuiTabs-scroller MuiTabs-fixed css-scroller"><div class="MuiTabs-list" role="tablist" style="display:flex"><button class="MuiButtonBase-root MuiTab-root" role="tab">Profile</button><button id="tab" class="MuiButtonBase-root MuiTab-root" role="tab">Access</button></div></div></div><div id="stack" class="MuiStack-root css-stack"><div id="chip" role="button" tabindex="0" class="MuiButtonBase-root MuiChip-root MuiChip-filled MuiChip-colorPrimary MuiChip-clickable">All</div><div id="other" role="button" tabindex="0" class="MuiButtonBase-root MuiChip-root MuiChip-filled MuiChip-colorDefault MuiChip-clickable">Installed</div></div><div id="card" class="MuiPaper-root MuiPaper-rounded MuiCard-root css-card"><button id="area" class="MuiButtonBase-root MuiCardActionArea-root">Books</button><div class="MuiCardContent-root">Books</div></div><button id="lone" class="MuiButtonBase-root MuiButton-root">Save</button></main>';
 await everyLook(markup,{},async(look,name)=>{
  for(const [selector,box] of [['#link','#drawer'],['#tab','#scroller'],['#chip','#stack'],['#other','#stack'],['#area','#card'],['#back',null],['#customize',null]]){
   await page.focus(selector);await page.keyboard.press('Shift+Tab');await page.keyboard.press('Tab');
   const ring=await page.evaluate(([selector,box])=>{
    const node=document.querySelector(selector),clip=box&&document.querySelector(box),style=getComputedStyle(node),r=node.getBoundingClientRect(),c=clip?clip.getBoundingClientRect():{left:0,top:0,right:innerWidth,bottom:innerHeight};
    const reach=parseFloat(style.outlineWidth)+parseFloat(style.outlineOffset);
    return {focused:document.activeElement===node,style:style.outlineStyle,width:style.outlineWidth,color:style.outlineColor,line:style.boxShadow,inside:r.left-reach>=c.left-0.5&&r.right+reach<=c.right+0.5&&r.top-reach>=c.top-0.5&&r.bottom+reach<=c.bottom+0.5,corners:[style.borderTopLeftRadius,style.borderTopRightRadius],clipCorners:clip&&[getComputedStyle(clip).borderTopLeftRadius,getComputedStyle(clip).borderTopRightRadius]};
   },[selector,box]);
   assert(ring.focused,selector+' takes focus on '+name);
   assert.deepEqual([ring.style,ring.width],['solid','2px'],selector+' on '+name);
   assert.deepEqual(rgb(ring.color),look.focus,selector+' on '+name);
   assert(ring.inside,selector+' keeps its whole ring inside what clips it on '+name);
   // Inside the ring a dark line, so a selected or accent fill never meets it; outside it, the surface the control sits on.
   assert.equal(ring.line,'rgb('+look.bg.join(', ')+') 0px 0px 0px 4px inset',selector+' has a dark line inside its ring on '+name);
   for(const surface of [look.bg,...look.surfaces])assert(contrast(rgb(ring.color),surface)>=3,selector+' ring contrast on '+name+' over '+surface);
   if(selector==='#area')assert.deepEqual(ring.corners,ring.clipCorners,'the ring follows the top corners of the card on '+name);
  }
  await page.focus('#lone');await page.keyboard.press('Shift+Tab');await page.keyboard.press('Tab');
  assert.equal((await computed('#lone','outline-offset'))[0],'2px','a button on its own keeps its ring standing off on '+name);
  assert.doesNotMatch((await computed('#lone','box-shadow'))[0],/inset/,'and has no dark line on '+name);
 });
});

test('a table cell with keyboard focus rings in the focus colour, inside its edge as stock draws it',async()=>{
 // material-react-table (Activity, Devices, API Keys) writes stock's blue into each cell's own focus rule when the page is built,
 // in a style it adds after every sheet, so no palette colour reaches it.
 const baked='<style>.css-cell:focus-visible{outline:2px solid #00a4dc;outline-offset:-2px}</style>';
 const markup=baked+'<main class="page"><table class="MuiTable-root"><thead class="MuiTableHead-root"><tr class="MuiTableRow-root"><th id="head" class="MuiTableCell-root MuiTableCell-head css-cell" tabindex="0">Time</th><th class="MuiTableCell-root MuiTableCell-head css-cell" tabindex="0">User</th></tr></thead><tbody class="MuiTableBody-root"><tr class="MuiTableRow-root"><td id="cell" class="MuiTableCell-root MuiTableCell-body css-cell" tabindex="0">Today</td><td class="MuiTableCell-root MuiTableCell-body css-cell" tabindex="0">admin</td></tr></tbody></table></main>';
 await everyLook(markup,{},async(look,name)=>{
  for(const selector of ['#head','#cell']){
   await page.focus(selector);await page.keyboard.press('Shift+Tab');await page.keyboard.press('Tab');
   const [style,width,color,offset]=await computed(selector,'outline-style','outline-width','outline-color','outline-offset');
   assert.deepEqual([style,width,offset],['solid','2px','-2px'],selector+' keeps stock ring on '+name);
   assert.deepEqual(rgb(color),look.focus,selector+' on '+name);
   // The table writes its own cell fill too, read off a real 12.4 page, and the ring sits on it.
   for(const surface of [...look.surfaces,[32,32,32]])assert(contrast(rgb(color),surface)>=3,selector+' ring contrast on '+name+' over '+surface);
  }
 });
});

test('with forced colours, the keyboard ring on links, buttons and table cells is the system highlight',async()=>{
 // Chromium forces an outline to the highlight by itself, but Firefox forces an author's outline to the text colour, so the rule
 // is what makes the ring the highlight there. Both engines run, so the rule is checked where it matters.
 const baked='<style>.css-cell:focus-visible{outline:2px solid #00a4dc;outline-offset:-2px}</style>';
 const markup=baked+'<main class="page"><span id="start" tabindex="0">Start</span><a id="link" class="MuiButtonBase-root" href="#a">Server</a><button id="button" class="MuiButtonBase-root MuiButton-root">Save</button><table><tbody><tr><td id="cell" class="MuiTableCell-root css-cell" tabindex="0">Today</td></tr></tbody></table><i id="probe" style="color:Highlight">x</i></main>';
 const firefox=await playwright.firefox.launch({headless:true});
 try{
  // Keep one Firefox page for both orders. Closing an implicit Firefox context
  // per page races SessionStore teardown; this browser owns the context lifetime.
  const context=await firefox.newContext({viewport:{width:1280,height:800}});
  const firefoxPage=await context.newPage();
  for(const [label,existingPage] of [['Chromium',undefined],['Firefox',firefoxPage]])for(const order of ORDERS){
   await open(markup,{order,existingPage});
   try{
    await page.emulateMedia({forcedColors:'active'});
    await setLook('#e50914','graphite');
    const [highlight]=await computed('#probe','color'),[text]=await computed('main','color');
    assert.notEqual(highlight,text,'the system highlight differs from the text colour, so the check can tell them apart, '+label);
    // Each is reached with Tab from the one before it, as a keyboard reaches it.
    for(const [before,selector] of [['#start','#link'],['#link','#button'],['#button','#cell']]){
     await page.focus(before);await page.keyboard.press('Tab');
     assert.deepEqual(await page.evaluate(selector=>[document.activeElement.id,document.activeElement.matches(':focus-visible')],selector),[selector.slice(1),true],selector+' has keyboard focus, '+label);
     assert.equal((await computed(selector,'outline-color'))[0],highlight,selector+', '+label+', '+order);
     const proof=await page.locator(selector).evaluate(node=>{
      const media=[...document.getElementById('dashboard').sheet.cssRules].find(rule=>rule.conditionText==='(forced-colors: active)');
      const rule=[...media.cssRules].find(rule=>node.matches(rule.selectorText));
      const property='--mq-focus-color',value=rule.style.getPropertyValue(property),priority=rule.style.getPropertyPriority(property);
      const read=()=>getComputedStyle(node).outlineColor;
      const before=read();let omitted;
      rule.style.removeProperty(property);
      try{omitted=read();}finally{rule.style.setProperty(property,value,priority);}
      return {value,priority,outlinePriority:rule.style.getPropertyPriority('outline-color'),before,omitted,restored:read()};
     });
     assert.equal(proof.value,'Highlight','the forced ring color is local to the exact focused admin control');
     assert.equal(proof.priority,'','the local forced-color token needs no priority override');
     assert.equal(proof.outlinePriority,'','the existing base outline owns the priority');
     assert.equal(proof.restored,proof.before);
     if(label==='Firefox')assert.notEqual(proof.omitted,highlight,'omitting only the token exposes Firefox’s native text-color outline');
    }
   }finally{if(!existingPage)await page.close();}
  }
 }finally{await firefox.close();}
});

test('text links are the text colour, underlined, and go to accent text on hover, on any stylesheet order',async()=>{
 const markup='<main class="page"><p id="sentence">Help. <a is="emby-linkbutton" class="emby-button button-link" href="#x">Learn more</a></p><p>A plugin says <a id="plain" href="#y">read this</a>.</p><a id="mui" class="MuiTypography-root MuiLink-root MuiLink-underlineAlways" href="#z">Contribute</a><p id="rest">rest</p></main>';
 await everyLook(markup,{},async(look,name)=>{
  await page.hover('#rest');
  for(const selector of ['#sentence a','#plain','#mui']){
   const [color,line]=await computed(selector,'color','text-decoration-line');
   assert.deepEqual(rgb(color),triple(TEXT),selector+' on '+name);
   if(selector!=='#mui')assert.equal(line,'underline',selector+' on '+name);
   await page.hover(selector);
   const lifted=rgb((await computed(selector,'color'))[0]);
   assert.deepEqual(lifted,look.text,selector+' hover on '+name);
   await page.hover('#rest');
  }
 });
});

test('secondary actions are neutral; tab marks and focused outlines are a solid line of accent text; a primary action stays filled',async()=>{
 const markup='<button id="outlined" class="MuiButton-root MuiButton-outlined MuiButton-outlinedPrimary">Scan All Libraries</button><button id="gone" class="MuiButton-root MuiButton-outlined MuiButton-outlinedPrimary Mui-disabled" disabled>Scan</button><button id="primary" class="MuiButton-root MuiButton-contained MuiButton-containedPrimary">Add Media Library</button><button id="text" class="MuiButton-root MuiButton-text MuiButton-textPrimary">Cancel</button><div id="underline" class="MuiInput-root Mui-focused">Filter</div><span id="mark" class="MuiTabs-indicator" style="display:block;height:2px;width:50px"></span><div class="MuiOutlinedInput-root Mui-focused"><fieldset id="field" class="MuiOutlinedInput-notchedOutline"></fieldset></div><label id="label" class="inputLabel inputLabelFocused">Name</label><label id="pick" class="selectLabel selectLabelFocused">Theme</label><input id="input" class="emby-input"><textarea id="area" class="emby-textarea"></textarea><select id="select" class="emby-select-withcolor emby-select"><option>One</option></select><button id="tab" class="emby-tab-button emby-button">Tab</button><a id="flat" class="button-flat emby-button" href="#x">More</a><p id="rest">rest</p>';
 await everyLook(markup,{},async(look,name)=>{
  await page.hover('#rest');
  // A dangerous action is outlined in the error colour, which at a red accent is the accent's own colour, so a secondary action
  // in the accent would read as a dangerous one. It takes the text colour at stock's line strength, as the Customize button does.
  for(const selector of ['#outlined','#text'])assert.deepEqual(rgb((await computed(selector,'color'))[0]),triple(TEXT),selector+' text on '+name);
  const border=(await computed('#outlined','border-top-color'))[0];
  assert.deepEqual([...rgb(border),alpha(border)],[...triple(TEXT),0.5],'outlined border on '+name);
  for(const surface of look.surfaces)assert(contrast(over(border,surface),surface)>=3,'outlined line shows on '+name);
  for(const selector of ['#outlined','#text']){
   await page.hover(selector);
   const tint=(await computed(selector,'background-color'))[0];
   assert.deepEqual(rgb(tint),triple(TEXT),selector+' hover is a neutral tint on '+name);
   assert(alpha(tint)<0.2,selector+' hover stays light on '+name);
  }
  await page.hover('#rest');
  assert.deepEqual(rgb(await page.locator('#underline').evaluate(node=>getComputedStyle(node,'::after').borderBottomColor)),look.text,'a focused filter line on '+name);
  assert.deepEqual(rgb((await computed('#mark','background-color'))[0]),look.text,'tab mark on '+name);
  assert.deepEqual(rgb((await computed('#field','border-top-color'))[0]),look.text,'focused outline on '+name);
  assert.deepEqual(rgb((await computed('#primary','background-color'))[0]),look.accent,'a primary action keeps the accent on '+name);
  assert.equal((await computed('#gone','border-top-color'))[0],'rgba(255, 255, 255, 0.12)','a disabled one stays stock on '+name);
  for(const selector of ['#label','#pick'])assert.deepEqual(rgb((await computed(selector,'color'))[0]),look.text,selector+' on '+name);
  for(const selector of ['#input','#area','#select']){await page.focus(selector);assert.deepEqual(rgb((await computed(selector,'border-top-color'))[0]),look.text,selector+' focus on '+name);}
  await page.evaluate(()=>document.activeElement.blur());
  for(const selector of ['#tab','#flat']){await page.hover(selector);assert.deepEqual(rgb((await computed(selector,'color'))[0]),look.text,selector+' hover on '+name);}
 });
});

test('native select focus on admin pages reuses the core palette through every pinned theme and stylesheet order',async()=>{
 const themes=fs.readdirSync(path.join(web,'themes')).filter(name=>fs.existsSync(path.join(web,'themes',name,'theme.css')));
 assert.equal(themes.length,7,'exercise every pinned native theme');
 for(const theme of themes)for(const order of ORDERS){
  await open('<select id="select" class="emby-select-withcolor emby-select"><option value="kept">One</option></select>',{order,nativeTheme:fs.readFileSync(path.join(web,'themes',theme,'theme.css'),'utf8')});
  try{
   await setLook('#e50914','graphite');await page.focus('#select');
   const rules=await page.evaluate(()=>{
    const core=[...document.getElementById('theme-core').sheet.cssRules].find(rule=>rule.selectorText==='.emby-select-withcolor:focus')?.style;
    const redundant=[...document.getElementById('dashboard').sheet.cssRules].filter(rule=>rule.selectorText==='html.mq-admin .emby-select-withcolor:focus');
    return {border:core?.getPropertyValue('border-color'),palette:core?.getPropertyValue('--jf-palette-secondary-main'),priority:core?.getPropertyPriority('--jf-palette-secondary-main'),redundant:redundant.length};
   });
   assert.deepEqual(rules,{border:'',palette:'rgb(var(--mq-accent-text-rgb))',priority:'',redundant:0},theme+' delegates to the same native border rule');
   const color=(await computed('#select','border-top-color'))[0];
   assert.deepEqual(rgb(color),expected('#e50914','graphite').text,theme+' '+order);
   const omitted=await page.evaluate(()=>{
    const style=[...document.getElementById('theme-core').sheet.cssRules].find(rule=>rule.selectorText==='.emby-select-withcolor:focus').style;
    const value=style.removeProperty('--jf-palette-secondary-main');
    try{return getComputedStyle(document.getElementById('select')).borderTopColor;}
    finally{style.setProperty('--jf-palette-secondary-main',value);}
   });
   assert.notEqual(omitted,color,'omitting the core token exposes the native/raw accent on admin pages');
   assert.equal((await computed('#select','border-top-color'))[0],color,'restoring the token recovers the admin border');
   assert.equal(await page.locator('#select').inputValue(),'kept');
  }finally{await page.close();}
 }
});

test('dangerous actions are outlined in a readable error colour, and differ from primary by shape on every accent',async()=>{
 const markup='<button id="contained" class="MuiButton-root MuiButton-contained MuiButton-containedError">Restart</button><button id="outlined" class="MuiButton-root MuiButton-outlined MuiButton-outlinedError">Uninstall</button><button id="legacy" is="emby-button" class="raised button-delete block emby-button">Delete</button><button id="gone" class="MuiButton-root MuiButton-contained MuiButton-containedError Mui-disabled" disabled>Delete All</button><button id="off" class="raised button-delete emby-button" disabled>Delete</button><button id="primary" class="MuiButton-root MuiButton-contained MuiButton-containedPrimary">Save</button><button id="icon" class="MuiIconButton-root MuiIconButton-colorError">x</button><span id="chip" class="MuiChip-root MuiChip-colorError">Error<svg id="remove" class="MuiChip-deleteIcon" width="16" height="16"></svg></span><div class="MuiDialogActions-root"><button id="cancel" class="MuiButton-root MuiButton-text MuiButton-textPrimary">Cancel</button><button id="confirm" class="MuiButton-root MuiButton-contained MuiButton-containedError">Delete</button></div><p id="rest">rest</p>';
 const danger=[247,99,87];
 await everyLook(markup,{},async(look,name)=>{
  if(!await page.locator('style[data-native-hover]').count())await page.evaluate(css=>{const style=document.createElement('style');style.dataset.nativeHover='';style.textContent=css;document.head.append(style);},'.MuiButton-containedError:hover{background-color:var(--jf-palette-error-dark)}.MuiButton-outlinedError:hover{background-color:rgba(247,99,87,.08)}.button-delete:hover{background-color:var(--jf-palette-error-main)}');
  await page.hover('#rest');
  // In a confirm, the safe answer has no colour of its own, so only the dangerous one is red, whatever the accent.
  const cancel=rgb((await computed('#cancel','color'))[0]);
  assert(Math.max(...cancel)-Math.min(...cancel)<10,'Cancel is neutral beside a dangerous action on '+name+': '+cancel);
  assert.deepEqual(rgb((await computed('#confirm','color'))[0]),danger,'and the dangerous action is not, on '+name);
  for(const selector of ['#contained','#legacy']){
   const [fill,color,shadow]=await computed(selector,'background-color','color','box-shadow');
   assert.equal(fill,'rgba(0, 0, 0, 0)',selector+' has no fill on '+name);
   assert.deepEqual(rgb(color),danger,selector+' on '+name);
   assert.match(shadow,/^rgb\(247, 99, 87\) 0px 0px 0px 1px inset$/,selector+' has its outline on '+name);
  }
  const line=(await computed('#outlined','border-top-color'))[0];
  assert.deepEqual([...rgb(line),alpha(line)],[...danger,1],'an outlined one takes the same line, solid, on '+name);
  for(const surface of look.surfaces)assert(contrast(danger,surface)>=4.5,'error colour on '+name+' '+surface);
  assert.notEqual((await computed('#primary','background-color'))[0],'rgba(0, 0, 0, 0)','primary stays filled, so the two differ by shape');
  assert.deepEqual(rgb((await computed('#icon','color'))[0]),danger,'an icon button reads on '+name);
  const [fill,ink]=await computed('#chip','background-color','color');
  assert(contrast(rgb(ink),rgb(fill))>=4.5,'a filled error stays readable on '+name);
  // MUI draws these from the error colour's channels, so the channels move with the colours.
  const [cross]=await computed('#remove','color');
  assert(contrast(over(cross,rgb(fill)),rgb(fill))>=3,'the remove mark on a filled error reads on '+name+': '+cross);
  await page.hover('#icon');
  const tint=(await computed('#icon','background-color'))[0];
  assert.deepEqual(rgb(tint),danger,'an error icon button hover tints with the error colour on '+name);
  await page.hover('#rest');
  for(const selector of ['#contained','#outlined','#legacy']){
   await page.hover(selector);
   assert.deepEqual(rgb((await computed(selector,'background-color'))[0]),danger,selector+' hover is a tint on '+name);
   assert.equal(alpha((await computed(selector,'background-color'))[0]),0.14,selector+' hover retains its exact tint on '+name);
   await page.hover('#rest');
  }
  assert.equal((await computed('#gone','background-color'))[0],'rgba(255, 255, 255, 0.12)','a disabled one stays stock on '+name);
  assert.notEqual((await computed('#off','color'))[0],'rgb(247, 99, 87)','a disabled legacy one too, on '+name);
 });
});

test('a group of buttons stays one piece: round at its two ends only, with a line between',async()=>{
 // MUI's own rules for a contained group (Copy, Download and Watch on a log file), which it adds at runtime after every sheet.
 const mui='<style>.css-g{display:inline-flex;border-radius:var(--jf-shape-borderRadius)}.css-g .MuiButtonGroup-firstButton,.css-g .MuiButtonGroup-middleButton{border-top-right-radius:0;border-bottom-right-radius:0;border-right:1px solid #bdbdbd;border-color:var(--jf-palette-primary-dark)}.css-g .MuiButtonGroup-lastButton,.css-g .MuiButtonGroup-middleButton{border-top-left-radius:0;border-bottom-left-radius:0}.MuiButton-root{border:0 solid;padding:6px 16px}</style>';
 const button=(id,place,label)=>'<button id="'+id+'" class="MuiButtonBase-root MuiButton-root MuiButton-contained MuiButton-containedPrimary MuiButton-colorPrimary MuiButtonGroup-grouped MuiButtonGroup-groupedHorizontal MuiButtonGroup-groupedContained MuiButtonGroup-groupedContainedHorizontal MuiButtonGroup-groupedContainedPrimary MuiButtonGroup-'+place+'Button">'+label+'</button>';
 const markup=mui+'<main class="page"><div role="group" class="MuiButtonGroup-root MuiButtonGroup-contained MuiButtonGroup-horizontal MuiButtonGroup-colorPrimary css-g">'+button('copy','first','Copy')+button('download','middle','Download')+button('watch','last','Watch')+'</div></main>';
 await everyLook(markup,{},async(look,name)=>{
  const corners=selector=>computed(selector,'border-top-left-radius','border-top-right-radius','border-bottom-right-radius','border-bottom-left-radius');
  const [tl,tr,br,bl]=await corners('#copy');
  assert(tl!=='0px'&&bl!=='0px','the group is round at its start on '+name);
  assert.deepEqual([tr,br],['0px','0px'],'and joined after its first button on '+name);
  assert.deepEqual(await corners('#download'),['0px','0px','0px','0px'],'a middle button is square on '+name);
  const last=await corners('#watch');
  assert.deepEqual([last[0],last[3]],['0px','0px'],'the last button is joined on '+name);
  assert(last[1]!=='0px'&&last[2]!=='0px','and round at the end on '+name);
  for(const selector of ['#copy','#download']){
   const [line,width,fill]=await computed(selector,'border-right-color','border-right-width','background-color');
   assert.equal(width,'1px',selector+' keeps stock line on '+name);
   assert(contrast(over(line,rgb(fill)),rgb(fill))>=1.5,selector+' line shows on the fill on '+name+': '+line+' over '+fill);
  }
 });
});

// Every MUI part that styles itself from the theme's font, read out of the MUI and date-picker bundles jellyfin-web ships, by the
// class MUI gives it. The ones drawn on ButtonBase carry its class too. The date fields sit in the filters on Activity, Devices and
// API Keys.
const fontParts=(()=>{
 const parts=new Set();
 for(const file of fs.readdirSync(web).filter(name=>name.endsWith('.js'))){
  const source=fs.readFileSync(path.join(web,file),'utf8');
  const slots=[...source.matchAll(/name:"(Mui[A-Za-z]+)",slot:"([A-Za-z]+)"/g)];
  slots.forEach((slot,i)=>{
   const body=source.slice(slot.index,Math.min(i+1<slots.length?slots[i+1].index:source.length,slot.index+4000));
   if(/typography\.(fontFamily|body1|body2|button|caption|subtitle1|subtitle2|overline|h[1-6])\b|typography\[/.test(body))parts.add(slot[1]+'-'+slot[2][0].toLowerCase()+slot[2].slice(1));
  });
 }
 return [...parts].sort();
})();
const BUTTON_BASE=new Set(['MuiButton-root','MuiMenuItem-root','MuiTab-root','MuiToggleButton-root']);
test('F-14 table-fit results bind the actual native and plugin fonts and styles',()=>{
 const inputs=new Set(require('../../tools/unit_inputs.cjs').collectInputs(root));
 const files=[...cssFiles.map(name=>path.join(web,name)),path.join(web,'themes/dark/theme.css'),path.join(web,fs.readdirSync(web).find(name=>/^noto-sans-latin-400-normal\..*\.woff2$/.test(name))),...['dashboard.css','inter.woff2'].map(name=>path.join(root,'plugin/src/Jellyfin.Plugin.Velvetfin/Assets',name))];
 for(const file of files)assert(inputs.has(file),'unbound appearance input: '+path.relative(root,file));
});
test('F-14 table text retains native fit without changing columns or the look on headings',async()=>{
 const inter=path.join(root,'plugin/src/Jellyfin.Plugin.Velvetfin/Assets/inter.woff2');
 const noto=path.join(web,fs.readdirSync(web).find(name=>/^noto-sans-latin-400-normal\..*\.woff2$/.test(name)));
 const fonts=[['LookDataFont',fs.readFileSync(inter).toString('base64')],['NativeDataFont',fs.readFileSync(noto).toString('base64')]];
 for(const order of ORDERS)for(const dir of ['ltr','rtl']){
  await open('<style>.native-data{font:400 12.6px/18.018px "NativeDataFont",sans-serif;padding:7.2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;box-sizing:border-box}</style><table class="MuiTable-root" style="table-layout:fixed;width:164.375px;border-collapse:collapse"><thead><tr><th class="MuiTableCell-root MuiTableCell-head native-data">Type</th></tr></thead><tbody><tr><td id="event" class="MuiTableCell-root MuiTableCell-body native-data">AuthenticationSucceeded</td></tr></tbody></table>',{order});
  try{
   await page.evaluate(async({fonts,dir})=>{document.documentElement.dir=dir;document.documentElement.style.setProperty('--mq-font','"LookDataFont",sans-serif');for(const [family,bytes] of fonts){const face=new FontFace(family,'url(data:font/woff2;base64,'+bytes+')');await face.load();document.fonts.add(face);}}, {fonts,dir});
   const read=()=>page.locator('#event').evaluate(node=>{const range=document.createRange();range.selectNodeContents(node);return {textWidth:range.getBoundingClientRect().width,cellWidth:node.getBoundingClientRect().width,font:getComputedStyle(node).fontFamily};});
   const on=await read();assert.match((await computed('th','font-family'))[0],/LookDataFont/,'table headings retain the look');
   await page.evaluate(()=>document.documentElement.classList.remove('mq-admin'));
   const native=await read();assert.match(native.font,/NativeDataFont/,'the control uses the bundled native font');
   assert(on.textWidth<=native.textWidth+0.01,'the look widens native table text: '+JSON.stringify({on,native,order,dir}));
   assert.equal(on.cellWidth,native.cellWidth,'column size must stay native');assert.match(on.font,/NativeDataFont/);
  }finally{await page.close();}
 }
});

test('MUI controls and headings use the look font while table data retains native fit',async()=>{
 // MUI writes stock's font onto each of these from its theme at runtime, after every sheet. The drawer's section names were one.
 assert(fontParts.length>=20&&fontParts.includes('MuiListSubheader-root')&&fontParts.includes('MuiPickersInputBase-root'),'the bundles were read: '+fontParts);
 const noto='font-family:"Noto Sans",sans-serif';
 const each=fontParts.map((part,i)=>'<div id="part'+i+'" class="'+(BUTTON_BASE.has(part)?'MuiButtonBase-root ':'')+part+' css-f">Server</div>').join('');
 const markup='<style>:root{--mq-font:"Inter",system-ui,sans-serif}.css-f{'+noto+'}</style><main class="page"><h1 id="title" class="MuiTypography-root MuiTypography-h1">Activity</h1><table class="MuiTable-root"><thead><tr><th id="head" class="MuiTableCell-root MuiTableCell-head css-f"><div class="Mui-TableHeadCell-Content-Wrapper MuiBox-root">Time</div><span id="badge" class="MuiBadge-badge css-f">2</span></th></tr></thead><tbody><tr><td id="cell" class="MuiTableCell-root MuiTableCell-body css-f">Today</td></tr></tbody></table><p id="help" class="MuiFormHelperText-root css-f">This name is shown to people.</p><div class="MuiAlert-root"><div id="alert" class="MuiAlert-message css-f">An error occurred.</div></div><ul class="MuiList-root"><li id="subheader" class="MuiListSubheader-root MuiListSubheader-gutters MuiListSubheader-sticky css-f">Server</li></ul>'+each+'</main>';
 await everyLook(markup,{},async(look,name)=>{
  const control=await page.evaluate(()=>{
   const helper=document.getElementById('help');
   const style=[...document.getElementById('theme-core').sheet.cssRules].find(rule=>
    rule.style?.getPropertyValue('font-family')==='var(--mq-font)'&&helper.matches(rule.selectorText)).style;
   const read=()=>getComputedStyle(helper).fontFamily;
   const active=read();
   const priority=style.getPropertyPriority('font-family');
   const value=style.removeProperty('font-family');
   let omitted;
   try{omitted=read();}finally{style.setProperty('font-family',value,priority);}
   return {priority,active,omitted,restored:read()};
  });
  assert.equal(control.priority,'','the core MUI font uses normal priority on '+name);
  assert.match(control.active,/Inter/);
  assert.equal(control.omitted,'"Noto Sans", sans-serif','removing only the core declaration restores native helper text on '+name);
  assert.equal(control.restored,control.active);
  const [font]=await computed('#title','font-family');
  assert.match(font,/Inter/,'the page has the look font on '+name);
  for(const selector of ['#head .Mui-TableHeadCell-Content-Wrapper','#badge','#help','#alert','#subheader'])assert.equal((await computed(selector,'font-family'))[0],font,selector+' on '+name);
  assert.equal((await computed('#cell','font-family'))[0],'"Noto Sans", sans-serif','table data keeps the native font on '+name);
  const fonts=await page.evaluate(count=>Array.from({length:count},(_,i)=>getComputedStyle(document.getElementById('part'+i)).fontFamily),fontParts.length);
  fontParts.forEach((part,i)=>assert.equal(fonts[i],font,part+' on '+name));
 });
});

test('the real typography probe checks an admin-only theme and keeps native opt-out valid',async()=>{
 const source=fs.readFileSync(path.join(root,'tools/real/probe-routes.js'),'utf8');
 const startMarker="        if (process.env.VF_HELP_FONT === '1') {";
 const endMarker="        if (process.env.VF_HELP_FONT === '1' && item.app === 'modern' && item.route === '#/mypreferencesdisplay') {";
 const start=source.indexOf(startMarker);
 const end=source.indexOf(endMarker,start+startMarker.length);
 assert(start>=0&&end>start,'execute the actual general typography branch between its adjacent font probes');
 assert.equal(source.indexOf(startMarker,start+startMarker.length),-1,'the general typography branch is unique');
 const AsyncFunction=Object.getPrototypeOf(async function(){}).constructor;
 const probe=new AsyncFunction('raw','m','rowOf','item','device','process',source.slice(start,end));
 await open('<style>:root{--mq-font:"Inter",system-ui,sans-serif}body{font-family:"Inter",system-ui,sans-serif}</style><main class="page"><h1 id="title" class="MuiTypography-root">Activity</h1><h2 id="section" class="sectionTitle">Sessions</h2></main>');
 try{
  await setLook('#e50914','graphite');
  for(const scenario of [
   {name:'wrong admin font',on:true,font:'monospace',weight:'',error:true},
   {name:'restored admin font',on:true,font:'',weight:'',error:false},
   {name:'wrong admin section weight',on:true,font:'',weight:'400',error:true},
   {name:'native opt-out',on:false,font:'monospace',weight:'400',error:false}
  ]){
   const measured=await page.evaluate(scenario=>{
    document.documentElement.classList.remove('mq-look-on');
    document.documentElement.classList.toggle('mq-admin',scenario.on);
    document.getElementById('theme-core').sheet.disabled=!scenario.on;
    document.getElementById('dashboard').sheet.disabled=!scenario.on;
    document.getElementById('title').style.fontFamily=scenario.font;
    document.getElementById('section').style.fontWeight=scenario.weight;
    document.body.style.fontFamily=scenario.on?'"Inter",system-ui,sans-serif':'"Noto Sans",sans-serif';
    return {
     sheetOn:!document.getElementById('theme-core').sheet.disabled,
     lookClass:document.documentElement.classList.contains('mq-look-on'),
     adminClass:document.documentElement.classList.contains('mq-admin')
    };
   },scenario);
   assert.equal(measured.lookClass,false,scenario.name+' never relies on the user look class');
   const row={};
   await probe(page,measured,()=>row,{app:'dashboard',route:'#/dashboard/activity'},'desktop',{env:{VF_HELP_FONT:'1'}});
   assert.equal(row.error,scenario.error?'Native typography does not use its configured font or section weight':undefined,scenario.name);
   assert.equal(measured.typography.length,2,'the real branch measured both native typography elements');
   assert.equal(measured.typography.find(node=>!node.section).font.includes('monospace'),scenario.font==='monospace');
  }
 }finally{await page.close();}
});

const blue=([r,g,b])=>b>r+30&&b>=g&&Math.max(r,g,b)>90;
test('tiles sit on the raised surface; information is neutral; warnings and errors keep their colours',async()=>{
 const tiles=[1,2,3,4,5].map(n=>'<div class="MuiCardMedia-root defaultCardBackground defaultCardBackground'+n+'"><div class="cardText cardDefaultText">Device</div></div>').join('');
 const markup='<main class="page">'+tiles+'<span id="chip" class="MuiChip-root MuiChip-colorInfo">Information</span><span id="warn" class="MuiChip-root MuiChip-colorWarning">Warning</span><div id="avatar" class="MuiAvatar-root"><svg width="20" height="20"></svg></div><div id="alert" class="MuiAlert-root MuiAlert-colorInfo"><span id="icon" class="MuiAlert-icon">i</span>Note</div><div id="caution" class="MuiAlert-root MuiAlert-colorWarning">Careful</div><div id="banner" class="infoBanner">Note</div></main>';
 await everyLook(markup,{},async(look,name)=>{
  const fills=await page.evaluate(()=>[...document.querySelectorAll('.defaultCardBackground')].map(node=>getComputedStyle(node).backgroundColor));
  assert.equal(fills.length,5);
  for(const fill of fills)assert.deepEqual(rgb(fill),look.raised,'no stock blue on a tile, '+name);
  assert.deepEqual(rgb((await computed('.cardDefaultText','color'))[0]),triple(TEXT),'the name reads on '+name);
  assert.deepEqual(rgb((await computed('#alert','background-color'))[0]),look.raised,'an alert sits on the raised surface on '+name);
  for(const [selector,property] of [['#chip','background-color'],['#avatar','background-color'],['#alert','background-color'],['#alert','color'],['#icon','color'],['#banner','background-color']])assert(!blue(rgb((await computed(selector,property))[0])),selector+' '+property+' on '+name);
  const [fill,ink]=await computed('#chip','background-color','color');
  assert(contrast(rgb(ink),rgb(fill))>=4.5,'an Information chip reads on '+name);
  for(const surface of look.surfaces)assert(contrast(rgb(fill),surface)>=3,'and shows up on '+name);
  const [note,banner]=await computed('#banner','color','background-color');
  assert(contrast(rgb(note),rgb(banner))>=4.5,'a banner reads on '+name);
  assert.equal((await computed('#warn','background-color'))[0],'rgb(255, 167, 38)','a warning keeps its colour on '+name);
  assert.equal((await computed('#caution','color'))[0],'rgb(255, 226, 183)','and so does a warning alert on '+name);
 });
});

test('an avatar glyph reads on its fill: accent, information, warning and error, on every accent',async()=>{
 // The avatars as jellyfin-web builds them: the person's own in the top bar and in tables on the accent in the bar's text colour, a task or a tuner on the
 // accent with stock's white glyph, and an activity entry on its severity's colour with stock's white glyph.
 const avatar=(id,fill,glyph)=>'<div id="'+id+'" class="MuiAvatar-root MuiAvatar-circular MuiAvatar-colorDefault css-'+fill+(glyph?'':' css-inherit')+'"><svg class="MuiSvgIcon-root '+(glyph?'css-'+glyph:'')+'" width="24" height="24" viewBox="0 0 24 24"><path d="M2 2h20v20H2z" fill="currentColor"></path></svg></div>';
 const markup='<style>.MuiAvatar-root{display:flex;width:40px;height:40px;border-radius:50%}.css-accent{background-color:var(--jf-palette-primary-main)}.css-info{background-color:var(--jf-palette-info-main)}.css-warning{background-color:var(--jf-palette-warning-main)}.css-error{background-color:var(--jf-palette-error-main)}.css-inherit{color:inherit}.css-white{color:#fff}</style><header class="MuiAppBar-root" style="color:rgb(245,245,247)"><button class="MuiButtonBase-root MuiIconButton-root MuiIconButton-colorInherit" style="color:inherit">'+avatar('person','accent')+'</button></header><main class="page">'+avatar('task','accent','white')+avatar('information','info','white')+avatar('caution','warning','white')+avatar('failed','error','white')+'</main>';
 await everyLook(markup,{},async(look,name)=>{
  for(const id of ['person','task','information','caution','failed']){
   const [glyph,fill]=await page.evaluate(id=>{const node=document.getElementById(id);return [getComputedStyle(node.querySelector('svg')).color,getComputedStyle(node).backgroundColor];},id);
   assert(contrast(rgb(glyph),rgb(fill))>=3,'the glyph on '+id+' reads on '+name+': '+glyph+' on '+fill);
  }
 });
});

test('no palette colour stock sets blue stays blue',async()=>{
 // Every --jf-palette colour a real 12.4 page has in stock's blue range with only theme-core on, read off that page.
 const names=['info-main','info-light','info-dark','info-mainChannel','info-lightChannel','info-darkChannel','Alert-infoColor','Alert-infoFilledBg','Alert-infoIconColor','LinearProgress-secondaryBg','LinearProgress-infoBg','Slider-secondaryTrack','Slider-infoTrack','Switch-primaryDisabledColor','Switch-secondaryDisabledColor','Switch-infoDisabledColor'].map(name=>'--jf-palette-'+name);
 await everyLook('<main></main>',{},async(look,name)=>{
  const seen=await page.evaluate(names=>{const style=getComputedStyle(document.documentElement),probe=document.createElement('i');document.body.append(probe);const out=names.map(name=>{const value=style.getPropertyValue(name).trim();if(/^\d/.test(value))return value;probe.style.color=value;return getComputedStyle(probe).color;});probe.remove();return out;},names);
  seen.forEach((value,i)=>{const channels=value.match(/\d+(\.\d+)?/g).slice(0,3).map(Number);assert(!blue(channels)||channels.join()===look.accent.join(),names[i]+' is '+value+' on '+name);});
 });
});

test('plain checkboxes and sliders on a plugin page take the accent',async()=>{
 const markup='<main class="page"><input id="box" type="checkbox" checked><input id="dot" type="radio" checked><input id="range" type="range"></main>';
 await everyLook(markup,{},async(look,name)=>{
  for(const selector of ['#box','#dot','#range'])assert.deepEqual(rgb((await computed(selector,'accent-color'))[0]),look.accent,selector+' on '+name);
 });
});

test('the Velvetfin page: hints and an off row read, and its sliders take the accent',async()=>{
 const config=fs.readFileSync(path.join(root,'plugin/src/Jellyfin.Plugin.Velvetfin/Configuration/configPage.html'),'utf8').replace(/<script[\s\S]*?<\/script>/gi,'').replace(/^[\s\S]*?<body>|<\/body>[\s\S]*$/g,'');
 const rows='<li id="on"><label><input type="checkbox" checked><span>Continue Watching</span></label></li><li id="off" class="is-off"><label><input type="checkbox"><span>Released This Year</span></label></li>';
 await everyLook(config,{},async(look,name)=>{
  await page.evaluate(html=>{document.getElementById('mqRows').innerHTML=html;},rows);
  // Each ancestor's own background, from the page up, is what the text really sits on.
  const read=selector=>page.locator(selector).first().evaluate(node=>{let opacity=1;const fills=[];for(let at=node;at;at=at.parentElement){const style=getComputedStyle(at);opacity*=Number(style.opacity);fills.unshift(style.backgroundColor);}return {color:getComputedStyle(node).color,opacity,fills};});
  const hints=await page.locator('.mq-hint').count();
  assert(hints>=4,'the page has hints');
  for(const selector of ['.mq-hint','#off span','.mq-lede']){
   const {color,opacity,fills}=await read(selector),surface=fills.reduce((under,fill)=>over(fill,under),look.bg);
   const shown='rgba('+[...rgb(color),alpha(color)*opacity].join(', ')+')';
   assert(contrast(over(shown,surface),surface)>=4.5,selector+' contrast on '+name+' over '+surface+': '+shown);
  }
  assert.deepEqual(rgb((await computed('#mqCornerRadius','accent-color'))[0]),look.accent,'a slider on '+name);
  assert.deepEqual(rgb((await computed('#on input','accent-color'))[0]),look.accent,'a row box on '+name);
  assert.deepEqual(await computed('#off','opacity'),['0.75'],'disabled row on '+name);
  assert.deepEqual(await computed('#on','opacity'),['1'],'enabled row on '+name);
  const disabledSheetOpacity=await page.evaluate(css=>{
   const sheet=[...document.styleSheets].find(sheet=>sheet.ownerNode.textContent.replace(/\r\n?/g,'\n')===css.replace(/\r\n?/g,'\n'));
   sheet.disabled=true;
   try{return getComputedStyle(document.getElementById('off')).opacity;}
   finally{sheet.disabled=false;}
  },dashboard);
  assert.equal(disabledSheetOpacity,'0.5','disabled row keeps its native style with the dashboard sheet disabled, '+name);
 });
});

test('a dialog that fills the screen is square and solid, and one that does not keeps its glass',async()=>{
 const legacy=size=>'<div class="dialogContainer"><div id="'+size+'" class="focuscontainer dialog formDialog '+size+'"><div class="formDialogContent">Message</div></div></div>';
 const stockPaper=stockFile('node_modules.@mui.material.bundle.js').split('name:"MuiPaper",slot:"Root"')[1]?.split('name:"MuiPopover"')[0];
 assert.match(stockPaper,/borderRadius:t\.shape\.borderRadius/);
 assert.match(stockPaper,/boxShadow:"var\(--Paper-shadow\)"/);
 assert.match(stockPaper,/backgroundColor:\(t\.vars\|\|t\)\.palette\.background\.paper/);
 assert.match(stockPaper,/backgroundImage:"var\(--Paper-overlay\)"/);
 assert.match(stockFile('main.jellyfin.bundle.js'),/background:\{default:"#101010",paper:"#202020"\}/);
 const stockShadow='rgba(0, 0, 0, 0.2) 0px 5px 5px -3px, rgba(0, 0, 0, 0.14) 0px 8px 10px 1px, rgba(0, 0, 0, 0.12) 0px 3px 14px 2px';
 const stockOverlay='linear-gradient(rgba(255, 255, 255, 0.12), rgba(255, 255, 255, 0.12))';
 const paper=(id,slot,contents)=>'<div id="'+id+'" class="fixture-native-paper MuiPaper-root MuiPaper-rounded MuiPaper-elevation '+slot+'" style="--Paper-shadow:'+stockShadow+';--Paper-overlay:'+stockOverlay+'">'+contents+'</div>';
 const markup=legacy('dialog-fullscreen-lowres')+legacy('dialog-fixedSize')+legacy('dialog-fullscreen')+
  paper('mui','MuiDialog-paper MuiDialog-paperFullScreen','Message'+paper('nested-menu','MuiPopover-paper MuiMenu-paper','Menu'))+
  paper('normal','MuiDialog-paper','Message')+paper('popover','MuiPopover-paper','Popover')+paper('drawer','MuiDrawer-paper','Navigation');
 for(const order of ORDERS){
  await open(markup,{order,width:412,height:915,layout:'layout-mobile'});
  try{
   await page.evaluate(late=>{
    const style=document.createElement('style');
    style.textContent=':root,[data-theme="dark"]{--jf-palette-background-paper:#202020}'+
     '.fixture-native-paper{border-radius:4px;box-shadow:var(--Paper-shadow);background-color:var(--jf-palette-background-paper);background-image:var(--Paper-overlay)}'+
     '.fixture-native-paper:where(.MuiDialog-paperFullScreen){border-radius:0}';
    if(late)document.head.append(style);else document.head.firstElementChild.after(style);
   },order===ORDERS[1]);
   for(const background of BACKGROUNDS){
    await setLook('#e50914',background);
    const {raised}=expected('#e50914',background);
    for(const selector of ['#dialog-fullscreen-lowres','#dialog-fixedSize','#dialog-fullscreen','#mui']){
     const [corner,fill,blur,shadow,image]=await computed(selector,'border-top-left-radius','background-color','backdrop-filter','box-shadow','background-image');
     assert.equal(corner,'0px',selector+' is square, '+order);
     assert.equal(shadow,'none',selector+' casts nothing, '+order);
     assert.deepEqual([...rgb(fill),alpha(fill)],[...raised,1],selector+' is solid on '+background+', '+order);
     assert.equal(blur,'none',selector+' has no blur, '+order);
     assert.equal(image,'none',selector+' has no overlay, '+order);
    }
    const [menuCorner,menuFill,menuBlur,menuShadow]=await computed('#nested-menu','border-top-left-radius','background-color','backdrop-filter','box-shadow');
    assert.equal(menuCorner,'15.4px','a menu inside a fullscreen paper retains its own radius, '+order);
    assert.deepEqual([...rgb(menuFill),alpha(menuFill)],[...raised,0.86],'a nested menu retains its own glass fill, '+order);
    assert.notEqual(menuBlur,'none','a nested menu retains its blur, '+order);
    assert.equal(menuShadow,'rgba(0, 0, 0, 0.8) 0px 30px 80px -20px','a nested menu retains its own shadow, '+order);
   }
   const fullscreenPriorities=await page.evaluate(()=>{
    const rule=[...document.styleSheets].flatMap(sheet=>[...sheet.cssRules])
     .find(rule=>rule.selectorText==='html.mq-admin .MuiDialog-paperFullScreen');
    if(!rule)throw Error('Missing owning fullscreen dialog rule');
    return ['background-color','border-radius','box-shadow'].map(property=>rule.style.getPropertyPriority(property));
   });
   assert.deepEqual(fullscreenPriorities,['','',''],'the fullscreen paper uses the shared cascade for fill, corners and shadow, '+order);
   const proof=await page.evaluate(core=>{
    const sheet=[...document.styleSheets].find(sheet=>sheet.ownerNode.textContent.replace(/\r\n?/g,'\n')===core.replace(/\r\n?/g,'\n'));
    const tokens=['border-radius','box-shadow','background-color','background-image'];
    const styles=tokens.map(name=>[...(sheet?.cssRules||[])].find(rule=>rule.selectorText?.includes('.MuiMenu-paper')&&rule.style.getPropertyValue(name))?.style);
    if(styles.some(style=>!style))throw Error('Missing shared MUI paper paint');
    const priority=styles.map((style,index)=>style.getPropertyPriority(tokens[index]));
    const snapshot=()=>['nested-menu','normal','popover','drawer'].map(id=>{
     const style=getComputedStyle(document.getElementById(id));return [style.borderTopLeftRadius,style.boxShadow,style.backgroundColor,style.backgroundImage];
    });
    const styled=snapshot();
    const omitted=styles.map((style,index)=>{
     const declarations=style.cssText;
     style.removeProperty(tokens[index]);
     try{return snapshot();}finally{style.cssText=declarations;}
    });
    sheet.disabled=true;
    document.documentElement.classList.remove('mq-look-on','mq-admin');
    return {priority,styled,omitted,restored:snapshot()};
   },core);
   assert.deepEqual(proof.priority,['','','',''],'shared MUI paper paint uses normal priority, '+order);
   const ownedShadow='rgba(0, 0, 0, 0.8) 0px 30px 80px -20px';
   const raised=expected('#e50914',BACKGROUNDS.at(-1)).raised.join(', '),fill='rgba('+raised+', 0.86)';
   for(const [index,paint] of proof.styled.entries()){
    const [radius,shadow]=index===3?['14px',stockShadow]:['15.4px',ownedShadow];
    assert.deepEqual(paint,[radius,shadow,fill,'none'],order);
    assert.deepEqual(proof.omitted[0][index],['14px',shadow,fill,'none'],'admin card radius returns when paper radius is omitted, '+order);
    assert.deepEqual(proof.omitted[1][index],[radius,stockShadow,fill,'none'],'native elevation returns when paper shadow is omitted, '+order);
    assert.deepEqual(proof.omitted[2][index],[radius,shadow,'rgb('+raised+')','none'],'native opaque palette returns when paper fill is omitted, '+order);
    assert.deepEqual(proof.omitted[3][index],[radius,shadow,fill,stockOverlay],'the inline native overlay token returns when the image rule is omitted, '+order);
    assert.deepEqual(proof.restored[index],['4px',stockShadow,'rgb(32, 32, 32)',stockOverlay],'opt-out preserves the late native Paper styling, '+order);
   }
  }finally{await page.close();}
  // Stock's query covers a short screen too.
  await open(markup,{order,width:1440,height:700});
  try{
   await setLook('#e50914','graphite');
   assert.equal((await computed('#dialog-fullscreen-lowres','border-top-left-radius'))[0],'0px','a short screen counts, '+order);
  }finally{await page.close();}
  await open(markup,{order,width:1920,height:1080});
  try{
   await setLook('#e50914','graphite');
   const [corner,fill,blur,shadow]=await computed('#dialog-fullscreen-lowres','border-top-left-radius','background-color','backdrop-filter','box-shadow');
   assert.notEqual(corner,'0px','a small dialog on a big screen keeps its corners, '+order);
   assert(alpha(fill)<1,'and its glass, '+order);
   assert.notEqual(blur,'none','and its blur, '+order);
   assert.equal(shadow,'rgba(0, 0, 0, 0.8) 0px 30px 80px -20px','legacy glass shadow, '+order);
   const [muiCorner,muiFill,muiBorder,muiShadow]=await computed('#normal','border-top-left-radius','background-color','border-top-color','box-shadow');
   assert.notEqual(muiCorner,'0px','a MUI dialog too, '+order);
   assert.deepEqual([...rgb(muiFill),alpha(muiFill)],[...expected('#e50914','graphite').raised,0.86],'MUI glass fill, '+order);
   assert.deepEqual([...rgb(muiBorder),alpha(muiBorder)],[255,255,255,0.07],'MUI glass border, '+order);
   assert.equal(muiShadow,'rgba(0, 0, 0, 0.8) 0px 30px 80px -20px','MUI glass shadow, '+order);
  }finally{await page.close();}
 }
});

test('headings match the section titles at stock sizes, cards and fields take the corners, and a filter chip stays neutral',async()=>{
 const markup='<main class="page"><h2 id="title" class="sectionTitle">Users</h2><h1 id="h1" class="MuiTypography-root MuiTypography-h1">Transcoding</h1><div id="h3" class="MuiTypography-root MuiTypography-h3">Encoding</div><h3 id="plain">Rows</h3><a id="section" class="MuiButton-root MuiButton-text MuiButton-textInherit" href="#a">Server</a><div id="card" class="MuiPaper-root MuiPaper-rounded">Card</div><input id="field" class="emby-input"><span id="chip" class="MuiChip-root MuiChip-filled MuiChip-colorDefault MuiChip-clickable">All</span><span id="on" class="MuiChip-root MuiChip-filled MuiChip-colorPrimary">Installed</span><p id="rest">rest</p></main><ul class="MuiList-root"><li class="MuiListItem-root"><div class="MuiListItemText-root"><h3 id="task" class="MuiTypography-root MuiTypography-h3">Clean Cache Directory</h3><p class="MuiTypography-root MuiTypography-body2 MuiListItemText-secondary">Last ran 2 hours ago</p></div></li><li class="MuiListItem-root"><div class="MuiListItemText-root"><h3 id="log" class="MuiTypography-root MuiTypography-h3 MuiListItemText-primary">log_20261107.log</h3></div></li></ul><div class="listItem"><div class="listItemBody"><h3 id="row" class="listItemBodyText">/media/movies</h3></div></div><style>.MuiChip-colorPrimary{background-color:var(--jf-palette-primary-main)}</style>';
 await everyLook(markup,{},async(look,name)=>{
  if(!await page.locator('style[data-native-hover]').count())await page.evaluate(css=>{const style=document.createElement('style');style.dataset.nativeHover='';style.textContent=css;document.head.append(style);},'.MuiChip-root.MuiChip-clickable:hover{background-color:rgba(255,255,255,.3)}');
  await page.hover('#rest');
  const sizes=()=>page.evaluate(()=>[...document.querySelectorAll('main > *')].map(node=>getComputedStyle(node).fontSize).join());
  const size=await sizes();
  await page.evaluate(()=>document.documentElement.classList.remove('mq-admin'));
  assert.equal(await sizes(),size,'every size stays stock on '+name);
  await page.evaluate(()=>document.documentElement.classList.add('mq-admin'));
  const [color,weight]=await computed('#title','color','font-weight');
  for(const selector of ['#h1','#h3','#plain']){
   const [c,w,s,size]=await computed(selector,'color','font-weight','letter-spacing','font-size');
   assert.deepEqual([c,w],[color,weight],selector+' on '+name);
   assert.equal(Math.round(parseFloat(s)/parseFloat(size)*1000),-15,selector+' tracking on '+name);
  }
  // A list's rows keep stock's weight and tracking, even where stock writes them as headings: Scheduled Tasks, Logs, a library's folders.
  for(const selector of ['#task','#log','#row']){
   const [w,s]=await computed(selector,'font-weight','letter-spacing');
   assert.deepEqual([w,s],['400','normal'],selector+' stays a list row on '+name);
  }
  assert.deepEqual(rgb((await computed('#section','color'))[0]),triple(TEXT),'a section link reads as a heading on '+name);
  assert.equal((await computed('#card','border-top-left-radius'))[0],'14px',name);
  assert.equal((await computed('#field','border-top-left-radius'))[0],'8.4px',name);
  const [chip]=await computed('#chip','background-color');
  assert.deepEqual([...rgb(chip),alpha(chip)],[...triple(TEXT),0.12],'an unselected filter is neutral on '+name);
  await page.hover('#chip');
  const [hovered]=await computed('#chip','background-color');
  assert.deepEqual([...rgb(hovered),alpha(hovered)],[...triple(TEXT),0.2],'an unselected filter keeps its hover tint on '+name);
  await page.hover('#rest');
  assert.deepEqual(rgb((await computed('#on','background-color'))[0]),look.accent,'a selected one keeps the accent on '+name);
 });
});

test('a row of tabs too wide for a phone scrolls to its last tab, and one that fits does not move',async()=>{
 // MUI's own rules for a row of tabs that does not scroll, as the real user pages have them: it writes overflow on the element too.
 const tabs=labels=>'<div class="MuiTabs-root"><div class="MuiTabs-scroller MuiTabs-fixed" style="overflow:hidden;margin-bottom:0"><div class="MuiTabs-list" role="tablist" style="display:flex">'+labels.map(label=>'<button class="MuiButtonBase-root MuiTab-root" role="tab" style="min-width:90px;padding:12px 16px;flex-shrink:0">'+label+'</button>').join('')+'</div></div></div>';
 const markup='<style>.MuiTabs-fixed{overflow-x:hidden;width:100%;position:relative;white-space:nowrap}</style><main class="page" style="padding:0 16px"><div id="wide">'+tabs(['Profile','Access','Parental Control','Password','Another tab'])+'</div><div id="fits">'+tabs(['One','Two'])+'</div></main>';
 for(const order of ORDERS){
  await open(markup,{order,width:412,height:915,layout:'layout-mobile'});
  try{
   const read=selector=>page.locator(selector+' .MuiTabs-fixed').evaluate(node=>{node.scrollLeft=1e4;const last=node.querySelector('[role=tab]:last-child').getBoundingClientRect(),box=node.getBoundingClientRect();const style=getComputedStyle(node);return {overflowX:style.overflowX,overflowY:style.overflowY,reached:last.right<=box.right+1,moved:node.scrollLeft};});
   const wide=await read('#wide');
   assert.deepEqual([wide.overflowX,wide.overflowY],['auto','hidden'],order);
   assert(wide.reached&&wide.moved>0,'the last tab can be reached, '+order+' '+JSON.stringify(wide));
   assert.equal((await read('#fits')).moved,0,'a row that fits stays put, '+order);
  }finally{await page.close();}
 }
});

test('native dark warning avatars read with the look off without recolouring badges, alerts or other themes',async()=>{
 const markup='<div id="warning" class="MuiAvatar-root" style="background:var(--jf-palette-warning-main)"><svg style="color:white" width="24" height="24"><path fill="currentColor" d="M2 2h20v20H2z"></path></svg></div><span id="badge" class="MuiChip-root MuiChip-colorWarning">Warning</span><div id="alert" class="MuiAlert-root MuiAlert-colorWarning">Warning</div>';
 for(const order of ORDERS){
  await open(markup,{order});
  try{
   await page.evaluate(source=>{document.documentElement.classList.remove('mq-admin','mq-look-on');for(const sheet of document.styleSheets)if(sheet.ownerNode.textContent.replace(/\r\n?/g,'\n')===source.replace(/\r\n?/g,'\n'))sheet.disabled=true;},core);
   const [fill]=await computed('#warning','background-color');const [ink]=await computed('#warning svg','color');assert(contrast(rgb(ink),rgb(fill))>=3,'native dark warning glyph is unreadable');
   assert.deepEqual(rgb((await computed('#badge','background-color'))[0]),[255,167,38]);assert.deepEqual(rgb((await computed('#alert','background-color'))[0]),[25,18,7]);
   await page.evaluate(()=>document.documentElement.dataset.theme='light');assert.deepEqual(rgb((await computed('#warning','background-color'))[0]),[255,167,38],'another native theme was recoloured');
  }finally{await page.close();}
 }
});

test('native dark information avatars read with the look off while badges, alerts and other themes keep their palette',async()=>{
 const markup='<div id="info" class="MuiAvatar-root"><svg style="color:white" width="24" height="24"><path fill="currentColor" d="M2 2h20v20H2z"></path></svg></div><span id="badge" class="MuiChip-root MuiChip-colorInfo">Information</span><div id="alert" class="MuiAlert-root MuiAlert-colorInfo">Information</div>';
 for(const order of ORDERS){
  await open(markup,{order});
  try{
   await page.evaluate(source=>{document.documentElement.classList.remove('mq-admin','mq-look-on');for(const sheet of document.styleSheets)if(sheet.ownerNode.textContent.replace(/\r\n?/g,'\n')===source.replace(/\r\n?/g,'\n'))sheet.disabled=true;},core);
   const [fill]=await computed('#info','background-color');
   for(const ink of [[255,255,255],[0,0,0]])assert(contrast(ink,rgb(fill))>=3,'native information avatar glyph is unreadable on '+fill);
   assert.deepEqual(rgb((await computed('#badge','background-color'))[0]),[41,182,246],'information badge keeps its native fill');
   assert.deepEqual(rgb((await computed('#alert','background-color'))[0]),[7,19,24],'information alert keeps its native fill');
   for(const theme of ['light','blue-radiance','purple-haze','wmc','appletv']){
    await page.evaluate(theme=>document.documentElement.dataset.theme=theme,theme);
    assert.deepEqual(rgb((await computed('#info','background-color'))[0]),[41,182,246],theme+' is not recoloured');
   }
  }finally{await page.close();}
 }
});

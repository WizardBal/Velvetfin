const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
process.env.PLAYWRIGHT_BROWSERS_PATH=path.resolve(__dirname,'../../.test-results/playwright-browsers');
const {chromium}=require('../../tools/test-deps/node_modules/playwright'),root=path.resolve(__dirname,'../..');
const {card:libraryCard}=require('../../tools/fixtures/jellyfin/library-card.cjs');
const {nativeFiles}=require('../../tools/browser/f14-search-inputs.cjs');
async function assertNativeBannerPadder(page,home){
 const native=nativeFiles(root).main;
 const source=fs.readFileSync(path.join(root,native),'utf8');
 const banner=source.match(/(?<![^{}])\.cardPadder-banner\{[^{}]*padding-bottom:18\.5%[^{}]*\}/)?.[0];
 assert(banner,'retained Jellyfin banner rule supplies the stock aspect ratio');
 const widthRules=[...source.matchAll(/(?:^|\})(\.backdropCard,\.bannerCard\{width:100%\})|@media\((min-width:[^()]+)\)\{[^@]*?(\.bannerCard\{width:[\d.]+%\})/g)]
  .map(([,base,media,rule])=>base??`@media(${media}){${rule}}`);
 assert.equal(widthRules.length,4,'retained Jellyfin Banner sizes include all three media breakpoints');
 const stock=await page.addStyleTag({content:[banner,...widthRules].join('\n')});
 try{
  await page.setViewportSize({width:1440,height:900});
  const proof=await page.evaluate(home=>{
   const library=document.querySelector('.mqh-library-page'),card=library.querySelector('.card');
   const root=document.documentElement;
   root.dataset.mqSizeLibrary='small';
   root.style.setProperty('--mq-cols-library','var(--mq-cols-small)');
   const padder=card.querySelector('.cardPadder');
   card.classList.replace('portraitCard','bannerCard');
   padder.classList.replace('cardPadder-portrait','cardPadder-banner');
   const owned=[...home.sheet.cssRules].find(rule=>rule.selectorText?.includes('.mqh-library-page')&&
    padder.matches(rule.selectorText)&&rule.style.getPropertyValue('padding-block-end'));
   const read=()=>parseFloat(getComputedStyle(padder).paddingBottom)/padder.getBoundingClientRect().width;
   const enhanced=read(),priority=owned.style.getPropertyPriority('padding-block-end');
   const widthRule=[...home.sheet.cssRules].find(rule=>rule.selectorText?.includes('[data-mq-size-library]')&&
    card.matches(rule.selectorText)&&rule.style.getPropertyValue('inline-size'));
   const readWidth=()=>{
    const grid=card.parentElement,style=getComputedStyle(grid);
    const content=grid.clientWidth-parseFloat(style.paddingLeft)-parseFloat(style.paddingRight);
    return card.getBoundingClientRect().width/content;
   };
   const widthPriority=widthRule.style.getPropertyPriority('inline-size'),widthValue=widthRule.style.getPropertyValue('inline-size');
   const width=readWidth(),columns=parseFloat(getComputedStyle(root).getPropertyValue('--mq-library-columns'));
   widthRule.style.removeProperty('inline-size');
   const omittedWidth=readWidth();
   widthRule.style.setProperty('inline-size',widthValue,widthPriority);
   const restoredWidth=readWidth();
   const padding=owned.style.getPropertyValue('padding-block-end');
   owned.style.removeProperty('padding-block-end');
   const omitted=read();
   owned.style.setProperty('padding-block-end',padding,priority);
   const restored=read();
   const grid=card.parentElement;
   grid.style.height='600px';
   grid.style.writingMode='vertical-rl';
   const gridStyle=getComputedStyle(grid);
   const gridInline=grid.clientHeight-parseFloat(gridStyle.paddingTop)-parseFloat(gridStyle.paddingBottom);
   const rotatedCard=card.getBoundingClientRect(),rotatedPadder=padder.getBoundingClientRect();
   const rotated={column:rotatedCard.height/gridInline,poster:parseFloat(getComputedStyle(padder).paddingLeft)/rotatedPadder.height};
   grid.style.removeProperty('writing-mode');
   grid.style.removeProperty('height');
   library.classList.remove('mqh-library-page');
   const off=read();
   const offWidth=readWidth();
   library.classList.add('mqh-library-page');
   delete root.dataset.mqSizeLibrary;
   const mediumWidth=readWidth();
   root.dataset.mqSizeLibrary='small';
   card.dataset.type='Person';
   const nonVideo=read(),nonVideoWidth=readWidth();
   card.dataset.type='Movie';
   root.classList.add('layout-tv');
   const tvWidth=readWidth();
   root.classList.remove('layout-tv');
   delete root.dataset.mqSizeLibrary;
   return {enhanced,priority,omitted,restored,off,nonVideo,inline:padder.style.paddingBlockEnd||padder.style.paddingBottom,rotated,
    width,columns,widthPriority,omittedWidth,restoredWidth,offWidth,mediumWidth,nonVideoWidth,tvWidth,inlineWidth:card.style.inlineSize||card.style.width};
  },home);
  assert.equal(proof.priority,'','native video Banner sizing uses normal priority');
  const near=(value,expected)=>Math.abs(value-expected)<.002;
  assert(near(proof.enhanced,1.5)&&near(proof.restored,1.5));
  assert([proof.omitted,proof.off,proof.nonVideo].every(value=>near(value,.185)));
  assert.equal(proof.inline,'');
  assert.equal(proof.widthPriority,'','native video Banner width uses normal priority');
  assert(proof.columns>3&&near(proof.width,1/proof.columns)&&near(proof.restoredWidth,proof.width),JSON.stringify(proof));
  assert(near(proof.rotated.column,1/proof.columns)&&near(proof.rotated.poster,1.5),
   'native column and poster ratio follow the inline and block axes: '+JSON.stringify(proof.rotated));
  assert([proof.omittedWidth,proof.offWidth,proof.mediumWidth].every(value=>near(value,1/3)),JSON.stringify(proof));
  assert([proof.nonVideoWidth,proof.tvWidth].every(value=>near(value,1/3)),'non-video and TV cards retain native width with a saved size');
  assert.equal(proof.inlineWidth,'');
 }finally{await stock.evaluate(node=>node.remove());}
}
async function assertAlphabetPickerGutter(page,home){
 const native=nativeFiles(root).main;
 const source=fs.readFileSync(path.join(root,native),'utf8');
 const rules=source.match(/(?<![^{}])\[dir=(?:ltr|rtl)\] \.padded-right-withalphapicker\{[^{}]+\}/g);
 assert(rules?.some(rule=>rule.startsWith('[dir=ltr]'))&&rules.some(rule=>rule.startsWith('[dir=rtl]')),
  'retained Jellyfin alpha-picker gutters are present in both directions');
 await page.setViewportSize({width:1440,height:900});
 const stock=await page.addStyleTag({content:rules.join('\n')});
 try{
  for(const direction of ['ltr','rtl']){
   const proof=await page.evaluate(({home,direction})=>{
    const html=document.documentElement,library=document.querySelector('.mqh-library-page'),grid=library.querySelector('.vertical-wrap');
    html.dir=direction;
    html.classList.add('layout-desktop');
    grid.classList.add('itemsContainer','padded-right-withalphapicker');
    const owned=[...home.sheet.cssRules].find(rule=>rule.selectorText?.endsWith('.padded-right-withalphapicker')&&
     grid.matches(rule.selectorText)&&rule.style.getPropertyValue('padding-inline-end'));
    const read=()=>{const style=getComputedStyle(grid);return [parseFloat(style.paddingInlineStart),parseFloat(style.paddingInlineEnd)];};
    const reference=getComputedStyle(grid.parentElement);
    const nativeWidth=(grid.parentElement.clientWidth-parseFloat(reference.paddingLeft)-parseFloat(reference.paddingRight))*.075;
    const baseline=read(),priority=owned.style.getPropertyPriority('padding-inline-end');
    const restore=owned.style.getPropertyValue('padding-inline-end');
    owned.style.removeProperty('padding-inline-end');
    const omitted=read();
    owned.style.setProperty('padding-inline-end',restore,priority);
    const restored=read();
    grid.style.setProperty('--mqh-safe-inline-end','72px');
    const safeArea=read();
    grid.style.removeProperty('--mqh-safe-inline-end');
    library.classList.remove('mqh-library-page');
    const stockOnly=read();
    library.classList.add('mqh-library-page');
    return {baseline,priority,nativeWidth,omitted,restored,safeArea,stockOnly};
   },{home,direction});
   assert.equal(proof.priority,'',direction+' uses normal alpha-picker gutter priority');
   assert.deepEqual(proof.baseline,[0,56]);
   assert(Math.abs(proof.omitted[1]-proof.nativeWidth)<.2&&proof.omitted[0]===0,direction+' recovers the stock 7.5% end gutter');
   assert.deepEqual(proof.restored,proof.baseline);
   assert.deepEqual(proof.safeArea,[0,72]);
   assert.deepEqual(proof.stockOnly,proof.omitted);
  }
 }finally{await stock.evaluate(node=>node.remove());}
}
async function assertHomeRowSizes(page){
 await page.setViewportSize({width:1440,height:900});
 const sizes=await page.evaluate(()=>{
  const root=document.documentElement,track=document.querySelector('.mqh-row .mqh-track');
  const width=()=>track.firstElementChild.getBoundingClientRect().width;
  const select=size=>{
   root.dataset.mqSizeHome=size;
   root.style.setProperty('--mq-cols-home','var(--mq-cols-'+size+')');
   return width();
  };
  const defaultWidth=width(),small=select('small'),large=select('x-large');
  track.classList.add('mqh-svc-tiles');
  const services=width();
  track.classList.remove('mqh-svc-tiles');
  root.classList.add('layout-tv');
  const tv=width();
  delete root.dataset.mqSizeHome;
  const tvDefault=width();
  root.classList.remove('layout-tv');
  root.style.removeProperty('--mq-cols-home');
  return {defaultWidth,small,large,services,tv,tvDefault};
 });
 assert(sizes.small<sizes.defaultWidth&&sizes.large>sizes.defaultWidth,'Home settings resize the owned row in both directions');
 assert.equal(sizes.services,sizes.defaultWidth,'the Home size setting leaves Services tiles at their default width');
 assert.equal(sizes.tv,sizes.tvDefault,'TV keeps its default column sizing');
}
async function main(){
 const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage();
  await page.setContent(`<!doctype html><html><body><div class="mqh-library-page"><div class="library-content"><div class="vertical-wrap">${libraryCard('movie','Movie')}</div><div class="alpha-picker" aria-label="Alphabet picker"></div></div></div><div class="mqh-root"><div class="mqh-row mqh-row--poster"><div class="mqh-track"><div class="mqh-card"></div></div></div></div></body></html>`);
  await page.addStyleTag({content:fs.readFileSync(path.join(root,'tools/fixtures/jellyfin/card.css'),'utf8')});
  const home=await page.addStyleTag({content:fs.readFileSync(path.join(root,'plugin/src/Jellyfin.Plugin.Velvetfin/Assets/home.css'),'utf8')});
  await page.addStyleTag({content:'body{margin:0}.library-content{display:flex;padding:0 max(3.3vw,16px)}.vertical-wrap{flex:1;min-width:0}.alpha-picker{width:24px;flex:none}'});
  await assertHomeRowSizes(page);
  for(const [width,xl] of [[320,2],[699,2],[700,3],[899,3],[900,4],[1199,4],[1200,5],[1599,5],[1600,5],[2199,5],[2200,6],[2600,6]]){
   await page.setViewportSize({width,height:900});
   const result=await page.evaluate(()=>{const root=document.documentElement,card=document.querySelector('.vertical-wrap .card'),row=card.parentElement,home=document.querySelector('.mqh-track .mqh-card'),sizes={};root.dataset.mqSizeHome='x-large';root.style.setProperty('--mq-cols-home','var(--mq-cols-x-large)');for(const size of ['small','medium','large','x-large']){if(size==='medium')delete root.dataset.mqSizeLibrary;else root.dataset.mqSizeLibrary=size;root.style.setProperty('--mq-cols-library','var(--mq-cols-'+size+')');const width=card.getBoundingClientRect().width;sizes[size]={width,columns:parseFloat(getComputedStyle(root).getPropertyValue('--mq-library-columns'))||0};}return {sizes,row:row.getBoundingClientRect().width,home:home.getBoundingClientRect().width};});
   const s=result.sizes;assert.equal(s['x-large'].columns,xl,`XL columns at ${width}`);
   assert(s.small.width<=s.medium.width+0.1&&s.medium.width<=s.large.width+0.1&&s.large.width<=s['x-large'].width+0.1,`size ordering at ${width}: ${JSON.stringify(s)}`);
   for(const size of ['small','large','x-large'])assert(Math.abs(s[size].width*s[size].columns-result.row)<0.5,`row fill at ${width} ${size}`);
   if(width>=1200)assert(s['x-large'].width/result.home>=0.75&&s['x-large'].width/result.home<=1.25,`Home XL comparison at ${width}: ${JSON.stringify(result)}`);
  }
  await assertAlphabetPickerGutter(page,home);
  await assertNativeBannerPadder(page,home);
  console.log('PASS: responsive native library size boundaries and Home XL scale');
 }finally{await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});

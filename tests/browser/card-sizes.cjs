/* Actual CSS geometry for per-person card sizes, including native card fixtures. */
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../..'),assets=path.join(root,'plugin/src/Jellyfin.Plugin.Velvetfin/Assets');
process.env.PLAYWRIGHT_BROWSERS_PATH=path.join(root,'.test-results/playwright-browsers');
const {chromium,firefox,webkit}=require('../../tools/test-deps/node_modules/playwright');
const engine=process.argv[2]||'chromium';
const css=['tools/fixtures/jellyfin/card.css','plugin/src/Jellyfin.Plugin.Velvetfin/Assets/home.css','plugin/src/Jellyfin.Plugin.Velvetfin/Assets/browse.css','plugin/src/Jellyfin.Plugin.Velvetfin/Assets/theme-core.css','plugin/src/Jellyfin.Plugin.Velvetfin/Assets/details.css'].map(f=>fs.readFileSync(path.join(root,f),'utf8')).join('\n');
let js=fs.readFileSync(require('../../tools/test_assets.cjs').assetPath('velvetfin.js',__filename),'utf8');js=require('../../tools/source-fixture.cjs').injectRuntimeExports(js, 'window.cardSizePrefs=Prefs;', {truncate:true});
const cards=(klass,kind)=>Array.from({length:40},()=>`<div class="card ${klass}" data-type="${kind}"><div class="cardBox"><div class="cardScalable"><div class="cardPadder cardPadder-${klass==='portraitCard'?'portrait':'backdrop'}"></div></div></div></div>`).join('');
const html=`<!doctype html><html class="layout-desktop"><head><style>${css}</style><style>html,body{margin:0;width:100%}.test-area{width:calc(100% - 32px);margin-inline:auto}.mqh-row .mqh-card{height:25px}.mqh-grid .mqh-card{height:25px}.card{height:25px}</style><script id="velvetfin-config" type="application/json">{"home":true,"theme":true}</script></head><body>
<section class="test-area mqh-root" id="home"><div class="mqh-row"><div class="mqh-track">${'<div class="mqh-card"></div>'.repeat(16)}</div></div></section>
<section class="test-area mqh-root" id="browse"><div class="mqh-grid">${'<div class="mqh-card"></div>'.repeat(40)}</div></section>
<section class="test-area libraryPage mqh-library-page" id="library"><div class="itemsContainer vertical-wrap">${cards('portraitCard','Movie')}</div></section>
<section class="test-area libraryPage mqh-library-page" id="mixed-library"><div class="itemsContainer vertical-wrap">${['Series','Season','Episode','Video','Trailer','MusicVideo'].map(kind=>cards('portraitCard',kind)).join('')}</div></section>
<section class="test-area mq-detail-layout" id="itemDetailPage"><div class="mq-detail-episodes"><div class="verticalSection"><div id="seasons" class="itemsContainer">${cards('portraitCard','Season')}</div><div id="episodes" class="itemsContainer">${cards('backdropCard','Episode')}</div></div></div></section>
<script>window.ApiClient={serverId:()=>"server",getCurrentUserId:()=>"viewer",getUrl:p=>p};</script><script>${js}</script></body></html>`;
async function main(){
 const browser=await ({chromium,firefox,webkit}[engine]).launch({headless:true});let checks=0;
 try{for(const width of [320,390,768,1440,2560])for(const dir of ['ltr','rtl']){
  const page=await browser.newPage({viewport:{width,height:900}});await page.route('**/*',route=>route.fulfill({status:200,contentType:'text/html',body:html}));await page.goto('https://card-size.test/');
  await page.evaluate(dir=>document.documentElement.dir=dir,dir);
  const sample=async (key,value)=>page.evaluate(({key,value})=>{
   const p=window.cardSizePrefs;p.values=p.blank();p.unconfirmed=false;p.loadedScope=p.themeScope=p.scope();p.loadedFor='viewer';if(key)p.values.cardSizes[key]=value;p.apply();
   const one=s=>{const x=document.querySelector(s).getBoundingClientRect();return {width:x.width,left:x.left,right:x.right};};
   const row=s=>{const container=document.querySelector(s),style=getComputedStyle(container),box=container.getBoundingClientRect(),rects=[...container.children].map(child=>child.getBoundingClientRect()),top=rects[0].top,first=rects.filter(rect=>Math.abs(rect.top-top)<1);return {full:rects.some(rect=>rect.top>top+1),count:first.length,left:Math.min(...first.map(rect=>rect.left))-(box.left+parseFloat(style.borderLeftWidth)+parseFloat(style.paddingLeft)),right:(box.right-parseFloat(style.borderRightWidth)-parseFloat(style.paddingRight))-Math.max(...first.map(rect=>rect.right))};};
   const ratio=s=>{const box=document.querySelector(s).getBoundingClientRect();return box.height/box.width;};
   return {home:one('#home .mqh-card'),browse:one('#browse .mqh-card'),library:one('#library .card'),seasons:one('#seasons .card'),episodes:one('#episodes .card'),ratios:{library:ratio('#library .cardPadder'),mixed:[...document.querySelectorAll('#mixed-library .card')].filter((_,i)=>i%40===0).map(card=>{const box=card.querySelector('.cardPadder').getBoundingClientRect();return box.height/box.width;}),seasons:ratio('#seasons .cardPadder'),episodes:ratio('#episodes .cardPadder')},rows:{browse:row('#browse .mqh-grid'),library:row('#library .itemsContainer'),seasons:row('#seasons'),episodes:row('#episodes')},viewport:innerWidth,scroll:document.documentElement.scrollWidth};
  },{key,value});
  const baseline=await sample(null,null);
  for(const key of ['home','browse','library','seasons','episodes']){
   const small=await sample(key,'small'),medium=await sample(key,'medium'),large=await sample(key,'large');
   for(const other of ['home','browse','library','seasons','episodes'])if(other!==key){assert(Math.abs(small[other].width-baseline[other].width)<0.1,`${engine}/${width}/${dir} ${key} changed ${other}`);assert(Math.abs(large[other].width-baseline[other].width)<0.1,`${engine}/${width}/${dir} ${key} changed ${other}`);checks+=2;}
   assert(Math.abs(medium[key].width-baseline[key].width)<0.1,`${engine}/${width}/${dir} ${key} medium differs from default`);
   assert(small[key].width<=medium[key].width+0.1,`${engine}/${width}/${dir} ${key} small exceeds medium: ${small[key].width} ${medium[key].width}`);
   assert(large[key].width>=medium[key].width-0.1,`${engine}/${width}/${dir} ${key} large below medium: ${large[key].width} ${medium[key].width}`);
   for(const s of [small,medium,large]){
    assert(Math.abs(s.ratios.library-1.5)<0.01,`${engine}/${width}/${dir} library poster ratio ${s.ratios.library}`);
    assert(s.ratios.mixed.every(ratio=>Math.abs(ratio-1.5)<0.01),`${engine}/${width}/${dir} mixed library ratios ${s.ratios.mixed}`);
    assert(Math.abs(s.ratios.seasons-1.5)<0.01&&Math.abs(s.ratios.episodes-0.5625)<0.01,`${engine}/${width}/${dir} detail card geometry changed`);
    assert(s[key].width>0&&s[key].width<=width,`${engine}/${width}/${dir} ${key} invalid width`);assert(s.scroll<=width+1,`${engine}/${width}/${dir} ${key} horizontal overflow ${s.scroll}`);checks+=2;
    if(key!=='home'){const row=s.rows[key];assert(row.full,`${engine}/${width}/${dir} ${key} fixture has no completed row`);assert(Math.abs(row.left)<=2&&Math.abs(row.right)<=2,`${engine}/${width}/${dir} ${key} row edges leave gaps: ${JSON.stringify(row)}`);checks+=2;}
   }checks+=3;
  }
  await page.close();
 }}finally{await browser.close();}
 console.log(`${engine}: ${checks} card-size geometry checks passed`);
}
main().catch(err=>{console.error(err);process.exitCode=1;});

/* B.5/B.6 isolated browser regression: production Hero renderer and CSS.
 * This does not stand in for the installed-native journey or screenshot review. */
'use strict';
const mutationFixture = require('./mutation-fixture.cjs');
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto'), assert = require('node:assert/strict');
const root = path.resolve(__dirname, '../..'), assets = path.join(root, 'plugin/src/Jellyfin.Plugin.Velvetfin/Assets');
process.env.PLAYWRIGHT_BROWSERS_PATH = path.join(root, '.test-results/playwright-browsers');
require('./offline_launch.cjs');
const engines = require('../test-deps/node_modules/playwright');
const testAssets=require('../test_assets.cjs');
const jsFile = testAssets.assetPath('velvetfin.js',__filename), customizeFile = testAssets.assetPath('customize.js',__filename), cssFile = process.env.VELVETFIN_GEOMETRY_CSS || testAssets.assetPath('home.css',__filename), customizeCssFile = testAssets.assetPath('customize.css',__filename);
const themeBuilderFile = path.join(root, 'plugin/src/Jellyfin.Plugin.Velvetfin/Web/ThemeCssBuilder.cs');
const themeBuilder = fs.readFileSync(themeBuilderFile, 'utf8');
const dimMatch = themeBuilder.match(/yield return \("--mq-dim-rgb", "(\d+ \d+ \d+)"\)/);
assert(dimMatch, 'production dim token unavailable');
const defaultDim = dimMatch[1];
const input = fs.readFileSync(jsFile, 'utf8'), marker = require('../source-fixture.cjs').wiringBoundary(input).at;
assert(marker > 0, 'production fixture export boundary missing');
const source = mutationFixture.hero(input,marker);
const sha = data => crypto.createHash('sha256').update(data).digest('hex');
const html = '<!doctype html><html class="layout-desktop"><head><style>:root{--mq-bg-rgb:11 12 15;--mq-raised-rgb:30 32 36;--mq-text-rgb:245 245 247;--mq-dim-rgb:180 180 190;--mq-accent-rgb:255 0 100;--mq-font:Arial}body{margin:0}*,*::before,*::after{box-sizing:border-box}</style><link rel="stylesheet" href="/home.css"><link rel="stylesheet" href="/customize.css"><script id="velvetfin-config" type="application/json">{"home":false,"theme":true,"heroSeconds":0}</script></head><body><main id="homeTab"></main><script>window.ApiClient={serverId:()=>"server",getCurrentUserId:()=>"viewer",getUrl:p=>location.origin+"/"+p};</script><script src="/customize.js"></script><script src="/velvetfin.js"></script></body></html>';
async function run(engine, scope='all', writeReceipt=true) {
 const results = [], failures = []; let browserVersion;
  // proves: VF-0468, VF-0469
  for (const config of (scope === 'contrast' ? [{width:1366,height:768,dir:'ltr',font:16}] : [{width:1366,height:768,dir:'ltr',font:16},{width:1366,height:768,dir:'rtl',font:16},{width:375,height:900,dir:'ltr',font:16},{width:375,height:900,dir:'rtl',font:32}])) {
   const browser = await engines[engine].launch({headless:true}); let primaryError;
   try {
   const version=browser.version();if(browserVersion===undefined)browserVersion=version;else assert.equal(version,browserVersion,'browser version changed between geometry configurations');
   const context = await browser.newContext({viewport:{width:config.width,height:config.height}, reducedMotion:'reduce'}), page = await context.newPage(), errors=[];
   page.on('pageerror', e => errors.push(String(e)));
   await context.route('**/*', route => { const u = new URL(route.request().url()); if (u.origin !== 'https://geometry.test') return route.abort(); if (u.pathname === '/') return route.fulfill({contentType:'text/html',body:html}); if (u.pathname === '/home.css') return route.fulfill({contentType:'text/css',body:fs.readFileSync(cssFile,'utf8')}); if (u.pathname === '/customize.css') return route.fulfill({contentType:'text/css',body:fs.readFileSync(customizeCssFile,'utf8')}); if (u.pathname === '/customize.js') return route.fulfill({contentType:'text/javascript',body:fs.readFileSync(customizeFile,'utf8')}); if (u.pathname === '/velvetfin.js') return route.fulfill({contentType:'text/javascript',body:source}); return route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="800" height="450"/>'}); });
   await page.goto('https://geometry.test/');
   for (const field of scope === 'contrast' ? [] : ['Name','Genres','Overview']) {
    const result = await page.evaluate(async ({config,field}) => {
     document.documentElement.dir=config.dir; document.documentElement.style.fontSize=config.font+'px';
     if (window.testHero) window.testHero.destroy(); document.getElementById('homeTab').replaceChildren();
     const r=window.geometryReview; r.Prefs.values=r.Prefs.blank(); const root=r.el('div',{class:'mqh-root'}); root.style.setProperty('--mqh-top','0px'); document.getElementById('homeTab').append(root);
     const hero=new r.Hero(root); root.append(hero.node); window.testHero=hero;
     const controls = hero.node.querySelector('.mqh-hero-controls');
     const pause = controls.querySelector('.mqh-hero-pause');
     pause.focus();
     const loadingControls = {height:controls.getBoundingClientRect().height,
      visibility:getComputedStyle(pause).visibility, focusable:document.activeElement===pause};
     const long='Z'.repeat(120), item={Id:'geometry',Name:'Short title',Type:'Movie',BackdropImageTags:['art'],ProductionYear:2000,OfficialRating:'NC-17',RunTimeTicks:600000000,Genres:['Drama'],Overview:'Short overview.',UserData:{}};
     item[field]=field==='Genres'?[long]:long; hero.render([item]);
     await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
     const slide=hero.node.querySelector('.mqh-slide.is-active'), body=slide.querySelector('.mqh-slide-body'), target=slide.querySelector(field==='Name'?'.mqh-title-text':field==='Genres'?(config.width<700?'.mqh-genres span':'.mqh-meta span:nth-last-child(1)'):'.mqh-overview');
     const box=n=>{const b=n.getBoundingClientRect();return {left:b.left,right:b.right,top:b.top,bottom:b.bottom,width:b.width,height:b.height}};
     const visible=n=>{const s=getComputedStyle(n), b=box(n);return s.display!=='none'&&s.visibility!=='hidden'&&b.width>0&&b.height>0};
     const buttons=Array.from(slide.querySelectorAll('.mqh-actions button')).filter(visible); const targetVisible=visible(target); const bodyBox=box(body), heroBox=box(hero.node), targetBox=box(target);
     const checks=[]; if (targetVisible) { if(targetBox.left<bodyBox.left-1||targetBox.right>bodyBox.right+1) checks.push('target-outside-body'); if(target.scrollWidth>target.clientWidth+1 && getComputedStyle(target).textOverflow!=='ellipsis' && getComputedStyle(target).webkitLineClamp==='none') checks.push('target-inline-clipped'); }
     if(loadingControls.visibility!=='hidden'||loadingControls.focusable||loadingControls.height!==box(controls).height||
        getComputedStyle(pause).visibility!=='visible')checks.push('loading-controls-paint-or-take-focus-before-featured');
     if(document.documentElement.scrollWidth>innerWidth+1) checks.push('page-horizontal-overflow');
     for(const button of buttons){const b=box(button);if(b.left<heroBox.left-1||b.right>heroBox.right+1||b.top<heroBox.top-1||b.bottom>heroBox.bottom+1)checks.push('action-outside-hero');for(const child of button.children){const c=box(child);if(c.left<b.left-1||c.right>b.right+1||c.top<b.top-1||c.bottom>b.bottom+1)checks.push('action-content-outside-button');}button.focus();if(document.activeElement!==button)checks.push('action-not-focusable');}
     if(config.width<700&&field==='Genres'){
      const poster=box(slide.querySelector(':scope > .mqh-hit')), stage=box(hero.node.querySelector('.mqh-hero-stage'));
      if(Math.abs(poster.width-stage.width)>1||Math.abs(poster.height-poster.width*1.5)>1)checks.push('phone-poster-hit-box');
      if(buttons.some(button=>poster.bottom>box(button).top+1))checks.push('phone-poster-overlaps-actions');
      const horizontal=getComputedStyle(target).maxWidth;
      target.style.writingMode='vertical-rl';
      const vertical=getComputedStyle(target).maxHeight;
      target.style.removeProperty('writing-mode');
      if(horizontal!=='100%'||vertical!==horizontal)checks.push('phone-genre-inline-limit');
      const ambient=hero.node.querySelector('.mqh-hero-ambient');
      const insets=()=>{
       const style=getComputedStyle(ambient);
       return [style.insetBlockStart,style.insetBlockEnd,style.insetInlineStart,style.insetInlineEnd].map(Number.parseFloat);
      };
      const usualInsets=insets(),usualBounds=box(ambient),original=ambient.style.cssText;
      let rotatedInsets;
      try{ambient.style.writingMode='vertical-rl';rotatedInsets=insets();}
      finally{ambient.style.cssText=original;}
      const extendsBlockEnd=([start,end,inlineStart,inlineEnd])=>start===0&&end<0&&inlineStart===0&&inlineEnd===0;
      if(!extendsBlockEnd(usualInsets)||!extendsBlockEnd(rotatedInsets))checks.push('phone-ambient-block-end');
      try{
       ambient.style.inset='0 0 -20% 0';
       const originalBounds=box(ambient);
       if(Object.keys(usualBounds).some(key=>Math.abs(usualBounds[key]-originalBounds[key])>0.02))checks.push('phone-ambient-ordinary-bounds');
      }finally{ambient.style.cssText=original;}
     }
     return {field,config,targetVisible,targetBox,bodyBox,heroBox,buttons:buttons.map(box),checks,textLength:target.textContent.length,scrollWidth:target.scrollWidth,clientWidth:target.clientWidth};
    }, {config,field});
    results.push(result); for (const reason of result.checks) failures.push({config,field,reason});
   }
   if (scope !== 'geometry' && config.width === 1366 && config.dir === 'ltr') {
    const contrast = await page.evaluate(defaultDim => {
     // Preserve the native failure's opaque panel backdrop; the segment's
     // translucent background and both text colours come from production CSS.
     const panel=document.createElement('div'); panel.className='mqx-panel';
     panel.style.cssText='position:static;background:rgb(36 37 43);--mq-text-rgb:245 245 247';
     panel.style.setProperty('--mq-dim-rgb',defaultDim);
     const field=window.geometryReview.Customize.segmented('Service layout',[['bar','Bar'],['tiles','Tiles'],['rows','Rows']],'bar',()=>{});
     panel.append(field); document.body.append(panel);
     const parse=value=>{const values=value.match(/[\d.]+/g).map(Number);return [values[0],values[1],values[2],values.length>3?values[3]:1]};
     const blend=(top,bottom)=>top.slice(0,3).map((v,i)=>v*top[3]+bottom[i]*(1-top[3]));
     const luminance=rgb=>rgb.slice(0,3).map(v=>{v/=255;return v<=.04045?v/12.92:Math.pow((v+.055)/1.055,2.4)}).reduce((a,v,i)=>a+v*[.2126,.7152,.0722][i],0);
     const background=blend(parse(getComputedStyle(field.querySelector('.mqx-seg')).backgroundColor),parse(getComputedStyle(panel).backgroundColor));
     const read=()=>Array.from(field.querySelectorAll('[aria-checked="false"]')).map(button=>{const color=getComputedStyle(button).color,foreground=parse(color),a=luminance(foreground),b=luminance(background);return {text:button.textContent,color,background,ratio:(Math.max(a,b)+.05)/(Math.min(a,b)+.05)};});
     const current=read(); const broken=document.createElement('style'); broken.textContent='.mqx-seg button[aria-checked="false"] { transition: none !important; color: var(--mqx-dim) !important; }';document.head.append(broken);const control=read();broken.remove();panel.remove();
     return {current,control};
    }, defaultDim);
    results.push({name:'Customize segmented contrast',...contrast});
    if (contrast.current.length!==2 || contrast.current.some(x=>!Number.isFinite(x.ratio)||x.ratio<4.5)) failures.push({reason:'segmented-contrast',contrast});
    if (contrast.control.length!==2 || contrast.control.some(x=>!Number.isFinite(x.ratio)||x.ratio<4.3||x.ratio>=4.5||x.color!=='rgb(152, 153, 162)'||x.background.map(Math.round).join(',')!=='51,52,58')) failures.push({reason:'contrast-negative-control-not-detected',contrast});
   }
   if(errors.length) failures.push({config,errors});
   await mutationFixture.collect(context);
   } catch(error) { primaryError=error; throw error; }
   finally { try { await browser.close(); } catch(error) { const causes=[...(primaryError?[primaryError]:[]),...(failures.length?[new Error('Geometry observations failed: '+JSON.stringify(failures))]:[]),error]; if(causes.length>1)throw new AggregateError(causes,'geometry case and owned browser cleanup both failed'); throw error; } }
  }
  const receipt={passed:failures.length===0,scope:'Isolated production Hero and stylesheet browser geometry; not native journey evidence.',engine,browser:browserVersion,sourceSha256:sha(input),servedSha256:sha(source),cssSha256:sha(fs.readFileSync(cssFile)),themeBuilderSha256:sha(themeBuilder),harnessSha256:sha(fs.readFileSync(__filename)),results,failures};
  if(writeReceipt){const receiptPath=testAssets.resultPath('hero-text-geometry-'+engine+'.json');fs.mkdirSync(path.dirname(receiptPath),{recursive:true});fs.writeFileSync(receiptPath,JSON.stringify(receipt,null,2)+'\n'); console.log(JSON.stringify(receipt,null,2));} assert.deepEqual(failures,[]); return receipt;
}
module.exports={run};
if(require.main===module)run(process.argv[2]||'chromium').catch(e=>{console.error(e);process.exitCode=1;});

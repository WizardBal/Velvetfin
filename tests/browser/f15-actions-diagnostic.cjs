/* F-15 diagnostic against Jellyfin's retained Details template and CSS. */
'use strict';
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const root=path.resolve(__dirname,'../..'),base=path.join(root,'.test-results');
fs.mkdirSync(base,{recursive:true});
process.env.PLAYWRIGHT_BROWSERS_PATH=path.join(root,'.test-results/playwright-browsers');
const engines=require('../../tools/test-deps/node_modules/playwright');
const types={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.svg':'image/svg+xml','.woff2':'font/woff2'};

async function checkLogicalDetailsSizes(page,label){
 const sizes=await page.evaluate(()=>{
  const row=document.querySelector('.mainDetailButtons');
  const overview=document.querySelector('.overview');
  const circle=row.querySelector('.btnUserRating'),play=row.querySelector('.btnPlay');
  const read=()=>{
   const circleStyle=getComputedStyle(circle),playStyle=getComputedStyle(play);
   return {circle:[circleStyle.blockSize,circleStyle.inlineSize],play:parseFloat(playStyle.inlineSize),
    synopsisLimit:getComputedStyle(overview).maxInlineSize};
  };
  const usual=read();
  try{
   row.style.writingMode='vertical-rl';
   row.style.inlineSize='400px';
   overview.style.writingMode='vertical-rl';
   return {usual,rotated:read()};
  }finally{
   row.style.removeProperty('writing-mode');row.style.removeProperty('inline-size');
   overview.style.removeProperty('writing-mode');
  }
 });
 assert.deepEqual(sizes.rotated.circle,sizes.usual.circle,`${label}: round actions retain their logical sizes`);
 for(const state of [sizes.usual,sizes.rotated]){
  assert(state.play>parseFloat(state.circle[1]),`${label}: Play keeps room for its label along the inline axis`);
 }
 assert.notEqual(sizes.usual.synopsisLimit,'none',`${label}: the synopsis width is limited`);
 assert.equal(sizes.rotated.synopsisLimit,sizes.usual.synopsisLimit,`${label}: the synopsis limit follows the inline axis`);
}

async function checkActionMarginOwnership(page,label){
 const proof=await page.evaluate(()=>{
  const nativeSheet=document.querySelector('link[href="native.css"]').sheet;
  const stock=[...nativeSheet.cssRules].find(rule=>rule.selectorText==='.detailButton'&&rule.style.getPropertyValue('margin')==='0px');
  if(stock?.style.getPropertyPriority('margin')!=='important')throw Error('Expected the native Details margin rule');
  const lateSheet=document.createElement('style');
  lateSheet.textContent=stock.selectorText+' { margin: 0 !important; }';
  document.head.append(lateSheet);
  const late=lateSheet.sheet.cssRules[0].style;
  const actions=[...document.querySelectorAll('.mainDetailButtons .detailButton:not(.hide)')];
  const theme=document.getElementById('velvetfin-theme').sheet;
  const originallyDisabled=theme.disabled;
  const read=()=>({sheetOn:!theme.disabled,actions:actions.map(button=>{
   const style=getComputedStyle(button),{x,y,width,height}=button.getBoundingClientRect();
   return {bounds:[x,y,width,height],margins:[style.marginTop,style.marginRight,style.marginBottom,style.marginLeft]};
  })});
  try{
   const on=read();
   stock.style.removeProperty('margin');
   late.setProperty('margin','3px');
   const withoutStockMargin=read();
   stock.style.setProperty('margin','0','important');
   lateSheet.remove();
   // Isolate the stylesheet so native layout reconstruction cannot replace the measured actions.
   theme.disabled=true;
   const off=read();
   theme.disabled=originallyDisabled;
   return {on,off,withoutStockMargin,restored:read()};
  }finally{
   stock.style.setProperty('margin','0','important');
   lateSheet.remove();
   theme.disabled=originallyDisabled;
  }
 });
 assert(proof.on.sheetOn&&!proof.off.sheetOn,`${label}: expected enabled and disabled look states`);
 for(const sample of [proof.on,proof.off]){
  assert.equal(sample.actions.length,7,`${label}: all native actions are present`);
  assert(sample.actions.every(({bounds,margins})=>bounds[2]>0&&bounds[3]>0&&margins.every(margin=>margin==='0px')),
   `${label}: the native zero-margin rule no longer controls every action: ${JSON.stringify(sample.actions)}`);
 }
 assert(proof.withoutStockMargin.actions.every(({margins})=>margins.every(margin=>margin==='3px')),
  `${label}: a retained Velvetfin priority masks the fallback when the native margin is absent`);
 assert.deepEqual(proof.restored,proof.on,`${label}: action geometry changed after restoring the native margin and look`);
}

async function main(){
 const engine=process.argv[2]||'chromium';
 if(!['chromium','firefox','webkit'].includes(engine))throw Error('Unsupported browser engine');
 const executable=engines[engine].executablePath();
 const output=fs.mkdtempSync(path.join(base,'f15-details-'));
 let server,browser;const findings=[];
 try{
 const python=process.env.PYTHON||(process.platform==='win32'?'python':'python3');
 const built=spawnSync(python,[path.join(root,'tools/build_browser_tests.py'),'--output',output],{cwd:root,encoding:'utf8'});
 if(built.error||built.status!==0)throw built.error||Error(built.stdout+built.stderr);
 server=http.createServer((req,res)=>{const file=path.resolve(output,'.'+decodeURIComponent(new URL(req.url,'http://localhost').pathname));
  if(!file.startsWith(output+path.sep)){res.writeHead(403);res.end();return;}
  fs.readFile(file,(err,bytes)=>{if(err){res.writeHead(404);res.end();return;}res.writeHead(200,{'Content-Type':types[path.extname(file)]||'application/octet-stream'});res.end(bytes);});});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const origin='http://127.0.0.1:'+server.address().port;
 browser=await engines[engine].launch({headless:true,executablePath:executable});
  const profiles=[[320,'mobile'],[360,'mobile'],[375,'mobile'],[1440,'desktop'],[1440,'tv']];
  for(const [width,layout] of profiles)for(const dir of ['ltr','rtl']){
   const options={viewport:{width,height:812},hasTouch:width<400};
   if(engine==='chromium'&&width<400)options.isMobile=true;
   const page=await browser.newPage(options);
   await page.route('**/*',route=>route.request().url().startsWith(origin+'/')?route.continue():route.abort());
   await page.goto(origin+'/episode.html?layout='+layout+'&dir='+dir+'&mediaType=Movie&count=1');
   await page.waitForFunction(()=>/^(PASS|FAIL):/.test(document.getElementById('testResult').textContent));
   assert((await page.locator('#testResult').textContent()).startsWith('PASS:'),'fixture setup failed');
   await page.evaluate(()=>{
    const viewport=document.createElement('meta');viewport.name='viewport';viewport.content='width=device-width, initial-scale=1';document.head.append(viewport);
    const row=document.querySelector('.mainDetailButtons');window.f15Events=[];
    row.addEventListener('click',event=>{window.f15Events.push({title:event.target.closest('button')?.title,trusted:event.isTrusted});event.preventDefault();event.stopImmediatePropagation();},true);
    const show=['btnPlay','btnDownload','btnPlayTrailer','btnShuffle','btnPlaystate','btnUserRating','btnMoreCommands'];
    for(const button of row.querySelectorAll('.detailButton'))button.classList.toggle('hide',!show.some(cls=>button.classList.contains(cls)));
    row.querySelector('.btnPlay').title='Resume';
   });
   await checkActionMarginOwnership(page,`${engine} ${layout} ${width} ${dir}`);
   if(layout==='desktop')await checkLogicalDetailsSizes(page,`${engine} ${layout} ${width} ${dir}`);
   if(layout==='tv'){
    findings.push({width,layout,dir,nativeMargins:true});await page.close();continue;
   }
   const geometry=await page.evaluate(()=>{
    const row=document.querySelector('.mainDetailButtons'),buttons=[...row.querySelectorAll('.detailButton')].filter(b=>getComputedStyle(b).display!=='none');
    return {viewport:window.innerWidth,clientWidth:document.documentElement.clientWidth,documentWidth:document.documentElement.scrollWidth,rowWidth:row.clientWidth,
     rowScrollWidth:row.scrollWidth,wrap:getComputedStyle(row).flexWrap,buttons:buttons.map(b=>{const r=b.getBoundingClientRect();return {title:b.title,left:r.left,right:r.right,top:r.top,width:r.width,height:r.height};})};
   });
   assert.equal(geometry.viewport,width,`${engine} ${width} ${dir}: expected the requested viewport`);
   assert(geometry.clientWidth>=width-20,`${engine} ${width} ${dir}: unexpected scrollbar width`);
   assert.equal(geometry.buttons.length,7,`${engine} ${width} ${dir}: all native actions must stay visible`);
   assert.equal(geometry.wrap,'wrap',`${engine} ${width} ${dir}: native actions must wrap`);
   assert(geometry.rowScrollWidth<=geometry.rowWidth+1,`${engine} ${width} ${dir}: action row overflows`);
   assert(geometry.documentWidth<=geometry.clientWidth+1,`${engine} ${width} ${dir}: page overflows sideways`);
   assert(geometry.buttons.every(b=>b.left>=-1&&b.right<=width+1&&b.width>=30&&b.height>=30),`${engine} ${width} ${dir}: a button is clipped or too small`);
   if(width===320)assert(new Set(geometry.buttons.map(button=>button.top)).size>1,`${engine} ${dir}: narrow actions did not wrap`);
   const buttons=page.locator('.mainDetailButtons .detailButton:not(.hide)');
   for(let i=0;i<await buttons.count();i++){
    await buttons.nth(i).scrollIntoViewIfNeeded();await buttons.nth(i).click();
   }
   // Start immediately before the row and traverse with real Tab key events.
   // Programmatic .focus() on each action would also accept tabindex=-1.
   await page.evaluate(()=>{const start=document.createElement('button');start.id='f15-tab-start';
    start.style.cssText='position:fixed;left:-9999px;top:0';document.querySelector('.mainDetailButtons').before(start);start.focus();});
   for(let i=0;i<await buttons.count();i++){
    await page.keyboard.press('Tab');
    assert(await buttons.nth(i).evaluate(node=>node===document.activeElement),`${engine} ${width} ${dir}: Tab did not reach action ${i+1}`);
    await page.keyboard.press('Enter');
   }
   const events=await page.evaluate(()=>window.f15Events);
   assert.equal(events.length,14,`${engine} ${width} ${dir}: action clicks or keyboard activation were lost`);
   assert(events.every(event=>event.trusted),`${engine} ${width} ${dir}: non-native action dispatch`);
   await page.locator('#f15-tab-start').evaluate(node=>node.remove());
   if(engine==='chromium'&&width===320&&dir==='ltr')await page.screenshot({path:path.join(base,'f15-details-320.png')});
   if(width<400){
    const longLabel=await page.evaluate(()=>{
     const row=document.querySelector('.mainDetailButtons'),play=row.querySelector('.btnPlay');
     play.title='Resume '+('localized-long-label '.repeat(30));const r=play.getBoundingClientRect();
     return {left:r.left,right:r.right,rowWidth:row.clientWidth,rowScrollWidth:row.scrollWidth,clientWidth:document.documentElement.clientWidth,scrollWidth:document.documentElement.scrollWidth};
    });
    assert(longLabel.left>=-1&&longLabel.right<=longLabel.clientWidth+1&&longLabel.rowScrollWidth<=longLabel.rowWidth+1&&longLabel.scrollWidth<=longLabel.clientWidth+1,
     `${engine} ${width} ${dir}: long translated label overflows`);
   }
   findings.push({width,dir,...geometry,actions:events.length});await page.close();
  }
 }finally{if(browser)await browser.close();if(server?.listening)await new Promise(resolve=>server.close(resolve));
  const target=fs.realpathSync(output),parent=fs.realpathSync(base);
  if(path.dirname(target)!==parent||!path.basename(target).startsWith('f15-details-'))throw Error('Unexpected fixture path');
  fs.rmSync(target,{recursive:true,force:true});
 }
 console.log(JSON.stringify({engine,findings},null,2));
}
main().catch(error=>{console.error(error.stack||error);process.exitCode=1;});

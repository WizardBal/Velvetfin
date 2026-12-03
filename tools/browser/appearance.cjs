/* Actual production CSS/JS in isolated retained native fixtures. System themes,
 * reduced motion, saved token rejection and edited range limits are observed in
 * each pinned engine. This is fixture browser proof, not a real-server journey. */
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../..'),directory=path.join(root,'.test-results/browser-environment-fixtures'),out=path.join(root,'.test-results');
process.env.PLAYWRIGHT_BROWSERS_PATH=path.join(out,'playwright-browsers');
const offlineLaunch=require('./offline_launch.cjs');
offlineLaunch.prepareBrowserFixtures(directory);
const playwright=require('../test-deps/node_modules/playwright'),engine=process.argv[2]||'chromium',sha=value=>crypto.createHash('sha256').update(value).digest('hex');
const bytes=new Map(fs.readdirSync(directory).filter(name=>fs.statSync(path.join(directory,name)).isFile()).map(name=>[name,fs.readFileSync(path.join(directory,name))]));
const manifest=JSON.parse(bytes.get('manifest.json').toString('utf8'));
for(const[file,hash]of Object.entries(manifest))assert.equal(sha(fs.readFileSync(path.join(root,file))),hash,'appearance fixtures stale: '+file);
const tests=[],errors=[],blocked=[],served=new Set(),types={'.html':'text/html','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.woff2':'font/woff2'};
function adapted(name,body){
 if(['home-startup-setup.js','customize-setup.js'].includes(name))return Buffer.from("document.getElementById('testResult').textContent='READY: appearance setup';");
 if(name!=='episode-setup.js')return body;
 let source=body.toString('utf8'),start=source.indexOf('    const themed='),end=source.indexOf('\n}\nrun().then',start);assert(start>=0&&end>start);
 return Buffer.from(source.slice(0,start)+"    document.getElementById('testResult').textContent='READY: appearance setup';return {ready:true};"+source.slice(end));
}
async function contrast(page){return page.evaluate(()=>{
 const rgb=value=>value.match(/[\d.]+/g).slice(0,3).map(Number),luminance=rgb=>rgb.map(v=>{v/=255;return v<=.04045?v/12.92:Math.pow((v+.055)/1.055,2.4)}).reduce((sum,v,i)=>sum+v*[.2126,.7152,.0722][i],0);
 const text=document.querySelector('.mq-detail-intro .itemName'),foreground=getComputedStyle(text).color,background=getComputedStyle(document.body).backgroundColor;
 const a=luminance(rgb(foreground)),b=luminance(rgb(background));return{foreground,background,ratio:(Math.max(a,b)+.05)/(Math.min(a,b)+.05),text:text.textContent,visible:text.getBoundingClientRect().height>0};
});}
async function main(){
 const server=http.createServer((request,response)=>{const name=new URL(request.url,'http://localhost').pathname.slice(1),body=bytes.get(name);if(!body){response.writeHead(404);response.end();return}served.add(name);response.writeHead(200,{'Content-Type':types[path.extname(name)]||'application/octet-stream'});response.end(adapted(name,body))});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin='http://127.0.0.1:'+server.address().port;let browser;
 try{
  browser=await playwright[engine].launch({headless:true});
  for(const scenario of [
   {id:'VF-0358',name:'light system detail contrast',file:'episode.html',colorScheme:'light'},
   {id:'VF-0359',name:'dark system detail contrast',file:'episode.html',colorScheme:'dark'},
   {id:'VF-0360',name:'native reduced motion stops automatic hero and transitions',file:'home-startup.html',reducedMotion:'reduce'},
   {id:'VF-0367',name:'saved CSS-looking preference cannot enter generated CSS',file:'customize.html'},
   {id:'VF-0386',name:'edited accent and maximum ranges save validated rendered tokens',file:'customize.html'}
  ]){
   const context=await browser.newContext({viewport:{width:1366,height:900},colorScheme:scenario.colorScheme||'dark',reducedMotion:scenario.reducedMotion||'no-preference'}),page=await context.newPage(),caseErrors=[];
   page.on('pageerror',error=>caseErrors.push(String(error)));page.on('console',message=>{if(message.type()==='error'||(message.type()==='warning'&&/velvetfin/i.test(message.text())))caseErrors.push(message.text())});
   await context.route('**/*',route=>{const url=route.request().url();if(url.startsWith(origin+'/')||/^(data|blob):/.test(url))return route.continue();blocked.push(url);return route.abort()});
   try{
    await page.goto(origin+'/'+scenario.file+'?layout=desktop&count=11&longTracks=1&subtitles=off');await page.waitForFunction(()=>document.getElementById('testResult').textContent.startsWith('READY:'));
    let observation;
    // proves: VF-0358, VF-0359
    if(scenario.colorScheme){
     assert(await page.evaluate(scheme=>matchMedia('(prefers-color-scheme: '+scheme+')').matches,scenario.colorScheme));assert(await page.locator('.mq-detail-intro').isVisible());
     observation=await contrast(page);assert(observation.visible);assert(observation.ratio>=4.5,JSON.stringify(observation));assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
    }
    // proves: VF-0360
    if(scenario.reducedMotion){
     await page.waitForSelector('.mqh-root .mqh-card');observation=await page.evaluate(()=>{const h=document.querySelector('.mqh-root')._mqhHero;h.schedule();return{seconds:h.seconds(),index:h.index,media:matchMedia('(prefers-reduced-motion: reduce)').matches,transition:getComputedStyle(h.stage.firstElementChild).transitionDuration}});
     assert(observation.media);assert.equal(observation.seconds,0);await page.waitForTimeout(400);assert.equal(await page.evaluate(()=>document.querySelector('.mqh-root')._mqhHero.index),observation.index);
     assert(observation.transition.split(',').every(value=>parseFloat(value)<=.000011));
    }
    // proves: VF-0367
    if(scenario.id==='VF-0367'){
     observation=await page.evaluate(async()=>{
      const style = document.documentElement.style;
      const readTokens = () => Object.fromEntries(Array.from(style).filter(name=>name.startsWith('--mq-')).map(name=>[name,style.getPropertyValue(name)]));
      await testVelvetfin.Prefs.load(true);
      const previousTokens = readTokens();
      savedPreferences.set('viewer',{look:JSON.stringify({accent:'url(http://invalid.test/steal); color:red',background:'__proto__',radius:'calc(999px)',blur:'url(x)',play:'url(x)'})});
      await testVelvetfin.Prefs.load(true);
      return { tokens: readTokens(), previousTokens, css: style.cssText };
     });
     assert.equal(observation.tokens['--mq-accent-rgb'],'229 9 20');assert.equal(observation.tokens['--mq-bg-rgb'],'11 12 15');assert.equal(observation.tokens['--mq-radius'],'0px');assert.equal(observation.tokens['--mq-blur'],'0px');
     const isSizingToken = name => name.startsWith('--mq-size-') || name.startsWith('--mq-cols-');
     const sizingTokens = tokens => Object.fromEntries(Object.entries(tokens).filter(([name]) => isSizingToken(name)));
     assert.deepEqual(sizingTokens(observation.tokens), sizingTokens(observation.previousTokens));
     assert(!/url\(|javascript|color:red/i.test(observation.css));
     for (const [name, value] of Object.entries(observation.tokens)) {
      if (!isSizingToken(name)) assert.match(value, /^(?:\d+(?: \d+){2}|\d+px)$/, name);
     }
    }
    // proves: VF-0386
    if(scenario.id==='VF-0386'){
     await page.locator('.mqx-hbtn').press('Enter');await page.waitForSelector('.mqx-panel');await page.locator('[aria-controls="mqx-sec-look"]').click();
     await page.locator('.mqx-color').first().evaluate(input=>{input.value='#ffffff';input.dispatchEvent(new Event('input',{bubbles:true}));});
     for(const input of await page.locator('.mqx-panel input[type="range"]').all()){await input.focus();await input.press('End');}
     await page.locator('.mqx-done').click();await page.waitForFunction(()=>testVelvetfin.Prefs.values.look&&testVelvetfin.Prefs.values.look.radius===32);
     observation=await page.evaluate(()=>({saved:savedPreferences.get('viewer'),tokens:Object.fromEntries(Array.from(document.documentElement.style).filter(name=>name.startsWith('--mq-')).map(name=>[name,document.documentElement.style.getPropertyValue(name)]))}));
     const saved=JSON.parse(observation.saved.look);assert.equal(saved.accent,'#ffffff');assert.equal(saved.radius,32);assert.equal(saved.blur,48);assert.equal(observation.tokens['--mq-accent-rgb'],'255 255 255');assert.equal(observation.tokens['--mq-radius'],'32px');assert.equal(observation.tokens['--mq-blur'],'48px');assert(!Object.values(observation.tokens).some(value=>/url\(|;|[{}]/.test(value)));
    }
    assert.deepEqual(caseErrors,[]);const screenshot=`.test-results/browser-appearance-${engine}-${scenario.id}.png`;await page.screenshot({path:path.join(root,screenshot),fullPage:true});tests.push({name:scenario.id+' '+scenario.name,passed:true,behaviours:[scenario.id],observation,screenshot});
   }catch(error){tests.push({name:scenario.id+' '+scenario.name,passed:false,behaviours:[scenario.id],error:String(error.stack||error),consoleErrors:caseErrors})}
   finally{await context.close()}
   console.log(tests.at(-1).name+': '+(tests.at(-1).passed?'PASS':tests.at(-1).error));
  }
 }catch(error){errors.push(String(error.stack||error))}
 finally{
  const hashes={...manifest,...offlineLaunch.hashes,'tools/browser/appearance.cjs':sha(fs.readFileSync(__filename))};for(const name of served)hashes[path.relative(root,path.join(directory,name)).replace(/\\/g,'/')]=sha(bytes.get(name));
  const passed=tests.length===5&&tests.every(test=>test.passed)&&!errors.length&&!blocked.length;
  fs.writeFileSync(path.join(out,`browser-appearance-${engine}.json`),JSON.stringify({passed,engine,browserVersion:browser?.version(),tests,errors,externalRequests:blocked,hashes,scope:'Actual system color-scheme media and reduced-motion media; production/native fixtures and real CSS rendering. Contrast of visible main detail text against actual opaque fixture body; no screenshot approval or physical-device claim.'},null,2)+'\n');
  if(browser)await browser.close();await new Promise(resolve=>server.close(resolve));
  offlineLaunch.bindBrowserReport(engine,'appearance');
  if(!passed)process.exitCode=1;
 }
}
main().catch(error=>{console.error(error);process.exitCode=1});

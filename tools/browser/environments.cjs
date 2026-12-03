/* Native Chromium profile zoom/font preferences, Firefox minimum fonts, TV
 * scope preservation, and a real Chromium CSS safe-area override. Other engines
 * record explicit window/DPR or text-size emulation rather than claiming a
 * browser preference which their public automation transport does not expose. */
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),crypto=require('node:crypto'),vm=require('node:vm'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../..'),directory=path.join(root,'.test-results/browser-environment-fixtures'),outRoot=path.join(root,'.test-results');
process.env.PLAYWRIGHT_BROWSERS_PATH=path.join(outRoot,'playwright-browsers');
const offlineLaunch=require('./offline_launch.cjs');
offlineLaunch.prepareBrowserFixtures(directory);
const browsers=require('../test-deps/node_modules/playwright'),engine=process.argv[2]||'chromium';
const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const bytes=new Map(fs.readdirSync(directory).filter(name=>fs.statSync(path.join(directory,name)).isFile()).map(name=>[name,fs.readFileSync(path.join(directory,name))]));
const manifest=JSON.parse(bytes.get('manifest.json').toString('utf8'));
for(const[file,hash]of Object.entries(manifest))assert.equal(sha(fs.readFileSync(path.join(root,file))),hash,'environment fixture inputs changed: '+file);
const helperSource=fs.readFileSync(path.join(__dirname,'geometry.cjs'),'utf8'),helperStart=helperSource.indexOf('async function geometry('),helperEnd=helperSource.indexOf('\nasync function main()',helperStart);
assert(helperStart>=0&&helperEnd>helperStart,'missing shared geometry assertion helper');
const geometry=vm.runInThisContext('('+helperSource.slice(helperStart,helperEnd)+')');
const types={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.svg':'image/svg+xml','.woff2':'font/woff2'};
const tests=[],errors=[],blocked=[],served=new Set();
let browserVersion;
const profiles={zoom:{width:1920,height:1080},text:{width:1366,height:768},tv:{width:1920,height:1080},safe:{width:375,height:812}};

function adapted(name,buffer){
 if(name==='home-startup-setup.js'||name==='customize-setup.js')return Buffer.from("document.getElementById('testResult').textContent='READY: environment setup';");
 if(name!=='episode-setup.js')return buffer;
 let text=buffer.toString('utf8'),start=text.indexOf('    const themed='),end=text.indexOf('\n}\nrun().then',start);
 assert(start>=0&&end>start,'native episode setup seam changed');
 text=text.slice(0,start)+"    document.getElementById('testResult').textContent='READY: environment setup';return {ready:true};"+text.slice(end);
 const before='    testVelvetfin.Details.prepare(page,{id:episode.Id});';
 assert(text.includes(before),'native track snapshot seam changed');
 return Buffer.from(text.replace(before,"    window.environmentNativeTracks={tracks,parent:nativeParent,audio:tracks.querySelector('.selectAudio')};\n"+before));
}

async function probe(context){
 const page=await context.newPage();await page.setContent('<span id="fontProbe" style="font:16px sans-serif">A measurable text sample</span>');
 const result=await page.evaluate(()=>({font:getComputedStyle(fontProbe).fontSize,width:fontProbe.getBoundingClientRect().width,height:fontProbe.getBoundingClientRect().height}));await page.close();return result;
}

async function launch(mode){
 let browser,context,profile;
 const viewport=profiles[mode];
 if(engine==='chromium'&&(mode==='zoom'||mode==='text')){
  profile=fs.mkdtempSync(path.join(outRoot,'environment-profile-'));assert(profile.startsWith(outRoot+path.sep));fs.mkdirSync(path.join(profile,'Default'));
  const prefs=mode==='zoom'?{partition:{default_zoom_level:{x:Math.log(4)/Math.log(1.2)}}}:{webkit:{webprefs:{minimum_font_size:32,minimum_logical_font_size:32,default_font_size:32,default_fixed_font_size:26}}};
  fs.writeFileSync(path.join(profile,'Default/Preferences'),JSON.stringify(prefs));
  context=await browsers.chromium.launchPersistentContext(profile,{channel:'chromium',headless:true,viewport});
 }else{
  const options={headless:true};if(engine==='chromium')options.channel='chromium';
  if(engine==='firefox'&&mode==='text')options.firefoxUserPrefs={'font.minimum-size.x-western':32,'font.minimum-size.x-unicode':32,'font.size.variable.x-western':32};
  browser=await browsers[engine].launch(options);
  context=await browser.newContext({viewport:mode==='zoom'?{width:480,height:270}:viewport,deviceScaleFactor:mode==='zoom'?4:1,hasTouch:mode==='safe'});
 }
 return{context,version:context.browser()?.version()||'persistent Chromium',close:async()=>{await context.close();if(browser)await browser.close();if(profile){assert(profile.startsWith(outRoot+path.sep));fs.rmSync(profile,{recursive:true,force:true});}}};
}

async function main(){
 const server=http.createServer((request,response)=>{const name=new URL(request.url,'http://localhost').pathname.slice(1),body=bytes.get(name);if(!body){response.writeHead(404);response.end();return;}served.add(name);response.writeHead(200,{'Content-Type':types[path.extname(name)]||'application/octet-stream'});response.end(adapted(name,body));});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin='http://127.0.0.1:'+server.address().port;
 let normal;
 try{
  normal=await browsers[engine].launch({headless:true,...(engine==='chromium'?{channel:'chromium'}:{})});browserVersion=normal.version();const baselineContext=await normal.newContext();const baselineFont=await probe(baselineContext);await baselineContext.close();await normal.close();normal=null;
  for(const mode of ['zoom','text','tv',...(engine==='chromium'?['safe']:[])]){
   const session=await launch(mode);
   try{
    for(const[offset,surface,file]of [[0,'home','home-startup.html'],[1,'customize','customize.html'],[2,'details','episode.html']]){
     if(mode==='safe'&&surface==='details')continue;
     const id='VF-'+String(mode==='zoom'?275+offset:mode==='text'?278+offset:mode==='tv'?281+offset:361).padStart(4,'0');
     const name=id+' '+mode+' '+surface,page=await session.context.newPage(),caseErrors=[];
     page.on('pageerror',e=>caseErrors.push(String(e)));page.on('console',message=>{if(message.type()==='error'||(message.type()==='warning'&&/velvetfin/i.test(message.text())))caseErrors.push(message.text());});
     await page.route('**/*',route=>{const url=route.request().url();if(url.startsWith(origin+'/')||/^(data|blob):/.test(url))return route.continue();blocked.push(url);return route.abort();});
     try{
      let transport=mode==='tv'?'Native TV layout with unchanged upstream DOM':mode==='zoom'?(engine==='chromium'?'Native Chromium profile default zoom=400%':'Window/DPR emulation of 400% page reflow'):engine==='webkit'?'Explicit 200% computed text/line-height emulation':'Native browser minimum font=32px for authored 16px text';
      if(mode==='safe'){
       const cdp=await session.context.newCDPSession(page);await cdp.send('Emulation.setSafeAreaInsetsOverride',{insets:{top:0,left:0,right:0,bottom:44}});transport='Native Chromium CDP CSS safe-area bottom=44px';
      }
      await page.goto(`${origin}/${file}?layout=${mode==='tv'?'tv':mode==='safe'?'mobile':'desktop'}&count=11&longTracks=1&subtitles=off`);
      await page.waitForFunction(()=>document.getElementById('testResult').textContent.startsWith('READY:'),null,{timeout:20000});
      if(mode!=='tv'){
       if(surface==='home')await page.waitForFunction(()=>document.querySelector('.mqh-root .mqh-card'),null,{timeout:20000});
       if(surface==='customize'){await page.locator('.mqx-hbtn').press('Enter');await page.waitForSelector('.mqx-panel');}
      }else await page.waitForTimeout(1250);
      if(mode==='tv'&&surface==='customize'){await page.locator('.mqx-hbtn').press('Enter');await page.waitForSelector('.mqx-panel');}
      if(surface==='customize')await page.locator('.mqx-panel').evaluate(panel=>Promise.all(panel.getAnimations().map(animation=>animation.finished.catch(()=>{}))));
      const environment=await page.evaluate(()=>({width:innerWidth,height:innerHeight,dpr:devicePixelRatio,cssZoom:getComputedStyle(document.documentElement).zoom}));
      let font=null;
      if(mode==='zoom'){assert.equal(environment.width,480);assert.equal(environment.height,270);assert.equal(environment.dpr,4);assert(['1','normal'].includes(environment.cssZoom));}
      if(mode==='text'){
       await page.evaluate(()=>{const probe=document.createElement('span');probe.id='environmentFontProbe';probe.style.cssText='position:absolute;left:0;top:0;visibility:hidden;font:16px sans-serif';probe.textContent='A measurable text sample';document.body.append(probe);});
       if(engine==='webkit')await page.evaluate(()=>{const entries=[...document.querySelectorAll('html,body,body *')].filter(n=>n instanceof HTMLElement).map(n=>({n,font:parseFloat(getComputedStyle(n).fontSize),height:getComputedStyle(n).lineHeight}));for(const{n,font,height}of entries){n.style.setProperty('font-size',font*2+'px','important');if(height.endsWith('px'))n.style.setProperty('line-height',parseFloat(height)*2+'px','important');}});
       font=await page.evaluate(()=>({width:environmentFontProbe.getBoundingClientRect().width,font:getComputedStyle(environmentFontProbe).fontSize,height:environmentFontProbe.getBoundingClientRect().height}));
       assert(font.width>=baselineFont.width*1.95,'200% text realization did not double actual rendered glyph width');font.baseline=baselineFont;
      }
      let observation;
      // The IDs below belong to these environment-specific composite assertions.
      // proves: VF-0275, VF-0276, VF-0277, VF-0278, VF-0279, VF-0280
      if(mode==='zoom'||mode==='text')observation=await geometry(page,surface);
      // proves: VF-0281, VF-0282, VF-0283
      if(mode==='tv'){
       if(surface==='customize')observation=await geometry(page,surface);
       else{
       observation=await page.evaluate(surface=>{
        const ensure=(ok,message)=>{if(!ok)throw Error(message);};
        ensure(!document.querySelector('.mqh-root'),'TV mounted a Velvetfin home');
        ensure(!document.querySelector('.mq-detail-layout,.mq-track-enhanced'),'TV changed native details layout');
        if(surface==='home'){const native=document.querySelector('#homeTab .sections');ensure(native&&getComputedStyle(native).display!=='none'&&native.textContent.includes('My Media'),'TV native home was hidden');return{nativeHomeVisible:true,velvetfinRoots:0};}
        const original=window.environmentNativeTracks;ensure(original&&original.tracks.parentNode===original.parent&&original.tracks.querySelector('.selectAudio')===original.audio,'TV moved or replaced native track controls');
        ensure(original.audio.value==='en'&&original.tracks.querySelector('.selectVideo').value==='video'&&original.tracks.querySelector('.selectSubtitles').value==='off','TV changed current native track values');
        window.environmentChanges=0;original.audio.addEventListener('change',()=>window.environmentChanges++);return{sameNativeParent:true,sameNativeAudio:true,value:original.audio.value};
       },surface);
       if(surface==='details'){await page.locator('.selectAudio').selectOption('alternative');assert.equal(await page.evaluate(()=>window.environmentChanges),1);observation.nativeChangeEvents=1;}
       }
      }
      // proves: VF-0361
      if(mode==='safe'){
       observation=await page.evaluate(surface=>{
        const probe=document.createElement('div');probe.style.paddingBottom='env(safe-area-inset-bottom)';document.body.append(probe);const inset=parseFloat(getComputedStyle(probe).paddingBottom);probe.remove();if(inset!==44)throw Error('safe area override is not 44px');
        if(surface==='home'){window.scrollTo(0,document.documentElement.scrollHeight);const card=document.querySelector('.mqh-rows .mqh-card:last-child'),r=card.getBoundingClientRect();if(r.bottom>innerHeight-inset+1)throw Error('last home action lies below safe area');return{inset,actionBottom:r.bottom,viewportBottom:innerHeight};}
        const done=document.querySelector('.mqx-done'),r=done.getBoundingClientRect(),padding=parseFloat(getComputedStyle(document.querySelector('.mqx-panel')).paddingBottom);if(r.bottom>innerHeight-inset+1||padding<inset)throw Error('Customize Done lies below safe area');return{inset,actionBottom:r.bottom,panelPadding:padding,viewportBottom:innerHeight};
       },surface);
      }
      if((mode==='zoom'||mode==='text')&&surface==='details'){
       const control=page.locator('.selectAudioContainer .mq-track-control');await control.scrollIntoViewIfNeeded();await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
       await control.click();await page.locator('.selectAudioContainer .mq-track-menu [role="option"]').last().click();assert.equal(await page.locator('.selectAudio').inputValue(),'alternative');
      }
      assert.deepEqual(caseErrors,[]);tests.push({name,passed:true,behaviours:[id],transport,environment,font,observation});
     }catch(error){const screenshot=`.test-results/browser-environments-${engine}-${id}-${surface}.png`;await page.screenshot({path:path.join(root,screenshot),fullPage:true}).catch(()=>{});const diagnostic=await page.evaluate(()=>({width:innerWidth,height:innerHeight,root:document.querySelector('.mqh-root')?.className,customize:document.querySelectorAll('.mqx-hbtn,.mqx-panel').length,panel:document.querySelector('.mqx-panel')?.getBoundingClientRect().toJSON(),done:document.querySelector('.mqx-done')?.getBoundingClientRect().toJSON(),padding:document.querySelector('.mqx-panel')&&getComputedStyle(document.querySelector('.mqx-panel')).paddingBottom,menus:[...document.querySelectorAll('.mq-track-menu')].map(n=>({hidden:n.hidden,box:n.getBoundingClientRect().toJSON()}))})).catch(()=>null);tests.push({name,passed:false,behaviours:[id],error:String(error),consoleErrors:caseErrors,screenshot,diagnostic});}
     finally{await page.close();}
     console.log(name+': '+(tests.at(-1).passed?'PASS':tests.at(-1).error));
    }
   }finally{await session.close();}
  }
 }catch(error){errors.push(String(error.stack||error));}
 finally{
  if(normal)await normal.close();await new Promise(resolve=>server.close(resolve));
  const expected=engine==='chromium'?11:9,hashes={...manifest,...offlineLaunch.hashes,'tools/browser/environments.cjs':sha(fs.readFileSync(__filename)),'tools/browser/geometry.cjs':sha(Buffer.from(helperSource))};
  for(const name of served)hashes[path.relative(root,path.join(directory,name)).replace(/\\/g,'/')]=sha(bytes.get(name));
  const passed=tests.length===expected&&tests.every(t=>t.passed)&&!errors.length&&!blocked.length;
  const report={passed,engine,browserVersion,tests,errors,externalRequests:blocked,executed_behaviours:[...new Set(tests.filter(t=>t.passed).flatMap(t=>t.behaviours))],hashes,
   environmentReferences:['https://raw.githubusercontent.com/ChromeDevTools/devtools-protocol/master/pdl/domains/Emulation.pdl','https://raw.githubusercontent.com/chromium/chromium/main/chrome/common/pref_names.h','https://raw.githubusercontent.com/chromium/chromium/main/chrome/browser/ui/zoom/chrome_zoom_level_prefs.cc'],
   scope:'Native Chromium 400% profile zoom and native Chromium/Firefox minimum fonts; explicit other-engine emulation recorded per case. TV home/details tests prove documented native scope preservation, and TV Customize exercises the real panel geometry and controls. Physical remote navigation is separate. Chromium alone supplies a verified native 44px CSS safe-area override.'};
  fs.writeFileSync(path.join(outRoot,`browser-environments-${engine}.json`),JSON.stringify(report,null,2)+'\n');
  offlineLaunch.bindBrowserReport(engine,'environments');
  if(!passed)process.exitCode=1;
 }
}
main().catch(error=>{console.error(error);process.exitCode=1;});

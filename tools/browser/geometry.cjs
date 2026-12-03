/* Exact viewport geometry against the generated production/native fixtures.
 * The server serves an immutable in-memory snapshot and blocks external URLs.
 * Native browser zoom, TV controls and nonzero device safe areas remain separate
 * lanes; this runner does not substitute CSS zoom for browser zoom. */
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../..'),fixturesAt=process.argv.indexOf('--fixtures');
const fixtures=fixturesAt<0?path.join(root,'.test-results/browser-geometry-fixtures'):path.resolve(process.argv[fixturesAt+1]);
process.env.PLAYWRIGHT_BROWSERS_PATH=path.join(root,'.test-results/playwright-browsers');
const offlineLaunch=require('./offline_launch.cjs');
if(fixturesAt<0)offlineLaunch.prepareBrowserFixtures(fixtures);
const playwright=require('../test-deps/node_modules/playwright'),engine=process.argv[2]||'chromium';
const sha=buffer=>crypto.createHash('sha256').update(buffer).digest('hex');
const profiles=[{width:320,height:740,id:248},{width:360,height:740,id:251},{width:375,height:812,id:254},{width:768,height:1024,id:257},{width:1024,height:768,id:260},{width:1366,height:768,id:263},{width:1440,height:1000,id:266},{width:1920,height:1080,id:269},{width:3840,height:2160,id:272}];
const types={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.svg':'image/svg+xml','.woff2':'font/woff2'};
const nativeFixtures=new Map(fs.readdirSync(fixtures).filter(name=>fs.statSync(path.join(fixtures,name)).isFile()).map(name=>[name,fs.readFileSync(path.join(fixtures,name))]));
const fixtureManifest=JSON.parse(nativeFixtures.get('manifest.json').toString('utf8'));
const fixtureInputs=Object.fromEntries(Object.entries(fixtureManifest).filter(([file])=>!file.startsWith('tools/browser/')||['home-startup.html','home-startup-setup.js','customize.html','customize-setup.js','episode-setup.js','season-setup.js','native-scrollers.js','backdrop.svg'].includes(path.basename(file))));
for(const [file,expected]of Object.entries(fixtureInputs))assert.equal(sha(fs.readFileSync(path.join(root,file))),expected,'build_browser_tests.py must be rerun for '+file);
const tests=[],errors=[],externalRequests=[];
const onlyAt=process.argv.indexOf('--only-id'),selected=onlyAt<0?null:new Set(process.argv[onlyAt+1].split(','));

async function geometry(page,surface){
 return page.evaluate(async surface=>{
  const rect=n=>{const r=n.getBoundingClientRect();return{left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height};};
  const overlap=(a,b)=>a.left<b.right-.5&&b.left<a.right-.5&&a.top<b.bottom-.5&&b.top<a.bottom-.5;
  const visible=n=>{const r=rect(n),s=getComputedStyle(n);return r.width>0&&r.height>0&&s.display!=='none'&&s.visibility!=='hidden';};
  const ensure=(condition,message)=>{if(!condition)throw Error(message);};
  const probe=document.createElement('div');probe.style.paddingBottom='env(safe-area-inset-bottom, 0px)';document.body.append(probe);const safeBottom=parseFloat(getComputedStyle(probe).paddingBottom)||0;probe.remove();
  const observation={viewport:{width:innerWidth,height:innerHeight},safeAreaBottom:safeBottom,safeAreaScope:'Actual engine CSS environment; this is not a nonzero phone-notch emulation.'};
  if(surface==='home'){
   const root=document.querySelector('.mqh-root');ensure(root,'missing home');const tracks=[...root.querySelectorAll('.mqh-track')];ensure(tracks.length>0,'missing home row');
   const rows=[];
   for(const track of tracks){const cards=[...track.querySelectorAll('.mqh-card')].map(rect);ensure(cards.length>0,'empty test row');ensure(cards.every(c=>c.width>0&&c.height>0),'invisible home card');ensure(cards.every((card,i)=>cards.slice(i+1).every(other=>!overlap(card,other))),'home cards overlap');rows.push({cards:cards.length,bounds:cards});}
   ensure(document.documentElement.scrollWidth<=innerWidth+1,'home horizontal page overflow');
   window.scrollTo(0,document.documentElement.scrollHeight);await new Promise(resolve=>requestAnimationFrame(resolve));
   const last=root.querySelector('.mqh-rows .mqh-card:last-child')||root.querySelector('.mqh-card');const bottom=rect(last).bottom;
   ensure(bottom<=innerHeight-safeBottom+1,'last home card remains under the engine safe area after scrolling to the bottom');
   return{...observation,rows,lastCardBottom:bottom,pageScrollWidth:document.documentElement.scrollWidth};
  }
  if(surface==='customize'){
   const panel=document.querySelector('.mqx-panel');ensure(panel,'missing Customize');
   for(const button of panel.querySelectorAll('[aria-controls^="mqx-sec-"]'))if(button.getAttribute('aria-expanded')==='false')button.click();
   const box=rect(panel);ensure(box.left>=-1&&box.right<=innerWidth+1&&box.top>=-1&&box.bottom<=innerHeight-safeBottom+1,'Customize panel escapes viewport/safe area');
   ensure(panel.scrollWidth<=panel.clientWidth+1&&document.documentElement.scrollWidth<=innerWidth+1,'Customize horizontal overflow');
   const controls=[...panel.querySelectorAll('button,input,select')].filter(n=>!n.disabled&&visible(n));ensure(controls.length>20,'Customize corpus does not expose every section');
   for(const control of controls){
    control.scrollIntoView({block:'nearest',inline:'nearest'});control.focus();const r=rect(control),container=control.closest('.mqx-body'),allowed=container?rect(container):box;
    ensure(document.activeElement===control,'Customize control cannot receive focus');
    ensure(r.left>=box.left-1&&r.right<=box.right+1&&r.top>=allowed.top-1&&r.bottom<=allowed.bottom+1,'Customize control cannot be reached within its scroll container');
    const name=control.getAttribute('aria-label')||control.textContent||control.title;ensure(String(name).trim().length>0,'Customize control has no readable label');
   }
   const lines=[];for(const line of panel.querySelectorAll('.mqx-line')){const text=line.querySelector('.mqx-line-text'),button=line.querySelector('button');if(!text||!button||!visible(button))continue;const a=rect(text),b=rect(button);ensure(!overlap(a,b),'Customize title and control overlap');lines.push({text:a,button:b});}
   return{...observation,panel:box,reachableControls:controls.length,lines,pageScrollWidth:document.documentElement.scrollWidth};
  }
  const tracks=document.querySelector('.trackSelections'),controls=[...tracks.querySelectorAll('.mq-track-control')].filter(visible);ensure(controls.length===3,'missing visible inline track controls');
  const bounds=controls.map(rect);ensure(bounds.every(r=>r.width>0&&r.height>0&&r.left>=-1&&r.right<=innerWidth+1),'track control escapes viewport');
  ensure(bounds.every((r,i)=>bounds.slice(i+1).every(other=>!overlap(r,other))),'inline track controls overlap');
  for(const control of controls)ensure(control.querySelector('.mq-track-value').textContent.trim().length>0,'current track value is empty');
  ensure(document.documentElement.scrollWidth<=innerWidth+1,'details horizontal page overflow');
  window.geometryNativeChanges=0;tracks.querySelector('.selectAudio').addEventListener('change',()=>window.geometryNativeChanges++);
  return{...observation,controls:bounds,values:controls.map(n=>n.textContent),pageScrollWidth:document.documentElement.scrollWidth};
 },surface);
}

async function main(){
 const server=http.createServer((request,response)=>{const name=new URL(request.url,'http://localhost').pathname.slice(1),body=nativeFixtures.get(name);if(!body){response.writeHead(404);response.end();return;}response.writeHead(200,{'Content-Type':types[path.extname(name)]||'application/octet-stream'});response.end(body);});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin='http://127.0.0.1:'+server.address().port;
 let browser;
 try{
  browser=await playwright[engine].launch({headless:true});
  for(const profile of profiles)for(const [offset,surface,file]of [[0,'home','home-startup.html'],[1,'customize','customize.html'],[2,'details','episode.html']]){
   const id='VF-'+String(profile.id+offset).padStart(4,'0'),name=`${id} ${surface} ${profile.width}x${profile.height}`;
   if(selected&&!selected.has(id))continue;
   const context=await browser.newContext({viewport:{width:profile.width,height:profile.height},hasTouch:profile.width<700});
   const page=await context.newPage(),caseErrors=[];
   page.on('pageerror',error=>caseErrors.push(String(error)));
   page.on('console',message=>{if(message.type()==='error'||(message.type()==='warning'&&/velvetfin/i.test(message.text())))caseErrors.push(message.text());});
   await context.route('**/*',route=>{const url=route.request().url();if(url.startsWith(origin+'/')||/^(data|blob):/.test(url))return route.continue();externalRequests.push(url);return route.abort();});
   try{
    const layout=profile.width<700?'mobile':'desktop';
    await page.goto(`${origin}/${file}?width=${profile.width}&layout=${layout}&count=11&longTracks=1&subtitles=off`);
    await page.waitForFunction(()=>/^(PASS|FAIL):/.test(document.getElementById('testResult').textContent),null,{timeout:30000});
    const baseline=await page.locator('#testResult').textContent();assert(baseline.startsWith('PASS:'),baseline);
    // These IDs belong to the parameterized composite assertions below, not to
    // the entire file or to the baseline fixture's other assertions.
    // proves: VF-0248, VF-0249, VF-0250, VF-0251, VF-0252, VF-0253, VF-0254, VF-0255, VF-0256
    // proves: VF-0257, VF-0258, VF-0259, VF-0260, VF-0261, VF-0262, VF-0263, VF-0264, VF-0265
    // proves: VF-0266, VF-0267, VF-0268, VF-0269, VF-0270, VF-0271, VF-0272, VF-0273, VF-0274
    const observation=await geometry(page,surface);
    if(surface==='details'){
     await page.locator('.selectAudioContainer .mq-track-control').click();
     await page.locator('.selectAudioContainer .mq-track-menu [role="option"]').last().click();
     const action=await page.evaluate(()=>({changes:window.geometryNativeChanges,value:document.querySelector('.selectAudio').value,mirror:document.querySelector('.selectAudioContainer .mq-track-value').textContent}));
     assert.deepEqual(action,{changes:1,value:'alternative',mirror:'Japanese — Stereo'});observation.nativeAction=action;
    }
    assert.deepEqual(caseErrors,[]);tests.push({name,passed:true,behaviours:[id],surface,...observation});
   }catch(error){
    const diagnostic=await page.evaluate(()=>({url:location.href,tracks:document.querySelector('.trackSelections')?.outerHTML,detailClass:document.querySelector('#itemDetailPage')?.className,
     detailOwner:window.testVelvetfin?{id:testVelvetfin.Details.id,connected:testVelvetfin.Details.page?.isConnected,prefs:testVelvetfin.Prefs.values}:null,
     menus:[...document.querySelectorAll('.mq-track-menu')].map(n=>({className:n.className,hidden:n.hidden,style:n.style.cssText,box:n.getBoundingClientRect().toJSON(),button:n.parentElement.querySelector('.mq-track-control')?.getBoundingClientRect().toJSON()}))})).catch(()=>null);
    const screenshot=`.test-results/browser-geometry-${engine}-${id}.png`;await page.screenshot({path:path.join(root,screenshot),fullPage:true}).catch(()=>{});
    tests.push({name,passed:false,behaviours:[id],surface,error:String(error),consoleErrors:caseErrors,diagnostic,screenshot});
   }
   finally{await context.close();}
   console.log(name+': '+(tests.at(-1).passed?'PASS':tests.at(-1).error));
  }
 }catch(error){errors.push(String(error.stack||error));}
 finally{
  const hashes={...fixtureInputs,...offlineLaunch.hashes,'tools/browser/geometry.cjs':sha(fs.readFileSync(__filename))};
  for(const[name,body]of nativeFixtures)hashes[path.relative(root,path.join(fixtures,name)).replace(/\\/g,'/')]=sha(body);
  const passed=tests.length===27&&tests.every(test=>test.passed)&&!errors.length&&!externalRequests.length;
  const receipt={passed,engine,browserVersion:browser?.version(),tests,errors,externalRequests,gaps:selected?['Diagnostic partial viewport selection; a complete 27-case run is required.']:[],executed_behaviours:tests.filter(test=>test.passed).flatMap(test=>test.behaviours),hashes,scope:'Nine exact viewports, production/native fixtures. CSS safe-area environment is measured and reported. Native browser zoom, minimum-font/text-size settings, TV layout, screenshot approval and nonzero device safe-area emulation are not claimed.'};
  const output=path.join(root,`.test-results/browser-geometry-${engine}.json`);fs.writeFileSync(output,JSON.stringify(receipt,null,2)+'\n');
  if(browser)await browser.close();await new Promise(resolve=>server.close(resolve));
  offlineLaunch.bindBrowserReport(engine,'geometry');
  if(!passed)process.exitCode=1;
 }
}
main().catch(error=>{console.error(error);process.exitCode=1;});

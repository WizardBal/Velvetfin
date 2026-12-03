'use strict';
// Exercise the real route probe's audit with axe itself, including rules outside WCAG 2 tags.
const {test,before,after}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'../..');
process.env.PLAYWRIGHT_BROWSERS_PATH=path.join(root,'.test-results/playwright-browsers');
require('../../tools/browser/offline_launch.cjs');
const {chromium}=require('../../tools/test-deps/node_modules/playwright');
const parser=require('../../tools/test-deps/node_modules/@babel/parser');
const source=fs.readFileSync(path.join(__dirname,'../../tools/real/probe-routes.js'),'utf8').replace(/\r\n/g,'\n');
function signInFor(){
 const source=fs.readFileSync(path.join(__dirname,'../../tools/real/probe-run.js'),'utf8');
 const declaration=parser.parse(source).program.body.find(node=>node.type==='FunctionDeclaration'&&node.id.name==='signIn');
 assert(declaration,'native sign-in helper missing');let now=0;
 return require('node:vm').runInNewContext('('+source.slice(declaration.start,declaration.end)+')',{
  base:'https://fixture.invalid/',user:'fixture',password:'fixture',URL,Date:{now:()=>now},sleep:async()=>{now+=60001;}
 });
}
const declaration=parser.parse(source).program.body.flatMap(node=>node.declarations||[]).find(node=>node.id.name==='RUN_AXE');
assert(declaration,'the route probe must expose its audit declaration');
const audit='('+source.slice(declaration.init.start,declaration.init.end)+')()';
let browser;
before(async()=>{browser=await chromium.launch({headless:true});});
after(async()=>{await browser?.close();});
async function open(t){
 const page=await browser.newPage();t.after(()=>page.close());
 await page.setContent('<!doctype html><html lang="en"><head><title>Route audit regression</title></head><body><main><h1>Library</h1><div id="editor" role="dialog"><p>Library options</p><button id="save"></button><button id="cancel"></button></div><div hidden role="dialog">Hidden editor</div></main></body></html>');
 await page.addScriptTag({path:path.join(__dirname,'../../tools/test-deps/node_modules/axe-core/axe.min.js')});
 return page;
}

test('F-14 real sign-in accepts native TV Home because Velvetfin Home is intentionally disabled there',async t=>{
 const page=await browser.newPage();t.after(()=>page.close());
 await page.setContent('<!doctype html><html class="layout-tv"><body><div id="velvetfin-config"></div><main id="indexPage">Native TV Home</main></body></html>');
 await signInFor()({raw:page,navigate:async()=>{}});
});

test('F-14 real sign-in still waits for enhanced desktop Home and rejects a hidden native Home',async t=>{
 const page=await browser.newPage();t.after(()=>page.close());
 const scenarios=[{layout:'layout-desktop',plugin:true,home:'<main id="indexPage">Native Home</main>',ready:false},{layout:'layout-tv',plugin:true,home:'<main id="indexPage" class="hide">Hidden Home</main>',ready:false},{layout:'layout-desktop',plugin:false,home:'<main id="indexPage">Stock Home</main>',ready:true},{layout:'layout-desktop',plugin:true,home:'<main class="mqh-root">Velvetfin Home</main>',ready:true}];
 for(const state of scenarios){
  await page.setContent('<!doctype html><html class="'+state.layout+'"><body>'+(state.plugin?'<div id="velvetfin-config"></div>':'')+state.home+'</body></html>');
  const result=signInFor()({raw:page,navigate:async()=>{}});
  if(state.ready)await result;else await assert.rejects(result,/sign in timed out/);
 }
});
test('F-14 route audit includes serious dialog names outside WCAG 2 tags and counts unnamed controls',async t=>{
 const page=await open(t),result=await page.evaluate(audit);
 const dialog=result.rules.find(rule=>rule.id==='aria-dialog-name'),buttons=result.rules.find(rule=>rule.id==='button-name');
 assert(dialog,'unnamed native dialogs must not disappear behind a WCAG tag filter');
 assert.equal(dialog.impact,'serious');assert.equal(dialog.nodes,1,'hidden dialogs are not audited');
 assert.deepEqual(dialog.sample,['#editor']);
 assert.equal(buttons.impact,'critical');assert.equal(buttons.nodes,2);assert.equal(result.critical,2);assert.equal(result.serious,1);
});
test('F-14 route audit clears repaired names instead of reporting stale findings',async t=>{
 const page=await open(t);
 await page.evaluate(()=>{document.getElementById('editor').setAttribute('aria-label','Edit library');document.getElementById('save').textContent='Save';document.getElementById('cancel').textContent='Cancel';});
 const result=await page.evaluate(audit);assert.deepEqual(result,{critical:0,serious:0,rules:[]});
});

// Invoke the actual capture workflow, not a duplicate scroll helper.
function captureFor(t,env={},row={states:{}}){
 const ast=parser.parse(source);let declaration;
 const visit=node=>{if(!node||typeof node!=='object')return;if(node.type==='FunctionDeclaration'&&node.id?.name==='capture')declaration=node;for(const value of Object.values(node)){if(Array.isArray(value))value.forEach(visit);else if(value&&typeof value==='object')visit(value);}};visit(ast);
 assert(declaration,'capture workflow missing');
 const measure=ast.program.body.flatMap(node=>node.declarations||[]).find(node=>node.id.name==='MEASURE');
 const out=fs.mkdtempSync(path.join(root,'.test-results/route-capture-'));fs.mkdirSync(path.join(out,'shots'));t.after(()=>fs.rmSync(out,{recursive:true,force:true}));
 return require('node:vm').runInNewContext('('+source.slice(declaration.start,declaration.end)+')',{MEASURE:require('node:vm').runInNewContext('('+source.slice(measure.init.start,measure.init.end)+')'),contrast:require('../../tools/focus_contrast_cases.cjs').contrast,timed:p=>p,settle:async()=>{},routeOf:v=>v,path,out,rowOf:()=>row,process:{env},URLSearchParams,sleep:ms=>new Promise(resolve=>setTimeout(resolve,ms))});
}
function wrapped(raw){return {raw,console:[],exceptions:[],badResponses:[],mark:{console:0,exceptions:0,bad:0}};}

test('F-14 item metadata capture waits for the native tree reveal before resetting the viewport', async t => {
 const page = await browser.newPage({viewport:{width:768,height:1024}});
 t.after(() => page.close());
 await page.setContent('<!doctype html><main class="page" id="editItemMetadataPage" style="height:2800px"><h1>Metadata</h1><ul class="libraryTree" style="margin-top:1600px"></ul></main>');
 await page.evaluate(() => {
  window.scrollTo({top:200,behavior:'instant'});
  window.captureScrollOrder = [];
  const scroll = window.scrollTo.bind(window);
  window.scrollTo = (...args) => { window.captureScrollOrder.push('reset'); scroll(...args); };
 });
 const item = {name:'dashboard-metadata-item',route:'#/metadata',address:'#/metadata?id=fixture-movie'};
 const row = {states:{}};
 const capture = captureFor(t,{},row)(wrapped(page),item,'tablet','off',{axe:false});
 const reveal = page.evaluate(() => new Promise(resolve => {
  setTimeout(() => {
   document.querySelector('.libraryTree').innerHTML = '<li id="fixture-movie" class="jstree-node"><a class="jstree-anchor" aria-selected="true">Fixture movie</a></li>';
   setTimeout(() => {
    window.captureScrollOrder.push('reveal');
    document.getElementById('fixture-movie').scrollIntoView();
    resolve();
   }, 500);
  }, 30);
 }));
 await Promise.all([capture,reveal]);
 assert.deepEqual(await page.evaluate(() => window.captureScrollOrder), ['reveal','reset']);
 assert.equal(await page.evaluate(() => scrollY), 0);
 assert.equal(row.states.off.viewportScroll.after, 0);
});

test('F-14 dashboard grid capture requires visible card bounds and a Settings round trip',async t=>{
 const page=await browser.newPage({viewport:{width:412,height:915}});t.after(()=>page.close());
 await page.route('http://fixture.invalid/**',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><style>body{margin:0}.hide{display:none}.MuiPaper-root{width:100%;height:80px}</style><main id="dashboardPage" class="page"><h1>Dashboard</h1><a href="#/dashboard/settings">Server</a><a href="#/dashboard/settings">Paths</a><div class="MuiGrid-container"><div class="MuiPaper-root">Native card</div></div></main><main id="settings" class="page hide"><h1>Settings</h1><input type="text" value="untouched"></main><script>addEventListener("hashchange",()=>{const settings=location.hash==="#/dashboard/settings";document.getElementById("dashboardPage").classList.toggle("hide",settings);document.getElementById("settings").classList.toggle("hide",!settings);});</script>'}));
 await page.goto('http://fixture.invalid/#/dashboard');
 const item={name:'dashboard-dashboard',route:'#/dashboard',address:'#/dashboard'},env={VF_DASHBOARD_GRID:'1'},row={states:{}};
 await captureFor(t,env,row)(wrapped(page),item,'phone','current',{axe:false});
 assert.equal(row.error,undefined);assert(row.states.current.dashboardGrid.pass);assert.equal(row.states.current.dashboardGrid.settingsOpened,2);assert.equal(row.states.current.dashboardGrid.returned,2);assert.equal(await page.locator('#settings input').inputValue(),'untouched');
 await page.locator('.MuiPaper-root').evaluate(node=>node.style.width='500px');
 const bad={states:{}};await captureFor(t,env,bad)(wrapped(page),item,'phone','current',{axe:false});
 assert.equal(bad.states.current.dashboardGrid.inBounds,false);assert.match(bad.error,/Native dashboard bounds/);
});

test('F-14 route captures require the requested native locale and both direction roots',async t=>{
 const page=await browser.newPage();t.after(()=>page.close());
 const item={name:'locale',route:'',address:''};
 await page.setContent('<!doctype html><html lang="ar" dir="rtl"><body dir="rtl"><main><h1>Library</h1><button>Control</button></main></body></html>');
 const run=captureFor(t,{VF_DIRECTION:'rtl'}),row={states:{}};
 await captureFor(t,{VF_DIRECTION:'rtl'},row)(wrapped(page),item,'phone','current',{axe:false});
 for(const fault of ['language','root','body','computed']){
  await page.evaluate(fault=>{
   document.documentElement.lang=fault==='language'?'en':'ar';
   document.documentElement.dir=fault==='root'?'ltr':'rtl';
   document.body.dir=fault==='body'?'ltr':'rtl';
   document.body.style.direction=fault==='computed'?'ltr':fault==='body'?'rtl':'';
  },fault);
  await assert.rejects(run(wrapped(page),item,'phone','current',{axe:false}),/Native locale does not match rtl/,fault+' was falsely accepted as RTL');
 }
 assert.deepEqual(JSON.parse(JSON.stringify(row.states.current.locale)),{language:'ar',root:'rtl',body:'rtl',computed:'rtl'});
 await page.evaluate(()=>{document.documentElement.lang='en';document.documentElement.dir='ltr';document.body.dir='ltr';document.body.style.direction='';});
 await captureFor(t,{VF_DIRECTION:'ltr'})(wrapped(page),item,'desktop','current',{axe:false});
});

test('F-14 icon spacing capture rejects overlapping labels and accepts the native LTR gap mirrored in RTL',async t=>{
 const page=await browser.newPage();t.after(()=>page.close());
 await page.setContent('<!doctype html><html dir="rtl"><style>button{display:inline-flex;align-items:center;padding:6px 16px}.MuiButton-startIcon{display:inline-flex;width:24px;height:24px;margin-left:-4px;margin-right:8px}</style><body><h1>Library</h1><button class="MuiButton-root MuiButton-sizeMedium"><span class="MuiButton-startIcon"><svg width="24" height="24"></svg></span>Library</button></body></html>');
 const env={VF_BUTTON_ICONS:'1'},item={name:'icons',route:'#/books',address:''},bad={states:{}};
 await captureFor(t,env,bad)(wrapped(page),item,'desktop','current',{axe:false});
 assert.match(bad.error,/Native button icon overlaps/);assert.equal(bad.states.current.buttonIcons[0].gap,-4);
 await page.locator('.MuiButton-startIcon').evaluate(node=>{node.style.marginLeft='8px';node.style.marginRight='-4px';});
 const good={states:{}};await captureFor(t,env,good)(wrapped(page),item,'desktop','current',{axe:false});
 assert.equal(good.error,undefined);assert.equal(good.states.current.buttonIcons[0].gap,8);assert.equal(good.states.current.buttonIcons[0].width,bad.states.current.buttonIcons[0].width);
});

test('F-14 native sign-out selector clicks each supported translated action',async t=>{
 const page=await browser.newPage();t.after(()=>page.close());
 const text=fs.readFileSync(path.join(root,'plugin/tools/rig/e2e/run.js'),'utf8');
 const fn=parser.parse(text).program.body.find(node=>node.type==='FunctionDeclaration'&&node.id?.name==='logout');
 let expression;
 const visit=node=>{if(!node||typeof node!=='object')return;if(node.type==='VariableDeclarator'&&node.id?.name==='signOut')expression=node.init;for(const value of Object.values(node)){if(Array.isArray(value))value.forEach(visit);else if(value&&typeof value==='object')visit(value);}};visit(fn);
 assert(expression,'native sign-out action missing');
 const select=()=>require('node:vm').runInNewContext(text.slice(expression.start,expression.end),{page:{raw:page}});
 const web=path.join(root,'.test-results/rig-runtime-12.4-full/rig-runtime-12.4/jellyfin/jellyfin-web');
 for(const lang of ['en-us','ar','ja','de']){
  const bundle=fs.readdirSync(web).find(name=>name.startsWith(lang+'-json.'));
  const native=fs.readFileSync(path.join(web,bundle),'utf8');
  const label=JSON.parse(native.match(/"ButtonSignOut":("(?:[^"\\]|\\.)*")/)[1]);
  await page.setContent('<!doctype html><main><button role="menuitem" id="other">Account settings</button><button role="menuitem" id="out" onclick="this.dataset.used=\'yes\'"></button><button hidden role="menuitem" id="cached"></button></main>');
  await page.locator('#out').evaluate((node,label)=>node.textContent=label,label);
  await page.locator('#cached').evaluate((node,label)=>node.textContent=label,label);
  assert.equal(await select().count(),1,'the real '+lang+' translation was not selected');
  await select().click();assert.equal(await page.locator('#out').getAttribute('data-used'),'yes');
 }
});

test('F-14 native action selection uses the requested item in the visible sheet across languages',async t=>{
 const page=await browser.newPage();t.after(()=>page.close());
 const declaration=parser.parse(source).program.body.find(node=>node.type==='FunctionDeclaration'&&node.id?.name==='nativeAction');
 assert(declaration,'native action helper missing');
 const select=require('node:vm').runInNewContext('('+source.slice(declaration.start,declaration.end)+')');
 for(const label of ['تعديل البيانات الوصفية','Edit metadata']){
  await page.setContent('<!doctype html><main><div class="actionSheet" hidden><button data-id="edit">Edit metadata</button></div><div class="actionSheet"><button data-id="delete">Delete</button><button data-id="edit" id="edit" onclick="this.dataset.clicked=\'yes\'"></button><button data-id="99">Japanese duplicate</button><button data-id="3" id="subtitle" onclick="this.dataset.clicked=\'yes\'">اليابانية</button></div></main>');
  await page.locator('#edit').evaluate((node,label)=>node.textContent=label,label);
  assert.equal(await select(page,'edit').count(),1,'translated metadata action is missing');
  assert(await select(page,'edit').isVisible(),'cached hidden action was selected');
  await select(page,'edit').click();assert.equal(await page.locator('#edit').getAttribute('data-clicked'),'yes');
  await select(page,3).click();assert.equal(await page.locator('#subtitle').getAttribute('data-clicked'),'yes','the requested stream index was not selected');
 }
});
test('F-14 photo viewer checks decoded images, native navigation and exit and rejects a broken Next action',async t=>{
 const page=await browser.newPage();t.after(()=>page.close());
 const declaration=parser.parse(source).program.body.find(node=>node.type==='FunctionDeclaration'&&node.id?.name==='photoViewer');
 assert(declaration,'photo viewer workflow missing');
 const walk=require('node:vm').runInNewContext('('+source.slice(declaration.start,declaration.end)+')');
 const picture='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="30" height="20"><rect width="30" height="20" fill="green"/></svg>');
 for(const [broken,touch] of [[false,false],[true,false],[false,true]]){
  await page.setContent('<!doctype html><style>.hide{display:none}.card{position:relative;width:100px;height:40px}.cardImageContainer{display:block;width:100px;height:40px}.cardOverlayContainer{position:absolute;inset:0}.slideshowDialog{position:fixed;inset:0;z-index:100;background:black}</style>'+require('../../tools/fixtures/jellyfin/library-card.cjs').legacyCard('first','Photo','')+'<div class="slideshowDialog hide"><div class="swiper-slide swiper-slide-active" data-itemid="first"><img></div><div class="swiper-slide" data-itemid="second"><img></div><button class="btnSlideshowNext hide">Next</button><button class="btnSlideshowPrevious hide">Previous</button><button class="btnSlideshowExit hide">Exit</button></div>');
  await page.evaluate(({picture,broken,touch})=>{
   const dialog=document.querySelector('.slideshowDialog'),slides=[...dialog.querySelectorAll('.swiper-slide')];for(const img of document.images){img.src=picture;img.alt='Fixture image';}
   const overlay=document.querySelector('.cardOverlayContainer');overlay.dataset.action='play';if(touch)overlay.remove();
   for(const control of document.querySelectorAll('.cardImageContainer,.cardOverlayContainer'))control.onclick=event=>{event.preventDefault();dialog.classList.remove('hide');};
   document.onpointermove=()=>{if(!dialog.classList.contains('hide'))dialog.querySelectorAll('button').forEach(button=>button.classList.remove('hide'));};
   const select=index=>slides.forEach((slide,i)=>slide.classList.toggle('swiper-slide-active',i===index));
   dialog.querySelector('.btnSlideshowNext').onclick=()=>{if(!broken)select(1);};dialog.querySelector('.btnSlideshowPrevious').onclick=()=>select(0);dialog.querySelector('.btnSlideshowExit').onclick=()=>dialog.classList.add('hide');
  },{picture,broken,touch});
  let captures=0;
  const result=walk(page,'first',async()=>{assert(await page.locator('.slideshowDialog').isVisible());assert(await page.locator('.btnSlideshowNext').isVisible());await page.locator('.slideshowDialog button').evaluateAll(buttons=>buttons.forEach(button=>button.classList.add('hide')));captures++;});
  if(broken)await assert.rejects(result,/Next photo did not change/);
  else{const facts=await result;assert.equal(facts.first.width,30);assert.equal(facts.first.height,20);assert.equal(facts.first.alt,'Fixture image');assert.equal(facts.next.id,'second');assert.equal(facts.previous.id,'first');assert(facts.returned);}
  assert.equal(captures,1);assert(!await page.locator('.slideshowDialog').isVisible(),'viewer leaked after the walk');
 }
});

test('F-14 book reader journey checks chapter rendering, font controls, contents navigation and exit',async t=>{
 const declaration=parser.parse(source).program.body.find(node=>node.type==='FunctionDeclaration'&&node.id?.name==='bookReader');assert(declaration,'book reader workflow missing');
 const walk=require('node:vm').runInNewContext('('+source.slice(declaration.start,declaration.end)+')');
 for(const [contents,broken] of [[false,false],[true,false],[false,true]]){
  const page=await browser.newPage();t.after(()=>page.close());
  await page.setContent('<!doctype html><main id="itemDetailPage"><button class="btnPlay">Read</button></main>');
  await page.evaluate(({broken})=>{
   document.querySelector('.btnPlay').onclick=()=>{
    const dialog=document.createElement('div');dialog.id='bookPlayer';dialog.style='position:fixed;inset:0;background:white;z-index:2';dialog.innerHTML='<div id="bookOsdMount"><button><span class="arrow_back"></span>Back</button><button><span class="text_increase"></span>Larger</button><button><span class="text_decrease"></span>Smaller</button><button><span class="toc"></span>Contents</button></div><div id="bookPlayerContainer"><iframe title="Book"></iframe></div>';document.body.append(dialog);
    const frame=dialog.querySelector('iframe');frame.srcdoc='<html><body><p>This local chapter verifies the native book reader.</p></body></html>';
    const button=icon=>dialog.querySelector('.'+icon).parentElement;button('arrow_back').onclick=()=>dialog.remove();button('text_increase').onclick=()=>{if(!broken)frame.contentDocument.querySelector('p').style.fontSize='24px';};button('text_decrease').onclick=()=>{frame.contentDocument.querySelector('p').style.fontSize='16px';};
    button('toc').onclick=()=>{const toc=document.createElement('div');toc.id='dialogToc';toc.style='position:fixed;inset:50px;background:white;z-index:3';toc.innerHTML='<button class="btnBookplayerTocClose">Close</button><ul class="toc"><li><a href="#chapter">Fixture Book</a></li></ul>';document.body.append(toc);toc.querySelector('button').onclick=()=>toc.remove();toc.querySelector('a').onclick=event=>{event.preventDefault();document.body.dataset.chapterOpened='true';toc.remove();};};
   };
  },{broken});
  let captures=0;const result=walk(page,contents,async()=>{assert.equal(await page.locator('#dialogToc').isVisible(),contents);assert(await page.locator('#bookPlayer').isVisible());captures++;});
  if(broken)await assert.rejects(result,/Timeout/);else{const facts=await result;assert(facts.rendered&&facts.larger&&facts.restored&&facts.chapterOpened&&facts.contentsClosed&&facts.returned);assert.equal(captures,1);assert.equal(await page.locator('body').getAttribute('data-chapter-opened'),'true');}
  assert(!await page.locator('#bookPlayer').isVisible());assert(!await page.locator('#dialogToc').isVisible());await page.close();
 }
});

test('F-14 audio journey exercises real playback, seek, track replacement, mobile lyrics and stop',async t=>{
 const declaration=parser.parse(source).program.body.find(node=>node.type==='FunctionDeclaration'&&node.id?.name==='audioPlayback');
 assert(declaration,'audio playback workflow missing');
 const action=parser.parse(source).program.body.find(node=>node.type==='FunctionDeclaration'&&node.id?.name==='nativeAction');
 const nativeAction=require('node:vm').runInNewContext('('+source.slice(action.start,action.end)+')');
 const walk=require('node:vm').runInNewContext('('+source.slice(declaration.start,declaration.end)+')',{nativeAction});
 // A real four-second PCM stream: time, pause, seek and source changes come
 // from the browser's media engine, not overwritten media properties.
 const pcm=Buffer.alloc(44+32000,128);pcm.write('RIFF',0);pcm.writeUInt32LE(pcm.length-8,4);pcm.write('WAVEfmt ',8);pcm.writeUInt32LE(16,16);pcm.writeUInt16LE(1,20);pcm.writeUInt16LE(1,22);pcm.writeUInt32LE(8000,24);pcm.writeUInt32LE(8000,28);pcm.writeUInt16LE(1,32);pcm.writeUInt16LE(8,34);pcm.write('data',36);pcm.writeUInt32LE(32000,40);
 for(const [mobile,broken] of [[false,false],[true,false],[false,true]]){
  const page=await browser.newPage();t.after(()=>page.close());
  await page.route('http://fixture.invalid/**',route=>{if(route.request().url().includes('.wav')){const range=/bytes=(\d+)-(\d*)/.exec(route.request().headers().range||''),start=range?Number(range[1]):0,end=range&&range[2]?Math.min(Number(range[2]),pcm.length-1):pcm.length-1;return route.fulfill({status:range?206:200,contentType:'audio/wav',headers:{'Accept-Ranges':'bytes',...(range?{'Content-Range':'bytes '+start+'-'+end+'/'+pcm.length}:{})},body:pcm.subarray(start,end+1)});}return route.fulfill({contentType:'text/html',body:'<!doctype html><style>.hide{display:none}</style><main id="itemDetailPage"><button class="btnPlay">Play</button></main><main id="nowPlayingPage" class="hide"><div class="nowPlayingSongName">First track</div><button class="btnPlayPause">Pause</button><button class="btnStop'+(mobile?' hide':'')+'">Stop</button><button class="btnNextTrack">Next</button><input type="range" class="nowPlayingPositionSlider" min="0" max="100" value="0"><button class="btnLyrics'+(mobile?' hide':'')+'">Lyrics</button><button class="btnToggleContextMenu">More</button></main><main id="lyricPage" class="hide"><div class="lyricsContainer">Fixture lyric</div></main><div class="actionSheet hide"><button data-id="lyrics">View lyrics</button><button data-id="stopPlayback">Stop playback</button></div><audio preload="auto"></audio>'});});
  await page.goto('http://fixture.invalid/#/details');
  await page.evaluate(({broken})=>{
   const audio=document.querySelector('audio'),q=selector=>document.querySelector(selector);
   const navigate=()=>{for(const [id,hash] of [['itemDetailPage','#/details'],['nowPlayingPage','#/queue'],['lyricPage','#/lyrics']])q('#'+id).classList.toggle('hide',location.hash!==hash);};addEventListener('hashchange',navigate);
   q('.btnPlay').onclick=()=>{audio.src='/first.wav';audio.play();};q('.btnPlayPause').onclick=()=>audio.paused?audio.play():audio.pause();q('.nowPlayingPositionSlider').oninput=event=>{audio.currentTime=Number(event.target.value)*audio.duration/100;};
   q('.btnNextTrack').onclick=()=>{q('.nowPlayingSongName').textContent='Second track';if(!broken)audio.src='/second.wav';audio.play();};q('.btnStop').onclick=q('[data-id="stopPlayback"]').onclick=()=>{q('.actionSheet').classList.add('hide');audio.pause();audio.removeAttribute('src');audio.load();};
   const lyrics=()=>{q('.actionSheet').classList.add('hide');location.hash='#/lyrics';};q('.btnLyrics').onclick=lyrics;q('[data-id="lyrics"]').onclick=lyrics;q('.btnToggleContextMenu').onclick=()=>q('.actionSheet').classList.remove('hide');
  },{broken});
  let captures=0;const result=walk(page,mobile?'#/lyrics':'#/queue',async()=>{assert(await page.locator(mobile?'#lyricPage':'#nowPlayingPage').isVisible());assert(await page.locator('audio').evaluate(audio=>audio.paused));captures++;});
  if(broken)await assert.rejects(result,/Timeout/);else{const facts=await result;assert(facts.paused&&facts.resumed&&facts.seeked&&facts.changedSource&&facts.stopped);assert.equal(facts.firstTitle,'First track');assert.equal(facts.nextTitle,'Second track');if(mobile)assert(facts.localLyrics);}
  assert.equal(captures,1);assert.deepEqual(await page.locator('audio').evaluate(audio=>({paused:audio.paused,ready:audio.readyState,src:audio.getAttribute('src')})),{paused:true,ready:0,src:null},'native audio leaked after the journey');
  await page.close();
 }
});

test('F-14 native row capture scrolls a plain touch Genres container and returns to its first item',async t=>{
 const page=await browser.newPage({viewport:{width:412,height:915},hasTouch:true,isMobile:true});t.after(()=>page.close());
 const cards=Array.from({length:10},(_,i)=>require('../../tools/fixtures/jellyfin/library-card.cjs').legacyCard('genre'+i,'Movie','')).join('');
 await page.setContent('<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0}.scrollX{overflow-x:auto;white-space:nowrap;width:100%}.card{display:inline-block;width:200px;height:260px}.cardContent{display:block;height:200px}</style></head><body><main id="moviesPage" class="page"><h1>Movies</h1><div id="genresTab"><div class="itemsContainer scrollX">'+cards+'</div></div></main></body></html>');
 const row={states:{}};await captureFor(t,{VF_NATIVE_ROWS:'1'},row)(wrapped(page),{name:'legacy-movies-tab-4',app:'legacy',route:'#/movies',address:'',nativePage:'moviesPage',nativePanel:'genresTab'},'phone','off',{axe:false});
 assert.equal(row.error,undefined);assert(row.states.off.nativeRows.pass);assert(row.states.off.nativeRows.moved.position>20);assert(row.states.off.nativeRows.returned.position<=2);
});
test('F-14 fallback capture checks the colours native legacy Studios actually renders',async t=>{
 const page=await browser.newPage();t.after(()=>page.close());
 const card=require('../../tools/fixtures/jellyfin/library-card.cjs').legacyCard('studio','Studio','').replace('itemAction lazy" data-src=""','itemAction defaultCardBackground defaultCardBackground3" style="display:block;width:180px;height:100px;background:rgb(0,164,219);color:black"').replace('aria-label="Example"></a>','aria-label="Example"><div class="cardDefaultText cardText">Example Studio</div></a>');
 await page.setContent('<!doctype html><html><body><main id="tvRecommendedPage"><h1>TV Shows</h1><div id="studiosTab">'+card+'</div></main></body></html>');
 const item={name:'legacy-tv-tab-4',app:'legacy',route:'#/tv',address:'#/tv?tab=4',nativePage:'tvRecommendedPage',nativePanel:'studiosTab'},env={VF_LIBRARY_FALLBACK:'1'};
 const row={states:{}};await captureFor(t,env,row)(wrapped(page),item,'phone','off',{axe:false});assert.equal(row.error,undefined);assert.equal(row.states.off.libraryFallback.length,1);assert(row.states.off.libraryFallback[0].contrast>=4.5);
 await assert.rejects(captureFor(t,env)(wrapped(page),{...item,app:'modern'},'phone','off',{axe:false}),/Missing native fallback colour 2/,'modern fixtures must still cover both light colours');
 await page.locator('.cardContent').evaluate(node=>node.style.color='rgba(255,255,255,.7)');const bad={states:{}};await captureFor(t,env,bad)(wrapped(page),item,'phone','off',{axe:false});assert.match(bad.error,/contrast is below 4.5/);
 await page.locator('.card').evaluate(node=>node.remove());await assert.rejects(captureFor(t,env)(wrapped(page),item,'phone','off',{axe:false}),/Missing native fallback colour 3/);
});
test('F-14 route captures return to the top after native actions without resetting nested scroll or controls',async t=>{
 const page=await browser.newPage({viewport:{width:412,height:600}});t.after(()=>page.close());
 await page.setContent('<!doctype html><html lang="en"><head><title>Capture position</title><style>html{scroll-behavior:smooth}#rail{width:100px;overflow:auto}#rail div{width:500px}</style></head><body><main><h1>Capture start</h1><div id="rail"><div>Retain the horizontal position</div></div><div style="height:2200px"></div><input id="choice" value="keep this"><button id="action" onclick="this.dataset.clicked=String(Number(this.dataset.clicked||0)+1)">Native action</button></main></body></html>');
 await page.locator('#action').click();await page.evaluate(()=>{document.querySelector('#rail').scrollLeft=90;});
 assert(await page.evaluate(()=>scrollY)>1000,'native action did not scroll the page');
 const run=captureFor(t);await run(wrapped(page),{name:'scroll',route:'',address:''},'phone','current',{axe:false});
 assert.equal(await page.evaluate(()=>scrollY),0,'capture retained the prior action scroll position');
 assert.deepEqual(await page.evaluate(()=>({nested:document.querySelector('#rail').scrollLeft,value:document.querySelector('#choice').value,clicked:document.querySelector('#action').dataset.clicked,focused:document.activeElement.id,smooth:document.documentElement.style.scrollBehavior||getComputedStyle(document.documentElement).scrollBehavior})),{nested:90,value:'keep this',clicked:'1',focused:'action',smooth:'smooth'});
});
test('F-14 route captures leave a page already at the top unchanged',async t=>{
 const page=await open(t),before=await page.locator('h1').boundingBox();
 await captureFor(t)(wrapped(page),{name:'top',route:'',address:''},'desktop','off',{axe:false});
 assert.equal(await page.evaluate(()=>scrollY),0);assert.deepEqual(await page.locator('h1').boundingBox(),before);
});

test('F-14 TV capture focuses the real link without inventing a whole-card Tab stop',async t=>{
 const page=await browser.newPage();t.after(()=>page.close());
 await page.setContent('<!doctype html><html class="layout-tv"><body><main><h1>Users</h1><div class="card" data-userid="fixture"><div class="cardBox" style="border-radius:14px"><div class="cardScalable"><a class="cardContent" href="#profile" style="border-radius:14px 14px 0 0">Profile</a></div></div></div></main></body></html>');
 const row={states:{}};await captureFor(t,{VF_TV_FOCUS:'1'},row)(wrapped(page),{name:'users',route:'',address:''},'tv','current',{axe:false});
 const facts=row.states.current.tvFocus;
 assert.equal(row.error,undefined);assert(facts.tv&&facts.focused&&facts.visibleFocus);assert.equal(facts.target.tag,'A');assert.equal(facts.card.tabIndex,-1);
 assert.deepEqual(facts.target.radius,['14px','14px','0px','0px']);assert.deepEqual(facts.box.radius,['14px','14px','14px','14px']);
 assert.equal(await page.locator('.card').getAttribute('tabindex'),null);
 await page.evaluate(()=>document.documentElement.classList.remove('layout-tv'));
 const wrong={states:{}};await captureFor(t,{VF_TV_FOCUS:'1'},wrong)(wrapped(page),{name:'wrong-profile',route:'',address:''},'tv','current',{axe:false});
 assert.match(wrong.error,/Native TV card did not receive keyboard focus/,'a mislabeled desktop capture must not qualify as TV');
 await page.evaluate(()=>{document.documentElement.classList.add('layout-tv');document.querySelector('.cardContent').style.borderRadius='0';});
 const square={states:{}};await captureFor(t,{VF_TV_FOCUS:'1'},square)(wrapped(page),{name:'square-ring',route:'',address:''},'tv','current',{axe:false});
 assert.match(square.error,/Native Users focus no longer follows/,'a square link on a rounded card must be detected');
 await page.evaluate(()=>{document.documentElement.classList.add('mq-look-on');const style=document.createElement('style');style.id='velvetfin-theme';document.head.append(style);const card=document.querySelector('.card');card.style.contain='paint';const link=card.querySelector('.cardContent');link.style.borderRadius='14px 14px 0 0';link.style.display='block';link.style.transform='scale(1.2)';});
 const clipped={states:{}};await captureFor(t,{VF_TV_FOCUS:'1'},clipped)(wrapped(page),{name:'clipped-ring',route:'',address:''},'tv','current',{axe:false});
 assert.match(clipped.error,/enabled look clips native TV focus/,'correct radii alone must not hide paint clipping');
});

test('F-14 legacy capture verifies the requested native panel instead of accepting the first tab',async t=>{
 const page=await browser.newPage();t.after(()=>page.close());
 await page.setContent('<!doctype html><html><head><style>.hide{display:none}</style></head><body><main id="moviesPage" class="hide"><div id="genresTab">Cached genres</div></main><main id="moviesPage"><div id="first" class="pageTabContent" hidden>Movies</div><div id="genresTab" class="pageTabContent">Genres</div></main></body></html>');
 const item={name:'legacy-movies-tab-4',route:'#/movies',address:'#/movies?tab=4',nativePage:'moviesPage',nativePanel:'genresTab'};
 const row={states:{}};await captureFor(t,{},row)(wrapped(page),item,'phone','current',{axe:false});assert.equal(row.error,undefined);assert.equal(row.states.current.nativePanel.selected,true);
 await page.evaluate(()=>{document.querySelector('#moviesPage:not(.hide) #genresTab').hidden=true;document.querySelector('#moviesPage:not(.hide) #first').hidden=false;});
 const wrong={states:{}};await captureFor(t,{},wrong)(wrapped(page),item,'phone','off',{axe:false});assert.match(wrong.error,/requested native legacy tab is not selected/);
});


test('F-14 guide-provider capture waits for its lookup and dismisses only the native error before auditing the login form',async t=>{
 const declaration=parser.parse(source).program.body.find(node=>node.type==='FunctionDeclaration'&&node.id?.name==='guideProvider');assert(declaration,'guide-provider workflow missing');
 const run=require('node:vm').runInNewContext('('+source.slice(declaration.start,declaration.end)+')');
 for(const status of [200,500]){
  const page=await browser.newPage();t.after(()=>page.close());
  await page.route('http://fixture.invalid/**',route=>{
   if(route.request().url().endsWith('/LiveTv/ListingProviders/SchedulesDirect/Countries'))return route.fulfill({status,contentType:'application/json',body:'{}'});
   return route.fulfill({contentType:'text/html',body:`<!doctype html><body><div class="page" id="liveTvGuideProviderPage"><form class="formLogin"><div style="height:0;overflow:hidden"><input type="text" name="fakeusernameremembered" tabindex="-1"><input type="password" name="fakepasswordremembered" tabindex="-1"></div><label>Username<input class="txtUser"></label><label>Password<input class="txtPass" type="password"></label><button type="submit">Save</button></form></div><script>addEventListener('hashchange',async()=>{const r=await fetch('/LiveTv/ListingProviders/SchedulesDirect/Countries');if(!r.ok){const container=document.createElement('div');container.className='dialogContainer';container.innerHTML='<div class="dialog"><p>Native lookup error</p><button type="button">Acknowledge</button></div>';container.querySelector('button').onclick=()=>container.remove();document.body.append(container);}});</script>`});
  });
  await page.goto('http://fixture.invalid/');let captures=0;
  const result=await run(page,'#/dashboard/livetv/guideprovider?type=SchedulesDirect',async()=>{captures++;assert.equal(await page.locator('.dialogContainer').count(),0);assert.equal(await page.locator('.formLogin .txtUser').isVisible(),true);});
  assert.equal(captures,1);assert.equal(result.countryStatus,status);assert.equal(result.dismissedLookupError,status===500);assert.equal(result.decoys.length,2);assert(result.decoys.every(input=>input.tabIndex===-1&&!input.disabled));assert.equal(result.loginFields.length,2);assert(result.loginFields.every(input=>!input.hidden));
  const reused=await run(page,'#/dashboard/livetv/guideprovider?type=SchedulesDirect',async()=>{captures++;assert.equal(await page.locator('.dialogContainer').count(),0);});assert.equal(captures,2);assert.equal(reused.countryStatus,null);assert.equal(reused.dismissedLookupError,false);
  if(status===500){
   const original=source.slice(declaration.start,declaration.end),mutated=original.replace("        await alert.locator('button').click();\n        await alert.waitFor({ state: 'hidden', timeout: 15000 });",'');assert.notEqual(mutated,original);
   const broken=require('node:vm').runInNewContext('('+mutated+')');
   await assert.rejects(broken(page,'#/dashboard/livetv/guideprovider?type=SchedulesDirect&negative=1',async()=>assert.equal(await page.locator('.dialogContainer').count(),0)),error=>error.code==='ERR_ASSERTION');
  }
 }
});


test('F-14 library artwork capture checks TV suggestions without relaxing the Movies resume-bar requirement',async t=>{
 const {card}=require('../../tools/fixtures/jellyfin/library-card.cjs');const page=await browser.newPage();t.after(()=>page.close());
 await page.setContent('<!doctype html><main class="page">'+card('episode','Episode',{image:true,title:'Example episode'})+'</main>');
 const item={name:'modern-tv-tab-1',route:'#/tv',address:'#/tv?tab=1'},env={VF_LIBRARY_A11Y:'1'},bad={states:{}};
 await captureFor(t,env,bad)(wrapped(page),item,'desktop','current',{axe:false});
 assert.equal(bad.states.current.libraryImageAlternatives?.unnamed,1);assert.match(bad.error,/Native library thumbnails/);
 await page.locator('.cardContent img').evaluate(image=>image.alt='');const good={states:{}};
 await captureFor(t,env,good)(wrapped(page),item,'desktop','current',{axe:false});assert.equal(good.states.current.libraryImageAlternatives.unnamed,0);assert.equal(good.error,undefined);
 const movies={states:{}};await captureFor(t,env,movies)(wrapped(page),{...item,name:'modern-movies-tab-0',route:'#/movies'},'desktop','current',{axe:false});assert.match(movies.error,/Native library resume bars/);
});


function nativeKeyboardScroll(){
 const declaration=parser.parse(source).program.body.find(node=>node.type==='FunctionDeclaration'&&node.id?.name==='keyboardScroll');
 assert(declaration,'keyboard-scroll workflow missing');
 return require('node:vm').runInNewContext('('+source.slice(declaration.start,declaration.end)+')');
}

test('F-14 guide keyboard probe requires native Tab focus, a visible outline and real scrolling for LTR and RTL',async t=>{
 const run=nativeKeyboardScroll();
 for(const direction of ['ltr','rtl']){
  const page=await browser.newPage({viewport:{width:600,height:400}});t.after(()=>page.close());
  await page.setContent('<!doctype html><html dir="'+direction+'"><style>.timeslotHeaders{width:300px;overflow-x:auto;white-space:nowrap;color:white;background:#101010}.timeslotHeadersInner{width:1200px}body{background:#101010}</style><button class="btnGuideViewSettings">Guide options</button><div class="timeslotHeaders scrollX guideScroller" tabindex="0"><div class="timeslotHeadersInner">12:00 12:30 13:00 13:30</div></div><button>After guide</button>');
  const options={selector:'.timeslotHeaders.scrollX.guideScroller',preceding:page.locator('.btnGuideViewSettings'),label:'Native guide time header'};
  await page.addStyleTag({path:path.join(root,'plugin/src/Jellyfin.Plugin.Velvetfin/Assets/home.css')});const result=await run(page,options);assert.equal(result.focused,true);assert(result.outlineWidth>=2);assert.equal(result.outlineColor,result.textColor);assert(Math.abs(result.after-result.before)>1);assert.equal(result.direction,direction);
  await page.locator('.timeslotHeaders').evaluate(node=>node.removeAttribute('tabindex'));await assert.rejects(run(page,options),/Native guide time header is not keyboard accessible/);
 }
});

test('F-14 log keyboard probe checks focus on short output and scrolls long lines with the native arrow key',async t=>{
 const page=await browser.newPage({viewport:{width:600,height:400}});t.after(()=>page.close());
 await page.setContent('<!doctype html><main id="logPage"><button>Watch</button><code><pre tabindex="0" style="width:160px;overflow:auto;white-space:pre-wrap">Short output</pre></code><button>Copy</button></main>');
 await page.addStyleTag({path:path.join(root,'plugin/src/Jellyfin.Plugin.Velvetfin/Assets/home.css')});
 const options={selector:'#logPage code > pre',preceding:page.getByRole('button',{name:'Watch'}),label:'Native log output',requireOverflow:false};
 const run=nativeKeyboardScroll(), pre=page.locator(options.selector);
 const short=await run(page,options);
 assert.equal(short.focused,true);assert.equal(short.max,0);assert.equal(short.key,undefined);
 await pre.evaluate(node=>node.textContent='LongLogLine'.repeat(80));
 const long=await run(page,options);
 assert.equal(long.key,'ArrowRight');assert(long.after>long.before);assert.equal(long.outlineColor,long.textColor);
 await pre.evaluate(node=>node.style.outline='none');
 await assert.rejects(run(page,options),/Native log output has no visible focus outline/);
});

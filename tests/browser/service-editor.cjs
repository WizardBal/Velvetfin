/* Real-browser service editor and grouping regression with a local Jellyfin API boundary. */
'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../..');
process.env.PLAYWRIGHT_BROWSERS_PATH=path.join(root,'.test-results/playwright-browsers');
const engines=require('../../tools/test-deps/node_modules/playwright');
const engine=process.argv[2]||'chromium';
const {assetPath}=require('../../tools/test_assets.cjs');
const css=['plugin/src/Jellyfin.Plugin.Velvetfin/Assets/theme-core.css','plugin/src/Jellyfin.Plugin.Velvetfin/Assets/home.css','plugin/src/Jellyfin.Plugin.Velvetfin/Assets/customize.css'].map(file=>fs.readFileSync(path.join(root,file),'utf8')).join('\n');
const customizeJs=fs.readFileSync(assetPath('customize.js',__filename),'utf8');
const browseJs=fs.readFileSync(assetPath('browse.js',__filename),'utf8');
const source=require('../../tools/source-fixture.cjs').injectRuntimeExports(fs.readFileSync(assetPath('velvetfin.js',__filename),'utf8'), 'window.serviceBrowserTest={Services,Prefs,BROWSE,Browse};\n');
const html=`<!doctype html><html class="layout-desktop"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style><style>
:root{--mq-bg-rgb:11 12 15;--mq-raised-rgb:27 28 34;--mq-text-rgb:245 245 247;--mq-dim-rgb:152 153 162;--mq-radius:14px}body{margin:0;background:#0b0c0f;color:#eee;font:16px system-ui}.skinHeader{height:56px;display:flex;justify-content:flex-end;align-items:center}.headerUserButton{width:40px;height:40px}.hide,[hidden]{display:none!important}
</style><script id="velvetfin-config" type="application/json">{"home":true,"theme":true}</script></head><body><header class="skinHeader"><div><button class="headerUserButton" aria-label="Profile">U</button></div></header></body></html>`;
const fixtures=[
 {Id:'shared',Name:'Shared show',Type:'Series',Studios:[{Name:'Netflix'},{Name:'BBC One'}],Tags:['BBC iPlayer'],UserData:{}},
 {Id:'movie',Name:'BBC film',Type:'Movie',Studios:[{Name:'BBC One'}],Tags:['BBC iPlayer'],UserData:{}},
 {Id:'hidden',Name:'Netflix only',Type:'Series',Studios:[{Name:'Netflix'}],Tags:[],UserData:{}},
 {Id:'other',Name:'Independent film',Type:'Movie',Studios:[{Name:'Independent'}],Tags:[],UserData:{}}
];
async function main(){
 assert(engines[engine],`unknown engine ${engine}`);const browser=await engines[engine].launch({headless:true});let checks=0;
 try {let desktopInputHeights=null;for(const [width,height,touch] of [[1440,900,false],[390,844,true]]){
  const page=await browser.newPage({viewport:{width,height},hasTouch:touch,isMobile:touch}),errors=[];page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/*',route=>{const u=new URL(route.request().url());if(u.origin!=='https://service.test')return route.abort();const chunk=/^\/web\/velvetfin\/(browse|customize|details|preview|repairs|services)\.js$/.exec(u.pathname);if(chunk)return route.fulfill({status:200,contentType:'application/javascript; charset=utf-8',body:fs.readFileSync(assetPath(chunk[1]+'.js',__filename),'utf8')});if(route.request().isNavigationRequest())return route.fulfill({contentType:'text/html; charset=utf-8',body:html});return route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="2" height="2"></svg>'});});
  await page.addInitScript(items=>{
   window.fixtureOffline=false;window.fixtureReads=0;window.ApiClient={serverId:()=> 'server',getCurrentUserId:()=> 'viewer',getUrl:(p,params)=>{const u=new URL('/'+p.replace(/^\//,''),location.origin);for(const [k,v]of Object.entries(params||{}))u.searchParams.set(k,v);return u.href;},
    getJSON:async url=>{const u=new URL(url),route=u.pathname;if(route.includes('DisplayPreferences/velvetfin'))return {CustomPrefs:JSON.parse(localStorage.getItem('fixturePrefs')||'{}')};if(route.includes('DisplayPreferences/marquee'))return {CustomPrefs:{}};if(route.includes('Velvetfin/Settings'))return {defaultHidden:[],textTitles:[]};if(route.includes('UserViews'))return {Items:[{Id:'mixed',Name:'Library',CollectionType:'mixed'}]};if(route==='/Items'){window.fixtureReads++;if(window.fixtureOffline)throw Error('offline');const from=Number(u.searchParams.get('StartIndex')||0),limit=Number(u.searchParams.get('Limit')||1000);return {Items:items.slice(from,from+limit),TotalRecordCount:items.length};}return {Items:[]};},
    ajax:async options=>{if(window.fixtureHoldSave)await new Promise(resolve=>window.fixtureReleaseSave=()=>{window.fixtureReleaseSave=null;resolve();});if(window.fixtureFailSave)throw Object.assign(new Error('save failed'),{status:503});localStorage.setItem('fixturePrefs',JSON.stringify(JSON.parse(options.data).CustomPrefs));return {};}};
  },fixtures);
  async function boot(reload=false){if(reload)await page.reload();else await page.goto('https://service.test/web/#/home');await page.addScriptTag({content:customizeJs});await page.addScriptTag({content:browseJs});await page.addScriptTag({content:source});await page.locator('.mqx-hbtn').waitFor({state:'visible'});}
  async function open(){const button=page.locator('.mqx-hbtn');await button.focus();await page.keyboard.press('Enter');await page.locator('.mqx-panel').waitFor({state:'visible'});const section=page.locator('[aria-controls="mqx-sec-service-groups"]');if(await section.getAttribute('aria-expanded')==='false')await section.click();}
  async function done(){await page.locator('.mqx-done').click();await page.locator('.mqx-panel').waitFor({state:'hidden'});await page.waitForTimeout(250);}
  async function assertFit(){await page.waitForTimeout(350);const measured=await page.evaluate(()=>{const panel=document.querySelector('.mqx-panel'),box=panel.getBoundingClientRect(),visible=[...panel.querySelectorAll('input,textarea,select,button')].filter(e=>e.getClientRects().length&&!e.closest('[hidden]'));return {left:box.left,right:box.right,bottom:box.bottom,scroll:panel.scrollWidth,client:panel.clientWidth,document:document.documentElement.scrollWidth,overflow:[...document.querySelectorAll('*')].filter(e=>e.getBoundingClientRect().right>innerWidth+1).slice(0,6).map(e=>e.outerHTML.slice(0,160)),controls:visible.map(e=>{const r=e.getBoundingClientRect();return {left:r.left,right:r.right,width:r.width};})};});assert(measured.left>=-1&&measured.right<=width+1&&measured.bottom<=height+1,`${engine}/${width} panel escapes viewport`);assert(measured.scroll<=measured.client+1&&measured.document<=width+1,`${engine}/${width} panel has horizontal overflow: ${JSON.stringify(measured)}`);assert(measured.controls.every(r=>r.width>0&&r.left>=measured.left-1&&r.right<=measured.right+1),`${engine}/${width} editor control escapes panel`);checks+=3;}
  async function groupIds(){return page.evaluate(async()=>Object.fromEntries((await window.serviceBrowserTest.Services.groups()).map(g=>[g.key,g.shows.map(item=>item.Id)])));}
  await boot();await open();await assertFit();
  await page.getByRole('button',{name:'Add service',exact:true}).click();await assertFit();
  const editorInputs=page.locator('.mqx-service-editor .mqx-service-input');assert.equal(await editorInputs.count(),3);
  const inputHeights=await editorInputs.evaluateAll(nodes=>nodes.map(node=>node.getBoundingClientRect().height));
  if(touch){
   assert(await page.evaluate(()=>matchMedia('(pointer: coarse)').matches||matchMedia('(any-pointer: coarse)').matches),'touch fixture must expose a coarse pointer');
   assert(inputHeights.every(height=>height>=44),`${engine}/${width} coarse service editor inputs must be at least 44px high: ${JSON.stringify(inputHeights)}`);
   const inputWidths=await editorInputs.evaluateAll(nodes=>nodes.map(node=>node.getBoundingClientRect().width));
   assert(inputWidths.every(inputWidth=>inputWidth>=44),`${engine}/${width} coarse service editor inputs must be at least 44px wide: ${JSON.stringify(inputWidths)}`);
   assert.equal(inputHeights[1],desktopInputHeights[1],'coarse target rule must not enlarge the already-tall aliases textarea');checks+=4;
  }else{
   assert(await page.evaluate(()=>matchMedia('(pointer: fine)').matches),'desktop fixture must expose a fine pointer');
   assert(inputHeights[0]<44&&inputHeights[2]<44,'fine-pointer service name and search fields must retain their pre-touch-target size');
   assert(inputHeights[1]>44,'fine-pointer aliases textarea must retain its naturally taller three-row size');checks++;
   desktopInputHeights=inputHeights;checks++;
  }
  await page.getByRole('button',{name:'Find detected names',exact:true}).click();await page.getByLabel('Detected metadata names').waitFor({state:'visible'});
  const axes=await page.locator('.mqx-service-editor').evaluate(editor=>{
   const input=editor.querySelector('.mqx-service-input'), matches=editor.querySelector('.mqx-service-select');
   const read=(inline,block)=>{
    const size=(node,property)=>getComputedStyle(node)[property];
    return [size(editor,'min'+inline),size(input,'min'+inline),size(input,'min'+block),size(matches,'max'+inline)];
   };
   const horizontal=read('Width','Height');
   editor.style.writingMode='vertical-rl';
   const vertical=read('Height','Width');
   editor.style.removeProperty('writing-mode');
   return {horizontal,vertical};
  });
  assert.deepEqual(axes.vertical,axes.horizontal,'editor and detected-name control limits follow the writing mode');checks++;
  await page.getByLabel('Search detected metadata').fill('bbc');await page.getByLabel('Detected metadata names').selectOption({label:'BBC One (Studio/network)'});
  await page.getByRole('button',{name:'Add selected match',exact:true}).click();assert.equal(await page.getByLabel('Matching metadata names').inputValue(),'BBC One');checks++;
  await page.getByLabel('Service name',{exact:true}).fill('BBC');await page.getByLabel('Matching metadata names').fill('BBC One\nBBC iPlayer');await page.getByRole('button',{name:'Save service',exact:true}).focus();await page.keyboard.press('Enter');
  const focusLabel=()=>page.evaluate(()=>document.activeElement.getAttribute('aria-label')||document.activeElement.textContent.trim());
  assert.equal(await focusLabel(),'Edit service BBC');
  await page.keyboard.press('Enter');await page.getByRole('button',{name:'Cancel',exact:true}).focus();await page.keyboard.press('Enter');assert.equal(await focusLabel(),'Edit service BBC');
  await page.evaluate(()=>document.querySelector('.headerUserButton').focus());await page.keyboard.press('Tab');assert.equal(await focusLabel(),'Close');
  await page.evaluate(()=>document.querySelector('.headerUserButton').focus());await page.keyboard.press('Shift+Tab');assert.equal(await focusLabel(),'Close');checks+=4;
  await page.getByRole('switch',{name:'Show Netflix'}).click();await done();await boot(true);await open();
  assert.equal(await page.getByRole('switch',{name:'Show Netflix'}).getAttribute('aria-checked'),'false');assert.equal(await page.getByRole('switch',{name:'Show BBC'}).getAttribute('aria-checked'),'true');checks+=2;
  let groups=await groupIds(),custom=Object.keys(groups).find(key=>key.startsWith('custom-'));assert(custom,'custom service missing after reload');assert.deepEqual(groups[custom],['shared','movie']);assert.deepEqual(groups.networks,['other']);assert(!groups.netflix);checks+=4;
  await done();
  // Exercise a persisted explicit order through the panel, rendered Home bar,
  // and its See all action. Hidden and empty groups keep their saved positions.
  await page.evaluate(async id=>{const {Prefs}=window.serviceBrowserTest;await Prefs.save({serviceGroups:{custom:{'custom-a':{name:'Independent',aliases:['Independent']},'custom-empty':{name:'Empty',aliases:['no match']},'custom-hidden':{name:'Hidden',aliases:['Netflix']}},hidden:{'custom-hidden':true},order:['custom-empty','custom-hidden','custom-a',id]}});},custom);
  await open();assert.deepEqual(await page.locator('.mqx-service-group').evaluateAll(rows=>rows.map(row=>row.getAttribute('data-service-id'))),['custom-empty','custom-hidden','custom-a',custom]);checks++;
  const groupAxes=await page.locator('.mqx-service-group').first().evaluate(group=>{
   const before=getComputedStyle(group);
   const horizontal=[before.borderTopWidth,before.paddingTop];
   group.style.writingMode='vertical-rl';
   const after=getComputedStyle(group);
   const vertical=[after.borderRightWidth,after.paddingRight];
   group.style.removeProperty('writing-mode');
   return {horizontal,vertical};
  });
  assert.deepEqual(groupAxes.vertical,groupAxes.horizontal,'service group divider and spacing follow the block start');checks++;
  await done();
  const ordered=await page.evaluate(async()=>{const {Services,BROWSE,Browse}=window.serviceBrowserTest,groups=await Services.groups(),host=document.createElement('div'),slot=document.createElement('div');host.id='orderedServices';host.append(slot);document.body.append(host);Services.render(slot,groups,'bar');let opened;const previous=Browse.open;Browse.open=key=>{opened=key;};host.querySelector('.mqh-svc-all').click();Browse.open=previous;const titles=await BROWSE.resolve(opened).source.window();return {keys:groups.map(g=>g.key),opened,titles:titles.map(x=>x.Id),labels:[...host.querySelectorAll('.mqh-chip')].map(x=>x.textContent)};});
  assert.deepEqual(ordered.keys,['custom-a',custom]);assert.equal(ordered.opened,'service:custom-a');assert.deepEqual(ordered.titles,['other']);assert(ordered.labels[0].includes('Independent')&&ordered.labels[1].includes('BBC'));checks+=4;
  await page.evaluate(async()=>{const {Prefs}=window.serviceBrowserTest;document.getElementById('orderedServices').remove();await Prefs.save({serviceGroups:{custom:{'custom-a':null,'custom-empty':null,'custom-hidden':null},hidden:{}}});});
  await page.evaluate(async()=>{const host=document.createElement('div'),slot=document.createElement('div');host.id='actualServices';host.append(slot);document.body.append(host);window.serviceBrowserTest.Services.render(slot,await window.serviceBrowserTest.Services.groups(),'bar');});
  await page.locator('#actualServices .mqh-chip').first().waitFor({state:'visible'});const labels=await page.locator('#actualServices .mqh-chip').allTextContents();assert(labels.some(x=>x.includes('BBC'))&&labels.some(x=>x.includes('Other'))&&!labels.some(x=>x.includes('Netflix')));checks++;
  const tabs=page.locator('#actualServices [role="tab"]'), panel=page.locator('#actualServices [role="tabpanel"]');
  assert.equal(await tabs.count(),2);assert.equal(await tabs.nth(0).getAttribute('aria-selected'),'true');assert.equal(await tabs.nth(0).getAttribute('tabindex'),'0');assert.equal(await tabs.nth(1).getAttribute('tabindex'),'-1');assert.equal(await panel.getAttribute('aria-labelledby'),await tabs.nth(0).getAttribute('id'));checks+=5;
  await tabs.nth(0).focus();await page.keyboard.press('ArrowRight');assert.equal(await tabs.nth(1).evaluate(el=>el===document.activeElement),true);assert.equal(await tabs.nth(1).getAttribute('aria-selected'),'true');assert.equal(await tabs.nth(0).getAttribute('aria-selected'),'false');assert.equal(await panel.getAttribute('aria-labelledby'),await tabs.nth(1).getAttribute('id'));checks+=4;
  await page.keyboard.press('ArrowRight');assert.equal(await tabs.nth(0).evaluate(el=>el===document.activeElement),true);await page.keyboard.press('End');assert.equal(await tabs.nth(1).evaluate(el=>el===document.activeElement),true);await page.keyboard.press('Home');assert.equal(await tabs.nth(0).evaluate(el=>el===document.activeElement),true);checks+=3;
  await page.locator('#actualServices .mqh-svc-bar').evaluate(el=>el.dir='rtl');await page.keyboard.press('ArrowLeft');assert.equal(await tabs.nth(1).evaluate(el=>el===document.activeElement),true);await page.keyboard.press('ArrowRight');assert.equal(await tabs.nth(0).evaluate(el=>el===document.activeElement),true);checks+=2;
  await page.evaluate(()=>{const host=document.createElement('div'),slot=document.createElement('div');host.id='singleService';host.style.width='150px';host.append(slot);document.body.append(host);window.serviceBrowserTest.Services.render(slot,[{key:'custom-one',name:'One',shows:[]}],'bar');});
  const single=page.locator('#singleService [role="tab"]');await single.focus();await page.keyboard.press('ArrowRight');assert.equal(await single.evaluate(el=>el===document.activeElement),true);assert.equal(await single.getAttribute('aria-selected'),'true');assert.equal(await single.getAttribute('tabindex'),'0');checks+=3;
  await page.evaluate(()=>{const host=document.createElement('div'),slot=document.createElement('div');host.id='overflowServices';host.style.width='150px';host.append(slot);document.body.append(host);window.serviceBrowserTest.Services.render(slot,Array.from({length:8},(_,i)=>({key:'custom-'+i,name:'Service '+i,shows:[]})),'bar');});
  const many=page.locator('#overflowServices [role="tab"]'), bar=page.locator('#overflowServices [role="tablist"]');assert(await bar.evaluate(el=>el.scrollWidth>el.clientWidth));await many.nth(0).focus();await page.keyboard.press('ArrowRight');assert.equal(await many.nth(1).evaluate(el=>el===document.activeElement),true);await bar.evaluate(el=>el.dir='rtl');await page.keyboard.press('Home');await page.keyboard.press('ArrowRight');assert.equal(await many.nth(7).evaluate(el=>el===document.activeElement),true);assert.equal(await many.nth(7).getAttribute('aria-selected'),'true');assert.equal(await many.nth(0).getAttribute('tabindex'),'-1');checks+=5;
  await page.evaluate(()=>{const host=document.createElement('div'),slot=document.createElement('div');host.id='tileServices';host.append(slot);document.body.append(host);window.serviceBrowserTest.Services.render(slot,[{key:'custom-one',name:'One',shows:[]}],'tiles');});
  const tile=page.locator('#tileServices .mqh-svc-tile');await tile.focus();await page.keyboard.press('Enter');await page.locator('#tileServices .mqh-svc-close').focus();await page.keyboard.press('Enter');assert(await tile.evaluate(node=>node===document.activeElement));checks++;
  await tile.focus();await page.keyboard.press('Enter');await page.locator('#tileServices .mqh-svc-close').focus();await page.goBack();await page.waitForFunction(()=>document.querySelector('#tileServices .mqh-svc-panel').hidden);assert(await tile.evaluate(node=>node===document.activeElement));checks++;
  await page.evaluate(()=>document.getElementById('tileServices').remove());
  await page.evaluate(()=>{document.getElementById('actualServices').remove();document.getElementById('singleService').remove();document.getElementById('overflowServices').remove();});await open();
  await page.getByRole('button',{name:'Edit service BBC'}).click();await page.getByLabel('Service name',{exact:true}).fill('BBC UK');await page.getByLabel('Matching metadata names').fill('BBC One\nBBC iPlayer\nBBC Two');await page.getByRole('button',{name:'Save service',exact:true}).click();await done();await boot(true);await open();
  assert.equal(await page.getByRole('switch',{name:'Show BBC UK'}).getAttribute('aria-checked'),'true');await page.getByRole('switch',{name:'Show BBC UK'}).click();await done();groups=await groupIds();assert(!groups[custom]);assert.deepEqual(groups.networks,['other']);checks+=3;
  await open();await page.getByRole('button',{name:'Remove service BBC UK'}).focus();await page.keyboard.press('Enter');assert.equal(await focusLabel(),'Add service');checks++;await done();groups=await groupIds();assert.deepEqual(groups.networks,['movie','other']);checks++;
  await open();await page.getByRole('switch',{name:'Show Netflix'}).click();
  const saveAlert=page.locator('.mqx-service-save-error'),pendingClose=page.locator('.mqx-service-pending-close');
  const doneButton=page.locator('.mqx-done'),headerClose=page.locator('.mqx-head .mqx-x');
  const assertFocused=async (control,message)=>assert(await control.evaluate(node=>node===document.activeElement),message);
  const tabTo=async (key,control,message)=>{await page.keyboard.press(key);await assertFocused(control,message);};
  await page.clock.install();
  const savedPrefs=await page.evaluate(()=>{window.fixtureHoldSave=true;window.fixtureFailSave=true;return localStorage.getItem('fixturePrefs');});
  await doneButton.focus();await page.keyboard.press('Enter');
  await page.waitForFunction(()=>typeof window.fixtureReleaseSave==='function');
  assert.match(await saveAlert.innerText(),/^Saving settings/);
  assert(await doneButton.isDisabled());
  await assertFocused(saveAlert,'starting a save moves focus before Done is disabled');
  await tabTo('Tab',saveAlert,'Tab stays on the saving alert while all controls are disabled');
  await tabTo('Shift+Tab',saveAlert,'Shift+Tab stays on the saving alert while all controls are disabled');
  await page.clock.fastForward(15000);
  await pendingClose.waitFor({state:'visible'});
  assert.match(await saveAlert.innerText(),/^Saving is taking longer/);
  await tabTo('Tab',pendingClose,'Tab reaches the Close button once it is available');
  await tabTo('Shift+Tab',pendingClose,'Shift+Tab wraps within the only enabled control');
  await tabTo('Tab',pendingClose,'Tab wraps within the only enabled control');
  await page.evaluate(()=>window.fixtureReleaseSave());
  await pendingClose.waitFor({state:'hidden'});
  assert.match(await saveAlert.innerText(),/^Settings could not be saved/);
  assert(await doneButton.isEnabled());
  await assertFocused(saveAlert,'a failed save moves focus from the hidden pending Close to the error alert');
  await tabTo('Tab',doneButton,'Tab moves from the failed-save alert to Done');
  await tabTo('Tab',headerClose,'Tab wraps from Done to the header Close');
  await tabTo('Shift+Tab',doneButton,'Shift+Tab wraps from the header Close to Done');
  assert.equal(await page.evaluate(()=>localStorage.getItem('fixturePrefs')),savedPrefs,'the rejected save leaves the stored preferences unchanged');
  await page.evaluate(()=>{window.fixtureHoldSave=false;window.fixtureFailSave=false;});
  await page.keyboard.press('Escape');
  await page.locator('.mqx-panel').waitFor({state:'hidden'});
  await assertFocused(page.locator('.mqx-hbtn'),'Escape returns focus to the opener after a failed save');checks++;
  await open();await page.getByRole('switch',{name:'Show Netflix'}).click();await page.evaluate(()=>window.fixtureHoldSave=true);await page.locator('.mqx-done').focus();await page.keyboard.press('Enter');
  await page.locator('.mqx-service-pending-close').waitFor({state:'visible',timeout:20000});await page.keyboard.press('Shift+Tab');assert(await page.locator('.mqx-service-pending-close').evaluate(node=>node===document.activeElement));checks++;
  await page.evaluate(()=>{location.hash='#/changed-route';window.fixtureReleaseSave();});await page.locator('.mqx-panel').waitFor({state:'hidden'});assert(!await page.locator('.mqx-hbtn').evaluate(node=>node===document.activeElement));checks++;await page.evaluate(()=>window.fixtureHoldSave=false);
  await open();await page.getByRole('switch',{name:'Show Netflix'}).click();await page.evaluate(()=>window.fixtureHoldSave=true);await page.locator('.mqx-done').focus();await page.keyboard.press('Enter');await page.waitForFunction(()=>typeof window.fixtureReleaseSave==='function');await page.evaluate(()=>{document.querySelector('.headerUserButton').focus();window.fixtureReleaseSave();});await page.locator('.mqx-panel').waitFor({state:'hidden'});assert(await page.locator('.headerUserButton').evaluate(node=>node===document.activeElement));checks++;await page.evaluate(()=>window.fixtureHoldSave=false);
  await open();await page.getByRole('switch',{name:'Show Netflix'}).click();await page.evaluate(()=>window.fixtureHoldSave=true);await page.locator('.mqx-done').focus();await page.keyboard.press('Enter');await page.locator('.mqx-service-pending-close').waitFor({state:'visible',timeout:20000});await page.locator('.mqx-service-pending-close').focus();await page.evaluate(()=>window.fixtureReleaseSave());await page.locator('.mqx-panel').waitFor({state:'hidden'});assert(await page.locator('.mqx-hbtn').evaluate(node=>node===document.activeElement));checks++;await page.evaluate(()=>window.fixtureHoldSave=false);
  await open();await page.getByRole('button',{name:'Add service',exact:true}).click();await page.getByLabel('Service name',{exact:true}).fill('Netflix');await page.getByRole('button',{name:'Save service',exact:true}).click();assert.match(await page.locator('.mqx-service-error').innerText(),/already exists/i);checks++;
  await page.getByLabel('Service name',{exact:true}).fill('Example');await page.evaluate(()=>{window.serviceBrowserTest.Services.invalidate();window.fixtureOffline=true;});await page.getByRole('button',{name:'Find detected names',exact:true}).click();await page.getByText('Detected names are unavailable. Retry to load them.').waitFor();assert(await page.getByRole('button',{name:'Retry detected names'}).isEnabled());checks++;
  await page.evaluate(()=>{window.fixtureOffline=false;});await page.getByRole('button',{name:'Retry detected names'}).click();await page.getByLabel('Detected metadata names').waitFor({state:'visible'});await page.keyboard.press('Escape');await page.locator('.mqx-panel').waitFor({state:'hidden'});checks++;
  assert.deepEqual(errors,[],`${engine}/${width} uncaught browser errors`);checks++;await page.close();
 }}finally{await browser.close();}
 console.log(`${engine}: ${checks} service-editor browser checks passed`);
}
main().catch(error=>{console.error(error.stack||error);process.exitCode=1;});

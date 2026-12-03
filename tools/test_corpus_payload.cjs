/* Test-data sensitivity only: each real engine must execute the unsafe control. */
'use strict';
const{test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),crypto=require('node:crypto'),path=require('node:path'),{spawnSync}=require('node:child_process');
const root=path.resolve(__dirname,'..');process.env.PLAYWRIGHT_BROWSERS_PATH=path.join(root,'.test-results/playwright-browsers');
require('./browser/offline_launch.cjs');
const playwright=require('./test-deps/node_modules/playwright');
const result=spawnSync('python',['-c','from tools.rig.make_library import HTML_SENTINEL; print(HTML_SENTINEL)'],{cwd:root,encoding:'utf8'});assert.equal(result.status,0,result.stderr);const payload=result.stdout.trim();
const observations=[];
for(const engine of ['chromium','firefox','webkit'])test(engine+' fixture HTML uses a real decodable image and an active execution sentinel',async()=>{
 const browser=await playwright[engine].launch({headless:true,proxy:{server:'http://127.0.0.1:9'}}),page=await browser.newPage(),requests=[],record={engine,version:browser.version(),passed:false,payloadSha256:crypto.createHash('sha256').update(payload).digest('hex')};page.on('request',request=>{if(/^https?:/.test(request.url()))requests.push(request.url());});
 try{
  await page.goto('about:blank');await page.evaluate(payload=>{window.__velvetfinXss=false;document.body.innerHTML=payload;},payload);
  await page.waitForFunction(()=>window.__velvetfinXss===true&&document.querySelector('img')?.complete,{timeout:5000});record.unsafe=await page.evaluate(()=>({sentinel:window.__velvetfinXss,naturalWidth:document.querySelector('img').naturalWidth}));assert.equal(record.unsafe.naturalWidth,1);assert.deepEqual(requests,[],'the injection control must not depend on a missing or external URL');
  await page.evaluate(payload=>{window.__velvetfinXss=false;document.body.textContent=payload;},payload);await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));record.escaped={sentinel:await page.evaluate(()=>window.__velvetfinXss),images:await page.locator('img').count(),text:await page.locator('body').innerText()};assert.equal(record.escaped.sentinel,false);assert.equal(record.escaped.images,0);assert.equal(record.escaped.text,payload);record.passed=true;
 }finally{record.httpRequests=requests;observations.push(record);fs.writeFileSync(path.join(root,'.test-results/corpus-payload-browser-details.json'),JSON.stringify(observations,null,2)+'\n');await browser.close();}
});

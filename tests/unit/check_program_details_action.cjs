'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),http=require('node:http'),Module=require('node:module');
const root=path.resolve(__dirname,'../..');process.env.PLAYWRIGHT_BROWSERS_PATH=path.join(root,'.test-results/playwright-browsers');
const {chromium}=require('../../tools/test-deps/node_modules/playwright');
function loadPerform(){
 const file=path.join(root,'plugin/tools/rig/e2e/program.js'),source=fs.readFileSync(file,'utf8'),module={exports:{}},local=Module.createRequire(file);
 const get=name=>name==='node:fs'?{readFileSync:()=>'{"users":{}}',mkdirSync(){}}:name==='./playwright'?{ROOT:root,sleep:async()=>{}}:local(name);
 vm.runInThisContext('(function(require,module,exports){'+source+'\nmodule.exports.performForTest=perform;\n})',{filename:file})(get,module,module.exports);return module.exports.performForTest;
}
const html=`<!doctype html><html><body><main class="mqh-root"><div class="mqh-row"><div class="mqh-card" data-id="resume" style="width:180px;height:100px"><button style="width:180px;height:100px" onclick="window.resumes++;location.hash='#/video'">Resume</button></div><div class="mqh-card" data-id="chosen" style="width:180px;height:100px"><a class="mqh-hit" data-action="link" href="#/details?id=chosen" onclick="document.querySelector('#itemDetailPage').classList.remove('hide')" style="display:block;width:180px;height:100px">Details</a></div></div></main><div id="itemDetailPage" class="hide"></div><script>window.resumes=0;</script></body></html>`;
test('generated details action uses the actual detail link after a Resume card and safely skips when none exists',{timeout:60000},async t=>{
 const server=http.createServer((request,response)=>{response.writeHead(200,{'Content-Type':'text/html'});response.end(html)});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>server.close(resolve)));
 const browser=await chromium.launch({headless:true});t.after(()=>browser.close());const raw=await browser.newPage();await raw.goto('http://127.0.0.1:'+server.address().port+'/web/#/home');
 const page={raw,async waitFor(fn,options,arg){return raw.waitForFunction(fn,arg,{...options,timeout:1000})}},{clickDetails}=require('../../plugin/tools/rig/e2e/details-action'),perform=loadPerform();
 await assert.doesNotReject(clickDetails(page),'Details action must open a details link without starting Resume');const first=await raw.evaluate(()=>({hash:location.hash,resumes:window.resumes}));assert.deepEqual(first,{hash:'#/details?id=chosen',resumes:0});
 await raw.goto('http://127.0.0.1:'+server.address().port+'/web/#/home');await raw.reload();assert.equal(await clickDetails(page,{required:false}),'chosen','Optional Details must click a visible link');assert.deepEqual(await raw.evaluate(()=>({hash:location.hash,resumes:window.resumes})),{hash:'#/details?id=chosen',resumes:0});
 await raw.goto('http://127.0.0.1:'+server.address().port+'/web/#/home');await raw.reload();await assert.doesNotReject(perform(page,{}, {action:'details',value:0}),'Details action must open a details link without starting Resume');assert.deepEqual(await raw.evaluate(()=>({hash:location.hash,resumes:window.resumes})),{hash:'#/details?id=chosen',resumes:0});
 await raw.goto('http://127.0.0.1:'+server.address().port+'/web/#/home');await raw.locator('[data-id="chosen"]').evaluate(node=>node.remove());await assert.rejects(clickDetails(page,{timeout:200}),/no eligible item link|Timeout/);
 await raw.reload();await raw.locator('[data-id="chosen"] .mqh-hit').evaluate(node=>node.setAttribute('href','#/details?id=wrong'));await assert.rejects(clickDetails(page),/Timeout/,'A Details route for a different item must fail the journey assertion');
});

'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),Module=require('node:module');
const root=path.resolve(__dirname,'../..');
process.env.PLAYWRIGHT_BROWSERS_PATH=path.join(root,'.test-results/playwright-browsers');
const {chromium}=require(path.join(root,'tools/test-deps/node_modules/playwright'));
const auditPath=process.env.VELVETFIN_AUDIT_JS||path.join(root,'plugin/tools/rig/e2e/audit.js');
// Resolve the production module's relative dependencies from its real directory;
// the selected audit bytes themselves are not transformed.
const virtualName=path.join(root,'plugin/tools/rig/e2e/__touch_audit_fixture__.js');
const auditModule=new Module(virtualName,module);auditModule.filename=virtualName;auditModule.paths=Module._nodeModulePaths(path.dirname(virtualName));
auditModule._compile(fs.readFileSync(auditPath,'utf8'),virtualName);
const {geometry}=auditModule.exports;
// proves: VF-0482
test('touch audit checks owned controls themselves and descendants, excluding hidden and native controls', {timeout:30000},async()=>{
 const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage({viewport:{width:800,height:600}});
  await page.setContent(`<!doctype html><style>button,a,[role=button],input,select,textarea{display:inline-block;box-sizing:border-box;border:0;padding:0;vertical-align:top}label.large{display:inline-flex;width:48px;height:48px}.small{width:30px;height:30px}.boundary{width:43.5px;height:43.5px}.fine{width:44px;height:44px}</style>
   <button class="mqx-hbtn small" aria-label="owned root button"></button>
   <div class="mqh-root"><button class="small" aria-label="owned descendant button"></button><a href="#details" class="small" aria-label="owned anchor"></a><span role="button" class="small" aria-label="owned role button"></span><button class="boundary" aria-label="at tolerance"></button><a href="#ok" class="fine" aria-label="large owned link"></a><select class="small" aria-label="owned select"><option>One</option></select><input type="color" class="small" aria-label="owned color"><input type="range" class="small" aria-label="owned range"><textarea class="small" aria-label="owned textarea"></textarea><input type="checkbox" style="width:18px;height:18px" aria-label="small unlabeled checkbox"><label class="large"><input type="checkbox" style="width:18px;height:18px" aria-label="large label checkbox">Label</label><label class="large" style="pointer-events:none"><input type="checkbox" style="width:18px;height:18px" aria-label="pointer none label">None</label><span style="display:inline-block;position:relative;width:48px;height:48px"><label class="large"><input type="checkbox" style="width:18px;height:18px" aria-label="covered label">Covered</label><span style="position:absolute;inset:0;background:black"></span></span><span style="display:inline-block;width:24px;height:48px;overflow:hidden"><label class="large"><input type="checkbox" style="width:18px;height:18px" aria-label="clipped label">Clipped</label></span><input type="hidden" aria-label="hidden input"><div aria-hidden="true"><button class="small" aria-label="hidden owned"></button></div><button style="display:none" class="small" aria-label="not visible"></button></div>
   <span class="mqh-browse small" role="button" aria-label="owned root role button"></span><button class="small" aria-label="native control"></button><input type="range" class="small" aria-label="native range">`);
  await page.getByText('Label',{exact:true}).click();
  assert.equal(await page.getByLabel('large label checkbox').isChecked(),true,'associated large label actually activates its input');
  const result=await geometry({raw:page},{touch:true});
  const small=result.faults.filter(x=>x.kind==='small-touch-target');
  assert.deepEqual(small.map(x=>x.name).sort(),['owned anchor','owned descendant button','owned role button','owned root button','owned root role button','owned select','owned color','owned range','owned textarea','small unlabeled checkbox','pointer none label','covered label','clipped label'].sort());
  assert(small.filter(x=>!['small unlabeled checkbox','pointer none label','covered label','clipped label'].includes(x.name)).every(x=>x.width===30&&x.height===30),'reported sizes must come from actual DOM geometry');
  const checkbox=small.find(x=>x.name==='small unlabeled checkbox');assert.equal(checkbox.width,18);assert.equal(checkbox.height,18);
  const desktop=await geometry({raw:page},{touch:false});assert.equal(desktop.faults.filter(x=>x.kind==='small-touch-target').length,0,'touch checks are capability gated');
 }finally{await browser.close();}
});

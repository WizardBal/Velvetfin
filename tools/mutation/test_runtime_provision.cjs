'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {provision,readWebInputs,pins:runtimePins}=require('./runtime_provision.cjs');
test('sandbox dependency change invalidates the actual consumed-input proof',t=>{
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'vf-mutation-inputs-'));t.after(()=>fs.rmSync(temp,{recursive:true,force:true}));
 const sandbox=path.join(temp,'sandbox'),tools=path.join(sandbox,'tools'),rig=path.join(sandbox,'plugin/tools/rig/e2e');
 for(const directory of [rig,path.join(tools,'mutation'),path.join(tools,'browser'),path.join(tools,'test-deps'),path.join(tools,'fixtures/jellyfin'),path.join(tools,'fixtures/performance')])fs.mkdirSync(directory,{recursive:true});
 fs.writeFileSync(path.join(sandbox,'package.json'),'{"type":"module"}');
 const lock=path.join(sandbox,'package-lock.json'),budgets=path.join(tools,'perf/budgets.json');
 fs.mkdirSync(path.dirname(budgets));
 for(const input of [lock,budgets])fs.writeFileSync(input,'{}');
 for(const name of ['test_js.cjs','input_capture.cjs','runtime_provision.cjs','vm_bootstrap.cjs','selection.cjs','assertion_reporter.cjs','fail_fast.cjs'])fs.writeFileSync(path.join(tools,'mutation',name),name);
 for(const name of ['package.json','package-lock.json'])fs.writeFileSync(path.join(tools,'test-deps',name),'{}');
 const dependency=path.join(rig,'native-session.js');fs.writeFileSync(dependency,'module.exports=1;');
 const browserDependency=path.join(tools,'browser/offline_launch.cjs');fs.writeFileSync(browserDependency,'module.exports=1;');
 const unitRunner=path.join(sandbox,'tests/unit/run.cjs');
 fs.mkdirSync(path.dirname(unitRunner),{recursive:true});
 fs.copyFileSync(path.resolve(__dirname,'../../tests/unit/run.cjs'),unitRunner);
 fs.writeFileSync(path.join(tools,'loading_diagnostics.js'),'module.exports=1;');
 const hashes=require('./input_capture.cjs').capture(sandbox,temp,[],[]),proof=path.join(temp,'proof.json');fs.writeFileSync(proof,JSON.stringify({hashes}));
 assert(hashes['sandbox/plugin/tools/rig/e2e/native-session.js']);assert(hashes['sandbox/tools/loading_diagnostics.js']);assert(hashes['sandbox/tools/browser/offline_launch.cjs']);
 assert(hashes['sandbox/package.json']);
 assert.equal(hashes['sandbox/tests/unit/run.cjs'],crypto.createHash('sha256').update(fs.readFileSync(unitRunner)).digest('hex'),
  'the canonical unit runner is bound even when no suite selected it');
 fs.writeFileSync(dependency,'module.exports=2;');
 fs.writeFileSync(browserDependency,'module.exports=2;');
 fs.appendFileSync(unitRunner,'\n// Changed canonical runner bytes.\n');
 for(const input of [lock,budgets])fs.writeFileSync(input,'{"changed":true}');
 const code="import json,sys; from pathlib import Path; sys.path.insert(0,sys.argv[1]); from release_evidence import validate_hashes; errors=validate_hashes(json.loads(Path(sys.argv[2]).read_text()),Path(sys.argv[3]),'mutation'); print('\\n'.join(errors)); sys.exit(0 if len(errors)==5 else 1)";
 const result=require('node:child_process').spawnSync('python',['-c',code,path.resolve(__dirname,'..'),proof,temp],{encoding:'utf8',env:{...process.env,PYTHONDONTWRITEBYTECODE:'1'}});
 assert.equal(result.status,0,result.stdout+result.stderr);
 for(const name of ['native-session.js','offline_launch.cjs','tests/unit/run.cjs','package-lock.json','tools/perf/budgets.json'])assert(result.stdout.includes(name),result.stdout);
});
test('actual mutation entry point rejects a missing frozen runtime source',t=>{
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'vf-mutation-entry-'));t.after(()=>fs.rmSync(temp,{recursive:true,force:true}));
 const mutation=path.join(temp,'sandbox/tools/mutation'),proof=path.join(temp,'proof');fs.mkdirSync(mutation,{recursive:true});
 fs.copyFileSync(path.join(__dirname,'test_js.cjs'),path.join(mutation,'test_js.cjs'));
 for(const name of ['unit_inputs.cjs','unit-inputs.json'])fs.copyFileSync(path.resolve(__dirname,'..',name),path.join(mutation,'..',name));
 const env={...process.env,VELVETFIN_MUTATION_BUNDLE_DIR:proof,VELVETFIN_RELEASE_ROOT:temp};delete env.VELVETFIN_MUTATION_RUNTIME_SOURCE;delete env.VELVETFIN_MUTATION_RUNTIME_RECEIPT;delete env.VELVETFIN_MUTATION_DEPS;delete env.VELVETFIN_MUTATION_TEST_FILES;
 const result=require('node:child_process').spawnSync(process.execPath,[path.join(mutation,'test_js.cjs')],{env,encoding:'utf8'});
 assert.notEqual(result.status,0);assert.match(result.stderr,/Missing frozen mutation runtime source/);
 const failures=fs.readdirSync(proof).filter(name=>name.startsWith('infrastructure-'));
 assert.equal(failures.length,1);assert.equal(JSON.parse(fs.readFileSync(path.join(proof,failures[0]))).infrastructure_failure,true);
 const unsealed=require('node:child_process').spawnSync(process.execPath,[path.join(mutation,'test_js.cjs')],{env:{...env,VELVETFIN_MUTATION_RUNTIME_SOURCE:temp},encoding:'utf8'});
 assert.notEqual(unsealed.status,0);assert.match(unsealed.stderr,/Missing frozen mutation runtime receipt/);
});
test('the mutation runner executes the canonical suite files and ignores directories named like tests',t=>{
 const repository=path.resolve(__dirname,'../..');
 const {discoverTests,collectInputs}=require('../unit_inputs.cjs');
 const discovered=discoverTests(repository);
 for(const name of ['check_browser_review.cjs','check_service_catalog_fields.cjs','check_browse_paging.cjs','check_merge_paging.cjs']){
  const canonical=path.join(repository,'tests/unit',name),retired=path.join(repository,'tools',name);
  assert.deepEqual(discovered.filter(file=>path.basename(file)===name),[canonical],
   'ordinary and mutation discovery share exactly one canonical '+name);
  assert.equal(fs.existsSync(retired),false,'the old tools suite path is absent: '+name);
  const inputs=collectInputs(repository,[canonical]);
  assert(inputs.includes(canonical),'the ordinary unit input inventory binds the relocated '+name);
  assert(!inputs.includes(retired),'the ordinary unit input inventory drops the old suite path: '+name);
  const hashes=require('./input_capture.cjs').capture(repository,repository,[],[canonical]);
  assert.equal(hashes['tests/unit/'+name],crypto.createHash('sha256').update(fs.readFileSync(canonical)).digest('hex'),
   'the normal mutation input capture binds the actual canonical suite bytes: '+name);
  assert.equal(hashes['tools/'+name],undefined,'mutation input capture drops the old suite path: '+name);
 }
 const results=path.resolve(__dirname,'../../.test-results');
 fs.mkdirSync(results,{recursive:true});
 const temp=fs.mkdtempSync(path.join(results,'mutation-discovery-'));
 t.after(()=>fs.rmSync(temp,{recursive:true,force:true}));
 const tools=path.join(temp,'tools'),mutation=path.join(tools,'mutation');
 fs.mkdirSync(mutation,{recursive:true});
 for(const name of ['test_js.cjs','vm_bootstrap.cjs'])fs.copyFileSync(path.join(__dirname,name),path.join(mutation,name));
 for(const name of ['unit_inputs.cjs','unit-inputs.json'])fs.copyFileSync(path.resolve(__dirname,'..',name),path.join(tools,name));
 for(const name of ['Assets/velvetfin.js','Assets/customize.js','Assets/details.js','Assets/repairs.js','Assets/browse.js','Assets/services.js','Assets/preview.js','Assets/sidebar.js','Assets/boot.js','Configuration/configPage.html']){
  const asset=path.join(temp,'plugin/src/Jellyfin.Plugin.Velvetfin',name);
  fs.mkdirSync(path.dirname(asset),{recursive:true});
  fs.writeFileSync(asset,'fixture product input');
 }
 fs.mkdirSync(path.join(tools,'check_not_a_file.cjs'));
 const suite=path.join(tools,'check_actual.cjs');
 fs.writeFileSync(suite,"require('node:test').test('selected real suite',()=>{});");
 const moved=path.join(temp,'tests/unit/check_moved.cjs');
 fs.mkdirSync(path.dirname(moved),{recursive:true});
 fs.writeFileSync(moved,"require('node:test').test('selected relocated suite',()=>{});");
 const env=Object.fromEntries(Object.entries(process.env).filter(([name])=>
  !name.startsWith('VELVETFIN_MUTATION_')&&!['__STRYKER_ACTIVE_MUTANT__','NODE_TEST_CONTEXT'].includes(name)));
 const result=require('node:child_process').spawnSync(process.execPath,[path.join(mutation,'test_js.cjs')],{env,encoding:'utf8'});
 assert.equal(result.status,0,result.stdout+result.stderr);
 assert.match(result.stdout,/selected real suite/);
 assert.match(result.stdout,/selected relocated suite/);
 assert.doesNotMatch(result.stdout,/check_not_a_file/);
 assert.deepEqual(discoverTests(temp),[moved,suite]);
});
test('mutation runtime copies each actual Playwright resolver path and rejects missing inputs',t=>{
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'vf-mutation-runtime-'));t.after(()=>fs.rmSync(temp,{recursive:true,force:true}));
 const source=path.join(temp,'source'),target=path.join(temp,'sandbox'),browserTarget=path.join(target,'.test-results/playwright-browsers');
 fs.mkdirSync(source,{recursive:true});fs.mkdirSync(target,{recursive:true});process.env.PLAYWRIGHT_BROWSERS_PATH=browserTarget;
 const dependency=path.resolve(__dirname,'../test-deps/node_modules'),playwright=require(path.join(dependency,'playwright'));
 const meta=fs.readFileSync(path.join(dependency,'playwright-core/browsers.json')),rows=JSON.parse(meta).browsers;
 const metaTarget=path.join(source,'tools/test-deps/node_modules/playwright-core/browsers.json');fs.mkdirSync(path.dirname(metaTarget),{recursive:true});fs.writeFileSync(metaTarget,meta);
 const revision=rows.find(row=>row.name==='chromium-headless-shell').revision;
 const chromium=process.platform==='win32'?'chrome-headless-shell-win64/chrome-headless-shell.exe':process.platform==='darwin'?(process.arch==='arm64'?'chrome-headless-shell-mac-arm64/chrome-headless-shell':'chrome-headless-shell-mac-x64/chrome-headless-shell'):'chrome-headless-shell-linux64/chrome-headless-shell';
 const resolved=[path.join(browserTarget,'chromium_headless_shell-'+revision,chromium),playwright.chromium.executablePath(),playwright.firefox.executablePath(),playwright.webkit.executablePath()];
 for(const file of resolved){assert(file.startsWith(browserTarget+path.sep));const original=path.join(source,'.test-results/playwright-browsers',path.relative(browserTarget,file));fs.mkdirSync(path.dirname(original),{recursive:true});fs.writeFileSync(original,'browser fixture');}
 const native=path.join(source,'.test-results/rig-runtime-12.2/jellyfin-web');fs.mkdirSync(native,{recursive:true});const pins={};
 for(const name of ['sdk.js','main.js']){const bytes=Buffer.from(name);fs.writeFileSync(path.join(native,name),bytes);pins[name]=crypto.createHash('sha256').update(bytes).digest('hex');}
 const cssName='main.jellyfin.d0fe7ebed50c35511f89.css',cssHash='eb16dc57ba5e34ffb42746e245bea2db6ec2c06df722ee7ab1aab084d7fb262d';
 assert.equal(runtimePins[cssName],cssHash);const css=fs.readFileSync(path.resolve(__dirname,'../../.test-results/rig-runtime-12.2/jellyfin-web',cssName));assert.equal(crypto.createHash('sha256').update(css).digest('hex'),cssHash);fs.writeFileSync(path.join(native,cssName),css);pins[cssName]=cssHash;
 const roots=['.test-results/rig-runtime-12.2/jellyfin-web','.test-results/rig-runtime-12.3/jellyfin/jellyfin-web','.test-results/rig-runtime-12.4-full/rig-runtime-12.4/jellyfin/jellyfin-web'];
 const extra={[roots[1]+'/search.retained.css']:'real search fixture',[roots[2]+'/ar-json.retained.js']:'real Arabic fixture'};
 const consumed={};
 for(const [relative,bytes] of Object.entries(extra)){
  const file=path.join(source,relative);
  fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,bytes);
  consumed['source/'+relative]=crypto.createHash('sha256').update(bytes).digest('hex');
 }
 for(const [name,digest] of Object.entries(pins))consumed['source/'+roots[0]+'/'+name]=digest;
 const neighboring=path.join(source,'.test-results/unselected.js');fs.writeFileSync(neighboring,'unselected');
 consumed['source/.test-results/unselected.js']=crypto.createHash('sha256').update('unselected').digest('hex');
 const start=path.join(temp,'campaign-start-js.json');
 fs.writeFileSync(start,JSON.stringify({runtime_web_roots:roots,consumed_inputs:consumed}));
 const webInputs=readWebInputs(source,temp,start);
 const inputs=provision(source,target,pins,webInputs);for(const file of resolved){assert(inputs.includes(file));assert.equal(fs.readFileSync(file,'utf8'),'browser fixture');}
 for(const [relative,bytes] of Object.entries(extra)){
  const file=path.join(target,relative);
  assert(inputs.includes(file));assert.equal(fs.readFileSync(file,'utf8'),bytes);
 }
 assert(!fs.existsSync(path.join(target,'.test-results/unselected.js')));
 const search=Object.keys(extra)[0];fs.appendFileSync(path.join(source,search),'changed');
 assert.throws(()=>provision(source,fs.mkdtempSync(path.join(temp,'changed-web-')),pins,webInputs),/unpinned native fixture: .*search\.retained\.css/);
 fs.writeFileSync(path.join(source,search),extra[search]);
 const copiedCss=path.join(target,'.test-results/rig-runtime-12.2/jellyfin-web',cssName);assert(inputs.includes(copiedCss));assert.equal(crypto.createHash('sha256').update(fs.readFileSync(copiedCss)).digest('hex'),cssHash);
 fs.appendFileSync(path.join(native,cssName),'changed');assert.throws(()=>provision(source,fs.mkdtempSync(path.join(temp,'wrong-css-')),pins),/unpinned native fixture/);fs.writeFileSync(path.join(native,cssName),css);
 for(const file of resolved){const original=path.join(source,'.test-results/playwright-browsers',path.relative(browserTarget,file));fs.unlinkSync(original);const missing=fs.mkdtempSync(path.join(temp,'missing-'));assert.throws(()=>provision(source,missing,pins));fs.writeFileSync(original,'browser fixture');}
 assert.throws(()=>provision(source,fs.mkdtempSync(path.join(temp,'wrong-pin-')),{...pins,'sdk.js':'0'.repeat(64)}),/unpinned native fixture/);
 fs.unlinkSync(path.join(native,'sdk.js'));assert.throws(()=>provision(source,fs.mkdtempSync(path.join(temp,'missing-native-')),pins));
});

test('native snapshot restores only the exact known Stryker transformation',()=>{
 const {nativeSnapshot}=require('../native_snapshot.cjs');
 const bytes=fs.readFileSync(path.join(__dirname,'../fixtures/jellyfin/multiSelect-12.2.chunk.js'));
 const clean=nativeSnapshot(bytes),prefixed=Buffer.concat([Buffer.from('// @ts-nocheck\n'),clean]);
 assert.deepEqual(nativeSnapshot(prefixed),clean);
 const altered=Buffer.from(prefixed);altered[altered.length-1]^=1;
 assert.throws(()=>nativeSnapshot(altered),/not the pinned snapshot/);
 assert.throws(()=>nativeSnapshot(Buffer.concat([Buffer.from('// @ts-nocheck\r\n'),clean])),/not the pinned snapshot/);
});

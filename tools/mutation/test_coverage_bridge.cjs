const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{spawnSync}=require('node:child_process');
test('a shared module-level VM retains startup hits and coverage from every later test',()=>{
 const root=path.resolve(__dirname,'../..'),folder=fs.mkdtempSync(path.join(root,'.test-results/coverage-bridge-'));
 try{
  const file=path.join(folder,'shared.cjs');
  fs.writeFileSync(file,"const {test}=require('node:test'),vm=require('node:vm');const context=vm.createContext({});context.__stryker__={mutantCoverage:{static:{'77':1},perTest:{}}};test('first',()=>{context.__stryker__.mutantCoverage.static['31']=1;});test('second',()=>{context.__stryker__.mutantCoverage.static['32']=1;});\n");
  const env={...process.env,VELVETFIN_MUTATION_COVERAGE_DIR:folder,VELVETFIN_MUTATION_SOURCE_FINGERPRINT:'actual-meta-test'};delete env.__STRYKER_ACTIVE_MUTANT__;delete env.NODE_TEST_CONTEXT;
  const result=spawnSync(process.execPath,['--require',path.join(__dirname,'vm_bootstrap.cjs'),'--test',file],{encoding:'utf8',env});
  assert.equal(result.status,0,result.stdout+result.stderr);
  assert(fs.existsSync(path.join(folder,'shared.cjs.json')),result.stdout+result.stderr);const receipt=JSON.parse(fs.readFileSync(path.join(folder,'shared.cjs.json'),'utf8'));
  assert.deepEqual(receipt.static,['77']);assert(receipt.tests.first.includes('31'));assert(receipt.tests.second.includes('32'));
 }finally{assert(folder.startsWith(path.join(root,'.test-results')+path.sep));fs.rmSync(folder,{recursive:true,force:true});}
});

test('browser realm hits are retained for node test selection',()=>{
 const root=path.resolve(__dirname,'../..'),folder=fs.mkdtempSync(path.join(root,'.test-results/browser-coverage-'));
 try{
  const file=path.join(folder,'browser.cjs'),adapter=path.resolve(__dirname,'../browser/mutation-fixture.cjs');
  fs.writeFileSync(file,"const {test}=require('node:test');const adapter=require("+JSON.stringify(adapter)+");test('browser case',async()=>{await adapter.collect({pages:()=>[{evaluate:async()=>({static:{'9123':1},perTest:{}})}]});});\n");
  const env={...process.env,VELVETFIN_MUTATION_COVERAGE_DIR:folder,VELVETFIN_MUTATION_SOURCE_FINGERPRINT:'browser-meta-test'};delete env.__STRYKER_ACTIVE_MUTANT__;delete env.NODE_TEST_CONTEXT;
  const result=spawnSync(process.execPath,['--require',path.join(__dirname,'vm_bootstrap.cjs'),'--test',file],{encoding:'utf8',env});
  assert.equal(result.status,0,result.stdout+result.stderr);
  const receipt=JSON.parse(fs.readFileSync(path.join(folder,'browser.cjs.json'),'utf8'));
  assert(receipt.tests['browser case'].includes('9123'));assert(receipt.static.includes('9123'));
 }finally{assert(folder.startsWith(path.join(root,'.test-results')+path.sep));fs.rmSync(folder,{recursive:true,force:true});}
});

test('a truncated VM export keeps its parsed guards and activates the selected mutant',()=>{
 const root=path.resolve(__dirname,'../..'),folder=fs.mkdtempSync(path.join(root,'.test-results/vm-export-'));
 try{
  const assets=path.join(folder,'plugin/src/Jellyfin.Plugin.Velvetfin/Assets');
  const runner=path.join(folder,'tools/mutation/vm_bootstrap.cjs');
  fs.mkdirSync(assets,{recursive:true});
  fs.mkdirSync(path.dirname(runner),{recursive:true});
  fs.copyFileSync(path.join(__dirname,'vm_bootstrap.cjs'),runner);
  const source=path.join(assets,'velvetfin.js');
  fs.writeFileSync(source,`function stryNS_9fa48(){return globalThis.__stryker__;}
function stryMutAct_9fa48(id){return stryNS_9fa48()?.activeMutant===id;}
function stryCov_9fa48(){}
(function(){
 if (stryMutAct_9fa48('1')){{}}else{
  stryCov_9fa48('1');
  function startRuntime(){
   if (stryMutAct_9fa48('2')){{}}else{
    stryCov_9fa48('2');
    const Details={id:7},Items={id:8};
    let resizeQueued=false;
    window.addEventListener('resize',function(){});
   }
  }
  startRuntime();
 }
})();`);
  const script=`const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {injectRuntimeExports}=require(process.argv[1]);
const original=fs.readFileSync(process.argv[2],'utf8');
const script=injectRuntimeExports(original,'window.check = { Details, Items };',{truncate:true});
const window={addEventListener(){throw Error('truncated wiring ran');}};
vm.runInContext(script,vm.createContext({window}));
const enabled=process.env.__STRYKER_ACTIVE_MUTANT__!=='2';
assert.equal(window.check?.Details.id,enabled?7:undefined);
assert.equal(window.check?.Items.id,enabled?8:undefined);`;
  const env={...process.env};
  delete env.__STRYKER_ACTIVE_MUTANT__;
  delete env.VELVETFIN_MUTATION_COVERAGE_DIR;
  for(const active of [null,'2']){
   if(active)env.__STRYKER_ACTIVE_MUTANT__=active;
   const result=spawnSync(process.execPath,['--require',runner,'-e',script,path.join(__dirname,'../source-fixture.cjs'),source],{encoding:'utf8',env});
   assert.equal(result.status,0,result.stdout+result.stderr);
  }
 }finally{assert(folder.startsWith(path.join(root,'.test-results')+path.sep));fs.rmSync(folder,{recursive:true,force:true});}
});

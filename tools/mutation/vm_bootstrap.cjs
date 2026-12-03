/* Test-only bridge: browser VM globals must receive Stryker's active mutant.
   Otherwise a Node command runner reports every browser mutation as surviving
   even though no mutant was activated in the browser realm. */
const vm=require('node:vm');
const fs=require('node:fs'),path=require('node:path');
const contexts=new Set(),globalContexts=new Set(),testCoverage={},staticCoverage=new Set();
let currentTest=null;
// Browser realms cannot share VM objects with Node. Geometry fixtures report
// their actual Stryker counters while the corresponding node:test is active.
globalThis.__vfRecordBrowserCoverage=function(coverage){
 if(!coverage||typeof coverage!=='object')throw Error('Invalid browser mutation coverage');
 const ids=new Set(Object.keys(coverage.static||{}));
 for(const values of Object.values(coverage.perTest||{}))for(const id of Object.keys(values))ids.add(id);
 // Nested Node tests must retain their parent in name-filtered runs.
 for(const id of ids)staticCoverage.add(id);
 if(currentTest!==null)testCoverage[currentTest]=[...new Set([...(testCoverage[currentTest]||[]),...ids])];
};
const source=fs.readFileSync(path.resolve(__dirname,'../../plugin/src/Jellyfin.Plugin.Velvetfin/Assets/velvetfin.js'),'utf8');
const boundary=source.indexOf('(function');
const header=source.includes('function stryNS_')&&boundary>0?source.slice(0,boundary):'';
const initialized=new WeakSet();
function activate(context){
 if(context&&typeof context==='object'){
  contexts.add(context);
  if(currentTest===null)globalContexts.add(new WeakRef(context));
 }
 if(context&&process.env.__STRYKER_ACTIVE_MUTANT__!==undefined)
  context.__stryker__={...(context.__stryker__||{}),activeMutant:process.env.__STRYKER_ACTIVE_MUTANT__};
 return context;
}
const create=vm.createContext,run=vm.runInContext,newContext=vm.runInNewContext;
vm.createContext=function(context={},...args){return create.call(this,activate(context),...args);};
vm.runInContext=function(code,context,...args){
 activate(context);
 // Some legacy units evaluate a source fragment. They still execute the real
 // instrumented fragment, with Stryker's unmodified header supplied to its realm.
 if(header&&!initialized.has(context)){run.call(this,header,context);initialized.add(context);}
 return run.call(this,code,context,...args);
};
vm.runInNewContext=function(code,context={},...args){return newContext.call(this,(header?header+'\n':'')+code,activate(context),...args);};
if(process.env.VELVETFIN_MUTATION_COVERAGE_DIR&&!process.env.__STRYKER_ACTIVE_MUTANT__){
 const {beforeEach,afterEach}=require('node:test');
 function hits(){const result=new Set();for(const context of contexts){const coverage=context.__stryker__?.mutantCoverage;if(!coverage)continue;Object.keys(coverage.static||{}).forEach(id=>result.add(id));for(const map of Object.values(coverage.perTest||{}))Object.keys(map).forEach(id=>result.add(id));}return result;}
 beforeEach(function(test){
  for(const reference of globalContexts){const context=reference.deref();if(context)contexts.add(context);else globalContexts.delete(reference);}
  // Module-level VM initialization belongs to every test using that realm.
  // Do not discard it when clearing the first test's coverage counters.
  for(const id of hits())staticCoverage.add(id);
  currentTest=test.name;
  for(const context of contexts)if(context.__stryker__)context.__stryker__.mutantCoverage={static:{},perTest:{}};
 });
 afterEach(function(){
  const all=hits();testCoverage[currentTest]=[...new Set([...(testCoverage[currentTest]||[]),...all])];
  for(const context of contexts)if(context.__stryker__)context.__stryker__.mutantCoverage={static:{},perTest:{}};
  contexts.clear();currentTest=null;
 });
 process.once('exit',function(){
  const staticHits=[...new Set([...staticCoverage,...hits()])];
  // Node preloads this file in its --test coordinator as well as each test
  // worker. The coordinator runs no tests and must not overwrite a worker's
  // concrete coverage map with an empty result under the first file's name.
  if(!Object.keys(testCoverage).length&&!staticHits.length)return;
  const directory=process.env.VELVETFIN_MUTATION_COVERAGE_DIR;
  fs.mkdirSync(directory,{recursive:true});
  fs.writeFileSync(path.join(directory,path.basename(process.argv[1])+'.json'),JSON.stringify({file:process.argv[1],source_fingerprint:process.env.VELVETFIN_MUTATION_SOURCE_FINGERPRINT,tests:testCoverage,static:staticHits}));
 });
}

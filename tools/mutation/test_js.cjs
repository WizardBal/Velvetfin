/* Mutation command runner. A mutant is tested by the same complete Node suites,
   without coverage thresholds or coverage output masking an assertion failure. */
const fs=require('node:fs'), path=require('node:path'), crypto=require('node:crypto'), {spawnSync}=require('node:child_process');
function infrastructureError(error){
 if(process.env.VELVETFIN_MUTATION_BUNDLE_DIR){
  fs.mkdirSync(process.env.VELVETFIN_MUTATION_BUNDLE_DIR,{recursive:true});
  fs.writeFileSync(path.join(process.env.VELVETFIN_MUTATION_BUNDLE_DIR,'infrastructure-'+process.pid+'.json'),JSON.stringify({infrastructure_failure:true,activeMutant:process.env.__STRYKER_ACTIVE_MUTANT__,error:String(error.stack||error)}));
 }
 console.error(error);process.exitCode=1;
}
process.on('uncaughtException',error=>{infrastructureError(error);process.exit(1);});
const root=path.resolve(__dirname,'../..'), tools=path.join(root,'tools');
const dependencyLink=path.join(tools,'test-deps/node_modules');
if(!fs.existsSync(dependencyLink)&&process.env.VELVETFIN_MUTATION_DEPS){
 fs.mkdirSync(path.dirname(dependencyLink),{recursive:true});
 fs.symlinkSync(process.env.VELVETFIN_MUTATION_DEPS,dependencyLink,process.platform==='win32'?'junction':'dir');
}
let tests=require('../unit_inputs.cjs').discoverTests(root);
if(process.env.VELVETFIN_MUTATION_TEST_FILES){
 const selected=process.env.VELVETFIN_MUTATION_TEST_FILES.split(',');
 tests=selected.map(name=>{
  const matches=tests.filter(file=>path.basename(file)===name);
  if(matches.length!==1)throw Error('Invalid diagnostic mutation test selection');
  return matches[0];
 });
}
if(process.env.VELVETFIN_MUTATION_BUNDLE_DIR&&process.env.VELVETFIN_RELEASE_ROOT){
 const directory=process.env.VELVETFIN_MUTATION_BUNDLE_DIR;
 fs.mkdirSync(directory,{recursive:true});
 const receipt=path.join(directory,crypto.createHash('sha256').update(root).digest('hex')+'.json');
 if(!fs.existsSync(receipt)){
  if(!process.env.VELVETFIN_MUTATION_RUNTIME_SOURCE)throw Error('Missing frozen mutation runtime source');
  if(!process.env.VELVETFIN_MUTATION_RUNTIME_RECEIPT)throw Error('Missing frozen mutation runtime receipt');
  const {provision,readWebInputs}=require('./runtime_provision.cjs');
  const source=process.env.VELVETFIN_MUTATION_RUNTIME_SOURCE;
  const webInputs=readWebInputs(source,process.env.VELVETFIN_RELEASE_ROOT,process.env.VELVETFIN_MUTATION_RUNTIME_RECEIPT);
  const runtime=provision(source,root,undefined,webInputs);
  const browserRoot=path.join(root,'.test-results/playwright-browsers');
  const check=spawnSync(process.execPath,['-e',"const p=require(process.argv[1]);for(const n of ['chromium','firefox','webkit'])console.log(p[n].executablePath());",path.join(dependencyLink,'playwright')],{encoding:'utf8',env:{...process.env,PLAYWRIGHT_BROWSERS_PATH:browserRoot}});
  const resolved=(check.stdout||'').trim().split(/\r?\n/);
  if(check.status!==0||resolved.length!==3||resolved.some(file=>!path.resolve(file).startsWith(path.resolve(browserRoot)+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile()))throw Error('Playwright resolves an unavailable or external browser: '+(check.stderr||''));
  const hashes=require('./input_capture.cjs').capture(root,process.env.VELVETFIN_RELEASE_ROOT,runtime,tests);
  fs.writeFileSync(receipt,JSON.stringify({created_at_utc:new Date().toISOString(),root,diagnostic_test_filter:process.env.VELVETFIN_MUTATION_TEST_FILES||null,runtime_inputs:runtime.map(file=>path.relative(process.env.VELVETFIN_RELEASE_ROOT,file).replace(/\\/g,'/')),consumed_inputs:hashes},null,2)+'\n',{flag:'wx'});
 }
}
const active=process.env.__STRYKER_ACTIVE_MUTANT__,coverageDir=process.env.VELVETFIN_MUTATION_COVERAGE_DIR;
const sourceFingerprint=crypto.createHash('sha256').update(['Assets/velvetfin.js','Assets/customize.js','Assets/details.js','Assets/repairs.js','Assets/browse.js','Assets/services.js','Assets/preview.js','Assets/sidebar.js','Assets/boot.js','Configuration/configPage.html'].map(name=>fs.readFileSync(path.join(root,'plugin/src/Jellyfin.Plugin.Velvetfin',name),'utf8')).join('\0')).digest('hex');
let selectedNames=[];
if(active!==undefined&&coverageDir){
 const entries=[];
 for(const file of tests){
  const receipt=path.join(coverageDir,path.basename(file)+'.json');
  if(!fs.existsSync(receipt))throw Error('Missing baseline mutation coverage for '+path.basename(file));
  const coverage=JSON.parse(fs.readFileSync(receipt,'utf8'));
  entries.push({file,coverage});
 }
 const selected=require('./selection.cjs').selectTests(entries,active,sourceFingerprint);
 tests=selected.files;selectedNames=selected.names;
 if(!tests.length){process.stdout.write('No baseline test executes mutant '+active+'; retained as a survivor.\n');process.exit(0);}
}
const options=['--require',path.join(__dirname,'vm_bootstrap.cjs'),'--test','--test-concurrency=2'];
if(selectedNames.length){
 const pattern='^(?:'+[...new Set(selectedNames)].map(name=>name.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('|')+')$';
 // Windows has a finite command-line length. A broad mutant safely runs all
 // tests in its covering files rather than failing to spawn a huge pattern.
 if(pattern.length<16000)options.push('--test-name-pattern',pattern);
}
async function finish(){
const env={...process.env,VELVETFIN_AST_COVERAGE:'',VELVETFIN_MUTATION_SOURCE_FINGERPRINT:sourceFingerprint};
let result;
if(active!==undefined&&process.env.VELVETFIN_MUTATION_KILL_DIR){
 if(!/^\d+$/.test(active))throw Error('Invalid active mutant identifier');
 const reporter=require('node:url').pathToFileURL(path.join(__dirname,'assertion_reporter.cjs')).href;
 const proofPath=path.join(process.env.VELVETFIN_MUTATION_KILL_DIR,active+'-'+process.pid+'.json');
 result=await require('./fail_fast.cjs').runFailFast(process.execPath,[...options,'--test-reporter=spec','--test-reporter='+reporter,'--test-reporter-destination=stdout','--test-reporter-destination=stdout',...tests],{cwd:root,env,selectedFiles:tests,proofPath,context:{activeMutant:active,source_fingerprint:sourceFingerprint,root}});
}else result=spawnSync(process.execPath,[...options,...tests],{cwd:root,encoding:'utf8',maxBuffer:16*1024*1024,env});
process.stdout.write((result.stdout||'')+(result.stderr||''));
if(process.env.VELVETFIN_MUTATION_BUNDLE_DIR&&(result.infrastructureFailure||/ERR_MODULE_NOT_FOUND|MODULE_NOT_FOUND/.test((result.stdout||'')+(result.stderr||'')))){
 fs.writeFileSync(path.join(process.env.VELVETFIN_MUTATION_BUNDLE_DIR,'infrastructure-'+process.pid+'.json'),JSON.stringify({infrastructure_failure:true,activeMutant:active,status:result.status,reason:result.infrastructureFailure,output:(result.stdout||'')+(result.stderr||'')}));
}
if(active===undefined&&coverageDir&&result.status===0){
 for(const file of tests){
  const receipt=path.join(coverageDir,path.basename(file)+'.json');
  if(!fs.existsSync(receipt))throw Error('Dry run did not record executed tests for '+path.basename(file));
  const coverage=JSON.parse(fs.readFileSync(receipt,'utf8'));
  if(!Object.keys(coverage.tests||{}).length||coverage.source_fingerprint!==sourceFingerprint)throw Error('Dry-run coverage is empty or stale for '+path.basename(file));
 }
}
process.exitCode=result.status??1;
}
finish().catch(infrastructureError);

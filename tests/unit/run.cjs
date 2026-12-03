/* Full production AST instrumentation, including startup and dashboard code.
   DOM geometry, native animation events and CSS are checked in the browser matrix. */
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),{spawn,spawnSync}=require('node:child_process');
const root=path.resolve(__dirname,'../..');
const TEST_RUN_TIMEOUT=30*60*1000,MAX_TEST_CONCURRENCY=1024;
// Above about a dozen workers the browser tests starve and time out, with no gain in total time.
const DEFAULT_TEST_CONCURRENCY_LIMIT=12;
// One count ratchet is shared with server and release verification at every version.
function coverageCeilings(){return JSON.parse(fs.readFileSync(path.join(root,'tools/coverage-baseline.json'),'utf8')).ui;}
function pluginVersion(contents){
 const matches=[...contents.matchAll(/<Version>\s*([^<]+?)\s*<\/Version>/g)];
 if(matches.length!==1)throw Error('Expected exactly one plugin version');
 const version=matches[0][1];
 if(!/^\d+\.\d+\.\d+\.\d+$/.test(version)||version.split('.').some(part=>!Number.isSafeInteger(Number(part))))throw Error('Invalid plugin version');
 return version;
}
function checkVersionCapture(contents,hashes,relative){
 const sampled=crypto.createHash('sha256').update(contents).digest('hex');
 if(hashes[relative]!==sampled)throw Error('Plugin version changed before input capture');
}
function coverageAssessment(summary,required,ceilingMap=coverageCeilings()){
 const failures=[],raises=[],metrics=['statements','branches','functions','lines'];let coverageValid=true;
 const expected=['plugin/src/Jellyfin.Plugin.Velvetfin/Assets/velvetfin.js','plugin/src/Jellyfin.Plugin.Velvetfin/Assets/customize.js','plugin/src/Jellyfin.Plugin.Velvetfin/Assets/details.js','plugin/src/Jellyfin.Plugin.Velvetfin/Assets/repairs.js','plugin/src/Jellyfin.Plugin.Velvetfin/Assets/browse.js','plugin/src/Jellyfin.Plugin.Velvetfin/Assets/services.js','plugin/src/Jellyfin.Plugin.Velvetfin/Assets/preview.js','plugin/src/Jellyfin.Plugin.Velvetfin/Assets/sidebar.js','plugin/src/Jellyfin.Plugin.Velvetfin/Assets/boot.js','plugin/src/Jellyfin.Plugin.Velvetfin/Configuration/configPage.html'];
 if(!ceilingMap||typeof ceilingMap!=='object'||Array.isArray(ceilingMap)||
  required.length!==expected.length||required.some(file=>!expected.includes(file))||new Set(required).size!==expected.length||
  Object.keys(ceilingMap).length!==expected.length||expected.some(file=>!Object.hasOwn(ceilingMap,file)))
  return {failures:['Invalid coverage ceiling files'],raises,coverageValid:false};
 for(const file of required){
  const ceilings=ceilingMap[file];
  if(!ceilings||typeof ceilings!=='object'||Array.isArray(ceilings)||Object.keys(ceilings).length!==metrics.length||
   metrics.some(metric=>!Object.hasOwn(ceilings,metric)||!Number.isSafeInteger(ceilings[metric])||ceilings[metric]<0)){
   failures.push(file+': invalid coverage ceilings');coverageValid=false;continue;
  }
  for(const metric of metrics){
   const ceiling=ceilings[metric],total=summary?.files?.[file]?.[metric]?.total,covered=summary?.files?.[file]?.[metric]?.covered;
   if(!Number.isSafeInteger(total)||total<=0||!Number.isSafeInteger(covered)||covered<0||covered>total){failures.push(file+': '+metric+' invalid coverage');coverageValid=false;continue;}
   const uncovered=total-covered;
   if(uncovered>ceiling)failures.push(file+': '+metric+' '+uncovered+' uncovered > '+ceiling+' allowed');
   else if(uncovered<ceiling)raises.push(file+': '+metric+' '+ceiling+' -> '+uncovered+' uncovered');
  }
 }
 return {failures,raises,coverageValid};
}
function resolveTestConcurrency(environment=process.env,os=require('node:os')){
 const value=environment.VELVETFIN_TEST_CONCURRENCY;
 if(value!==undefined){
  if(!/^[1-9]\d*$/.test(value)||!Number.isSafeInteger(Number(value))||Number(value)>MAX_TEST_CONCURRENCY)
   throw Error('VELVETFIN_TEST_CONCURRENCY must be an integer from 1 to '+MAX_TEST_CONCURRENCY);
  return Number(value);
 }
 let count;try{count=os.availableParallelism?.();}catch{}
 return Number.isSafeInteger(count)&&count>0?Math.max(1,Math.min(DEFAULT_TEST_CONCURRENCY_LIMIT,count-2)):1;
}
function testRunnerArgs(concurrency,work,tests){
 return ['--test','--test-timeout=120000','--test-force-exit','--test-concurrency='+concurrency,'--test-reporter=spec','--test-reporter='+require('node:url').pathToFileURL(path.join(root,'tools/report_test_results.cjs')).href,'--test-reporter-destination=stdout','--test-reporter-destination='+path.join(work,'unit-results.json'),...tests];
}
// A stray override must never be tested as if it were the shipped asset.
function childEnvironment(env){
 const result={...env};
 for(const name of ['VELVETFIN_TEST_JS','VELVETFIN_TEST_BOOT','VELVETFIN_TEST_CUSTOMIZE','VELVETFIN_TEST_DETAILS','VELVETFIN_TEST_REPAIRS','VELVETFIN_TEST_BROWSE','VELVETFIN_TEST_SERVICES','VELVETFIN_TEST_PREVIEW','VELVETFIN_TEST_SIDEBAR','VELVETFIN_TEST_CSS','VELVETFIN_GEOMETRY_CSS'])delete result[name];
 return result;
}
function testRunnerOptions(environment,raw,runId){
 return {cwd:root,env:{...environment,VELVETFIN_AST_COVERAGE:raw,VELVETFIN_UNIT_RUN_ID:runId},encoding:'utf8'};
}

function testFileKey(file){
 if(typeof file!=='string'||!file)throw Error('Invalid selected test file');
 const absolute=path.resolve(file);return process.platform==='win32'?absolute.toLowerCase():absolute;
}
function groupTestFiles(tests,concurrency){
 if(!Array.isArray(tests)||!tests.length)throw Error('Selected test files must be nonempty');
 if(!Number.isSafeInteger(concurrency)||concurrency<1||concurrency>MAX_TEST_CONCURRENCY)throw Error('Invalid group test concurrency');
 const selected=tests.map(testFileKey);
 if(new Set(selected).size!==selected.length)throw Error('Duplicate selected test file');
 const isolated=testFileKey(path.join(root,'tests/unit/check_native_startup_context.cjs'));
 const startup=tests.filter(file=>testFileKey(file)===isolated),parallel=tests.filter(file=>testFileKey(file)!==isolated),groups=[];
 if(startup.length)groups.push({name:'isolated-startup',concurrency:1,tests:startup});
 if(parallel.length)groups.push({name:'parallel',concurrency,tests:parallel});
 const planned=groups.flatMap(group=>group.tests).map(testFileKey);
 if(planned.length!==selected.length||new Set(planned).size!==selected.length||selected.some(file=>!planned.includes(file)))throw Error('Test groups do not cover the exact selected files');
 return groups;
}
function validateTestGroups(groups){
 if(!Array.isArray(groups)||!groups.length)throw Error('Test groups must be nonempty');
 const names=new Set(),files=new Set(),isolated=testFileKey(path.join(root,'tests/unit/check_native_startup_context.cjs'));
 for(const group of groups){
  if(!group||!['isolated-startup','parallel'].includes(group.name)||names.has(group.name)||!Array.isArray(group.tests)||!group.tests.length||
   !Number.isSafeInteger(group.concurrency)||group.concurrency<1||group.concurrency>MAX_TEST_CONCURRENCY)throw Error('Invalid or duplicate test group');
  names.add(group.name);
  for(const file of group.tests){
   const key=testFileKey(file);
   if(files.has(key))throw Error('Test file selected by more than one group');
   files.add(key);
   if((group.name==='isolated-startup')!==(key===isolated))throw Error('Startup fixture must run only in its isolated group');
  }
  if(group.name==='isolated-startup'&&(group.tests.length!==1||group.concurrency!==1))throw Error('Startup group must run exactly one file at concurrency one');
 }
}
function groupRunId(runId,name){return runId+':'+name;}
function validateGroupResults(groups,records,runId){
 validateTestGroups(groups);
 if(!Array.isArray(records)||records.length!==groups.length)throw Error('Missing test group result');
 const tests=[];
 for(let index=0;index<groups.length;index++){
  const record=records[index];
  if(!record||record.runId!==groupRunId(runId,groups[index].name)||typeof record.passed!=='boolean'||!Array.isArray(record.tests)||!record.tests.length||
   record.tests.some(test=>!test||typeof test.name!=='string'||!test.name||typeof test.passed!=='boolean'||(test.passed&&(test.skipped||test.todo)))||
   record.passed!==record.tests.every(test=>test.passed))throw Error('Invalid or stale test group result: '+groups[index].name);
  tests.push(...record.tests);
 }
 return {passed:records.every(record=>record.passed),runId,tests};
}
async function runTestGroups(groups,options,log,{run=runTests,now=()=>performance.now(),timeoutMs=TEST_RUN_TIMEOUT,work,runId}={}){
 validateTestGroups(groups);
 if(typeof work!=='string'||!work||typeof runId!=='string'||!runId||!Number.isFinite(timeoutMs)||timeoutMs<=0)throw Error('Invalid grouped runner context');
 const deadline=now()+timeoutMs,records=[],errors=[];let status=0,timedOut=false,unconfirmed=false;
 for(const group of groups){
  const remaining=deadline-now();
  if(remaining<=0){errors.push('Test groups exceeded the shared '+timeoutMs+'ms timeout');status=1;timedOut=true;break;}
  const groupWork=path.join(work,'test-group-'+group.name);
  fs.mkdirSync(groupWork);
  const groupOptions={...options,env:{...options.env,VELVETFIN_UNIT_RUN_ID:groupRunId(runId,group.name)}};
  let result;
  try{result=await run(testRunnerArgs(group.concurrency,groupWork,group.tests),groupOptions,log,undefined,remaining);}
  catch(error){result={status:null,error,unconfirmed:true};}
  if(!result||typeof result!=='object')result={status:null,error:Error('Invalid runner completion result'),unconfirmed:true};
  if(result.status!==0)status=1;
  if(result.error){errors.push(group.name+': '+result.error.message);status=1;}
  if(result.timedOut){status=1;if(!result.error)errors.push(group.name+': test runner timed out');}
  timedOut=timedOut||!!result.timedOut;unconfirmed=!!result.unconfirmed;
  if(unconfirmed)break;
  try{
   const record=JSON.parse(fs.readFileSync(path.join(groupWork,'unit-results.json'),'utf8'));
   validateGroupResults([group],[record],runId);records.push(record);
   if(result.status!==0&&record.passed)errors.push(group.name+': runner failed despite a passing test receipt');
  }catch(error){records.push(null);errors.push(group.name+': '+error.message);status=1;}
  if(timedOut)break;
 }
 if(now()>deadline){errors.push('Test groups exceeded the shared '+timeoutMs+'ms timeout');status=1;timedOut=true;}
 let runtime;
 try{runtime=validateGroupResults(groups,records,runId);}
 catch(error){errors.push(error.message);status=1;runtime={passed:false,runId,tests:records.filter(Boolean).flatMap(record=>record.tests)};}
 if(status!==0||errors.length)runtime.passed=false;
 if(errors.length)runtime.errors=errors;
 return {status,runtime,...(errors.length?{error:Error(errors.join('; '))}:{}),...(timedOut?{timedOut:true}:{}),...(unconfirmed?{unconfirmed:true}:{})};
}

const out=path.join(root,'.test-results');
async function runTests(args,options,log,spawnImpl=spawn,timeoutMs=TEST_RUN_TIMEOUT){
 return new Promise(resolve=>{
  let child,timer,settled=false,aborting=false;
  function finish(result,detach=false){
   if(settled)return;settled=true;clearTimeout(timer);
   if(detach&&child){
    child.stdout?.destroy?.();child.stderr?.destroy?.();child.unref?.();
   }
   resolve(result);
  }
  function abort(error,timedOut=false){
   if(settled||aborting)return;aborting=true;
   try{child?.kill();}catch(killError){error.message+='; kill failed: '+killError.message;}
   // Do not assume kill succeeded or that descendants have exited. The caller
   // retains the gate lock and scratch directory for inspection.
   finish({error,status:null,timedOut,unconfirmed:!!child?.pid},true);
  }
  try{child=spawnImpl(process.execPath,args,options);}catch(error){finish({error,status:null});return;}
  timer=setTimeout(()=>abort(Error('Test runner exceeded '+timeoutMs+'ms timeout'),true),timeoutMs);
  function output(destination,chunk){
   if(settled)return;
   try{log(chunk);destination.write(chunk);}catch(error){abort(error);}
  }
  child.stdout.on('data',chunk=>output(process.stdout,chunk));
  child.stderr.on('data',chunk=>output(process.stderr,chunk));
  child.on('error',error=>abort(error));
  child.on('close',status=>{if(!aborting)finish({status});});
 });
}
async function main(){
fs.mkdirSync(out,{recursive:true});
const lockPath=path.join(out,'unit-gate.lock');let lock,completed=false;
try{lock=fs.openSync(lockPath,'wx');}
catch(error){
 if(error.code!=='EEXIST')throw error;
 console.error('Unit gate lock exists; another run is active or its lock requires inspection: '+lockPath);
 process.exitCode=1;return;
}
try {
const runId=crypto.randomUUID();
const startupNames=directory=>fs.existsSync(directory)?fs.readdirSync(directory).filter(name=>/^startup-context-unit-/.test(name)):[];
fs.writeSync(lock,JSON.stringify({pid:process.pid,runId,startedAt:new Date().toISOString()})+'\n');
const verification={passed:false,runId,testConcurrency:null,tests:[],coverage:{files:{}},hashes:{},changedInputs:[],errors:[]};
function publishInitial(name,contents){
 const target=path.join(out,name),temporary=path.join(out,'unit-publish-'+crypto.randomUUID());
 fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(temporary,contents);fs.renameSync(temporary,target);
}
// Invalidate prior receipts before allocating scratch, which itself can fail.
publishInitial('unit-verification.json',JSON.stringify(verification,null,2)+'\n');
publishInitial('unit-results.json',JSON.stringify({passed:false,runId,tests:[],errors:['Verification in progress']},null,2)+'\n');
publishInitial('coverage-full-summary.json',JSON.stringify({passed:false,runId,files:{}},null,2)+'\n');
// Reporter and fixture output is isolated for each gate run.
const work=fs.mkdtempSync(path.join(out,'unit-run-')),raw=path.join(work,'ast');
const workIdentity=fs.lstatSync(work,{bigint:true});
fs.mkdirSync(raw);
let runtime=null,coverageReady=false,coverageHtml=[],runnerUnconfirmed=false;
function publish(name,contents){
 const target=path.join(out,name),temporary=path.join(work,'publish-'+crypto.randomUUID());
 fs.mkdirSync(path.dirname(target),{recursive:true});
 fs.writeFileSync(temporary,contents);fs.renameSync(temporary,target);
}
try {
const testConcurrency=resolveTestConcurrency();verification.testConcurrency=testConcurrency;
// Remove only the verified canonical HTML directory, so an interrupted or
// failed report cannot leave a previous source report visible at its index.
const html=path.join(out,'coverage-full');
if(fs.existsSync(html)){
 const resolved=fs.realpathSync(html),parent=fs.realpathSync(out);
 if(path.dirname(resolved)!==parent||path.basename(resolved)!=='coverage-full')throw Error('Unexpected coverage HTML path');
 fs.rmSync(html,{recursive:true,force:true});
}
publish('coverage-full/index.html','<!doctype html><title>Coverage unavailable</title><p>Unit verification in progress: '+runId+'</p>');
const {collectInputs,discoverTests}=require('../../tools/unit_inputs.cjs');
const versionFile=path.join(root,'plugin/src/Jellyfin.Plugin.Velvetfin/Jellyfin.Plugin.Velvetfin.csproj');
const tests=discoverTests(root);
const initialInputs=collectInputs(root,tests);
require('../../tools/test_preflight.cjs').requireSetup(root,initialInputs,['chromium','firefox','webkit']);
const versionContents=fs.readFileSync(versionFile,'utf8');
pluginVersion(versionContents);
const required=['plugin/src/Jellyfin.Plugin.Velvetfin/Assets/velvetfin.js','plugin/src/Jellyfin.Plugin.Velvetfin/Assets/customize.js','plugin/src/Jellyfin.Plugin.Velvetfin/Assets/details.js','plugin/src/Jellyfin.Plugin.Velvetfin/Assets/repairs.js','plugin/src/Jellyfin.Plugin.Velvetfin/Assets/browse.js','plugin/src/Jellyfin.Plugin.Velvetfin/Assets/services.js','plugin/src/Jellyfin.Plugin.Velvetfin/Assets/preview.js','plugin/src/Jellyfin.Plugin.Velvetfin/Assets/sidebar.js','plugin/src/Jellyfin.Plugin.Velvetfin/Assets/boot.js','plugin/src/Jellyfin.Plugin.Velvetfin/Configuration/configPage.html'];
const walk=directory=>fs.existsSync(directory)?fs.readdirSync(directory,{withFileTypes:true}).flatMap(entry=>entry.isDirectory()?walk(path.join(directory,entry.name)):[path.join(directory,entry.name)]):[];
const capture=(files=collectInputs(root))=>Object.fromEntries(files.map(file=>[path.relative(root,file).replace(/\\/g,'/'),crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')]));
// Bind the result to the bytes available before execution. An edit during a run
// must invalidate it, including a newly added or removed regression/fixture.
const hashes=capture(initialInputs);verification.hashes=hashes;
checkVersionCapture(versionContents,hashes,path.relative(root,versionFile).replace(/\\/g,'/'));
const environment=childEnvironment(process.env);
environment.VELVETFIN_STARTUP_FIXTURE_ROOT=work;
// The canonical run log is visible while the runner is active, even if it hangs.
const logPath=path.join(out,'unit-tests.log');
fs.mkdirSync(path.dirname(logPath),{recursive:true});
const groups=groupTestFiles(tests,testConcurrency);verification.testGroups=groups.map(group=>({name:group.name,concurrency:group.concurrency,files:group.tests.map(file=>path.relative(root,file).replace(/\\/g,'/'))}));
const log=fs.openSync(logPath,'w');let run;
try{
 const trace=environment.VELVETFIN_TRACE_TEST_ACTIVITY==='1';
 run=await runTestGroups(groups,testRunnerOptions(environment,raw,runId),chunk=>{
  fs.writeSync(log,chunk);
  if(trace)fs.fsyncSync(log);
 },{work,runId});
 runnerUnconfirmed=!!run.unconfirmed;runtime=run.runtime;verification.tests=runtime?.tests||[];
}finally{fs.closeSync(log);}
if(run.error)verification.errors.push('Test runner: '+run.error.message);
if(runnerUnconfirmed)throw Error('Test runner termination could not be confirmed; gate lock and scratch retained for inspection');
const startupLeftovers=startupNames(work).map(name=>path.join(work,name));
if(startupLeftovers.length)throw Error('Startup fixture directories left after tests: '+startupLeftovers.join(', '));
const report=spawnSync(process.execPath,[path.join(root,'tools/report_coverage.cjs'),raw,work],{cwd:root,env:environment,encoding:'utf8'});process.stdout.write(report.stdout);if(report.status)process.stderr.write(report.stderr);
// Do not report a previous summary if receipt validation or the reporter failed.
const summary=report.status!==0||report.error?{files:{}}:JSON.parse(fs.readFileSync(path.join(work,'coverage-full-summary.json'),'utf8'));
if(!summary||!summary.files||typeof summary.files!=='object'||Array.isArray(summary.files))throw Error('Invalid coverage summary');
coverageReady=report.status===0&&!report.error;verification.coverage=summary;coverageHtml=walk(path.join(work,'coverage-full'));let gaps=0;
const assessment=coverageAssessment(summary,required);
for(const failure of assessment.failures)console.error(failure);
gaps=assessment.failures.length;
const proposedRaises=assessment.raises,coverageValid=assessment.coverageValid;
const after=capture();
const changedInputs=[...new Set([...Object.keys(hashes),...Object.keys(after)])].filter(name=>hashes[name]!==after[name]);
verification.changedInputs=changedInputs;
if(changedInputs.length)console.error('Inputs changed during verification: '+changedInputs.join(', '));
if(!runtime||runtime.runId!==runId||typeof runtime.passed!=='boolean'||!Array.isArray(runtime.tests)||!runtime.tests.length)throw Error('Missing current grouped unit test results');
verification.tests=runtime.tests;
verification.passed=run.status===0&&!run.error&&report.status===0&&!report.error&&!gaps&&!changedInputs.length&&runtime.passed;
if(run.status===0&&!run.error&&report.status===0&&!report.error&&!changedInputs.length&&runtime.passed&&coverageValid&&proposedRaises.length)
 console.log('Provisional coverage ceiling reductions (review after gate finalization and update coverage-baseline.json):\n'+proposedRaises.join('\n'));
// Only this run's files participate in its decision. Publish complete snapshots
// for existing consumers; unit-verification embeds its own coverage and tests.
} catch(error) {
 verification.passed=false;verification.errors.push(error.message);if(error.code==='SETUP_INCOMPLETE')verification.setupIncomplete=true;console.error('Unit verification failed: '+error.message);
} finally {
  if(runnerUnconfirmed)throw Error('Test runner termination unconfirmed; incomplete failure receipt and lock retained');
  for(const file of coverageHtml)publish(path.relative(work,file),fs.readFileSync(file));
  if(!coverageHtml.length)publish('coverage-full/index.html','<!doctype html><title>Coverage unavailable</title><p>No current HTML coverage report: '+runId+'</p>');
  publish('unit-results.json',JSON.stringify(runtime||{passed:false,runId,tests:[],errors:verification.errors},null,2)+'\n');
  for(const name of ['coverage-full.json','coverage-missing.json']){
   const current=path.join(work,name);
   if(coverageReady&&fs.existsSync(current))publish(name,fs.readFileSync(current));
   else fs.rmSync(path.join(out,name),{force:true});
  }
  // Keep the in-progress failure receipt until our scratch directory is gone.
  // A replaced directory or failed removal must never publish a green result.
  if(path.dirname(path.resolve(work))!==out||!path.basename(work).startsWith('unit-run-'))throw Error('Unexpected unit output path');
  const currentWork=fs.lstatSync(work,{bigint:true});
  if(currentWork.isSymbolicLink()||!currentWork.isDirectory()||currentWork.dev!==workIdentity.dev||
   currentWork.ino!==workIdentity.ino||currentWork.birthtimeNs!==workIdentity.birthtimeNs)throw Error('Unit scratch directory was replaced');
  fs.rmSync(work,{recursive:true,force:true});
  function publishFinal(name,contents){
   const target=path.join(out,name),temporary=path.join(out,'unit-publish-'+crypto.randomUUID());
   fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(temporary,contents);fs.renameSync(temporary,target);
  }
  publishFinal('coverage-full-summary.json',JSON.stringify({...verification.coverage,passed:verification.passed,runId},null,2)+'\n');
  publishFinal('unit-verification.json',JSON.stringify(verification,null,2)+'\n');
  process.exitCode=verification.passed?0:verification.setupIncomplete?2:1;
  completed=true;
}

} finally {
 try {
  fs.closeSync(lock);
  if(completed)fs.rmSync(lockPath);
  else console.error('Unit gate did not finalize; lock retained for inspection: '+lockPath);
 } catch(error) {
  // A lock-release failure invalidates even an otherwise complete run.
  for(const name of ['unit-verification.json','coverage-full-summary.json']){
   const target=path.join(out,name);
   const record=JSON.parse(fs.readFileSync(target,'utf8'));record.passed=false;
   if(name==='unit-verification.json')record.errors=[...(record.errors||[]),'Unit gate lock release failed: '+error.message];
   const temporary=path.join(out,'unit-publish-'+crypto.randomUUID());
   fs.writeFileSync(temporary,JSON.stringify(record,null,2)+'\n');fs.renameSync(temporary,target);
  }
  process.exitCode=1;console.error('Unit gate lock release failed: '+error.message);
 }
}
}
// For one change: the test files whose names hold a word, or every file with no words.
// No coverage, so it takes about a minute, and it never touches the gate's results.
function quick(words,directory){
 const {discoverTests,discoverTestFiles}=require('../../tools/unit_inputs.cjs');
 const inventory=directory?discoverTestFiles(directory):discoverTests(root);
 const tests=inventory.filter(file=>!words.length||words.some(word=>path.basename(file).includes(word)));
 if(!tests.length)throw Error('No test file matches: '+words.join(' '));
 fs.mkdirSync(out,{recursive:true});
 const work=fs.mkdtempSync(path.join(out,'quick-run-')),env=childEnvironment(process.env);
 delete env.VELVETFIN_AST_COVERAGE;env.VELVETFIN_STARTUP_FIXTURE_ROOT=work;
 try{
  let status=0;
  for(const group of groupTestFiles(tests,resolveTestConcurrency())){
   const result=spawnSync(process.execPath,['--test','--test-timeout=120000','--test-force-exit','--test-concurrency='+group.concurrency,'--test-reporter=spec',...group.tests],{cwd:root,env,encoding:'utf8',maxBuffer:Infinity});
   if(result.error)throw result.error;
   const lines=result.stdout.split(/\r?\n/);console.log(lines.slice(lines.findIndex(line=>line.startsWith('\u2139 tests'))).join('\n'));
   if(result.status!==0)status=1;
  }
  return status;
 }finally{fs.rmSync(work,{recursive:true,force:true});}
}
function cli(args=process.argv.slice(2)){
 if(args[0]==='--quick'){try{process.exitCode=quick(args.slice(1));}catch(error){console.error(error.message);process.exitCode=1;}}
 else main().catch(error=>{console.error(error);process.exitCode=1;});
}
if(require.main===module)cli();
module.exports={quick,groupTestFiles,groupRunId,validateGroupResults,runTestGroups,resolveTestConcurrency,testRunnerArgs,testRunnerOptions,childEnvironment,runTests,TEST_RUN_TIMEOUT,pluginVersion,checkVersionCapture,coverageAssessment,coverageCeilings,cli};

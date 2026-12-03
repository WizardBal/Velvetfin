const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const {childEnvironment,coverageAssessment,coverageCeilings}=require('../../tools/check_all.cjs');

test('T-PERF-9 the soak runs eight hours from its measured baseline',async()=>{
 const epoch=Date.UTC(2026,9,25),coverTimes=[];
 let now=0,baselineAt,hidden=false,heroAdvance=0,sleeps=0;
 const sleep=async ms=>{ assert(++sleeps<1100,'soak clock stopped advancing'); now+=ms; };
 const slide={get dataset(){return {id:String(Math.floor(now/30000)+heroAdvance)};}};
 const image={complete:true,naturalWidth:1};
 const document={
  get hidden(){return hidden;},
  querySelector:selector=>selector.endsWith(' img')?image:slide,
  querySelectorAll:()=>[slide]
 };
 const browser={close:async()=>{}};
 const page={
  sockets:[{closedAt:null,receivedFrames:1}],
  navigate:async()=>{},
  screenshot:async()=>{},
  evaluate:async evaluate=>evaluate(),
  waitFor:async (check,_options,prior)=>{
   if(prior!==undefined) heroAdvance++;
   assert(check(prior),'simulated browser did not reach the requested state');
  },
  raw:{
   emulateMedia:async()=>{},
   locator:()=>({count:async()=>2}),
   mouse:{move:async()=>{}},
   evaluate:async evaluate=>evaluate(),
   bringToFront:async()=>{hidden=false;}
  },
  context:{
   newPage:async()=>({goto:async()=>{},close:async()=>{},bringToFront:async()=>{coverTimes.push(now); hidden=true;}}),
   newCDPSession:async()=>({send:async command=>{
    if(command==='HeapProfiler.collectGarbage'&&baselineAt===undefined){
     // A slow first GC is outside the sampled window.
     now+=45000;
     baselineAt=now;
    }
    return {usedSize:1000000,nodes:20,jsEventListeners:5};
   }})
  }
 };
 const modules={
  'node:fs':{readFileSync:()=>JSON.stringify({identity:{zipSha256:'fixture'}}),writeFileSync(){}},
  'node:path':path,
  'node:perf_hooks':{performance:{now:()=>now}},
  './playwright':{launch:async()=>browser,sleep},
  './run':{checkConsole(){}},
  './metrics':{snapshot:async()=>({counts:{timeouts:1,intervals:1,observers:1}}),createTelemetryDrain:()=>async()=>{}},
  './native-session':{createPage:async()=>page,verify:async()=>{},detach:async()=>{}}
 };
 const runner=path.resolve(__dirname,'../../plugin/tools/rig/e2e/soak.js'),module={exports:{}};
 vm.runInNewContext(fs.readFileSync(runner,'utf8'),{
  module,__filename:runner,require(name){assert(Object.hasOwn(modules,name),name);return modules[name];},
  URL,document,window:{__vfUnhandled:[]},getComputedStyle:()=>({opacity:'1',getPropertyValue:()=>'9'}),
  Date:class extends Date{constructor(){super(epoch+now);}static now(){return epoch+now;}}
 },{filename:runner});
 const session=await module.exports.runSoak({base:'http://127.0.0.1/',output:'fixture',identityFile:'fixture'});
 const first=session.samples[0],last=session.samples.at(-1);
 assert(last.elapsedMs-first.elapsedMs>=8*3600000,'first and final monotonic samples must span eight hours');
 assert(Date.parse(last.at)-Date.parse(first.at)>=8*3600000,'first and final wall-clock samples must span eight hours');
 assert.equal(first.elapsedMs,0);
 assert.equal(new Date(epoch+baselineAt).toISOString(),first.at);
 assert(coverTimes.length>=47);
 for(const [index,at] of coverTimes.entries()) assert(at-baselineAt>=(index+1)*600000,'tab cycle ran before its interval');
});

test('unit entry points share one inert canonical implementation',()=>{
 const canonical=path.resolve(__dirname,'run.cjs'),compatibility=path.join(__dirname,'../../tools/check_all.cjs');
 assert(fs.existsSync(canonical),'the canonical implementation lives in tests/unit/run.cjs');
 const runner=require(canonical);
 assert.equal(require(compatibility),runner,'both entry points expose the same functions and state');
 assert.deepEqual(Object.keys(runner).sort(),[
  'quick','groupTestFiles','groupRunId','validateGroupResults','runTestGroups','resolveTestConcurrency',
  'testRunnerArgs','testRunnerOptions','childEnvironment','runTests','TEST_RUN_TIMEOUT','pluginVersion',
  'checkVersionCapture','coverageAssessment','coverageCeilings','cli'
 ].sort());
 const code=[
  "const fs=require('node:fs'),child=require('node:child_process');",
  "for(const name of ['mkdirSync','mkdtempSync','writeFileSync','renameSync','rmSync'])fs[name]=()=>{throw Error('import attempted filesystem work: '+name);};",
  "child.spawn=child.spawnSync=()=>{throw Error('import attempted a child process');};",
  "process.argv=['node','entry','--quick','hero_dot_layout'];",
  'const compatibility=require('+JSON.stringify(compatibility)+'),canonical=require('+JSON.stringify(canonical)+');',
  "if(compatibility!==canonical)throw Error('entry points diverged');",
  "console.log('imports are inert');"
 ].join('\n');
 const env={...process.env};delete env.NODE_TEST_CONTEXT;
 const result=require('node:child_process').spawnSync(process.execPath,['-e',code],{env,encoding:'utf8'});
 assert.equal(result.status,0,result.stdout+result.stderr);
 assert.equal(result.stdout.trim(),'imports are inert');
 assert.equal(result.stderr,'');
});

test('the real unit gate environment removes inherited overrides without touching the parent',()=>{
 const source=fs.readFileSync(path.join(__dirname,'run.cjs'),'utf8'),expressions=[];
 const visit=node=>{
  if(!node||typeof node!=='object')return;
  if(node.type==='VariableDeclarator'&&node.id?.name==='environment')expressions.push(node.init);
  for(const value of Object.values(node)){if(Array.isArray(value))value.forEach(visit);else if(value&&typeof value==='object')visit(value);}
 };
 visit(require('../../tools/test-deps/node_modules/@babel/parser').parse(source));assert.equal(expressions.length,1);
 const environment={KEEP:'yes',VELVETFIN_TEST_JS:'unbound.js',VELVETFIN_TEST_BOOT:'unbound-boot.js',VELVETFIN_TEST_CUSTOMIZE:'unbound-customize.js',VELVETFIN_TEST_DETAILS:'unbound-details.js',VELVETFIN_TEST_REPAIRS:'unbound-repairs.js',VELVETFIN_TEST_BROWSE:'unbound-browse.js',VELVETFIN_TEST_SERVICES:'unbound-services.js',VELVETFIN_TEST_PREVIEW:'unbound-preview.js',VELVETFIN_TEST_SIDEBAR:'unbound-sidebar.js',VELVETFIN_TEST_CSS:'unbound.css',VELVETFIN_GEOMETRY_CSS:'unbound-geometry.css'},parent={...environment};
 const result=vm.runInNewContext(source.slice(expressions[0].start,expressions[0].end),{process:{env:environment},childEnvironment});
 assert.deepEqual({...result},{KEEP:'yes'});
 assert.deepEqual(environment,parent,'the parent environment must not change');
});

test('the unit reporter can record the test actually executing without changing its result',t=>{
 const {spawnSync}=require('node:child_process'),{pathToFileURL}=require('node:url');
 const out=path.join(__dirname,'../../.test-results');
 fs.mkdirSync(out,{recursive:true});
 const dir=fs.mkdtempSync(path.join(out,'unit-activity-fixture-'));
 const fixture=path.join(dir,'fixture.cjs');
 fs.writeFileSync(fixture,[
  "const {test}=require('node:test');",
  "test('parallel', {concurrency:2}, async t=>{",
  " let release; const ready=new Promise(resolve=>{release=resolve;});",
  " const first=t.test('first',()=>ready);",
  " const second=t.test('second',()=>{setImmediate(release);});",
  " await Promise.all([first,second]);",
  "});"
 ].join('\n'));
 t.after(()=>{fs.unlinkSync(fixture);fs.rmdirSync(dir);});
 const reporter=pathToFileURL(path.join(__dirname,'../../tools/report_test_results.cjs')).href;
 const env={...process.env,VELVETFIN_UNIT_RUN_ID:'activity-control:parallel'};
 delete env.NODE_TEST_CONTEXT;
 const run=value=>spawnSync(process.execPath,['--test','--test-reporter='+reporter,fixture],{
  env:{...env,VELVETFIN_TRACE_TEST_ACTIVITY:value},encoding:'utf8',timeout:10000
 });
 const traced=run('1');
 assert.equal(traced.status,0,traced.stderr);
 const lines=traced.stderr.split(/\r?\n/).filter(line=>line.startsWith('UNIT ACTIVITY '));
 const activity=lines.map(line=>JSON.parse(line.slice('UNIT ACTIVITY '.length)))
  .filter(row=>['first','second'].includes(row.name));
 assert.deepEqual(activity.map(row=>[row.op,row.name,row.line]),[
  ['start','first',4],['start','second',5],['end','second',5],['end','first',4]
 ]);
 for(const row of activity){
  assert.equal(row.runId,env.VELVETFIN_UNIT_RUN_ID);
  assert.equal(row.file,path.relative(path.join(__dirname,'../..'),fixture).replace(/\\/g,'/'));
 }
 const untraced=run('0');
 assert.equal(untraced.status,0,untraced.stderr);
 assert.doesNotMatch(untraced.stderr,/UNIT ACTIVITY/);
 const receipt=result=>JSON.parse(result.stdout).tests.map(({file,line,name,passed})=>({file,line,name,passed}));
 assert.deepEqual(receipt(traced),receipt(untraced));
 assert.deepEqual(receipt(traced).map(row=>row.name),['first','second','parallel']);
});

test('the canonical runner preserves startup isolation and tool reporter paths',()=>{
 const runner=require('../../tools/check_all.cjs'),canonical=path.resolve(__dirname,'run.cjs');
 const startup=path.join(__dirname,'check_native_startup_context.cjs'),ordinary=path.resolve(__dirname,'check_browser_review.cjs');
 const groups=runner.groupTestFiles([ordinary,startup],4);
 assert.deepEqual(groups,[{name:'isolated-startup',concurrency:1,tests:[startup]},{name:'parallel',concurrency:4,tests:[ordinary]}]);
 const records=groups.map(group=>({runId:runner.groupRunId('run',group.name),passed:true,tests:[{name:group.name,passed:true}]}));
 assert.equal(runner.validateGroupResults(groups,records,'run').passed,true);
 assert.throws(()=>runner.validateGroupResults([{name:'parallel',concurrency:4,tests:[startup]}],[], 'run'),/isolated group/);
 assert(runner.testRunnerArgs(4,'work',[ordinary]).includes('--test-reporter='+require('node:url').pathToFileURL(path.join(__dirname,'../../tools/report_test_results.cjs')).href));
 assert.equal(runner.resolveTestConcurrency({}, {availableParallelism:()=>8}),6);
 assert.equal(runner.resolveTestConcurrency({VELVETFIN_TEST_CONCURRENCY:'3'}),3);
 assert.throws(()=>runner.resolveTestConcurrency({VELVETFIN_TEST_CONCURRENCY:'0'}),/integer from 1/);
 const source=fs.readFileSync(canonical,'utf8'),broken=source.replaceAll("path.join(root,'tests/unit/check_native_startup_context.cjs')","path.join(root,'tools/check_native_startup_context.cjs')");
 assert.notEqual(broken,source);
 const control={exports:{}};
 vm.runInNewContext(broken,{require:require('node:module').createRequire(canonical),module:control,__dirname:path.dirname(canonical),process});
 assert.throws(()=>assert.equal(control.exports.groupTestFiles([ordinary,startup],4)[0].name,'isolated-startup'),assert.AssertionError,
  'retaining the old dirname after the move loses actual startup isolation');
});

test('M-1 the contributor check uses one native server report and reaches the browser gate', t => {
 const root = path.resolve(__dirname, '../..'), results = path.join(root, '.test-results');
 fs.mkdirSync(results, {recursive: true});
 assert.equal(fs.realpathSync(results), results);
 const checkout = fs.mkdtempSync(path.join(results, 'contributor-check-'));
 t.after(() => {
  assert.equal(path.dirname(fs.realpathSync(checkout)), results);
  fs.rmSync(checkout, {recursive: true, force: true});
 });
 const {check} = require('../../package.json').scripts;
 const stages = ['build:check', 'check:smoke', 'lint', 'lint:css', 'test:unit', 'test:server', 'test:browser'];
 const scripts = {...Object.fromEntries(stages.map(stage => [stage, 'node record.cjs ' + stage])), check};
 fs.writeFileSync(path.join(checkout, 'package.json'), JSON.stringify({private: true, scripts}));
 fs.writeFileSync(path.join(checkout, 'record.cjs'), `
  const fs = require('node:fs'), assert = require('node:assert/strict');
  const [stage, ...args] = process.argv.slice(2);
  fs.appendFileSync('stages.log', stage + '\\n');
  if (stage === 'test:server') assert.deepEqual(args, ['--collect-platform'],
   'a single-platform checkout cannot combine two server reports');
 `);
 const command = process.platform === 'win32'
  ? ['cmd.exe', ['/d', '/c', 'npm', 'run', 'check']]
  : ['npm', ['run', 'check']];
 const run = require('node:child_process').spawnSync(...command, {cwd: checkout, encoding: 'utf8', timeout: 30000});
 assert.equal(run.status, 0, (run.error || '') + '\n' + run.stdout + run.stderr);
 assert.deepEqual(fs.readFileSync(path.join(checkout, 'stages.log'), 'utf8').trim().split('\n'), stages);
 assert.equal(fs.existsSync(path.join(checkout, '.test-results')), false);
});

// A summary whose uncovered counts sit exactly at each ceiling, out of 1000 of each metric.
const atCeilings=required=>({files:Object.fromEntries(required.map(file=>[file,Object.fromEntries(Object.entries(coverageCeilings()[file]).map(([metric,ceiling])=>[metric,{total:1000,covered:1000-ceiling}]))]))});

test('coverage compares uncovered counts per file and metric, rejecting malformed data and proposing reductions',()=>{
 const required=Object.keys(coverageCeilings()),summary=atCeilings(required);
 assert.deepEqual(coverageAssessment(summary,required),{failures:[],raises:[],coverageValid:true});
 const file=required[0],other=required.find(candidate=>candidate!==file&&coverageCeilings()[candidate].branches>0),ceiling=coverageCeilings()[file].branches,otherCeiling=coverageCeilings()[other].branches;
 summary.files[file].branches.covered-=1;
 summary.files[other].branches.covered+=otherCeiling;
 let result=coverageAssessment(summary,required);
 assert.deepEqual(result.failures,[file+': branches '+(ceiling+1)+' uncovered > '+ceiling+' allowed']);
 assert.deepEqual(result.raises,[other+': branches '+otherCeiling+' -> 0 uncovered']);
 // Deleting tested code lowers the percentage but not the uncovered count, so it passes.
 summary.files[file].branches={total:500,covered:500-ceiling};
 assert.deepEqual(coverageAssessment(summary,required).failures,[]);
 for(const bad of [undefined,null,{total:NaN,covered:1},{total:10,covered:11},{total:10,covered:-1},{total:'10',covered:5},{total:0,covered:0},{total:-1,covered:0},{pct:100}]){
  summary.files[file].branches=bad;
  result=coverageAssessment(summary,required);assert.equal(result.failures.length,1);assert.equal(result.coverageValid,false);
 }
 delete summary.files[file];assert.equal(coverageAssessment(summary,required).failures.length,4);
 assert.equal(coverageAssessment(summary,['unknown']).failures.length,1);
 for(const missing of [null,{}, {files:null}]){
  const result=coverageAssessment(missing,required);assert.equal(result.failures.length,required.length*4);assert.equal(result.coverageValid,false);
 }
});

test('quick mode runs only the named area, reports a failure, and leaves the gate results alone',t=>{
 const {spawnSync}=require('node:child_process'),out=path.join(__dirname,'../../.test-results'),gate=path.join(__dirname,'../../tools/check_all.cjs');
 fs.mkdirSync(out,{recursive:true});const dir=fs.mkdtempSync(path.join(out,'quick-test-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const body=result=>"require('node:test').test('quick case',()=>{require('node:assert').equal("+result+",true);});";
 fs.writeFileSync(path.join(dir,'check_good.cjs'),body('true'));fs.writeFileSync(path.join(dir,'check_bad.cjs'),body('false'));
 const receipts=['unit-verification.json','unit-results.json'].map(name=>path.join(out,name)),stamps=()=>receipts.map(file=>fs.existsSync(file)&&fs.statSync(file).mtimeMs);
 const before=stamps(),env={...process.env};delete env.NODE_TEST_CONTEXT;
 const run=(...words)=>spawnSync(process.execPath,['-e','process.exitCode=require('+JSON.stringify(gate)+').quick('+JSON.stringify(words)+','+JSON.stringify(dir)+')'],{encoding:'utf8',env});
 const good=run('good');assert.equal(good.status,0,good.stderr);assert.match(good.stdout,/tests 1\b/);
 const bad=run('bad');assert.equal(bad.status,1,'a failing test must fail the run');assert.match(bad.stdout,/fail 1\b/);
 assert.match(run().stdout,/tests 2\b/,'no words means every file');
 assert.notEqual(run('nothing_named_this').status,0);
 const workspace=path.join(dir,'cli');
 for(const relative of ['tools/check_all.cjs','tests/unit/run.cjs','tools/unit_inputs.cjs','tools/unit-inputs.json']){
  const target=path.join(workspace,relative);
  fs.mkdirSync(path.dirname(target),{recursive:true});
  fs.copyFileSync(path.resolve(__dirname,'../..',relative),target);
 }
 for(const name of ['check_good.cjs','check_bad.cjs'])fs.copyFileSync(path.join(dir,name),path.join(workspace,'tools',name));
 for(const relative of ['tools/check_all.cjs','tests/unit/run.cjs']){
  const cli=(...words)=>spawnSync(process.execPath,[path.join(workspace,relative),'--quick',...words],{cwd:workspace,encoding:'utf8',env});
  const passed=cli('good');assert.equal(passed.status,0,passed.stdout+passed.stderr);assert.match(passed.stdout,/tests 1\b/);
  const failed=cli('bad');assert.equal(failed.status,1,failed.stdout+failed.stderr);assert.match(failed.stdout,/fail 1\b/);
  assert.match(cli().stdout,/tests 2\b/,'both CLI entries preserve no-word discovery');
  const missing=cli('nothing_named_this');assert.equal(missing.status,1);assert.match(missing.stderr,/No test file matches/);
 }
 assert.deepEqual(stamps(),before,'quick runs prove nothing about the release');
});

test('unit gate validates four-part numeric versions independently of coverage policy',()=>{
 const {pluginVersion}=require('../../tools/check_all.cjs');
 for(const value of ['1.3.9007199254740992.0','1.3.0','1.3.-1.0','1.3.x.0'])assert.throws(()=>pluginVersion('<Project><Version>'+value+'</Version></Project>'),/Invalid plugin version/);
 assert.equal(pluginVersion('<Project><Version> 1.3.0.0 </Version></Project>'),'1.3.0.0');
 assert.equal(pluginVersion('<Project><Version>1.2.0.42</Version></Project>'),'1.2.0.42');
 assert.throws(()=>pluginVersion('<Project/>'),/exactly one/);
 assert.throws(()=>pluginVersion('<Version>1.3.0.0</Version><Version>1.2.0.42</Version>'),/exactly one/);
});

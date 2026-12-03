/* Two native dialog boundary cases, bound to the installed sealed candidate. */
'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),cp=require('node:child_process'),assert=require('node:assert/strict');
const {launch,ROOT}=require('./playwright'),{run}=require('./native-dialog-boundaries');
const arg=(name,fallback)=>{const index=process.argv.indexOf('--'+name);return index<0?fallback:process.argv[index+1];};
const hash=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
function lock(summary){
 assert.equal(summary.releaseEligible,true,'Native dialog qualification requires the current sealed compiled candidate');
 const identity=summary.identity;for(const key of ['version','sourceSha256','dllSha256','zipSha256']){assert(identity?.[key],'Missing candidate identity '+key);assert.equal(identity[key],summary.sealedCandidateIdentity?.[key],'Seal mismatch '+key);assert.equal(identity[key],summary.workspaceIdentityAtLaunch?.[key],'Workspace launch mismatch '+key);}
 assert.equal(summary.pluginZipSha256,identity.zipSha256);assert.equal(summary.pluginDllSha256,identity.dllSha256);
 const archive=summary.pluginSource,dll=path.join(summary.runDirectory,'plugins','Velvetfin_'+identity.version,'Jellyfin.Plugin.Velvetfin.dll');assert.equal(hash(archive),identity.zipSha256);assert.equal(hash(dll),identity.dllSha256);
 const bundle=path.resolve(__dirname,'../../../..'),imports=path.join(summary.runDirectory,'journeys','native-dialog-identity-imports.json');
 assert.equal(path.resolve(path.dirname(bundle)),path.resolve(ROOT,'.test-results/rig-inputs'),'Native dialog requires a frozen source capsule');
 const result=cp.spawnSync('python',['-B',path.join(bundle,'tools/rig/frozen_python.py'),'--bundle',bundle,'--script',path.join(bundle,'tools/perf/instrumentation_ownership.py'),'--imports-output',imports,'--','--identity','--archive',archive],{cwd:ROOT,env:{...process.env,VELVETFIN_WORKSPACE_ROOT:ROOT,PYTHONDONTWRITEBYTECODE:'1'},encoding:'utf8',windowsHide:true,timeout:20000});assert.equal(result.status,0,'Frozen identity failed: '+result.stderr);
 const manifest=JSON.parse(fs.readFileSync(imports,'utf8'));assert.equal(manifest.schema,'frozen-python-imports/v1');assert.equal(path.resolve(manifest.workspaceRoot),path.resolve(ROOT));assert.equal(path.resolve(manifest.bundle),bundle);assert.deepEqual(manifest.liveWorkspaceImports,[]);
 const entries=Object.entries({...manifest.imports,...manifest.executedScripts});assert(entries.some(([file])=>path.resolve(ROOT,file)===path.join(bundle,'tools/release_evidence.py')));assert(entries.some(([file])=>path.resolve(ROOT,file)===path.join(bundle,'tools/perf/instrumentation_ownership.py')));for(const [file,digest] of entries){const absolute=path.resolve(ROOT,file);assert(absolute.startsWith(path.join(bundle,'tools')+path.sep));assert.equal(hash(absolute),digest);}
 const proof=JSON.parse(result.stdout);assert.equal(path.resolve(proof.dataRoot),path.resolve(ROOT));assert.equal(path.resolve(proof.codeBundle),bundle);const actual=proof.identity;
 for(const key of ['version','sourceSha256','dllSha256','zipSha256'])assert.equal(actual[key],identity[key],'Current source/DLL/archive mismatch '+key);
 const files=[__filename,require.resolve('./native-dialog-boundaries'),require.resolve('./native-session'),require.resolve('./playwright'),require.resolve('./run'),require.resolve('./metrics'),require.resolve('./native-warning-allowlist.json'),path.join(bundle,'tools/unit-inputs.json'),...entries.map(([file])=>path.resolve(ROOT,file))];
 assert.equal(hash(require.resolve('./native-session')),'322f708c45bed9778fd5808fcfc9ffac26812568b746781d267b8326594099bf','Frozen native-session helper changed');
 return{identity,archive,dll,productionJsSha256:hash(path.join(ROOT,'plugin/src/Jellyfin.Plugin.Velvetfin/Assets/velvetfin.js')),sources:files.map(file=>({path:file,sha256:hash(file)}))};
}
async function main(){
 const base=arg('base'),output=path.resolve(arg('output','.test-results/native-dialog'));assert(base&&arg('identity-file')&&arg('people'),'--base, --identity-file and --people are required');fs.mkdirSync(output,{recursive:true});
 const receipt={schema_version:1,passed:false,startedAt:new Date().toISOString(),scope:'VF-0383 and VF-0325 actual native dialog flows only. VF-0323 requires separate Customize keyboard evidence; no global M6 pass.'};let browser,watchdog;
 const write=()=>fs.writeFileSync(path.join(output,'native-dialog-receipt.json'),JSON.stringify(receipt,null,2)+'\n');
 try{
  const summary=JSON.parse(fs.readFileSync(arg('identity-file'),'utf8'));receipt.lockedInputs=lock(summary);receipt.environment={engine:arg('engine','chromium'),layout:arg('layout','desktop'),runtimeVersion:process.env.VELVETFIN_RUNTIME_VERSION};assert.equal(receipt.environment.layout,'desktop','This entry has not qualified other layout families');write();
  const launchStartedAt=Date.now();browser=await launch({base,engine:receipt.environment.engine,layout:receipt.environment.layout,pidFile:arg('pid-file')});receipt.browserProcess={pid:browser.proc.pid,launchStartedAt,launchedAt:Date.now()};
  watchdog=setTimeout(()=>{receipt.watchdog='Ten-minute real elapsed boundary reached; closing only the owned browser. This is a failed diagnostic, never abbreviated proof.';write();browser.close().catch(()=>{});},600000);
  const report=await run({browser,base,people:JSON.parse(fs.readFileSync(arg('people'),'utf8')).users,output,only:arg('only-id',process.env.VELVETFIN_NATIVE_DIALOG_ONLY||'').split(',').filter(Boolean),expectedJsSha256:receipt.lockedInputs.productionJsSha256});Object.assign(receipt,report);receipt.identityAfter=lock(summary);assert.deepEqual(receipt.identityAfter,receipt.lockedInputs,'Candidate or consumed test sources changed during native dialog proof');receipt.blockedExternal=browser.blocked;receipt.offlinePolicy=browser.offlinePolicyProof;
 }catch(error){receipt.passed=false;receipt.error=String(error.stack||error);}
 finally{clearTimeout(watchdog);if(browser)try{await browser.close();receipt.cleanup={ownedBrowserClosed:true,pid:browser.proc.pid,exitCode:browser.proc.exitCode,signalCode:browser.proc.signalCode};if(receipt.cleanup.exitCode===null&&receipt.cleanup.signalCode===null)throw Error('Owned browser process has not exited');}catch(error){receipt.passed=false;receipt.cleanup={...receipt.cleanup,ownedBrowserClosed:false,error:String(error)};}receipt.finishedAt=new Date().toISOString();write();}
 process.exitCode=receipt.passed?0:1;
}
if(require.main===module)main().catch(error=>{console.error(error.stack||error);process.exitCode=1;});
module.exports={lock};

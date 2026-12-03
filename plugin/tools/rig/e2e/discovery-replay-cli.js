/* Replay an immutable discovery's EXACT steps on an owned current fixture. */
'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const {launch}=require('./playwright'),{api,authFixture,runSequence}=require('./program'),state=require('./fuzz-state');
const arg=(name,fallback)=>{const i=process.argv.indexOf('--'+name);return i<0?fallback:process.argv[i+1];},output=arg('output'),base=arg('base');
const file=path.resolve(__dirname,'../../../tests/rig/discovery-replay-spec.json'),bytes=fs.readFileSync(file),spec=JSON.parse(bytes),index=Number(arg('seed-start','0'))-1;
assert.equal(spec.schema,'m4-discovery-replay-spec/v1');assert(Number.isInteger(index)&&index>=0&&index<spec.cases.length);const selected=spec.cases[index];
const receipt={schema:'m4-discovery-replay/v1',role:'current-candidate-regression',assertionId:selected.assertionId,kind:selected.kind,seed:selected.seed,steps:selected.steps,startedAt:new Date().toISOString(),specSha256:crypto.createHash('sha256').update(bytes).digest('hex'),passed:false,setupFailures:[],excludedClaims:['historical discovery sensitivity','200-seed completion','Level3 qualification']};
const save=()=>fs.writeFileSync(path.join(output,'discovery-replay-receipt.json'),JSON.stringify(receipt,null,2)+'\n');
(async()=>{
 const keys=['adult-new','adult-history','shared-device-a','shared-device-b','one-library','child-pg'],baseline=await state.capture(keys,{auth:authFixture,api});fs.writeFileSync(path.join(output,'discovery-replay-baseline.json'),JSON.stringify(baseline,null,2)+'\n');
 const restored=await state.restore(baseline,{auth:authFixture,api}),browser=await launch({engine:'chromium',layout:'desktop',base,pidFile:arg('pid-file'),realVisibility:true});
 try{const record=await runSequence(browser,selected.seed,selected.steps,false,{lifecycle:true});record.serverBaseline=restored;const name='discovery-replay-raw.json',raw=Buffer.from(JSON.stringify(record,null,2)+'\n');fs.writeFileSync(path.join(output,name),raw);receipt.raw={path:name,sha256:crypto.createHash('sha256').update(raw).digest('hex')};receipt.passed=record.passed===true;if(record.setupFailure)receipt.setupFailures.push(record.setupFailure);}finally{await browser.close();}
 receipt.finishedAt=new Date().toISOString();save();console.log(JSON.stringify({assertionId:selected.assertionId,kind:selected.kind,passed:receipt.passed}));if(!receipt.passed)process.exitCode=1;
})().catch(error=>{receipt.setupFailures.push({phase:error.rigPhase||'native-replay',message:String(error.stack||error),restoration:error.restoration||null});receipt.finishedAt=new Date().toISOString();save();console.error(error);process.exitCode=1;});

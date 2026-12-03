/* Synthetic checkpoint integrity/privacy checks; no Native server is run. */
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {j12Checkpoint}=require('../../plugin/tools/rig/e2e/journeys-extra');
test('J12 incomplete checkpoints are owned, hashed, bounded and redact credentials',()=>{
 const workspace=fs.realpathSync(path.resolve(__dirname,'../..')),scratch=path.join(workspace,'.test-results');
 fs.mkdirSync(scratch,{recursive:true});
 const owned=fs.mkdtempSync(path.join(scratch,'j12-checkpoint-test-')),output=path.join(owned,'journeys');
 const summaryPath=path.join(owned,'run-summary.json');
 fs.mkdirSync(output);fs.writeFileSync(summaryPath,JSON.stringify({runDirectory:owned}));
 const old=process.env.VELVETFIN_WORKSPACE_ROOT,oldRun=process.env.VELVETFIN_RIG_RUN;process.env.VELVETFIN_WORKSPACE_ROOT=workspace;process.env.VELVETFIN_RIG_RUN=owned;
 try{
  const emit=j12Checkpoint({nativeAuthArtifactOutput:output},owned);emit('policy-read',{body:JSON.stringify({Policy:{BlockUnratedItems:['Movie','Series']}}),tokenSha256:'a'.repeat(64)});emit('native-read',{body:JSON.stringify({AccessToken:'never-write-this'}),requestBody:JSON.stringify({Password:'never-write-this'}),sha256:'b'.repeat(64)});emit('large',{body:JSON.stringify({data:'x'.repeat(2*1024*1024)})});
  const files=fs.readdirSync(output).sort();
  assert.equal(files.length,3);
  for(const file of files){
   const bytes=fs.readFileSync(path.join(output,file)),digest=crypto.createHash('sha256').update(bytes).digest('hex'),data=JSON.parse(bytes);
   assert.ok(file.endsWith('-'+digest+'.json'));
   assert.equal(data.status,'incomplete');
   assert.equal(data.schema,'j12-incomplete/v1');
   assert.equal(data.producerInputs.length,3);
   for(const input of data.producerInputs){
    const source=fs.readFileSync(path.join(workspace,input.path));
    assert.equal(crypto.createHash('sha256').update(source).digest('hex'),input.sha256);
   }
   assert.equal(data.runSummary.path,summaryPath);
   assert.equal(data.runSummary.runDirectory,owned);
   assert.equal(crypto.createHash('sha256').update(fs.readFileSync(summaryPath)).digest('hex'),data.runSummary.sha256);
   assert.ok(!bytes.toString().includes('never-write-this'));
  }
  const a=JSON.parse(fs.readFileSync(path.join(output,files[0]))),b=JSON.parse(fs.readFileSync(path.join(output,files[1]))),c=JSON.parse(fs.readFileSync(path.join(output,files[2])));assert.equal(JSON.parse(a.event.body).Policy.BlockUnratedItems[0],'Movie');assert.equal(b.event.body,null);assert.equal(b.event.bodyOmitted,'credential-or-unparseable');assert.equal(b.event.requestBody,null);assert.equal(c.event.body,null);assert.equal(c.event.bodyOmitted,'size-limit');
  assert.throws(()=>j12Checkpoint({nativeAuthArtifactOutput:owned},owned),/owned journey directory/);
  process.env.VELVETFIN_RIG_RUN=output;assert.throws(()=>j12Checkpoint({nativeAuthArtifactOutput:output},owned),/differs from owned environment/);process.env.VELVETFIN_RIG_RUN=owned;
  fs.writeFileSync(summaryPath,JSON.stringify({runDirectory:output}));assert.throws(()=>j12Checkpoint({nativeAuthArtifactOutput:output},owned),/summary identifies a different run/);
  fs.writeFileSync(summaryPath,'{}');assert.throws(()=>j12Checkpoint({nativeAuthArtifactOutput:output},owned),/summary identifies a different run/);
 }finally{
  if(old===undefined)delete process.env.VELVETFIN_WORKSPACE_ROOT;else process.env.VELVETFIN_WORKSPACE_ROOT=old;
  if(oldRun===undefined)delete process.env.VELVETFIN_RIG_RUN;else process.env.VELVETFIN_RIG_RUN=oldRun;
  for(const file of fs.readdirSync(output))fs.unlinkSync(path.join(output,file));
  fs.rmdirSync(output);
  fs.unlinkSync(summaryPath);
  fs.rmdirSync(owned);
 }
});

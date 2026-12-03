/* Native HLS identity and cross-language parity with pinned Jellyfin bytes. */
'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),{spawnSync}=require('node:child_process');
const {fixture}=require('../../tools/native_hls_synthetic_fixture.cjs');
const {assemble}=require('../../plugin/tools/rig/e2e/native-hls-assemble');
const pins=require('../../plugin/tools/rig/e2e/native-hls-proof');
const root=path.resolve(__dirname,'../..');
const web=path.join(root,'.test-results/rig-runtime-12.2/jellyfin-web');
const bundle=path.join(web,'node_modules.hls.js.6591d78d7f6228aaadc1.chunk.js');
const main=path.join(web,'main.jellyfin.bundle.js');
const contract=path.join(root,'tools/native_hls_proof_contract.cjs');

test('T-01 same-run native behaviour qualifies across production revisions',()=>{
 for(const revision of ['first','changed-source-and-build']) {
  const {row}=fixture('J-18',revision),result=assemble(row,'12.2');
  assert.equal(result.eligible,true,revision+': '+JSON.stringify(result.missing));
  assert.equal(result.gateEnabled,false);
  assert.equal(result.proof.productionSourceSha256,row.nativeHlsEvidence.productionIdentity.sourceSha256);
 }
});

test('T-01 mixed or missing production identity never qualifies',()=>{
 const first=fixture('J-18','first').row,other=fixture('J-18','other').row;
 for(const key of ['sourceSha256','dllSha256','zipSha256','identityFileSha256']) {
  const row=structuredClone(first);
  row.nativeHlsEvidence.productionIdentity[key]=other.nativeHlsEvidence.productionIdentity[key];
  assert.equal(assemble(row,'12.2').eligible,false,key);
 }
 const row=structuredClone(first);delete row.nativeHlsEvidence.productionIdentity;
 assert.equal(assemble(row,'12.2').eligible,false);
});

test('native HLS validator contracts and independent parity use exact pinned native bytes',()=>{
 const bytes=fs.readFileSync(bundle),start=bytes.indexOf(Buffer.from('function t(r)')),suffix=Buffer.from('(!1)}}]);');assert(start>=0&&bytes.subarray(-suffix.length).equals(suffix),'native HLS wrapper contract changed');
 const worker=Buffer.concat([Buffer.from('var exports={};var module={exports:exports};function define(f){f()};define.amd=true;('),bytes.subarray(start,bytes.length-suffix.length),Buffer.from(')(true);')]);assert.equal(crypto.createHash('sha256').update(worker).digest('hex'),pins.WORKER,'reconstructed worker must match pinned native bytes');
 const tmp=fs.mkdtempSync(path.join(root,'.test-results/native-hls-contract-'));try{const file=path.join(tmp,'worker.js');fs.writeFileSync(file,worker);const run=spawnSync(process.execPath,[contract,bundle,file,main],{cwd:root,encoding:'utf8',timeout:120000,maxBuffer:8*1024*1024});assert.equal(run.status,0,run.stderr||run.stdout);const result=JSON.parse(run.stdout);assert(result.cases>0&&result.synthetic===true&&result.gateEnabled===false);}finally{fs.rmSync(tmp,{recursive:true,force:true});}
});

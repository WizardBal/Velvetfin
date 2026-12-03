const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{pathToFileURL}=require('node:url');
const {runFailFast}=require('./fail_fast.cjs');
async function runFixture(source){
 const root=path.resolve(__dirname,'../..'),folder=fs.mkdtempSync(path.join(root,'.test-results/mutation-fast-fail-'));
 const file=path.join(folder,'actual.cjs');fs.writeFileSync(file,source);
 const env={...process.env};delete env.NODE_TEST_CONTEXT;
 const started=Date.now();const result=await runFailFast(process.execPath,['--test','--test-reporter='+pathToFileURL(path.join(__dirname,'assertion_reporter.cjs')).href,file],{cwd:root,env,selectedFiles:[file],proofPath:path.join(folder,'kill.json')});
 const proof=fs.existsSync(path.join(folder,'kill.json'))?JSON.parse(fs.readFileSync(path.join(folder,'kill.json'),'utf8')):null;
 assert(folder.startsWith(path.join(root,'.test-results')+path.sep));fs.rmSync(folder,{recursive:true,force:true});
 return {result,proof,elapsed:Date.now()-started};
}
test('only an actual named assertion can end remaining mutant tests early',async()=>{
 const {result,proof,elapsed}=await runFixture("const {test}=require('node:test'),assert=require('node:assert/strict');test('real regression',()=>assert.equal(1,2));test('unneeded slow test',async()=>await new Promise(resolve=>setTimeout(resolve,20000)));\n");
 assert.equal(result.status,1);assert.equal(proof.assertion.name,'real regression');assert.equal(proof.assertion.code,'ERR_ASSERTION');assert(elapsed<10000,'The already-killed mutant continued running later tests');
});
test('a passing run cannot produce an assertion-kill proof',async()=>{
 const {result,proof}=await runFixture("require('node:test')('actual passing test',()=>{});\n");assert.equal(result.status,0);assert.equal(proof,null);
});
test('an infrastructure error is not relabelled as an assertion kill',async()=>{
 const {result,proof}=await runFixture("require('node:test')('missing dependency',()=>{const error=new Error('MODULE_NOT_FOUND');error.code='MODULE_NOT_FOUND';throw error;});\n");assert.equal(result.status,1);assert.equal(proof,null);assert.equal(result.assertion,null);
});

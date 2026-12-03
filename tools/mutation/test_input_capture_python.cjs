'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {capture}=require('./input_capture.cjs');
const sha=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

test('mutation receipt binds sandbox Python tests, imports and nested tools and detects changed bytes',t=>{
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'vf-mutation-python-'));t.after(()=>fs.rmSync(temp,{recursive:true,force:true}));
 const sandbox=path.join(temp,'sandbox'),tools=path.join(sandbox,'tools'),e2e=path.join(sandbox,'plugin/tools/rig/e2e');
 for(const directory of [e2e,path.join(tools,'mutation'),path.join(tools,'browser'),path.join(tools,'test-deps'),path.join(tools,'fixtures/jellyfin'),path.join(tools,'fixtures/performance'),path.join(tools,'rig'),path.join(tools,'perf'),path.join(tools,'node_modules/private'),path.join(tools,'__pycache__'),path.join(tools,'build'),path.join(tools,'.private'),path.join(tools,'private')])fs.mkdirSync(directory,{recursive:true});
 const write=(relative,value)=>{const file=path.join(sandbox,relative);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,value);return file;};
 write('package.json','{"type":"module"}');
 const compilerInputs=['package-lock.json','tools/perf/budgets.json'];
 for(const name of compilerInputs)write(name,'{}');
 for(const name of ['test_js.cjs','input_capture.cjs','runtime_provision.cjs','vm_bootstrap.cjs','selection.cjs','assertion_reporter.cjs','fail_fast.cjs'])write('tools/mutation/'+name,name);
 for(const name of ['package.json','package-lock.json'])write('tools/test-deps/'+name,'{}');
 const python=['tools/test_native_auth_refresh_integration.py','tools/test_native_auth_evidence.py','tools/native_auth_evidence.py','tools/native_close_evidence.py','tools/test_j01_evidence.py','tools/test_j01_cli_bootstrap.py','tools/j01_evidence.py','tools/rig/server_log.py','tools/perf/ownership_evidence.py'];
 for(const name of python)write(name,'sandbox '+name);
 const script=write('tools/check_native_auth_refresh.cjs','sandbox test'),browser=write('tools/browser/offline_launch.cjs','sandbox browser'),runtime=write('.test-results/runtime/native.bin','sandbox runtime'),production=write('plugin/src/Assets/velvetfin.js','mutated production');
 const ignored=['tools/node_modules/private/secret.py','tools/__pycache__/cached.py','tools/build/generated.py','tools/.private/secret.py','tools/private/secret.py','tools/.credentials.py'];for(const name of ignored)write(name,'private');
 const outside=path.join(temp,'live-native-auth-evidence.py');fs.writeFileSync(outside,'different live source');
 const hashes=capture(sandbox,temp,[runtime],[script]),receipt={consumed_inputs:hashes};
 assert.equal(receipt.consumed_inputs['sandbox/package.json'],sha(path.join(sandbox,'package.json')));
 for(const name of compilerInputs)assert.equal(receipt.consumed_inputs['sandbox/'+name],sha(path.join(sandbox,name)));
 for(const name of python)assert.equal(receipt.consumed_inputs['sandbox/'+name],sha(path.join(sandbox,name)),name);
 for(const name of ignored)assert.equal(receipt.consumed_inputs['sandbox/'+name],undefined,name);
 for(const file of [script,browser,runtime])assert.equal(receipt.consumed_inputs[path.relative(temp,file).replace(/\\/g,'/')],sha(file));
 assert.equal(receipt.consumed_inputs['sandbox/plugin/src/Assets/velvetfin.js'],undefined);
 const verifier=path.join(tools,'native_auth_evidence.py'),old=receipt.consumed_inputs['sandbox/tools/native_auth_evidence.py'];assert.notEqual(old,sha(outside));
 fs.writeFileSync(verifier,'changed sandbox verifier');
 const next=capture(sandbox,temp,[runtime],[script]);assert.notEqual(next['sandbox/tools/native_auth_evidence.py'],old);assert.equal(next['sandbox/tools/native_auth_evidence.py'],sha(verifier));
 assert.notEqual(receipt.consumed_inputs['sandbox/tools/native_auth_evidence.py'],sha(verifier),'the prior receipt must become stale');
 const proof=path.join(temp,'proof.json');fs.writeFileSync(proof,JSON.stringify({hashes:receipt.consumed_inputs}));
 const code="import json,sys; from pathlib import Path; sys.path.insert(0,sys.argv[1]); from release_evidence import validate_hashes; errors=validate_hashes(json.loads(Path(sys.argv[2]).read_text()),Path(sys.argv[3]),'mutation'); print('\\n'.join(errors)); sys.exit(0 if len(errors)==1 and 'native_auth_evidence.py' in errors[0] else 1)";
 const result=require('node:child_process').spawnSync('python',['-c',code,path.resolve(__dirname,'..'),proof,temp],{encoding:'utf8',env:{...process.env,PYTHONDONTWRITEBYTECODE:'1'}});
 assert.equal(result.status,0,result.stdout+result.stderr);assert.match(result.stdout,/native_auth_evidence\.py/);
 assert.equal(next['sandbox/tools/rig/server_log.py'],receipt.consumed_inputs['sandbox/tools/rig/server_log.py']);
 fs.writeFileSync(path.join(sandbox,'package.json'),'{"type":"commonjs"}');
 assert.notEqual(capture(sandbox,temp,[runtime],[script])['sandbox/package.json'],receipt.consumed_inputs['sandbox/package.json']);
 fs.unlinkSync(path.join(sandbox,'package.json'));
 assert.throws(()=>capture(sandbox,temp,[runtime],[script]),/package\.json/);
});

test('Python capture rejects a symlink outside the sandbox while skipping excluded dependency trees',t=>{
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'vf-mutation-python-link-'));t.after(()=>fs.rmSync(temp,{recursive:true,force:true}));
 const sandbox=path.join(temp,'sandbox'),tools=path.join(sandbox,'tools');
 for(const directory of ['tools/mutation','tools/browser','tools/test-deps','tools/fixtures/jellyfin','tools/fixtures/performance','plugin/tools/rig/e2e'])fs.mkdirSync(path.join(sandbox,directory),{recursive:true});
 fs.writeFileSync(path.join(sandbox,'package.json'),'{"type":"module"}');
 fs.writeFileSync(path.join(sandbox,'package-lock.json'),'{}');
 fs.mkdirSync(path.join(tools,'perf'));
 fs.writeFileSync(path.join(tools,'perf/budgets.json'),'{}');
 for(const name of ['test_js.cjs','input_capture.cjs','runtime_provision.cjs','vm_bootstrap.cjs','selection.cjs','assertion_reporter.cjs','fail_fast.cjs'])fs.writeFileSync(path.join(tools,'mutation',name),name);
 for(const name of ['package.json','package-lock.json'])fs.writeFileSync(path.join(tools,'test-deps',name),'{}');
 const outside=path.join(temp,'outside');fs.mkdirSync(outside);fs.writeFileSync(path.join(outside,'secret.py'),'secret');
 try{fs.symlinkSync(outside,path.join(tools,'node_modules'),process.platform==='win32'?'junction':'dir');fs.symlinkSync(outside,path.join(tools,'unexpected'),process.platform==='win32'?'junction':'dir');}catch(error){if(error.code==='EPERM'||error.code==='EACCES'){t.skip('Creating symlinks is unavailable');return;}throw error;}
 assert.throws(()=>capture(sandbox,temp,[],[]),/unexpected Python tool symlink/);
 fs.unlinkSync(path.join(tools,'unexpected'));assert.doesNotThrow(()=>capture(sandbox,temp,[],[]));
});

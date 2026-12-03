'use strict';
// Synthetic contract controls only. A fresh native recording is qualified separately.
const {test}=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),{spawnSync}=require('node:child_process');
const root=process.env.VELVETFIN_WORKSPACE_ROOT||path.resolve(__dirname,'../..');
for(const name of ['test-native-startup-replacement.cjs'])test('native startup raw-evidence contract '+name,()=>{
 const result=spawnSync(process.execPath,[path.join(root,'plugin/tools/rig/e2e',name)],{cwd:root,env:{...process.env,VELVETFIN_WORKSPACE_ROOT:root},encoding:'utf8',timeout:45000});
 assert.equal(result.status,0,result.error?.message||result.stderr||result.stdout);
 const summary=JSON.parse(result.stdout.trim());assert(summary.passed>0,'The control must execute actual assertions');
 if(summary.failed)assert.deepEqual(summary.failed,[]);
});

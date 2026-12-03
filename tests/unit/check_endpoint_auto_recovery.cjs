'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),{spawnSync}=require('node:child_process');
test('selected endpoint automatic recovery uses real retry, timing, and visible-content evidence',()=>{
 const root=path.resolve(__dirname,'../..'),file=path.join(root,'plugin/tools/rig/e2e/endpoint-auto-recovery.test.js');
 const result=spawnSync(process.execPath,['--test',file],{cwd:root,env:{...process.env,VELVETFIN_WORKSPACE_ROOT:root},encoding:'utf8',timeout:60000});
 assert.equal(result.status,0,(result.error?String(result.error)+'\n':'')+result.stdout+'\n'+result.stderr);
});

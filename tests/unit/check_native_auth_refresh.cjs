'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),{spawnSync}=require('node:child_process');
require('../../plugin/tools/rig/e2e/native-auth-observer-header.test');
require('../../plugin/tools/rig/e2e/native-auth-refresh-integration.test');
test('independent Python native refresh integration',()=>{const root=path.resolve(__dirname,'../..'),r=spawnSync('python',['-m','unittest','discover','-s','tools','-p','test_native_auth_refresh_integration.py'],{cwd:root,encoding:'utf8',maxBuffer:32*1024*1024});assert.equal(r.status,0,r.stdout+r.stderr);});

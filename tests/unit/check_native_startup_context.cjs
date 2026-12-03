'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {ownedFixture}=require('../../tools/native_startup_fixture.cjs');
const diagnostics=require('../../plugin/tools/rig/e2e/session-diagnostics');
const context=require('../../plugin/tools/rig/e2e/native-startup-context'),native=require('../../plugin/tools/rig/e2e/native-session'),capture=require('../../plugin/tools/rig/e2e/native-startup-replacement'),{EventEmitter}=require('node:events'),fs=require('node:fs'),path=require('node:path');
const {createHash}=require('node:crypto');

test('native session metadata recognizes the verified 12.4 AppHost and keeps source validation strict',()=>{
 const fixture=ownedFixture();
 try {
  const profile=fixture.summary.nativeWebProfile;
  const main='main.jellyfin.bundle.js';
  const source=path.join(profile.sourceWebroot,main);
  const original=fs.readFileSync(source,'utf8');
  assert.equal(original.split('AppHost.appVersion():"12.2.0"').length,2);
  const configured=path.join(fixture.root,'configured-web');
  fs.mkdirSync(configured);
  profile.configuredWebroot=configured;
  const summary=path.join(fixture.summary.runDirectory,'run-summary.json');
  const digest=body=>createHash('sha256').update(body).digest('hex');
  function check(body,configuredBody=body){
   fs.writeFileSync(source,body);
   fs.writeFileSync(path.join(configured,main),configuredBody);
   profile.files=[{path:main,bytes:Buffer.byteLength(body),sourceSha256:digest(body),configuredSha256:digest(body)}];
   fs.writeFileSync(summary,JSON.stringify(fixture.summary));
   return fixture.withEnv(()=>native.sourceMetadata('chromium'));
  }

  assert.equal(check(original).version,'12.2.0');
  const newer=original.replace('AppHost.appVersion():"12.2.0"','AppHost.appVersion():"12.4.0"');
  assert.deepEqual(check(newer),{client:'Jellyfin Web',deviceName:'Chrome',version:'12.4.0',sourceSha256:digest(newer)});
  assert.throws(()=>check(newer.replace('AppHost.appVersion():"12.4.0"','AppHost.appVersion():"12.5.0"')),/native AppHost version or device cache contract missing/);
  assert.throws(()=>check(newer+'appVersion:function(){AppHost.appVersion():"12.4.0"'),/native AppHost version or device cache contract missing/);
  assert.throws(()=>check(newer.replace('var e="_deviceId2"','var e="_retiredId"')),/native AppHost version or device cache contract missing/);
  assert.throws(()=>check(newer,newer.replace('var e="_deviceId2"','var e="_deviceId3"')),/native main source bytes differ from owned manifest/);
 } finally {
  fixture.cleanup();
 }
});

test('owned raw startup proof annotates only its exact console/socket pair in shared diagnostics',()=>{const fixture=ownedFixture();try{fixture.withEnv(()=>{assert.equal(diagnostics.unexpected(fixture.raw).length,0);assert.equal(fixture.raw.console.length,1);assert.equal(fixture.raw.sockets[0].errors.length,1);});}finally{fixture.cleanup();}});
test('NativeSession setup shares exact snapshot qualification without removing raw errors',()=>{const fixture=ownedFixture();try{fixture.withEnv(()=>{const part={...fixture.raw,bootstrap:fixture.bootstrap};assert.equal(native.setupUnexpected({},part).length,0);part.unhandledRejections.push({reason:'native ActionSheet failure'});assert.equal(native.setupUnexpected({},part).length,1);});}finally{fixture.cleanup();}});
test('fresh indices follow nonzero console/socket positions and do not waive a new row',()=>{const fixture=ownedFixture();try{fixture.withEnv(()=>{fixture.raw.console.unshift({type:'info',text:'before'},{type:'info',text:'before2'});fixture.raw.sockets.unshift({url:'ws://127.0.0.1/other',errors:[]});let result=context.qualifiedSnapshot(fixture.raw);assert.deepEqual([...result.consoleIndices],[2]);assert.deepEqual([...result.socketErrorIndices],['1:0']);fixture.raw.console.unshift({type:'error',text:'new real failure'});const residual=diagnostics.unexpected(fixture.raw);assert.equal(residual.length,1);assert.equal(residual[0].entry.text,'new real failure');});}finally{fixture.cleanup();}});
const strictCases=[
 ['another console error',f=>f.raw.console.push({type:'error',text:'real unrelated failure'}),'console'],
 ['another socket error',f=>f.raw.sockets[1].errors.push('later socket failure'),'WebSocket-error'],
 ['HTTP403',f=>f.raw.badResponses.push({status:403}),'HTTP'],
 ['Velvetfin warning',f=>f.raw.console.push({type:'warning',text:'[Velvetfin] real warning',url:'http://127.0.0.1:8197/web/velvetfin/velvetfin.js'}),'console'],
 ['duplicate console cause',f=>f.raw.console.push({...f.raw.console[0]}),'console'],
 ['second old socket error',f=>f.raw.sockets[0].errors.push('another native error'),'WebSocket-error'],
 ['action-only mixed console/full socket pair',f=>f.raw.console.splice(0),'WebSocket-error'],
 ['missing first document',f=>f.raw.requests.shift(),'capture-failure'],
 ['changed snapshot token',f=>f.raw.nativeStartup.bootstrap.tokenSha256='0'.repeat(64),'console'],
];
for(const [name,mutate,kind]of strictCases)test('shared startup annotation keeps '+name+' blocking',()=>{const fixture=ownedFixture();try{fixture.withEnv(()=>{mutate(fixture);assert(diagnostics.unexpected(fixture.raw).some(row=>row.kind===kind));});}finally{fixture.cleanup();}});
for(const [name,mutate]of [
 ['native runtime bytes',f=>{const file=path.join(f.root,'.test-results/rig-runtime-12.2/jellyfin-web/main.jellyfin.bundle.js'),body=fs.readFileSync(file);body[0]^=1;fs.writeFileSync(file,body);}],
])test('metadata authority rejects changed '+name,()=>{const fixture=ownedFixture();try{fixture.withEnv(()=>{mutate(fixture);const result=context.qualifiedSnapshot(fixture.raw);assert.equal(result.consoleIndices.size,0);assert.equal(result.socketErrorIndices.size,0);assert(diagnostics.unexpected(fixture.raw).length>0);});}finally{fixture.cleanup();}});
function fakePage(fixture){
 const hash=value=>require('node:crypto').createHash('sha256').update(value).digest('hex'),token='synthetic-native-token',device='native-session-unit',guid='request@native-fixture',raw=new EventEmitter(),frame={};
 const issued={userId:fixture.user,serverId:fixture.server,deviceId:hash(device),deviceName:hash('Safari'),client:hash('Jellyfin Web'),version:hash('12.2.0'),token:hash(token)};
 const requests=fixture.raw.requests.map(row=>row.url===fixture.base+'Users/'+fixture.user?{...row,requestGuid:guid}:row);
 const page={raw,context:{browser:()=>({version:()=> '26.5'})},rigEnvironment:{engine:'webkit'},nativeSessionBootstrap:{...structuredClone(fixture.bootstrap),issuedSession:issued},nativeExpectedSession:{userId:fixture.user,serverId:fixture.server},nativeResumeHeaders:[{requestGuid:guid,fields:{deviceId:issued.deviceId,deviceName:issued.deviceName,client:issued.client,version:issued.version,token:issued.token}}],nativeResumeHeaderTasks:new Set(),nativeResumeHeaderErrors:[],requests,console:fixture.raw.console,sockets:fixture.raw.sockets,exceptions:[],badResponses:[],bootstrapHandshakes:[],waitFor:async()=>{},evaluate:async()=>({user:{Id:fixture.user},uid:fixture.user,serverId:fixture.server,deviceId:device,deviceName:'Safari',client:'Jellyfin%20Web',version:'12.2.0'})};raw.mainFrame=()=>frame;return{page,request:(id='document@synthetic')=>({_guid:id,url:()=>fixture.base+'web/',method:()=> 'GET',isNavigationRequest:()=>true,frame:()=>frame,redirectedFrom:()=>null})};
}
test('document replacement before verification blocks source completion and cannot renew scope',async t=>{const fixture=ownedFixture();try{await fixture.withEnv(async()=>{t.mock.method(Date,'now',()=>10000);let reads=0;const evidence=structuredClone(fixture.evidence);t.mock.method(capture,'attachStartupReplacementObserver',async()=>({evidence,hasPotential:()=>true,start(){},completeInitial:async()=>{reads++;},completeCoverage:async()=>evidence,stop(){}}));const{page,request}=fakePage(fixture);await context.begin(page,{base:fixture.base});page.raw.emit('request',request());page.raw.emit('request',request('replacement'));await assert.rejects(native.verify(page),/startup capture failed/i);assert.equal(reads,0);assert(context.captureErrors(page).some(row=>row.includes('replaced')));});}finally{fixture.cleanup();}});
for(const lateError of [false,true])test(lateError?'late startup error stays strict without source reads or annotation':'clean native login after five seconds does not read large sources or wait',async t=>{const fixture=ownedFixture();try{await fixture.withEnv(async()=>{let now=10000;t.mock.method(Date,'now',()=>now);const evidence=structuredClone(fixture.evidence);evidence.sources=[];evidence.scripts=[];evidence.scriptCommands=[];delete evidence.coverage;let reads=0,health=0;t.mock.method(capture,'attachStartupReplacementObserver',async()=>({evidence,hasPotential:()=>false,start(){},completeInitial:async()=>{reads++;},completeCoverage:async()=>{health++;},stop(){}}));const{page,request}=fakePage(fixture);page.console=lateError?[{...fixture.raw.console[0],at:16001}]:[];page.sockets=[fixture.raw.sockets[1]];await context.begin(page,{base:fixture.base});page.raw.emit('request',request());now=16001;await native.verify(page);assert.equal(reads,0);assert.equal(health,0);assert.deepEqual(context.captureErrors(page),[]);const part=native.setupRecord(page);if(lateError){assert(native.setupUnexpected(page,part).some(row=>row.kind==='setup-console'));assert.equal(context.qualifiedSnapshot(part).consoleIndices.size,0);}else assert.deepEqual(native.setupUnexpected(page,part),[]);});}finally{fixture.cleanup();}});

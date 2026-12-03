/* Observer unit tests use explicit fake transport objects, not browser proof. */
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{EventEmitter}=require('node:events'),vm=require('node:vm');
const diagnostics=require('../../plugin/tools/rig/e2e/session-diagnostics');
const {isAuthenticationPath}=require('../../plugin/tools/rig/e2e/native-auth-observer');
function fake(){
 const raw=new EventEmitter(),bindings={},scripts=[],page={raw,context:{async exposeBinding(name,fn){bindings[name]=fn;},async addInitScript(fn){scripts.push(fn);}},rigEnvironment:{engine:'firefox'},console:[],exceptions:[],badResponses:[],requests:[],failedRequests:[],sockets:[{url:'ws://127.0.0.1/socket?ApiKey=unit',receivedFrames:1,errors:[]}],bootstrapHandshakes:[],nativeSessionBootstrap:{userId:'unit-user',serverId:'unit-server',verified:true,nativeIdentity:{uid:'unit-user',userId:'unit-user',serverId:'unit-server'}}};raw.isClosed=()=>false;raw.frames=()=>[];return{page,bindings,scripts};
}
test('complete preserves first-document/auth/current-user requests and pre-action failures',async()=>{
 const{page}=fake(),observer=await diagnostics.install(page,{kind:'authenticated-native-resume',startedAt:10});page.requests.push({method:'GET',url:'http://127.0.0.1/web/',type:'document',at:11},{method:'POST',url:'http://127.0.0.1/Users/AuthenticateByName',at:12,status:200},{method:'GET',url:'http://127.0.0.1/Users/unit-user',at:13,status:200});page.console.push({type:'error',text:'before action range',at:12});page.badResponses.push({status:403,at:13});const setup=await observer.complete();assert.equal(setup.passed,false);assert.equal(setup.requests.length,3);assert.equal(setup.console[0].text,'before action range');assert.equal(setup.unexpected.length,2);
});
test('setup is deeply immutable and late errors appear only in full unsliced diagnostics',async()=>{
 const{page}=fake(),observer=await diagnostics.install(page,{kind:'authenticated-native-resume'}),setup=await observer.complete();page.console.push({type:'error',text:'later'});page.requests.push({method:'GET',url:'later'});const final=await observer.finish();assert.equal(setup.console.length,0);assert.equal(final.rawDiagnostics.console.length,1);assert.equal(final.rawDiagnostics.requests.length,1);assert.throws(()=>setup.bootstrap.nativeIdentity.uid='other',TypeError);page.console[0].text='mutated-live-record';assert.equal(final.rawDiagnostics.console[0].text,'later');
});
test('host rejection ledger survives document replacement and preserves each event',async()=>{
 const{page,bindings}=fake(),observer=await diagnostics.install(page,{kind:'authenticated-native-resume'});bindings.__vfReportSessionUnhandled({frame:{url:()=>'/old'}},{at:1,url:'/old',reason:'first'});await observer.complete();bindings.__vfReportSessionUnhandled({frame:{url:()=>'/new'}},{at:2,url:'/new',reason:'second'});const final=await observer.finish();assert.deepEqual(final.rawDiagnostics.unhandledRejections.map(row=>row.reason),['first','second']);assert.deepEqual(final.rawDiagnostics.unhandledRejections.map(row=>row.frameUrl),['/old','/new']);assert.equal(final.setup.unhandledRejections.length,1);
});
test('init observer reports native rejection reasons without altering fetch or event behavior',async()=>{
 let handler;const deliveries=[],fetch=()=>{},context={window:{__vfReportSessionUnhandled:async row=>deliveries.push(row),fetch},location:{href:'/old-document'},performance:{timeOrigin:42},Date,Set,Error,JSON,String,addEventListener:(name,fn)=>{assert.equal(name,'unhandledrejection');handler=fn;}};vm.runInNewContext('('+diagnostics.reportUnhandled.toString()+')()',context);handler({reason:Error('old native failure')});await Promise.all([...context.window.__vfSessionDiagnosticPending]);assert.equal(deliveries[0].reason.message,'old native failure');assert.equal(deliveries[0].timeOrigin,42);assert.equal(context.window.fetch,fetch);
});
test('warning policy never excuses error text, 403s, exceptions or availability faults',()=>{
 const known={type:'warning',text:'Service Worker registration blocked by Playwright',url:''};assert.equal(diagnostics.warning(known),true);assert.equal(diagnostics.warning({...known,type:'error'}),false);const raw={console:[known,{...known,type:'error'}],badResponses:[{status:403}],exceptions:[{text:'uncaught'}],unhandledRejections:[{reason:'reject'}],handshakes:[{status:403}],availabilityFaults:[{status:403,proven:true}]};assert.equal(diagnostics.unexpected(raw).length,5);
});
test('WebKit service-worker transport warning requires its exact message, source and warning level',()=>{
 const known={type:'warning',text:'Service Worker registration blocked by Playwright',url:'web-inspector://bootstrap.js'};assert.equal(diagnostics.warning(known),true);
 for(const row of [{...known,type:'error'},{...known,text:known.text+' unexpected'},{...known,url:'web-inspector://bootstrap.js/other'},{...known,url:'http://127.0.0.1/web/velvetfin/velvetfin.js'}])assert.equal(diagnostics.warning(row),false);
 assert.equal(diagnostics.unexpected({console:[known],exceptions:[{text:'WebSocket closed before established'}]}).length,1,'The actual native socket error remains a failure');
});
test('interactive response absence and mismatched user cannot inherit a resume bootstrap',async()=>{
 const{page}=fake(),observer=await diagnostics.install(page,{kind:'interactive-login'});await assert.rejects(observer.verify('unit-user'),/No actual successful interactive/);page.raw.emit('response',{request:()=>({method:()=> 'POST'}),url:()=> 'http://127.0.0.1/Users/AuthenticateByName',status:()=>200,body:async()=>Buffer.from('{"User":{"Id":"someone-else"},"ServerId":"server","AccessToken":"token"}')});await assert.rejects(observer.verify('unit-user'),/another fixture identity/);
});
test('native auth trace includes the exact item Ancestors endpoint',async()=>{
 const item='a'.repeat(32);
 const {page}=fake(),observer=await diagnostics.install(page,{kind:'authenticated-native-resume',captureNativeAuth:true});
 const request=path=>page.raw.emit('request',{_guid:path,url:()=>new URL(path,'http://127.0.0.1').href,method:()=> 'GET',allHeaders:async()=>({})});
 for(const mount of ['', '/jellyfin']){
  const endpoint=mount+'/Items/'+item+'/Ancestors';
  assert.equal(isAuthenticationPath(endpoint),true);
  request(endpoint);
  assert.equal(isAuthenticationPath(mount+'/System/Info'),true);
  for(const path of ['/Items/'+item,'/Items/'+item+'/Ancestors/extra','/Items/'+item+'/Images/Primary','/Items/invalid/Ancestors']){
   assert.equal(isAuthenticationPath(mount+path),false);
   request(mount+path);
  }
 }
 const raw=(await observer.finish()).rawDiagnostics;
 assert.deepEqual(raw.authenticationRequests.map(row=>[row.method,row.requestGuid,row.url]),['','/jellyfin'].map(mount=>{
  const endpoint=mount+'/Items/'+item+'/Ancestors';return ['GET',endpoint,'http://127.0.0.1'+endpoint];
 }));
 await observer.close();
});

test('native auth trace records only the exact endpoint and bitrate probes',async()=>{
 const {page}=fake(),observer=await diagnostics.install(page,{kind:'authenticated-native-resume',captureNativeAuth:true});
 const routes=[
  ['/System/Endpoint',true],
  ['/jellyfin/Playback/BitrateTest?Size=1024',true],
  ['/System/Endpoint/other',false],
  ['/Playback/BitrateTesting',false],
  ['/Playback/Info?BitrateTest=1',false],
 ];
 for(const [path] of routes)page.raw.emit('request',{
  _guid:path,url:()=>new URL(path,'http://127.0.0.1').href,method:()=> 'GET',allHeaders:async()=>({}),
 });
 const raw=(await observer.finish()).rawDiagnostics;
 assert.deepEqual(raw.authenticationRequests.map(row=>[row.requestGuid,row.queryParameters.map(parameter=>parameter.name)]),[
  ['/System/Endpoint',[]],['/jellyfin/Playback/BitrateTest?Size=1024',['Size']],
 ]);
 for(const [path,expected] of routes)assert.equal(isAuthenticationPath(new URL(path,'http://127.0.0.1').pathname),expected);
 await observer.close();
});

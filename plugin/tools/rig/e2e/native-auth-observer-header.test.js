'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto'),{EventEmitter}=require('node:events');
const {attach}=require('./native-auth-observer');
const sha=x=>crypto.createHash('sha256').update(x).digest('hex');

test('the legacy SDK empty token proves only its encoded device metadata',()=>{
 const {emptyTokenDevice}=require('./native-auth-observer');
 const authorization='MediaBrowser Client="Jellyfin%20Web", Device="Chrome", DeviceId="test-device", Version="12.0.0", Token=""';
 assert.equal(emptyTokenDevice({authorization}),sha('test-device'));
 for(const headers of [{}, {authorization:authorization.replace('Token=""','Token="null"')},
  {authorization:authorization+', Token="other"'}, {authorization:'Bearer private-fixture'},
  {authorization,cookie:'session=fixture'}, {authorization,'x-emby-token':'fixture'}]){
  assert.equal(emptyTokenDevice(headers),undefined);
 }
});

async function parentCapture(t,reply){
 const root=fs.mkdtempSync(path.join(path.resolve(__dirname,'../../../..'),'.test-results','native-auth-parent-'));
 const previous=process.env.VELVETFIN_RIG_RUN,session=new EventEmitter(),raw=new EventEmitter(),calls=[];
 session._guid='parent-session';raw._guid='parent-page';let detached=false;
 session.send=async(method,params)=>{
  if(method!=='Debugger.getStackTrace')return {};
  if(detached)throw Error('The owned session is detached');
  calls.push(structuredClone(params.stackTraceId));
  return reply(params.stackTraceId,calls);
 };
 session.detach=async()=>{detached=true;};
 const source='parent-instrumentation',page={rigEnvironment:{engine:'chromium'},raw,
  trustedInstrumentationSources:[{url:'velvetfin-test-instrumentation://metrics/init.js',source,sha256:sha(source)}],
  context:{newCDPSession:async()=>session,browser:()=>({version:()=> '151.0.7922.34'})}};
 fs.writeFileSync(path.join(root,'run-summary.json'),JSON.stringify({port:8197,baseUrl:'/jellyfin',nativeWebProfile:{files:[]}}));
 process.env.VELVETFIN_RIG_RUN=root;
 let observer,closed=false;
 const close=async()=>{if(observer&&!closed){closed=true;await observer.close();}};
 t.after(async()=>{
  await close();
  if(previous===undefined)delete process.env.VELVETFIN_RIG_RUN;else process.env.VELVETFIN_RIG_RUN=previous;
  assert.equal(path.dirname(fs.realpathSync(root)),path.resolve(__dirname,'../../../..','.test-results'));
  for(const entry of [root,...fs.readdirSync(root,{withFileTypes:true}).map(item=>path.join(root,item.name))])
   assert(!fs.lstatSync(entry).isSymbolicLink(),'owned parent fixture cleanup never follows a link');
  fs.rmSync(root,{recursive:true,force:true});
 });
 observer=await attach(page,{output:root});
 const request=(requestId,{frameId='frame',loaderId='loader',id='8',debuggerId='debugger'}={})=>{
  session.emit('Network.requestWillBeSent',{requestId,frameId,loaderId,type:'XHR',timestamp:1,wallTime:2,
   request:{url:'http://127.0.0.1:8197/jellyfin/System/Info',method:'GET',headers:{}},
   initiator:{type:'script',stack:{callFrames:[],parentId:{id,...(debuggerId?{debuggerId}:{})}}}});
 };
 return{observer,session,request,calls,close};
}

test('native auth reuses the exact earlier owned parent after Chromium expires its lookup',async t=>{
 const parent={functionName:'nativeParent',scriptId:'parent',url:'http://127.0.0.1:8197/jellyfin/web/main.js',lineNumber:1,columnNumber:5};
 const f=await parentCapture(t,(identity,calls)=>{
  if(calls.filter(row=>row.id===identity.id).length!==1)throw Error('Stack trace with given id is not found');
  return{stackTrace:{callFrames:[parent],...(identity.id==='8'?{parentId:{id:'outer',debuggerId:'debugger'}}:{})}};
 });
 f.request('first');await f.observer.flush();
 assert.equal(f.observer.trace.requests[0].parentReads.length,2);
 f.request('later');await f.observer.flush();
 assert.deepEqual(f.observer.trace.errors,[],'the original native reply remains valid after its lookup expires');
 assert.deepEqual(f.calls,[{id:'8',debuggerId:'debugger'},{id:'outer',debuggerId:'debugger'}]);
 const [first,later]=f.observer.trace.requests;
 assert.deepEqual(later.parentReads,first.parentReads);
 assert.notEqual(later.parentReads[0].response,first.parentReads[0].response);
 assert.deepEqual(later.resolvedInitiator.stack.parent.parent,first.parentReads[1].response.stackTrace);
 assert.deepEqual(Object.keys(later.parentReads[0]),['method','params','response'],'the existing independent proof schema is preserved');
 first.parentReads[0].response.stackTrace.callFrames[0].functionName='changed earlier proof';
 first.resolvedInitiator.stack.parent.callFrames[0].functionName='changed earlier resolved tree';
 f.request('third');await f.observer.flush();
 assert.equal(f.observer.trace.requests[2].parentReads[0].response.stackTrace.callFrames[0].functionName,'nativeParent');
});

test('native auth parent reuse rejects other owners and retains original lookup errors',async t=>{
 const f=await parentCapture(t,(identity,calls)=>{
  const count=calls.filter(row=>row.id===identity.id).length;
  if(identity.id==='failed'&&count===1)throw Error('The original lookup failed');
  if(identity.id==='malformed'&&count===1)return{stackTrace:{callFrames:'not native frames'}};
  if(identity.id==='failed'||identity.id==='malformed'||calls.length===1)return{stackTrace:{callFrames:[]}};
  throw Error('Stack trace with given id is not found');
 });
 f.request('first');await f.observer.flush();
 const controls=[['loader',{loaderId:'other'}],['frame',{frameId:'child'}],['debugger',{debuggerId:'other'}],
  ['missing frame',{frameId:''}],['missing loader',{loaderId:''}],['missing debugger',{debuggerId:''}],['missing id',{id:''}]];
 for(const [id,scope] of controls)f.request(id,scope);
 f.session.emit('Network.webSocketCreated',{requestId:'socket',url:'ws://127.0.0.1:8197/jellyfin/socket',
  initiator:{type:'script',stack:{callFrames:[],parentId:{id:'8',debuggerId:'debugger'}}}});
 f.request('failed',{id:'failed'});f.request('malformed',{id:'malformed'});
 await f.observer.flush();
 assert.equal(f.calls.length,controls.length+4,'different or missing native identities require their own lookup');
 assert.equal(f.observer.trace.errors.length,controls.length+3);
 for(const row of f.observer.trace.requests.slice(1))assert.deepEqual(row.parentReads,[]);
 assert.deepEqual(f.observer.trace.sockets[0].parentReads,[],'a socket never borrows an inferred HTTP frame or loader');
 f.request('later failed',{id:'failed'});f.request('later malformed',{id:'malformed'});
 await f.observer.flush();
 assert.equal(f.observer.trace.errors.length,controls.length+3,'new successful native reads never erase earlier capture failures');
 for(const row of f.observer.trace.requests.slice(-2))assert.equal(row.parentReads.length,1,'failed replies are not cached');
 assert.equal(f.calls.filter(row=>row.id==='failed').length,2);
 assert.equal(f.calls.filter(row=>row.id==='malformed').length,2);
});

test('native auth bounds in-flight parent reuse and clears its own cache on close',async t=>{
 const body=require('./native-body'),create=body.createAsyncParentReader,readers=[];
 body.createAsyncParentReader=session=>{const reader=create(session);readers.push(reader);return reader;};
 try{
  const pending=[];
  const f=await parentCapture(t,identity=>identity.id==='flight'?new Promise(resolve=>pending.push(resolve)):{stackTrace:{callFrames:[]}});
  f.request('first',{id:'flight'});f.request('parallel',{id:'flight'});
  const lookups=f.calls.length;
  for(const finish of pending)finish({stackTrace:{callFrames:[]}});
  await f.observer.flush();
  assert.equal(lookups,1,'concurrent requests share their original pending native reply');
  assert.deepEqual(f.observer.trace.requests[0].parentReads,f.observer.trace.requests[1].parentReads);
  for(let index=0;index<=256;index++)f.request('request-'+index,{id:String(index)});
  await f.observer.flush();
  f.request('recent',{id:'256'});f.request('evicted',{id:'0'});await f.observer.flush();
  assert.equal(f.calls.filter(row=>row.id==='256').length,1);
  assert.equal(f.calls.filter(row=>row.id==='0').length,2,'the 256-entry bound evicts an older reply');
  assert.deepEqual(f.observer.trace.errors,[]);
  await f.close();
  assert.equal(readers.length,1);
  await assert.rejects(()=>readers[0].read({id:'256',debuggerId:'debugger'},{frameId:'frame',loaderId:'loader'}),
   /owned session is detached/,'closing the observer removes cached replies before its session is detached');
 }finally{body.createAsyncParentReader=create;}
});

test('native auth captures actual scriptParsed hashes for regular and close sources without source RPCs',async()=>{
 const root=fs.mkdtempSync(path.join(path.resolve(__dirname,'../../../..'),'.test-results','native-auth-hash-'));
 const previous=process.env.VELVETFIN_RIG_RUN;
 const session=new EventEmitter(),raw=new EventEmitter(),sent=[];
 session._guid='session';raw._guid='page';
 session.send=async(method,params)=>{
  sent.push({method,params});
  if(method==='Debugger.getScriptSource')throw Error('Expired auxiliary source must never be requested');
  return {};
 };
 session.detach=async()=>{};
 const source='/* é 😀 */\n//# sourceURL=velvetfin-test-instrumentation://metrics/init.js';
 const page={rigEnvironment:{engine:'chromium'},raw,
  trustedInstrumentationSources:[{url:'velvetfin-test-instrumentation://metrics/init.js',source,sha256:sha(source)}],
  context:{newCDPSession:async()=>session,browser:()=>({version:()=> '151.0.7922.34'})}};
 let observer;
 try{
  fs.writeFileSync(path.join(root,'run-summary.json'),JSON.stringify({port:8197,baseUrl:'/jellyfin',nativeWebProfile:{files:[]}}));
  process.env.VELVETFIN_RIG_RUN=root;
  observer=await attach(page,{output:root,captureClose:true});
  const event={scriptId:'regular',executionContextId:7,url:page.trustedInstrumentationSources[0].url,
   hash:sha(source),startLine:0,startColumn:0,endLine:1,endColumn:source.split('\n')[1].length,length:source.length,isLiveEdit:false};
  session.emit('Debugger.scriptParsed',event);
  const closeText=fs.readFileSync(path.join(root,observer.trace.closeCapture.sourceArtifact.path),'utf8');
  const closeLines=closeText.split(/\r\n|[\n\r\u2028\u2029]/);
  const close={...event,scriptId:'close',url:observer.trace.closeCapture.url,
   hash:observer.trace.closeCapture.sourceSha256,endLine:closeLines.length-1,
   endColumn:closeLines.at(-1).length,length:closeText.length};
  session.emit('Debugger.scriptParsed',close);
  await observer.flush();
  assert.equal(observer.trace.sourceProof,'script-parsed-sha256/v1');
  assert.equal(sent.filter(row=>row.method==='Debugger.getScriptSource').length,0);
  assert.deepEqual(observer.trace.errors,[]);
  for(const [row,original] of [[observer.trace.scripts[0],event],[observer.trace.closeCapture.scripts[0],close]]){
   assert.equal(row.sessionId,session._guid);
   assert.equal(row.url,original.url);
   assert.equal(row.sha256,original.hash);
   assert.deepEqual(row.scriptParsed,{hash:original.hash,startLine:0,startColumn:0,
    endLine:original.endLine,endColumn:original.endColumn,length:original.length,isLiveEdit:false});
  }
 }finally{
  if(observer)await observer.close();
  if(previous===undefined)delete process.env.VELVETFIN_RIG_RUN;else process.env.VELVETFIN_RIG_RUN=previous;
  fs.rmSync(root,{recursive:true,force:true});
 }
});
test('CDP System/Info event retains hashed native header and device identity without secrets',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'native-auth-header-')),previous=process.env.VELVETFIN_RIG_RUN,session=new EventEmitter(),raw=new EventEmitter();session._guid='session';session.send=async()=>({});session.detach=async()=>{};raw._guid='page';
 const source='instrumentation',page={rigEnvironment:{engine:'chromium'},raw,trustedInstrumentationSources:[{url:'velvetfin-test-instrumentation://metrics/init.js',source,sha256:sha(source)}],context:{newCDPSession:async()=>session,browser:()=>({version:()=> '151.0.7922.34'})}};
 try{fs.writeFileSync(path.join(root,'run-summary.json'),JSON.stringify({port:8197,baseUrl:'/jellyfin',nativeWebProfile:{files:[]}}));process.env.VELVETFIN_RIG_RUN=root;const observer=await attach(page,{output:root});
  const authorization='MediaBrowser Client="Jellyfin Web", Device="Chrome", DeviceId="fixture-device", Version="12.2.0", Token="null"';
  session.emit('Network.requestWillBeSent',{requestId:'req',loaderId:'loader',frameId:'frame',type:'XHR',request:{url:'http://127.0.0.1:8197/jellyfin/System/Info',method:'GET',headers:{Authorization:authorization}},timestamp:1,wallTime:2,initiator:{type:'script',stack:{callFrames:[]}}});
  await observer.flush();const row=observer.trace.requests[0];assert.ok(row.headerSha256,'native request header hash missing');assert.equal(row.headerSha256.authorization,sha(authorization));assert.equal(row.deviceIdSha256,sha('fixture-device'));assert.equal(row.tokens[0].sha256,sha('null'));assert.ok(!JSON.stringify(row).includes('fixture-device'));assert.ok(!JSON.stringify(row).includes(authorization));
  for(const [id,value] of [['ambiguous',authorization+', Token="other"'],['missing','MediaBrowser Client="X"']])session.emit('Network.requestWillBeSent',{requestId:id,loaderId:'loader',frameId:'frame',type:'XHR',request:{url:'http://127.0.0.1:8197/jellyfin/System/Info',method:'GET',headers:{Authorization:value}},timestamp:1,wallTime:2,initiator:{type:'script',stack:{callFrames:[]}}});
  await observer.flush();for(const extra of observer.trace.requests.slice(1)){assert.equal(extra.headerSha256,undefined);assert.equal(extra.deviceIdSha256,undefined);assert.equal(extra.tokens,undefined);assert.ok(!JSON.stringify(extra).includes('other'));}
  const invalid=[{Authorization:authorization+', Token=""'},{Authorization:authorization+', Token=other'},{Authorization:authorization+', DeviceId=""'},{Authorization:authorization+', DeviceId=other'},{Authorization:authorization,'x-emby-token':'other'},{Authorization:authorization,'X-Emby-Authorization':authorization},{Authorization:authorization,authorization:authorization}];
  for(const [index,headers] of invalid.entries())session.emit('Network.requestWillBeSent',{requestId:'invalid-'+index,loaderId:'loader',frameId:'frame',type:'XHR',request:{url:'http://127.0.0.1:8197/jellyfin/System/Info',method:'GET',headers},timestamp:1,wallTime:2,initiator:{type:'script',stack:{callFrames:[]}}});
  await observer.flush();for(const extra of observer.trace.requests.slice(3)){assert.equal(extra.headerSha256,undefined,extra.requestId);assert.equal(extra.deviceIdSha256,undefined,extra.requestId);assert.equal(extra.tokens,undefined,extra.requestId);}await observer.close();
 }finally{if(previous===undefined)delete process.env.VELVETFIN_RIG_RUN;else process.env.VELVETFIN_RIG_RUN=previous;fs.rmSync(root,{recursive:true,force:true});}
});

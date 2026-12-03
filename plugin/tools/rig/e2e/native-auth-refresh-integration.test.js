'use strict';
// The shared fixture reconstructs raw v2 events from pinned Native bytes;
// this test calls the real JS classifier, not a proposed helper.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto'),{spawnSync}=require('node:child_process');
const {classify}=require('./native-auth-transition');
const sha=x=>crypto.createHash('sha256').update(x).digest('hex');
const repo=path.resolve(__dirname,'../../../..');
test('native parse hashes retain complete source/context classification without source RPCs',()=>{
 const dir=fs.mkdtempSync(path.join(repo,'.test-results','native-hash-integration-'));
 try{
  const built=spawnSync('python',[path.join(repo,'tools/test_native_auth_refresh_integration.py'),dir,'parsed'],
   {cwd:repo,encoding:'utf8',maxBuffer:32*1024*1024});
  assert.equal(built.status,0,built.stderr);
  const {raw,bootstrap,run,summary}=JSON.parse(built.stdout),output=path.join(run,'journeys');
  const expected=[{httpIndex:0,consoleIndex:0,requestId:'failed',kind:'native-async-system-info-refresh'}];
  assert.deepEqual(classify(raw,bootstrap,{output,summary}).logout,expected);
  for(const change of [
   t=>delete t.scripts[0].scriptParsed.hash,
   t=>t.scripts[0].scriptParsed.hash='f'.repeat(64),
   t=>t.scripts[0].scriptParsed.isLiveEdit=true,
   t=>t.scripts[0].scriptParsed.isLiveEdit=null,
   t=>t.sourceProof='unknown',
   t=>t.sourceProof=null,
   t=>delete t.sourceProof,
   t=>delete t.scripts[0].scriptParsed,
   t=>t.commands.push({method:'Debugger.getScriptSource'}),
   t=>t.scripts[0].sessionId='other',
   t=>t.sourceResponses[0].loaderId='other',
   t=>t.scripts[0].scriptParsed.startColumn=1,
   t=>t.scripts[0].scriptParsed.endLine=1000,
   t=>t.scripts[0].scriptParsed.endColumn=1000,
   t=>t.scripts[0].scriptParsed.length=1,
   t=>t.scripts[0].url='http://127.0.0.1:8197/jellyfin/web/other.js',
   t=>t.errors.push({phase:'script-source',message:'No script for id:1'}),
  ]){
   const altered=structuredClone(raw);
   change(altered.nativeAuthTrace);
   assert.deepEqual(classify(altered,bootstrap,{output,summary}).logout,[]);
  }
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('full Native source/context/action joins qualify only the asynchronous refresh',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'native-refresh-integration-'));
 try{
  const built=spawnSync('python',[path.join(repo,'tools/test_native_auth_refresh_integration.py'),dir],{cwd:repo,encoding:'utf8',maxBuffer:32*1024*1024});assert.equal(built.status,0,built.stderr);const {raw,bootstrap,run,summary,ids}=JSON.parse(built.stdout),trace=raw.nativeAuthTrace,output=path.join(run,'journeys');
  const read=ref=>{const bytes=fs.readFileSync(path.join(output,ref.path));assert.equal(bytes.length,ref.byteLength);assert.equal(sha(bytes),ref.sha256);return bytes;};
  assert.deepEqual(trace.errors,[]);assert.equal(trace.contexts[0].auxData.isDefault,true);assert.equal(trace.contexts[0].auxData.frameId,'frame');assert.equal(trace.frameNavigations[0].loaderId,'loader');assert.equal(trace.contextEvents.length,0);
  for(const script of trace.scripts){const cmd=trace.commands.filter(x=>x.method==='Debugger.getScriptSource'&&x.params.scriptId===script.scriptId);assert.equal(cmd.length,1);const bytes=Buffer.from(JSON.parse(read(cmd[0].responseArtifact)).scriptSource);assert.equal(sha(bytes),script.sha256);if(script.kind==='instrumentation'){assert.deepEqual(bytes,read(trace.instrumentation.sourceArtifact));continue;}const file=decodeURIComponent(new URL(script.url).pathname).split('/').pop(),manifest=summary.nativeWebProfile.files.filter(x=>x.path===file),served=trace.sources.filter(x=>x.kind===script.kind&&x.url===script.url);assert.equal(manifest.length,1);assert.equal(served.length,1);assert.equal(sha(fs.readFileSync(path.join(summary.nativeWebProfile.sourceWebroot,file))),manifest[0].sourceSha256);assert.deepEqual(read(served[0].bodyArtifact),bytes);assert.equal(trace.sourceResponses.filter(x=>x.requestId===served[0].nativeRequestId&&x.frameId==='frame'&&x.loaderId==='loader'&&x.status===200).length,1);}
  assert.equal(trace.scripts.length,Object.keys(ids).length);const request=trace.requests.find(x=>x.requestId==='failed');let stack=request.initiator.stack,frames=[];while(stack){frames.push(...stack.callFrames);stack=stack.parent;}assert.ok(frames.some(x=>x.functionName==='queryFn'));assert.ok(frames.every(x=>x.functionName!=='s.logout'));assert.ok(frames.every(x=>trace.scripts.some(s=>s.scriptId===x.scriptId&&s.url===x.url)));
  assert.deepEqual(classify(raw,bootstrap,{output,summary}).logout,[{httpIndex:0,consoleIndex:0,requestId:'failed',kind:'native-async-system-info-refresh'}]);
  const matching=structuredClone(raw);
  const [socket]=matching.sockets,[observed]=matching.authenticationSockets;
  socket.createdAt=26;
  socket.playwrightGuid='websocket@current';
  observed.at=26;
  observed.playwrightGuid=socket.playwrightGuid;
  matching.authenticationSockets.unshift({...observed,at:24,playwrightGuid:'websocket@closed'});
  assert.deepEqual(classify(matching,bootstrap,{output,summary}).logout,classify(raw,bootstrap,{output,summary}).logout,
   'a same-token closed socket equally close to the CDP time cannot hide the exact healthy browser socket');
  for(const change of [
   x=>x.sockets[0].playwrightGuid='websocket@missing',
   x=>x.authenticationSockets[1].playwrightGuid='',
   x=>x.authenticationSockets.push({...x.authenticationSockets[1],at:27}),
   x=>x.sockets.push({...x.sockets[0],closedAt:20,createdAt:24}),
   x=>x.authenticationSockets[1].tokens=[{sha256:'0'.repeat(64)}],
   x=>x.authenticationSockets[1].at=socket.createdAt+100,
  ]){const altered=structuredClone(matching);change(altered);assert.deepEqual(classify(altered,bootstrap,{output,summary}).logout,[],change.toString());}
  const changes=[x=>x.nativeAuthTrace.requests[2].url=summary.nativeWebProfile.sourceWebroot+'/UserViews',x=>x.nativeAuthTrace.requests[2].queryParameters.push({name:'token',sha256:'f'.repeat(64)}),x=>x.nativeAuthTrace.requests[2].initiator.stack.parent.callFrames[1].lineNumber=1,x=>x.nativeAuthTrace.requests[2].initiator.stack.parent.callFrames[1].columnNumber=1,x=>x.nativeAuthTrace.requests[2].initiator.stack.parent.parent.callFrames[0].lineNumber=1,x=>x.nativeAuthTrace.requests[2].initiator.stack.parent.parent.callFrames[0].url='http://127.0.0.1:8197/jellyfin/velvetfin/velvetfin.js',x=>x.nativeAuthTrace.contextEvents.push({kind:'destroyed',executionContextId:7,at:15}),x=>x.nativeAuthTrace.requests[2].loaderId='other',x=>x.nativeAuthTrace.requests[2].deviceIdSha256='f'.repeat(64),x=>x.authenticationRequests[2].tokens[0].sha256='f'.repeat(64),x=>x.authenticationActions[0].completed=false,x=>x.authenticationActions[1].nativeIdentity.uid='2'.repeat(32),x=>x.requests.at(-1).status=401,x=>x.console.push({...x.console[0]})];
  for(const change of changes){const altered=structuredClone(raw);change(altered);assert.deepEqual(classify(altered,bootstrap,{output,summary}).logout,[],change.toString());}
  const more=[x=>x.requests[2].method='POST',x=>x.requests[2].body='payload',x=>x.requests[2].status=403,x=>x.authenticationRequests[2].queryParameters.push({name:'other'}),x=>x.authenticationRequests[2].tokens.push({header:'authorization',sha256:'f'.repeat(64)}),x=>delete x.nativeAuthTrace.requests[2].headerSha256,x=>x.nativeAuthTrace.requests[2].tokens[0].sha256='f'.repeat(64),x=>x.nativeAuthTrace.requests[2].frameId='other',x=>x.nativeAuthTrace.contexts[0].auxData.isDefault=false,x=>x.nativeAuthTrace.requests[2].wallTime=.021,x=>x.nativeAuthTrace.responses[1].status=500,x=>x.authenticationActions[0].revocationControl.status=200,x=>x.authenticationActions[0].preRevocationControl.status=401,x=>x.authenticationActions[1].tokenSha256=x.authenticationActions[0].tokenSha256,x=>x.authenticationActions[1].completed=false,x=>x.authenticationRequests.at(-1).tokens[0].sha256='f'.repeat(64),x=>x.requests.at(-2).status=401,x=>x.badResponses.push({...x.badResponses[0]}),x=>x.console[0].at=1000,x=>x.nativeAuthTrace.scripts[2].sha256='f'.repeat(64)];
  for(const change of more){const altered=structuredClone(raw);change(altered);assert.deepEqual(classify(altered,bootstrap,{output,summary}).logout,[],change.toString());}
  {const altered=structuredClone(raw);altered.authenticationRequests[2].headerSha256.authorization='f'.repeat(64);assert.deepEqual(classify(altered,bootstrap,{output,summary}).logout,[]);}
  for(const [index,key,value] of [[3,'wallTime',.010],[3,'responseTimestamp',.011],[4,'wallTime',.021],[4,'wallTime',.031],[4,'responseTimestamp',.031]]){const altered=structuredClone(raw),request=altered.nativeAuthTrace.requests[index];if(key==='responseTimestamp')altered.nativeAuthTrace.responses.find(x=>x.requestId===request.requestId).timestamp=value;else request[key]=value;assert.deepEqual(classify(altered,bootstrap,{output,summary}).logout,[],`${request.requestId} ${key} ${value}`);}
  {const altered=structuredClone(raw),trace=altered.nativeAuthTrace;trace.scripts.find(x=>x.kind==='native:node_modules.@mui.material.bundle.js').executionContextId=8;trace.contexts.push({id:8,at:4,auxData:{frameId:'frame',isDefault:true}});trace.contextEvents.push({kind:'destroyed',executionContextId:8,at:15});assert.deepEqual(classify(altered,bootstrap,{output,summary}).logout,[]);}
  for(const change of [s=>s.callFrames.splice(1,1),s=>s.callFrames[1].columnNumber=1,s=>s.callFrames[3].columnNumber=1,s=>s.callFrames.reverse()]){const altered=structuredClone(raw);change(altered.nativeAuthTrace.requests[2].initiator.stack);assert.deepEqual(classify(altered,bootstrap,{output,summary}).logout,[]);}
  for(const [index,destroyed] of [[3,8],[4,27]]){const altered=structuredClone(raw),trace=altered.nativeAuthTrace,original=trace.scripts.find(s=>s.kind==='native:node_modules.@mui.material.bundle.js'),script={...original,scriptId:'control-ancestor',executionContextId:8},command=structuredClone(trace.commands.find(c=>c.method==='Debugger.getScriptSource'&&c.params.scriptId===original.scriptId));command.params.scriptId=script.scriptId;trace.scripts.push(script);trace.commands.push(command);trace.contexts.push({id:8,at:4,auxData:{frameId:'frame',isDefault:true}});trace.contextEvents.push({kind:'destroyed',executionContextId:8,at:destroyed});const control=trace.requests[index];control.initiator=structuredClone(control.initiator);control.initiator.stack.parent.parent.callFrames[0].scriptId=script.scriptId;assert.deepEqual(classify(altered,bootstrap,{output,summary}).logout,[],control.requestId);}
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('Native resize refresh requires both source-bound async anchors and all joins',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'native-resize-integration-'));
 try{
  const built=spawnSync('python',[path.join(repo,'tools/test_native_auth_refresh_integration.py'),dir],{cwd:repo,encoding:'utf8',maxBuffer:32*1024*1024});assert.equal(built.status,0,built.stderr);
  const {raw,bootstrap,run,summary,ids}=JSON.parse(built.stdout), output=path.join(run,'journeys');
  const [scriptId,url]=ids['native:78701.10911a248782664da343.chunk.js'];
  const frame=columnNumber=>({scriptId,url,functionName:'',lineNumber:0,columnNumber});
  const failed=raw.nativeAuthTrace.requests[2];failed.initiator.stack.parent.parent={description:'postMessage',callFrames:[frame(71595)],parent:{description:'requestAnimationFrame',callFrames:[frame(71193)]}};
  const classifyRows=x=>classify(x,bootstrap,{output,summary}).logout;
  assert.deepEqual(classifyRows(raw),[{httpIndex:0,consoleIndex:0,requestId:'failed',kind:'native-async-system-info-refresh'}]);
  const mutations=[
   x=>x.nativeAuthTrace.requests[2].initiator.stack.parent.parent.callFrames[0].columnNumber++,
   x=>x.nativeAuthTrace.requests[2].initiator.stack.parent.parent.parent.callFrames[0].columnNumber++,
   x=>x.nativeAuthTrace.requests[2].initiator.stack.parent.parent.parent.description='timeout',
   x=>x.nativeAuthTrace.requests[2].initiator.stack.parent.parent.callFrames.push({scriptId:'unknown',url:'http://example/velvetfin.js',functionName:'',lineNumber:0,columnNumber:0}),
   x=>x.nativeAuthTrace.requests[2].deviceIdSha256='f'.repeat(64),
   x=>x.authenticationRequests[2].tokens[0].sha256='f'.repeat(64),
   x=>x.nativeAuthTrace.responses.find(r=>r.requestId==='failed').requestId='broken',
   x=>x.requests.at(-2).status=401,
   x=>x.requests.at(-1).status=401,
   x=>x.nativeAuthTrace.contextEvents.push({kind:'destroyed',executionContextId:7,at:15})
  ];
  for(const mutate of mutations){const changed=structuredClone(raw);mutate(changed);assert.deepEqual(classifyRows(changed),[],mutate.toString());}
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('only the installed logout delegation and its native SDK companion complete a wrapped revocation',()=>{
 const dir=fs.mkdtempSync(path.join(repo,'.test-results','native-logout-integration-'));
 try{
  const built=spawnSync('python',[path.join(repo,'tools/test_native_auth_refresh_integration.py'),dir],{cwd:repo,encoding:'utf8',maxBuffer:32*1024*1024});
  assert.equal(built.status,0,built.stderr);
  const {raw,bootstrap,run,summary,ids}=JSON.parse(built.stdout),trace=raw.nativeAuthTrace,output=path.join(run,'journeys');
  const base=`http://127.0.0.1:${summary.port}${summary.baseUrl}/`,web=summary.nativeWebProfile.sourceWebroot;
  const artifact=bytes=>{const sha256=sha(bytes),name='native-auth-bytes-'+sha256+'.bin';fs.writeFileSync(path.join(output,name),bytes);return{path:name,sha256,byteLength:bytes.length};};
  const addScript=(kind,sid,url,bytes)=>{
   const bodyArtifact=artifact(bytes),responseArtifact=artifact(Buffer.from(JSON.stringify({scriptSource:bytes.toString('utf8')})));
   trace.scripts.push({kind,scriptId:sid,url,sessionId:trace.sessionId,executionContextId:7,at:6,sha256:bodyArtifact.sha256});
   trace.commands.push({method:'Debugger.getScriptSource',sessionId:trace.sessionId,params:{scriptId:sid},startedAt:6,completedAt:7,responseArtifact});
   trace.sources.push({kind,url,status:200,nativeRequestId:'source-'+sid,bodyArtifact,sha256:bodyArtifact.sha256,bytes:bytes.length});
   trace.sourceResponses.push({requestId:'source-'+sid,url,status:200,frameId:'frame',loaderId:'loader',at:5});
   ids[kind]=[sid,url];
  };
  const installedWeb=path.join(repo,'.test-results','rig-runtime-12.2','jellyfin-web'),api='node_modules.jellyfin-apiclient.bundle.js';
  for(const [kind,name] of [['native:'+api,api],['main','main.jellyfin.bundle.js']]){
   const bytes=fs.readFileSync(path.join(installedWeb,name)),digest=sha(bytes);fs.writeFileSync(path.join(web,name),bytes);
   summary.nativeWebProfile.files.push({path:name,sourceSha256:digest,configuredSha256:digest,bytes:bytes.length});
   addScript(kind,kind,base+'web/'+name,bytes);
  }
  const owned='velvetfin-logout',ownedSource=Buffer.from('  function wrapLogout(client, original, owns, reconcile) {\n    return function (...args) {\n      try {\n        return original.apply(this, args);\n      } finally {}\n    };\n  }\n');
  addScript(owned,owned,base+'web/velvetfin/velvetfin.js?v=123456789abc',ownedSource);
  const length=Buffer.alloc(4);length.writeUInt32LE(ownedSource.length);
  trace.installedPlugin=artifact(Buffer.concat([Buffer.from('MZ\x00Velvetfin.velvetfin.js\x00'),length,ownedSource]));
  summary.pluginDllSha256=trace.installedPlugin.sha256;
  const frame=(kind,functionName,lineNumber,columnNumber)=>({scriptId:ids[kind][0],url:ids[kind][1],functionName,lineNumber,columnNumber});
  const delegation=frame(owned,'',3,24),apiKind='native:'+api;
  const wrapped={type:'script',stack:{callFrames:[
   frame('instrumentation','window.fetch',11,241),frame(apiKind,'k',1,11095),frame(apiKind,'value',1,14706),
   frame(apiKind,'value',1,15701),frame(apiKind,'value',1,16587),delegation,
   frame('main','P',1,224952),frame('main','s.logout',1,230393),
  ]}};
  const revoke=trace.requests.find(row=>row.requestId==='revoke'),sdk=revoke.initiator,action=raw.authenticationActions[0];
  const auth={headerSha256:action.preRevocationControl.headerSha256,deviceIdSha256:action.preRevocationControl.deviceIdSha256,
   tokens:[{header:'authorization',sha256:action.tokenSha256}],queryParameters:[]};
  Object.assign(revoke,auth,{initiator:wrapped});
  trace.requests.push({...revoke,requestId:'sdk-revoke',initiator:sdk});
  const response=trace.responses.find(row=>row.requestId==='revoke');
  Object.assign(response,{url:revoke.url,frameId:revoke.frameId,loaderId:revoke.loaderId});
  trace.responses.push({...response,requestId:'sdk-revoke'});
  Object.assign(raw.requests.find(row=>row.nativeRequestId==='revoke'),{at:13,body:null});
  raw.requests.push({requestGuid:'sdk-revoke',nativeRequestId:'sdk-revoke',method:'POST',url:revoke.url,status:204,at:13,body:null});
  for(const requestGuid of ['revoke','sdk-revoke']){
   const fields={requestGuid,method:'POST',url:revoke.url,at:13,...auth};
   const header=raw.authenticationRequests.find(row=>row.requestGuid===requestGuid);
   if(header)Object.assign(header,fields);else raw.authenticationRequests.push(fields);
  }
  const qualifies=x=>classify(x,bootstrap,{output,summary}).logout;
  assert.deepEqual(qualifies(raw),[{httpIndex:0,consoleIndex:0,requestId:'failed',kind:'native-async-system-info-refresh'}]);
  const request=(copy,id)=>copy.nativeAuthTrace.requests.find(row=>row.requestId===id);
  function scaleTimestamps(value){
   const times=['at','start','startedAt','completedAt','createdAt','closedAt','wallTime','timestamp'];
   for(const [key,item] of Object.entries(value)){
    if(typeof item==='number'&&times.includes(key))value[key]=item*100;
    if(item&&typeof item==='object')scaleTimestamps(item);
   }
  }
  const delayed=structuredClone(raw);
  scaleTimestamps(delayed);
  const delayedPost=request(delayed,'revoke');
  const delayedBrowser=delayed.requests.find(row=>row.nativeRequestId==='revoke');
  const delayedHeader=delayed.authenticationRequests.find(row=>row.requestGuid===delayedBrowser.requestGuid);
  delayedPost.at=delayedPost.wallTime*1000+130;
  delayedBrowser.at=delayedPost.at+3;
  delayedHeader.at=delayedBrowser.at+1;
  assert.deepEqual(qualifies(delayed),qualifies(raw),'corresponding host deliveries should join even when Chromium reported the network start over 100 ms earlier');
  for(const change of [
   copy=>delete request(copy,'revoke').at,
   copy=>request(copy,'revoke').at=Infinity,
   copy=>request(copy,'revoke').at=delayedBrowser.at+100,
   copy=>copy.requests.find(row=>row.nativeRequestId==='revoke').nativeRequestId='different-post',
   copy=>copy.authenticationRequests.find(row=>row.requestGuid===delayedHeader.requestGuid).requestGuid='different-request',
   copy=>copy.nativeAuthTrace.responses.find(row=>row.requestId==='revoke').timestamp=3,
  ]){const copy=structuredClone(delayed);change(copy);assert.deepEqual(qualifies(copy),[],change.toString());}
  const changes=[
   copy=>request(copy,'revoke').initiator.stack.callFrames[5].lineNumber++,
   copy=>request(copy,'revoke').initiator.stack.callFrames[4].columnNumber++,
   copy=>copy.nativeAuthTrace.scripts.find(row=>row.kind===owned).sha256='b'.repeat(64),
   copy=>copy.nativeAuthTrace.installedPlugin=artifact(Buffer.concat([Buffer.from('MZ\x00Velvetfin.velvetfin.js\x00'),length,ownedSource,ownedSource])),
   copy=>copy.nativeAuthTrace.requests.pop(),
   copy=>request(copy,'sdk-revoke').headerSha256.authorization='f'.repeat(64),
   copy=>copy.nativeAuthTrace.responses.find(row=>row.requestId==='sdk-revoke').loaderId='foreign',
   copy=>request(copy,'failed').initiator.stack.callFrames.push(delegation),
  ];
  for(const change of changes){const copy=structuredClone(raw);change(copy);assert.deepEqual(qualifies(copy),[],change.toString());}
  {
   const copy=structuredClone(raw),dll=artifact(Buffer.concat([
    Buffer.from('MZ\x00Velvetfin.velvetfin.js\x00'),length,ownedSource,length,ownedSource
   ]));
   copy.nativeAuthTrace.installedPlugin=dll;
   assert.deepEqual(classify(copy,bootstrap,{output,summary:{...summary,pluginDllSha256:dll.sha256}}).logout,[],
    'a matching assembly hash does not identify a unique resource if the length-prefixed bytes occur twice');
  }
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

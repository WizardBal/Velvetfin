'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const {PINS,FINAL_EXPRESSION,qualifyStartupReplacements}=require('./native-startup-replacement');
const ROOT=process.env.VELVETFIN_WORKSPACE_ROOT||path.resolve(__dirname,'../../../..'),sha=value=>crypto.createHash('sha256').update(value).digest('hex'),clone=value=>structuredClone(value),tests=[];
const nativeSource={sdk:fs.readFileSync(path.join(ROOT,'.test-results/rig-runtime-12.2/jellyfin-web/node_modules.@jellyfin.sdk.bundle.js'),'utf8'),main:fs.readFileSync(path.join(ROOT,'.test-results/rig-runtime-12.2/jellyfin-web/main.jellyfin.bundle.js'),'utf8')};
// Explicitly synthetic unit contract. Only an actual native matrix can establish
// a native qualifying positive; the older raw runs lack updateUrl probes.
function fixture(){
 const base='http://127.0.0.1:8197/',token='synthetic-native-token',url=base.replace('http:','ws:')+'socket?ApiKey='+token,address={url:url.replace(token,'REDACTED'),urlSha256:sha(url),tokenSha256:sha(token)},user='a'.repeat(32),server='b'.repeat(32),sdk=base+'web/node_modules.%40jellyfin.sdk.bundle.js?native-build',main=base+'web/main.jellyfin.bundle.js?native-build';
 const actor={uid:user,serverId:server},identity={clientId:1,sdkId:2,wrapperId:3,socketId:4,sameCurrentWrapper:true,...actor,timeOrigin:9000};
 const evidence={schema:'native-startup-replacement-evidence/v4',context:{base,engine:PINS.engine,browserVersion:PINS.browserVersion,browserRevision:PINS.browserRevision,serverVersion:PINS.serverVersion,nativeWebVerified:true,expectedUserId:user,expectedServerId:server,tokenSha256:sha(token),startedAt:10000,timeOrigin:9000},pauseCount:0,captureErrors:[],probeLocation:{lineNumber:PINS.probeLine,columnNumber:PINS.probeColumn,endColumnNumber:PINS.probeEndColumn},
  sources:[{kind:'sdk',url:sdk,status:200,sha256:PINS.sdk},{kind:'main',url:main,status:200,sha256:PINS.main}],scripts:[{sessionId:'native-session',scriptId:'sdk-script',url:sdk,sha256:PINS.sdk},{sessionId:'native-session',scriptId:'main-script',url:main,sha256:PINS.main}],authentication:{endpoint:'Users/AuthenticateByName',status:200},nativeIdentity:{uid:user,userId:user,serverId:server},
  currentUsers:[{url:base+'Users/'+user,method:'GET',status:200,userId:user,at:10350,response:{bodyText:JSON.stringify({Id:user})},bodySha256:sha(JSON.stringify({Id:user}))}],
  probes:[{...identity,at:10290,probeId:PINS.probeId,sessionId:'native-session',readyState:0,address:clone(address),nextAddress:clone(address),location:{scriptId:'sdk-script',url:sdk,sourceSha256:PINS.sdk,lineNumber:PINS.probeLine,columnNumber:PINS.probeColumn+6},stack:'value@'+decodeURIComponent(sdk)+':2:674646\nvalue@'+main+':2:227628'}],
  snapshots:[{...identity,socketId:5,readyState:1,address:clone(address),at:10400}],socketEvents:[
   {kind:'created',sessionId:'native-session',requestId:'old-socket',at:10250,address:clone(address)},
   {kind:'error',sessionId:'native-session',requestId:'old-socket',at:10300,errorText:'WebSocket is closed before the connection is established.'},
   {kind:'closed',sessionId:'native-session',requestId:'old-socket',at:10320},
   {kind:'created',sessionId:'native-session',requestId:'replacement',at:10300,address:clone(address)},
   {kind:'handshake',sessionId:'native-session',requestId:'replacement',at:10380,status:101},
   {kind:'frame',sessionId:'native-session',requestId:'replacement',at:10400,messageType:'ForceKeepAlive'}]};
 for(const event of evidence.socketEvents)if(event.kind!=='created')event.nativeTimestamp=(event.at-9000)/1000;
 evidence.socketEvents.find(event=>event.kind==='frame').opcode=1;
 evidence.scriptCommands=evidence.scripts.map((row,index)=>{row.kind=index?'main':'sdk';row.commandIndex=index;row.bytes=Buffer.byteLength(nativeSource[row.kind]);return{sessionId:row.sessionId,method:'Debugger.getScriptSource',params:{scriptId:row.scriptId},url:row.url,startedAt:10020,completedAt:10021,response:{scriptSource:nativeSource[row.kind]}};});
 evidence.socketEvents.push({kind:'willSend',sessionId:'native-session',requestId:'old-socket',at:10250,nativeTimestamp:1.25,wallTime:10.25},{kind:'willSend',sessionId:'native-session',requestId:'replacement',at:10300,nativeTimestamp:1.3,wallTime:10.3});
 evidence.coverage={startedAt:10000,completedAt:15002,commands:[{sessionId:'native-session',method:'Runtime.evaluate',params:{expression:FINAL_EXPRESSION,returnByValue:true},startedAt:15000,completedAt:15001,response:{result:{type:'string',value:JSON.stringify({timeOrigin:9000,rows:[],snapshot:{...identity,socketId:5,readyState:1,url,at:15000}})}}}]};
 return{evidence,console:[{type:'error',text:`WebSocket connection to '${url}' failed: WebSocket is closed before the connection is established.`,url:sdk,at:10300}],sockets:[{url:address.url,createdAt:10250,closedAt:10320,receivedFrames:0,errors:['WebSocket is closed before the connection is established.']}]};
}
const qualify=value=>qualifyStartupReplacements(value.evidence,value.console,value.sockets);
function test(name,action){try{action();tests.push({name,passed:true});}catch(error){tests.push({name,passed:false,error:String(error.stack||error)});}}
function reject(name,mutate){test('reject '+name,()=>{const value=fixture();mutate(value);const result=qualify(value);assert.equal(result.joined.length,0);assert.equal(result.unclassifiedConsole.length,value.console.length);});}
test('synthetic exact causal contract qualifies one unchanged raw error',()=>{const value=fixture(),before=JSON.stringify(value),result=qualify(value);assert.equal(result.joined.length,1);assert.equal(result.unclassifiedConsole.length,0);assert.equal(result.unclassifiedSocketErrors.length,0);assert.equal(JSON.stringify(value),before);assert.equal(result.passed,undefined);});
reject('missing complete startup observation coverage',value=>delete value.evidence.coverage);
reject('v3 cause-only evidence without full observation contract',value=>value.evidence.schema='native-startup-replacement-evidence/v3');
reject('short startup coverage',value=>value.evidence.coverage.completedAt=14999);
reject('coverage renewed after original document',value=>value.evidence.coverage.startedAt=10001);
reject('late final command barrier',value=>value.evidence.coverage.completedAt=16001);
reject('missing final Runtime reply',value=>delete value.evidence.coverage.commands[0].response);
reject('unrelated final protocol session',value=>value.evidence.coverage.commands[0].sessionId='unrelated');
reject('duplicate final command',value=>value.evidence.coverage.commands.push(clone(value.evidence.coverage.commands[0])));
reject('final command was sent before deadline',value=>value.evidence.coverage.commands[0].startedAt=14999);
reject('different final Runtime expression',value=>value.evidence.coverage.commands[0].params.expression+=' ');
reject('final Runtime exception',value=>value.evidence.coverage.commands[0].response.wasThrown=true);
for(const [name,bad]of Object.entries({at:14999,uid:'c'.repeat(32),serverId:'c'.repeat(32),clientId:7,sdkId:7,wrapperId:7,socketId:4,readyState:3,sameCurrentWrapper:false,timeOrigin:9001,url:'ws://127.0.0.1:8198/socket?ApiKey=other'}))reject('final snapshot changed '+name,value=>{const command=value.evidence.coverage.commands[0],state=JSON.parse(command.response.result.value);state.snapshot[name]=bad;command.response.result.value=JSON.stringify(state);});
reject('actor switched within observation despite final restoration',value=>value.evidence.snapshots.push({...clone(value.evidence.snapshots[0]),at:12000,uid:'c'.repeat(32)}));
reject('final raw observation rows reveal a restored actor switch',value=>{const command=value.evidence.coverage.commands[0],state=JSON.parse(command.response.result.value);state.rows=[{...clone(value.evidence.snapshots[0]),at:12000,uid:'c'.repeat(32)}];command.response.result.value=JSON.stringify(state);});
reject('final raw observation rows missing',value=>{const command=value.evidence.coverage.commands[0],state=JSON.parse(command.response.result.value);delete state.rows;command.response.result.value=JSON.stringify(state);});
reject('replacement normally closed before five seconds',value=>value.evidence.socketEvents.push({kind:'closed',sessionId:'native-session',requestId:'replacement',at:14000,nativeTimestamp:5}));
test('teardown after completed startup coverage does not invalidate its initial proof',()=>{const value=fixture();value.evidence.socketEvents.push({kind:'closed',sessionId:'native-session',requestId:'replacement',at:16000,nativeTimestamp:7});assert.equal(qualify(value).joined.length,1);});
test('protocol receipt lag does not replace authoritative native clock order',()=>{const value=fixture();value.evidence.socketEvents.find(row=>row.kind==='error').at+=150;assert.equal(qualify(value).joined.length,1);});
test('synthetic legacy computed-hash evidence cannot replace raw protocol replies',()=>{const value=fixture();value.evidence.schema='native-startup-replacement-evidence/v2';delete value.evidence.scriptCommands;value.evidence.scripts=value.evidence.scripts.map(({sessionId,scriptId,url,sha256})=>({sessionId,scriptId,url,sha256}));value.evidence.joined=[{consoleIndex:0}];value.evidence.passed=true;const result=qualify(value);assert.equal(result.joined.length,0);assert.equal(result.unclassifiedConsole.length,1);assert.equal(result.unclassifiedSocketErrors.length,1);});
test('query-stripped native stack remains bound to exact captured script ID and bytes',()=>{const value=fixture();value.evidence.probes[0].stack=value.evidence.probes[0].stack.replaceAll('?native-build','');assert.equal(qualify(value).joined.length,1);});
test('one exact top Inspector eval frame permits only verified native caller frames',()=>{const value=fixture();value.evidence.probes[0].stack='eval code@\n'+value.evidence.probes[0].stack;assert.equal(qualify(value).joined.length,1);});
test('anonymous native Main caller is still a fully parsed pinned frame',()=>{const value=fixture();value.evidence.probes[0].stack+='\n@'+value.evidence.sources[1].url+':2:227044';assert.equal(qualify(value).joined.length,1);});
test('reconstructed observed stack format uses only synthetic identity and fixture URLs',()=>{const value=fixture(),sdk=value.evidence.sources[0].url.split('?')[0],main=value.evidence.sources[1].url.split('?')[0];value.evidence.probes[0].stack=['eval code@','value@'+sdk+':2:674640','value@'+sdk+':2:56971','l@'+main+':2:470264'].join('\n');assert.equal(qualify(value).joined.length,1);});
test('native post-probe101 and normal closeframe retain CONNECTING causal proof',()=>{const value=fixture();value.evidence.socketEvents.push({kind:'handshake',sessionId:'native-session',requestId:'old-socket',at:10305,nativeTimestamp:1.305,status:101},{kind:'frame',sessionId:'native-session',requestId:'old-socket',at:10310,nativeTimestamp:1.31,opcode:8,payloadData:''});assert.equal(qualify(value).joined.length,1);});
test('normal1000 close payload is accepted after native close probe',()=>{const value=fixture();value.evidence.socketEvents.push({kind:'frame',sessionId:'native-session',requestId:'old-socket',at:10310,nativeTimestamp:1.31,opcode:8,payloadData:Buffer.from([3,232]).toString('base64')});assert.equal(qualify(value).joined.length,1);});
reject('legacy schema without native clock/opcode contract',value=>value.evidence.schema='native-startup-replacement-evidence/v1');
reject('missing native clock anchors',value=>value.evidence.socketEvents=value.evidence.socketEvents.filter(row=>row.kind!=='willSend'));
reject('missing native wall clock',value=>value.evidence.socketEvents.find(row=>row.kind==='willSend').wallTime=undefined);
reject('inconsistent native clock origins',value=>value.evidence.socketEvents.find(row=>row.kind==='willSend'&&row.requestId==='replacement').wallTime++);
reject('missing native event timestamp',value=>delete value.evidence.socketEvents.find(row=>row.kind==='error').nativeTimestamp);
reject('duplicate native clock anchor',value=>value.evidence.socketEvents.push(clone(value.evidence.socketEvents.find(row=>row.kind==='willSend'))));
reject('native error actually precedes close probe',value=>value.evidence.socketEvents.find(row=>row.kind==='error').nativeTimestamp=1.28);
reject('native error later than causal window',value=>value.evidence.socketEvents.find(row=>row.kind==='error').nativeTimestamp=1.9);
reject('competing request error in causal window',value=>{for(const row of value.evidence.socketEvents.filter(row=>row.requestId==='old-socket'))value.evidence.socketEvents.push({...clone(row),requestId:'competing'});});
reject('competing protocol session error in causal window',value=>{for(const row of value.evidence.socketEvents.filter(row=>row.requestId==='old-socket'))value.evidence.socketEvents.push({...clone(row),sessionId:'competing-session'});});
reject('unresolved competing exact native error',value=>value.evidence.socketEvents.push({kind:'error',sessionId:'unresolved-session',requestId:'unresolved',at:10300,nativeTimestamp:1.3,errorText:'WebSocket is closed before the connection is established.'}));
reject('old handshake actually precedes close probe',value=>value.evidence.socketEvents.push({kind:'handshake',sessionId:'native-session',requestId:'old-socket',at:10305,nativeTimestamp:1.28,status:101}));
reject('old handshake actually follows native closed',value=>value.evidence.socketEvents.push({kind:'handshake',sessionId:'native-session',requestId:'old-socket',at:10350,nativeTimestamp:1.35,status:101}));
reject('old closeframe actually follows native closed',value=>value.evidence.socketEvents.push({kind:'frame',sessionId:'native-session',requestId:'old-socket',at:10350,nativeTimestamp:1.35,opcode:8,payloadData:''}));
reject('unknown old frame opcode',value=>value.evidence.socketEvents.push({kind:'frame',sessionId:'native-session',requestId:'old-socket',at:10310,nativeTimestamp:1.31,payloadData:''}));
reject('unknown old close payload',value=>value.evidence.socketEvents.push({kind:'frame',sessionId:'native-session',requestId:'old-socket',at:10310,nativeTimestamp:1.31,opcode:8}));
reject('protocol1002 old close code',value=>value.evidence.socketEvents.push({kind:'frame',sessionId:'native-session',requestId:'old-socket',at:10310,nativeTimestamp:1.31,opcode:8,payloadData:Buffer.from([3,234]).toString('base64')}));
reject('old application frame after close probe',value=>value.evidence.socketEvents.push({kind:'frame',sessionId:'native-session',requestId:'old-socket',at:10310,nativeTimestamp:1.31,opcode:1,messageType:'ForceKeepAlive'}));
reject('unknown replacement frame opcode',value=>delete value.evidence.socketEvents.find(row=>row.kind==='frame').opcode);
reject('replacement frame precedes native handshake',value=>value.evidence.socketEvents.find(row=>row.kind==='frame').nativeTimestamp=1.36);
reject('unknown native socket event kind',value=>value.evidence.socketEvents.push({kind:'unknown',sessionId:'native-session',requestId:'old-socket',at:10310,nativeTimestamp:1.31}));
reject('conflicting SDK source bytes',value=>value.evidence.sources.push({...clone(value.evidence.sources[0]),sha256:'0'.repeat(64)}));
reject('missing exact native script source bytes',value=>value.evidence.scripts=[]);
reject('different exact script ID bytes',value=>value.evidence.scripts[0].sha256='0'.repeat(64));
reject('script source from different debugger lifetime',value=>value.evidence.scripts[0].sessionId='other-session');
reject('script source URL differs from actual probe',value=>value.evidence.scripts[0].url+='-other');
reject('duplicate actual script evidence',value=>value.evidence.scripts.push(clone(value.evidence.scripts[0])));
reject('missing raw script replies',value=>delete value.evidence.scriptCommands);
reject('tampered raw SDK source with positive aliases',value=>value.evidence.scriptCommands[0].response.scriptSource+=' ');
reject('tampered raw Main source with positive aliases',value=>value.evidence.scriptCommands[1].response.scriptSource+=' ');
reject('same-length SDK source tamper with pinned aliases',value=>value.evidence.scriptCommands[0].response.scriptSource='X'+value.evidence.scriptCommands[0].response.scriptSource.slice(1));
reject('same-length Main source tamper with pinned aliases',value=>value.evidence.scriptCommands[1].response.scriptSource='X'+value.evidence.scriptCommands[1].response.scriptSource.slice(1));
reject('wrong raw script method',value=>value.evidence.scriptCommands[0].method='Runtime.evaluate');
reject('wrong raw script parameter ID',value=>value.evidence.scriptCommands[0].params.scriptId='other-script');
reject('wrong raw script command lifetime',value=>value.evidence.scriptCommands[0].sessionId='other-session');
reject('duplicate raw script reply',value=>value.evidence.scriptCommands.push(clone(value.evidence.scriptCommands[0])));
reject('forged script command alias index',value=>value.evidence.scripts[0].commandIndex=1);
reject('forged script byte count alias',value=>value.evidence.scripts[0].bytes++);
reject('missing raw current-user response',value=>delete value.evidence.currentUsers[0].response);
reject('current-user raw DTO differs from positive alias',value=>value.evidence.currentUsers[0].response.bodyText=JSON.stringify({Id:'c'.repeat(32)}));
reject('extra unknown replacement frame',value=>value.evidence.socketEvents.push({kind:'frame',sessionId:'native-session',requestId:'replacement',at:10410,nativeTimestamp:1.41,opcode:2}));
reject('extra untyped replacement frame',value=>value.evidence.socketEvents.push({kind:'frame',sessionId:'native-session',requestId:'replacement',at:10410,nativeTimestamp:1.41,opcode:1}));
reject('duplicate old handshake after close probe',value=>value.evidence.socketEvents.push(...[1,2].map(index=>({kind:'handshake',sessionId:'native-session',requestId:'old-socket',at:10305+index,nativeTimestamp:1.305+index/1000,status:101}))));
for(const [name,payload]of [['noncanonical base64','A+g'],['invalid UTF8 close reason',Buffer.from([3,232,255]).toString('base64')],['overlong close frame',Buffer.alloc(126,0).fill(Buffer.from([3,232]),0,2).toString('base64')]])reject(name,value=>value.evidence.socketEvents.push({kind:'frame',sessionId:'native-session',requestId:'old-socket',at:10310,nativeTimestamp:1.31,opcode:8,payloadData:payload}));
const contextControls={engine:'chromium',browserVersion:'changed',browserRevision:'changed',serverVersion:'12.3',nativeWebVerified:false,expectedUserId:'c'.repeat(32),expectedServerId:'c'.repeat(32),tokenSha256:'c'.repeat(64),timeOrigin:9001,base:'http://127.0.0.1:8198/'};
for(const [key,bad]of Object.entries(contextControls))reject('changed context '+key,value=>value.evidence.context[key]=bad);
reject('userinfo base',value=>value.evidence.context.base='http://user:password@127.0.0.1:8197/');
reject('late error',value=>value.console[0].at=16000);
reject('generic error wording',value=>value.console[0].text=value.console[0].text.replace('closed before the connection is established','network failed'));
reject('wrong console source',value=>value.console[0].url='http://127.0.0.1:8197/web/velvetfin/velvetfin.js');
reject('authentication failure',value=>value.evidence.authentication.status=403);
reject('missing successful auth',value=>delete value.evidence.authentication);
reject('native identity from another user',value=>value.evidence.nativeIdentity.uid='c'.repeat(32));
reject('native identity from another server',value=>value.evidence.nativeIdentity.serverId='c'.repeat(32));
reject('current-user GET fails',value=>value.evidence.currentUsers[0].status=401);
reject('current-user DTO belongs to another user',value=>value.evidence.currentUsers[0].userId='c'.repeat(32));
reject('current-user GET wrong method',value=>value.evidence.currentUsers[0].method='POST');
reject('current-user GET wrong origin',value=>value.evidence.currentUsers[0].url=value.evidence.currentUsers[0].url.replace(':8197',':8198'));
reject('changed SDK bytes',value=>value.evidence.sources[0].sha256='0'.repeat(64));
reject('changed main bytes',value=>value.evidence.sources[1].sha256='0'.repeat(64));
reject('native source from sibling origin',value=>value.evidence.sources.forEach(source=>source.url=source.url.replace(':8197',':8198')));
reject('missing updateUrl probe',value=>value.evidence.probes=[]);
reject('duplicate updateUrl probes',value=>value.evidence.probes.push(clone(value.evidence.probes[0])));
reject('wrong probe action ID',value=>value.evidence.probes[0].probeId++);
reject('probe outside pinned function',value=>value.evidence.probes[0].location.columnNumber=PINS.probeEndColumn);
reject('changed pinned function extent',value=>value.evidence.probeLocation.endColumnNumber++);
reject('probe wrong SDK source',value=>value.evidence.probes[0].location.sourceSha256='0'.repeat(64));
reject('probe script ID absent',value=>delete value.evidence.probes[0].location.scriptId);
reject('probe old socket already OPEN',value=>value.evidence.probes[0].readyState=1);
reject('probe not current native wrapper',value=>value.evidence.probes[0].sameCurrentWrapper=false);
reject('probe actor changed',value=>value.evidence.probes[0].uid='c'.repeat(32));
reject('probe native lifetime changed',value=>value.evidence.probes[0].timeOrigin++);
reject('probe missing socket object identity',value=>value.evidence.probes[0].socketId=null);
reject('next URL differs',value=>value.evidence.probes[0].nextAddress.urlSha256='0'.repeat(64));
reject('next token differs',value=>value.evidence.probes[0].nextAddress.tokenSha256='0'.repeat(64));
reject('Velvetfin frame',value=>value.evidence.probes[0].stack+='\nvalue@http://127.0.0.1:8197/web/velvetfin/velvetfin.js:1');
reject('encoded Velvetfin frame',value=>value.evidence.probes[0].stack+='\nvalue@http://127.0.0.1:8197/web/%76elvetfin/velvetfin.js:1');
reject('missing native caller stack',value=>value.evidence.probes[0].stack='eval code@');
for(const [name,frame]of [
 ['unknown addon caller','unknownCaller@http://127.0.0.1:8197/web/third-party-addon.js:1:3'],
 ['unproven native library caller','value@http://127.0.0.1:8197/web/node_modules.axios.bundle.js:2:3'],
 ['extra eval caller','eval code@'],
 ['unparseable caller','... 8 more'],
 ['caller without URL','unknownCaller@'],
 ['truncated native frame','value@http://127.0.0.1:8197/web/main.jellyfin.bundle.js:2'],
 ['unexecuted native build query','value@http://127.0.0.1:8197/web/main.jellyfin.bundle.js?other-build:2:227628'],
 ['unparseable header','Error: unknown caller'],
 ['whitespace caller','  '],
 ])reject(name,value=>value.evidence.probes[0].stack+='\n'+frame);
reject('duplicate top eval frames',value=>value.evidence.probes[0].stack='eval code@\neval code@\n'+value.evidence.probes[0].stack);
reject('extra eval attributed to native URL',value=>value.evidence.probes[0].stack+='\neval@'+value.evidence.sources[1].url+':2:227044');
reject('malformed encoded stack',value=>value.evidence.probes[0].stack+='%');
reject('debugger paused',value=>value.evidence.pauseCount=1);
reject('capture failed',value=>value.evidence.captureErrors.push('Observer unavailable'));
reject('old socket had successful handshake',value=>value.evidence.socketEvents.push({kind:'handshake',sessionId:'native-session',requestId:'old-socket',at:10280,status:101}));
reject('old socket received a frame',value=>value.evidence.socketEvents.push({kind:'frame',sessionId:'native-session',requestId:'old-socket',at:10280,messageType:'ForceKeepAlive'}));
reject('old socket has another error',value=>value.evidence.socketEvents.push({...clone(value.evidence.socketEvents[1]),errorText:'Other error'}));
reject('duplicate old created event',value=>value.evidence.socketEvents.push(clone(value.evidence.socketEvents[0])));
reject('missing replacement',value=>value.evidence.socketEvents=value.evidence.socketEvents.filter(event=>event.requestId!=='replacement'));
reject('replacement auth failure',value=>value.evidence.socketEvents.find(event=>event.kind==='handshake').status=403);
reject('replacement no KeepAlive',value=>value.evidence.socketEvents=value.evidence.socketEvents.filter(event=>event.kind!=='frame'));
reject('replacement late',value=>value.evidence.socketEvents.find(event=>event.kind==='created'&&event.requestId==='replacement').at=12000);
reject('duplicate replacement handshake',value=>value.evidence.socketEvents.push(clone(value.evidence.socketEvents.find(event=>event.kind==='handshake'))));
reject('replacement error',value=>value.evidence.socketEvents.push({kind:'error',requestId:'replacement',sessionId:'native-session',at:10410,errorText:'Other error'}));
reject('replacement closes normally inside startup interval',value=>value.evidence.socketEvents.push({kind:'closed',requestId:'replacement',sessionId:'native-session',at:10450,nativeTimestamp:1.45}));
test('replacement teardown after startup interval does not alter old causal join',()=>{const value=fixture();value.evidence.socketEvents.push({kind:'closed',requestId:'replacement',sessionId:'native-session',at:16100,nativeTimestamp:7.1});assert.equal(qualify(value).joined.length,1);});
reject('replacement another session',value=>value.evidence.socketEvents.filter(event=>event.requestId==='replacement').forEach(event=>event.sessionId='other-session'));
reject('missing native continuity snapshot',value=>value.evidence.snapshots=[]);
for(const key of ['clientId','sdkId','wrapperId'])reject('changed lifetime '+key,value=>value.evidence.snapshots[0][key]++);
reject('replacement snapshot same old socket',value=>value.evidence.snapshots[0].socketId=4);
reject('replacement snapshot not OPEN',value=>value.evidence.snapshots[0].readyState=0);
reject('raw socket mismatch',value=>value.sockets[0].createdAt=9000);
reject('raw socket duplicate error',value=>value.sockets[0].errors.push(value.sockets[0].errors[0]));
reject('duplicate console errors cannot consume one replacement twice',value=>value.console.push(clone(value.console[0])));
test('additional unjoined error stays blocking',()=>{const value=fixture(),extra={type:'error',text:'Real unrelated failure',at:10420,url:value.console[0].url};value.console.push(extra);const result=qualify(value);assert.equal(result.joined.length,1);assert.deepEqual(result.unclassifiedConsole,[extra]);});
test('later socket error stays blocking',()=>{const value=fixture();value.sockets.push({url:value.sockets[0].url,createdAt:20000,errors:['Later failure']});const result=qualify(value);assert.equal(result.joined.length,1);assert.equal(result.unclassifiedSocketErrors.length,1);assert.equal(result.unclassifiedSocketErrors[0].error,'Later failure');});
test('synthetic legacy records without native probes preserve every raw error',()=>{for(const schema of [undefined,'native-startup-replacement-evidence/v1']){const value=fixture(),evidence={schema,context:value.evidence.context,sources:value.evidence.sources};const result=qualifyStartupReplacements(evidence,value.console,value.sockets);assert.equal(result.joined.length,0);assert.equal(result.unclassifiedConsole.length,value.console.length);assert.equal(result.unclassifiedSocketErrors.length,1);}});
const report={scope:'Self-contained synthetic contracts and reconstructed observed stack format; no native positive or execution claim',helper:{path:require.resolve('./native-startup-replacement'),sha256:sha(fs.readFileSync(require.resolve('./native-startup-replacement')))},entry:{path:__filename,sha256:sha(fs.readFileSync(__filename))},tests},reportDirectory=path.join(ROOT,'.test-results/native-startup-replacement');fs.mkdirSync(reportDirectory,{recursive:true});fs.writeFileSync(path.join(reportDirectory,'unit-tests.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify({passed:tests.filter(row=>row.passed).length,failed:tests.filter(row=>!row.passed)}));process.exitCode=tests.every(row=>row.passed)?0:1;

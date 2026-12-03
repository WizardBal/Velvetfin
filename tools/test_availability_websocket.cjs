'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const h=require('../plugin/tools/rig/e2e/availability-websocket'),{fixture}=require('./test_availability_faults.cjs');
function make(){const p=fixture(),address='ws://127.0.0.1:8197/socket?ApiKey=fixture-token',identity=h.identity(address),failed={...identity,requestId:'native-failed',request:{wallTime:1.3,timestamp:10},response:{timestamp:10.1,status:503},closed:{timestamp:10.101},frames:[],errors:[]},live={...identity,requestId:'native-recovered',request:{wallTime:1.6,timestamp:20},response:{timestamp:20.1,status:101},frames:[{timestamp:20.2,bytes:10,payloadSha256:'b'.repeat(64)}],errors:[]},authority={userId:'real-fixture-user',serverId:'real-fixture-server',tokenSha256:identity.tokenSha256};return{schema:'availability-websocket/v1',base:p.base,expectedDllSha256:p.expectedDllSha256,controlRequest:p.controlRequest,controlResponse:p.controlResponse,controlArtifacts:p.controlArtifacts,handshakes:[failed,live],failedHandshakeId:failed.requestId,recoveryHandshakeId:live.requestId,postStop101Ids:[live.requestId],observedAt:2200,authority:{before:authority,after:{...authority}},nativeSockets:[{nativeCdpRequestId:failed.requestId,url:identity.url,createdAt:1300,closedAt:1401,errors:['Error during WebSocket handshake: Unexpected response code: 503'],receivedFrames:0},{nativeCdpRequestId:live.requestId,url:identity.url,createdAt:1600,closedAt:null,errors:[],receivedFrames:1}]};}
const entry=()=>({type:'error',text:"WebSocket connection to 'ws://127.0.0.1:8197/socket?ApiKey=fixture-token' failed: Error during WebSocket handshake: Unexpected response code: 503",url:'http://127.0.0.1:8197/web/node_modules.%40jellyfin.sdk.bundle.js?actualhash',at:1400});
test('real restart socket503 needs its separate native CDP proof before the common predicate accepts it',()=>{const p=make();assert.equal(require('../plugin/tools/rig/e2e/run').expectedNative({expectedAvailabilitySocketFaults:[p]},entry()),true);});
test('separate socket proof accepts only original-token exact native handshake and actual received recovery frame',()=>{const p=make();assert.deepEqual(h.errors(p),[]);assert(h.expected({expectedAvailabilitySocketFaults:[p]},entry()));assert(h.expected({expectedAvailabilitySocketFaults:[p]},p.nativeSockets[0]));assert(!JSON.stringify(p).includes('fixture-token'));const failed=p.handshakes[0];failed.errors=[{event:'Network.webSocketFrameError',requestId:failed.requestId,timestamp:failed.response.timestamp,errorMessage:'Error during WebSocket handshake: Unexpected response code: 503',statusSource:'native CDP error message; HTTP headers/status response not observed'}];delete failed.response;assert.deepEqual(h.errors(p),[]);assert(h.expected({expectedAvailabilitySocketFaults:[p]},entry()));failed.errors[0].errorMessage=failed.errors[0].errorMessage.replace('503','403');assert(h.errors(p).length);});
test('socket proof sensitivity rejects status/token/clock/frame/process/first-recovery and ambiguous native joins',()=>{for(const edit of[p=>p.handshakes[0].response.status=403,p=>p.handshakes[0].response.timestamp=9,p=>p.handshakes[0].request.wallTime=true,p=>delete p.handshakes[0].closed,p=>p.handshakes[1].closed={timestamp:20.2},p=>p.handshakes[1].errors=[{errorMessage:'unexpected'}],p=>p.handshakes[1].frames[0].bytes=true,p=>{for(const row of p.handshakes)row.tokenSha256='bad';p.authority.before.tokenSha256=p.authority.after.tokenSha256='bad';},p=>p.handshakes[1].frames=[],p=>p.handshakes[1].frames[0].timestamp=20,p=>p.handshakes[1].frames[0].payloadSha256='bad',p=>p.handshakes[1].tokenSha256='c'.repeat(64),p=>p.handshakes[1].urlSha256='c'.repeat(64),p=>p.recoveryHandshakeId='later',p=>p.postStop101Ids=[],p=>p.authority.after.tokenSha256='c'.repeat(64),p=>p.observedAt=1900,p=>p.observedAt=100000,p=>p.nativeSockets.push({...p.nativeSockets[0]}),p=>p.nativeSockets[0].nativeCdpRequestId='different',p=>p.nativeSockets[1].closedAt=2199,p=>p.nativeSockets[1].receivedFrames=0,p=>p.controlResponse.newProcess.pid=100,p=>p.controlArtifacts.request.sha256='c'.repeat(64),p=>{const later=structuredClone(p.handshakes[1]);later.requestId='later';later.request.wallTime=2;p.handshakes.push(later);p.recoveryHandshakeId='later';p.postStop101Ids.push('later');}]){const p=make();edit(p);assert(h.errors(p).length,edit.toString());}});
test('socket predicate never grants generic503, tokenless403, foreign source, wrong token or unbound native socket errors',()=>{const p=make(),page={expectedAvailabilitySocketFaults:[p]};for(const row of[{...entry(),text:entry().text.replace('503','403')},{...entry(),text:entry().text.replace('fixture-token','another-token')},{...entry(),text:entry().text.replace('?ApiKey=fixture-token','')},{...entry(),url:'http://127.0.0.1:8197/web/velvetfin/velvetfin.js'},{...entry(),url:''},{...entry(),at:2000},{...entry(),text:'TypeError:503'}, {...p.nativeSockets[0],nativeCdpRequestId:'unbound'},{...p.nativeSockets[0],errors:['different error']}])assert.equal(h.expected(page,row),false,JSON.stringify(row));});

const resetMessage='Error during WebSocket handshake: net::ERR_CONNECTION_RESET';
function withReset(){
 const proof=make(),first=proof.handshakes[0],live=proof.handshakes[1];
 const reset={requestId:'native-reset',url:first.url,urlSha256:first.urlSha256,tokenSha256:first.tokenSha256,
  request:{wallTime:1.011,timestamp:3},closed:{timestamp:3.012},frames:[],
  errors:[{event:'Network.webSocketFrameError',requestId:'native-reset',timestamp:3.012,errorMessage:resetMessage,
   statusSource:'native CDP error message; HTTP headers/status response not observed'}]};
 const socket={nativeCdpRequestId:reset.requestId,url:reset.url,createdAt:1011,closedAt:1023,
  sentFrames:0,receivedFrames:0,messageTypes:[],errors:[resetMessage]};
 const consoleRow={...entry(),at:1023,text:entry().text.replace('Error during WebSocket handshake: Unexpected response code: 503',resetMessage)};
 const second=structuredClone(first);
 second.requestId='second-native-failure';second.request.wallTime=1.78;
 live.request.wallTime=2.2;proof.nativeSockets[1].createdAt=2200;proof.observedAt=2500;
 proof.handshakes.splice(0,0,reset);
 proof.handshakes.splice(2,0,second);
 proof.nativeSockets.push(socket,{...proof.nativeSockets[0],nativeCdpRequestId:second.requestId,createdAt:1780,closedAt:1881});
 const secondary={...proof,failedHandshakeId:second.requestId};
 const page={expectedAvailabilitySocketFaults:[proof,secondary],console:[consoleRow],sockets:proof.nativeSockets};
 return{proof,secondary,reset,socket,consoleRow,page};
}

test('owned stop reset is separate from two explicit 503s and matches only their first proof',()=>{
 const {proof,secondary,socket,consoleRow,page}=withReset();
 assert.deepEqual(h.errors(proof),[]);
 assert.deepEqual(h.errors(secondary),[]);
 assert(h.expected(page,socket));
 assert(h.expected(page,consoleRow));
 assert.equal(h.expected({...page,expectedAvailabilitySocketFaults:[secondary]},socket),false);
 assert.equal(h.expected({...page,expectedAvailabilitySocketFaults:[secondary]},consoleRow),false);
 assert.equal(h.expected({...page,expectedAvailabilitySocketFaults:[{...proof,failedHandshakeId:'native-reset'}]},consoleRow),false);
});

test('owned stop reset requires the actual response-free native terminal and zero-frame browser join',()=>{
 const edits=[
  x=>x.reset.request.wallTime=1.009,x=>x.reset.closed.timestamp=3.2,x=>x.reset.closed.timestamp=3.005,
  x=>x.reset.errors[0].timestamp=2.9,x=>x.reset.errors[0].statusSource='inferred',
  x=>x.reset.errors[0].errorMessage='net::ERR_CONNECTION_RESET',x=>x.reset.errors.push({...x.reset.errors[0]}),
  x=>x.reset.response={status:200,timestamp:3.012},x=>x.reset.frames.push({opcode:1}),
  x=>x.reset.urlSha256='c'.repeat(64),x=>x.reset.tokenSha256='c'.repeat(64),
  x=>x.socket.closedAt=1103,x=>x.socket.sentFrames=1,x=>x.socket.receivedFrames=1,x=>x.socket.messageTypes.push('unexpected'),
  x=>{delete x.socket.nativeCdpRequestId;},x=>x.proof.nativeSockets.push({...x.socket}),
 ];
 for(const edit of edits){
  const fixture=withReset();edit(fixture);
  assert.equal(h.expected(fixture.page,fixture.consoleRow),false,edit.toString());
 }
 const withHttp=withReset();withHttp.reset.response={status:200,timestamp:3.012};
 assert(h.errors(withHttp.proof).includes('actual native handshake chronology'));
});

test('owned stop reset only attributes the unique exact native SDK console or browser socket',()=>{
 const {page,consoleRow,socket}=withReset();
 for(const wrong of [
  {...consoleRow,type:'warning'},{...consoleRow,at:1103},{...consoleRow,url:'http://127.0.0.1:8197/web/velvetfin/velvetfin.js'},
  {...consoleRow,text:consoleRow.text.replace('fixture-token','different')},{...socket,nativeCdpRequestId:'foreign'},
  {...socket,closedAt:1024},
 ])assert.equal(h.expected({...page,console:[wrong]},wrong),false);
 assert.equal(h.expected({...page,console:[consoleRow,{...consoleRow}]},consoleRow),false);
 assert.equal(h.expected({...page,console:[]},consoleRow),false);
 assert.equal(h.expected({...page,sockets:[...page.sockets,{...socket}]},socket),false);
});

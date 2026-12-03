/* Explicit synthetic unit fixtures; actual native proof is retained separately. */
'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const diagnostics=require('../../plugin/tools/rig/e2e/session-diagnostics'),http=require('../../plugin/tools/rig/e2e/availability-faults'),ws=require('../../plugin/tools/rig/e2e/availability-websocket');
const {fixture}=require('../../tools/test_availability_faults.cjs');
const empty=()=>({console:[],exceptions:[],badResponses:[],unhandledRejections:[],handshakes:[],sockets:[],requests:[],captureErrors:[],availabilityFaults:[],availabilitySocketFaults:[]});
function httpRaw(){const p=fixture(),r=p.response,raw=empty();raw.availabilityFaults=[p];raw.requests=[{url:r.url,method:'GET',status:503,at:r.requestAt,transport:r.transport}];raw.badResponses=[{url:r.url,method:'GET',status:503,at:r.at,availabilityResponseId:r.id,transport:r.transport}];raw.console=[{type:'error',url:r.url,at:r.at,text:'Failed to load resource: the server responded with a status of 503 (Service Unavailable)'}];return raw;}
function socketRaw(){
 const common=fixture(),identity=ws.identity('ws://127.0.0.1:8197/socket?ApiKey=unit-token'),failed={...identity,requestId:'failed',request:{wallTime:1.3,timestamp:10},errors:[{event:'Network.webSocketFrameError',requestId:'failed',timestamp:10.1,errorMessage:'Error during WebSocket handshake: Unexpected response code: 503',statusSource:'native CDP error message; HTTP headers/status response not observed'}],closed:{timestamp:10.101},frames:[]},live={...identity,requestId:'live',request:{wallTime:1.6,timestamp:20},response:{event:'Network.webSocketHandshakeResponseReceived',timestamp:20.1,status:101},frames:[{timestamp:20.2,bytes:10,opcode:1,payloadSha256:'b'.repeat(64)}],errors:[]},authority={userId:'unit-user',serverId:'unit-server',tokenSha256:identity.tokenSha256};
 const p={schema:'availability-websocket/v1',base:common.base,expectedDllSha256:common.expectedDllSha256,controlRequest:common.controlRequest,controlResponse:common.controlResponse,controlArtifacts:common.controlArtifacts,handshakes:[failed,live],failedHandshakeId:'failed',recoveryHandshakeId:'live',postStop101Ids:['live'],observedAt:2200,authority:{before:authority,after:{...authority}},nativeSockets:[{nativeCdpRequestId:'failed',url:identity.url,createdAt:1300,closedAt:1401,errors:['Error during WebSocket handshake: Unexpected response code: 503'],receivedFrames:0},{nativeCdpRequestId:'live',url:identity.url,createdAt:1600,closedAt:null,errors:[],receivedFrames:1}]};
 const raw=empty();raw.availabilitySocketFaults=[p];raw.sockets=p.nativeSockets;raw.console=[{type:'error',url:'http://127.0.0.1:8197/web/node_modules.%40jellyfin.sdk.bundle.js?actual',at:1400,text:"WebSocket connection to 'ws://127.0.0.1:8197/socket?ApiKey=unit-token' failed: Error during WebSocket handshake: Unexpected response code: 503"}];return raw;
}
test('owned restart outer diagnostics accept only the exact validated HTTP503 and resource row',()=>{const raw=httpRaw();assert.deepEqual(http.errors(raw.availabilityFaults[0]),[]);assert.deepEqual(diagnostics.unexpected(raw),[]);assert.equal(diagnostics.unexpected(raw,{allowAvailability:false}).length,2);});
test('owned restart outer diagnostics accept only original-token native503 with actual recovered101 frames',()=>{const raw=socketRaw();assert.deepEqual(ws.errors(raw.availabilitySocketFaults[0]),[]);assert.deepEqual(diagnostics.unexpected(raw),[]);assert.equal(diagnostics.unexpected(raw,{allowAvailability:false}).length,2);});
test('owned restart outer diagnostics join the shutdown reset to one actual native console entry',()=>{
 const raw=socketRaw(),proof=raw.availabilitySocketFaults[0],failed=proof.handshakes[0];
 const reason='Error during WebSocket handshake: net::ERR_CONNECTION_RESET';
 const original=raw.console[0],source=original.url;
 const reset={...structuredClone(failed),requestId:'shutdown',request:{wallTime:1.011,timestamp:5},closed:{timestamp:5.012},
  initiator:{type:'script',stack:{callFrames:[{url:source}]}}};
 reset.errors[0]={...reset.errors[0],requestId:'shutdown',timestamp:5.011,errorMessage:reason};
 const socket={nativeCdpRequestId:'shutdown',url:reset.url,createdAt:1011,closedAt:1023,errors:[reason],sentFrames:0,receivedFrames:0,messageTypes:[]};
 const consoleEntry={...original,at:1023,text:original.text.replace('Error during WebSocket handshake: Unexpected response code: 503',reason)};
 proof.handshakes.unshift(reset);raw.sockets.push(socket);raw.console.unshift(consoleEntry);
 assert.deepEqual(diagnostics.unexpected(raw),[]);
 assert.equal(diagnostics.unexpected(raw,{allowAvailability:false}).length,4);
 raw.console.push({...consoleEntry});
 assert(diagnostics.unexpected(raw).some(problem=>problem.kind==='WebSocket-error'&&problem.entry===reason));
});
test('owned restart outer diagnostics never admit403, generic errors, unhandled rejection or forged proof',()=>{
 for(const change of[r=>r.console[0].text='TypeError:503',r=>r.badResponses[0].status=403,r=>r.unhandledRejections.push({reason:'reject'}),r=>r.exceptions.push({text:'uncaught'}),r=>r.availabilityFaults[0].controlResponse.passed=false,r=>r.requests[0].transport={requestGuid:'wrong'},r=>r.captureErrors.push({message:'lost telemetry'})]){const raw=structuredClone(httpRaw());change(raw);assert(diagnostics.unexpected(raw).length);}
 const raw=socketRaw();raw.console[0].text=raw.console[0].text.replace('503','403');assert(diagnostics.unexpected(raw).length);
});

'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {qualification}=require('../../plugin/tools/rig/e2e/native-hls-qualification'),{checkConsole}=require('../../plugin/tools/rig/e2e/run'),{unexpected}=require('../../plugin/tools/rig/e2e/session-diagnostics');
const {assemble}=require('../../plugin/tools/rig/e2e/native-hls-assemble'),{createHash}=require('node:crypto');
const {fixture:makeFixture}=require('../../tools/native_hls_synthetic_fixture.cjs');
function fixture(journey='J-18'){return makeFixture(journey).row;}
function page(row){return{console:row.rawDiagnostics.console,exceptions:row.rawDiagnostics.exceptions,badResponses:row.rawDiagnostics.badResponses,nativeTraffic:[],sockets:[]};}
test('synthetic source from another run is rejected',()=>{const row=fixture();row.nativeHlsEvidence.productionIdentity.sourceSha256='99d2f4c205d98a165542e812ac69b8088f39005ad1d5ce985d7949a6b37a3fb7';assert.equal(qualification(row,'12.2'),null);});
test('synthetic native evidence qualify only their exact console row',()=>{for(const id of ['J-18','J-27']){const row=fixture(id),q=qualification(row,'12.2');assert(q,id+' synthetic proof');assert.equal(row.rawDiagnostics.console[q.consoleIndex].text,'HLS Error: Type: otherError Details: internalException Fatal: false');assert.doesNotThrow(()=>checkConsole(page(row),{nativeHlsObservation:row,runtimeVersion:'12.2'}));const issues=unexpected(row.rawDiagnostics,{nativeHlsObservation:row,runtimeVersion:'12.2'});assert(!issues.some(x=>x.kind==='console'&&x.entry===row.rawDiagnostics.console[q.consoleIndex]));}});
test('missing or mismatched exact evidence never qualifies',()=>{for(const [name,mutate] of [['J23',r=>r.journey='J-23'],['engine',r=>r.environment.engine='firefox'],['production',r=>r.nativeHlsEvidence.productionIdentity.sourceSha256='0'.repeat(64)],['actor',r=>r.setup.identity.userId='other'],['no-player-scope',r=>r.dom=[]],['worker-hash',r=>r.server.nativeHlsObservation.blobs[0].sha256='0'.repeat(64)],['no-fragment',r=>r.server.nativeHlsObservation.events=r.server.nativeHlsObservation.events.filter(x=>x.kind!=='fragment-parsed')],['no-progress',r=>r.server.nativeHlsPlayback.elapsedMonotonicMs=1]]){const row=fixture();mutate(row);assert.equal(qualification(row,'12.2'),null,name);assert.throws(()=>checkConsole(page(row),{nativeHlsObservation:row,runtimeVersion:'12.2'}),undefined,name);assert(unexpected(row.rawDiagnostics,{nativeHlsObservation:row,runtimeVersion:'12.2'}).some(x=>x.kind==='console'&&x.entry.text.startsWith('HLS Error:')),name);}});
test('unrelated console or exceptions remain failures after exact HLS qualification',()=>{const row=fixture();row.rawDiagnostics.console.push({type:'error',text:'different failure',url:'http://127.0.0.1:8197/jellyfin/web/main.jellyfin.bundle.js',at:Date.now()});assert(qualification(row,'12.2'));assert.throws(()=>checkConsole(page(row),{nativeHlsObservation:row,runtimeVersion:'12.2'}),/different failure/);assert(unexpected(row.rawDiagnostics,{nativeHlsObservation:row,runtimeVersion:'12.2'}).some(x=>x.entry?.text==='different failure'));row.rawDiagnostics.exceptions.push({text:'uncaught'});assert(unexpected(row.rawDiagnostics,{nativeHlsObservation:row,runtimeVersion:'12.2'}).some(x=>x.kind==='exception'));});
test('J-18 qualifies only the recovered native startup stall with the sealed worker proof',()=>{
 const {row}=makeFixture('J-18','base',true),raw=row.rawDiagnostics,console=structuredClone(raw.console);
 const expected={consoleIndex:1,mediaId:2,instanceId:1,stallAt:10130,resolvedAt:10180};
 assert.deepEqual(qualification(row,'12.2')?.startupStall,expected);
 assert.deepEqual(row.nativeHlsQualificationDiagnostic.startupStall,expected);
 assert.deepEqual(row.knownNativeHls.startupStall,expected);
 assert.doesNotThrow(()=>checkConsole(page(row),{nativeHlsObservation:row,runtimeVersion:'12.2'}));
 assert.deepEqual(unexpected(raw,{nativeHlsObservation:row,runtimeVersion:'12.2'}),[]);
 assert.deepEqual(raw.console,console);
 const unrelated={type:'error',text:'unrelated media failure',url:console[1].url,at:10132};
 raw.console.push(unrelated);
 assert.throws(()=>checkConsole(page(row),{nativeHlsObservation:row,runtimeVersion:'12.2'}),/unrelated media failure/);
 assert.deepEqual(unexpected(raw,{nativeHlsObservation:row,runtimeVersion:'12.2'}),[{kind:'console',entry:unrelated}]);
});
test('J-18 replays both exact rig observers above the native stall recovery frames',()=>{
 const {row}=makeFixture('J-18','base',true);
 const recovery=row.server.nativeHlsObservation.events.find(event=>event.kind==='stall-resolved');
 const lines=recovery.stack.split('\n');
 lines.splice(1,1,'    at e.wrapped (<anonymous>:53:24)',
  '    at Hls.trigger (eval at <anonymous> (eval at evaluate (:311:30)), <anonymous>:1:518)');
 recovery.stack=lines.join('\n');
 assert.deepEqual(qualification(row,'12.2')?.startupStall,row.knownNativeHls.startupStall);
 assert.doesNotThrow(()=>checkConsole(page(row),{nativeHlsObservation:row,runtimeVersion:'12.2'}));
 for(const [from,to] of [['53:24','54:24'],['1:518','1:519'],['462612','462646']]){
  const original=recovery.stack;
  recovery.stack=original.replace(from,to);
  assert.equal(qualification(row,'12.2')?.startupStall,null);
  recovery.stack=original;
 }
});
test('later, fatal, duplicate or unattributed HLS stall diagnostics remain blocking',()=>{
 const cases={
  'J-27':r=>r.journey='J-27',
  'different media':(_r,_o,_s,recovery)=>recovery.media.mediaId++,
  'changed playback rate':(_r,_o,_s,recovery)=>recovery.media.playbackRate=2,
  'false video event':(_r,o)=>o.mediaEvents[2].trusted=false,
  'seek':(_r,o)=>o.mediaEvents.push({...o.mediaEvents[1],type:'seeking'}),
  'mid-play':(_r,_o,stall)=>stall.media.time=1,
  'fatal':(_r,_o,stall)=>stall.fatal=true,
  'not buffered':(_r,_o,stall)=>stall.bufferInfo.buffered[0].start=1,
  'native clock missing':(_r,_o,stall)=>delete stall.stalled.start,
  'late recovery':(_r,_o,_s,recovery)=>recovery.at=1200,
  'no playing before recovery':(_r,o,_s,recovery)=>o.mediaEvents[2].at=recovery.at,
  'wrong report caller':(_r,_o,stall)=>stall.stack=stall.stack.replace('465963','465964'),
  'seek recovery caller':(_r,_o,_s,recovery)=>recovery.stack=recovery.stack.replace('462612','462646'),
  'pause recovery caller':(_r,_o,_s,recovery)=>recovery.stack=recovery.stack.replace('462612','462703'),
  'missing recovery':(_r,o)=>o.events.pop(),
  'duplicate recovery':(_r,o,_s,recovery)=>o.events.push({...recovery}),
  'duplicate stall':(_r,o,stall)=>o.events.push({...stall}),
  'unrelated console source':r=>r.rawDiagnostics.console[1].url=r.rawDiagnostics.console[1].url.replace('main.jellyfin.bundle','velvetfin'),
  'late console':r=>r.rawDiagnostics.console[1].at=10156,
  'duplicate console':r=>r.rawDiagnostics.console.push({...r.rawDiagnostics.console[1]}),
  'different sustained video':r=>r.server.nativeHlsPlayback.before[0].mediaId++
 };
 for(const [name,mutate] of Object.entries(cases)){
  const {row}=makeFixture('J-18','base',true),observation=row.server.nativeHlsObservation;
  mutate(row,observation,observation.events[2],observation.events[4]);
  assert(!qualification(row,'12.2')?.startupStall,name);
  assert.throws(()=>checkConsole(page(row),{nativeHlsObservation:row,runtimeVersion:'12.2'}),/bufferStalledError/,name);
  assert(unexpected(row.rawDiagnostics,{nativeHlsObservation:row,runtimeVersion:'12.2'}).some(x=>x.entry?.text.includes('bufferStalledError')),name);
 }
});
test('an unsealed build may diagnose the stall and still fails both console checks',()=>{
 const {row,summary}=makeFixture('J-18','base',true),identity=row.nativeHlsEvidence.productionIdentity;
 const bytes=Buffer.from(JSON.stringify({...summary,pluginZipSha256:null,releaseEligible:false}));
 Object.assign(identity,{zipSha256:null,releaseEligible:false,identityFileBase64:bytes.toString('base64'),
  identityFileSha256:createHash('sha256').update(bytes).digest('hex')});
 const diagnostic=assemble(row,'12.2');
 assert.deepEqual(diagnostic.validation.failures,['installed-artifact-identity']);
 assert.deepEqual(diagnostic.startupStall,row.knownNativeHls.startupStall);
 assert.equal(qualification(row,'12.2'),null);
 assert.throws(()=>checkConsole(page(row),{nativeHlsObservation:row,runtimeVersion:'12.2'}),/bufferStalledError/);
 assert.equal(unexpected(row.rawDiagnostics,{nativeHlsObservation:row,runtimeVersion:'12.2'}).length,2);
});

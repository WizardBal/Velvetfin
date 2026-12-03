/* Entirely synthetic observations built from pinned public native runtime bytes. */
'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const pins=require('../plugin/tools/rig/e2e/native-hls-proof'),{assemble}=require('../plugin/tools/rig/e2e/native-hls-assemble');
function fixture(journey='J-18',revision='base',recoveredStall=false) {
 const web=path.join(__dirname,'../.test-results/rig-runtime-12.2/jellyfin-web');
 const bundle=fs.readFileSync(path.join(web,'node_modules.hls.js.6591d78d7f6228aaadc1.chunk.js')),main=fs.readFileSync(path.join(web,'main.jellyfin.bundle.js'));
 const start=bundle.indexOf(Buffer.from('function t(r)')),suffix=Buffer.from('(!1)}}]);');
 if(start<0||!bundle.subarray(-suffix.length).equals(suffix))throw Error('native HLS wrapper changed');
 const worker=Buffer.concat([Buffer.from('var exports={};var module={exports:exports};function define(f){f()};define.amd=true;('),bundle.subarray(start,bundle.length-suffix.length),Buffer.from(')(true);')]);
 const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
 if(sha(bundle)!==pins.BUNDLE||sha(worker)!==pins.WORKER||sha(main)!==pins.MAIN)throw Error('native runtime bytes differ from reviewed pins');
 const url='blob:http://127.0.0.1:8197/fixture',mainUrl='http://127.0.0.1:8197/jellyfin/web/main.jellyfin.bundle.js?fixture',hlsUrl='http://127.0.0.1:8197/jellyfin/web/node_modules.hls.js.6591d78d7f6228aaadc1.chunk.js',stack='Error\n    at Object.apply (<anonymous>:1:2)\n    at nativeHls ('+hlsUrl+':1:226672)';
 const state={Id:'synthetic-session',UserId:'synthetic-user',ItemId:'synthetic-item',PlayState:{AudioStreamIndex:2,SubtitleStreamIndex:4,PlayMethod:'Transcode'}},text='HLS Error: Type: otherError Details: internalException Fatal: false',blob=worker.toString('base64');
 const artifacts={source:sha('synthetic source '+revision),dll:sha('synthetic DLL '+revision),zip:sha('synthetic ZIP '+revision)};
 const summary={identity:{sourceSha256:artifacts.source},pluginDllSha256:artifacts.dll,pluginZipSha256:artifacts.zip,runtimeVersion:'12.2',releaseEligible:true},identityBytes=Buffer.from(JSON.stringify(summary));
 const row={journey,environment:{engine:'chromium'},setup:{passed:true,identity:{userId:state.UserId}},dom:[{players:[{foreign:0}],visibleOverlays:[]}],server:{nativeHlsObservation:{origin:0,captureErrors:[],workers:[{url,callerStack:stack.replace('Object.apply','Object.construct'),errors:[{trusted:true,filename:url,line:1,column:100}]}],blobs:[{url,callerStack:stack,sha256:pins.WORKER,base64:blob}],nativeBundles:[{url:hlsUrl,at:50,sha256:pins.BUNDLE,base64:bundle.toString('base64'),status:200},{url:mainUrl,at:40,sha256:pins.MAIN,base64:main.toString('base64'),status:200}],events:[{kind:'error',at:110,instanceId:1,type:'otherError',details:'internalException',fatal:false,event:'demuxerWorker',enableWorker:false,message:'Uncaught ReferenceError: e is not defined  ('+url+':1)'},{kind:'fragment-parsed',at:120,instanceId:1}]},nativeHlsPlayback:{userId:state.UserId,itemId:state.ItemId,before:[{time:1,paused:false}],after:[{time:8,paused:false}],startedAtEpochMs:130,elapsedMonotonicMs:7000,initialSession:state,finalSession:structuredClone(state)}},nativeHlsEvidence:{productionIdentity:{sourceSha256:artifacts.source,dllSha256:artifacts.dll,zipSha256:artifacts.zip,runtimeVersion:'12.2',releaseEligible:true,identityFileSha256:sha(identityBytes),identityFileBase64:identityBytes.toString('base64')},cdp:{supported:true,errors:[],workers:[{targetType:'worker',targetId:'synthetic-target',url,scripts:[{url,scriptId:'3',sha256:pins.WORKER,base64:blob}],pauses:[{reason:'exception',at:100,data:{className:'ReferenceError',uncaught:true,description:'ReferenceError: e is not defined'},frames:[{location:{scriptId:'3',lineNumber:0,columnNumber:99}}]}]}]}},rawDiagnostics:{console:[{type:'error',text,url:mainUrl,at:115}],exceptions:[],badResponses:[],unhandledRejections:[],sockets:[],handshakes:[],captureErrors:[]}};
 if(recoveredStall){
  const observation=row.server.nativeHlsObservation,playback=row.server.nativeHlsPlayback,mediaId=2,instanceId=1,origin=10000;
  const media=time=>({mediaId,time,paused:false,seeking:false,ended:false,playbackRate:1,readyState:time?4:2});
  const mediaEvent=(type,at,time)=>({type,at,trusted:true,media:media(time)});
  const nativeStack=(...frames)=>frames.map(([name,column])=>'    at '+name+' ('+hlsUrl+':1:'+column+')').join('\n');
  const bufferInfo={len:6,start:0,end:6,buffered:[{start:0,end:6}],bufferedIndex:0};
  const message='Playback stalling at @0 due to low buffer ('+JSON.stringify(bufferInfo)+')';
  observation.origin=origin;
  observation.nativeBundles.forEach(bundle=>bundle.at+=origin);
  row.nativeHlsEvidence.cdp.workers[0].pauses[0].at+=origin;
  row.rawDiagnostics.console[0].at+=origin;
  observation.mediaEvents=[mediaEvent('play',100,0),mediaEvent('waiting',125,0),mediaEvent('playing',170,0)];
  observation.events.forEach(event=>event.mediaId=mediaId);
  observation.events.push({kind:'error',type:'mediaError',details:'bufferStalledError',fatal:false,at:130,instanceId,mediaId,
   media:media(0),enableWorker:false,buffer:6,bufferInfo,stalled:{start:126},message,
   stack:'Error: '+message+'\n'+nativeStack(['r._reportStall',465963],['r.poll',463760],['r.tick',462195])},
  {kind:'fragment-parsed',at:160,instanceId,mediaId,fragment:{sn:2,level:0,type:'main'}},
  {kind:'stall-resolved',at:180,instanceId,mediaId,media:media(0.2),enableWorker:false,
   stack:'Error\n    at e.wrapped [as trigger] (<anonymous>:1:2)\n'+nativeStack(['r.stallResolved',464158],['r.poll',462612],['r.tick',462195])});
  Object.assign(playback,{startedAtEpochMs:origin+195,before:[{mediaId,time:0.21,paused:false}],after:[{mediaId,time:7.21,paused:false}]});
  row.rawDiagnostics.console.push({type:'error',text:'HLS Error: Type: mediaError Details: bufferStalledError Fatal: false',url:mainUrl,at:origin+131});
 }
 row.nativeHlsQualificationDiagnostic=assemble(row,'12.2');
 row.knownNativeHls={kind:'known-native-nonfatal-hls',consoleIndex:row.nativeHlsQualificationDiagnostic.sourceReferences?.consoleIndex};
 if(row.nativeHlsQualificationDiagnostic.startupStall)row.knownNativeHls.startupStall=row.nativeHlsQualificationDiagnostic.startupStall;
 return {row,summary};
}
if(require.main===module)process.stdout.write(JSON.stringify(fixture(process.argv[2]||'J-18',process.argv[3]||'base',process.argv[4]==='startup-stall')));
module.exports={fixture};

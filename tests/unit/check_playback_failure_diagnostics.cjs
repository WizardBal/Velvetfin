'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {createRequire}=require('node:module');
const root=path.resolve(__dirname,'../..'),dir=path.join(root,'plugin/tools/rig/e2e');
function load(file,deps,globals={}){
 const source=fs.readFileSync(file,'utf8'),module={exports:{}};
 const localRequire=createRequire(file);const context={module,exports:module.exports,require:name=>name in deps?deps[name]:localRequire(name),console,process,URL,...globals};
 vm.runInNewContext(`(function(require,module,exports){${source}\n})(require,module,exports)`,context,{filename:file});return module.exports;
}
async function playbackCase(mode){
 let reads=0,videoReads=0,clock=0n;const early=new Error('play click failed');
 const option={value:'1',text:'alternate',disabled:false};
 const target={evaluate:async()=>({value:'0',options:[option]}),locator:()=>({locator:()=>({count:async()=>0})}),selectOption:async()=>{},inputValue:async()=>'1'};
 const window={__vfObserveHls:true,__vfNativeHlsObservation:{identifyMedia:()=>1},get __vfHlsErrors(){
  reads++;
  if(mode==='read-failure'&&reads===2)throw Error('capture failed');
  return reads===1?[{message:'initial'}]:[{message:'initial'},{message:'later'}];
 }};
 const document={querySelectorAll(selector){
  assert.equal(selector,'video');
  return [{currentTime:videoReads++?8:0,paused:false}];
 }};
 const page={navigate:async()=>{},waitFor:async()=>{},evaluate:async fn=>vm.runInNewContext(`(${fn})()`,{window,document}),
  raw:{locator:selector=>selector.includes('.btnPlay')?{first:()=>({click:async()=>{if(mode==='early')throw early;}})}:target}};
 const deps={'./playwright':{sleep:async()=>{}},'./native-hls-observer':{attach:async()=>{},snapshot:async()=>({events:[]})},'./run':{credentials:async()=>({UserId:'u'}),apiGet:async(base,c,route)=>route.startsWith('/Items?')?{Items:[{Id:'item',ParentIndexNumber:1,IndexNumber:1,RunTimeTicks:300000000}]}:[{Id:'session',UserId:'u',NowPlayingItem:{Id:'item'},PlayState:{AudioStreamIndex:0,SubtitleStreamIndex:1}}]},'./journeys-extra':{admin:async()=>({}),home:async()=>{}}};
 const fakeProcess={...process,env:process.env,hrtime:{bigint:()=>{clock+=8000000000n;return clock;}}};
 const source=process.env.VELVETFIN_PLAYBACK_SOURCE||path.join(dir,'playback.js'),playback=load(source,deps,{process:fakeProcess}),record={server:{},dom:[]};
 await assert.rejects(playback.run('J-18',page,'http://localhost/',record),error=>mode==='early'?error===early:error.message==='server playback audio differs from chosen dropdown');
 assert.equal(reads,mode==='early'?1:2);
 if(mode!=='early')assert.deepEqual([record.server.nativeHlsPlayback.before[0].mediaId,record.server.nativeHlsPlayback.after[0].mediaId],[1,1]);
 if(mode==='early')assert.equal(record.server.nativeHlsErrorDetails[0].message,'initial');
 if(mode==='late')assert.equal(record.server.nativeHlsErrorDetails[1].message,'later');
 if(mode==='read-failure'){assert.equal(record.server.nativeHlsErrorDetails[0].message,'initial');assert.match(record.server.nativeHlsCaptureError,/capture failed/);}
}
test('early playback failure retains observations',async()=>{await playbackCase('early');});
test('late playback failure refreshes observations',async()=>{await playbackCase('late');});
test('failed final read preserves earlier observations',async()=>{await playbackCase('read-failure');});
test('resumed playback waits for the matching actor and item session to register',async()=>{
 let calls=0;const right={Id:'right',UserId:'u',NowPlayingItem:{Id:'item'}},wrong={Id:'wrong',UserId:'other',NowPlayingItem:{Id:'item'}};
 const deps={'./playwright':{sleep:async()=>{}},'./run':{apiGet:async()=>{calls++;return calls===1?[]:calls===2?[wrong]:[right];}},'./journeys-extra':{admin:async()=>({})}};
 const playback=load(path.join(dir,'playback.js'),deps);
 assert.equal((await playback.session({},'http://localhost/',{Id:'item',userId:'u'})).Id,'right');assert.equal(calls,3);
});
test('session registration times out rather than accepting another actor',async()=>{
 let now=0,calls=0;const deps={'./playwright':{sleep:async()=>{now+=200;}},'./run':{apiGet:async()=>{calls++;return [{UserId:'other',NowPlayingItem:{Id:'item'}}];}},'./journeys-extra':{admin:async()=>({})}};
 const playback=load(path.join(dir,'playback.js'),deps,{Date:{now:()=>now}});
 await assert.rejects(playback.session({},'http://localhost/',{Id:'item',userId:'u'}),/no active playback/);assert(calls>1);assert(now>=10000);
});

'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const observer=require('../../plugin/tools/rig/e2e/native-hls-observer');
test('existing document and same-document navigation retain one observational wrapper',async()=>{
 const listeners={},initiations=[];class TestBlob{constructor(parts,options){this.parts=parts;this.type=options.type;this.size=parts.join('').length;}text(){return Promise.resolve(this.parts.join(''));}}
 class TestWorker{constructor(url){this.url=url;this.listeners=[];}addEventListener(type,fn){this.listeners.push({type,fn});}emit(event){for(const listener of this.listeners)if(listener.type==='error')listener.fn(event);}}
 class Hls{constructor(){this.config={enableWorker:false};}trigger(event,data){initiations.push({event,data});return 'native-return';}}Hls.Events={ERROR:'error',FRAG_PARSED:'parsed',STALL_RESOLVED:'resolved'};
 class TestVideo{constructor(){this.currentTime=0;this.paused=false;this.seeking=false;this.ended=false;this.playbackRate=1;this.readyState=2;}}
 let time=10;
 const captures=new Map(),doc={addEventListener:(name,fn,capture)=>{(listeners[name]||=[]).push(fn);captures.set(name,capture);}},urlApi={createObjectURL:()=> 'blob:http://localhost/fixture'},window={Worker:TestWorker,Hls},scope=vm.createContext({window,document:doc,URL:urlApi,Blob:TestBlob,HTMLVideoElement:TestVideo,performance:{timeOrigin:1,now:()=>time},location:{hash:'#/home'},Reflect,Proxy,WeakMap,Map,Promise,Object,String});
 const scripts=[],handlers={},page={context:{addInitScript:async value=>scripts.push(value.content)},raw:{on:(event,fn)=>{handlers[event]=fn;},evaluate:async fn=>vm.runInContext('('+String(fn)+')()',scope)}};
 await observer.attach(page);const installed=window.__vfNativeHlsObservation,wrapped=Hls.prototype.trigger;assert(installed);assert.equal(scripts.length,1);assert.equal(window.Worker.prototype,TestWorker.prototype);
 scope.location.hash='#/details';const hls=new Hls(),payload={event:'demuxerWorker',type:'otherError',details:'internalException',fatal:false};assert.equal(hls.trigger('error',payload),'native-return');assert.equal(hls.trigger('parsed',{frag:{sn:4}}),'native-return');assert.equal(initiations[0].data,payload);assert.deepEqual(Array.from(installed.events,row=>row.kind),['error','fragment-parsed']);assert.equal(installed.events[0].instanceId,installed.events[1].instanceId);
 const video=new TestVideo(),other=new TestVideo();hls.media=video;
 const mediaEvent=(type,target=video,isTrusted=true)=>{
  assert.equal(captures.get(type),true,'observe at document capture before native playback handlers');
  assert.equal(listeners[type].length,1);
  listeners[type][0]({type,target,isTrusted});
 };
 mediaEvent('play');time=14;mediaEvent('waiting');mediaEvent('playing',video,false);mediaEvent('playing',{});
 time=15;
 const stallPayload={type:'mediaError',details:'bufferStalledError',fatal:false,error:new Error('native stall'),
  buffer:6,bufferInfo:{len:6,start:0,end:6,buffered:[{start:0,end:6}],bufferedIndex:0},stalled:{start:14}};
 assert.equal(hls.trigger('error',stallPayload),'native-return');
 const stall=installed.events[2];
 stallPayload.bufferInfo.buffered[0].end=99;stallPayload.stalled.start=99;
 time=20;video.currentTime=0.125;mediaEvent('playing');mediaEvent('playing',other);
 function nativeRecovery(){return hls.trigger('resolved',{});}
 assert.equal(nativeRecovery(),'native-return');
 const resolved=installed.events[3];
 time=21;video.seeking=true;mediaEvent('seeking');
 const mediaId=installed.identifyMedia(video);
 assert.notEqual(mediaId,installed.identifyMedia(other));
 assert.equal(Object.keys(installed).includes('identifyMedia'),false,'identity accessor is excluded from raw evidence');
 assert.deepEqual(Array.from(installed.mediaEvents,event=>[event.type,event.at,event.trusted,event.media.mediaId,event.media.time,event.media.seeking]),[
  ['play',10,true,mediaId,0,false],['waiting',14,true,mediaId,0,false],['playing',20,true,mediaId,0.125,false],
  ['playing',20,true,installed.identifyMedia(other),0,false],['seeking',21,true,mediaId,0.125,true]
 ]);
 assert.equal(stall.kind,'error');
 assert.equal(stall.buffer,6);
 assert.equal(stall.bufferInfo.buffered[0].end,6);
 assert.equal(stall.stalled.start,14);
 assert.equal(stall.media.mediaId,mediaId);
 assert.equal(stall.media.time,0);
 assert.equal(installed.events[0].bufferInfo,undefined);
 assert.equal(resolved.kind,'stall-resolved');
 assert.equal(resolved.at,20);
 assert.equal(resolved.instanceId,stall.instanceId);
 assert.equal(resolved.media.mediaId,mediaId);
 assert.equal(resolved.media.time,0.125);
 assert.equal(resolved.media.seeking,false);
 assert.match(resolved.stack,/nativeRecovery/);
 const blob=new TestBlob(['worker bytes'],{type:'text/javascript'}),url=scope.URL.createObjectURL(blob),worker=new window.Worker(url);assert(worker instanceof TestWorker);worker.emit({isTrusted:true,message:'test',filename:url,lineno:1,colno:100});await Promise.resolve();assert.equal(installed.blobs[0].text,'worker bytes');assert.equal(installed.workers[0].errors[0].column,100);
 await observer.attach(page);assert.equal(Hls.prototype.trigger,wrapped);assert.equal(scripts.length,1);
});

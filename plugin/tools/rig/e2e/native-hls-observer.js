/* Passive, test-only HLS provenance collection. It never qualifies diagnostics. */
'use strict';
const crypto=require('node:crypto');
function install(){
 if(window.__vfNativeHlsObservation)return;
 const observation={schema:'native-hls-observation/v1',origin:performance.timeOrigin,blobs:[],workers:[],events:[],mediaEvents:[],captureErrors:[]};
 window.__vfNativeHlsObservation=observation;
 const blobs=new Map(),instances=new WeakMap(),mediaIds=new WeakMap(),nativeCreate=URL.createObjectURL,nativeWorker=window.Worker;
 let instanceSequence=0,mediaSequence=0,wrappedHls=null;
 function identifyMedia(media){
  if(!(media instanceof HTMLVideoElement))return null;
  if(!mediaIds.has(media))mediaIds.set(media,++mediaSequence);
  return mediaIds.get(media);
 }
 function mediaState(media){
  const mediaId=identifyMedia(media);
  return mediaId===null?null:{mediaId,time:media.currentTime,paused:media.paused,seeking:media.seeking,ended:media.ended,
   playbackRate:media.playbackRate,readyState:media.readyState};
 }
 Object.defineProperty(observation,'identifyMedia',{value:identifyMedia});
 function observeMedia(event){
  if(!event.isTrusted)return;
  try{
   const media=mediaState(event.target);
   if(media)observation.mediaEvents.push({at:performance.now(),type:event.type,trusted:true,media});
  }catch(error){observation.captureErrors.push(String(error));}
 }
 for(const type of ['play','waiting','playing','seeking'])document.addEventListener(type,observeMedia,true);
 URL.createObjectURL=new Proxy(nativeCreate,{apply(target,self,args){const url=Reflect.apply(target,self,args);try{const blob=args[0];if(blob instanceof Blob&&/^(?:text|application)\/javascript(?:;|$)/i.test(blob.type)){const row={url,type:blob.type,size:blob.size,at:performance.now(),callerStack:String(new Error().stack||''),state:'pending'};observation.blobs.push(row);blobs.set(url,row);blob.text().then(text=>{row.text=text;row.state='captured';},error=>{row.state='failed';row.error=String(error);});}}catch(error){observation.captureErrors.push(String(error));}return url;}});
 if(nativeWorker)window.Worker=new Proxy(nativeWorker,{construct(target,args,newTarget){const worker=Reflect.construct(target,args,newTarget);try{const url=String(args[0]),row={url,at:performance.now(),callerStack:String(new Error().stack||''),errors:[]};observation.workers.push(row);worker.addEventListener('error',event=>{row.errors.push({at:performance.now(),trusted:event.isTrusted,message:event.message,filename:event.filename,line:event.lineno,column:event.colno,errorName:event.error?.name,errorMessage:event.error?.message});},{capture:true});}catch(error){observation.captureErrors.push(String(error));}return worker;}});
 function observe(){
  if(!window.Hls?.prototype?.trigger||window.Hls===wrappedHls)return;
  const Hls=window.Hls,native=Hls.prototype.trigger;
  const kinds=new Map([[Hls.Events.ERROR,'error'],[Hls.Events.FRAG_PARSED,'fragment-parsed'],[Hls.Events.STALL_RESOLVED,'stall-resolved']]);
  kinds.delete(undefined);
  const wrapped=function(event,data,...rest){
   try{
    const kind=kinds.get(event);
    if(kind){
     if(!instances.has(this))instances.set(this,++instanceSequence);
     const media=this.media;
     const row={at:performance.now(),instanceId:instances.get(this),kind,mediaId:identifyMedia(media),event:data?.event,
      type:data?.type,details:data?.details,fatal:data?.fatal,message:data?.error?.message||data?.err?.message,
      stack:data?.error?.stack||data?.err?.stack,enableWorker:this.config?.enableWorker,
      fragment:data?.frag?{sn:data.frag.sn,level:data.frag.level,type:data.frag.type}:null};
     if(kind==='error'&&row.details==='bufferStalledError'){
      const info=data.bufferInfo;
      row.buffer=data.buffer;
      row.bufferInfo=info?{len:info.len,start:info.start,end:info.end,bufferedIndex:info.bufferedIndex,
       buffered:info.buffered?.map(range=>({start:range.start,end:range.end}))}:null;
      row.stalled=data.stalled?{start:data.stalled.start}:null;
      row.media=mediaState(media);
     }
     if(kind==='stall-resolved'){
      row.stack=String(new Error().stack||'');
      row.media=mediaState(media);
     }
     observation.events.push(row);
    }
   }catch(error){observation.captureErrors.push(String(error));}
   return Reflect.apply(native,this,[event,data,...rest]);
  };
  Object.defineProperty(wrapped,'__vfObserved',{value:true});Hls.prototype.trigger=wrapped;wrappedHls=Hls;
 }
 document.addEventListener('load',observe,true);observe();
}
async function attach(page){if(page.nativeHlsObservationAttached)return;page.nativeHlsObservationAttached=true;page.nativeHlsBundles=[];page.nativeHlsBundleTasks=[];page.raw.on('response',response=>{if(!/\/(?:node_modules\.hls\.js\.[^/]+\.chunk\.js|main\.jellyfin\.bundle\.js)(?:[?#]|$)/i.test(response.url()))return;const row={url:response.url(),status:response.status(),at:Date.now()};page.nativeHlsBundles.push(row);page.nativeHlsBundleTasks.push((async()=>{try{const bytes=await response.body();row.sha256=crypto.createHash('sha256').update(bytes).digest('hex');row.bytes=bytes.length;row.base64=bytes.toString('base64');}catch(error){row.error=String(error);}})());});await page.context.addInitScript({content:'('+String(install)+')();'});await page.raw.evaluate(install);}
async function snapshot(page){await Promise.allSettled(page.nativeHlsBundleTasks||[]);const value=await page.raw.evaluate(()=>window.__vfNativeHlsObservation||null);if(!value)return null;for(const row of value.blobs||[]){if(typeof row.text==='string'){const bytes=Buffer.from(row.text,'utf8');row.sha256=crypto.createHash('sha256').update(bytes).digest('hex');row.bytes=bytes.length;row.base64=bytes.toString('base64');delete row.text;}}value.nativeBundles=page.nativeHlsBundles||[];return value;}
module.exports={attach,snapshot,install};

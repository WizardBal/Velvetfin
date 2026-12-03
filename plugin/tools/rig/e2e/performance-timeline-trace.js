/* Bounded CDP timeline stream. It does not qualify performance budgets. */
'use strict';
const assert=require('node:assert/strict'),path=require('node:path');
const fs=require('node:fs'),crypto=require('node:crypto'),{performance}=require('node:perf_hooks');
const CATEGORIES=['devtools.timeline','disabled-by-default-devtools.timeline','disabled-by-default-devtools.timeline.stack','disabled-by-default-devtools.timeline.invalidationTracking','blink.user_timing','v8'];
const MAX_BYTES=256*1024*1024;
async function bounded(label,work,ms){let timer;try{return await Promise.race([Promise.resolve().then(work),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error(label+' exceeded '+ms+'ms')),ms);})]);}finally{clearTimeout(timer);}}
function createTrace(session,{categories=CATEGORIES}={}){
 let active=false,ended=false,endSent=false,stream=null,listener=null,completion=null;
 async function closeStream(){if(stream===null)return;const handle=stream;await bounded('IO.close',()=>session.send('IO.close',{handle}),5000);if(stream===handle)stream=null;}
 return {
  async start(){
   if(active||ended)throw Error('Timeline capture already started');
   completion=new Promise(resolve=>{listener=event=>{if(typeof event.stream==='string'&&event.stream)stream=event.stream;resolve(event);};session.on('Tracing.tracingComplete',listener);});
   // A timed-out start may still reach Chromium; cleanup must attempt to stop it.
   active=true;
   await bounded('Tracing.start',()=>session.send('Tracing.start',{categories:categories.join(','),transferMode:'ReturnAsStream',streamFormat:'json'}),5000);
  },
  async finish(file){
   if(!active||ended)throw Error('Timeline capture is not active');
   ended=true;let fd=null,total=0,resultValue=null,primaryError=null;const digest=crypto.createHash('sha256'),chunks=[];
   try{
    endSent=true;await bounded('Tracing.end',()=>session.send('Tracing.end'),5000);
    const result=await bounded('Tracing completion',()=>completion,10000);
    active=false;
    if(typeof result.stream!=='string'||!result.stream)throw Error('Timeline trace has no stream');
    if(result.dataLossOccurred)throw Error('Timeline trace reported data loss');
    if(file!==undefined)fd=fs.openSync(file,'wx');
    const deadline=performance.now()+30000;
    while(true){
     const remaining=deadline-performance.now();if(remaining<=0)throw Error('Timeline stream drain exceeded 30000ms');
     const part=await bounded('IO.read',()=>session.send('IO.read',{handle:stream,size:1024*1024}),remaining);
     if(typeof part.data!=='string')throw Error('Invalid timeline stream chunk');
     const bytes=Buffer.from(part.data,part.base64Encoded?'base64':'utf8');total+=bytes.length;
     if(total>MAX_BYTES)throw Error('Timeline stream exceeded byte limit');
     if(fd===null)chunks.push(bytes);else fs.writeFileSync(fd,bytes);
     digest.update(bytes);if(part.eof)break;
    }
    if(!total)throw Error('Timeline trace is empty');
    resultValue={file,sha256:digest.digest('hex'),bytes:total,categories,clock:'CDP trace monotonic timestamps; correlate with captured network primary timestamp and native document timeOrigin',dataLossOccurred:false};
    if(fd===null)resultValue.data=Buffer.concat(chunks,total);
   }catch(error){primaryError=error;}
   const errors=[];if(primaryError)errors.push(primaryError);
   try{if(fd!==null)fs.closeSync(fd);}catch(error){errors.push(error);}
   try{await closeStream();}catch(error){errors.push(error);}
   if(!active&&listener){session.off('Tracing.tracingComplete',listener);listener=null;}
   if(errors.length===1)throw errors[0];if(errors.length>1)throw new AggregateError(errors,'Timeline capture and cleanup failed');
   return resultValue;
  },
  async cleanup(){
   const errors=[];
   if(active){
    if(!endSent){endSent=true;try{await bounded('Tracing.end cleanup',()=>session.send('Tracing.end'),5000);}catch(error){errors.push(error);}}
    try{await bounded('Tracing cleanup completion',()=>completion,10000);active=false;}catch(error){errors.push(error);}
   }
   try{await closeStream();}catch(error){errors.push(error);}
   if(listener){session.off('Tracing.tracingComplete',listener);listener=null;}
   if(errors.length===1)throw errors[0];if(errors.length>1)throw new AggregateError(errors,'Timeline cleanup failed');
  }
 };
}
function pointerMoveLayouts(data){
 const {traceEvents}=JSON.parse(data.toString('utf8'));
 const events=traceEvents.filter(event=>event.ph==='X');
 const moves=events.filter(event=>event.name==='EventDispatch'&&event.args?.data?.type==='pointermove');
 const layouts=events.filter(event=>event.name==='Layout');
 return {
  moves:moves.length,
  movesWithLayout:moves.filter(move=>layouts.some(layout=>layout.pid===move.pid&&layout.tid===move.tid&&
   layout.ts>=move.ts&&layout.ts+layout.dur<=move.ts+move.dur)).length
 };
}

function scrollFrameCounts(data) {
 const { traceEvents } = JSON.parse(data.toString('utf8'));
 const frames = new Map();
 const scrolling = new Set(['SCROLL_COMPOSITOR_THREAD', 'SCROLL_MAIN_THREAD', 'SCROLL_RASTER']);
 let scrollingHost;
 for (const event of traceEvents) {
  const frame = event.args?.frame_reporter;
  if (event.name !== 'PipelineReporter' || event.ph !== 'b' || !scrolling.has(frame?.scroll_state)) continue;
  const { frame_source: source, frame_sequence: sequence, layer_tree_host_id: host, state, affects_smoothness: affectsSmoothness } = frame;
  if (![event.pid, host, source, sequence].every(Number.isSafeInteger)) throw Error('Scroll frame has incomplete Chromium identity');
  const renderer = `${event.pid}:${host}`;
  if (scrollingHost !== undefined && scrollingHost !== renderer) throw Error('Trace has more than one scrolling Chromium layer tree');
  scrollingHost = renderer;

  if (state === 'STATE_NO_UPDATE_DESIRED') continue;
  const canDrop = state === 'STATE_DROPPED' || state === 'STATE_PRESENTED_PARTIAL';
  if ((!canDrop && state !== 'STATE_PRESENTED_ALL') || typeof affectsSmoothness !== 'boolean' || (affectsSmoothness && !canDrop)) {
   throw Error('Scroll frame has an unrecognized Chromium presentation state');
  }
  if (state === 'STATE_DROPPED' && !affectsSmoothness) continue;
  // Chromium can report both the main and compositor outcomes for one BeginFrame.
  const id = `${source}:${sequence}`;
  frames.set(id, frames.get(id) === true || affectsSmoothness);
 }
 if (frames.size === 0) throw Error('Trace has no Chromium scroll frames with a presentation outcome');
 const dropped = [...frames.values()].filter(Boolean).length;
 return { expected: frames.size, presented: frames.size - dropped, dropped };
}

async function traceTouchScroll(raw, sleep, cpu, duration = 5000, traceFile) {
    assert([1, 4, 6].includes(cpu), 'VF_SCROLL_CPU must be 1, 4 or 6');
    const before = await raw.evaluate(() => ({
        width: innerWidth, height: innerHeight, y: scrollY, dpr: devicePixelRatio,
        touch: navigator.maxTouchPoints > 0 && matchMedia('(pointer: coarse)').matches
    }));
    assert(before.touch && before.width === 412 && before.height === 915, 'Touch scroll needs the Pixel 7 viewport and coarse touch input');
    assert.equal(before.y, 0, 'Touch scroll must start at the top');
    const session = await raw.context().newCDPSession(raw);
    const trace = createTrace(session, { categories: ['cc', 'benchmark', 'disabled-by-default-devtools.timeline.frame'] });
    const touch = (type, touchPoints) => session.send('Input.dispatchTouchEvent', { type, touchPoints });
    const stepMs = 1000 / 60;
    try {
        await session.send('Emulation.setCPUThrottlingRate', { rate: cpu });
        await trace.start();
        const start = performance.now();
        let nextAt = start;
        const pace = async () => {
            nextAt += stepMs;
            while (performance.now() - start < duration) {
                const remaining = nextAt - performance.now();
                if (remaining <= 0) {
                    nextAt = performance.now();
                    break;
                }
                if (remaining > 18) await sleep(Math.floor(remaining - 16));
            }
        };
        const x = Math.round(before.width / 2), bottom = Math.round(before.height * 0.82), top = Math.round(before.height * 0.26);
        while (performance.now() - start < duration) {
            await touch('touchStart', [{ x, y: bottom }]);
            nextAt = Math.max(nextAt, performance.now());
            try {
                for (let y = bottom - 16; y >= top && performance.now() - start < duration; y -= 16) {
                    await pace();
                    if (performance.now() - start >= duration) break;
                    await touch('touchMove', [{ x, y }]);
                }
            } finally {
                await touch('touchEnd', []);
            }
        }
        const durationMs = Math.round(performance.now() - start);
        await raw.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        const capture = await trace.finish();
        const distance = await raw.evaluate(startY => Math.round(scrollY - startY), before.y);
        assert(distance >= before.height, 'Trusted touch input did not scroll through a viewport of content');
        const frames = scrollFrameCounts(capture.data);
        if (traceFile) fs.writeFileSync(traceFile, capture.data, { flag: 'wx' });
        const droppedPercent = 100 * frames.dropped / frames.expected;
        return { profile: 'mobile Chromium', cpu, durationMs, distance, viewport: before,
            frames, droppedPercent, passed: cpu !== 1 || droppedPercent <= 5,
            ...(traceFile && { trace: { file: path.basename(traceFile), sha256: capture.sha256, bytes: capture.bytes } }) };
    } finally {
        try { await trace.cleanup(); } finally {
            try { await session.send('Emulation.setCPUThrottlingRate', { rate: 1 }); } finally { await session.detach(); }
        }
    }
}

module.exports={createTrace,pointerMoveLayouts,scrollFrameCounts,traceTouchScroll,CATEGORIES,MAX_BYTES};

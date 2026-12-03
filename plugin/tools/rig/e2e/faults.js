/* Deterministic interception of real Jellyfin requests. No production interface is replaced. */
'use strict';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const sha=body=>require('node:crypto').createHash('sha256').update(body).digest('hex');
const ACTIONS=Object.freeze(['home','details','back','forward','reload','customize','save','dismiss','hover','hide','resize','fault','clear','wait','favorite','watched','switch']);
function random(seed){let x=seed>>>0;return()=>{x=(x+0x6d2b79f5)>>>0;let n=x;n=Math.imul(n^(n>>>15),n|1);n^=n+Math.imul(n^(n>>>7),n|61);return((n^(n>>>14))>>>0)/4294967296;};}
class Faults {
 constructor(context){this.context=context;this.rules=[];this.events=[];this.pending=new Set();this.held=new Set();this.nextId=0;this.dispatch=this.dispatch.bind(this);}
 async install(){await this.context.route('**/*',this.dispatch);}
 set(rule){if(rule.startAt!==undefined&&(!Number.isSafeInteger(rule.startAt)||rule.startAt<1||!Number.isInteger(rule.times)||rule.times<1||rule.times>3||rule.nth!==undefined))throw Error('startAt requires a positive matching-call ordinal, finite times1..3 and no exact nth');const entry={...rule,calls:0,hits:0,id:++this.nextId};this.rules.push(entry);return entry;}
 async clear(){this.rules=[];for(const release of this.held)release();this.held.clear();for(const route of this.pending){try{await route.abort('aborted');}catch{}}this.pending.clear();}
 async dispatch(route){const req=route.request(),url=req.url();const rule=this.rules.find(r=>(!r.times||r.hits<r.times)&&(!r.nth||r.calls<r.nth)&&(!r.method||r.method===req.method())&&new RegExp(r.pattern).test(url)&&(!r.matchesRequest||r.matchesRequest(req)));if(!rule)return route.fallback();rule.calls++;if(rule.nth&&rule.calls!==rule.nth||rule.startAt!==undefined&&rule.calls<rule.startAt)return route.fallback();if(rule.probability!==undefined&&(rule.rng||Math.random)()>rule.probability)return route.fallback();rule.hits++;
  const event={id:rule.id,ruleId:rule.id,requestGuid:req._guid,kind:rule.kind,url,path:new URL(url).pathname+new URL(url).search,method:req.method(),at:Date.now(),plannedStartAt:rule.startAt??rule.nth??1,plannedTimes:rule.nth?1:rule.times??null,matchingCall:rule.calls,burstIndex:rule.hits,plannedDelayMs:rule.ms||0,status:rule.kind==='status'?(rule.status||503):rule.kind==='network'?0:undefined};try{event.nativeRequestId=require('./native-body').requestIdOfRequest(req);}catch(error){event.requestIdentityError=String(error.message);}this.events.push(event);
  const fulfill=function(status,body){event.injected=true;event.status=status;event.bodySha256=sha(body);event.respondedAt=Date.now();return route.fulfill({status,headers:{'x-velvetfin-test-fault':String(event.id)},contentType:'application/json',body});};
  try {
   if(rule.kind==='delay'){
    const delay=rule.ms||100;
    if(!Number.isFinite(delay)||delay<0||delay>2147483647)throw Error('Delay exceeds the Node timer range');
    const start=performance.now();
    let elapsed=0;
    do{
     await sleep(Math.ceil(delay-elapsed));
     elapsed=performance.now()-start;
    }while(elapsed<delay);
    event.delayElapsedMs=elapsed;
    return route.fallback();
   }
   if(rule.kind==='network'){
    await route.abort('failed');
    event.injected=true;event.abortCode='failed';
    return;
   }
   if(rule.kind==='status')return await fulfill(rule.status||503,'{"error":"injected rig fault"}');
   if(rule.kind==='malformed')return await fulfill(200,'{"truncated":');
   if(rule.kind==='empty')return await fulfill(200,'');
   if(rule.kind==='json')return await fulfill(200,JSON.stringify(rule.value));
   if(rule.kind==='never'){this.pending.add(route);return;}
   if(rule.kind==='duplicate'){const response=await route.fetch();const duplicate=await this.context.request.fetch(url,{method:req.method(),headers:req.headers(),data:req.postData()||undefined});event.duplicateStatus=duplicate.status();return route.fulfill({response});}
   if(rule.kind==='reorder'||rule.kind==='hold'){const response=await route.fetch();event.responseReceivedAt=Date.now();event.responseStatus=response.status();event.requestedUserId=new URL(url).searchParams.get('userId')||new URL(url).searchParams.get('UserId')||rule.requestedUserId||null;try{const body=await response.json();const items=Array.isArray(body)?body.flatMap(entry=>Array.isArray(entry?.body?.Items)?entry.body.Items:entry?.Id?[entry]:[]):(body.Items||[]);event.responseItemIds=items.map(item=>item.Id).filter(Boolean);}catch{}if(rule.kind==='hold')await new Promise(resolve=>this.held.add(resolve));else await sleep(rule.ms||250);await route.fulfill({response});event.deliveredAt=Date.now();return;}
   throw new Error('unknown fault '+rule.kind);
  }catch(error){event.error=String(error.message);try{await route.abort('failed');}catch{}}finally{event.completedAt=Date.now();}
 }
}
function sequence(seed,vocabulary){const rng=random(seed),actions=vocabulary||ACTIONS;const n=20+Math.floor(rng()*41);return Array.from({length:n},()=>({action:actions[Math.floor(rng()*actions.length)],value:Math.floor(rng()*100000)}));}
/* Delta debugging always replays candidates against a fresh browser context and real server. */
async function shrink(steps,fails){if(await fails([]))return[];let current=steps.slice(),chunks=2;while(current.length>1){const size=Math.ceil(current.length/chunks);let reduced=false;for(let i=0;i<current.length;i+=size){const candidate=current.slice(0,i).concat(current.slice(i+size));if(candidate.length&&await fails(candidate)){current=candidate;chunks=Math.max(2,chunks-1);reduced=true;break;}}if(!reduced){if(chunks>=current.length)break;chunks=Math.min(current.length,chunks*2);}}return current;}
/* Exhaustive cardinality search; identical action arrays share one actual trial. */
async function shortestSubsequence(steps,trial,{budget=512}={}){
 if(!Number.isSafeInteger(budget)||budget<1)throw Error('A positive finite shortest-search budget is required');
 const memo=new Map(),trials=[];let incomplete=null;
 async function evaluate(indices){const candidate=indices.map(i=>steps[i]),key=JSON.stringify(candidate);if(memo.has(key))return memo.get(key);if(trials.length>=budget){incomplete='budget-exhausted';return null;}let result;try{result=await trial(candidate,indices.slice());}catch(error){result={outcome:'uncertain',error:String(error.stack||error)};}const row={indices:indices.slice(),steps:candidate,outcome:result?.outcome||'uncertain',reference:result?.reference||null,...(result?.error?{error:result.error}:{})};trials.push(row);memo.set(key,row);if(!['reproduced','not-reproduced'].includes(row.outcome))incomplete='uncertain-trial';return row;}
 const all=steps.map((_,i)=>i);let upper=await shrink(all,async indices=>{const row=await evaluate(indices);if(incomplete)throw Error(incomplete);return row.outcome==='reproduced';}).catch(()=>all);
 if(incomplete)return{complete:false,reason:incomplete,trials};
 function* combinations(n,k,start=0,prefix=[]){if(k===0){yield prefix;return;}for(let i=start;i<=n-k;i++)yield* combinations(n,k-1,i+1,[...prefix,i]);}
 let enumerated=0;for(let size=0;size<=upper.length;size++)for(const indices of combinations(steps.length,size)){if(++enumerated>100000)return{complete:false,reason:'enumeration-budget-exhausted',trials,budget};const row=await evaluate(indices);if(incomplete)return{complete:false,reason:incomplete,trials};if(row.outcome==='reproduced')return{complete:true,steps:indices.map(i=>steps[i]),indices,trials,budget};}
 return{complete:false,reason:'no-reproduction',trials,budget};
}
module.exports={Faults,random,sequence,shrink,shortestSubsequence,ACTIONS};

'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {runtime}=require('../../tools/dom_runtime.cjs');

function pointer(f,target,type,props={}) {
 const event=new f.w.Event(type,{bubbles:true,cancelable:true});
 Object.assign(event,{pointerType:'touch',pointerId:7,isPrimary:true,clientX:30,clientY:30},props);
 target.dispatchEvent(event);return event;
}
function touch(f,target) {
 pointer(f,target,'pointerdown');pointer(f,target,'pointerup');
 const event=new f.w.MouseEvent('click',{bubbles:true,cancelable:true,detail:1});target.dispatchEvent(event);return event;
}
async function awayAndBack(f,afterAway) {
 const page=f.document.querySelector('#indexPage'),details=f.el('section',{id:'itemDetailPage',class:'page'});
 f.document.body.append(details);page.classList.add('hide');f.w.location.hash='#/details?id=movie0';
 details.dispatchEvent(new f.w.Event('viewshow',{bubbles:true}));assert.equal(f.Pop.root,null);
 afterAway(page);
 details.classList.add('hide');page.classList.remove('hide');f.w.location.hash='#/home';
 page.dispatchEvent(new f.w.Event('viewshow',{bubbles:true}));await f.flush();return page;
}

for(const state of ['cached','uncached','rebuilt'])test('home previews resume after details and Back with '+state+' home',async t=>{
 const f=await runtime(t,{home:true}),original=f.Home.root;
 const page=await awayAndBack(f,page=>{
  if(state==='uncached')f.Home.cache=null;
  if(state==='rebuilt')f.Home.unmount(page.querySelector('#homeTab'));
 });
 const root=page.querySelector('.mqh-root');assert(root);assert.equal(f.Pop.root,root,'preview is attached to active Home');
 if(state==='rebuilt')assert.notEqual(root,original);else assert.equal(root,original);
 const card=root.querySelector('.mqh-card[data-id]:not(.mqh-card--library)');assert(card);
 const art=card.querySelector('.mqh-art');f.document.elementFromPoint=()=>card;
 const over=new f.w.MouseEvent('pointerover',{bubbles:true,clientX:30,clientY:30});Object.defineProperty(over,'pointerType',{value:'mouse'});art.dispatchEvent(over);
 await f.advance(480);await f.flush();assert(f.Pop.node,'hover opens preview after Back');
 f.Pop.cancel();f.Pop.close(true);assert(touch(f,art).defaultPrevented,'first touch opens preview');assert(f.Pop.node&&f.Pop.touchMode);
});

const {readFileSync}=require('node:fs'),{createRequire}=require('node:module'),{runInNewContext}=require('node:vm');
const {JSDOM}=require('../../tools/test-deps/node_modules/jsdom');
const runnerFile=require.resolve('../../plugin/tools/rig/e2e/run');
const runnerSource=readFileSync(runnerFile,'utf8'),runnerRequire=createRequire(runnerFile);
const home='#/home',details='#/details?id=movie0',away=[details,0,0,0];

async function homeBackJourney(t,states){
 const dom=new JSDOM('<!doctype html><body></body>',{url:'https://jellyfin.test/web/index.html'+home,runScripts:'outside-only'});
 const {window:w}=dom,{document}=w;t.after(()=>w.close());
 const runnerModule={exports:{}},passed={passed:true};
 const modules={'./audit':{audit:async()=>passed,geometry:async()=>passed,screenshotEntry:()=>({})},'./metrics':{snapshot:async()=>({})}};
 runInNewContext(runnerSource,{module:runnerModule,require:name=>modules[name]||runnerRequire(name),process},{filename:runnerFile});
 const {runOne}=runnerModule.exports;
 let index=0,now=0,back=false;
 const scrolls=[];
 function show([hash,roots,heroes,after,hidden]){
  w.location.hash=hash;w.scrollY=after;
  const content=roots?'<div class="mqh-root">'+'<div class="mqh-hero"></div>'.repeat(heroes)+'<a class="mqh-card" data-id="movie0"></a></div>'+'<div class="mqh-root"></div>'.repeat(roots-1):'';
  document.body.innerHTML='<section id="indexPage"'+(hidden?' class="hide"':'')+'><div id="homeTab">'+content+'</div></section>'+(hash===details?'<section id="itemDetailPage"></section>':'');
  document.body.innerText='';
 }
 function tick(ms){now+=ms;if(back&&index<states.length-1)show(states[++index]);}
 const delay=(fn,ms)=>{tick(ms);queueMicrotask(fn);};
 const browserClock={now:()=>now};
 const invoke=w.Function('setTimeout','Date','source','args','return eval("(" + source + ")")(...args);');
 w.HTMLElement.prototype.getClientRects=function(){return this.closest('.hide')?[]:[{}];};
 w.scrollTo=(x,y)=>{scrolls.push([x,y]);w.scrollY=y;};
 w.history.back=()=>{back=true;show(states[0]);};
 show([home,1,1,0]);
 const evaluate=async(fn,...args)=>invoke(delay,browserClock,String(fn),args);
 const page={evaluate,requests:[],console:[],exceptions:[],badResponses:[],screenshot:async()=>{},captureInitiators:async()=>{},
  async click(fn,{args}){assert(await evaluate(fn,...args));show(away);},
  async waitFor(fn,{timeout}){const deadline=now+timeout;while(now<=deadline){if(await evaluate(fn))return;tick(100);}throw Error('test wait timed out');}
 };
 const result=await runOne('J-02',page,'https://jellyfin.test/',null,'.');
 assert.deepEqual(scrolls,[[0,500]],'the journey must leave subsequent scroll to Jellyfin');
 return {result,now,index};
}

test('J-02 waits for the real Home Back root, hero, and native scroll transitions',async t=>{
 const {result,index}=await homeBackJourney(t,[away,[home,0,0,0],[home,1,0,0],[home,1,1,0],[home,1,1,500]]);
 assert.equal(result.status,'pass',result.error);
 assert.equal(index,4);
 assert.deepEqual(Array.from(result.steps,step=>step.name),['details','home-back']);
 assert.deepEqual(Array.from(result.behaviorIds),['VF-0405']);
 const [sample]=result.dom;
 assert.deepEqual([sample.before,sample.after,sample.roots,sample.heroes],[500,500,1,1]);
 const captured=result.steps[1].dom;
 assert.deepEqual([captured.roots,captured.heroes,captured.cards],[1,1,1]);
});

for(const [label,failed,counts] of [
 ['Home roots',[home,2,1,0],[2,1]],
 ['Featured roots',[home,1,2,0],[1,2]]
])test('J-02 captures duplicate '+label+' before a later good state',async t=>{
 const {result,index}=await homeBackJourney(t,[away,failed,[home,1,1,500]]);
 assert.equal(result.status,'fail');
 assert.match(result.error,/duplicate home\/hero roots/);
 assert.equal(index,1);
 const [sample]=result.dom;
 assert.deepEqual([sample.roots,sample.heroes],counts);
 assert.equal(sample.timedOut,false);
});

for(const [label,failed,error] of [
 ['hidden Home',[home,1,1,500,true],/did not return to the visible Home/],
 ['different route',['#/movies',1,1,500],/did not return to the visible Home/],
 ['missing scroll',[home,1,1,0],/home scroll not restored/]
])test('J-02 records its last sample after the 20-second bound with '+label,async t=>{
 const {result,now}=await homeBackJourney(t,[away,failed]);
 assert.equal(result.status,'fail');
 assert.match(result.error,error);
 assert.equal(now,20000);
 const [sample]=result.dom;
 assert.deepEqual([sample.hash,sample.roots,sample.heroes,sample.after],failed.slice(0,4));
 assert.equal(sample.timedOut,true);
});

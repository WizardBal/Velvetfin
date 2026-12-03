const {test}=require('node:test'),assert=require('node:assert/strict');
const {runtime}=require('../../tools/dom_runtime.cjs');
const gate=()=>{let resolve;const promise=new Promise(done=>{resolve=done;});return {promise,resolve};};

async function partialBrowse(t,response){
 const f=await runtime(t,{home:true,config:{rows:[]},response});
 f.Browse.open('continue');await f.flush();
 assert(f.Browse.state.all._mqPartial,'the initial feed contains the available source');
 return f;
}

for(const change of ['route','account'])test('late Continue Watching retry cannot publish into the '+change+' owner',async t=>{
 const pending=gate();let retry=false;
 const f=await partialBrowse(t,route=>{
  if(route==='Shows/NextUp'){if(!retry)throw Error('offline');return pending.promise;}
 });
 const old=f.Browse.node;retry=true;await f.advance(30000);await f.flush();
 if(change==='route'){
  f.Browse.open('latestMovies');await f.flush();
  const current=f.Browse.node,ids=Array.from(current._ui.grid.querySelectorAll('[data-id]'),x=>x.dataset.id);
  pending.resolve({Items:[{Id:'late-private-episode',Name:'Late private episode',Type:'Episode',SeriesId:'late-show'}]});await f.flush();
  assert.equal(f.Browse.node,current);assert.deepEqual(Array.from(current._ui.grid.querySelectorAll('[data-id]'),x=>x.dataset.id),ids);
  assert(!current.textContent.includes('Late private episode'));assert(!old.isConnected);
 }else{
  f.setUser('other');pending.resolve({Items:[{Id:'late-private-episode',Name:'Late private episode',Type:'Episode',SeriesId:'late-show'}]});await f.flush();
  assert(!f.document.body.textContent.includes('Late private episode'));
 }
});

test('partial Continue Watching retries retain available cards and focus, then stop after closing',async t=>{
 let nextUpReads=0;
 const f=await partialBrowse(t,route=>{
  if(route==='Shows/NextUp'){nextUpReads++;throw Error('offline');}
 });
 const grid=f.Browse.node._ui.grid,button=grid.querySelector('.mqh-hit');assert(button);
 const id=button.closest('[data-id]').dataset.id;button.focus();
 const initialReads=nextUpReads;await f.advance(30000);await f.flush();
 assert.equal(nextUpReads,initialReads+1);assert(f.Browse.state.all._mqPartial);
 assert(grid.querySelector('[data-id="'+id+'"]'));assert.equal(f.document.activeElement.closest('[data-id]')?.dataset.id,id);
 f.Browse.close();const atClose=nextUpReads;await f.advance(60000);await f.flush();
 assert.equal(nextUpReads,atClose,'closing the feed cancels its future retry');
});

function pointer(f,target,type){
 const event=new f.w.Event(type,{bubbles:true,cancelable:true});
 Object.assign(event,{pointerType:'touch',pointerId:7,isPrimary:true,clientX:30,clientY:30});target.dispatchEvent(event);
}

test('retiring an older Home root does not interrupt a touch on the active root',async t=>{
 const f=await runtime(t,{home:true,config:{rows:['continue']}}),rootA=f.Home.root,pageA=rootA.closest('#indexPage');
 pageA.classList.add('hide');
 const pageB=f.el('div',{id:'indexPage',class:'page'}),tabB=f.el('div',{id:'homeTab'});pageB.append(tabB);f.document.body.append(pageB);
 await f.Home.show(pageB);await f.flush();
 const rootB=f.Home.root,card=rootB.querySelector('.mqh-card[data-id]:not(.mqh-card--library)'),art=card.querySelector('.mqh-art');
 pointer(f,art,'pointerdown');f.Home.unmount(rootA.parentElement);pointer(f,art,'pointerup');
 const click=new f.w.MouseEvent('click',{bubbles:true,cancelable:true,detail:1});art.dispatchEvent(click);
 assert(click.defaultPrevented);assert.equal(f.Pop.root,rootB);assert.equal(f.Pop.card,card);assert(f.Pop.node?.isConnected);
 f.Pop.dismissTouch();assert.equal(f.document.activeElement,art.closest('button, a, [tabindex]'));
});

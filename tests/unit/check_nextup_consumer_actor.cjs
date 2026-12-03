'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {runtime}=require('../../tools/dom_runtime.cjs');
const {within}=require('../../tools/test_support.cjs');
function change(f,kind){if(kind==='user')f.setUser('other');else if(kind==='client')f.w.ApiClient={...f.client};else if(kind==='signout')f.setUser(null);}
for(const consumer of ['Featured','hover preview'])for(const kind of ['user','client','signout','unchanged'])test('VF-0024 '+consumer+' NextUp consumer owns its promise boundary after '+kind,async t=>{
 const f=await runtime(t),oldEpisode={...f.episode,Id:'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',Name:'Previous actor episode',UserData:{IsFavorite:false,Played:true,PlaybackPositionTicks:600000000}},steps=[];
 const nativeGetJSON=f.client.getJSON;let release;const envelope=new Promise(resolve=>release=resolve);
 f.client.getJSON=url=>new URL(url).pathname==='/Shows/NextUp'?envelope:nativeGetJSON(url);
 const realNextUp=f.Data.nextUpFor.bind(f.Data);let completed,currentButton,currentEpisode;
 // Keep the actual production loader and its real native Promise. This earlier
 // reaction models an authentication notification already queued when the
 // successful old DTO becomes available, before the UI's following reaction.
 f.Data.nextUpFor=function(...args){const promise=realNextUp(...args);promise.then(ep=>{
  completed=ep;steps.push('real loader resolved');assert.equal(f.Data.scope().uid,'viewer','loader ownership check ran before the account transition');
  if(kind!=='unchanged'){
   change(f,kind);steps.push('native authentication microtask');
   currentEpisode={...oldEpisode,Name:'Current actor episode',UserData:{IsFavorite:true,Played:false,PlaybackPositionTicks:0}};
   currentButton=f.favButton(currentEpisode,'current-actor');f.document.body.append(currentButton);f.UserState.set(currentEpisode,{IsFavorite:true});f.Items.set(currentEpisode.Id,currentEpisode);
  }
 });return promise;};
 let node;
 if(consumer==='Featured'){const root=f.document.createElement('div');f.document.body.append(root);const hero=new f.Hero(root);t.after(()=>hero.destroy());node=hero.slide(f.series[0],0);hero.stage.append(node);root.append(hero.node);}
 else{node=f.Pop.build(f.series[0]);f.document.body.append(node);}
 const play=node.querySelector(consumer==='Featured'?'.mqh-btn--play':'.mqh-icon--play');assert(play);const originalId=play.getAttribute('data-id');release({Items:[oldEpisode]});await f.flush();
 assert.equal(completed,oldEpisode,'the real loader returned a valid old actor DTO; this does not test a pre-loader guard');assert.equal(steps[0],'real loader resolved');
 if(kind==='unchanged'){assert.equal(play.getAttribute('data-id'),oldEpisode.Id);assert.equal(f.Items.get(oldEpisode.Id),oldEpisode);assert.match(play.getAttribute('aria-label')||play.textContent,/S1/);}
 else{assert.equal(steps[1],'native authentication microtask');assert.equal(f.Items.get(oldEpisode.Id),currentEpisode,'old completion must not replace the new actor cache; observed='+JSON.stringify({cachedName:f.Items.get(oldEpisode.Id)?.Name,currentFavorite:currentButton.getAttribute('aria-pressed'),optimisticState:f.UserState.values.get(oldEpisode.Id)||null,shortcutId:play.getAttribute('data-id')}));if(kind==='signout'){assert.equal(currentButton.getAttribute('aria-pressed'),null,'signed-out state must remain unknown');assert.equal(f.UserState.values.has(oldEpisode.Id),false,'signed-out controls cannot publish user state');}else{assert.equal(currentButton.getAttribute('aria-pressed'),'true','old UserData must not repaint current actor controls');assert.equal(f.UserState.values.get(oldEpisode.Id).patch.IsFavorite,true,'old completion must not consume the new actor optimistic state');}assert.equal(play.getAttribute('data-id'),originalId,'obsolete UI shortcut must not receive the previous actor episode');}
});

for(const stage of ['native response','membership verification','playback callback'])test('M-4 closing a Series preview retires its '+stage,async t=>{
 const f=await runtime(t,{home:true}),series=f.series[0];
 const card=f.buildCard(series,'landscape');f.Home.root.append(card);f.Pop.root=f.Home.root;
 const episode={...f.episode,Id:'retired-preview-episode',SeriesId:series.Id};
 let enter,release;const entered=new Promise(resolve=>{enter=resolve;}),held=new Promise(resolve=>{release=resolve;});
 const native=f.client.getJSON,verify=f.Visibility.verified,read=f.Data.nextUpFor;
 let verified=0,result,settled=false,first=true,replacementSignal;
 f.client.getJSON=async function(url){
  if(new URL(url).pathname!=='/Shows/NextUp')return native.call(this,url);
  if(stage==='native response'&&first){enter();await held;}
  return {Items:[episode]};
 };
 f.Visibility.verified=async function(items,scope){
  if(items.includes(episode)){
   verified++;
   if(stage==='membership verification'&&first){enter();await held;}
  }
  return verify.call(this,items,scope);
 };
 f.Data.nextUpFor=function(...args){
  const pending=read.apply(this,args);
  if(first)pending.then(value=>{
   result=value;settled=true;
   if(stage==='playback callback'){f.Pop.close();enter();}
  });
  else replacementSignal=args[1];
  return pending;
 };
 const preview=f.Pop.show(card,series,false);assert(preview);
 const play=preview.querySelector('.mqh-icon--play');assert.equal(play.getAttribute('data-id'),series.Id);
 try{
  await within(entered,10000,'Waiting for '+stage);
  if(stage!=='playback callback')f.Pop.close();
  assert.equal(f.Pop.node,null);
  await f.flush();const stoppedBeforeDelivery=settled;
  first=false;release();await f.flush();
  assert.equal(play.getAttribute('data-id'),series.Id,'the closed preview keeps its original shortcut');
  assert.equal(f.Items.get(episode.Id),undefined,'a closed preview cannot write the episode into the cache');
  assert.equal(verified,stage==='native response'?0:1,'retirement skips follow-up membership work');
  assert.equal(stoppedBeforeDelivery,true,'the retired preview settles before the delayed response');
  assert.equal(result,stage==='playback callback'?episode:null);
  const replacement=f.Pop.show(card,series,false);assert(replacement);await f.flush();
  assert.equal(replacement.querySelector('.mqh-icon--play').getAttribute('data-id'),episode.Id,'a fresh preview can use Next Up');
  assert.equal(replacementSignal.aborted,true,'a settled lookup releases its lifetime link');
 }finally{release();f.Pop.close(true);}
});

for(const stage of ['carousel destruction','lineup replacement','lineup clearing'])test('M-4 Featured Next Up retires on '+stage,async t=>{
 const f=await runtime(t),series=f.series[0],episode={...f.episode,Id:'retired-featured-episode',SeriesId:series.Id};
 const root=f.document.createElement('div');f.document.body.append(root);
 const hero=new f.Hero(root);root.append(hero.node);t.after(()=>hero.destroy());
 let enter,release;const entered=new Promise(resolve=>{enter=resolve;}),held=new Promise(resolve=>{release=resolve;});
 const native=f.client.getJSON,verify=f.Visibility.verified,read=f.Data.nextUpFor;
 let verified=0,first=true,completed=false,result;
 f.client.getJSON=async function(url){
  if(new URL(url).pathname!=='/Shows/NextUp')return native.call(this,url);
  if(stage==='carousel destruction'&&first){enter();await held;}
  return {Items:[episode]};
 };
 f.Visibility.verified=async function(items,scope){
  if(items.includes(episode)){
   verified++;
   if(stage==='lineup replacement'&&first){enter();await held;}
  }
  return verify.call(this,items,scope);
 };
 f.Data.nextUpFor=function(...args){
  const pending=read.apply(this,args);
  if(first)pending.then(value=>{
   result=value;completed=true;
   if(stage==='lineup clearing'){hero.render([]);enter();}
  });
  return pending;
 };
 hero.render([series]);
 const play=hero.stage.querySelector('.mqh-btn--play');assert.equal(play.getAttribute('data-id'),series.Id);
 try{
  await within(entered,10000,'Waiting for '+stage);
  if(stage==='carousel destruction')hero.destroy();
  if(stage==='lineup replacement')hero.render([f.movies[0]]);
  await f.flush();const completedBeforeRelease=completed;
  first=false;release();await f.flush();
  assert.equal(play.getAttribute('data-id'),series.Id,'the retired slide keeps its original shortcut');
  assert.equal(f.Items.get(episode.Id),undefined,'a retired slide cannot cache its episode');
  assert.equal(verified,stage==='carousel destruction'?0:1);
  assert.equal(completedBeforeRelease,true,'retirement releases the original lookup before the held work');
  assert.equal(result,stage==='lineup clearing'?episode:null);
  const replacement=stage==='carousel destruction'?new f.Hero(root):hero;
  t.after(()=>replacement.destroy());root.append(replacement.node);
  replacement.render([series]);await f.flush();
  assert.equal(replacement.stage.querySelector('.mqh-btn--play').getAttribute('data-id'),episode.Id);
 }finally{release();}
});

test('M-4 a retired Featured slide cannot warm a new Next Up read',async t=>{
 const f=await runtime(t),root=f.document.createElement('div'),hero=new f.Hero(root),requests=[];
 t.after(()=>hero.destroy());f.document.body.append(root);root.append(hero.node);
 f.Data.nextUpFor=async id=>{requests.push(id);return null;};
 hero.render([f.movies[0],f.movies[1],f.series[0]]);
 const oldSlide=hero.stage.children[2];assert.deepEqual(requests,[]);
 hero.render([f.movies[2]]);
 oldSlide._warm();await f.flush();
 assert.deepEqual(requests,[],'a retired slide cannot start an episode lookup');
});

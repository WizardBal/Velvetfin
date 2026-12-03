'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {runtime}=require('../../tools/dom_runtime.cjs');
async function carousel(t,options){
 const f=await runtime(t,options),root=f.el('div');f.document.body.append(root);
 const hero=new f.Hero(root);root.append(hero.node);t.after(()=>hero.destroy());
 const next=[];f.Data.nextUpFor=async id=>{next.push(id);return f.episode;};
 hero.render(f.series.slice(0,6));await f.flush();return{...f,hero,next};
}
const artwork=node=>node.querySelector('.mqh-slide-art img').getAttribute('src');
// proves: VF-0458
test('cold Featured fetches artwork and episode actions for the active and next slides only',async t=>{
 const f=await carousel(t),slides=Array.from(f.hero.stage.children);
 assert.equal(f.hero.dots.children.length,6,'Every deliberate Featured choice remains available');
 assert.deepEqual(f.next,['show0','show1'],'Unseen series must not all request episode details during startup');
 assert(slides.slice(0,2).every(artwork));assert(slides.slice(2).every(node=>!artwork(node)));
 assert(slides.slice(0,2).every(node=>node.querySelector('.mqh-title-logo').getAttribute('src')));
 assert(slides.slice(2).every(node=>!node.querySelector('.mqh-title-logo').getAttribute('src')));
 assert(slides.slice(2).every(node=>!node.querySelector('source').getAttribute('srcset')));
});
test('a cold Featured logo owns no load listeners until its image request starts',async t=>{
 const registrations=new WeakMap();
 const f=await carousel(t,{beforeRun(window){
  const listeners=window.EventTarget.prototype,add=listeners.addEventListener;
  listeners.addEventListener=function(type,...args){
   if(this.classList?.contains('mqh-title-logo')&&(type==='load'||type==='error')){
    registrations.set(this,[...(registrations.get(this)||[]),type]);
   }
   return add.call(this,type,...args);
  };
 }});
 const logos=Array.from(f.hero.stage.querySelectorAll('.mqh-title-logo'));
 assert.deepEqual(logos.slice(0,2).map(image=>registrations.get(image)),[['load','error'],['load','error']]);
 assert(logos.slice(2).every(image=>!registrations.has(image)),'unrequested artwork must not retain listeners');
 f.hero.go(4);await f.flush();
 assert.deepEqual(registrations.get(logos[4]),['load','error']);
 assert.deepEqual(registrations.get(logos[5]),['load','error']);
 f.hero.go(0);f.hero.go(4);await f.flush();
 assert.deepEqual(registrations.get(logos[4]),['load','error']);
});
// proves: VF-0459
test('arbitrary Featured navigation warms the chosen and following slide once with real episode actions',async t=>{
 const f=await carousel(t);f.hero.go(4);await f.flush();
 assert.deepEqual(f.next,['show0','show1','show4','show5']);
 const chosen=f.hero.stage.children[4];assert(chosen.classList.contains('is-active'));assert(artwork(chosen));
 assert.equal(chosen.querySelector('.mqh-btn--play').getAttribute('data-id'),f.episode.Id);
 f.hero.go(4);f.hero.go(0);await f.flush();assert.equal(f.next.length,4,'Revisiting warmed slides must not repeat their metadata request');
 f.hero.go(-1);await f.flush();assert.equal(f.hero.index,5);assert.equal(f.next.length,4);
 f.hero.go(3);await f.flush();assert.deepEqual(f.next,['show0','show1','show4','show5','show3']);
});
// proves: VF-0024, VF-0458
test('an obsolete Featured instance cannot start deferred images or episode requests for another actor',async t=>{
 const f=await carousel(t),before=f.next.slice(),ambient=f.hero.ambient.style.getPropertyValue('--mqh-ambient');f.setUser('other');f.hero.go(4);await f.flush();
 f.hero.stage.children[4]._warm?.();await f.flush();
 assert.deepEqual(f.next,before);assert(!artwork(f.hero.stage.children[4]));assert(!artwork(f.hero.stage.children[5]));
 assert.equal(f.hero.ambient.style.getPropertyValue('--mqh-ambient'),ambient,'The obsolete instance must not request another old-account ambient image either');
});

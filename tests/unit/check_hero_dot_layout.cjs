'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {runtime}=require('../../tools/dom_runtime.cjs');
async function fixture(t){
 const f=await runtime(t,{config:{heroSeconds:3}}),reads=[];Object.defineProperty(f.w.HTMLElement.prototype,'offsetWidth',{configurable:true,get(){if(this.classList.contains('mqh-dot'))reads.push(this);return 44;}});
 const root=f.el('div');f.document.body.append(root);const hero=new f.Hero(root);root.append(hero.node);t.after(()=>hero.destroy());return{...f,hero,reads,items:f.movies.slice(0,3)};
}
test('B7 initial Featured dot activation does not synchronously flush layout',async t=>{const f=await fixture(t);f.hero.render(f.items);assert.equal(f.reads.length,0,'a freshly created active-dot animation needs no remove/read/readd restart');assert.equal(f.hero.dots.querySelector('[aria-selected="true"]'),f.hero.dots.children[0]);});
test('B7 changing the Featured dot starts its animation without an extra geometry read',async t=>{const f=await fixture(t);f.hero.render(f.items);f.reads.length=0;f.hero.go(1);assert.equal(f.reads.length,0,'a previously inactive dot starts naturally when activated');assert.equal(f.hero.index,1);assert.equal(f.hero.dots.children[0].getAttribute('aria-selected'),'false');assert.equal(f.hero.dots.children[1].getAttribute('aria-selected'),'true');});
test('B7 reselecting the already active Featured dot preserves the single animation restart flush',async t=>{const f=await fixture(t);f.hero.render(f.items);f.reads.length=0;f.hero.go(0);assert.equal(f.reads.length,1,'reselection must restart the existing fill animation');assert.equal(f.reads[0],f.hero.dots.children[0]);assert.equal(f.hero.index,0);});

test('B7 a fresh Featured strip selects its first dot without measuring the strip', async t => {
 const { hero, items } = await fixture(t);
 let reads = 0;
 const scrolls = [];
 hero.dots.getBoundingClientRect = () => { reads++; return { left: 0, right: 88, width: 88 }; };
 hero.dots.scrollBy = options => { scrolls.push(options.left); };

 hero.render(items);
 assert.equal(reads, 0);
 assert.equal(hero.dots.children[0].getAttribute('aria-selected'), 'true');

 const last = hero.dots.lastElementChild;
 last.getBoundingClientRect = () => ({ left: 88, right: 132, width: 44 });
 hero.go(2);
 assert.equal(reads, 1);
 assert.deepEqual(scrolls, [44]);
 assert.equal(last.getAttribute('aria-selected'), 'true');

 hero.render(items);
 assert.equal(reads, 2, 'replacing a used strip still reveals its first dot');
 assert.equal(hero.dots.children[0].getAttribute('aria-selected'), 'true');
});

test('Featured pause uses keyboard focus only when the caller omits the focus argument',async t=>{
 const f=await fixture(t);
 f.hero.render(f.items);
 const dot=f.hero.dots.querySelector('button');
 dot.focus();
 assert.equal(f.document.activeElement,dot);
 assert(dot.matches(':focus-visible'));
 assert.equal(f.hero.shouldPause(),true);
 assert.equal(f.hero.shouldPause(undefined),false);
 assert.equal(f.hero.shouldPause(null),false);
});

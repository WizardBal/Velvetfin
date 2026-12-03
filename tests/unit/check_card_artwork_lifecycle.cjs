/* Native ownership regressions for L-10; the last test counts real browser requests. */
const {test}=require('node:test'),assert=require('node:assert/strict');
const {runtime}=require('../../tools/dom_runtime.cjs');

async function fixture(t){
 const f=await runtime(t),page=f.document.createElement('section');
 page.id='moviesPage';page.className='libraryPage';f.document.body.append(page);f.w.location.hash='#/movies?topParentId=movies&mqClassic=1';
 page.innerHTML='<div class="card" data-type="Movie"><div class="cardContent"><div class="cardImageContainer"><img loading="eager"></div></div></div>';
 const image=page.querySelector('img'),card=page.querySelector('.card');
 const src='/Items/lifecycle/Images/Primary?fillWidth=300&tag=original',srcset='/Items/lifecycle/Images/Primary?fillWidth=600&tag=original 2x';
 image.setAttribute('src',src);image.setAttribute('srcset',srcset);
 f.LibraryHover.prepare(page);await f.flush();
 return {...f,page,image,card,src,srcset};
}

test('a detached image keeps its source and still shows artwork if reinserted after theme shutdown',async t=>{
 const f=await fixture(t),rewritten=f.image.getAttribute('src'),rewrittenSet=f.image.getAttribute('srcset');assert(rewritten.includes('maxWidth=300'));
 const roots=[],observe=f.w.MutationObserver.prototype.observe;
 f.w.MutationObserver.prototype.observe=function(root,options){roots.push(root);return observe.call(this,root,options);};
 // Restoring a detached image would start a request nobody sees (L-10).
 f.card.remove();await f.flush();
 assert.equal(f.image.getAttribute('src'),rewritten);assert.equal(f.image.getAttribute('srcset'),rewrittenSet);
 f.Prefs.values.theme='off';f.LibraryHover.refresh();assert.equal(f.page._mqCardArtwork,null);
 f.page.append(f.card);await f.flush();
 assert.equal(f.image.getAttribute('src'),rewritten);assert.equal(f.image.getAttribute('srcset'),rewrittenSet);
 assert.equal(f.image.getAttribute('loading'),'eager');
 assert.equal(roots.length,0,'detachment must not install a persistent document observer');
});

test('a detached image reused by native code keeps both new sources across account retirement',async t=>{
 const f=await fixture(t),next='/Items/new-owner/Images/Thumb?fillWidth=450&tag=native',nextSet='/Items/new-owner/Images/Thumb?fillWidth=900&tag=native 2x';
 f.card.remove();f.image.setAttribute('src',next);f.image.setAttribute('srcset',nextSet);f.setUser('next-account');await f.flush();
 assert.equal(f.page._mqCardArtwork,null);assert.equal(f.image.getAttribute('src'),next);assert.equal(f.image.getAttribute('srcset'),nextSet);
 f.page.append(f.card);await f.flush();
 assert.equal(f.image.getAttribute('src'),next);assert.equal(f.image.getAttribute('srcset'),nextSet);assert.equal(f.image.getAttribute('loading'),'eager');
});

test('detached-page shutdown writes no image source and keeps one native code changed',async t=>{
 const f=await fixture(t),next='/Items/native/Images/Thumb?fillWidth=700',rewritten=f.image.getAttribute('src');
 f.page.remove();f.image.setAttribute('srcset',next+' 2x');f.LibraryHover.stopArtwork(f.page);
 assert.equal(f.image.getAttribute('src'),rewritten);assert.equal(f.image.getAttribute('srcset'),next+' 2x');
 f.Prefs.values.theme='off';f.document.body.append(f.page);await f.flush();
 assert.equal(f.image.getAttribute('src'),rewritten);assert.equal(f.image.getAttribute('srcset'),next+' 2x');assert.equal(f.image.getAttribute('loading'),'eager');
});

test('detached cleanup never rewrites sources and a different-item native reuse is rewritten once on insertion',async t=>{
 const f=await fixture(t),normalized={src:f.image.getAttribute('src'),srcset:f.image.getAttribute('srcset')},writes=[];
 const set=f.image.setAttribute.bind(f.image);f.image.setAttribute=(key,value)=>{writes.push({key,value});return set(key,value);};
 f.card.remove();await f.flush();assert.deepEqual({src:f.image.getAttribute('src'),srcset:f.image.getAttribute('srcset')},normalized);assert.deepEqual(writes,[]);
 const next='/Items/different/Images/Primary?fillWidth=450',nextSet='/Items/different/Images/Primary?fillWidth=900 2x';
 f.image.setAttribute('src',next);f.image.setAttribute('srcset',nextSet);await f.flush();
 assert.equal(f.image.getAttribute('src'),next);assert.equal(f.image.getAttribute('srcset'),nextSet);assert.equal(writes.filter(row=>row.value.includes('maxWidth=')).length,0,'detached native mutation cannot be rewritten');
 f.page.append(f.card);await f.flush();assert.equal(f.card.querySelector('img'),f.image);assert(f.image.getAttribute('src').includes('/Items/different/'));assert(f.image.getAttribute('src').includes('maxWidth=450'));assert(f.image.getAttribute('srcset').includes('maxWidth=900'));
 assert.equal(writes.filter(row=>row.key==='src'&&row.value.includes('maxWidth=')).length,1);assert.equal(writes.filter(row=>row.key==='srcset'&&row.value.includes('maxWidth=')).length,1);
 f.LibraryHover.stopArtwork(f.page);assert.equal(f.image.getAttribute('src'),next);assert.equal(f.image.getAttribute('srcset'),nextSet);assert.equal(f.image.getAttribute('loading'),'eager');
});


test('real browsers: detached cards request nothing and each new source costs one rewrite',{timeout:120000},()=>{
 const run=require('node:child_process').spawnSync(process.execPath,[require('node:path').join(__dirname,'../../tools/browser/card-artwork-lifecycle.cjs')],{encoding:'utf8',timeout:110000});
 assert.equal(run.status,0,run.stdout+run.stderr);
});

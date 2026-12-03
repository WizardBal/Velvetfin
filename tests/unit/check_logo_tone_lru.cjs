const {test}=require('node:test'),assert=require('node:assert/strict');
const {runtime}=require('../../tools/dom_runtime.cjs');

test('logo tone keeps at most 500 entries and refreshes hits from images and backgrounds',async t=>{
 const f=await runtime(t);let draws=0;
 f.w.HTMLCanvasElement.prototype.getContext=()=>({drawImage(){draws++;},getImageData:()=>({data:[0,0,0,255]})});
 const image=f.document.createElement('img');
 const check=i=>{image.src='/lru-'+i;return f.LogoTone.check(image);};
 for(let i=0;i<500;i++)check(i);
 assert.equal(f.LogoTone.cache.size,500);
 check(0);
 const logo=f.document.querySelector('.detailLogo');logo.style.backgroundImage='url("/lru-1")';f.LogoTone.background(logo);
 assert(logo.classList.contains('mq-logo-dark'));
 check(500);
 assert(f.LogoTone.cache.has(new URL('/lru-0',f.w.location.href).href));
 assert(f.LogoTone.cache.has(new URL('/lru-1',f.w.location.href).href));
 assert(!f.LogoTone.cache.has(new URL('/lru-2',f.w.location.href).href));
 assert.equal(draws,501);
 for(let i=501;i<2000;i++){check(i);assert(f.LogoTone.cache.size<=500);}
 assert.equal(f.LogoTone.cache.size,500);
 const before=draws;check(2);assert.equal(draws,before+1);assert.equal(f.LogoTone.cache.size,500);
});

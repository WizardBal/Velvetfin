const {test}=require('node:test'),assert=require('node:assert/strict');
const {runtime}=require('../../tools/dom_runtime.cjs');
test('details background logos use the existing dark-logo measurement and keep white logos unchanged',async t=>{
 const f=await runtime(t),images=[];f.w.Image=class{constructor(){const image=f.document.createElement('img');images.push(image);return image;}};
 const logo=f.document.querySelector('.detailLogo');let pixels=[0,0,0,255];f.w.HTMLCanvasElement.prototype.getContext=()=>({drawImage(){},getImageData:()=>({data:pixels})});
 f.LogoTone.background(null);logo.style.backgroundImage='url("/black-logo.png")';f.LogoTone.background(logo);f.LogoTone.background(logo);assert.equal(images.length,1);images[0].onload();assert(logo.classList.contains('mq-logo-dark'));
 logo.classList.remove('mq-logo-dark');f.LogoTone.background(logo);assert(logo.classList.contains('mq-logo-dark'));assert.equal(images.length,1);
 pixels=[255,255,255,255];logo.style.backgroundImage='url("/white-logo.png")';f.LogoTone.background(logo);images[1].onload();assert(!logo.classList.contains('mq-logo-dark'));
 logo.style.backgroundImage='none';f.LogoTone.background(logo);assert(!logo.classList.contains('mq-logo-dark'));
 logo.style.backgroundImage='url("https://other.test/logo.png")';f.LogoTone.background(logo);assert.equal(images.length,2);
});
test('stale, detached and failed logo loads cannot recolour the next details title',async t=>{
 const f=await runtime(t),images=[];f.w.Image=class{constructor(){const image=f.document.createElement('img');images.push(image);return image;}};
 f.w.HTMLCanvasElement.prototype.getContext=()=>({drawImage(){},getImageData:()=>({data:[0,0,0,255]})});
 const logo=f.document.querySelector('.detailLogo');logo.style.backgroundImage='url("/first.png")';f.LogoTone.background(logo);
 const lateLoad=images[0].onload,lateError=images[0].onerror;
 logo.style.backgroundImage='url("/second.png")';f.LogoTone.background(logo);
 assert.equal(images[0].onload,null);assert.equal(images[0].onerror,null);assert(!images[0].hasAttribute('src'));
 lateLoad();lateError();assert(!logo.classList.contains('mq-logo-dark'));assert(logo._mqLogoSrc.endsWith('/second.png'));
 images[1].onerror();assert.equal(logo._mqLogoSrc,null);f.LogoTone.background(logo);assert.equal(images.length,3);logo.remove();images[2].onload();assert(!logo.classList.contains('mq-logo-dark'));
});

test('cached and removed backgrounds end replaced logo reads',async t=>{
 const f=await runtime(t),images=[];
 f.w.Image=class{constructor(){const image=f.document.createElement('img');images.push(image);return image;}};
 const logo=f.document.querySelector('.detailLogo');
 const retired=new f.w.AbortController();retired.abort();
 logo.style.backgroundImage='url("/loading.png")';
 f.LogoTone.background(logo,retired.signal);
 assert.equal(images.length,0,'a retired owner does not start image analysis');
 f.LogoTone.background(logo);

 f.LogoTone.cache.set(new URL('/cached.png',f.w.location.href).href,true);
 logo.style.backgroundImage='url("/cached.png")';
 f.LogoTone.background(logo);
 assert.equal(images.length,1);
 assert.equal(images[0].onload,null,'a cached replacement releases the older image');
 assert(logo.classList.contains('mq-logo-dark'));

 logo.style.backgroundImage='url("/removed.png")';
 f.LogoTone.background(logo);
 logo.style.backgroundImage='none';
 f.LogoTone.background(logo);
 assert.equal(images[1].onload,null,'removing the background releases the current image');
 assert.equal(logo._mqLogoSrc,null);
 assert(!logo.classList.contains('mq-logo-dark'));
});

test('M-4 a hidden but retained Details view releases its pending logo read',async t=>{
 const f=await runtime(t),images=[];
 f.w.Image=class{constructor(){const image=f.document.createElement('img');images.push(image);return image;}};
 let samples=0;
 f.w.HTMLCanvasElement.prototype.getContext=()=>({drawImage(){samples++;},getImageData:()=>({data:[0,0,0,255]})});
 const page=f.document.getElementById('itemDetailPage'),logo=page.querySelector('.detailLogo'),item=f.movies[0];
 logo.style.backgroundImage='url("/retained.png")';
 f.Details.prepare(page,{id:item.Id});f.Details.apply(item);
 assert.equal(images.length,1);
 const late=images[0].onload;
 f.Details.hide(page);
 assert(page.isConnected&&logo.isConnected,'Jellyfin retains the original DOM');
 assert.equal(images[0].onload,null,'hiding Details releases its pending load handler');
 assert.equal(images[0].onerror,null);
 assert.equal(images[0].hasAttribute('src'),false,'only the analysis image is cancelled');
 assert.match(logo.style.backgroundImage,/retained\.png/);
 late();
 assert.equal(samples,0);
 assert(!logo.classList.contains('mq-logo-dark'));

 logo.style.backgroundImage='url("/hidden-update.png")';
 await f.flush();
 assert.equal(images.length,1,'native edits on the retained hidden page do not restart analysis');
 logo.style.backgroundImage='url("/retained.png")';

 f.Details.prepare(page,{id:item.Id});f.Details.apply(item);
 assert.equal(images.length,2,'reopening the same retained logo starts fresh analysis');
 images[1].onload();
 assert.equal(samples,1);
 assert(logo.classList.contains('mq-logo-dark'));
 assert.equal(images[1].onload,null,'completed analysis releases its handlers too');
});

test('M-4 a replaced Details background loses the previous logo filter while the new image loads', async t => {
    const f = await runtime(t), images = [];
    f.w.Image = class {
        constructor() {
            const image = f.document.createElement('img');
            images.push(image);
            return image;
        }
    };
    let pixels = [0, 0, 0, 255];
    f.w.HTMLCanvasElement.prototype.getContext = () => ({
        drawImage() {},
        getImageData: () => ({ data: pixels })
    });
    const logo = f.document.querySelector('.detailLogo');
    logo.style.backgroundImage = 'url("/initial-dark-logo.png")';
    f.LogoTone.background(logo);
    images[0].onload();
    assert(logo.classList.contains('mq-logo-dark'));

    logo.style.backgroundImage = 'url("/replacement-light-logo.png")';
    f.LogoTone.background(logo);
    assert.equal(images.length, 2);
    assert(!logo.classList.contains('mq-logo-dark'), 'the old tone cannot filter a replacement while it loads');

    pixels = [255, 255, 255, 255];
    images[1].onload();
    assert(!logo.classList.contains('mq-logo-dark'));
    assert.equal(f.LogoTone.cache.get(new URL('/replacement-light-logo.png', f.w.location.href).href), false);

    logo.style.backgroundImage = 'url("/initial-dark-logo.png")';
    f.LogoTone.background(logo);
    assert(logo.classList.contains('mq-logo-dark'), 'the known dark logo still gets its filter immediately');
    assert.equal(images.length, 2, 'returning to cached artwork does not allocate a sampler');
});

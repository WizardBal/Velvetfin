/* Run with node tests/browser/home-portrait-preview.cjs (requires Playwright Chromium). */
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '../..');
process.env.PLAYWRIGHT_BROWSERS_PATH = path.join(root, '.test-results/playwright-browsers');
const { chromium } = require('../../tools/test-deps/node_modules/playwright');
const { assetPath } = require('../../tools/test_assets.cjs');
const { injectRuntimeExports } = require('../../tools/source-fixture.cjs');

async function main() {
    const browser = await chromium.launch({headless: true});
    try {
        const page = await browser.newPage({viewport: {width: 1200, height: 900}});
        const errors = [];
        page.on('pageerror', e => errors.push(String(e)));
        await page.route('**/*', route => {
            if (new URL(route.request().url()).origin !== 'https://preview.test') return route.abort();
            if (new URL(route.request().url()).pathname === '/web/') return route.fulfill({contentType:'text/html', body:'<!doctype html><html class="layout-desktop"><head><script id="velvetfin-config" type="application/json">{"home":true,"theme":true}</script></head><body></body></html>'});
            return route.fulfill({contentType:'image/svg+xml', body:'<svg xmlns="http://www.w3.org/2000/svg" width="100" height="150"><rect width="100" height="150" fill="red"/></svg>'});
        });
        await page.goto('https://preview.test/web/#/home');
        for (const css of ['tools/fixtures/jellyfin/card.css', 'plugin/src/Jellyfin.Plugin.Velvetfin/Assets/theme-core.css', 'plugin/src/Jellyfin.Plugin.Velvetfin/Assets/home.css'])
            await page.addStyleTag({content: fs.readFileSync(path.join(root, css), 'utf8')});
        await page.addStyleTag({content: `
            body { margin: 0; } #home { position: relative; width: 100%; height: 800px; --mqh-side: 0px; }
            #home .fixture { position: absolute; top: 90px; width: 160px; }
            #first { left: 40px; } #last { right: 40px; } #grid { left: 400px; } #horizontal { left: 650px; }
            #home .mqh-card { width: 160px; } #home .mqh-hit { display: block; }
            #home .mqh-meta-line { height: 35px; position: relative; z-index: 1; }
            .mqh-pop { animation: none !important; }
        `});
        await page.evaluate(() => { window.ApiClient = {serverId:()=> 'server', getCurrentUserId:()=> 'viewer', getUrl:p=>'https://preview.test/'+p, getItem:async(uid,id)=>id==='episode'?{Id:id,UserData:{IsFavorite:false,Played:false,PlaybackPositionTicks:50}}:null}; });
        let source = fs.readFileSync(assetPath('velvetfin.js',__filename), 'utf8');
        source = injectRuntimeExports(source, 'window.previewTest={Pop,LibraryHover,Prefs};', {truncate:true});
        await page.addScriptTag({content: fs.readFileSync(assetPath('preview.js',__filename), 'utf8')});
        await page.addScriptTag({content: source});
        await page.evaluate(() => {
            const card = (id, wrapper) => `<div id="${id}" class="fixture ${wrapper}"><div class="mqh-card" data-id="${id}"><a class="mqh-hit" href="#art"><div class="mqh-art"></div></a><div class="mqh-meta-line"><a href="#title">${id} title</a></div></div></div>`;
            document.body.insertAdjacentHTML('beforeend', `<main id="home">${card('first','mqh-row--poster')}${card('last','mqh-row--poster')}${card('grid','mqh-grid--poster')}${card('horizontal','mqh-row--landscape')}</main>`);
            const p=window.previewTest; p.Prefs.values=p.Prefs.blank(); p.Prefs.unconfirmed=false; p.Pop.attach(document.querySelector('#home'));
            window.titleClicks=0; document.querySelectorAll('.mqh-meta-line a').forEach(a=>a.addEventListener('click',e=>{e.preventDefault();window.titleClicks++;}));
            window.fixtureItem={Id:'episode',Type:'Episode',Name:'Episode title',SeriesName:'Series',ServerId:'server',ImageTags:{Primary:'poster'},BackdropImageTags:['backdrop'],UserData:{PlaybackPositionTicks:50},RunTimeTicks:100,Overview:'A description',Genres:['Drama']};
            window.showFixture = id => p.Pop.show(document.querySelector('#'+id+' .mqh-card'), window.fixtureItem, false);
        });
        async function open(id) {
            await page.locator(`#${id} .mqh-art`).hover();
            await page.evaluate(id=>window.showFixture(id), id);
            await page.waitForSelector('.mqh-pop:not(.is-leaving)');
            await page.waitForTimeout(320); // Allow the source hover transform to settle.
        }
        async function geometry(id) {
            return page.evaluate(id=>{
                const box=n=>{const r=n.getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height};};
                const source=document.querySelector('#'+id+' .mqh-art'), pop=window.previewTest.Pop.node, art=pop.querySelector('.mqh-art');
                return {source:box(source), pop:box(pop), art:box(art), opacity:getComputedStyle(source).opacity, ratio:box(art).height/box(art).width};
            },id);
        }
        for (const id of ['first','last','grid']) {
            await open(id);
            const g=await geometry(id);
            assert.equal(g.opacity,'0',`${id}: source artwork is hidden`);
            assert(Math.abs(g.ratio-1.5)<0.02,`${id}: portrait aspect ratio`);
            assert(g.art.left<=g.source.left && g.art.right>=g.source.right,`${id}: enlarged artwork covers source horizontally`);
            assert(g.art.width>g.source.width,`${id}: artwork expands like library preview`);
            assert(g.pop.left>=7 && g.pop.right<=1193,`${id}: preview fits viewport`);
            const layout=await page.locator('.mqh-pop').evaluate(n=>{const a=n.querySelector('.mqh-pop-art').getBoundingClientRect(),b=n.querySelector('.mqh-pop-body').getBoundingClientRect();return {artWidth:a.width,popWidth:n.getBoundingClientRect().width,artBottom:a.bottom,bodyTop:b.top};});
            assert(Math.abs(layout.artWidth-layout.popWidth)<2 && Math.abs(layout.artBottom-layout.bodyTop)<2,`${id}: full-width portrait with details below`);
            assert(await page.locator('.mqh-pop [data-action="resume"]').count(),'Continue Watching retains resume');
            assert(await page.locator('.mqh-pop .mqh-bar').count(),'Continue Watching retains progress');
            assert((await page.locator('.mqh-pop .mqh-pop-title').innerText()).includes('Episode title'));
            // Moving from the source into the popup and its controls must keep it alive.
            await page.locator('.mqh-pop .mqh-pop-actions button').first().hover();
            await page.waitForTimeout(180);
            assert(await page.evaluate(()=>!!window.previewTest.Pop.node),'pointer transition keeps preview open');
            const title=page.locator(`#${id} .mqh-meta-line a`);
            const titleBox=await title.boundingBox();
            // F-04: the enlarged card covers its own title, and the way to its buttons crosses that spot.
            await page.mouse.move(titleBox.x+titleBox.width/2,titleBox.y+titleBox.height/2);
            await page.waitForTimeout(250);
            assert(await page.evaluate(()=>!!window.previewTest.Pop.node),'the preview must stay open over the title it covers');
            await page.mouse.move(1,1);
            await page.waitForFunction(()=>!window.previewTest.Pop.node);
            await page.waitForTimeout(200);
            assert.equal(await page.locator(`#${id} .mqh-art`).evaluate(n=>getComputedStyle(n).opacity),'1','source restores on close');
            await title.click();
        }
        assert.equal(await page.evaluate(()=>window.titleClicks),3,'source title stays clickable');
        await open('first');
        await page.evaluate(()=>{const p=window.previewTest.Pop; p.close(); window.showFixture('first');});
        await page.waitForTimeout(220);
        assert.equal(await page.locator('#first .mqh-art').evaluate(n=>getComputedStyle(n).opacity),'0','old exit timer cannot reveal artwork under reopened preview');
        await page.evaluate(()=>window.previewTest.Pop.close(true));
        assert.equal(await page.locator('#first .mqh-art').evaluate(n=>getComputedStyle(n).opacity),'1');
        await open('horizontal');
        const landscape=await geometry('horizontal');
        assert(Math.abs(landscape.ratio-9/16)<0.02,'horizontal Home preview remains landscape');
        assert.equal(landscape.opacity,'1','horizontal source is unchanged');
        await page.evaluate(()=>window.previewTest.Pop.close(true));
        // Native library preview still uses its poster and portrait dimensions.
        const native=await page.evaluate(()=>{const r=window.previewTest;const home=r.Pop.build(window.fixtureItem,null,true),n=r.Pop.build(window.fixtureItem,document.createElement('div'));home.classList.add('mqh-pop--portrait');n.classList.add('mqh-pop--library');for(const p of [home,n]){p.style.width='330px';document.body.append(p);}const dimensions=p=>{const a=p.querySelector('.mqh-art').getBoundingClientRect(),body=p.querySelector('.mqh-pop-body').getBoundingClientRect();return {width:a.width,height:a.height,bodyWidth:body.width,bodyTop:body.top-a.bottom};};const result={home:dimensions(home),native:dimensions(n),src:n.querySelector('.mqh-art img').getAttribute('src')};home.remove();n.remove();return result;});
        assert.deepEqual(native.home,native.native,'Home and library have matching portrait and details geometry');
        assert(native.src.includes('/Images/Primary'));
        await page.setViewportSize({width: 360, height: 300});
        await page.evaluate(()=>{document.querySelector('#first').style.top='20px';document.querySelector('#first').style.left='20px';});
        await open('first');
        const short=await geometry('first');
        assert(short.pop.left>=0 && short.pop.right<=360 && short.pop.top>=0 && short.pop.bottom<=300,'short viewport contains preview');
        assert(short.ratio>1.48 && short.ratio<1.52,'short viewport retains portrait artwork; preview scrolls');
        const popup=page.locator('.mqh-pop:not(.is-leaving)');
        const scrollBefore=await popup.evaluate(n=>({top:n.scrollTop,client:n.clientHeight,content:n.scrollHeight}));
        assert(scrollBefore.content>scrollBefore.client,'short preview has internal overflow');
        await page.mouse.move(short.pop.right-15,short.pop.top+40);
        await page.mouse.wheel(0,1000);
        await page.waitForFunction(()=>window.previewTest.Pop.node && window.previewTest.Pop.node.scrollTop>0);
        assert(await page.evaluate(()=>!!window.previewTest.Pop.node),'internal scrolling keeps preview open');
        const control=popup.locator('[data-action="resume"]');
        await control.evaluate(n=>{window.resumeClicks=0;n.addEventListener('click',()=>window.resumeClicks++);});
        const hit=await control.evaluate(n=>{const r=n.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2,el=document.elementFromPoint(x,y);return {x,y,hit:el===n||n.contains(el)};});
        assert(hit.y>0 && hit.y<300 && hit.hit,'resume control is visible and hit-testable after internal wheel scroll');
        await page.mouse.click(hit.x,hit.y);
        assert.equal(await page.evaluate(()=>window.resumeClicks),1,'resume control receives a real click');
        await page.mouse.move(1,150);
        await page.evaluate(()=>window.scrollBy(0,80));
        await page.waitForFunction(()=>window.scrollY>0 && !window.previewTest.Pop.node);
        assert.equal(await page.locator('#first .mqh-art').evaluate(n=>getComputedStyle(n).opacity),'1','outer page scroll restores source');
        assert.deepEqual(errors,[]);
        console.log('PASS: Home portrait preview geometry, pointer lifecycle, resume and viewport behavior');
    } finally { await browser.close(); }
}
main().catch(error=>{console.error(error);process.exitCode=1;});

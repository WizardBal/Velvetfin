'use strict';
// Isolated actual-source, real-browser geometry regression. No native-journey or performance claim.
const {test} = require('node:test');
const mutationFixture = require('../../tools/browser/mutation-fixture.cjs');
const {card:libraryCard} = require('../../tools/fixtures/jellyfin/library-card.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');
process.env.PLAYWRIGHT_BROWSERS_PATH = path.join(root, '.test-results/playwright-browsers');
const {chromium} = require(path.join(root, 'tools/test-deps/node_modules/playwright'));
const assets = path.join(root, 'plugin/src/Jellyfin.Plugin.Velvetfin/Assets');
const sourcePath = require('../../tools/test_assets.cjs').assetPath('velvetfin.js', __filename);
const previewSource = fs.readFileSync(require('../../tools/test_assets.cjs').assetPath('preview.js', __filename), 'utf8');
const source = fs.readFileSync(sourcePath, 'utf8');
const marker = require('../../tools/source-fixture.cjs').wiringBoundary(source).at;
assert(marker > 0, 'private-export insertion point missing');
const instrumented = mutationFixture.popup(source, marker);
const css = fs.readFileSync(require('../../tools/test_assets.cjs').assetPath('home.css',__filename), 'utf8');
const cases = [
 {name:'home bottom, offset root and document scroll', width:1000,height:720,scroll:300,rootTop:400,cardTop:650},
 {name:'home top, offset root',width:1000,height:720,scroll:0,rootTop:170,cardTop:4},
 {name:'home RTL near right edge',width:1000,height:720,scroll:0,rootTop:90,cardTop:640,cardLeft:900,rtl:true},
 {name:'short viewport retains scrollable content',width:1000,height:180,scroll:0,rootTop:40,cardTop:120,short:true},
 {name:'narrow viewport',width:360,height:300,scroll:0,rootTop:30,rootLeft:0,rootWidth:360,cardTop:240,cardLeft:120},
 {name:'viewport narrower than the 240px card',width:200,height:500,scroll:0,rootTop:30,rootLeft:0,rootWidth:200,cardTop:430,cardLeft:0},
 {name:'offset clipped Home root',width:1000,height:720,scroll:0,rootTop:90,rootLeft:300,rootWidth:300,cardTop:640,cardLeft:320},
 {name:'native transformed host',width:1000,height:720,scroll:0,rootTop:90,cardTop:660,native:true},
];
function checkBox(box, viewport, label) {
 assert(box.width>0 && box.height>0, label+' must be visible');
 assert(box.left>=-0.5 && box.right<=viewport.width+0.5 && box.top>=-0.5 && box.bottom<=viewport.height+0.5,
  label+' escaped viewport: '+JSON.stringify({box,viewport}));
}

// proves: VF-0480
test('actual popup remains in viewport through open and late metadata', {timeout:60000}, async t => {
 const browser = await chromium.launch({headless:true});
 try {
  for (const c of cases) await t.test(c.name, async () => {
   const context=await browser.newContext({viewport:{width:c.width,height:c.height},reducedMotion:'no-preference'});
   try {
    const page=await context.newPage();
    await page.route('**/*', route => route.abort());
    await page.setContent('<!doctype html><html class="layout-desktop"><head><script id="velvetfin-config" type="application/json">{"home":true,"theme":true}</script></head><body></body></html>');
    await page.addStyleTag({content:':root{--mq-bg-rgb:11 12 15;--mq-raised-rgb:30 32 36;--mq-text-rgb:245 245 247;--mq-dim-rgb:180 180 190;--mq-accent-rgb:255 0 100;--mq-font:Arial}*,*::before,*::after{box-sizing:border-box}body{margin:0;min-height:2600px}'});
    await page.addStyleTag({content:css});
    await page.evaluate(() => {window.ApiClient={serverId:()=> 'server',getCurrentUserId:()=> 'viewer',getUrl:p=>'https://fixture.invalid/'+p};});
    if(c.native)await page.evaluate(()=>{location.hash='#/movies?topParentId=movies';});
    await page.addScriptTag({content:previewSource});
    await page.addScriptTag({content:instrumented});
    const proof = await page.evaluate(async ({c,nativeCard}) => {
     const {Pop,Prefs,Data,LibraryHover}=window.popupTest;
     const waitScroll=(target,action,read,label)=>new Promise((resolve,reject)=>{const timer=setTimeout(()=>{target.removeEventListener('scroll',onScroll);reject(Error('Timed out waiting for '+label));},10000);function onScroll(e){clearTimeout(timer);resolve(read(e));}target.addEventListener('scroll',onScroll,{once:true});action();});
     Prefs.values=Prefs.blank(); Prefs.loadedScope=Data.scope(); Prefs.themeScope=Prefs.loadedScope; Prefs.loadedFor='viewer'; Prefs.unconfirmed=false;
     document.documentElement.dir=c.rtl?'rtl':'ltr';
     const root=document.createElement('div'); root.className=c.native?'page libraryPage':'mqh-root'; root.id=c.native?'moviesPage':'homeRoot';
     Object.assign(root.style,{position:'absolute',left:(c.rootLeft??100)+'px',top:c.rootTop+'px',width:(c.rootWidth??850)+'px',height:'1800px'}); document.body.append(root);
     const host=c.native?document.createElement('div'):root;
     if(c.native){host.className='itemsContainer';Object.assign(host.style,{position:'relative',width:'100%',height:'100%',transform:'translate(15px,10px)'});root.append(host);}
     let card;
     if(c.native){host.insertAdjacentHTML('beforeend',nativeCard);card=host.lastElementChild;}
     else{card=document.createElement('div');card.className='mqh-card';card.dataset.id='00112233445566778899aabbccddeeff';card.dataset.type='Movie';host.append(card);}
     Object.assign(card.style,{position:'absolute',width:'240px',height:'135px'});
     const art=c.native?card.querySelector('.cardContent > .cardImageContainer'):card.appendChild(Object.assign(document.createElement('div'),{className:'mqh-art'}));Object.assign(art.style,{display:'block',width:'240px',height:'135px'});
     // A document scroll event can be delivered after scrollTo returns. Wait
     // for that real event and a frame before binding/opening the preview.
     let initialScroll={requested:c.scroll,changed:false,y:scrollY};
     if (scrollY !== c.scroll) {
      initialScroll=await waitScroll(window,()=>window.scrollTo({top:c.scroll,behavior:'instant'}),e=>({requested:c.scroll,changed:true,trusted:e.isTrusted,y:scrollY}),'initial scroll');
     }
     await new Promise(resolve=>requestAnimationFrame(resolve));
     const hr=host.getBoundingClientRect();card.style.left=((c.cardLeft??130)-hr.left)+'px';card.style.top=(c.cardTop-hr.top)+'px';
     if(c.native)LibraryHover.prepare(root);
     Pop.attach(root);
     const item={Id:card.dataset.id,Name:'Popup test movie',Type:'Movie',MediaType:'Video',UserData:{},Genres:[]};
     const p=Pop.show(card,item,!!c.native); if(!p)throw Error('actual Pop.show did not create preview');
     const animation=p.getAnimations().find(a=>a.animationName==='mqh-pop-in');
     if(!animation)throw Error('scale-in animation missing');
     if(animation)animation.pause();
     try { if(animation)await animation.ready; } catch(error) {
      throw Error('animation readiness failed: '+JSON.stringify({error:String(error),connected:p.isConnected,current:Pop.node===p,state:animation.playState,initialScroll}));
     }
     const duration=animation?animation.effect.getComputedTiming().duration:0;
     function sample(fraction){if(animation)animation.currentTime=duration*fraction;return p.getBoundingClientRect().toJSON();}
     const before=[sample(0),sample(0.5),sample(1)];
     const initialHeight=p.offsetHeight;
     const contentDisplay=()=>['.mqh-pop-overview','.mqh-pop-genres'].map(selector=>getComputedStyle(p.querySelector(selector)).display);
     const initialContentDisplay=contentDisplay();
     Pop.updateInfo(p,{Overview:'Description with enough text to wrap across multiple lines. '.repeat(20),Genres:['Drama','Adventure','Mystery']});
     const after=[sample(0),sample(0.5),sample(1)];
     const clips=[];
     for(let ancestor=p.parentElement;ancestor&&ancestor!==document.documentElement;ancestor=ancestor.parentElement){
      const style=getComputedStyle(ancestor),rect=ancestor.getBoundingClientRect();
      if(/^(hidden|clip|scroll|auto)$/.test(style.overflowX))clips.push({left:rect.left+ancestor.clientLeft,right:rect.left+ancestor.clientLeft+ancestor.clientWidth});
     }
     const finalBox=p.getBoundingClientRect(),hit=document.elementFromPoint(finalBox.left+finalBox.width/2,finalBox.top+finalBox.height/2);
     const result={before,after,clips,centerHit:!!hit&&(hit===p||p.contains(hit)),initialHeight,afterHeight:p.offsetHeight,scrollHeight:p.scrollHeight,clientHeight:p.clientHeight,
      initialContentDisplay,contentDisplay:contentDisplay(),overviewVisible:!p.querySelector('.mqh-pop-overview').hidden,active:Pop.node===p,cardConnected:card.isConnected,
      viewport:{width:innerWidth,height:innerHeight},scrollY,initialScroll,rootTop:root.getBoundingClientRect().top};
     if (c.short && p.scrollHeight > p.clientHeight) {
      const down=await waitScroll(p,()=>{p.scrollTop=p.scrollHeight;},e=>({trusted:e.isTrusted,top:p.scrollTop}),'popup down scroll');
      result.innerDown={...down,stillOpen:Pop.node===p&&p.isConnected};
      if (result.innerDown.stillOpen) {
       const up=await waitScroll(p,()=>{p.scrollTop=0;},e=>({trusted:e.isTrusted,top:p.scrollTop}),'popup up scroll');
       const button=p.querySelector('.mqh-pop-actions button');
       if (!button) throw Error('preview action button missing');
       // With 180px viewport the art alone exceeds the popup height. Scroll the
       // actual control into view instead of assuming it is visible at scrollTop 0.
       const toButton=await waitScroll(p,()=>button.scrollIntoView({block:'nearest',inline:'nearest',behavior:'instant'}),e=>({trusted:e.isTrusted,top:p.scrollTop}),'popup button scroll');
       button.focus({preventScroll:true});
       const box=button.getBoundingClientRect(),container=p.getBoundingClientRect();
       const target=document.elementFromPoint(box.left+box.width/2,box.top+box.height/2);
       result.innerUp={...up,stillOpen:Pop.node===p&&p.isConnected};
       result.control={...toButton,stillOpen:Pop.node===p&&p.isConnected,focused:document.activeElement===button,button:box.toJSON(),container:container.toJSON(),hit:!!target&&(target===button||button.contains(target))};
       const outer=await waitScroll(window,()=>window.scrollBy(0,200),e=>({trusted:e.isTrusted,y:scrollY}),'outer scroll');
       result.outer={...outer,closed:Pop.node===null&&!p.isConnected};
      }
     }
     Pop.close(true);return result;
    }, {c,nativeCard:libraryCard('00112233445566778899aabbccddeeff','Movie')});
    assert(proof.active && proof.cardConnected && proof.overviewVisible, 'preview remains owned and late metadata is shown');
    assert.deepEqual(proof.initialContentDisplay,['none','none'],'empty preview content takes no layout space');
    assert(proof.contentDisplay.every(display=>display!=='none'),'both late preview fields participate in layout');
    for(const [phase,boxes] of [['opening',proof.before],['metadata update',proof.after]]) boxes.forEach((box,i)=>{
     checkBox(box,proof.viewport,phase+' animation '+i);
     for(const clip of proof.clips)assert(box.left>=clip.left-0.5&&box.right<=clip.right+0.5,phase+' clipped by horizontal ancestor: '+JSON.stringify({box,clip}));
    });
    assert(proof.centerHit,'the final preview must be hit-testable inside its clipping ancestors');
    if(!c.short)assert(proof.afterHeight>proof.initialHeight, 'late metadata must increase actual content height');
    if(c.short){
     assert(proof.scrollHeight>proof.clientHeight, 'short viewport must keep overflow scrollable');
     assert(proof.innerDown?.trusted && proof.innerDown.top>0 && proof.innerDown.stillOpen, 'actual preview scroll must preserve the open popup');
     assert(proof.innerUp?.trusted && proof.innerUp.top===0 && proof.innerUp.stillOpen, 'returning to the art must preserve the popup');
     assert(proof.control?.trusted && proof.control.top>0 && proof.control.stillOpen && proof.control.focused && proof.control.hit, 'native control scroll must reveal a focused, hit-testable control');
     checkBox(proof.control.button,proof.viewport,'focused control');
     assert(proof.control.button.top>=proof.control.container.top-0.5 && proof.control.button.bottom<=proof.control.container.bottom+0.5, 'focused control must fit the popup scrollport');
     assert(proof.outer?.trusted && proof.outer.y>0 && proof.outer.closed, 'actual outer document scroll must close the preview');
    }
    if(c.scroll)assert(proof.initialScroll.changed && proof.initialScroll.trusted && proof.initialScroll.y===c.scroll && proof.scrollY===c.scroll, 'real initial document scroll must settle before preview opens');
   } finally {try {await mutationFixture.collect(context);} finally {await context.close();}}
  });
 } finally {await browser.close();}
});

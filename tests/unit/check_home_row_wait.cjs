'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {Page,playwright}=require('../../plugin/tools/rig/e2e/playwright');
const {waitForHomeRow}=require('../../plugin/tools/rig/e2e/home-row-wait');

test('Home orientation save waits for mounted movie artwork before measuring its ratio',async()=>{
 const fs=require('node:fs'),vm=require('node:vm');
 const parser=require('../../tools/test-deps/node_modules/@babel/parser'),{visit}=require('../../tools/source-fixture.cjs');
 const source=fs.readFileSync(require.resolve('../../plugin/tools/rig/e2e/card-size-artwork-native'),'utf8'),methods=[];
 visit(parser.parse(source),node=>{if(node.type==='FunctionDeclaration'&&node.id?.name==='setOrientation')methods.push(node);});
 assert.equal(methods.length,1,'Expected one native orientation save helper');
 const browser=await playwright.chromium.launch({headless:true});
 try{
  const raw=await browser.newPage();
  await raw.setContent(`<div id="indexPage"><div id="homeTab"><div class="mqh-root">
   <section class="mqh-row mqh-row--landscape" data-row="latestMovies"><div class="mqh-card" data-id="movie"><div class="mqh-art" style="width:160px;height:90px">Art</div></div></section>
   </div></div></div><button class="mqx-hbtn">Customize</button>
   <section class="mqx-panel"><button aria-controls="mqx-sec-home" aria-expanded="true">Home</button>
   <div role="radiogroup" aria-label="Home card orientation"><button role="radio" aria-checked="false">Vertical</button></div>
   <button class="mqx-done">Done</button></section>`);
  await raw.evaluate(()=>{
   location.hash='#/home';
   window.ApiClient={getCurrentUserId:()=> 'user',serverId:()=> 'server'};
   const vertical=document.querySelector('[role="radio"]');
   vertical.addEventListener('click',()=>vertical.setAttribute('aria-checked','true'));
   document.querySelector('.mqx-done').addEventListener('click',()=>{
    const row=document.querySelector('.mqh-row');
    row.classList.add('mqh-row--poster','mqh-skel');
    row.innerHTML='<div class="mqh-card"><div class="mqh-art">Loading</div></div>';
    row.scrollIntoView=function(){
     const filled=this.cloneNode(false);
     filled.classList.remove('mqh-skel');
     filled.innerHTML='<div class="mqh-card" data-id="movie"><div class="mqh-art" style="width:100px;height:150px">Art</div></div>';
     this.replaceWith(filled);
    };
    document.querySelector('.mqx-panel').remove();
   });
  });
  const page=new Page(raw,raw.context(),[]);
  const waitHome=()=>waitForHomeRow(raw,{userId:'user',serverId:'server',timeout:2000});
  const setOrientation=vm.runInNewContext('('+source.slice(methods[0].start,methods[0].end)+')',{page,waitHome});
  await setOrientation('Vertical');
  const ratio=await raw.evaluate(()=>{
   const art=document.querySelector('.mqh-row[data-row="latestMovies"] .mqh-card[data-id] .mqh-art');
   const box=art?.getBoundingClientRect();
   return box?.width?box.height/box.width:null;
  });
  assert.equal(ratio,1.5,'Orientation save must settle real artwork before the ratio is measured');
 }finally{await browser.close();}
});

test('Home wait reacquires a replaced lazy skeleton and reports real failures',async()=>{
 const browser=await playwright.chromium.launch({headless:true});
 try{
  const page=await browser.newPage();
  await page.setContent('<div id="indexPage"><div id="homeTab"><div class="mqh-root"><div class="mqh-row" data-row="latestMovies">Loading</div></div></div></div>');
  await page.evaluate(()=>{location.hash='#/home';window.ApiClient={getCurrentUserId:()=>window.actor,serverId:()=>window.server};window.actor='user';window.server='server';});
  await page.evaluate(()=>{
   const row=document.querySelector('.mqh-row');
   row.scrollIntoView=function(){
    const replacement=document.createElement('div');replacement.className='mqh-row';replacement.dataset.row='latestMovies';replacement.innerHTML='<div class="mqh-card" data-id="movie"><div class="mqh-art">Real art</div></div>';this.replaceWith(replacement);
   };
  });
  const result=await waitForHomeRow(page,{userId:'user',serverId:'server',timeout:2000});
  assert.equal(result.ok,true);
  assert.ok(result.transitions.some(t=>t.row&&t.row.cards===0));
  assert.ok(result.transitions.some(t=>t.row&&t.row.cards===1));
  assert.notEqual(result.transitions[0].row.id,result.transitions.at(-1).row.id);

  await page.evaluate(()=>{document.querySelector('.mqh-row').innerHTML='<div class="mqh-load-error">Fixture failed</div>';});
  await assert.rejects(waitForHomeRow(page,{userId:'user',serverId:'server',timeout:1000}),error=>error.homeRowState.reason==='Visible Home load error'&&error.homeRowState.transitions.at(-1).errors[0].text==='Fixture failed');
  await page.evaluate(()=>{document.querySelector('.mqh-row').innerHTML='Loading';setTimeout(()=>{location.hash='#/details';},120);});
  await assert.rejects(waitForHomeRow(page,{userId:'user',serverId:'server',timeout:1000}),error=>error.homeRowState.reason==='Home document or route changed'&&error.homeRowState.transitions.length>0);
  await page.evaluate(()=>{location.hash='#/home';});
  await assert.rejects(waitForHomeRow(page,{userId:'user',serverId:'server',timeout:350}),error=>/Timed out/.test(error.homeRowState.reason)&&error.homeRowState.transitions.at(-1).row.cards===0);
  await page.evaluate(()=>{setTimeout(()=>{window.actor='other';},120);});
  await assert.rejects(waitForHomeRow(page,{userId:'user',serverId:'server',timeout:1000}),error=>error.homeRowState.reason==='Home actor changed or unavailable');
  await page.evaluate(()=>{window.actor='user';setTimeout(()=>{const root=document.querySelector('.mqh-root');root.replaceWith(root.cloneNode(true));},120);});
  await assert.rejects(waitForHomeRow(page,{userId:'user',serverId:'server',timeout:1000}),error=>error.homeRowState.reason==='Home owner remounted or disappeared');
  await page.evaluate(()=>{const row=document.querySelector('.mqh-row');row.after(row.cloneNode(true));});
  await assert.rejects(waitForHomeRow(page,{userId:'user',serverId:'server',timeout:1000}),error=>error.homeRowState.reason==='Duplicate active Home roots or rows'&&error.homeRowState.transitions.at(-1).rows.length===2);
  await page.evaluate(()=>{document.querySelectorAll('.mqh-row')[1].remove();const root=document.querySelector('.mqh-root');root.after(root.cloneNode(true));});
  await assert.rejects(waitForHomeRow(page,{userId:'user',serverId:'server',timeout:1000}),error=>error.homeRowState.reason==='Duplicate active Home roots or rows'&&error.homeRowState.transitions.at(-1).roots.length===2);
  await page.evaluate(()=>{document.querySelectorAll('.mqh-root')[1].remove();const row=document.querySelector('.mqh-row');row.innerHTML='<div class="mqh-card" data-id="offscreen" style="position:fixed;left:-1000px">Offscreen</div>';});
  await assert.rejects(waitForHomeRow(page,{userId:'user',serverId:'server',timeout:350}),error=>/Timed out/.test(error.homeRowState.reason)&&error.homeRowState.transitions.at(-1).cardInViewport===false);
  await page.evaluate(()=>{document.querySelector('.mqh-row').innerHTML='<div class="mqh-card" data-id="movie">No artwork</div>';});
  await assert.rejects(waitForHomeRow(page,{userId:'user',serverId:'server',timeout:350}),error=>/Timed out/.test(error.homeRowState.reason)&&error.homeRowState.transitions.at(-1).card!==null&&error.homeRowState.transitions.at(-1).art===null);
  await page.evaluate(()=>{window.server=null;});
  await assert.rejects(waitForHomeRow(page,{userId:'user',serverId:'server',timeout:1000}),error=>error.homeRowState.reason==='Home server changed or unavailable');
  await page.evaluate(()=>{window.server='other';});
  await assert.rejects(waitForHomeRow(page,{userId:'user',serverId:'server',timeout:1000}),error=>error.homeRowState.reason==='Home server changed or unavailable');
  await assert.rejects(waitForHomeRow(page,{userId:'user',timeout:1000}),/requires the signed-in server ID/);
  await page.evaluate(()=>{
   const root=document.querySelector('.mqh-root');root.style.display='none';root.querySelector('.mqh-row').innerHTML='<div class="mqh-card" data-id="movie"><div class="mqh-art">Art</div></div>';
   window.actor=null;window.server=null;
   setTimeout(()=>{window.actor='user';window.server='server';},120);
   setTimeout(()=>{root.style.display='';},250);
  });
  const bootstrapped=await waitForHomeRow(page,{userId:'user',serverId:'server',timeout:2000});
  assert.ok(bootstrapped.transitions.some(t=>!t.actor&&!t.serverId&&!t.root));
  assert.ok(bootstrapped.transitions.some(t=>t.actor==='user'&&t.serverId==='server'&&t.root));
  await page.evaluate(()=>{document.querySelector('.mqh-root').style.display='none';window.actor='wrong';window.server=null;});
  await assert.rejects(waitForHomeRow(page,{userId:'user',serverId:'server',timeout:1000}),error=>error.homeRowState.reason==='Home actor changed or unavailable');
  await page.evaluate(()=>{window.actor='user';window.server='server';setTimeout(()=>{window.actor=null;},120);});
  await assert.rejects(waitForHomeRow(page,{userId:'user',serverId:'server',timeout:1000}),error=>error.homeRowState.reason==='Home actor changed or unavailable'&&error.homeRowState.transitions.at(-1).identityEstablished);
  await page.evaluate(()=>{document.querySelector('.mqh-root').style.display='';window.actor=null;window.server=null;});
  await assert.rejects(waitForHomeRow(page,{userId:'user',serverId:'server',timeout:1000}),error=>error.homeRowState.reason==='Home actor changed or unavailable');
 }finally{await browser.close();}
});

/* Focused native Jellyfin regression. Runs only in the disposable loopback rig. */
'use strict';
const fs=require('node:fs'),path=require('node:path');
const {launch,sleep}=require('./playwright');
const {signIn,credentials,apiGet}=require('./run');
const {waitForHomeRow}=require('./home-row-wait');
function arg(name,fallback){const index=process.argv.indexOf('--'+name);return index<0?fallback:process.argv[index+1];}
function assert(value,message){if(!value)throw Error(message);}

function titlePoints(title, includeNeighbors){
 const popup=document.querySelector('.mqh-pop--library');
 const card=title.closest('.card');
 const library=card.closest('.mqh-library-page');
 const links=includeNeighbors?[title,...library.querySelectorAll('.card[data-id] .cardText a')]:[title];
 const points={covered:null,exposed:null};
 for(const link of links){
  const rect=link.getBoundingClientRect(),text=link.closest('.cardText').getBoundingClientRect(),box=link.closest('.card').getBoundingClientRect();
  const left=Math.max(rect.left,text.left,box.left,0),right=Math.min(rect.right,text.right,box.right,innerWidth);
  const top=Math.max(rect.top,text.top,box.top,0),bottom=Math.min(rect.bottom,text.bottom,box.bottom,innerHeight);
  if(right<=left||bottom<=top)continue;
  for(const fraction of [.5,.25,.75]){
   const x=left+(right-left)*fraction,y=(top+bottom)/2;
   const stack=document.elementsFromPoint(x,y),hit=stack[0];
   const point={x,y,source:link===title};
   if(!points.exposed&&hit?.closest('a')===link)points.exposed=point;
   if(!points.covered&&link===title&&popup?.contains(hit)&&stack.some(node=>node===link||link.contains(node)))points.covered=point;
  }
  if(points.exposed)break;
 }
 return points;
}

async function main(){
 const base=arg('base'),output=path.resolve(arg('output')),url=new URL(base);
 assert(['127.0.0.1','localhost','[::1]'].includes(url.hostname)&&process.env.VELVETFIN_RIG_RUN,'This check requires the disposable loopback rig');
 fs.mkdirSync(output,{recursive:true});const proof={passed:false,steps:[],runtime:process.env.VELVETFIN_RUNTIME_VERSION};let browser,page;
 try{
  const info=await (await fetch(new URL('System/Info/Public',base))).json();assert(info.Version==='12.4.0','Native server is not Jellyfin 12.4.0');
  const web=await (await fetch(new URL('web/main.jellyfin.bundle.js',base))).text();assert(web.includes('console.info("[".concat("jellyfin-web","]\\nversion: ").concat("12.4.0","\\ncommit: ")'),'Native web client is not Jellyfin Web 12.4.0');
  browser=await launch({base,engine:arg('engine','chromium'),layout:arg('layout','desktop'),pidFile:arg('pid-file')});
  page=await browser.newPage();const consoleEvents=[];page.raw.on('console',message=>{consoleEvents.push({type:message.type(),text:message.text()});if(consoleEvents.length>100)consoleEvents.shift();});page.raw.on('pageerror',error=>{consoleEvents.push({type:'pageerror',text:String(error)});if(consoleEvents.length>100)consoleEvents.shift();});await signIn(page,base,arg('user'),arg('password'));const auth=await credentials(page);assert(auth,'Native sign-in returned no credentials');
  const serverId=await page.raw.evaluate(()=>window.ApiClient?.serverId?.()||null);assert(serverId,'Native sign-in returned no server identity');assert(!auth.ServerId||auth.ServerId.replace(/-/g,'').toLowerCase()===serverId.replace(/-/g,'').toLowerCase(),'Stored and native server identities differ');
  const views=await apiGet(base,auth,`/Users/${auth.UserId}/Views`),matching=views.Items?.filter(v=>v.CollectionType==='movies'&&v.Name==='Movies')||[];
  assert(matching.length===1&&matching[0].Id,'Expected exactly one accessible Movies fixture library');const movie=matching[0];
  const contents=await apiGet(base,auth,`/Items?userId=${encodeURIComponent(auth.UserId)}&ParentId=${encodeURIComponent(movie.Id)}&IncludeItemTypes=Movie&Recursive=true&Limit=100&Fields=PrimaryImageAspectRatio`);
  const choices=contents.Items?.filter(item=>item.Id&&(item.ImageTags?.Thumb||item.ImageTags?.Primary||item.BackdropImageTags?.length))||[];
  const fixture=choices.find(item=>item.Name&&item.Name.length<50&&!/[<>]/.test(item.Name)),longFixture=choices.find(item=>item.Name&&item.Name.length>70);
  assert(fixture?.Id,'Movies fixture library contains no short-title movie with artwork');assert(longFixture?.Id,'Movies fixture library contains no long-title movie with artwork');
  const cardSelector='.mqh-library-page:not(.hide) .card[data-type="Movie"][data-id="'+fixture.Id+'"]';
  const route='web/#/movies?topParentId='+encodeURIComponent(movie.Id);
  async function library(){
   await page.navigate(new URL(route,base).toString());
   await page.raw.locator(cardSelector+' .cardText a:visible').first().waitFor({state:'visible',timeout:30000});
  }
  await library();
  const widths={};
  for(const size of ['Small','Medium','Large','X-Large']){
   await page.raw.locator('.mqx-hbtn:visible').first().click();
   const section=page.raw.locator('[aria-controls="mqx-sec-card-sizes"]');await section.waitFor({state:'visible',timeout:10000});
   if(await section.getAttribute('aria-expanded')==='false')await section.click();
   const group=page.raw.locator('[aria-label="Library cards"]');await group.getByRole('radio',{name:size,exact:true}).click();
   await page.raw.locator('.mqx-done:visible').click();await page.waitFor(()=>!document.querySelector('.mqx-panel'),{timeout:15000});await sleep(350);
   const card=page.raw.locator(cardSelector).first();
   widths[size]=(await card.boundingBox())?.width;assert(widths[size]>0,'Library '+size+' fixture has no measurable native card');
  }
  assert(widths.Small<=widths.Medium+1&&widths.Medium<=widths.Large+1&&widths.Large<=widths['X-Large']+1,'Native library widths were not ordered through X-Large: '+JSON.stringify(widths));if((page.raw.viewportSize()?.width||0)>=900)assert(widths.Small+1<widths.Large&&widths.Large+1<widths['X-Large'],'Desktop library sizes should produce distinct Small, Large and X-Large widths: '+JSON.stringify(widths));proof.steps.push({check:'native library size controls',widths});
  const card=page.raw.locator(cardSelector).first();
  const nativeRatio=async()=>card.locator('.cardPadder').first().evaluate(node=>{const r=node.getBoundingClientRect();return r.height/r.width;});
  const beforeHover=await nativeRatio();assert(Math.abs(beforeHover-1.5)<0.03,'Native library card is not portrait: '+beforeHover);
  const image=card.locator('.cardImageContainer img').first();await image.scrollIntoViewIfNeeded();
  await page.waitFor(selector=>{const n=document.querySelector(selector+' .cardImageContainer img');return n&&n.complete&&n.naturalWidth>0;},{timeout:20000},cardSelector);
  const artwork=await image.evaluate(async node=>{
   const css=getComputedStyle(node),actual=new URL(node.currentSrc||node.src,location.href),original=new URL(actual.href);for(const key of [...original.searchParams.keys()])if(/^(fillwidth|fillheight|maxwidth|maxheight|width|height)$/i.test(key))original.searchParams.delete(key);
   async function dimensions(src){return await new Promise((resolve,reject)=>{const image=new Image(),timer=setTimeout(()=>reject(Error('Image load timed out')),10000);image.onload=()=>{clearTimeout(timer);resolve({width:image.naturalWidth,height:image.naturalHeight});};image.onerror=()=>{clearTimeout(timer);reject(Error('Image load failed'));};image.src=src;});}
   return {size:css.objectFit,url:actual.href,srcset:node.getAttribute('srcset'),devicePixelRatio:Math.min(devicePixelRatio||1,2),actual:await dimensions(actual.href),original:await dimensions(original.href)};
  });
  assert(!artwork.error&&artwork.size==='contain','Native video artwork is not fitted within its card: '+JSON.stringify(artwork));
  assert(![...new URL(artwork.url).searchParams.keys()].some(k=>/^fill(width|height)$/i.test(k)),'Server image request still asks Jellyfin to crop');
  const neededWidth=Math.min(artwork.original.width,Math.floor(widths['X-Large']*artwork.devicePixelRatio));assert(artwork.actual.width>=neededWidth-1,'X-Large poster is delivered below its available display resolution: '+JSON.stringify({neededWidth,artwork,width:widths['X-Large']}));
  assert(artwork.actual.width&&artwork.original.width&&Math.abs(artwork.actual.width/artwork.actual.height-artwork.original.width/artwork.original.height)<0.03,'Delivered artwork aspect ratio differs from original: '+JSON.stringify(artwork));proof.steps.push({check:'uncropped native video art',...artwork});
  let videoRequests=0,coveredTitleChecks=0;page.raw.on('request',request=>{if(/\/Videos\/[^/]+\/(?:stream|master|main)/i.test(new URL(request.url()).pathname))videoRequests++;});
  async function titleClick(afterPreview,item,label,waitForDetail=true){
   const selector='.mqh-library-page:not(.hide) .card[data-type="Movie"][data-id="'+item.Id+'"]',active=page.raw.locator(selector).first(),title=active.locator('.cardText a:visible').first();
   const id=await active.getAttribute('data-id');await title.scrollIntoViewIfNeeded();
   await page.raw.mouse.move(2,2);
   if(afterPreview){
    const art=active.locator('.cardImageContainer').first();
    const preflight=await art.evaluate(node=>{
     const rect=n=>n.getBoundingClientRect().toJSON(),card=node.closest('.card'),box=rect(node);
     const clip={left:Math.max(0,box.left),right:Math.min(innerWidth,box.right),top:Math.max(0,box.top),bottom:Math.min(innerHeight,box.bottom)},ancestors=[];
     for(let parent=node.parentElement;parent;parent=parent.parentElement){
      const style=getComputedStyle(parent),r=rect(parent),x=/(auto|scroll|hidden|clip)/.test(style.overflowX),y=/(auto|scroll|hidden|clip)/.test(style.overflowY);
      if(x){clip.left=Math.max(clip.left,r.left);clip.right=Math.min(clip.right,r.right);}if(y){clip.top=Math.max(clip.top,r.top);clip.bottom=Math.min(clip.bottom,r.bottom);}
      if(x||y)ancestors.push({tag:parent.tagName,id:parent.id,className:parent.className,overflowX:style.overflowX,overflowY:style.overflowY,rect:r});
     }
     const describe=n=>({tag:n.tagName,id:n.id,className:typeof n.className==='string'?n.className:'',rect:rect(n)}),samples=[];let point=null;
     if(clip.right>clip.left&&clip.bottom>clip.top)for(const fy of [.5,.25,.75,.125,.375,.625,.875])for(const fx of [.5,.25,.75,.125,.375,.625,.875]){
      const x=clip.left+(clip.right-clip.left)*fx,y=clip.top+(clip.bottom-clip.top)*fy,stack=document.elementsFromPoint(x,y),hit=stack[0],label=hit?.closest('.cardText, .cardFooter, .mqh-meta-line');
      const eligible=!!hit&&hit.closest('.card')===card&&!(label&&card.contains(label));
      samples.push({x,y,eligible,stack:stack.slice(0,8).map(describe)});if(eligible&&!point)point={x,y};
     }
     return {artRect:box,cardRect:rect(card),viewport:{width:innerWidth,height:innerHeight},clip,ancestors,point,samples};
    });
    proof.steps.push({check:'artwork hover preflight '+label,id,preflight});
    assert(preflight.point,'Movie artwork has no visible eligible hover target: '+JSON.stringify(preflight));
    await page.raw.mouse.move(preflight.point.x,preflight.point.y);
    await page.waitFor(expected=>document.querySelector('.mqh-pop--library')?.dataset.id===expected,{timeout:5000},id);
    const popup=page.raw.locator('.mqh-pop--library');
    await popup.evaluate(node=>Promise.all(node.getAnimations().map(animation=>animation.finished.catch(()=>{}))));
    const ratio=await active.locator('.cardPadder').first().evaluate(node=>{const r=node.getBoundingClientRect();return r.height/r.width;}),previewRatio=await popup.locator('.mqh-art').evaluate(node=>{const r=node.getBoundingClientRect();return r.height/r.width;});
    assert(Math.abs(ratio-1.5)<0.03,'Native library card changed shape while previewing: '+ratio);assert(Math.abs(previewRatio-1.5)<0.03,'Native library preview is not portrait: '+previewRatio);
    const points=await title.evaluate(titlePoints,true);
    proof.steps.push({check:'native title hover targets '+label,points});
    if(points.covered){
     const preview=await popup.elementHandle();
     try{
      await page.raw.mouse.move(points.covered.x,points.covered.y);await sleep(650);
      assert(await preview.evaluate((node,{x,y})=>node.isConnected&&node.contains(document.elementFromPoint(x,y)),points.covered),'Hovering the preview over its covered title dismissed it');
      coveredTitleChecks++;
     }finally{await preview.dispose();}
    }
    // An enlarged preview can cover the entire source title. An exposed
    // neighbor's title can still close it without opening a second preview.
    const exposed=(await title.evaluate(titlePoints,true)).exposed;
    assert(exposed,'No exposed native title beside the preview');
    await page.raw.mouse.move(exposed.x,exposed.y);
    await popup.waitFor({state:'detached',timeout:5000});
    proof.steps.push({check:'exposed native title closes preview '+label,point:exposed});
   }
   const point=(await title.evaluate(titlePoints,false)).exposed;
   assert(id&&point,'Movie title has no exposed point for a native click');
   await page.raw.mouse.move(point.x,point.y);await sleep(650);
   assert(await page.raw.locator('.mqh-pop').count()===0,'Title hover left the enlarged preview over the link');
   const hit=await title.evaluate((node,{x,y})=>document.elementFromPoint(x,y)?.closest('a')===node?node.dataset.id:null,point);assert(hit===id,'Visible title hit test reached the wrong target: '+JSON.stringify({hit,id,point}));
   await page.evaluate(()=>{window.__titleDetailsShown=false;const handler=e=>{if(e.target?.id==='itemDetailPage'){window.__titleDetailsShown=true;document.removeEventListener('viewshow',handler,true);}};document.addEventListener('viewshow',handler,true);});
   await page.raw.mouse.click(point.x,point.y);
   await page.waitFor(expected=>{const u=new URL(location.href),q=new URLSearchParams(u.hash.split('?')[1]||'');return /details/i.test(u.hash)&&(q.get('id')||'').replace(/-/g,'').toLowerCase()===expected.replace(/-/g,'').toLowerCase();},{timeout:15000},id);
   if(waitForDetail)await page.waitFor(()=>window.__titleDetailsShown===true,{timeout:15000});
   const detailShownBeforeReturn=await page.evaluate(()=>window.__titleDetailsShown===true);
   assert(videoRequests===0,'Title click started a video stream');proof.steps.push({check:(afterPreview?'title after preview ':'title direct ')+label,id,navigated:true,videoRequests,point,detailShownBeforeReturn});
  }
  await titleClick(true,fixture,'short initial');await library();await titleClick(false,fixture,'short');await library();await titleClick(true,longFixture,'long');await library();await titleClick(false,longFixture,'long');
  // A rapid return may happen before Jellyfin emits the delayed Details viewshow.
  await library();await titleClick(false,fixture,'short rapid return',false);await library();await titleClick(true,fixture,'short after rapid return');
  assert(coveredTitleChecks>0,'Native preview fixture never covered its source title');
  proof.steps.push({check:'native library portrait before hover',ratio:beforeHover});
  const resumeFixture=contents.Items.find(item=>item.RunTimeTicks>=3000000000);
  if(resumeFixture){
   const position=Math.round(resumeFixture.RunTimeTicks*0.2),response=await fetch(new URL('UserItems/'+resumeFixture.Id+'/UserData?userId='+encodeURIComponent(auth.UserId),base),{method:'POST',headers:{'Content-Type':'application/json',Authorization:`MediaBrowser Client="VelvetfinRig", Device="local-rig", DeviceId="card-size-artwork", Version="1.0", Token="${auth.AccessToken}"`},body:JSON.stringify({PlaybackPositionTicks:position,Played:false})});
   assert(response.ok,'Could not seed disposable Continue Watching fixture: '+response.status);
   const resume=await apiGet(base,auth,`/Users/${auth.UserId}/Items/Resume?MediaTypes=Video&Limit=100`);assert((resume.Items||[]).some(item=>item.Id===resumeFixture.Id),'Seeded movie missing from native resume results');
  }
  async function waitHome(){
   try{
    const state=await waitForHomeRow(page.raw,{userId:auth.UserId,serverId});proof.steps.push({check:'Home row settled',state});
   }catch(error){
    const state=error.homeRowState||{evaluationError:String(error)};
    proof.steps.push({check:'Home row wait failure',state,console:consoleEvents.slice()});throw error;
   }
  }
  async function home(){await page.navigate(new URL('web/#/home',base).toString());await waitHome();}
  async function setOrientation(value){
   await page.raw.locator('.mqx-hbtn:visible').first().click();
   const section=page.raw.locator('[aria-controls="mqx-sec-home"]');await section.waitFor({state:'visible',timeout:10000});if(await section.getAttribute('aria-expanded')==='false')await section.click();
   await page.raw.locator('[aria-label="Home card orientation"]').getByRole('radio',{name:value,exact:true}).click();
   await page.raw.locator('.mqx-done:visible').click();await page.waitFor(()=>!document.querySelector('.mqx-panel'),{timeout:15000});
   const wanted=value==='Vertical'?'mqh-row--poster':'mqh-row--landscape';
   await page.waitFor(({wanted,value})=>{const row=document.querySelector('.mqh-row[data-row="latestMovies"]');return row&&(value==='Vertical'?row.classList.contains(wanted):!row.classList.contains('mqh-row--poster'));},{timeout:30000},{wanted,value});
   await waitHome();
  }
  async function setHomeXL(){
   await page.raw.locator('.mqx-hbtn:visible').first().click();
   const section=page.raw.locator('[aria-controls="mqx-sec-card-sizes"]');await section.waitFor({state:'visible',timeout:10000});
   if(await section.getAttribute('aria-expanded')==='false')await section.click();
   await page.raw.locator('[aria-label="Home cards"]').getByRole('radio',{name:'X-Large',exact:true}).click();
   await page.raw.locator('.mqx-done:visible').click();await page.waitFor(()=>!document.querySelector('.mqx-panel'),{timeout:15000});
  }
  async function homePreview(orientation,navigate){
   const active=page.raw.locator('.mqh-row[data-row="latestMovies"] .mqh-card[data-id]:visible').first(),art=active.locator('.mqh-art').first(),id=await active.getAttribute('data-id');
   await art.scrollIntoViewIfNeeded();await page.raw.mouse.move(2,2);
   const before=await art.evaluate(node=>({opacity:Number(getComputedStyle(node).opacity),hidden:node.classList.contains('mqh-preview-source'),rect:node.getBoundingClientRect().toJSON(),viewport:{width:innerWidth,height:innerHeight}}));
   assert(id&&before.opacity>0&&!before.hidden,'Home artwork is hidden before preview: '+JSON.stringify(before));
   if(orientation==='Vertical'){
    const homeColumns=before.viewport.width/before.rect.width,libraryColumns=before.viewport.width/widths['X-Large'];
    const comparison={viewport:before.viewport,homeWidth:before.rect.width,libraryWidth:widths['X-Large'],homeColumns,libraryColumns};
    proof.steps.push({check:'Home and Library X-Large comparison',...comparison});
    assert(Math.abs(homeColumns-libraryColumns)<=1.5,'Home and Library X-Large effective columns differ by more than integer layout tolerance: '+JSON.stringify(comparison));
   }
   await art.hover();
   const popup=page.raw.locator('.mqh-root > .mqh-pop').first();await popup.waitFor({state:'visible',timeout:10000});
   await page.waitFor(expected=>{const p=document.querySelector('.mqh-root > .mqh-pop');return p&&p.dataset.id===expected;},{timeout:10000},id);
   await popup.evaluate(node=>Promise.all(node.getAnimations().map(animation=>animation.finished.catch(()=>{}))));
   const sample=await active.evaluate(node=>{
    const source=node.querySelector('.mqh-art'),popup=document.querySelector('.mqh-root > .mqh-pop'),art=popup.querySelector('.mqh-art'),r=art.getBoundingClientRect();
    const controls=[...popup.querySelectorAll('.mqh-pop-actions button,.mqh-pop-actions a')].map(control=>{const box=control.getBoundingClientRect(),x=box.left+box.width/2,y=box.top+box.height/2,hit=document.elementFromPoint(x,y),style=getComputedStyle(control);return {rect:box.toJSON(),visible:style.visibility==='visible'&&style.display!=='none'&&Number(style.opacity)>0,disabled:!!control.disabled,hit:!!hit&&(hit===control||control.contains(hit))};});
    return {id:node.dataset.id,popupClass:popup.className,artRect:r.toJSON(),ratio:r.height/r.width,sourceOpacity:Number(getComputedStyle(source).opacity),sourceHidden:source.classList.contains('mqh-preview-source'),controls};
   });
   proof.steps.push({check:'Home '+orientation+' preview',...sample});
   const expected=orientation==='Vertical'?1.5:0.5625;assert(Math.abs(sample.ratio-expected)<0.04,'Home '+orientation+' preview artwork ratio incorrect: '+JSON.stringify(sample));
   if(orientation==='Vertical')assert(sample.sourceHidden&&sample.sourceOpacity===0,'Home portrait source remains visible under preview: '+JSON.stringify(sample));
   let controls=sample.controls,scroll=null;
   if(!controls.some(control=>control.visible&&!control.disabled&&control.hit)){
    const scrollTarget=await popup.evaluate(node=>{
     const r=node.getBoundingClientRect(),points=[];
     for(const fy of [.5,.25,.75])for(const fx of [.5,.25,.75]){
      const x=r.left+r.width*fx,y=r.top+r.height*fy,hit=document.elementFromPoint(x,y);
      points.push({x,y,hit:!!hit&&(hit===node||node.contains(hit))});
     }
     return {rect:r.toJSON(),scrollTop:node.scrollTop,clientHeight:node.clientHeight,scrollHeight:node.scrollHeight,points,point:points.find(p=>p.hit)||null};
    });
    assert(scrollTarget.point&&scrollTarget.scrollHeight>scrollTarget.clientHeight,'Home preview actions are unreachable and popup cannot be scrolled: '+JSON.stringify({sample,scrollTarget}));
    await page.raw.mouse.move(scrollTarget.point.x,scrollTarget.point.y);
    await page.raw.mouse.wheel(0,Math.max(600,scrollTarget.scrollHeight));await sleep(250);
    scroll=await popup.evaluate(node=>({scrollTop:node.scrollTop,clientHeight:node.clientHeight,scrollHeight:node.scrollHeight,controls:[...node.querySelectorAll('.mqh-pop-actions button,.mqh-pop-actions a')].map(control=>{
     const box=control.getBoundingClientRect(),x=box.left+box.width/2,y=box.top+box.height/2,hit=x>=0&&x<innerWidth&&y>=0&&y<innerHeight?document.elementFromPoint(x,y):null,style=getComputedStyle(control);
     return {rect:box.toJSON(),visible:style.visibility==='visible'&&style.display!=='none'&&Number(style.opacity)>0,disabled:!!control.disabled,hit:!!hit&&(hit===control||control.contains(hit))};
    })}));
    assert(scroll.scrollTop>scrollTarget.scrollTop,'Trusted wheel did not scroll the Home preview: '+JSON.stringify({scrollTarget,scroll}));
    controls=scroll.controls;proof.steps.push({check:'Home '+orientation+' preview internal scroll',target:scrollTarget,result:scroll});
   }
   assert(controls.some(control=>control.visible&&!control.disabled&&control.hit),'Home preview has no visible reachable action: '+JSON.stringify({sample,scroll}));
   if(orientation==='Vertical')assert(await art.evaluate(node=>node.classList.contains('mqh-preview-source')&&Number(getComputedStyle(node).opacity)===0),'Home portrait source restored while preview remained open');
   await page.raw.mouse.move(2,2);await page.waitFor(()=>!document.querySelector('.mqh-root > .mqh-pop'),{timeout:10000});
   const restored=await art.evaluate(node=>({opacity:Number(getComputedStyle(node).opacity),hidden:node.classList.contains('mqh-preview-source')}));
   assert(!restored.hidden&&restored.opacity>0,'Home source artwork did not restore after preview: '+JSON.stringify(restored));
   if(navigate){
    const requestsBefore=videoRequests;await active.locator('.mqh-hit').first().click();
    await page.waitFor(expected=>{const u=new URL(location.href),q=new URLSearchParams(u.hash.split('?')[1]||'');return /details/i.test(u.hash)&&(q.get('id')||'').replace(/-/g,'').toLowerCase()===expected.replace(/-/g,'').toLowerCase();},{timeout:15000},id);
    assert(videoRequests===requestsBefore,'Home artwork navigation started a video stream');
    proof.steps.push({check:'Home artwork details navigation after preview',id,navigated:true,videoRequests});
   }
  }
  async function continueTitleHover(){
   if(!resumeFixture){proof.steps.push({check:'Continue Watching title hover',coverage:'no resume fixture'});return;}
   const card=page.raw.locator('.mqh-row[data-row="continue"] .mqh-card[data-id]:visible').first(),art=card.locator('.mqh-art').first(),title=card.locator('.mqh-meta-line').first(),id=await card.getAttribute('data-id');
   await card.scrollIntoViewIfNeeded();await page.raw.mouse.move(2,2);
   assert(!await art.evaluate(node=>node.classList.contains('mqh-preview-source')),'Continue Watching source hidden before hover');
   await art.hover();await page.waitFor(expected=>document.querySelector('.mqh-root > .mqh-pop')?.dataset.id===expected,{timeout:10000},id);
   assert(await art.evaluate(node=>node.classList.contains('mqh-preview-source')),'Continue Watching portrait source was not hidden during preview');
   const bounds=await title.boundingBox();assert(bounds&&bounds.width>0&&bounds.height>0,'Continue Watching title has no visible area');
   await page.raw.mouse.move(bounds.x+bounds.width/2,bounds.y+bounds.height/2);
   await page.waitFor(()=>!document.querySelector('.mqh-root > .mqh-pop'),{timeout:10000});
   const restored=await art.evaluate(node=>({hidden:node.classList.contains('mqh-preview-source'),opacity:Number(getComputedStyle(node).opacity)}));
   assert(!restored.hidden&&restored.opacity>0,'Continue Watching title hover did not restore source: '+JSON.stringify(restored));
   proof.steps.push({check:'Continue Watching title hover closes portrait preview',id,bounds,restored});
  }
  async function homeRatios(value){
   if(resumeFixture)await page.raw.locator('.mqh-row[data-row="continue"] .mqh-card[data-id] .mqh-art').first().waitFor({state:'visible',timeout:30000});
   const result=await page.evaluate(()=>{const get=key=>{const art=document.querySelector('.mqh-row[data-row="'+key+'"] .mqh-card[data-id] .mqh-art');if(!art)return null;const r=art.getBoundingClientRect();return r.width&&r.height?r.height/r.width:null;};return {latestMovies:get('latestMovies'),continue:get('continue')};});
   const expected=value==='Vertical'?1.5:0.5625;assert(result.latestMovies!==null&&Math.abs(result.latestMovies-expected)<0.04,'Home '+value+' movie geometry incorrect: '+JSON.stringify(result));
   if(resumeFixture)assert(result.continue!==null,'Seeded Continue Watching row is missing');
   if(result.continue!==null)assert(Math.abs(result.continue-expected)<0.04,'Continue Watching '+value+' geometry incorrect: '+JSON.stringify(result));
   proof.steps.push({check:'Home '+value+' geometry',...result,continueCoverage:result.continue===null?'no Continue Watching fixture':'measured'});
  }
  await home();await setHomeXL();await setOrientation('Vertical');await homeRatios('Vertical');await continueTitleHover();await homePreview('Vertical',true);
  await home();await setOrientation('Horizontal');await homeRatios('Horizontal');await homePreview('Horizontal',false);
  await page.raw.reload();await waitHome();await homeRatios('Horizontal');
  await page.raw.locator('.mqh-row[data-row="latestMovies"] .mqh-row-link').click();await page.raw.locator('.mqh-browse .mqh-grid .mqh-card[data-id] .mqh-art').first().waitFor({state:'visible',timeout:30000});
  const browseRatio=await page.raw.locator('.mqh-browse .mqh-grid .mqh-card[data-id] .mqh-art').first().evaluate(node=>{const r=node.getBoundingClientRect();return r.height/r.width;});assert(Math.abs(browseRatio-1.5)<0.04,'See all card is not portrait while Home is horizontal: '+browseRatio);proof.steps.push({check:'See all portrait with horizontal Home',ratio:browseRatio});
  await home();await setOrientation('Vertical');await homeRatios('Vertical');
  proof.passed=true;console.log('PASS: native 12.4 library sizes, portrait cards, complete artwork, navigation and Home orientation');
 }catch(error){proof.error=String(error.stack||error);if(page)await page.screenshot(path.join(output,'card-size-artwork-failure.png')).catch(()=>{});throw error;}
 finally{fs.writeFileSync(path.join(output,'card-size-artwork-proof.json'),JSON.stringify(proof,null,2)+'\n');if(browser)await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});

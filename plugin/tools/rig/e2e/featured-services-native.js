/* Focused regression against the disposable native Jellyfin 12.4 rig. */
'use strict';
const fs=require('node:fs'),path=require('node:path');
const {launch,sleep}=require('./playwright');
const {signIn,credentials,apiGet}=require('./run');
const assert=(condition,message)=>{if(!condition)throw Error(message);};
function arg(name,fallback){const i=process.argv.indexOf('--'+name);return i<0?fallback:process.argv[i+1];}
const norm=id=>String(id||'').replace(/-/g,'').toLowerCase();
async function main(){
 const base=arg('base'),output=path.resolve(arg('output')),url=new URL(base);
 assert(['127.0.0.1','localhost','[::1]'].includes(url.hostname)&&process.env.VELVETFIN_RIG_RUN,'Disposable loopback rig required');
 fs.mkdirSync(output,{recursive:true});const proof={passed:false,checks:[]};let browser,page;
 try{
  const info=await (await fetch(new URL('System/Info/Public',base))).json();assert(info.Version==='12.4.0','Expected native Jellyfin 12.4.0');
  const web=await (await fetch(new URL('web/main.jellyfin.bundle.js',base))).text();assert(web.includes('console.info("[".concat("jellyfin-web","]\\nversion: ").concat("12.4.0","\\ncommit: ")'),'Expected native Jellyfin Web 12.4.0');
  browser=await launch({base,engine:arg('engine','chromium'),layout:arg('layout','desktop'),pidFile:arg('pid-file')});
  page=await browser.newPage();await signIn(page,base,arg('user'),arg('password'));const auth=await credentials(page);assert(auth?.UserId,'Missing native credentials');
  const catalog=await apiGet(base,auth,`/Items?userId=${encodeURIComponent(auth.UserId)}&Recursive=true&IncludeItemTypes=Movie,Series&Fields=Studios,Tags,UserData&Limit=1000`);
  const items=catalog.Items||[],studio=(item,name)=>(item.Studios||[]).some(x=>String(x.Name).toLowerCase()===name.toLowerCase());
  const tag=(item,name)=>(item.Tags||[]).some(x=>String(x).toLowerCase()===name.toLowerCase());
  const netflix=items.filter(x=>studio(x,'Netflix')),peacock=items.filter(x=>studio(x,'Peacock Theatre'));
  // Exclude the selected studio aliases to prove each media type matched by tag.
  const tagOnly=x=>!studio(x,'Netflix')&&!studio(x,'Peacock Theatre');
  const tagMovie=items.filter(x=>x.Type==='Movie'&&tag(x,'x')&&tagOnly(x)),tagSeries=items.filter(x=>x.Type==='Series'&&tag(x,'Rig Featured')&&tagOnly(x));
  const hiddenOnly=netflix.find(x=>x.Type==='Movie'&&!studio(x,'Peacock Theatre')&&!tag(x,'x')&&!tag(x,'Rig Featured'));
  assert(netflix.some(x=>x.Type==='Movie')&&netflix.some(x=>x.Type==='Series')&&peacock.some(x=>x.Type==='Movie')&&tagMovie.length&&tagSeries.length&&hiddenOnly,'Expected mixed studio, tag and Netflix-only fixture metadata');
  const byId=new Map(items.map(item=>[norm(item.Id),item]));
  async function home(){await page.navigate(new URL('web/#/home',base).href);await page.waitFor(()=>!!document.querySelector('#indexPage:not(.hide) .mqh-root .mqh-slide[data-id]'),{timeout:45000});}
  async function panel(){await page.raw.locator('.mqx-hbtn:visible').first().click();await page.raw.locator('.mqx-panel').waitFor({state:'visible'});}
  async function section(id){const node=page.raw.locator(`[aria-controls="mqx-sec-${id}"]`);await node.waitFor({state:'visible'});if(await node.getAttribute('aria-expanded')==='false')await node.click();}
  async function done(){await page.raw.locator('.mqx-done:visible').click();await page.waitFor(()=>!document.querySelector('.mqx-panel'),{timeout:20000});}
  async function services(){
   const home='#indexPage:not(.hide) .mqh-root';
   // Scrolling a skeleton into view can replace it before Playwright checks stability.
   await page.raw.waitForFunction(selector=>{
    const slot=document.querySelector(selector);
    if(!slot?.isConnected)return false;
    slot.scrollIntoView({block:'nearest',behavior:'instant'});
    return true;
   },`${home} [data-row="services"]`,{timeout:45000});
   const row=page.raw.locator(`${home} .mqh-services`);
   await row.locator('[role="tab"]').first().waitFor({state:'visible',timeout:45000});
   return row;
  }
  async function refreshed(oldRow){await page.raw.waitForFunction(node=>!node.isConnected,oldRow,{timeout:45000});return services();}
  async function group(row,name){const button=row.getByRole('tab',{name:new RegExp('^'+name+'(?:\\s|$)')});await button.click();await page.waitFor(()=>!!document.querySelector('.mqh-svc-panel:not([hidden]) .mqh-card[data-id]'),{timeout:20000});return (await row.locator('.mqh-svc-panel .mqh-card[data-id]').evaluateAll(nodes=>nodes.map(n=>n.dataset.id))).map(norm);}
  await home();await panel();await section('home');const source=page.raw.locator('[aria-label="Featured titles"]');assert(await source.inputValue()==='random','Fresh Featured source is not Surprise me');await done();
  const requests=page.requests.filter(r=>r.method==='GET'&&/\/Items(?:\?|$)/i.test(r.url)).map(r=>new URL(r.url));
  assert(requests.some(u=>[...u.searchParams].some(([k,v])=>k.toLowerCase()==='sortby'&&v.toLowerCase()==='random')&&[...u.searchParams].some(([k,v])=>k.toLowerCase()==='isplayed'&&v.toLowerCase()==='false')),'No random unwatched Featured request observed');
  const hero=await page.raw.locator('#indexPage:not(.hide) .mqh-slide[data-id]').evaluateAll(nodes=>nodes.map(n=>n.dataset.id));assert(hero.length&&hero.every(id=>byId.has(norm(id))&&!byId.get(norm(id)).UserData?.Played),'Featured contains a missing or watched title');proof.checks.push({name:'fresh Featured random unwatched',hero:hero.length});
  let row=await services(),beforeOther=await group(row,'Other');assert(peacock.some(x=>beforeOther.includes(norm(x.Id))),'Unmatched Peacock Theatre fixture absent from Other before customization');
  await panel();await section('service-groups');await page.raw.getByRole('button',{name:'Add service',exact:true}).click();await page.raw.locator('[aria-label="Service name"]').fill('Rig Custom');await page.raw.getByRole('button',{name:'Find detected names',exact:true}).click();
  const search=page.raw.locator('[aria-label="Search detected metadata"]'),detected=page.raw.locator('[aria-label="Detected metadata names"]');
  for(const [name,kind] of [['Netflix','Studio/network'],['Peacock Theatre','Studio/network'],['x','Tag'],['Rig Featured','Tag']]){await search.fill(name);const option=detected.locator('option[value="'+name+'"]');await option.waitFor({state:'attached',timeout:30000});assert((await option.textContent()).includes(kind),'Detected metadata has the wrong source for '+name);await detected.selectOption(name);await page.raw.getByRole('button',{name:'Add selected match',exact:true}).click();}
  const beforeCustom=await row.elementHandle();await page.raw.getByRole('button',{name:'Save service',exact:true}).click();await done();row=await refreshed(beforeCustom);const custom=await group(row,'Rig Custom');
  assert(netflix.some(x=>x.Type==='Movie'&&custom.includes(norm(x.Id)))&&netflix.some(x=>x.Type==='Series'&&custom.includes(norm(x.Id)))&&peacock.some(x=>custom.includes(norm(x.Id)))&&tagMovie.some(x=>custom.includes(norm(x.Id)))&&tagSeries.some(x=>custom.includes(norm(x.Id))),'Custom group omitted studio- or tag-matched movies or series');
  const builtin=await group(row,'Netflix'),other=await group(row,'Other');assert(netflix.some(x=>custom.includes(norm(x.Id))&&builtin.includes(norm(x.Id)))&&builtin.includes(norm(hiddenOnly.Id)),'Overlapping or Netflix-only built-in membership missing');assert(peacock.every(x=>!other.includes(norm(x.Id)))&&netflix.every(x=>!other.includes(norm(x.Id))),'Matched titles remain in Other');
  await panel();await section('service-groups');await page.raw.locator('[aria-label="Show Netflix"]').click();await page.raw.locator('[aria-label="Edit service Rig Custom"]').click();const aliases=page.raw.locator('[aria-label="Matching metadata names"]');await aliases.fill('Peacock Theatre\nx\nRig Featured');await page.raw.getByRole('button',{name:'Save service',exact:true}).click();const beforeHidden=await row.elementHandle();await done();row=await refreshed(beforeHidden);await row.getByRole('tab',{name:/^Netflix(?:\s|$)/}).waitFor({state:'detached',timeout:20000});const stillCustom=await group(row,'Rig Custom'),hiddenOther=await group(row,'Other');assert(!stillCustom.includes(norm(hiddenOnly.Id))&&!hiddenOther.includes(norm(hiddenOnly.Id)),'A Netflix-only movie appeared in a visible group or Other after Netflix was hidden');assert(peacock.some(x=>stillCustom.includes(norm(x.Id)))&&netflix.every(x=>!hiddenOther.includes(norm(x.Id))),'Other or the edited custom service has incorrect membership');
  await page.reload();row=await services();assert(await row.getByRole('tab',{name:/^Netflix(?:\s|$)/}).count()===0,'Hidden service did not persist');const persisted=await group(row,'Rig Custom');assert(peacock.some(x=>persisted.includes(norm(x.Id)))&&!persisted.includes(norm(hiddenOnly.Id)),'Edited custom service did not persist');assert(!(await group(row,'Other')).includes(norm(hiddenOnly.Id)),'Hidden Netflix-only movie appeared in Other after reload');proof.checks.push({name:'detected metadata, overlap, Other, hidden state and persistence',custom:custom.length});
  const movie=peacock.find(x=>x.Type==='Movie');await page.navigate(new URL('web/#/details?id='+encodeURIComponent(movie.Id),base).href);await page.raw.locator('#itemDetailPage .overview').first().waitFor({state:'attached',timeout:30000});
  const synopsis=await page.evaluate(()=>{const native=document.querySelector('#itemDetailPage .overview'),text=Array.from({length:85},(_,i)=>'word'+i).join(' ');if(!native)return null;native.textContent=text;return text;});assert(synopsis,'Native details overview missing');await page.waitFor(text=>document.querySelector('.mq-detail-synopsis-preview')?.textContent===text,{timeout:15000},synopsis);assert(await page.raw.locator('.mq-detail-synopsis button').count()===0,'Inline synopsis offers a Read more button');const preview=page.raw.locator('.mq-detail-synopsis-preview');await preview.scrollIntoViewIfNeeded();const geometry=await preview.evaluate(node=>{const style=getComputedStyle(node),range=document.createRange();range.selectNodeContents(node);range.setStart(node.firstChild,node.firstChild.length-6);const end=range.getBoundingClientRect(),rect=node.getBoundingClientRect();return{height:rect.height,clientHeight:node.clientHeight,scrollHeight:node.scrollHeight,clamp:style.webkitLineClamp,end:{top:end.top,bottom:end.bottom,left:end.left,right:end.right},viewport:{width:innerWidth,height:innerHeight}};});assert(geometry.height>0&&geometry.scrollHeight<=geometry.clientHeight+1&&(!geometry.clamp||geometry.clamp==='none')&&geometry.end.bottom>0&&geometry.end.top<geometry.viewport.height&&geometry.end.right>0&&geometry.end.left<geometry.viewport.width,'Inline synopsis is clipped or its ending cannot be reached: '+JSON.stringify(geometry));proof.checks.push({name:'native details full inline synopsis',geometry});
  proof.passed=true;console.log('PASS native Featured, service customization and inline details');
 }catch(error){proof.error=String(error.stack||error);if(page)await page.screenshot(path.join(output,'featured-services-failure.png')).catch(()=>{});throw error;}
 finally{fs.writeFileSync(path.join(output,'featured-services-proof.json'),JSON.stringify(proof,null,2)+'\n');if(browser)await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});

/* Diagnostic stock-Jellyfin baseline for an old native detail completion after
 * native sign-out. This does not prove a Velvetfin behavior or suppress errors. */
'use strict';
const fs=require('node:fs'),path=require('node:path');
const {launch,sleep}=require('./playwright');const {credentials,apiGet,logout}=require('./run');
const arg=(name,fallback)=>{const index=process.argv.indexOf('--'+name);return index<0?fallback:process.argv[index+1]};
const ensure=(ok,message)=>{if(!ok)throw Error(message)};
async function login(page,base,person,first){
 if(first)await page.navigate(new URL('web/',base).href);const deadline=Date.now()+45000;let submitted=false;
 while(Date.now()<deadline){const manual=page.raw.locator('.btnManual:visible'),name=page.raw.locator('#txtManualName:visible');if(await name.count()&&!submitted){await name.fill(person.Name);await page.raw.locator('#txtManualPassword:visible').fill(person.Password);await name.evaluate(node=>node.closest('form').requestSubmit());submitted=true}else if(!submitted&&!await name.count()&&await manual.count())await manual.first().click();
  const c=await credentials(page);if(c?.UserId===person.Id&&await page.raw.getByRole('button',{name:/user menu/i}).isVisible().catch(()=>false))return c;await sleep(100)
 }
 throw Error('stock native login timeout');
}
async function main(){
 const base=arg('base'),output=path.resolve(arg('output')),people=JSON.parse(fs.readFileSync(arg('people'),'utf8')).users,browser=await launch({base,engine:arg('engine','chromium'),layout:arg('layout','desktop'),pidFile:arg('pid-file')}),tests=[];
 try{
  for(const type of ['Movie','Episode']){
   const page=await browser.newPage();let release,releaseAncestor;const ancestorGate=new Promise(resolve=>releaseAncestor=resolve),gate=new Promise(resolve=>release=resolve),captured=new Promise(resolve=>page.capturePending=resolve);let held,ancestor;
   const record={name:'Stock native '+type+' pending detail account switch',stock:true,behaviours:[],passed:false};
   try{
    const a=await login(page,base,people['adult-new'],true);ensure(!await page.evaluate(()=>!!document.querySelector('script[src*="/velvetfin/"],.mqh-root,.mqx-hbtn')),'stock baseline contains plugin');const items=await apiGet(base,a,`/Items?userId=${a.UserId}&IncludeItemTypes=${type}&Recursive=true&Limit=1`),item=items.Items[0];ensure(item,'missing native detail item');
    await page.context.route('**/*',async route=>{const request=route.request(),url=new URL(request.url());if(!ancestor&&request.method()==='GET'&&url.pathname.toLowerCase().endsWith('/items/'+item.Id.toLowerCase()+'/ancestors')){ancestor={url:request.url(),requestedAt:Date.now(),fault:'Native request transport held until native logout invalidates its original token'};try{await ancestorGate;const response=await route.fetch(),body=await response.body();ancestor.status=response.status();ancestor.releasedAt=Date.now();await route.fulfill({response,body});ancestor.delivered=true}catch(error){ancestor.error=String(error.message)}return}if(held||request.method()!=='GET'||!url.pathname.toLowerCase().endsWith('/items/'+item.Id.toLowerCase()))return route.fallback();held={url:request.url(),requestedAt:Date.now()};page.capturePending();try{const response=await route.fetch(),body=await response.body();held.status=response.status();await gate;held.releasedAt=Date.now();await route.fulfill({response,body});held.delivered=true}catch(error){held.error=String(error.message)}});
    await page.navigate(new URL('web/#/details?id='+item.Id,base).href);await Promise.race([captured,sleep(20000).then(()=>{throw Error('stock detail request not intercepted')})]);await sleep(500);await logout(page);releaseAncestor();await sleep(200);const start=page.requests.length;const b=await login(page,base,people['one-library'],false);release();await sleep(1500);await page.captureInitiators();
    record.firstUserId=a.UserId;record.secondUserId=b.UserId;record.item={Id:item.Id,Type:item.Type};record.pending=held;record.pendingAncestors=ancestor;record.afterRequests=page.requests.slice(start).map(row=>({...row,body:row.body&&/authenticatebyname/i.test(row.url)?'REDACTED_AUTH':row.body}));record.badResponses=page.badResponses;record.console=page.console.filter(row=>['error','warning'].includes(row.type));record.initiators=page.nativeTraffic;record.exceptions=page.exceptions;record.final=await page.evaluate(()=>({url:location.href,plugin:!!document.querySelector('[src*="/velvetfin/"],.mqh-root,.mqx-hbtn'),text:document.body.innerText.slice(0,600)}));ensure(!record.final.plugin,'stock baseline gained plugin');record.passed=held.status===200&&held.delivered===true&&a.UserId!==b.UserId;
   }catch(error){record.error=String(error.stack||error)}finally{release();releaseAncestor();await page.screenshot(path.join(output,'stock-'+type+'.png')).catch(()=>{});fs.writeFileSync(path.join(output,'stock-'+type+'.json'),JSON.stringify(record,null,2)+'\n');await page.context.close()}
   tests.push(record);console.log(JSON.stringify({name:record.name,completed:record.passed,badResponses:record.badResponses?.map(row=>({url:row.url,status:row.status})),error:record.error?.split('\n')[0]}));
  }
 }finally{await browser.close()}
 fs.writeFileSync(path.join(output,'navigation-stock-receipt.json'),JSON.stringify({passed:tests.length===2&&tests.every(test=>test.passed),stock:true,tests,scope:'Upstream diagnostic baseline only. Captured native HTTP errors remain explicit observations, not positive Velvetfin proof.'},null,2)+'\n');process.exitCode=tests.every(test=>test.passed)?0:1;
}
main().catch(error=>{console.error(error.stack||error);process.exitCode=1});

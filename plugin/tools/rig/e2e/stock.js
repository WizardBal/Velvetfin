'use strict';
const fs=require('node:fs'),path=require('node:path');const {launch,sleep}=require('./playwright');const {credentials}=require('./run');
const arg=(key,fallback)=>{const i=process.argv.indexOf('--'+key);return i<0?fallback:process.argv[i+1];};
async function one(b,base,index){const p=await b.newPage();try{await require('./native-login').signIn(p,base,arg('user'),arg('password'));const before=await credentials(p);if(!before)throw new Error('native login failed');const injected=await p.evaluate(()=>!!document.querySelector('[src*="/velvetfin/"],.mqh-root,.mqx-hbtn'));if(injected)throw new Error('stock control contains Velvetfin');await sleep(Number(arg('stock-idle-seconds','0'))*1000);const reqStart=p.requests.length;await p.raw.getByRole('button',{name:/user menu/i}).click();await p.raw.getByRole('menuitem',{name:/sign out/i}).click();await sleep(1500);const after=await credentials(p);const requests=p.requests.slice(reqStart).filter(x=>/\/Sessions\/Logout/.test(x.url));const responses=p.badResponses.filter(x=>/\/Sessions\/Logout/.test(x.url));return{index,passed:!after&&!responses.length,stock:true,singleNativeUiClick:true,logoutRequestCount:requests.length,tokenRemoved:!after,requests,failedResponses:responses,console:p.console,initiators:await p.evaluate(()=>window.__vfTraffic||[]),duplicateNativeLogout:requests.length>1,upstream500:responses.some(x=>x.status===500)};}finally{await p.context.close();}}
const norm=id=>String(id||'').replace(/-/g,'').toLowerCase();
async function assertStock(page){
 const state=await page.evaluate(()=>({foreign:!!document.querySelector('#velvetfin-theme,#velvetfin-dashboard,#velvetfin-config,[class*="mqh-"],[class*="mqx-"]'),global:!!window.Velvetfin,
  assets:[...document.querySelectorAll('script[src],link[href]')].some(node=>/velvetfin|marquee/i.test(node.getAttribute('src')||node.getAttribute('href')||'')),
  resources:performance.getEntriesByType('resource').some(entry=>/\/(?:velvetfin|marquee)\/|\/velvetfin\.js(?:[?#]|$)/i.test(new URL(entry.name,location.href).pathname))}));
 if(state.foreign||state.global||state.assets||state.resources||page.requests.some(row=>/\/(?:velvetfin|marquee)\//i.test(new URL(row.url).pathname)))throw Error('Stock General contains or requested Velvetfin assets');
}
async function general(browser,base){
 const file=arg('people');if(!file)throw Error('Stock General requires --people');
 const adminPerson=JSON.parse(fs.readFileSync(file,'utf8')).users?.admin;
 if(!adminPerson?.Id||!adminPerson.Name||typeof adminPerson.Password!=='string')throw Error('Stock General admin fixture is incomplete');
 const page=await browser.newPage();let primary,result;
 try{
  await require('./native-login').signIn(page,base,adminPerson.Name,adminPerson.Password);
  const signedIn=await credentials(page);if(!signedIn?.AccessToken||norm(signedIn.UserId)!==norm(adminPerson.Id))throw Error('Stock General actor differs from owned admin');
  const admin=await require('./native-probe-auth').nativeHeaders(page,signedIn.AccessToken);
  if(norm(admin.userId)!==norm(adminPerson.Id))throw Error('Stock General native actor differs from owned admin');
  const response=await fetch(new URL('Users/'+encodeURIComponent(admin.userId),admin.base+'/'),{headers:admin.headers,signal:AbortSignal.timeout(15000)});
  if(!response.ok||(await response.json()).Policy?.IsAdministrator!==true)throw Error('Stock General requires actual native administrator');
  await assertStock(page);
  const target=new URL('web/#/dashboard/settings',base.replace(/\/$/,'')+'/');
  await page.navigate(target.href);
  await page.waitFor(()=>{const root=document.querySelector('#dashboardGeneralPage.page.type-interior:not(.hide)');return root&&root.getBoundingClientRect().width>0&&root.querySelector('input[name="ServerName"]');},{timeout:30000});
  await assertStock(page);
  result=await require('./j28-theme-scope').verifyGeneralSave(page,admin);
 }catch(error){primary=error;}
 try{await assertStock(page);}catch(error){primary=primary?new AggregateError([primary,error],'Stock General validation and stock isolation failed'):error;}
 try{await page.context.close();}catch(error){primary=primary?new AggregateError([primary,error],'Stock General validation and cleanup failed'):error;}
 if(primary)throw primary;
 console.log(JSON.stringify({stock:true,general:true,passed:true,...result}));
}
async function main(){const base=arg('base'),out=arg('output');const b=await launch({engine:arg('engine','chromium'),layout:arg('layout','desktop'),base,pidFile:arg('pid-file')});const results=[];try{if(process.argv.includes('--stock-general')){await general(b,base);return;}for(let i=0;i<Number(arg('stock-iterations','20'));i++){const result=await one(b,base,i);results.push(result);fs.writeFileSync(path.join(out,'stock-logout-receipt.json'),JSON.stringify({passed:results.every(x=>x.passed),stock:true,results,upstream500Observed:results.some(x=>x.upstream500)},null,2)+'\n');console.log(JSON.stringify({index:i,passed:result.passed,requests:result.logoutRequestCount,failedResponses:result.failedResponses,upstream500:result.upstream500}));}process.exitCode=results.every(x=>x.passed)?0:1;}finally{await b.close();}}
main().catch(e=>{console.error(e);process.exitCode=1});

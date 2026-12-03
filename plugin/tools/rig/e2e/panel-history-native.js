/* Disposable loopback diagnostic: exercises real Jellyfin routing and Back. */
'use strict';
const fs=require('node:fs'),path=require('node:path');
const {launch}=require('./playwright');
const {signIn,credentials}=require('./run');
const {waitForHomeRow}=require('./home-row-wait');
function arg(name,fallback){const i=process.argv.indexOf('--'+name);return i<0?fallback:process.argv[i+1];}
function check(value,message){if(!value)throw Error(message);}
async function main(){
 const base=arg('base'),output=arg('output'),url=new URL(base);
 check(['http:','https:'].includes(url.protocol)&&['127.0.0.1','localhost','[::1]'].includes(url.hostname)&&process.env.VELVETFIN_RIG_RUN,'Requires a disposable loopback rig');
 const proof={schema:'panel-history-native/v1',passed:false,engine:arg('engine','chromium'),steps:[]};let browser,page;
 try{
  browser=await launch({base,engine:proof.engine,layout:arg('layout','desktop'),pidFile:arg('pid-file')});page=await browser.newPage();
  await signIn(page,base,arg('user'),arg('password'));const auth=await credentials(page),serverId=await page.evaluate(()=>window.ApiClient?.serverId?.());
  await page.navigate(new URL('web/#/home',base).href);await waitForHomeRow(page.raw,{userId:auth.UserId,serverId});
  const raw=page.raw;
  async function mark(){return raw.evaluate(()=>{const root=document.querySelector('#homeTab > .mqh-root');window.__vfBackRoot=root;return {url:location.href,accent:document.documentElement.style.getPropertyValue('--mq-accent-rgb')};});}
  async function open(){await raw.locator('.mqx-hbtn:visible').first().click();await raw.locator('.mqx-scrim .mqx-panel:visible').waitFor({state:'visible',timeout:15000});}
  async function back(){await raw.evaluate(()=>new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('No popstate')),5000);window.addEventListener('popstate',()=>{clearTimeout(timer);resolve();},{once:true});history.back();}));}
  let before=await mark();await open();
  await raw.evaluate(()=>{const node=document.querySelector('.mqx-panel input[type=color]');node.value='#123456';node.dispatchEvent(new Event('input',{bubbles:true}));});
  check(await raw.evaluate(()=>document.documentElement.style.getPropertyValue('--mq-accent-rgb')==='18 52 86'),'Draft look did not render');
  await back();await raw.locator('.mqx-scrim').waitFor({state:'detached',timeout:10000});
  check(await raw.evaluate(previous=>location.href===previous.url&&document.querySelector('#homeTab > .mqh-root')===window.__vfBackRoot&&document.documentElement.style.getPropertyValue('--mq-accent-rgb')===previous.accent,before),'Back changed Jellyfin page/root or failed to undo look');
  proof.steps.push('customize-back-preserves-page-and-discards-preview');
  await open();await raw.locator('.mqx-panel .mqx-x').click();await raw.waitForFunction(()=>!history.state?.velvetfinPanel);
  check(await raw.evaluate(previous=>location.href===previous.url&&document.querySelector('#homeTab > .mqh-root')===window.__vfBackRoot,before),'UI close changed Jellyfin page/root');
  await open();await back();await raw.locator('.mqx-scrim').waitFor({state:'detached'});proof.steps.push('ui-close-and-reopen');
  const feed=raw.locator('.mqh-row-link').first();await feed.click();await raw.locator('.mqh-browse:visible').waitFor({state:'visible'});
  before=await mark();const browse=await raw.evaluate(()=>{window.__vfBackBrowse=document.querySelector('.mqh-browse');return location.href;});
  await open();await back();await raw.locator('.mqx-scrim').waitFor({state:'detached'});
  check(await raw.evaluate(expected=>location.href===expected&&document.querySelector('.mqh-browse')===window.__vfBackBrowse,browse),'Back changed the feed');
  proof.steps.push('customize-back-preserves-see-all');proof.passed=true;
 } finally {if(browser)await browser.close();fs.mkdirSync(output,{recursive:true});fs.writeFileSync(path.join(output,'panel-history-native.json'),JSON.stringify(proof,null,2)+'\n');}
}
main().catch(error=>{console.error(error);process.exitCode=1;});

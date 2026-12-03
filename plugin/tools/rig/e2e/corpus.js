'use strict';
const path=require('node:path');const {Faults}=require('./faults');const {signIn,credentials,apiGet}=require('./run');const {sleep}=require('./playwright');
const assert=(v,m)=>{if(!v)throw new Error(m);};
// proves: VF-0409 -- a consumed malformed current record causes no POST and preserves real server bytes.
async function storedData(browser,{base,user,password,output}){
 const values=[null,[],42,'string',{}, {CustomPrefs:[]},{CustomPrefs:42},{CustomPrefs:{home:[]}},{CustomPrefs:{look:{accent:'#fff'}}}];const results=[];
 for(let i=0;i<values.length;i++){
  const target='velvetfin';
  const page=await browser.newPage(),faults=new Faults(page.context);await faults.install();
  const rule=faults.set({pattern:'/DisplayPreferences/'+target,method:'GET',kind:'json',value:values[i]});
  const record={target,index:i,value:values[i],passed:false};
  try{
   await signIn(page,base,user,password);const c=await credentials(page);const before=await apiGet(base,c,`/DisplayPreferences/velvetfin?userId=${c.UserId}&client=velvetfin`);const start=page.requests.length;
   await page.click('.mqx-hbtn');await page.waitFor(()=>document.querySelector('.mqx-panel'));
   const featured=await page.evaluate(()=>{const selects=document.querySelectorAll('.mqx-panel select[aria-label="Featured titles"]');if(selects.length!==1)throw Error('expected exactly one Featured titles select');const select=selects[0];return {current:select.value,next:Array.from(select.options).find(option=>!option.disabled&&!option.closest('optgroup[disabled]')&&option.value!==select.value)?.value};});
   assert(typeof featured.next==='string','Featured titles has no different enabled option');await page.raw.locator('.mqx-panel select[aria-label="Featured titles"]').selectOption(featured.next);
   const selected=await page.evaluate(()=>document.querySelector('.mqx-panel select[aria-label="Featured titles"]').value);assert(selected===featured.next&&selected!==featured.current,'Featured titles did not change before save');await page.click('.mqx-done');
   await page.waitFor(()=>{const panel=document.querySelector('.mqx-panel'),error=panel?.querySelector('.mqx-service-save-error'),done=panel?.querySelector('.mqx-done');return !!error&&!error.hidden&&error.getClientRects().length>0&&error.textContent.includes('Settings could not be saved')&&!!done&&!done.disabled;});await sleep(400);
   const after=await apiGet(base,c,`/DisplayPreferences/velvetfin?userId=${c.UserId}&client=velvetfin`);
   const writes=page.requests.slice(start).filter(x=>x.method==='POST'&&/DisplayPreferences\/velvetfin/.test(x.url));
   assert(rule.hits>0,'stored-data fault was not consumed');assert(!writes.length,'unreadable record authorized a preferences write');assert(JSON.stringify(before.CustomPrefs)===JSON.stringify(after.CustomPrefs),'unreadable record was overwritten');assert(!page.exceptions.length,'unreadable record caused uncaught browser exception');
   await page.click('.mqx-x');await page.waitFor(()=>!document.querySelector('.mqx-panel'));
   record.passed=true;record.serverUnchanged=true;record.behaviours=['VF-0409'];
  }catch(error){record.error=String(error.stack||error);await page.screenshot(path.join(output,`stored-${target}-${i}.png`)).catch(()=>{});}
  record.faults=faults.events;record.requests=page.requests;record.console=page.console;results.push(record);await faults.clear();await page.context.close();
 }
 return{passed:results.every(x=>x.passed),results,behaviorIds:results.every(x=>x.passed)?['VF-0409']:[]};
}
module.exports={storedData};

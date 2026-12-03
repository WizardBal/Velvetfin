'use strict';
const {credentials,apiGet}=require('./run');const {sleep}=require('./playwright');
const assert=(value,message)=>{if(!value)throw new Error(message);};
async function run(page,base,e){
 const extra=require('./journeys-extra'),c=await credentials(page),route=`/DisplayPreferences/velvetfin?userId=${c.UserId}&client=velvetfin`,original=await apiGet(base,c,route),settings=await apiGet(base,c,'/Velvetfin/Settings');
 async function open(){await extra.panel(page);const ids=await page.raw.locator('.mqx-panel button[aria-controls][aria-expanded=false]').evaluateAll(nodes=>nodes.map(node=>node.getAttribute('aria-controls')));for(const id of ids)await page.raw.locator('.mqx-panel button[aria-controls="'+id+'"]').click();}
 async function restore(){await extra.call(base,c,'POST',route,original);await page.reload();await page.waitFor(()=>document.querySelector('.mqx-hbtn'),{timeout:30000});}
 try{
  await open();
  // proves: VF-0473 -- actual native Customize option text against the served public schema.
  await require('./featured-wording').verify(page,'.mqx-panel [aria-label="Featured titles"]',e);
  const customAccent=page.raw.locator('.mqx-panel [aria-label="Custom accent colour"]');
  await customAccent.waitFor({state:'visible'});
  const customAccentGradient=await customAccent.evaluate(input=>{
   const reference=document.createElement('input');reference.type='color';
   reference.style.backgroundImage='conic-gradient(rgb(255, 59, 48), rgb(255, 204, 0), rgb(52, 199, 89), rgb(10, 132, 255), rgb(191, 90, 242), rgb(255, 59, 48))';
   input.after(reference);
   const images={actual:getComputedStyle(input).backgroundImage,expected:getComputedStyle(reference).backgroundImage};
   reference.remove();return images;
  });
  assert(customAccentGradient.expected.startsWith('conic-gradient(')&&customAccentGradient.actual===customAccentGradient.expected,'the native Customize accent wheel has a different gradient');
  e.dom.push({customAccentGradient:customAccentGradient.actual});
  const plans=await page.raw.locator('.mqx-panel [role=switch],.mqx-panel [role=radio],.mqx-panel select,.mqx-panel input,.mqx-panel .mqx-chip').evaluateAll(nodes=>nodes.map((node,index)=>({index,tag:node.tagName,type:node.type,role:node.getAttribute('role'),label:node.getAttribute('aria-label')||node.textContent.trim(),value:node.value,checked:node.getAttribute('aria-checked'),pressed:node.getAttribute('aria-pressed'),feed:node.closest('[data-feed]')?.dataset.feed,group:node.closest('[role=radiogroup]')?.getAttribute('aria-label'),visible:node.getBoundingClientRect().width>0})).filter(x=>x.visible));await page.press('Escape');assert(plans.length>=25,'actual Customize control registry unexpectedly small');
  for(const plan of plans){await open();const target=page.raw.locator('.mqx-panel [role=switch],.mqx-panel [role=radio],.mqx-panel select,.mqx-panel input,.mqx-panel .mqx-chip').nth(plan.index);await target.scrollIntoViewIfNeeded();let expected;
   if(plan.tag==='SELECT'){const values=await target.locator('option').evaluateAll(nodes=>nodes.map(node=>node.value));expected=values.find(value=>value!==plan.value);await target.selectOption(expected);}
   else if(plan.type==='range'){await target.focus();await target.press('End');expected=await target.inputValue();}
   else if(plan.type==='color'){expected=plan.value==='#00aaff'?'#aa5500':'#00aaff';await target.fill(expected);}
   else{await target.click();expected=plan.role==='switch'?await target.getAttribute('aria-checked'):plan.role==='radio'?await target.getAttribute('aria-checked'):await target.getAttribute('aria-pressed');}
   const preview=await page.evaluate(()=>({accent:getComputedStyle(document.documentElement).getPropertyValue('--mq-accent-rgb'),radius:getComputedStyle(document.documentElement).getPropertyValue('--mq-radius'),blur:getComputedStyle(document.documentElement).getPropertyValue('--mq-blur')}));
   const during=await apiGet(base,c,route);assert(JSON.stringify(during.CustomPrefs)===JSON.stringify(original.CustomPrefs),'control preview wrote before Done: '+plan.label);
   await extra.close(page);await page.reload();await page.waitFor(()=>document.querySelector('.mqx-hbtn'),{timeout:30000});const saved=await apiGet(base,c,route);await open();const fresh=page.raw.locator('.mqx-panel [role=switch],.mqx-panel [role=radio],.mqx-panel select,.mqx-panel input,.mqx-panel .mqx-chip').nth(plan.index);const actual=plan.tag==='SELECT'||['range','color'].includes(plan.type)?await fresh.inputValue():plan.role==='switch'||plan.role==='radio'?await fresh.getAttribute('aria-checked'):await fresh.getAttribute('aria-pressed');assert(actual===expected,'Customize did not retain '+plan.label+': '+actual+' != '+expected);e.dom.push({control:plan,expected,actual,preview,savedCustomPrefs:saved.CustomPrefs});if(e.recordStep)await e.recordStep('customize-control-'+plan.index);await page.press('Escape');await restore();
  }
  for(const method of ['escape','outside']){const before=await apiGet(base,c,route),start=page.requests.length;await open();const colour=page.raw.locator('.mqx-color');await colour.fill('#ff22aa');if(method==='escape')await page.press('Escape');else await page.raw.mouse.click(1,100);await page.waitFor(()=>!document.querySelector('.mqx-panel'));await sleep(200);const after=await apiGet(base,c,route);assert(JSON.stringify(before.CustomPrefs)===JSON.stringify(after.CustomPrefs),'dismiss saved preview '+method);assert(!page.requests.slice(start).some(request=>request.method==='POST'&&request.url.includes('/DisplayPreferences/velvetfin')),'dismiss emitted a preference POST '+method);e.dom.push({dismiss:method,serverUnchanged:true,noPreferencePost:true});if(e.recordStep)await e.recordStep('customize-dismiss-'+method);}
  assert(JSON.stringify(settings)===JSON.stringify(await apiGet(base,c,'/Velvetfin/Settings')),'personal Customize changed administrator settings');e.server={controlCount:plans.length,settingsUnchanged:true,originalCustomPrefs:original.CustomPrefs};
 }finally{await page.press('Escape').catch(()=>{});await restore();await extra.home(page,base);}
}
module.exports={run};

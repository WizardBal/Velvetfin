'use strict';
async function verify(page,selector,e){
 const observed=await page.evaluate(async selector=>{
  const schema=await ApiClient.getJSON(ApiClient.getUrl('Velvetfin/Schema'));
  const options=document.querySelector(selector)?.options;
  return {published:schema.heroChoices.filter(x=>x.key==='auto'||x.key==='latest'),labels:options?Object.fromEntries([...options].filter(x=>x.value==='auto'||x.value==='latest').map(x=>[x.value,x.textContent])):null};
 },selector);
 const auto=observed.published.find(x=>x.key==='auto'),latest=observed.published.find(x=>x.key==='latest');
 if(!auto||!latest||auto.label!=='Balanced mix'||auto.unwatchedOnly!==false||latest.label!=='Newly added'||latest.unwatchedOnly!==true||observed.labels?.auto!=='Balanced mix'||observed.labels?.latest!=='Newly added (unwatched only)')throw Error('VF-0473 published Featured wording differs from rendered options: '+JSON.stringify(observed));
 e.dom.push({featuredWording:observed,selector});e.behaviorIds=[...new Set([...(e.behaviorIds||[]),'VF-0473'])];
}
module.exports={verify};

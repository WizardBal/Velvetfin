/* Native horizontal rows are tested separately from horizontal PAGE scrolling. */
'use strict';
const assert=(condition,message)=>{if(!condition)throw Error(message);};
async function snapshot(page,selector,value){return page.evaluate(({selector,value})=>{
 const scrollers=[...document.querySelectorAll('.emby-scroller')],rect=node=>{const b=node.getBoundingClientRect();return{left:b.left,right:b.right,top:b.top,bottom:b.bottom,width:b.width,height:b.height};},viewport={width:innerWidth,height:innerHeight,scrollWidth:document.documentElement.scrollWidth,scrollX,scrollY};
 const wide=[...document.querySelectorAll('body *')].filter(node=>{const b=node.getBoundingClientRect(),style=getComputedStyle(node);return b.width>0&&b.height>0&&style.visibility!=='hidden'&&style.display!=='none'&&!node.closest('.hide,[hidden]')&&(b.right>innerWidth+2||b.left< -2);}).map(node=>({tag:node.tagName,id:node.id,className:String(node.className),scroller:scrollers.indexOf(node.closest('.emby-scroller'))}));
 const rows=scrollers.map((node,index)=>{const slider=node.querySelector('.scrollSlider'),owner=node.closest('.emby-scroller-container'),style=getComputedStyle(node);return{index,id:owner?.id||null,className:owner?.className||null,box:rect(node),overflowX:style.overflowX,overflowY:style.overflowY,clipPath:style.clipPath,transform:slider&&getComputedStyle(slider).transform,cardCount:slider?.querySelectorAll('.card').length||0};});
 const labels=[...document.querySelectorAll(selector)].flatMap(root=>[root,...root.querySelectorAll('*')]).filter(node=>node instanceof HTMLInputElement?node.value===value:node.childElementCount===0&&node.textContent===value).map(node=>{const style=getComputedStyle(node),b=rect(node);let clipping=null;for(let parent=node.parentElement;parent&&parent!==document.body;parent=parent.parentElement){const computed=getComputedStyle(parent);if(computed.textOverflow==='ellipsis'&&['hidden','clip'].includes(computed.overflowX)){clipping={box:rect(parent),textOverflow:computed.textOverflow,overflowX:computed.overflowX};break;}}return{tag:node.tagName,box:b,clientWidth:node.clientWidth,scrollWidth:node.scrollWidth,overflowX:style.overflowX,textOverflow:style.textOverflow,whiteSpace:style.whiteSpace,input:node instanceof HTMLInputElement,clipping};});
 return{viewport,wide,rows,labels};
 },{selector,value});}
async function pageScrollProbe(page){return page.evaluate(async()=>{const before={x:scrollX,y:scrollY},frame=()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));scrollTo(100000,before.y);await frame();const attempted={x:scrollX,y:scrollY};scrollTo(before.x,before.y);await frame();return{before,attempted,restored:{x:scrollX,y:scrollY}};});}
function labelOkay(label,width){const clipped=label.clipping;return clipped?clipped.textOverflow==='ellipsis'&&['hidden','clip'].includes(clipped.overflowX)&&clipped.box.width>0&&clipped.box.left>=-2&&clipped.box.right<=width+2:label.box.width>0&&label.box.left>=-2&&label.box.right<=width+2&&(label.scrollWidth<=label.clientWidth+2||label.input||label.textOverflow==='ellipsis'&&['hidden','clip'].includes(label.overflowX));}
function labelErrors(sample){return sample.labels.length&&sample.labels.every(label=>labelOkay(label,sample.viewport.width))?[]:['Literal label is outside the viewport or clipped without explicit ellipsis'];}
function geometryErrors(baseline,changed,probe,navigation){
 const errors=[];if(!baseline||!changed||!probe||!Array.isArray(navigation))return['Actual original/changed page geometry and native navigation evidence required'];
 if(!changed.labels.length||!changed.labels.every(label=>labelOkay(label,changed.viewport.width)))errors.push('Literal label is outside the viewport or clipped without explicit ellipsis');
 if(changed.viewport.width!==baseline.viewport.width||Math.abs(changed.viewport.scrollWidth-baseline.viewport.scrollWidth)>2)errors.push('Changed text altered the original page width');
 if(probe.attempted.x!==0||probe.restored.x!==probe.before.x||probe.restored.y!==probe.before.y)errors.push('Actual horizontal page scroll was possible or not restored');
 const affected=[...new Set(changed.wide.map(row=>row.scroller))];
 if(affected.includes(-1))errors.push('Wide content is not inside an actual native horizontal card scroller');
 for(const index of affected){
  const row=changed.rows[index],old=baseline.rows[index],proof=navigation.find(value=>value.index===index);
  if(!row||!old||row.id!==old.id||row.cardCount!==old.cardCount||!['hidden','clip','auto','scroll'].includes(row.overflowX)||row.box.left< -2||row.box.right>changed.viewport.width+2||Math.abs(row.box.width-old.box.width)>2)errors.push('Original native scroller clipping or geometry changed');
  if(!proof||proof.exposed!==true||proof.restored!==true||proof.cardId!==proof.afterCardId||proof.beforeTransform===proof.afterTransform||proof.beforeTransform!==proof.restoredTransform)errors.push('Actual native horizontal control did not expose and restore the same offscreen card');
 }
 return errors;
}
async function nativeNavigation(page,baseline){
 const proofs=[],saved=await page.evaluate(()=>({x:scrollX,y:scrollY}));
 try{for(const index of [...new Set(baseline.wide.map(row=>row.scroller))]){
  assert(index>=0,'Overflow outside actual native card scroller');const scroller=page.raw.locator('.emby-scroller').nth(index),owner=scroller.locator('xpath=..'),slider=scroller.locator('.scrollSlider').first();
  const target=await scroller.evaluate(node=>{const clip=node.getBoundingClientRect();return[...node.querySelectorAll('.card[data-id]')].map(card=>({id:card.dataset.id,box:card.getBoundingClientRect()})).filter(card=>card.box.left>=clip.right).sort((a,b)=>a.box.left-b.box.left)[0]?.id||null;});assert(target,'No real offscreen native card is available for navigation proof');
  const beforeTransform=await slider.evaluate(node=>getComputedStyle(node).transform),next=owner.locator('.emby-scrollbuttons-button[data-direction="right"]'),previous=owner.locator('.emby-scrollbuttons-button[data-direction="left"]');await next.click();
  await page.waitFor(({index,id})=>{const s=document.querySelectorAll('.emby-scroller')[index],card=s.querySelector('.card[data-id="'+id+'"]'),b=s.getBoundingClientRect(),c=card?.getBoundingClientRect();return c&&c.left>=b.left-2&&c.right<=b.right+2;},{timeout:10000},{index,id:target});
  const after=await scroller.evaluate((node,id)=>({transform:getComputedStyle(node.querySelector('.scrollSlider')).transform,id:node.querySelector('.card[data-id="'+id+'"]')?.dataset.id}),target);await previous.click();await page.waitFor(({index,transform})=>getComputedStyle(document.querySelectorAll('.emby-scroller')[index].querySelector('.scrollSlider')).transform===transform,{timeout:10000},{index,transform:beforeTransform});
  const restoredTransform=await slider.evaluate(node=>getComputedStyle(node).transform);proofs.push({index,cardId:target,afterCardId:after.id,beforeTransform,afterTransform:after.transform,restoredTransform,exposed:true,restored:restoredTransform===beforeTransform});
 }}finally{await page.evaluate(({x,y})=>scrollTo(x,y),saved);}
 return proofs;
}
module.exports={snapshot,pageScrollProbe,geometryErrors,nativeNavigation,labelErrors};

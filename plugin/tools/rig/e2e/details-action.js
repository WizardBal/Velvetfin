'use strict';

// Select a real item-details action, never the play/resume surface of a card.
async function clickDetails(page,{required=true,timeout=30000}={}){
 const links=page.raw.locator('.mqh-row:not([data-row="libraries"]) .mqh-card[data-id] > .mqh-hit[data-action="link"]:visible');
 if(!required && !await links.count())return null;
 const hit=links.first(),card=hit.locator('..');
 await hit.waitFor({state:'visible',timeout});
 const id=await card.getAttribute('data-id');if(!id)throw Error('details card has no item ID');
 await hit.click();
 await page.waitFor(expected=>{const hash=location.hash,query=hash.includes('?')?hash.slice(hash.indexOf('?')+1):'';return /^#\/details(?:\?|$)/.test(hash)&&new URLSearchParams(query).get('id')?.toLowerCase()===expected.toLowerCase()&&document.querySelector('#itemDetailPage:not(.hide)');},{timeout:30000},id);
 return id;
}
module.exports={clickDetails};

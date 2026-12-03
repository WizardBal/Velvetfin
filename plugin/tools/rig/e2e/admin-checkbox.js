/* Use the native checkbox's visible associated label as the actual user does. */
'use strict';
async function setChecked(page,id,checked){
 if(typeof id!=='string'||!/^[A-Za-z][A-Za-z0-9_-]*$/.test(id)||typeof checked!=='boolean')throw Error('Invalid admin checkbox request');
 const input=page.raw.locator('#'+id),label=page.raw.locator('label.checkboxContainer').filter({has:input});
 if(await input.count()!==1||await label.count()!==1)throw Error('Native admin checkbox label is missing or ambiguous');
 if(await input.isChecked()===checked)return;
 await label.evaluate(element=>element.scrollIntoView({block:'center',inline:'nearest'}));await label.click();
 if(await input.isChecked()!==checked)throw Error('Native admin checkbox did not reach requested state');
}
module.exports={setChecked};

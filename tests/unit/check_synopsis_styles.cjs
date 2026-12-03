const {test}=require('node:test'),assert=require('node:assert/strict');
const {runtime}=require('../../tools/dom_runtime.cjs');
function detail(f){const page=f.document.createElement('section');page.id='itemDetailPage';page.innerHTML='<div class="detailPageWrapperContainer"><div class="detailPagePrimaryContainer"><div class="detailRibbon"></div><div class="detailSectionContent"><div class="overview"><p>Before <strong>formatted text</strong><style>body{display:none}</style> after</p></div></div></div></div>';f.document.body.append(page);return page;}
test('VF-0414 B5 metadata CSS in a managed synopsis stays literal and cannot hide the document',async t=>{
 const f=await runtime(t),page=detail(f),paragraph=page.querySelector('p'),strong=page.querySelector('strong');
 f.Details.arrange(page);await f.flush();
 assert.notEqual(f.w.getComputedStyle(f.document.body).display,'none','metadata stylesheet must not remain active');
 assert.equal(page.querySelector('.overview style'),null);
 assert(page.querySelector('.mq-detail-synopsis-preview').textContent.includes('body{display:none}'));
 assert.equal(page.querySelector('.overview p'),paragraph);assert.equal(page.querySelector('.overview strong'),strong);
 f.Details.restore(page);assert.notEqual(f.w.getComputedStyle(f.document.body).display,'none','leaving the custom page must not reactivate metadata CSS');
});
test('VF-0415 B5 a late native overview replacement cannot apply a new stylesheet',async t=>{
 const f=await runtime(t),page=detail(f);f.Details.arrange(page);await f.flush();
 const overview=page.querySelector('.overview');overview.innerHTML='<p>New story<style>html{display:none}</style></p>';await f.flush();
 assert.notEqual(f.w.getComputedStyle(f.document.documentElement).display,'none');assert.equal(overview.querySelector('style'),null);assert(page.querySelector('.mq-detail-synopsis-preview').textContent.includes('New story'));
});

const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {runtime}=require('../../tools/dom_runtime.cjs');
const {card}=require('../../tools/fixtures/jellyfin/library-card.cjs');
const html=name=>fs.readFileSync(path.join(__dirname,'../../tools/fixtures/jellyfin/header-'+name+'.html'),'utf8');
async function fixture(t){return runtime(t,{beforeRun(w){w.document.querySelector('.skinHeader').outerHTML='<div id="legacy-host">'+html('legacy')+'</div>';}});}
function modern(f){const mount=f.el('div');mount.innerHTML=html('modern');f.document.body.append(mount);return mount;}

test('T-RACE-9 Jellyfin Login releases the Customize button before the native actor changes',async t=>{
 const f=await fixture(t),button=f.document.querySelector('.mqx-hbtn'),actor=f.Data.scope();
 assert(button?.isConnected);
 const login=f.el('div',{id:'loginPage',class:'page'});f.document.body.append(login);
 f.w.history.replaceState(null,'','#/login?return=home');
 login.dispatchEvent(new f.w.CustomEvent('viewshow',{bubbles:true}));
 assert(!button.isConnected,'Login removes the native toolbar control synchronously');
 await f.flush();
 assert(f.Data.sessionLifetime.isActive(actor));
 assert(!button.isConnected);assert.equal(f.document.querySelectorAll('.mqx-hbtn').length,0);
 for(let i=0;i<3;i++)f.Customize.ensureButton();
 assert.equal(f.document.querySelectorAll('.mqx-hbtn').length,0);
 f.w.history.replaceState(null,'','#/home');f.Customize.ensureButton();
 const restored=f.document.querySelectorAll('.mqx-hbtn');assert.equal(restored.length,1);
 restored[0].click();await f.flush();assert(f.document.querySelector('.mqx-panel'));
});

// proves: VF-0324, VF-0373
test('native hidden legacy header hands its existing Customize button to the active React toolbar',async t=>{
 const f=await fixture(t),button=f.document.querySelector('.mqx-hbtn');assert(button.closest('.skinHeader'));f.document.querySelector('#legacy-host').style.display='none';const mount=modern(f);await f.flush();
 assert.equal(mount.querySelector('.mqx-hbtn'),button);assert.equal(f.document.querySelectorAll('.mqx-hbtn').length,1);assert(button.getClientRects().length);button.click();await f.flush();assert(f.document.querySelector('.mqx-panel'));
 for(let i=0;i<10;i++)f.Customize.ensureButton();assert.equal(f.document.querySelectorAll('.mqx-hbtn').length,1);
});
test('header visibility-only changes and replacement move or recreate one working control',async t=>{
 const f=await fixture(t),mount=modern(f);await f.flush();const button=mount.querySelector('.mqx-hbtn');assert(button);
 mount.hidden=true;await f.flush();assert.equal(f.document.querySelector('.skinHeader .mqx-hbtn'),button);
 mount.hidden=false;await f.flush();assert.equal(mount.querySelector('.mqx-hbtn'),button);
 mount.style.visibility='hidden';await f.flush();assert.equal(f.document.querySelector('.skinHeader .mqx-hbtn'),button);mount.style.visibility='visible';await f.flush();assert.equal(mount.querySelector('.mqx-hbtn'),button);
 mount.remove();f.document.querySelector('#legacy-host').hidden=true;const next=modern(f);await f.flush();assert(next.querySelector('.mqx-hbtn'));assert.equal(f.document.querySelectorAll('.mqx-hbtn').length,1);
 next.querySelector('.mqx-hbtn').remove();await f.flush();const repaired=next.querySelector('.mqx-hbtn');assert(repaired);repaired.click();await f.flush();assert(f.document.querySelector('.mqx-panel'));
});
test('Home body mutations leave the existing header alone and a replacement is still discovered',async t=>{
 const f=await fixture(t),button=f.document.querySelector('.mqx-hbtn');
 const query=f.document.querySelectorAll.bind(f.document);
 let headerScans=0;
 f.document.querySelectorAll=selector=>{
  if(selector==='.MuiAppBar-root, .skinHeader')headerScans++;
  return query(selector);
 };
 const content=f.el('main');
 f.document.body.append(content);
 await f.flush();
 content.append(f.el('div'));
 await f.flush();
 assert.equal(headerScans,0,'unrelated DOM changes must not revisit the header');
 assert.equal(f.document.querySelector('.mqx-hbtn'),button);
 const replacement=modern(f);
 await f.flush();
 assert.equal(replacement.querySelector('.mqx-hbtn'),button);
 assert.equal(query('.mqx-hbtn').length,1);
});

test('R-7 Home-only batches skip native repair traversal and mixed batches still name native cards', async t => {
 const f = await runtime(t, {home:true});
 const root = f.Home.root;
 assert(root?.isConnected);
 const marker = f.el('span');
 const closest = marker.closest;
 let repairChecks = 0;
 marker.closest = function (selector) {
  if (selector === '.mqh-root') repairChecks++;
  return closest.call(this, selector);
 };
 root.append(marker);
 await f.flush();
 assert.equal(repairChecks, 0, 'native repairs must not inspect children inserted entirely inside Home');

 const library = f.el('div', {class:'itemsContainer'});
 library.innerHTML = card('library-test', 'Movie', {title:'Native card', image:true, progress:25});
 const nativeImage = library.querySelector('img');
 const nativeProgress = library.querySelector('[role="progressbar"]');
 assert.equal(nativeImage.getAttribute('alt'), null);
 root.append(f.el('span'));
 f.document.body.append(library);
 await f.flush();
 assert.equal(nativeImage.getAttribute('alt'), '', 'the native caption still describes the redundant image');
 assert.equal(nativeProgress.getAttribute('aria-label'), 'Playback progress');
});
test('React toolbar without an adjacent action box still exposes Customize beside the avatar',async t=>{
 const f=await fixture(t);f.document.querySelector('#legacy-host').hidden=true;const mount=modern(f),user=mount.querySelector('[aria-controls="app-user-menu"]');while(user.parentElement.previousElementSibling)user.parentElement.previousElementSibling.remove();await f.flush();
 const button=mount.querySelector('.mqx-hbtn');assert(button);assert.equal(button.parentElement,user.parentElement.parentElement);assert.equal(button.nextElementSibling,user.parentElement);assert.equal(f.document.querySelectorAll('.mqx-hbtn').length,1);f.Customize.ensureButton();assert.equal(f.document.querySelectorAll('.mqx-hbtn').length,1);
});
test('the only React header moves its Customize button into an action box mounted later', async t => {
 const f = await fixture(t);
 f.document.querySelector('#legacy-host').remove();
 const mount = modern(f);
 const userBox = mount.querySelector('[aria-controls="app-user-menu"]').parentElement;
 const actions = userBox.previousElementSibling;
 actions.remove();
 await f.flush();

 const button = mount.querySelector('.mqx-hbtn');
 assert(button);
 assert.equal(button.parentElement, userBox.parentElement);
 userBox.before(actions);
 await f.flush();

 assert.equal(actions.querySelector('.mqx-hbtn'), button);
 assert.equal(f.document.querySelectorAll('.mqx-hbtn').length, 1);
 button.click();
 await f.flush();
 assert(f.document.querySelector('.mqx-panel'));
});
for (const variant of ['React', 'legacy']) {
 test(`the settled ${variant} Customize host needs no geometry read`, async t => {
  const f = await fixture(t);
  let nativeButton;
  if (variant === 'React') {
   f.document.querySelector('#legacy-host').remove();
   nativeButton = modern(f).querySelector('[aria-controls="app-user-menu"]');
   await f.flush();
  } else {
   nativeButton = f.document.querySelector('.headerUserButton');
  }
  const customize = f.document.querySelector('.mqx-hbtn');
  assert(customize);
  const host = customize.parentElement;
  nativeButton.getClientRects = () => assert.fail('the settled host forced a layout read');

  f.Customize.ensureButton();

  assert.equal(f.document.querySelector('.mqx-hbtn'), customize);
  assert.equal(customize.parentElement, host);
 });
}

test('R-7 Customize ignores avatars inside a native display-none container', async t => {
 const f = await fixture(t);
 const legacy = f.document.querySelector('#legacy-host');
 const legacyAvatar = legacy.querySelector('.headerUserButton');
 const checks = [];
 legacyAvatar.checkVisibility = () => {
  checks.push('legacy');
  return legacy.style.display !== 'none';
 };
 const button = f.document.querySelector('.mqx-hbtn');
 button.remove();
 legacy.style.display = 'none';

 f.Customize.ensureButton();
 assert.deepEqual(checks, [], 'an explicitly parked toolbar needs no style lookup');
 assert.equal(f.document.querySelector('.mqx-hbtn'), null);

 const react = modern(f);
 const reactAvatar = react.querySelector('[aria-controls="app-user-menu"]');
 let reactVisible = true;
 reactAvatar.checkVisibility = () => {
  checks.push('React');
  return reactVisible;
 };
 f.Customize.ensureButton();
 const active = react.querySelector('.mqx-hbtn');
 assert(active);
 assert.deepEqual(checks.splice(0), ['React'], 'a new live toolbar still verifies visibility');

 f.Customize.ensureButton();
 assert.equal(react.querySelector('.mqx-hbtn'), active);
 assert.deepEqual(checks, [], 'the settled React button ignores the parked legacy toolbar');

 legacy.style.display = '';
 reactVisible = false;
 f.Customize.ensureButton();
 assert.equal(legacy.querySelector('.mqx-hbtn'), active, 'a CSS-hidden React toolbar still falls back to live legacy');
 assert.deepEqual(checks, ['React', 'legacy']);
});

test('hidden-first duplicate React headers, missing headers and resize never strand the control',async t=>{
 const f=await fixture(t),hidden=modern(f);hidden.style.display='none';const active=modern(f);await f.flush();assert(!hidden.querySelector('.mqx-hbtn'));assert(active.querySelector('.mqx-hbtn'));
 active.remove();f.document.querySelector('#legacy-host').hidden=true;await f.flush();assert(!f.document.querySelector('.mqx-hbtn'));hidden.style.display='block';f.w.dispatchEvent(new f.w.Event('resize'));await f.flush();assert(hidden.querySelector('.mqx-hbtn'));
});

test('R-7 a new Customize host uses native visibility without reading its geometry', async t => {
 const f = await fixture(t);
 const button = f.document.querySelector('.mqx-hbtn');
 const hidden = modern(f), active = modern(f);
 hidden.style.visibility = 'hidden';
 const reads = [];
 for (const mount of [hidden, active]) {
  const avatar = mount.querySelector('[aria-controls="app-user-menu"]');
  avatar.checkVisibility = options => {
   assert.equal(options.checkVisibilityCSS, true);
   reads.push(mount);
   return mount === active;
  };
  avatar.getClientRects = () => assert.fail('selecting the new toolbar forced a geometry read');
 }

 f.Customize.ensureButton();

 assert.deepEqual(reads, [hidden, active]);
 assert.equal(active.querySelector('.mqx-hbtn'), button);
 assert.equal(hidden.querySelector('.mqx-hbtn'), null);
 assert.equal(f.document.querySelectorAll('.mqx-hbtn').length, 1);
});

test('R-7 a signed-in native view defers Customize visibility until the frame', async t => {
 const f = await runtime(t, {home:true});
 const page = f.document.querySelector('#indexPage');
 const button = f.document.querySelector('.mqx-hbtn');
 const mount = modern(f);
 const avatar = mount.querySelector('[aria-controls="app-user-menu"]');
 let reads = 0;
 avatar.checkVisibility = () => { reads++; return true; };
 f.setUser('next');
 page.dispatchEvent(new f.w.CustomEvent('viewbeforeshow', {bubbles:true}));
 page.dispatchEvent(new f.w.CustomEvent('viewshow', {bubbles:true}));

 const prematureReads = reads;
 await f.flush();
 assert.equal(prematureReads, 0, 'the native event handlers do not flush toolbar styles');
 assert(reads > 0, 'the scheduled work checks the active native toolbar');
 assert.equal(mount.querySelector('.mqx-hbtn'), button);
 assert.equal(f.document.querySelectorAll('.mqx-hbtn').length, 1);
});

const {test}=require('node:test');
const assert=require('node:assert/strict');
const {runtime}=require('../../tools/dom_runtime.cjs');
const fs=require('node:fs'),path=require('node:path');
// Read the actual native glyphs; dashboard actions have no action attributes.
const nativeIcons=fs.readFileSync(path.join(__dirname,'../../.test-results/rig-runtime-12.2/jellyfin-web/node_modules.@mui.icons-material.bundle.js'),'utf8');
const iconPaths=new Map([...nativeIcons.matchAll(/"path",\{d:"([^"]+)"\}\),"(\w+)"\)/g)].map(match=>[match[2],match[1]]));
const iconPath=name=>{assert(iconPaths.has(name),'native '+name+' icon is missing');return iconPaths.get(name);};
const libraryCreate=(icon='PlaylistAdd')=>'<header class="MuiAppBar-root"><div class="MuiToolbar-root padded-left padded-right"><button type="button" class="MuiButtonBase-root MuiButton-contained"><svg class="MuiSvgIcon-root" aria-hidden="true"><path d="'+iconPath(icon)+'"></path></svg></button></div></header>';
const pathField=(name='CachePath',label='Cache path',icon='Search')=>'<div class="MuiFormControl-root MuiTextField-root"><label for="path-'+name+'" class="MuiInputLabel-root">'+label+'</label><div class="MuiFilledInput-root"><input id="path-'+name+'" name="'+name+'" value="/fixture/media"><div class="MuiInputAdornment-root"><button type="button" class="MuiIconButton-root MuiIconButton-edgeEnd"><svg class="MuiSvgIcon-root" aria-hidden="true"><path d="'+iconPath(icon)+'"></path></svg></button></div></div></div>';
const nativeTask=(icon='PlayArrow')=>'<li class="MuiListItem-root"><a class="MuiListItemButton-root" href="#/dashboard/tasks/fixture-task"><div class="MuiListItemText-root"><h3 class="MuiTypography-root MuiTypography-h3">Scan media library</h3></div></a><div class="MuiListItemSecondaryAction-root"><button type="button" class="MuiIconButton-root"><svg class="MuiSvgIcon-root" aria-hidden="true"><path d="'+iconPath(icon)+'"></path></svg></button></div></li>';

const nativeDeviceAction=(icon='Delete')=>'<button type="button" class="MuiIconButton-root MuiIconButton-colorError" disabled><svg class="MuiSvgIcon-root" aria-hidden="true"><path d="'+iconPath(icon)+'"></path></svg></button>';

const nativeGuideLogin=()=>'<form class="formLogin"><div style="height:0;overflow:hidden"><input type="text" name="fakeusernameremembered" tabindex="-1"><input type="password" name="fakepasswordremembered" tabindex="-1"></div><label>Username<input class="txtUser" autocomplete="off" required></label><label>Password<input class="txtPass" type="password" autocomplete="off" required></label><button type="submit">Save</button></form>';

const nativeGuideTimes=()=>'<div class="timeslotHeaders scrollX guideScroller"><div class="timeslotHeadersInner"><div class="timeslotHeader">12:00</div><div class="timeslotHeader">12:30</div></div></div>';

const {wizardCard}=require('../../tools/fixtures/jellyfin/library-card.cjs');
const wizardLibraries=cards=>'<main id="wizardLibraryPage" class="page"><div id="divVirtualFolders" class="itemsContainer">'+cards+'</div></main>';

test('F-14 wizard library menu has a name on initial load and retains its native action', async t => {
 const f = await runtime(t, {beforeRun(w) {
  w.location.hash = '#/wizard/library';
  w.document.body.insertAdjacentHTML('beforeend', wizardLibraries(wizardCard('library-one','Movies & shorts')));
 }});
 const card = f.document.querySelector('#divVirtualFolders .card');
 const menu = card.querySelector('.btnCardMenu');
 assert.equal(menu.getAttribute('aria-label'), 'More options for Movies & shorts');
 let clicks = 0;
 menu.addEventListener('click', () => clicks++);
 menu.click();
 assert.equal(clicks, 1);
 assert.equal(card.querySelector('.btnCardMenu'), menu);
 assert.equal(card.querySelector('.cardText').textContent, 'Movies & shorts');
});

test('F-14 late wizard library cards follow their title and preserve supplied and unrelated names', async t => {
 const f = await runtime(t);
 f.w.location.hash = '#/wizard/library';
 const host = f.document.createElement('div');
 host.innerHTML = wizardLibraries(wizardCard('library-one','Old title') + wizardCard('library-two','Native title',1))
  + wizardCard('outside','Outside');
 const [menu, native, unrelated] = host.querySelectorAll('.btnCardMenu');
 native.setAttribute('aria-label','Native options');
 f.document.body.append(host);
 await f.flush();
 assert.equal(menu.getAttribute('aria-label'), 'More options for Old title');
 assert.equal(native.getAttribute('aria-label'), 'Native options');
 assert.equal(unrelated.getAttribute('aria-label'), null);
 const title = menu.closest('.card').querySelector('.cardText');
 title.textContent = 'Renamed library';
 await f.flush();
 assert.equal(menu.getAttribute('aria-label'), 'More options for Renamed library');
 title.textContent = '';
 await f.flush();
 assert.equal(menu.getAttribute('aria-label'), null);
});

const logPage = '<main id="logPage" class="page"><div class="MuiButtonGroup-root"><button>Copy</button><button>Download</button><button>Watch</button></div><div><code><pre style="overflow:auto;white-space:pre-wrap">First line\nSecond line</pre></code></div></main>';

test('F-14 native log output accepts keyboard focus with either look and preserves its content and controls', async t => {
 for (const theme of [true, false]) {
  const f = await runtime(t, {config: {theme}, beforeRun(w) {
   w.location.hash = '#/dashboard/logs/example.log';
   w.document.body.insertAdjacentHTML('beforeend', logPage);
  }});
  const pre = f.document.querySelector('#logPage code > pre');
  assert.equal(pre.getAttribute('tabindex'), '0');
  pre.focus();
  assert.equal(f.document.activeElement, pre);
  assert.equal(pre.textContent, 'First line\nSecond line');
  assert.equal(pre.style.overflow, 'auto');
  const watch = f.document.querySelector('#logPage button:last-child');
  let clicks = 0;
  watch.addEventListener('click', () => clicks++);
  pre.textContent += '\nWatch update';
  await f.flush();
  assert.equal(f.document.querySelector('#logPage pre'), pre);
  assert.equal(f.document.activeElement, pre);
  watch.click();
  assert.equal(clicks, 1);
 }
});

test('F-14 native log output added later preserves explicit tab order and stays scoped to log files', async t => {
 const f = await runtime(t);
 const observerCount = f.observers.length;
 const host = f.document.createElement('div');
 f.document.body.append(host);
 f.w.location.hash = '#/dashboard/logs';
 host.innerHTML = logPage;
 await f.flush();
 assert.equal(host.querySelector('pre').getAttribute('tabindex'), null);
 f.w.location.hash = '#/dashboard/logs/example.log?view=full';
 host.innerHTML = logPage.replace('<pre ', '<pre tabindex="-1" ');
 await f.flush();
 assert.equal(host.querySelector('pre').tabIndex, -1);
 host.innerHTML = logPage.replace('</main>', '<pre>Unrelated output</pre></main>');
 await f.flush();
 const [pre, unrelated] = host.querySelectorAll('pre');
 assert.equal(pre.getAttribute('tabindex'), '0');
 assert.equal(unrelated.getAttribute('tabindex'), null);
 assert.equal(f.observers.length, observerCount);
});

function nativeBackground(f) {
 const doc=f.document;doc.body.insertAdjacentHTML('beforeend','<div class="backgroundContainer backgroundContainer-transparent"></div><div class="backdropContainer hide"></div><div id="videoOsdPage" class="page"></div>');doc.documentElement.classList.add('transparentDocument');
 const calls=[];f.w.Dashboard={setBackdropTransparency(mode){calls.push(mode);if(mode==='none'){doc.documentElement.classList.remove('transparentDocument');doc.querySelector('.backgroundContainer').classList.remove('backgroundContainer-transparent');doc.querySelector('.backdropContainer').classList.remove('hide');}}};
 const leave=()=>doc.getElementById('videoOsdPage').dispatchEvent(new f.w.Event('viewbeforehide',{bubbles:true}));return{calls,leave};
}

test('F-14 leaving idle video restores native page backgrounds with either look',async t=>{
 for(const theme of [true,false]){
  const f=await runtime(t,{config:{theme}}),{calls,leave}=nativeBackground(f),count=f.observers.length;
  f.document.body.append(f.document.createElement('audio'));leave();
  assert.deepEqual(calls,['none']);assert(!f.document.documentElement.classList.contains('transparentDocument'));assert(!f.document.querySelector('.backgroundContainer').classList.contains('backgroundContainer-transparent'));assert(!f.document.querySelector('.backdropContainer').classList.contains('hide'));
  leave();assert.deepEqual(calls,['none'],'already-restored native state must be left alone');assert.equal(f.observers.length,count);
 }
});

test('F-14 entering a React page restores an idle video background without a hide event',async t=>{
 for(const theme of [true,false]){
  const f=await runtime(t,{config:{theme}}),{calls}=nativeBackground(f),video=f.document.getElementById('videoOsdPage'),next=f.document.createElement('div');next.id='dashboardGeneralPage';next.className='page';f.document.body.append(next);
  const show=node=>node.dispatchEvent(new f.w.Event('viewshow',{bubbles:true}));show(next);assert.deepEqual(calls,[],'ordinary page events must not claim unrelated transparency');
  show(video);assert.deepEqual(calls,[],'video itself stays transparent');
  const stale=f.document.createElement('div');stale.className='page hide';f.document.body.append(stale);show(stale);assert.deepEqual(calls,[],'hidden page event must not clear the current video');
  video.remove();show(next);assert.deepEqual(calls,['none'],'React unmount can omit the outgoing legacy hide event');assert(!f.document.documentElement.classList.contains('transparentDocument'));
  f.document.documentElement.classList.add('transparentDocument');show(next);assert.deepEqual(calls,['none'],'finished video ownership must be released');
 }
});

test('F-14 idle video cleanup preserves active renderers, native shells and other pages',async t=>{
 const f=await runtime(t),{calls,leave}=nativeBackground(f);
 for(const markup of ['<div class="videoPlayerContainer"></div>','<div class="youtubePlayerContainer"></div>','<video></video>']){
  const host=f.document.createElement('div');host.innerHTML=markup;f.document.body.append(host);leave();assert.deepEqual(calls,[],'active renderer background changed');assert(f.document.documentElement.classList.contains('transparentDocument'));host.remove();
 }
 f.w.NativeShell={};leave();assert.deepEqual(calls,[],'native app video can render outside the document');delete f.w.NativeShell;
 f.document.getElementById('itemDetailPage').dispatchEvent(new f.w.Event('viewbeforehide',{bubbles:true}));assert.deepEqual(calls,[],'another page changed playback background');
 const native=f.w.Dashboard;delete f.w.Dashboard;assert.doesNotThrow(leave);f.w.Dashboard={};assert.doesNotThrow(leave);f.w.Dashboard=native;
 leave();assert.deepEqual(calls,['none'],'cleanup must resume once the protected renderer is gone');
});

test('F-14 native guide time headers accept keyboard focus with either look and preserve native handlers',async t=>{
 for(const theme of [true,false]){
  const f=await runtime(t,{config:{theme},beforeRun(w){w.location.hash='#/livetv?tab=1';w.document.body.insertAdjacentHTML('beforeend','<div class="page libraryPage">'+nativeGuideTimes()+'</div>');}}),header=f.document.querySelector('.timeslotHeaders');
  assert.equal(header.getAttribute('tabindex'),'0');header.focus();assert.equal(f.document.activeElement,header);let scrolls=0;header.addEventListener('scroll',()=>scrolls++);header.dispatchEvent(new f.w.Event('scroll'));assert.equal(scrolls,1);assert.equal(f.document.querySelector('.timeslotHeaders'),header);assert.equal(header.textContent,'12:0012:30');
 }
});

test('F-14 late guide time headers retain native tab choices and exclude other routes and controls',async t=>{
 const f=await runtime(t);f.w.location.hash='#/livetv?tab=1';await f.flush();const count=f.observers.length,host=f.document.createElement('div');host.className='page libraryPage';host.innerHTML=nativeGuideTimes();f.document.body.append(host);await f.flush();assert.equal(host.firstElementChild.tabIndex,0);assert.equal(f.observers.length,count);
 for(const value of ['-1','2']){host.innerHTML=nativeGuideTimes();host.firstElementChild.setAttribute('tabindex',value);await f.flush();assert.equal(host.firstElementChild.getAttribute('tabindex'),value);}
 host.innerHTML=nativeGuideTimes().replace('timeslotHeaders scrollX guideScroller','scrollX');await f.flush();assert(!host.firstElementChild.hasAttribute('tabindex'));
 f.w.location.hash='#/movies';host.innerHTML=nativeGuideTimes();await f.flush();assert(!host.firstElementChild.hasAttribute('tabindex'));
});

test('F-14 guide focus preserves an explicit empty tabindex at startup and on replacement',async t=>{
 const f=await runtime(t,{beforeRun(w){
  w.location.hash='#/livetv?tab=1';
  w.document.body.insertAdjacentHTML('beforeend','<div id="guide-fixture" class="page libraryPage">'+nativeGuideTimes()+'</div>');
  w.document.querySelector('#guide-fixture .timeslotHeaders').setAttribute('tabindex','');
 }});
 const host=f.document.querySelector('#guide-fixture'),header=host.firstElementChild;
 assert.equal(header.getAttribute('tabindex'),'','startup must keep the native attribute');
 const replacement=header.cloneNode(true);header.replaceWith(replacement);await f.flush();
 assert.equal(host.firstElementChild,replacement);
 assert.equal(replacement.getAttribute('tabindex'),'','mutation delivery must keep the native attribute');
});

test('F-14 hidden native guide autofill decoys stay out of the accessibility tree with either look',async t=>{
 for(const theme of [true,false]){
  const f=await runtime(t,{config:{theme},beforeRun(w){w.document.body.insertAdjacentHTML('beforeend','<div class="page" id="liveTvGuideProviderPage">'+nativeGuideLogin()+'</div>');}}),form=f.document.querySelector('.formLogin'),trap=form.firstElementChild,inputs=[...trap.children];
  assert.equal(trap.getAttribute('aria-hidden'),'true');assert.deepEqual(inputs.map(n=>[n.type,n.name,n.tabIndex,n.disabled]),[['text','fakeusernameremembered',-1,false],['password','fakepasswordremembered',-1,false]]);assert.equal(trap.style.height,'0px');assert.equal(trap.style.overflow,'hidden');
  assert(!form.querySelector('.txtUser').closest('[aria-hidden="true"]'));assert(!form.querySelector('.txtPass').closest('[aria-hidden="true"]'));assert.equal(form.querySelectorAll('label').length,2);assert.equal(form.querySelector('button').type,'submit');
  const real=form.querySelector('.txtUser');real.value='fixture';let changes=0;real.addEventListener('input',()=>changes++);real.dispatchEvent(new f.w.Event('input',{bubbles:true}));assert.equal(changes,1);assert.equal(real.value,'fixture');assert.equal(real.required,true);assert.equal(form.firstElementChild.children[0],inputs[0]);
 }
});

test('F-14 guide autofill repair handles late forms without hiding visible or unrelated fields',async t=>{
 const f=await runtime(t),count=f.observers.length,page=f.document.createElement('div');page.className='page';page.id='liveTvGuideProviderPage';page.innerHTML=nativeGuideLogin();f.document.body.append(page);await f.flush();assert.equal(page.querySelector('.formLogin > div').getAttribute('aria-hidden'),'true');assert.equal(f.observers.length,count);
 const prior=page.querySelector('.formLogin > div');prior.append(f.document.createElement('input'));await f.flush();assert(!prior.hasAttribute('aria-hidden'));
 for(const change of [trap=>{trap.style.height='auto';},trap=>{trap.style.overflow='visible';},trap=>{trap.firstElementChild.tabIndex=0;},trap=>{trap.firstElementChild.name='actualUsername';},trap=>{trap.append(f.document.createElement('input'));},trap=>{trap.setAttribute('aria-hidden','false');}]){page.innerHTML=nativeGuideLogin();const trap=page.querySelector('.formLogin > div');change(trap);await f.flush();assert.notEqual(trap.getAttribute('aria-hidden'),'true');}
 const unrelated=f.document.createElement('div');unrelated.className='page';unrelated.innerHTML=nativeGuideLogin();f.document.body.append(unrelated);await f.flush();assert(!unrelated.querySelector('.formLogin > div').hasAttribute('aria-hidden'));
});

test('F-14 native device delete controls are named while current-device deletion stays disabled',async t=>{
 for(const theme of [true,false]){
  const f=await runtime(t,{config:{theme},beforeRun(w){w.location.hash='#/dashboard/devices';w.document.body.insertAdjacentHTML('beforeend','<div class="page" id="devicesPage">'+nativeDeviceAction()+'</div>');}}),button=f.document.querySelector('#devicesPage button');
  assert.equal(button.getAttribute('aria-label'),'Delete device');assert.equal(button.disabled,true);let clicks=0;button.addEventListener('click',()=>clicks++);button.click();assert.equal(clicks,0);
  button.disabled=false;button.click();assert.equal(clicks,1);assert.equal(f.document.querySelector('#devicesPage button'),button);
 }
});

test('F-14 late device delete controls preserve native alternatives and unrelated actions',async t=>{
 const f=await runtime(t);f.w.location.hash='#/dashboard/devices';await f.flush();const count=f.observers.length,page=f.document.createElement('div');page.id='devicesPage';page.className='page';page.innerHTML=nativeDeviceAction();f.document.body.append(page);await f.flush();assert.equal(page.querySelector('button').getAttribute('aria-label'),'Delete device');assert.equal(f.observers.length,count);
 page.querySelector('button').append('Native delete');await f.flush();assert(!page.querySelector('button').hasAttribute('aria-label'));
 for(const [attr,value] of [['title','Native delete'],['aria-label','Native delete'],['aria-labelledby','native-delete']]){page.innerHTML=nativeDeviceAction();const named=page.querySelector('button');named.setAttribute(attr,value);await f.flush();assert.equal(named.getAttribute('aria-label'),attr==='aria-label'?value:null);}
 page.innerHTML=nativeDeviceAction();await f.flush();page.querySelector('path').setAttribute('d',iconPath('Add'));page.querySelector('button').append(f.document.createElement('span'));await f.flush();assert(!page.querySelector('button').hasAttribute('aria-label'));
 page.innerHTML=nativeDeviceAction();page.querySelector('button').innerHTML='<span aria-label="Native remove">Remove</span>';await f.flush();assert(!page.querySelector('button').hasAttribute('aria-label'));
 page.insertAdjacentHTML('afterend',nativeDeviceAction());await f.flush();assert(!page.nextElementSibling.hasAttribute('aria-label'));
 f.w.location.hash='#/dashboard/unrelated';page.innerHTML=nativeDeviceAction();await f.flush();assert(!page.querySelector('button').hasAttribute('aria-label'));
});

test('F-14 native task actions follow task titles and run/stop state with either look',async t=>{
 for(const theme of [true,false]){
  const f=await runtime(t,{config:{theme},beforeRun(w){w.location.hash='#/dashboard/tasks';w.document.body.insertAdjacentHTML('beforeend','<ul>'+nativeTask()+'</ul>');}}),button=f.document.querySelector('.MuiIconButton-root'),link=f.document.querySelector('a.MuiListItemButton-root');
  assert.equal(button.getAttribute('aria-label'),'Run task: Scan media library');let clicks=0;button.addEventListener('click',()=>clicks++);button.click();assert.equal(clicks,1);assert.equal(link.getAttribute('href'),'#/dashboard/tasks/fixture-task');
  button.innerHTML='<svg class="MuiSvgIcon-root" aria-hidden="true"><path d="'+iconPath('Stop')+'"></path></svg>';await f.flush();assert.equal(button.getAttribute('aria-label'),'Stop task: Scan media library');assert.equal(f.document.querySelector('.MuiIconButton-root'),button);
  link.querySelector('h3').textContent='Refresh library';await f.flush();assert.equal(button.getAttribute('aria-label'),'Stop task: Refresh library');button.disabled=true;button.click();assert.equal(clicks,1);
 }
});

test('F-14 late task actions preserve supplied names and stay inside known list controls',async t=>{
 const f=await runtime(t);f.w.location.hash='#/dashboard/tasks';await f.flush();const count=f.observers.length,host=f.document.createElement('ul');host.innerHTML=nativeTask();f.document.body.append(host);await f.flush();assert.equal(host.querySelector('button').getAttribute('aria-label'),'Run task: Scan media library');assert.equal(f.observers.length,count);
 host.querySelector('button').append('Native run');await f.flush();assert(!host.querySelector('button').hasAttribute('aria-label'));
 for(const [attr,value] of [['title','Native task action'],['aria-label','Native task action'],['aria-labelledby','native-task-action']]){host.innerHTML=nativeTask();const named=host.querySelector('button');named.setAttribute(attr,value);await f.flush();assert.equal(named.getAttribute('aria-label'),attr==='aria-label'?value:null);}
 host.innerHTML=nativeTask();await f.flush();host.querySelector('button').innerHTML='<svg class="MuiSvgIcon-root" aria-hidden="true"><path d="'+iconPath('Add')+'"></path></svg>';await f.flush();assert(!host.querySelector('button').hasAttribute('aria-label'));
 host.innerHTML=nativeTask();host.querySelector('a').href='#/unrelated';await f.flush();assert(!host.querySelector('button').hasAttribute('aria-label'));
 f.w.location.hash='#/dashboard/tasks/fixture-task';host.innerHTML=nativeTask();await f.flush();assert(!host.querySelector('button').hasAttribute('aria-label'));
});

test('F-14 native path browse buttons use their field labels with either look and keep input and click behavior',async t=>{
 const routes={'settings':['CachePath','MetadataPath'],'networking':['CertificatePath'],'playback/transcoding':['TranscodingTempPath','FallbackFontPath'],'livetv/recordings':['RecordingPath','MovieRecordingPath','SeriesRecordingPath','RecordingPostProcessor']};
 for(const theme of [true,false])for(const [route,names] of Object.entries(routes)){
  const f=await runtime(t,{config:{theme},beforeRun(w){w.location.hash='#/dashboard/'+route;w.document.body.insertAdjacentHTML('beforeend',names.map(name=>pathField(name,'Label '+name)).join(''));}});
  for(const group of f.document.querySelectorAll('.MuiFormControl-root')){const button=group.querySelector('button'),input=group.querySelector('input');assert.equal(button.getAttribute('aria-label'),'Browse: Label '+input.name);let clicks=0;button.addEventListener('click',()=>clicks++);button.click();assert.equal(clicks,1);assert.equal(input.value,'/fixture/media');assert.equal(group.querySelector('button'),button);}
 }
});

test('F-14 late native path browse names preserve alternatives and reject unknown fields, icons and routes',async t=>{
 const f=await runtime(t);f.w.location.hash='#/dashboard/settings';await f.flush();const count=f.observers.length,host=f.document.createElement('div');host.innerHTML=pathField();const button=host.querySelector('button');button.disabled=true;f.document.body.append(host);await f.flush();assert.equal(button.getAttribute('aria-label'),'Browse: Cache path');assert(button.disabled);assert.equal(f.observers.length,count);
 host.querySelector('label').textContent='Media cache';await f.flush();assert.equal(button.getAttribute('aria-label'),'Browse: Media cache');host.querySelector('label').textContent='';await f.flush();assert.equal(button.getAttribute('aria-label'),'Browse for a path');button.append('Native browse');await f.flush();assert(!button.hasAttribute('aria-label'));
 for(const [attr,value] of [['title','Native browse'],['aria-label','Native browse'],['aria-labelledby','native-browse']]){host.innerHTML=pathField();const named=host.querySelector('button');named.setAttribute(attr,value);await f.flush();assert.equal(named.getAttribute('aria-label'),attr==='aria-label'?value:null);}
 host.innerHTML=pathField();await f.flush();const recycled=host.querySelector('button');host.querySelector('input').name='Unrelated';recycled.append(f.document.createElement('span'));await f.flush();assert(!recycled.hasAttribute('aria-label'));
 for(const markup of [pathField('Unrelated'),pathField('CachePath','Cache path','Add')]){host.innerHTML=markup;await f.flush();assert(!host.querySelector('button').hasAttribute('aria-label'));}
 f.w.location.hash='#/unrelated';host.innerHTML=pathField();await f.flush();assert(!host.querySelector('button').hasAttribute('aria-label'));
});

const imageUpload=()=>'<div class="page" id="userProfilePage"><div class="imagePlaceHolder"><input type="file" accept="image/*" id="uploadImage" style="opacity:0"><div id="image"></div></div><button id="btnAddImage" class="hide" title="Add an image"></button></div>';
const xmltvPicker=()=>'<div class="page"><form class="xmltvForm"><div class="inputContainer"><input is="emby-input" class="txtPath" label="File or URL" value="fixture.xml"><button type="button" is="paper-icon-button-light" id="btnSelectPath" class="emby-input-iconbutton"><span class="material-icons search" aria-hidden="true"></span></button></div></form></div>';

test('F-14 native XMLTV picker keeps its file control and handler with either look',async t=>{
 for(const theme of [true,false]){
  const f=await runtime(t,{config:{theme},beforeRun(w){w.document.body.insertAdjacentHTML('beforeend',xmltvPicker());}}),button=f.document.querySelector('#btnSelectPath'),input=f.document.querySelector('.txtPath');
  assert.equal(button.getAttribute('aria-label'),'Browse XMLTV file');let clicks=0;button.addEventListener('click',()=>clicks++);button.click();assert.equal(clicks,1);assert.equal(input.value,'fixture.xml');assert.equal(f.document.querySelector('#btnSelectPath'),button);
 }
});

test('F-14 late native XMLTV forms preserve supplied picker names and exclude unrelated forms',async t=>{
 const f=await runtime(t);await f.flush();const count=f.observers.length,host=f.document.createElement('div');host.innerHTML=xmltvPicker();const button=host.querySelector('button');button.disabled=true;f.document.body.append(host.firstElementChild);await f.flush();assert.equal(button.getAttribute('aria-label'),'Browse XMLTV file');assert(button.disabled);assert.equal(f.observers.length,count);
 button.append('Native browse');await f.flush();assert(!button.hasAttribute('aria-label'));
 for(const [attr,value] of [['title','Native file picker'],['aria-label','Native file picker'],['aria-labelledby','native-file-picker']]){f.document.querySelector('.xmltvForm').closest('.page').remove();host.innerHTML=xmltvPicker();const named=host.querySelector('button');named.setAttribute(attr,value);f.document.body.append(host.firstElementChild);await f.flush();assert.equal(named.getAttribute('aria-label'),attr==='aria-label'?value:null);}
 f.document.querySelector('.xmltvForm').closest('.page').remove();host.innerHTML=xmltvPicker();host.querySelector('form').className='otherForm';f.document.body.append(host.firstElementChild);await f.flush();assert(!f.document.querySelector('#btnSelectPath').hasAttribute('aria-label'));
});

test('F-14 native image upload uses its native action name and retains file selection with either look',async t=>{
 for(const theme of [true,false]){
  const f=await runtime(t,{config:{theme},beforeRun(w){w.document.body.insertAdjacentHTML('beforeend',imageUpload());}}),input=f.document.querySelector('#uploadImage');
  assert.equal(input.getAttribute('aria-label'),'Add an image');assert.equal(input.type,'file');assert.equal(input.accept,'image/*');assert.equal(input.style.opacity,'0');
  let selected;input.addEventListener('change',()=>{selected=input.files[0];});const file=new f.w.File(['image'],'fixture.png',{type:'image/png'});Object.defineProperty(input,'files',{value:[file]});input.dispatchEvent(new f.w.Event('change',{bubbles:true}));assert.equal(selected,file);assert.equal(f.document.querySelector('#uploadImage'),input);
  const action=f.document.querySelector('#btnAddImage');action.title='';action.textContent='Choose a profile picture';await f.flush();assert.equal(input.getAttribute('aria-label'),'Choose a profile picture');
  action.textContent='';await f.flush();assert.equal(input.getAttribute('aria-label'),'Upload image');
 }
});

test('F-14 late native image uploads preserve supplied names and remain scoped without extra observers',async t=>{
 const f=await runtime(t);await f.flush();const count=f.observers.length,host=f.document.createElement('div');host.innerHTML=imageUpload();const input=host.querySelector('input');input.disabled=true;f.document.body.append(host.firstElementChild);await f.flush();assert.equal(input.getAttribute('aria-label'),'Add an image');assert(input.disabled);assert.equal(f.observers.length,count);
 const label=f.document.createElement('label');label.htmlFor='uploadImage';label.textContent='Native image chooser';input.before(label);await f.flush();assert(!input.hasAttribute('aria-label'));
 for(const [attr,value] of [['aria-label','Native upload'],['aria-labelledby','native-upload'],['title','Native image']]){
  const page=f.document.querySelector('#userProfilePage');page.remove();host.innerHTML=imageUpload();const named=host.querySelector('input');named.setAttribute(attr,value);f.document.body.append(host.firstElementChild);await f.flush();assert.equal(named.getAttribute('aria-label'),attr==='aria-label'?value:null);
 }
 f.document.querySelector('#userProfilePage').remove();host.innerHTML=imageUpload();host.querySelector('.imagePlaceHolder').className='otherUploader';f.document.body.append(host.firstElementChild);await f.flush();assert(!f.document.querySelector('#uploadImage').hasAttribute('aria-label'));
});

const playbackSliders=()=>'<div id="videoOsdPage" class="page"><input type="range" class="osdPositionSlider" min="0" max="100" step=".01" value="27"><input type="range" class="osdVolumeSlider" min="0" max="100" step="1" value="43"></div><div id="nowPlayingPage" class="page"><input type="range" class="nowPlayingPositionSlider" value="27"><input type="range" class="nowPlayingVolumeSlider" value="43"></div>';
const miniPlayerSliders=()=>'<div class="nowPlayingBar"><div class="nowPlayingBarPositionContainer sliderContainer" dir="ltr"><input type="range" is="emby-slider" step=".01" min="0" max="100" value="27" class="slider-medium-thumb nowPlayingBarPositionSlider"></div><input type="range" is="emby-slider" step="1" min="0" max="100" value="43" class="nowPlayingBarVolumeSlider"></div>';
const queueArtwork=()=>'<div id="nowPlayingPage" class="page"><div class="nowPlayingSongName">Fixture Track 1</div><div class="nowPlayingPageImageContainer"><div class="nowPlayingPageImageContainerNoAlbum"><button data-action="link" class="cardImageContainer coveredImage cardContent cardContent-shadow itemAction"><span class="cardImageIcon material-icons album" aria-hidden="true"></span></button></div></div></div>';
const nativeBook=()=>'<div id="bookPlayer"><div id="bookOsdMount"><span class="bookOsdTitle">Fixture Book</span></div><div id="bookPlayerContainer"><iframe src="about:blank" sandbox="allow-same-origin" srcdoc="<p>Authored chapter</p>"></iframe></div></div>';
const nativeBookContents=()=>'<div id="dialogToc" class="dialog"><div class="topRightActionButtons"><button is="paper-icon-button-light" class="autoSize bookplayerButton btnBookplayerTocClose hide-mouse-idle-tv" tabindex="-1"><span class="material-icons bookplayerButtonIcon close" aria-hidden="true"></span></button></div><ul class="toc"><li><a href="#chapter">Chapter</a></li></ul></div>';

test('F-14 native book contents Close keeps its action and focus behavior with either look',async t=>{
 for(const theme of [true,false]){
  const f=await runtime(t,{config:{theme},beforeRun(w){w.document.body.insertAdjacentHTML('beforeend',nativeBookContents());}}),button=f.document.querySelector('.btnBookplayerTocClose');
  assert.equal(button.getAttribute('aria-label'),'Close table of contents');assert.equal(button.tabIndex,-1);let clicks=0;button.addEventListener('click',()=>clicks++);button.click();assert.equal(clicks,1);assert.equal(f.document.querySelector('.btnBookplayerTocClose'),button);
 }
});

test('F-14 late book contents Close preserves supplied alternatives and recycled ownership',async t=>{
 const f=await runtime(t);await f.flush();const count=f.observers.length,host=f.document.createElement('div');host.innerHTML=nativeBookContents();const button=host.querySelector('button');button.disabled=true;f.document.body.append(host);await f.flush();assert.equal(button.getAttribute('aria-label'),'Close table of contents');assert(button.disabled);assert.equal(f.observers.length,count);
 button.innerHTML='<img alt="Native close">';await f.flush();assert(!button.hasAttribute('aria-label'));
 for(const [attr,value] of [['aria-label','Native close'],['aria-labelledby','native-close'],['title','Native close']]){host.innerHTML=nativeBookContents();const native=host.querySelector('button');native.setAttribute(attr,value);await f.flush();assert.equal(native.getAttribute('aria-label'),attr==='aria-label'?value:null);}
 host.innerHTML=nativeBookContents();await f.flush();const recycled=host.querySelector('button');recycled.className='unrelated';recycled.append(f.document.createElement('span'));await f.flush();assert(!recycled.hasAttribute('aria-label'));
 host.innerHTML=nativeBookContents();host.querySelector('#dialogToc').removeAttribute('id');await f.flush();assert(!host.querySelector('button').hasAttribute('aria-label'));
});

test('F-14 native book frames receive the existing book title without changing authored content',async t=>{
 for(const theme of [true,false]){
  const f=await runtime(t,{config:{theme},beforeRun(w){w.document.body.insertAdjacentHTML('beforeend',nativeBook());}}),frame=f.document.querySelector('#bookPlayerContainer iframe');
  assert.equal(frame.getAttribute('aria-label'),'Book content: Fixture Book');assert.equal(frame.getAttribute('src'),'about:blank');assert.equal(frame.getAttribute('srcdoc'),'<p>Authored chapter</p>');assert.equal(frame.getAttribute('sandbox'),'allow-same-origin');
  f.document.querySelector('.bookOsdTitle').textContent='Replacement Book';await f.flush();assert.equal(frame.getAttribute('aria-label'),'Book content: Replacement Book');assert.equal(f.document.querySelector('#bookPlayerContainer iframe'),frame);
  f.document.querySelector('.bookOsdTitle').textContent='';await f.flush();assert.equal(frame.getAttribute('aria-label'),'Book content');
 }
});

test('F-14 late book frames preserve supplied names and stay inside the native reader',async t=>{
 const f=await runtime(t);await f.flush();const count=f.observers.length,host=f.document.createElement('div');
 for(const [attr,value] of [['title','Native chapter'],['aria-label','Native content'],['aria-labelledby','native-chapter']]){
  host.innerHTML=nativeBook();const frame=host.querySelector('iframe');frame.setAttribute(attr,value);f.document.body.append(host);await f.flush();assert.equal(frame.getAttribute('aria-label'),attr==='aria-label'?value:null);
 }
 host.innerHTML=nativeBook();await f.flush();const frame=host.querySelector('iframe');assert.equal(frame.getAttribute('aria-label'),'Book content: Fixture Book');frame.title='Late native chapter';frame.after(f.document.createElement('span'));await f.flush();assert(!frame.hasAttribute('aria-label'));assert.equal(f.observers.length,count);
 const outside=f.document.createElement('div');outside.innerHTML=nativeBook();outside.querySelector('#bookPlayer').removeAttribute('id');f.document.body.append(outside);await f.flush();assert(!outside.querySelector('iframe').hasAttribute('aria-label'));
 const unrelated=f.document.createElement('iframe');host.querySelector('#bookPlayer').append(unrelated);await f.flush();assert(!unrelated.hasAttribute('aria-label'));
});

test('F-14 native queue artwork action uses the current title without replacing its handler',async t=>{
 for(const theme of [true,false]){
  const f=await runtime(t,{config:{theme},beforeRun(w){w.document.body.insertAdjacentHTML('beforeend',queueArtwork());}}),button=f.document.querySelector('.nowPlayingPageImageContainer button');
  assert.equal(button.getAttribute('aria-label'),'Open Fixture Track 1');let clicks=0;button.addEventListener('click',()=>clicks++);button.click();assert.equal(clicks,1);assert.equal(button.dataset.action,'link');
  f.document.querySelector('.nowPlayingSongName').textContent='Fixture Track 2';await f.flush();assert.equal(button.getAttribute('aria-label'),'Open Fixture Track 2');assert.equal(f.document.querySelector('.nowPlayingPageImageContainer button'),button);
  f.document.querySelector('.nowPlayingSongName').textContent='';await f.flush();assert.equal(button.getAttribute('aria-label'),'Open playing item');
 }
});

test('F-14 native queue artwork names preserve supplied alternatives and stay scoped',async t=>{
 const f=await runtime(t);await f.flush();const count=f.observers.length,host=f.document.createElement('div');host.innerHTML=queueArtwork();const button=host.querySelector('button');button.disabled=true;f.document.body.append(host);await f.flush();assert.equal(button.getAttribute('aria-label'),'Open Fixture Track 1');assert(button.disabled);assert.equal(f.observers.length,count);
 button.innerHTML='<img alt="Supplied artwork action">';await f.flush();assert(!button.hasAttribute('aria-label'),'owned name overrides a supplied image alternative');
 for(const [attr,value] of [['aria-label','Native action'],['aria-labelledby','native-name'],['title','Native title']]){
  host.innerHTML=queueArtwork();const native=host.querySelector('button');native.setAttribute(attr,value);await f.flush();assert.equal(native.getAttribute('aria-label'),attr==='aria-label'?value:null);
 }
 host.innerHTML=queueArtwork();await f.flush();const recycled=host.querySelector('button');recycled.dataset.action='play';recycled.append(f.document.createElement('span'));await f.flush();assert(!recycled.hasAttribute('aria-label'),'a recycled action retained an Open label');
 host.innerHTML=queueArtwork();host.querySelector('.page').removeAttribute('id');await f.flush();assert(!host.querySelector('button').hasAttribute('aria-label'),'unrelated artwork was named');
});

test('F-14 native mini-player sliders are named at startup with either look and retain range actions',async t=>{
 for(const theme of [true,false]){
  const f=await runtime(t,{config:{theme},beforeRun(w){w.document.body.insertAdjacentHTML('beforeend',miniPlayerSliders());}}),sliders=[...f.document.querySelectorAll('.nowPlayingBar input')];
  assert.deepEqual(sliders.map(s=>s.getAttribute('aria-label')),['Playback position','Volume']);
  assert.deepEqual(sliders.map(s=>[s.value,s.min,s.max,s.step]),[['27','0','100','.01'],['43','0','100','1']]);
  let value;sliders[0].addEventListener('input',()=>{value=sliders[0].value;});sliders[0].value='65.25';sliders[0].dispatchEvent(new f.w.Event('input',{bubbles:true}));assert.equal(value,'65.25');assert.equal(f.document.querySelector('.nowPlayingBarPositionSlider'),sliders[0]);
 }
});

test('F-14 late mini-player sliders retain native labels and disabled state without extra observation',async t=>{
 const f=await runtime(t);await f.flush();const count=f.observers.length,host=f.document.createElement('div');host.innerHTML=miniPlayerSliders();const [position,volume]=host.querySelectorAll('input');position.id='native-mini-position';position.before(Object.assign(f.document.createElement('label'),{htmlFor:position.id,textContent:'Native position'}));volume.disabled=true;f.document.body.append(host);await f.flush();
 assert(!position.hasAttribute('aria-label'));assert.equal(volume.getAttribute('aria-label'),'Volume');assert(volume.disabled);assert.equal(f.observers.length,count);
 volume.setAttribute('aria-labelledby','native-volume');volume.after(f.document.createElement('span'));await f.flush();assert(!volume.hasAttribute('aria-label'));
 host.innerHTML=miniPlayerSliders();await f.flush();const replacement=host.querySelector('input');assert.equal(replacement.getAttribute('aria-label'),'Playback position');replacement.className='unrelatedSlider';replacement.after(f.document.createElement('span'));await f.flush();assert(!replacement.hasAttribute('aria-label'));
 const outside=f.document.createElement('input');outside.type='range';outside.className='nowPlayingBarPositionSlider';f.document.body.append(outside);await f.flush();assert(!outside.hasAttribute('aria-label'));
});
const nativeIdlePause=()=>'<div id="videoOsdPage" class="page"><button is="paper-icon-button-light" class="btnPause autoSize"><span class="xlargePaperIconButton material-icons pause" aria-hidden="true"></span></button></div>';
test('F-14 idle native Play/Pause has a fallback name with either look and preserves its action',async t=>{
 for(const theme of [true,false]){
  const f=await runtime(t,{config:{theme},beforeRun(w){w.document.body.insertAdjacentHTML('beforeend',nativeIdlePause());}}),button=f.document.querySelector('#videoOsdPage .btnPause');
  assert.equal(button.getAttribute('aria-label'),'Play or pause');let clicks=0;button.addEventListener('click',()=>clicks++);button.click();assert.equal(clicks,1);button.disabled=true;button.click();assert.equal(clicks,1);assert.equal(f.document.querySelector('#videoOsdPage .btnPause'),button);
 }
});
test('F-14 late idle Play/Pause names yield to native playback state and exclude unrelated buttons',async t=>{
 const f=await runtime(t),count=f.observers.length,host=f.document.createElement('div');host.innerHTML=nativeIdlePause();f.document.body.append(host);await f.flush();const button=host.querySelector('button');assert.equal(button.getAttribute('aria-label'),'Play or pause');assert.equal(f.observers.length,count);
 // Native setElementTitle writes both attributes together when playback state changes.
 button.title='Native play (K)';button.setAttribute('aria-label','Native play');button.querySelector('span').classList.replace('pause','play_arrow');await f.flush();assert.equal(button.getAttribute('aria-label'),'Native play');
 button.title='Native pause (K)';button.setAttribute('aria-label','Native pause');button.querySelector('span').classList.replace('play_arrow','pause');button.append(f.document.createElement('span'));await f.flush();assert.equal(button.getAttribute('aria-label'),'Native pause');
 button.removeAttribute('aria-label');button.removeAttribute('title');button.append('Visible native action');await f.flush();assert(!button.hasAttribute('aria-label'));
 button.lastChild.remove();button.className='unrelatedAction';button.append(f.document.createElement('span'));await f.flush();assert(!button.hasAttribute('aria-label'));
 host.innerHTML=nativeIdlePause();const titled=host.querySelector('button');titled.title='Native toggle';await f.flush();assert(!titled.hasAttribute('aria-label'),'existing native title was hidden');
 const outside=f.document.createElement('button');outside.className='btnPause';f.document.body.append(outside);await f.flush();assert(!outside.hasAttribute('aria-label'));
});

const photoActions=[['btnSlideshowPrevious','Previous photo'],['btnSlideshowNext','Next photo'],['btnSlideshowPause','Play or pause slideshow'],['btnDownload','Download photo'],['btnShare','Share photo'],['btnFullscreen','Enter fullscreen'],['btnFullscreenExit','Exit fullscreen'],['btnSlideshowExit','Close photo viewer']];
const photoControls=()=>'<div class="dialog slideshowDialog">'+photoActions.map(([cls])=>'<button class="'+cls+'"><span class="material-icons" aria-hidden="true"></span></button>').join('')+'</div>';
const photoId='12345678901234567890123456789012',photoServer='abcdefabcdefabcdefabcdefabcdefab';
const photoSlide=(id=photoId,server=photoServer)=>'<div class="swiper-slide" data-itemid="'+id+'" data-serverid="'+server+'"><div class="swiper-zoom-container"><img class="swiper-slide-img" src="photo.jpg" width="640" height="360"></div></div>';
test('F-14 native photo alternatives use the matching server title without changing the image',async t=>{
 const f=await runtime(t,{config:{theme:false},beforeRun(w){
  w.document.body.insertAdjacentHTML('beforeend',require('../../tools/fixtures/jellyfin/library-card.cjs').legacyCard(photoId,'Photo','')+'<div class="slideshowDialog">'+photoSlide()+'</div>');
  const card=w.document.querySelector('.card');card.dataset.serverid=photoServer;card.querySelector('.cardImageContainer').setAttribute('aria-label','Landscape & sunrise');
 }});
 const image=f.document.querySelector('.swiper-slide-img');assert.equal(image.alt,'Landscape & sunrise');assert.equal(image.getAttribute('src'),'photo.jpg');assert.equal(image.width,640);assert.equal(image.height,360);
 const count=f.observers.length,slide=image.closest('.swiper-slide');slide.dataset.serverid='ffffffffffffffffffffffffffffffff';slide.append(f.document.createElement('span'));await f.flush();assert.equal(image.alt,'Photo','a different server inherited the cached title');assert.equal(f.document.querySelector('.swiper-slide-img'),image);assert.equal(f.observers.length,count);
 const title=f.document.createElement('h1');title.className='slideTitle';title.textContent='Local slideshow title';slide.append(title);await f.flush();assert.equal(image.alt,'Local slideshow title');
});
test('F-14 photo alternatives preserve supplied descriptions and do not name unrelated images',async t=>{
 const f=await runtime(t),host=f.document.createElement('div');host.className='slideshowDialog';host.innerHTML=photoSlide().repeat(5)+'<img class="unrelated" src="other.jpg">';const images=[...host.querySelectorAll('.swiper-slide-img')];
 images[0].alt='Supplied description';images[1].alt='';images[2].setAttribute('aria-label','Supplied image');images[3].setAttribute('aria-labelledby','native-title');f.document.body.append(host);await f.flush();
 assert.equal(images[0].alt,'Supplied description');assert.equal(images[1].getAttribute('alt'),'');assert(!images[2].hasAttribute('alt'));assert(!images[3].hasAttribute('alt'));assert.equal(images[4].alt,'Photo');assert(!host.querySelector('.unrelated').hasAttribute('alt'));
 images[4].alt='Later native description';host.append(f.document.createElement('span'));await f.flush();assert.equal(images[4].alt,'Later native description');
 host.insertAdjacentHTML('beforeend',photoSlide());await f.flush();const replacement=host.lastElementChild.querySelector('img');assert.equal(replacement.alt,'Photo');replacement.setAttribute('aria-label','New native alternative');host.append(f.document.createElement('span'));await f.flush();assert(!replacement.hasAttribute('alt'),'owned alternative hid a newer native name');
 const outside=f.document.createElement('div');outside.innerHTML=photoSlide();f.document.body.append(outside);await f.flush();assert(!outside.querySelector('img').hasAttribute('alt'));
});
test('F-14 native photo controls receive names at startup with the look off and keep their handlers',async t=>{
 const f=await runtime(t,{config:{theme:false},beforeRun(w){w.document.body.insertAdjacentHTML('beforeend',photoControls());}});
 const buttons=[...f.document.querySelectorAll('.slideshowDialog button')];assert.deepEqual(buttons.map(b=>b.getAttribute('aria-label')),photoActions.map(a=>a[1]));
 let clicks=0;for(const button of buttons){button.addEventListener('click',()=>clicks++);button.click();}assert.equal(clicks,8);assert.deepEqual([...f.document.querySelectorAll('.slideshowDialog button')],buttons);
});
test('F-14 late photo controls preserve native names and disabled state without new observation',async t=>{
 const f=await runtime(t);await f.flush();const count=f.observers.length,host=f.document.createElement('div');host.innerHTML=photoControls();const buttons=[...host.querySelectorAll('button')];
 buttons[0].setAttribute('aria-label','Native previous');buttons[1].setAttribute('aria-labelledby','native-next');buttons[2].title='Native slideshow';buttons[3].append('Native download');buttons[4].disabled=true;f.document.body.append(host);await f.flush();
 assert.equal(buttons[0].getAttribute('aria-label'),'Native previous');for(const button of buttons.slice(1,4))assert(!button.hasAttribute('aria-label'));assert.equal(buttons[4].getAttribute('aria-label'),'Share photo');assert(buttons[4].disabled);assert.equal(f.observers.length,count);
 buttons[5].append('Native fullscreen');await f.flush();assert(!buttons[5].hasAttribute('aria-label'));
 buttons[6].className='unrelatedAction';buttons[6].append(f.document.createElement('span'));await f.flush();assert(!buttons[6].hasAttribute('aria-label'));
 const outside=f.document.createElement('button');outside.className='btnDownload';f.document.body.append(outside);await f.flush();assert(!outside.hasAttribute('aria-label'));
});
test('F-14 photo control names yield to supplied image and descendant alternatives',async t=>{
 const f=await runtime(t),host=f.document.createElement('div');host.innerHTML=photoControls();const buttons=[...host.querySelectorAll('button')];
 buttons[0].innerHTML='<img alt="Native previous">';buttons[1].innerHTML='<span aria-label="Native next"></span>';buttons[2].innerHTML='<span aria-labelledby="native-play"></span>';f.document.body.append(host);await f.flush();
 for(const button of buttons.slice(0,3))assert(!button.hasAttribute('aria-label'),'a supplied alternative was overridden');
 assert.equal(buttons[3].getAttribute('aria-label'),'Download photo');buttons[3].innerHTML='<img alt="Native download">';await f.flush();assert(!buttons[3].hasAttribute('aria-label'),'an owned name concealed the new alternative');
});
test('F-14 native playback sliders have names with either look setting without changing their controls',async t=>{
 for(const theme of [true,false]){
  const f=await runtime(t,{config:{theme},beforeRun(w){w.document.body.insertAdjacentHTML('beforeend',playbackSliders());}});
  const sliders=[...f.document.querySelectorAll('input[type="range"]')].filter(s=>s.closest('#videoOsdPage, #nowPlayingPage'));
  assert.deepEqual(sliders.map(s=>s.getAttribute('aria-label')),['Playback position','Volume','Playback position','Volume']);
  const position=sliders[0];assert.equal(position.value,'27');assert.equal(position.min,'0');assert.equal(position.max,'100');assert.equal(position.step,'.01');
  let value;position.addEventListener('input',()=>{value=position.value;});position.value='61.25';position.dispatchEvent(new f.w.Event('input',{bubbles:true}));assert.equal(value,'61.25');assert.equal(f.document.querySelector('.osdPositionSlider'),position);
 }
});
test('F-14 late playback sliders preserve native labels, disabled state and existing observation',async t=>{
 const f=await runtime(t);await f.flush();const observers=f.observers.length;const host=f.document.createElement('div');host.innerHTML=playbackSliders();const sliders=[...host.querySelectorAll('input')];
 sliders[0].setAttribute('aria-label','Native seek');sliders[1].title='Native volume';sliders[2].id='native-position';sliders[2].insertAdjacentHTML('beforebegin','<label for="native-position">Native position</label>');sliders[3].disabled=true;f.document.body.append(host);await f.flush();
 assert.equal(sliders[0].getAttribute('aria-label'),'Native seek');assert(!sliders[1].hasAttribute('aria-label'));assert(!sliders[2].hasAttribute('aria-label'));assert.equal(sliders[3].getAttribute('aria-label'),'Volume');assert(sliders[3].disabled);assert.equal(f.observers.length,observers);
 sliders[3].setAttribute('aria-labelledby','native-position');sliders[3].after(f.document.createElement('span'));await f.flush();assert(!sliders[3].hasAttribute('aria-label'),'owned name hides the new native label');
 host.querySelector('#nowPlayingPage').innerHTML='<input type="range" class="nowPlayingPositionSlider">';await f.flush();assert.equal(host.querySelector('.nowPlayingPositionSlider').getAttribute('aria-label'),'Playback position');
 const replacement=host.querySelector('.nowPlayingPositionSlider');replacement.className='unrelatedSlider';replacement.after(f.document.createElement('span'));await f.flush();assert(!replacement.hasAttribute('aria-label'),'recycled range retains a playback name');
 const outside=f.document.createElement('input');outside.type='range';outside.className='osdPositionSlider';f.document.body.append(outside);await f.flush();assert(!outside.hasAttribute('aria-label'));
});

test('F-14 a recycled playback slider keeps a native replacement label and refills an empty label',async t=>{
 const f=await runtime(t,{beforeRun(w){w.document.body.insertAdjacentHTML('beforeend',playbackSliders());}});
 const page=f.document.querySelector('#videoOsdPage'),slider=page.querySelector('.osdPositionSlider');
 assert.equal(slider.getAttribute('aria-label'),'Playback position');slider.focus();
 slider.setAttribute('aria-label','  Native volume  ');slider.className='osdVolumeSlider';
 page.append(f.document.createElement('span'));await f.flush();
 assert.equal(slider.getAttribute('aria-label'),'  Native volume  ','a previous Velvetfin label cannot overwrite a raw native replacement');
 assert.equal(f.document.activeElement,slider);
 slider.setAttribute('aria-label','');page.append(f.document.createElement('span'));await f.flush();
 assert.equal(slider.getAttribute('aria-label'),'Volume','an empty native label still needs a fallback');
 assert.equal(f.document.activeElement,slider);
});

// Native LibraryBrowser.getPagingHtml: the same controls appear above and below items.
const nativePaging=()=>'<div class="page libraryPage"><div class="paging"><div class="listPaging"><span>1-100 of 200</span><div style="display:inline-block"><button is="paper-icon-button-light" class="btnPreviousPage autoSize" disabled><span class="material-icons arrow_back" aria-hidden="true"></span></button><button is="paper-icon-button-light" class="btnNextPage autoSize"><span class="material-icons arrow_forward" aria-hidden="true"></span></button></div></div></div></div>';
const nativeScrollButtons=()=>'<div class="page libraryPage"><div class="emby-scroller-container"><div class="emby-scrollbuttons padded-right"><button type="button" class="emby-scrollbuttons-button btnPrev" disabled><span class="material-icons chevron_left" aria-hidden="true"></span></button><button type="button" class="emby-scrollbuttons-button btnNext"><span class="material-icons chevron_right" aria-hidden="true"></span></button></div></div></div>';

test('F-14 native row arrows receive names with either look without changing actions or disabled state',async t=>{
 for(const theme of [true,false]){
  const f=await runtime(t,{config:{theme},beforeRun(w){w.document.body.insertAdjacentHTML('beforeend',nativeScrollButtons());}}),buttons=[...f.document.querySelectorAll('.emby-scrollbuttons button')];
  assert.deepEqual(buttons.map(b=>b.getAttribute('aria-label')),['Previous items','Next items']);let actions=0;for(const button of buttons)button.addEventListener('click',()=>actions++);buttons[0].click();buttons[1].click();assert.equal(actions,1);assert(buttons[0].disabled);assert.equal(f.document.querySelector('.btnNext'),buttons[1]);
 }
});

test('F-14 late row arrows preserve native alternatives and exclude unrelated controls and Home',async t=>{
 const f=await runtime(t);await f.flush();const count=f.observers.length,host=f.document.createElement('div');host.innerHTML=nativeScrollButtons();f.document.body.append(host);await f.flush();const next=host.querySelector('.btnNext');assert.equal(next.getAttribute('aria-label'),'Next items');assert.equal(f.observers.length,count);next.append('Native next');await f.flush();assert(!next.hasAttribute('aria-label'));
 for(const [attr,value] of [['title','Next'],['aria-label','Native next'],['aria-labelledby','native-next']]){host.innerHTML=nativeScrollButtons();const button=host.querySelector('.btnNext');button.setAttribute(attr,value);await f.flush();assert.equal(button.getAttribute('aria-label'),attr==='aria-label'?value:null);}
 host.innerHTML=nativeScrollButtons();await f.flush();const recycled=host.querySelector('.btnNext');recycled.className='emby-scrollbuttons-button otherAction';recycled.append(f.document.createElement('span'));await f.flush();assert(!recycled.hasAttribute('aria-label'));
 for(const change of [page=>page.classList.remove('libraryPage'),page=>page.classList.add('mqh-root'),page=>page.querySelector('.emby-scrollbuttons').className='otherButtons']){host.innerHTML=nativeScrollButtons();change(host.firstElementChild);await f.flush();assert([...host.querySelectorAll('button')].every(b=>!b.hasAttribute('aria-label')));}
});
test('F-14 names native paging at startup with the look off',async t=>{
 const f=await runtime(t,{config:{theme:false},beforeRun(w){w.document.body.insertAdjacentHTML('beforeend',nativePaging().repeat(2));}});
 assert.deepEqual([...f.document.querySelectorAll('.listPaging button')].map(b=>b.getAttribute('aria-label')),['Previous page','Next page','Previous page','Next page']);
});
test('F-14 native paging names follow replacements and preserve nodes, actions and disabled state',async t=>{
 const f=await runtime(t);const host=f.document.createElement('div');host.className='itemsContainer';f.document.body.append(host);await f.flush();const observers=f.observers.length;
 host.innerHTML=nativePaging();const previous=host.querySelector('.btnPreviousPage'),next=host.querySelector('.btnNextPage');let calls=0;for(const button of [previous,next])button.addEventListener('click',()=>calls++);await f.flush();
 assert.equal(previous.getAttribute('aria-label'),'Previous page');assert.equal(next.getAttribute('aria-label'),'Next page');assert(previous.disabled);assert.equal(host.querySelector('.btnNextPage'),next);previous.click();next.click();assert.equal(calls,1);assert.equal(f.observers.length,observers);
 next.className='btnPreviousPage autoSize';next.innerHTML='<span class="material-icons arrow_back" aria-hidden="true"></span>';await f.flush();assert.equal(next.getAttribute('aria-label'),'Previous page');
 next.className='btnSort autoSize';next.innerHTML='<span class="material-icons sort" aria-hidden="true"></span>';await f.flush();assert(!next.hasAttribute('aria-label'),'recycled unrelated button retained a paging name');
 host.innerHTML=nativePaging();await f.flush();assert.equal(host.querySelector('.btnNextPage').getAttribute('aria-label'),'Next page');
});
test('F-14 native paging preserves supplied names and yields to later native text',async t=>{
 const f=await runtime(t);const host=f.document.createElement('div');host.innerHTML=nativePaging().repeat(4);const buttons=[...host.querySelectorAll('button')];
 buttons[0].setAttribute('aria-label','Native previous');buttons[1].setAttribute('aria-labelledby','native-next');buttons[2].title='Native tooltip';buttons[3].append('Native next');buttons[4].innerHTML='<img alt="Native previous">';buttons[5].innerHTML='<span aria-label="Native next"></span>';f.document.body.append(host);await f.flush();
 assert.equal(buttons[0].getAttribute('aria-label'),'Native previous');for(const b of buttons.slice(1,6))assert(!b.hasAttribute('aria-label'));assert.equal(buttons[7].getAttribute('aria-label'),'Next page');buttons[7].append('New native next');await f.flush();assert(!buttons[7].hasAttribute('aria-label'));
});
test('F-14 native paging names stay inside native library pages and outside plugin Home',async t=>{
 const f=await runtime(t);const host=f.document.createElement('div');host.innerHTML=nativePaging().repeat(3);const pages=host.querySelectorAll('.page');pages[0].classList.remove('libraryPage');pages[1].classList.remove('page');pages[2].classList.add('mqh-root');f.document.body.append(host);await f.flush();assert([...host.querySelectorAll('button')].every(b=>!b.hasAttribute('aria-label')));
});

test('F-14 names existing native library create actions with the look off',async t=>{
 const f=await runtime(t,{config:{theme:false},beforeRun(w){w.location.hash='#/movies?tab=6';w.document.body.insertAdjacentHTML('beforeend',libraryCreate()+libraryCreate('Add'));}});
 assert.deepEqual([...f.document.querySelectorAll('.MuiButton-contained')].map(b=>b.getAttribute('aria-label')),['New playlist','New collection']);
});

test('F-14 native library create names follow late and recycled controls without replacing native actions',async t=>{
 const f=await runtime(t);f.w.location.hash='#/tv?tab=6';const host=f.document.createElement('div');host.innerHTML=libraryCreate('Add');const button=host.querySelector('button');let clicks=0;button.addEventListener('click',()=>clicks++);f.document.body.append(host);await f.flush();
 assert.equal(button.getAttribute('aria-label'),'New collection');assert.equal(host.querySelector('button'),button);button.click();assert.equal(clicks,1);
 button.disabled=true;button.innerHTML='<svg class="MuiSvgIcon-root" aria-hidden="true"><path d="'+iconPath('PlaylistAdd')+'"></path></svg>';await f.flush();assert.equal(button.getAttribute('aria-label'),'New playlist');assert(button.disabled);button.click();assert.equal(clicks,1);
 button.append('Native desktop text');await f.flush();assert(!button.hasAttribute('aria-label'),'an owned name hid the native desktop label');
 button.textContent='';button.innerHTML='<svg class="MuiSvgIcon-root" aria-hidden="true"><path d="'+iconPath('Add')+'"></path></svg>';await f.flush();assert.equal(button.getAttribute('aria-label'),'New collection');
 button.innerHTML='<svg class="MuiSvgIcon-root" aria-hidden="true"><path d="'+iconPath('Download')+'"></path></svg>';await f.flush();assert(!button.hasAttribute('aria-label'),'an unrelated action retained an owned name');
});

test('F-14 native library create naming preserves existing and later alternatives',async t=>{
 const f=await runtime(t);f.w.location.hash='#/playlists';const host=f.document.createElement('div');host.innerHTML=libraryCreate().repeat(4);const buttons=host.querySelectorAll('button');
 buttons[0].setAttribute('aria-label','Native playlist');buttons[1].setAttribute('aria-labelledby','native-caption');buttons[2].title='Native tooltip';f.document.body.append(host);await f.flush();
 assert.equal(buttons[0].getAttribute('aria-label'),'Native playlist');assert(!buttons[1].hasAttribute('aria-label'));assert(!buttons[2].hasAttribute('aria-label'));assert.equal(buttons[3].getAttribute('aria-label'),'New playlist');
 buttons[3].title='Native replacement';buttons[3].append(f.document.createElement('span'));await f.flush();assert(!buttons[3].hasAttribute('aria-label'));
});

test('F-14 native library create naming stays inside the native library toolbar',async t=>{
 const f=await runtime(t);f.w.location.hash='#/dashboard';const host=f.document.createElement('div');host.innerHTML=libraryCreate();f.document.body.append(host);await f.flush();assert(!host.querySelector('button').hasAttribute('aria-label'));
 host.remove();f.w.location.hash='#/movies';host.innerHTML=libraryCreate()+libraryCreate('Download')+libraryCreate();host.querySelector('.MuiToolbar-root').classList.remove('padded-left');host.lastElementChild.classList.remove('MuiAppBar-root');f.document.body.append(host);await f.flush();assert([...host.querySelectorAll('button')].every(b=>!b.hasAttribute('aria-label')));
});
// Users uses the native emby link and a paper-icon-button inside two wrappers.
const userCard=(name='Example',id='person')=>'<div class="card squareCard scalableCard" data-userid="'+id+'"><div class="cardBox visualCardBox"><div class="cardScalable visualCardBox-cardScalable"><a class="emby-button cardContent" href="#/dashboard/users/'+id+'/profile"><div class="cardImage"><span class="material-icons person" aria-hidden="true"></span></div></a></div><div class="cardFooter visualCardBox-cardFooter"><div><div><button is="paper-icon-button-light" type="button" class="btnUserMenu"><span class="material-icons more_vert" aria-hidden="true"></span></button></div></div><div class="cardText"><span>'+name+'</span></div><div class="cardText cardText-secondary"><span>Last activity</span></div></div></div></div>';
test('F-14 native Users links and menus receive names at startup with the look off',async t=>{
 const f=await runtime(t,{config:{theme:false},beforeRun(w){w.location.hash='#/dashboard/users';w.document.body.insertAdjacentHTML('beforeend',userCard());}});
 assert.equal(f.document.querySelector('a.cardContent').getAttribute('aria-label'),'Example');assert.equal(f.document.querySelector('.btnUserMenu').getAttribute('aria-label'),'More options for Example');
});
test('F-14 native Users names follow changed cards without extra observers or replacing actions',async t=>{
 const f=await runtime(t);f.w.location.hash='#/dashboard/users';const host=f.document.createElement('div');host.className='itemsContainer';f.document.body.append(host);await f.flush();const observers=f.observers.length;
 host.innerHTML=userCard();const link=host.querySelector('a'),button=host.querySelector('button');let calls=0;for(const node of [link,button])node.addEventListener('click',e=>{e.preventDefault();calls++;});await f.flush();
 assert.equal(link.getAttribute('aria-label'),'Example');assert.equal(button.getAttribute('aria-label'),'More options for Example');assert.equal(f.observers.length,observers);link.click();button.click();assert.equal(calls,2);
 host.querySelector('.cardText span').textContent='Renamed';button.disabled=true;await f.flush();assert.equal(link.getAttribute('aria-label'),'Renamed');assert.equal(button.getAttribute('aria-label'),'More options for Renamed');assert(button.disabled);assert.equal(link.getAttribute('href'),'#/dashboard/users/person/profile');assert.equal(host.querySelector('a'),link);assert.equal(host.querySelector('button'),button);button.click();assert.equal(calls,2);
 host.querySelector('.cardText span').textContent='';await f.flush();assert(!link.hasAttribute('aria-label'));assert(!button.hasAttribute('aria-label'),'an empty caption retained an owned name');
});
test('F-14 native Users naming preserves native text, artwork alternatives and later names',async t=>{
 const f=await runtime(t);f.w.location.hash='#/dashboard/users';const host=f.document.createElement('div');host.innerHTML=userCard().repeat(6);const cards=host.querySelectorAll('.card');
 cards[0].querySelector('a').setAttribute('aria-label','Native profile');cards[0].querySelector('button').setAttribute('aria-labelledby','native-menu');cards[1].querySelector('a').innerHTML='<img alt="Native picture">';cards[1].querySelector('button').append('Native action');cards[2].querySelector('a').title='Native tooltip';cards[2].querySelector('button').title='Native options';cards[3].querySelector('.cardText').hidden=true;cards[4].querySelector('a').innerHTML='<span aria-label="Native image"></span>';
 f.document.body.append(host);await f.flush();assert.equal(cards[0].querySelector('a').getAttribute('aria-label'),'Native profile');for(const node of [cards[0].querySelector('button'),...cards[1].querySelectorAll('a,button'),...cards[2].querySelectorAll('a,button'),...cards[3].querySelectorAll('a,button'),cards[4].querySelector('a')])assert(!node.hasAttribute('aria-label'));
 const last=cards[5].querySelector('a');assert.equal(last.getAttribute('aria-label'),'Example');last.title='Later native tooltip';last.append(f.document.createElement('span'));await f.flush();assert(!last.hasAttribute('aria-label'));
});
test('F-14 native Users naming stays on the Users route and outside plugin Home',async t=>{
 const f=await runtime(t);f.w.location.hash='#/dashboard';const host=f.document.createElement('div');host.innerHTML=userCard();f.document.body.append(host);await f.flush();assert([...host.querySelectorAll('a,button')].every(node=>!node.hasAttribute('aria-label')));
 host.remove();f.w.location.hash='#/dashboard/users';host.className='mqh-root';f.document.body.append(host);await f.flush();assert([...host.querySelectorAll('a,button')].every(node=>!node.hasAttribute('aria-label')));
});

const commentPath=iconPath('Comment');
const sessionCard=(icon=commentPath)=>'<div class="MuiCard-root"><div class="MuiCardMedia-root"><div class="MuiStack-root"><img alt="Test browser"><span class="MuiTypography-root">Test browser</span></div></div><div class="MuiCardActions-root"><div class="MuiStack-root"><button type="button" class="MuiButtonBase-root MuiIconButton-root"><svg class="MuiSvgIcon-root" aria-hidden="true"><path d="'+icon+'"></path></svg></button></div></div></div>';
test('F-14 names an existing native dashboard message action with the look off',async t=>{
 const f=await runtime(t,{config:{theme:false},beforeRun(w){w.location.hash='#/dashboard';w.document.body.insertAdjacentHTML('beforeend',sessionCard());}});
 assert.equal(f.document.querySelector('.MuiCardActions-root button').getAttribute('aria-label'),'Send message');
});
test('F-14 later native message buttons retain their identity, handlers and disabled state',async t=>{
 const f=await runtime(t);f.w.location.hash='#/dashboard';const host=f.document.createElement('div');host.innerHTML=sessionCard();const button=host.querySelector('button');let clicks=0;button.addEventListener('click',()=>clicks++);f.document.body.append(host);await f.flush();
 assert.equal(button.getAttribute('aria-label'),'Send message');assert.equal(host.querySelector('button'),button);button.click();assert.equal(clicks,1);
 button.disabled=true;host.append(f.document.createElement('span'));await f.flush();assert.equal(button.disabled,true);button.click();assert.equal(clicks,1);
 button.innerHTML='<svg class="MuiSvgIcon-root" aria-hidden="true"><path d="'+iconPath('Download')+'"></path></svg>';await f.flush();assert(!button.hasAttribute('aria-label'),'a recycled native control retained the wrong action name');
});
test('F-14 native message naming preserves supplied names and later alternatives',async t=>{
 const f=await runtime(t);f.w.location.hash='#/dashboard';const host=f.document.createElement('div');host.innerHTML=sessionCard()+sessionCard()+sessionCard()+sessionCard();const buttons=host.querySelectorAll('button');buttons[0].setAttribute('aria-label','Native message');buttons[1].setAttribute('aria-labelledby','native-title');buttons[2].title='Native tooltip';f.document.body.append(host);await f.flush();
 assert.equal(buttons[0].getAttribute('aria-label'),'Native message');assert(!buttons[1].hasAttribute('aria-label'));assert(!buttons[2].hasAttribute('aria-label'));assert.equal(buttons[3].getAttribute('aria-label'),'Send message');
 buttons[3].title='Native replacement';buttons[3].append(f.document.createElement('span'));await f.flush();assert(!buttons[3].hasAttribute('aria-label'));
});
test('F-14 native message naming ignores other icons, text controls and routes',async t=>{
 const f=await runtime(t);f.w.location.hash='#/dashboard/users';const host=f.document.createElement('div');host.innerHTML=sessionCard();f.document.body.append(host);await f.flush();assert(!host.querySelector('button').hasAttribute('aria-label'));
 host.remove();f.w.location.hash='#/dashboard';host.innerHTML=sessionCard(iconPath('Download'))+sessionCard()+sessionCard();host.querySelectorAll('button')[1].append('Native message text');host.lastElementChild.querySelector('img').remove();f.document.body.append(host);await f.flush();assert([...host.querySelectorAll('button')].every(b=>!b.hasAttribute('aria-label')));
});

test('F-14 names native session playback actions with the look off and keeps their handlers',async t=>{
 const actions=[['PlayArrow','Resume playback'],['Pause','Pause playback'],['Stop','Stop playback'],['Info','Playback information']];
 const f=await runtime(t,{config:{theme:false},beforeRun(w){w.location.hash='#/dashboard';w.document.body.insertAdjacentHTML('beforeend',actions.map(([icon])=>sessionCard(iconPath(icon))).join(''));}});
 const buttons=[...f.document.querySelectorAll('.MuiCardActions-root button')];let clicks=0;
 buttons.forEach((button,i)=>{assert.equal(button.getAttribute('aria-label'),actions[i][1]);button.addEventListener('click',()=>clicks++);button.click();});
 assert.equal(clicks,actions.length);assert.deepEqual([...f.document.querySelectorAll('.MuiCardActions-root button')],buttons);
});

test('F-14 session play and pause names follow native updates and yield to native alternatives',async t=>{
 const f=await runtime(t);f.w.location.hash='#/dashboard';const host=f.document.createElement('div');host.innerHTML=sessionCard(iconPath('Pause'));f.document.body.append(host);await f.flush();
 const button=host.querySelector('button');assert.equal(button.getAttribute('aria-label'),'Pause playback');
 const change=async icon=>{button.innerHTML='<svg class="MuiSvgIcon-root" aria-hidden="true"><path d="'+iconPath(icon)+'"></path></svg>';await f.flush();};
 button.disabled=true;await change('PlayArrow');assert.equal(button.getAttribute('aria-label'),'Resume playback');assert(button.disabled);assert.equal(host.querySelector('button'),button);
 button.title='Native playback';await change('Pause');assert(!button.hasAttribute('aria-label'),'owned label concealed a native alternative');
 button.removeAttribute('title');button.setAttribute('aria-label','Native pause');await change('PlayArrow');assert.equal(button.getAttribute('aria-label'),'Native pause');
});

const artworkSession=(attrs='')=>sessionCard().replace('class="MuiCardMedia-root"','class="MuiCardMedia-root" role="img" style="background-image:url(artwork.jpg)" '+attrs);
test('F-14 native session artwork is decorative while its device and text remain exposed',async t=>{
 const f=await runtime(t,{config:{theme:false},beforeRun(w){w.location.hash='#/dashboard';w.document.body.insertAdjacentHTML('beforeend',artworkSession());}});
 const media=f.document.querySelector('.MuiCardMedia-root');assert(!media.hasAttribute('role'),'background artwork still hides the native card contents behind an unnamed image');assert.equal(media.style.backgroundImage,'url("artwork.jpg")');assert.equal(media.querySelector('img').alt,'Test browser');assert.equal(media.textContent,'Test browser');assert(!media.hasAttribute('aria-hidden'));
});

test('F-14 later session artwork retains native alternatives and supplied roles',async t=>{
 const f=await runtime(t);f.w.location.hash='#/dashboard';const host=f.document.createElement('div');host.innerHTML=artworkSession()+artworkSession('aria-label="Native artwork"')+artworkSession('aria-labelledby="native-title"')+artworkSession('title="Native image"')+artworkSession().replace('role="img"','role="group"');const media=[...host.querySelectorAll('.MuiCardMedia-root')];f.document.body.append(host);await f.flush();assert(!media[0].hasAttribute('role'));for(const node of media.slice(1,4))assert.equal(node.getAttribute('role'),'img');assert.equal(media[4].getAttribute('role'),'group');assert.deepEqual([...host.querySelectorAll('.MuiCardMedia-root')],media);
 media[0].setAttribute('role','img');media[0].setAttribute('aria-label','New native alternative');media[0].append(f.document.createElement('span'));await f.flush();assert.equal(media[0].getAttribute('role'),'img');assert.equal(media[0].getAttribute('aria-label'),'New native alternative');
});

test('F-14 session artwork correction preserves other routes, image-only cards and unrelated media',async t=>{
 const f=await runtime(t);f.w.location.hash='#/dashboard/users';const host=f.document.createElement('div');host.innerHTML=artworkSession();f.document.body.append(host);await f.flush();assert.equal(host.querySelector('.MuiCardMedia-root').getAttribute('role'),'img');
 host.remove();f.w.location.hash='#/dashboard';host.innerHTML=artworkSession()+artworkSession()+artworkSession()+artworkSession();const media=host.querySelectorAll('.MuiCardMedia-root');media[0].querySelector('img').remove();media[1].querySelector('.MuiTypography-root').remove();media[2].style.backgroundImage='';media[3].style.backgroundImage='none';f.document.body.append(host);await f.flush();assert([...media].every(node=>node.getAttribute('role')==='img'));
});

const playingSession=(attrs='aria-valuenow="35" aria-valuemin="0" aria-valuemax="100"')=>sessionCard().replace('<div class="MuiCardActions-root">','<span class="MuiLinearProgress-root MuiLinearProgress-buffer" role="progressbar" '+attrs+'><span class="MuiLinearProgress-bar1Buffer"></span><span class="MuiLinearProgress-bar2Buffer"></span></span><div class="MuiCardActions-root">');
test('F-14 names native session playback progress with the look off and preserves buffering values',async t=>{
 const f=await runtime(t,{config:{theme:false},beforeRun(w){w.location.hash='#/dashboard';w.document.body.insertAdjacentHTML('beforeend',playingSession());}});
 const bar=f.document.querySelector('[role=progressbar]');assert.equal(bar.getAttribute('aria-label'),'Playback progress');assert.deepEqual(['aria-valuenow','aria-valuemin','aria-valuemax'].map(name=>bar.getAttribute(name)),['35','0','100']);assert.equal(bar.children.length,2);
});

test('F-14 names later session progress without inventing values or overwriting native alternatives',async t=>{
 const f=await runtime(t);f.w.location.hash='#/dashboard';const host=f.document.createElement('div');host.innerHTML=playingSession('')+playingSession('aria-label="Native playback"')+playingSession('aria-labelledby="native-playback"')+playingSession('title="Native progress"');f.document.body.append(host);await f.flush();
 const bars=host.querySelectorAll('[role=progressbar]');assert.equal(bars[0].getAttribute('aria-label'),'Playback progress');assert(!bars[0].hasAttribute('aria-valuenow'));assert.equal(bars[1].getAttribute('aria-label'),'Native playback');for(const bar of [...bars].slice(2))assert(!bar.hasAttribute('aria-label'));
 bars[0].setAttribute('aria-valuenow','62');bars[0].append(f.document.createElement('span'));await f.flush();assert.equal(host.querySelector('[role=progressbar]'),bars[0]);assert.equal(bars[0].getAttribute('aria-valuenow'),'62');
 bars[0].setAttribute('aria-labelledby','native-playback');bars[0].append(f.document.createElement('span'));await f.flush();assert(!bars[0].hasAttribute('aria-label'),'owned name concealed a later native alternative');
});

test('F-14 session progress naming ignores other routes and unrelated or nested bars',async t=>{
 const f=await runtime(t);f.w.location.hash='#/dashboard/tasks';const host=f.document.createElement('div');host.innerHTML=playingSession();f.document.body.append(host);await f.flush();assert(!host.querySelector('[role=progressbar]').hasAttribute('aria-label'));
 host.remove();f.w.location.hash='#/dashboard';host.innerHTML=playingSession()+playingSession();host.firstElementChild.querySelector('img').remove();const nested=host.lastElementChild.querySelector('[role=progressbar]');host.lastElementChild.querySelector('.MuiCardActions-root').append(nested);f.document.body.append(host);await f.flush();assert([...host.querySelectorAll('[role=progressbar]')].every(bar=>!bar.hasAttribute('aria-label')));
});

// Native dashboard path rows render a label and path beside a LinearProgress
// bar, but do not connect that bar to its visible label. The supplied primary
// Typography element is already built, so MUI adds no ListItemText-primary class.
const storageRow=(label='Cache',attrs='aria-valuenow="35" aria-valuemin="0" aria-valuemax="100"')=>'<li class="MuiListItem-root"><div class="MuiListItemText-root"><span class="MuiTypography-root MuiTypography-body2">'+label+'</span><div class="MuiListItemText-secondary"><p>fixture/cache</p><span class="MuiLinearProgress-root" role="progressbar" '+attrs+'></span></div></div></li>';
test('F-14 names existing native dashboard storage progress without changing its value',async t=>{
 const f=await runtime(t,{config:{theme:false},beforeRun(w){w.location.hash='#/dashboard';w.document.body.insertAdjacentHTML('beforeend','<ul>'+storageRow()+'</ul>');}});
 const bar=f.document.querySelector('[role=progressbar]');assert.equal(bar.getAttribute('aria-label'),'Cache');
 assert.deepEqual(['aria-valuenow','aria-valuemin','aria-valuemax'].map(a=>bar.getAttribute(a)),['35','0','100']);
});
test('F-14 names later native progress rows and retains native values through refreshes',async t=>{
 const f=await runtime(t);f.w.location.hash='#/dashboard?section=paths';const host=f.document.createElement('ul');host.innerHTML=storageRow('Logs','');f.document.body.append(host);await f.flush();
 const bar=host.querySelector('[role=progressbar]');assert.equal(bar.getAttribute('aria-label'),'Logs');assert(!bar.hasAttribute('aria-valuenow'),'indeterminate progress acquired a made-up value');
 host.querySelector('.MuiTypography-root').textContent='Image cache';bar.setAttribute('aria-valuenow','62');await f.flush();assert.equal(bar.getAttribute('aria-label'),'Image cache');assert.equal(bar.getAttribute('aria-valuenow'),'62');assert.equal(host.querySelector('[role=progressbar]'),bar);
 host.querySelector('.MuiTypography-root').textContent='';await f.flush();assert(!bar.hasAttribute('aria-label'),'a cleared native heading retained its old name');assert.equal(bar.getAttribute('aria-valuenow'),'62');
});
test('F-14 progress names preserve native alternatives and yield to later native labels',async t=>{
 const f=await runtime(t);f.w.location.hash='#/dashboard';const host=f.document.createElement('ul');host.innerHTML=storageRow('First','aria-label="Native usage"')+storageRow('Second','aria-labelledby="native-heading"')+storageRow('Third','title="Native progress"')+storageRow('Fourth');f.document.body.append(host);await f.flush();
 const bars=host.querySelectorAll('[role=progressbar]');assert.equal(bars[0].getAttribute('aria-label'),'Native usage');assert(!bars[1].hasAttribute('aria-label'));assert(!bars[2].hasAttribute('aria-label'));assert.equal(bars[3].getAttribute('aria-label'),'Fourth');
 bars[3].setAttribute('aria-labelledby','native-heading');host.querySelectorAll('.MuiTypography-root')[3].textContent='Changed';await f.flush();assert(!bars[3].hasAttribute('aria-label'),'owned name concealed the new native alternative');
 bars[0].closest('.MuiListItemText-root').querySelector('.MuiTypography-root').textContent='Renamed';await f.flush();assert.equal(bars[0].getAttribute('aria-label'),'Native usage');
});
test('F-14 storage naming ignores other routes and unlabelled native rows',async t=>{
 const f=await runtime(t);f.w.location.hash='#/dashboard/tasks';const host=f.document.createElement('ul');host.innerHTML=storageRow();f.document.body.append(host);await f.flush();assert(!host.querySelector('[role=progressbar]').hasAttribute('aria-label'));
 host.remove();f.w.location.hash='#/dashboard';host.innerHTML=storageRow('');f.document.body.append(host);await f.flush();assert(!host.querySelector('[role=progressbar]').hasAttribute('aria-label'));
});

// Jellyfin 12.4's drawer brand uses the native server name/version as
// link text; its adjacent logo has no alt attribute.
const brand=(name='Test library',attrs='')=>'<a class="MuiListItemButton-root" href="#/"><div class="MuiListItemIcon-root"><img src="icon-transparent.png" '+attrs+'></div><div class="MuiListItemText-root"><h6 class="MuiListItemText-primary">'+name+'</h6><p>12.4.0</p></div></a>';
test('F-14 an existing native drawer logo is decorative without losing its link text',async t=>{
 const f=await runtime(t,{config:{theme:false},beforeRun(w){w.document.body.insertAdjacentHTML('beforeend','<nav class="MuiDrawer-root">'+brand()+'</nav>');}});
 const link=f.document.querySelector('.MuiDrawer-root a'),img=link.querySelector('img');
 assert.equal(img.getAttribute('alt'),'');assert.equal(link.textContent,'Test library12.4.0');assert.equal(link.getAttribute('href'),'#/');assert.equal(img.getAttribute('src'),'icon-transparent.png');
});
test('F-14 newly mounted and delayed native drawer brands preserve native nodes and actions',async t=>{
 const f=await runtime(t,{config:{theme:false}}),host=f.document.createElement('div');
 host.innerHTML='<nav class="MuiDrawer-root">'+brand('')+'</nav>';
 const link=host.querySelector('a'),img=link.querySelector('img');let clicks=0;link.addEventListener('click',e=>{e.preventDefault();clicks++;});
 f.document.body.append(host);await f.flush();assert(!img.hasAttribute('alt'),'an unlabelled link must not lose its only alternative');
 link.querySelector('.MuiListItemText-primary').textContent='Server ready';await f.flush();
 assert.equal(img.getAttribute('alt'),'');assert.equal(host.querySelector('a'),link);assert.equal(host.querySelector('img'),img);link.click();assert.equal(clicks,1);
 link.querySelector('.MuiListItemIcon-root').innerHTML='<img src="replacement.png">';await f.flush();assert.equal(link.querySelector('img').getAttribute('alt'),'');
});
test('F-14 native drawer logo repair preserves supplied alternatives and unrelated images',async t=>{
 const f=await runtime(t),host=f.document.createElement('div');
 host.innerHTML='<nav class="MuiDrawer-root">'+brand('Named','alt="Native brand"')+brand('Labelled','aria-label="Native icon"')+brand('Reference','aria-labelledby="native-label"')+brand('Tooltip','title="Native tooltip"')+brand('Empty','alt=""')+brand('Other').replace('href="#/"','href="#/dashboard/users"')+'</nav><aside>'+brand('Outside')+'</aside>';
 f.document.body.append(host);await f.flush();const images=host.querySelectorAll('img');
 assert.equal(images[0].getAttribute('alt'),'Native brand');assert.equal(images[4].getAttribute('alt'),'');
 for(const i of [1,2,3,5,6])assert(!images[i].hasAttribute('alt'),'changed an existing name or unrelated image '+i);
});

// Native sections mix direct links, a div subheader and Collapse divs with
// li children. They are named navigation groups, not valid HTML lists.
const section=(id='server-subheader')=>'<ul class="MuiList-root" aria-labelledby="'+id+'"><div class="MuiListSubheader-root" id="'+id+'">Server</div><li class="MuiListItem-root"><a href="#/dashboard">Dashboard</a></li><a href="#/dashboard/branding">Branding</a><li class="MuiListItem-root"><div role="button" tabindex="0">Libraries</div></li><div class="MuiCollapse-root"><div class="MuiList-root"><a href="#/dashboard/libraries">Libraries</a></div></div></ul>';
test('F-14 native drawer sections expose named groups without replacing navigation controls',async t=>{
 const f=await runtime(t,{config:{theme:false},beforeRun(w){w.document.body.insertAdjacentHTML('beforeend','<nav class="MuiDrawer-root">'+section()+'</nav>');}});
 const group=f.document.querySelector('ul'),links=[...group.querySelectorAll('a')],toggle=group.querySelector('[role=button]');let clicks=0;toggle.addEventListener('click',()=>clicks++);
 assert.equal(group.getAttribute('role'),'group');assert.equal(group.getAttribute('aria-labelledby'),'server-subheader');assert.equal(f.document.getElementById('server-subheader').textContent,'Server');
 assert([...group.children].filter(n=>n.tagName==='LI').every(n=>n.getAttribute('role')==='none'));
 assert(links.every(n=>!n.hasAttribute('role')));assert.deepEqual(links.map(n=>n.getAttribute('href')),['#/dashboard','#/dashboard/branding','#/dashboard/libraries']);
 toggle.click();assert.equal(clicks,1);assert.equal(toggle.getAttribute('tabindex'),'0');assert.equal(group.querySelector('[role=button]'),toggle);
});
test('F-14 native drawer groups handle mounts and new items while preserving nested lists',async t=>{
 const f=await runtime(t),host=f.document.createElement('div');host.innerHTML='<nav class="MuiDrawer-root">'+section()+'</nav>';f.document.body.append(host);await f.flush();
 const group=host.querySelector('ul');assert.equal(group.getAttribute('role'),'group');
 group.insertAdjacentHTML('beforeend','<li><a href="#/dashboard/new">New</a><ul><li>Nested list item</li></ul></li>');await f.flush();
 const added=group.lastElementChild;assert.equal(added.getAttribute('role'),'none');assert(!added.querySelector('ul').hasAttribute('role'));assert(!added.querySelector('li').hasAttribute('role'));
 group.querySelector('.MuiCollapse-root').remove();await f.flush();assert.equal(group.getAttribute('role'),'group');assert.equal(group.querySelectorAll('a').length,3);
 group.setAttribute('role','navigation');group.insertAdjacentHTML('beforeend','<li>Native replacement</li>');await f.flush();assert.equal(group.getAttribute('role'),'navigation');assert(!group.lastElementChild.hasAttribute('role'));
});
test('F-14 native drawer group repair leaves valid lists and explicit semantics alone',async t=>{
 const f=await runtime(t),host=f.document.createElement('div');
 host.innerHTML='<nav class="MuiDrawer-root">'+section('explicit').replace('<ul class=','<ul role="tree" class=')+'<ul class="MuiList-root" aria-labelledby="valid"><li class="MuiListSubheader-root" id="valid">Valid</li><li>Item</li></ul><ul class="MuiList-root" aria-labelledby="missing"><div>Unknown</div><li>Item</li></ul></nav><aside>'+section('outside')+'</aside>';
 f.document.body.append(host);await f.flush();const lists=host.querySelectorAll('ul');assert.equal(lists[0].getAttribute('role'),'tree');
 for(const list of [...lists].slice(1))assert(!list.hasAttribute('role'));for(const li of host.querySelectorAll('li'))assert(!li.hasAttribute('role'));
});

async function keyboardDrawer(t,modal=true){
 const f=await runtime(t,{config:{theme:false}}),drawer=f.document.createElement('nav');drawer.className='MuiDrawer-root'+(modal?' MuiDrawer-modal':'');
 drawer.innerHTML='<div class="MuiDrawer-paper"><div role="presentation"><a class="MuiListItemButton-root" href="#/dashboard">Dashboard</a><div class="MuiListItemButton-root" role="button" tabindex="0">Libraries</div><button class="MuiListItemButton-root">Native button</button></div></div>';
 const toggle=drawer.querySelector('[role=button]'),link=drawer.querySelector('a'),button=drawer.querySelector('button');let closes=0,clicks=0;
 toggle.addEventListener('click',e=>{e.stopPropagation();clicks++;});
 // React delegates these native handlers above the drawer's presentation box.
 drawer.addEventListener('keydown',e=>{if(e.key==='Enter'&&e.target===toggle){e.preventDefault();e.stopPropagation();toggle.click();}else closes++;});
 drawer.addEventListener('keyup',e=>{if(e.key===' '&&e.target===toggle)toggle.click();});
 f.document.body.append(drawer);await f.flush();
 const key=(target,type,value,opts={})=>{const e=new f.w.KeyboardEvent(type,{key:value,bubbles:true,cancelable:true,...opts});target.dispatchEvent(e);return e;};
 return {...f,drawer,toggle,link,button,key,closes:()=>closes,clicks:()=>clicks};
}
test('F-14 mobile drawer navigation keys keep the drawer open without blocking browser defaults',async t=>{
 const f=await keyboardDrawer(t);
 for(const key of ['Tab','Shift','ArrowDown','Home','End','PageDown','Enter',' ']){
  const e=f.key(f.link,'keydown',key);assert.equal(e.defaultPrevented,false,key+' browser default was blocked');
 }
 assert.equal(f.closes(),0,'native presentation keydown closed the drawer');
 f.key(f.link,'keydown','Escape');assert.equal(f.closes(),1,'Escape no longer reaches native close');
 f.key(f.button,'keydown',' ');assert.equal(f.closes(),1);assert.equal(f.clicks(),0);
});
test('F-14 mobile drawer Space activates the existing toggle once on release and Enter stays native',async t=>{
 const f=await keyboardDrawer(t);
 assert(f.key(f.toggle,'keydown',' ').defaultPrevented);assert.equal(f.clicks(),0,'Space acted before release');
 f.key(f.toggle,'keydown',' ',{repeat:true});f.key(f.toggle,'keyup',' ');assert.equal(f.clicks(),1);assert.equal(f.closes(),0);
 f.key(f.toggle,'keyup',' ');assert.equal(f.clicks(),1,'unarmed release acted again');
 f.key(f.toggle,'keydown','Enter');assert.equal(f.clicks(),2,'native Enter handler did not run');assert.equal(f.closes(),0);
});
test('F-14 mobile drawer cancels a pending Space activation on blur and binds later containers once',async t=>{
 const f=await keyboardDrawer(t);f.key(f.toggle,'keydown',' ');f.toggle.dispatchEvent(new f.w.FocusEvent('focusout',{bubbles:true}));f.key(f.toggle,'keyup',' ');assert.equal(f.clicks(),0);
 const box=f.drawer.querySelector('[role=presentation]');box.append(f.document.createElement('span'));await f.flush();
 f.key(f.toggle,'keydown',' ');f.key(f.toggle,'keyup',' ');assert.equal(f.clicks(),1,'repeated DOM changes duplicated a handler');
 const replacement=f.document.createElement('div');replacement.setAttribute('role','presentation');replacement.append(f.toggle);box.replaceWith(replacement);await f.flush();
 f.key(f.toggle,'keydown',' ');f.key(f.toggle,'keyup',' ');assert.equal(f.clicks(),2,'new native container was not handled');
});
test('F-14 desktop drawer keyboard behavior is unchanged',async t=>{
 const f=await keyboardDrawer(t,false);const e=f.key(f.toggle,'keydown',' ');assert.equal(e.defaultPrevented,false);assert.equal(f.closes(),1);f.key(f.toggle,'keyup',' ');assert.equal(f.clicks(),1);
});

// Native library cards put their title in CardContent, outside the action
// button. A card without artwork and each overflow button are unnamed.
const {adminCard:libraryCard}=require('../../tools/fixtures/jellyfin/library-card.cjs');
test('F-14 names existing native library edit and overflow controls from their card title',async t=>{
 const f=await runtime(t,{config:{theme:false},beforeRun(w){w.location.hash='#/dashboard/libraries';w.document.body.insertAdjacentHTML('beforeend',libraryCard());}});
 const buttons=f.document.querySelectorAll('.MuiCard-root button');assert.equal(buttons[0].getAttribute('aria-label'),'Collections');assert.equal(buttons[1].getAttribute('aria-label'),'More options for Collections');
});
test('F-14 library control names follow new cards and renames without replacing native actions',async t=>{
 const f=await runtime(t,{config:{theme:false}});f.w.location.hash='#/dashboard/libraries';const host=f.document.createElement('div');host.innerHTML=libraryCard();const buttons=[...host.querySelectorAll('button')];let clicks=0;buttons.forEach(b=>b.addEventListener('click',()=>clicks++));
 f.document.body.append(host);await f.flush();host.querySelector('.MuiTypography-gutterBottom').textContent='Cinéma & 李';await f.flush();
 assert.equal(buttons[0].getAttribute('aria-label'),'Cinéma & 李');assert.equal(buttons[1].getAttribute('aria-label'),'More options for Cinéma & 李');assert.deepEqual([...host.querySelectorAll('button')],buttons);buttons.forEach(b=>b.click());assert.equal(clicks,2);
 host.insertAdjacentHTML('beforeend',libraryCard('Movies',true));await f.flush();const extra=host.lastElementChild;assert(!extra.querySelector('.MuiCardActionArea-root').hasAttribute('aria-label'),'native artwork title was overridden');assert.equal(extra.querySelector('.MuiIconButton-root').getAttribute('aria-label'),'More options for Movies');
});
test('F-14 library naming preserves supplied names and follows later native alternatives',async t=>{
 const f=await runtime(t);f.w.location.hash='#/dashboard/libraries';const host=f.document.createElement('div');host.innerHTML=libraryCard('Native')+libraryCard('Labelled')+libraryCard('Tooltip')+libraryCard('Text');
 const cards=host.querySelectorAll('.MuiCard-root');cards[0].querySelector('button').setAttribute('aria-label','Native edit');cards[1].querySelector('button').setAttribute('aria-labelledby','existing');cards[2].querySelector('button').title='Native tooltip';cards[3].querySelector('button').textContent='Native text';
 f.document.body.append(host);await f.flush();assert.equal(cards[0].querySelector('button').getAttribute('aria-label'),'Native edit');for(const c of [...cards].slice(1))assert(!c.querySelector('button').hasAttribute('aria-label'));
 const menu=cards[0].querySelector('.MuiIconButton-root');menu.title='Native menu';cards[0].querySelector('.MuiTypography-gutterBottom').textContent='Renamed';await f.flush();assert(!menu.hasAttribute('aria-label'),'owned label concealed a later native tooltip');
 const other=cards[1].querySelector('.MuiIconButton-root');other.setAttribute('aria-label','Native replacement');cards[1].querySelector('.MuiTypography-gutterBottom').textContent='Changed';await f.flush();assert.equal(other.getAttribute('aria-label'),'Native replacement');
});
test('F-14 library naming leaves other routes and untitled cards unchanged',async t=>{
 const f=await runtime(t);f.w.location.hash='#/dashboard/users';const host=f.document.createElement('div');host.innerHTML=libraryCard();f.document.body.append(host);await f.flush();assert([...host.querySelectorAll('button')].every(b=>!b.hasAttribute('aria-label')));
 f.w.location.hash='#/dashboard/libraries';host.remove();const untitled=f.document.createElement('div');untitled.innerHTML=libraryCard('');f.document.body.append(untitled);await f.flush();assert([...untitled.querySelectorAll('button')].every(b=>!b.hasAttribute('aria-label')));
});

const {pluginCard}=require('../../tools/fixtures/jellyfin/library-card.cjs');
test('F-14 names native plugin fallback links while preserving artwork names and supplied labels',async t=>{
 const f=await runtime(t,{config:{theme:false},beforeRun(w){w.location.hash='#/dashboard/plugins';w.document.body.insertAdjacentHTML('beforeend',pluginCard()+pluginCard('With artwork',true)+pluginCard('Native'));w.document.querySelectorAll('.MuiCardActionArea-root')[2].setAttribute('aria-label','Native plugin details');}});
 const links=[...f.document.querySelectorAll('.MuiCardActionArea-root')];assert.equal(links[0].getAttribute('aria-label'),'Example plugin');assert(!links[1].hasAttribute('aria-label'),'native image title was replaced');assert.equal(links[2].getAttribute('aria-label'),'Native plugin details');
});
test('F-14 plugin link names follow native updates without replacing links, targets or handlers',async t=>{
 const f=await runtime(t);f.w.location.hash='#/dashboard/plugins?filter=installed';const host=f.document.createElement('div');host.innerHTML=pluginCard();const link=host.querySelector('a'),href=link.getAttribute('href');let clicks=0;link.addEventListener('click',e=>{e.preventDefault();clicks++;});f.document.body.append(host);await f.flush();
 assert.equal(link.getAttribute('aria-label'),'Example plugin');assert.equal(host.querySelector('a'),link);assert.equal(link.getAttribute('href'),href);link.click();assert.equal(clicks,1);
 host.querySelector('.MuiTypography-gutterBottom').textContent='Renamed plugin';await f.flush();assert.equal(link.getAttribute('aria-label'),'Renamed plugin');
 link.title='Native details';link.append(f.document.createElement('span'));await f.flush();assert(!link.hasAttribute('aria-label'),'owned name concealed the later native tooltip');
 host.remove();f.w.location.hash='#/dashboard/plugins/00000000000000000000000000000001';host.innerHTML=pluginCard();f.document.body.append(host);await f.flush();assert(!host.querySelector('a').hasAttribute('aria-label'),'detail-page cards were included');
});

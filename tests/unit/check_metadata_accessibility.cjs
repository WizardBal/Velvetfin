const {test}=require('node:test');
const assert=require('node:assert/strict');
const {runtime}=require('../../tools/dom_runtime.cjs');

// Jellyfin 12.4 jsTree's wholerow plugin prepends a div. Native redraw/open
// still writes childNodes[1].aria-expanded, which now addresses the icon.
const branch=(id,state='false')=>'<li id="'+id+'" class="jstree-node jstree-'+(state==='true'?'open':'closed')+'" role="none"><div class="jstree-wholerow" role="presentation"></div><i class="jstree-icon jstree-ocl" role="presentation" aria-expanded="'+state+'"></i><a class="jstree-anchor" role="treeitem" href="#">'+id+'</a></li>';
async function editor(t){
 const f=await runtime(t,{config:{theme:false}});f.w.location.hash='#/metadata';
 const page=f.document.createElement('section');page.className='page metadataEditorPage';
 page.innerHTML='<div class="libraryTree" role="tree"><ul role="group">'+branch('folder')+'</ul></div>';
 f.document.body.append(page);return {...f,page,tree:page.querySelector('.libraryTree'),show:()=>page.dispatchEvent(new f.w.Event('viewshow',{bubbles:true}))};
}

test('F-14 metadata expanded state belongs to the tree item after native redraw and opening',async t=>{
 const f=await editor(t),icon=f.tree.querySelector('.jstree-ocl'),anchor=f.tree.querySelector('.jstree-anchor');
 f.show();await f.flush();assert.equal(anchor.getAttribute('aria-expanded'),'false');assert(!icon.hasAttribute('aria-expanded'));
 icon.parentElement.classList.replace('jstree-closed','jstree-open');icon.setAttribute('aria-expanded','true');await f.flush();assert.equal(anchor.getAttribute('aria-expanded'),'true');assert(!icon.hasAttribute('aria-expanded'));
 // Native animated closing already targets the anchor; do not overwrite it.
 icon.parentElement.classList.replace('jstree-open','jstree-closed');anchor.setAttribute('aria-expanded','false');await f.flush();assert.equal(anchor.getAttribute('aria-expanded'),'false');
 assert.equal(anchor.getAttribute('role'),'treeitem');assert.equal(anchor.getAttribute('href'),'#');
});

test('F-14 metadata lazy children are repaired without changing leaves or unrelated trees',async t=>{
 const f=await editor(t);f.show();await f.flush();
 f.tree.querySelector('ul').insertAdjacentHTML('beforeend',branch('child','true')+'<li role="none"><i class="jstree-ocl"></i><a id="leaf" class="jstree-anchor" role="treeitem">Leaf</a></li>');
 const unrelated=f.document.createElement('ul');unrelated.innerHTML=branch('unrelated');f.document.body.append(unrelated);
 await f.flush();assert.equal(f.document.querySelector('#child > a').getAttribute('aria-expanded'),'true');
 assert(!f.document.getElementById('leaf').hasAttribute('aria-expanded'));assert(unrelated.querySelector('i').hasAttribute('aria-expanded'));
});

test('F-14 metadata observation stops when the editor hides and resumes only when shown',async t=>{
 const f=await editor(t),icon=f.tree.querySelector('.jstree-ocl'),anchor=f.tree.querySelector('.jstree-anchor');
 f.show();await f.flush();assert.equal(anchor.getAttribute('aria-expanded'),'false');
 f.page.dispatchEvent(new f.w.Event('viewbeforehide',{bubbles:true}));f.page.classList.add('hide');
 icon.parentElement.classList.replace('jstree-closed','jstree-open');icon.setAttribute('aria-expanded','true');f.show();await f.flush();assert(icon.hasAttribute('aria-expanded'),'hidden editor observer was retained');assert.equal(anchor.getAttribute('aria-expanded'),'false');
 f.page.classList.remove('hide');f.show();await f.flush();assert.equal(anchor.getAttribute('aria-expanded'),'true');assert(!icon.hasAttribute('aria-expanded'));
});

test('F-14 metadata repair keeps a newer native close and ignores removed nodes',async t=>{
 const f=await editor(t);f.show();await f.flush();const icon=f.tree.querySelector('.jstree-ocl'),anchor=f.tree.querySelector('.jstree-anchor');
 // Open then close in one task: the queued icon mutation is older than the
 // final native class and anchor state when the observer runs.
 icon.parentElement.classList.replace('jstree-closed','jstree-open');icon.setAttribute('aria-expanded','true');
 icon.parentElement.classList.replace('jstree-open','jstree-closed');anchor.setAttribute('aria-expanded','false');
 await f.flush();assert.equal(anchor.getAttribute('aria-expanded'),'false');assert(!icon.hasAttribute('aria-expanded'));
 let errors=0;f.w.addEventListener('error',e=>{errors++;e.preventDefault();});
 icon.setAttribute('aria-expanded','true');icon.remove();await f.flush();assert.equal(errors,0);assert.equal(anchor.getAttribute('aria-expanded'),'false');
});

test('F-14 a detached metadata editor is released at the existing navigation boundary',async t=>{
 const f=await editor(t),icon=f.tree.querySelector('.jstree-ocl');f.show();await f.flush();assert(!icon.hasAttribute('aria-expanded'));
 f.page.remove();f.w.location.hash='#/home';f.w.dispatchEvent(new f.w.Event('hashchange'));
 // Reattach without showing it: a retained observer must not wake back up.
 f.page.classList.add('hide');f.document.body.append(f.page);
 icon.setAttribute('aria-expanded','true');await f.flush();assert(icon.hasAttribute('aria-expanded'),'detached tree is still observed');
});

const entry=(name,kind='btnRemoveFromEditorList')=>'<div class="listItem"><div class="listItemBody"><div class="textValue">'+name+'</div></div><button type="button" class="'+kind+'"><span class="material-icons delete" aria-hidden="true"></span></button></div>';
test('F-14 metadata already present when Velvetfin starts receives button names',async t=>{
 const f=await runtime(t,{beforeRun(w){w.document.body.insertAdjacentHTML('beforeend','<form class="editItemMetadataForm">'+entry('Existing')+'</form>');}});
 assert.equal(f.document.querySelector('.editItemMetadataForm button').getAttribute('aria-label'),'Remove Existing');
});
for(const host of ['metadataEditorPage','dialogContainer'])test('F-14 names native metadata removal buttons in '+host,async t=>{
 const f=await runtime(t,{config:{theme:false}}),container=f.document.createElement('div');container.className=host;
 container.innerHTML='<form class="editItemMetadataForm"><div class="paperList">'+entry('Drama')+entry('Zoë &amp; 李','btnDeletePerson')+'</div></form>';
 const buttons=[...container.querySelectorAll('button')];let clicks=0;buttons[0].addEventListener('click',()=>clicks++);
 f.document.body.append(container);await f.flush();assert.equal(buttons[0].getAttribute('aria-label'),'Remove Drama');assert.equal(buttons[1].getAttribute('aria-label'),'Remove Zoë & 李');
 assert.deepEqual([...container.querySelectorAll('button')],buttons,'native controls were replaced');buttons[0].click();assert.equal(clicks,1);
});

test('F-14 metadata names follow row edits while preserving names supplied by native code',async t=>{
 const f=await runtime(t),container=f.document.createElement('div');container.className='dialogContainer';
 container.innerHTML='<form class="editItemMetadataForm"><div class="paperList">'+entry('Drama')+entry('Native')+entry('Title')+entry('Labelled')+'</div></form>'+entry('Outside');
 const buttons=container.querySelectorAll('button');buttons[1].setAttribute('aria-label','Native action');buttons[2].title='Native title';buttons[3].setAttribute('aria-labelledby','native-name');
 f.document.body.append(container);await f.flush();container.querySelector('.textValue').textContent='Comedy';await f.flush();
 assert.equal(buttons[0].getAttribute('aria-label'),'Remove Comedy');assert.equal(buttons[1].getAttribute('aria-label'),'Native action');assert(!buttons[2].hasAttribute('aria-label'));assert(!buttons[3].hasAttribute('aria-label'));assert(!buttons[4].hasAttribute('aria-label'));
 buttons[0].setAttribute('aria-label','Replacement native name');container.querySelector('.textValue').textContent='Thriller';await f.flush();assert.equal(buttons[0].getAttribute('aria-label'),'Replacement native name');
 container.querySelector('.paperList').insertAdjacentHTML('beforeend',entry('New credit','btnDeletePerson'));await f.flush();assert.equal(buttons[0].getAttribute('aria-label'),'Replacement native name');
 assert.equal(container.querySelector('.paperList > .listItem:last-child button').getAttribute('aria-label'),'Remove New credit');
});

// Native library-editor folder rows place the path outside the removal button.
const folder=path=>'<div class="listItem listItem-border lnkPath"><div class="listItemBody"><h3 class="listItemBodyText">'+path+'</h3></div><button type="button" class="listItemButton btnRemovePath" data-index="0"><span class="material-icons remove_circle" aria-hidden="true"></span></button></div>';
test('F-14 names native library folder removal controls already present at startup',async t=>{
 const f=await runtime(t,{config:{theme:false},beforeRun(w){w.document.body.insertAdjacentHTML('beforeend','<div class="dlg-libraryeditor">'+folder('/media/movies')+folder('')+'</div>');}});
 assert.equal(f.document.querySelector('.btnRemovePath').getAttribute('aria-label'),'Remove folder /media/movies');
 assert.equal(f.document.querySelectorAll('.btnRemovePath')[1].getAttribute('aria-label'),'Remove folder');
});
test('F-14 native library folder names follow row updates without changing removal actions',async t=>{
 const f=await runtime(t,{config:{theme:false}}),dialog=f.document.createElement('div');dialog.className='dialog dlg-libraryeditor';dialog.innerHTML=folder('/media/movies')+folder('/media/native');
 const buttons=[...dialog.querySelectorAll('button')];buttons[1].title='Native removal';let clicks=0;buttons[0].addEventListener('click',()=>clicks++);
 f.document.body.append(dialog);await f.flush();assert.equal(buttons[0].getAttribute('aria-label'),'Remove folder /media/movies');assert(!buttons[1].hasAttribute('aria-label'));
 dialog.querySelector('.listItemBodyText').textContent='/media/映画';await f.flush();assert.equal(buttons[0].getAttribute('aria-label'),'Remove folder /media/映画');assert.equal(dialog.querySelector('button'),buttons[0]);buttons[0].click();assert.equal(clicks,1);assert.equal(buttons[0].dataset.index,'0');
 const outside=f.document.createElement('div');outside.innerHTML=folder('/media/outside');f.document.body.append(outside);await f.flush();assert(!outside.querySelector('button').hasAttribute('aria-label'));
});

const provider=(name,kind='chkMetadataFetcher')=>'<div class="listItem"><label class="listItemCheckboxContainer"><input type="checkbox" class="'+kind+'" data-pluginname="'+name+'"><span></span></label><div class="listItemBody"><h3 class="listItemBodyText">'+name+'</h3></div></div>';
const providers=(heading,rows,wrapped=false)=>'<div class="libraryOptions"><div>'+(wrapped?'<div class="flex">':'')+'<h3 class="checkboxListLabel">'+heading+'</h3>'+(wrapped?'</div>':'')+'<div class="checkboxList paperList">'+rows+'</div></div></div>';
test('F-14 provider checkbox names include their native section and visible provider name',async t=>{
 const f=await runtime(t,{config:{theme:false},beforeRun(w){w.document.body.insertAdjacentHTML('beforeend','<div class="dlg-libraryeditor">'+providers('Series metadata downloaders',provider('Provider One'))+'</div>');}});
 assert.equal(f.document.querySelector('input').getAttribute('aria-label'),'Series metadata downloaders: Provider One');
});
test('F-14 provider names follow rebuilt rows and headings while retaining checkbox actions',async t=>{
 const f=await runtime(t,{config:{theme:false}}),dialog=f.document.createElement('div');dialog.className='dialog dlg-libraryeditor';dialog.innerHTML=providers('Movie image fetchers',provider('Provider One','chkImageFetcher')+provider('Provider Two','chkSimilarItemProvider'),true);
 const inputs=[...dialog.querySelectorAll('input')];inputs[1].checked=true;let changes=0;inputs[0].addEventListener('change',()=>changes++);
 f.document.body.append(dialog);await f.flush();assert.equal(inputs[0].getAttribute('aria-label'),'Movie image fetchers: Provider One');assert.equal(inputs[1].checked,true);inputs[0].click();assert.equal(inputs[0].checked,true);assert.equal(changes,1);
 dialog.querySelector('.checkboxListLabel').textContent='映画';dialog.querySelector('.listItemBodyText').textContent='情報';await f.flush();assert.equal(inputs[0].getAttribute('aria-label'),'映画: 情報');assert.equal(dialog.querySelector('input'),inputs[0]);
 dialog.querySelector('.checkboxList').insertAdjacentHTML('beforeend',provider('Segments','chkMediaSegmentProvider'));await f.flush();assert.equal(dialog.querySelector('.chkMediaSegmentProvider').getAttribute('aria-label'),'映画: Segments');
 dialog.querySelector('.checkboxListLabel').parentElement.remove();await f.flush();assert.equal(dialog.querySelector('.chkMediaSegmentProvider').getAttribute('aria-label'),'Segments');
});
test('F-14 provider naming preserves explicit and implicit native labels and unrelated checkboxes',async t=>{
 const f=await runtime(t),dialog=f.document.createElement('div');dialog.className='dialog dlg-libraryeditor';dialog.innerHTML=providers('Providers',provider('Explicit')+provider('Linked')+provider('Implicit')+provider('Owned'));
 const inputs=dialog.querySelectorAll('input');inputs[0].setAttribute('aria-label','Native explicit');inputs[1].setAttribute('aria-labelledby','native-label');inputs[2].parentElement.querySelector('span').textContent='Native implicit';
 f.document.body.append(dialog);await f.flush();assert.equal(inputs[0].getAttribute('aria-label'),'Native explicit');assert(!inputs[1].hasAttribute('aria-label'));assert(!inputs[2].hasAttribute('aria-label'));
 assert.equal(inputs[3].getAttribute('aria-label'),'Providers: Owned');inputs[3].parentElement.querySelector('span').textContent='Native replacement';await f.flush();assert(!inputs[3].hasAttribute('aria-label'),'owned name concealed the native label');
 const outside=f.document.createElement('div');outside.innerHTML=providers('Outside',provider('Unrelated'));f.document.body.append(outside);await f.flush();assert(!outside.querySelector('input').hasAttribute('aria-label'));
});

const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {JSDOM}=require('../../tools/test-deps/node_modules/jsdom');const admin=require('../../tools/admin_source.cjs');
async function fixture(t,{config={},folders=[{ItemId:'AB-CD',Name:'<A&B>"\'',CollectionType:'movies'},{ItemId:'show',Name:'Shows',CollectionType:'tvshows'},{ItemId:'none',Name:'Mixed'},{ItemId:'audio',Name:'Music',CollectionType:'music'}],readError=false,listError=false,saveError=false}={}){
 const dom=new JSDOM(fs.readFileSync(admin.file,'utf8'),{runScripts:'outside-only',url:'https://jellyfin.test/web/#/configurationpage'}),w=dom.window,calls=[];
 const defaults={HomeEnabled:true,AllowUserHomeOptOut:true,ThemeEnabled:true,AllowUserThemeOptOut:true,AllowUserLook:true,CardTitlesAlways:true,EnglishLogos:true,HeroSource:'auto',HeroCollection:'',HeroTag:'',ServiceStyle:'bar',Background:'graphite',PlayButton:'white',Font:'inter',HeroCount:7,HeroSeconds:9,CornerRadius:14,HoverScalePercent:103,DetailsHeroHeight:72,BackdropShadePercent:75,GlassBlur:24,GlassOpacityPercent:70,AccentColor:'#E50914',Rows:'continue, recent,unknown',DefaultHiddenLibraries:'AB-CD',EnglishLogosSkipLibraries:'show',...config};
 w.console={...console,error(){}};w.Dashboard={showLoadingMsg:()=>calls.push('loading'),hideLoadingMsg:()=>calls.push('hidden'),alert:message=>calls.push({alert:message}),processPluginConfigurationUpdateResult:result=>calls.push({result})};
 w.ApiClient={getPluginConfiguration:async()=>{if(readError)throw Error('offline');return {...defaults};},getUrl:s=>s,getJSON:async url=>{if(url.includes('Velvetfin/Schema'))return require('../../tools/settings_fixture.cjs');if(listError)throw Error('offline');return folders;},updatePluginConfiguration:async(id,value)=>{if(saveError)throw Error('offline');calls.push({id,value});return {ok:true};}};
 vm.runInContext(require('../../tools/instrument.cjs').instrument(admin.source(),admin.file),dom.getInternalVMContext(),{filename:admin.file});require('../../tools/instrument.cjs').collect(w);t.after(()=>dom.window.close());
 const page=w.document.querySelector('#velvetfinConfigPage'),flush=async()=>{for(let i=0;i<8;i++)await new Promise(resolve=>setImmediate(resolve));},event=(node,type)=>node.dispatchEvent(new w.Event(type,{bubbles:true,cancelable:true}));
 event(page,'pageshow');await flush();return {w,page,calls,defaults,flush,event};
}
test('dashboard preserves Jellyfin artwork and carries forward saved legacy logo settings',async t=>{
 const f=await fixture(t);
 assert.equal(f.page.querySelector('#mqEnglishLogos,#mqLogoSkip'),null,'retired logo controls are absent');
 const title=[...f.page.querySelectorAll('h3')].find(heading=>heading.textContent==='Artwork');
 assert(title,'artwork guidance remains visible');
 const artwork=title.closest('.mq-card');
 assert.match(artwork.textContent,/Velvetfin uses the artwork already in Jellyfin and leaves your image files unchanged\./);
 assert.equal(artwork.querySelector('input,button,select'),null,'artwork guidance has no controls');

 // Save reads current server settings. The retired values must survive even
 // if they have changed since the form was first loaded.
 f.defaults.EnglishLogos=false;
 f.defaults.EnglishLogosSkipLibraries='Old-Library,Another-Library';
 f.page.querySelector('#mqThemeEnabled').checked=false;
 f.event(f.page.querySelector('.velvetfinForm'),'submit');
 await f.flush();
 const saved=f.calls.find(call=>call.value)?.value;
 assert(saved,'an ordinary setting can still be saved');
 assert.equal(saved.ThemeEnabled,false);
 assert.equal(saved.EnglishLogos,false,'saved logo flag comes from the latest server read');
 assert.equal(saved.EnglishLogosSkipLibraries,'Old-Library,Another-Library','saved logo exclusions come from the latest server read');
});
test('dashboard loads settings, escapes library names, filters unsupported libraries and reuses swatches',async t=>{
 const f=await fixture(t);assert.equal(f.page.querySelector('#mqAccentColor').value,'#e50914');assert.equal(f.page.querySelectorAll('.mq-swatch').length,6);assert.equal(f.page.querySelectorAll('#mqLibraries input').length,3);assert(f.page.querySelector('#mqLibraries').textContent.includes('<A&B>'));assert(!f.page.querySelector('#mqLibraries script'));assert(f.page.querySelector('[data-lib="abcd"]').checked);
 f.event(f.page,'pageshow');await f.flush();assert.equal(f.page.querySelectorAll('.mq-swatch').length,6);assert.equal(f.calls.at(-1),'hidden');
 f.page.querySelectorAll('.mq-swatch')[2].click();assert.equal(f.page.querySelector('#mqAccentColor').value,'#0a84ff');f.event(f.page.querySelector('#mqAccentColor'),'input');
 const range=f.page.querySelector('input[type="range"]');range.value=range.max;f.event(range,'input');assert(f.page.querySelector('output[data-for="'+range.id+'"]').textContent.includes(range.max));
 const source=f.page.querySelector('#mqHeroSource');for(const value of ['collection','tag','auto']){source.value=value;f.event(source,'change');assert.equal(f.page.querySelector('.mq-if-collection').classList.contains('hide'),value!=='collection');}
});
test('dashboard row changes retain ordering, disabled boundaries, focus and enabled states in saved config',async t=>{
 const f=await fixture(t);let rows=f.page.querySelectorAll('#mqRows li');assert.equal(rows.length,12);assert(rows[0].querySelector('[data-move="-1"]').disabled);assert(rows[11].querySelector('[data-move="1"]').disabled);
 assert(f.page.querySelector('[data-key="latestMovies"]').textContent.includes('Newly Added Movies'));assert(f.page.querySelector('[data-key="latestShows"]').textContent.includes('Newly Added Episodes'));
 rows[0].querySelector('[data-move="1"]').click();rows=f.page.querySelectorAll('#mqRows li');assert.equal(rows[1].dataset.key,'continue');assert.equal(f.w.document.activeElement.getAttribute('data-move'),'1');rows[1].querySelector('[data-move="-1"]').click();
 rows=f.page.querySelectorAll('#mqRows li');const input=rows[2].querySelector('input');input.checked=true;f.event(input,'change');assert(!rows[2].classList.contains('is-off'));input.checked=false;f.event(input,'change');
 f.event(f.page.querySelector('#mqRows'),'click');f.event(f.page.querySelector('#mqRows'),'change');
 const boundary=f.page.querySelector('#mqRows li button');boundary.disabled=false;boundary.click();assert.equal(f.page.querySelector('#mqRows li').dataset.key,'continue');
 f.page.querySelector('#mqLibraries [data-lib="abcd"]').checked=false;f.event(f.page.querySelector('.velvetfinForm'),'submit');await f.flush();const saved=f.calls.find(x=>x.value)?.value;assert(saved);assert.equal(saved.Rows,'continue,recent');assert.equal(saved.DefaultHiddenLibraries,'');assert.equal(saved.EnglishLogosSkipLibraries,'show');assert.equal(saved.HeroCount,7);
});
test('dashboard handles empty libraries, malformed defaults, missing options and invalid numeric input',async t=>{
 const f=await fixture(t,{folders:null,config:{AccentColor:'bad',ServiceStyle:'invalid',Rows:null,HeroTag:null,EnglishLogosSkipLibraries:'kept'}});assert.equal(f.page.querySelector('#mqAccentColor').value,'#e50914');assert.equal(f.page.querySelector('#mqServiceStyle').value,'tiles');assert(f.page.querySelector('#mqLibraries').textContent.includes('No libraries'));
 f.page.querySelector('#mqHeroCount').value='';f.event(f.page.querySelector('.velvetfinForm'),'submit');await f.flush();const saved=f.calls.find(x=>x.value).value;assert.equal(saved.HeroCount,7);assert.equal(saved.EnglishLogosSkipLibraries,'kept');
});
test('dashboard failures clear loading state and preserve hidden-library choices when lookup fails',async t=>{
 const f=await fixture(t,{listError:true,saveError:true});assert(f.page.querySelector('#mqLibraries').textContent.includes('Couldn’t'));f.event(f.page.querySelector('.velvetfinForm'),'submit');await f.flush();assert(f.calls.some(x=>x.alert&&x.alert.includes('offline')));
 const g=await fixture(t,{listError:true});g.event(g.page.querySelector('.velvetfinForm'),'submit');await g.flush();assert.equal(g.calls.find(x=>x.value).value.DefaultHiddenLibraries,'AB-CD');
 const h=await fixture(t,{readError:true});assert.equal(h.calls.at(-1),'hidden');h.event(h.page.querySelector('.velvetfinForm'),'submit');await h.flush();assert.equal(h.calls.at(-1),'hidden');
});
test('dashboard tolerates absent saved library and color fields and a color input rendered as text',async t=>{
 const f=await fixture(t,{config:{DefaultHiddenLibraries:null,EnglishLogosSkipLibraries:null,AccentColor:null},folders:[{ItemId:null,Name:'Unknown folder'}]});assert.equal(f.page.querySelector('#mqAccentColor').value,'#e50914');const color=f.page.querySelector('#mqAccentColor');color.type='text';color.value='';f.event(color,'input');assert.equal(f.page.style.getPropertyValue('--mq-accent'),'');
});
test('F-15 stale renderLibraries resolve and reject results cannot overwrite a newer load or flip librariesLoaded',async t=>{
 const dom=new JSDOM(fs.readFileSync(admin.file,'utf8'),{runScripts:'outside-only',url:'https://jellyfin.test/web/#/configurationpage'}),w=dom.window,pending=[],saves=[];
 const defaults={HomeEnabled:true,AllowUserHomeOptOut:true,ThemeEnabled:true,AllowUserThemeOptOut:true,AllowUserLook:true,CardTitlesAlways:true,EnglishLogos:true,HeroSource:'auto',HeroCollection:'',HeroTag:'',ServiceStyle:'bar',Background:'graphite',PlayButton:'white',Font:'inter',HeroCount:7,HeroSeconds:9,CornerRadius:14,HoverScalePercent:103,DetailsHeroHeight:72,BackdropShadePercent:75,GlassBlur:24,GlassOpacityPercent:70,AccentColor:'#E50914',Rows:'continue, recent',DefaultHiddenLibraries:'AB-CD',EnglishLogosSkipLibraries:'show'};
 w.console={...console,error(){}};w.Dashboard={showLoadingMsg(){},hideLoadingMsg(){},alert(){},processPluginConfigurationUpdateResult(){}};
 w.ApiClient={getPluginConfiguration:async()=>({...defaults}),getUrl:s=>s,getJSON:async url=>{
  if(url.includes('Velvetfin/Schema'))return require('../../tools/settings_fixture.cjs');
  return new Promise((resolve,reject)=>{pending.push({resolve,reject});});
 },updatePluginConfiguration:async(id,value)=>{saves.push({id,value});return {ok:true};}};
 vm.runInContext(require('../../tools/instrument.cjs').instrument(admin.source(),admin.file),dom.getInternalVMContext(),{filename:admin.file});require('../../tools/instrument.cjs').collect(w);t.after(()=>dom.window.close());
 const page=w.document.querySelector('#velvetfinConfigPage'),flush=async()=>{for(let i=0;i<8;i++)await new Promise(resolve=>setImmediate(resolve));},event=(node,type)=>node.dispatchEvent(new w.Event(type,{bubbles:true,cancelable:true}));
 event(page,'pageshow');await flush();assert.equal(pending.length,1);
 event(page,'pageshow');await flush();assert.equal(pending.length,2);
 pending[1].reject(Error('offline'));await flush();
 assert(page.querySelector('#mqLibraries').textContent.includes('Couldn’t'),'current failed run shows error');
 pending[0].resolve([{ItemId:'stale',Name:'Stale',CollectionType:'movies'}]);await flush();
 assert(!page.querySelector('#mqLibraries').textContent.includes('Stale'),'stale library resolve must not overwrite failed newer load');
 event(page.querySelector('.velvetfinForm'),'submit');await flush();
 assert.equal(saves.at(-1).value.DefaultHiddenLibraries,'AB-CD','librariesLoaded remains false after stale resolve');
 event(page,'pageshow');await flush();assert.equal(pending.length,3);
 event(page,'pageshow');await flush();assert.equal(pending.length,4);
 pending[3].resolve([{ItemId:'fresh',Name:'Fresh',CollectionType:'movies'}]);await flush();
 assert(page.querySelector('#mqLibraries [data-lib="fresh"]'),'latest run renders fresh libraries');
 pending[2].reject(Error('stale offline'));await flush();
 assert(page.querySelector('#mqLibraries [data-lib="fresh"]'),'stale library rejection must not overwrite newer loaded libraries');
 event(page.querySelector('.velvetfinForm'),'submit');await flush();
 assert.equal(saves.at(-1).value.DefaultHiddenLibraries,'','librariesLoaded becomes true after latest run resolves');
});
test('P-6 Dashboard cards start collapsed and expanding Per-user settings mounts Velvetfin.customize inline',async t=>{
 const f=await fixture(t);
 for(const id of ['mqCardHome','mqCardRows','mqCardLook','mqCardUsers','mqCardServiceLogos']){
  const card=f.page.querySelector('#'+id);
  assert(card&&card.tagName==='DETAILS'&&card.classList.contains('mq-card'),id+' is a collapsible details card');
  assert.equal(card.open,false,id+' starts collapsed');
 }
 const submit=f.page.querySelector('.velvetfinForm [type="submit"]');
 assert(submit&&submit.textContent.includes('Save server defaults'),'server defaults save button sits inside form');
 const userCard=f.page.querySelector('#mqCardUsers'),userHost=f.page.querySelector('#mqPerUserHost'),status=f.page.querySelector('#mqManageUsersStatus');
 const logosCard=f.page.querySelector('#mqCardServiceLogos'),logosHost=f.page.querySelector('#mqServiceLogosHost'),logosStatus=f.page.querySelector('#mqServiceLogosStatus');
 assert.equal(userCard.closest('.velvetfinForm'),null,'Per-user settings sits outside server defaults form');
 assert.equal(logosCard.closest('.velvetfinForm'),null,'Streaming service logos sits outside server defaults form');
 assert(userHost&&status&&status.hidden,'inline host exists and status starts hidden');
 assert(logosHost&&logosStatus&&logosStatus.hidden,'service logos inline host exists and status starts hidden');

 userCard.open=true;f.event(userCard,'toggle');
 logosCard.open=true;f.event(logosCard,'toggle');
 assert.equal(status.hidden,false,'missing Velvetfin runtime surfaces reload message');
 assert.equal(logosStatus.hidden,false,'missing Velvetfin runtime surfaces logos reload message');
 assert(status.textContent.trim().length>0);
 assert.equal(f.w.__velvetfinAdminInline,undefined);

 f.w.Velvetfin={};
 userCard.open=false;f.event(userCard,'toggle');
 userCard.open=true;f.event(userCard,'toggle');
 logosCard.open=false;f.event(logosCard,'toggle');
 logosCard.open=true;f.event(logosCard,'toggle');
 assert.equal(status.hidden,false,'non-callable customize still surfaces reload message');

 let opened=0,unmounts=0;
 const launches=[];
 f.w.Velvetfin={customize(){
  opened++;
  launches.push({...f.w.__velvetfinAdminInline});
  const targetHost=f.w.__velvetfinAdminInline.host;
  targetHost._velvetfinUnmount=()=>{unmounts++;targetHost.textContent='';};
  const note=f.w.document.createElement('p');note.textContent='Mounted';targetHost.append(note);
 }};
 userCard.open=true;f.event(userCard,'toggle');
 assert.equal(status.hidden,true,'status hides once runtime is available');
 assert.equal(launches[0].kind,'users');
 assert.equal(launches[0].url,f.w.location.href);
 assert.equal(launches[0].host,userHost);
 logosCard.open=true;f.event(logosCard,'toggle');
 assert.equal(logosStatus.hidden,true,'logos status hides once runtime is available');
 assert.equal(launches[1].kind,'serviceLogos');
 assert.equal(launches[1].host,logosHost);
 assert.equal(opened,2,'expanding each card launches inline Customize without submitting form');
 assert.equal(f.calls.some(x=>x.value),false);

 // Collapsing and re-expanding while already mounted does not relaunch Customize.
 userCard.open=false;f.event(userCard,'toggle');
 userCard.open=true;f.event(userCard,'toggle');
 logosCard.open=false;f.event(logosCard,'toggle');
 logosCard.open=true;f.event(logosCard,'toggle');
 assert.equal(opened,2,'already-mounted inline hosts reuse their active editors');

 // Reloading configPage (pageshow) unmounts both inline editors and collapses both cards.
 f.event(f.page,'pageshow');await f.flush();
 assert.equal(unmounts,2,'pageshow invokes _velvetfinUnmount on mounted hosts');
 assert.equal(userHost.childElementCount,0,'pageshow clears inline host');
 assert.equal(logosHost.childElementCount,0,'pageshow clears logos inline host');
 assert.equal(userCard.open,false,'pageshow resets Per-user settings card to collapsed');
 assert.equal(logosCard.open,false,'pageshow resets Streaming service logos card to collapsed');
 assert.equal(status.hidden,true,'pageshow resets fallback status');
 assert.equal(logosStatus.hidden,true,'pageshow resets logos fallback status');
});

test('U-04 Dashboard Mood presets sync Look inputs, preserve 6 swatches, clear .on on manual edits, and save all 5 fields',async t=>{
 const f=await fixture(t);
 assert.equal(f.page.querySelectorAll('.mq-swatch').length,6,'accent swatch count remains unchanged');
 const moodButtons=[...f.page.querySelectorAll('#mqMoods .mq-mood')];
 assert.deepEqual(moodButtons.map(b=>b.textContent.trim()),['Cinema','OLED Noir','Midnight Glass','Nordic Frost','Velvet Orchid']);
 assert.equal(f.page.querySelector('#mqMoods .mq-mood.on')?.textContent.trim(),'Cinema');

 const midnight=moodButtons.find(b=>b.textContent.trim()==='Midnight Glass');
 midnight.click();
 assert.equal(f.page.querySelectorAll('#mqMoods .mq-mood.on').length,1);
 assert(midnight.classList.contains('on'));
 assert.equal(f.page.querySelector('#mqAccentColor').value,'#0a84ff');
 assert.equal(f.page.querySelector('#mqBackground').value,'midnight');
 assert.equal(f.page.querySelector('#mqPlayButton').value,'accent');
 assert.equal(f.page.querySelector('#mqCornerRadius').value,'18');
 assert.equal(f.page.querySelector('output[data-for="mqCornerRadius"]').textContent,'18 px');
 assert.equal(f.page.querySelector('#mqGlassBlur').value,'32');
 assert.equal(f.page.querySelector('output[data-for="mqGlassBlur"]').textContent,'32 px');

 // Manually editing any non-accent control clears .on from Mood presets.
 const radius=f.page.querySelector('#mqCornerRadius');
 radius.value='16';
 f.event(radius,'input');
 assert.equal(f.page.querySelectorAll('#mqMoods .mq-mood.on').length,0,'manual radius edit clears mood highlight');
 midnight.click();
 const bg=f.page.querySelector('#mqBackground');
 bg.value='graphite';
 f.event(bg,'change');
 assert.equal(f.page.querySelectorAll('#mqMoods .mq-mood.on').length,0,'manual background edit clears mood highlight');
 midnight.click();
 const play=f.page.querySelector('#mqPlayButton');
 play.value='white';
 f.event(play,'change');
 assert.equal(f.page.querySelectorAll('#mqMoods .mq-mood.on').length,0,'manual play edit clears mood highlight');
 midnight.click();
 const blur=f.page.querySelector('#mqGlassBlur');
 blur.value='28';
 f.event(blur,'input');
 assert.equal(f.page.querySelectorAll('#mqMoods .mq-mood.on').length,0,'manual blur edit clears mood highlight');

 midnight.click();
 f.event(f.page.querySelector('.velvetfinForm'),'submit');
 await f.flush();
 const saved=f.calls.find(call=>call.value)?.value;
 assert.equal(saved.AccentColor,'#0a84ff');
 assert.equal(saved.Background,'midnight');
 assert.equal(saved.PlayButton,'accent');
 assert.equal(saved.CornerRadius,18);
 assert.equal(saved.GlassBlur,32);
});

test('A-04 configPage.html trims whitespace and strips braces/parens around DefaultHiddenLibraries GUIDs',async t=>{
 const f=await fixture(t,{
  config:{DefaultHiddenLibraries:'{11111111-1111-1111-1111-111111111111}, (22222222-2222-2222-2222-222222222222)'},
  folders:[
   {ItemId:'11111111111111111111111111111111',Name:'Movies',CollectionType:'movies'},
   {ItemId:'22222222222222222222222222222222',Name:'Anime',CollectionType:'tvshows'}
  ]
 });
 const boxes=[...f.page.querySelectorAll('#mqLibraries input[data-lib]')];
 assert.equal(boxes.length,2);
 assert.deepEqual(boxes.map(b=>b.checked),[true,true],'both braced and whitespace-padded GUIDs check cleanly');
});

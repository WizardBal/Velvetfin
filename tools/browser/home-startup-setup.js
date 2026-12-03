(async function(){
 const results=[],check=(ok,message)=>{results.push({ok:!!ok,message});if(!ok)throw Error(message);};
 function verifyHome(uid){
  const root=document.querySelector('#homeTab > .mqh-root'),native=document.querySelector('#homeTab > .sections');
  check(root&&root.isConnected,'Home survives the first account-monitor tick after delayed sign-in');
  check(document.querySelectorAll('.mqh-root').length===1,'Exactly one home root is mounted');
  check(document.documentElement.classList.contains('mqh-home'),'Home styling remains active');
  check(getComputedStyle(native).display==='none','The native home stays hidden while Velvetfin is mounted');
  check(root.getBoundingClientRect().width>0&&root.getBoundingClientRect().height>0,'The home occupies visible screen space');
  check(root.querySelector('.mqh-slide.is-active'),'The featured carousel renders a visible slide');
  // proves: VF-0388
  check(root.querySelector('.mqh-card[data-id="'+uid+'-movie"]'),'VF-0388 Feed cards belong to the signed-in account after sign-in without reloading the page');
 }
 // These changes fire no authentication event, so only the 5 s fallback tick sees them (L-28).
 const accountTick=5500,until=async(test,ms)=>{const end=performance.now()+ms;while(!test()&&performance.now()<end)await pause(50);};
 const ready=uid=>document.querySelector('#homeTab > .mqh-root .mqh-slide.is-active')&&document.querySelector('.mqh-card[data-id="'+uid+'-movie"]');
 async function verifyInitialRowRead(page,start){
  const client=window.ApiClient,read=client.getJSON,viewer=currentViewer;
  const resumeReads=()=>startup.requests.filter(row=>row.path.endsWith('/UserItems/Resume'));
  const nextUpReads=()=>startup.requests.filter(row=>row.path.endsWith('/Shows/NextUp'));
  const pendingRow=()=>page.querySelector('.mqh-skel[data-row="continue"]');
  const resumedCard=()=>page.querySelector('.mqh-row[data-row="continue"] .mqh-card[data-id="'+viewer+'-movie-resume"]');
  let release;
  const held=new Promise(resolve=>release=resolve);
  client.getJSON=async function(url){
   const response=read.call(this,url);
   if(new URL(url).pathname.endsWith('/UserItems/Resume'))await held;
   return response;
  };
  try{
   start();
   await until(()=>resumeReads().length>0,3500);
   check(resumeReads().length===1&&nextUpReads().length===1&&pendingRow()&&!resumedCard(),
    'Continue Watching shows its pending row during the first resume read');
   page.dispatchEvent(new Event('viewshow',{bubbles:true}));
   page.dispatchEvent(new Event('viewshow',{bubbles:true}));
   await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
   // proves: VF-0466
   check(resumeReads().length===1&&nextUpReads().length===1&&pendingRow()&&
    [resumeReads()[0],nextUpReads()[0]].every(row=>row.requested===viewer),
    'VF-0466 Repeated Home shows share the pending resume and Next Up reads for the current viewer');
   release();
   await until(resumedCard,3500);
   check(resumedCard()&&!pendingRow()&&resumeReads().length===1&&nextUpReads().length===1,
    'VF-0466 The shared response replaces the pending row with the resumed title');
  }finally{
   release();
   client.getJSON=read;
  }
 }
 async function verifyInitialPreferenceAdoption(){
  const {prefs}=window.Velvetfin,client=window.ApiClient,read=client.getJSON;
  const previous=localStorage.getItem(cacheKey);
  let releasePreferences,releaseSettings;
  const preferencesHeld=new Promise(resolve=>releasePreferences=resolve);
  const settingsHeld=new Promise(resolve=>releaseSettings=resolve);
  const reads=()=>startup.requests.filter(row=>row.path.endsWith('/DisplayPreferences/velvetfin'));
  const settingsReaders=[];
  client.getJSON=async function(url){
   const path=new URL(url).pathname;
   const response=read.call(this,url);
   if(path.endsWith('/DisplayPreferences/velvetfin'))await preferencesHeld;
   if(path.endsWith('/Velvetfin/Settings')){
    settingsReaders.push(currentViewer);
    await settingsHeld;
   }
   return response;
  };
  try{
   localStorage.removeItem(cacheKey);
   currentViewer='first-viewer';
   const pending=prefs.load();
   await until(()=>reads().length>0,1500);
   check(reads().length===1&&reads()[0].requested===currentViewer&&prefs.loading?.promise===pending&&
    !document.querySelector('.mqh-root'),'The first viewer has one outstanding preferences request before Home mounts');
   // Navigation runs the same session reconciliation as the fallback tick.
   window.dispatchEvent(new HashChangeEvent('hashchange'));
   // proves: VF-0463
   check(reads().length===1&&prefs.loading?.promise===pending&&!document.querySelector('.mqh-root'),
    'VF-0463 First reconciliation preserves the owned request without mounting Home or repeating the read');
   const page=document.getElementById('indexPage');
   page.dispatchEvent(new Event('viewshow',{bubbles:true}));
   page.dispatchEvent(new Event('viewshow',{bubbles:true}));
   await until(()=>settingsReaders.length>0,1500);
   // proves: VF-0465
   check(settingsReaders.length===1&&settingsReaders[0]===currentViewer&&prefs.loading?.promise===pending&&
    !document.querySelector('.mqh-root'),'VF-0465 Overlapping Home shows start one settings read while preferences are pending');
   releasePreferences();
   await pending;
   await until(()=>page.querySelector('.mqh-root'),1500);
   check(settingsReaders.length===1&&page.querySelector('.mqh-root')&&!ready(currentViewer),
    'VF-0465 Preferences can mount Home while its settings read remains pending');
   await verifyInitialRowRead(page,releaseSettings);
   await until(()=>ready(currentViewer),3500);
   check(settingsReaders.length===1&&ready(currentViewer),'VF-0465 The shared settings response completes the current Home');
   check(reads().length===1&&document.querySelectorAll('#homeTab > .mqh-root').length===1&&ready(currentViewer),
    'VF-0463 One preferences response mounts exactly one Home with the current viewer’s media');
  }finally{
   releasePreferences();
   releaseSettings();
   client.getJSON=read;
   if(previous===null)localStorage.removeItem(cacheKey);
   else localStorage.setItem(cacheKey,previous);
  }
 }
 async function signOutDuringPreferenceRead(){
  const {prefs}=window.Velvetfin,client=window.ApiClient,read=client.getJSON,owner=currentViewer;
  const key=prefs.localKey(prefs.scope());
  let release,requestedUser;
  const held=new Promise(resolve=>release=resolve);
  client.getJSON=function(url){
   const request=new URL(url);
   if(!request.pathname.endsWith('/DisplayPreferences/velvetfin'))return read.call(this,url);
   requestedUser=request.searchParams.get('userId');
   return held;
  };
  const late={CustomPrefs:{theme:'off',home:'off',look:'{"accent":"#123456"}'}};
  try{
   const pending=prefs.load(true);
   await until(()=>requestedUser,1500);
   check(key&&requestedUser===owner,'The preference transport is held for the currently signed-in viewer');
   currentViewer=null;
   await until(()=>!document.querySelector('.mqh-root'),accountTick);
   check(!document.querySelector('.mqh-root')&&!prefs.hasCurrentValues(),'Signing out removes Home and unpublishes the old preferences');
   const signedOut=JSON.stringify(prefs.values),cache=localStorage.getItem(key);
   release(late);
   await pending;
   // proves: VF-0339
   check(JSON.stringify(prefs.values)===signedOut&&localStorage.getItem(key)===cache&&
    !prefs.hasCurrentValues()&&!document.querySelector('.mqh-root'),
    'VF-0339 An old preference response delivered after sign-out leaves signed-out state and cached choices unchanged');
  }finally{client.getJSON=read;release(late);}
 }
 function report(){
  document.getElementById('testResult').textContent='PASS: '+results.length+' cold home startup checks';
  parent.postMessage({type:'velvetfin-season-test',ok:true,report:{results}},location.origin);
 }
 try{
  if(storedActor){
   await until(()=>ready('first-viewer'),preferenceDelay+3500);
   captureMedia(startupObserver.takeRecords());
   startupObserver.disconnect();
   const ownPreflight=startup.requests.some(row=>/\/DisplayPreferences\/velvetfin$/.test(row.path));
   // proves: VF-0369
   check(startup.craftedCacheRead&&window.ApiClient.getCurrentUserId()==='first-viewer'&&ownPreflight&&
    startup.requests.some(row=>row.path.endsWith('/Items'))&&
    startup.requests.every(row=>row.viewer==='first-viewer'&&row.requested==='first-viewer')&&
    startup.insertions.some(item=>item.hero)&&startup.insertions.some(item=>!item.hero)&&
    startup.insertions.every(item=>item.viewer==='first-viewer'&&item.id.startsWith('first-viewer-movie')),
    'VF-0369 A crafted stored account cannot change the signed-in viewer’s preference or media requests');
   report();
   return;
  }
  if(holdInitialPreferences)await verifyInitialPreferenceAdoption();
  else await pause(signInDelay+preferenceDelay+accountTick+500);
  captureMedia(startupObserver.takeRecords());
  startupObserver.disconnect();
  verifyHome('first-viewer');
  // proves: VF-0375
  check(startup.unreadyReads>0&&startup.requests.some(row=>row.path.endsWith('/Items'))&&
   startup.requests.every(row=>row.viewer==='first-viewer'&&row.requested==='first-viewer')&&
   startup.insertions.some(item=>item.hero)&&startup.insertions.some(item=>!item.hero)&&
   startup.insertions.every(item=>item.viewer==='first-viewer'&&item.id.startsWith('first-viewer-movie')),
   'VF-0375 Delayed startup reads an unavailable account, then requests and inserts only the signed-in viewer’s media');
  const firstRoot=document.querySelector('.mqh-root');
  currentViewer='second-viewer';
  await until(()=>!firstRoot.isConnected,accountTick);
  check(!firstRoot.isConnected,'Changing accounts removes the previous home');
  await until(()=>ready('second-viewer'),preferenceDelay+2300);verifyHome('second-viewer');
  await signOutDuringPreferenceRead();
  currentViewer='first-viewer';await until(()=>ready('first-viewer'),accountTick+preferenceDelay+2300);verifyHome('first-viewer');
  report();
 }catch(error){document.getElementById('testResult').textContent='FAIL: '+error.message;parent.postMessage({type:'velvetfin-season-test',ok:false,message:error.message,report:{results}},location.origin);}
 finally{
  if(storedActor){
   if(previousCache===null)localStorage.removeItem(cacheKey);
   else localStorage.setItem(cacheKey,previousCache);
  }
 }
})();

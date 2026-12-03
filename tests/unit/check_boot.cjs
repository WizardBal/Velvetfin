const {test}=require('node:test');const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {Element}=require('../../tools/test_support.cjs');
const sourcePath=require('../../tools/test_assets.cjs').assetPath('boot.js',__filename);
const defaultLook={accent:'#e50914',background:'graphite',play:'white',radius:14,blur:24};
function scopedStore(user='user',{server='server',config={},values={},appearance={}}={}){
 const stamp=JSON.stringify([config.theme!==false,config.userThemeOptOut!==false,config.userLook!==false,{...defaultLook,...config.look},config.ranges||null]);
 return {['velvetfin:prefs:server:'+encodeURIComponent(server)+':'+encodeURIComponent(user)]:JSON.stringify({version:1,serverId:server,userId:user,values:{theme:'on',libsHidden:null,look:null,...values},appearance:{version:1,config:stamp,...appearance}})};
}
function boot({config={},creds=null,store={},theme=true,loading=false,nativeHref='themes/dark/theme.css',href='https://jellyfin.test/web/#/home'}={}){
 const head=new Element('HEAD'),html=new Element('HTML');html.append(head);const link=new Element('LINK');link.setAttribute('id','velvetfin-theme');
 const native=new Element('LINK');if(nativeHref)native.setAttribute('href',nativeHref);head.append(link,native);
 const storage={jellyfin_credentials:JSON.stringify(creds),...store},observers=[],listeners=new Map();let queryCount=0,insertCount=0;
 const insert=head.insertBefore.bind(head);head.insertBefore=(...args)=>{insertCount++;return insert(...args);};
 const document={head,documentElement:html,readyState:loading?'loading':'complete',
 getElementById:id=>id==='velvetfin-theme'?(theme?link:null):id==='velvetfin-config'?(config===null?null:{textContent:JSON.stringify(config)}):null,
 querySelectorAll:selector=>{if(!selector.startsWith('link['))return [];queryCount++;return head.children.filter(n=>n.tagName==='LINK');},addEventListener:(event,fn)=>{const prior=listeners.get(event);listeners.set(event,prior?()=>{prior();fn();}:fn);}};
 const context=vm.createContext({document,URL,location:new URL(href),window:{addEventListener(){},removeEventListener(){},localStorage:{getItem:key=>{if(store.throw)throw Error('blocked');return storage[key]||null;},setItem:(key,value)=>storage[key]=value}},
 MutationObserver:class{constructor(fn){this.fn=fn;this.active=false;observers.push(this);}observe(target,options){this.target=target;this.options=options;this.active=true;}disconnect(){this.active=false;}}});
 vm.runInContext(require('../../tools/instrument.cjs').instrument(fs.readFileSync(sourcePath,'utf8'),sourcePath),context,{filename:sourcePath});require('../../tools/instrument.cjs').collect(context);return {head,html,link,native,observers,listeners,storage,gate:context.window.__velvetfinThemeGate,get queryCount(){return queryCount;},get insertCount(){return insertCount;}};
}
test('theme placement observes head rather than every native card subtree',()=>{
 const f=boot();assert.equal(f.native.nextSibling,f.link);assert.equal(f.observers[0].target,f.head);
 f.head.children=[];f.link.isConnected=false;f.head.appendChild=node=>{f.head.append(node);node.isConnected=true;};
 f.observers[0].fn([]);assert.equal(f.head.children[0],f.link);
});
test('boot handles missing themes and DOMContentLoaded without repeated setup',()=>{
 const absent=boot({theme:false});assert.equal(absent.observers.length,1);assert.equal(absent.observers[0].target,absent.head);assert.equal(absent.gate,undefined);
 const f=boot({loading:true});assert.equal(f.observers.length,0);assert.equal(f.gate.place,undefined);
 f.listeners.get('DOMContentLoaded')();assert.equal(f.observers.length,1);assert.equal(typeof f.gate.place,'function');
 const later=new Element('LINK');later.setAttribute('href','themes/light/theme.css');f.head.append(later);
 f.gate.place();assert.equal(later.nextSibling,f.link,'runtime can place the theme through the same boot gate');
});
test('unknown signed-in routes stay unauthorized; signed-out auth routes use dashboard defaults despite unavailable storage',()=>{
 for(const options of [{},{store:{throw:true}},{store:{jellyfin_credentials:'{bad'}}])assert.equal(boot(options).link.disabled,true);
 for(const route of ['login','selectserver','addserver','forgotpassword'])for(const store of [{},{throw:true},{jellyfin_credentials:'{bad'}]){
  const href='https://jellyfin.test/web/#/'+route;
  assert.notEqual(boot({href,store}).link.disabled,true);
  assert.equal(boot({href,store,config:{theme:false}}).link.disabled,true,'administrator disable still wins');
 }
});
test('boot uses the authenticated origin owner and honors only their scoped opt-out when permitted',()=>{
 const creds={Servers:[{Id:'server',UserId:'old',AccessToken:'x',ManualAddress:'https://remote.test',DateLastAccessed:1},{Id:'server',UserId:'AA-BB',AccessToken:'x',ManualAddress:'https://jellyfin.test',DateLastAccessed:10},{Id:'server',UserId:'ignored',DateLastAccessed:20}]};
 for(const allowed of [true,false]){
  const config={userThemeOptOut:allowed},legacy='off',store={...scopedStore('AA-BB',{config,values:{theme:'off'}}),'velvetfin:theme:aabb':legacy};
  const f=boot({creds,config,store});assert.equal(f.link.disabled,allowed);assert.equal(f.storage['velvetfin:theme:aabb'],legacy);
 }
});
test('scoped cached Look derives known CSS variables and ignores injected cached token maps',()=>{
 const config={userLook:true},creds={Servers:[{Id:'server',UserId:'user',AccessToken:'x',ManualAddress:'https://jellyfin.test'}]};
 const store=scopedStore('user',{config,values:{look:{accent:'#010203',radius:14}},appearance:{tokens:{'--mq-radius':'999px','--bad':'1','--mq-bg-rgb':'url(evil)','--mq-accent-rgb':'255 0 0'}}});
 const f=boot({creds,config,store});assert.equal(f.link.disabled,false);assert.equal(f.html.style['--mq-radius'],'14px');assert.equal(f.html.style['--mq-accent-rgb'],'1 2 3');assert.equal(f.html.style['--bad'],undefined);assert.equal(f.html.style['--mq-bg-rgb'],'11 12 15');
 assert.equal(f.storage[Object.keys(store)[0]],Object.values(store)[0],'boot must not rewrite the scoped record');
});

test('C-02 scoped Look derives its own contrast-safe focus and raised surface at boot',()=>{
 const {Look}=require('../../tools/test_support.cjs').setup(),{contrast,surfaces}=require('../../tools/focus_contrast_cases.cjs');
 const config={userLook:true},creds={Servers:[{Id:'server',UserId:'user',AccessToken:'x',ManualAddress:'https://jellyfin.test'}]};
 for(const background of ['graphite','oled','midnight']){
  const look={...defaultLook,accent:'#010203',background},tokens=Look.tokens(look),store=scopedStore('user',{config,values:{look}}),f=boot({creds,config,store});
  assert.equal(f.link.disabled,false);assert.equal(f.html.style['--mq-focus-rgb'],tokens['--mq-focus-rgb']);assert.equal(f.html.style['--mq-accent-text-rgb'],tokens['--mq-accent-text-rgb']);assert.equal(f.html.style['--mq-raised-rgb'],tokens['--mq-raised-rgb']);
  for(const surface of surfaces(background))assert(contrast(tokens['--mq-focus-rgb'].split(' ').map(Number),surface)>=3);
  assert.equal(f.storage[Object.keys(store)[0]],Object.values(store)[0]);
 }
});

test('head stylesheet additions re-place the theme without moving it after Branding',()=>{
 const f=boot(),newTheme=new Element('LINK'),branding=new Element('STYLE');newTheme.setAttribute('href','themes/new/theme.css');
 f.head.append(newTheme,branding);f.observers[0].fn([{addedNodes:[newTheme]}]);assert.equal(newTheme.nextSibling,f.link);assert.equal(f.link.nextSibling,branding);
 f.observers[0].fn([{addedNodes:[{nodeType:1,tagName:'DIV',querySelector:()=>null}]}]);assert.equal(f.link.nextSibling,branding);
});
test('empty credentials, missing configuration and incomplete owners cannot authorize personal defaults',()=>{
 for(const options of [{config:null,nativeHref:null,store:{jellyfin_credentials:''}},{config:{userLook:true},creds:{Servers:[null,{}, {Id:'server',UserId:'a',AccessToken:'x'},{Id:'server',UserId:'b',AccessToken:'x',DateLastAccessed:1},{Id:'server',UserId:'c',AccessToken:'x'}]}},{config:{userLook:true},creds:{Servers:[{Id:'server',UserId:'a',AccessToken:'x'}]}}])assert.equal(boot(options).link.disabled,true);
});

test('boot ignores all unscoped historical caches and accepts a current scoped record without importing them',()=>{
 const creds={Servers:[{Id:'server',UserId:'user',AccessToken:'token',ManualAddress:'https://jellyfin.test'}]},config={userThemeOptOut:true,userLook:true};
 const legacy={'marquee:theme:user':'off','velvetfin:theme:user':'off','velvetfin:look:user':JSON.stringify({'--mq-radius':'18px'}),'marquee:look:user':'{}'};
 const unknown=boot({creds,config,store:legacy});assert.equal(unknown.link.disabled,true);assert.equal(unknown.html.style['--mq-radius'],undefined);
 const known=boot({creds,config,store:{...legacy,...scopedStore('user',{config,values:{look:{radius:12}}})}});assert.equal(known.link.disabled,false);assert.equal(known.html.style['--mq-radius'],'12px');
 for(const [key,value]of Object.entries(legacy)){assert.equal(unknown.storage[key],value);assert.equal(known.storage[key],value);}
});

test('boot selects an authenticated scoped owner on this origin before a more recent different server',()=>{
 for(const address of ['ManualAddress','LocalAddress','RemoteAddress']){
  const creds={Servers:[{Id:'server',UserId:'local',AccessToken:'token',DateLastAccessed:1,[address]:'https://jellyfin.test'},{Id:'server',UserId:'remote',AccessToken:'token',DateLastAccessed:100,ManualAddress:'https://different.test'},{Id:'server',UserId:'broken',AccessToken:'token',DateLastAccessed:0,ManualAddress:'http://['}]};
  const config={userThemeOptOut:true},f=boot({creds,config,store:{...scopedStore('local',{config,values:{look:{radius:12}}}),...scopedStore('remote',{config,values:{theme:'off'}}),'velvetfin:theme:local':'off'}});assert.equal(f.link.disabled,false);assert.equal(f.html.style['--mq-radius'],'12px');
 }
});

test('several matching authenticated entries remain ambiguous even with readable scoped caches',()=>{
 const config={userThemeOptOut:true},creds={Servers:[{Id:'server',UserId:'first',AccessToken:'x',ManualAddress:'https://jellyfin.test',DateLastAccessed:1},{Id:'server',UserId:'second',AccessToken:'x',LocalAddress:'https://jellyfin.test',DateLastAccessed:2}]};
 assert.equal(boot({creds,config,store:{...scopedStore('first',{config}),...scopedStore('second',{config})}}).link.disabled,true);
});

// Native selector and node-movement semantics supplement the lightweight fixture.
function bootDOM(t,{head='',config={},creds=null,store={},linkHref='velvetfin/theme.css',href='https://jellyfin.test/web/',realObservers=false,themeLink=true}={}){
 const {JSDOM}=require('../../tools/test-deps/node_modules/jsdom');
 const dom=new JSDOM('<!doctype html><html><head>'+(themeLink?'<link id="velvetfin-theme" rel="stylesheet" href="'+linkHref+'">':'')+head+'</head><body></body></html>',{url:href,runScripts:'outside-only'});
 const w=dom.window,observers=[];w.localStorage.setItem('jellyfin_credentials',JSON.stringify(creds));for(const [key,value]of Object.entries(store))w.localStorage.setItem(key,value);
 const cfg=w.document.createElement('script');cfg.id='velvetfin-config';cfg.textContent=JSON.stringify(config);w.document.head.append(cfg);
 const NativeObserver=w.MutationObserver;
 w.MutationObserver=class{constructor(fn){this.fn=fn;this.active=false;this.native=realObservers?new NativeObserver(fn):null;observers.push(this);}observe(target,options){this.target=target;this.options=options;this.active=true;this.native?.observe(target,options);}disconnect(){this.active=false;this.native?.disconnect();}};
 Object.defineProperty(w.document,'readyState',{value:'complete'});
 vm.runInContext(require('../../tools/instrument.cjs').instrument(fs.readFileSync(sourcePath,'utf8'),sourcePath),dom.getInternalVMContext(),{filename:sourcePath});require('../../tools/instrument.cjs').collect(w);t.after(()=>w.close());
 const headObservers=observers.filter(observer=>observer.active&&observer.target===w.document.head);assert.equal(headObservers.length,1,'expected exactly one shared viewport/stylesheet head observer');
 return {w,document:w.document,head:w.document.head,link:w.document.getElementById('velvetfin-theme'),observers,headObserver:headObservers[0]};
}

test('boot retires signed-out theme defaults when Jellyfin authenticates on the same page',t=>{
 const f=bootDOM(t,{href:'https://jellyfin.test/web/#/login'});
 let userId=null;
 f.w.ApiClient={getCurrentUserId:()=>userId};
 f.w.dispatchEvent(new f.w.Event('popstate'));
 assert.equal(f.link.disabled,false,'the signed-out native client retains the dashboard theme');

 userId='user';
 f.w.dispatchEvent(new f.w.Event('popstate'));
 assert.equal(f.link.disabled,true,'a signed-in client cannot keep using the signed-out dashboard theme');
});

test('T-PERF-1 Details loads only on its first authorized view and follows the look cascade',t=>{
 const creds={Servers:[{Id:'server',UserId:'user',AccessToken:'token',ManualAddress:'https://jellyfin.test'}]};
 const head='<link id="velvetfin-details" rel="stylesheet" data-href="velvetfin/details.css?v=test" disabled>';
 const direct=bootDOM(t,{head,creds,store:scopedStore(),href:'https://jellyfin.test/web/#/details?id=first'});
 const stylesheet=fixture=>fixture.document.getElementById('velvetfin-details');
 assert.equal(stylesheet(direct).getAttribute('href'),'velvetfin/details.css?v=test','direct Details loads at boot');
 assert.equal(stylesheet(direct).disabled,false);

 const f=bootDOM(t,{head,creds,store:scopedStore(),href:'https://jellyfin.test/web/#/home'});
 const details=stylesheet(f),gate=f.w.__velvetfinThemeGate;
 const navigate=hash=>{
  f.w.history.replaceState(null,'',hash);
  f.w.dispatchEvent(new f.w.Event('popstate'));
 };
 assert.equal(details.hasAttribute('href'),false,'cold Home does not fetch Details rules');
 navigate('#/details-redirect?id=first');
 assert.equal(details.hasAttribute('href'),false,'lookalike routes stay lazy');
 navigate('#/details?id=first');
 assert.equal(details.getAttribute('href'),'velvetfin/details.css?v=test');
 assert.equal(details.disabled,false);
 const native=f.document.createElement('link');
 native.rel='stylesheet';native.href='themes/light/theme.css';f.head.append(native);
 gate.place();
 assert.equal(native.nextElementSibling,f.link);
 assert.equal(f.link.nextElementSibling,details,'Details retains its place at the end of the look');
 navigate('#/home');
 assert.equal(details.disabled,false,'an already loaded sheet stays ready for the next open');
 gate.retire();
 assert.equal(details.disabled,true,'retiring the look also disables Details');

 const optedOut=bootDOM(t,{head,creds,store:scopedStore('user',{values:{theme:'off'}}),href:'https://jellyfin.test/web/#/details?id=first'});
 assert.equal(stylesheet(optedOut).hasAttribute('href'),false,'an opted-out owner never loads Details rules');
 assert.equal(stylesheet(optedOut).disabled,true);
});

test('F-14 photo-close viewport rewrites keep zoom available with either look through the existing head observer',async t=>{
 for(const theme of [true,false]){
  const f=bootDOM(t,{head:'<meta name="viewport" content="width=device-width,initial-scale=1">',config:{theme,home:false},realObservers:true}),meta=f.document.querySelector('meta[name="viewport"]'),count=f.observers.length;
  meta.content='width=device-width, initial-scale=1, minimum-scale=1, maximum-scale=1, user-scalable=no';await new Promise(resolve=>setImmediate(resolve));
  assert.equal(meta.content,'width=device-width, initial-scale=1, minimum-scale=1');assert.equal(f.observers.length,count);
  meta.content='width=device-width,maximum-scale=5,user-scalable=yes,viewport-fit=cover';await new Promise(resolve=>setImmediate(resolve));assert.equal(meta.content,'width=device-width,maximum-scale=5,user-scalable=yes,viewport-fit=cover');
  const unrelated=f.document.createElement('meta');unrelated.name='description';unrelated.content='maximum-scale=1,user-scalable=no';f.head.append(unrelated);await new Promise(resolve=>setImmediate(resolve));assert.equal(unrelated.content,'maximum-scale=1,user-scalable=no');
 }
});

test('F-14 inserted and replaced native viewports retain zoom when no look stylesheet exists',async t=>{
 const f=bootDOM(t,{config:{theme:false,home:false},themeLink:false,realObservers:true});assert.equal(f.document.querySelector('meta[name="viewport"]'),null);
 for(let replacement=0;replacement<2;replacement++){
  f.document.querySelector('meta[name="viewport"]')?.remove();const meta=f.document.createElement('meta');meta.name='viewport';meta.content='width=device-width;maximum-scale=1.5;user-scalable=0';f.head.append(meta);await new Promise(resolve=>setImmediate(resolve));assert.equal(meta.content,'width=device-width');
 }
 assert.equal(f.observers.length,1);assert.equal(f.headObserver.target,f.head);assert.equal(f.w.__velvetfinThemeGate,undefined);
});

test('boot allows only an unambiguous usable signed-in scoped owner alongside malformed credential entries',()=>{
 const config={userThemeOptOut:true};
 for(const bad of [null,{}, {AccessToken:'x'},{Id:'server',UserId:'missing-token'}]){
  const f=boot({creds:{Servers:[bad,{Id:'server',UserId:'usable',AccessToken:'x',ManualAddress:'https://jellyfin.test'}]},config,store:scopedStore('usable',{config})});
  assert.equal(f.link.disabled,bad===null,'null collection entries make owner selection invalid; unmatched object entries cannot select an owner');
 }
});

test('boot does not mistake empty, non-string or malformed server addresses for this origin',()=>{
 const config={userThemeOptOut:true};
 for(const address of ['',42,[],{},'http://[']){
  const creds={Servers:[{Id:'server',UserId:'correct',AccessToken:'x',ManualAddress:'https://jellyfin.test',DateLastAccessed:1},{Id:'server',UserId:'wrong',AccessToken:'x',ManualAddress:address,DateLastAccessed:100}]};
  assert.equal(boot({creds,config,store:{...scopedStore('correct',{config}),...scopedStore('wrong',{config,values:{theme:'off'}})}}).link.disabled,false,JSON.stringify(address));
 }
});

test('boot prefers a later same-origin scoped owner over an earlier more-recent remote server',()=>{
 const config={userThemeOptOut:true},creds={Servers:[{Id:'server',UserId:'remote',AccessToken:'x',ManualAddress:'https://remote.test',DateLastAccessed:100},{Id:'server',UserId:'local',AccessToken:'x',ManualAddress:'https://jellyfin.test',DateLastAccessed:1}]};
 assert.equal(boot({creds,config,store:{...scopedStore('local',{config}),...scopedStore('remote',{config,values:{theme:'off'}})}}).link.disabled,false);
});

test('boot rejects ambiguous same-origin credentials regardless of access date',()=>{
 const creds={Servers:[{Id:'server',UserId:'newer',AccessToken:'x',ManualAddress:'https://jellyfin.test',DateLastAccessed:10},{Id:'server',UserId:'older',AccessToken:'x',ManualAddress:'https://jellyfin.test',DateLastAccessed:2}]};
 assert.equal(boot({creds,store:{...scopedStore('newer'),...scopedStore('older')}}).link.disabled,true);
});

test('boot respects the administrator disabling personal looks even when a valid scoped cache exists',()=>{
 const config={userLook:false},store=scopedStore('user',{config,values:{look:{radius:28}}}),f=boot({creds:{Servers:[{Id:'server',UserId:'user',AccessToken:'x',ManualAddress:'https://jellyfin.test'}]},config,store});
 assert.equal(f.link.disabled,false);assert.equal(f.html.style['--mq-radius'],undefined);assert.equal(f.storage[Object.keys(store)[0]],Object.values(store)[0]);assert.equal(f.storage['velvetfin:migrated:velvetfin:look:user'],undefined);
});

test('boot rejects CSS-token objects masquerading as scoped Look preferences and never imports historical CSS slots',()=>{
 const look={'--unrelated--mq-radius':'18px','--mq-radius1':'18px','--mq-radius':'url(evil) red','--mq-blur':'24px'},config={userLook:true},creds={Servers:[{Id:'server',UserId:'user',AccessToken:'x',ManualAddress:'https://jellyfin.test'}]};
 const f=boot({creds,config,store:{...scopedStore('user',{config,values:{look}}),'velvetfin:look:user':JSON.stringify(look)}});
 assert.equal(f.link.disabled,true);for(const key of Object.keys(look))assert.equal(f.html.style[key],undefined,key);assert.equal(f.storage['velvetfin:look:user'],JSON.stringify(look));
 const valid=boot({creds,config,store:scopedStore('user',{config,values:{look:{blur:24}}})});assert.equal(valid.link.disabled,false);assert.equal(valid.html.style['--mq-blur'],'24px');
});

test('boot watches child and descendant stylesheet changes while ignoring unrelated head mutations',()=>{
 const f=boot(),before=f.queryCount;
 assert.deepEqual(JSON.parse(JSON.stringify(f.observers[0].options)),{childList:true,subtree:true,attributes:true,attributeFilter:['content']});
 f.observers[0].fn([{addedNodes:[{nodeType:3},new Element('DIV')]}]);assert.equal(f.queryCount,before);
});

test('boot does not rewrite an already correctly positioned stylesheet after another link arrives',()=>{
 const f=boot(),before=f.insertCount,other=new Element('LINK');f.head.append(other);f.observers[0].fn([{addedNodes:[other]}]);assert.equal(f.insertCount,before);assert.equal(f.native.nextSibling,f.link);
});

test('boot native selector finds the last actual Jellyfin theme and keeps custom CSS afterwards',t=>{
 const f=bootDOM(t,{head:'<link id="native" rel="stylesheet" href="themes/dark/theme.css"><link id="custom" rel="stylesheet" href="themes/branding.css">'});
 assert.equal(f.document.getElementById('native').nextElementSibling,f.link);assert.equal(f.link.nextElementSibling,f.document.getElementById('custom'));
});

test('boot recognizes a stylesheet inserted inside a wrapper using native descendant queries',t=>{
 const f=bootDOM(t,{head:'<link rel="stylesheet" href="themes/dark/theme.css">'}),wrapper=f.document.createElement('div'),theme=f.document.createElement('link'),branding=f.document.createElement('style');theme.rel='stylesheet';theme.href='themes/other/theme.css';wrapper.append(theme,branding);f.head.append(wrapper);
 assert.doesNotThrow(()=>f.headObserver.fn([{addedNodes:[wrapper]}]));assert.equal(theme.nextElementSibling,f.link);assert.equal(f.link.nextElementSibling,branding);
});

test('boot never treats its own stylesheet as a native theme or moves it relative to itself',t=>{
 const f=bootDOM(t,{head:'<link id="native" rel="stylesheet" href="themes/dark/theme.css">',linkHref:'themes/velvetfin/theme.css'});let moves=0;const insert=f.head.insertBefore.bind(f.head);f.head.insertBefore=(...args)=>{moves++;return insert(...args)};
 f.headObserver.fn([{addedNodes:[f.link]}]);assert.equal(moves,0);assert.equal(f.document.getElementById('native').nextElementSibling,f.link);
});
test('boot does not authenticate a numeric entry outside a malformed server collection length',()=>{const creds={Servers:{length:0,0:{Id:'server',UserId:'outside',AccessToken:'x',ManualAddress:'https://jellyfin.test'}}};assert.equal(boot({creds,store:scopedStore('outside')}).link.disabled,true)});

test('unmatched origins and same-origin base paths do not apply another server’s preferences',()=>{
 const config={userThemeOptOut:true,userLook:true},store={...scopedStore('recent',{server:'two',config,values:{look:{radius:20}}}),'velvetfin:theme:recent':'off','velvetfin:look:recent':JSON.stringify({'--mq-radius':'20px'})};
 for(const address of ['https://other.test','http://jellyfin.test','https://jellyfin.test:8443','https://jellyfin.test/other','https://jellyfin.test?x=1']){
  const creds={Servers:[{Id:'one',UserId:'first',AccessToken:'x',ManualAddress:'https://elsewhere.test',DateLastAccessed:1},{Id:'two',UserId:'recent',AccessToken:'x',RemoteAddress:address,DateLastAccessed:10}]};
  const f=boot({creds,config:{userThemeOptOut:true,userLook:true},store});
  assert.equal(f.link.disabled,true,address);assert.equal(f.html.style['--mq-radius'],undefined,address);
 }
});

test('a matching server without a complete identity cannot apply cached preferences',()=>{
 for(const missing of ['Id','UserId','AccessToken']){
  const server={Id:'server',UserId:'user',AccessToken:'token',ManualAddress:'https://jellyfin.test'};delete server[missing];
  const f=boot({creds:{Servers:[server]},config:{userThemeOptOut:true,userLook:true},store:scopedStore('user',{config:{userThemeOptOut:true,userLook:true},values:{look:{radius:20}}})});
  assert.equal(f.link.disabled,true,missing);assert.equal(f.html.style['--mq-radius'],undefined,missing);
 }
});

test('mixed-case web entry points preserve an exact server base path',()=>{
 const server={Id:'server',UserId:'user',AccessToken:'token',ManualAddress:'https://jellyfin.test/Base'};
 const options={creds:{Servers:[server]},config:{userLook:true},store:scopedStore('user',{config:{userLook:true},values:{look:{radius:12}}})};
 for(const href of ['https://jellyfin.test/Base/WEB/#/home','https://jellyfin.test/Base/WeB/InDeX.HtMl#/home']){
  assert.equal(boot({...options,href}).html.style['--mq-radius'],'12px',href);
 }
 assert.equal(boot({...options,href:'https://jellyfin.test/base/WEB/#/home'}).html.style['--mq-radius'],undefined);
});

test('scoped boot authorization accepts string library IDs and rejects numeric IDs',t=>{
 const config={userLook:true},creds={Servers:[{Id:'server',UserId:'user',AccessToken:'token',ManualAddress:'https://jellyfin.test'}]};
 for(const [libsHidden,authorized] of [[['movies','shows'],true],[['movies',42],false]]){
  const f=bootDOM(t,{config,creds,href:'https://jellyfin.test/web/#/home',store:scopedStore('user',{config,values:{libsHidden,look:{radius:12}}})});
  assert.equal(f.link.disabled,!authorized);assert.equal(f.document.documentElement.style.getPropertyValue('--mq-radius'),authorized?'12px':'');
 }
});

test('credential and client identity changes retire scoped boot authorization until a new load',t=>{
 const config={userLook:true},owner={Id:'server',UserId:'user',AccessToken:'token',ManualAddress:'https://jellyfin.test'},creds={Servers:[owner]};
 const store=scopedStore('user',{config,values:{libsHidden:['movies'],look:{radius:12}}}),options={config,creds,store,href:'https://jellyfin.test/web/#/home'};
 const names=['--mq-accent-rgb','--mq-accent-hover-rgb','--mq-on-accent-rgb','--mq-focus-rgb','--mq-accent-text-rgb','--mq-bg-rgb','--mq-raised-rgb','--mq-play-bg-rgb','--mq-play-fg-rgb','--mq-radius','--mq-blur'];
 const checkApplied=f=>{assert.equal(f.link.disabled,false);for(const name of names)assert.notEqual(f.document.documentElement.style.getPropertyValue(name),'',name);};
 const checkRetired=f=>{assert.equal(f.link.disabled,true);for(const name of names)assert.equal(f.document.documentElement.style.getPropertyValue(name),'',name);};
 for(const change of [{AccessToken:'changed'},{ManualAddress:'https://other.test'},{UserId:'other'}]){
  const f=bootDOM(t,options);checkApplied(f);
  f.w.localStorage.setItem('jellyfin_credentials',JSON.stringify({Servers:[{...owner,...change}]}));f.w.dispatchEvent(new f.w.StorageEvent('storage',{key:'jellyfin_credentials'}));checkRetired(f);
  f.w.localStorage.setItem('jellyfin_credentials',JSON.stringify(creds));f.w.dispatchEvent(new f.w.StorageEvent('storage',{key:'jellyfin_credentials'}));checkRetired(f);
  checkApplied(bootDOM(t,options));
 }
 for(const mismatch of ['user','server']){
  const f=bootDOM(t,options);checkApplied(f);let user='user',server='server';
  f.w.ApiClient={getCurrentUserId:()=>user,serverId:()=>server};f.w.dispatchEvent(new f.w.Event('popstate'));checkApplied(f);
  if(mismatch==='user')user='other';else server='other';
  f.w.dispatchEvent(new f.w.Event('popstate'));checkRetired(f);
  user='user';server='server';f.w.dispatchEvent(new f.w.Event('popstate'));checkRetired(f);
  checkApplied(bootDOM(t,options));
 }
});

test('first-paint Look tokens honor chosen colors, readable foregrounds and configured ranges',t=>{
 const {contrast,surfaces}=require('../../tools/focus_contrast_cases.cjs');
 const config={userLook:true,ranges:{cornerRadius:{min:8,max:20},glassBlur:{min:10,max:30}}};
 const creds={Servers:[{Id:'server',UserId:'user',AccessToken:'token',ManualAddress:'https://jellyfin.test'}]};
 // HSL lightness increases by 0.1: neutral 128 becomes 154, and each
 // saturated primary gains 51 in its other channels. Range limits clamp
 // otherwise valid personal choices, not the cached record itself.
 const cases=[
  {look:{accent:'#808080',background:'oled',play:'accent',radius:2,blur:40},accent:'128 128 128',hover:'154 154 154',bg:'0 0 0',raised:'20 20 23',foreground:'0 0 0',playBg:'128 128 128',playFg:'0 0 0',radius:'8px',blur:'30px'},
  {look:{accent:'#ff0000',background:'graphite',play:'white',radius:25,blur:3},accent:'255 0 0',hover:'255 51 51',bg:'11 12 15',raised:'27 28 34',foreground:'11 12 15',playBg:'245 245 247',playFg:'11 12 15',radius:'20px',blur:'10px'},
  {look:{accent:'#00ff00',background:'graphite',play:'accent',radius:14,blur:24},accent:'0 255 0',hover:'51 255 51',bg:'11 12 15',raised:'27 28 34',foreground:'11 12 15',playBg:'0 255 0',playFg:'11 12 15',radius:'14px',blur:'24px'},
  {look:{accent:'#0000ff',background:'midnight',play:'accent',radius:14,blur:24},accent:'0 0 255',hover:'51 51 255',bg:'8 12 24',raised:'22 29 48',foreground:'255 255 255',playBg:'0 0 255',playFg:'255 255 255',radius:'14px',blur:'24px'}
 ];
 const rgb=value=>value.split(' ').map(Number);
 for(const c of cases){
  const store=scopedStore('user',{config,values:{libsHidden:[],look:c.look}}),f=bootDOM(t,{config,creds,store,href:'https://jellyfin.test/web/#/home'}),style=f.document.documentElement.style;
  assert.equal(f.link.disabled,false);
  for(const [name,expected] of Object.entries({'--mq-accent-rgb':c.accent,'--mq-accent-hover-rgb':c.hover,'--mq-bg-rgb':c.bg,'--mq-raised-rgb':c.raised,'--mq-on-accent-rgb':c.foreground,'--mq-play-bg-rgb':c.playBg,'--mq-play-fg-rgb':c.playFg,'--mq-radius':c.radius,'--mq-blur':c.blur}))assert.equal(style.getPropertyValue(name),expected,name);
  // WCAG contrast is calculated independently from the rendered RGB tokens.
  assert(contrast(rgb(c.foreground),rgb(c.accent))>=4.5);assert(contrast(rgb(c.playFg),rgb(c.playBg))>=4.5);
  const focus=rgb(style.getPropertyValue('--mq-focus-rgb'));for(const surface of surfaces(c.look.background))assert(contrast(focus,surface)>=3);
  assert.equal(f.w.localStorage.getItem(Object.keys(store)[0]),Object.values(store)[0]);
 }
});

for(const route of ['menu']) test('F-14 boot Settings '+route+' requires current owner and honors opt-out',()=>{
 const href='https://jellyfin.test/web/#/mypreferences'+route+'?userId=user',creds={Servers:[{Id:'server',UserId:'user',AccessToken:'x',ManualAddress:'https://jellyfin.test'}]};
 assert.equal(boot({href,creds,store:scopedStore()}).link.disabled,false);
 assert.equal(boot({href,creds,store:scopedStore('user',{values:{theme:'off'}})}).link.disabled,true);
 assert.equal(boot({href,creds,store:scopedStore('other')}).link.disabled,true,'another actor cache cannot authorize settings');
 assert.equal(boot({href,store:scopedStore()}).link.disabled,true,'signed-out settings cannot use dashboard defaults');
 const config={theme:false};assert.equal(boot({href,creds,config,store:scopedStore('user',{config})}).link.disabled,true);
});

test('boot cached appearance falls back from invalid administrator defaults and preserves zero sizes',t=>{
 const config={look:{accent:'invalid',background:'invalid',radius:0,blur:0}},creds={Servers:[{Id:'server',UserId:'user',AccessToken:'x',ManualAddress:'https://jellyfin.test'}]};
 const f=bootDOM(t,{config,creds,store:scopedStore('user',{config,values:{look:{}}}),href:'https://jellyfin.test/web/#/home'}),style=f.document.documentElement.style;
 assert.equal(f.link.disabled,false);assert.equal(style.getPropertyValue('--mq-accent-rgb'),'229 9 20');assert.equal(style.getPropertyValue('--mq-bg-rgb'),'11 12 15');assert.equal(style.getPropertyValue('--mq-radius'),'0px');assert.equal(style.getPropertyValue('--mq-blur'),'0px');
});

test('boot applies independent early Home and theme choices only from a complete scoped record',t=>{
 const config={home:true,userLook:true};
 const creds={Servers:[{Id:'server',UserId:'user',AccessToken:'fixture',ManualAddress:'https://jellyfin.test'}]};
 const key=Object.keys(scopedStore())[0];
 function observed(values,scope={}){
  const saved=JSON.parse(scopedStore('user',{config,values})[key]);
  const f=bootDOM(t,{config,creds,store:{[key]:JSON.stringify({...saved,...scope})},href:'https://jellyfin.test/web/#/home'});
  return {theme:!f.link.disabled,home:f.document.documentElement.classList.contains('mqh-early-home')};
 }
 assert.deepEqual(observed({theme:'off',home:'on',libsHidden:[]}),{theme:false,home:true});
 assert.deepEqual(observed({theme:'on',home:'off',libsHidden:null}),{theme:true,home:false});
 assert.deepEqual(observed({theme:'unknown',home:'on',libsHidden:['movies']}),{theme:false,home:true});
 for(const scope of [{serverId:'elsewhere'},{userId:'other'},{version:2},{values:[]},{values:{theme:'on',home:'on'}}]){
  assert.deepEqual(observed({theme:'on',home:'on',libsHidden:null},scope),{theme:false,home:false},JSON.stringify(scope));
 }
 assert.deepEqual(observed({theme:'on',home:'on',libsHidden:[42]}),{theme:false,home:false});
});

test('malformed scoped appearance cannot authorize first-paint theme or tokens',t=>{
 const config={userLook:true};
 const creds={Servers:[{Id:'server',UserId:'user',AccessToken:'fixture',ManualAddress:'https://jellyfin.test'}]};
 const key=Object.keys(scopedStore())[0];
 for(const store of [
  {[key]:'{'},
  ...[[],{radius:33},{blur:49},{accent:'#fff'},{background:'unknown'},{play:'custom'},{extra:true}].map(look=>scopedStore('user',{config,values:{look}}))
 ]){
  const f=bootDOM(t,{config,creds,store,href:'https://jellyfin.test/web/#/home'});
  assert.equal(f.link.disabled,true);
  assert.equal(f.document.documentElement.style.getPropertyValue('--mq-accent-rgb'),'');
  assert.equal(f.document.documentElement.style.getPropertyValue('--mq-radius'),'');
 }
});

test('boot preserves cached accent coercion and numeric limits without accepting array look fields',t=>{
 const config={userLook:true},creds={Servers:[{Id:'server',UserId:'user',AccessToken:'fixture',ManualAddress:'https://jellyfin.test'}]};
 const open=look=>bootDOM(t,{config,creds,store:scopedStore('user',{config,values:{look}}),href:'https://jellyfin.test/web/#/home'});
 const valid=open({accent:['#010203'],background:'oled',play:'accent',radius:32,blur:48});
 const style=valid.document.documentElement.style;
 assert.equal(valid.link.disabled,false);
 assert.equal(style.getPropertyValue('--mq-accent-rgb'),'1 2 3');
 assert.equal(style.getPropertyValue('--mq-bg-rgb'),'0 0 0');
 assert.equal(style.getPropertyValue('--mq-play-bg-rgb'),'1 2 3');
 assert.equal(style.getPropertyValue('--mq-radius'),'32px');
 assert.equal(style.getPropertyValue('--mq-blur'),'48px');
 for(const look of [[],[{accent:'#010203'}],{accent:['#010203','#040506']},{background:['oled']},{play:['accent']},{radius:'32'},{blur:-1}]){
  const invalid=open(look);
  assert.equal(invalid.link.disabled,true,JSON.stringify(look));
  assert.equal(invalid.document.documentElement.style.getPropertyValue('--mq-accent-rgb'),'',JSON.stringify(look));
 }
});

test('boot saved theme and tokens require the current dashboard stamp',t=>{
 const config={userLook:true};
 const creds={Servers:[{Id:'server',UserId:'user',AccessToken:'fixture',ManualAddress:'https://jellyfin.test'}]};
 const values={look:{accent:'#010203'}};
 for(const [stampConfig,authorized] of [[config,true],[{...config,look:{radius:22}},false]]){
  const f=bootDOM(t,{config,creds,store:scopedStore('user',{config:stampConfig,values}),href:'https://jellyfin.test/web/#/home'});
  assert.equal(f.link.disabled,!authorized);
  assert.equal(f.document.documentElement.style.getPropertyValue('--mq-accent-rgb'),authorized?'1 2 3':'');
 }
});

test('boot red-magenta personal accent derives the correct hue across its wrap boundary',t=>{
 const config={},creds={Servers:[{Id:'server',UserId:'user',AccessToken:'x',ManualAddress:'https://jellyfin.test'}]};
 const f=bootDOM(t,{config,creds,store:scopedStore('user',{config,values:{look:{accent:'#ff0080'}}}),href:'https://jellyfin.test/web/#/home'});
 assert.equal(f.link.disabled,false);assert.equal(f.document.documentElement.style.getPropertyValue('--mq-accent-rgb'),'255 0 128');assert.equal(f.document.documentElement.style.getPropertyValue('--mq-accent-hover-rgb'),'255 51 153');
});

test('boot retires cached appearance when owner storage becomes unavailable during navigation',t=>{
 const creds={Servers:[{Id:'server',UserId:'user',AccessToken:'x',ManualAddress:'https://jellyfin.test'}]},f=bootDOM(t,{creds,store:scopedStore('user',{values:{look:{radius:12}}}),href:'https://jellyfin.test/web/#/home'});
 assert.equal(f.link.disabled,false);assert.equal(f.document.documentElement.style.getPropertyValue('--mq-radius'),'12px');
 f.w.Storage.prototype.getItem=function(){throw new Error('storage unavailable');};
 f.w.dispatchEvent(new f.w.Event('hashchange'));
 assert.equal(f.link.disabled,true);assert.equal(f.document.documentElement.style.getPropertyValue('--mq-radius'),'');
 f.w.dispatchEvent(new f.w.Event('popstate'));assert.equal(f.link.disabled,true,'subsequent route events cannot restore a retired owner');
});

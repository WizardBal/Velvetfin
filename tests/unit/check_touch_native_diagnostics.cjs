'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),{JSDOM}=require('../../tools/test-deps/node_modules/jsdom');
const d=require('../../plugin/tools/rig/e2e/touch-native-diagnostics');
const {describeElement,captureNativeTap,installNativeClickCapture}=d;
test('native tap snapshot distinguishes intended artwork from an overlapping control',()=>{
 const dom=new JSDOM('<html class="layout-mobile"><body><div id="moviesPage" class="libraryPage mqh-library-page"><div class="card" data-id="m1" data-type="Movie"><div class="cardImageContainer"></div><button data-action="menu"></button></div></div></body></html>',{url:'http://localhost/web/#/movies?topParentId=secret',runScripts:'outside-only'}),w=dom.window;
 const target=w.document.querySelector('.cardImageContainer'),button=w.document.querySelector('button');w.document.elementFromPoint=()=>button;
 const snapshot=w.eval('('+captureNativeTap+')')({point:{x:10,y:20},describeSource:String(describeElement)});
 assert.equal(snapshot.hashPath,'#/movies');assert.equal(snapshot.target.card.id,'m1');assert.equal(snapshot.hit.action,'menu');assert.equal(snapshot.hitWithinTarget,false);assert.equal(snapshot.libraryPageMarked,true);assert.equal(snapshot.pageConnected,true);dom.window.close();
});
test('native tap snapshot tolerates a removed target',()=>{
 const dom=new JSDOM('<html><body></body></html>',{url:'http://localhost/#/details',runScripts:'outside-only'}),w=dom.window;w.document.elementFromPoint=()=>null;
 const snapshot=w.eval('('+captureNativeTap+')')({point:{x:1,y:2},describeSource:String(describeElement)});
 assert.equal(snapshot.target,null);assert.equal(snapshot.hit,null);assert.equal(snapshot.hitWithinTarget,false);assert.equal(snapshot.pageConnected,false);dom.window.close();
});

test('click capture records only the native phase, including target and observed prevention',async()=>{
 const dom=new JSDOM('<div class="card" data-id="m1"><button data-action="menu">Menu</button></div>',{url:'http://localhost/#/movies?secret=1',runScripts:'outside-only'}),w=dom.window,events=[];
 w.__vfRecordTouch=event=>{events.push(event);return Promise.resolve();};w.eval('('+installNativeClickCapture+')')();
 const button=w.document.querySelector('button');button.addEventListener('click',event=>event.preventDefault());
 w.__vfTouchPhase='other';button.dispatchEvent(new w.MouseEvent('click',{bubbles:true,cancelable:true,detail:1}));
 w.__vfTouchPhase='native-library';button.dispatchEvent(new w.MouseEvent('click',{bubbles:true,cancelable:true,detail:1}));await new Promise(resolve=>w.queueMicrotask(resolve));
 assert.equal(events.length,1);assert.equal(events[0].trusted,false);assert.equal(events[0].detail,1);assert.equal(events[0].defaultPrevented,true);assert.equal(events[0].target.action,'menu');assert.equal(events[0].target.cardId,'m1');assert.equal(events[0].hashPath,'#/movies');dom.window.close();
});

const exec=(w,f)=>w.eval('('+f+')');
const card=(id,html)=>'<div class="card" data-id="'+id+'" data-type="Movie"><div class="cardScalable">'+html+'</div></div>';
const original=card('m1','<div class="cardContent"><div class="cardImageContainer"></div></div><a href="/web/#/details?id=m1&amp;parentId=p"><span></span></a>');
test('stock sibling artwork anchor proves the exact original navigation and rejects other controls',()=>{
 const dom=new JSDOM('<div class="libraryPage mqh-library-page">'+original+card('other','<a href="#/details?id=other">Elsewhere</a>')+'</div>',
  {url:'http://127.0.0.1/web/#/movies?topParentId=p',runScripts:'outside-only'}),w=dom.window;
 const artwork=w.document.querySelector('.cardImageContainer'),anchor=w.document.querySelector('a'),child=anchor.firstElementChild;
 w.document.elementFromPoint=()=>child;w.ApiClient={getCurrentUserId:()=> 'actor',serverId:()=> 'server'};
 const snap=exec(w,d.captureNativeTap)({point:{x:1,y:1},describeSource:String(d.describeElement),linkSource:String(d.nativeArtworkLink)});
 assert.equal(snap.hitWithinTarget,false,'stock sibling overlays artwork');
 assert.equal(snap.link?.id,'m1');
 assert.equal(snap.link.linkHash,'#/details?id=m1&parentId=p');
 assert.equal(snap.link.sibling,true);
 assert.equal(snap.actor,'actor');assert.equal(snap.server,'server');
 for(const value of ['#/details?id=other','#/details?id=m1&id=m2','http://localhost/web/#/details?id=m1','#/movies?id=m1']){
  anchor.href=value;assert.equal(exec(w,d.nativeArtworkLink)(child,artwork),null);
 }
 anchor.href='#/details?id=m1';anchor.setAttribute('data-action','play');
 assert.equal(exec(w,d.nativeArtworkLink)(child,artwork),null);
 assert.equal(exec(w,d.nativeArtworkLink)(w.document.querySelectorAll('a')[1],artwork),null);
 assert.equal(d.sameDetailsLink('#/details?parentId=p&id=m1',snap.link.linkHash),true);
 assert.equal(d.sameDetailsLink('#/details?id=m1',snap.link.linkHash),false);
 dom.window.close();
});
test('gesture evidence cannot be borrowed and prevents a transient popup from counting as fallback',async()=>{
 const dom=new JSDOM('<main id="itemDetailPage"></main>',{url:'http://127.0.0.1/web/#/details?id=m1',runScripts:'outside-only'}),w=dom.window;
 const source={timeOrigin:w.performance.timeOrigin,hashPath:'#/movies',link:{id:'m1',linkHash:'#/details?id=m1'}};
 const events=[{type:'touchstart',cardId:'m1'},{type:'touchend',cardId:'m1'},{type:'click',detail:1,hashPath:'#/movies',target:{cardId:'m1',linkHash:source.link.linkHash}}]
  .map(e=>({...e,phase:'native-library',trusted:true,documentTimeOrigin:source.timeOrigin}));
 assert.equal(d.nativeGestureMatches(events,source),true);
 for(const change of [x=>x[1].trusted=false,x=>x[1].cardId='other',x=>x.push({...x[2]}),x=>x[2].target.linkHash='#/details?id=other',x=>x[0].documentTimeOrigin++]) {
  const copy=structuredClone(events);change(copy);assert.equal(d.nativeGestureMatches(copy,source),false);
 }
 const out=exec(w,d.nativeTapOutcome);
 exec(w,d.observeNativePreview)();
 assert.equal(out().previewInsertions,0);
 const popup=w.document.createElement('div');popup.className='mqh-pop--touch';w.document.body.append(popup);popup.remove();
 await Promise.resolve();
 assert.equal(out().previewInsertions,1);assert.equal(out().previews.length,0);
 dom.window.close();
});
test('Escape recorder requires the actual unblocked bubble phase',async()=>{
 const dom=new JSDOM('<main><button></button></main>',{url:'http://127.0.0.1/web/#/details?id=m1',runScripts:'outside-only'}),w=dom.window;
 const events=[];w.__vfRecordTouch=e=>{events.push(e);return Promise.resolve();};
 exec(w,d.installNativeClickCapture)();w.__vfTouchPhase='native-library-escape';
 const button=w.document.querySelector('button');
 button.addEventListener('keydown',e=>e.stopPropagation(),{once:true});
 button.dispatchEvent(new w.KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));
 assert.equal(events.length,0);
 button.addEventListener('keydown',e=>e.preventDefault(),{once:true});
 button.dispatchEvent(new w.KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));
 button.dispatchEvent(new w.KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));
 assert.deepEqual(events.map(e=>[e.key,e.trusted,e.defaultPrevented]),[['Escape',false,true],['Escape',false,false]]);
 dom.window.close();
});

const fixture=()=>{
 const dom=new JSDOM('<main id="indexPage" style="overflow-y:auto"><div class="mqh-root"><div class="mqh-pop--touch"></div><div id="safe"></div><button id="control"></button><div id="nested" style="overflow-y:auto"><div id="inside"></div></div></div></main>',
  {url:'http://127.0.0.1/web/#/home',runScripts:'outside-only'});
 const w=dom.window,doc=w.document,owner=doc.querySelector('#indexPage'),safe=doc.querySelector('#safe'),control=doc.querySelector('#control'),nested=doc.querySelector('#nested'),popup=doc.querySelector('.mqh-pop--touch');
 Object.defineProperty(doc,'scrollingElement',{value:doc.documentElement});
 const dims=(el,scroll,client,top)=>Object.defineProperties(el,{scrollHeight:{value:scroll},clientHeight:{value:client},scrollTop:{value:top,writable:true}});
 dims(doc.documentElement,900,600,10);dims(owner,1200,600,100);dims(nested,1200,400,0);
 popup.getBoundingClientRect=()=>({left:12,right:350,toJSON:()=>({left:12,right:350})});
 doc.elementFromPoint=()=>safe;
 return {dom,w,doc,owner,safe,control,nested,popup,eval:fn=>w.eval('('+fn+')')};
};
test('outside touch picks the actual scrollable Home ancestor, then document when appropriate',()=>{
 const f=fixture();const begin=f.eval(d.beginNativeScroll);
 const inner=begin();assert.equal(inner.scroller.id,'indexPage');assert.equal(inner.scroller.kind,'ancestor');assert.equal(inner.scroller.top,100);
 f.w.__vfNativeScroll.close();f.owner.style.overflowY='visible';
 assert.equal(begin().scroller.kind,'document');f.w.__vfNativeScroll.close();f.dom.window.close();
});
test('safe swipe excludes controls and different native scroll ownership on the path',()=>{
 const f=fixture(),begin=f.eval(d.beginNativeScroll);
 f.doc.elementFromPoint=()=>f.control;assert.equal(begin().point,null);
 f.doc.elementFromPoint=()=>f.doc.querySelector('#inside');assert.equal(begin().point,null);
 f.doc.elementFromPoint=()=>f.popup;assert.equal(begin().point,null);
 f.dom.window.close();
});
test('a trusted swipe can cross preview geometry after starting outside it',()=>{
 const f=fixture(),begin=f.eval(d.beginNativeScroll);
 f.doc.elementFromPoint=(_,y)=>y===f.w.innerHeight-40?f.safe:f.popup;
 const selected=begin();
 assert.equal(selected.point?.y,f.w.innerHeight-40);
 assert.equal(selected.scroller.id,'indexPage');
 f.w.__vfNativeScroll.close();f.dom.window.close();
});
test('the body overflow delegates to the document scrolling element',()=>{
 const f=fixture(),begin=f.eval(d.beginNativeScroll);
 f.owner.style.overflowY='visible';
 f.doc.documentElement.style.overflowY='visible';
 f.doc.body.style.overflowY='auto';
 Object.defineProperties(f.doc.body,{scrollHeight:{value:1200},clientHeight:{value:600}});
 const selected=begin();
 assert.equal(selected.scroller?.kind,'document');
 f.w.__vfNativeScroll.close();f.dom.window.close();
});
test('swipe needs both positive displacement and a trusted event on the exact owner',()=>{
 const f=fixture();f.eval(d.beginNativeScroll)();
 const read=f.eval(d.readNativeScroll);
 f.owner.scrollTop=121;f.owner.dispatchEvent(new f.w.Event('scroll'));
 assert.equal(read().after.top,121);assert.equal(read().after.windowY,0);assert.equal(read(true),null,'an untrusted event does not prove a real scroll');
 f.w.__vfNativeScroll.close();
 const proof={connected:true,before:{top:100},after:{top:120},events:[{trusted:true,owned:false,top:120}]};
 f.w.__vfNativeScroll={read:()=>proof};
 assert.equal(read(true),null);
 proof.events[0].owned=true;assert.equal(read(true).after.top,120);
 proof.after.top=100;assert.equal(read(true),null);
 proof.after.top=120;proof.connected=false;assert.equal(read(true),null);
 f.dom.window.close();
});

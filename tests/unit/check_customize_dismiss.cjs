'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {runtime}=require('../../tools/dom_runtime.cjs');
const event=(f,node,type,values={})=>{const e=new f.w.Event(type,{bubbles:true,cancelable:true});Object.assign(e,values);node.dispatchEvent(e);return e;};
const writes=f=>f.requests.filter(request=>request.route==='save');
async function edit(f){
 await f.Customize.show();const panel=f.document.querySelector('.mqx-scrim:not(.is-leaving) .mqx-panel');
 const color=panel.querySelector('input[type=color]');color.value='#123456';event(f,color,'input');
 const accent=()=>f.document.documentElement.style.getPropertyValue('--mq-accent-rgb');
 assert.equal(accent(),'18 52 86','the edited colour is previewed while the look is enabled');
 panel.querySelector('[aria-label="Motion"]').click();
 const look=panel.querySelector('[aria-label="Velvetfin look"]');look.click();
 assert.equal(f.document.getElementById('velvetfin-theme').disabled,true);assert.equal(accent(),'','look opt-out clears custom colour tokens');
 look.click();assert.equal(accent(),'18 52 86','opting back in restores the edited draft colour');
 look.click();assert.equal(accent(),'','the disabled look keeps its draft without applying its tokens');
 return panel;
}
for(const dismissal of ['Escape','outside','X'])test('J10 '+dismissal+' discards all draft edits, restores preview, and sends no preferences POST',async t=>{
 const f=await runtime(t,{home:true}),before=JSON.stringify(f.Prefs.values),accent=f.document.documentElement.style.getPropertyValue('--mq-accent-rgb'),disabled=f.document.getElementById('velvetfin-theme').disabled,count=writes(f).length;
 const panel=await edit(f),scrim=panel.parentElement;
 if(dismissal==='Escape')f.document.dispatchEvent(new f.w.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));else if(dismissal==='outside'){event(f,scrim,'pointerdown');event(f,scrim,'click');}else panel.querySelector('.mqx-x').click();
 await f.flush();assert.equal(writes(f).length,count,'dismissal must not POST draft preferences');assert.equal(JSON.stringify(f.Prefs.values),before);assert.equal(f.document.documentElement.style.getPropertyValue('--mq-accent-rgb'),accent,'preview is undone');assert.equal(f.document.getElementById('velvetfin-theme').disabled,disabled);assert(!f.Customize.open);
 panel.querySelector('.mqx-done').click();await f.flush();assert.equal(writes(f).length,count,'detached dismissed controls cannot later commit');
 await f.Customize.show();assert.equal(JSON.stringify(f.Prefs.values),before);assert.equal(f.document.querySelector('.mqx-scrim:not(.is-leaving) input[type=color]').value,f.CFG.look.accent);f.Customize.dismiss();
});
test('J10 Done commits edited preferences once and retains the chosen look',async t=>{
 const f=await runtime(t,{home:true}),count=writes(f).length,panel=await edit(f);panel.querySelector('.mqx-done').click();await f.flush();
 assert.equal(writes(f).length,count+1);assert.equal(f.Prefs.values.motion,'off');assert.equal(f.Prefs.values.theme,'off');assert.equal(f.Prefs.values.look.accent,'#123456');assert.equal(f.document.getElementById('velvetfin-theme').disabled,true);
 panel.querySelector('.mqx-done').click();await f.flush();assert.equal(writes(f).length,count+1);
});
test('J10 Done without edits sends no unnecessary write',async t=>{
 const f=await runtime(t,{home:true}),count=writes(f).length;await f.Customize.show();f.document.querySelector('.mqx-done').click();await f.flush();assert.equal(writes(f).length,count);
});

test('J10 explicit Reset look still commits the selected reset',async t=>{
 const f=await runtime(t,{home:true});await f.Prefs.save({look:{...f.CFG.look,accent:'#abcdef'}});await f.flush();const count=writes(f).length;await f.Customize.show();
 f.document.querySelector('#mqx-sec-look .mqx-link').click();await f.flush();assert.equal(writes(f).length,count+1);assert.equal(f.Prefs.values.look,null);
 await f.advance(200);await f.flush();assert(f.Customize.open);f.Customize.dismiss();
});

test('Customize brings a focused control into view but leaves the body and messages to their own scrolling',async t=>{
 const f=await runtime(t,{home:true});await f.Customize.show();const panel=f.document.querySelector('.mqx-scrim:not(.is-leaving) .mqx-panel'),calls=[];
 f.w.HTMLElement.prototype.scrollIntoView=function(options){calls.push([this,options.block]);};
 const control=panel.querySelector('.mqx-body button');control.focus();assert.equal(calls.length,1);assert.equal(calls[0][0],control);assert.equal(calls[0][1],'nearest');
 calls.length=0;panel.querySelector('.mqx-body').focus();assert.equal(calls.length,0);
});

// A click in the scrolling body leaves focus there, so Tab must carry on, not go back to the first control.
test('Customize Tab moves on from the scrolling body in both directions',async t=>{
 const f=await runtime(t,{home:true});await f.Customize.show();const panel=f.document.querySelector('.mqx-scrim:not(.is-leaving) .mqx-panel'),body=panel.querySelector('.mqx-body');
 const controls=Array.from(panel.querySelectorAll('button, input, select, textarea')).filter(node=>node.offsetParent!==null&&!node.disabled);
 const inside=controls.findIndex(node=>body.contains(node));assert(inside>0,'a control comes before the body and one sits inside it');
 for(const [shift,expected] of [[false,controls[inside]],[true,controls[inside-1]]]){
  body.focus();const event=new f.w.KeyboardEvent('keydown',{key:'Tab',shiftKey:shift,bubbles:true,cancelable:true});f.document.dispatchEvent(event);
  assert(event.defaultPrevented);assert.equal(f.document.activeElement,expected);
 }
 panel.tabIndex=-1;
 for(const [shift,expected] of [[false,controls[0]],[true,controls.at(-1)]]){
  panel.focus();const event=new f.w.KeyboardEvent('keydown',{key:'Tab',shiftKey:shift,bubbles:true,cancelable:true});f.document.dispatchEvent(event);
  assert(event.defaultPrevented);assert.equal(f.document.activeElement,expected,'Tab from before every control wraps');
 }
});

test('Customize Tab returns focus from outside or a non-control inside the panel',async t=>{
 const f=await runtime(t,{home:true});await f.Customize.show();const panel=f.document.querySelector('.mqx-scrim:not(.is-leaving) .mqx-panel');
 const visible=()=>Array.from(panel.querySelectorAll('button, input, select, textarea')).filter(node=>node.offsetParent!==null&&!node.disabled);
 const internal=f.document.createElement('div');internal.tabIndex=-1;panel.append(internal);
 for(const [origin,shift,expected] of [['outside',false,'first'],['outside',true,'first'],['internal',false,'first'],['internal',true,'last']]){
  (origin==='outside'?f.document.querySelector('.headerUserButton'):internal).focus();
  const event=new f.w.KeyboardEvent('keydown',{key:'Tab',shiftKey:shift,bubbles:true,cancelable:true});f.document.dispatchEvent(event);
  const controls=visible();assert(event.defaultPrevented);assert.equal(f.document.activeElement,expected==='first'?controls[0]:controls[controls.length-1]);
 }
});

test('a Look swatch updates its existing section and keeps focus until reset validates the draft',async t=>{
 const f=await runtime(t,{home:true});
 assert(await f.Prefs.save({look:{...f.CFG.look,accent:'#2ec4b6'}}));
 await f.Customize.show();
 const section=f.document.querySelector('[aria-controls="mqx-sec-look"]').parentElement;
 const summary=section.querySelector('.mqx-sec-summary');
 section.querySelector('.mqx-sec-head').click();
 const saved=section.querySelector('.mqx-swatch[data-hex="#2ec4b6"]');
 assert(saved,'the saved colour is a listed accent preset');
 assert.equal(section.querySelector('input[type=color]').value,'#2ec4b6');
 assert.deepEqual([...section.querySelectorAll('.mqx-swatch[aria-checked="true"]')],[saved],'the saved swatch is selected when the Look panel opens');
 const swatch=section.querySelector('[aria-label="Ocean"]');swatch.focus();swatch.click();
 assert.equal(f.document.activeElement,swatch);
 assert.equal(f.document.querySelector('#mqx-sec-look').parentElement,section);
 assert.equal(summary.textContent,'Ocean');
 assert.deepEqual([...section.querySelectorAll('.mqx-swatch[aria-checked="true"]')],[swatch]);
 assert.equal(f.document.documentElement.style.getPropertyValue('--mq-accent-rgb'),'10 132 255');
 f.document.querySelector('[aria-controls="mqx-sec-service-groups"]').click();
 [...f.document.querySelectorAll('#mqx-sec-service-groups button')].find(button=>button.textContent==='Add service').click();
 const count=writes(f).length;section.querySelector('.mqx-link').click();await f.flush();
 const error=f.document.querySelector('.mqx-service-error');
 assert.equal(f.document.activeElement,error);
 assert(!error.hidden);
 assert.equal(summary.textContent,'Cinema red (default)');
 assert.equal(writes(f).length,count);
 assert.equal(f.document.querySelector('#mqx-sec-look').parentElement,section);
});

test('F-15 pending Customize dialog uses aria-labelledby title and dismisses on scrim outside-click only',async t=>{
 let resolveSave;
 const f=await runtime(t,{home:true});
 f.client.ajax=()=>new Promise(resolve=>{resolveSave=resolve;});
 t.after(()=>resolveSave?.({}));
 const saving=f.Prefs.save({motion:'off'});
 await f.flush();
 await f.Customize.show();
 const scrim=f.document.querySelector('.mqx-scrim'),panel=scrim?.querySelector('.mqx-panel'),title=panel?.querySelector('h2');
 assert(scrim&&panel&&title,'pending Customize dialog renders scrim, panel, and heading');
 assert.equal(title.id,'mqx-title');
 assert.equal(panel.getAttribute('aria-labelledby'),'mqx-title');
 assert.equal(panel.hasAttribute('aria-label'),false);
 event(f,panel,'pointerdown');event(f,scrim,'click');await f.flush();
 assert.equal(f.Customize.open,true,'pointer drag from panel to scrim keeps pending dialog open');
 event(f,scrim,'pointerdown');event(f,scrim,'click');await f.flush();
 assert.equal(f.Customize.open,false,'true click on scrim dismisses pending Customize dialog');
 resolveSave({});await saving;
});

test('U-04 Customize Look Mood presets sync all 5 appearance controls, update live CSS vars, clear on manual edit, and save',async t=>{
 const f=await runtime(t,{home:true});
 await f.Customize.show();
 const section=f.document.querySelector('[aria-controls="mqx-sec-look"]').parentElement;
 section.querySelector('.mqx-sec-head').click();

 const moodGroup=section.querySelector('[role="radiogroup"][aria-label="Mood"]');
 assert(moodGroup,'Mood radiogroup exists in Customize > Look');
 const moodButtons=[...moodGroup.querySelectorAll('.mqx-mood')];
 assert.deepEqual(moodButtons.map(b=>b.textContent.trim()),['Cinema','OLED Noir','Midnight Glass','Nordic Frost','Velvet Orchid']);
 assert.equal(moodGroup.querySelector('[aria-checked="true"]')?.textContent.trim(),'Cinema');

 const midnight=moodButtons.find(b=>b.textContent.trim()==='Midnight Glass');
 midnight.click();
 assert.equal(midnight.getAttribute('aria-checked'),'true');
 assert.equal(section.querySelector('input[type="color"]').value,'#0a84ff');
 assert.equal(section.querySelector('[role="radiogroup"][aria-label="Background"] [aria-checked="true"]')?.textContent.trim(),'Midnight');
 assert.equal(section.querySelector('[role="radiogroup"][aria-label="Play button"] [aria-checked="true"]')?.textContent.trim(),'Accent');

 const cornerRange=section.querySelector('input[type="range"][aria-label="Card corners"]');
 const blurRange=section.querySelector('input[type="range"][aria-label="Glass blur"]');
 assert.equal(cornerRange.value,'18');
 assert.equal(cornerRange.closest('.mqx-range').querySelector('output').textContent,'18px');
 assert.equal(blurRange.value,'32');
 assert.equal(blurRange.closest('.mqx-range').querySelector('output').textContent,'32px');

 const rootStyle=f.document.documentElement.style;
 assert.equal(rootStyle.getPropertyValue('--mq-accent-rgb'),'10 132 255');
 assert.equal(rootStyle.getPropertyValue('--mq-radius'),'18px');
 assert.equal(rootStyle.getPropertyValue('--mq-blur'),'32px');

 // Changing one control manually clears the active Mood selection.
 section.querySelector('.mqx-swatch[aria-label="Cinema red"]').click();
 assert.equal(midnight.getAttribute('aria-checked'),'false');
 assert.equal(moodGroup.querySelectorAll('[aria-checked="true"]').length,0);

 // Switching to OLED Noir syncs controls and Done persists all 5 fields.
 const oled=moodButtons.find(b=>b.textContent.trim()==='OLED Noir');
 oled.click();
 assert.equal(oled.getAttribute('aria-checked'),'true');
 f.document.querySelector('.mqx-done').click();
 await f.flush();

 assert.deepEqual(JSON.parse(JSON.stringify(f.Prefs.values.look)),{accent:'#d6d8de',background:'oled',play:'white',radius:12,blur:18});
});

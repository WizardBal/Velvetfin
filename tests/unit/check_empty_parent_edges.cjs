'use strict';
// Security/precondition unit contracts; no native server or budget qualification.
const {test}=require('node:test'),assert=require('node:assert/strict');
const {runtime}=require('../../tools/dom_runtime.cjs');
const MOVIE='11111111111111111111111111111111',EMPTY='22222222222222222222222222222222',HIDDEN='33333333333333333333333333333333';
const query={IncludeItemTypes:'Movie',Recursive:true,Limit:24};
async function fixture(t){
 let libraryChanged;
 const views=[{Id:MOVIE,Name:'Visible Movies',CollectionType:'movies'},{Id:EMPTY,Name:'Ambiguous Library',CollectionType:'mixed'},{Id:HIDDEN,Name:'Hidden Library',CollectionType:'mixed'}];
 const f=await runtime(t,{beforeRun(_w,client){client.subscribe=(_events,callback)=>{libraryChanged=callback;return()=>{};};},response:(route)=>{
  if(route==='DisplayPreferences/velvetfin')return{CustomPrefs:{home:'on',libsCustom:'1',libsHidden:HIDDEN}};
  if(route==='Velvetfin/Settings')return{defaultHidden:[]};
  if(route==='UserViews')return{Items:structuredClone(views)};
  if(route==='Items')return{Items:[],TotalRecordCount:0};
 }});
 await f.Prefs.load();await f.PrivateSettings.load();await f.Visibility.ready();
 return Object.assign(f,{libraryChanged:()=>libraryChanged(),emptyView:f.Visibility.views.find(view=>view.Id===EMPTY),hiddenView:f.Visibility.views.find(view=>view.Id===HIDDEN)});
}

// proves: VF-0464
for(const scenario of ['other client','other server','unattested descriptor','missing views','unclocked views','already hidden'])test(scenario+' cannot turn an unowned parent into a complete empty proof',async t=>{
 const f=await fixture(t),scope=f.Data.scope();let view=f.emptyView;
 if(scenario==='other client')scope.client={...f.client};
 else if(scenario==='other server')scope.server='another-server';
 else if(scenario==='unattested descriptor')view={...view};
 else if(scenario==='missing views')f.Visibility.views=null;
 else if(scenario==='unclocked views')f.Visibility.viewsAt=0;
 else view=f.hiddenView;
 const offset=f.requests.length;assert.equal(await f.Data.emptyParent(view,query,scope),false);assert.deepEqual(f.requests.slice(offset),[]);
});

// proves: VF-0464
test('a real library-change callback after parent planning invalidates its clock before any feed request',async t=>{
 const f=await fixture(t),select=f.Visibility.visibleLibsFor.bind(f.Visibility);let changed=0;
 f.Visibility.visibleLibsFor=async types=>{const parents=await select(types);f.libraryChanged();changed++;return parents;};
 const offset=f.requests.length;await assert.rejects(f.Data.items(query),{name:'VisibilityChangedError'});
 assert.equal(changed,1);assert.equal(f.Visibility.viewsAt,0);
 assert.deepEqual(f.requests.slice(offset).filter(row=>row.route==='Items'),[],'Neither a stale parent probe nor an ordinary/global Items query starts after the native event');
});

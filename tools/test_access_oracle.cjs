'use strict';
const{test}=require('node:test'),assert=require('node:assert/strict');
const{get}=require('../plugin/tools/rig/e2e/allowed-items');
const publicItem={Id:'public-item',Type:'Movie'},privateItem={Id:'private-item',Type:'Movie'};
async function oracle({custom=false,hidden=['unreadable'],defaults=['unreadable'],views=[{Id:'visible'}],
 items=[publicItem,privateItem],inventory={}}={}){
 const requested=[];
 const allowed=await get({creds:{UserId:'person'},fetch:async route=>{
  requested.push(route);
  if(route.includes('/Views'))return{Items:views};
  if(route==='/Velvetfin/Settings')return{defaultHidden:defaults};
  if(route.includes('/DisplayPreferences/'))return{CustomPrefs:{libsCustom:custom?'1':'0',libsHidden:hidden.join(',')}};
  if(route.includes('ParentId=')){
   const id=new URL(route,'http://fixture.invalid').searchParams.get('ParentId');
   assert.notEqual(id,'unreadable','oracle must not query a library denied by native permissions');
   return inventory[id]||{Items:[privateItem],TotalRecordCount:1};
  }
  return{Items:items,TotalRecordCount:items.length};
 }});return{allowed,requested};
}
test('an inaccessible old default cannot abort the oracle or add inaccessible content',async()=>{
 const{allowed,requested}=await oracle();assert(!requested.some(route=>route.includes('ParentId=')));assert.deepEqual(allowed.oracle.unreadableDefaultsOutsideNativeAccess,['unreadable']);assert(!allowed.has('unreadable-item'));assert(allowed.has('publicitem'));
});
test('complete native parent inventories retain shared titles and use owning series for episodes',async()=>{
 const shared={Id:'shared-title',Type:'Series'},secret={Id:'secret-series',Type:'Series'};
 const sharedMovie={Id:'shared-movie',Type:'Movie'},visibleSeries={Id:'public-series',Type:'Series'};
 const sharedEpisode={Id:'shared-episode',Type:'Episode',SeriesId:'SHARED-TITLE'};
 const privateEpisode={Id:'private-episode',Type:'Episode',SeriesId:secret.Id},orphan={Id:'orphan-episode',Type:'Episode'};
 const publicEpisode={Id:'public-episode',Type:'Episode',SeriesId:visibleSeries.Id};
 const unknownEpisode={Id:'unknown-episode',Type:'Episode',SeriesId:'unknown-series'};
 const inventory={
  hidden:{Items:[privateItem,shared,secret,sharedMovie],TotalRecordCount:4},
  visible:{Items:[publicItem,shared,sharedMovie,visibleSeries,{Id:'not-native-entitled',Type:'Movie'}],TotalRecordCount:5},
  music:{Items:[privateItem,secret],TotalRecordCount:2}
 };
 const setup={custom:true,hidden:['hidden','unreadable'],views:[{Id:'hidden',CollectionType:'mixed'},{Id:'visible',CollectionType:'tvshows'},
  {Id:'music',CollectionType:'music'}],items:[publicItem,privateItem,shared,secret,sharedMovie,visibleSeries,sharedEpisode,
  privateEpisode,publicEpisode,unknownEpisode,orphan],inventory};
 const{allowed,requested}=await oracle(setup);
 assert(allowed.has('sharedtitle')&&allowed.has('sharedepisode'),'the visible series proves a shared episode even without an episode response');
 assert(allowed.has('publicitem')&&allowed.has('sharedmovie')&&allowed.has('publicepisode'));
 for(const id of ['privateitem','secretseries','privateepisode','unknownepisode','orphanepisode'])assert(!allowed.has(id),id+' must not be visible');
 assert(allowed.server.has('privateitem')&&allowed.server.has('privateepisode'));
 assert(!allowed.has('notnativeentitled'),'parent membership cannot grant native access');
 assert.deepEqual(allowed.oracle.sharedTitles,['sharedtitle','sharedmovie']);
 const parents=requested.filter(route=>route.includes('ParentId=')).map(route=>new URL(route,'http://fixture.invalid').searchParams);
 assert.deepEqual(parents.map(query=>query.get('ParentId')),['hidden','visible']);
 assert(parents.every(query=>!query.has('Ids')&&query.get('EnableTotalRecordCount')==='true'));
 await assert.rejects(oracle({...setup,inventory:{...inventory,visible:{Items:[publicItem],TotalRecordCount:2}}}),/Incomplete native parent membership/);
 await assert.rejects(oracle({...setup,inventory:{...inventory,visible:{Items:[shared,shared],TotalRecordCount:2}}}),/Invalid native parent membership IDs/);
});
test('an explicit empty personal choice does not inherit the administrator hidden list',async()=>{
 const{allowed,requested}=await oracle({custom:true,hidden:[],defaults:['visible']});assert(!requested.some(route=>route.includes('ParentId=')));assert(allowed.has('privateitem'));
});
test('native IDs choose the query path after case and GUID punctuation normalization',async()=>{
 const{allowed,requested}=await oracle({custom:true,hidden:['AA-BB'],views:[{Id:'aabb'}]});assert(requested.some(route=>route.includes('ParentId=aabb')));assert(!allowed.has('privateitem'));
});

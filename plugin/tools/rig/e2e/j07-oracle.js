'use strict';
// Pure assertions for J07. Inputs must come from the actual browser responses,
// an independently established actor/visibility policy and the rendered DOM.
const norm=x=>String(x||'').replace(/-/g,'').toLowerCase();
const assert=(value,message)=>{if(!value)throw Error('J07: '+message);};
function franchise(item){
 const collection=item.ProviderIds?.TmdbCollection;
 if(typeof collection==='string'&&collection.trim()||typeof collection==='number'&&Number.isFinite(collection)&&collection>0)return 'collection:'+String(collection).trim();
 const words=String(item.Name||'').toLowerCase().trim().split(/\s+/),last=words[words.length-1];
 if(/^\d+$/.test(last)||last.length<=4&&/^(?=[mdclxvi])m{0,3}(cm|cd|d?c{0,3})(xc|xl|l?x{0,3})(ix|iv|v?i{0,3})$/.test(last))words.pop();
 const stem=words.join(' ');return words.length>=2||stem.replace(/[^a-z]/g,'').length>=6?'name:'+stem:'id:'+norm(item.Id);
}
function eligible(items,visible){
 const seen=new Set();return items.filter(item=>{const id=norm(item.Id);if(!id||seen.has(id)||!visible.has(id)||!Array.isArray(item.BackdropImageTags)||!item.BackdropImageTags.length)return false;seen.add(id);return true;});
}
function selectCollection(items,visible,history,count,now){
 const seen=new Set(history.filter(x=>typeof x.id==='string'&&Number.isFinite(x.at)&&x.at>=now-3*86400000&&x.at<=now).slice(-30).map(x=>norm(x.id)));
 const pool=eligible(items,visible);return pool.filter(x=>!seen.has(norm(x.Id))).concat(pool.filter(x=>seen.has(norm(x.Id)))).slice(0,count).map(x=>norm(x.Id));
}
function resolveCollection(sets,name){const match=sets.find(x=>String(x.Name||'').toLowerCase()===name.trim().toLowerCase())||sets[0];return match||null;}
function verifyCollection({sets,name,members,visible,history,count,now,ids,requestedParent}){
 const match=resolveCollection(sets,name);assert(match,'no collection resolved');assert(norm(requestedParent)===norm(match.Id),'member request did not use selected collection');
 const expected=selectCollection(members,visible,history,count,now),actual=ids.map(norm);
 assert(expected.length>0,'collection fixture has no eligible members');assert(JSON.stringify(expected)===JSON.stringify(actual),'collection slides differ from consumed member response');return expected;
}
function verifyAutomatic({items,visible,count,ids}){
 const pool=eligible(items,visible),byId=new Map(pool.map(item=>[norm(item.Id),franchise(item)]));
 const families=new Set(),repeated=new Set();
 for(const family of byId.values()){if(families.has(family))repeated.add(family);families.add(family);}
 assert(repeated.size>0,'automatic source offered no eligible franchise siblings');
 const actual=ids.map(norm);
 assert(actual.every(id=>byId.has(id)),'automatic slide outside the consumed native results');
 const chosen=actual.map(id=>byId.get(id));
 assert(new Set(chosen).size===actual.length,'automatic lineup repeated a franchise');
 assert(chosen.some(family=>repeated.has(family)),'automatic lineup skipped every witnessed franchise');
 assert(actual.length===Math.min(count,families.size),'automatic lineup did not fill from distinct franchises');
 return actual;
}
function verifyDeliberate({items,visible,count,ids,required=[]}){
 const pool=eligible(items,visible),byId=new Map(pool.map(item=>[norm(item.Id),franchise(item)]));
 const distinct=new Set(byId.values()).size,expected=Math.min(count,pool.length);
 assert(distinct<expected,'deliberate source fixture must require siblings to fill the lineup');
 const actual=ids.map(norm);
 assert(new Set(actual).size===actual.length&&actual.every(id=>byId.has(id)),'deliberate slide outside the consumed native results or repeated');
 assert(actual.length===expected,'deliberate lineup did not retain all available slots');
 assert(required.every(id=>actual.includes(norm(id))),'deliberately marked sibling is missing');
 return actual;
}
function verifyFallback({source,search,tag,randomItems,visible,count,ids,randomRequest}){
 if(source==='collection')assert(Array.isArray(search)&&search.length===0,'missing collection search did not return empty');
 else if(source==='tag')assert(Array.isArray(tag)&&eligible(tag,visible).length===0,'tag source was not empty');
 else throw Error('J07: unsupported fallback source');
 assert(randomRequest&&randomRequest.sortBy==='Random'&&randomRequest.includeItemTypes==='Movie,Series'&&!randomRequest.tags&&!randomRequest.isPlayed&&!randomRequest.minCommunityRating,'documented fallback query absent');
 const pool=eligible(randomItems,visible),actual=ids.map(norm),byId=new Map(pool.map(x=>[norm(x.Id),x]));
 assert(actual.length>0,'fallback produced no slides');assert(new Set(actual).size===actual.length,'duplicate fallback slides');assert(actual.every(id=>byId.has(id)),'fallback slide outside consumed visible response');
 const selected=new Set(actual.map(id=>franchise(byId.get(id))));
 assert(selected.size===actual.length,'fallback repeated franchise');assert(actual.length<=count,'fallback exceeds configured limit');
 return actual;
}
module.exports={norm,franchise,eligible,selectCollection,resolveCollection,verifyCollection,verifyAutomatic,verifyDeliberate,verifyFallback};


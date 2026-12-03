'use strict';

/* Declarative DTO mutation only. HTTP delivery and real DOM consumption are
 * separate required evidence; no registry status waives a B.5 family. */
const crypto=require('node:crypto');
const HTML_SENTINEL='<img src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" onload="window.__velvetfinXss=true">';
const values=Object.freeze(['','x','Z'.repeat(300),'   ','مرحبا بالعالم','mixed RTL שלום','Family 👨‍👩‍👧‍👦 👍🏽','e\u0301','join\u200der',HTML_SENTINEL,'</style><style>body{display:none}</style>','http://example.invalid/fixture','W'.repeat(400)]);
const target=(endpoint,path,status,consumer,extra={})=>({endpoint,path,status,consumer,evidenceRequired:'actual HTTP target hit and observed real rendered surface',...extra});
const itemName=target('Items',['Items','*','Name'],'bound','Data.items/query to real card and hero titles');
const detailed=(path,consumer,extra={})=>target('UserItem',path,'native-details-observed-required',consumer,{route:'/Users/{uid}/Items/{id}',...extra});
const fields={
 names:{valueShape:'string',targets:[itemName,target('UserItem',['Name'],'bound','Pop.fullItem/getItem and native detail name',{route:'/Users/{uid}/Items/{id}'}),target('Items',['Items','*','SeriesName'],'bound','Episode cards use SeriesName when present')]},
 overviews:{valueShape:'string',targets:[target('Items',['Items','*','Overview'],'bound','Hero/pop overview textContent'),target('UserItem',['Overview'],'bound','Full item overview reaches pop/native synopsis',{route:'/Users/{uid}/Items/{id}'})]},
 genres:{valueShape:'string-array',targets:[target('Items',['Items','*','Genres'],'bound','Hero/pop genre text'),target('Genres',['Items','*','Name'],'bound','Data.genreList consumes real Genres.Items[].Name',{valueShape:'string'}),detailed(['Genres'],'Native detail genre labels')]},
 studios:{valueShape:'string',targets:[target('Items',['Items','*','Studios','*','Name'],'derived-service-label','Studios select a fixed service label; arbitrary studio text is not displayed by that path'),detailed(['Studios','*','Name'],'Native detail studio labels require actual display evidence')]},
 tags:{valueShape:'string-array',targets:[target('Items',['Items','*','Tags'],'query-only','Hero tag is a query filter; browse DTO Tags are not requested/rendered'),detailed(['Tags'],'Native detail tag labels require actual display evidence')]},
 'collection names':{valueShape:'string',targets:[target('Items',['Items','*','Name'],'query-match-only','Collection source matches BoxSet.Name; child hero titles are not the collection name',{dtoType:'BoxSet'}),detailed(['Name'],'Actual collection detail/native library card text',{dtoType:'BoxSet'})]},
 'library names':{valueShape:'string',targets:[target('UserViews',['Items','*','Name'],'bound','Visibility.getViews and library row/Customize labels',{routes:['/UserViews','/Users/{uid}/Views']})]},
 usernames:{valueShape:'string',targets:[target('User',['Name'],'native-identity-observed-required','Observe actual current-user request and rendered native identity',{route:'/Users/{uid}'}),target('Users/Me',['Name'],'legacy-endpoint-observed-required','Alias is not assumed to be requested or consumed')]},
 'person names':{valueShape:'string',targets:[detailed(['People','*','Name'],'Native detail people labels may arrive in full item DTO; prove actual response and rendered native nodes'),target('Items',['Items','*','People','*','Name'],'browse-field-not-requested','Browse FIELDS omits People; this target must fail if no real field exists')]}
};
function freeze(value){if(value&&typeof value==='object'){for(const child of Object.values(value))freeze(child);Object.freeze(value);}return value;}
const registry=freeze(Object.fromEntries(Object.entries(fields).map(([name,field])=>[name,{name,values,...field}])));
const json=value=>JSON.stringify(value),sha=value=>crypto.createHash('sha256').update(json(value),'utf8').digest('hex');
function mutateResponse(fieldName,dto,valueIndex,targetIndex=0,scope){
 const field=Object.prototype.hasOwnProperty.call(registry,fieldName)?registry[fieldName]:null;if(!field)throw new RangeError('Unknown server-string field: '+fieldName);
 if(!Number.isInteger(valueIndex)||valueIndex<0||valueIndex>=values.length)throw new RangeError('valueIndex must select one of the13 corpus values');
 if(!Number.isInteger(targetIndex)||targetIndex<0||targetIndex>=field.targets.length)throw new RangeError('targetIndex must select a registered target');
 if(!dto||typeof dto!=='object')throw new TypeError('DTO must be a JSON object or array');
 const all=scope?.all===true,ids=scope?.ids;
 if(all&&ids!==undefined||!all&&(!Array.isArray(ids)||!ids.length||ids.some(id=>typeof id!=='string'||!id)))throw new TypeError('An explicit controlled scope of DTO IDs is required');
 const allowed=new Set(ids||[]),result=JSON.parse(json(dto)),selected=field.targets[targetIndex],changes=[];let matchedCount=0;
 const shape=selected.valueShape||field.valueShape,value=shape==='string-array'?[values[valueIndex]]:values[valueIndex];
 function visit(node,depth,concrete,parents=[],type){
  if(node===null||typeof node!=='object')return;
  const ancestors=typeof node.Id==='string'?[...parents,node.Id]:parents,nextType=typeof node.Type==='string'?node.Type:type,segment=selected.path[depth];
  if(segment==='*'){if(Array.isArray(node))node.forEach((child,index)=>visit(child,depth+1,[...concrete,index],ancestors,nextType));return;}
  if(!Object.prototype.hasOwnProperty.call(node,segment))return;
  if(depth===selected.path.length-1){
   if(selected.dtoType&&nextType!==selected.dtoType||!all&&!ancestors.some(id=>allowed.has(id)))return;
   matchedCount++;const before=node[segment];if(json(before)===json(value))return;
   node[segment]=JSON.parse(json(value));const path=[...concrete,segment];changes.push({path,identityTrail:ancestors,dtoType:nextType||null,before,after:node[segment]});return;
  }
  visit(node[segment],depth+1,[...concrete,segment],ancestors,nextType);
 }
 visit(result,0,[]);
 const receipt={schema_version:1,scope:'DTO mutation only; not HTTP/browser execution proof',field:fieldName,valueIndex,targetIndex,endpoint:selected.endpoint,bindingStatus:selected.status,valueShape:shape,selectedIds:[...allowed],allRegisteredTargets:all,matchedCount,changedCount:changes.length,changedPaths:changes,inputSha256:sha(dto),outputSha256:sha(result),hashEncoding:'sha256 of JSON.stringify UTF-8'};
 if(!changes.length){const error=new Error('Registered target did not change in the selected DTO scope');error.code='VELVETFIN_CORPUS_NO_CHANGE';error.receipt=receipt;throw error;}
 return{dto:result,receipt};
}
/* Compatibility helper for pure scaffold callers. Live producers use the
 * explicit scoped mutateResponse result and retain its changed-path receipt. */
function mutateDto(field,dto,valueIndex,targetIndex=0){return mutateResponse(field,dto,valueIndex,targetIndex,{all:true}).dto;}
module.exports={HTML_SENTINEL,values,registry,mutateDto,mutateResponse};

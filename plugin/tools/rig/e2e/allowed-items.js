/* The oracle derives access from native authenticated APIs, never plugin claims. */
'use strict';
const norm=value=>String(value||'').replace(/-/g,'').toLowerCase();
const mediaParents=new Set(['movies','tvshows','homevideos','musicvideos','mixed']);
const episodeOwner=item=>item.Type==='Episode'||item.Type==='Season';
const titleId=item=>norm(episodeOwner(item)&&item.SeriesId?item.SeriesId:item.Id);

async function parentMembership(fetch,userId,parents){
 const membership=new Set();
 for(const parent of parents){
  const query=new URLSearchParams({userId,ParentId:parent.Id,Recursive:'true',IncludeItemTypes:'Movie,Series,Video,MusicVideo',
   EnableImages:'false',EnableUserData:'false',EnableTotalRecordCount:'true',Limit:'150000'});
  const result=await fetch('/Items?'+query);
  if(!Array.isArray(result?.Items)||result.TotalRecordCount!==result.Items.length)throw Error('Incomplete native parent membership: '+parent.Id);
  const ids=new Set(result.Items.map(item=>typeof item?.Id==='string'&&norm(item.Id)));
  if(ids.has('')||ids.has(false)||ids.size!==result.Items.length)throw Error('Invalid native parent membership IDs: '+parent.Id);
  for(const id of ids)membership.add(id);
 }
 return membership;
}

async function get({creds,fetch}){
 const[all,views,settings,prefs]=await Promise.all([
  fetch('/Items?userId='+creds.UserId+'&Recursive=true&Limit=150000&Fields=OfficialRating,ParentId,UserData,SeriesId'),
  fetch('/Users/'+creds.UserId+'/Views'),fetch('/Velvetfin/Settings'),
  fetch('/DisplayPreferences/velvetfin?userId='+creds.UserId+'&client=velvetfin')
 ]);
 const nativeViews=new Map(views.Items.map(view=>[norm(view.Id),view]));
 const hidden=prefs.CustomPrefs.libsCustom==='1'?(prefs.CustomPrefs.libsHidden||'').split(',').filter(Boolean):(settings.defaultHidden||settings.DefaultHidden||[]),excluded=new Set(),skipped=[];
 const hiddenParents=new Set(),hiddenKeys=new Set(hidden.map(norm));
 for(const id of hidden){
  const view=nativeViews.get(norm(id));
  // An old plugin may disclose inaccessible defaults. Those IDs cannot expand
  // native access, and querying them would turn the oracle into a setup failure.
  if(!view){skipped.push(id);continue;}
  hiddenParents.add(view);
 }
 const hiddenMembership=await parentMembership(fetch,creds.UserId,hiddenParents);
 const visibleParents=views.Items.filter(view=>!hiddenKeys.has(norm(view.Id))&&(!view.CollectionType||mediaParents.has(view.CollectionType)));
 const visibleMembership=hiddenParents.size?await parentMembership(fetch,creds.UserId,visibleParents):new Set();
 const sharedTitles=[];
 for(const item of all.Items){
  const id=norm(item.Id),title=titleId(item);
  if(hiddenMembership.has(title)){
   if(!visibleMembership.has(title))excluded.add(id);
   else if(id===title)sharedTitles.push(id);
  }else if(hiddenParents.size&&episodeOwner(item)&&!visibleMembership.has(title))excluded.add(id);
 }
 const server=new Set(all.Items.concat(views.Items).map(item=>norm(item.Id))),allowed=new Set([...server].filter(id=>!excluded.has(id)));
 allowed.server=server;allowed.excluded=excluded;allowed.oracle={nativeViews:views.Items.map(view=>view.Id),hiddenLibraries: hidden,
  unreadableDefaultsOutsideNativeAccess:skipped,sharedTitles};return allowed;
}
module.exports={get};

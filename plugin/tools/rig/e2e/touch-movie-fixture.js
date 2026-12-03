'use strict';
const norm=value=>String(value||'').replace(/-/g,'').toLowerCase();
function selectVisibleMovies(views,settings,prefs){
 if(!Array.isArray(views))throw Error('Accessible library list is unavailable');
 const defaults=settings?.defaultHidden===undefined?settings?.DefaultHidden:settings.defaultHidden;if(!Array.isArray(defaults)||!defaults.every(id=>typeof id==='string'))throw Error('Default hidden library settings unavailable or malformed');
 const custom=prefs?.CustomPrefs;if(!custom||typeof custom!=='object'||Array.isArray(custom))throw Error('Personal library preferences unavailable or malformed');
 if(custom.libsCustom!==undefined&&custom.libsCustom!=='0'&&custom.libsCustom!=='1')throw Error('Personal library selection mode is malformed');
 if(custom.libsCustom==='1'&&custom.libsHidden!==undefined&&typeof custom.libsHidden!=='string')throw Error('Personal hidden library list is malformed');
 const effective=custom.libsCustom==='1'?(custom.libsHidden||'').split(',').filter(Boolean):defaults;
 const matches=views.filter(view=>view?.Name==='Movies'&&view?.CollectionType==='movies'&&typeof view.Id==='string'&&norm(view.Id));
 if(matches.length!==1)throw Error('Expected exactly one accessible library named Movies; found '+matches.length);
 const movie=matches[0];if(effective.some(id=>norm(id)===norm(movie.Id)))throw Error('Movies library is hidden by effective Velvetfin settings');
 return {movie,mode:custom.libsCustom==='1'?'personal':'default',hidden:effective.slice()};
}
module.exports={selectVisibleMovies};

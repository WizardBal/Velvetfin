// Test adapter: execute upstream action code, with external services injected at their module boundary.
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, 'fixtures/jellyfin');
function moduleBody(file) {
    return fs.readFileSync(path.join(root,file),'utf8')
        .replace(/^import[^\n]*\r?\n/gm,'')
        .replace(/\bimport\(/g,'loadNativeModule(')
        .replace(/export (async )?function /g,'$1function ')
        .replace(/export class /g,'class ')
        .replace(/export default /g,'return ');
}
function containerClick() {
    const source=fs.readFileSync(path.join(root,'items-container.js'),'utf8');
    const start=source.indexOf('function onClick(e) {');
    let end=source.indexOf('{',start)+1, depth=1;
    while(depth) { if(source[end]==='{')depth++;if(source[end]==='}')depth--;end++; }
    return source.slice(start,end);
}
function renderChildren() {
    const source=fs.readFileSync(path.join(root,'details-controller.js'),'utf8');
    const start=source.indexOf('function renderChildren(page, item) {');
    const end=source.indexOf('\nfunction renderItemsByName(',start);
    if(start<0||end<0)throw new Error('Native details renderer not found');
    return source.slice(start,end);
}
function browserBundle() {
    const dependencies='getPlaylistApi,EventType,ItemAction,ServerConnections,Events,playbackManager,inputManager,appRouter,globalize,dom,recordingHelper,toast,userSettings,loadNativeModule';
    const menuDependencies='BaseItemKind,getLibraryApi,AppFeature,ServerConnections,browser,copy,globalize,dom,actionsheet,appHost,appRouter,itemHelper,canEditPlaylist,playbackManager,toast,userSettings,loadNativeModule';
    return '(function(root){\nconst dom=(function(){\n'+moduleBody('dom.js')+'\n})();\n'+
        'root.VelvetfinNativeTest={createScrollComponents:function(deps){\nconst {ScrollerFactory,layoutManager,inputManager,focusManager,browser,hasFinePointer,loadNativeModule,globalize,scrollerItemSlideIntoView}=deps;\nconst components={};const document={registerElement:(name,options)=>{components[name]=options.prototype;}};\n'+
        '(function(){\n'+moduleBody('emby-scroller.js')+'\n})();\n(function(){\n'+moduleBody('emby-scrollbuttons.js')+'\n})();\nreturn components;\n},create:function(deps){\nconst { '+dependencies.replace(',dom,',',')+' }=deps;\n'+
        'const itemShortcuts=(function('+dependencies+'){\n'+moduleBody('shortcuts.js')+'\n})('+dependencies+');\n'+
        'const onClick=(function(itemShortcuts){\n'+containerClick()+'\nreturn onClick;})(itemShortcuts);\n'+
        'return {onClick,itemShortcuts};\n},createMenu:function(deps){\nconst { '+menuDependencies.replace(',dom,',',')+' }=deps;\n'+
        'return (function('+menuDependencies+'){\n'+moduleBody('itemContextMenu.js')+'\n})('+menuDependencies+');\n},createItemHelper:function(deps){\nconst {CollectionType,BaseItemKind,LocationType,RecordingStatus,MediaType,getPlaylistApi,appHost,AppFeature,globalize,ServerConnections}=deps;\n'+
        'return (function(){\n'+moduleBody('itemHelper.js')+'\n})();\n},createListView:function(deps){\n'+
        'const {DOMPurify,escapeHtml,markdownIt,ItemAction,getDefaultBackgroundClass,itemHelper,mediaInfo,indicators,layoutManager,globalize,ServerConnections,datetime,cardBuilder}=deps;\n'+
        'return (function(){\n'+moduleBody('listview.js')+'\n})();\n},createDetailsRenderer:function(deps){\n'+
        'const {LIST_VIEW_TYPES,ServerConnections,layoutManager,listView,cardBuilder,imageLoader,globalize,isEqual,enableScrollX,renderCollectionItems}=deps;\n'+
        renderChildren()+'\nreturn renderChildren;\n},createMoreFromSeason:function(deps){\nconst {cardBuilder,globalize}=deps;\n'+
        fs.readFileSync(path.join(root,'details-controller.js'),'utf8').split('function renderMoreFromSeason(view, item, apiClient) {')[1].split('\nfunction renderMoreFromArtist(')[0].replace(/^/,'function renderMoreFromSeason(view, item, apiClient) {')+'\nreturn renderMoreFromSeason;\n},createImageLoader:function(deps){\nconst {Worker,userSettings}=deps;\n'+
        'const lazyLoader=(function(){\n'+moduleBody('lazy-loader.js')+'\n})();\n'+
        'return (function(){\n'+moduleBody('image-loader.js')+'\n})();\n}};\n})(globalThis);\n';
}
module.exports={browserBundle};

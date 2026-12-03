'use strict';
// F-14 phase A, T-VIS point 1: the route fixture must match what jellyfin-web really registers.
// 12.2 is the pinned gate runtime, so this fails without it, as the other native checks do.
// The other versions are checked when their runtime is present; the test's name says which were read.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const parser=require('../../tools/test-deps/node_modules/@babel/parser');
const root=path.resolve(__dirname,'../..'),fixture=require('../../tests/browser/fixtures/routes-12.x.json');
const MAIN='main.jellyfin.bundle.js',PINNED='12.2';
const RUNTIMES={
 '12.0':'.test-results/rig-runtime-12.0/jellyfin/jellyfin-web',
 '12.1':'.test-results/rig-runtime-12.1/jellyfin/jellyfin-web',
 '12.2':'.test-results/rig-runtime-12.2/jellyfin-web',
 '12.3':'.test-results/rig-runtime-12.3/jellyfin/jellyfin-web',
 '12.4':'.test-results/rig-runtime-12.4-full/rig-runtime-12.4/jellyfin/jellyfin-web'
};
const PHASES={'signed-out':['B'],user:['B'],admin:['C','D'],player:['D'],wizard:['C'],redirect:[null]};

const skipKeys=new Set(['loc','start','end','extra','comments','tokens','errors']);
function visit(node,callback){
 if(!node||typeof node!=='object')return;
 if(Array.isArray(node)){for(const child of node)visit(child,callback);return;}
 callback(node);
 for(const [key,value] of Object.entries(node))if(!skipKeys.has(key))visit(value,callback);
}
const keyName=node=>node?.type==='Identifier'?node.name:node?.type==='StringLiteral'?node.value:undefined;
const prop=(object,name)=>object.properties.find(item=>item.type==='ObjectProperty'&&!item.computed&&keyName(item.key)===name)?.value;
const last=node=>node?.type==='SequenceExpression'?node.expressions.at(-1):node;

// A webpack module's top-level variables and named exports.
function scopeOf(fn,modules){
 const scope={fn,modules,vars:new Map(),exports:new Map(),require:fn.params[2].name};
 for(const statement of fn.body.body)if(statement.type==='VariableDeclaration')
  for(const item of statement.declarations)if(item.id.type==='Identifier'&&item.init)scope.vars.set(item.id.name,last(item.init));
 visit(fn.body,node=>{
  if(node.type!=='CallExpression'||node.callee.type!=='MemberExpression'||node.callee.object.name!==scope.require||keyName(node.callee.property)!=='d'||node.arguments[1]?.type!=='ObjectExpression')return;
  for(const item of node.arguments[1].properties)scope.exports.set(keyName(item.key),item.value?.body?.body?.[0]?.argument);
 });
 return scope;
}
function imported(node,scope){
 const init=scope.vars.get(node.object.name),isImport=init?.type==='CallExpression'&&init.callee.name===scope.require;
 const owner=isImport?scope.modules.get(init.arguments[0]?.value):undefined,value=owner?.exports.get(keyName(node.property));
 if(!value)throw Error('Unresolved route table '+node.object.name+'.'+keyName(node.property));
 return {value,owner};
}
// Reduces a route expression to route objects. Anything it cannot read stops the test, so a
// new way of building the tree can never quietly hide routes.
function expand(node,scope,app){
 switch(node?.type){
  case 'ArrayExpression':return node.elements.flatMap(item=>expand(item,scope,app));
  case 'ObjectExpression':return [{node,scope,app}];
  case 'Identifier':return expand(scope.vars.get(node.name),scope,app);
  case 'MemberExpression':{const {value,owner}=imported(node,scope);return expand(value,owner,keyName(node.property)==='DASHBOARD_APP_ROUTES'?'dashboard':app);}
  case 'ConditionalExpression':
   // layoutManager.modern picks the app for the whole session.
   if(keyName(node.test.property)!=='modern')throw Error('Unknown route condition at '+node.start);
   return [...expand(node.consequent,scope,'modern'),...expand(node.alternate,scope,'legacy')];
  case 'CallExpression':
   // table.map(wrap) keeps the table. Spread helpers and page wrappers take routes as arguments; !1 is a helper flag.
   if(keyName(node.callee.property)==='map')return expand(node.callee.object,scope,app);
   return node.arguments.flatMap(item=>item.type==='UnaryExpression'?[]:expand(item,scope,app));
  default:throw Error('Unknown route expression '+node?.type+' at '+node?.start);
 }
}
function pathOf(route,scope,seen){
 const value=prop(route,'path');
 if(!value)return undefined;
 seen.add(value);
 if(value.type==='StringLiteral')return value.value;
 const names=value.type==='MemberExpression'&&scope.vars.get(value.object.name),name=names?.type==='ObjectExpression'&&prop(names,keyName(value.property));
 if(name?.type!=='StringLiteral')throw Error('Unresolved route path at '+value.start);
 return name.value;
}
// <Navigate replace to="..."/>, which never paints a page of its own.
function redirectOf(route,base){
 const props=prop(route,'element')?.arguments?.[1],to=props?.type==='ObjectExpression'&&prop(props,'replace')&&prop(props,'to')?.value;
 if(typeof to!=='string')return undefined;
 return to.startsWith('/')?to:'/'+[base,to].filter(Boolean).join('/');
}
function walk(entries,prefix,seen,found){
 for(const {node,scope,app:context} of entries){
  const own=pathOf(node,scope,seen),children=prop(node,'children'),app=own==='wizard'?'wizard':context;
  const full=[prefix,own==='/*'?'':own].filter(Boolean).join('/');
  if(children)walk(expand(children,scope,app),full,seen,found);
  else if(own!==undefined||prop(node,'index'))found.set(app+' #/'+full,{to:redirectOf(node,prefix)});
  else throw Error('Route with no path at '+node.start);
 }
 return found;
}
// Every route in a main bundle, keyed 'app #/address'.
function routesIn(source){
 const modules=new Map(),roots=[],tree=parser.parse(source,{sourceType:'script'});
 visit(tree,node=>{
  if(node.type==='ObjectProperty'&&node.key.type==='NumericLiteral'&&node.value.type==='FunctionExpression'&&node.value.params.length>=3)
   modules.set(node.key.value,scopeOf(node.value,modules));
 });
 for(const scope of modules.values())for(const init of scope.vars.values()){
  const table=init?.type==='CallExpression'&&init.arguments[0]?.type==='ArrayExpression'&&init.arguments[0],text=table&&source.slice(table.start,table.end);
  if(text&&text.includes('.APP_ROUTES')&&text.includes('.DASHBOARD_APP_ROUTES'))roots.push({table,scope});
 }
 if(roots.length!==1)throw Error('Expected one router, found '+roots.length);
 const seen=new Set(),found=walk(expand(roots[0].table,roots[0].scope,'root'),'',seen,new Map());
 // A literal path the walk never reached is a route table this file does not know.
 for(const scope of modules.values())visit(scope.fn.body,node=>{
  if(node.type==='ObjectProperty'&&keyName(node.key)==='path'&&node.value.type==='StringLiteral'&&!seen.has(node.value))throw Error('Route path outside the router: '+node.value.value);
 });
 return found;
}
// The only path literals in lazy chunks are the modern app's library tab records. Chunks may
// re-export main's tables (return a.ASYNC_USER_ROUTES) but must not define one (return r).
const strayRoutes=text=>[...text.matchAll(/(?<![\w$.])path:"[^"]*"(?!,type:[\w$.]+,views:\[)|\b[A-Z_]+_ROUTES:function\(\)\{return [\w$]+\}/g)].map(match=>match[0]);
// Read the native modern library views as well as the router. These are different
// pages behind one address, and counting only routes used to omit their last tabs.
function libraryTabsIn(source){
 const found=new Map();
 if(!source.includes('views:'))return found;
 visit(parser.parse(source,{sourceType:'script'}),node=>{
  if(node.type!=='ObjectExpression')return;
  const address=prop(node,'path'),views=prop(node,'views');
  if(!address||!views||!prop(node,'type'))return;
  assert.equal(address.type,'StringLiteral');assert.equal(views.type,'ArrayExpression');
  const tabs=views.elements.map((view,index)=>{
   assert.equal(view.type,'ObjectExpression');
   assert.equal(prop(view,'index')?.value,index,'native tab indices must remain explicit and ordered');
   const label=prop(view,'label');assert.equal(label?.type,'StringLiteral');return label.value;
  });
  assert(tabs.length);assert(!found.has('#'+address.value),'duplicate native library table');
  found.set('#'+address.value,tabs);
 });
 return found;
}
// Legacy library views live in native HTML panels rather than modern route tables.
function legacyPanelsIn(source){
 const found=new Map();if(!source.includes('pageTabContent'))return found;
 const {JSDOM}=require('../../tools/test-deps/node_modules/jsdom');
 visit(parser.parse(source,{sourceType:'script'}),node=>{
  if(node.type!=='StringLiteral'||!node.value.startsWith('<')||!node.value.includes('pageTabContent'))return;
  const dom=new JSDOM(node.value);
  try{
   const page=dom.window.document.querySelector('[data-role="page"]');assert(page?.id,'native panels require a named page');
   const panels=[...page.querySelectorAll('.pageTabContent')].map((panel,index)=>{assert.equal(panel.getAttribute('data-index'),String(index),'native panel indices must remain ordered');assert(panel.id);return panel.id;});
   assert(panels.length);assert.equal(new Set(panels).size,panels.length);assert(!found.has(page.id));found.set(page.id,panels);
  }finally{dom.window.close();}
 });
 return found;
}
function compare(version,found,routes){
 const expected=new Map(routes.filter(route=>route.versions.includes(version)).map(route=>[route.app+' '+route.route,route])),problems=[];
 for(const [key,route] of found){
  if(!expected.has(key))problems.push(version+': '+key+' is in the bundle but not in the fixture');
  else if(expected.get(key).to!==route.to)problems.push(version+': '+key+' redirects to '+route.to+', the fixture says '+expected.get(key).to);
 }
 for(const key of expected.keys())if(!found.has(key))problems.push(version+': '+key+' is in the fixture but not in the bundle');
 return problems;
}

const present=Object.keys(RUNTIMES).filter(version=>fs.existsSync(path.join(root,RUNTIMES[version],MAIN)));
test('routes in jellyfin-web '+(present.join(', ')||'(no runtime present)')+' match the fixture',()=>{
 assert(present.includes(PINNED),'Missing pinned Jellyfin 12.2 rig web files. Restore .test-results/rig-runtime-12.2; see docs/test-bootstrap.md.');
 const problems=[];
 for(const version of present){
  const directory=path.join(root,RUNTIMES[version]);
  problems.push(...compare(version,routesIn(fs.readFileSync(path.join(directory,MAIN),'utf8')),fixture.routes));
  for(const name of fs.readdirSync(directory))if(name.endsWith('.js')&&name!==MAIN)
   problems.push(...strayRoutes(fs.readFileSync(path.join(directory,name),'utf8')).map(stray=>version+': '+name+' declares '+stray));
 }
 assert.deepEqual(problems,[]);
});

test('every fixture entry names its app, versions, group, needs and phase',()=>{
 assert.deepEqual(fixture.versions,Object.keys(RUNTIMES));
 assert.equal(new Set(fixture.routes.map(route=>route.app+' '+route.route)).size,fixture.routes.length,'one entry per app and route');
 for(const route of fixture.routes){
  const name=route.app+' '+route.route;
  assert.match(route.route,/^#\//,name);assert(Object.hasOwn(fixture.apps,route.app),name);
  assert(route.versions.length&&route.versions.every(version=>fixture.versions.includes(version)),name);
  assert(Array.isArray(route.needs)&&route.needs.every(item=>typeof item==='string'&&item),name);
  assert(PHASES[route.group]?.includes(route.phase),name+' '+route.group+' '+route.phase);
  assert(route.to===undefined||route.group==='redirect',name+' only a redirect has a target');
 }
});

test('modern library tabs and probe addresses match every native view in '+present.join(', '),()=>{
 const inputs=new Set(require('../../tools/unit_inputs.cjs').collectInputs(root));
 const source=fs.readFileSync(path.join(root,'tools/real/probe-routes.js'),'utf8');
 const makeCases=require('node:vm').runInNewContext(source.slice(source.indexOf('const query ='),source.indexOf('/** Real IDs'))+
  source.slice(source.indexOf('function variants('),source.indexOf('const MEASURE ='))+'; buildCases',
  {ROUTES:fixture.routes,NO_CONTENT:'missing',NO_TUNER:'empty'});
 const c={views:{books:'books-id',boxsets:'boxsets-id',movies:'movies-id',tvshows:'tv-id',music:'music-id',homevideos:'homevideos-id',musicvideos:'musicvideos-id',playlists:'playlists-id'},mixed:'mixed-id'};
 const cases=makeCases(c).filter(e=>e.app==='modern');
 for(const version of present){
  const directory=path.join(root,RUNTIMES[version]),found=new Map();
  for(const name of fs.readdirSync(directory))if(name.endsWith('.js')){
   for(const [route,tabs] of libraryTabsIn(fs.readFileSync(path.join(directory,name),'utf8'))){
    assert(inputs.has(path.join(directory,name)),version+' native tab source must invalidate old gate results');
    assert(!found.has(route),version+' duplicate '+route);found.set(route,tabs);
   }
  }
  assert(found.size,'native library tables must be present');
  const expected=fixture.routes.filter(e=>e.app==='modern'&&e.versions.includes(version)&&e.tabs);
  assert.deepEqual([...found.keys()].sort(),expected.map(e=>e.route).sort(),version+' library routes');
  for(const [route,tabs] of found){
   assert.deepEqual(expected.find(e=>e.route===route).tabs,tabs,version+' '+route+' labels');
   const actual=cases.filter(e=>e.route===route);
   assert.equal(actual.length,tabs.length,version+' '+route+' probe view count');
   actual.forEach((entry,index)=>{
    assert.equal(entry.variant,'tab-'+index);
    const address=new URL(entry.address.slice(1),'https://fixture.invalid');
    assert.equal(address.pathname,route.slice(1));assert.equal(address.searchParams.get('tab'),String(index));
    if(route!=='#/livetv')assert(address.searchParams.get('topParentId')?.endsWith('-id'));
   });
  }
 }
});

test('the real route probe signs out only for selected signed-out routes',async t=>{
 const source=fs.readFileSync(path.join(root,'tools/real/probe-routes.js'),'utf8');
 const boundaries=/if \(!filter \|\| filter\.test\('modern-video-playing'\)\) await player\(page, device\);\s+save\(\);\s+\}\s+([\s\S]*?)\s+for \(const item of signedOut\)/g;
 const matches=[...source.matchAll(boundaries)];
 assert.equal(matches.length,1,'extract the actual terminal cleanup between video completion and signed-out visits');
 const AsyncFunction=Object.getPrototypeOf(async function(){}).constructor;
 const terminal=new AsyncFunction('page','kind','signedOut','logout',matches[0][1]);
 for(const kind of ['modern','legacy'])for(const count of [0,1]){
  await t.test(kind+' with '+count+' signed-out route',async()=>{
   const effects=[];
   const page={raw:{
    async evaluate(callback){
     effects.push(['evaluate']);
     return require('node:vm').runInNewContext('('+callback.toString()+')()',{
      document:{querySelector(selector){
       effects.push(['querySelector',selector]);
       return {click(){effects.push(['click']);}};
      }}
     });
    },
    async waitForSelector(selector,options){effects.push(['waitForSelector',selector,options]);}
   }};
   const logout=async(actual,options)=>{
    assert.equal(actual,page,'modern logout keeps the same owned page');
    effects.push(['logout',options]);
   };
   await terminal(page,kind,Array.from({length:count},()=>({when:'signed-out'})),logout);
   const expected=count===0?[]:kind==='modern'?[
    ['logout',{nativeOnly:true}]
   ]:[
    ['evaluate'],['querySelector','.btnLogout'],['click'],
    ['waitForSelector','#txtManualName, .btnManual',{state:'attached',timeout:15000}]
   ];
   assert.deepEqual(effects,expected,'only a selected signed-out visit requires native Sign Out');
  });
 }
});

test('photo viewer coverage reaches a populated album in both native layouts',()=>{
 const source=fs.readFileSync(path.join(root,'tools/real/probe-routes.js'),'utf8');
 const makeCases=require('node:vm').runInNewContext(source.slice(source.indexOf('const query ='),source.indexOf('/** Real IDs'))+source.slice(source.indexOf('function variants('),source.indexOf('const MEASURE ='))+'; buildCases',{ROUTES:fixture.routes,NO_CONTENT:'missing',NO_TUNER:'empty'});
 for(const app of ['modern','legacy']){
  const rows=makeCases({views:{},photo:'photo',photoParent:'photo-album',serverId:'server'}).filter(r=>r.app===app&&r.variant==='photo-viewer');
  assert.equal(rows.length,1,app+' photo viewer omitted');assert.equal(rows[0].address,'#/list?parentId=photo-album&serverId=server');
 }
});

test('audio queue and lyrics coverage includes populated playback in both native layouts',()=>{
 const source=fs.readFileSync(path.join(root,'tools/real/probe-routes.js'),'utf8');
 const makeCases=require('node:vm').runInNewContext(source.slice(source.indexOf('const query ='),source.indexOf('/** Real IDs'))+source.slice(source.indexOf('function variants('),source.indexOf('const MEASURE ='))+'; buildCases',{ROUTES:fixture.routes,NO_CONTENT:'missing',NO_TUNER:'empty'});
 for(const app of ['modern','legacy'])for(const route of ['#/queue','#/lyrics']){
  const rows=makeCases({views:{},album:'album',serverId:'server'}).filter(r=>r.app===app&&r.route===route);
  assert(rows.some(r=>r.variant==='nothing-playing'),app+' '+route+' lost the empty state');
  const playing=rows.find(r=>r.variant==='audio-playing');assert(playing,app+' '+route+' populated playback omitted');assert.equal(playing.address,'#/details?id=album&serverId=server');
 }
});

test('book reader coverage includes the native reader and contents dialog in both layouts',()=>{
 const source=fs.readFileSync(path.join(root,'tools/real/probe-routes.js'),'utf8');
 const makeCases=require('node:vm').runInNewContext(source.slice(source.indexOf('const query ='),source.indexOf('/** Real IDs'))+source.slice(source.indexOf('function variants('),source.indexOf('const MEASURE ='))+'; buildCases',{ROUTES:fixture.routes,NO_CONTENT:'missing',NO_TUNER:'empty'});
 for(const app of ['modern','legacy'])for(const variant of ['book-reader','book-contents']){
  const row=makeCases({views:{},book:'book-id',serverId:'server'}).find(r=>r.app===app&&r.variant===variant);
  assert(row,app+' '+variant+' omitted');assert.equal(row.address,'#/details?id=book-id&serverId=server');
 }
});

test('legacy route coverage retains every tab, search result and Details variant',()=>{
 const source=fs.readFileSync(path.join(root,'tools/real/probe-routes.js'),'utf8');
 const makeCases=require('node:vm').runInNewContext(source.slice(source.indexOf('const query ='),source.indexOf('/** Real IDs'))+source.slice(source.indexOf('function variants('),source.indexOf('const MEASURE ='))+'; buildCases',{ROUTES:fixture.routes,NO_CONTENT:'missing',NO_TUNER:'empty'});
 const c={views:{movies:'movies-id',tvshows:'tv-id',music:'music-id'},movie:'movie',series:'series',season:'season',episode:'episode',person:'person',album:'album',artist:'artist',song:'song',playlist:'playlist',collection:'collection',genre:'genre',studio:'studio',serverId:'server'};
 const cases=makeCases(c).filter(entry=>entry.app==='legacy');
 for(const [route,count] of Object.entries({'#/home':2,'#/movies':5,'#/tv':6,'#/music':7,'#/livetv':6,'#/details':12,'#/list':5,'#/search':2}))assert.equal(cases.filter(entry=>entry.route===route).length,count,route+' omitted native views');
 assert(cases.some(entry=>entry.name==='legacy-home-favorites'&&entry.address.includes('tab=1')));
 assert(cases.some(entry=>entry.name==='legacy-search-results'&&entry.address.includes('query=Fixture')));
 assert(cases.some(entry=>entry.name==='legacy-details-episode'&&entry.address.includes('id=episode')));
});

test('legacy panel inventory matches all native HTML views in '+present.join(', '),()=>{
 const inputs=new Set(require('../../tools/unit_inputs.cjs').collectInputs(root));
 for(const version of present){
  const directory=path.join(root,RUNTIMES[version]),found=new Map();
  for(const name of fs.readdirSync(directory).filter(name=>name.endsWith('.js'))){
   for(const [page,panels] of legacyPanelsIn(fs.readFileSync(path.join(directory,name),'utf8'))){assert(inputs.has(path.join(directory,name)));assert(!found.has(page));found.set(page,panels);}
  }
  const expected=fixture.routes.filter(entry=>entry.app==='legacy'&&entry.versions.includes(version)&&entry.panels);
  assert.deepEqual([...found.keys()].sort(),expected.map(entry=>entry.nativePage).sort());
  for(const entry of expected)assert.deepEqual(entry.panels,found.get(entry.nativePage),version+' '+entry.route);
 }
});
test('legacy panel parsing rejects missing, duplicate and reordered panel identities',()=>{
 const sample="var html='<div data-role=\"page\" id=\"native\"><div class=\"pageTabContent\" id=\"first\" data-index=\"0\"></div><div class=\"pageTabContent\" id=\"second\" data-index=\"1\"></div></div>';";
 assert.deepEqual([...legacyPanelsIn(sample)],[['native',['first','second']]]);
 assert.throws(()=>legacyPanelsIn(sample.replace('data-index="1"','data-index="3"')),/ordered/);
 assert.throws(()=>legacyPanelsIn(sample.replace('id="second"','id="first"')));
 assert.throws(()=>legacyPanelsIn(sample.replace('id="native"','')),/named page/);
});

test('native tab parsing rejects a reordered index or a label it cannot read',()=>{
 const sample='({path:"/movies",type:n.X.Movies,views:[{index:0,label:"Movies"},{index:1,label:"Playlists"}]})';
 assert.deepEqual([...libraryTabsIn(sample)],[['#/movies',['Movies','Playlists']]]);
 assert.throws(()=>libraryTabsIn(sample.replace('index:1','index:2')),/ordered/);
 assert.throws(()=>libraryTabsIn(sample.replace('label:"Playlists"','label:unknown')),/StringLiteral/);
});

const sample=(user='{path:"home"}',extra='')=>`!function(){var m={
1:function(e,t,n){var u=n(2),c=n(3),l=n(4),v=[{path:"start"}],h=[{path:"wizard",children:f([{index:!0,element:(0,r.jsx)(s.C5,{replace:!0,to:"start"})}],v.map(y.I),!1)}],E=(0,a.Ge)([{element:x,children:f(f([],T(S.A.modern?u.APP_ROUTES:c.APP_ROUTES),!1),T(l.DASHBOARD_APP_ROUTES),T(h),[{path:"!/*",Component:z}],!1)}])},
2:function(e,t,n){n.d(t,{APP_ROUTES:function(){return h}});var d=n(5),h=[{path:"/*",children:[{index:!0,element:(0,r.jsx)(i.C5,{replace:!0,to:"/home"})},{children:d.ASYNC_USER_ROUTES.map(a.G)},{path:"*",Component:p}]}]},
3:function(e,t,n){n.d(t,{APP_ROUTES:function(){return h}});var h=[{path:"/*",children:[${user}]}]},
4:function(e,t,n){n.d(t,{DASHBOARD_APP_ROUTES:function(){return b}});var g={Dashboard:"dashboard"},b=[{children:[{path:g.Dashboard,children:[{path:""},{path:"users/:userId"},{path:"plugins/catalog",element:(0,r.jsx)(o.C5,{replace:!0,to:"/dashboard/plugins"})}]}]}]},
5:function(e,t,n){n.d(t,{ASYNC_USER_ROUTES:function(){return i.ASYNC_USER_ROUTES}});var i=n(6)},
6:function(e,t,n){n.d(t,{ASYNC_USER_ROUTES:function(){return r}});var r=[{path:"search"}]}${extra}
}}();`;
test('the walk composes full addresses, apps and redirects from the router tree',()=>{
 const found=routesIn(sample());
 assert.deepEqual([...found.keys()].sort(),['dashboard #/dashboard','dashboard #/dashboard/plugins/catalog','dashboard #/dashboard/users/:userId','legacy #/home','modern #/','modern #/*','modern #/search','root #/!/*','wizard #/wizard','wizard #/wizard/start']);
 assert.equal(found.get('modern #/').to,'/home');assert.equal(found.get('wizard #/wizard').to,'/wizard/start');
 assert.equal(found.get('dashboard #/dashboard/plugins/catalog').to,'/dashboard/plugins');assert.equal(found.get('root #/!/*').to,undefined);
});
test('a tree the walk cannot read stops the test instead of hiding routes',()=>{
 assert.throws(()=>routesIn(sample('{path:window.route}')),/Unresolved route path/);
 assert.throws(()=>routesIn(sample('{path:"a",children:new Tree}')),/Unknown route expression NewExpression/);
 assert.throws(()=>routesIn(sample('{Component:p}')),/Route with no path/);
 assert.throws(()=>routesIn(sample('{path:"a",children:d.OTHER_ROUTES}')),/Unresolved route table/);
 assert.throws(()=>routesIn(sample().replace('S.A.modern?','S.A.beta?')),/Unknown route condition/);
 assert.throws(()=>routesIn(sample().replace('.DASHBOARD_APP_ROUTES),T(h)','.OTHER_ROUTES),T(h)')),/Expected one router/);
 assert.throws(()=>routesIn(sample(undefined,',\n7:function(e,t,n){var r=[{path:"secret"}]}')),/Route path outside the router: secret/);
});
test('a lazy chunk may hold library tab records but no route table',()=>{
 assert.deepEqual(strayRoutes('{path:"/movies",type:n.X.Movies,views:[{index:0}]}'),[]);
 assert.deepEqual(strayRoutes('[{path:"newpage",page:"newpage"}]'),['path:"newpage"']);
 assert.deepEqual(strayRoutes('u.d(S,{ASYNC_USER_ROUTES:function(){return C.ASYNC_USER_ROUTES}})'),[]);
 assert.deepEqual(strayRoutes('n.d(t,{LAZY_USER_ROUTES:function(){return r}})'),['LAZY_USER_ROUTES:function(){return r}']);
});
test('the comparison names both directions and a changed redirect, for that version only',()=>{
 const route=(address,versions,to)=>({app:'modern',route:address,versions,to});
 const found=new Map([['modern #/home',{}],['modern #/new',{}],['modern #/',{to:'/home'}]]);
 assert.deepEqual(compare('12.2',found,[route('#/home',['12.2']),route('#/gone',['12.2']),route('#/',['12.2'],'/other'),route('#/old',['12.0'])]),[
  '12.2: modern #/new is in the bundle but not in the fixture',
  '12.2: modern #/ redirects to /home, the fixture says /other',
  '12.2: modern #/gone is in the fixture but not in the bundle'
 ]);
});

const {test}=require('node:test'),assert=require('node:assert/strict');
const {runtime}=require('../../tools/dom_runtime.cjs');
function change(f,kind){if(kind==='user')f.setUser('other');else f.w.ApiClient={...f.client};}
for(const kind of ['user'])test('VF-0220 remembered title metadata cannot cross an immediate '+kind+' change before the monitor runs',async t=>{
 const f=await runtime(t),item={...f.movies[0],Id:'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',Name:'Previous account private title'};
 f.buildCard(item,'landscape');assert.equal(f.Items.get(item.Id),item);
 change(f,kind);assert.equal(f.Items.get(item.Id),undefined,'old metadata must be unavailable before any interval tick');
 const current={...f.movies[1],Id:'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',Name:'Current account title'};f.buildCard(current,'landscape');assert.equal(f.Items.get(current.Id),current);
});
for(const kind of ['user','client'])test('VF-0220 details cannot apply a previous actor cached title after an immediate '+kind+' change',async t=>{
 const f=await runtime(t),item={...f.movies[0],Id:'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',Name:'Previous account private title'};
 f.buildCard(item,'landscape');change(f,kind);
 const page=f.document.querySelector('#itemDetailPage'),ribbon=page.querySelector('.detailRibbon');
 f.Details.prepare(page,{id:item.Id});
 assert(!page._mqDetailItem,'the new actor has not received or authorized this cached title');assert.equal(page.querySelector('.detailRibbon'),ribbon);
});

test('remember retains native Map identity, insertion recency and its exact 2,000 item bound',async t=>{
 const f=await runtime(t),cache=f.Items;
 assert(cache instanceof f.w.Map);
 const oldest={Id:'aa'},next={Id:'bb'},newest={Id:'cc'},replaced={Id:'A-A'};
 assert.equal(cache.set(oldest.Id,oldest),cache);cache.set(next.Id,next);
 for(let i=0;i<1998;i++)cache.set('filler-'+i,{Id:'filler-'+i});
 assert.equal(cache.size,2000);
 assert.equal(cache.get(oldest.Id),oldest);
 assert.equal(f.remember(replaced),replaced);
 assert.equal(cache.get('aa'),replaced);
 assert.equal(cache.get('A-A'),undefined,'native reads are unmodified; callers normalize');
 cache.set(newest.Id,newest);
 assert.equal(cache.size,2000);
 assert.equal(cache.get(next.Id),undefined,'rewriting a known item refreshes its insertion position');
 assert.equal(cache.get('aa'),replaced);
 assert.equal(cache.get('cc'),newest);
});

test('remember accepts the exact native item and normalizes its numeric ID for shared state',async t=>{
 let item;
 const f=await runtime(t,{response:(route,query)=>{
  if(route==='Items'&&query.get('SearchTerm')==='numeric-cache-id')return {Items:[item]};
 }});
 item={...f.movies[0],Id:417,UserData:{IsFavorite:true}};
 const {Items:[native]}=await f.getJSON('Items',{userId:'viewer',SearchTerm:'numeric-cache-id'});
 const accept=f.UserState.accept,observed=[];
 f.UserState.accept=function (value){observed.push({receiver:this,value});return accept.call(this,value);};

 assert.equal(native,item);
 assert.equal(f.remember(native),native);
 assert.equal(observed.length,1);
 assert.equal(observed[0].receiver,f.UserState);
 assert.equal(observed[0].value,native);
 assert.equal(native.Id,417);
 assert.equal(f.Items.get('417'),native);
 assert.equal(f.UserState.read({Id:'417'}).IsFavorite,true);
});

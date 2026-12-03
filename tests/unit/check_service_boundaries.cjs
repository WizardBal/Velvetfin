const {test}=require('node:test'),assert=require('node:assert/strict');
const {runtime}=require('../../tools/dom_runtime.cjs');

// B.2 explicitly calls these names near misses. They are TV Series here, so a
// Movie-only filter cannot conceal a service-name classification error.
// proves: VF-0382
for(const studio of ['Peacock Theatre','Hulu Japan'])test('VF-0382 TV network near miss stays in Other: '+studio,async t=>{
 const f=await runtime(t);const show={...f.series[0],Id:'near-miss',Studios:[{Name:studio}]};
 f.Data.allServiceTitles=async()=>[show];f.Services.cache=null;
 const groups=await f.Services.groups();
 assert.deepEqual(Array.from(groups,group=>group.key),['networks']);
 assert.equal(groups[0].name,'Other');assert.equal(groups[0].shows[0].Id,show.Id);
 const placeholder=f.el('div');f.document.body.append(placeholder);f.Services.render(placeholder,groups,'bar');await f.flush();
 assert(f.document.querySelector('.mqh-services .mqh-chip').textContent.startsWith('Other'));
});

// proves: VF-0292, VF-0293, VF-0381
for(const [studio,key]of [[' peacock ','peacock'],['HULU','hulu']])test('VF-0292 VF-0381 exact TV service remains correctly classified: '+studio,async t=>{
 const f=await runtime(t);for(const show of f.series)show.Studios=[];
 const show=f.series[0],movie=f.movies[0];show.Studios=[{Name:studio}];movie.Studios=[{Name:studio}];f.Data.allServiceTitles=async()=>[show,movie];
 f.Services.cache=null;const groups=await f.Services.groups();
 assert.deepEqual(Array.from(groups,group=>group.key),[key]);assert.deepEqual(Array.from(groups[0].shows,item=>item.Id),[show.Id,movie.Id]);
});

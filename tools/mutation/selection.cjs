/* Select every baseline test which actually covers this mutant. */
function selectTests(entries,active,fingerprint){
 const files=[],names=[];
 for(const {file,coverage} of entries){
  if(coverage.source_fingerprint!==fingerprint)throw Error('Baseline mutation coverage belongs to another instrumented source snapshot: '+file);
  const all=Object.entries(coverage.tests||{});
  const selected=(coverage.static||[]).includes(active)?all.map(([name])=>name):all.filter(([,ids])=>ids.includes(active)).map(([name])=>name);
  if(selected.length){files.push(file);names.push(...selected);}
 }
 return {files,names:[...new Set(names)]};
}
module.exports={selectTests};

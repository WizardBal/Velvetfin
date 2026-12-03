/* PNG decoding from the pinned Playwright distribution; no browser or network. */
'use strict';
const fs=require('node:fs'),path=require('node:path');
const {PNG}=require(path.join(__dirname,'test-deps/node_modules/playwright-core/lib/utilsBundle.js'));
const decoded=new Map();
function load(file){if(decoded.has(file)){const value=decoded.get(file);decoded.delete(file);decoded.set(file,value);return value;}const value=PNG.sync.read(fs.readFileSync(file));decoded.set(file,value);if(decoded.size>8)decoded.delete(decoded.keys().next().value);return value;}
function compare(current,baseline,diffPath){
 const a=load(current),b=load(baseline);
 if(a.width!==b.width||a.height!==b.height)return{equal:false,width:a.width,height:a.height,baselineWidth:b.width,baselineHeight:b.height,reason:'image dimensions changed'};
 const diff=new PNG({width:a.width,height:a.height});let changed=0;
 for(let i=0;i<a.data.length;i+=4){const different=[0,1,2,3].some(channel=>Math.abs(a.data[i+channel]-b.data[i+channel])>8);if(different)changed++;diff.data[i]=different?255:Math.round((a.data[i]+a.data[i+1]+a.data[i+2])/6);diff.data[i+1]=different?0:diff.data[i];diff.data[i+2]=diff.data[i+1];diff.data[i+3]=255;}
 const ratio=changed/(a.width*a.height);if(changed&&diffPath)fs.writeFileSync(diffPath,PNG.sync.write(diff));
 return{equal:ratio<=0.001,width:a.width,height:a.height,changedPixels:changed,pixels:a.width*a.height,changedRatio:ratio,channelTolerance:8,maxChangedRatio:0.001};
}
module.exports={compare,PNG};
if(require.main===module){const rows=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));const results=rows.map(row=>({...row,result:compare(row.current,row.baseline,row.diff)}));fs.writeFileSync(process.argv[3],JSON.stringify(results,null,2)+'\n');}

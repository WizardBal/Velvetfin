// Fixture transport data is derived from the production schema; regression
// assertions independently require the documented limits and labels.
const fs=require('node:fs'),path=require('node:path');
const source=fs.readFileSync(path.resolve(__dirname,'../plugin/src/Jellyfin.Plugin.Velvetfin/Configuration/SettingsSchema.cs'),'utf8');
const ranges=Object.fromEntries([...source.matchAll(/\["(\w+)"\]\s*=\s*new\((\d+),\s*(\d+)\)/g)].map(([,key,min,max])=>[key,{min:Number(min),max:Number(max)}]));
const heroChoices=[...source.matchAll(/new HeroChoice\("(\w+)", "([^"]+)", (true|false)\)/g)].map(([,key,label,unwatchedOnly])=>({key,label,unwatchedOnly:unwatchedOnly==='true'}));
module.exports={ranges,heroChoices};

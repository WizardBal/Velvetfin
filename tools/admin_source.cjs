const fs=require('node:fs'),path=require('node:path');
const file=path.resolve(__dirname,'../plugin/src/Jellyfin.Plugin.Velvetfin/Configuration/configPage.html');
function source(){const html=fs.readFileSync(file,'utf8'),match=/<script type="text\/javascript">([\s\S]*?)<\/script>/.exec(html);if(!match)throw Error('Dashboard script missing');const prefix=html.slice(0,match.index+match[0].indexOf('>')+1).replace(/[^\r\n]/g,' ');return prefix+match[1];}
module.exports={file,source};

'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');const {sleep}=require('./playwright');
async function control(action){const run=process.env.VELVETFIN_RIG_RUN;if(!run)throw new Error('owned rig control directory missing');const nonce=crypto.randomUUID();fs.writeFileSync(path.join(run,'control-request.json'),JSON.stringify({nonce,action}));const deadline=Date.now()+90000;while(Date.now()<deadline){let result;try{result=JSON.parse(fs.readFileSync(path.join(run,'control-response.json'),'utf8'));}catch{}if(result?.nonce===nonce){if(!result.passed)throw new Error(result.error||'owned server control failed');return result;}await sleep(100);}throw new Error('owned server control timeout: '+action);}
module.exports={control};

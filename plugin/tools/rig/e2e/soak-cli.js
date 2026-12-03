'use strict';
const {runSoak}=require('./soak');
const arg=(key,fallback)=>{const i=process.argv.indexOf('--'+key);return i<0?fallback:process.argv[i+1];};
runSoak({base:arg('base'),user:arg('user'),password:arg('password'),hours:Number(arg('soak-hours','8')),output:arg('output'),pidFile:arg('pid-file'),identityFile:arg('identity-file')}).then(result=>{console.log(JSON.stringify({passed:result.passed,elapsedMs:result.elapsedMs,advances:result.advances,gaps:result.gaps}));process.exitCode=result.passed?0:1;}).catch(error=>{console.error(error.stack||error);process.exitCode=1;});

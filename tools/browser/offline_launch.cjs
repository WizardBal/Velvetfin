/* Consumed before Playwright loads: native Firefox background policy is process
 * startup state, outside page routing. Hash both policy and this loader. */
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {spawnSync}=require('node:child_process');
const root=path.resolve(__dirname,'../..'),relative='plugin/tools/rig/e2e/firefox-offline-policies.json',policyPath=path.join(root,relative);
const policyBytes=fs.readFileSync(policyPath),policy=JSON.parse(policyBytes.toString('utf8'));
if(policy.policies?.DisableAppUpdate!==true||policy.policies?.DisableTelemetry!==true||policy.policies?.DisableFirefoxStudies!==true)throw Error('Firefox offline startup policy is incomplete');
const update=new URL(policy.policies.AppUpdateURL);if(update.hostname!=='127.0.0.1')throw Error('Firefox update fallback must remain loopback');
process.env.PLAYWRIGHT_FIREFOX_POLICIES_JSON=policyPath;
const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');

function runBrowserTool(script, args) {
 const python = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
 const result = spawnSync(python, ['-B', script, ...args], {cwd: root, encoding: 'utf8'});
 if (result.error || result.status !== 0) throw result.error || Error(result.stderr || result.stdout || 'Browser tool failed: ' + script);
}

function prepareBrowserFixtures(directory) {
 runBrowserTool('tools/build_browser_tests.py', ['--output', directory]);
}

function bindBrowserReport(engine, suite) {
 runBrowserTool('tools/browser/boundaries_receipt.py', [engine, suite]);
}

function failureTraceDirectory(root, configured=process.env.VELVETFIN_BROWSER_TRACE_DIR){
 if(!configured)return undefined;
 const relative=path.relative(root,path.resolve(root,configured)).replaceAll(path.sep,'/');
 if(!relative.startsWith('.test-results/'))throw Error('Browser traces must stay inside repository .test-results');
 return require('../test_assets.cjs').confinedPath(root,relative);
}

async function traceFailures(context,target,run){
 if(!target)return run();
 try{await context.tracing.start({screenshots:true,snapshots:true});}
 catch(error){
  console.error('Could not start browser trace: '+error.message);
  return run();
 }
 let failed=true;
 try{
  const result=await run();
  failed=result===false;
  return result;
 }finally{
  try{await context.tracing.stop(failed?{path:target}:undefined);}
  catch(traceError){console.error('Could not save browser failure trace: '+traceError.message);}
 }
}

module.exports={policyPath,prepareBrowserFixtures,bindBrowserReport,failureTraceDirectory,traceFailures,hashes:{[relative]:sha(policyBytes),'tools/browser/offline_launch.cjs':sha(fs.readFileSync(__filename))}};

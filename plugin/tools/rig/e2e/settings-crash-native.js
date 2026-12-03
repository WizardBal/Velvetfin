'use strict';
// External native observer: no plugin hook or settings endpoint is installed.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const { execFileSync, spawn } = require('node:child_process');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const arg = (name, fallback) => {
 const index = process.argv.indexOf('--' + name);
 return index < 0 ? fallback : process.argv[index + 1];
};
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));
function observerScript(platform) {
 if (platform === 'win32') return 'settings_native_crash_observer.py';
 assert.equal(platform, 'linux', 'settings recovery requires native Windows or Linux');
 return 'settings_posix_crash_observer.py';
}
function checkRestart(result, observer, originalPid, platform) {
 assert.equal(result.passed,true,JSON.stringify(result));
 assert.equal(result.oldProcess.pid,originalPid);
 if (platform === 'win32') {
  assert.equal(result.oldProcess.creationFileTime,observer.processBefore.creationFileTime);
  assert.equal(result.oldProcess.exited,true);
 } else {
  assert.ok(Number.isSafeInteger(observer.startTicks) && observer.startTicks > 0);
  assert.equal(result.oldProcess.startTicks,observer.startTicks);
  assert.equal(result.oldProcess.returncode,-9);
  assert.notEqual(result.newProcess.pid,originalPid);
  assert.ok(result.newProcess.startTicks > observer.startTicks);
 }
}
async function waitFor(file, predicate, timeout, child) {
 const deadline = Date.now() + timeout;
 while (Date.now() < deadline) {
  let value;
  try { value = readJson(file); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (value && predicate(value)) return value;
  if (child && child.exitCode !== null) throw new Error('Native observer exited while waiting for ' + path.basename(file) + '; inspect its result.json blocker');
  await delay(50);
 }
 throw new Error('Native diagnostic timed out waiting for ' + path.basename(file));
}
async function main() {
 assert.ok(process.env.VELVETFIN_RIG_RUN, 'disposable owned rig directory is required');
 const root = fs.realpathSync(path.resolve(process.env.VELVETFIN_RIG_RUN));
 const base = new URL(arg('base'));
 const summary = readJson(path.join(root, 'run-summary.json'));
 const repository = path.resolve(__dirname, '../../../..');
 const disposable = path.join(repository, '.test-results', 'settings-native-temp', 'velvetfin-rig');
 assert.equal(base.protocol, 'http:');
 assert.equal(base.hostname, '127.0.0.1');
 assert.equal(base.username + base.password + base.search + base.hash, '');
 assert.equal(root, fs.realpathSync(summary.runDirectory));
 assert.equal(summary.listenerOwnership.passed, true);
 assert.equal(Number(base.port), summary.port);
 const relative = path.relative(disposable, root);
 assert.ok(relative && !relative.startsWith('..') && !path.isAbsolute(relative));
 const boundary = arg('boundary', process.env.VELVETFIN_NATIVE_SETTINGS_BOUNDARY || 'truncated');
 assert.ok(['prepared', 'truncated', 'written-unflushed', 'flushed'].includes(boundary), 'unsupported native boundary');
 const target = path.join(root, 'plugins', 'configurations', 'Jellyfin.Plugin.Velvetfin.xml');
 assert.equal(fs.existsSync(target + '.save-journal'), false, 'baseline has a pending transaction');
 const people = readJson(path.join(root, 'people.json')).users;
 const baseAuth = 'MediaBrowser Client="VelvetfinRig", Device="rig", DeviceId="settings-crash", Version="1.0"';
 const localFetch = (url, options = {}) => fetch(url, { ...options, redirect: 'error', signal: options.signal || AbortSignal.timeout(30000) });
 const authRes = await localFetch(new URL('Users/AuthenticateByName', base), {method:'POST', headers:{'Content-Type':'application/json', Authorization:baseAuth}, body:JSON.stringify({Username:people.admin.Name,Pw:people.admin.Password})});
 assert.equal(authRes.ok, true); const auth = await authRes.json();
 const headers = {'Content-Type':'application/json', Authorization:baseAuth + `, Token="${auth.AccessToken}"`};
 const api = new URL('Plugins/7ec9b8b8-51c5-4462-bad0-63ba142c905e/Configuration', base);
 const get = await localFetch(api, {headers}); assert.equal(get.ok,true); const config = await get.json();
 config.HeroTag = 'crash-baseline'; config.AccentColor = '#123456';
 const initial = await localFetch(api,{method:'POST',headers,body:JSON.stringify(config)}); assert.equal(initial.ok,true);
 const before = fs.readFileSync(target); fs.writeFileSync(path.join(root,'settings-crash-before.xml'),before);
 assert.equal(fs.existsSync(target + '.save-journal'), false, 'baseline save did not finish journal cleanup');
 const changed = {...config, HeroTag: 'native-crash-intended', AccentColor:'#abcdef'};
 const payload = JSON.stringify(changed);
 const nonce = crypto.randomUUID();
 const output = path.join(root, 'settings-native-observer-' + nonce);
 const observerSource = path.join(repository, 'tools', 'rig', observerScript(process.platform));
 const command = [observerSource, '--run', root, '--pid', String(summary.pid), '--nonce', nonce, '--output', output, '--boundary', boundary];
 const python = arg('python', process.env.PYTHON || 'python');
 const posix = process.platform === 'linux';
 if (posix) command.push('--host', process.env.VELVETFIN_NATIVE_SETTINGS_PLATFORM || 'linux');
 const snapshot = phase => {
  if (posix) execFileSync(python,[...command,'--snapshot',phase],{timeout:15000});
 };
 const cdb = process.platform === 'win32' && arg('cdb', process.env.VELVETFIN_NATIVE_SETTINGS_CDB);
 if (cdb) command.push('--cdb', path.resolve(cdb));
 const observer = spawn(python, command, {windowsHide:true, stdio:['ignore','pipe','pipe']});
 let spawnError = null;
 observer.on('error', error => { spawnError = error; });
 let observerLog = '';
 observer.stdout.on('data', data => { observerLog += data; });
 observer.stderr.on('data', data => { observerLog += data; });
 const exit = new Promise(resolve => { observer.once('close', code => resolve(code)); observer.once('error', () => resolve(-1)); });
 const result = {schemaVersion:3, diagnosticOnly:true, releaseEligible:false, passed:false, boundary,
  scope:'disposable native Jellyfin settings save, startup recovery and retry at an externally observed syscall boundary',
  runtime:summary.runtimeVersion, dll:summary.pluginDllSha256, observerDirectory:path.basename(output),
  sourceSha256:sha(fs.readFileSync(__filename)), observerSourceSha256:sha(fs.readFileSync(observerSource)),
  beforeBytes:before.length, beforeSha256:sha(before), payloadBytes:Buffer.byteLength(payload), payloadSha256:sha(payload),
  pending:['physical Linux/TrueNAS storage and ACL behavior', 'power loss', 'mid-syscall partial write', 'interrupted native startup recovery']};
 try {
  await waitFor(path.join(output,'ready.json'), value => value.breakpointsInstalled === true, 30000, observer);
  if (spawnError) throw spawnError;
  result.sentAt = Date.now();
  const pending = localFetch(api,{method:'POST',headers,body:payload,signal:AbortSignal.timeout(60000)})
   .then(res=>({status:res.status,at:Date.now()}),error=>({error:String(error),at:Date.now()}));
  const paused = await waitFor(path.join(output,'boundary.json'), value => value.nonce === nonce,60000,observer);
  assert.equal(paused.pid,summary.pid);
  assert.equal(paused.boundary,boundary);
  // Enter the owner's restart branch while native threads remain stopped.
  // Its authenticated stop intent authorizes the observer's pinned-handle kill.
  result.restartRequestedAt = Date.now();
  fs.writeFileSync(path.join(root,'control-request.json'),JSON.stringify({nonce,action:'restart'}));
  const code = await exit;
  result.observer = readJson(path.join(output,'result.json'));
  result.save = await pending;
  assert.equal(code,0, result.observer.blocker || 'native observer did not succeed');
  assert.equal(result.observer.passed,true);
  assert.equal(result.observer.boundaryObserved,true);
  assert.equal(result.observer.killedWhileStopped,true);
  assert.equal(result.observer.priorSha256,sha(before));
  assert.equal(result.observer.dllSha256,summary.pluginDllSha256);
  assert.ok(result.observer.observedAt >= result.sentAt, 'observer paused before the requested save');
  assert.ok(result.save.error && result.save.at >= result.observer.stopIntent.stopRequestedAt, 'request did not fail during native termination');
  result.control = await waitFor(path.join(root,'control-response.json'), value => value.nonce === nonce,90000);
  checkRestart(result.control,result.observer,summary.pid,process.platform);
  const after = fs.readFileSync(target); fs.writeFileSync(path.join(root,'settings-crash-after.xml'),after);
  snapshot('recovered');
  const intended = fs.readFileSync(path.join(output,'intended.xml'));
  const intendedSurvived = ['written-unflushed','flushed'].includes(boundary);
  assert.deepEqual(after,intendedSurvived ? intended : before,'native restart did not recover the exact old/new transaction bytes');
  assert.equal(fs.existsSync(target + '.save-journal'),false,'native startup retained the recovery journal');
  const recovered = await localFetch(api,{headers}); assert.equal(recovered.ok,true);
  const values = await recovered.json();
  assert.equal(values.HeroTag,intendedSurvived ? changed.HeroTag : config.HeroTag);
  assert.equal(values.AccentColor,intendedSurvived ? changed.AccentColor : config.AccentColor);
  result.afterBytes=after.length; result.afterSha256=sha(after);
  result.recoveredValues={heroTag:values.HeroTag,accentColor:values.AccentColor};
  result.journalRemoved=true;

  // Retry a rolled-back write. If the first write survived, make a distinct save.
  const retryPayload=intendedSurvived?JSON.stringify({...changed,HeroTag:'native-crash-follow-up',AccentColor:'#654321'}):payload;
  fs.writeFileSync(path.join(root,'settings-crash-retry-request.json'),retryPayload);
  const retry=result.retry={sentAt:Date.now(),payloadSha256:sha(retryPayload)};
  const saved=await localFetch(api,{method:'POST',headers,body:retryPayload});
  retry.postStatus=saved.status;retry.responseAt=Date.now();
  assert.equal(saved.ok,true,'native server could not save settings after restart');
  const readback=await localFetch(api,{headers}),body=Buffer.from(await readback.arrayBuffer());
  retry.readbackStatus=readback.status;retry.readbackAt=Date.now();retry.readbackSha256=sha(body);
  fs.writeFileSync(path.join(root,'settings-crash-retry-readback.json'),body);
  assert.equal(readback.status,200);
  assert.deepEqual(JSON.parse(body),JSON.parse(retryPayload),'native server did not read back the exact retried settings');
  const final=fs.readFileSync(target);
  snapshot('retry');
  fs.writeFileSync(path.join(root,'settings-crash-retry-final.xml'),final);
  const expected=intendedSurvived?Buffer.from(intended.toString('utf8')
   .replace('<HeroTag>native-crash-intended</HeroTag>','<HeroTag>native-crash-follow-up</HeroTag>')
   .replace('<AccentColor>#abcdef</AccentColor>','<AccentColor>#654321</AccentColor>')):intended;
  assert.notDeepEqual(final,after,'native retry left the recovered bytes unchanged');
  assert.deepEqual(final,expected,'native retry did not persist the exact expected configuration bytes');
  retry.finalBytes=final.length;retry.finalSha256=sha(final);retry.journalRemoved=!fs.existsSync(target+'.save-journal');
  assert.equal(retry.journalRemoved,true,'native settings retry left an active journal');
  // proves: VF-0364
  result.passed=true;
 } catch (error) {
  result.blocker=String(error);
  try { result.observer=readJson(path.join(output,'result.json')); } catch {}
  throw error;
 } finally {
  // Never force-kill an attached debugger: debugger exit can kill its debuggee.
  // The bounded observer owns detach/cleanup and retains precise blockers.
  fs.writeFileSync(path.join(root,'settings-crash-observer.log'),observerLog);
  fs.writeFileSync(path.join(root,'settings-crash-source.js'),fs.readFileSync(__filename));
  if (process.platform === 'linux') fs.copyFileSync(observerSource,path.join(root,'posix-observer.py'));
  fs.writeFileSync(path.join(root,'settings-crash-request.json'),payload);
  fs.writeFileSync(path.join(root,'settings-crash-diagnostic.json'),JSON.stringify(result,null,2)+'\n');
  console.log(JSON.stringify(result,null,2));
 }
}
module.exports = {observerScript, checkRestart};
if (require.main === module) main().catch(error=>{console.error(error);process.exitCode=1;});

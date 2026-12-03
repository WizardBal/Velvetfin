'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const tools = path.resolve(__dirname, '../../tools');
const detailsBrowserCases = ['chromium', 'firefox', 'webkit']
 .map(engine => 'F05 ' + engine + ' desktop and phone retain metadata Details, native playback and optout');
const { confinedPath, resultPath } = require('../../tools/test_assets.cjs');
const results = resultPath('');
fs.mkdirSync(results, { recursive: true });
const work = fs.mkdtempSync(confinedPath(results, 'test-preflight-'));
test.after(() => fs.rmSync(confinedPath(results, path.basename(work)), { recursive: true, force: true }));
const { inspect, requireSetup } = require('../../tools/test_preflight.cjs');
test('the compact boot checks require the installed compiler before the unit runner starts', () => {
 const root = fs.mkdtempSync(path.join(work, 'case-'));
 const { collectInputs } = require('../../tools/unit_inputs.cjs');
 const sourceFixture = path.join(root, 'tools/check_source_fixture.cjs');
 const compiler = ['node_modules/esbuild/package.json', 'node_modules/esbuild/lib/main.js'].map(file => path.join(root, file));
 const inputs = collectInputs(root, [sourceFixture]);
 assert(compiler.every(file => inputs.includes(file)), 'the boot fixture must bind the installed compiler inputs');
 const issues = inspect(root, compiler);
 assert.equal(issues.length, 1);
 assert.match(issues[0], /Missing test dependencies: .*esbuild.*bootstrap\.ps1/);
 assert.throws(() => requireSetup(root, compiler), { code: 'SETUP_INCOMPLETE' });
 for (const file of compiler) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, 'fixture');
 }
 assert.deepEqual(inspect(root, compiler), []);
 assert(compiler.every(file => !collectInputs(root, []).includes(file)));
});
test('missing and partial setup identifies dependencies and exact runtime inputs', () => {
 const root = fs.mkdtempSync(path.join(work, 'case-'));
 const dep = path.join(root, 'tools/test-deps/node_modules/playwright/index.js');
 const runtime = path.join(root, '.test-results/rig-runtime-12.2/jellyfin-web/main.jellyfin.bundle.js');
 let issues = inspect(root, [dep, runtime]);
 assert.equal(issues.length, 2);
 assert.match(issues[0], /bootstrap\.ps1/);
 assert.match(issues[1], /main\.jellyfin\.bundle\.js/);
 fs.mkdirSync(path.dirname(dep), { recursive: true }); fs.writeFileSync(dep, 'module.exports = {}');
 issues = inspect(root, [dep, runtime]);
 assert.equal(issues.length, 1); assert.match(issues[0], /rig-runtime-12\.2/);
 assert.throws(() => requireSetup(root, [dep, runtime]), error => error.code === 'SETUP_INCOMPLETE');
});
test('seeded settlement requires the native Login and reconnect scripts it executes', () => {
 const root = fs.mkdtempSync(path.join(work, 'case-'));
 const { collectInputs } = require('../../tools/unit_inputs.cjs');
 const suite = path.join(root, 'tests/unit/check_sequence_settlement.cjs');
 const web = path.join(root, '.test-results/rig-runtime-12.2/jellyfin-web');
 const fixtures = [
  'main.jellyfin.bundle.js', 'node_modules.@jellyfin.sdk.bundle.js',
  'session-login-index-html.748f2ea433c30fd200a8.chunk.js', 'session-login.6addd55f3321bb7b4f28.chunk.js',
  '4113.d72f956477d42e4f9e3f.chunk.js', '47472.73de9f0f9c4dd7c901a4.chunk.js'
 ].map(name => path.join(web, name));
 const inputs = collectInputs(root, [suite]);
 assert.deepEqual(fixtures.filter(file => !inputs.includes(file)), [], 'all six executed web assets must enter the receipt');
 assert.throws(() => requireSetup(root, inputs.filter(file => path.dirname(file) === web)), { code: 'SETUP_INCOMPLETE' });
 assert(fixtures.every(file => !collectInputs(root, []).includes(file)));
});
test('the card-scale fixture binds the shipped Details stylesheet', () => {
 const root = fs.mkdtempSync(path.join(work, 'case-'));
 const { collectInputs } = require('../../tools/unit_inputs.cjs');
 const suite = path.join(root, 'tools/check_card_size_scale.cjs');
 const file = path.join(root, 'plugin/src/Jellyfin.Plugin.Velvetfin/Assets/details.css');
 assert(collectInputs(root, [suite]).includes(file), 'scale evidence binds the Details bytes it executes');
});
test('missing browser identifies the engine even with installed Playwright', t => {
 const root = fs.mkdtempSync(path.join(work, 'case-'));
 const previous = process.env.PLAYWRIGHT_BROWSERS_PATH;
 t.after(() => { if (previous === undefined) delete process.env.PLAYWRIGHT_BROWSERS_PATH; else process.env.PLAYWRIGHT_BROWSERS_PATH = previous; });
 const dep = path.join(root, 'tools/test-deps/node_modules/playwright/index.js');
 fs.mkdirSync(path.dirname(dep), { recursive: true });
 fs.writeFileSync(dep, "module.exports={chromium:{executablePath:()=>require('node:path').join(process.env.PLAYWRIGHT_BROWSERS_PATH,'missing')}}");
 assert.match(inspect(root, [dep], ['chromium']).join('\n'), /Missing Playwright chromium browser/);
});
test('fresh unit setup names missing inventory directories before reading them', () => {
 const { spawnSync } = require('node:child_process');
 const root = fs.mkdtempSync(path.join(work, 'case-'));
 const files = ['bootstrap-check.cjs', 'check_all.cjs', 'unit_inputs.cjs', 'unit-inputs.json',
  'test_preflight.cjs', 'browser/f14-search-inputs.cjs'];
 for (const name of files) {
  const target = path.join(root, 'tools', name);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.copyFileSync(path.join(tools, name), target);
 }
 const canonical=path.join(root,'tests/unit/run.cjs');
 fs.mkdirSync(path.dirname(canonical),{recursive:true});
 fs.copyFileSync(path.join(__dirname, 'run.cjs'),canonical);
 for (const name of ['check_f14_search_gate.cjs', 'check_admin_look.cjs']) fs.writeFileSync(path.join(root, 'tools', name), 'throw Error("test should not start");');
 const run = script => spawnSync(process.execPath, [path.join(root, 'tools', script)], { cwd: root, encoding: 'utf8' });
 const bootstrap = run('bootstrap-check.cjs');
 assert.equal(fs.existsSync(path.join(root, '.test-results')), false, 'bootstrap inspection never creates output');
 const unit = run('check_all.cjs');
 for (const result of [bootstrap, unit]) {
  assert.equal(result.status, 2, result.stderr);
  assert.match(result.stderr, /Test setup incomplete/);
  assert.match(result.stderr, /Missing test dependencies.*playwright.*playwright-core/);
  assert.match(result.stderr, /rig-runtime-12\.2/);
  assert.match(result.stderr, /rig-runtime-12\.3/);
  assert.match(result.stderr, /VELVETFIN_RIG_FIXTURES/);
  assert.doesNotMatch(result.stderr, /ENOENT/);
 }
 const output = path.join(root, '.test-results');
 const verification = JSON.parse(fs.readFileSync(path.join(output, 'unit-verification.json'), 'utf8'));
 assert.equal(verification.passed, false);
 assert.equal(verification.setupIncomplete, true);
 assert.deepEqual(verification.tests, []);
 assert.equal(fs.existsSync(path.join(output, 'unit-tests.log')), false);

 for (const name of ['playwright', 'playwright-core']) fs.mkdirSync(path.join(root, 'tools', 'test-deps', 'node_modules', name), { recursive: true });
 const search = path.join(output, 'rig-runtime-12.3', 'jellyfin', 'jellyfin-web');
 fs.mkdirSync(search, { recursive: true });
 fs.mkdirSync(path.join(output, 'rig-runtime-12.2', 'jellyfin-web'), { recursive: true });
 for (const file of ['main.jellyfin.fixture.css', 'search.one.css', 'search.two.css']) fs.writeFileSync(path.join(search, file), '');
 const ambiguous = run('bootstrap-check.cjs');
 assert.equal(ambiguous.status, 2);
 assert.match(ambiguous.stderr, /Expected exactly one retained search\.\*\.css/);
 assert.doesNotMatch(ambiguous.stderr, /Test setup incomplete/);

 fs.unlinkSync(path.join(search, 'search.two.css'));
 fs.writeFileSync(path.join(search, 'search.fixture.chunk.js'), '');
 const incomplete = run('check_all.cjs');
 assert.equal(incomplete.status, 2, incomplete.stderr);
 assert.match(incomplete.stderr, /Missing gate inputs.*Jellyfin\.Plugin\.Velvetfin\.csproj/);
 assert.doesNotMatch(incomplete.stderr, /ENOENT/);
});
const browserEntries = ['tests/browser/run.cjs', 'tools/run_browser_matrix.cjs'];
function copyBrowserGate(root) {
 const files = [...browserEntries, 'tools/test_preflight.cjs', 'tools/browser_gate_lock.cjs'];
 for (const file of files) {
  const target = path.join(root, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.copyFileSync(path.resolve(__dirname, '../..', file), target);
 }
}

test('both browser entry points replace a seeded green receipt when setup is incomplete', () => {
 const { spawnSync } = require('node:child_process');
 const root = fs.mkdtempSync(path.join(work, 'case-'));
 copyBrowserGate(root);
 const dep = path.join(root, 'tools/test-deps/node_modules');
 for (const file of ['playwright/index.js','playwright-core/index.js','playwright-core/package.json','playwright-core/browsers.json','playwright-core/lib/bootstrap.js','playwright-core/lib/coreBundle.js','playwright-core/lib/utilsBundle.js']) {
  const target = path.join(dep, file); fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, 'stub');
 }
 const receipt = path.join(root, '.test-results/browser-verification.json');
 fs.mkdirSync(path.dirname(receipt), { recursive: true });
 for (const entry of browserEntries) {
  fs.writeFileSync(receipt, JSON.stringify({ passed: true, old: true }));
  const result = spawnSync(process.execPath, [path.join(root, entry)], { cwd: root, encoding: 'utf8' });
  assert.equal(result.status, 2, result.stderr);
  const actual = JSON.parse(fs.readFileSync(receipt, 'utf8'));
  assert.equal(actual.passed, false); assert.equal(actual.old, undefined);
  assert.match(actual.errors.join('\n'), /webcomponents\.js/);
  assert.match(actual.errors.join('\n'), /bootstrap\.ps1/);
 }
});

test('browser receipts reject runner or fixture manifest changes after the matrix starts', () => {
 const { spawnSync } = require('node:child_process');
 const sourceRoot = path.resolve(__dirname, '../..');
 const { collectInputs } = require('../../tools/unit_inputs.cjs');
 assert(collectInputs(sourceRoot, [__filename]).includes(path.join(sourceRoot, browserEntries[0])),
  'the unit receipt must bind the browser runner copied by this test');
 const root = fs.mkdtempSync(path.join(work, 'case-'));
 copyBrowserGate(root);
 const write = (file, source) => {
  const target = path.join(root, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, source);
 };
 write('package.json', '{"type":"commonjs"}');
 write('tools/test_preflight.cjs', 'exports.requireSetup = () => {};');
 write('tools/test-deps/package.json', '{}');
 write('tools/test-deps/package-lock.json', '{}');
 write('tools/build_browser_tests.py', `
  const fs = require('node:fs'), path = require('node:path');
  const directory = process.argv[3];
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(path.join(directory, 'manifest.json'), JSON.stringify({ 'tools/build_browser_tests.py': 'a'.repeat(64) }));
 `);
 write('tools/browser/offline_launch.cjs', `
  exports.hashes = {};
  exports.failureTraceDirectory = () => undefined;
  exports.traceFailures = async (context, trace, run) => run();
 `);
 write('tools/test-deps/node_modules/playwright/index.js', `
  const page = {
   on() {}, exposeBinding() {}, addInitScript() {}, goto() {}, waitForFunction() {}, screenshot() {},
   locator: () => ({ click() {}, textContent: () => 'PASS: 48 scenarios, 48 checks, 0 failures', allTextContents: () => [] }),
   evaluate: () => Array.from({ length: 48 }, (_, index) => ({
    scenario: { index }, outcome: { ok: true, results: [{ ok: true, message: 'fixture assertion' }] },
   })),
  };
  const engine = { launch: async () => ({ newContext: async () => ({ route() {}, newPage: () => page }), close() {} }) };
  module.exports = { chromium: engine, firefox: engine, webkit: engine };
 `);
 write('tools/browser/preview-regressions.cjs', `
  exports.run = () => {
   const change = process.env.VELVETFIN_CHANGE_BROWSER_INPUT;
   const fs = require('node:fs');
   if (change === 'runner') {
    fs.appendFileSync('tests/browser/run.cjs', '\\n// Edited after the matrix ran\\n');
   }
   if (change === 'manifest') {
    const replacement = { 'tools/build_browser_tests.py': 'b'.repeat(64) };
    fs.writeFileSync('.test-results/browser/manifest.json', JSON.stringify(replacement));
   }
   return { passed: true, hashes: {}, errors: [], tests: [] };
  };
  exports.runScripts = () => ({ passed: true, errors: [], tests: [] });
 `);
 for (const change of ['', 'runner', 'manifest']) {
  const result = spawnSync(process.execPath, [path.join(root, browserEntries[1])], {
   cwd: root, encoding: 'utf8', timeout: 10000,
   env: { ...process.env, PYTHON: process.execPath, VELVETFIN_CHANGE_BROWSER_INPUT: change },
  });
  const receipt = JSON.parse(fs.readFileSync(path.join(root, '.test-results/browser-verification.json'), 'utf8'));
  assert.equal(receipt.engines.length, 3, result.stderr);
  assert(receipt.engines.every(engine => engine.passed), result.stderr);
  assert.equal(receipt.passed, !change, 'the receipt must describe the runner and fixtures used by the matrix');
  assert.equal(result.status, change ? 1 : 0, result.stderr);
  assert.equal(receipt.hashes['tools/build_browser_tests.py'], 'a'.repeat(64));
  if (change === 'runner') assert.match(receipt.results.join('\n'), /Inputs changed during browser verification: tests\/browser\/run\.cjs/);
  if (change === 'manifest') assert.match(receipt.results.join('\n'), /Browser matrix fixture manifest changed during verification/);
 }
});

test('a standalone browser timeout retains the last child diagnostics', t => {
 const childProcess = require('node:child_process');
 const spawnSync = childProcess.spawnSync;
 const entry = require.resolve('../../tools/browser/preview-regressions.cjs');
 const child = path.join(work, 'timed-out-browser-script.cjs');
 fs.writeFileSync(child, String.raw`
  const fs = require('node:fs');
  fs.writeSync(1, 'First-paint check completed\n');
  fs.writeSync(2, 'Waiting for the next browser\n');
  setInterval(() => {}, 30000);
 `);
 t.mock.method(childProcess, 'spawnSync', (exe, args, options) => spawnSync(exe, args, { ...options, timeout: 1500 }));
 t.after(() => { delete require.cache[entry]; });
 const { runScripts, hashInputs } = require(entry);
 const result = runScripts(hashInputs(), [child]);
 assert.equal(result.passed, false);
 assert.equal(result.tests.length, 1);
 assert.equal(result.tests[0].passed, false);
 assert.match(result.errors[0], /ETIMEDOUT/);
 assert.match(result.errors[0], /First-paint check completed/);
 assert.match(result.errors[0], /Waiting for the next browser/);
});

test('unit evidence binds the first-paint suite alongside its compatibility entry', () => {
 const { collectInputs } = require('../../tools/unit_inputs.cjs');
 const root = path.resolve(tools, '..');
 const inputs = collectInputs(root, [__filename]);
 assert(inputs.includes(path.join(root, 'tests/browser/boot-home-first-paint.cjs')), 'bind the owning browser suite');
 assert(inputs.includes(path.join(root, 'tools/browser/boot-home-first-paint.cjs')), 'bind the compatibility entry');
});

test('the Details browser gate requires one executed case per engine', t => {
 const { spawnSync } = require('node:child_process');
 const entry = require.resolve('../../tools/browser/preview-regressions.cjs');
 const suite = 'tests/browser/f05-details-gate.cjs';
 const child = path.join(work, 'details-browser-report.cjs');
 t.mock.method(require('node:child_process'), 'spawnSync', (exe, args, options) =>
  spawnSync(exe, args.map(arg => arg === suite ? child : arg), options));
 t.after(() => { delete require.cache[entry]; });
 const { hashInputs, runScripts } = require(entry);
 const hashes = hashInputs();
 function run(names, firstOptions = {}) {
  const declarations = names.map((name, index) =>
   `test(${JSON.stringify(name)}, ${JSON.stringify(index === 0 ? firstOptions : {})}, () => {});`);
  fs.writeFileSync(child, ['const { test } = require("node:test");', ...declarations].join('\n'));
  return runScripts(hashes, [suite]);
 }
 const missing = run(detailsBrowserCases.slice(0, 2));
 assert.equal(missing.passed, false);
 assert.match(missing.errors.join('\n'), /Missing F-05 Details cases: F05 webkit/);
 const duplicate = run([...detailsBrowserCases, detailsBrowserCases[0]]);
 assert.equal(duplicate.passed, false);
 assert.match(duplicate.errors.join('\n'), /Duplicate F-05 Details cases: F05 chromium/);
 for (const disposition of ['skip', 'todo']) {
  const incomplete = run(detailsBrowserCases, { [disposition]: true });
  assert.equal(incomplete.passed, false);
  assert.match(incomplete.errors.join('\n'), /F-05 Details cases failed, skipped or marked todo/);
 }
 const complete = run(detailsBrowserCases);
 assert.equal(complete.passed, true, complete.errors.join('\n'));
 assert.deepEqual(complete.tests.map(result => result.name),
  detailsBrowserCases.map(name => 'F-05 Details ' + name));
});

test('the Details browser supplement rejects a native stylesheet changed during the run', t => {
 const root = path.resolve(tools, '..');
 const entry = require.resolve('../../tools/browser/preview-regressions.cjs');
 const { nativeRuntime } = require('../../tools/browser/f14-search-inputs.cjs');
 const nativeStyles = ['itemDetails.c8609767f06ba1b9d6a9.css', '49275.667e823ce6c9b896cd5b.css']
  .map(name => nativeRuntime + '/' + name);
 const changedPath = path.join(root, nativeStyles[0]);
 const readFile = fs.readFileSync;
 let changed = false;
 t.mock.method(fs, 'readFileSync', (file, ...args) => {
  if (changed && file === changedPath) return Buffer.from('/* changed native Details stylesheet */');
  return readFile(file, ...args);
 });
 t.mock.method(require('node:child_process'), 'spawnSync', () => {
  changed = true;
  const tests = detailsBrowserCases.map(name => ({ name, passed: true }));
  return { status: 0, stdout: JSON.stringify({ passed: true, tests }) };
 });
 t.after(() => { delete require.cache[entry]; });
 const { hashInputs, runScripts } = require(entry);
 const hashes = hashInputs();
 for (const file of [...nativeStyles, 'tools/real/probe-routes.js',
  'tools/fixtures/jellyfin/episode-card.html', 'plugin/src/Jellyfin.Plugin.Velvetfin/Assets/boot.js']) {
  assert.match(hashes[file] || '', /^[0-9a-f]{64}$/, 'bind the executed Details input ' + file);
 }
 const { collectInputs } = require('../../tools/unit_inputs.cjs');
 const unitInputs = collectInputs(root, [__filename]);
 for (const file of nativeStyles) assert(unitInputs.includes(path.join(root, file)), 'bind the unit test input ' + file);
 const result = runScripts(hashes, ['tests/browser/f05-details-gate.cjs']);
 assert.equal(result.passed, false);
 assert.deepEqual(result.errors, ['Browser script inputs changed during the run: ' + nativeStyles[0]]);
});

test('the browser gate requires each named Home first-paint check to run', t => {
 const childProcess = require('node:child_process');
 const spawnSync = childProcess.spawnSync;
 const entry = require.resolve('../../tools/browser/preview-regressions.cjs');
 const script = 'tests/browser/boot-home-first-paint.cjs';
 const compatibilityEntry = 'tools/browser/boot-home-first-paint.cjs';
 const child = path.join(work, 'first-paint-report-fixture.cjs');
 const realSuite = fs.readFileSync(path.resolve(tools, '..', script), 'utf8');
 const cases = [...realSuite.matchAll(/test\(engine \+ ': ([^']+)'/g)].map(match => match[1]);
 const names = ['chromium', 'firefox', 'webkit'].flatMap(engine => cases.map(name => engine + ': ' + name));
 assert.equal(names.length, 18);
 t.mock.method(childProcess, 'spawnSync', (exe, args, options) =>
  spawnSync(exe, args.map(arg => arg === script || arg === compatibilityEntry ? child : arg), options));
 t.after(() => { delete require.cache[entry]; });
 const { hashInputs, runScripts } = require(entry);
 const hashes = hashInputs();
 assert(Object.hasOwn(hashes, script));
 assert(Object.hasOwn(hashes, compatibilityEntry));
 function run(status, suite = script) {
  const declarations = names.filter((_, index) => status !== 'missing' || index !== 0)
   .map((name, index) => `test(${JSON.stringify(name)}, { skip: ${status === 'skipped' && index === 0} }, () => {});`);
  fs.writeFileSync(child, ['const { test } = require("node:test");', ...declarations].join('\n'));
  return runScripts(hashes, [suite]);
 }
 const skipped = run('skipped');
 assert.equal(skipped.passed, false);
 assert.match(skipped.errors.join('\n'), /failed, skipped or marked todo/);
 const missing = run('missing');
 assert.equal(missing.passed, false);
 assert.match(missing.errors.join('\n'), /Missing Home first-paint cases: chromium/);
 const complete = run('complete');
 assert.equal(complete.passed, true, complete.errors.join('\n'));
 assert.equal(complete.tests.length, 18);
 assert.deepEqual(run('complete', compatibilityEntry).tests.map(test => test.name), complete.tests.map(test => test.name));
});

test('the Home heading browser gate requires heading and row-track results', t => {
 const root = path.resolve(tools, '..');
 const entry = require.resolve('../../tools/browser/preview-regressions.cjs');
 const suite = 'tests/browser/home-heading-layout.cjs';
 const name = 'home heading keeps title and chevron together at mobile and desktop sizes';
 const track = 'mobile Home confines painting to the clipped tracks without changing scroll geometry';
 let report;
 t.mock.method(require('node:child_process'), 'spawnSync', () =>
  ({ status: 0, stdout: JSON.stringify(report) }));
 t.after(() => { delete require.cache[entry]; });
 const { hashInputs, runScripts } = require(entry);
 const hashes = hashInputs();
 assert.match(hashes[suite] || '', /^[0-9a-f]{64}$/);
 const { collectInputs } = require('../../tools/unit_inputs.cjs');
 assert(collectInputs(root, [__filename]).includes(path.join(root, suite)));
 report = { passed: false, tests: [] };
 const missing = runScripts(hashes, [suite]);
 assert.equal(missing.passed, false);
 assert.match(missing.errors.join('\n'), /Missing Home heading cases: home heading keeps title and chevron together/);
 report = { passed: false, tests: [{ name, passed: false, skipped: true }] };
 const skipped = runScripts(hashes, [suite]);
 assert.equal(skipped.passed, false);
 assert.match(skipped.errors.join('\n'), /Home heading cases failed, skipped or marked todo/);
 report = { passed: true, tests: [{ name, passed: true }] };
 const missingTrack = runScripts(hashes, [suite]);
 assert.equal(missingTrack.passed, false);
 assert.match(missingTrack.errors.join('\n'), /Missing Home heading cases: mobile Home confines painting/);
 report = { passed: true, tests: [{ name, passed: true }, { name: track, passed: true }] };
 const complete = runScripts(hashes, [suite]);
 assert.equal(complete.passed, true, complete.errors.join('\n'));
 assert.deepEqual(complete.tests.map(result => result.name), [name, track].map(value => 'Home heading ' + value));
});

test('the browser supplement requires each action accessibility result', t => {
 const entry = require.resolve('../../tools/browser/preview-regressions.cjs');
 const suite = 'tests/browser/action-accessibility.cjs';
 const featured = 'Featured pause and resume have no pressed state';
 const watched = 'Mark as watched and unwatched have no pressed state';
 const axe = 'Featured and watched actions pass the offline axe scan';
 let names = [featured, axe];
 t.mock.method(require('node:child_process'), 'spawnSync', () => ({
  status: 0, stdout: JSON.stringify({ passed: true, tests: names.map(name => ({ name, passed: true })) }),
 }));
 delete require.cache[entry];
 t.after(() => { delete require.cache[entry]; });
 const { hashInputs, runScripts } = require(entry);
 const hashes = hashInputs();
 const incomplete = runScripts(hashes, [suite]);
 assert.equal(incomplete.passed, false);
 assert(incomplete.errors.includes('Missing Action accessibility cases: ' + watched));
 names = [featured, watched, axe];
 const complete = runScripts(hashes, [suite]);
 assert.equal(complete.passed, true, complete.errors.join('\n'));
 assert.deepEqual(complete.tests.map(result => result.name), names.map(name => 'Action accessibility ' + name));
});

test('canonical lock contention leaves the active receipt and lock untouched', () => {
 const { spawnSync } = require('node:child_process');
 const root = fs.mkdtempSync(path.join(work, 'case-'));
 copyBrowserGate(root);
 const output = path.join(root, '.test-results'); fs.mkdirSync(output);
 const lock = path.join(output, 'browser-gate.lock'), receipt = path.join(output, 'browser-verification.json');
 fs.writeFileSync(lock, 'active owner'); fs.writeFileSync(receipt, '{"passed":true,"owner":"active"}');
 const result = spawnSync(process.execPath, [path.join(root, browserEntries[0])], { cwd: root, encoding: 'utf8' });
 assert.notEqual(result.status, 0); assert.equal(fs.readFileSync(lock, 'utf8'), 'active owner');
 assert.equal(fs.readFileSync(receipt, 'utf8'), '{"passed":true,"owner":"active"}');
});
test('lock cleanup refuses a replacement and propagates close and unlink failures', () => {
 const { release } = require('../../tools/browser_gate_lock.cjs');
 const identity = { ino: 1n, dev: 2n, birthtimeNs: 3n, isSymbolicLink: () => false };
 for (const failure of ['replacement', 'close', 'unlink']) {
  let removed = false;
  const io = {
   lstatSync: () => failure === 'replacement' ? { ...identity, ino: 4n } : identity,
   closeSync: () => { if (failure === 'close') throw Error('close failed'); },
   unlinkSync: () => { if (failure === 'unlink') throw Error('unlink failed'); removed = true; }
  };
  assert.throws(() => release(1, 'lock', identity, io), /replaced|failed/);
  assert.equal(removed, false);
 }
});
test('browser lock release failure leaves a failed receipt and retains the lock', () => {
 const { spawnSync } = require('node:child_process');
 const root = fs.mkdtempSync(path.join(work, 'case-'));
 copyBrowserGate(root);
 const shim = path.join(root, 'fail-unlink.cjs');
 fs.writeFileSync(shim, "const fs=require('node:fs');const original=fs.unlinkSync;fs.unlinkSync=function(p,...args){if(String(p).endsWith('browser-gate.lock'))throw Error('forced unlink failure');return original.call(this,p,...args)};");
 const result = spawnSync(process.execPath, ['--require', shim, path.join(root, browserEntries[1])], { cwd: root, encoding: 'utf8' });
 assert.equal(result.status, 1, result.stderr);
 const receipt = JSON.parse(fs.readFileSync(path.join(root, '.test-results/browser-verification.json'), 'utf8'));
 assert.equal(receipt.passed, false); assert.match(receipt.errors.join('\n'), /lock release failed.*forced unlink failure/);
 assert.equal(fs.existsSync(path.join(root, '.test-results/browser-gate.lock')), true);
});
test('a replaced lock and newer receipt stay owned by the newer run', () => {
 const { release } = require('../../tools/browser_gate_lock.cjs');
 const root = fs.mkdtempSync(path.join(work, 'case-'));
 const receipt = path.join(root, 'receipt.json'), lock = path.join(root, 'lock');
 fs.writeFileSync(receipt, JSON.stringify({ run: 'new', passed: true })); fs.writeFileSync(lock, 'new lock');
 const oldIdentity = { ino: -1n, dev: -1n, birthtimeNs: -1n };
 assert.throws(() => release(-1, lock, oldIdentity), error => error.code === 'LOCK_REPLACED');
 assert.equal(JSON.parse(fs.readFileSync(receipt, 'utf8')).run, 'new');
 assert.equal(fs.readFileSync(lock, 'utf8'), 'new lock');
});

test('failed Chromium fixtures retain replayable traces and successful fixtures leave none', async t => {
 const root = path.resolve(__dirname, '../..');
 const output = fs.mkdtempSync(path.join(work, 'trace-'));
 const previous = process.env.PLAYWRIGHT_BROWSERS_PATH;
 process.env.PLAYWRIGHT_BROWSERS_PATH = path.join(root, '.test-results/playwright-browsers');
 t.after(() => {
  if (previous === undefined) delete process.env.PLAYWRIGHT_BROWSERS_PATH;
  else process.env.PLAYWRIGHT_BROWSERS_PATH = previous;
 });
 const { failureTraceDirectory, traceFailures } = require('../../tools/browser/offline_launch.cjs');
 assert.equal(failureTraceDirectory(root, ''), undefined);
 assert.equal(failureTraceDirectory(root, path.relative(root, output)), output);
 assert.throws(() => failureTraceDirectory(root, 'tools'), /inside repository \.test-results/);
 const { chromium } = require('../../tools/test-deps/node_modules/playwright');
 const { utils: { ZipFile } } = require('../../tools/test-deps/node_modules/playwright-core/lib/coreBundle');
 const browser = await chromium.launch({ headless: true });
 try {
  const failure = Error('intentional fixture failure after click');
  for (const outcome of ['throw', 'reported', 'pass']) {
   const context = await browser.newContext();
   const target = path.join(output, outcome, 'trace.zip');
   try {
    const result = traceFailures(context, target, async () => {
     const page = await context.newPage();
     await page.route('**/*', route => route.fulfill({ contentType: 'text/html',
      body: '<button onclick="this.textContent=\'Clicked\'">Trace target</button>' }));
     await page.goto('https://trace-fixture.invalid/');
     const button = page.getByRole('button', { name: 'Trace target' });
     await button.click();
     assert.equal(await page.getByRole('button').textContent(), 'Clicked');
     if (outcome === 'throw') throw failure;
     return outcome === 'pass';
    });
    if (outcome === 'throw') await assert.rejects(result, error => error === failure);
    else assert.equal(await result, outcome === 'pass');
   } finally { await context.close(); }
   if (outcome === 'pass') {
    assert.equal(fs.existsSync(path.dirname(target)), false);
    continue;
   }
   const archive = new ZipFile(target);
   try {
    const entries = await archive.entries();
    const trace = entries.find(entry => entry.endsWith('.trace'));
    assert(trace, 'saved archive contains Playwright trace events');
    const events = (await archive.read(trace)).toString('utf8').trim().split('\n').map(line => JSON.parse(line));
    assert(events.some(event => event.type === 'before' && event.method === 'goto' && event.params?.url === 'https://trace-fixture.invalid/'), 'trace starts before navigation');
    assert(events.some(event => event.type === 'before' && event.method === 'click' && event.params?.selector?.includes('Trace target')), 'trace contains the completed fixture interaction');
    assert(events.some(event => event.type === 'frame-snapshot' && event.snapshot?.html), 'trace contains a DOM snapshot');
   } finally { archive.close(); }
  }
 } finally { await browser.close(); }
});

test('trace capture errors preserve the actual browser fixture verdict', async t => {
 const { traceFailures } = require('../../tools/browser/offline_launch.cjs');
 const diagnostic = t.mock.method(console, 'error', () => {});
 const failure = Error('fixture failed');
 for (const phase of ['start', 'stop']) {
  const context = { tracing: { start: async () => {}, stop: async () => {} } };
  context.tracing[phase] = async () => { throw Error(phase + ' failed'); };
  assert.equal(await traceFailures(context, 'trace.zip', async () => true), true);
  assert.equal(await traceFailures(context, 'trace.zip', async () => false), false);
  await assert.rejects(traceFailures(context, 'trace.zip', async () => { throw failure; }), error => error === failure);
 }
 assert.equal(diagnostic.mock.callCount(), 6);
});

test('the browser supplement requires every current RTL case on each engine', () => {
 const inventory = require('../../tools/browser/preview-inventory.cjs');
 const newCases = [
  'native card tag probe reads the release row',
  'production card block placement uses logical edges',
  'production card dimensions use logical sizes',
  'production card title and progress use logical inline edges',
  'Home track padding follows the layout and scrolling stays horizontal',
  'Featured dot artwork uses centered logical inline offsets',
 ];
 assert.equal(inventory.f11Expected?.length, 48);
 for (const engine of ['chromium', 'firefox', 'webkit']) {
  for (const name of newCases) assert(inventory.f11Expected.includes(`${engine}: ${name}`));
 }
 const passed = name => ({ name, passed: true });
 const report = { passed: true, tests: inventory.f11Expected.map(passed) };
 const rtl = inventory.f11Results(report);
 assert.equal(rtl.passed, true);
 assert.equal(inventory.f11Results({ ...report, tests: report.tests.slice(1) }).passed, false);
 assert.equal(inventory.f11Results({ ...report, tests: [report.tests[1], ...report.tests.slice(1)] }).passed, false);
 assert.equal(inventory.f11Results({ ...report, tests: [{ ...report.tests[0], skipped: true }, ...report.tests.slice(1)] }).passed, false);

 const tests = [
  ...inventory.refreshExpected.map(name => passed('F-01 ' + name)),
  ...inventory.f04Expected.map(name => passed('F-04 ' + name)),
  ...inventory.touchResults({ passed: true, tests: inventory.touchExpected.map(passed) }).tests,
  ...inventory.searchExpected.map(name => passed('F-14 ' + name)),
  ...Array.from({ length: 15 }, (_, index) => passed(`other supplemental check ${index}`)),
  ...rtl.tests,
 ];
 assert.equal(inventory.completeSupplement({ passed: true, tests }), true);
 tests[tests.length - 1] = passed('F-11 unrelated passing test');
 assert.equal(inventory.completeSupplement({ passed: true, tests }), false);
});

for (const phase of ['context', 'page']) test('the return-to-preview fixture closes its browser after ' + phase + ' setup fails', async () => {
 const { exercise } = require('../browser/home-preview-return.cjs');
 const fault = new Error(phase + ' setup failed');
 let closed = 0;
 const browser = {
  async newContext() {
   if (phase === 'context') throw fault;
   return {
    async newPage() { throw fault; },
    async close() { throw new Error('context close failed'); },
   };
  },
  async close() { closed++; },
 };
 await assert.rejects(exercise('chromium', false, { chromium: { launch: async () => browser } }), fault);
 assert.equal(closed, 1, 'the browser owns cleanup after ' + phase + ' setup fails');
});

for (const phase of ['context', 'page']) test('the RTL fixture owns browser cleanup after ' + phase + ' setup fails', async () => {
 const { setup } = require('../browser/rtl-diagnostic.cjs');
 const fault = new Error(phase + ' setup failed');
 const cleanup = [];
 let closed = 0;
 const browser = {
  async newContext() {
   if (phase === 'context') throw fault;
   return { async newPage() { throw fault; } };
  },
  async close() { closed++; },
 };
 const engines = { chromium: { launch: async () => browser } };
 await assert.rejects(setup({ after: close => cleanup.push(close) }, 'chromium', 'rtl', engines), fault);
 for (const close of cleanup) await close();
 assert.equal(closed, 1);
});

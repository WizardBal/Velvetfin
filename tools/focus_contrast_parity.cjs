/* Run independently or through the server gate: node tools/focus_contrast_parity.cjs [--no-build]
   The normal Release harness is built by default; --no-build uses the caller's fresh Release build. */
'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { setup } = require('./test_support.cjs');
const { cases, verify, liftOn } = require('./focus_contrast_cases.cjs');
const root = path.resolve(__dirname, '..'), inputs = cases();
if (process.argv.includes('--authoritative')) {
    assert.equal(require('./test_assets.cjs').subject().kind, 'authoritative-assets', 'The server gate requires the shipped browser assets');
}
const args = ['run', '--project', path.join(root, 'plugin/harness/Harness.csproj'), '-c', 'Release'];
if (process.argv.includes('--no-build')) args.push('--no-build');
args.push('--', '--focus-tokens');
const run = spawnSync('dotnet', args, { cwd: root, encoding: 'utf8', input: JSON.stringify(inputs.map(look => ({ AccentColor: look.accent, Background: look.background }))), maxBuffer: 16 * 1024 * 1024, timeout: 120000 });
assert.ifError(run.error);
assert.equal(run.status, 0, run.stdout + run.stderr);
// dotnet run can print build diagnostics before the one JSON line.
const json = run.stdout.split(/\r?\n/).find(line => line.startsWith('[{'));
assert(json, 'server token probe must return JSON: ' + run.stdout + run.stderr);
const server = JSON.parse(json), { Look } = setup();
assert.equal(server.length, inputs.length);
for (let i = 0; i < inputs.length; i++) {
    const browser = Look.tokens(inputs[i]);
    verify(inputs[i], server[i]);
    verify(inputs[i], browser);
    assert.equal(browser['--mq-focus-rgb'], server[i]['--mq-focus-rgb'], JSON.stringify(inputs[i]));
    assert.equal(browser['--mq-accent-text-rgb'], server[i]['--mq-accent-text-rgb'], JSON.stringify(inputs[i]));
}
console.log('C-02: actual server/browser focus-token parity and >=3:1 page/raised/glass contrast passed for ' + inputs.length + ' accent/background combinations');

// Unsupported light palettes cannot reach 3:1 by lightening a light accent.
// Compare the actual helper's defensive terminal result without claiming a
// contrast guarantee for surfaces that are not offered by the product.
const extremeArgs = args.slice(0, -1).concat('--focus-extreme-tokens');
const extremeRun = spawnSync('dotnet', extremeArgs, { cwd: root, encoding: 'utf8', maxBuffer: 1024 * 1024, timeout: 120000 });
assert.ifError(extremeRun.error);
assert.equal(extremeRun.status, 0, extremeRun.stdout + extremeRun.stderr);
const extremeJson = extremeRun.stdout.split(/\r?\n/).find(line => line.startsWith('[{'));
assert(extremeJson, 'server extreme-color probe must return JSON: ' + extremeRun.stdout + extremeRun.stderr);
const extremes = JSON.parse(extremeJson);
assert.equal(extremes.length, 3);
for (const sample of extremes) {
    const before = JSON.stringify([sample.accent, sample.background, sample.raised]);
    const browserFocus = liftOn('velvetfin.js')(sample.accent, sample.background, sample.raised, 3).split(' ').map(Number);
    assert.deepEqual(sample.focus, [255, 255, 255], 'unsupported light surfaces use the bounded white fallback');
    assert.deepEqual(browserFocus, sample.focus, 'server/browser extreme fallback parity');
    assert(sample.inputsUnchanged, 'server helper must preserve input arrays');
    assert.equal(JSON.stringify([sample.accent, sample.background, sample.raised]), before, 'browser helper must preserve input arrays');
}
console.log('C-02: actual server/browser fallback parity and input preservation passed for ' + extremes.length + ' unsupported light-surface cases (no 3:1 guarantee claimed)');

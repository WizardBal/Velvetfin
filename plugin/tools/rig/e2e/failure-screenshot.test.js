'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { retainFailureScreenshot } = require('./failure-screenshot');

test('failed trials retain a screenshot even when normal result saving is disabled', async () => {
  const paths = [];
  const page = { screenshot: async path => paths.push(path) };
  await retainFailureScreenshot(page, { kind: 'lifecycle-assertion' }, 'trial.png');
  assert.deepEqual(paths, ['trial.png']);
  await retainFailureScreenshot(page, null, 'success.png');
  assert.deepEqual(paths, ['trial.png']);
});

test('an unavailable screenshot does not replace the original trial failure', async () => {
  const result = await retainFailureScreenshot({ screenshot: async () => { throw Error('closed'); } }, { kind: 'action-or-invariant' }, 'trial.png');
  assert.equal(result.saved, false);
  assert.match(result.error, /closed/);
  assert.equal((await retainFailureScreenshot(null, { kind: 'setup' }, 'trial.png')).saved, false);
});

test('lifecycle trials request distinct screenshots even with normal saving disabled', () => {
  const lifecycle = fs.readFileSync(path.join(__dirname, 'lifecycle-cli.js'), 'utf8');
  const program = fs.readFileSync(path.join(__dirname, 'program.js'), 'utf8');
  assert.match(lifecycle, /runSequence\(runner,seed,steps,false,\{lifecycle:true,screenshotPath\}\)/);
  assert.match(lifecycle, /lifecycle-seed-\$\{seed\}-\$\{label\}-\$\{receipt\.replays\.length\}\.png/);
  assert.match(program, /record\.screenshot\s*=\s*await retainFailureScreenshot\(page,failure\|\|setupFailure,options\.screenshotPath/);
  assert.doesNotMatch(program, /if\(page&&failure&&save\)await page\.screenshot/);
});

test('runSequence retains a failure screenshot when save is false', async () => {
  const source = fs.readFileSync(path.join(__dirname, 'program.js'), 'utf8');
  const body = source.slice(source.indexOf('async function runSequence('), source.indexOf('\nasync function security()'));
  const captured = [];
  const page = { screenshot: async target => captured.push(target), requests: [], preferenceReads: [], console: [], exceptions: [], context: { close: async () => {} } };
  const sandbox = {
    random: () => () => 0, Date, path, output: 'unused', retainFailureScreenshot,
    newSession: async () => ({ page, state: { faults: { events: [] } } }),
    perform: async () => { throw Error('application failure'); },
    require: name => {
      assert.equal(name, './sequence-settlement');
      return { settle: async () => ({}) };
    },
  };
  const runSequence = vm.runInNewContext(`(${body.trim()})`, sandbox);
  const result = await runSequence({}, 7, [{ action: 'home' }], false, { screenshotPath: 'trial.png' });
  assert.equal(result.failure.kind, 'action-or-invariant');
  assert.equal(result.screenshot.saved, true);
  assert.deepEqual(captured, ['trial.png']);
});

test('the shared fault campaign retains a failed original and advances without minimization', async () => {
  const source = fs.readFileSync(path.join(__dirname, 'program.js'), 'utf8');
  const check = source.slice(source.indexOf('async function check('), source.indexOf('\nasync function home('));
  const loop = source.slice(source.indexOf("  if(['all','faults'].includes(lane)){"),
    source.indexOf('\n }finally{await browser.close();}'));
  const receipt = source.slice(source.indexOf(' const passed=records.length>0'), source.indexOf('\n}\nif(require.main===module)'));
  for (const shared of [true, false]) {
    const saved = new Map(), trials = [], process = { env: {} }, records = [];
    let minimized = 0, closed = 0;
    const write = (name, value) => saved.set(name, JSON.parse(JSON.stringify(value)));
    const sandbox = {
      Date, path, records, write, process, assert, lane: 'faults', layout: 'desktop', engine: 'chromium',
      base: 'http://127.0.0.1:8197/', output: 'captured', console: { log() {} },
      crypto: require('node:crypto'), sequenceFailures: require('./sequence-failures'),
      fs: { readFileSync(file) {
        return file === 'identity.json' ? JSON.stringify({ faultSharedMembership: { sharedId: 'shared-movie' } }) :
          Buffer.from(JSON.stringify(saved.get(path.basename(file))));
      } },
      arg: (name, fallback) => ({ 'identity-file': shared ? 'identity.json' : undefined, seeds: '2', 'seed-start': '1' })[name] ?? fallback,
      api() {}, authFixture() {},
      require: name => {
        assert.equal(name, './fuzz-state');
        return { capture: async () => ({ original: true }), restore: async () => ({ restored: true }) };
      },
      launch: async () => ({ close: async () => { closed++; } }),
      sequence: seed => [{ action: 'home', value: seed }],
      runSequence: async (_runner, seed, steps, save, options) => {
        trials.push({ seed, save, options });
        return { seed, steps, faults: [], passed: seed !== 1, settlement: { complete: true },
          rawDiagnostics: { requests: [{ nativeRequestId: 'original-' + seed }] },
          sharedBrowseWitness: { status: 'passed' },
          ...(seed === 1 ? { failure: { kind: 'action-or-invariant', message: 'original visible failure' },
            screenshot: { saved: true, path: options.screenshotPath || 'seed-1-failure.png' } } : {}) };
      },
      shortestSubsequence: async (steps, replay) => {
        minimized++;
        if (shared) throw Error('unexpected shared campaign minimization');
        await replay(steps);
        return { steps, complete: false };
      },
    };
    await vm.runInNewContext(`(async () => { ${check}\n${loop}\n${receipt} })()`, sandbox);
    const result = saved.get('program-receipt.json');
    assert.deepEqual(trials.filter(trial => trial.save).map(trial => trial.seed), [1, 2]);
    assert.deepEqual(result.records.map(record => record.status), ['fail', 'pass']);
    assert.match(result.failures[0].error, /seed 1: original visible failure/);
    assert.equal(result.failures.length, 1);
    assert.equal(result.faultSeeds, 2);
    assert.equal(result.passed, false);
    assert.equal(process.exitCode, 1);
    assert.deepEqual(saved.get('seed-1.json').steps, [{ action: 'home', value: 1 }]);
    assert.deepEqual(saved.get('seed-1.json').rawDiagnostics.requests, [{ nativeRequestId: 'original-1' }]);
    assert.equal(saved.get('seed-1.json').screenshot.saved, true);
    assert.equal(saved.get('seed-2.json').passed, true);
    assert.equal(minimized, Number(!shared));
    assert.equal(saved.has('seed-1-shrunk.json'), !shared);
    assert.equal(closed, shared ? 2 : 3);
  }
});

test('seeded switches request native auth and close capture before the first document', async () => {
  const source = fs.readFileSync(path.join(__dirname, 'program.js'), 'utf8');
  const body = source.slice(source.indexOf('async function runSequence('), source.indexOf('\nasync function security()'));
  const calls = [];
  const sandbox = {
    random: () => () => 0, Date, path, output: 'unused', retainFailureScreenshot,
    newSession: async (_browser, _key, overrides, _lifecycle, sessionKind = 'authenticated-native-resume', captureNativeAuth = false) => {
      calls.push({ sessionKind, captureNativeAuth, captureNativeClose: overrides.nativeCloseObservation === true });
      throw Error('stop after observing the initial session options');
    },
    require: name => {
      assert.equal(name, './lifecycle');
      return { Observation: class {} };
    },
  };
  const runSequence = vm.runInNewContext(`(${body.trim()})`, sandbox);
  await runSequence({}, 4, [{ action: 'home' }, { action: 'switch' }, { action: 'switch' }], false, { lifecycle: true });
  await runSequence({}, 4, [{ action: 'home' }], false, { lifecycle: true });
  await runSequence({}, 4, [{ action: 'switch' }], false);
  assert.deepEqual(calls, [
    { sessionKind: 'authenticated-native-resume', captureNativeAuth: true, captureNativeClose: true },
    { sessionKind: 'authenticated-native-resume', captureNativeAuth: false, captureNativeClose: false },
    { sessionKind: 'authenticated-native-resume', captureNativeAuth: false, captureNativeClose: false },
  ]);
});

test('runSequence samples completed terminal Home before its independent final observation', async () => {
  const source = fs.readFileSync(path.join(__dirname, 'program.js'), 'utf8');
  const body = source.slice(source.indexOf('async function runSequence('), source.indexOf('\nasync function security()'));
  const boundary = source.slice(source.indexOf('async function settleGeneratedSequence('), source.indexOf('\nasync function openCustomize('));
  const calls = [], recovery = { firstCompletion: {} }, samples = [];
  let settlements = 0, observations = 0;
  const resources = {
    samples,
    async checkpoint(_page, _state, phase) { calls.push(phase); samples.push({ phase, status: 'unmatched', reason: 'Home genre rows pending' }); },
    async completeHome(page, state, options) {
      assert.equal(options.recovery, recovery);
      assert.equal(options.settled.finishedAt, 100);
      assert.equal(options.lastObservation.at, 80);
      await this.checkpoint(page, state, 'home-complete');
    },
  };
  class Observation {
    constructor() { this.checks = []; this.documents = []; this.recoveries = []; }
    async rows() {}
    async recover() { calls.push('recover'); this.recoveries.push(recovery); return recovery; }
    failures() { return []; }
  }
  const page = { requests: [], preferenceReads: [], console: [], exceptions: [],
    context: { close: async () => {} } };
  const sequence = {
    observeResources: () => resources,
    settle: async () => { calls.push('settle' + ++settlements); return { complete: true, pendingRequests: [], finishedAt: 100 }; },
    step: async () => { calls.push('observe' + ++observations); return { at: 80 }; },
  };
  const observer = { requestRecords: [], records: [], captureErrors: [], collect: async () => {}, close: async () => {} };
  const runSequence = vm.runInNewContext(`(() => { ${boundary}\nreturn (${body.trim()}); })()`, {
    random: () => () => 0, Date, path, output: 'unused', retainFailureScreenshot, base: 'http://127.0.0.1:8197/',
    newSession: async (_browser, _key, _options, lifecycle) => ({ page,
      state: { creds: { UserId: 'actor' }, lifecycle, faults: { events: [], clear: async () => {} } } }),
    perform: async () => {}, invariants: async () => ({}), api() {}, apiGet() {},
    require: name => name === './lifecycle' ? { Observation, read() {} } : name === './sequence-settlement' ? sequence :
      name === './native-body' ? { observe: async () => observer, attributeFaults: () => [] } : assert.fail(name),
  });
  const record = await runSequence({}, 1, [{ action: 'reload' }], false, { lifecycle: true, observeResources: true });
  assert.equal(record.passed, true);
  assert.deepEqual(calls, ['initial', 'observe1', 0, 'settle1', 'recover', 'home-complete', 'settle2', 'pre-final', 'observe2', 'final']);
  assert.equal(samples.filter(sample => sample.phase === 'home-complete').length, 1);
});

test('runSequence takes one ordinary settled resource checkpoint before its final oracle without replacing earlier baselines', async t => {
  const source = fs.readFileSync(path.join(__dirname, 'program.js'), 'utf8');
  const body = source.slice(source.indexOf('async function runSequence('), source.indexOf('\nasync function security()'));
  const boundary = source.slice(source.indexOf('async function settleGeneratedSequence('), source.indexOf('\nasync function openCustomize('));
  const sampler = require('./sequence-settlement');
  for (const mode of ['new scope', 'earlier baseline', 'positive growth', 'interrupted checkpoint', 'failed outer settlement']) {
    await t.test(mode, async () => {
      const calls = [], url = 'http://127.0.0.1:8197/web/#/details?id=fixture';
      let clock = 1000, loader = 'old', timeOrigin = 21, listeners = 8, phase, pairReads = 0;
      let settlements = 0, observations = 0, rowChecks = 0, resources;
      class Clock extends Date { static now() { return clock; } }
      const page = { requests: [], preferenceReads: [], console: [], exceptions: [], pending: new Map(),
        context: { close: async () => {} }, screenshot: async () => {},
        raw: { locator: () => ({ count: async () => 1 }) },
        evaluate: async () => ({ url, timeOrigin, viewport: [1366, 768], visibility: 'visible',
          surfaces: [[], [], [], [], [], [[true, 0]]], featuredRotation: [], rows: [], nativeBackdropFades: [] }) };
      const deps = {
        read: async () => ({ current: { userId: 'actor', roots: [] }, document: ['main', loader, url, timeOrigin] }),
        documentIdentity: log => log.document, now: () => clock, epochNow: () => clock,
        nativeSession: async () => ({ supported: true, session: { send: async () => ({}) } }),
        pause: async ms => { assert.equal(ms, 50, 'only the original paired measurement may pause'); clock += ms; },
        snapshot: async () => {
          if (mode === 'interrupted checkpoint' && phase === 'pre-final' && ++pairReads === 2) listeners++;
          return { timeOrigin, counts: { jsEventListeners: listeners, observers: 3, timeouts: 2, intervals: 1 } };
        },
      };
      class Observation {
        constructor() { this.checks = []; this.documents = []; this.recoveries = []; }
        async rows() { calls.push('rows' + ++rowChecks); }
        async recover() { calls.push('recover'); return null; }
        failures() { return []; }
      }
      const sequence = {
        observeResources(_deps, options) {
          resources = sampler.observeResources(deps, { ...options, nativeTimerScriptHash: undefined, nativeListenerEvidence: undefined });
          const checkpoint = resources.checkpoint;
          resources.checkpoint = async (target, state, nextPhase, options) => {
            phase = nextPhase; calls.push(nextPhase);
            if (nextPhase === 'pre-final') assert.equal(options, undefined, 'the settled checkpoint uses ordinary sampling');
            return checkpoint(target, state, nextPhase, options);
          };
          return resources;
        },
        async settle() {
          calls.push('settle' + ++settlements); page.pending.clear();
          const result = { complete: true, pendingRequests: [], startedAt: clock, finishedAt: clock, deadline: clock + 35000 };
          if (mode === 'failed outer settlement' && settlements === 2) {
            const error = Error('actual settlement failed'); error.settlement = { ...result, complete: false }; throw error;
          }
          return result;
        },
        async step() {
          calls.push('observe' + ++observations);
          if (mode === 'positive growth' && observations === 2) listeners++;
          return { startedAt: clock, at: clock, userId: 'actor', snapshot: { at: clock, userId: 'actor', roots: [] } };
        },
      };
      const observer = { requestRecords: [], records: [], captureErrors: [], displacedDocumentRequests: () => new Map(),
        readRetiredDocumentTerminals: async () => {}, collect: async () => {}, close: async () => {} };
      const runSequence = vm.runInNewContext(`(() => { ${boundary}\nreturn (${body.trim()}); })()`, {
        random: () => () => 0, Date: Clock, path, output: 'unused', retainFailureScreenshot, base: 'http://127.0.0.1:8197/',
        newSession: async (_browser, _key, _options, lifecycle) => ({ page,
          state: { creds: { UserId: 'actor' }, lifecycle, faults: { events: [], clear: async () => {} } } }),
        perform: async () => { if (mode !== 'earlier baseline') { loader = 'new'; timeOrigin++; } page.pending.set('GET pending', 1); },
        invariants: async () => ({}), api() {}, apiGet() {},
        require: name => name === './lifecycle' ? { Observation, read() {} } : name === './sequence-settlement' ? sequence :
          name === './native-body' ? { observe: async () => observer, attributeFaults: () => [] } : assert.fail(name),
      });
      const record = await runSequence({}, 73, [{ action: 'wait' }], false, { lifecycle: true, observeResources: true });
      assert.equal(settlements, 2, 'sampling cannot add settlement retries');
      if (mode === 'failed outer settlement') {
        assert.equal(record.passed, false); assert.equal(calls.includes('pre-final'), false); assert.equal(observations, 1); return;
      }
      assert.equal(record.passed, true);
      assert.deepEqual(calls, ['initial', 'rows1', 'observe1', 0, 'settle1', 'recover', 'rows2', 'settle2', 'pre-final', 'observe2', 'final']);
      const samples = resources.samples, sample = samples[2], final = samples[3];
      assert.equal(sample.phase, 'pre-final');
      assert(record.settlement.finishedAt <= sample.sampleStartedAt && sample.sampleStartedAt <= sample.sampleFinishedAt &&
        sample.sampleFinishedAt <= record.finalObservation.startedAt, 'the actual sample interval stays between settlement and the final oracle');
      assert.equal(final.baseline, mode === 'earlier baseline' ? 0 : mode === 'interrupted checkpoint' ? null : 2);
      if (mode === 'interrupted checkpoint') assert.equal(sample.status, 'unstable', 'an interrupted ordinary read cannot become a baseline');
      else assert.equal(final.delta.listeners, mode === 'positive growth' ? 1 : 0, 'the first matching baseline retains genuine raw growth');
      assert.equal(samples.length, 4, 'an unavailable or unstable ordinary sample never triggers a fallback read');
    });
  }
});

test('runSequence retains one native diagnostic cutoff when teardown mutates live requests', async () => {
  const source = fs.readFileSync(path.join(__dirname, 'program.js'), 'utf8');
  const body = source.slice(source.indexOf('async function runSequence('), source.indexOf('\nasync function security()'));
  for (const save of [false, true]) {
    const requests = [{ method: 'GET', url: '/System/Endpoint' }];
    const console = [{ type: 'warning', text: 'before teardown' }];
    const exceptions = [];
    const page = {
      requests, console, exceptions, preferenceReads: [], waitFor: async () => {},
      sessionDiagnostics: {
        async finish() {
          return { rawDiagnostics: structuredClone({ requests, console, exceptions }) };
        },
        async close() {
          requests[0].status = 200;
          requests.push({ method: 'GET', url: '/Playback/BitrateTest' });
          console.push({ type: 'error', text: 'after cutoff' });
          exceptions.push({ text: 'after cutoff' });
        },
      },
      context: { close: async () => {} },
    };
    const written = [];
    const runSequence = vm.runInNewContext(`(${body.trim()})`, {
      random: () => () => 0, Date, path, output: 'unused', retainFailureScreenshot,
      newSession: async () => ({ page, state: { faults: { events: [], clear: async () => {} } } }),
      home: async () => {}, invariants: async () => ({}),
      write: (name, record) => written.push({ name, record: JSON.parse(JSON.stringify(record)) }),
      require: name => {
        assert.equal(name, './sequence-settlement');
        return { settle: async () => ({ complete: true, pendingRequests: [] }) };
      },
    });
    const record = await runSequence({}, 17, [], save);
    assert.equal(record.passed, true);
    for (const key of ['requests', 'console', 'exceptions']) assert.deepEqual(record[key], record.rawDiagnostics[key]);
    assert.deepEqual(record.requests, [{ method: 'GET', url: '/System/Endpoint' }]);
    assert.deepEqual(record.console, [{ type: 'warning', text: 'before teardown' }]);
    assert.equal(written.length, Number(save));
    if (save) assert.deepEqual(written[0].record.requests, record.requests);
  }
});

'use strict';
// Native-API doubles exercise undelivered observer records, not browser timing fidelity.
const { test } = require('node:test'), assert = require('node:assert/strict'), vm = require('node:vm');
const metrics = require('../../plugin/tools/rig/e2e/metrics');

for (const options of [{}]) {
 test('snapshot drains queued observers before its cutoff exactly once: ' + JSON.stringify(options), async () => {
  const observers = [], order = [];
  class Observer {
   static supportedEntryTypes = ['longtask', 'layout-shift', 'resource'];
   constructor(callback) { this.callback = callback; this.pending = []; observers.push(this); }
   observe(options) { this.type = options.type; }
   disconnect() {}
   takeRecords() { order.push('drain:' + this.type); return this.pending.splice(0); }
  }
  class Xhr { open() {} send() {} addEventListener() {} }
  const scope = { URL, WeakRef, WeakSet, Set, Map, console, PerformanceObserver: Observer, XMLHttpRequest: Xhr,
   innerWidth: 1200, innerHeight: 800, location: { href: 'https://example.test/' },
   fetch: async () => ({}), setTimeout: () => 1, clearTimeout() {}, setInterval: () => 2, clearInterval() {},
   requestAnimationFrame() {}, getComputedStyle: () => ({}),
   performance: { timeOrigin: 1000, now: () => { order.push('cutoff'); return 200; }, getEntriesByType: () => [] },
   document: { querySelector: () => null, getElementsByTagName: () => [] } };
  scope.window = scope;
  const context = vm.createContext(scope), run = code => vm.runInContext(code, context);
  run('(' + metrics.instrument.toString() + ')(' + JSON.stringify(options) + ')');
  const long = observers.find(x => x.type === 'longtask'), shift = observers.find(x => x.type === 'layout-shift');
  long.callback({ getEntries: () => [{ startTime: 5, duration: 60 }] });
  long.pending.push({ startTime: 20, duration: 85 });
  shift.pending.push({ startTime: 30, duration: 0, value: 0.04, hadRecentInput: false, sources: [] });
  order.length = 0;
  const page = { rigEnvironment: { engine: 'firefox' }, evaluate: async fn => JSON.parse(JSON.stringify(run('(' + fn.toString() + ')()'))) };
  const first = await metrics.snapshot(page);
  assert.deepEqual(first.metrics.longTasks.map(x => x.duration), [60, 85]);
  assert.deepEqual(first.metrics.shifts.map(x => x.value), [0.04]);
  assert(order.indexOf('drain:longtask') < order.indexOf('cutoff'));
  assert(order.indexOf('drain:layout-shift') < order.indexOf('cutoff'));
  const second = await metrics.snapshot(page);
  assert.deepEqual(second.metrics.longTasks.map(x => x.duration), [60, 85], 'drained entries are not replayed');
  assert.deepEqual(second.metrics.shifts.map(x => x.value), [0.04]);
 });
}

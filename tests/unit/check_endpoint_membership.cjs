'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const endpointCorpus = '../../plugin/tools/rig/e2e/endpoint-corpus';
const {authorization} = require(endpointCorpus);
const {readFileSync} = require('node:fs');
const vm = require('node:vm');
const {JSDOM} = require('../../tools/test-deps/node_modules/jsdom');

test('endpoint surface authorizes accessible library links only in the exact Home libraries row', async t => {
  const source = readFileSync(require.resolve(endpointCorpus), 'utf8');
  const start = source.indexOf('async function visible('), end = source.indexOf('function changes(', start);
  assert(start >= 0 && end > start, 'endpoint browser snapshot and authorization must be present');
  const {visible,assertVisible} = vm.runInNewContext(source.slice(start,end)+'\n({visible,assertVisible})', {
    bounded: value => value,
    assert: assert.ok
  });
  const dom = new JSDOM('<div class="mqh-root"><div class="mqh-row" data-row="libraries"><div class="mqh-card mqh-card--library" data-id="hidden"><button class="mqh-hit itemAction" data-action="link"></button></div></div><div class="mqh-row" data-row="recent"><div class="mqh-card" data-id="visible-only"></div></div></div>', {runScripts:'outside-only'});
  t.after(() => dom.window.close());
  dom.window.document.body.innerText = '';
  dom.window.ApiClient = {getCurrentUserId: () => 'actor'};
  const page = {raw: {evaluate: fn => dom.window.eval('('+fn.toString()+')()')}};
  const views = [{Id:'hidden'},{Id:'visible'}], titles = new Set(['visible-only','visible']);
  const allow = {ids:titles,views};
  const snapshot = () => visible(page);
  const expected = await snapshot();
  assertVisible(expected, allow, 'actor');
  assert.deepEqual(Array.from(expected.ids), ['hidden','visible-only']);
  assert.deepEqual(Array.from(expected.libraryLinks), ['hidden']);
  assert.deepEqual(Array.from(expected.mediaIds), ['visible-only']);
  const shortcut = dom.window.document.querySelector('.mqh-card--library');
  const libraries = shortcut.parentElement, recent = libraries.nextElementSibling;
  async function reject(target, message) {
    const state = await snapshot();
    assert.throws(() => assertVisible(state, allow, 'actor'), /server-inaccessible or hidden/, message);
    target.remove();
  }
  const foreign = shortcut.cloneNode(true);
  foreign.dataset.id = 'foreign'; libraries.append(foreign);
  await reject(foreign,'unknown library shortcut');
  const mediaAsLibrary = shortcut.cloneNode(true);
  mediaAsLibrary.dataset.id = 'visible-only'; libraries.append(mediaAsLibrary);
  await reject(mediaAsLibrary,'authorized media ID is not an authenticated library shortcut');
  const misplaced = shortcut.cloneNode(true); recent.append(misplaced);
  await reject(misplaced,'authorized shortcut outside Libraries');
  const media = recent.firstElementChild.cloneNode(true);
  media.dataset.id = 'hidden'; libraries.append(media);
  await reject(media,'hidden ID in a media card inside Libraries');
  const marker = dom.window.document.createElement('div');
  marker.className = 'mqh-slide mqh-card--library';
  marker.dataset.id = 'hidden'; marker.append(shortcut.firstElementChild.cloneNode(true)); libraries.append(marker);
  await reject(marker,'foreign node with a copied shortcut class');
  const blockedTitle = recent.firstElementChild.cloneNode(true);
  blockedTitle.dataset.id = 'hidden-only'; recent.append(blockedTitle);
  await reject(blockedTitle,'hidden-only media title');
});

test('endpoint oracle excludes hidden-only titles while keeping shared and visible titles', async () => {
  const calls = [];
  const get = async route => {
    const url = new URL(route, 'http://fixture');
    calls.push(url);
    if (url.pathname.endsWith('/Views')) return {Items:[{Id:'HIDDEN'},{Id:'VISIBLE'}]};
    const parent = url.searchParams.get('ParentId');
    if (parent === 'HIDDEN') return {Items:[{Id:'hidden-only'},{Id:'shared'}]};
    if (parent === 'VISIBLE') return {Items:[{Id:'visible-only'},{Id:'SHARED'}]};
    return {Items:[{Id:'hidden-only'},{Id:'shared'},{Id:'visible-only'}]};
  };
  const state = {preferences:{CustomPrefs:{libsCustom:'1',libsHidden:'hidden'}},settings:{}};
  const result = await authorization('', {UserId:'actor'}, state, get, true);
  assert.deepEqual([...result.ids].sort(), ['shared','visible','visible-only']);
  assert.deepEqual(calls.filter(url => url.searchParams.has('ParentId')).map(url => url.searchParams.get('ParentId')).sort(), ['HIDDEN','VISIBLE']);
  assert.ok(calls.filter(url => url.pathname === '/Items').every(url => url.searchParams.get('EnableTotalRecordCount') === 'true'));
});

test('endpoint oracle rejects incomplete visible-library membership', async () => {
  const get = async route => {
    const url = new URL(route, 'http://fixture');
    if (url.pathname.endsWith('/Views')) return {Items:[{Id:'hidden'},{Id:'visible'}]};
    if (url.searchParams.get('ParentId') === 'visible') throw new Error('visible library unavailable');
    return {Items:[{Id:'shared'}]};
  };
  const state = {preferences:{CustomPrefs:{libsCustom:'1',libsHidden:'hidden'}},settings:{}};
  await assert.rejects(authorization('', {UserId:'actor'}, state, get, true), /visible library unavailable/);
});

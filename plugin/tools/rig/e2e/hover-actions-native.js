/* Explicit disposable loopback rig only: this changes favorite and playback state. */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { launch, sleep } = require('./playwright');
const { signIn, credentials, apiGet } = require('./run');
const { waitForHomeRow } = require('./home-row-wait');
const playback = require('./playback');
const assert = (value, message) => { if (!value) throw Error(message); };
function arg(name, fallback) { const index = process.argv.indexOf('--' + name); return index < 0 ? fallback : process.argv[index + 1]; }
const norm = id => String(id || '').replace(/-/g, '').toLowerCase();

async function main() {
 const base = arg('base'), outputArg = arg('output');
 assert(base && outputArg, 'Expected --base and --output');
 const url = new URL(base);
 assert(['http:', 'https:'].includes(url.protocol) && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) && process.env.VELVETFIN_RIG_RUN,
  'This state-changing check requires an explicitly enabled disposable loopback rig');
 const output = path.resolve(outputArg); fs.mkdirSync(output, { recursive: true });
 const proof = { schema: 'hover-actions-native/v1', passed: false, steps: [] };
 let browser, page, auth, itemId, originalFavorite, restoreError;
 const readItem = () => apiGet(base, auth, `/Users/${encodeURIComponent(auth.UserId)}/Items/${encodeURIComponent(itemId)}`);
 async function favorite(value) {
  const endpoint = new URL(`UserFavoriteItems/${encodeURIComponent(itemId)}?userId=${encodeURIComponent(auth.UserId)}`, base);
  const response = await fetch(endpoint, { method: value ? 'POST' : 'DELETE', headers: {
   Authorization: `MediaBrowser Client="VelvetfinRig", Device="local-rig", DeviceId="hover-actions", Version="1.0", Token="${auth.AccessToken}"`
  }, signal: AbortSignal.timeout(10000) });
  assert(response.ok, `Favorite restore failed: HTTP ${response.status}`);
 }
 async function untilFavorite(expected) {
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) { const item = await readItem(); if (!!item.UserData?.IsFavorite === expected) return; await sleep(200); }
  throw Error('Server favorite state did not reach ' + expected);
 }
 try {
  browser = await launch({ base, engine: arg('engine', 'chromium'), layout: 'desktop', pidFile: arg('pid-file') });
  page = await browser.newPage();
  assert(await page.raw.evaluate(() => matchMedia('(hover: hover) and (pointer: fine)').matches), 'Fine hover capability unavailable');
  await signIn(page, base, arg('user'), arg('password'));
  auth = await credentials(page); const serverId = await page.evaluate(() => window.ApiClient?.serverId?.());
  assert(auth?.UserId && auth?.AccessToken && serverId, 'Signed-in actor or server unavailable');
  async function home() {
   await page.navigate(new URL('web/#/home', base).href);
   await waitForHomeRow(page.raw, { userId: auth.UserId, serverId });
  }
  await home();
  const cardSelector = '#indexPage:not(.hide) #homeTab:not(.hide) > .mqh-root .mqh-row[data-row="latestMovies"] .mqh-card[data-id][data-type="Movie"]';
  const firstCard = page.raw.locator(cardSelector).first(); await firstCard.waitFor({ state: 'visible', timeout: 30000 });
  itemId = await firstCard.getAttribute('data-id'); assert(itemId, 'Movie card lacks item ID');
  const initial = await readItem(); assert(norm(initial.Id) === norm(itemId), 'Item oracle differs from hovered card');
  originalFavorite = !!initial.UserData?.IsFavorite; proof.itemId = itemId;
  async function open() {
   const card = page.raw.locator(cardSelector).filter({ visible: true }).filter({ has: page.raw.locator('.mqh-art') });
   const target = card.locator(`xpath=self::*[translate(translate(@data-id, '-', ''), 'ABCDEF', 'abcdef')='${norm(itemId)}']`).first();
   await target.scrollIntoViewIfNeeded(); await target.hover();
   const popup = page.raw.locator('.mqh-root > .mqh-pop:visible'); await popup.waitFor({ state: 'visible', timeout: 15000 });
   assert(norm(await popup.getAttribute('data-id')) === norm(itemId), 'Preview belongs to another item');
   await page.raw.waitForFunction(() => { const p = document.querySelector('.mqh-root > .mqh-pop'); return p && !p.classList.contains('is-entering'); }, null, { timeout: 10000 });
   return popup;
  }
  let popup = await open();
  const favoriteButton = popup.locator('[aria-label="Favorites"]');
  await favoriteButton.click(); await untilFavorite(!originalFavorite);
  assert(await favoriteButton.getAttribute('aria-pressed') === String(!originalFavorite), 'Favorite UI does not match server');
  await favoriteButton.click(); await untilFavorite(originalFavorite);
  assert(await favoriteButton.getAttribute('aria-pressed') === String(originalFavorite), 'Favorite UI did not restore');
  proof.steps.push({ action: 'favorite', toggledAndRestored: true });
  await popup.locator('[data-action="menu"]').click();
  const menu = page.raw.locator('.actionSheet:visible'); await menu.waitFor({ state: 'visible', timeout: 15000 });
  assert(await popup.isVisible(), 'Preview did not remain behind native menu');
  proof.steps.push({ action: 'menu', visible: true, previewRetained: true });
  // Navigate afresh after observing the menu; Jellyfin's Escape handling varies
  // by web build and is not part of this action-activation check.
  await home(); popup = await open(); await popup.locator('.mqh-pop-actions [data-action="link"]').click();
  await page.raw.waitForFunction(id => /details/i.test(location.hash) && location.hash.toLowerCase().includes(id), itemId.toLowerCase(), { timeout: 15000 });
  await page.raw.locator('#itemDetailPage:not(.hide)').waitFor({ state: 'visible', timeout: 15000 });
  proof.steps.push({ action: 'details', itemId });
  await home(); popup = await open();
  const request = page.raw.waitForRequest(r => r.method() === 'POST' && new URL(r.url()).pathname.toLowerCase().includes('/items/' + itemId.toLowerCase() + '/playbackinfo'), { timeout: 30000 });
  await popup.locator('[data-action="play"], [data-action="resume"]').first().click(); await request;
  await page.waitFor(() => Array.from(document.querySelectorAll('video')).some(video => video.currentTime > 0 && !video.paused), { timeout: 60000 });
  const session = await playback.session(page, base, { Id: initial.Id, userId: auth.UserId });
  assert(norm(session.NowPlayingItem?.Id) === norm(itemId) && norm(session.UserId) === norm(auth.UserId), 'Playback session actor or item differs');
  proof.steps.push({ action: 'play', activeSession: true, userId: auth.UserId, itemId });
  await playback.stop(page);
  proof.passed = true;
 } catch (error) { proof.error = String(error.stack || error); }
 finally {
  if (auth && itemId && originalFavorite !== undefined) try {
   const current = await readItem(); if (!!current.UserData?.IsFavorite !== originalFavorite) await favorite(originalFavorite);
   await untilFavorite(originalFavorite); proof.favoriteRestored = true;
  } catch (error) { restoreError = String(error.stack || error); proof.favoriteRestored = false; proof.restoreError = restoreError; proof.passed = false; }
  if (browser) await browser.close();
  fs.writeFileSync(path.join(output, 'hover-actions-native.json'), JSON.stringify(proof, null, 2));
 }
 if (!proof.passed) throw Error(proof.error || restoreError || 'Native hover actions failed');
}
main().catch(error => { console.error(error.stack || error); process.exitCode = 1; });

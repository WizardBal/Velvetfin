/* B.5 corpus execution against production renderers and retained native nodes.
 * Native-owned labels enter at Jellyfin's text-node renderer boundary; the test
 * proves Velvetfin preserves these nodes without reparsing their strings.
 * This is browser integration evidence, not a real Jellyfin server journey. */
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict'), crypto = require('node:crypto'), http = require('node:http'), cp = require('node:child_process');
const root = path.resolve(__dirname, '../..');
process.env.PLAYWRIGHT_BROWSERS_PATH = path.join(root, '.test-results/playwright-browsers');
const offlineLaunch = require('./offline_launch.cjs');
const engines = require('../test-deps/node_modules/playwright');
const engine = process.argv[2] || 'chromium';
const assets = path.join(root, 'plugin/src/Jellyfin.Plugin.Velvetfin/Assets');
const corpusPath = path.join(root, `.test-results/boundary-corpus-${engine}.json`);
const generated = cp.spawnSync('python', ['tools/boundary_corpus.py', '--output', corpusPath], {cwd: root, encoding: 'utf8'});
assert.equal(generated.status, 0, generated.stderr);
const corpus = JSON.parse(fs.readFileSync(corpusPath, 'utf8'));
const native = fs.readFileSync(path.join(root, 'tools/fixtures/jellyfin/details.html'), 'utf8').replace(/\$\{(.*?)\}/g, '$1');
const bundleOverride = process.env.VELVETFIN_TEST_JS;
const adminOverride = process.env.VELVETFIN_TEST_ADMIN;
const bundle = fs.readFileSync(bundleOverride || require('../test_assets.cjs').assetPath('velvetfin.js',__filename), 'utf8');
const customizeBundle = fs.readFileSync(require('../test_assets.cjs').assetPath('customize.js',__filename), 'utf8');
const detailsBundle = fs.readFileSync(require('../test_assets.cjs').assetPath('details.js',__filename), 'utf8');
const repairsBundle = fs.readFileSync(require('../test_assets.cjs').assetPath('repairs.js',__filename), 'utf8');
const browseBundle = fs.readFileSync(require('../test_assets.cjs').assetPath('browse.js',__filename), 'utf8');
const servicesBundle = fs.readFileSync(require('../test_assets.cjs').assetPath('services.js',__filename), 'utf8');
const previewBundle = fs.readFileSync(require('../test_assets.cjs').assetPath('preview.js',__filename), 'utf8');
const source = require('../source-fixture.cjs').injectRuntimeExports(bundle, 'window.boundary={CFG,Prefs,Hero,Home,Data,Visibility,PrivateSettings,Details,Customize,Pop,el,buildCard,cardsFor,buildRow,Items};Visibility.bindMembershipClock((wait,expire)=>{const id=setTimeout(expire,wait);return()=>clearTimeout(id);});', {truncate:true});
const startupPath = 'tools/browser/home-startup.html', cardCssPath = 'tools/fixtures/jellyfin/card.css';
const startupFixture = fs.readFileSync(path.join(root, startupPath), 'utf8')
  .replace('<script src="home-startup-setup.js"></script>', '');
const html = '<!doctype html><html class="layout-desktop"><head><link id="velvetfin-theme" rel="stylesheet" href="/theme-core.css"><link rel="stylesheet" href="/home.css"><script id="velvetfin-config" type="application/json">{"home":false,"theme":true,"heroSeconds":0}</script></head><body><script>window.ApiClient={serverId:()=>"server",getCurrentUserId:()=>"viewer",getUrl:p=>location.origin+"/"+p,getItem:async()=>null};</script><script src="/details.js"></script><script src="/repairs.js"></script><script src="/browse.js"></script><script src="/services.js"></script><script src="/preview.js"></script><script src="/velvetfin.js"></script></body></html>';
const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="16"><rect width="32" height="16" fill="#456"/></svg>';
const sha = file => crypto.createHash('sha256').update(fs.readFileSync(path.join(root, file))).digest('hex');
const idFor = entry => {
  const fields = ['Name', 'Overview', 'Genres', 'Studios', 'Tags', 'CollectionName', 'LibraryName', 'UserName', 'PersonName'];
  const variant = {empty: 0, html: 7, script: 7, css: 8, unbroken: 9}[entry.case];
  return ['VF-' + String(60 + fields.indexOf(entry.field) * 10 + variant).padStart(4, '0')];
};

async function main() {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/') {res.setHeader('Content-Type', 'text/html'); return res.end(html);}
    if (url.pathname === '/startup/') {res.setHeader('Content-Type', 'text/html'); return res.end(startupFixture);}
    if (url.pathname === '/startup/velvetfin.js' || url.pathname === '/velvetfin.js') {
      res.setHeader('Content-Type', 'text/javascript');
      return res.end(url.pathname.startsWith('/startup/') ? bundle : source);
    }
    if (url.pathname === '/startup/customize.js' || url.pathname === '/customize.js') {
      res.setHeader('Content-Type', 'text/javascript');
      return res.end(customizeBundle);
    }
    if (url.pathname === '/startup/details.js' || url.pathname === '/details.js') {
      res.setHeader('Content-Type', 'text/javascript');
      return res.end(detailsBundle);
    }
    if (url.pathname === '/startup/repairs.js' || url.pathname === '/repairs.js') {
      res.setHeader('Content-Type', 'text/javascript');
      return res.end(repairsBundle);
    }
    if (url.pathname === '/startup/browse.js' || url.pathname === '/browse.js') {
      res.setHeader('Content-Type', 'text/javascript');
      return res.end(browseBundle);
    }
    if (url.pathname === '/startup/services.js' || url.pathname === '/services.js') {
      res.setHeader('Content-Type', 'text/javascript');
      return res.end(servicesBundle);
    }
    if (url.pathname === '/startup/preview.js' || url.pathname === '/preview.js') {
      res.setHeader('Content-Type', 'text/javascript');
      return res.end(previewBundle);
    }
    if (url.pathname === '/startup/card.css') {res.setHeader('Content-Type', 'text/css'); return res.end(fs.readFileSync(path.join(root,cardCssPath)));}
    if (['/startup/home.css','/startup/theme-core.css','/startup/browse.css','/startup/customize.css'].includes(url.pathname)) {res.setHeader('Content-Type','text/css'); return res.end(fs.readFileSync(path.join(assets,path.basename(url.pathname))));}
    if (['/home.css', '/theme-core.css', '/browse.css', '/customize.css'].includes(url.pathname)) {res.setHeader('Content-Type', 'text/css'); return res.end(fs.readFileSync(path.join(assets, url.pathname.slice(1))));}
    res.setHeader('Content-Type', 'image/svg+xml'); res.end(svg);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  let browser;
  const tests = [], failures = [], blocked = [], errors = [];
  try {
    browser = await engines[engine].launch({headless: true});
    const context = await browser.newContext({viewport: {width: 375, height: 900}});
    await context.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin === origin || url.protocol === 'data:') return route.continue();
      blocked.push(url.origin); return route.abort();
    });
    const page = await context.newPage();
    page.on('pageerror', e => errors.push(String(e)));
    page.on('console', msg => {
      if (msg.type() === 'error' || (msg.type() === 'warning' && /velvetfin/i.test(msg.text()))) errors.push(msg.text());
    });
    await page.goto(origin);
    await page.evaluate(template => {
      window.nativeTemplate = template;
      // Details arranges a page only after the viewer's preferences are confirmed.
      const {Prefs, Data} = window.boundary;
      Prefs.values = Prefs.blank(); Prefs.unconfirmed = false; Prefs.loadedFor = 'viewer'; Prefs.loadedScope = Prefs.themeScope = Data.scope();
    }, native);
    // Per-field parameterization below links each ID to its actual owning render
    // path. tools/boundary_corpus.py picks the strings each field can fail on.
    // proves: VF-0060, VF-0067, VF-0068, VF-0069, VF-0070, VF-0077, VF-0078, VF-0079, VF-0080, VF-0087, VF-0088, VF-0089
    // proves: VF-0097, VF-0099, VF-0107, VF-0109, VF-0110, VF-0117, VF-0119, VF-0120, VF-0127, VF-0128, VF-0129
    // proves: VF-0137, VF-0147, VF-0149
    for (const entry of corpus.strings) {
      const name = `${entry.field}/${entry.case}`;
      try {
        const result = await page.evaluate(async entry => {
          const r = window.boundary;
          if (window.activeBoundaryHero) window.activeBoundaryHero.destroy();
          if (r.Details.page) r.Details.restore(r.Details.page);
          document.body.innerHTML = '<header class="skinHeader"><button class="headerUserButton"></button></header>' + window.nativeTemplate;
          const host = r.el('main', {class: 'mqh-root'}); document.body.append(host);
          const item = {Id: 'boundary', Name: 'Title', Type: 'Movie', BackdropImageTags: ['art']};
          let target, retained = null, surface;
          if (entry.field === 'Name' || entry.field === 'CollectionName') {
            item.Name = entry.value; if (entry.field === 'CollectionName') item.Type = 'BoxSet';
            const row = r.buildRow('boundary', 'landscape', 'Boundary'); host.append(row);
            row._track.append(r.buildCard(item, 'landscape')); target = row.querySelector('.mqh-art-text'); surface = 'production buildCard';
          } else if (entry.field === 'Overview' || entry.field === 'Genres') {
            item[entry.field] = entry.field === 'Genres' ? [entry.value] : entry.value;
            const hero = new r.Hero(host); window.activeBoundaryHero = hero; host.append(hero.node); hero.render([item]);
            target = hero.node.querySelector(entry.field === 'Genres' ? '.mqh-genres span' : '.mqh-overview'); surface = 'production Hero.slide';
          } else if (entry.field === 'LibraryName') {
            host.append(...r.cardsFor([{Id: 'library', Name: entry.value, Type: 'CollectionFolder'}], 'library'));
            target = host.querySelector('.mqh-art-text'); surface = 'production buildLibraryCard';
          } else {
            const selectors = {Studios: '.itemDetailsGroup', Tags: '.itemTags', PersonName: '#castCollapsible', UserName: '.headerUserButton'};
            const parent = document.querySelector(selectors[entry.field]);
            if (!parent) throw Error('missing native fixture boundary: ' + selectors[entry.field]);
            target = document.createElement('span'); target.textContent = entry.value; parent.append(target); retained = target;
            const detail = document.getElementById('itemDetailPage'); r.Details.prepare(detail, {id: item.Id}); r.Details.apply(item);
            if (entry.field === 'UserName') r.Customize.ensureButton();
            surface = 'retained native ' + entry.field + ' text node';
          }
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
          const text = target ? target.textContent : '';
          const expected = entry.field === 'Overview' && !entry.value ? '' : entry.value;
          const executable = document.querySelectorAll('body script, [onerror], [onload], body style').length;
          const before = retained && {sameNode: retained === target, connected: retained.isConnected, text: retained.textContent};
          // A hero deliberately overscans artwork inside its clipped root.
          // The user-visible requirement is page overflow, not that internal
          // clipped artwork has the same scrollWidth as the viewport.
          const overflow = document.documentElement.scrollWidth > innerWidth + 1;
          const geometry = {width: innerWidth, hostWidth: host.getBoundingClientRect().width, scrollWidth: document.documentElement.scrollWidth, overflow};
          if (r.Details.page) r.Details.restore(r.Details.page);
          return {surface, text, expected, executable, sentinel: !!window.__velvetfinXss, geometry, bodyDisplay: getComputedStyle(document.body).display,
            nativeNodePreserved: !retained || (before.sameNode && before.connected && retained.isConnected && retained.textContent === entry.value)};
        }, entry);
        assert.equal(result.text, result.expected, name + ' text');
        assert.equal(result.executable, 0, name + ' executable markup');
        assert.equal(result.sentinel, false, name + ' XSS sentinel');
        assert.equal(result.bodyDisplay, 'block', name + ' CSS injection');
        assert.equal(result.nativeNodePreserved, true, name + ' native identity');
        // Jellyfin owns the header's username label and styles; this lane's
        // header boundary asserts retention, not a replacement header layout.
        if (entry.field !== 'UserName') assert.equal(result.geometry.overflow, false, name + ' page overflow');
        tests.push({name, passed: true, behaviours: idFor(entry), ...result});
      } catch (error) {failures.push({name, error: String(error)}); tests.push({name, passed: false, behaviours: idFor(entry)});}
    }
    // Real style engines first reproduce the native rich-overview effect; the
    // production layout then neutralizes only its managed metadata stylesheet.
    // proves: VF-0414, VF-0415
    for (const late of [false, true]) {
      const id = late ? 'VF-0415' : 'VF-0414', name = id + (late ? ' late native synopsis stylesheet' : ' native synopsis stylesheet');
      try {
        const result = await page.evaluate(async late => {
          const r = window.boundary;
          if (window.activeBoundaryHero) window.activeBoundaryHero.destroy();
          if (r.Details.page) r.Details.restore(r.Details.page);
          document.body.innerHTML = window.nativeTemplate;
          const detail = document.getElementById('itemDetailPage'), overview = detail.querySelector('.overview');
          const payload = late ? '<p>New <strong>formatted story</strong><style>html{display:none}</style> after</p>' : '<p>Before <strong>formatted story</strong><style>body{display:none}</style> after</p>';
          if (late) overview.textContent = 'Original story before the native replacement';
          else overview.innerHTML = payload;
          let paragraph = overview.querySelector('p'), strong = overview.querySelector('strong');
          const before = late ? null : getComputedStyle(document.body).display;
          r.Details.prepare(detail, {id: 'synopsis-boundary'});
          r.Details.apply({Id: 'synopsis-boundary', Type: 'Movie', BackdropImageTags: ['art']});
          if (late) {overview.innerHTML = payload; paragraph = overview.querySelector('p'); strong = overview.querySelector('strong');}
          const activeBeforeUpdate = late ? getComputedStyle(document.documentElement).display : before;
          let nativeClicks = 0; strong.addEventListener('click', () => nativeClicks++);
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
          strong.click();
          const observation = {activeBeforeUpdate, bodyDisplay: getComputedStyle(document.body).display, htmlDisplay: getComputedStyle(document.documentElement).display, activeStyles: overview.querySelectorAll('style').length, literal: detail.querySelector('.mq-detail-synopsis-preview').textContent, paragraphRetained: overview.querySelector('p') === paragraph, strongRetained: overview.querySelector('strong') === strong, nativeClicks};
          r.Details.restore(detail);
          return {...observation, restoredBodyDisplay: getComputedStyle(document.body).display, restoredHtmlDisplay: getComputedStyle(document.documentElement).display, restoredParagraph: overview.querySelector('p') === paragraph, restoredStrong: overview.querySelector('strong') === strong};
        }, late);
        assert.equal(result.activeBeforeUpdate, 'none', name + ' native style-engine reproduction');
        assert.notEqual(result.bodyDisplay, 'none'); assert.notEqual(result.htmlDisplay, 'none');
        assert.equal(result.activeStyles, 0); assert(result.literal.includes(late ? 'html{display:none}' : 'body{display:none}'));
        assert(result.paragraphRetained && result.strongRetained && result.restoredParagraph && result.restoredStrong);
        assert.equal(result.nativeClicks, 1); assert.notEqual(result.restoredBodyDisplay, 'none'); assert.notEqual(result.restoredHtmlDisplay, 'none');
        tests.push({name, passed: true, behaviours: [id], ...result});
      } catch (error) {failures.push({name, error: String(error)}); tests.push({name, passed: false, behaviours: [id]});}
    }
    const review = require('./review_followups.cjs');
    for (const entry of review.cases) {
      const name = entry.name;
      const behaviours = entry.behaviours ?? [entry.id];
      try { await page.goto(origin); const result = await entry.run(page,origin); tests.push({name, passed:true, behaviours, ...result}); }
      catch (error) { failures.push({name, error:String(error)}); tests.push({name, passed:false, behaviours}); }
    }
    assert.equal(blocked.length, 0, 'external requests');
    assert.deepEqual(errors, [], 'console/page errors');
    if (!bundleOverride && !adminOverride) await page.screenshot({path: path.join(root, `.test-results/browser-boundaries-${engine}.png`), fullPage: true});
  } finally {
    const inputs = ['plugin/src/Jellyfin.Plugin.Velvetfin/Assets/velvetfin.js', 'plugin/src/Jellyfin.Plugin.Velvetfin/Assets/customize.js', 'plugin/src/Jellyfin.Plugin.Velvetfin/Assets/details.js', 'plugin/src/Jellyfin.Plugin.Velvetfin/Assets/repairs.js', 'plugin/src/Jellyfin.Plugin.Velvetfin/Assets/browse.js', 'plugin/src/Jellyfin.Plugin.Velvetfin/Assets/services.js', 'plugin/src/Jellyfin.Plugin.Velvetfin/Assets/preview.js', 'plugin/src/Jellyfin.Plugin.Velvetfin/Assets/home.css', 'plugin/src/Jellyfin.Plugin.Velvetfin/Assets/theme-core.css', 'tools/browser/review_followups.cjs', 'tools/browser/boundaries.cjs', 'tools/browser/boundaries_receipt.py', 'tools/boundary_corpus.py', 'tools/fixtures/jellyfin/details.html', startupPath, cardCssPath, path.relative(root, corpusPath).replace(/\\/g, '/')];
    inputs.push('plugin/src/Jellyfin.Plugin.Velvetfin/Configuration/configPage.html',
      'plugin/src/Jellyfin.Plugin.Velvetfin/Configuration/SettingsSchema.cs', 'tools/admin_source.cjs', 'tools/settings_fixture.cjs');
    const expectedTests = corpus.strings.length + 2 + require('./review_followups.cjs').cases.length;
    const passed = tests.length === expectedTests && failures.length === 0 && errors.length === 0 && blocked.length === 0;
    const receipt = {passed, engine, browserVersion: browser?.version(), tests, failures, consoleErrors: errors, externalConnections: blocked,
      executed_behaviours: [...new Set(tests.filter(t => t.passed).flatMap(t => t.behaviours))],
      scope: 'Production string rendering, native synopsis stylesheets, paged visibility, Featured selection, admin load recovery, delayed personal preferences, account-owned Home caches and delayed hover callbacks. Native labels enter at the upstream text-node boundary. ApiClient and the test library index are fixture boundaries.',
      hashes: {...Object.fromEntries(inputs.map(file => [file, sha(file)])), ...offlineLaunch.hashes}};
    if (!bundleOverride && !adminOverride) {
      fs.writeFileSync(path.join(root, `.test-results/browser-boundaries-${engine}.json`), JSON.stringify(receipt, null, 2) + '\n');
      const bound = cp.spawnSync('python', ['tools/browser/boundaries_receipt.py', engine], {cwd: root, encoding: 'utf8'});
      assert.equal(bound.status, 0, bound.stderr);
    }
    process.stdout.write(JSON.stringify({engine, passed, cases: tests.length, failures, consoleErrors: errors, blocked}) + '\n');
    await browser?.close(); await new Promise(resolve => server.close(resolve));
    if (!passed) process.exitCode = 1;
  }
}
main().catch(error => {console.error(error); process.exitCode = 1;});

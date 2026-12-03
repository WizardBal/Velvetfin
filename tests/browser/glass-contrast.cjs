/* C-04: exercise the production stylesheet over a white poster. Run with
 * node tests/browser/glass-contrast.cjs [chromium|firefox|webkit]. */
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '../..');
process.env.PLAYWRIGHT_BROWSERS_PATH = path.join(root, '.test-results/playwright-browsers');
const { chromium, firefox, webkit } = require('../../tools/test-deps/node_modules/playwright');
const { nativeFiles } = require('../../tools/browser/f14-search-inputs.cjs');
const { assetPath } = require('../../tools/test_assets.cjs');
const css = fs.readFileSync(assetPath('theme-core.css', __filename), 'utf8');
const detailsCss = fs.readFileSync(assetPath('details.css', __filename), 'utf8');
const nativeHeader = fs.readFileSync(path.join(root, 'tools/fixtures/jellyfin/header-modern.html'), 'utf8');
const nativeDetails = fs.readFileSync(path.join(root, 'tools/fixtures/jellyfin/details.html'), 'utf8');
const nativeDetailsCss = fs.readFileSync(path.join(root, 'tools/fixtures/jellyfin/details.scss'), 'utf8');
const engines = { chromium, firefox, webkit };
const engine = process.argv[2] || 'chromium';
const fallback = 'not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px)))';

async function assertAppBarCascade(page, theme) {
 const detailsStyles = await page.addStyleTag({ content: detailsCss });
 // Replay Jellyfin's generated MUI rules after Velvetfin, including the
 // zero-specificity scheme selector around the dark AppBar variant.
 const stock = await page.addStyleTag({ content: `
  :where(html) { --jf-palette-AppBar-defaultBg: #bcbcbc; }
  :where(html[data-theme="dark"]) { --jf-palette-AppBar-defaultBg: #202020; }
  .fixture-paper-elevation { box-shadow: var(--Paper-shadow); }
  .fixture-appbar-transparent { --AppBar-background: transparent; background-color: var(--AppBar-background); }
  .fixture-appbar-default { --AppBar-background: var(--jf-palette-AppBar-defaultBg); background-color: var(--AppBar-background); }
  *:where([data-theme="dark"]) .fixture-appbar-default { background-color: var(--jf-palette-AppBar-darkBg, var(--AppBar-background)); }
  *:where([data-theme="dark"]) .fixture-appbar-transparent { background-image: none; }
 ` });
 try {
  const result = await page.evaluate(([theme, detailsStyles]) => {
   const root = document.documentElement, details = document.getElementById('itemDetailPage');
   const bar = document.querySelector('.MuiAppBar-root');
   const originalClass = bar.className;
   const originalRootStyle = root.getAttribute('style');
   const originalScheme = root.getAttribute('data-theme');
   const shadow = () => getComputedStyle(bar).boxShadow;
   const cascadeProof = (style, property) => {
    const read = () => getComputedStyle(bar).getPropertyValue(property);
    const value = style?.getPropertyValue(property);
    if (!value) throw new Error(`AppBar ${property} is missing`);
    const priority = style.getPropertyPriority(property), active = read();
    let omitted;
    style.removeProperty(property);
    try { omitted = read(); }
    finally { style.setProperty(property, value, priority); }
    const restored = read();
    // The personal look gate disables its stylesheet and clears this class.
    theme.sheet.disabled = true;
    root.classList.remove('mq-look-on');
    try { return { active, omitted, restored, off: read(), priority }; }
    finally {
     theme.sheet.disabled = false;
     root.classList.add('mq-look-on');
    }
   };
   const fillProof = mode => {
    const selector = '.MuiAppBar-root.MuiAppBar-color' + mode;
    return cascadeProof([...theme.sheet.cssRules].find(rule => rule.selectorText === selector)?.style, 'background-color');
   };
   const imageProof = () => {
    const rule = [...theme.sheet.cssRules].find(rule => rule.selectorText && bar.matches(rule.selectorText) &&
     rule.style.getPropertyValue('background-image'));
    return { ...cascadeProof(rule?.style, 'background-image'),
     inlineImage: bar.style.backgroundImage, overlayToken: bar.style.getPropertyValue('--Paper-overlay') };
   };
   const priorities = sheet => [...sheet.cssRules].filter(rule => rule.selectorText && bar.matches(rule.selectorText) &&
    rule.style.getPropertyValue('box-shadow')).map(rule => rule.style.getPropertyPriority('box-shadow'));
   root.classList.add('mq-look-on');
   root.style.setProperty('--mq-bg-rgb', '11 12 15');
   root.style.setProperty('--mq-raised-rgb', '27 28 34');
   root.style.setProperty('--mq-glass', '0.62');
   bar.className = 'MuiAppBar-root MuiAppBar-colorDefault fixture-paper-elevation';
   bar.style.setProperty('--Paper-shadow', '4px 6px 8px rgb(12 13 14 / 0.5)');
   try {
    const scrolled = shadow(), basePriorities = priorities(theme.sheet);
    const filtered = ['backdrop-filter', '-webkit-backdrop-filter'].some(property => CSS.supports(property, 'blur(1px)'));
    bar.classList.add('fixture-appbar-default');
    const scrolledPaint = ['light', 'dark'].map(scheme => {
     root.setAttribute('data-theme', scheme);
     return { fill: fillProof('Default'), image: imageProof() };
    });
    bar.classList.remove('fixture-appbar-default');
    details.classList.remove('hide');
    const detailsDefault = shadow(), detailsPriorities = priorities(detailsStyles.sheet);
    const detailsRule = [...detailsStyles.sheet.cssRules].find(rule => rule.selectorText && bar.matches(rule.selectorText) &&
     rule.style.getPropertyValue('box-shadow') === 'none');
    const detailsShadow = cascadeProof(detailsRule?.style, 'box-shadow');
    details.classList.remove('mq-detail-layout');
    const unownedDetails = shadow();
    details.classList.add('mq-detail-layout');
    bar.classList.replace('MuiAppBar-colorDefault', 'MuiAppBar-colorTransparent');
    const detailsTransparent = shadow();
    details.classList.add('hide');
    const transparent = shadow();
    bar.classList.add('fixture-appbar-transparent');
    const transparentFill = fillProof('Transparent');
    const transparentImages = ['light', 'dark'].map(scheme => {
     root.setAttribute('data-theme', scheme);
     return imageProof();
    });
    theme.sheet.disabled = true;
    root.classList.remove('mq-look-on');
    bar.classList.remove('fixture-appbar-transparent');
    details.classList.remove('hide');
    bar.classList.replace('MuiAppBar-colorTransparent', 'MuiAppBar-colorDefault');
    return { scrolled, basePriorities, detailsDefault, detailsPriorities, detailsShadow, unownedDetails, detailsTransparent, transparent, off: shadow(),
     filtered, scrolledPaint, transparentFill, transparentImages };
   } finally {
    root.classList.remove('mq-look-on');
    if (originalRootStyle === null) root.removeAttribute('style');
    else root.setAttribute('style', originalRootStyle);
    if (originalScheme === null) root.removeAttribute('data-theme');
    else root.setAttribute('data-theme', originalScheme);
    details.classList.add('hide');
    theme.sheet.disabled = false;
    bar.className = originalClass;
    bar.style.removeProperty('--Paper-shadow');
   }
  }, [theme, detailsStyles]);
  const nativeShadow = 'rgba(12, 13, 14, 0.5) 4px 6px 8px 0px';
  assert.equal(result.scrolled, 'rgba(255, 255, 255, 0.06) 0px 1px 0px 0px, rgba(0, 0, 0, 0.9) 0px 12px 30px -22px', 'the default AppBar keeps both Velvetfin shadow layers');
  assert.equal(result.detailsDefault, 'none', 'active Details suppresses the default AppBar shadow');
  assert.deepEqual(result.detailsShadow, { active: 'none', omitted: result.scrolled, restored: 'none', off: nativeShadow, priority: '' },
   'only the active Details declaration removes the default shadow');
  assert.equal(result.unownedDetails, result.scrolled, 'a native Details route without an enhanced owner retains the default shadow');
  assert.equal(result.detailsTransparent, 'none', 'active Details suppresses the transparent AppBar native shadow');
  assert.equal(result.transparent, nativeShadow, 'transparent AppBar outside Details uses native elevation');
  assert.equal(result.off, nativeShadow, 'opt-out respects native elevation on Details');
  assert.deepEqual([result.basePriorities, result.detailsPriorities], [[''], ['']], 'the AppBar shadow declarations use normal priority');
  const transparentFill = result.transparentFill;
  const unfilteredFill = 'rgba(27, 28, 34, 0.85)';
  assert.equal(transparentFill.active, result.filtered ? 'rgba(11, 12, 15, 0.75)' : unfilteredFill,
   'the Velvetfin transparent AppBar fill wins over late stock');
  assert.equal(transparentFill.omitted, 'rgba(0, 0, 0, 0)', 'omitting the Velvetfin fill restores the native transparent fill');
  assert.equal(transparentFill.restored, transparentFill.active, 'restoring the fill recovers the Velvetfin color');
  assert.equal(transparentFill.off, transparentFill.omitted, 'opt-out uses the native transparent fill');
  assert.equal(transparentFill.priority, '', 'the transparent AppBar fill uses normal priority');
  const defaultFill = result.filtered ? 'rgba(27, 28, 34, 0.75)' : unfilteredFill;
  for (const [index, mode] of ['light', 'dark'].entries()) {
   const proof = result.scrolledPaint[index].fill;
   assert.equal(proof.active, defaultFill, `${mode} scrolled AppBar keeps the minimum Velvetfin fill over late MUI`);
   assert.equal(proof.omitted, 'rgba(27, 28, 34, 0.62)', `${mode} scrolled AppBar uses the MUI palette token after omission`);
   assert.equal(proof.restored, proof.active, `${mode} scrolled AppBar restores the minimum fill`);
   assert.equal(proof.off, ['rgb(188, 188, 188)', 'rgb(32, 32, 32)'][index], `${mode} opt-out restores the Jellyfin palette`);
  }
  assert.deepEqual(result.scrolledPaint.map(proof => proof.fill.priority), ['', ''], 'the scrolled AppBar fill uses normal priority');
  for (const proof of [...result.scrolledPaint.map(proof => proof.image), ...result.transparentImages]) {
   assert.equal(proof.priority, '', 'the AppBar background-image uses normal priority');
   assert.equal(proof.active, 'none', 'the Velvetfin image reset wins over late MUI Paper');
   assert.equal(proof.restored, proof.active, 'restoring the image rule clears the overlay');
   assert.equal(proof.off, proof.omitted, 'opt-out restores native overlay paint');
   assert.equal(proof.inlineImage, '', 'native Paper keeps the overlay token inline without setting the image inline');
   assert.equal(proof.overlayToken, 'linear-gradient(black, white)');
  }
  for (const proof of [...result.scrolledPaint.map(proof => proof.image), result.transparentImages[0]]) {
   assert.match(proof.omitted, /^linear-gradient\(/, 'omitting the image reset restores native Paper’s overlay');
  }
  assert.equal(result.transparentImages[1].omitted, 'none', 'native dark transparent AppBar independently clears the overlay');
 } finally {
  await stock.evaluate(node => node.remove());
  await detailsStyles.evaluate(node => node.remove());
 }
}

async function assertDetailsBackdropCascade(page, theme) {
 const retained = nativeFiles(root).main;
 const native = fs.readFileSync(path.join(root, retained), 'utf8');
 const stockRule = native.match(/(?<![^{}])\.itemBackdrop\{[^{}]*animation:backdrop-fadein[^{}]*\}/)?.[0];
 const keyframes = native.match(/@keyframes backdrop-fadein\{(?:[^{}]*\{[^{}]*\})+}/)?.[0];
 assert(stockRule && keyframes, 'retained native backdrop fade is present');
 const detailsStyles = await page.addStyleTag({ content: detailsCss });
 const stock = await page.addStyleTag({ content: stockRule + keyframes });
 const profiles = [{ reducedMotion: 'no-preference', forcedColors: 'none' }];
 if (engine === 'chromium') profiles.push({ reducedMotion: 'reduce', forcedColors: 'none' }, { reducedMotion: 'no-preference', forcedColors: 'active' });
 try {
  for (const media of profiles) {
   await page.emulateMedia(media);
   const proof = await page.evaluate(([theme, detailsStyles]) => {
    const root = document.documentElement, detail = document.getElementById('itemDetailPage');
    const backdrop = detail.querySelector('.itemBackdrop');
    const [rootClass, detailClass, backdropClass, backdropStyle] = [root.className, detail.className, backdrop.className, backdrop.style.cssText];
    const rootStyle = root.style.cssText;
    const music = document.createElement('h3');
    music.className = 'parentName musicParentName';
    const artwork = document.createElement('div');
    artwork.className = 'mq-detail-backdrop';
    detail.prepend(artwork);
    const nativeBackdrop = document.createElement('div');
    const nativeArt = document.createElement('div');
    nativeBackdrop.className = 'backdropContainer';
    nativeArt.className = 'backdropImage displayingBackdropImage';
    nativeBackdrop.append(nativeArt);
    document.getElementById('reactRoot').prepend(nativeBackdrop);
    root.classList.add('layout-desktop', 'mq-look-on');
    root.style.setProperty('--mq-bg-rgb', '11 12 15');
    detail.classList.remove('hide');
    detail.classList.add('mq-detail-layout', 'mq-detail-known', 'mq-detail-hero');
    backdrop.style.backgroundImage = 'url("data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==")';
    const read = () => {
     const style = getComputedStyle(backdrop);
     return { image: style.backgroundImage, fade: style.animationName, overlay: getComputedStyle(backdrop, '::after').content };
    };
    try {
     const rules = [...detailsStyles.sheet.cssRules];
     const omit = (node, property) => {
      const rule = rules.find(rule => rule.selectorText && node.matches(rule.selectorText) && rule.style.getPropertyValue(property));
      if (!rule) throw Error('Missing known Details backdrop ' + property + ' rule');
      const value = rule.style.getPropertyValue(property), priority = rule.style.getPropertyPriority(property);
      rule.style.removeProperty(property);
      try { return { priority, state: read() }; } finally { rule.style.setProperty(property, value, priority); }
     };
     const known = read(), withoutFade = omit(backdrop, 'animation'), withoutOverlay = omit(detail, '--mq-detail-native-overlay-content');
     const layerDisplay = () => getComputedStyle(artwork).display;
     const layer = { display: layerDisplay(), position: getComputedStyle(artwork).position, isolation: getComputedStyle(detail).isolation };
     const wrappers = () => [detail, ...detail.querySelectorAll('.detailPageWrapperContainer,.detailPagePrimaryContainer,.detailPageSecondaryContainer')]
      .map(node => getComputedStyle(node).backgroundColor);
     const wrapperFills = wrappers(), themeSibling = theme.nextSibling;
     let lateTheme;
     detailsStyles.after(theme);
     try { lateTheme = { overlay: read().overlay, wrappers: wrappers() }; }
     finally { theme.parentNode.insertBefore(theme, themeSibling); }
     detail.classList.remove('mq-detail-hero');
     const withoutHero = layerDisplay();
     const hideLayer = rules.find(rule => rule.selectorText && artwork.matches(rule.selectorText) && rule.style.getPropertyValue('display') === 'none');
     if (!hideLayer) throw Error('Missing the enhanced Details backdrop visibility rule');
     hideLayer.style.removeProperty('display');
     let withoutHide;
     try { withoutHide = layerDisplay(); }
     finally { hideLayer.style.setProperty('display', 'none'); }
     const restoredLayer = layerDisplay();
     detail.classList.remove('mq-detail-layout', 'mq-detail-known', 'mq-detail-hero');
     const fallback = read();
     nativeArt.classList.remove('displayingBackdropImage');
     const unavailable = read();
     nativeArt.classList.add('displayingBackdropImage');
     detail.querySelector('.nameContainer').append(music);
     const musicParent = read();
     music.remove();
     theme.sheet.disabled = true;
     root.classList.remove('mq-look-on');
     const off = read();
     return { known, withoutFade, withoutOverlay, fallback, unavailable, musicParent, off, layer, wrapperFills, lateTheme, withoutHero, withoutHide,
      restoredLayer, inline: backdrop.style.backgroundImage,
      reduced: matchMedia('(prefers-reduced-motion: reduce)').matches, forced: matchMedia('(forced-colors: active)').matches };
    } finally {
     music.remove();
     artwork.remove();
     nativeBackdrop.remove();
     theme.sheet.disabled = false;
     root.className = rootClass;
     root.style.cssText = rootStyle;
     detail.className = detailClass;
     backdrop.className = backdropClass;
     backdrop.style.cssText = backdropStyle;
    }
   }, [theme, detailsStyles]);
   assert.deepEqual([proof.reduced, proof.forced], [media.reducedMotion === 'reduce', media.forcedColors === 'active']);
   assert.deepEqual([proof.withoutFade.priority, proof.withoutOverlay.priority], ['', ''], 'known Details suppress the native fade and overlay at normal priority');
   assert.deepEqual(proof.known, { image: 'none', fade: 'none', overlay: 'none' }, 'known Details hides the native backdrop effects');
   assert.deepEqual(proof.layer, { display: 'block', position: 'fixed', isolation: 'isolate' }, 'enhanced artwork paints in a fixed, isolated layer');
   for (const fills of [proof.wrapperFills, proof.lateTheme.wrappers]) {
    assert(fills.length >= 4 && fills.every(color => /^rgba\([^)]*, 0\)$/.test(color)),
     'enhanced artwork is visible through the native wrappers in ' + JSON.stringify(media) + ': ' + JSON.stringify(fills));
   }
   assert.equal(proof.lateTheme.overlay, 'none', 'enhanced Details retains one overlay when its Theme stylesheet is later');
   assert.deepEqual([proof.withoutHero, proof.withoutHide, proof.restoredLayer], ['none', 'block', 'none'],
    'the enhanced artwork is hidden without a hero and removing the own rule exposes it');
   assert.deepEqual(proof.withoutFade.state, { ...proof.known, fade: 'backdrop-fadein' }, 'only native fade returns when its suppression is omitted');
   assert.deepEqual(proof.withoutOverlay.state, { ...proof.known, overlay: '""' }, 'only the theme overlay returns when its suppression is omitted');
   assert.deepEqual(proof.fallback, { image: proof.inline, fade: 'backdrop-fadein', overlay: '""' }, 'unknown video Details with native artwork retains the theme fallback');
   const nativeOnly = { ...proof.fallback, overlay: 'none' };
   assert.deepEqual(proof.unavailable, nativeOnly, 'the fallback requires native artwork presence');
   assert.deepEqual(proof.musicParent, nativeOnly, 'the fallback excludes native music parent headings');
   assert.deepEqual(proof.off, nativeOnly, 'look opt-out restores native inline artwork and fade');
  }
 } finally {
  await page.emulateMedia({ reducedMotion: 'no-preference', forcedColors: 'none' });
  await stock.evaluate(node => node.remove());
  await detailsStyles.evaluate(node => node.remove());
 }
}

async function assertButtonSurfaceCascade(page, theme, unfiltered) {
 const retained = nativeFiles(root).main;
 const stock = await page.addStyleTag({ content: fs.readFileSync(path.join(root, retained), 'utf8') });
 try {
  for (const order of ['stock-first', 'stock-last']) {
   const proof = await page.evaluate(([theme, unfiltered, stock, order]) => {
    if (order === 'stock-first') theme.before(stock);
    else theme.after(stock);
    const root = document.documentElement;
    const originalStyle = root.getAttribute('style');
    const selectors = ['#glass-test-controls .emby-scrollbuttons-button', '#glass-test-controls .mainDetailButtons .detailButton'];
    const buttons = selectors.map(selector => document.querySelector(selector));
    const play = document.querySelector('#itemDetailPage .btnPlay');
    const read = () => buttons.map(button => getComputedStyle(button).backgroundColor);
    const readPlay = () => getComputedStyle(play).backgroundColor;
    const tokenRules = [theme, unfiltered].flatMap(node => [...node.sheet.cssRules]
     .filter(rule => rule.conditionText?.includes('backdrop-filter') || rule.conditionText === '(display: block)')
     .flatMap(rule => [...rule.cssRules]).filter(rule => rule.selectorText === ':root' &&
      rule.style.getPropertyValue('--mq-unfiltered-surface')));
    if (!tokenRules.length) throw Error('Unsupported-filter surface token is missing');
    const tokens = tokenRules.map(rule => ({ style: rule.style,
     value: rule.style.getPropertyValue('--mq-unfiltered-surface'),
     priority: rule.style.getPropertyPriority('--mq-unfiltered-surface') }));
    try {
     root.style.setProperty('--mq-raised-rgb', '27 28 34');
     root.style.setProperty('--mq-play-bg-rgb', '235 150 70');
     const active = read();
     const playActive = readPlay();
     root.style.setProperty('--mq-unfiltered-surface', 'rgb(91 92 93 / 0.9)');
     const overridden = read();
     const playOverridden = readPlay();
     root.style.removeProperty('--mq-unfiltered-surface');
     for (const token of tokens) token.style.removeProperty('--mq-unfiltered-surface');
     let omitted;
     try { omitted = read(); }
     finally { for (const token of tokens) token.style.setProperty('--mq-unfiltered-surface', token.value, token.priority); }
     const restored = read();
     const declarations = buttons.map(button => {
      const rule = [...theme.sheet.cssRules].find(rule => rule.selectorText && button.matches(rule.selectorText) &&
       rule.style.getPropertyValue('background'));
      if (!rule) throw Error('Base button background is missing');
      const value = rule.style.getPropertyValue('background');
      const priority = rule.style.getPropertyPriority('background');
      rule.style.removeProperty('background');
      let omitted;
      try { omitted = getComputedStyle(button).backgroundColor; }
      finally { rule.style.setProperty('background', value, priority); }
      return { priority, omitted, restored: getComputedStyle(button).backgroundColor };
     });
     return { active, overridden, omitted, restored, declarations, playActive, playOverridden, playRestored: readPlay() };
    } finally {
     if (originalStyle === null) root.removeAttribute('style');
     else root.setAttribute('style', originalStyle);
    }
   }, [theme, unfiltered, stock, order]);
   assert.deepEqual(proof.active, ['rgba(27, 28, 34, 0.85)', 'rgba(27, 28, 34, 0.85)'], order + ' unsupported filters use the shared surface');
   assert.deepEqual(proof.overridden, ['rgba(91, 92, 93, 0.9)', 'rgba(91, 92, 93, 0.9)'], order + ' both base fills consume the actual surface token');
   assert.deepEqual(proof.omitted, ['rgba(27, 28, 34, 0.7)', 'rgba(255, 255, 255, 0.1)'], order + ' token omission preserves both original supported-filter fills');
   assert.deepEqual(proof.restored, proof.active, order + ' restoring the token restores both fallback surfaces');
   for (const [index, declaration] of proof.declarations.entries()) {
    assert.equal(declaration.priority, '', order + ' base fills use normal priority');
    assert.notEqual(declaration.omitted, proof.active[index], order + ' omitting the actual base fill changes its paint');
    assert.equal(declaration.restored, proof.active[index], order + ' restoring the base fill restores its paint');
   }
   assert.deepEqual([proof.playActive, proof.playOverridden, proof.playRestored], Array(3).fill('rgb(235, 150, 70)'), order + ' Play keeps its separate background');
  }
 } finally { await stock.evaluate(node => node.remove()); }
}

async function main() {
 const browser = await engines[engine].launch({ headless: true });
 try {
  for (const touch of [false, true]) {
   const context = await browser.newContext({ hasTouch: touch, isMobile: touch && engine === 'chromium' });
   const page = await context.newPage();
   await page.setContent('<style>body { background: white }</style><div id="glass-test-controls"><div class="countIndicator">1</div><div class="emby-scrollbuttons-button paper-icon-button-light">Arrow</div><div class="mainDetailButtons"><button class="detailButton">Action</button></div></div><div id="reactRoot"><div class="MuiBox-root">' + nativeHeader + '<main class="MuiBox-root">' + nativeDetails + '</main></div></div>');
   await page.evaluate(() => {
    document.querySelector('.MuiAppBar-root').style.setProperty('--Paper-overlay', 'linear-gradient(black, white)');
    document.querySelector('.MuiToolbar-root').insertAdjacentHTML('beforeend', '<span id="glass-test-header-text" class="MuiButton-textInherit">Header</span>');
    document.getElementById('itemDetailPage').classList.add('mq-detail-layout', 'hide');
   });
   await page.addStyleTag({ content: nativeDetailsCss });
   const theme = await page.addStyleTag({ content: css });
   // MUI Paper sets the token inline and emits the image through its generated one-class rule.
   await page.addStyleTag({ content: '.MuiAppBar-root { background-image: var(--Paper-overlay); }' });
   // Sample settled settings rather than transitions from the previous state.
   await page.addStyleTag({ content: '* { transition: none !important; }' });
   await assertAppBarCascade(page, theme);
   if (!touch) await assertDetailsBackdropCascade(page, theme);
   const results = await page.evaluate(() => {
    const root = document.documentElement, bar = document.querySelector('.MuiAppBar-root'), text = document.getElementById('glass-test-header-text');
    root.style.setProperty('--mq-text-rgb', '245 245 247');
    const headerImages = ['MuiAppBar-colorDefault', 'MuiAppBar-colorTransparent'].map(state => {
     bar.className = 'MuiAppBar-root ' + state;
     return { state, image: getComputedStyle(bar).backgroundImage };
    });
    const rgb = s => s.match(/[\d.]+/g).map(Number);
    const luminance = c => c.map(v => { v /= 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }).reduce((s, v, i) => s + v * [.2126, .7152, .0722][i], 0);
    const blend = (fg, bg) => fg.slice(0, 3).map((v, i) => v * (fg[3] ?? 1) + bg[i] * (1 - (fg[3] ?? 1)));
    let worst = { ratio: Infinity };
    for (const [bg, raised] of [['11 12 15','27 28 34'], ['0 0 0','20 20 23'], ['8 12 24','22 29 48']]) {
     root.style.setProperty('--mq-bg-rgb', bg); root.style.setProperty('--mq-raised-rgb', raised);
     for (const details of [false, true]) for (const state of ['MuiAppBar-colorDefault', 'MuiAppBar-colorTransparent']) for (const blur of [0, 1, 24, 48]) for (let opacity = 0; opacity <= 100; opacity++) {
      document.getElementById('itemDetailPage').classList.toggle('hide', !details);
      bar.className = 'MuiAppBar-root ' + state; root.style.setProperty('--mq-blur', blur + 'px'); root.style.setProperty('--mq-glass', opacity / 100);
      const style = getComputedStyle(bar), backdrop = blend(rgb(style.backgroundColor), [255,255,255]), foreground = blend(rgb(getComputedStyle(text).color), backdrop);
      const a = luminance(foreground), b = luminance(backdrop), ratio = (Math.max(a,b)+.05)/(Math.min(a,b)+.05);
      if (ratio < worst.ratio) worst = { ratio, bg, details, state, blur, opacity, background: style.backgroundColor };
     }
    }
    return { worst, headerImages, coarse: matchMedia('(pointer: coarse)').matches || matchMedia('(any-pointer: coarse)').matches, badge: getComputedStyle(document.querySelector('#glass-test-controls .countIndicator')).backdropFilter };
   });
   assert(results.worst.ratio >= 4.5, JSON.stringify(results.worst));
   for (const header of results.headerImages) assert.equal(header.image, 'none', JSON.stringify(header));
   if (touch) { assert(results.coarse, 'touch fixture must report coarse pointer'); assert.equal(results.badge, 'none'); }
   // Force only the support conditional on to exercise its actual declarations in engines that support filters.
   const fallbackRules = await theme.evaluate((element, condition) => {
    const matching = [...element.sheet.cssRules].filter(rule => rule instanceof CSSSupportsRule &&
     rule.conditionText.replace(/\s/g, '') === condition.replace(/\s/g, ''));
    if (matching.length !== 1) throw Error('Expected one fallback for both standard and prefixed backdrop filters');
    return [...matching[0].cssRules].map(rule => rule.cssText).join('\n');
   }, fallback);
   const unfiltered = await page.addStyleTag({ content: `@supports (display: block) { ${fallbackRules} }` });
   await assertButtonSurfaceCascade(page, theme, unfiltered);
   const alphas = await page.evaluate(() => ['#glass-test-controls .countIndicator', '#glass-test-controls .emby-scrollbuttons-button', '#glass-test-controls .mainDetailButtons .detailButton'].map(selector => Number(getComputedStyle(document.querySelector(selector)).backgroundColor.match(/[\d.]+/g)[3] ?? 1)));
   assert(alphas.every(alpha => alpha >= .85), JSON.stringify(alphas));
   const fallbackHeaders = await page.evaluate(() => {
    const bar = document.querySelector('.MuiAppBar-root');
    return ['MuiAppBar-colorDefault', 'MuiAppBar-colorTransparent'].map(state => {
     bar.className = 'MuiAppBar-root ' + state;
     const style = getComputedStyle(bar);
     return { state, color: style.backgroundColor, image: style.backgroundImage };
    });
   });
   for (const header of fallbackHeaders) {
    assert.equal(Number(header.color.match(/[\d.]+/g)[3] ?? 1), .85, JSON.stringify(header));
    assert.equal(header.image, 'none', JSON.stringify(header));
   }
   if (!touch) {
    // The fixture Details page has done its job, and its logo box sits over the test controls.
    await page.evaluate(() => { document.documentElement.classList.add('layout-desktop'); document.getElementById('itemDetailPage').remove(); });
    for (const selector of ['#glass-test-controls .emby-scrollbuttons-button', '#glass-test-controls .mainDetailButtons .detailButton']) {
     await page.locator(selector).hover();
     const contrast = await page.locator(selector).evaluate(element => {
      const style = getComputedStyle(element), rgb = value => value.match(/[\d.]+/g).slice(0, 3).map(Number);
      const luminance = channels => channels.map(v => { v /= 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }).reduce((sum, value, i) => sum + value * [.2126, .7152, .0722][i], 0);
      const a = luminance(rgb(style.color)), b = luminance(rgb(style.backgroundColor));
      return { ratio: (Math.max(a, b) + .05) / (Math.min(a, b) + .05), color: style.color, background: style.backgroundColor };
     });
     assert(contrast.ratio >= 4.5, selector + ' hover: ' + JSON.stringify(contrast));
     const hover = await page.locator(selector).evaluate((element, theme) => {
      const read = () => getComputedStyle(element).backgroundColor;
      const rule = [...theme.sheet.cssRules].find(rule => rule.selectorText?.includes(':hover') &&
       element.matches(rule.selectorText) && rule.style.getPropertyValue('background'));
      if (!rule) throw Error('Button hover fill is missing');
      const value = rule.style.getPropertyValue('background');
      const priority = rule.style.getPropertyPriority('background');
      const active = read();
      rule.style.removeProperty('background');
      let omitted;
      try { omitted = read(); }
      finally { rule.style.setProperty('background', value, priority); }
      return { active, omitted, restored: read(), priority, hovered: element.matches('.detailButton:hover, .emby-scrollbuttons-button:hover') };
     }, theme);
     assert.equal(hover.hovered, true, selector + ' receives trusted hover');
     assert.equal(hover.priority, '', selector + ' hover fill uses normal priority');
     assert.equal(hover.active, 'rgb(245, 245, 247)', selector + ' hover uses the existing foreground fill');
     assert.equal(hover.omitted, 'rgba(22, 29, 48, 0.85)', selector + ' omitting only hover restores the fallback surface');
     assert.equal(hover.restored, hover.active, selector + ' restoring hover restores its fill');
    }
   }
   console.log(engine, touch ? 'touch' : 'desktop', results.worst, 'fallback alpha', alphas);
   await context.close();
  }
 } finally { await browser.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });

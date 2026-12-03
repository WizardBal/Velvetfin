import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, globSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import stylelint from 'stylelint';
import postcss from 'postcss';
import ts from 'typescript';
import { transformSync } from 'esbuild';
import { add, sourceFiles } from './quality-ratchet.mjs';

test('lint collection rejects unattributed parsing and configuration errors', () => {
    assert.throws(() => add({}, 'a.js', null), /Unattributed/);
});

test('dangerous DOM assignment, intervals and floating promises are detected', async () => {
    const lint = new ESLint();
    const js = await lint.lintFiles(['tools/quality-fixtures/violations.js']);
    const rules = js[0].messages.map(message => message.ruleId);
    assert.ok(rules.includes('no-restricted-properties'));
    assert.ok(rules.includes('no-restricted-syntax'));
    const ts = await lint.lintFiles(['tools/quality-fixtures/floating.ts']);
    assert.ok(ts[0].messages.some(message => message.ruleId === '@typescript-eslint/no-floating-promises'));
});

test('the lint command enforces zero findings independently of the retired baseline', () => {
    const repository = fileURLToPath(new URL('..', import.meta.url));
    const results = path.join(repository, '.test-results');
    mkdirSync(results, { recursive: true });
    const scratch = mkdtempSync(path.join(results, 'lint-zero-'));
    const source = 'plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/styles/fixture.css';
    try {
        for (const name of ['package.json', 'package-lock.json', 'eslint.config.js', 'stylelint.config.js',
            'tsconfig.json', 'tools/build-web.mjs', 'tools/quality-ratchet.mjs', 'tools/stylelint-important.mjs']) {
            const destination = path.join(scratch, name);
            mkdirSync(path.dirname(destination), { recursive: true });
            copyFileSync(path.join(repository, name), destination);
        }
        const stylesheet = path.join(scratch, source);
        mkdirSync(path.dirname(stylesheet), { recursive: true });
        writeFileSync(stylesheet, '.sample {\n    left: 1px;\n}\n');
        const baseline = path.join(scratch, 'quality-baseline.json');
        const rule = 'logical-css/require-logical-properties';
        writeFileSync(baseline, JSON.stringify({ schema: 1, eslint: {}, stylelint: { [source]: { [rule]: 1 } } }));
        const run = () => spawnSync(process.execPath, ['tools/quality-ratchet.mjs', 'stylelint'], { cwd: scratch, encoding: 'utf8' });
        const violation = run();
        assert.equal(violation.status, 1, violation.stderr);
        assert.match(violation.stderr, /logical-css\/require-logical-properties/);
        unlinkSync(baseline);
        copyFileSync(path.join(repository, 'tools/quality-fixtures/ok.css'), stylesheet);
        const clean = run();
        assert.equal(clean.status, 0, clean.stderr);
        assert.throws(() => readFileSync(path.join(repository, 'quality-baseline.json')), { code: 'ENOENT' });
    } finally {
        assert.equal(realpathSync(scratch), path.join(realpathSync(results), path.basename(scratch)));
        rmSync(scratch, { recursive: true });
    }
});

test('native timeouts and intervals must go through the shared scheduler', async () => {
    const lint = new ESLint();
    const timers = ['setTimeout', 'setInterval'].flatMap(name => [name, `window.${name}`, `window["${name}"]`]);
    const [fixture] = await lint.lintText(timers.map(timer => `${timer}(() => {}, 0);`).join('\n'),
        { filePath: 'tools/quality-fixtures/timers.js' });
    assert.deepEqual(fixture.messages.filter(message => message.ruleId === 'no-restricted-syntax').map(message => message.line),
        [1, 2, 3, 4, 5, 6]);
    const core = 'plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/core/';
    const owners = await lint.lintFiles([core + 'scheduler.ts', core + 'deferred-job.ts']);
    assert.deepEqual(owners.flatMap(file => file.messages), []);
});

test('physical CSS properties are detected', async () => {
    const result = await stylelint.lint({ files: ['tools/quality-fixtures/violations.css'] });
    assert.ok(result.results[0].warnings.some(message => message.rule === 'logical-css/require-logical-properties'));
});

test('native clipping keeps one guarded legacy fallback per stylesheet', async () => {
    const styles = 'plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/styles/';
    for (const [name, selector] of [
        ['home.css', 'html:not(.mq-look-on) :where(.pageWithAbsoluteTabs, #searchPage, #itemDetailPage)'],
        ['theme-core.css', ':where([class~="pageWithAbsoluteTabs"], [id="searchPage"]) [class~="emby-scroller-container"]']
    ]) {
        const file = styles + name;
        const root = postcss.parse(readFileSync(new URL('../' + file, import.meta.url), 'utf8'));
        const fallbacks = [];
        root.walkDecls('overflow-x', decl => {
            fallbacks.push([decl.parent.selector, decl.value, decl.parent.parent.name, decl.parent.parent.params]);
        });
        assert.deepEqual(fallbacks, [[selector, 'clip', 'supports', 'not (overflow-inline: clip)']], file);
        const clipping = [];
        root.walkRules(selector, rule => {
            rule.walkDecls(/^overflow/, decl => clipping.push([decl.prop, decl.value]));
        });
        assert.deepEqual(clipping, [['overflow-inline', 'clip'], ['overflow-x', 'clip']], file);
        const unrelated = await stylelint.lint({ code: '.mq-test { height: 42px; }', codeFilename: file, ignoreDisables: true });
        assert(unrelated.results[0].warnings.some(warning => warning.rule === 'logical-css/require-logical-properties'), file);
    }
});

test('CSS declaration ordering keeps the reset before alphabetical declarations', async () => {
    const code = [
        '.mq-valid { all: unset; align-items: center; display: flex; }',
        '.mq-late-reset { align-items: center; all: unset; display: flex; }',
        '.mq-out-of-order { display: flex; align-items: center; }'
    ].join('\n');
    const lint = await stylelint.lint({ code, ignoreDisables: true });
    assert.deepEqual(lint.results[0].warnings.filter(warning => warning.rule.startsWith('order/'))
        .map(warning => warning.line), [2, 3]);
});

test('Jellyfin selector and palette names coexist with Velvetfin naming checks', async () => {
    const modifiers = [
        'mq-detail-modal--details', 'mqh-arrow--next', 'mqh-arrow--prev',
        'mqh-btn--glass', 'mqh-btn--info', 'mqh-btn--play',
        'mqh-card--library', 'mqh-card--more', 'mqh-card--service',
        'mqh-grid--poster', 'mqh-icon--play', 'mqh-pop--library',
        'mqh-pop--portrait', 'mqh-pop--touch', 'mqh-row--continue',
        'mqh-row--library', 'mqh-row--poster', 'mqh-services--bar'
    ];
    const malformedModifiers = [
        'mqh-card--', 'mqh-card---more', 'mqh-card--More', 'mqh-card--more--extra',
        'mqh-Card--more', 'mqh-card__item--more', 'other-card--more', 'mqh--more',
        'mqx-dialog--more_', 'mq-detail-modal--detailsOwned'
    ];
    const code = [
        '#pluginsPage .MuiButton-root.Mui-disabled { --jf-palette-Alert-infoColor: white; }',
        '.cardText { color: var(--jf-palette-Alert-infoColor); }',
        '#vfOwnedBadId .mqOwnedBadClass { --mq-OwnedBadProperty: white; }',
        '.mq-owned-good-class { color: white; }',
        '.itemsContainer .cardImageContainer, .listItem { color: white; }',
        '.itemsContainerFake, .cardImageContainerOwned, .listItemCustom { color: white; }',
        '.mainDetailButtons :is(.detailButton, .detailButton-content) { color: white; }',
        '.mainDetailButtonsCustom, .detailButtonFake, .detailButton-contentOwned { color: white; }',
        '.mediaInfoText { color: white; }',
        '.mediaInfoTextCustom { color: white; }',
        '.detailRibbon, .detailPagePrimaryContent { color: white; }',
        '.detailRibbonOwned, .detailPagePrimaryContentFake { color: white; }',
        ...modifiers.map(name => `.${name} { color: white; }`),
        '.mqx-panel--compact { color: white; }',
        ...malformedModifiers.map(name => `.${name} { color: white; }`),
        '#mqh-panel--selected { --mq-panel--selected: white; }'
    ].join('\n');
    const result = await stylelint.lint({ code, codeFilename: 'tools/quality-fixtures/naming.css' });
    const names = new Set(['selector-id-pattern', 'selector-class-pattern', 'custom-property-pattern']);
    const violations = result.results[0].warnings.filter(message => names.has(message.rule));
    assert.deepEqual(violations.map(message => [message.line, message.rule]).sort(([leftLine, leftRule], [rightLine, rightRule]) => leftLine - rightLine || leftRule.localeCompare(rightRule)), [
        [3, 'custom-property-pattern'], [3, 'selector-class-pattern'], [3, 'selector-id-pattern'],
        [6, 'selector-class-pattern'], [6, 'selector-class-pattern'], [6, 'selector-class-pattern'],
        [8, 'selector-class-pattern'], [8, 'selector-class-pattern'], [8, 'selector-class-pattern'],
        [10, 'selector-class-pattern'],
        [12, 'selector-class-pattern'], [12, 'selector-class-pattern'],
        ...malformedModifiers.map((_, index) => [14 + modifiers.length + index, 'selector-class-pattern']),
        [14 + modifiers.length + malformedModifiers.length, 'custom-property-pattern'],
        [14 + modifiers.length + malformedModifiers.length, 'selector-id-pattern']
    ]);
});

test('WebKit backdrop fallbacks are paired and unrelated prefixes still warn', async () => {
    const code = `.mqh-icon {
    -webkit-backdrop-filter: none;
    backdrop-filter: none;
    -webkit-user-select: none;
    user-select: none;
}`;
    const lint = await stylelint.lint({ code, codeFilename: 'tools/quality-fixtures/backdrop-pair.css', ignoreDisables: true });
    assert.deepEqual(lint.results[0].warnings.filter(warning => warning.rule === 'property-no-vendor-prefix')
        .map(warning => warning.line), [4], 'only the known WebKit backdrop property is exempt');

    const assertPair = declaration => {
        const standard = declaration.parent.nodes.filter(node => node.type === 'decl' && node.prop === 'backdrop-filter');
        assert.deepEqual(standard.map(node => [node.value, Boolean(node.important)]),
            [[declaration.value, Boolean(declaration.important)]], 'the standard property has the same value and priority');
    };
    let authoredFallbacks = 0;
    for (const file of sourceFiles().filter(file => file.endsWith('.css'))) {
        const css = postcss.parse(readFileSync(new URL('../' + file, import.meta.url), 'utf8'));
        css.walkDecls('-webkit-backdrop-filter', declaration => { assertPair(declaration); authoredFallbacks++; });
    }
    assert(authoredFallbacks > 0, 'the compatibility rule covers shipped fallbacks');
    for (const standard of ['', 'backdrop-filter: blur(1px);', 'backdrop-filter: none !important;']) {
        const rule = postcss.parse(`.mqh-icon { -webkit-backdrop-filter: none; ${standard} }`).first;
        assert.throws(() => assertPair(rule.first), { code: 'ERR_ASSERTION' });
    }
});

test('Home retains only its two paired WebKit selection and mask fallbacks', async () => {
    const home = 'plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/styles/home.css';
    const expected = new Map([['-webkit-user-select', '.mqh-hero'], ['-webkit-mask-image', '.mqh-hero-ambient']]);
    const observed = [];
    for (const file of sourceFiles().filter(file => file.endsWith('.css'))) {
        const css = postcss.parse(readFileSync(new URL('../' + file, import.meta.url), 'utf8'));
        css.walkDecls(/^-webkit-(?:user-select|mask-image)$/, fallback => {
            const standard = fallback.next();
            assert.equal(file, home);
            assert.equal(fallback.parent.selector, expected.get(fallback.prop));
            assert.equal(standard?.prop, fallback.prop.slice('-webkit-'.length));
            assert.equal(standard.value, fallback.value);
            assert.equal(Boolean(standard.important), Boolean(fallback.important));
            observed.push(fallback.prop);
        });
    }
    assert.deepEqual(observed.sort(), [...expected.keys()].sort());

    const vendorWarnings = report => report.results[0].warnings.filter(warning => warning.rule === 'property-no-vendor-prefix');
    assert.deepEqual(vendorWarnings(await stylelint.lint({ files: [home], ignoreDisables: true })), []);
    const otherSheet = await stylelint.lint({
        code: '.mq-test { -webkit-user-select: none; -webkit-mask-image: none; }',
        codeFilename: 'tools/quality-fixtures/unrelated-prefix.css', ignoreDisables: true
    });
    assert.equal(vendorWarnings(otherSheet).length, 2);
    const otherProperty = await stylelint.lint({
        code: '.mq-test { -webkit-transform: scale(2); }', codeFilename: home, ignoreDisables: true
    });
    assert.equal(vendorWarnings(otherProperty).length, 1);
});

test('verified native selectors and radius properties remain exact and namespace-specific', async () => {
    // Primary-source contract: Jellyfin 12.2 CSS, generated HTML/JS and native theme classes.
    const nativeNames = [
        'actionSheetMenuItem', 'backdropContainer', 'backgroundContainer', 'backgroundContainer-transparent',
        'btnCardOptions', 'btnFilter-wrapper', 'btnFilterWithBubble', 'btnPlay', 'btnUserRating', 'buttonActive',
        'cardBox', 'cardContent', 'cardFooter', 'cardOverlayButton', 'cardOverlayButton-centered',
        'cardOverlayButton-hover', 'cardOverlayContainer', 'cardOverlayFab-primary', 'cardPadder', 'cardScalable',
        'checkboxOutline', 'countIndicator', 'defaultCardBackground2', 'defaultCardBackground3', 'detailButton-icon',
        'detailImageContainer', 'detailLogo', 'detailPagePrimaryContainer', 'detailPageSecondaryContainer',
        'detailPageWrapperContainer', 'detailSection', 'detailSectionContent', 'detailsGroupItem',
        'displayingBackdropImage', 'editItemMetadataForm', 'filterButtonBubble', 'filterIndicator', 'formDialogFooter',
        'fullSyncIndicator', 'futureLyric', 'guideScroller', 'headerButton', 'headerRight', 'headerUserButton',
        'homeSectionsContainer', 'infoBanner', 'infoWrapper', 'innerCardFooter', 'innerCardFooterClear',
        'itemBackdrop', 'itemDetailsGroup', 'itemExternalLinks', 'itemGenres', 'itemLinearProgress', 'itemMiscInfo',
        'itemName', 'itemProgressBar', 'itemProgressBarForeground', 'itemSelectionPanel', 'itemTags',
        'listItem-bottomoverview', 'listItem-content', 'listItem-overview', 'listItemBody', 'listItemIcon',
        'listItemIcon-transparent', 'listItemImage', 'listItemImageButton', 'listViewUserDataButtons',
        'mdl-radio__button', 'mdl-radio__circles', 'mdl-radio__focus-circle', 'mdl-spinner__layer',
        'mediaInfoOfficialRating', 'mediaSourceIndicator', 'metadataEditorPage', 'metadataSidebarIcon',
        'multiSelectCheckboxOutline', 'musicParentName', 'nextUpItems', 'nextUpSection', 'pageWithAbsoluteTabs',
        'parentName', 'parentNameLast', 'pastLyric', 'playedIndicator', 'scrollX', 'searchSuggestionsList',
        'sectionTitle', 'sectionTitle-cards', 'sectionTitleTextButton', 'skinHeader', 'subtitleFeaturePillow',
        'timeslotHeaders', 'trackSelections', 'transparentDocument', 'upNextDialog-countdownText',
        'userPreferencesPage', 'verticalSection', 'visualCardBox', 'withBackdrop'
    ];
    // The card variable is native CSS; the shape variable is generated by native MUI's jf prefix and shape path.
    const nativeProperties = ['jf-card-borderRadius', 'jf-shape-borderRadius'];
    assert.equal(nativeNames.length, 101);
    assert.equal(new Set(nativeNames).size, nativeNames.length);
    const cases = [
        ...nativeNames.map(name => [`.${name} { color: white; }`, []]),
        ...nativeProperties.map(name => [`.mq-test { --${name}: 4px; }`, []]),
        ...nativeNames.map(name => [`.${name}Owned { color: white; }`, ['selector-class-pattern']]),
        ...nativeNames.map(name => [`#${name} { color: white; }`, ['selector-id-pattern']]),
        ...nativeNames.map(name => [`.mq-test { --${name}: white; }`, ['custom-property-pattern']]),
        ...nativeProperties.map(name => [`.${name} { color: white; }`, ['selector-class-pattern']]),
        ...nativeProperties.map(name => [`#${name} { color: white; }`, ['selector-id-pattern']]),
        ...nativeProperties.map(name => [`.mq-test { --${name}Owned: 4px; }`, ['custom-property-pattern']]),
        ...['jf-UnknownRadius', 'jf-card-UnknownRadius', 'jf-shape-UnknownRadius'].map(name =>
            [`.mq-test { --${name}: 4px; }`, ['custom-property-pattern']])
    ];
    const code = cases.map(([line]) => line).join('\n');
    const result = await stylelint.lint({ code, codeFilename: 'tools/quality-fixtures/naming.css' });
    const namingRules = new Set(['selector-id-pattern', 'selector-class-pattern', 'custom-property-pattern']);
    const actual = new Map();
    for (const warning of result.results[0].warnings.filter(item => namingRules.has(item.rule))) {
        const rules = actual.get(warning.line) ?? [];
        rules.push(warning.rule);
        actual.set(warning.line, rules);
    }
    for (const [index, [line, expected]] of cases.entries()) {
        assert.deepEqual(actual.get(index + 1) ?? [], expected, line);
    }
});

test('authored CSS permits only individually explained important declarations', async () => {
    async function warnings(code, codeFilename) {
        const result = await stylelint.lint({ code, codeFilename, ignoreDisables: true });
        return result.results[0].warnings.filter(item => item.rule === 'velvetfin/annotated-important');
    }
    for (const filename of [
        'tools/quality-fixtures/modular-test.css',
        'plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/styles/home.css',
        'plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/styles/pages/details.css',
        'plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/styles/theme-core.css'
    ]) {
        for (const [code, expected] of [
            ['.a { display: none !important; }', 1],
            ['.a { /* velvetfin-allow-important: Match native dialog visibility. */ display: none !important; }', 0],
            ['.a { /* velvetfin-allow-important: yes */ display: none !important; }', 1],
            ['.a { /* velvetfin-allow-important: Match native dialog visibility. */ display: none !important; color: red !important; }', 1],
            ['/* stylelint-disable */ .a { display: none !important; }', 1]
        ]) {
            assert.equal((await warnings(code, filename)).length, expected, filename + ': ' + code);
        }
    }
});

test('dashboard CSS requires an explanation for each native cascade override', async () => {
    const codeFilename = 'plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/styles/admin/dashboard.css';
    const code = '.mq-admin { /* velvetfin-allow-important: Match Jellyfin’s important dialog reset. */ outline: 2px solid Highlight !important; color: red !important; }';
    const result = await stylelint.lint({ code, codeFilename, ignoreDisables: true });
    const rules = result.results[0].warnings.map(message => message.rule);
    assert.equal(rules.filter(rule => rule === 'velvetfin/annotated-important').length, 1);
    assert(!rules.includes('declaration-no-important'));
});

test('the lint gate selects authored files and omits their generated copies', () => {
    const files = sourceFiles();
    const plugin = 'plugin/src/Jellyfin.Plugin.Velvetfin';
    for (const name of ['home.css', 'theme-core.css']) {
        assert(files.includes(plugin + '/Web/src/styles/' + name));
        assert(!files.includes(plugin + '/Assets/' + name));
    }
    assert(files.includes(plugin + '/Web/src/styles/admin/dashboard.css'), 'Dashboard is authored under admin');
    assert(!files.includes(plugin + '/Web/src/styles/dashboard.css'), 'Old Dashboard source is gone');
    assert(!files.includes(plugin + '/Assets/dashboard.css'));
    assert(files.includes(plugin + '/Web/src/styles/pages/browse.css'));
    assert(!files.includes(plugin + '/Assets/browse.css'));
    assert(files.includes(plugin + '/Web/src/styles/pages/customize.css'));
    assert(!files.includes(plugin + '/Assets/customize.css'));
    assert(files.includes(plugin + '/Web/src/styles/pages/details.css'));
    assert(!files.includes(plugin + '/Assets/details.css'));
    assert(files.includes(plugin + '/Web/src/styles/pages/sidebar.css'));
    assert(!files.includes(plugin + '/Assets/sidebar.css'));
    assert(files.includes(plugin + '/Web/src/main.ts'));
    assert(!files.includes(plugin + '/Web/src/main.js'));
    assert(!files.includes(plugin + '/Assets/velvetfin.js'));
    assert(!files.includes(plugin + '/Assets/customize.js'));
    assert(!files.includes(plugin + '/Assets/details.js'));
    assert(!files.includes(plugin + '/Assets/repairs.js'));
    assert(!files.includes(plugin + '/Assets/browse.js'));
    assert(!files.includes(plugin + '/Assets/services.js'));
    assert(!files.includes(plugin + '/Assets/preview.js'));
    assert(!files.includes(plugin + '/Assets/sidebar.js'));
});

test('authored and shipped CSS stay within twenty important declarations', () => {
    const root = fileURLToPath(new URL('../', import.meta.url));
    const authored = sourceFiles().filter(file => file.endsWith('.css'));
    const shipped = globSync('plugin/src/Jellyfin.Plugin.Velvetfin/Assets/*.css', { cwd: root });
    assert(authored.length > 0 && shipped.length > 0, 'both authored and shipped stylesheets are required');
    const count = files => files.reduce((total, file) => {
        let important = 0;
        postcss.parse(readFileSync(path.join(root, file), 'utf8'), { from: file }).walkDecls(declaration => {
            if (declaration.important) important++;
        });
        return total + important;
    }, 0);
    const authoredCount = count(authored);
    const shippedCount = count(shipped);
    assert.equal(shippedCount, authoredCount, 'the browser build must preserve the authored important declaration count');
    assert(authoredCount <= 20,
        `CSS priority budget exceeded: authored ${authoredCount}, shipped ${shippedCount}, maximum 20`);
});

const previewInclude = '/* @velvetfin-include components/preview.css */\n';
const cardInclude = '/* @velvetfin-include components/card.css */\n';
const homePageInclude = '/* @velvetfin-include pages/home.css */\n';

test('the browser build validates Home CSS includes and rejects only runtime import cycles', () => {
    const results = fileURLToPath(new URL('../.test-results/', import.meta.url));
    mkdirSync(results, { recursive: true });
    const scratch = mkdtempSync(path.join(results, 'browser-import-cycle-'));
    try {
        const build = path.join(scratch, 'tools', 'build-web.mjs');
        const plugin = path.join(scratch, 'plugin/src/Jellyfin.Plugin.Velvetfin');
        const source = path.join(plugin, 'Web/src');
        mkdirSync(path.dirname(build));
        mkdirSync(path.join(plugin, 'Assets'), { recursive: true });
        mkdirSync(path.join(source, 'styles/components'), { recursive: true });
        mkdirSync(path.join(source, 'styles/pages'), { recursive: true });
        mkdirSync(path.join(source, 'styles/admin'), { recursive: true });
        copyFileSync(new URL('./build-web.mjs', import.meta.url), build);
        const home = '.before-home { display: block; }\n' + homePageInclude +
            '.before-card { display: block; }\n' + cardInclude + '.before-preview { display: block; }\n' + previewInclude +
            '.after-preview { display: none; }\n';
        const files = {
            'boot.ts': "import './entry';",
            'customize-entry.ts': "import './entry';",
            'details-entry.ts': "import './entry';",
            'repairs-entry.ts': "import './entry';",
            'browse-entry.ts': "import './entry';",
            'services-entry.ts': "import './entry';",
            'preview-entry.ts': "import './entry';",
            'sidebar-entry.ts': "import './entry';",
            'main.ts': "import './entry';",
            'entry.ts': "import { leaf } from './middle'; import { other } from './other'; export interface Marker {} console.log(leaf, other);",
            'middle.ts': "export { leaf } from './leaf';",
            'other.ts': "import { leaf } from './leaf'; export const other = leaf;",
            'leaf.ts': "import type { Marker } from './entry'; export const leaf: Marker = {};",
            'styles/tokens.css': '',
            'styles/home.css': home,
            'styles/pages/home.css': '.home-page { display: grid; }\n',
            'styles/components/card.css': '.card { display: block; }\n',
            'styles/components/preview.css': '.preview { display: grid; }\n',
            'styles/pages/browse.css': '.browse { display: block; }\n',
            'styles/pages/customize.css': '.customize { display: inline-flex; }\n',
            'styles/pages/sidebar.css': '.sidebar { display: flex; }\n',
            'styles/pages/details.css': '.details { display: flex; }\n',
            'styles/theme-core.css': '/* @velvetfin-include pages/search.css */\n/* @velvetfin-include pages/settings.css */\n' +
                '/* @velvetfin-include components/slider.css */\n',
            'styles/pages/search.css': '',
            'styles/pages/settings.css': '',
            'styles/components/slider.css': '',
            'styles/admin/dashboard.css': ''
        };
        for (const [file, content] of Object.entries(files)) writeFileSync(path.join(source, file), content);
        const run = (...args) => spawnSync(process.execPath, [build, ...args], { encoding: 'utf8' });
        const compiled = run();
        assert.equal(compiled.status, 0, compiled.stderr);
        const matching = run('--check');
        assert.equal(matching.status, 0, matching.stderr);
        const asset = name => readFileSync(path.join(plugin, 'Assets', name), 'utf8');
        assert.equal(asset('browse.css'), '.browse{display:block}\n');
        assert.equal(asset('customize.css'), '.customize{display:inline-flex}\n');
        assert.equal(asset('sidebar.css'), '.sidebar{display:flex}\n');
        assert.equal(asset('details.css'), '.details{display:flex}\n');
        assert.doesNotMatch(asset('home.css') + asset('theme-core.css'), /\.(?:browse|customize|sidebar|details)\{/);

        const homeFile = path.join(source, 'styles/home.css');
        for (const [fragment, include] of [
            ['pages/home.css', homePageInclude], ['components/card.css', cardInclude],
            ['components/preview.css', previewInclude]
        ]) {
            const omitted = home.replace(include, '');
            for (const [fault, content] of [['missing', omitted], ['duplicate', home + include]]) {
                writeFileSync(homeFile, content);
                const rejected = run('--check');
                assert.equal(rejected.status, 1, fault + ' ' + fragment + ': ' + rejected.stderr);
                assert(rejected.stderr.includes(`Expected one ${fragment} marker in home.css`), rejected.stderr);
            }
            writeFileSync(homeFile, omitted + include);
            const misplaced = run('--check');
            assert.equal(misplaced.status, 1, misplaced.stderr);
            assert.match(misplaced.stderr, /Rebuild stale browser assets with npm run build: home\.css/);
        }
        writeFileSync(homeFile, home);

        writeFileSync(path.join(source, 'leaf.ts'), "import './entry'; export const leaf = {};");
        const cycle = run('--check');
        assert.equal(cycle.status, 1, cycle.stderr);
        const prefix = 'plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/';
        const diagnostic = cycle.stderr.match(/^Error: Circular browser import: (.+)$/m);
        assert(diagnostic, cycle.stderr);
        const chain = diagnostic[1].split(' -> ');
        const expected = ['entry.ts', 'middle.ts', 'leaf.ts'].map(file => prefix + file);
        assert.equal(chain.length, expected.length + 1);
        assert.equal(chain[0], chain.at(-1));
        const start = chain.indexOf(expected[0]);
        assert(start >= 0);
        assert.deepEqual(chain.slice(start, -1).concat(chain.slice(0, start)), expected);
    } finally {
        rmSync(scratch, { recursive: true });
    }
});

test('Home CSS emits all its authored sources in the required cascade order', async () => {
    const plugin = 'plugin/src/Jellyfin.Plugin.Velvetfin';
    const tokens = plugin + '/Web/src/styles/tokens.css';
    const home = plugin + '/Web/src/styles/home.css';
    const homePage = plugin + '/Web/src/styles/pages/home.css';
    const browse = plugin + '/Web/src/styles/pages/browse.css';
    const customize = plugin + '/Web/src/styles/pages/customize.css';
    const details = plugin + '/Web/src/styles/pages/details.css';
    const preview = plugin + '/Web/src/styles/components/preview.css';
    const card = plugin + '/Web/src/styles/components/card.css';
    const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
    assert(sourceFiles().includes(tokens));
    assert(sourceFiles().includes(browse), 'Browse rules are an authored stylesheet');
    assert(sourceFiles().includes(customize), 'Customize rules are an authored stylesheet');
    assert(sourceFiles().includes(details), 'Details rules are an authored stylesheet');
    assert(sourceFiles().includes(preview), 'Preview rules are an authored component stylesheet');
    assert(sourceFiles().includes(card), 'Card rules are an authored component stylesheet');
    assert(sourceFiles().includes(homePage), 'Hero navigation and rows are authored in the Home page stylesheet');
    const tokenCss = read(tokens), homeCss = read(home), homePageCss = read(homePage);
    const browseCss = read(browse), customizeCss = read(customize);
    const detailsCss = read(details), previewCss = read(preview), cardCss = read(card);
    const layerOrder = ['tokens', 'base', 'components', 'pages', 'admin', 'overrides']
        .map(name => 'velvetfin.' + name).join(', ');
    const overlayValues = { customize: '1350', 'library-preview': '2000', 'detail-page': '2000',
        'detail-overlay': '2001', 'cast-dialog': '3000' };
    const tokenSyntax = postcss.parse(tokenCss);
    const assertOverlayTokens = syntax => {
        const orders = syntax.nodes.filter(node => node.type === 'atrule' && node.name === 'layer' && !node.nodes);
        assert.equal(orders.length, 1, 'one top-level declaration sets the layer order');
        assert.deepEqual(orders[0].params.split(',').map(name => name.trim()), layerOrder.split(', '));
        const layers = [];
        syntax.walkAtRules('layer', layer => {
            if (layer.params === 'velvetfin.tokens' && layer.nodes) layers.push(layer);
        });
        assert.equal(layers.length, 1, 'the overlay tokens have one cascade layer');
        const layer = layers[0];
        assert.equal(layer.parent, syntax, 'the overlay layer is top-level');
        assert(syntax.nodes.indexOf(orders[0]) < syntax.nodes.indexOf(layer), 'declare order before adding values');
        const owners = layer.nodes.filter(node => node.type !== 'comment');
        assert.equal(owners.length, 1, 'the overlay layer has one direct owner');
        assert.equal(owners[0].type, 'rule');
        assert.equal(owners[0].selector, ':root', 'overlay defaults belong directly to the document root');
        const declarations = owners[0].nodes.filter(node => node.type !== 'comment');
        assert.deepEqual(declarations.map(node => node.type), Object.keys(overlayValues).map(() => 'decl'));
        assert.deepEqual(declarations.map(node => [node.prop, node.value, Boolean(node.important)]),
            Object.entries(overlayValues).map(([name, value]) => ['--mq-layer-' + name, value, false]));
    };
    assertOverlayTokens(tokenSyntax);
    const rejectOverlayMutation = (name, mutate) => {
        const syntax = tokenSyntax.clone();
        const order = syntax.nodes.find(node => node.type === 'atrule' && node.name === 'layer' && !node.nodes);
        const layer = syntax.nodes.find(node => node.type === 'atrule' && node.name === 'layer' && node.params === 'velvetfin.tokens');
        const owner = layer.nodes.find(node => node.type === 'rule');
        mutate({ syntax, order, layer, owner });
        assert.throws(() => assertOverlayTokens(syntax), { code: 'ERR_ASSERTION' }, name);
    };
    rejectOverlayMutation('wrong layer', ({ layer }) => { layer.params = 'velvetfin.pages'; });
    rejectOverlayMutation('wrong selector scope', ({ owner }) => { owner.selector = '.mqh-root'; });
    rejectOverlayMutation('missing token', ({ owner }) => { owner.nodes.find(node => node.type === 'decl').remove(); });
    rejectOverlayMutation('changed token value', ({ owner }) => { owner.nodes.find(node => node.type === 'decl').value = '1351'; });
    rejectOverlayMutation('duplicate token', ({ owner }) => { owner.append(owner.nodes.find(node => node.type === 'decl').clone()); });
    rejectOverlayMutation('important token', ({ owner }) => { owner.nodes.find(node => node.type === 'decl').important = true; });
    rejectOverlayMutation('layer order after its values', ({ syntax, order }) => { syntax.append(order); });
    const cardSizes = tokenCss.match(/^:root \{([^{}]*)\}/m);
    assert.ok(cardSizes, 'the base card-size values are available without layers');
    assert.deepEqual(Array.from(cardSizes[1].matchAll(/--mq-cols-([a-z-]+): (\d+);/g), match => match.slice(1)),
        [['small', '4'], ['medium', '3'], ['large', '3'], ['x-large', '2']]);
    assert.doesNotMatch(homeCss, /F-05: JS-owned Details layout/);
    assert.match(detailsCss, /^\/\* F-05: JS-owned Details layout/);
    assert.match(detailsCss, /\.mq-detail-modal-body \.mq-detail-artwork-focus/);
    const homeSyntax = postcss.parse(homeCss);
    const customizeSyntax = postcss.parse(customizeCss);
    const customizeMaximums = [];
    customizeSyntax.walkRules('.mqx-panel', rule => {
        const heights = rule.nodes.filter(node => node.type === 'decl' && node.prop === 'max-block-size').map(node => node.value);
        if (heights.length) customizeMaximums.push(heights);
    });
    assert.deepEqual(customizeMaximums, [['calc(100vh - 88px)', 'calc(100dvh - 88px)'], ['86vh', '86dvh']],
        'Customize keeps the viewport-height fallback ahead of the dynamic value in both layouts');
    const previewRules = syntax => syntax.nodes.filter(node => node.type === 'rule' && node.selector === '.mqh-pop');
    assert.equal(previewRules(homeSyntax).length, 0, 'the base Preview rule has no duplicate in Home');
    const [basePreview, ...duplicatePreviews] = previewRules(postcss.parse(previewCss));
    assert.ok(basePreview, 'the base Preview selector belongs to the component');
    assert.equal(duplicatePreviews.length, 0, 'the component defines the base Preview selector once');
    assert.deepEqual(basePreview.nodes.filter(node => node.type === 'decl' && node.prop === 'position')
        .map(node => [node.value, Boolean(node.important)]), [['absolute', false]]);
    assert.match(previewCss, /\.mqh-pop--touch/);
    assert.match(previewCss, /\.mqh-cast-scrim/);
    assert.equal(homeCss.split(previewInclude).length, 2, 'one include owns the Preview rules');
    const cardRules = syntax => syntax.nodes.filter(node => node.type === 'rule' && node.selector === '.mqh-card');
    assert.equal(cardRules(homeSyntax).length, 0, 'the base Card rule has no duplicate in Home');
    const [baseCard, ...duplicateCards] = cardRules(postcss.parse(cardCss));
    assert.ok(baseCard, 'the base Card selector belongs to the component');
    assert.equal(duplicateCards.length, 0, 'the component defines the base Card selector once');
    assert.deepEqual(baseCard.nodes.filter(node => node.type === 'decl' && node.prop === 'position')
        .map(node => [node.value, Boolean(node.important)]), [['relative', false]]);
    assert.match(cardCss, /\.mqh-art \.mqh-bar/);
    assert.match(cardCss, /\.mqh-meta-line/);
    const assertForcedFocus = syntax => {
        const owners = [];
        syntax.walkRules(rule => {
            if (rule.selectors.includes('.mqx-hbtn:focus-visible') && rule.parent.type === 'atrule') owners.push(rule);
        });
        assert.equal(owners.length, 1, 'Customize has one forced-colors focus rule');
        const owner = owners[0];
        assert.equal(owner.parent.type, 'atrule');
        assert.equal(owner.parent.name, 'media');
        assert.equal(owner.parent.params, '(forced-colors: active)');
        assert.deepEqual(owner.nodes.filter(node => node.type === 'decl' && node.prop === 'outline')
            .map(node => [node.value, Boolean(node.important)]), [['2px solid Highlight', true]]);
    };
    assertForcedFocus(homeSyntax);
    for (const mutation of ['wrong selector', 'wrong scope', 'missing outline', 'wrong value', 'normal priority']) {
        const syntax = homeSyntax.clone();
        let owner;
        syntax.walkRules(rule => {
            if (rule.selectors.includes('.mqx-hbtn:focus-visible') && rule.parent.type === 'atrule') owner = rule;
        });
        const outline = owner.nodes.find(node => node.type === 'decl' && node.prop === 'outline');
        if (mutation === 'wrong selector') owner.selector = owner.selector.replace('.mqx-hbtn:focus-visible', '.mqx-other:focus-visible');
        if (mutation === 'wrong scope') owner.parent.params = '(forced-colors: none)';
        if (mutation === 'missing outline') outline.remove();
        if (mutation === 'wrong value') outline.value = '1px solid Highlight';
        if (mutation === 'normal priority') outline.important = false;
        assert.throws(() => assertForcedFocus(syntax), { code: 'ERR_ASSERTION' }, mutation);
    }
    assert.equal(homeCss.split(cardInclude).length, 2, 'one include owns the Card rules');
    assert.doesNotMatch(homeCss, /^\.mqh-hero-controls \{\n    align-items: center;/m);
    assert.match(homePageCss, /^\.mqh-hero-controls \{\n    align-items: center;/);
    assert.match(homePageCss, /\.mqh-rows \{/);
    assert.match(browseCss, /\.mqh-browse-back:focus-visible,\n\.mqh-seg button:focus-visible,/);
    assert.equal(homeCss.split(homePageInclude).length, 2, 'one include owns the Home page rules');
    const lint = await stylelint.lint({ files: [tokens, card, preview, homePage, browse, customize].map(file => fileURLToPath(new URL('../' + file, import.meta.url))),
        ignoreDisables: true });
    assert.deepEqual(lint.results.flatMap(result => result.warnings), [], 'Tokens, Card, Preview, Browse, Customize and the Home page pass Stylelint without a baseline');
    const { stylesheet } = await import('./build-web.mjs');
    const output = await stylesheet('home.css');
    const shipped = readFileSync(new URL('../' + plugin + '/Assets/home.css', import.meta.url));
    assert(output.equals(shipped), 'the Home includes preserve the committed stylesheet byte for byte');
    const orderedHome = homeCss.replace(homePageInclude, homePageCss).replace(cardInclude, cardCss).replace(previewInclude, previewCss);
    const css = tokenCss + orderedHome;
    const compact = source => transformSync(source, { loader: 'css', minifyWhitespace: true, charset: 'utf8' }).code;
    assert.equal(output.toString('utf8'), compact(css), 'the source-order checks describe the emitted Home rules');
    const emittedDetails = compact(detailsCss);
    assert.equal((await stylesheet('details.css')).toString('utf8'), emittedDetails);
    assert.equal(read(plugin + '/Assets/details.css'), emittedDetails, 'the separate Details asset contains its complete authored rules');
    const emittedBrowse = compact(browseCss);
    assert.equal((await stylesheet('browse.css')).toString('utf8'), emittedBrowse);
    assert.equal(read(plugin + '/Assets/browse.css'), emittedBrowse, 'the separate Browse asset contains its complete authored rules');
    const emittedCustomize = compact(customizeCss);
    assert.equal((await stylesheet('customize.css')).toString('utf8'), emittedCustomize);
    assert.equal(read(plugin + '/Assets/customize.css'), emittedCustomize, 'the separate Customize asset contains its complete authored rules');
    assert(!output.toString('utf8').includes(emittedDetails.trimEnd()), 'Home keeps the Details rules out of its startup asset');
    assert(!output.toString('utf8').includes(emittedBrowse.trimEnd()), 'Home keeps the Browse rules out of its startup asset');
    assert(!output.toString('utf8').includes(emittedCustomize.trimEnd()), 'Home keeps the Customize rules out of its startup asset');
    assert(!(await stylesheet('theme-core.css')).toString('utf8').includes(emittedDetails.trimEnd()), 'the base look keeps the Details rules out of its startup asset');
    const declarations = Array.from(css.matchAll(/^\s*--mq-layer-[a-z-]+:/gm));
    assert.equal(declarations.length, Object.keys(overlayValues).length, 'all overlay defaults live in the token layer');
    const consumers = Array.from((css + detailsCss + customizeCss).matchAll(/z-index: var\(--mq-layer-([a-z-]+)(?:, (\d+))?\);/g), match => match.slice(1));
    assert.deepEqual(consumers.sort(), Object.entries(overlayValues).sort(), 'every overlay uses its numeric fallback');
    const cardStart = css.indexOf(cardCss), arrows = css.indexOf('/* Continue Watching cards have two lines');
    const pageStart = css.indexOf(homePageCss);
    assert(pageStart >= 0 && cardStart >= pageStart + homePageCss.length, 'Home page rules stay before Card rules');
    assert.equal(css.lastIndexOf(homePageCss), pageStart, 'Home page rules are emitted once');
    const sharedFocus = css.indexOf('.mqh-root :is(a, button, input, select, textarea, [tabindex]):focus-visible,', cardStart);
    assert(arrows >= 0 && cardStart > arrows && sharedFocus >= cardStart + cardCss.length,
        'Card stays between Continue Watching arrows and shared focus rules');
    assert.equal(css.lastIndexOf(cardCss), cardStart, 'Card rules are emitted once');
    const homeFocus = css.indexOf('.mqh-btn:focus-visible,');
    const headerButtonBase = css.indexOf('.mqx-hbtn {');
    assert(headerButtonBase >= 0 && homeFocus > headerButtonBase, 'Normal Home focus follows the Home control bases');
    const browseFocus = browseCss.indexOf('.mqh-browse-back:focus-visible,');
    const pagerBase = browseCss.indexOf('.mqh-pager-btn {');
    assert(pagerBase >= 0 && browseFocus > pagerBase, 'Browse focus follows Browse control bases');
    const customizeFocus = customizeCss.indexOf('.mqx-panel button:focus-visible,');
    const lastCustomizeBase = customizeCss.indexOf('.mqx-seg button {');
    assert(lastCustomizeBase >= 0 && customizeFocus > lastCustomizeBase, 'Customize focus follows Customize control bases');
    const assertPreviewPosition = source => {
        const syntax = postcss.parse(source);
        const action = syntax.nodes.find(node => node.type === 'rule' && node.selector.includes('.mqh-pop') && node.selector.endsWith('.mqh-icon:disabled'));
        const services = syntax.nodes.find(node => node.type === 'rule' && node.selector === '.mqh-services');
        assert(action && services, 'the native action state and Streaming services rules remain present');
        const previewStart = source.indexOf(previewCss);
        assert(previewStart >= 0, 'Preview rules are emitted');
        assert.equal(source.lastIndexOf(previewCss), previewStart, 'Preview rules are emitted once');
        assert(previewStart > action.source.end.offset && previewStart + previewCss.length <= services.source.start.offset,
            'Preview stays between the action state and Streaming services rules');
    };
    assertPreviewPosition(css);
    const withoutPreview = css.replace(previewCss, '');
    assert.throws(() => assertPreviewPosition(withoutPreview), { code: 'ERR_ASSERTION' }, 'missing Preview rules');
    assert.throws(() => assertPreviewPosition(css.replace(previewCss, previewCss + previewCss)),
        { code: 'ERR_ASSERTION' }, 'duplicated Preview rules');
    const serviceBoundary = postcss.parse(withoutPreview).nodes.find(node => node.type === 'rule' && node.selector === '.mqh-services');
    const afterServices = serviceBoundary.source.end.offset + 1;
    const misplacedPreview = withoutPreview.slice(0, afterServices) + '\n' + previewCss + withoutPreview.slice(afterServices);
    assert.throws(() => assertPreviewPosition(misplacedPreview), { code: 'ERR_ASSERTION' }, 'Preview after Streaming services');
    assert.doesNotMatch(css, /velvetfin-include/);
});

test('Search, Settings and native slider CSS ship once in cascade order', async () => {
    const plugin = 'plugin/src/Jellyfin.Plugin.Velvetfin';
    const pages = plugin + '/Web/src/styles/pages/';
    const search = pages + 'search.css';
    const settings = pages + 'settings.css';
    const slider = plugin + '/Web/src/styles/components/slider.css';
    const authored = sourceFiles();
    assert(authored.includes(search), 'Search rules are an authored stylesheet');
    assert(authored.includes(settings), 'Settings rules are an authored stylesheet');
    assert(authored.includes(slider), 'Native slider rules are an authored component stylesheet');
    const searchFile = new URL('../' + search, import.meta.url);
    const settingsFile = new URL('../' + settings, import.meta.url);
    const sliderFile = new URL('../' + slider, import.meta.url);
    const searchCss = readFileSync(searchFile, 'utf8').replace(/\r\n/g, '\n');
    const settingsCss = readFileSync(settingsFile, 'utf8').replace(/\r\n/g, '\n');
    const sliderCss = readFileSync(sliderFile, 'utf8').replace(/\r\n/g, '\n');
    assert.match(searchCss, /searchfields-txtSearch/);
    assert.match(settingsCss, /myPreferencesMenuPage/);
    for (const selector of ['input.mdl-slider {', 'input.mdl-slider::-webkit-slider-thumb', 'input.mdl-slider::-moz-range-thumb',
        'div.mdl-slider-background-lower:not(.mdl-slider-background-lower-clear)']) assert(sliderCss.includes(selector), selector);

    const { stylesheet } = await import('./build-web.mjs');
    const output = await stylesheet('theme-core.css');
    assert(output.equals(readFileSync(new URL('../' + plugin + '/Assets/theme-core.css', import.meta.url))),
        'Search, Settings and native slider extraction preserves the committed CSS byte for byte');
    const css = output.toString('utf8');
    const compact = text => transformSync(text, { loader: 'css', minifyWhitespace: true, charset: 'utf8' }).code.trimEnd();
    const searchRules = compact(searchCss), settingsRules = compact(settingsCss), sliderRules = compact(sliderCss);
    const searchStart = css.indexOf(searchRules);
    const settingsStart = css.indexOf(settingsRules);
    const sliderStart = css.indexOf(sliderRules);
    const spinnerStart = css.indexOf('div.mdl-spinner__layer');
    const ordered = searchStart >= 0 && searchStart + searchRules.length <= settingsStart &&
        settingsStart + settingsRules.length <= sliderStart && sliderStart + sliderRules.length <= spinnerStart;
    assert(ordered, 'Search, Settings and native slider rules remain in their original cascade positions');
    assert.equal(css.lastIndexOf(searchRules), searchStart, 'Search rules are emitted once');
    assert.equal(css.lastIndexOf(settingsRules), settingsStart, 'Settings rules are emitted once');
    assert.equal(css.lastIndexOf(sliderRules), sliderStart, 'Native slider rules are emitted once');
    assert.doesNotMatch(css, /velvetfin-include/);

    const lint = await stylelint.lint({ files: [searchFile, settingsFile, sliderFile].map(fileURLToPath), ignoreDisables: true });
    assert.deepEqual(lint.results.flatMap(result => result.warnings), []);
});

test('media query lint follows how the stylesheets are shipped', async () => {
    const rules = ['(min-width: 700px)', '(max-height: 900px)', '(width >= 700px)', '(height <= 900px)'];
    const code = rules.map(query => `@media ${query} { .mq-test { color: white; } }`).join('\n');
    const cssFiles = sourceFiles().filter(file => file.endsWith('.css'));
    assert(cssFiles.some(file => file.endsWith('/admin/dashboard.css')));
    for (const filename of cssFiles) {
        const dashboard = filename.endsWith('/admin/dashboard.css');
        const lint = await stylelint.lint({ code, codeFilename: filename, ignoreDisables: true });
        assert.deepEqual(lint.results[0].warnings.filter(warning => warning.rule === 'media-feature-range-notation')
            .map(warning => warning.line), dashboard ? [1, 2] : [3, 4], filename);
    }
});

test('Dashboard range queries ship as compatible inclusive breakpoints', async () => {
    const plugin = 'plugin/src/Jellyfin.Plugin.Velvetfin';
    const { stylesheet } = await import('./build-web.mjs');
    const css = (await stylesheet('dashboard.css')).toString('utf8');
    assert.match(css, /@media \(max-width: 80em\), \(max-height: 45em\) \{/);
    assert.doesNotMatch(css, /@media [^\n{]*[<>]=/);
    assert.equal(readFileSync(new URL('../' + plugin + '/Assets/dashboard.css', import.meta.url), 'utf8'), css);
});

test('appearance calculations have one implementation across authored web sources', () => {
    const web = 'plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/';
    const owners = new Map(['hexToRgb', 'luminance', 'readableOn', 'lighten'].map(name => [name, []]));
    for (const file of sourceFiles().filter(file => file.startsWith(web) && /\.[jt]s$/.test(file))) {
        const source = readFileSync(new URL('../' + file, import.meta.url), 'utf8');
        const syntax = ts.createSourceFile(file, source, ts.ScriptTarget.Latest);
        function visit(node) {
            const declared = (ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node)) && node.body;
            const assigned = (ts.isVariableDeclaration(node) || ts.isPropertyAssignment(node)) &&
                node.initializer && (ts.isFunctionExpression(node.initializer) || ts.isArrowFunction(node.initializer));
            if ((declared || assigned) && node.name &&
                (ts.isIdentifier(node.name) || ts.isStringLiteral(node.name))) {
                owners.get(node.name.text)?.push(file.slice(web.length));
            }
            ts.forEachChild(node, visit);
        }
        visit(syntax);
    }
    for (const [name, files] of owners) assert.deepEqual(files, ['theme/appearance.ts'], name);
});

test('duplicate selectors and properties are detected', async () => {
    const result = await stylelint.lint({
        code: '.a { color: red; color: blue; } .a { display: block; }',
        codeFilename: 'tools/quality-fixtures/duplicate-test.css'
    });
    const rules = result.results[0].warnings.map(message => message.rule);
    assert.ok(rules.includes('no-duplicate-selectors'));
    assert.ok(rules.includes('declaration-block-no-duplicate-properties'));
});

test('browserslist and web build pin verified client engine targets', () => {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    assert(Array.isArray(pkg.browserslist) && pkg.browserslist.length >= 3, 'package.json must declare explicit browserslist targets');
    const parseFloor = (prefix, minimum) => {
        const entry = pkg.browserslist.find(item => typeof item === 'string' && item.startsWith(prefix + ' >= '));
        assert(entry, `Missing ${prefix} floor in browserslist`);
        const version = Number.parseFloat(entry.slice((prefix + ' >= ').length));
        assert(Number.isFinite(version) && version >= minimum, `${prefix} floor ${version} below ${minimum}`);
    };
    parseFloor('chrome', 108);
    parseFloor('and_chr', 108);
    parseFloor('firefox', 115);
    parseFloor('safari', 15.4);
    parseFloor('ios_saf', 15.4);

    const buildScript = readFileSync(new URL('./build-web.mjs', import.meta.url), 'utf8');
    assert.doesNotMatch(buildScript, /target:\s*['"]esnext['"]/);
    assert.match(buildScript, /target:\s*\[['"]chrome108['"],\s*['"]firefox115['"],\s*['"]safari15\.4['"]\]/);
    assert.match(buildScript, /supported:\s*\{\s*arrow:\s*false\s*\}/);
});

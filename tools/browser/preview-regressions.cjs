'use strict';

// Run preview and library real-browser fixtures as a required, source-bound
// supplement to the native browser matrix. This is not a real-server journey.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');

const root = path.resolve(__dirname, '../..');
const testAssets = require('../test_assets.cjs');
const inventory = require('./preview-inventory.cjs');
const searchGate=require('./f14-search-gate.cjs');
const { nativeDetailsStyles } = require('./f14-search-inputs.cjs');
const firstPaintScript = 'tests/browser/boot-home-first-paint.cjs';
const firstPaintCompatibilityEntry = 'tools/browser/boot-home-first-paint.cjs';
const homeHeadingScript = 'tests/browser/home-heading-layout.cjs';
const detailsControlScript = 'tests/browser/f05-details-gate.cjs';
const detailsGeometryScript = 'tests/browser/details-inline-geometry.cjs';
const artworkHoverScript = 'tests/browser/card-artwork-hover.cjs';
const actionAccessibilityScript = 'tests/browser/action-accessibility.cjs';
const panelHistoryScript = 'tests/browser/panel-history.cjs';
const startupGeometryScript = 'tests/browser/startup-geometry.cjs';
const reviewCompatibilityEntry = 'tools/browser/review20.cjs';
const previewReturnScript = 'tests/browser/home-preview-return.cjs';
const previewClickScript = 'tests/browser/f04-preview-click.cjs';
const touchPreviewFailuresScript = 'tests/browser/touch-preview-failures.cjs';
const rtlDiagnosticScript = 'tests/browser/rtl-diagnostic.cjs';
const f10EmptyRowsScript = 'tests/browser/f10-empty-rows.cjs';
const libraryRefreshScript = 'tests/browser/library-refresh.cjs';
const previewActionsScript = 'tests/browser/preview-actions.cjs';
// These node:test suites must report every named result. Standalone scripts
// assert their own outcomes and report by exit code.
const reportValidators = new Map([
    [firstPaintScript, inventory.firstPaintResults],
    [firstPaintCompatibilityEntry, inventory.firstPaintResults],
    [homeHeadingScript, inventory.homeHeadingResults],
    [detailsControlScript, inventory.detailsResults],
    [actionAccessibilityScript, inventory.actionAccessibilityResults],
]);
const testReporter = pathToFileURL(path.join(root, 'tools/report_test_results.cjs')).href;
const scripts = [actionAccessibilityScript, firstPaintScript,
    artworkHoverScript, 'tests/browser/card-sizes.cjs', detailsGeometryScript,
    homeHeadingScript, 'tests/browser/library-card-sizes.cjs',
    detailsControlScript, 'tests/browser/f15-actions-diagnostic.cjs',
    'tests/browser/focus-contrast.cjs', 'tests/browser/glass-contrast.cjs', 'tests/browser/reduced-motion.cjs', panelHistoryScript,
    'tests/browser/keyboard-panel.cjs', 'tests/browser/switch-contrast.cjs',
    'tests/browser/home-portrait-preview.cjs', 'tests/browser/hero-focus.cjs',
    'tests/browser/service-editor.cjs', 'tests/browser/service-rows-lazy.cjs',
    'tests/browser/review20.cjs', startupGeometryScript,
    'tests/browser/forced-colors-focus.cjs'];
const files = [...new Set([
    'tools/browser/preview-regressions.cjs',
    'tools/browser/preview-inventory.cjs',
    previewReturnScript,
    previewClickScript,
    previewActionsScript,
    libraryRefreshScript,
    f10EmptyRowsScript,
    rtlDiagnosticScript,
    touchPreviewFailuresScript,
    'tools/browser/offline_launch.cjs',
    'tools/browser/backdrop.svg',
    'tools/browser/image-setup.js',
    firstPaintCompatibilityEntry,
    reviewCompatibilityEntry,
    ...scripts,
    'tools/dom_runtime.cjs',
    'tools/source-fixture.cjs',
    'tools/focus_contrast_cases.cjs',
    'tools/report_test_results.cjs',
    'tools/fixtures/jellyfin/card.css',
    'tools/fixtures/jellyfin/details.html',
    'tools/fixtures/jellyfin/details.scss',
    'tools/fixtures/jellyfin/episode-card.html',
    'tools/fixtures/jellyfin/header-legacy.html',
    'tools/fixtures/jellyfin/header-modern.html',
    'tools/fixtures/jellyfin/image-loader.css',
    'tools/fixtures/jellyfin/library-card.cjs',
    'tools/real/probe-routes.js',
    'tools/native_dispatch.cjs',
    ...Object.values(nativeDetailsStyles),
    ...inventory.reducedMotionNativeStyles,
    'tools/test-deps/package.json',
    'tools/test-deps/package-lock.json',
    'tools/test-deps/node_modules/@babel/parser/lib/index.js',
    'tools/test-deps/node_modules/axe-core/axe.min.js',
    'tools/test-deps/node_modules/playwright/index.js',
    'tools/test-deps/node_modules/playwright-core/index.js',
    'tools/test-deps/node_modules/playwright-core/package.json',
    'tools/test-deps/node_modules/playwright-core/browsers.json',
    'tools/test-deps/node_modules/playwright-core/lib/bootstrap.js',
    'tools/test-deps/node_modules/playwright-core/lib/coreBundle.js',
    'tools/test-deps/node_modules/playwright-core/lib/utilsBundle.js',
    'plugin/tools/rig/e2e/firefox-offline-policies.json',
    'plugin/tools/rig/e2e/playwright.js',
    path.relative(root,testAssets.assetPath('velvetfin.js',__filename)).replaceAll('\\','/'),
    ...['customize.js','details.js','repairs.js','browse.js','services.js','preview.js'].map(name=>path.relative(root,testAssets.assetPath(name,__filename)).replaceAll('\\','/')),
    'tools/test_assets.cjs',
    path.relative(root,require('../test_assets.cjs').assetPath('home.css',__filename)).replaceAll('\\','/'),
    path.relative(root,require('../test_assets.cjs').assetPath('browse.css',__filename)).replaceAll('\\','/'),
    path.relative(root,require('../test_assets.cjs').assetPath('customize.css',__filename)).replaceAll('\\','/'),
    path.relative(root,require('../test_assets.cjs').assetPath('theme-core.css',__filename)).replaceAll('\\','/'),
    path.relative(root,testAssets.assetPath('details.css',__filename)).replaceAll('\\','/'),
    'tools/browser/f14-search-gate.cjs',
    ...searchGate.inputFiles(root,testAssets.subject())
])].sort();
const hashInputs = () => Object.fromEntries(files.map(file => [file,crypto.createHash('sha256').update(fs.readFileSync(path.join(root, file))).digest('hex')]));

function run() {
    const before = hashInputs();
    const output = path.join(root, '.test-results');
    fs.mkdirSync(output, { recursive: true });
    const temp = fs.mkdtempSync(path.join(output, 'preview-regressions-'));
    const environment = { ...process.env };
    const options = { cwd: root, env: environment, encoding: 'utf8', timeout: 180000, maxBuffer: 8 * 1024 * 1024 };
    const tests = [], errors = [];
    try {
        const f03 = spawnSync(process.execPath, [previewReturnScript], options);
        const expected = [];
        for (const profile of ['chromium mouse', 'firefox mouse', 'webkit mouse', 'chromium touch']) {
            for (const surface of ['home', 'feed']) expected.push(`${profile}: returned ${surface} preview opens`);
        }
        const passed = (f03.stdout || '').split(/\r?\n/).filter(line => line.startsWith('PASS ')).map(line => line.slice(5));
        for (const name of expected) tests.push({ name: 'F-03 ' + name,
            passed: passed.filter(found => found === name).length === 1, behaviours: [] });
        if (f03.status !== 0 || f03.error || passed.length !== expected.length || /Fixture page error:/.test(f03.stderr || '')) {
            errors.push('F-03 runner failed: ' + (f03.error || f03.stderr || f03.stdout || `exit ${f03.status}`));
        }

        const report = path.join(temp, 'f04.json');
        const reporter = testReporter;
        const f04 = spawnSync(process.execPath, ['--test', '--test-reporter=' + reporter,
            '--test-reporter-destination=' + report, previewClickScript], options);
        let results;
        try { results = JSON.parse(fs.readFileSync(report, 'utf8')); }
        catch (error) { errors.push('F-04 results missing or unreadable: ' + error.message); }
        if (f04.status !== 0 || f04.error || !results || results.passed !== true || !Array.isArray(results.tests)) {
            errors.push('F-04 runner failed: ' + (f04.error || f04.stderr || f04.stdout || `exit ${f04.status}`));
        }
        const f04Inventory = inventory.f04Results(results);
        tests.push(...f04Inventory.tests);
        errors.push(...f04Inventory.errors);

        const actionsReport = path.join(temp, 'actions.json');
        const actions = spawnSync(process.execPath, ['--test', '--test-reporter=' + reporter,
            '--test-reporter-destination=' + actionsReport, previewActionsScript], options);
        let actionResults;
        try { actionResults = JSON.parse(fs.readFileSync(actionsReport, 'utf8')); }
        catch (error) { errors.push('Preview action results missing or unreadable: ' + error.message); }
        if (actions.status !== 0 || actions.error || !actionResults || actionResults.passed !== true || !Array.isArray(actionResults.tests)) {
            errors.push('Preview action runner failed: ' + (actions.error || actions.stderr || actions.stdout || `exit ${actions.status}`));
        }
        const actionTests = actionResults && Array.isArray(actionResults.tests) ? actionResults.tests : [];
        const actionExpected = ['chromium', 'firefox', 'webkit'].map(engine => `${engine}: settled hover preview actions reach their owners`);
        for (const result of actionTests) tests.push({ ...result, name: 'Preview actions ' + result.name });
        if (actionTests.length !== actionExpected.length || actionExpected.some(name =>
            actionTests.filter(result => result.name === name && result.passed === true && !result.skipped && !result.todo).length !== 1)) {
            errors.push('Preview action test inventory is incomplete or contains duplicates');
        }

        const refresh = spawnSync(process.execPath, [libraryRefreshScript], options);
        const refreshInventory = inventory.refreshResults(refresh.stdout);
        tests.push(...refreshInventory.tests);
        errors.push(...refreshInventory.errors);
        if (refresh.status !== 0 || refresh.error || !refreshInventory.passed) {
            errors.push('F-01 refresh runner failed: ' + (refresh.error || refresh.stderr || refresh.stdout || `exit ${refresh.status}`));
        }

        const emptyRowsReport = path.join(temp, 'empty-rows.json');
        const emptyRows = spawnSync(process.execPath, ['--test', '--test-reporter=' + reporter,
            '--test-reporter-destination=' + emptyRowsReport, f10EmptyRowsScript], options);
        let emptyRowsResults;
        try { emptyRowsResults = JSON.parse(fs.readFileSync(emptyRowsReport, 'utf8')); }
        catch (error) { errors.push('F-10 results missing or unreadable: ' + error.message); }
        if (emptyRows.status !== 0 || emptyRows.error || !emptyRowsResults || emptyRowsResults.passed !== true || !Array.isArray(emptyRowsResults.tests)) {
            errors.push('F-10 runner failed: ' + (emptyRows.error || emptyRows.stderr || emptyRows.stdout || `exit ${emptyRows.status}`));
        }
        const emptyRowsTests = emptyRowsResults && Array.isArray(emptyRowsResults.tests) ? emptyRowsResults.tests : [];
        const emptyRowsExpected = ['chromium desktop', 'firefox desktop', 'webkit desktop', 'chromium mobile']
            .map(profile => `${profile}: empty live rows retain position without layout space`);
        for (const result of emptyRowsTests) tests.push({ ...result, name: 'F-10 ' + result.name });
        if (emptyRowsTests.length !== emptyRowsExpected.length || emptyRowsExpected.some(name =>
            emptyRowsTests.filter(result => result.name === name && result.passed === true && !result.skipped && !result.todo).length !== 1)) {
            errors.push('F-10 test inventory is incomplete or contains duplicates');
        }

        const rtlReport = path.join(temp, 'rtl.json');
        const rtl = spawnSync(process.execPath, ['--test', '--test-reporter=' + reporter,
            '--test-reporter-destination=' + rtlReport, rtlDiagnosticScript], options);
        let rtlResults;
        try { rtlResults = JSON.parse(fs.readFileSync(rtlReport, 'utf8')); }
        catch (error) { errors.push('F-11 results missing or unreadable: ' + error.message); }
        if (rtl.status !== 0 || rtl.error || !rtlResults || rtlResults.passed !== true || !Array.isArray(rtlResults.tests)) {
            errors.push('F-11 runner failed: ' + (rtl.error || rtl.stderr || rtl.stdout || `exit ${rtl.status}`));
        }
        const rtlInventory = inventory.f11Results(rtlResults);
        tests.push(...rtlInventory.tests);
        errors.push(...rtlInventory.errors);

        const touchReport = path.join(temp, 'touch-failures.json');
        const touch = spawnSync(process.execPath, ['--test', '--test-reporter=' + reporter,
            '--test-reporter-destination=' + touchReport, touchPreviewFailuresScript], options);
        let touchReportResults;
        try { touchReportResults = JSON.parse(fs.readFileSync(touchReport, 'utf8')); }
        catch (error) { errors.push('L-14 results missing or unreadable: ' + error.message); }
        const touchInventory = inventory.touchResults(touchReportResults);
        tests.push(...touchInventory.tests);
        errors.push(...touchInventory.errors);
        if (touch.status !== 0 || touch.error || !touchInventory.passed) {
            errors.push('L-14 touch preview runner failed: ' + (touch.error || touch.stderr || touch.stdout || `exit ${touch.status}`));
        }

        const search=searchGate.run();tests.push(...search.tests);errors.push(...search.errors);

        const after = hashInputs();
        const changed = files.filter(file => before[file] !== after[file]);
        if (changed.length) errors.push('Preview regression inputs changed during the run: ' + changed.join(', '));
        return { passed: errors.length === 0 && inventory.completeSupplement({ passed: true, tests }),
            hashes: {...before,...search.hashes}, tests, errors,search:{passed:search.passed,subjectId:search.subjectId,reference:search.reference,limitations:search.limitations},
            limitations: touchInventory.limitations };
    } finally { fs.rmSync(temp, { recursive: true, force: true }); }
}

// Run each script alone, after the suites above. Any exit but 0 fails the run.
function runScripts(before = hashInputs(), list = scripts) {
    const environment = { ...process.env };
    delete environment.NODE_TEST_CONTEXT;
    const options = { cwd: root, env: environment, encoding: 'utf8', timeout: 180000, maxBuffer: 8 * 1024 * 1024 };
    const tests = [], errors = [];
    for (const script of list) {
        const validateReport = reportValidators.get(script);
        const args = validateReport ? ['--test', '--test-reporter=spec', '--test-reporter=' + testReporter,
            '--test-reporter-destination=stderr', '--test-reporter-destination=stdout', script] : [script];
        const result = spawnSync(process.execPath, args, options);
        const passed = result.status === 0 && !result.error;
        if (validateReport) {
            let report;
            try { report = JSON.parse(result.stdout); }
            catch { /* The inventory check reports missing results. */ }
            const verified = validateReport(report);
            tests.push(...verified.tests);
            errors.push(...verified.errors);
        } else {
            const behaviours = passed ? {
                [panelHistoryScript]: ['VF-0028', 'VF-0324', 'VF-0341', 'VF-0374'],
                [artworkHoverScript]: ['VF-0461', 'VF-0462'],
                [detailsGeometryScript]: ['VF-0346'],
                [startupGeometryScript]: ['VF-0458']
            }[script] || [] : [];
            tests.push({ name: 'Browser script ' + script, passed, behaviours });
        }
        if (!passed) {
            const diagnostics = result.error ? [result.error, result.stderr, result.stdout].filter(Boolean).join('\n') :
                result.stderr || result.stdout || `exit ${result.status}`;
            errors.push(script + ' failed: ' + diagnostics);
        }
    }
    const after = hashInputs();
    const changed = files.filter(file => before[file] !== after[file]);
    if (changed.length) errors.push('Browser script inputs changed during the run: ' + changed.join(', '));
    return { passed: errors.length === 0, tests, errors };
}

if (require.main === module) {
    const result = run();
    console.log(JSON.stringify(result, null, 2));
    if (!result.passed) process.exitCode = 1;
}
module.exports = { run, runScripts, hashInputs };

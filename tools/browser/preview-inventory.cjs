'use strict';
const searchInventory=require('./f14-search-inputs.cjs');
const searchExpected=Object.freeze(searchInventory.expected(searchInventory.engines));

// Shared qualification inventory; no browser launch or test-subject selection.
const reducedMotionNativeStyles = Object.freeze([
    'main.jellyfin.d0fe7ebed50c35511f89.css',
    'itemDetails.c8609767f06ba1b9d6a9.css',
    '25029.c740550ffb49da467fbb.css',
].map(file => '.test-results/rig-runtime-12.2/jellyfin-web/' + file));
const refreshProfiles = Object.freeze(['chromium desktop', 'firefox desktop', 'webkit desktop', 'chromium mobile']);
const refreshCases = Object.freeze(['refresh status, focus, retry and feed Back',
    '>960-card no-hidden DOM/scroll/explicit Refresh', '>960-card hidden conceal/verify/shared/images/retry']);
const refreshExpected = Object.freeze(refreshProfiles.flatMap(profile => refreshCases.map(name => `${profile}: ${name}`)));
const f04Engines = Object.freeze(['chromium', 'firefox', 'webkit']);
const f04CardCases = Object.freeze(['click held over the dwell opens the original action',
    'entering preview passes click to its card', 'expanded entry area activates its original card']);
const f04Cases = Object.freeze(['settled preview artwork remains clickable',
    'pointer over a covered title keeps the preview open',
    'reduced motion keeps preview artwork immediately interactive',
    'canceled press clears the block on future hover previews',
    'drag from entering preview and release away leaves later preview click intact',
    'entry click forwards Ctrl and Meta modifiers to original action']);
const f04Expected = Object.freeze([...f04Engines.flatMap(engine => [
    ...(engine === 'chromium' ? ['home', 'continue'] : ['home', 'continue', 'native']).flatMap(kind => f04CardCases.map(name => `${kind} ${name}`)),
    ...f04Cases].map(name => `${engine}: ${name}`)),
    'chromium: press spanning dwell still activates the card at 4x CPU throttling']);
const f11Cases = [
    'native card tag probe reads the release row',
    'production card block placement uses logical edges',
    'production card dimensions use logical sizes',
    'production card title and progress use logical inline edges',
    'LTR controls, progress and switch preserve their direction',
    'RTL forward and previous controls are on the logical ends',
    'RTL progress starts at inline start',
    'Home track padding follows the layout and scrolling stays horizontal',
    'RTL switch travels from right to left when enabled',
    'RTL hero fades, progress origin and details logo follow inherited direction',
    'Featured dot artwork uses centered logical inline offsets',
    'Hero shade preserves the three gradients in both reading directions',
    'Customize accent wheel keeps all six color stops',
    'an LTR subtree inside RTL keeps its own progress and switch direction',
    'ltr See all chevron reveals toward the inline end',
    'rtl See all chevron reveals toward the inline end',
];
const f11Expected = Object.freeze(['chromium', 'firefox', 'webkit'].flatMap(engine => f11Cases.map(name => `${engine}: ${name}`)));
const firstPaintCases = [
    'early Home and owned hidden elements share one scoped native-display override',
    'Home boot visibility at first frame, handoff and recovery',
    'mounted Home backdrop uses the normal cascade over late Jellyfin paint',
    'Home contains its negative inset and beats the late native item margin',
    'empty Home stays out of paint while the native inset settles',
    'late library links keep the desktop Home toolbar at its first-paint height',
];
const firstPaintExpected = ['chromium', 'firefox', 'webkit'].flatMap(engine => firstPaintCases.map(name => `${engine}: ${name}`));
const detailsExpected = ['chromium', 'firefox', 'webkit']
    .map(engine => `F05 ${engine} desktop and phone retain metadata Details, native playback and optout`);
const touchProfiles = Object.freeze(['chromium phone', 'chromium hybrid', 'webkit phone']);
const touchCases = Object.freeze(['missing touch preview retains native navigation and Escape',
    'synchronous snapshot stays usable after metadata rejection',
    'sibling artwork preserves full native route and rendering failure retains original click']);
const touchExpected = Object.freeze([...touchProfiles.flatMap(profile => touchCases.map(name => `${profile}: ${name}`)),
    'WebKit trusted short tap opens the preview after delayed release dispatch',
    'Chromium trusted long press on loaded artwork retains its native gesture']);
const touchScrollCase = 'webkit phone: synchronous snapshot stays usable after metadata rejection';
const touchLimitations = Object.freeze(['WebKit phone scroll dismissal uses programmatic viewport scroll; trusted WebKit touch scrolling is not verified.']);
const supplementCount = 8 + f04Expected.length + 3 + refreshExpected.length + 4 +
    f11Expected.length + touchExpected.length + searchExpected.length;

function namedResults(prefix, expected, report) {
    const actual = report && Array.isArray(report.tests) ? report.tests : [];
    const names = actual.map(test => test && test.name);
    const missing = expected.filter(name => !names.includes(name));
    const duplicate = [...new Set(names.filter((name, index) => names.indexOf(name) !== index))];
    const unexpected = [...new Set(names.filter(name => !expected.includes(name)))];
    const errors = [];
    if (!report || report.passed !== true || report.errors?.length || !Array.isArray(report.tests)) errors.push(prefix + ' report is missing or failed');
    if (missing.length) errors.push('Missing ' + prefix + ' cases: ' + missing.join('; '));
    if (duplicate.length) errors.push('Duplicate ' + prefix + ' cases: ' + duplicate.join('; '));
    if (unexpected.length) errors.push('Unexpected ' + prefix + ' cases: ' + unexpected.map(String).join('; '));
    if (actual.some(test => !test || test.passed !== true || test.skipped || test.todo)) errors.push(prefix + ' cases failed, skipped or marked todo');
    const tests = actual.map(test => ({ ...test, name: prefix + ' ' + (test && test.name) }));
    return { tests, errors, passed: errors.length === 0 && actual.length === expected.length };
}

function f04Results(report) { return namedResults('F-04', f04Expected, report); }
function f11Results(report) { return namedResults('F-11', f11Expected, report); }
function firstPaintResults(report) { return namedResults('Home first-paint', firstPaintExpected, report); }
function detailsResults(report) { return namedResults('F-05 Details', detailsExpected, report); }
function homeHeadingResults(report) {
    return namedResults('Home heading', [
        'home heading keeps title and chevron together at mobile and desktop sizes',
        'mobile Home confines painting to the clipped tracks without changing scroll geometry',
    ], report);
}
function actionAccessibilityResults(report) {
    return namedResults('Action accessibility', [
        'Featured pause and resume have no pressed state',
        'Mark as watched and unwatched have no pressed state',
        'Featured and watched actions pass the offline axe scan',
    ], report);
}

function touchResults(report) {
    const result = namedResults('L-14', touchExpected, report);
    result.tests = result.tests.map(test => ({ ...test,
        ...(test.name === 'L-14 ' + touchScrollCase ? { limitations: [...touchLimitations] } : {}) }));
    return { ...result, limitations: [...touchLimitations] };
}

function refreshResults(stdout) {
    const actual = String(stdout || '').split(/\r?\n/).filter(line => line.startsWith('PASS'))
        .map(line => line.startsWith('PASS ') ? line.slice(5) : line);
    const missing = refreshExpected.filter(name => !actual.includes(name));
    const duplicate = [...new Set(actual.filter((name, index) => actual.indexOf(name) !== index))];
    const unexpected = [...new Set(actual.filter(name => !refreshExpected.includes(name)))];
    const errors = [];
    if (missing.length) errors.push('Missing refresh cases: ' + missing.join('; '));
    if (duplicate.length) errors.push('Duplicate refresh cases: ' + duplicate.join('; '));
    if (unexpected.length) errors.push('Unexpected refresh cases: ' + unexpected.join('; '));
    const tests = refreshExpected.map(name => ({ name: 'F-01 ' + name,
        passed: actual.filter(found => found === name).length === 1, behaviours: [] }));
    return { actual, tests, errors, passed: errors.length === 0 && actual.length === refreshExpected.length };
}

function completeSupplement(previews) {
    const tests = previews && previews.tests;
    if (!previews || previews.passed !== true || previews.errors?.length || !Array.isArray(tests) || tests.length !== supplementCount ||
        tests.some(test => !test || typeof test.name !== 'string' || !test.name || test.passed !== true || test.skipped || test.todo) ||
        new Set(tests.map(test => test.name)).size !== supplementCount) return false;
    const refresh = tests.filter(test => test.name.startsWith('F-01 '));
    const f04 = tests.filter(test => test.name.startsWith('F-04 '));
    const f11 = tests.filter(test => test.name.startsWith('F-11 '));
    const touch = tests.filter(test => test.name.startsWith('L-14 '));
    const scroll = touch.find(test => test.name === 'L-14 ' + touchScrollCase);
    const search=tests.filter(test=>test.name.startsWith('F-14 '));
    return refresh.length === refreshExpected.length && refreshExpected.every(name => refresh.some(test => test.name === 'F-01 ' + name)) &&
        f04.length === f04Expected.length && f04Expected.every(name => f04.some(test => test.name === 'F-04 ' + name)) &&
        f11.length === f11Expected.length && f11Expected.every(name => f11.some(test => test.name === 'F-11 ' + name)) &&
        touch.length === touchExpected.length && touchExpected.every(name => touch.some(test => test.name === 'L-14 ' + name)) &&
        Array.isArray(scroll?.limitations) && touchLimitations.every(limitation => scroll.limitations.includes(limitation))&&
        search.length===searchExpected.length&&searchExpected.every(name=>search.some(test=>test.name==='F-14 '+name));
}

module.exports = { reducedMotionNativeStyles, refreshProfiles, refreshCases, refreshExpected, f04Engines, f04CardCases, f04Cases, f04Expected, f11Expected,
    touchProfiles, touchCases, touchExpected, touchLimitations,
    searchExpected,supplementCount, refreshResults, f04Results, f11Results, firstPaintResults, detailsResults, homeHeadingResults,
    actionAccessibilityResults, touchResults, completeSupplement };

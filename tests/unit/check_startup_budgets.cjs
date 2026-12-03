'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { runtime } = require('../../tools/dom_runtime.cjs');

const ROOT = path.resolve(__dirname, '../..');
const ASSETS_DIR = path.join(ROOT, 'plugin/src/Jellyfin.Plugin.Velvetfin/Assets');
const BUDGETS_PATH = path.join(ROOT, 'tools/perf/budgets.json');
const STYLES_ROOT = path.join(ROOT, 'plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/styles');

const LAZY_JS = ['customize.js', 'details.js', 'repairs.js', 'browse.js', 'services.js', 'preview.js', 'sidebar.js'];
const LAZY_CSS = ['browse.css', 'customize.css', 'details.css', 'sidebar.css'];
const STARTUP_MAP = {
    'velvetfin.js': 'velvetfin.js',
    'boot.js': 'boot.js',
    'home.css': 'home.css',
    'theme.css': 'theme-core.css'
};

function readBudgets(budgetsPath = BUDGETS_PATH) {
    return JSON.parse(fs.readFileSync(budgetsPath, 'utf8')).shippedGzipBytes;
}

function measureShippedAssets(assetsDir = ASSETS_DIR, budgetsPath = BUDGETS_PATH) {
    const limits = readBudgets(budgetsPath);
    const startupGz = {};
    for (const [budgetKey, assetFile] of Object.entries(STARTUP_MAP)) {
        const fullPath = path.join(assetsDir, assetFile);
        const bytes = fs.existsSync(fullPath) ? fs.readFileSync(fullPath) : null;
        startupGz[budgetKey] = bytes ? zlib.gzipSync(bytes, { level: 9 }).length : 0;
    }
    const brPath = path.join(assetsDir, 'velvetfin.js.br');
    const velvetfinBr = fs.existsSync(brPath) ? fs.statSync(brPath).size : 0;
    const lazyAssets = {};
    for (const file of [...LAZY_JS, ...LAZY_CSS]) {
        const fullPath = path.join(assetsDir, file);
        lazyAssets[file] = fs.existsSync(fullPath) ? fs.statSync(fullPath).size : 0;
    }
    return { limits, startupGz, velvetfinBr, lazyAssets };
}

function assertStartupBudgets(measured, limits, brCap = 76000) {
    for (const [key, limit] of Object.entries(limits)) {
        const actual = measured.startupGz[key];
        if (!Number.isFinite(actual) || actual <= 0) {
            throw new Error(`Missing startup asset for budget key "${key}"`);
        }
        if (actual > limit) {
            throw new Error(`Startup asset "${key}" gz9 (${actual} B) exceeds budget (${limit} B)`);
        }
    }
    if (!Number.isFinite(measured.velvetfinBr) || measured.velvetfinBr <= 0) {
        throw new Error('Missing compressed asset "velvetfin.js.br"');
    }
    if (measured.velvetfinBr > brCap) {
        throw new Error(`"velvetfin.js.br" (${measured.velvetfinBr} B) exceeds Brotli cap (${brCap} B)`);
    }
    for (const file of [...LAZY_JS, ...LAZY_CSS]) {
        const size = measured.lazyAssets[file];
        if (!Number.isFinite(size) || size <= 0) {
            throw new Error(`Missing or empty lazy asset "${file}"`);
        }
    }
}

function walkCssFiles(dir, prefix = '') {
    const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    const files = [];
    for (const entry of entries) {
        const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            files.push(...walkCssFiles(full, rel));
        } else if (entry.name.endsWith('.css')) {
            files.push({ rel, full });
        }
    }
    return files;
}

function countImportant(stylesRoot = STYLES_ROOT) {
    const perFile = {};
    let runtimeTotal = 0;
    let adminTotal = 0;
    let lazySheetTotal = 0;
    const lazyPages = new Set(['pages/browse.css', 'pages/customize.css', 'pages/sidebar.css']);
    for (const { rel, full } of walkCssFiles(stylesRoot)) {
        const text = fs.readFileSync(full, 'utf8');
        const matches = text.match(/!important/g);
        const count = matches ? matches.length : 0;
        perFile[rel] = count;
        if (rel === 'admin/dashboard.css') {
            adminTotal += count;
        } else {
            runtimeTotal += count;
            if (lazyPages.has(rel)) lazySheetTotal += count;
        }
    }
    return { runtimeTotal, adminTotal, lazySheetTotal, perFile };
}

test('U-10 budget validator rejects over-budget startup assets, Brotli overshoot, and missing lazy chunks', () => {
    const baseline = measureShippedAssets();
    const clone = () => ({
        limits: { ...baseline.limits },
        startupGz: { ...baseline.startupGz },
        velvetfinBr: baseline.velvetfinBr,
        lazyAssets: { ...baseline.lazyAssets }
    });

    const overMain = clone();
    overMain.startupGz['velvetfin.js'] = baseline.limits['velvetfin.js'] + 1;
    assert.throws(() => assertStartupBudgets(overMain, baseline.limits), /velvetfin\.js.*exceeds budget/);

    const overBr = clone();
    overBr.velvetfinBr = 76001;
    assert.throws(() => assertStartupBudgets(overBr, baseline.limits, 76000), /velvetfin\.js\.br.*exceeds Brotli cap/);

    const overCss = clone();
    overCss.startupGz['home.css'] = baseline.limits['home.css'] + 1;
    assert.throws(() => assertStartupBudgets(overCss, baseline.limits), /home\.css.*exceeds budget/);

    const missingLazy = clone();
    missingLazy.lazyAssets['sidebar.js'] = 0;
    assert.throws(() => assertStartupBudgets(missingLazy, baseline.limits), /Missing or empty lazy asset "sidebar\.js"/);
});

test('U-10 shipped startup JS/CSS and Brotli assets stay within budgets and all 11 lazy assets exist', () => {
    const measured = measureShippedAssets();
    assertStartupBudgets(measured, measured.limits, 76000);
});

test('U-10 cold Home startup loads zero lazy JS chunks and zero lazy CSS stylesheets', async t => {
    const addedScripts = [];
    const addedStyles = [];
    const f = await runtime(t, {
        home: true,
        autoIntersect: false,
        preloadChunks: false,
        beforeRun(w) {
            const mainTag = w.document.createElement('script');
            mainTag.setAttribute('src', 'https://jellyfin.test/web/velvetfin/velvetfin.js?v=audit');
            w.document.head.append(mainTag);

            const record = node => {
                if (!node || !node.tagName) return;
                if (node.tagName === 'SCRIPT') {
                    const src = String(node.getAttribute('src') || '');
                    if (src) addedScripts.push(src);
                } else if (node.tagName === 'LINK' && node.getAttribute('rel') === 'stylesheet') {
                    const href = String(node.getAttribute('href') || '');
                    if (href) addedStyles.push(href);
                }
            };
            const origAppendChild = w.document.head.appendChild.bind(w.document.head);
            w.document.head.appendChild = node => {
                record(node);
                return origAppendChild(node);
            };
            const origAppend = w.document.head.append.bind(w.document.head);
            w.document.head.append = (...nodes) => {
                for (const node of nodes) record(node);
                return origAppend(...nodes);
            };
        }
    });
    await f.flush();

    for (const file of LAZY_JS) {
        assert.equal(addedScripts.some(src => src.includes(file)), false, `cold Home must not append ${file}`);
        assert.equal(f.document.head.querySelectorAll(`script[src*="${file}"]`).length, 0, `cold Home DOM must not contain ${file}`);
    }
    for (const file of LAZY_CSS) {
        assert.equal(addedStyles.some(href => href.includes(file)), false, `cold Home must not append ${file}`);
        assert.equal(f.document.head.querySelectorAll(`link[rel="stylesheet"][href*="${file}"]`).length, 0, `cold Home DOM must not contain ${file}`);
    }

    const chunks = f.w.__velvetfinChunks || {};
    for (const name of ['customize', 'details', 'repairs', 'browse', 'services', 'preview', 'sidebar']) {
        assert.equal(Object.hasOwn(chunks, name) && Boolean(chunks[name]), false, `cold Home must not preload __velvetfinChunks.${name}`);
    }
});

test('U-10 authored CSS keeps runtime !important within cap and zero in lazy page sheets', () => {
    const counts = countImportant();
    assert(counts.runtimeTotal <= 18, `runtime !important count ${counts.runtimeTotal} exceeds baseline 18`);
    assert(counts.adminTotal <= 6, `admin !important count ${counts.adminTotal} exceeds baseline 6`);
    assert.equal(counts.lazySheetTotal, 0, 'lazy page stylesheets (browse/customize/sidebar) must have zero !important rules');
});

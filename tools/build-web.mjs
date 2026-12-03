import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync, constants } from 'node:zlib';
import { build, buildSync, transform, transformSync } from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const plugin = path.join(root, 'plugin/src/Jellyfin.Plugin.Velvetfin');
const source = path.join(plugin, 'Web/src');
const assets = path.join(plugin, 'Assets');
const mainScripts = { boot: 'boot.ts', velvetfin: 'main.ts' };
const chunkScripts = { customize: 'customize-entry.ts', details: 'details-entry.ts', repairs: 'repairs-entry.ts', browse: 'browse-entry.ts', services: 'services-entry.ts', preview: 'preview-entry.ts', sidebar: 'sidebar-entry.ts' };
const chunkHostModules = new Map([
    ['core/dom.ts', ['el', 'bindClick']],
    ['core/drag-scroll.ts', ['bindDragScroll', 'hasHorizontalOverflow']],
    ['core/chunk-loader.ts', ['loadChunk']],
    ['core/lazy-style.ts', ['ensureStylesheet']],
    ['core/scheduler.ts', ['scheduleFrame', 'createDeferredJob', 'monotonicNow']],
    ['icons/icons.ts', ['icon']],
    ['media/playback.ts', ['duration', 'episodeLabel']],
    ['media/specs.ts', ['extractMediaSpecs', 'createSpecBadge']],
    ['data/collections.ts', ['norm', 'shuffle', 'uniqueBy']],
    ['data/local-trailers.ts', ['hasLocalTrailers', 'loadLocalTrailer']],
    ['data/service-settings.ts', ['compareServiceCodeUnits', 'normalizeServiceName', 'readServiceSettings']],
    ['router/hash.ts', ['hashParts', 'setUrl', 'urlKey']],
    ['core/deferred-job.ts', ['createDeferredJob']],
    ['session/lifetime.ts', ['createViewLifetime', 'waitForView', 'waitForSession', 'requireCurrentSession']],
    ['storage/browser-storage.ts', ['storageGet', 'storageSet']],
    ['ui/customize/history.ts', ['watchPanelRoute']]
]);
const scriptOptions = {
    absWorkingDir: root,
    outdir: assets,
    bundle: true,
    format: 'iife',
    platform: 'browser',
    // Pin the verified minimum client floor (Qt 6.5 WebEngine = Chromium 108, Firefox 115 ESR, Safari 15.4); keep arrow: false for source-fixture IIFE parsing.
    target: ['chrome108', 'firefox115', 'safari15.4'],
    supported: { arrow: false },
    charset: 'utf8',
    legalComments: 'inline',
    treeShaking: true,
    sourcemap: false,
    write: false
};
const styles = {
    'home.css': {
        sources: ['tokens.css', 'home.css'],
        includes: ['pages/home.css', 'components/card.css', 'components/preview.css']
    },
    'theme-core.css': {
        sources: ['theme-core.css'],
        includes: ['pages/search.css', 'pages/settings.css', 'components/slider.css']
    },
    'browse.css': { sources: ['pages/browse.css'] },
    'customize.css': { sources: ['pages/customize.css'] },
    'sidebar.css': { sources: ['pages/sidebar.css'] },
    'details.css': { sources: ['pages/details.css'] },
    'dashboard.css': { sources: ['admin/dashboard.css'] }
};

export async function stylesheet(file) {
    const { sources, includes = [] } = styles[file];
    const load = async name => (await readFile(path.join(source, 'styles', name), 'utf8')).replace(/\r\n/g, '\n');
    const [parts, fragments] = await Promise.all([Promise.all(sources.map(load)), Promise.all(includes.map(load))]);
    let css = parts.join('');
    for (const [index, fragment] of includes.entries()) {
        const [before, after, duplicate] = css.split(`/* @velvetfin-include ${fragment} */\n`);
        if (after === undefined || duplicate !== undefined) throw new Error(`Expected one ${fragment} marker in ${file}`);
        css = before + fragments[index] + after;
    }
    const dashboard = file === 'dashboard.css';
    const { code, warnings } = await transform(css, dashboard
        ? { loader: 'css', supported: { 'media-range': false } }
        : { loader: 'css', minifyWhitespace: true, charset: 'utf8' });
    if (warnings.length) throw new Error(file + ' CSS build: ' + warnings.map(warning => warning.text).join('; '));
    return Buffer.from(code);
}

function requireAcyclicImports(inputs) {
    const visited = new Set(), active = new Set();
    function visit(file) {
        if (active.has(file)) {
            const chain = [...active];
            throw new Error('Circular browser import: ' + chain.slice(chain.indexOf(file)).concat(file).join(' -> '));
        }
        if (visited.has(file)) return;
        active.add(file);
        for (const { path: dependency } of inputs[file].imports) visit(dependency);
        active.delete(file);
        visited.add(file);
    }
    for (const file of Object.keys(inputs)) visit(file);
}

function compactBoot(input, withMap = false) {
    return transformSync(input, {
        sourcefile: 'boot.js', target: scriptOptions.target, supported: scriptOptions.supported,
        charset: scriptOptions.charset, legalComments: scriptOptions.legalComments,
        minifyIdentifiers: true, minifyWhitespace: true, sourcemap: withMap ? 'external' : false
    });
}

function compactRuntime(input) {
    return transformSync(input, {
        sourcefile: 'velvetfin.js', target: scriptOptions.target, supported: scriptOptions.supported,
        charset: scriptOptions.charset, legalComments: scriptOptions.legalComments,
        minifyWhitespace: true
    });
}

// Structural fixtures use the readable input and name mappings only after verifying the emitted bytes.
export function bootCompilation() {
    const bundle = buildSync({ ...scriptOptions, entryPoints: { boot: path.join(source, mainScripts.boot) } });
    const readable = bundle.outputFiles[0].text;
    return { readable, ...compactBoot(readable, true) };
}

function chunkHostPlugin() {
    return {
        name: 'velvetfin-chunk-host',
        setup(pluginBuild) {
            pluginBuild.onResolve({ filter: /^\./ }, args => {
                if (!args.importer) return null;
                const resolved = path.resolve(path.dirname(args.importer), args.path.replace(/\.ts$/, '') + '.ts');
                const relative = path.relative(source, resolved).replace(/\\/g, '/');
                if (!chunkHostModules.has(relative)) return null;
                return { path: relative, namespace: 'velvetfin-chunk-host' };
            });
            pluginBuild.onLoad({ filter: /.*/, namespace: 'velvetfin-chunk-host' }, args => {
                const names = chunkHostModules.get(args.path);
                const contents = names.map(name => `export function ${name}() { return window.__velvetfinChunks.host.${name}.apply(this, arguments); }`).join('\n');
                return { contents, loader: 'js' };
            });
        }
    };
}

function validateBundleInputs(inputs, skipHostVirtual = false) {
    for (const file of Object.keys(inputs)) {
        if (skipHostVirtual && file.startsWith('velvetfin-chunk-host:')) continue;
        const relative = path.relative(source, path.resolve(root, file));
        if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) {
            throw new Error('Browser source import is outside Web/src: ' + file);
        }
    }
    if (Object.values(inputs).some(input => input.imports.some(entry => entry.external))) {
        throw new Error('Browser assets must bundle all imports');
    }
    requireAcyclicImports(inputs);
}

async function outputs() {
    const mainEntries = Object.fromEntries(Object.entries(mainScripts).map(([name, file]) => [name, path.join(source, file)]));
    const chunkEntries = Object.fromEntries(Object.entries(chunkScripts).map(([name, file]) => [name, path.join(source, file)]));
    const [mainBundle, chunkBundle] = await Promise.all([
        build({ ...scriptOptions, entryPoints: mainEntries, metafile: true }),
        build({ ...scriptOptions, entryPoints: chunkEntries, plugins: [chunkHostPlugin()], metafile: true })
    ]);
    validateBundleInputs(mainBundle.metafile.inputs, false);
    validateBundleInputs(chunkBundle.metafile.inputs, true);
    const result = new Map([
        ...mainBundle.outputFiles.map(file => [path.basename(file.path), Buffer.from(file.contents)]),
        ...chunkBundle.outputFiles.map(file => [path.basename(file.path), Buffer.from(file.contents)])
    ]);
    result.set('boot.js', Buffer.from(compactBoot(result.get('boot.js').toString('utf8')).code));
    result.set('velvetfin.js', Buffer.from(compactRuntime(result.get('velvetfin.js').toString('utf8')).code));
    for (const file of Object.keys(styles)) {
        result.set(file, await stylesheet(file));
    }
    const expected = [...Object.keys(mainScripts).map(name => name + '.js'), ...Object.keys(chunkScripts).map(name => name + '.js'), ...Object.keys(styles)].sort();
    if (JSON.stringify([...result.keys()].sort()) !== JSON.stringify(expected)) {
        throw new Error('Unexpected browser build outputs');
    }
    result.set('velvetfin.js.br', brotliCompressSync(result.get('velvetfin.js'), {
        params: { [constants.BROTLI_PARAM_QUALITY]: 11 }
    }));
    return result;
}

async function main(args) {
    if (args.length && (args.length !== 1 || args[0] !== '--check')) {
        throw new Error('Usage: node tools/build-web.mjs [--check]');
    }
    const stale = [];
    for (const [file, content] of await outputs()) {
        const output = path.join(assets, file);
        const existing = await readFile(output).catch(error => {
            if (error.code !== 'ENOENT') throw error;
            return null;
        });
        if (existing?.equals(content)) continue;
        if (args.length) stale.push(file);
        else await writeFile(output, content);
    }
    if (stale.length) {
        console.error('Rebuild stale browser assets with npm run build: ' + stale.join(', '));
        process.exitCode = 1;
    }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    main(process.argv.slice(2)).catch(error => {
        console.error(error);
        process.exitCode = 1;
    });
}

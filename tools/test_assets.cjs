'use strict';
// Shared test-subject selection. Release readers never import this module.
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const root = path.resolve(__dirname, '..');
const entries = ['boot.js', 'customize.js', 'details.js', 'repairs.js', 'browse.js', 'services.js', 'preview.js', 'sidebar.js', 'browse.css', 'customize.css', 'sidebar.css', 'details.css', 'home.css', 'theme-core.css', 'velvetfin.js'];
const assetDirectory = 'plugin/src/Jellyfin.Plugin.Velvetfin/Assets';
const digest = value => crypto.createHash('sha256').update(value).digest('hex');
let cached, bootCompilation;
function confinedPath(root, relative) {
    if (typeof relative !== 'string' || !relative || relative.includes('\\') ||
        relative.split('/').some(part => !part || part === '.' || part === '..') || path.isAbsolute(relative)) {
        throw new Error('Invalid subject-relative path');
    }
    const target = path.resolve(root, relative);
    const inside = path.relative(root, target);
    if (!inside || inside === '..' || inside.startsWith('..' + path.sep) || path.isAbsolute(inside)) {
        throw new Error('Subject path escapes its root');
    }
    // Reject links at every existing segment, including directory junctions.
    let current = root;
    try { if (fs.lstatSync(root).isSymbolicLink()) throw new Error('Subject path contains a symbolic link'); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    for (const part of relative.split('/')) {
        current = path.join(current, part);
        let metadata;
        try { metadata = fs.lstatSync(current); }
        catch (error) { if (error.code === 'ENOENT') continue; throw error; }
        if (metadata.isSymbolicLink()) {
            throw new Error('Subject path contains a symbolic link');
        }
    }
    return target;
}
function resolveSubject({ workspaceRoot = root, env = process.env } = {}) {
    const workspace = fs.realpathSync(workspaceRoot);
    const overrides = { 'boot.js': env.VELVETFIN_TEST_BOOT, 'customize.js': env.VELVETFIN_TEST_CUSTOMIZE, 'details.js': env.VELVETFIN_TEST_DETAILS, 'repairs.js': env.VELVETFIN_TEST_REPAIRS, 'browse.js': env.VELVETFIN_TEST_BROWSE, 'services.js': env.VELVETFIN_TEST_SERVICES, 'preview.js': env.VELVETFIN_TEST_PREVIEW, 'sidebar.js': env.VELVETFIN_TEST_SIDEBAR, 'velvetfin.js': env.VELVETFIN_TEST_JS };
    const files = Object.fromEntries(entries.map(name => [name, path.resolve(
        overrides[name] || path.join(workspace, assetDirectory, name))]));
    for (const file of Object.values(files)) if (!fs.statSync(file).isFile()) throw new Error('Test asset is not a file');
    const outputHashes = Object.fromEntries(entries.map(name => [name, digest(fs.readFileSync(files[name]))]));
    const kind = env.VELVETFIN_TEST_JS || env.VELVETFIN_TEST_BOOT || env.VELVETFIN_TEST_CUSTOMIZE || env.VELVETFIN_TEST_DETAILS || env.VELVETFIN_TEST_REPAIRS || env.VELVETFIN_TEST_BROWSE || env.VELVETFIN_TEST_SERVICES || env.VELVETFIN_TEST_PREVIEW || env.VELVETFIN_TEST_SIDEBAR ? 'legacy-test-override' : 'authoritative-assets';
    return Object.freeze({ kind, id: digest(JSON.stringify({ kind, outputHashes })), files: Object.freeze(files),
        outputHashes: Object.freeze(outputHashes) });
}
function subject() { return cached ??= resolveSubject(); }
function resultPath(relative) {
    return path.join(root, '.test-results', relative);
}
function assetPath(name) {
    if (!entries.includes(name)) throw Error('Unknown test entrypoint');
    const selected = subject(), file = selected.files[name];
    if (!file) throw Error('Selected subject does not own asset: ' + name);
    if (digest(fs.readFileSync(file)) !== selected.outputHashes[name]) throw Error('Selected test asset changed: ' + name);
    return file;
}
function bootOrigin(source) {
    bootCompilation ??= require('./build-web.mjs').bootCompilation();
    return source === bootCompilation.code ? bootCompilation : null;
}
function frozenStructureSource(name) {
    const frozen = process.env.VELVETFIN_MUTATION_RUNTIME_SOURCE;
    return frozen ? fs.readFileSync(confinedPath(path.resolve(frozen), assetDirectory + '/' + name), 'utf8') : null;
}
function structureSource(name) {
    if (!entries.includes(name)) throw Error('Unknown test entrypoint');
    // Compact boot can use its readable compiler input after an exact byte comparison.
    // Execution fixtures still use assetPath so every selected Stryker branch can run.
    const source = frozenStructureSource(name) ?? fs.readFileSync(assetPath(name), 'utf8');
    return name === 'boot.js' ? bootOrigin(source)?.readable ?? source : source;
}
module.exports = { subject, resolveSubject, assetPath, structureSource, bootOrigin, frozenStructureSource, resultPath, confinedPath };

// Diagnostic inventory of route declarations reachable from Jellyfin Web's
// compiled router. It is not a complete URL matrix or release evidence.
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const parser = require('./test-deps/node_modules/@babel/parser');
const hash = value => createHash('sha256').update(value).digest('hex');
const routeName = name => typeof name === 'string' && /_ROUTES$/.test(name);

function visit(node, callback) {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { for (const child of node) visit(child, callback); return; }
    callback(node);
    for (const [key, value] of Object.entries(node)) {
        if (!['loc', 'start', 'end', 'extra', 'comments', 'tokens'].includes(key)) visit(value, callback);
    }
}

function keyName(node) {
    return node?.type === 'Identifier' ? node.name : node?.type === 'StringLiteral' ? node.value : undefined;
}

function inspectModule(node) {
    const fn = node.value;
    if (fn.params.length < 3 || fn.params[2].type !== 'Identifier') throw Error('Unexpected webpack module signature');
    const requireName = fn.params[2].name, imports = new Map(), constants = new Map(), exports = new Set();
    for (const statement of fn.body.body) {
        if (statement.type !== 'VariableDeclaration') continue;
        for (const decl of statement.declarations) {
            if (decl.id.type !== 'Identifier') continue;
            let init = decl.init;
            if (init?.type === 'SequenceExpression') init = init.expressions.at(-1);
            if (init?.type === 'CallExpression' && init.callee.type === 'Identifier' && init.callee.name === requireName &&
                init.arguments.length === 1 && init.arguments[0].type === 'NumericLiteral') {
                imports.set(decl.id.name, init.arguments[0].value);
            }
            if (init?.type === 'ObjectExpression') {
                const members = new Map();
                for (const item of init.properties) {
                    if (item.type === 'ObjectProperty' && !item.computed && keyName(item.key) && item.value.type === 'StringLiteral') {
                        members.set(keyName(item.key), item.value.value);
                    }
                }
                constants.set(decl.id.name, members);
            }
        }
    }
    // Webpack defines named exports through n.d(..., {NAME: getter}).
    visit(fn.body, part => {
        if (part.type !== 'CallExpression' || part.callee.type !== 'MemberExpression' || part.callee.computed ||
            part.callee.object.type !== 'Identifier' || part.callee.object.name !== requireName ||
            keyName(part.callee.property) !== 'd' || part.arguments[1]?.type !== 'ObjectExpression') return;
        for (const prop of part.arguments[1].properties) {
            const name = prop.type === 'ObjectProperty' && !prop.computed && keyName(prop.key);
            if (routeName(name)) exports.add(name);
        }
    });
    const refs = [];
    visit(fn.body, part => {
        if (part.type !== 'MemberExpression' || part.computed || part.object.type !== 'Identifier' || !routeName(keyName(part.property))) return;
        const name = keyName(part.property), module = imports.get(part.object.name);
        if (module === undefined) throw Error(`Unresolved route import ${part.object.name}.${name}`);
        refs.push({ name, module });
    });
    return { fn, constants, exports, refs };
}

function pathsIn(info) {
    const paths = [];
    visit(info.fn.body, node => {
        if (node.type !== 'ObjectProperty' || keyName(node.key) !== 'path') return;
        if (node.computed) throw Error(`Computed route path key at ${node.start}`);
        let value;
        if (node.value.type === 'StringLiteral') value = node.value.value;
        else if (node.value.type === 'MemberExpression' && !node.value.computed && node.value.object.type === 'Identifier') {
            value = info.constants.get(node.value.object.name)?.get(keyName(node.value.property));
        }
        if (typeof value !== 'string') throw Error(`Unresolved route path at ${node.start}`);
        paths.push({ path: value, offset: node.start });
    });
    return paths;
}

export function inventory(source) {
    const tree = parser.parse(source, { sourceType: 'script' });
    const modules = new Map();
    visit(tree, node => {
        if (node.type !== 'ObjectProperty' || node.key.type !== 'NumericLiteral' || node.value.type !== 'FunctionExpression' ||
            node.value.params.length < 3) return;
        if (modules.has(node.key.value)) throw Error(`Duplicate module ${node.key.value}`);
        modules.set(node.key.value, node);
    });
    const inspected = new Map();
    const get = id => {
        if (!modules.has(id)) throw Error(`Missing registered route module ${id}`);
        if (!inspected.has(id)) inspected.set(id, inspectModule(modules.get(id)));
        return inspected.get(id);
    };
    const roots = [];
    for (const [id, module] of modules) {
        // Find the registration site, not arbitrary URL literals or link helpers.
        const text = source.slice(module.start, module.end);
        if (!text.includes('.APP_ROUTES') || !text.includes('.DASHBOARD_APP_ROUTES')) continue;
        const refs = get(id).refs;
        if (refs.some(ref => ref.name === 'APP_ROUTES') && refs.some(ref => ref.name === 'DASHBOARD_APP_ROUTES')) roots.push(id);
    }
    if (roots.length !== 1) throw Error(`Expected one route registration module, found ${roots.length}`);
    const queue = [...roots], seen = new Set(), sources = [];
    while (queue.length) {
        const id = queue.shift(); if (seen.has(id)) continue; seen.add(id);
        const info = get(id), refs = [...new Map(info.refs.map(ref => [`${ref.name}:${ref.module}`, ref])).values()];
        for (const ref of refs) {
            if (!get(ref.module).exports.has(ref.name)) throw Error(`Module ${ref.module} does not export ${ref.name}`);
            queue.push(ref.module);
        }
        sources.push({ module: id, exports: [...info.exports].sort(), references: refs.sort((a, b) => a.name.localeCompare(b.name) || a.module - b.module), paths: pathsIn(info) });
    }
    sources.sort((a, b) => a.module - b.module);
    if (!sources.some(item => item.exports.includes('ASYNC_USER_ROUTES')) || !sources.some(item => item.exports.includes('ASYNC_ADMIN_ROUTES'))) {
        throw Error('Expected user and admin route providers are missing');
    }
    return { schema: 'jellyfin-route-declarations/v1', sourceSha256: hash(source), registrationModule: roots[0],
        completeRouteMatrix: false, limitation: 'Static declarations only; nested URLs, dynamic routes, UI behavior and runtime provenance require independent validation.', sources };
}

async function main() {
    const filename = process.argv[2];
    if (!filename || process.argv.length !== 3) throw Error('Usage: node tools/route-inventory.mjs <main.jellyfin.bundle.js>');
    const first = await readFile(filename), result = inventory(new TextDecoder('utf-8', { fatal: true }).decode(first));
    if (hash(await readFile(filename)) !== hash(first)) throw Error('Input changed while extracting routes');
    process.stdout.write(JSON.stringify(result, null, 2) + '\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
    main().catch(error => { console.error(error.message); process.exitCode = 1; });
}

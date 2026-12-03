'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');

const backgrounds = { graphite: [11, 12, 15], oled: [0, 0, 0], midnight: [8, 12, 24] };
const raised = { graphite: [27, 28, 34], oled: [20, 20, 23], midnight: [22, 29, 48] };
function surfaces(background) {
    return [backgrounds[background], raised[background], raised[background].map(channel => Math.ceil(channel * 0.94 + 255 * 0.06))];
}
// Independent WCAG calculation: use the current sRGB transfer breakpoint.
function luminance(color) {
    return color.map(value => value / 255).map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)
        .reduce((sum, channel, i) => sum + channel * [0.2126, 0.7152, 0.0722][i], 0);
}
function contrast(a, b) {
    a = luminance(a); b = luminance(b);
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}
function cases() {
    const accents = new Set(['#e50914', '#d6d8de', '#0a84ff', '#2ec4b6', '#bf5af2', '#ff8a00', '#000001', '#010000', '#000100', '#0000ff', '#000aff', '#123456']);
    // Every neutral value covers the 3:1 boundary on all three backgrounds.
    for (let channel = 0; channel < 256; channel++) accents.add('#' + channel.toString(16).padStart(2, '0').repeat(3));
    let seed = 0xc02;
    for (let i = 0; i < 512; i++) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        accents.add('#' + (seed & 0xffffff).toString(16).padStart(6, '0'));
    }
    return [...accents].flatMap(accent => Object.keys(backgrounds).map(background => ({ accent, background })));
}
function verify({ accent, background }, tokens) {
    const original = accent.slice(1).match(/../g).map(value => parseInt(value, 16));
    assert.match(tokens['--mq-focus-rgb'], /^\d+ \d+ \d+$/, 'a focus token must be emitted');
    const focus = tokens['--mq-focus-rgb'].split(' ').map(Number);
    assert(focus.every((channel, i) => channel >= original[i] && channel <= 255), 'focus only lightens the accent');
    for (const adjacent of surfaces(background)) assert(contrast(focus, adjacent) >= 3, JSON.stringify({ accent, background, adjacent, focus }));
    if (surfaces(background).every(adjacent => contrast(original, adjacent) >= 3)) assert.deepEqual(focus, original, 'compliant accents stay unchanged');
    else assert.notDeepEqual(focus, original, 'dark accents receive a visible focus colour');
    assert.match(tokens['--mq-accent-text-rgb'], /^\d+ \d+ \d+$/, 'an accent text token must be emitted');
    const text = tokens['--mq-accent-text-rgb'].split(' ').map(Number);
    assert(text.every((channel, i) => channel >= original[i] && channel <= 255), 'accent text only lightens the accent');
    for (const adjacent of surfaces(background)) assert(contrast(text, adjacent) >= 4.5, JSON.stringify({ accent, background, adjacent, text }));
    if (surfaces(background).every(adjacent => contrast(original, adjacent) >= 4.5)) assert.deepEqual(text, original, 'readable accents stay unchanged');
    else assert.notDeepEqual(text, original, 'accents that fail as text are lifted');
}
// Start at the entrypoint call and resolve its declaration using lexical scope.
function appearanceBindings(source) {
    const fixture = require('./source-fixture.cjs');
    const traverse = require('./test-deps/node_modules/@babel/traverse').default;
    const info = fixture.assetScope(source);
    const outer = info.guard?.alternate || info.outer;
    const names = ['appearanceStamp', 'appearanceTokens'];
    const bindings = new Map();
    let bootAppearance;
    let preferences;
    if (info.initializer?.id.name === 'startBoot') {
        const ownerCalls = [];
        traverse(info.ast, { CallExpression(call) {
            if (call.get('callee').isIdentifier({ name: 'installBootAppearance' }) && call.getFunctionParent()?.node === info.initializer) ownerCalls.push(call);
        } });
        if (ownerCalls.length) {
            assert.equal(ownerCalls.length, 1, 'Expected one installed boot appearance owner');
            const install = ownerCalls[0];
            const gate = install.scope.getBinding('themeGate');
            assert(gate?.constant && gate.path.parentPath.parent === info.block && install.node.arguments.length === 2 &&
                install.node.arguments[0].type === 'Identifier' && install.node.arguments[0].name === gate.identifier.name,
                'Boot appearance must use the installed theme gate');
            const config = install.scope.getBinding('config');
            assert(config?.constant && config.path.isVariableDeclarator() && config.path.getFunctionParent()?.node === info.initializer &&
                install.get('arguments')[1].isIdentifier({ name: config.identifier.name }),
                'Boot appearance must use the shared boot settings');
            const owner = install.scope.getBinding('installBootAppearance');
            assert(owner?.constant && owner.path.isFunctionDeclaration() && owner.path.parent === outer, 'Missing or mutable boot appearance owner');
            const savedCalls = [];
            owner.path.traverse({ CallExpression(call) {
                if (call.get('callee').isIdentifier({ name: 'installSavedAppearance' }) && call.getFunctionParent()?.node === owner.path.node) savedCalls.push(call);
            } });
            assert.equal(savedCalls.length, 1, 'Expected one saved appearance path');
            const saved = savedCalls[0].scope.getBinding('installSavedAppearance');
            assert(saved?.constant && saved.path.isFunctionDeclaration() && saved.path.parent === outer, 'Missing or mutable saved appearance binding');
            assert.equal(savedCalls[0].node.arguments[0]?.name, owner.path.node.params[0]?.name, 'Saved appearance must keep the live gate');
            const configParameter = owner.path.node.params[1];
            const savedConfig = savedCalls[0].get('arguments')[1];
            assert(savedConfig?.isIdentifier() && savedConfig.scope.getBinding(savedConfig.node.name)?.identifier === configParameter,
                'Saved appearance must keep the shared boot settings');
            bootAppearance = saved.path.node;
        }
    }
    if (info.initializer?.id.name === 'startRuntime') {
        const owners = [];
        const preferenceScope = fixture.installedRuntimeCore(info)?.definition ?? info.initializer;
        traverse(info.ast, { CallExpression(call) {
            if (call.get('callee').isIdentifier({ name: 'createPreferenceRuntime' }) &&
                call.getFunctionParent()?.node === preferenceScope) owners.push(call);
        } });
        if (owners.length) {
            assert.equal(owners.length, 1, 'Expected one installed preference runtime');
            const binding = owners[0].scope.getBinding('createPreferenceRuntime');
            assert(binding?.constant && binding.path.isFunctionDeclaration() && binding.path.parent === outer,
                'Missing or mutable preference runtime binding');
            preferences = binding.path.node;
        }
    }
    traverse(info.ast, { CallExpression(call) {
        const name = call.node.callee.name;
        if (!names.includes(name)) return;
        if (bootAppearance ? call.getFunctionParent()?.node !== bootAppearance :
            (preferences || info.initializer) && !call.findParent(parent => parent.node === (preferences || info.initializer))) return;
        const binding = call.scope.getBinding(name);
        assert(binding?.constant && binding.path.isFunctionDeclaration(), 'Missing or mutable appearance binding: ' + name);
        assert([info.block, outer].includes(binding.path.parent), 'Unexpected scope for appearance binding: ' + name);
        assert(!bindings.has(name) || bindings.get(name) === binding, 'Ambiguous appearance binding: ' + name);
        bindings.set(name, binding);
    } });
    for (const name of names) assert(bindings.has(name), 'The entrypoint must call ' + name);
    return { bindings, outer, initializer: info.initializer };
}

// The terminal contrast fallback requires surfaces the product does not offer.
// Run the same helper the selected shipped token calculation calls.
function liftOn(file) {
    const selected = require('./test_assets.cjs');
    const source = fs.readFileSync(selected.assetPath(file, __filename), 'utf8');
    const compactBoot = file === 'boot.js' && (selected.bootOrigin(source) ?? selected.bootOrigin(selected.frozenStructureSource(file)));
    const { bindings, outer } = appearanceBindings(compactBoot?.readable ?? source);
    const tokens = bindings.get('appearanceTokens');
    const node = tokens.path.node;
    if (tokens.path.parent === outer) {
        const calls = [];
        tokens.path.traverse({ CallExpression(call) {
            if (call.get('callee').isIdentifier({ name: 'liftOn' })) calls.push(call);
        } });
        assert.equal(calls.length, 2, 'Focus and accent text must both lift their colour');
        const lift = calls[0].scope.getBinding('liftOn');
        assert(lift && calls.every(call => call.scope.getBinding('liftOn') === lift), 'Tokens must use one lexical liftOn');
        const required = [lift, ...['luminance', 'contrastRatio'].map(name => lift.path.scope.getBinding(name))];
        for (const binding of required) {
            assert(binding?.constant && binding.path.isFunctionDeclaration() && binding.path.parent === outer, 'Invalid bundled contrast helper');
        }
        const nodes = compactBoot
            ? require('./source-fixture.cjs').bootBindings(source, required.map(binding => binding.identifier.name)).declarations
            : required.map(binding => binding.path.node);
        const code = nodes.map(candidate => source.slice(candidate.start, candidate.end)).join('\n');
        return require('node:vm').runInNewContext(code + '\n' + nodes[0].id.name + ';');
    }
    const declared = source.slice(node.start, node.end), exposed = declared.replace('return palette.tokens(look);', 'return palette;');
    assert.notEqual(exposed, declared, file + ' no longer ends appearanceTokens the way this reads it');
    const palette = (0, eval)('(' + exposed + ')')({}, {});
    return (...args) => palette.liftOn(...args);
}
module.exports = { cases, verify, contrast, backgrounds, raised, surfaces, liftOn, appearanceBindings };

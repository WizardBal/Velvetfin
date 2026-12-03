'use strict';
const parser = require('./test-deps/node_modules/@babel/parser');
function parse(source) { return parser.parse(source, { sourceType: 'script' }); }
function visit(node, fn) {
    if (!node || typeof node !== 'object') return;
    fn(node);
    for (const [key, child] of Object.entries(node)) {
        if (['loc', 'extra', 'tokens', 'comments'].includes(key)) continue;
        if (Array.isArray(child)) child.forEach(value => visit(value, fn));
        else if (child && typeof child === 'object') visit(child, fn);
    }
}
function strykerFallback(guard) {
    const activation = guard?.test;
    const name = activation?.callee?.name;
    if (guard?.type !== 'IfStatement' || activation?.type !== 'CallExpression' ||
        !/^stryMutAct_[A-Za-z0-9_]+$/.test(name || '') || activation.arguments.length !== 1 ||
        activation.arguments[0].type !== 'StringLiteral' || !/^\d+$/.test(activation.arguments[0].value) ||
        guard.alternate?.type !== 'BlockStatement') return null;
    const [first] = guard.alternate.body;
    const coverage = first?.expression;
    if (first?.type !== 'ExpressionStatement' || coverage?.type !== 'CallExpression' ||
        coverage.callee.name !== name.replace('stryMutAct_', 'stryCov_') || coverage.arguments.length !== 1 ||
        coverage.arguments[0].type !== 'StringLiteral' || coverage.arguments[0].value !== activation.arguments[0].value) return null;
    return guard.alternate;
}
function runtimeOwnershipStatement(node) {
    if (node?.type !== 'IfStatement') return node;
    const fallback = strykerFallback(node);
    const removed = node.consequent;
    if (fallback?.body.length !== 2 || removed.type !== 'BlockStatement' ||
        removed.body.length !== 1 || removed.body[0].type !== 'EmptyStatement') return node;
    return fallback.body[1];
}
function initializerInvocation(node, name) {
    const statement = runtimeOwnershipStatement(node);
    return statement.type === 'ExpressionStatement' && statement.expression.type === 'CallExpression' &&
        statement.expression.callee.name === name ? statement : null;
}
function assetScope(source, initializerNames = ['startRuntime', 'startBoot', 'startCustomizeChunk', 'startDetailsChunk', 'startRepairsChunk', 'startBrowseChunk', 'startServicesChunk', 'startPreviewChunk', 'startSidebarChunk', 'startPlayerChunk']) {
    const ast = parse(source);
    const wrappers = ast.program.body.filter(node => node.type === 'ExpressionStatement' &&
        node.expression.type === 'CallExpression' && node.expression.callee.type === 'FunctionExpression' && node.expression.arguments.length === 0);
    if (wrappers.length !== 1) throw Error('Expected exactly one outer asset IIFE');
    const call = wrappers[0], outer = call.expression.callee.body;
    let block = outer, guard = null;
    // Keep the Stryker guard and its active-mutant path intact when exporting.
    const guards = block.body.filter(node => node.type === 'IfStatement' && /^stryMutAct_/.test(node.test?.callee?.name || ''));
    if (guards.length) {
        if (guards.length !== 1 || block.body.length !== 1 || guards[0].alternate?.type !== 'BlockStatement') throw Error('Unknown Stryker IIFE wrapper');
        guard = guards[0]; block = guard.alternate;
    }
    const initializers = block.body.filter(node => node.type === 'FunctionDeclaration' && initializerNames.includes(node.id?.name));
    if (initializers.length > 1) throw Error('Missing or ambiguous asset initializer');
    let initializer = null, invocation = null;
    if (initializers.length) {
        initializer = initializers[0];
        const collisions = [];
        visit(block, node => { if ((node.type === 'FunctionDeclaration' || node.type === 'VariableDeclarator') && node.id?.name === initializer.id.name) collisions.push(node); });
        const calls = block.body.map(node => initializerInvocation(node, initializer.id.name)).filter(Boolean);
        if (collisions.length !== 1 || calls.length !== 1) throw Error('Missing or ambiguous asset initializer invocation');
        [invocation] = calls;
        block = runtimeFunctionBody(initializer);
    } else {
        // A generated shell with a missing or renamed initializer must never be
        // mistaken for the legacy direct-body asset.
        const directRuntime = block.body.some(node => node.type === 'FunctionDeclaration' && node.id?.name === 'velvetfinThemeGate' || node.type === 'VariableDeclaration' && node.declarations.some(decl => ['CFG', 'themeGate'].includes(decl.id?.name)));
        if (!directRuntime) throw Error('Missing or ambiguous asset initializer');
    }
    return { ast, call, outer, block, guard, initializer, invocation };
}
function bootBindings(source, names) {
    const { bootOrigin, frozenStructureSource } = require('./test_assets.cjs');
    const origin = bootOrigin(source) ?? bootOrigin(frozenStructureSource('boot.js'));
    if (!origin) return { invocation: assetScope(source).invocation, declarations: names.map(name => declaration(source, name)) };
    const { TraceMap, originalPositionFor } = require('./test-deps/node_modules/@jridgewell/trace-mapping');
    const map = new TraceMap(origin.map);
    const baseline = parse(origin.code).program.body[0].expression.callee.body;
    const originalNames = new Map(baseline.body.filter(node => node.type === 'FunctionDeclaration').map(node => [
        originalPositionFor(map, node.id.loc.start).name, node.id.name
    ]));
    const initializer = originalNames.get('startBoot');
    if (!initializer) throw Error('Missing mapped boot initializer');
    const info = assetScope(source, [initializer]);
    const outer = info.guard?.alternate || info.outer;
    const declarations = names.map(name => {
        const candidates = outer.body.filter(node => node.type === 'FunctionDeclaration' && node.id.name === originalNames.get(name));
        if (candidates.length !== 1) throw Error('Missing or ambiguous compiled boot declaration: ' + name);
        return candidates[0];
    });
    return { invocation: info.invocation, declarations };
}
function outerBody(source) { return assetScope(source).block.body; }
function declaration(source, name) {
    const info = assetScope(source);
    const scopes = new Set([info.block, runtimeCoreBody(info), runtimePresentationBody(info), runtimeSurfacesBody(info)]);
    const statements = [...scopes].flatMap(scope => scope.body);
    const matches = statements.filter(node => node.type === 'FunctionDeclaration' && node.id?.name === name ||
        node.type === 'VariableDeclaration' && node.declarations.some(decl => decl.id?.name === name));
    if (matches.length !== 1 || matches[0].type === 'VariableDeclaration' && matches[0].declarations.length !== 1) throw Error('Missing or ambiguous extracted declaration: ' + name);
    return matches[0];
}
function outerThemeGate(source) {
    const info = assetScope(source);
    const core = runtimeCoreBody(info);
    const statements = core.body.flatMap(node => {
        // Older boot declared its function-scoped gate inside the link guard.
        if (!info.initializer && node.type === 'IfStatement' && node.test.type === 'Identifier' &&
            node.test.name === 'link' && node.consequent.type === 'BlockStatement' &&
            (!node.alternate || node.alternate.type === 'BlockStatement' && node.alternate.body.every(statement =>
                statement.type === 'ExpressionStatement' && coverageCounter(statement.expression) === 'b'))) return node.consequent.body;
        return [node];
    });
    const gates = statements.filter(node => node.type === 'VariableDeclaration')
        .flatMap(node => node.declarations.filter(decl => decl.id.name === 'themeGate'));
    if (gates.length !== 1) throw Error('Missing or ambiguous theme gate binding');
    const init = withoutCoverage(gates[0].init);
    const guardedCall = init?.type === 'ConditionalExpression' && init.test.type === 'Identifier' &&
        init.test.name === 'link' && withoutCoverage(init.alternate)?.type === 'NullLiteral';
    const call = guardedCall ? withoutCoverage(init.consequent) : init;
    if (call?.type !== 'CallExpression' || call.callee.type !== 'Identifier' || call.arguments.length) {
        throw Error('Unexpected theme gate call');
    }
    const traverse = require('./test-deps/node_modules/@babel/traverse').default;
    let binding;
    traverse(info.ast, { VariableDeclarator(path) {
        if (path.node !== gates[0]) return;
        binding = path.scope.getBinding(call.callee.name);
        path.stop();
    } });
    const outer = info.guard ? info.guard.alternate : info.outer;
    if (!binding?.path.isFunctionDeclaration() || !binding.constant ||
        ![core, info.block, outer].includes(binding.path.parent)) throw Error('Missing or unstable theme gate installer');
    const node = binding.path.node;
    return { node, text: source.slice(node.start, node.end) };
}
function withoutCoverage(node) {
    if (node?.type === 'SequenceExpression' && node.expressions.slice(0, -1).every(expression => {
        const counter = coverageCounter(expression);
        return counter === 's' || counter === 'b';
    })) {
        return node.expressions.at(-1);
    }
    return node;
}
function installedResizeBoundary(info, body, node) {
    const call = node.expression;
    const argument = runtimeOwnershipExpression(call.arguments?.[0]);
    if (call.type !== 'CallExpression' || call.arguments.length !== 1 || argument?.type !== 'ObjectExpression') throw Error('Runtime wiring installer drift');
    const deps = new Map(argument.properties.map(property => [property.key?.name, property.value]));
    if (deps.get('customize')?.name !== 'Customize' || deps.get('home')?.name !== 'Home' || deps.get('frame')?.name !== 'scheduleFrame') {
        throw Error('Runtime wiring installer dependencies drift');
    }
    const outer = info.guard?.alternate || info.outer;
    const frame = outer.body.filter(entry => entry.type === 'FunctionDeclaration' && entry.id.name === 'scheduleFrame');
    if (frame.length !== 1 || body.some(entry => entry.type === 'FunctionDeclaration' && entry.id.name === 'scheduleFrame' ||
        entry.declarations?.some(declaration => declaration.id.name === 'scheduleFrame'))) {
        throw Error('Runtime wiring frame binding drift');
    }
    const definitions = outer.body.filter(entry => entry.type === 'FunctionDeclaration' && entry.id.name === call.callee.name);
    if (definitions.length !== 1) throw Error('Missing or ambiguous runtime wiring installer');
    const [definition] = definitions;
    const block = runtimeFunctionBody(definition);
    // The validated Stryker fallback starts with its owned coverage call.
    const installer = block === definition.body ? block.body : block.body.slice(1);
    const first = installer[0];
    // Istanbul adds one function counter before the installer's first statement.
    const start = first?.type === 'ExpressionStatement' && coverageCounter(first.expression) === 'f' ? 1 : 0;
    const statements = installer.slice(start).filter(entry => !isCoverageCounter(entry));
    const state = statements[0]?.declarations?.[0];
    const initial = runtimeOwnershipExpression(state?.init);
    if (state?.id.name !== 'resizeQueued' || initial?.type !== 'BooleanLiteral' || initial.value !== false) {
        throw Error('Runtime wiring initializer drift');
    }
    const add = statements[1]?.expression;
    if (statements.length !== 2 || add?.type !== 'CallExpression' || add.callee?.object?.name !== 'window' ||
        add.callee?.property?.name !== 'addEventListener' || runtimeOwnershipExpression(add.arguments[0])?.value !== 'resize') {
        throw Error('Runtime wiring resize listener drift');
    }
    const next = body.slice(body.indexOf(node) + 1).find(entry => !isCoverageCounter(entry));
    if (runtimeOwnershipExpression(next?.declarations?.[0]?.init)?.callee?.name !== 'createStartupReadiness') throw Error('Runtime wiring readiness order drift');
}

function wiringBoundary(source) {
    const info = assetScope(source), body = info.block.body;
    const install = body.filter(node => node.type === 'ExpressionStatement' && node.expression?.callee?.name === 'bindRuntimeResize');
    const legacy = body.filter(node => node.type === 'VariableDeclaration' && node.declarations.some(decl => decl.id?.name === 'resizeQueued'));
    const matches = install.concat(legacy);
    if (matches.length !== 1 || (legacy.length && legacy[0].declarations.length !== 1)) throw Error('Missing or ambiguous runtime wiring initializer');
    const node = matches[0];
    if (install.length) installedResizeBoundary(info, body, node);
    else {
        const init = node.declarations[0].init;
        const value = init?.type === 'SequenceExpression' ? init.expressions.at(-1) : init;
        if (value?.type !== 'BooleanLiteral' || value.value !== false) throw Error('Runtime wiring initializer drift');
        let nextIndex = body.indexOf(node) + 1;
        // Istanbul inserts standalone statement counters. They are bookkeeping,
        // not a different runtime boundary; arbitrary intervening statements fail.
        while (isCoverageCounter(body[nextIndex])) nextIndex++;
        const next = body[nextIndex];
        const call = next?.expression;
        if (next?.type !== 'ExpressionStatement' || call?.type !== 'CallExpression' || call.callee?.object?.name !== 'window' || call.callee?.property?.name !== 'addEventListener' || call.arguments[0]?.value !== 'resize') throw Error('Runtime wiring resize listener drift');
    }
    const previousEnd = body[body.indexOf(node) - 1]?.end || info.block.start + 1;
    const gap = source.slice(previousEnd, node.start), markers = [...gap.matchAll(/\/\/ ── Wiring/g)];
    if (markers.length > 1) throw Error('Ambiguous runtime wiring comment');
    // Preserve historical fixture bytes while locating the boundary by syntax.
    const at = markers.length ? previousEnd + markers[0].index : node.start;
    const line = source.lastIndexOf('\n', at - 1) + 1;
    return { ...info, node, at: markers.length && /^ +$/.test(source.slice(line, at)) ? line : at };
}
function installedRuntimeLifecycle(info) {
    const outer = info.guard?.alternate || info.outer;
    const definitions = outer.body.filter(node => node.type === 'FunctionDeclaration' && node.id?.name === 'startRuntimeLifecycle');
    const calls = info.block.body.map(statement => ({ statement, call: initializerInvocation(statement, 'startRuntimeLifecycle') }))
        .filter(({ call }) => call);
    if (!definitions.length && !calls.length) return null;
    if (definitions.length !== 1 || calls.length !== 1) throw Error('Expected one installed runtime lifecycle');
    const [{ statement, call }] = calls, [definition] = definitions;
    const prior = info.block.body.slice(0, info.block.body.indexOf(statement)).findLast(node => !isCoverageCounter(node));
    if (runtimeOwnershipExpression(prior?.declarations?.[0]?.init)?.callee?.name !== 'createStartupReadiness') {
        throw Error('Runtime lifecycle readiness order drift');
    }
    const traverse = require('./test-deps/node_modules/@babel/traverse').default;
    let binding;
    traverse(info.ast, { CallExpression(path) {
        if (path.node !== call.expression) return;
        binding = path.scope.getBinding(path.node.callee.name);
        path.stop();
    } });
    const argument = runtimeOwnershipExpression(call.expression.arguments[0]);
    if (binding?.path.node !== definition || !binding.constant || binding.referencePaths.length !== 1 ||
        call.expression.arguments.length !== 1 || argument?.type !== 'ObjectExpression') {
        throw Error('Runtime lifecycle binding drift');
    }
    return { statement, call, definition, block: runtimeFunctionBody(definition), argument };
}
function isCoverageCounter(node) {
    return node?.type === 'ExpressionStatement' && coverageCounter(node.expression) === 's';
}
function coverageCounter(expression) {
    if (expression?.type !== 'UpdateExpression' || expression.operator !== '++' || expression.prefix) return false;
    const indexed = node => node?.type === 'MemberExpression' && node.computed && node.property.type === 'NumericLiteral';
    const member = expression.argument;
    if (!indexed(member)) return false;
    const branch = indexed(member.object);
    const table = branch ? member.object.object : member.object;
    const expected = branch ? 'b' : table?.property?.name;
    if (!branch && expected !== 's' && expected !== 'f') return false;
    return table?.type === 'MemberExpression' && !table.computed && table.property.name === expected &&
        table.object.type === 'CallExpression' && table.object.arguments.length === 0 &&
        /^cov_/.test(table.object.callee?.name || '') && expected;
}
function injectRuntimeExports(source, injection, { truncate = false } = {}) {
    const info = wiringBoundary(source);
    const end = truncate ? info.block.end - 1 : info.at;
    const edits = [...coreFixtureExports(info, injection), ...presentationFixtureExports(info, injection),
        ...surfaceFixtureExports(info, injection)].sort((a, b) => b.at - a.at);
    const head = edits.reduce((text, { at, insert }) =>
        text.slice(0, at) + insert + text.slice(at), source.slice(0, info.at));
    const result = head + playbackFacadeAliases(info, injection) + runtimeFactoryAliases(info, injection) + injection + source.slice(end);
    // Reject collisions and malformed exports immediately, before running any
    // selected source. Parsing also verifies that nested initializer closures survive.
    parse(result);
    return result;
}
function runtimeOwnershipExpression(value) {
    const clean = node => node?.type === 'SequenceExpression' &&
        node.expressions.slice(0,-1).every(part => /^stryCov_/.test(part.callee?.name || '')) ?
        node.expressions.at(-1) : withoutCoverage(node);
    const node = clean(value);
    // Read the original ownership graph for validation, but use the live
    // result in the injected alias so a selected mutation remains active.
    return node?.type === 'ConditionalExpression' && /^stryMutAct_/.test(node.test?.callee?.name || '') ?
        clean(node.alternate) : node;
}
function runtimeFunctionBody(node) {
    const block = node.body;
    const guard = block.body.length === 1 && block.body[0];
    if (guard?.type !== 'IfStatement' || !/^stryMutAct_/.test(guard.test?.callee?.name || '')) return block;
    const fallback = strykerFallback(guard);
    const removed = guard.consequent;
    const noOp = removed.type === 'BlockStatement' && (removed.body.length === 0 ||
        (removed.body.length === 1 && removed.body[0].type === 'BlockStatement' && removed.body[0].body.length === 0));
    if (!fallback || !noOp) throw Error('Unknown Stryker function body wrapper');
    return fallback;
}
const coreScopes = new WeakMap();
function installedRuntimeCore(info) {
    if (coreScopes.has(info)) return coreScopes.get(info);
    const core = resolveRuntimeCore(info);
    coreScopes.set(info, core);
    return core;
}
function runtimePhase(info, name, label) {
    const outer = info.guard?.alternate || info.outer;
    const startup = info.initializer ? runtimeFunctionBody(info.initializer) : info.block;
    const variables = block => block.body.flatMap(statement => statement.declarations ?? []);
    const definitions = outer.body.filter(node => node.type === 'FunctionDeclaration' && node.id?.name === name);
    const locals = variables(startup);
    const installs = locals.filter(node => runtimeOwnershipExpression(node.init)?.callee?.name === name);
    if (!definitions.length && !installs.length) return null;
    if (info.initializer?.id.name !== 'startRuntime' || definitions.length !== 1 || installs.length !== 1) {
        throw Error('Expected one installed runtime ' + label);
    }
    const [definition] = definitions, [installed] = installs;
    const call = runtimeOwnershipExpression(installed.init);
    const block = runtimeFunctionBody(definition);
    const outputs = locals.filter(node => node.id.type === 'ObjectPattern' && runtimeOwnershipExpression(node.init)?.name === installed.id.name);
    const returns = block.body.filter(node => node.type === 'ReturnStatement');
    const returned = runtimeOwnershipExpression(returns[0]?.argument);
    if (installed.id.type !== 'Identifier' || outputs.length !== 1 || returns.length !== 1 || block.body.at(-1) !== returns[0] ||
        outputs[0].start <= installed.end || returned?.type !== 'ObjectExpression') throw Error('Runtime ' + label + ' owner export drift');
    const [output] = outputs;
    const fields = node => node.properties.map(({ type, computed, key, value }) =>
        type === 'ObjectProperty' && !computed && key.type === 'Identifier' && value.type === 'Identifier' ? key.name : null);
    const names = fields(output.id), exported = fields(returned);
    if (!names.length || names.some((field, index) => !field || field !== exported[index]) || names.length !== exported.length ||
        new Set(names).size !== names.length) throw Error('Runtime ' + label + ' owner export drift');
    const traverse = require('./test-deps/node_modules/@babel/traverse').default;
    let checkedInstall = false, checkedReturn = false, checkedOutput = false;
    traverse(info.ast, {
        CallExpression(path) {
            if (path.node !== call) return;
            const binding = path.scope.getBinding(name);
            checkedInstall = binding?.path.node === definition && binding.constant && binding.referencePaths.length === 1;
        },
        VariableDeclarator(path) {
            if (path.node !== output) return;
            const binding = path.scope.getBinding(installed.id.name);
            checkedOutput = binding?.path.node === installed && binding.constant && binding.referencePaths.length === 1;
        },
        ObjectExpression(path) {
            if (path.node !== returned) return;
            checkedReturn = returned.properties.every((property, index) => {
                const binding = path.scope.getBinding(property.value.name);
                return binding?.constant && binding.path.isVariableDeclarator() && binding.path.parentPath.parent === block &&
                    property.value.name === output.id.properties[index].value.name;
            });
        }
    });
    if (!checkedInstall) throw Error('Runtime ' + label + ' factory binding drift');
    if (!checkedOutput || !checkedReturn) throw Error('Runtime ' + label + ' owner export binding drift');
    const argument = runtimeOwnershipExpression(call.arguments[0]);
    if (call.arguments.length !== 1 || argument?.type !== 'ObjectExpression') throw Error('Runtime ' + label + ' input drift');
    return { definition, call, argument, block, output, returned, installed, fields };
}
function resolveRuntimeCore(info) {
    const core = runtimePhase(info, 'createRuntimeCore', 'core');
    if (!core) return null;
    const { definition, argument, block, fields } = core;
    const localInputs = block.body.flatMap(statement => statement.declarations ?? []).filter(node => node.id.type === 'ObjectPattern' &&
        runtimeOwnershipExpression(node.init)?.name === definition.params[0]?.name);
    const inputKeys = ['userState', 'observeImage', 'refreshDetails', 'refreshLibrary', 'home', 'browse', 'services'];
    const supplied = argument.properties;
    const localKeys = localInputs.length === 1 && fields(localInputs[0].id);
    if (!localKeys || definition.params.length !== 1 || localKeys.length !== inputKeys.length ||
        supplied.length !== inputKeys.length || inputKeys.some((key, index) => localKeys[index] !== key ||
            supplied[index].type !== 'ObjectProperty' || supplied[index].computed || supplied[index].key.name !== key)) {
        throw Error('Runtime core input drift');
    }
    const inputs = new Map(supplied.map((property, index) =>
        [property.key.name, { local: localInputs[0].id.properties[index].value.name, value: runtimeOwnershipExpression(property.value) }]));
    const readOwner = new Map([['userState', 'UserState'], ['home', 'Home'], ['browse', 'Browse'], ['services', 'Services']]);
    const effects = new Map([['observeImage', ['CardImages', 'observe', [2, 3]]], ['refreshDetails', ['Details', 'refreshTheme', [0]]],
        ['refreshLibrary', ['LibraryHover', 'refresh', [0]]]]);
    for (const [key, { value }] of inputs) {
        if (value?.type !== 'FunctionExpression') throw Error('Runtime core deferred input drift: ' + key);
        const statements = runtimeFunctionBody(value).body.filter(node => !(node.type === 'ExpressionStatement' &&
            (coverageCounter(node.expression) || /^stryCov_/.test(node.expression.callee?.name || ''))));
        const statement = runtimeOwnershipStatement(statements[0]);
        const owner = readOwner.get(key);
        const effect = effects.get(key);
        const effectCall = statement?.expression;
        if (statements.length !== 1 || (owner ? value.params.length !== 0 || statement.type !== 'ReturnStatement' ||
            runtimeOwnershipExpression(statement.argument)?.name !== owner : statement.type !== 'ExpressionStatement' ||
            effectCall?.type !== 'CallExpression' || effectCall.callee.type !== 'MemberExpression' || effectCall.callee.computed ||
            effectCall.callee.object.name !== effect[0] || effectCall.callee.property.name !== effect[1] ||
            !effect[2].includes(value.params.length) || effectCall.arguments.length !== value.params.length ||
            value.params.some((parameter, index) => parameter.type !== 'Identifier' || effectCall.arguments[index].name !== parameter.name))) {
            throw Error('Runtime core deferred input drift: ' + key);
        }
    }
    return { ...core, inputs };
}
function runtimeCoreBody(info) { return installedRuntimeCore(info)?.block ?? info.block; }
function coreFixtureExports(info, injection) {
    const core = installedRuntimeCore(info);
    return phaseFixtureExports(core, ['getJSON', 'HeroSeen'], injection);
}
function phaseFixtureExports(phase, names, injection, aliases = {}) {
    if (!phase) return [];
    const requested = names.filter(name => new RegExp('\\b' + name + '\\b').test(injection));
    if (!requested.length) return [];
    const variables = phase.block.body.flatMap(statement => statement.declarations ?? []);
    for (const name of requested) {
        const binding = aliases[name]?.split('.')[0] ?? name;
        const matches = variables.filter(node => node.id.name === binding ||
            node.id.type === 'ObjectPattern' && node.id.properties.some(property => property.value?.name === binding));
        if (matches.length !== 1 || matches[0].end >= phase.returned.start) throw Error('Missing or ambiguous runtime fixture binding: ' + name);
    }
    return [
        { at: phase.output.id.properties[0].start, insert: requested.join(', ') + ', ' },
        { at: phase.returned.properties[0].start, insert: requested.map(name => aliases[name] ? name + ': ' + aliases[name] : name).join(', ') + ', ' }
    ];
}
const presentationScopes = new WeakMap();
function installedRuntimePresentation(info) {
    if (presentationScopes.has(info)) return presentationScopes.get(info);
    const presentation = resolveRuntimePresentation(info);
    presentationScopes.set(info, presentation);
    return presentation;
}
function resolveRuntimePresentation(info) {
    const presentation = runtimePhase(info, 'createRuntimePresentation', 'presentation');
    if (!presentation) return null;
    const { call, argument: args, definition, block, fields } = presentation;
    const core = installedRuntimeCore(info);
    const coreNames = new Map(core?.output.id.properties.map(({ key, value }) => [key.name, value.name]));
    const bindings = block.body.flatMap(statement => statement.declarations ?? []).filter(node => node.id.type === 'ObjectPattern' &&
        runtimeOwnershipExpression(node.init)?.name === definition.params[0]?.name);
    const keys = [
        'themeGate', 'CFG', 'FINE_POINTER', 'REDUCED_MOTION', 'PHONE', 'remaining', 'progress', 'USER_STATE_UNKNOWN',
        'SERVICE_TITLE_RECORD', 'LogoTone', 'imageUrl', 'uncroppedCardUrl', 'dpr', 'landscapeArt', 'backdropUrl', 'posterUrl',
        'logoUrl', 'img', 'serviceCustomOrder', 'Prefs', 'sessionLifetime', 'Visibility', 'Data', 'retryVisibility', 'Items', 'remember',
        'home', 'browse', 'startArtwork'
    ];
    if (!core || call.start <= core.output.end || definition.params.length !== 1 || bindings.length !== 1 || args.properties.length !== keys.length ||
        fields(bindings[0].id).join(',') !== keys.join(',') || keys.some((key, index) => {
            const property = args.properties[index];
            return property.type !== 'ObjectProperty' || property.computed || property.key.name !== key ||
                (coreNames.has(key) && runtimeOwnershipExpression(property.value)?.name !== coreNames.get(key));
        })) throw Error('Runtime presentation input drift');
    if (keys.slice(0, -3).some(key => !coreNames.has(key))) throw Error('Runtime presentation core owner missing');
    const inputs = new Map(args.properties.map((property, index) =>
        [property.key.name, { local: bindings[0].id.properties[index].value.name, value: runtimeOwnershipExpression(property.value) }]));
    for (const [key, owner] of [['home', 'Home'], ['browse', 'Browse'], ['startArtwork', 'CardArtwork']]) {
        const { value } = inputs.get(key);
        if (value?.type !== 'FunctionExpression') throw Error('Runtime presentation deferred input drift: ' + key);
        const statements = runtimeFunctionBody(value).body.filter(node => !(node.type === 'ExpressionStatement' &&
            (coverageCounter(node.expression) || /^stryCov_/.test(node.expression.callee?.name || ''))));
        const [statement] = statements, artwork = key === 'startArtwork';
        const result = runtimeOwnershipExpression(statement?.argument ?? statement?.expression);
        const valid = artwork ? value.params.length === 2 && result?.type === 'CallExpression' &&
            result.callee.type === 'MemberExpression' && !result.callee.computed && result.callee.object.name === owner &&
            result.callee.property.name === 'start' && result.arguments.length === 2 &&
            value.params.every((parameter, index) => parameter.type === 'Identifier' && result.arguments[index].name === parameter.name) :
            statement?.type === 'ReturnStatement' && value.params.length === 0 && result?.type === 'Identifier' && result.name === owner;
        if (statements.length !== 1 || !valid) throw Error('Runtime presentation deferred input drift: ' + key);
    }
    return { ...presentation, inputs };
}
function runtimePresentationBody(info) { return installedRuntimePresentation(info)?.block ?? info.block; }
function presentationFixtureExports(info, injection) {
    const phase = installedRuntimePresentation(info);
    if (!phase) return [];
    const cards = {
        cardWidth: 'cardFactory.cardWidth', buildCard: 'cardFactory.buildCard', buildLibraryCard: 'cardFactory.buildLibraryCard'
    };
    if (Object.keys(cards).some(name => new RegExp('\\b' + name + '\\b').test(injection)) && !installedCardRowRuntime(info)) {
        throw Error('Missing installed card/row runtime for fixture exports');
    }
    return phaseFixtureExports(phase, [...Object.keys(cards), 'shortcutAttrs', 'buildTrack', 'buildRow', 'moreCard', 'favButton', 'watchedButton'],
        injection, cards);
}
const surfaceScopes = new WeakMap();
function installedRuntimeSurfaces(info) {
    if (surfaceScopes.has(info)) return surfaceScopes.get(info);
    const surfaces = resolveRuntimeSurfaces(info);
    surfaceScopes.set(info, surfaces);
    return surfaces;
}
function resolveRuntimeSurfaces(info) {
    const surfaces = runtimePhase(info, 'createRuntimeSurfaces', 'surfaces');
    if (!surfaces) return null;
    const { call, argument: args, definition, block, fields } = surfaces;
    const core = installedRuntimeCore(info), presentation = installedRuntimePresentation(info);
    if (!core || !presentation || call.start <= presentation.output.end) throw Error('Runtime surfaces order drift');
    const owners = new Map([...core.output.id.properties, ...presentation.output.id.properties].map(({ key, value }) => [key.name, value.name]));
    const bindings = block.body.flatMap(statement => statement.declarations ?? []).filter(node => node.id.type === 'ObjectPattern' &&
        runtimeOwnershipExpression(node.init)?.name === definition.params[0]?.name);
    const keys = [
        'themeGate', 'CFG', 'PHONE', 'LogoTone', 'uncroppedCardUrl', 'uncroppedCardSrcset', 'backdropUrl',
        'SERVICE_BUILTIN_KEYS', 'SERVICE_GROUP_LIMIT', 'SERVICE_ALIAS_LIMIT', 'SERVICE_TEXT_LIMIT', 'serviceText',
        'ServiceValidationError', 'serviceGroups', 'cleanServiceDefinition', 'serviceCustomOrder', 'Prefs', 'Look',
        'PrivateSettings', 'sessionLifetime', 'Visibility', 'Data', 'retryVisibility', 'Items', 'CardImages', 'Lazy',
        'releaseTracks', 'skeletonRow', 'cardsFor', 'fillRow', 'Services', 'UserState', 'Hero', 'LibraryHover', 'Pop', 'PanelHistory'
    ];
    if (definition.params.length !== 1 || bindings.length !== 1 || args.properties.length !== keys.length ||
        fields(bindings[0].id).join(',') !== keys.join(',') ||
        keys.some((key, index) => {
            const property = args.properties[index];
            return !owners.has(key) || property.type !== 'ObjectProperty' || property.computed || property.key.name !== key ||
                runtimeOwnershipExpression(property.value)?.name !== owners.get(key);
        })) throw Error('Runtime surfaces input drift');
    return surfaces;
}
function runtimeSurfacesBody(info) { return installedRuntimeSurfaces(info)?.block ?? info.block; }
function surfaceFixtureExports(info, injection) {
    const phase = installedRuntimeSurfaces(info);
    if (!phase) return [];
    const aliases = { BROWSE: 'browseController.definitions', sortItems: 'browseController.sortItems' };
    if (Object.keys(aliases).some(name => new RegExp('\\b' + name + '\\b').test(injection)) && !installedHomeBrowseRuntime(info)) {
        throw Error('Missing installed Home/Browse runtime for fixture exports');
    }
    return phaseFixtureExports(phase, Object.keys(aliases), injection, aliases);
}
function installedHomeBrowseRuntime(info) {
    const outer = info.guard?.alternate || info.outer;
    const vars = body => body.body.flatMap(node => node.declarations ?? []);
    const members = node => new Map(node.properties.map(({key,value}) => [key.name,value.name]));
    const declarations = vars(runtimeSurfacesBody(info));
    const matches = declarations.filter(node => node.id.type === 'ObjectPattern' &&
        node.id.properties.some(property => property.value?.name === 'Home'));
    if (!matches.length) return null;
    const installed = matches.length === 1 && runtimeOwnershipExpression(matches[0].init);
    const factories = outer.body.filter(node => node.type === 'FunctionDeclaration' && node.id.name === 'createHomeBrowseRuntime');
    const argument = runtimeOwnershipExpression(installed?.arguments?.[0]);
    if (installed?.type !== 'CallExpression' || installed.callee.name !== 'createHomeBrowseRuntime' || installed.arguments.length !== 1 ||
        argument?.type !== 'ObjectExpression' || factories.length !== 1) {
        throw Error('Missing or ambiguous installed Home/Browse runtime');
    }
    const [factory] = factories, block = runtimeFunctionBody(factory), factoryVariables = vars(block);
    const traverse = require('./test-deps/node_modules/@babel/traverse').default;
    let binding;
    traverse(info.ast, { CallExpression(path) {
        if (path.node !== installed) return;
        binding = path.scope.getBinding(path.node.callee.name);
        path.stop();
    } });
    if (binding?.path.node !== factory || !binding.constant || binding.referencePaths.length !== 1) throw Error('Home/Browse runtime binding drift');
    const output = members(matches[0].id);
    const result = block.body.at(-1);
    const returned = result?.type === 'ReturnStatement' ? runtimeOwnershipExpression(result.argument) : null;
    const exported = returned?.type === 'ObjectExpression' ? members(returned) : new Map();
    const keys = ['Home','browseController'];
    if (output.size !== keys.length || exported.size !== keys.length ||
        keys.some(key => output.get(key) !== key || exported.get(key) !== key)) throw Error('Home/Browse runtime owner export drift');
    const owner = (name, callee) => {
        const owners = factoryVariables.filter(node => node.id.name === name);
        const call = owners.length === 1 && runtimeOwnershipExpression(owners[0].init);
        if (call?.type !== 'CallExpression' || call.callee.name !== callee) throw Error('Missing installed Home/Browse owner: ' + name);
        return call;
    };
    const home = owner('Home','createHomeController'), browse = owner('browseController','createBrowseController');
    if (home.start >= browse.start) throw Error('Home/Browse runtime order drift');
    const inputs = factoryVariables.filter(node => node.id.type === 'ObjectPattern' &&
        runtimeOwnershipExpression(node.init)?.name === factory.params[0]?.name);
    if (inputs.length !== 1) throw Error('Home/Browse runtime input bindings drift');
    return { installed, factory, block, returned, home, browse, local: members(inputs[0].id), output };
}
function installedCardRowRuntime(info) {
    const declarations = body => body.body.flatMap(node => node.declarations ?? []);
    const members = node => new Map(node.properties.map(({key,value}) => [key.name,value.name]));
    const wrappers = declarations(runtimePresentationBody(info)).filter(node => node.id.type === 'ObjectPattern' &&
        node.id.properties.some(property => property.value?.name === 'rowPresentation'));
    if (!wrappers.length) return null;
    const installed = wrappers.length === 1 && runtimeOwnershipExpression(wrappers[0].init);
    const outer = info.guard?.alternate || info.outer;
    const expected = new Map();
    const target = (call, name) => {
        const definitions = outer.body.filter(node => node.type === 'FunctionDeclaration' && node.id.name === name);
        if (call?.type !== 'CallExpression' || call.callee?.name !== name || definitions.length !== 1) {
            throw Error('Missing installed card/row runtime factory: ' + name);
        }
        expected.set(call, definitions[0]);
        return definitions[0];
    };
    const factory = target(installed, 'createCardRowRuntime');
    const output = members(wrappers[0].id);
    const block = runtimeFunctionBody(factory), result = block.body.at(-1);
    const returned = result?.type === 'ReturnStatement' ? runtimeOwnershipExpression(result.argument) : null;
    const exported = returned?.type === 'ObjectExpression' ? members(returned) : new Map();
    if (installed.arguments.length !== 1 || runtimeOwnershipExpression(installed.arguments[0])?.type !== 'ObjectExpression' ||
        output.size !== 2 || exported.size !== 2 ||
        ['cardFactory','rowPresentation'].some(name => output.get(name) !== name || exported.get(name) !== name)) {
        throw Error('Card/row runtime owner export drift');
    }
    const locals = declarations(block);
    const owner = (name, callee) => {
        const matches = locals.filter(node => node.id.name === name);
        const call = matches.length === 1 && runtimeOwnershipExpression(matches[0].init);
        target(call, callee);
        return call;
    };
    const cards = owner('cardFactory','createCardFactory'), rows = owner('rowPresentation','createRowPresentation');
    const traverse = require('./test-deps/node_modules/@babel/traverse').default;
    traverse(info.ast, { CallExpression(path) {
        const definition = expected.get(path.node);
        if (!definition) return;
        const binding = path.scope.getBinding(path.node.callee.name);
        if (binding?.path.node !== definition || !binding.constant || binding.referencePaths.length !== 1) {
            throw Error('Card/row runtime binding drift: ' + path.node.callee.name);
        }
        expected.delete(path.node);
        if (!expected.size) path.stop();
    } });
    const inputs = locals.filter(node => node.id.type === 'ObjectPattern' &&
        runtimeOwnershipExpression(node.init)?.name === factory.params[0]?.name);
    if (expected.size || inputs.length !== 1 || cards.start >= rows.start) throw Error('Card/row runtime wiring drift');
    return { installed, factory, block, returned, cards, rows, output, local: members(inputs[0].id) };
}
function runtimeFactoryAliases(info, injection) {
    const declarations = info.block.body.flatMap(statement => statement.declarations ?? []);
    const binders = [
        { factory: 'createCardFactory', live: 'buildCard', assembledLive: 'shortcutAttrs',
            exports: { cardWidth: 'cardWidth', buildCard: 'buildCard', buildLibraryCard: 'buildLibraryCard' } },
        { factory: 'createBrowseController', live: 'Browse', exports: { BROWSE: 'definitions', sortItems: 'sortItems' } }
    ];
    const names = node => node.id.type === 'ObjectPattern' ? node.id.properties.map(property => property.value?.name) : [node.id.name];
    const aliases = [];
    for (const { factory, live, assembledLive, exports } of binders) {
        if (live === 'buildCard' && installedRuntimePresentation(info) || live === 'Browse' && installedRuntimeSurfaces(info)) continue;
        const requested = Object.entries(exports).filter(([name]) => new RegExp('\\b' + name + '\\b').test(injection));
        if (!requested.length) continue;
        const missing = requested.filter(([name]) => !declarations.some(node => names(node).includes(name)));
        if (!missing.length) continue;
        const view = assembledLive && declarations.some(node => names(node).includes(assembledLive)) ? assembledLive : live;
        const wrappers = declarations.filter(node => node.id.type === 'ObjectPattern' && names(node).includes(view));
        if (wrappers.length !== 1) throw Error('Missing or ambiguous runtime factory view: ' + live);
        const receiver = runtimeOwnershipExpression(wrappers[0].init);
        const installed = declarations.filter(node => node.id.type === 'Identifier' && node.id.name === receiver?.name);
        if (installed.length !== 1 || runtimeOwnershipExpression(installed[0].init)?.callee?.name !== factory) {
            const assembled = live === 'Browse' ? installedHomeBrowseRuntime(info)?.output.get('browseController') :
                installedCardRowRuntime(info)?.output.get('cardFactory');
            if (!assembled || assembled !== receiver?.name) {
                throw Error('Missing or ambiguous installed runtime factory: ' + factory);
            }
        }
        for (const [name, field] of missing) aliases.push('const ' + name + ' = ' + receiver.name + '.' + field + ';');
    }
    return aliases.length ? aliases.join('\n') + '\n' : '';
}

function playbackFacadeAliases(info, injection) {
    if (!info.initializer || info.initializer.params.length === 0) return '';
    const parameter = info.initializer.params[0];
    const aliases = [];
    let runtimeScope;
    for (const name of ['minutes', 'duration', 'remaining', 'progress', 'episodeLabel', 'storageGet', 'storageSet', 'sessionGet', 'sessionSet']) {
        if (!new RegExp('\\b' + name + '\\b').test(injection)) continue;
        if (info.initializer.params.length !== 1 || parameter?.type !== 'Identifier') throw Error('Unexpected playback dependency parameter');
        const wrappers = info.block.body.filter(node => {
            if (node.type !== 'FunctionDeclaration') return false;
            let returned = node.body.body.at(-1)?.argument;
            if (returned?.type === 'SequenceExpression') returned = returned.expressions.at(-1);
            return node.body.body.at(-1)?.type === 'ReturnStatement' && returned?.type === 'CallExpression' &&
                returned.callee?.type === 'MemberExpression' && !returned.callee.computed &&
                returned.callee.object?.name === parameter.name && returned.callee.property?.name === name;
        });
        if (wrappers.length !== 1) throw Error('Missing or ambiguous playback facade: ' + name);
        if (!runtimeScope) {
            const traverse = require('./test-deps/node_modules/@babel/traverse').default;
            traverse(info.ast, { FunctionDeclaration(path) {
                if (path.node === info.initializer) { runtimeScope = path.scope; path.stop(); }
            } });
        }
        const wrapper = wrappers[0], binding = runtimeScope?.getOwnBinding(wrapper.id.name);
        if (!binding || binding.path.node !== wrapper || !binding.constant || binding.constantViolations.length) {
            throw Error('Unstable playback facade binding: ' + name);
        }
        // A bare var redeclaration need not be a constant violation. Inspect all
        // binding identifiers that resolve to this binding, including hoisted
        // declarations inside blocks, without rejecting independent inner scopes.
        const declarations = new Set();
        runtimeScope.path.traverse({ Identifier(path) {
            if (path.node.name === wrapper.id.name && path.isBindingIdentifier() && path.scope.getBinding(wrapper.id.name) === binding) {
                declarations.add(path.node);
            }
        } });
        if (declarations.size !== 1 || !declarations.has(wrapper.id)) throw Error('Ambiguous playback facade binding: ' + name);
        if (wrapper.id.name !== name) {
            if (runtimeScope.hasOwnBinding(name)) {
                throw Error('Playback fixture alias collision: ' + name);
            }
            aliases.push('const ' + name + ' = ' + wrappers[0].id.name + ';');
        }
    }
    return aliases.join('\n') + (aliases.length ? '\n' : '');
}
function dependencyPrelude(source, fragment, name) {
    if (!fragment.includes(name)) return '';
    let node;
    try { node = declaration(source, name); }
    catch { throw Error('Missing or ambiguous extracted dependency: ' + name); }
    return source.slice(node.start, node.end) + '\n';
}
function extractedDeclarations(source, names) {
    const nodes = names.map(name => declaration(source, name));
    if (new Set(nodes).size !== nodes.length) throw Error('Extracted declaration collision');
    return nodes.map(node => source.slice(node.start, node.end)).join('\n');
}
function moduleFacadePrelude(source, fragment, helpers) {
    const info = assetScope(source);
    if (!info.initializer || info.initializer.params.length === 0) return '';
    const parameter = info.initializer.params;
    if (parameter.length !== 1 || parameter[0].type !== 'Identifier') throw Error('Unexpected module dependency parameter');
    const container = info.guard ? info.guard.alternate : info.outer;
    const invocation = container.body.filter(node => node.type === 'ExpressionStatement' && node.expression?.type === 'CallExpression' && node.expression.callee?.name === info.initializer.id.name);
    const args = invocation[0]?.expression.arguments;
    if (invocation.length !== 1 || args.length !== 1 || args[0].type !== 'ObjectExpression') throw Error('Unexpected module dependency argument');
    const properties = args[0].properties;
    if (properties.some(property => property.type !== 'ObjectProperty' || property.computed || property.key.type !== 'Identifier' || property.value.type !== 'Identifier')) throw Error('Unexpected module dependency property');
    if (new Set(properties.map(property => property.key.name)).size !== properties.length) throw Error('Ambiguous module dependency property');
    const facades = helpers.map(helper => {
        const candidates = info.block.body.filter(node => {
            if (node.type !== 'FunctionDeclaration') return false;
            let returned = node.body.body.at(-1)?.argument;
            if (returned?.type === 'SequenceExpression') returned = returned.expressions.at(-1);
            return node.body.body.at(-1)?.type === 'ReturnStatement' && returned?.type === 'CallExpression' &&
                returned.callee?.type === 'MemberExpression' && !returned.callee.computed &&
                returned.callee.object?.name === parameter[0].name && returned.callee.property?.name === helper;
        });
        if (candidates.length !== 1 || properties.filter(property => property.key.name === helper).length !== 1) throw Error('Missing or ambiguous module helper facade: ' + helper);
        return candidates[0];
    }).filter(node => new RegExp('\\b' + node.id.name + '\\b').test(fragment));
    if (!facades.length) return '';
    // Keep the selected call's complete dependency object and the actual outer
    // implementations. No synthetic norm alias or authoritative-asset fallback.
    const dependencies = properties.map(property => {
        const matches = container.body.filter(node => node.type === 'FunctionDeclaration' && node.id?.name === property.value.name);
        if (matches.length !== 1) throw Error('Missing or ambiguous module dependency implementation: ' + property.value.name);
        return matches[0];
    });
    if (new Set(dependencies).size !== dependencies.length) throw Error('Module dependency implementation collision');
    return dependencies.map(node => source.slice(node.start, node.end)).join('\n') + '\nconst ' + parameter[0].name + '=' + source.slice(args[0].start, args[0].end) + ';\n' + facades.map(node => source.slice(node.start, node.end)).join('\n') + '\n';
}
function executableShape(node) {
    const traverse = require('./test-deps/node_modules/@babel/traverse').default;
    const copy = JSON.parse(JSON.stringify(node));
    const ast = { type: 'File', program: { type: 'Program', sourceType: 'script', body: [copy], directives: [] } };
    const bindings = new Set(), names = new Set();
    traverse(ast, { Identifier(path) { names.add(path.node.name); }, Scope(path) {
        Object.values(path.scope.bindings).forEach(binding => bindings.add(binding));
    } });
    let prefix = '__vfBinding';
    while ([...names].some(name => name.startsWith(prefix))) prefix += '_';
    [...bindings].sort((a, b) => a.identifier.start - b.identifier.start).forEach((binding, index) => {
        binding.scope.rename(binding.identifier.name, prefix + index);
    });
    const shape = value => {
        if (Array.isArray(value)) return value.map(shape);
        if (!value || typeof value !== 'object') return value;
        return Object.fromEntries(Object.entries(value).filter(([key]) => !['loc', 'start', 'end', 'extra', 'leadingComments', 'trailingComments', 'innerComments'].includes(key)).map(([key, child]) => [key, shape(child)]));
    };
    return shape(copy);
}
function customizeComposition(source, info = assetScope(source)) {
    const scope = runtimeSurfacesBody(info);
    const matches = scope.body.filter(entry => entry.type === 'VariableDeclaration' && entry.declarations.some(decl => decl.id.name === 'Customize'));
    if (matches.length !== 1 || matches[0].declarations.length !== 1) throw Error('Missing or ambiguous Customize declaration');
    const [node] = matches, outer = info.guard?.alternate || info.outer;
    const initializer = runtimeOwnershipExpression(node.declarations[0].init);
    if (initializer?.type === 'ObjectExpression') return { owner: initializer, body: scope, installed: null };
    if (initializer?.type !== 'CallExpression' || initializer.callee.name !== 'createCustomizeRuntime' ||
        initializer.arguments.length !== 1 || runtimeOwnershipExpression(initializer.arguments[0])?.type !== 'ObjectExpression') {
        throw Error('Expected installed Customize owner');
    }
    const definitions = outer.body.filter(entry => entry.type === 'FunctionDeclaration' && entry.id.name === initializer.callee.name);
    if (definitions.length !== 1) throw Error('Missing or ambiguous Customize runtime factory');
    const [factory] = definitions;
    const traverse = require('./test-deps/node_modules/@babel/traverse').default;
    let binding;
    traverse(info.ast, { CallExpression(path) {
        if (path.node !== initializer) return;
        binding = path.scope.getBinding(path.node.callee.name);
        path.stop();
    } });
    if (binding?.path.node !== factory || !binding.constant || binding.referencePaths.length !== 1) throw Error('Customize runtime binding drift');
    const body = runtimeFunctionBody(factory), result = body.body.at(-1);
    const returned = result?.type === 'ReturnStatement' ? runtimeOwnershipExpression(result.argument) : null;
    const declarations = body.body.flatMap(statement => statement.declarations ?? []).filter(entry => entry.id.name === returned?.name);
    if (returned?.type !== 'Identifier' || declarations.length !== 1) throw Error('Expected returned Customize owner');
    const owner = runtimeOwnershipExpression(declarations[0].init);
    if (owner?.type !== 'ObjectExpression') throw Error('Expected returned Customize owner object');
    return { owner, body, installed: initializer, factory, ownerName: returned.name };
}
function replaceObjectMethod(source, binding, method, replacement) {
    const init = binding === 'Customize' ? customizeComposition(source).owner : declaration(source, binding).declarations?.[0]?.init;
    if (init?.type !== 'ObjectExpression') throw Error('Expected object initializer: ' + binding);
    const methods = init.properties.filter(property => !property.computed && property.key?.name === method);
    if (methods.length !== 1 || !['ObjectProperty', 'ObjectMethod'].includes(methods[0].type)) throw Error('Missing or ambiguous object method: ' + binding + '.' + method);
    const property = methods[0];
    const text = property.type === 'ObjectProperty' ? method + ': ' + replacement : method + ': ' + replacement;
    const result = source.slice(0, property.start) + text + source.slice(property.end);
    parse(result); return result;
}

function dataComposition(source, info = assetScope(source)) {
    const one = (nodes, description) => {
        if (nodes.length !== 1) throw Error('Missing or ambiguous Data ' + description);
        return nodes[0];
    };
    const clean = runtimeOwnershipExpression;
    const body = runtimeFunctionBody;
    const vars = node => node.body.flatMap(entry => entry.declarations ?? []);
    const variable = (node, name) => one(vars(node).filter(entry => entry.id.name === name), name);
    const findFn = (container, name) => one(container.body.filter(node => node.type === 'FunctionDeclaration' && node.id.name === name), name);
    const returns = node => one(node.body.filter(entry => entry.type === 'ReturnStatement'), 'return');
    const call = (node, name, args) => node?.type === 'CallExpression' && node.callee?.name === name &&
        node.arguments.length === args.length && args.every((name, index) => node.arguments[index].name === name);
    const wrappedRuntime = installedRuntimeCore(info)?.block ?? body(info.initializer);
    const binding = one(vars(wrappedRuntime).filter(node => node.id.type === 'ObjectPattern' &&
        node.id.properties.some(prop => prop.key?.name === 'data' && prop.value?.name === 'Data')), 'runtime binding');
    let installed = clean(binding.init), runtime;
    const outer = info.guard?.alternate || info.outer;
    if (installed?.callee?.name === 'createDataRuntime') {
        const assembly = findFn(outer, 'createDataRuntime'), assemblyBody = body(assembly);
        const returned = clean(returns(assemblyBody).argument);
        if (returned?.type !== 'Identifier') throw Error('Invalid Data runtime return');
        const controller = clean(variable(assemblyBody, returned.name).init);
        if (controller?.callee?.name !== 'createDataController') throw Error('Invalid Data runtime controller');
        const targets = new Map([[installed.start, assembly], [controller.start, findFn(outer, 'createDataController')]]);
        require('./test-deps/node_modules/@babel/traverse').default(info.ast ?? parse(source), { CallExpression(path) {
            const definition = targets.get(path.node.start);
            if (!definition) return;
            const lexical = path.scope.getBinding(path.node.callee.name);
            if (lexical?.path.node.start !== definition.start || !lexical.constant || lexical.referencePaths.length !== 1) {
                throw Error('Data runtime binding drift: ' + path.node.callee.name);
            }
            targets.delete(path.node.start);
            if (!targets.size) path.stop();
        } });
        if (targets.size || installed.arguments.length !== 1 || clean(installed.arguments[0])?.type !== 'ObjectExpression') {
            throw Error('Invalid installed Data runtime');
        }
        const local = one(vars(assemblyBody).filter(node => node.id.type === 'ObjectPattern' &&
            clean(node.init)?.name === assembly.params[0]?.name), 'runtime inputs');
        runtime = { installed, assembly, assemblyBody, local: local.id };
        installed = controller;
    }
    if (installed?.type !== 'CallExpression' || installed.callee.name !== 'createDataController' ||
        installed.arguments.length !== 1 || clean(installed.arguments[0])?.type !== 'ObjectExpression' ||
        binding.id.properties.length !== 2 || !binding.id.properties.some(prop => prop.key?.name === 'retryVisibility' && prop.value?.name === 'retryVisibility')) {
        throw Error('Invalid installed Data controller');
    }
    const factory = findFn(outer, installed.callee.name), factoryBody = body(factory);
    const parameter = factory.params[0].name, dataResult = clean(returns(factoryBody).argument);
    const returnedData = one(dataResult.properties.filter(prop => prop.key?.name === 'data'), 'factory output');
    const buildCall = clean(variable(factoryBody, returnedData.value.name).init);
    if (!call(buildCall, 'buildData', [parameter])) throw Error('Invalid installed Data builder');
    const builder = findFn(outer, buildCall.callee.name), builderBody = body(builder);
    const initializer = variable(builderBody, clean(returns(builderBody).argument).name).init;
    const data = clean(initializer);
    if (data.type !== 'ObjectExpression') throw Error('Invalid installed Data state');
    const deps = one(vars(builderBody).filter(entry => entry.id.type === 'ObjectPattern' && clean(entry.init)?.name === builder.params[0].name), 'builder dependencies');
    const dependency = name => one(deps.id.properties.filter(prop => prop.key?.name === name && prop.value?.type === 'Identifier'), name + ' dependency').value.name;
    const ownershipNames = [dependency('api'), dependency('userId')];
    const ownership = one(data.properties.filter(prop => prop.type === 'SpreadElement' &&
        call(clean(prop.argument), 'createDataOwnership', ownershipNames)), 'ownership spread');
    const ownerFactory = findFn(outer, clean(ownership.argument).callee.name);
    const ownerReturn = clean(returns(body(ownerFactory)).argument);
    if (ownerReturn.type !== 'ObjectExpression') throw Error('Invalid installed Data ownership');
    return { outer, binding, installed, runtime, factory, builder, builderBody, initializer, data, ownership, ownershipNames, ownerFactory, ownerReturn };
}


function installedPreviewRuntime(info) {
    const outer = info.guard?.alternate || info.outer;
    const declarations = body => body.body.flatMap(node => node.declarations ?? []);
    const initializers = declarations(runtimePresentationBody(info)).filter(node => node.id.type === 'ObjectPattern' &&
        node.id.properties.some(property => property.value?.name === 'Pop'));
    if (!initializers.length) return null;
    if (initializers.length !== 1) throw Error('Missing or ambiguous preview runtime');
    const installed = runtimeOwnershipExpression(initializers[0].init);
    const definitions = outer.body.filter(node => node.type === 'FunctionDeclaration' && node.id.name === 'createPreviewRuntime');
    if (installed?.type !== 'CallExpression' || installed.callee.name !== 'createPreviewRuntime' ||
        installed.arguments.length !== 1 || runtimeOwnershipExpression(installed.arguments[0])?.type !== 'ObjectExpression' || definitions.length !== 1) {
        throw Error('Invalid installed preview runtime');
    }
    const [factory] = definitions;
    const traverse = require('./test-deps/node_modules/@babel/traverse').default;
    let binding;
    traverse(info.ast, { CallExpression(path) {
        if (path.node !== installed) return;
        binding = path.scope.getBinding(path.node.callee.name);
        path.stop();
    } });
    if (binding?.path.node !== factory || !binding.constant || binding.referencePaths.length !== 1) throw Error('Preview runtime binding drift');
    const block = runtimeFunctionBody(factory), result = block.body.at(-1);
    const returned = result?.type === 'ReturnStatement' ? runtimeOwnershipExpression(result.argument) : null;
    const properties = node => new Map(node.properties.map(({key,value})=>[key.name,value.name]));
    const names = properties(initializers[0].id), exported = returned?.type === 'ObjectExpression' ? properties(returned) : new Map();
    const expected = ['LibraryHover', 'Pop', 'PanelHistory'];
    if (names.size !== expected.length || exported.size !== expected.length ||
        expected.some(name => names.get(name) !== name || exported.get(name) !== name)) throw Error('Preview runtime owner export drift');
    const owner = (name, callee) => {
        const matches = declarations(block).filter(node => node.id.name === name);
        const call = matches.length === 1 && runtimeOwnershipExpression(matches[0].init);
        if (call?.type !== 'CallExpression' || call.callee.name !== callee) throw Error('Invalid installed preview owner ' + name);
        return call;
    };
    const bindings = declarations(block).filter(node => node.id.type === 'ObjectPattern' &&
        runtimeOwnershipExpression(node.init)?.name === factory.params[0]?.name);
    if (bindings.length !== 1) throw Error('Invalid preview runtime input bindings');
    return { installed, factory, block, returned, owner, local: properties(bindings[0].id) };
}
function previewComposition(source, previewSource = null) {
    const info = assetScope(source), outer = info.guard?.alternate || info.outer;
    const one = (nodes, reason) => {
        if (nodes.length !== 1) throw Error('Missing or ambiguous preview ' + reason);
        return nodes[0];
    };
    const runtime = installedPreviewRuntime(info);
    const hasController = list => list.body.some(node => node.type === 'FunctionDeclaration' && node.id.name === 'createPreviewController');
    let scopeInfo = info, scopeOuter = outer, chunkRuntime = runtime, installed;
    if (hasController(outer)) {
        if (runtime) installed = runtime.owner('Pop', 'createPreviewController');
        else {
            const chunkFactories = outer.body.filter(node => node.type === 'FunctionDeclaration' && node.id.name === 'createPreviewChunk');
            if (chunkFactories.length === 1) {
                const factory = chunkFactories[0], block = runtimeFunctionBody(factory);
                const owner = (name, callee) => {
                    const matches = block.body.flatMap(node => node.declarations ?? []).filter(node => node.id.name === name);
                    const call = matches.length === 1 && runtimeOwnershipExpression(matches[0].init);
                    if (call?.type !== 'CallExpression' || call.callee.name !== callee) throw Error('Invalid installed preview owner ' + name);
                    return call;
                };
                chunkRuntime = { factory, block, owner };
                installed = owner('Pop', 'createPreviewController');
            } else {
                installed = declaration(source, 'Pop').declarations[0].init;
            }
        }
    } else if (runtime) {
        const chunkText = previewSource ?? require('./test_assets.cjs').structureSource('preview.js');
        scopeInfo = assetScope(chunkText);
        scopeOuter = scopeInfo.guard?.alternate || scopeInfo.outer;
        const [factory] = scopeOuter.body.filter(node => node.type === 'FunctionDeclaration' && node.id.name === 'createPreviewChunk');
        if (!factory) throw Error('Invalid installed preview runtime');
        const block = runtimeFunctionBody(factory);
        const bindings = block.body.flatMap(node => node.declarations ?? []).filter(node => node.id.type === 'ObjectPattern' &&
            runtimeOwnershipExpression(node.init)?.name === factory.params[0]?.name);
        if (bindings.length !== 1) throw Error('Invalid preview runtime input bindings');
        const owner = (name, callee) => {
            const matches = block.body.flatMap(node => node.declarations ?? []).filter(node => node.id.name === name);
            const call = matches.length === 1 && runtimeOwnershipExpression(matches[0].init);
            if (call?.type !== 'CallExpression' || call.callee.name !== callee) throw Error('Invalid installed preview owner ' + name);
            return call;
        };
        const properties = node => new Map(node.properties.map(({ key, value }) => [key.name, value.name]));
        chunkRuntime = { installed: runtime.owner('Pop', 'createPopRuntime'), factory, block, owner, local: properties(bindings[0].id) };
        installed = owner('Pop', 'createPreviewController');
    } else {
        installed = declaration(source, 'Pop').declarations[0].init;
    }
    if (installed.type !== 'CallExpression' || installed.callee.name !== 'createPreviewController') throw Error('Pop must use the bundled preview controller');
    const functionNode = name => one(scopeOuter.body.filter(node => node.type === 'FunctionDeclaration' && node.id.name === name), name);
    const vars = statements => statements.flatMap(statement => statement.declarations ?? []);
    const returned = body => runtimeOwnershipExpression(one(body.filter(statement => statement.type === 'ReturnStatement'), 'controller return').argument);
    const controller = functionNode(installed.callee.name), body = runtimeFunctionBody(controller).body;
    const owner = returned(body);
    if (owner?.type !== 'Identifier') throw Error('Missing installed mutable preview owner');
    const pop = runtimeOwnershipExpression(one(vars(body).filter(node => node.id.name === owner.name), 'returned Pop object').init);
    if (pop?.type !== 'ObjectExpression') throw Error('Missing installed mutable preview owner');
    const spread = name => one(pop.properties.filter(node => node.type === 'SpreadElement' &&
        runtimeOwnershipExpression(node.argument)?.name === name), name + ' installed spread');
    const binding = factory => {
        const decl = one(vars(body).filter(node => runtimeOwnershipExpression(node.init)?.callee?.name === factory), factory + ' binding');
        spread(decl.id.name);
        return decl;
    };
    const methods = factory => {
        const calls = pop.properties.filter(node => node.type === 'SpreadElement' && runtimeOwnershipExpression(node.argument)?.callee?.name === factory);
        one(calls, factory + ' installed spread');
        return functionNode(factory);
    };
    return { ...scopeInfo, runtime, chunkRuntime, installed, controller, body, pop, functionNode, binding, methods, returned };
}

module.exports = {
    installedCardRowRuntime, installedHomeBrowseRuntime, installedPreviewRuntime, previewComposition, dataComposition, assetScope, bootBindings,
    installedRuntimeCore, runtimeCoreBody, installedRuntimePresentation, runtimePresentationBody, installedRuntimeSurfaces, runtimeSurfacesBody,
    installedRuntimeLifecycle, runtimeFunctionBody, runtimeOwnershipExpression, runtimeOwnershipStatement,
    outerBody, outerThemeGate, dependencyPrelude, declaration, extractedDeclarations, moduleFacadePrelude, executableShape,
    customizeComposition, wiringBoundary, injectRuntimeExports, replaceObjectMethod, visit,
};
if (require.main === module) {
    const fs = require('node:fs'), [operation, injection = ''] = process.argv.slice(2), source = fs.readFileSync(0, 'utf8');
    if (operation === 'inject') process.stdout.write(injectRuntimeExports(source, injection));
    else if (operation === 'customize-baseline') process.stdout.write(replaceObjectMethod(source, 'Customize', 'ensureButton', injection));
    else throw Error('Unknown fixture transformation');
}

'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { assetPath, bootOrigin, subject } = require('./test_assets.cjs');
const { assetScope } = require('./source-fixture.cjs');

const endpoint = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
if (process.argv.includes('--authoritative')) {
    assert.equal(subject().kind, 'authoritative-assets', 'the server gate requires shipped browser assets');
}
for (const file of ['boot.js', 'velvetfin.js']) {
    const asset = fs.readFileSync(assetPath(file), 'utf8');
    const source = file === 'boot.js' ? bootOrigin(asset)?.readable ?? asset : asset;
    const { outer } = assetScope(source);
    const declarations = outer.body.flatMap(statement => statement.declarations || [])
        .filter(declaration => declaration.id.name === 'SETTINGS_SCHEMA');
    assert.equal(declarations.length, 1, file + ' must contain one Settings schema');
    const { init } = declarations[0];
    assert.equal(init.type, 'ObjectExpression', file + ' must contain the complete data object');
    const schema = vm.runInNewContext('JSON.stringify(' + source.slice(init.start, init.end) + ')', {}, { timeout: 1000 });
    assert.deepEqual(JSON.parse(schema), endpoint, file + ' schema differs from the server');
}
console.log('SRV-4: authenticated GET /Velvetfin/Schema matches boot and runtime ranges and Featured choices');

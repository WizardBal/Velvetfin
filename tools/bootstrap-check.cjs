'use strict';
const path = require('node:path');
const root = path.resolve(__dirname, '..');
try {
 const files = require('./unit_inputs.cjs').collectInputs(root);
 require('./test_preflight.cjs').requireSetup(root, files, ['chromium', 'firefox', 'webkit']);
 console.log('Unit test inputs and browser executables are present. This does not run tests or verify a full rig runtime.');
} catch (error) { console.error(error.message); process.exitCode = 2; }

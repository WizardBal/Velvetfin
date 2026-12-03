'use strict';
const runner=require('../tests/unit/run.cjs');
module.exports=runner;
if(require.main===module)runner.cli();

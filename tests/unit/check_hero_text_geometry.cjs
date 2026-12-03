/* Production Hero and Customize CSS in real browser fixtures, not native journeys. */
'use strict';
const {test}=require('node:test');
const {run}=require('../../tools/browser/hero-text-geometry.cjs');
for(const engine of ['chromium','firefox','webkit']) {
 // proves: VF-0468
 test('VF-0468 hero long text containment '+engine,{timeout:60000},async()=>{await run(engine,'geometry',false);});
 // proves: VF-0469
 test('VF-0469 Customize segmented contrast '+engine,{timeout:60000},async()=>{await run(engine,'contrast',false);});
}

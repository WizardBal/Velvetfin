'use strict';
// Stryker prepends a directive to this non-target fixture. Execute the reviewed
// native bytes, accepting only the exact known transformation of that snapshot.
const crypto=require('node:crypto');
const digest=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const original='63604d28cc8b7e4654edb28bcbde4e6aba107548bb77d737f244e8cadb89dea7';
const prefixed='44e4bbb96e197eab078a0105328fa6771a76cbe7b90461639c1a53df5b79b717';
const prefix=Buffer.from('// @ts-nocheck\n');
function nativeSnapshot(bytes){
 if(digest(bytes)===original)return bytes;
 if(digest(bytes)!==prefixed||!bytes.subarray(0,prefix.length).equals(prefix))throw Error('Native multiSelect fixture is not the pinned snapshot or its exact Stryker prefix');
 const clean=bytes.subarray(prefix.length);
 if(digest(clean)!==original)throw Error('Native multiSelect restored snapshot does not match pin');
 return clean;
}
module.exports={nativeSnapshot};

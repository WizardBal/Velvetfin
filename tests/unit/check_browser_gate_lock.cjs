'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const gate = require('../../tools/browser_gate_lock.cjs');
const { confinedPath, resultPath } = require('../../tools/test_assets.cjs');
const results = resultPath('');
fs.mkdirSync(results, { recursive: true });
const work = fs.mkdtempSync(confinedPath(results, 'browser-gate-lock-'));
test.after(() => fs.rmSync(confinedPath(results, path.basename(work)), { recursive: true, force: true }));

function fixture() {
 const root = fs.mkdtempSync(path.join(work, 'case-'));
 const receiptPath = path.join(root, 'browser-verification.json'), lockPath = path.join(root, 'browser-gate.lock');
 const start = (run, io) => gate.begin({ lockPath, receiptPath, runReceiptPath: path.join(root, 'runs', run, 'receipt.json'),
  run, partial: { run, passed: false, errors: ['in progress'] } }, io);
 return { root, receiptPath, lockPath, start, raw: () => fs.readFileSync(receiptPath, 'utf8'),
  receipt: () => JSON.parse(fs.readFileSync(receiptPath, 'utf8')) };
}
test('success becomes visible only after owned gate release and retains exact immutable evidence', () => {
 const f = fixture(), owner = f.start('first');
 assert.equal(f.receipt().passed, false);
 assert.throws(() => gate.readReceipt(f.receiptPath), /active/);
 let observedBeforeUnlink;
 const io = { ...fs, unlinkSync(file) {
  if (file === f.lockPath) observedBeforeUnlink = f.receipt().passed;
  return fs.unlinkSync(file);
 } };
 gate.finish(owner, { run: owner.run, passed: true, tests: [{ name: 'actual outcome', passed: true }] }, io);
 assert.equal(observedBeforeUnlink, false);
 assert.equal(gate.readReceipt(f.receiptPath).passed, true);
 assert.equal(fs.readFileSync(owner.runReceiptPath, 'utf8'), f.raw());
 assert.equal(fs.existsSync(f.lockPath), false);
});
test('replacement before finalization leaves the old canonical receipt failed and the replacement untouched', () => {
 const f = fixture(), old = f.start('old'), before = f.raw();
 fs.renameSync(f.lockPath, path.join(f.root, 'old-lock'));
 fs.writeFileSync(f.lockPath, 'replacement');
 try { assert.throws(() => gate.finish(old, { passed: true }), error => error.code === 'LOCK_REPLACED'); }
 finally { fs.closeSync(old.fd); }
 assert.equal(f.raw(), before);
 assert.equal(f.receipt().passed, false);
 assert.equal(fs.readFileSync(f.lockPath, 'utf8'), 'replacement');
 assert.equal(fs.existsSync(old.runReceiptPath), false);
});
test('an old run cannot overwrite a newer owner receipt after replacement', () => {
 const f = fixture(), old = f.start('old');
 fs.renameSync(f.lockPath, path.join(f.root, 'old-lock'));
 const current = f.start('new'), before = f.raw(), lock = fs.readFileSync(f.lockPath, 'utf8');
 try { assert.throws(() => gate.finish(old, { run: 'old', passed: true }), error => error.code === 'LOCK_REPLACED'); }
 finally { fs.closeSync(old.fd); }
 assert.equal(f.raw(), before); assert.equal(fs.readFileSync(f.lockPath, 'utf8'), lock);
 gate.finish(current, { passed: true });
 assert.equal(gate.readReceipt(f.receiptPath).run, 'new');
});
test('a cooperating contender cannot enter the release-to-publication interval', () => {
 const f = fixture(), old = f.start('old'); let attempted = false;
 const io = { ...fs, unlinkSync(file) {
  const result = fs.unlinkSync(file);
  if (file === f.lockPath) {
   attempted = true;
   const before = f.raw();
   assert.throws(() => f.start('contender'), error => error.code === 'EEXIST');
   assert.equal(f.raw(), before); assert.equal(fs.existsSync(f.lockPath), false);
  }
  return result;
 } };
 gate.finish(old, { passed: true }, io);
 assert(attempted); assert.equal(gate.readReceipt(f.receiptPath).run, 'old');
 const next = f.start('next');
 assert.equal(f.receipt().passed, false); assert.equal(f.receipt().run, 'next');
 gate.finish(next, { passed: false });
});
test('receipt publication tolerates Windows delete-sharing readers under the mutex', () => {
 const f = fixture(), owner = f.start('old');
 let checkedReader = false;
 const io = { ...fs, renameSync(from, to) {
  if (to === f.receiptPath) {
   if (fs.existsSync(to)) throw Object.assign(Error('Windows blocked replacement of the open receipt'), { code: 'EPERM' });
   assert.throws(() => gate.readReceipt(to), error => error.code === 'EEXIST');
   checkedReader = true;
  }
  return fs.renameSync(from, to);
 } };
 gate.finish(owner, { passed: true }, io);
 assert(checkedReader);
 assert.equal(gate.readReceipt(f.receiptPath).passed, true);
});
test('close and gate unlink failures leave failed evidence and retain their lock', () => {
 for (const method of ['closeSync', 'unlinkSync']) {
  const f = fixture(), owner = f.start(method);
  const io = { ...fs, [method](value) {
   if (value === (method === 'closeSync' ? owner.fd : f.lockPath)) throw Error('controlled ' + method);
   return fs[method](value);
  } };
  assert.throws(() => gate.finish(owner, { passed: true }, io), /controlled/);
  assert.equal(f.receipt().passed, false);
  assert.match(f.receipt().errors.join('\n'), /lock release failed/);
  assert.equal(fs.existsSync(f.lockPath), true);
  assert.equal(fs.existsSync(owner.runReceiptPath), false);
  if (method === 'closeSync') fs.closeSync(owner.fd);
 }
});
test('immutable-write and canonical-publication failures cannot expose success', () => {
 for (const failure of ['immutable', 'remove', 'canonical']) {
  const f = fixture(), owner = f.start(failure);
  const io = { ...fs,
   linkSync(from, to) { if (failure === 'immutable' && to === owner.runReceiptPath) throw Error('immutable write failed'); return fs.linkSync(from, to); },
   renameSync(from, to) { if (failure === 'canonical' && to === f.receiptPath) throw Error('canonical publish failed'); return fs.renameSync(from, to); },
   rmSync(file, options) { if (failure === 'remove' && file === f.receiptPath) throw Error('canonical removal failed'); return fs.rmSync(file, options); }
  };
  assert.throws(() => gate.finish(owner, { passed: true }, io), /failed/);
  if (failure === 'canonical') assert.equal(fs.existsSync(f.receiptPath), false);
  if (failure === 'remove') assert.equal(f.receipt().passed, false);
  assert.equal(fs.existsSync(owner.runReceiptPath), false);
  assert.throws(() => gate.readReceipt(f.receiptPath), /not finalized|ENOENT/);
 }
});
test('publication mutex cleanup failure blocks readers even after final JSON was written', () => {
 const f = fixture(), owner = f.start('old'), guard = gate.publicationPath(f.lockPath);
 const io = { ...fs, unlinkSync(file) { if (file === guard) throw Error('mutex unlink failed'); return fs.unlinkSync(file); } };
 assert.throws(() => gate.finish(owner, { passed: true }, io), /mutex unlink failed/);
 assert.equal(f.receipt().passed, true, 'the consumer must not trust the JSON flag alone');
 const before = f.raw();
 assert.throws(() => gate.readReceipt(f.receiptPath), error => error.code === 'EEXIST');
 assert.throws(() => f.start('new'), error => error.code === 'EEXIST');
 assert.equal(f.raw(), before); assert.equal(fs.existsSync(guard), true);
 assert.equal(fs.existsSync(owner.runReceiptPath), false, 'mutex failure must not create a usable commit marker');
});
test('an exception after mutex removal and a partial marker write both fail closed', () => {
 for (const failure of ['removed-mutex', 'partial-write']) {
  const f = fixture(), owner = f.start(failure), guard = gate.publicationPath(f.lockPath);
  const io = { ...fs,
   unlinkSync(file) {
    const result = fs.unlinkSync(file);
    if (failure === 'removed-mutex' && file === guard) throw Error('failure after mutex removal');
    return result;
   },
   writeFileSync(file, ...args) {
    if (failure === 'partial-write' && file.startsWith(owner.runReceiptPath + '.')) {
     fs.writeFileSync(file, '{"passed":true'); throw Error('partial marker write');
    }
    return fs.writeFileSync(file, ...args);
   }
  };
  assert.throws(() => gate.finish(owner, { passed: true }, io), /failure|partial/);
  assert.equal(fs.existsSync(guard), false);
  assert.equal(fs.existsSync(owner.runReceiptPath), false);
  assert.throws(() => gate.readReceipt(f.receiptPath), /ENOENT/);
 }
});
test('a new owner starting before the old commit marker cannot have its canonical receipt overwritten', () => {
 const f = fixture(), old = f.start('old'); let newer, before;
 const io = { ...fs, linkSync(from, to) {
  if (to === old.runReceiptPath) {
   assert.equal(fs.existsSync(gate.publicationPath(f.lockPath)), false);
   assert.throws(() => gate.readReceipt(f.receiptPath), /ENOENT/);
   newer = f.start('new'); before = f.raw();
  }
  return fs.linkSync(from, to);
 } };
 gate.finish(old, { passed: true }, io);
 assert(newer); assert.equal(f.raw(), before); assert.equal(f.receipt().run, 'new');
 assert.equal(f.receipt().passed, false);
 assert.equal(JSON.parse(fs.readFileSync(old.runReceiptPath, 'utf8')).run, 'old');
 gate.finish(newer, { passed: true });
 assert.equal(gate.readReceipt(f.receiptPath).run, 'new');
});
test('reader rejects changed immutable evidence and candidate publication never touches canonical output', () => {
 const canonical = fixture(), candidate = fixture();
 const canonicalOwner = canonical.start('canonical'); gate.finish(canonicalOwner, { passed: true });
 const before = canonical.raw(), candidateOwner = candidate.start('candidate');
 gate.finish(candidateOwner, { passed: true, subject: { id: 'candidate-only' } });
 assert.equal(canonical.raw(), before);
 assert.equal(gate.readReceipt(candidate.receiptPath).subject.id, 'candidate-only');
 fs.writeFileSync(candidateOwner.runReceiptPath, '{}');
 assert.throws(() => gate.readReceipt(candidate.receiptPath), /final receipt changed/);
 assert.equal(canonical.raw(), before);
});

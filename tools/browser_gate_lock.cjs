'use strict';
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const protocol = 'browser-gate-finalization-v1';
function assertOwned(lockPath, identity, io = fs) {
 const current = io.lstatSync(lockPath, { bigint: true });
 if (current.isSymbolicLink() || current.ino !== identity.ino || current.dev !== identity.dev || current.birthtimeNs !== identity.birthtimeNs) throw Object.assign(Error('Browser gate lock was replaced'), { code: 'LOCK_REPLACED' });
}
function release(fd, lockPath, identity, io = fs) {
 assertOwned(lockPath, identity, io);
 io.closeSync(fd);
 assertOwned(lockPath, identity, io);
 io.unlinkSync(lockPath);
}
function publicationPath(lockPath) { return lockPath + '.publish'; }
// Every cooperating writer/reader holds this separate mutex. A new owner
// cannot enter between the old owner's identity check and publication.
// Interrupted locks are retained; there is no automatic stale-lock recovery.
function synchronized(lockPath, action, io = fs) {
 const guard = publicationPath(lockPath), fd = io.openSync(guard, 'wx');
 const identity = io.fstatSync(fd, { bigint: true });
 try { return action(); }
 finally { release(fd, guard, identity, io); }
}
function publish(target, receipt, io = fs) {
 const temporary = path.join(path.dirname(target), 'browser-publish-' + crypto.randomUUID() + '.tmp');
 try {
  io.writeFileSync(temporary, JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' });
  // Windows permits unlinking a delete-shared file while a reader holds it,
  // but refuses to rename over it. The mutex protects the vacant name.
  io.rmSync(target, { force: true });
  io.renameSync(temporary, target);
 } finally { io.rmSync(temporary, { force: true }); }
}
function begin({ lockPath, receiptPath, runReceiptPath, run, partial }, io = fs) {
 const owner = { lockPath, receiptPath, runReceiptPath, run, fd: null, identity: null };
 io.mkdirSync(path.dirname(lockPath), { recursive: true });
 try {
  synchronized(lockPath, () => {
   owner.fd = io.openSync(lockPath, 'wx');
   owner.identity = io.fstatSync(owner.fd, { bigint: true });
   io.writeSync(owner.fd, JSON.stringify({ pid: process.pid, run }) + '\n');
   publish(receiptPath, { ...partial, passed: false }, io);
  }, io);
 } catch (error) {
  if (owner.fd !== null) error.browserGateOwner = owner;
  throw error;
 }
 return owner;
}
function finish(owner, receipt, io = fs) {
 const finalized = synchronized(owner.lockPath, () => {
  assertOwned(owner.lockPath, owner.identity, io);
  try { release(owner.fd, owner.lockPath, owner.identity, io); }
  catch (error) {
   // This publication cannot race a new cooperating owner, and only updates
   // our failed receipt. A replaced gate never authorizes a canonical write.
   try {
    assertOwned(owner.lockPath, owner.identity, io);
    publish(owner.receiptPath, { ...receipt, passed: false,
     errors: [...(receipt.errors || []), 'Browser gate lock release failed: ' + error.message] }, io);
   } catch { /* The initial canonical receipt was already failed. */ }
   throw error;
  }
  const relative = path.relative(path.dirname(owner.receiptPath), owner.runReceiptPath).replaceAll('\\', '/');
  if (!relative || relative.startsWith('../') || path.isAbsolute(relative)) throw Error('Browser run receipt escapes its output');
  const finalized = { ...receipt, run: owner.run, finalization: { protocol, receipt: relative } };
  publish(owner.receiptPath, finalized, io);
  return finalized;
 }, io);
 // This immutable file is the commit marker. It is created only after both
 // locks have been released successfully. A newer owner may already have
 // changed the canonical selector; finalization never writes that selector
 // again. Missing markers (including crashes in this interval) fail closed.
 io.mkdirSync(path.dirname(owner.runReceiptPath), { recursive: true });
 const temporary = owner.runReceiptPath + '.' + crypto.randomUUID() + '.tmp';
 try {
  io.writeFileSync(temporary, JSON.stringify(finalized, null, 2) + '\n', { flag: 'wx' });
  // An atomic no-replace link publishes already closed, complete bytes. A
  // failed/partial write cannot itself become a valid finalization marker.
  io.linkSync(temporary, owner.runReceiptPath);
 } finally {
  // Cleanup after the commit point is best effort and never changes success.
  try { io.rmSync(temporary, { force: true }); } catch { /* private scratch only */ }
 }
 return finalized;
}
function readReceipt(receiptPath, io = fs) {
 const lockPath = path.join(path.dirname(receiptPath), 'browser-gate.lock');
 return synchronized(lockPath, () => {
  let active = false;
  try { io.lstatSync(lockPath); active = true; } catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (active) throw Error('Browser gate is active or its cleanup failed');
  const raw = io.readFileSync(receiptPath, 'utf8'), receipt = JSON.parse(raw);
  const relative = receipt.finalization?.receipt;
  if (receipt.finalization?.protocol !== protocol || typeof relative !== 'string' || !relative ||
      path.isAbsolute(relative) || relative.includes(':') || relative.split(/[\\/]/).some(part => !part || part === '.' || part === '..')) throw Error('Browser receipt is not finalized');
  const target = path.join(path.dirname(receiptPath), relative);
  if (io.lstatSync(target).isSymbolicLink() || io.readFileSync(target, 'utf8') !== raw) throw Error('Browser final receipt changed');
  return receipt;
 }, io);
}
module.exports = { release, assertOwned, publicationPath, synchronized, begin, finish, readReceipt, protocol };

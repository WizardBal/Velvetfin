import type { SessionLifetime } from '../../session/lifetime';
import type { ActorScope } from '../../storage/scope';

type RowLoad = () => Promise<void> | void;
export type LazyNode = Element & { _load?: RowLoad | null };
interface LazyRecord { root: Element | null; actor: ActorScope; load: RowLoad }
export interface LazyData { scope(): ActorScope; sessionLifetime: SessionLifetime }
export interface LazyController {
    io: IntersectionObserver | null;
    pending: Map<LazyNode, LazyRecord>;
    observe(node: LazyNode): void;
    load(node: LazyNode): Promise<void> | void;
    next(root: Element): LazyNode | null;
    forget(node: LazyNode): void;
    release(root: LazyNode): void;
}
/**
 * Create the row loader using the original Data object as receiver.
 * @param Data - The existing runtime data owner.
 * @returns The row-loading controller for this runtime.
 */
export function createLazy(Data: LazyData): LazyController {
    const controller: LazyController = {
        io: null,
        pending: new Map<LazyNode, LazyRecord>(),
        observe: function (node: LazyNode) {
            if (!node || !node.isConnected || typeof node._load !== 'function') return;
            const root = node.closest('.mqh-root'), actor = Data.scope();
            this.pending.set(node, { root: root, actor: actor, load: node._load });
            if (!('IntersectionObserver' in window)) { void this.load(node); return; }
            if (!this.io) {
                this.io = new IntersectionObserver((entries, io) => {
                    if (this.io !== io) return;
                    entries.forEach(e => {
                        if (e.isIntersecting) void this.load(e.target);
                        else if (!e.target.isConnected) this.forget(e.target);
                    });
                }, { rootMargin: '240px 0px 240px 0px' });
            }
            this.io.observe(node);
        },
        load: function (node: LazyNode) {
            const record = this.pending.get(node);
            this.forget(node);
            if (record && node.isConnected && Data.sessionLifetime.isActive(record.actor) && node._load === record.load &&
                (!record.root || node.closest('.mqh-root') === record.root)) return record.load();
        },
        next: function (root: Element): LazyNode | null {
            let first: LazyNode | null = null;
            this.pending.forEach((record, node) => {
                if (record.root === root && (!first || first.compareDocumentPosition(node) & first.DOCUMENT_POSITION_PRECEDING)) first = node;
            });
            return first;
        },
        forget: function (node: LazyNode) {
            this.pending.delete(node);
            if (this.io) this.io.unobserve(node);
        },
        release: function (root: LazyNode) {
            this.pending.forEach((record, node) => {
                if (node === root || record.root === root || root.contains(node)) { this.forget(node); node._load = null; }
            });
            if (root._load) root._load = null;
            // Started rows can retain their loader after leaving the observer queue.
            root.querySelectorAll<LazyNode>('.mqh-row').forEach(row => { if (row._load) row._load = null; });
            if (this.io && !this.pending.size) { this.io.disconnect(); this.io = null; }
        }
    };
    return controller;
}

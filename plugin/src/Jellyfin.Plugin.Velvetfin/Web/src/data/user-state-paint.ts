import { createDeferredJob } from '../core/scheduler';
import { norm } from './collections';
import type { SessionLifetime } from '../session/lifetime';
import type { ActorScope } from '../storage/scope';

interface StateItem { Id?: string }
interface StateToken { revision: number; at: number }
interface StateEntry { state: Map<string, unknown>; times: Map<string, number>; versions: Map<string, number>; revision: number }
interface StateControl extends HTMLElement { _mqInvalidate?(): void; _mqPaint?(): void }
interface FeaturedCard extends Element { _mqItem?: StateItem | null }
interface Featured { stage?: HTMLElement | null; index: number }
interface PaintOwner<Entry extends StateEntry> {
    paintAll: boolean;
    paintIds: Set<string>;
    paintTimer: ReturnType<typeof createDeferredJob> | null;
    generation: number;
    revision: number;
    floor: number;
    values: Map<string, unknown>;
    pending: Map<string, unknown>;
    failures: Map<string, number>;
    writes: ReadonlyMap<string, unknown>;
    fields: string[];
    socketOpen: boolean | null;
    socketHandlers: unknown;
    subscriptionScope: ActorScope | null;
    ensure(scope: ActorScope): void;
    isCurrentRevision(token: unknown): token is StateToken;
    begin(scope: ActorScope, kind: 'invalidate'): StateToken;
    entry(id: string): unknown;
    normalizeEntry(entry: unknown): Entry;
    store(id: string, entry: Entry): void;
    clearQueue(): void;
    flushPaint(invalidate?: true | string): void;
    refreshOnOpen(item: StateItem): void;
}
interface PaintDependencies {
    data: { scope(): ActorScope; sessionLifetime: SessionLifetime };
    stateRequest(item: StateItem): unknown;
    unknownField: symbol;
    markDirty(key: 'mylist' | 'continue' | 'rewatch'): void;
}

const MAX_PAINT_IDS = 5000;
const FRESH_STATE_MS = 30000;

/**
 * Batch per-title repaint, switching to one full repaint above the existing limit.
 * @param this The live UserState receiver.
 * @param id The normalized title identifier.
 */
function queuePaint<Entry extends StateEntry>(this: PaintOwner<Entry>, id: string): void {
    if (!this.paintAll) {
        this.paintIds.add(id);
        if (this.paintIds.size > MAX_PAINT_IDS) { this.paintIds.clear(); this.paintAll = true; }
    }
    if (this.paintTimer === null) {
        const batch = this.paintTimer = createDeferredJob();
        batch.schedule(0, () => { this.flushPaint(); });
    }
}

/**
 * Repaint matching active controls after first releasing the previous batch.
 * @param this The live UserState receiver.
 * @param invalidate Reset the retry state for one title, or for every painted title when true.
 */
function flushPaint<Entry extends StateEntry>(this: PaintOwner<Entry>, invalidate?: true | string): void {
    this.paintTimer?.finish();
    this.paintTimer = null;
    const ids = this.paintIds, all = this.paintAll;
    this.paintIds = new Set();
    this.paintAll = false;
    if (typeof document === 'undefined' || !document) return;
    document.querySelectorAll<StateControl>('[data-mq-userstate-id]').forEach(button => {
        const id = button.getAttribute('data-mq-userstate-id')!;
        if (!all && !ids.has(id)) return;
        if ((invalidate === true || invalidate === id) && typeof button._mqInvalidate === 'function') button._mqInvalidate();
        if (typeof button._mqPaint === 'function') button._mqPaint();
    });
}

/**
 * Revalidate when the active socket cannot keep an item's state current.
 * @param owner The live UserState receiver.
 * @param item The title now being opened.
 * @param deps The current actor and state collaborators.
 */
function refreshStateOnOpen<Entry extends StateEntry>(owner: PaintOwner<Entry>, item: StateItem | null | undefined, deps: PaintDependencies): void {
    const scope = deps.data.scope();
    owner.ensure(scope);
    if (!scope.uid) return;
    const subscription = owner.subscriptionScope;
    if (owner.socketOpen === true && owner.socketHandlers && subscription && deps.data.sessionLifetime.isActive(subscription) || !item) return;
    const id = norm(item.Id);
    if (!id || id.length > 128) return;
    const stamp = deps.stateRequest(item), at = owner.isCurrentRevision(stamp) ? stamp.at : 0;
    const entry = owner.normalizeEntry(owner.entry(id)), now = Date.now(), token = owner.begin(scope, 'invalidate');
    let changed = false;
    for (const key of owner.fields) {
        if (owner.writes.has(id + '|' + key)) continue;
        if (entry.state.get(key) === deps.unknownField) continue;
        const seen = entry.times.get(key) || at;
        if (seen && now >= seen && now - seen < FRESH_STATE_MS) continue;
        entry.state.set(key, deps.unknownField);
        entry.versions.set(key, token.revision);
        entry.times.set(key, 0);
        changed = true;
    }
    if (changed) { entry.revision = token.revision; owner.store(id, entry); owner.flushPaint(id); }
}

/**
 * Revalidate the active Featured item and any distinct next-up target.
 * @param this The live UserState receiver.
 * @param hero The active Featured carousel.
 */
function refreshHero<Entry extends StateEntry>(this: PaintOwner<Entry>, hero: Featured | null | undefined): void {
    const slide: FeaturedCard | undefined = hero?.stage?.children[hero.index];
    if (!slide) return;
    const button = slide.querySelector<FeaturedCard>('.mqh-btn--play'), target = button && button._mqItem;
    if (slide._mqItem) this.refreshOnOpen(slide._mqItem);
    if (target && target !== slide._mqItem) this.refreshOnOpen(target);
}

/**
 * Bind mounted repaint, invalidation and stale-open refresh to the existing UserState.
 * @param deps Live actor, Home and field dependencies.
 * @returns The repaint and revalidation methods used by UserState.
 */
export function createUserStatePaint<Entry extends StateEntry>(deps: PaintDependencies) {
    return {
        queuePaint,
        flushPaint,
        invalidate(this: PaintOwner<Entry>) {
            this.clearQueue();
            this.generation++;
            this.floor = ++this.revision;
            this.values.clear();
            this.pending.clear();
            this.failures.clear();
            this.paintIds.clear();
            this.paintAll = true;
            this.flushPaint(true);
            deps.markDirty('mylist');
            deps.markDirty('continue');
            deps.markDirty('rewatch');
        },
        refreshOnOpen(this: PaintOwner<Entry>, item: StateItem | null | undefined) { refreshStateOnOpen(this, item, deps); },
        refreshHero
    };
}

import { norm } from './collections';
import type { ItemsEnvelope } from './item-request';
import { requireCurrentSession, waitForSession, type SessionLifetime } from '../session/lifetime';
import type { ActorScope } from '../storage/scope';
import type { VisibilityRevision } from '../visibility/readiness';

export type MergeQuery = Record<string, unknown>;
export interface MergeItemDto { Id: string }
type UncheckedRow = { Id?: unknown } | null | undefined;
export interface MergeParentView { Id: string; CollectionType?: string }
interface ScanCapture { scope?: ActorScope }
interface ParentCursor {
    view: MergeParentView;
    id: string;
    type: MergeParentView['CollectionType'];
    offset: number;
    total: number | null;
    done: boolean;
    buffer: MergeItemDto[];
    ids: Set<string>;
}
export interface MergeCursor {
    signature: string;
    capture: ScanCapture;
    playedGeneration: number;
    startedAt: number;
    position: number;
    rawStart: number;
    seen: Set<string>;
    ranked: string[];
    parents: ParentCursor[];
}
export interface MergePage { items: MergeItemDto[]; next: number; done: boolean; total: number | null; cursor: MergeCursor }
export interface MergePageOwner {
    scope(): ActorScope;
    base(params: MergeQuery): MergeQuery;
    mergeSignature(params: MergeQuery): string;
    nativeQueryShape(params: MergeQuery): boolean;
    mergeRestart(message: string): Error;
}
export interface MergePageDependencies {
    sessionLifetime: SessionLifetime;
    visibility: {
        views: MergeParentView[] | null;
        viewsGeneration: number;
        unknown: ReadonlySet<string>;
        hidden(): string[];
        verified(items: MergeItemDto[], scope: ActorScope): Promise<MergeItemDto[]>;
        captureRevision(scan: VisibilityRevision, scope: ActorScope): void;
        isCurrentRevision(scan: VisibilityRevision): boolean;
        membershipCache: { scope: ActorScope; generation: number; views: MergeParentView[] | null; hidden: string; startedAt: number; expires: number } | null;
    };
    getJSON(this: void, path: 'Items', params: MergeQuery, signal?: AbortSignal): Promise<ItemsEnvelope>;
    all<T>(this: void, pending: Promise<T>[]): Promise<T[]>;
    playedGeneration(this: void): number;
    isCurrentProof(this: void, scope: ActorScope): boolean;
    VisibilityChangedError: new () => Error;
}

const SOURCE_LIMIT = 32;
const CATALOG_LIMIT = 100000;
const LIFETIME = 300000;
const GUID = /^[a-f\d]{32}$/i;

const ownsParent = (visibility: MergePageDependencies['visibility'], parent: ParentCursor, view: MergeParentView | undefined): boolean =>
    parent.view === view && parent.id === parent.view.Id && parent.type === parent.view.CollectionType &&
    !!visibility.views?.includes(parent.view) && !visibility.hidden().includes(norm(parent.id));

const guardPage = (deps: MergePageDependencies, owner: MergePageOwner, params: MergeQuery, scope: ActorScope, state: MergeCursor,
    libs: MergeParentView[], cancelled?: () => boolean, signal?: AbortSignal) => () => {
    const { visibility, sessionLifetime } = deps;
    requireCurrentSession(signal);
    if (cancelled && !cancelled()) throw new Error('Item page was cancelled');
    if (!sessionLifetime.isActive(scope) || !visibility.isCurrentRevision(state.capture) || visibility.unknown.size) throw new deps.VisibilityChangedError();
    if ((params.SortBy as string).indexOf('DatePlayed') !== -1 && state.playedGeneration !== deps.playedGeneration()) {
        throw owner.mergeRestart('Viewing history changed');
    }
    if (Date.now() < state.startedAt || Date.now() - state.startedAt >= LIFETIME) throw owner.mergeRestart('Item paging expired');
    if (libs.length !== state.parents.length || !state.parents.every((parent, index) => ownsParent(visibility, parent, libs.at(index)))) {
        throw new deps.VisibilityChangedError();
    }
};

/**
 * Confirm every candidate is still covered by a reusable visible inventory.
 * @param deps The live visibility owner.
 * @param work The current page and its lifetime.
 * @param items Candidates taken from native parent windows.
 * @returns Whether the validated membership proof can be reused.
 */
async function proveCandidates(deps: MergePageDependencies, work: MergeWork, items: MergeItemDto[]): Promise<boolean> {
    const { owner, requireCurrent, scope, signal } = work;
    requireCurrent();
    const safe = await waitForSession(deps.visibility.verified(items, scope), signal);
    requireCurrent();
    const expected = new Set(items.map(item => norm(item.Id)));
    if (safe.length !== items.length || safe.some(item => !expected.has(norm(item.Id)))) throw owner.mergeRestart('Item membership changed');
    // A snapshot outside the retention limits cannot prove later rank windows.
    const { visibility } = deps, proof = visibility.membershipCache;
    return !!proof && deps.isCurrentProof(proof.scope) && proof.generation === visibility.viewsGeneration && proof.views === visibility.views &&
        proof.hidden === visibility.hidden().join(',') && Date.now() >= proof.startedAt && Date.now() < proof.expires;
}

const needsRefill = (parent: ParentCursor): boolean => !parent.done && !parent.buffer.length;

const completeSourceWindow = (parent: ParentCursor, rows: unknown[], total: unknown): total is number =>
    Array.isArray(rows) && Number.isSafeInteger(total) && (total as number) >= 0 && rows.length <= SOURCE_LIMIT &&
    parent.offset + rows.length <= (total as number) && (parent.total === null || parent.total === total) &&
    (rows.length === SOURCE_LIMIT || parent.offset + rows.length === total);

/**
 * Refill one native parent with bounded original DTOs.
 * @param deps The existing Items transport.
 * @param work The owned merge state.
 * @param parent The parent cursor being filled.
 * @returns Whether the source is small enough for retained paging.
 */
async function refill(deps: MergePageDependencies, work: MergeWork, parent: ParentCursor): Promise<boolean> {
    const { owner, params, requireCurrent, state: { seen }, signal } = work;
    requireCurrent();
    const response = await deps.getJSON('Items', owner.base(Object.assign({}, params,
        { ParentId: parent.id, StartIndex: parent.offset, Limit: SOURCE_LIMIT, EnableTotalRecordCount: true })), signal);
    requireCurrent();
    const raw = response && response.Items, total = response && response.TotalRecordCount;
    if (!completeSourceWindow(parent, raw, total)) throw owner.mergeRestart('Item inventory changed or was incomplete');
    if (total > CATALOG_LIMIT) return false;
    for (const item of raw as UncheckedRow[]) {
        const key = item && typeof item.Id === 'string' && norm(item.Id);
        if (!key || !GUID.test(key) || parent.ids.has(key)) throw owner.mergeRestart('Item inventory repeated or omitted identifiers');
        parent.ids.add(key);
        if (!seen.has(key)) parent.buffer.push(item as MergeItemDto);
    }
    parent.offset += raw.length;
    parent.total = total;
    parent.done = parent.offset === total;
    return true;
}

const bufferedCandidates = (state: MergeCursor): Map<string, MergeItemDto> => {
    const byId = new Map<string, MergeItemDto>();
    state.parents.forEach(parent => parent.buffer.forEach(item => {
        const id = norm(item.Id);
        if (!byId.has(id)) byId.set(id, item);
    }));
    return byId;
};

const rankIds = (owner: MergePageOwner, byId: Map<string, MergeItemDto>, response: Awaited<ReturnType<MergePageDependencies['getJSON']>>): string[] => {
    const ranked = response && response.Items, found = new Set<string>();
    if (!Array.isArray(ranked) || ranked.length !== byId.size || response.TotalRecordCount !== byId.size || (ranked as UncheckedRow[]).some(item => {
        const key = item && typeof item.Id === 'string' && norm(item.Id);
        if (!key || !byId.has(key) || found.has(key)) return true;
        found.add(key);
        return false;
    })) throw owner.mergeRestart('Item ranking returned a different identifier set');
    return ranked.map(item => norm((item as MergeItemDto).Id));
};

const consumeRanks = (owner: MergePageOwner, state: MergeCursor, byId: Map<string, MergeItemDto>, items: MergeItemDto[], limit: number): void => {
    while (state.ranked.length && items.length < limit) {
        const key = state.ranked.shift()!;
        state.parents.forEach(parent => { parent.buffer = parent.buffer.filter(row => norm(row.Id) !== key); });
        if (!state.seen.has(key)) {
            if (state.seen.size >= CATALOG_LIMIT) throw owner.mergeRestart('Item paging exceeds the supported catalog limit');
            state.seen.add(key);
            items.push(byId.get(key)!);
        }
        // The next item from an exhausted parent can precede every remaining candidate.
        if (state.parents.some(needsRefill)) { state.ranked = []; break; }
    }
};

const needParents = (state: MergeCursor, supported: boolean[], owner: MergePageOwner, previous?: MergeCursor | null): 'fallback' | 'refill' | 'ready' => {
    if (supported.includes(false)) {
        if (!previous) return 'fallback';
        throw owner.mergeRestart('Item inventory exceeds paging limits');
    }
    state.rawStart = state.parents.reduce((sum, parent) => sum + parent.offset, 0);
    return state.parents.some(needsRefill) ? 'refill' : 'ready';
};

interface MergeWork {
    owner: MergePageOwner;
    params: MergeQuery;
    scope: ActorScope;
    state: MergeCursor;
    requireCurrent: () => void;
    previous?: MergeCursor | null;
    signal?: AbortSignal;
}

const pageCursor = (deps: MergePageDependencies, owner: MergePageOwner, start: number, limit: number,
    scope: ActorScope, signature: string, libs: MergeParentView[], previous?: MergeCursor | null): MergeCursor | null => {
    if (!Number.isSafeInteger(start) || start < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 1000) return null;
    if (previous) {
        if (previous.signature !== signature || previous.position !== start) throw owner.mergeRestart('Item paging inputs changed');
        return Object.assign({}, previous, {
            seen: new Set(previous.seen), ranked: previous.ranked.slice(),
            parents: previous.parents.map(parent => Object.assign({}, parent, { buffer: parent.buffer.slice(), ids: new Set(parent.ids) }))
        });
    }
    if (start !== 0) return null;
    const capture = {};
    deps.visibility.captureRevision(capture, scope);
    return { signature, capture, playedGeneration: deps.playedGeneration(), startedAt: Date.now(), position: 0, rawStart: 0,
        seen: new Set(), ranked: [], parents: libs.map(view => ({ view, id: view.Id, type: view.CollectionType, offset: 0, total: null, done: false, buffer: [], ids: new Set() })) };
};

/**
 * Prove the current buffers, obtain native ranking, and consume original DTOs.
 * @param deps The live transport and membership dependencies.
 * @param work The owned merge state.
 * @param items The output items accumulated so far.
 * @param limit The requested output limit.
 * @returns Whether to continue, finish, or fall back on the first page.
 */
async function consumeWindow(deps: MergePageDependencies, work: MergeWork, items: MergeItemDto[], limit: number): Promise<'continue' | 'done' | 'fallback'> {
    const { owner, params, scope, state, requireCurrent, previous, signal } = work;
    const byId = bufferedCandidates(state);
    if (!byId.size) return 'done';
    const candidates = Array.from(byId.values());
    // Jellyfin can ignore library permissions for Ids. Establish and recheck
    // full visibility before ranking, then recheck again before using its order.
    if (!(await proveCandidates(deps, work, candidates))) {
        if (!previous) return 'fallback';
        throw owner.mergeRestart('Item membership proof is unavailable');
    }
    if (!state.ranked.length) {
        requireCurrent();
        const response = await deps.getJSON('Items', { userId: scope.uid, Ids: candidates.map(item => item.Id).join(','),
            Recursive: true, SortBy: params.SortBy, SortOrder: params.SortOrder, Fields: '', EnableImages: false, EnableUserData: false,
            EnableTotalRecordCount: true, StartIndex: 0, Limit: candidates.length }, signal);
        requireCurrent();
        state.ranked = rankIds(owner, byId, response);
    }
    if (!(await proveCandidates(deps, work, candidates))) throw owner.mergeRestart('Item membership proof expired');
    consumeRanks(owner, state, byId, items, limit);
    return 'continue';
}

const finishPage = (state: MergeCursor, items: MergeItemDto[]): MergePage => {
    state.position += items.length;
    const done = state.parents.every(parent => parent.done && !parent.buffer.length);
    return { items, next: state.position, done, total: done ? state.seen.size : null, cursor: state };
};

/**
 * Merge bounded native parent windows, copying any caller-owned continuation.
 * Only the ordering of the at most 64 previously proven IDs comes from ranking.
 * @param deps The live transport and visibility owners.
 * @param owner The current Data receiver.
 * @param params The current native query.
 * @param start The expected output position.
 * @param limit The output page size.
 * @param libs The ordered visible parent descriptors.
 * @param previous The caller's committed continuation.
 * @param cancelled The caller's current-page guard.
 * @param signal The Browse view's lifetime, when the page belongs to Browse.
 * @returns A page and new cursor, or the first-page fallback signal.
 */
async function mergePage(deps: MergePageDependencies, owner: MergePageOwner, params: MergeQuery, start: number, limit: number,
    libs: MergeParentView[], previous?: MergeCursor | null, cancelled?: () => boolean, signal?: AbortSignal): Promise<MergePage | null> {
    const signature = owner.mergeSignature(params), scope = owner.scope();
    const state = pageCursor(deps, owner, start, limit, scope, signature, libs, previous);
    if (!state) return null;
    const requireCurrent = guardPage(deps, owner, params, scope, state, libs, cancelled, signal);
    const work = { owner, params, scope, state, requireCurrent, previous, signal };
    const items: MergeItemDto[] = [];
    requireCurrent();
    for (let pass = 0; pass < 8 && items.length < limit; pass++) {
        const needing = state.parents.filter(needsRefill);
        if (needing.length) {
            state.ranked = [];
            const supported = await deps.all(needing.map(parent => refill(deps, work, parent)));
            requireCurrent();
            const refillStatus = needParents(state, supported, owner, previous);
            if (refillStatus === 'fallback') return null;
            if (refillStatus === 'refill') continue;
        }
        const result = await consumeWindow(deps, work, items, limit);
        if (result === 'fallback') return null;
        if (result === 'done') break;
    }
    requireCurrent();
    return finishPage(state, items);
}

/**
 * Bind multi-library native ranking and bounded paging on demand for `browse.js`.
 * @param deps Live transport, session, and visibility collaborators.
 * @returns Bound `mergePage` implementation for Data.
 */
export function createItemMergePage(deps: MergePageDependencies) {
    return function (
        owner: MergePageOwner, params: MergeQuery, start: number, limit: number, libs: MergeParentView[],
        previous?: MergeCursor | null, cancelled?: () => boolean, signal?: AbortSignal
    ): Promise<MergePage | null> {
        return mergePage(deps, owner, params, start, limit, libs, previous, cancelled, signal);
    };
}

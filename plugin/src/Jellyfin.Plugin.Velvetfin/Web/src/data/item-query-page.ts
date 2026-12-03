import { norm, uniqueBy } from './collections';
import type { ItemsEnvelope } from './item-request';
import { requireCurrentSession, waitForSession, type SessionLifetime } from '../session/lifetime';
import type { ActorScope } from '../storage/scope';
import type { VisibilityRevision } from '../visibility/readiness';

export interface PageItem { Id?: string }
export interface PageView { Id?: string }
export interface PageQuery extends Record<string, unknown> { ParentId?: string | null; StartIndex?: number; Limit?: number; Ids?: string }
export type PageCapture = VisibilityRevision;
export interface PageMergeCursor { capture: PageCapture; signature: string; rawStart: number }
export interface ItemPage { items: PageItem[]; next: number; done: boolean; total: number | null; cursor?: PageMergeCursor }

export interface PageScan extends PageCapture {
    container?: boolean;
    serviceCatalog?: boolean;
    servicePaging?: object;
    strictLibraryFailures?: boolean;
    mergeUnsupported?: boolean;
    merge?: PageMergeCursor;
    seen?: Set<string>;
    signature?: string;
    rawStart?: number;
    consumed?: number;
    pending?: PageItem[];
    done?: boolean;
}
type ActiveScan = PageScan & Required<Pick<PageScan, 'seen' | 'signature' | 'rawStart' | 'consumed' | 'pending' | 'done'>>;

export interface ItemPageOwner {
    scope(): ActorScope;
    base(params: PageQuery): PageQuery;
    query(params: PageQuery, scan?: PageCapture | null, deferAccept?: boolean, signal?: AbortSignal): Promise<PageItem[]>;
    mergeSupported(params: PageQuery, views: PageView[]): boolean;
    nativeQueryShape(params: PageQuery): boolean;
    nativeScanSupported(params: PageQuery): boolean;
    mergeSignature(params: PageQuery): string;
    mergeRestart(message: string): Error;
    mergePage(params: PageQuery, start: number, limit: number, views: PageView[], cursor: PageMergeCursor | null | undefined,
        current?: () => boolean, signal?: AbortSignal): Promise<(ItemPage & { cursor: PageMergeCursor }) | null>;
    serviceCatalogPage(params: PageQuery, scan: PageScan, views: PageView[] | null, scope: ActorScope, signal?: AbortSignal): Promise<PageItem[]>;
    sortMerged(items: PageItem[], sort: unknown): PageItem[];
    emptyParent(view: PageView, params: PageQuery, scope: ActorScope): Promise<boolean>;
    pageFiltered(params: PageQuery, start: number, limit: number, scan?: PageCapture, signal?: AbortSignal): Promise<ItemPage>;
}

export interface ItemPageDependencies {
    sessionLifetime: SessionLifetime;
    visibility: {
        views: PageView[] | null;
        viewsAt: number;
        viewsGeneration: number;
        unknown: ReadonlySet<string>;
        ready(): Promise<unknown>;
        settingsKnown(): boolean;
        retry(): void;
        hidden(): string[];
        visibleLibsFor(types: unknown): Promise<PageView[]>;
        verified(items: PageItem[], scope: ActorScope): Promise<PageItem[]>;
        captureRevision(scan: PageCapture, scope: ActorScope): void;
        isCurrentRevision(scan: PageCapture, ignoreViews?: boolean): boolean;
    };
    getJSON(this: void, path: 'Items', params: PageQuery, signal?: AbortSignal, beforeSerialRead?: () => void): Promise<ItemsEnvelope>;
    all<T>(this: void, pending: Promise<T>[]): Promise<T[]>;
    accept(this: void, item: PageItem): void;
    VisibilityUnknownError: new () => Error;
    VisibilityChangedError: new () => Error;
}

export interface PageListRead {
    params: PageQuery;
    scope: ActorScope;
    limit: number;
    scan?: PageScan;
    libs: PageView[];
    hidden: string[];
    signal?: AbortSignal;
    failure?: { error: unknown };
}

interface PageRead {
    owner: ItemPageOwner;
    scope: ActorScope;
    params: PageQuery;
    start: number;
    limit: number;
    scan: PageCapture;
    empty: ItemPage;
    signal?: AbortSignal;
}

const GUID = /^[a-f\d]{32}$/i;
const visibleId = (views: PageView[], id: PageQuery['ParentId']): boolean => views.some(view => norm(view.Id) === norm(id));
const acceptAll = (deps: ItemPageDependencies, items: PageItem[]): void => items.forEach(item => deps.accept(item));
const emptyPage = (start: number): ItemPage => ({ items: [], next: start, done: true, total: 0 });

const isCurrentQuery = (deps: ItemPageDependencies, scope: ActorScope, signal?: AbortSignal, scan?: PageCapture | null): boolean => {
    requireCurrentSession(signal);
    return deps.sessionLifetime.isActive(scope) && (!scan || deps.visibility.isCurrentRevision(scan));
};

const serviceCatalogSupported = (
    visibility: Pick<ItemPageDependencies['visibility'], 'unknown'>,
    owner: Pick<ItemPageOwner, 'nativeQueryShape'>,
    params: PageQuery, libs: readonly PageView[]
): boolean => libs.length >= 2 && params.SortBy === 'DateCreated,SortName' &&
    params.SortOrder === 'Descending,Ascending' && !visibility.unknown.size && owner.nativeQueryShape(params) &&
    libs.every(view => view && GUID.test(norm(view.Id))) && new Set(libs.map(view => norm(view.Id))).size === libs.length;

const requireSettings = (deps: ItemPageDependencies, unscoped = false): void => {
    const { visibility } = deps;
    if (!visibility.settingsKnown() || visibility.unknown.has('*') || (unscoped && visibility.unknown.size)) {
        visibility.retry();
        throw new deps.VisibilityUnknownError();
    }
};

const currentPage = (deps: ItemPageDependencies, read: PageRead, ignoreViews: boolean): boolean => {
    requireCurrentSession(read.signal);
    if (deps.visibility.isCurrentRevision(read.scan, ignoreViews)) return true;
    if (!deps.sessionLifetime.isActive(read.scope)) return false;
    throw new deps.VisibilityChangedError();
};

const directPage = async (deps: ItemPageDependencies, read: PageRead, parentId: PageQuery['ParentId'], provenParent: boolean): Promise<ItemPage> => {
    const { owner, scope, params, start, limit, scan, empty, signal } = read, { visibility } = deps;
    if (parentId && visibility.unknown.size) {
        const visible = await waitForSession(visibility.visibleLibsFor(params.IncludeItemTypes), signal);
        if (!currentPage(deps, read, true) || !visibleId(visible, parentId)) return empty;
        provenParent = true;
        visibility.captureRevision(scan, scope);
    }
    const res = await deps.getJSON('Items', owner.base(Object.assign({}, params, parentId ? { ParentId: parentId } : null,
        { StartIndex: start, Limit: limit, EnableTotalRecordCount: true })), signal);
    if (!currentPage(deps, read, !visibility.hidden().length)) return empty;
    const visible = (visibility.hidden().length && (!provenParent || params.Ids)
        ? await waitForSession(visibility.verified(res.Items as PageItem[], scope), signal) : res.Items) as PageItem[];
    if (!currentPage(deps, read, !visibility.hidden().length)) return empty;
    const total = res && typeof res.TotalRecordCount === 'number' ? res.TotalRecordCount : null;
    const next = start + res.Items.length;
    return { items: visible, next, done: res.Items.length < limit || (total !== null && next >= total), total };
};

const scopedPage = async (deps: ItemPageDependencies, read: PageRead, cursor?: PageMergeCursor | null, current?: () => boolean): Promise<ItemPage> => {
    const { owner, scope, params, start, limit, scan, empty, signal } = read, { visibility } = deps;
    await waitForSession(visibility.ready(), signal);
    if (!currentPage(deps, read, true)) return empty;
    const libs = await waitForSession(visibility.visibleLibsFor(params.IncludeItemTypes), signal);
    if (!currentPage(deps, read, true)) return empty;
    visibility.captureRevision(scan, scope);
    if (!libs.length) return emptyPage(start);
    if (cursor && !owner.mergeSupported(params, libs)) throw owner.mergeRestart('Item paging visibility changed');
    if (cursor !== undefined && owner.mergeSupported(params, libs) && (cursor || start === 0)) {
        const merged = await owner.mergePage(params, start, limit, libs, cursor, current, signal);
        if (!currentPage(deps, read, false)) return empty;
        if (merged) { acceptAll(deps, merged.items); return merged; }
    }
    return libs.length === 1 ? directPage(deps, read, libs.at(0)!.Id, true) : owner.pageFiltered(params, start, limit, scan, signal);
};

/**
 * Read a bounded native or visibility-scoped page of items for Browse.
 * @param deps Live visibility and session dependencies.
 * @param owner Query policy owner.
 * @param params Query parameters.
 * @param start Starting item offset.
 * @param limit Maximum number of items to return.
 * @param cursor Optional multi-library merge continuation cursor.
 * @param current Optional active-view check predicate.
 * @param signal Optional cancellation signal.
 * @returns The resolved page envelope.
 */
async function readItemPage(deps: ItemPageDependencies, owner: ItemPageOwner, params: PageQuery, start: number, limit: number,
    cursor?: PageMergeCursor | null, current?: () => boolean, signal?: AbortSignal): Promise<ItemPage> {
    requireCurrentSession(signal);
    const { visibility, sessionLifetime } = deps, scope = owner.scope();
    await waitForSession(visibility.ready(), signal);
    requireCurrentSession(signal);
    const empty = emptyPage(start);
    if (!sessionLifetime.isActive(scope) || (current && !current())) return empty;
    if (cursor && !visibility.isCurrentRevision(cursor.capture)) throw owner.mergeRestart('Item paging visibility changed');
    requireSettings(deps, !params.ParentId);
    const scan = {};
    visibility.captureRevision(scan, scope);
    const parentId = params.ParentId || null;
    if (parentId && visibility.hidden().includes(norm(parentId))) return empty;
    const read = { owner, scope, params, start, limit, scan, empty, signal };
    return !parentId && visibility.hidden().length ? scopedPage(deps, read, cursor, current) : directPage(deps, read, parentId, false);
}

const filterBatch = (raw: PageItem[], visible: PageItem[], kept: PageItem[], limit: number, deps: ItemPageDependencies): number => {
    const verified = new Map(visible.map(item => [norm(item.Id), item])), added: PageItem[] = [];
    let consumed = 0;
    for (; consumed < raw.length && kept.length < limit; consumed++) {
        const key = norm(raw.at(consumed)!.Id), safe = verified.get(key);
        if (safe) { verified.delete(key); added.push(safe); kept.push(safe); }
    }
    acceptAll(deps, added);
    return consumed;
};

const checkVerifiedPass = (deps: ItemPageDependencies, scope: ActorScope, scan?: PageCapture, signal?: AbortSignal): boolean => {
    requireCurrentSession(signal);
    if (!deps.sessionLifetime.isActive(scope)) return false;
    if (scan && !deps.visibility.isCurrentRevision(scan)) throw new deps.VisibilityChangedError();
    return true;
};

/**
 * Scan paginated native items through client-side visibility verification when direct library filtering cannot apply.
 * @param deps Live visibility and session dependencies.
 * @param owner Query policy owner.
 * @param params Query parameters.
 * @param start Starting item offset.
 * @param limit Maximum number of items to collect.
 * @param scan Optional active visibility revision scan.
 * @param signal Optional cancellation signal.
 * @returns The filtered page envelope.
 */
async function pageFiltered(deps: ItemPageDependencies, owner: ItemPageOwner, params: PageQuery, start: number, limit: number,
    scan?: PageCapture, signal?: AbortSignal): Promise<ItemPage> {
    const scope = owner.scope(), kept: PageItem[] = [];
    let next = start;
    for (let pass = 0; pass < 6 && kept.length < limit; pass++) {
        const raw = await owner.query(Object.assign({}, params, { StartIndex: next, Limit: 100 }), null, true, signal);
        if (!checkVerifiedPass(deps, scope, scan, signal)) return emptyPage(start);
        const visible = await waitForSession(deps.visibility.verified(raw, scope), signal);
        if (!checkVerifiedPass(deps, scope, scan, signal)) return emptyPage(start);
        const consumed = filterBatch(raw, visible, kept, limit, deps);
        next += consumed;
        if (consumed < raw.length || raw.length < 100) {
            return { items: kept, next, done: consumed === raw.length && raw.length < 100, total: null };
        }
    }
    return { items: kept, next, done: false, total: null };
}

const parentItems = (deps: ItemPageDependencies, owner: ItemPageOwner, read: PageListRead, current: () => boolean,
    views: PageView[] | null, single: boolean, view: PageView): Promise<PageItem[]> => {
    if (!view || typeof view.Id !== 'string' || !view.Id.trim()) return Promise.resolve([]);
    const { scope, params, limit, scan, signal } = read, parent = view.Id;
    const currentParent = () => {
        if (!isCurrentQuery(deps, scope, signal)) return false;
        if (!current() || view.Id !== parent || (views && !views.includes(view)) || deps.visibility.hidden().includes(norm(parent))) {
            throw new deps.VisibilityChangedError();
        }
        return true;
    };
    const queryParent = () => {
        const requested = params.Ids ? String(params.Ids).split(',').length : 0;
        return owner.query(Object.assign({}, params, { ParentId: parent, StartIndex: single ? params.StartIndex || 0 : 0,
            Limit: single ? limit : Math.max((params.StartIndex || 0) + limit, requested) }), null, true, signal)
            .then(items => currentParent() ? items : []);
    };
    return waitForSession(owner.emptyParent(view, params, scope), signal).then(empty => empty || !currentParent() ? [] : queryParent()).catch((error: unknown) => {
        requireCurrentSession(signal);
        if (error instanceof deps.VisibilityChangedError) throw error;
        // A paged catalog may not publish if any visible parent failed.
        if (scan?.strictLibraryFailures) { scan.invalid = true; throw error; }
        read.failure = { error };
        return [];
    });
};

const explicitParents = async (deps: ItemPageDependencies, owner: ItemPageOwner, read: PageListRead): Promise<PageItem[]> => {
    const { visibility } = deps, { scope, params, libs, hidden, limit, signal } = read;
    const single = libs.length === 1 && !params.Ids;
    const { views, viewsAt, viewsGeneration } = visibility, hiddenKey = hidden.join(',');
    const current = () => isCurrentQuery(deps, scope, signal) && visibility.views === views && visibility.viewsGeneration === viewsGeneration &&
        visibility.hidden().join(',') === hiddenKey;
    if (views && !viewsAt) throw new deps.VisibilityChangedError();
    const lists = await deps.all(libs.map(view => parentItems(deps, owner, read, current, views, single, view)));
    if (!isCurrentQuery(deps, scope, signal)) return [];
    if (!current()) throw new deps.VisibilityChangedError();
    const merged = uniqueBy(([] as PageItem[]).concat(...lists), item => norm(item.Id));
    // Jellyfin may ignore ParentId when Ids is also supplied.
    const safe = params.Ids ? await waitForSession(visibility.verified(merged, scope), signal) : merged;
    if (!current()) throw new deps.VisibilityChangedError();
    if (!safe.length && read.failure) throw read.failure.error;
    acceptAll(deps, safe);
    return single ? safe : owner.sortMerged(safe, params.SortBy).slice(params.StartIndex || 0, (params.StartIndex || 0) + limit);
};

const initializeScan = (deps: ItemPageDependencies, scope: ActorScope, scan: PageScan, signature: string): ActiveScan => {
    if (!scan.scope) deps.visibility.captureRevision(scan, scope);
    if (!scan.seen) Object.assign(scan, { signature, rawStart: 0, consumed: 0, pending: [], seen: new Set(), done: false });
    return scan as ActiveScan;
};

const activeScan = (deps: ItemPageDependencies, scope: ActorScope, scan: PageScan, signal?: AbortSignal): boolean => {
    requireCurrentSession(signal);
    if (deps.visibility.isCurrentRevision(scan)) return true;
    scan.invalid = true;
    if (!deps.sessionLifetime.isActive(scope)) return false;
    throw new deps.VisibilityChangedError();
};

const filteredItems = async (deps: ItemPageDependencies, owner: ItemPageOwner, read: PageListRead): Promise<PageItem[]> => {
    const { scope, params, scan, limit, signal } = read;
    const want = Math.min(limit * 2 + 12, 100000), start = params.StartIndex || 0;
    const signatureParams = Object.assign({}, params);
    delete signatureParams.StartIndex;
    const signature = JSON.stringify(signatureParams), state = initializeScan(deps, scope, scan || {}, signature);
    if (!deps.visibility.isCurrentRevision(state) || state.signature !== signature || (scan && start !== state.consumed)) {
        state.invalid = true;
        throw new deps.VisibilityChangedError();
    }
    const needed = start - state.consumed + limit;
    for (let pass = 0; state.pending.length < needed && !state.done && pass < 10; pass++) {
        const raw = await owner.query(Object.assign({}, params, { StartIndex: state.rawStart, Limit: want }), state, true, signal);
        if (!activeScan(deps, scope, state, signal)) return [];
        const safe = await waitForSession(deps.visibility.verified(raw, scope), signal);
        if (!activeScan(deps, scope, state, signal)) return [];
        acceptAll(deps, safe);
        state.rawStart += raw.length;
        for (const item of safe) {
            const id = norm(item.Id);
            if (!state.seen.has(id)) { state.seen.add(id); state.pending.push(item); }
        }
        state.done = raw.length < want;
    }
    if (state.pending.length < needed && !state.done) console.debug('[Velvetfin] visible item scan reached ten pages');
    const skip = start - state.consumed;
    const result = state.pending.splice(0, skip + limit).slice(skip);
    state.consumed = start + result.length;
    return result;
};

const requiresParents = (deps: ItemPageDependencies, owner: ItemPageOwner, params: PageQuery, libs: PageView[], scan?: PageScan): boolean => {
    const nativeScan = scan && libs.length === 2 && owner.nativeScanSupported(params);
    return (libs.length <= 2 && (scan?.strictLibraryFailures || (!nativeScan && !scan?.mergeUnsupported))) || !!deps.visibility.unknown.size;
};

const requireMergeInputs = (owner: ItemPageOwner, params: PageQuery, libs: PageView[], scan?: PageScan): void => {
    if (scan?.merge && (!owner.mergeSupported(params, libs) || scan.merge.signature !== owner.mergeSignature(params))) {
        throw owner.mergeRestart('Item scan inputs changed');
    }
};

/**
 * Execute hidden-library scoped item reads inside the lazy Browse chunk once visibility settings require parent scoping.
 * @param deps Live visibility, session, and transport dependencies.
 * @param owner Query policy owner.
 * @param read Captured scope, query parameters, visible libraries, and abort signal.
 * @returns Verified items ordered and bounded as requested.
 */
async function scopedItems(deps: ItemPageDependencies, owner: ItemPageOwner, read: PageListRead): Promise<PageItem[]> {
    const { scope, params, scan, libs, limit, signal } = read, { visibility } = deps;
    if (scan?.serviceCatalog && serviceCatalogSupported(visibility, owner, params, libs)) {
        return owner.serviceCatalogPage(params, scan, libs, scope, signal);
    }
    if (scan?.servicePaging) throw new deps.VisibilityChangedError();
    requireMergeInputs(owner, params, libs, scan);
    if (scan && !scan.strictLibraryFailures && !scan.mergeUnsupported && owner.mergeSupported(params, libs)) {
        if (!scan.scope) visibility.captureRevision(scan, scope);
        const previous = scan.merge || null;
        const merged = await owner.mergePage(params, params.StartIndex || 0, limit, libs, previous, undefined, signal);
        if (!isCurrentQuery(deps, scope, signal)) return [];
        if (!visibility.isCurrentRevision(scan) || (scan.merge || null) !== previous) throw new deps.VisibilityChangedError();
        if (merged) {
            Object.assign(scan, { merge: merged.cursor, consumed: merged.next, rawStart: merged.cursor.rawStart, done: merged.done });
            acceptAll(deps, merged.items);
            return merged.items;
        }
        scan.mergeUnsupported = true;
    }
    return requiresParents(deps, owner, params, libs, scan) ? explicitParents(deps, owner, read) : filteredItems(deps, owner, read);
}

/**
 * Bind deferred Data page and verified filtered-page queries inside `browse.js`.
 * @param deps The live native transport, visibility and user-state dependencies.
 * @returns The lazy Data page and hidden-library query runners.
 */
export function createItemPageQueries(deps: ItemPageDependencies) {
    return {
        page(owner: ItemPageOwner, params: PageQuery, start: number, limit: number, cursor?: PageMergeCursor | null,
            current?: () => boolean, signal?: AbortSignal) {
            return readItemPage(deps, owner, params, start, limit, cursor, current, signal);
        },
        pageFiltered(owner: ItemPageOwner, params: PageQuery, start: number, limit: number, scan?: PageCapture, signal?: AbortSignal) {
            return pageFiltered(deps, owner, params, start, limit, scan, signal);
        },
        scopedItems(owner: ItemPageOwner, read: PageListRead) {
            return scopedItems(deps, owner, read);
        }
    };
}

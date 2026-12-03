import { loadChunk } from '../core/chunk-loader';
import { norm } from './collections';
import type {
    createItemPageQueries, ItemPage, PageCapture, PageItem, PageMergeCursor, PageQuery, PageScan, PageView
} from './item-query-page';
import type { ItemsEnvelope } from './item-request';
import { requireCurrentSession, waitForSession, type SessionLifetime } from '../session/lifetime';
import type { ActorScope } from '../storage/scope';

type Item = PageItem;
type View = PageView;
type Query = PageQuery;
export type Capture = PageCapture;
type MergeCursor = PageMergeCursor;
type Page = ItemPage;
type Scan = PageScan;
type ItemPageRunner = ReturnType<typeof createItemPageQueries>;
interface BrowsePageModule {
    createItemPageQueries?: typeof createItemPageQueries;
}
interface QueryOwner {
    scope(): ActorScope;
    base(params: Query): Query;
    query(params: Query, scan?: Capture | null, deferAccept?: boolean, signal?: AbortSignal): Promise<Item[]>;
    mergeSupported(params: Query, views: View[]): boolean;
    nativeQueryShape(params: Query): boolean;
    nativeScanSupported(params: Query): boolean;
    mergeSignature(params: Query): string;
    mergeRestart(message: string): Error;
    mergePage(params: Query, start: number, limit: number, views: View[], cursor: MergeCursor | null | undefined,
        current?: () => boolean, signal?: AbortSignal): Promise<(Page & { cursor: MergeCursor }) | null>;
    serviceCatalogPage(params: Query, scan: Scan, views: View[] | null, scope: ActorScope, signal?: AbortSignal): Promise<Item[]>;
    sortMerged(items: Item[], sort: unknown): Item[];
    emptyParent(view: View, params: Query, scope: ActorScope): Promise<boolean>;
    pageFiltered(params: Query, start: number, limit: number, scan?: Capture, signal?: AbortSignal): Promise<Page>;
}
interface QueryDependencies {
    sessionLifetime: SessionLifetime;
    visibility: {
        views: View[] | null;
        viewsAt: number;
        viewsGeneration: number;
        index: object | null;
        builtAt: number;
        unknown: ReadonlySet<string>;
        ready(): Promise<unknown>;
        settingsKnown(): boolean;
        retry(): void;
        hidden(): string[];
        visibleLibsFor(types: unknown): Promise<View[]>;
        verified(items: Item[], scope: ActorScope): Promise<Item[]>;
        captureRevision(scan: Capture, scope: ActorScope): void;
        isCurrentRevision(scan: Capture, ignoreViews?: boolean): boolean;
    };
    getJSON(this: void, path: 'Items', params: Query, signal?: AbortSignal, beforeSerialRead?: () => void): Promise<ItemsEnvelope>;
    all<T>(this: void, pending: Promise<T>[]): Promise<T[]>;
    accept(this: void, item: Item): void;
    flushPaint(this: void): void;
    VisibilityUnknownError: new () => Error;
    VisibilityChangedError: new () => Error;
}

const visibleId = (views: View[], id: Query['ParentId']): boolean => views.some(view => norm(view.Id) === norm(id));
const acceptAll = (deps: QueryDependencies, items: Item[]): void => items.forEach(item => deps.accept(item));

const isCurrentQuery = (deps: QueryDependencies, scope: ActorScope, signal?: AbortSignal, scan?: Capture | null): boolean => {
    requireCurrentSession(signal);
    return deps.sessionLifetime.isActive(scope) && (!scan || deps.visibility.isCurrentRevision(scan));
};

const query = async (deps: QueryDependencies, owner: QueryOwner, params: Query,
    scan?: Capture | null, deferAccept?: boolean, signal?: AbortSignal, beforeSerialRead?: () => void): Promise<Item[]> => {
    const scope = owner.scope();
    const res = await deps.getJSON('Items', owner.base(params), signal, beforeSerialRead);
    if (!isCurrentQuery(deps, scope, signal, scan)) return [];
    const items = (scan && !deferAccept && deps.visibility.hidden().length
        ? await waitForSession(deps.visibility.verified(res.Items as Item[], scope), signal) : res.Items) as Item[];
    if (!isCurrentQuery(deps, scope, signal, scan)) return [];
    if (!deferAccept) { acceptAll(deps, items); deps.flushPaint(); }
    return items;
};

const requireSettings = (deps: QueryDependencies, unscoped = false): void => {
    const { visibility } = deps;
    if (!visibility.settingsKnown() || visibility.unknown.has('*') || (unscoped && visibility.unknown.size)) {
        visibility.retry();
        throw new deps.VisibilityUnknownError();
    }
};

const directItems = async (deps: QueryDependencies, owner: QueryOwner, params: Query, scope: ActorScope, hidden: string[], signal?: AbortSignal, container?: boolean): Promise<Item[]> => {
    const { visibility } = deps;
    let directParent = false;
    if (visibility.unknown.size && params.ParentId && !container) {
        const visible = await waitForSession(visibility.visibleLibsFor(params.IncludeItemTypes), signal);
        if (!isCurrentQuery(deps, scope, signal) || !visibleId(visible, params.ParentId) || visibility.hidden().includes(norm(params.ParentId))) return [];
        directParent = true;
    }
    const scan = {};
    visibility.captureRevision(scan, scope);
    const raw = await owner.query(params, null, true, signal);
    if (!isCurrentQuery(deps, scope, signal)) return [];
    if (!visibility.isCurrentRevision(scan, !hidden.length)) throw new deps.VisibilityChangedError();
    const safe = hidden.length && (!directParent || params.Ids) ? await waitForSession(visibility.verified(raw, scope), signal) : raw;
    if (!isCurrentQuery(deps, scope, signal)) return [];
    if (!visibility.isCurrentRevision(scan, !hidden.length)) throw new deps.VisibilityChangedError();
    acceptAll(deps, safe);
    return safe;
};

const items = async (
    deps: QueryDependencies, owner: QueryOwner, params: Query, scan: Scan | undefined, signal: AbortSignal | undefined,
    resolvePageQueries: () => ItemPageRunner | null, ensurePageQueries: (signal?: AbortSignal) => Promise<ItemPageRunner>
): Promise<Item[]> => {
    requireCurrentSession(signal);
    const { visibility, sessionLifetime } = deps, scope = owner.scope(), limit = params.Limit || 24;
    await waitForSession(visibility.ready(), signal);
    if (!isCurrentQuery(deps, scope, signal)) return [];
    requireSettings(deps, scan?.container);
    if (scan?.scope && !visibility.isCurrentRevision(scan)) { scan.invalid = true; throw new deps.VisibilityChangedError(); }
    const hidden = visibility.hidden();
    if (!sessionLifetime.isActive(scope)) return [];
    if (params.ParentId && hidden.includes(norm(params.ParentId))) return [];
    if (!hidden.length && !params.ParentId && scan?.serviceCatalog) return owner.serviceCatalogPage({ ...params, Limit: limit }, scan, null, scope, signal);
    if (!hidden.length || params.ParentId) return directItems(deps, owner, params, scope, hidden, signal, scan?.container);
    const ready = resolvePageQueries();
    if (!ready) {
        await ensurePageQueries(signal);
        if (!isCurrentQuery(deps, scope, signal)) return [];
        return items(deps, owner, params, scan, signal, resolvePageQueries, ensurePageQueries);
    }
    await waitForSession(visibility.ready(), signal);
    if (!isCurrentQuery(deps, scope, signal)) return [];
    const libs = await waitForSession(visibility.visibleLibsFor(params.IncludeItemTypes), signal);
    if (!isCurrentQuery(deps, scope, signal) || !libs.length) return [];
    return ready.scopedItems(owner, { params, scope, limit, scan, libs, hidden, signal });
};

/**
 * Bind the native item queries to the existing Data controller's policy and state.
 * @param deps The live native transport, visibility and user-state dependencies.
 * @returns The existing Data item methods.
 */
export function createItemQueries(deps: QueryDependencies) {
    let mountedPageQueries: ItemPageRunner | null = null;
    const resolvePageQueries = (): ItemPageRunner | null => {
        if (!mountedPageQueries) {
            const preloaded = (window.__velvetfinChunks?.browse as BrowsePageModule | undefined)?.createItemPageQueries;
            if (typeof preloaded === 'function') mountedPageQueries = preloaded(deps);
        }
        return mountedPageQueries;
    };
    const ensurePageQueries = async (signal?: AbortSignal): Promise<ItemPageRunner> => {
        const ready = resolvePageQueries();
        if (ready) return ready;
        requireCurrentSession(signal);
        const mod = await waitForSession(loadChunk<BrowsePageModule>('browse.js', 'browse'), signal);
        requireCurrentSession(signal);
        mountedPageQueries ??= mod.createItemPageQueries!(deps);
        return mountedPageQueries;
    };
    return {
        query(this: QueryOwner, params: Query, scan?: Capture | null, deferAccept?: boolean, signal?: AbortSignal, beforeSerialRead?: () => void) { return query(deps, this, params, scan, deferAccept, signal, beforeSerialRead); },
        items(this: QueryOwner, params: Query, scan?: Scan, signal?: AbortSignal) { return items(deps, this, params, scan, signal, resolvePageQueries, ensurePageQueries); },
        page(this: QueryOwner, params: Query, start: number, limit: number, cursor?: MergeCursor | null, current?: () => boolean, signal?: AbortSignal): Promise<Page> {
            const ready = resolvePageQueries();
            if (ready) return ready.page(this, params, start, limit, cursor, current, signal);
            return ensurePageQueries(signal).then(mod => mod.page(this, params, start, limit, cursor, current, signal));
        },
        pageFiltered(this: QueryOwner, params: Query, start: number, limit: number, scan?: Capture, signal?: AbortSignal): Promise<Page> {
            const ready = resolvePageQueries();
            if (ready) return ready.pageFiltered(this, params, start, limit, scan, signal);
            return ensurePageQueries(signal).then(mod => mod.pageFiltered(this, params, start, limit, scan, signal));
        }
    };
}

import { norm } from './collections';
import type { ItemsEnvelope } from './item-request';
import type { createServiceInventory } from './service-inventory';
import { requireCurrentSession, type SessionLifetime } from '../session/lifetime';
import type { ActorScope } from '../storage/scope';
import type { VisibilityRevision } from '../visibility/readiness';

type CatalogItem = { Id?: string; DateCreated?: string };
type ServiceTitle = ReturnType<ReturnType<typeof createServiceInventory>['titleRecord']>;

interface CatalogView { Id: string }
interface CatalogQuery extends Record<string, unknown> { StartIndex?: number; Limit: number }
interface CatalogRow { item: CatalogItem; id: string; date: string }

interface ParentWindow {
    view: CatalogView;
    id: string;
    offset: number;
    total: number | null;
    rows: CatalogRow[];
    next: number;
    ids: Set<string>;
    lastDate: string | null;
}

interface ServicePaging {
    position: number;
    seen: Set<string>;
    parents: ParentWindow[];
}

interface CatalogScan {
    scope?: ActorScope;
    invalid?: boolean;
    strictLibraryFailures?: boolean;
    serviceCatalog?: boolean;
    servicePaging?: ServicePaging;
    directTotal?: number;
    rawStart?: number;
    done?: boolean;
}

interface CatalogOwner {
    scope(): ActorScope;
    base(query: CatalogQuery): CatalogQuery;
    mergeRestart(message: string): Error;
    items(query: CatalogQuery, scan: CatalogScan, signal?: AbortSignal): Promise<CatalogItem[]>;
}

interface CatalogDependencies {
    sessionLifetime: SessionLifetime;
    visibility: {
        views: CatalogView[] | null;
        hidden(): string[];
        captureRevision(scan: VisibilityRevision, scope: ActorScope): void;
        isCurrentRevision(scan: VisibilityRevision): boolean;
    };
    getJSON(this: void, path: 'Items', params: CatalogQuery, signal?: AbortSignal): Promise<ItemsEnvelope>;
    all<T>(this: void, pending: Promise<T>[]): Promise<T[]>;
    accept(this: void, item: CatalogItem): void;
    titleRecord(this: void, item: CatalogItem): ServiceTitle;
    VisibilityChangedError: new () => Error;
}

const WINDOW_SIZE = 1000;
const CATALOG_LIMIT = 100000;
const RAW_LIMIT = 1000000;
const LIMIT_ERROR = 'Streaming service metadata exceeds the supported scan limit';

const newParent = (view: CatalogView): ParentWindow =>
    ({ view, id: view.Id, offset: 0, total: null, rows: [], next: 0, ids: new Set(), lastDate: null });

const ownsParent = (visibility: CatalogDependencies['visibility'], parent: ParentWindow, view: CatalogView | undefined): boolean =>
    parent.view === view && parent.id === parent.view.Id && !!visibility.views?.includes(parent.view) &&
    !visibility.hidden().includes(norm(parent.id));

const pageGuard = (deps: CatalogDependencies, owner: CatalogOwner, scan: CatalogScan, scope: ActorScope,
    state: ServicePaging, views: CatalogView[], signal?: AbortSignal) => () => {
    requireCurrentSession(signal);
    if (!deps.visibility.isCurrentRevision(scan) || !deps.sessionLifetime.isActive(scope) ||
        !state.parents.every((parent, index) => ownsParent(deps.visibility, parent, views.at(index)))) {
        throw new deps.VisibilityChangedError();
    }
};

/**
 * Pad fractional UTC seconds so lexical comparison preserves native date order.
 * @param item The native catalog DTO.
 * @returns A sortable UTC key or the original non-UTC value.
 */
function dateKey(item: CatalogItem): string {
    const date = String(item.DateCreated || '');
    if (!date.endsWith('Z')) return date;
    const end = date.length - 1;
    let start = end;
    while (start > 0 && isDigit(date.charCodeAt(start - 1))) start--;
    if (start < end && date.charCodeAt(start - 1) === 46) return date.slice(0, end).padEnd(start + 7, '0') + 'Z';
    return date.slice(0, end) + '.0000000Z';
}

const isDigit = (code: number): boolean => code >= 48 && code <= 57;

const catalogRow = (owner: CatalogOwner, parent: ParentWindow, item: CatalogItem): CatalogRow => {
    const id = norm(item?.Id);
    if (!id || parent.ids.has(id)) throw owner.mergeRestart('Service catalog inventory repeated or omitted identifiers');
    const date = dateKey(item);
    if (parent.lastDate !== null && date > parent.lastDate) throw owner.mergeRestart('Service catalog source order changed');
    parent.ids.add(id);
    parent.lastDate = date;
    return { item, id, date };
};

const completeWindow = (parent: ParentWindow, response: ItemsEnvelope): response is ItemsEnvelope & { TotalRecordCount: number } => {
    const total = response.TotalRecordCount as number;
    return Number.isSafeInteger(total) && total >= 0 && total <= CATALOG_LIMIT &&
        (parent.total === null || parent.total === total) &&
        response.Items.length === Math.min(WINDOW_SIZE, total - parent.offset);
};

/**
 * Read the next native window for one still-owned visible library.
 * @param deps The native transport.
 * @param owner The live Data controller.
 * @param params The catalog query shared by all parents.
 * @param requireCurrent The scan ownership guard.
 * @param parent The parent being refilled.
 * @param signal The lifetime of this scan.
 */
async function refillParent(deps: CatalogDependencies, owner: CatalogOwner, params: CatalogQuery,
    requireCurrent: () => void, parent: ParentWindow, signal?: AbortSignal): Promise<void> {
    if (parent.next < parent.rows.length || parent.offset === parent.total) return;
    requireCurrent();
    const response = await deps.getJSON('Items', owner.base({
        ...params, ParentId: parent.id, StartIndex: parent.offset, Limit: WINDOW_SIZE, EnableTotalRecordCount: true
    }), signal);
    requireCurrent();
    if (!completeWindow(parent, response)) throw owner.mergeRestart('Service catalog inventory changed or was incomplete');
    parent.rows = response.Items.map(item => catalogRow(owner, parent, item as CatalogItem));
    parent.offset += parent.rows.length;
    parent.next = 0;
    parent.total = response.TotalRecordCount;
}

const nextParent = (parents: ParentWindow[]): ParentWindow | null => {
    let selected: ParentWindow | null = null;
    for (const parent of parents) {
        const head = parent.rows.at(parent.next);
        // Equal dates keep native order within each parent and the existing
        // visible-parent order between libraries.
        if (head && (!selected || head.date > selected.rows.at(selected.next)!.date)) selected = parent;
    }
    return selected;
};

/**
 * Merge bounded native parent windows for the strict service catalog.
 * @param deps Runtime transport, visibility and user-state publication.
 * @param owner The live Data controller.
 * @param params The selected catalog query and position.
 * @param scan The caller's existing scan.
 * @param views The authorized parent libraries in native view order.
 * @param scope The initiating account, client and server.
 * @param signal The lifetime of this scan.
 * @returns The next visible items in merged order.
 */
async function serviceCatalogPage(deps: CatalogDependencies, owner: CatalogOwner, params: CatalogQuery,
    scan: CatalogScan, views: CatalogView[], scope: ActorScope, signal?: AbortSignal): Promise<CatalogItem[]> {
    const start = params.StartIndex || 0, limit = params.Limit;
    if (!scan.scope) deps.visibility.captureRevision(scan, scope);
    const state = scan.servicePaging ||= { position: 0, seen: new Set(), parents: views.map(newParent) };
    const requireCurrent = pageGuard(deps, owner, scan, scope, state, views, signal);
    try {
        requireCurrent();
        if (state.position !== start) throw owner.mergeRestart('Service catalog position changed');
        const items: CatalogItem[] = [];
        while (items.length < limit) {
            const needing = state.parents.filter(parent => parent.next === parent.rows.length && parent.offset !== parent.total);
            if (needing.length) {
                await deps.all(needing.map(parent => refillParent(deps, owner, params, requireCurrent, parent, signal)));
                requireCurrent();
            }
            const selected = nextParent(state.parents);
            if (!selected) break;
            const { item, id } = selected.rows.at(selected.next++)!;
            if (state.seen.has(id)) continue;
            state.seen.add(id);
            items.push(item);
        }
        state.position += items.length;
        scan.rawStart = state.parents.reduce((sum, parent) => sum + parent.offset, 0);
        scan.done = state.parents.every(parent => parent.offset === parent.total && parent.next === parent.rows.length);
        items.forEach(item => deps.accept(item));
        return items;
    } catch (error) {
        scan.invalid = true;
        throw error;
    }
}

const catalogQuery = (start: number): CatalogQuery => ({
    Recursive: true, IncludeItemTypes: 'Movie,Series',
    Fields: 'Studios,Tags,Genres,OfficialRating,SortName,DateCreated,DateLastMediaAdded,PremiereDate,ProductionYear,CommunityRating',
    SortBy: 'DateCreated,SortName', SortOrder: 'Descending,Ascending', StartIndex: start, Limit: WINDOW_SIZE
});

const requireProgress = (scan: CatalogScan, count: number, previousRaw: number): void => {
    if (!count && (scan.rawStart || 0) <= previousRaw) throw new Error('Streaming service metadata scan could not advance');
    if ((scan.rawStart || 0) >= RAW_LIMIT && scan.done === false) throw new Error(LIMIT_ERROR);
};

/**
 * Read an unfiltered catalog window and use the initial total while its pages agree.
 * @param deps Runtime transport and item acceptance.
 * @param owner The current Data controller.
 * @param params The native catalog window.
 * @param scan The catalog scan that owns this window.
 * @param scope The initiating account and connection.
 * @param signal The catalog lifetime.
 * @returns The native items in their original order.
 */
async function unscopedServiceCatalogPage(deps: CatalogDependencies, owner: CatalogOwner, params: CatalogQuery,
    scan: CatalogScan, scope: ActorScope, signal?: AbortSignal): Promise<CatalogItem[]> {
    if (!scan.scope) deps.visibility.captureRevision(scan, scope);
    const start = params.StartIndex ?? 0;
    const response = await deps.getJSON('Items', owner.base({ ...params, EnableTotalRecordCount: start === 0 }), signal);
    requireCurrentSession(signal);
    if (!deps.sessionLifetime.isActive(scope)) return [];
    if (!deps.visibility.isCurrentRevision(scan)) throw new deps.VisibilityChangedError();
    const total = response.TotalRecordCount;
    if (start === 0 && typeof total === 'number' && Number.isSafeInteger(total) && total >= 0) scan.directTotal = total;
    const expected = scan.directTotal;
    if (expected !== undefined && start <= expected && response.Items.length === Math.min(params.Limit, expected - start)) {
        scan.done = start + response.Items.length === expected;
    } else {
        delete scan.directTotal;
        delete scan.done;
    }
    const items = response.Items as CatalogItem[];
    items.forEach(item => deps.accept(item));
    return items;
}

/**
 * Collect compact catalog records from the current actor's visible libraries.
 * @param deps Runtime visibility error and title projection.
 * @param owner The live Data controller.
 * @param scanState The optional scan shared with the caller.
 * @param signal The lifetime of this scan.
 * @returns Compact service titles.
 */
async function allServiceTitles(deps: CatalogDependencies, owner: CatalogOwner, scanState?: CatalogScan, signal?: AbortSignal): Promise<ServiceTitle[]> {
    const scope = owner.scope();
    const out: ServiceTitle[] = [], scan = scanState || {};
    scan.strictLibraryFailures = true;
    scan.serviceCatalog = true;
    let start = 0, attempts = 0;
    try {
        while (attempts++ < WINDOW_SIZE && start <= CATALOG_LIMIT) {
            const previousRaw = scan.rawStart || 0;
            const page = await owner.items(catalogQuery(start), scan, signal);
            requireCurrentSession(signal);
            if (!scan.scope) deps.visibility.captureRevision(scan, scope);
            if (!deps.sessionLifetime.isActive(scope)) return [];
            if (!deps.visibility.isCurrentRevision(scan)) throw new deps.VisibilityChangedError();
            if (start + page.length > CATALOG_LIMIT) throw new Error(LIMIT_ERROR);
            out.push(...page.map(item => deps.titleRecord(item)));
            // A filtered scan can exhaust its source while still holding visible titles.
            if ((scan.directTotal !== undefined && scan.done) || (page.length < WINDOW_SIZE && scan.done !== false)) return out;
            requireProgress(scan, page.length, previousRaw);
            start += page.length;
        }
        throw new Error(LIMIT_ERROR);
    } finally {
        delete scan.servicePaging;
        delete scan.directTotal;
        delete scan.serviceCatalog;
    }
}

/**
 * Create service catalog methods using the Data controller's existing scan API.
 * @param deps The live runtime dependencies.
 * @returns The native paging and compact title methods.
 */
export function createServiceCatalogLoaders(deps: CatalogDependencies) {
    return {
        serviceCatalogPage(this: CatalogOwner, params: CatalogQuery, scan: CatalogScan, views: CatalogView[] | null, scope: ActorScope, signal?: AbortSignal) {
            return views === null ? unscopedServiceCatalogPage(deps, this, params, scan, scope, signal) :
                serviceCatalogPage(deps, this, params, scan, views, scope, signal);
        },
        allServiceTitles(this: CatalogOwner, scanState?: CatalogScan, signal?: AbortSignal) {
            return allServiceTitles(deps, this, scanState, signal);
        }
    };
}

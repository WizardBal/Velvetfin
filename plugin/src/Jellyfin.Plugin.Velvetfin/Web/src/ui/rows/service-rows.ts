import { requireCurrentSession, waitForSession, type SessionLifetime } from '../../session/lifetime';
import type { ActorScope } from '../../storage/scope';
import type { VisibilityRevision } from '../../visibility/readiness';
import type { HomeRoot, HomeState, ServiceGroup, ServiceRefresh, ServiceRefreshResult } from './home-state';
import type { LazyController, LazyNode } from './lazy';

type Scan = VisibilityRevision;
interface ServicePreview<Item> extends ServiceGroup<Item> { count: number }
type ServiceRow = HTMLElement & LazyNode & {
    _track: HTMLElement;
    _queueSync(): void;
    _mqServiceDismiss?: () => void;
};
type ServiceRoot<Item> = HTMLElement & Pick<HomeRoot, '_mqHome'> & {
    _mqServiceRefresh?: ServiceRefresh<Item>;
};
interface ServiceOwner<Item> {
    generation: number;
    catalogCache?: { groups?: WeakSet<ServiceGroup<Item>[]>; at: number } | null;
    fingerprint(): string;
    catalog(): Promise<{ scan: Scan; at: number }>;
    groups(signal?: AbortSignal): Promise<ServiceGroup<Item>[]>;
    homeGroups<G extends { shows: Item[] }>(groups: G[]): G[];
    homeRoute(): string | null;
    title(group: ServiceGroup<Item>): string;
    countLabel(count: number): string;
    refreshRows(root: ServiceRoot<Item>): Promise<ServiceRefreshResult<Item>>;
}
interface ServiceRowDependencies<Item> {
    data: {
        scope(): ActorScope;
        sessionLifetime: SessionLifetime;
    };
    visibility: {
        hidden(): string[];
        viewsGeneration?: number;
        captureRevision(scan: Scan, actor: ActorScope): void;
        isCurrentRevision(scan: Scan): boolean;
    };
    home(): { state(root: ServiceRoot<Item> | null): HomeState };
    browse(): { urlKey(): string | null; isOpenIn(root: Element | null): boolean };
    services(): ServiceOwner<Item>;
    lazy: Pick<LazyController, 'forget' | 'observe'>;
    VisibilityChangedError: new () => Error;
    releaseTracks(root: HTMLElement): void;
    buildRow(key: string, kind: string, title: string, count: string, browseKey: string): ServiceRow;
    moreCard(browseKey: string, title: string, count: string): HTMLElement;
    cardsFor(items: Item[], kind: string): HTMLElement[];
    renderPanel(placeholder: HTMLElement, groups: ServicePreview<Item>[], style: string): void;
}
interface RowRender<Item> {
    actor: ActorScope;
    scan: Scan;
    generation: number;
    homeRoot: ServiceRoot<Item> | null;
    homeState: HomeState;
    fingerprint: string;
    renderSeq: number;
    route: string | null;
}

const ROW_PREVIEW_LIMIT = 24;
const PANEL_PREVIEW_LIMIT = 250;
const PREVIEW_LIFETIME = 300000;

/**
 * Read a fresh catalog before groups can reuse an expired entry.
 * @param owner The live Services receiver.
 * @param actor The actor who requested the rows.
 * @param deps The runtime's existing Services collaborators.
 * @param signal The Home view's lifetime.
 * @returns The refreshed catalog evidence and groups.
 */
async function readFreshGroups<Item>(owner: ServiceOwner<Item>, actor: ActorScope,
    deps: ServiceRowDependencies<Item>, signal?: AbortSignal): Promise<ServiceRefreshResult<Item>> {
    requireCurrentSession(signal);
    const catalog = await waitForSession(owner.catalog(), signal);
    requireCurrentSession(signal);
    const groups = await owner.groups(signal);
    requireCurrentSession(signal);
    if (!deps.data.sessionLifetime.isActive(actor) || !deps.visibility.isCurrentRevision(catalog.scan)) throw new deps.VisibilityChangedError();
    return { groups, scan: catalog.scan, at: catalog.at };
}

/**
 * Share one catalog refresh for the same Home, actor, and visibility generation.
 * @param owner The live Services receiver.
 * @param root The mounted Home or an independent service row.
 * @param deps The runtime's existing Services collaborators.
 * @returns The currently owned refresh promise.
 */
function refreshServiceRows<Item>(owner: ServiceOwner<Item>, root: ServiceRoot<Item>, deps: ServiceRowDependencies<Item>): Promise<ServiceRefreshResult<Item>> {
    const actor = deps.data.scope(), hidden = deps.visibility.hidden().join(','), fingerprint = owner.fingerprint();
    const state = deps.home().state(root), generation = owner.generation, seq = state.seq, prior = root._mqServiceRefresh;
    if (prior && deps.data.sessionLifetime.isActive(prior.actor) && prior.hidden === hidden && prior.fingerprint === fingerprint &&
        prior.generation === generation && prior.seq === seq) return prior.promise;
    const promise = readFreshGroups(owner, actor, deps, state.lifetime?.signal).finally(() => {
        if (root._mqServiceRefresh === request) delete root._mqServiceRefresh;
    });
    const request = { actor, hidden, fingerprint, generation, seq, promise };
    root._mqServiceRefresh = request;
    return promise;
}

/**
 * Check whether the mounted row still owns its snapshot and can receive a fresh one.
 * @param row The mounted service row.
 * @param render The Home render that created it.
 * @param deps The runtime's existing Services collaborators.
 * @returns Whether the row's ownership is still current.
 */
function ownsServiceRow<Item>(row: ServiceRow, render: RowRender<Item>, deps: ServiceRowDependencies<Item>): boolean {
    return row.isConnected && deps.data.sessionLifetime.isActive(render.actor) && render.scan.hidden === deps.visibility.hidden().join(',') &&
        render.fingerprint === deps.services().fingerprint() && !!render.route &&
        (!render.homeRoot || render.homeRoot._mqHome === render.homeState) && render.renderSeq === render.homeState.seq;
}

/**
 * Update a refreshed service row's header count and return its remaining preview slice.
 * @param deps The live Services row collaborators.
 * @param row The mounted service row.
 * @param more The row's See all card.
 * @param groups The refreshed unfiltered service groups.
 * @param key The service key owned by this row.
 * @returns The updated preview slice, or null when no titles remain for Home.
 */
function refreshRowCounts<Item>(deps: ServiceRowDependencies<Item>, row: ServiceRow, more: HTMLElement,
    groups: ServiceGroup<Item>[], key: string): Item[] | null {
    const fresh = deps.services().homeGroups(groups).find(item => item.key === key);
    if (!fresh || !fresh.shows.length) return null;
    const count = deps.services().countLabel(fresh.shows.length);
    row.querySelector('.mqh-row-sub')!.textContent = count;
    more.querySelector('.mqh-more-count')!.textContent = count;
    return fresh.shows.slice(0, ROW_PREVIEW_LIMIT);
}

/**
 * Build one service row that loads its bounded preview on focus or intersection.
 * @param group The bounded group snapshot and full count.
 * @param previewAt The timestamp of the catalog that owns the snapshot.
 * @param render The Home render that created the rows.
 * @param deps The runtime's existing Services collaborators.
 * @returns The row and its pending loader.
 */
function buildServiceRow<Item>(group: ServicePreview<Item>, previewAt: number, render: RowRender<Item>, deps: ServiceRowDependencies<Item>): ServiceRow {
    const key = group.key, title = deps.services().title(group), count = deps.services().countLabel(group.count), browseKey = 'service:' + key;
    const row = deps.buildRow('svc-' + key, 'landscape', title, count, browseKey);
    row.classList.add('mqh-service-row');
    if (group.description) row.querySelector('.mqh-row-link')!.setAttribute('title', group.description);
    const more = deps.moreCard(browseKey, title, count);
    row._track.append(more);
    let preview: Item[] | null = group.shows, created = previewAt, pending: Promise<ServiceRefreshResult<Item>> | null = null, disposed = false;
    const release = () => {
        deps.lazy.forget(row);
        row.removeEventListener('focusin', load);
        row._load = null; preview = null; pending = null; disposed = true;
    };
    const refresh = () => {
        preview = null;
        const startGen = deps.services().generation;
        const request = pending = deps.services().refreshRows(row.closest<ServiceRoot<Item>>('.mqh-root') || row);
        void request.then(result => {
            if (disposed || pending !== request) return;
            pending = null;
            if (!ownsServiceRow(row, render, deps)) { release(); return; }
            if (startGen !== deps.services().generation || !deps.visibility.isCurrentRevision(result.scan)) return;
            const updated = refreshRowCounts(deps, row, more, result.groups, key);
            if (!updated) { release(); deps.releaseTracks(row); row.remove(); return; }
            preview = updated;
            created = result.at;
            Object.assign(render.scan, result.scan);
            render.generation = startGen;
            load();
        }).catch(() => {
            if (disposed || pending !== request) return;
            pending = null;
            if (!ownsServiceRow(row, render, deps)) { release(); return; }
            row.querySelector('.mqh-row-sub')!.textContent = "Couldn't refresh titles. Focus this row to retry.";
        });
    };
    const load = () => {
        if (disposed || pending) return;
        // An offscreen row belongs to the Home route where it first appears.
        if (!render.route) render.route = deps.services().homeRoute();
        if (!render.route) return;
        const expired = Date.now() < created || Date.now() - created >= PREVIEW_LIFETIME;
        const stale = expired || !deps.visibility.isCurrentRevision(render.scan) || render.generation !== deps.services().generation;
        if (!ownsServiceRow(row, render, deps)) { release(); return; }
        // Keep the pending preview while Browse or another route covers this Home.
        if (render.route !== deps.services().homeRoute() || deps.browse().urlKey() || deps.browse().isOpenIn(row.closest('.mqh-root'))) return;
        if (stale) { refresh(); return; }
        const items = preview!;
        release();
        // Keep the mounted header and See all controls, including their focus.
        deps.cardsFor(items, 'landscape').forEach(card => { row._track.insertBefore(card, more); });
        row._queueSync();
    };
    row._load = load;
    row._mqServiceDismiss = release;
    row.addEventListener('focusin', load);
    return row;
}

/**
 * Replace the service slot with lazy rows registered after their DOM is connected.
 * @param owner The live Services receiver.
 * @param placeholder The slot being replaced.
 * @param groups The bounded service previews.
 * @param previewAt The catalog's creation time.
 * @param deps The runtime's existing Services collaborators.
 */
function mountServiceRows<Item>(owner: ServiceOwner<Item>, placeholder: HTMLElement, groups: ServicePreview<Item>[],
    previewAt: number, deps: ServiceRowDependencies<Item>): void {
    const fragment = document.createDocumentFragment();
    const actor = deps.data.scope(), scan: Scan = {}, generation = owner.generation;
    const homeRoot = placeholder.closest<ServiceRoot<Item>>('.mqh-root'), homeState = deps.home().state(homeRoot);
    const render = { actor, scan, generation, homeRoot, homeState, fingerprint: owner.fingerprint(), renderSeq: homeState.seq, route: owner.homeRoute() };
    deps.visibility.captureRevision(scan, actor);
    const rows = groups.map(group => {
        const row = buildServiceRow(group, previewAt, render, deps);
        fragment.append(row);
        row._queueSync();
        return row;
    });
    placeholder.replaceWith(fragment);
    rows.forEach(row => { deps.lazy.observe(row); });
}

/**
 * Bind service rendering and lazy refresh to the existing Services receiver.
 * @param deps The runtime's existing Services collaborators.
 * @returns The methods used by Services and Home.
 */
export function createServiceRows<Item>(deps: ServiceRowDependencies<Item>) {
    return {
        resumeRows(root: ServiceRoot<Item> | null) {
            if (!root?.isConnected) return;
            root.querySelectorAll<ServiceRow>('.mqh-service-row').forEach(row => { if (row._load) deps.lazy.observe(row); });
            root._mqHome?.drainRows?.();
        },
        refreshRows(this: ServiceOwner<Item>, root: ServiceRoot<Item>) { return refreshServiceRows(this, root, deps); },
        render(this: ServiceOwner<Item>, placeholder: HTMLElement, groups: ServiceGroup<Item>[], style: string) {
            if (!placeholder.isConnected) return;
            deps.releaseTracks(placeholder);
            if (!groups.length || style === 'off') { placeholder.remove(); return; }
            const catalog = this.catalogCache;
            const previewAt = catalog?.groups?.has(groups) ? catalog.at : Date.now();
            // Mounted controls retain previews; See all reads the full expiring catalog.
            const limit = style === 'rows' ? ROW_PREVIEW_LIMIT : PANEL_PREVIEW_LIMIT;
            const previews = groups.map(group => ({
                key: group.key, name: group.name, description: group.description, count: group.shows.length, shows: group.shows.slice(0, limit)
            }));
            if (style === 'rows') mountServiceRows(this, placeholder, previews, previewAt, deps);
            else deps.renderPanel(placeholder, previews, style);
        }
    };
}

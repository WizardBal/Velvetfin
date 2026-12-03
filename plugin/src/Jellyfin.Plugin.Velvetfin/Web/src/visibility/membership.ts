import type { ScheduleDeadline } from '../core/scheduler';
import { norm } from '../data/collections';
import type { ItemsEnvelope } from '../data/item-request';
import { createViewLifetime, type SessionLifetime } from '../session/lifetime';
import type { ActorScope } from '../storage/scope';
import { compactMembership } from './compact-membership';
import { hasFreshLibraryViews, type LibraryView } from './library-views';

type TitleId = Exclude<Parameters<typeof norm>[0], undefined>;
type AllowedIds = Set<string> | NonNullable<ReturnType<typeof compactMembership>>;
interface MembershipItem { Id?: TitleId; Type?: string; SeriesId?: TitleId }
type InventoryRow = { Id?: unknown } | null | undefined;
interface MembershipIdentity { generation: number; hidden: string; key: string; views: LibraryView[] | null; scope: ActorScope }
interface MembershipStart { startedAt: number }
interface MembershipEntry extends MembershipIdentity { startedAt: number; expires: number; allowed: AllowedIds }
interface MembershipRequest extends MembershipIdentity {
    startedAt: number;
    lifetime: AbortController;
    promise: Promise<AllowedIds> | null;
}
interface MembershipExpiry { scope: ActorScope; generation: number; hidden: string; deadline: number; cancel(): void }

interface MembershipOwner {
    views: LibraryView[] | null;
    viewsAt: number;
    viewsFor: ActorScope['uid'];
    viewsOwner: ActorScope['client'];
    viewsServer: ActorScope['server'];
    viewsGeneration: number;
    builtAt: number;
    membershipCache: MembershipEntry | null;
    membershipPending: MembershipRequest | null;
    membershipExpiry: MembershipExpiry | null;
    unknown: Set<string>;
    settingsKnown(): boolean;
    hidden(): string[];
    retry(): void;
    feedViews(): Promise<LibraryView[]>;
    cancelMembershipRead(): void;
    clearMembershipExpiry(): void;
    scheduleMembershipExpiry(scope: ActorScope, generation: number, hidden: string, startedAt: number): void;
    concealNow(): boolean;
}

interface MembershipDependencies {
    sessionLifetime: SessionLifetime;
    getJSON(path: 'Items', params: Record<string, unknown>, signal?: AbortSignal): Promise<ItemsEnvelope>;
    all(pending: Promise<void>[]): Promise<void[]>;
    clearEmptyParents(): void;
    invalidateServices(): void;
    home(): { invalidateVisibility(): void; refreshAll(): void };
    VisibilityUnknownError: new () => Error;
    VisibilityChangedError: new () => Error;
}

interface MembershipScan {
    request: MembershipRequest;
    views: LibraryView[];
    current(): boolean;
    deps: MembershipDependencies;
}

const MEMBERSHIP_LIFETIME = 300000;
const MEMBERSHIP_PAGE_SIZE = 5000;

const titleId = (item: MembershipItem): string =>
    norm((item.Type === 'Episode' || item.Type === 'Season') && item.SeriesId ? item.SeriesId : item.Id);

const viewKey = (views: LibraryView[]): string => JSON.stringify(views.map(view => [view.Id, view.CollectionType || '']));

const matchingMembership = (entry: MembershipIdentity, current: MembershipIdentity, sessionLifetime: SessionLifetime): boolean =>
    entry.generation === current.generation && entry.hidden === current.hidden && entry.key === current.key &&
    entry.views === current.views && sessionLifetime.isActive(entry.scope);

/**
 * Reject a result that crossed the deadline measured from request start.
 * @param snapshot The inventory or still-pending request.
 * @param deps The runtime error identity.
 */
function requireFresh(snapshot: MembershipStart, deps: MembershipDependencies): void {
    const now = Date.now();
    if (now < snapshot.startedAt || now >= snapshot.startedAt + MEMBERSHIP_LIFETIME) throw new deps.VisibilityUnknownError();
}

/**
 * Reject stale view or actor ownership before checking the original deadline.
 * @param scan The pending inventory and captured ownership checks.
 */
function requireCurrent(scan: MembershipScan): void {
    if (scan.request.lifetime.signal.aborted || !scan.current()) throw new scan.deps.VisibilityChangedError();
    requireFresh(scan.request, scan.deps);
}

/**
 * Add only normalized, unique IDs from a native parent page.
 * @param items The native page.
 * @param libraryIds The parent-specific IDs already verified.
 * @param deps The runtime error identity.
 */
function collectPage(items: ItemsEnvelope['Items'], libraryIds: Set<string>, deps: MembershipDependencies): void {
    if (items.length > MEMBERSHIP_PAGE_SIZE) throw new deps.VisibilityUnknownError();
    (items as InventoryRow[]).forEach(item => {
        if (!item || typeof item.Id !== 'string' || !item.Id.trim()) throw new deps.VisibilityUnknownError();
        const id = norm(item.Id);
        if (!id || id.length > 128 || !/^[a-z\d_]+$/i.test(id) || libraryIds.has(id)) throw new deps.VisibilityUnknownError();
        libraryIds.add(id);
    });
}

/**
 * Enumerate the visible parent itself; Jellyfin 12.2 ignores ParentId with Ids.
 * @param view The visible native parent.
 * @param scan The captured inventory owner.
 * @param allowed The exact union of all fully verified libraries.
 */
async function readParentMembership(view: LibraryView, scan: MembershipScan, allowed: Set<string>): Promise<void> {
    const { deps, request } = scan;
    let start = 0, total: number | null = null;
    const libraryIds = new Set<string>();
    for (;;) {
        requireCurrent(scan);
        const result = await deps.getJSON('Items', { userId: request.scope.uid, ParentId: view.Id, Recursive: true,
            IncludeItemTypes: 'Movie,Series,Video,MusicVideo', Fields: '', EnableImages: false, EnableUserData: false,
            EnableTotalRecordCount: true, StartIndex: start, Limit: MEMBERSHIP_PAGE_SIZE }, request.lifetime.signal);
        requireCurrent(scan);
        const count = result.TotalRecordCount as number;
        if (!Number.isSafeInteger(count) || count < 0) throw new deps.VisibilityUnknownError();
        if (total !== null && total !== count) throw new deps.VisibilityChangedError();
        total = count;
        collectPage(result.Items, libraryIds, deps);
        start += result.Items.length;
        if (start > total) throw new deps.VisibilityUnknownError();
        if (start === total) {
            if (libraryIds.size !== total) throw new deps.VisibilityUnknownError();
            libraryIds.forEach(id => { allowed.add(id); });
            break;
        }
        if (!result.Items.length || result.Items.length < MEMBERSHIP_PAGE_SIZE) throw new deps.VisibilityUnknownError();
    }
}

/**
 * Enumerate every visible parent and publish only a fresh, fully owned inventory.
 * @param owner The live visibility controller.
 * @param scan The current request, views and ownership guard.
 * @returns The exact membership set, packed when retained at large sizes.
 */
async function buildMembership(owner: MembershipOwner, scan: MembershipScan): Promise<AllowedIds> {
    const { request } = scan;
    const allowed = new Set<string>();
    await scan.deps.all(scan.views.map(view => readParentMembership(view, scan, allowed)));
    requireCurrent(scan);
    // Large inventories retain only an exact packed representation. Overflow or
    // allocation failure still allows complete verification without retention.
    let snapshot: AllowedIds | null = allowed;
    if (allowed.size > 100000) {
        snapshot = null;
        try { snapshot = compactMembership(allowed); }
        catch (error) { if (!(error instanceof RangeError)) throw error; }
    }
    requireCurrent(scan);
    const { scope, generation, hidden, key, views, startedAt } = request;
    owner.scheduleMembershipExpiry(scope, generation, hidden, startedAt);
    if (snapshot) owner.membershipCache = { generation, hidden, key, views, scope, startedAt,
        expires: startedAt + MEMBERSHIP_LIFETIME, allowed: snapshot };
    requireFresh(request, scan.deps);
    // The pending promise retains only the result, including for packed inventories.
    return snapshot || allowed;
}

const needsInventory = (owner: MembershipOwner, items: unknown[], deps: MembershipDependencies): boolean => {
    if (!owner.settingsKnown() || owner.unknown.has('*')) { owner.retry(); throw new deps.VisibilityUnknownError(); }
    return !!(items.length && owner.hidden().length);
};

const visibleMembershipItems = <T extends MembershipItem | null | undefined>(items: T[], allowed: AllowedIds): T[] =>
    items.filter(item => item && allowed.has(titleId(item)));

/**
 * Verify each returned item against the current visible libraries, matching episodes through their series.
 * @param owner The live visibility controller.
 * @param deps The existing actor, native requests and errors.
 * @param list The candidate titles.
 * @param scope The request actor captured before loading the titles.
 * @returns The verified visible titles in their original order.
 */
async function verifyMembership<T extends MembershipItem | null | undefined>(owner: MembershipOwner, deps: MembershipDependencies,
    list: T[] | null | undefined, scope: ActorScope | null | undefined): Promise<T[]> {
    const items = list || [];
    if (!scope || !deps.sessionLifetime.isActive(scope)) throw new deps.VisibilityChangedError();
    if (!needsInventory(owner, items, deps)) return items;
    const generation = owner.viewsGeneration, hiddenIds = owner.hidden(), hidden = hiddenIds.join(',');
    const included = (view: LibraryView) => hiddenIds.indexOf(norm(view.Id)) === -1 && (!view.CollectionType ||
        ['movies', 'tvshows', 'homevideos', 'musicvideos', 'mixed'].indexOf(view.CollectionType) !== -1);
    const currentViewKey = () => viewKey((owner.views || []).filter(included));
    const previous = owner.membershipPending, freshViews = hasFreshLibraryViews(owner, scope);
    // Callers of an expired inventory must fail before starting another native read.
    if (!freshViews && previous && !previous.lifetime.signal.aborted && matchingMembership(previous, {
        generation, hidden, views: owner.views, scope, key: currentViewKey()
    }, deps.sessionLifetime)) requireFresh(previous, deps);
    const allViews = freshViews ? owner.views : await owner.feedViews();
    const viewOwner = owner.views;
    const views = allViews.filter(included), key = viewKey(views);
    const current = () => deps.sessionLifetime.isActive(scope) && generation === owner.viewsGeneration && hidden === owner.hidden().join(',') &&
        owner.views === viewOwner && key === currentViewKey();
    if (!current()) throw new deps.VisibilityChangedError();
    const cached = owner.membershipCache, identity = { generation, hidden, key, views: viewOwner, scope };
    if (cached && matchingMembership(cached, identity, deps.sessionLifetime) && Date.now() >= cached.startedAt && Date.now() < cached.expires) {
        const filtered = visibleMembershipItems(items, cached.allowed);
        requireFresh(cached, deps);
        return filtered;
    }
    owner.membershipCache = null;
    let pending = owner.membershipPending;
    if (!pending || pending.lifetime.signal.aborted || !matchingMembership(pending, identity, deps.sessionLifetime)) {
        owner.cancelMembershipRead();
        const lifetime = createViewLifetime(deps.sessionLifetime.adopt(scope).signal);
        const request: MembershipRequest = { ...identity, startedAt: Date.now(), lifetime, promise: null };
        request.promise = buildMembership(owner, { request, views, current, deps }).catch(error => {
            if (lifetime.signal.aborted) throw new deps.VisibilityChangedError();
            throw error;
        }).finally(() => {
            lifetime.abort();
            if (owner.membershipPending === request) owner.membershipPending = null;
        });
        pending = owner.membershipPending = request;
    }
    requireFresh(pending, deps);
    const allowed = await pending.promise!;
    if (!current()) throw new deps.VisibilityChangedError();
    requireFresh(pending, deps);
    const filtered = visibleMembershipItems(items, allowed);
    requireFresh(pending, deps);
    return filtered;
}

/**
 * Release the snapshot owned by the current expiry job before refreshing visible data.
 * @param owner The live visibility controller.
 * @param expiry The current job's captured scope and visibility generation.
 * @param deps The existing invalidation dependencies.
 */
function expireMembership(owner: MembershipOwner, expiry: MembershipExpiry, deps: MembershipDependencies): void {
    owner.membershipExpiry = null;
    const { scope, generation, hidden } = expiry;
    if (!deps.sessionLifetime.isActive(scope) || owner.viewsGeneration !== generation || owner.hidden().join(',') !== hidden) return;
    owner.viewsGeneration++;
    owner.viewsAt = 0;
    owner.builtAt = 0;
    owner.cancelMembershipRead();
    owner.membershipCache = null;
    deps.clearEmptyParents();
    deps.invalidateServices();
    // Decision 13 limits inventory retention without replacing a visible Home.
    if (owner.concealNow()) {
        const home = deps.home();
        home.invalidateVisibility();
        home.refreshAll();
    }
}

/**
 * Bind exact visibility verification and expiry to the current runtime owners.
 * @param deps The existing runtime dependencies and error classes.
 * @returns The methods installed on the live visibility controller.
 */
export function createVisibilityMembership(deps: MembershipDependencies) {
    let scheduleDeadline: ScheduleDeadline;
    return {
        bindMembershipClock(schedule: ScheduleDeadline) {
            scheduleDeadline = schedule;
        },
        cancelMembershipRead(this: MembershipOwner) {
            this.membershipPending?.lifetime.abort();
            this.membershipPending = null;
        },
        clearMembershipExpiry(this: MembershipOwner) {
            this.membershipExpiry?.cancel();
            this.membershipExpiry = null;
        },
        scheduleMembershipExpiry(this: MembershipOwner, scope: ActorScope, generation: number, hidden: string, startedAt: number) {
            const deadline = startedAt + MEMBERSHIP_LIFETIME, prior = this.membershipExpiry;
            if (prior && deps.sessionLifetime.isActive(prior.scope) && prior.generation === generation && prior.hidden === hidden && prior.deadline <= deadline) return;
            this.clearMembershipExpiry();
            const expiry: MembershipExpiry = {
                scope, generation, hidden, deadline,
                cancel: scheduleDeadline(Math.max(0, deadline - Date.now()), () => expireMembership(this, expiry, deps))
            };
            this.membershipExpiry = expiry;
        },
        verified<T extends MembershipItem | null | undefined>(this: MembershipOwner, list: T[] | null | undefined, scope: ActorScope | null | undefined) {
            return verifyMembership(this, deps, list, scope);
        }
    };
}

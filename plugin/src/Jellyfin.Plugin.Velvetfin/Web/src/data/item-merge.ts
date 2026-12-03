import { loadChunk } from '../core/chunk-loader';
import { norm } from './collections';
import { requireCurrentSession, waitForSession } from '../session/lifetime';
import type {
    createItemMergePage, MergeCursor, MergePage, MergePageDependencies, MergePageOwner, MergeParentView, MergeQuery
} from './item-merge-page';

type CatalogVisibility = Pick<MergePageDependencies['visibility'], 'unknown'>;
type CatalogOwner = Pick<MergePageOwner, 'nativeQueryShape'>;
type MergePageRunner = ReturnType<typeof createItemMergePage>;

interface BrowseMergeModule {
    createItemMergePage?: typeof createItemMergePage;
}

const GUID = /^[a-f\d]{32}$/i;
const NATIVE_QUERY_KEYS = new Set(['Recursive', 'IncludeItemTypes', 'Fields', 'EnableImages', 'EnableUserData',
    'EnableImageTypes', 'ImageTypeLimit', 'EnableTotalRecordCount', 'SortBy', 'SortOrder', 'Limit', 'StartIndex']);
const TITLE_TYPES = new Set<unknown>(['Movie', 'Series', 'Movie,Series']);
const COMPOUND_SORTS = new Set<unknown>(['DateCreated,SortName', 'DateLastContentAdded,SortName', 'PremiereDate,SortName',
    'CommunityRating,SortName', 'DatePlayed,SortName']);

const mergeSignature = (params: MergeQuery): string => JSON.stringify(Object.keys(params)
    .filter(key => key !== 'StartIndex' && key !== 'Limit').sort((left, right) => Number(left > right) - Number(left < right)).map(key => [key, Reflect.get(params, key)]));

const nativeQueryShape = (params: MergeQuery): boolean => TITLE_TYPES.has(params.IncludeItemTypes) &&
    (params.Recursive === true || params.Recursive === 'true') && Object.keys(params).every(key => NATIVE_QUERY_KEYS.has(key));

/**
 * Check whether the native filtered scan can retain the requested order.
 * @param owner The existing Data query policy.
 * @param params The unscoped native query.
 * @returns Whether the scan supports this order.
 */
function nativeScanSupported(owner: MergePageOwner, params: MergeQuery): boolean {
    if (!owner.nativeQueryShape(params)) return false;
    const sort = String(params.SortBy as string || ''), orders = String(params.SortOrder as string || '').split(',');
    return /^(SortName|(DateCreated|DateLastContentAdded|PremiereDate|CommunityRating|DatePlayed)(,SortName)?)$/.test(sort) &&
        orders.length === sort.split(',').length && orders.every(order => order === 'Ascending' || order === 'Descending');
}

const mergeBase = (visibility: CatalogVisibility, owner: CatalogOwner, params: MergeQuery, libs: readonly { Id?: string }[]): boolean =>
    !visibility.unknown.size && owner.nativeQueryShape(params) &&
    libs.every(view => view && GUID.test(norm(view.Id))) && new Set(libs.map(view => norm(view.Id))).size === libs.length;

const mergeSupported = (visibility: MergePageDependencies['visibility'], owner: MergePageOwner, params: MergeQuery, libs: MergeParentView[]): boolean =>
    // These twelve orders passed the native 12.0–12.4 exact-tie fixture.
    (params.SortBy === 'SortName'
        ? params.SortOrder === 'Ascending' || params.SortOrder === 'Descending'
        : COMPOUND_SORTS.has(params.SortBy) && (params.SortOrder === 'Ascending,Ascending' || params.SortOrder === 'Descending,Ascending')) &&
    libs.length === 2 && mergeBase(visibility, owner, params, libs);

const mergeRestart = (message: string): Error & { restartPaging: true } => Object.assign(new Error(message), { restartPaging: true as const });

/**
 * Create the bounded merge and eligibility methods for Data while deferring multi-library paging to `browse.js`.
 * @param deps The live transport, membership and history dependencies.
 * @returns The native query and continuation methods.
 */
export function createItemMerge(deps: MergePageDependencies) {
    let mountedPage: MergePageRunner | null = null;
    const resolvePage = (): MergePageRunner | null => {
        if (!mountedPage) {
            const preloaded = (window.__velvetfinChunks?.browse as BrowseMergeModule | undefined)?.createItemMergePage;
            if (typeof preloaded === 'function') mountedPage = preloaded(deps);
        }
        return mountedPage;
    };
    const ensurePage = async (signal?: AbortSignal): Promise<MergePageRunner> => {
        const ready = resolvePage();
        if (ready) return ready;
        requireCurrentSession(signal);
        const mod = await waitForSession(loadChunk<BrowseMergeModule>('browse.js', 'browse'), signal);
        requireCurrentSession(signal);
        mountedPage ??= mod.createItemMergePage!(deps);
        return mountedPage;
    };
    return {
        mergeSignature,
        nativeQueryShape,
        nativeScanSupported(this: MergePageOwner, params: MergeQuery) { return nativeScanSupported(this, params); },
        mergeSupported(this: MergePageOwner, params: MergeQuery, libs: MergeParentView[]) { return mergeSupported(deps.visibility, this, params, libs); },
        mergeRestart,
        mergePage(this: MergePageOwner, params: MergeQuery, start: number, limit: number, libs: MergeParentView[],
            previous?: MergeCursor | null, cancelled?: () => boolean, signal?: AbortSignal): Promise<MergePage | null> {
            const ready = resolvePage();
            if (ready) return ready(this, params, start, limit, libs, previous, cancelled, signal);
            return ensurePage(signal).then(run => run(this, params, start, limit, libs, previous, cancelled, signal));
        }
    };
}

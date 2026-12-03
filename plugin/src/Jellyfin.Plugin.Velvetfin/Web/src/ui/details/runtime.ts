import { loadChunk } from '../../core/chunk-loader';
import { norm } from '../../data/collections';
import type { ActorScope } from '../../storage/scope';
import { createNativeArtwork } from '../cards/native-artwork';
import type { createCollectionModal } from './collection-modal';
import type { createDetailsController } from './controller';
import type { arrangeDetailsLayout } from './layout';
import type { createTrackSelects } from './track-selects';

type DetailPage = Parameters<typeof arrangeDetailsLayout<ActorScope>>[0];
type DetailsController = ReturnType<typeof createDetailsController<unknown>>;
type DetailsParams = Parameters<DetailsController['prepare']>[1];
type DetailItem = Parameters<DetailsController['apply']>[0];
type CollectionModal = ReturnType<typeof createCollectionModal>;
type TrackSelectController = ReturnType<typeof createTrackSelects>;
type ArtworkOwner = ReturnType<typeof createNativeArtwork>;
type DetailClient = NonNullable<ReturnType<Parameters<typeof createDetailsController<unknown>>[0]['getClient']>>;
type GetItemMethod = NonNullable<DetailClient['getItem']>;

export type FullDetailsOwner = DetailsController & CollectionModal & {
    synopsisText(node: Node | null): string;
    prepareMovedScrollers(section: Element): void;
    arrange(page: DetailPage): void;
    restore(page: DetailPage): void;
};

type DetailsDependencies<Token> = Omit<Parameters<typeof createDetailsController<Token>>[0], 'current'> &
    Parameters<typeof createCollectionModal>[0] &
    Pick<Parameters<typeof createNativeArtwork>[0], 'uncroppedCardUrl' | 'uncroppedCardSrcset'>;

type ChunkFactory<Token> = (deps: Omit<DetailsDependencies<Token>, 'uncroppedCardUrl' | 'uncroppedCardSrcset'> & {
    owner: FullDetailsOwner;
    tracks: TrackSelectController;
    artwork: ArtworkOwner;
}) => { details: FullDetailsOwner; tracks: TrackSelectController };

interface PendingOpen {
    page: DetailPage;
    params: DetailsParams;
    item: DetailItem;
    sync: boolean;
    arrange: boolean;
    actor: ActorScope;
}

interface PendingState<Token> {
    mounted: boolean;
    loading: boolean;
    pending: PendingOpen | null;
    replayed: PendingOpen | null;
    itemWatch: { client: DetailClient; original: GetItemMethod; wrapper: GetItemMethod } | null;
    readonly deps: Omit<DetailsDependencies<Token>, 'uncroppedCardUrl' | 'uncroppedCardSrcset'>;
    readonly artwork: ArtworkOwner;
    readonly details: FullDetailsOwner;
    readonly tracks: TrackSelectController;
}

const activeDetailPage = (page: DetailPage): boolean => page.isConnected && !page.classList.contains('hide');

const restorePendingGetItem = <Token>(state: PendingState<Token>): void => {
    const watch = state.itemWatch;
    if (!watch) return;
    state.itemWatch = null;
    if (Object.is(watch.client.getItem, watch.wrapper)) watch.client.getItem = watch.original;
};

const publishPendingDetail = <Token>(
    item: unknown, state: PendingState<Token>, client: DetailClient, actor: ActorScope,
    requestedUid: unknown, started: Token, requestedPage: DetailPage | null,
    requestedId: string, requestedPending: PendingOpen | null
): unknown => {
    try {
        const current = Boolean(actor.uid && requestedUid === actor.uid && client === actor.client &&
            state.deps.sessionLifetime.isActive(actor) && state.deps.userState.isCurrentRevision(started));
        if (item && typeof item === 'object') state.deps.stampState(item, current ? started : {});
        if (!current || !requestedPage || !requestedPending || !activeDetailPage(requestedPage)) return item;
        if (!state.mounted) {
            if (state.pending === requestedPending && (!requestedId || !state.pending.params?.id || norm(state.pending.params.id) === requestedId)) {
                state.pending.item = item as DetailItem;
            }
        } else if (state.details.page === requestedPage && state.replayed === requestedPending && (!requestedId || !state.details.id || state.details.id === requestedId)) {
            state.details.apply(item as DetailItem);
        }
    } catch (err) {
        console.warn('[Velvetfin] details enhancement failed; native page retained', err);
    }
    return item;
};

const watchPendingGetItem = <Token>(state: PendingState<Token>): void => {
    const client = state.deps.getClient();
    const currentWatch = state.itemWatch;
    if (currentWatch && currentWatch.client === client && Object.is(client?.getItem, currentWatch.wrapper)) return;
    restorePendingGetItem(state);
    if (!client || typeof client.getItem !== 'function') return;
    const original = client.getItem;
    const wrapper: GetItemMethod = function (this: unknown, ...args) {
        if (this !== client || client !== state.deps.getClient()) return original.apply(this, args);
        const actor = state.deps.data.scope();
        const requestedUid = args[0], requestedId = norm(args[1] as Parameters<typeof norm>[0]), started = state.deps.userState.begin(actor);
        const requestedPage = state.pending?.page ?? null, requestedPending = state.pending;
        return Promise.resolve(original.apply(this, args)).then(
            item => publishPendingDetail(item, state, client, actor, requestedUid, started, requestedPage, requestedId, requestedPending)
        );
    };
    state.itemWatch = { client, original, wrapper };
    client.getItem = wrapper;
};

const replayMountedDetails = <Token>(state: PendingState<Token>, queued: PendingOpen): void => {
    const { details, deps: { sessionLifetime } } = state;
    const { page, params, item, sync, arrange, actor } = queued;
    if (!sessionLifetime.isActive(actor) || !activeDetailPage(page)) return;
    state.replayed = queued;
    details.prepare(page, params);
    if (item !== undefined) details.apply(item);
    else if (sync) details.syncLayout(page);
    else if (arrange) details.arrange(page);
};

const mountDetailsChunk = <Token>(state: PendingState<Token>, factory: ChunkFactory<Token>): void => {
    restorePendingGetItem(state);
    const result = factory({ ...state.deps, owner: state.details, tracks: state.tracks, artwork: state.artwork });
    Object.assign(state.details, result.details);
    Object.assign(state.tracks, result.tracks);
    state.mounted = true;
};

const requestDetailsChunk = <Token>(state: PendingState<Token>): void => {
    if (state.mounted || state.loading) return;
    state.loading = true;
    void loadChunk<ChunkFactory<Token>>('details.js', 'details').then(factory => {
        state.loading = false;
        const queued = state.pending;
        state.pending = null;
        mountDetailsChunk(state, factory);
        if (queued) replayMountedDetails(state, queued);
    }, () => {
        state.loading = false;
        state.pending = null;
        restorePendingGetItem(state);
    });
};

const createShellDetails = <Token>(state: PendingState<Token>): FullDetailsOwner => {
    const { data } = state.deps;
    const queue = (page: DetailPage, update: (entry: PendingOpen) => void, resetItem?: boolean): void => {
        if (!state.pending || state.pending.page !== page || resetItem) {
            state.pending = { page, params: null, item: undefined, sync: false, arrange: false, actor: data.scope() };
        }
        update(state.pending);
    };
    const clear = (page: DetailPage): void => {
        if (state.pending?.page === page) {
            state.pending = null;
            restorePendingGetItem(state);
        }
    };
    return {
        page: null, id: null, uid: null, server: undefined, actor: null, lifetime: null, modal: null, itemWatch: null,
        hide: clear, sweep() { /* Nothing to release before details.js mounts. */ }, invalidate: clear, restore: clear,
        apply(item: DetailItem): void {
            if (state.pending) state.pending.item = item;
            requestDetailsChunk(state);
        },
        syncLayout(page: DetailPage): void {
            queue(page, entry => { entry.sync = true; entry.actor = data.scope(); });
            requestDetailsChunk(state);
        },
        refreshTheme() { state.deps.libraryHover.refresh(); },
        prepare(page: DetailPage, params?: DetailsParams): void {
            queue(page, entry => { entry.params = params ?? null; entry.actor = data.scope(); }, true);
            watchPendingGetItem(state);
            requestDetailsChunk(state);
        },
        watchClient() { if (state.pending) watchPendingGetItem(state); },
        synopsisText() { return ''; },
        prepareMovedScrollers() { /* Scroller guard installs when details.js mounts. */ },
        arrange(page: DetailPage): void {
            queue(page, entry => { entry.arrange = true; entry.actor = data.scope(); });
            requestDetailsChunk(state);
        },
        closeModal() { /* No collection modal exists before mount. */ },
        openCollection() { /* Requires mounted Details view. */ }
    };
};

/**
 * Compose the Details surface shell so startup keeps only artwork observation until a Details page opens.
 * @param deps Existing runtime owners and native collaborators.
 * @returns The Details owner and native track and artwork owners shared with route wiring and library previews.
 */
export function createDetailsRuntime<Token>(deps: DetailsDependencies<Token>) {
    const { uncroppedCardUrl, uncroppedCardSrcset, ...chunkDeps } = deps;
    const { data } = chunkDeps;
    const artwork = createNativeArtwork({ data, uncroppedCardUrl, uncroppedCardSrcset });
    const tracks: TrackSelectController = {
        active: null,
        close() { /* No track menu exists before details.js mounts. */ },
        mount() { return () => { /* Requires mounted Details track owner. */ }; },
        open() { /* No track menu exists before details.js mounts. */ }
    };
    const state = {
        mounted: false, loading: false, pending: null, replayed: null, itemWatch: null,
        deps: chunkDeps, artwork, tracks
    } as unknown as PendingState<Token>;
    const details = createShellDetails(state);
    (state as { details: FullDetailsOwner }).details = details;
    const preloaded = window.__velvetfinChunks?.details as ChunkFactory<Token> | undefined;
    if (typeof preloaded === 'function') mountDetailsChunk(state, preloaded);
    return { details, tracks, artwork };
}

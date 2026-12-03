import { el } from '../../core/dom';
import { norm } from '../../data/collections';
import { hasLocalTrailers, loadLocalTrailer } from '../../data/local-trailers';
import { createSpecBadge, extractMediaSpecs, type SpecItem } from '../../media/specs';
import { icon } from '../../icons/icons';
import type { BackdropItem } from '../../media/artwork';
import type { ActorScope } from '../../storage/scope';
import { createViewLifetime, type SessionLifetime } from '../../session/lifetime';
import type { NativeItemMethod } from '../../session/native-client';
import type { createCollectionModal } from './collection-modal';
import { syncDetailDossier, syncDetailEyebrow, type DossierItem } from './dossier';
import type { arrangeDetailsLayout } from './layout';

interface DetailItem extends BackdropItem, SpecItem, DossierItem { ServerId?: string; LocalTrailerCount?: number | null }
interface DetailParams { id?: Exclude<Parameters<typeof norm>[0], undefined> }

type DetailPage = Parameters<typeof arrangeDetailsLayout<ActorScope>>[0] & {
    _mqDetailId?: string;
    _mqDetailUser?: ActorScope['uid'];
    _mqDetailServer?: ActorScope['server'];
    _mqDetailVideo?: boolean;
    _mqDetailItem?: DetailItem | null;
};

type GetDetailItem = NativeItemMethod & {
    _mqDetails?: DetailItemWatch;
};

interface DetailClient { getItem?: GetDetailItem }
interface DetailItemWatch {
    client: DetailClient;
    original: GetDetailItem;
    wrapper: GetDetailItem | null;
    active: boolean;
}

interface DetailsOwner {
    page: DetailPage | null;
    id: string | null;
    uid: ActorScope['uid'];
    server: ActorScope['server'];
    actor: ActorScope | null;
    lifetime: AbortController | null;
    hide(page: DetailPage): void;
    sweep(): void;
    modal: ThisParameterType<ReturnType<typeof createCollectionModal>['closeModal']>['modal'];
    itemWatch: DetailItemWatch | null;
    invalidate(page: DetailPage): void;
    apply(item: DetailItem | null | undefined): void;
    syncLayout(page: DetailPage): void;
    refreshTheme(): void;
    prepare(page: DetailPage, params?: DetailParams | null): void;
    watchClient(): void;
    arrange(page: DetailPage): void;
    restore(page: DetailPage): void;
    closeModal(restoreFocus: boolean): void;
}

interface DetailsDependencies<Token> {
    sessionLifetime: SessionLifetime;
    getClient(): DetailClient | null | undefined;
    current(): DetailsOwner;
    data: { scope(): ActorScope };
    userState: { begin(actor: ActorScope): Token; isCurrentRevision(token: Token): boolean };
    stampState(item: object, token: Token | Record<string, never>): void;
    items: { get(id: string): DetailItem | null | undefined };
    prefs: { displayThemeOn(): boolean };
    backdropUrl(item: DetailItem, width: number): string | null;
    logoTone: { background(logo: Element | null, signal: AbortSignal): void };
    libraryHover: { refresh(): void };
}

type DetailsController = Omit<DetailsOwner, 'arrange' | 'restore' | 'closeModal'>;
const waitingForDetailsStyles = new WeakSet<AbortSignal>();

/**
 * Wait for the on-demand rules before moving native Details controls.
 * @param owner The live Details controller.
 * @param page The page being considered for layout.
 * @returns Whether the layout can be applied now.
 */
function detailsStyleReady(owner: DetailsOwner, page: DetailPage): boolean {
    const stylesheet = document.getElementById('velvetfin-details') as HTMLLinkElement | null;
    if (!stylesheet || (stylesheet.sheet && !stylesheet.disabled)) return true;
    const signal = owner.lifetime?.signal;
    if (owner.page !== page || !signal || signal.aborted || waitingForDetailsStyles.has(signal)) return false;
    const release = () => {
        waitingForDetailsStyles.delete(signal);
        stylesheet.removeEventListener('load', loaded);
        stylesheet.removeEventListener('error', release);
        signal.removeEventListener('abort', release);
    };
    const loaded = () => {
        release();
        if (!signal.aborted && stylesheet.sheet && !stylesheet.disabled) owner.syncLayout(page);
    };
    waitingForDetailsStyles.add(signal);
    stylesheet.addEventListener('load', loaded);
    stylesheet.addEventListener('error', release);
    signal.addEventListener('abort', release);
    return false;
}

const hideDetailPage = function (this: DetailsOwner, page: DetailPage): void {
    if (this.page !== page) return;
    this.lifetime?.abort();
    this.lifetime = null;
};

/**
 * Release the Details owner when Jellyfin has removed its native page.
 * @param this The live Details owner.
 */
function sweepDetails(this: DetailsOwner): void {
    const { page } = this;
    if (!page || page.isConnected) return;
    this.invalidate(page);
    this.page = null;
    this.id = null;
    this.uid = null;
    this.server = null;
    this.actor = null;
}

/**
 * Publish to Velvetfin before returning the same result to Jellyfin's consumer.
 * @param item The original result returned by Jellyfin.
 * @param watch The wrapper installed on the requesting client.
 * @param client The native receiver at installation.
 * @param actor The actor at dispatch time.
 * @param requestedUid The user requested by the native caller.
 * @param started The UserState request token.
 * @param view The Details lifetime active at dispatch, if any.
 * @param deps Live Details collaborators.
 * @returns The unmodified native result identity.
 */
function publishNativeDetail<Token>(
    item: unknown, watch: DetailItemWatch, client: DetailClient, actor: ActorScope, requestedUid: unknown,
    started: Token, view: AbortSignal | undefined, deps: DetailsDependencies<Token>
): unknown {
    try {
        const current = watch.active && actor.uid && requestedUid === actor.uid &&
            client === actor.client && deps.userState.isCurrentRevision(started);
        if (item && typeof item === 'object') deps.stampState(item, current ? started : {});
        if (current && view && !view.aborted) deps.current().apply(item as DetailItem | null | undefined);
    } catch (err) {
        console.warn('[Velvetfin] details enhancement failed; native page retained', err);
    }
    return item;
}

/**
 * Observe Jellyfin's own item call while preserving its receiver, arguments, and rejection.
 * @param watch The wrapper owner.
 * @param deps Live Details collaborators.
 * @returns The native method wrapper.
 */
function wrapNativeDetail<Token>(watch: DetailItemWatch, deps: DetailsDependencies<Token>): GetDetailItem {
    const { client, original } = watch;
    return function (this: unknown, ...args: unknown[]) {
        if (!watch.active || this !== client || client !== deps.getClient()) return original.apply(this, args);
        const actor = deps.data.scope(), requestedUid = args[0], started = deps.userState.begin(actor);
        const view = deps.current().lifetime?.signal;
        return original.apply(this, args).then(item => publishNativeDetail(item, watch, client, actor, requestedUid, started, view, deps));
    };
}

/**
 * Reconcile one native item wrapper without replacing a third party's method.
 * @param owner The live Details controller.
 * @param deps Live Details collaborators.
 */
function watchDetailClient<Token>(owner: DetailsOwner, deps: DetailsDependencies<Token>): void {
    const client = deps.getClient(), previous = owner.itemWatch;
    if (previous && previous.client === client && Object.is(client.getItem, previous.wrapper)) return;
    if (previous) {
        previous.active = false;
        if (Object.is(previous.client.getItem, previous.wrapper)) previous.client.getItem = previous.original;
        owner.itemWatch = null;
    }
    if (!client || typeof client.getItem !== 'function') return;
    // A replacement client can copy the wrapper, which still belongs to its original client.
    const copied = client.getItem._mqDetails;
    const original = copied && copied.wrapper === client.getItem && typeof copied.original === 'function' ? copied.original : client.getItem;
    const watch: DetailItemWatch = { client, original, wrapper: null, active: true };
    const getItem = wrapNativeDetail(watch, deps);
    watch.wrapper = getItem;
    getItem._mqDetails = watch;
    owner.itemWatch = watch;
    client.getItem = getItem;
}

/**
 * Set up Details before Jellyfin displays the page, using its cached item when current.
 * @param owner The live Details controller.
 * @param page The native Details page.
 * @param params The current route parameters.
 * @param deps Live Details collaborators.
 */
function prepareDetailPage<Token>(owner: DetailsOwner, page: DetailPage, params: DetailParams | null | undefined, deps: DetailsDependencies<Token>): void {
    if (owner.modal) owner.closeModal(false);
    if (owner.page) owner.hide(owner.page);
    owner.page = page;
    owner.id = norm(params && params.id);
    owner.actor = deps.data.scope();
    owner.uid = owner.actor.uid;
    owner.server = owner.actor.server;
    if (page._mqDetailId !== owner.id || !page._mqDetailActor || !deps.sessionLifetime.isActive(page._mqDetailActor)) owner.invalidate(page);
    owner.lifetime = createViewLifetime(deps.sessionLifetime.adopt(owner.actor).signal);
    page._mqDetailId = owner.id;
    page._mqDetailUser = owner.uid;
    page._mqDetailServer = owner.server;
    page._mqDetailActor = owner.actor;
    const item = deps.items.get(owner.id);
    if (item && (!item.ServerId || norm(item.ServerId) === norm(owner.server as Parameters<typeof norm>[0]))) {
        try { owner.apply(item); } catch (err) { console.warn('[Velvetfin] cached details enhancement failed; native page retained', err); }
    }
    owner.watchClient();
}

/**
 * Populate the compact local-only Trailer action inside an arranged Details page.
 * @param owner The live Details controller.
 * @param page The active Details page.
 * @param slot The page's trailer container element.
 * @param item The rendered item DTO.
 * @param actor The active user/client scope.
 * @param signal View abort signal that retires the action.
 * @param sessionLifetime Shared session validity guard.
 */
function syncDetailTrailer(
    owner: DetailsOwner, page: DetailPage, slot: HTMLDivElement | undefined,
    item: DetailItem, actor: ActorScope, signal: AbortSignal | undefined, sessionLifetime: SessionLifetime
): void {
    if (!slot) return;
    slot.replaceChildren();
    slot.hidden = true;
    if (!hasLocalTrailers(item) || !signal || signal.aborted) return;
    void loadLocalTrailer(item, actor, sessionLifetime, signal).then(found => {
        if (!found || signal.aborted || owner.page !== page || page._mqDetailItem !== item ||
            !sessionLifetime.isActive(actor) || !slot.isConnected) return;
        const serverId = found.ServerId || (typeof actor.server === 'string' ? actor.server : '');
        const button = el('button', {
            type: 'button',
            class: 'mq-detail-collection-button mq-detail-trailer-button itemAction',
            'data-action': 'play',
            'data-id': found.Id,
            'data-serverid': serverId,
            'data-type': found.Type || 'Trailer',
            'data-mediatype': found.MediaType || 'Video',
            'data-isfolder': String(!!found.IsFolder)
        }, icon('trailer'), el('span', { text: 'Trailer' }));
        signal.addEventListener('abort', () => { button.classList.remove('itemAction'); }, { once: true });
        slot.replaceChildren(button);
        slot.hidden = false;
    });
}

/**
 * Populate the `.mq-detail-specs` strip from the current item's media streams.
 * @param slot The mounted specs strip element.
 * @param item The active Details item.
 */
function syncDetailSpecs(slot: HTMLDivElement | undefined, item: DetailItem): void {
    if (!slot) return;
    const badges = extractMediaSpecs(item);
    slot.replaceChildren(...badges.map(spec => createSpecBadge(slot.ownerDocument, 'mq-detail-spec', spec)));
    slot.hidden = !badges.length;
}

/**
 * Update Details page layout classes, backdrop artwork, spec chips, and local trailer control.
 * @param owner The live Details controller.
 * @param page The active Details page.
 * @param actor The active user/client scope.
 * @param deps Shared backdrop and session dependencies.
 */
function syncDetailLayoutContent<Token>(
    owner: DetailsOwner, page: DetailPage, actor: ActorScope, deps: DetailsDependencies<Token>
): void {
    const record = page._mqDetailLayout, item = page._mqDetailItem;
    if (!record || !item) return;
    page.classList.toggle('mq-detail-episode', item.Type === 'Episode');
    const url = deps.backdropUrl(item, Math.min(2560, window.innerWidth));
    record.background!.style.backgroundImage = url ? 'url(' + JSON.stringify(url) + ')' : '';
    syncDetailEyebrow(record.eyebrow!, item);
    syncDetailSpecs(record.specs, item);
    syncDetailDossier(record.dossier!, item, el);
    record.syncRails();
    syncDetailTrailer(owner, page, record.trailerSlot, item, actor, owner.lifetime?.signal, deps.sessionLifetime);
}

/**
 * Create the Details state and native request lifecycle used by the runtime.
 * @param deps Live Details collaborators.
 * @returns State and methods for the existing Details owner.
 */
export function createDetailsController<Token>(deps: DetailsDependencies<Token>): DetailsController {
    return {
        page: null,
        id: null,
        uid: null,
        server: null,
        actor: null,
        lifetime: null,
        modal: null,
        itemWatch: null,
        hide: hideDetailPage,
        sweep: sweepDetails,
        invalidate(this: DetailsOwner, page) {
            this.hide(page);
            this.restore(page);
            page._mqDetailVideo = false;
            page._mqDetailItem = null;
            page._mqDetailActor = null;
            page.classList.remove('mq-detail-hero', 'mq-detail-known');
        },
        apply(this: DetailsOwner, item) {
            const { page, actor, lifetime } = this;
            if (!lifetime || lifetime.signal.aborted) return;
            if (!page?.isConnected || !item || norm(item.Id) !== this.id || !actor?.uid || !deps.sessionLifetime.isActive(actor)) return;
            const video = ['Movie', 'Series', 'Season', 'Episode', 'Video', 'Trailer', 'MusicVideo'].includes(item.Type as string);
            const backdrop = item.BackdropImageTags?.length || item.ParentBackdropImageTags?.length;
            page.classList.toggle('mq-detail-hero', Boolean(video && backdrop));
            page.classList.add('mq-detail-known');
            page._mqDetailVideo = video;
            page._mqDetailItem = item;
            page._mqDetailActor = actor;
            this.syncLayout(page);
            deps.logoTone.background(page.querySelector('.detailLogo'), lifetime.signal);
        },
        syncLayout(this: DetailsOwner, page) {
            // Details owns its moved DOM even while a native dialog gates theme-core.
            document.documentElement.classList.toggle('mq-look-on', deps.prefs.displayThemeOn());
            const actor = page._mqDetailActor;
            if (!actor?.uid || !deps.sessionLifetime.isActive(actor)) { this.invalidate(page); return; }
            if (!page._mqDetailVideo || !deps.prefs.displayThemeOn() || document.documentElement.classList.contains('layout-tv') ||
                !detailsStyleReady(this, page)) {
                this.restore(page);
                return;
            }
            this.arrange(page);
            syncDetailLayoutContent(this, page, actor, deps);
        },
        refreshTheme() {
            document.querySelectorAll<DetailPage>('#itemDetailPage').forEach(page => { deps.current().syncLayout(page); });
            deps.libraryHover.refresh();
        },
        prepare(this: DetailsOwner, page, params) { prepareDetailPage(this, page, params, deps); },
        watchClient(this: DetailsOwner) { watchDetailClient(this, deps); }
    };
}

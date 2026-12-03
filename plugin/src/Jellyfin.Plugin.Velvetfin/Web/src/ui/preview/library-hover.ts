import { createDeferredJob } from '../../core/scheduler';
import { norm } from '../../data/collections';
import type { ReadUserData } from '../../data/user-state-fields';
import type { ArtworkItem } from '../../media/artwork';
import type { CARD_SIZE_FACTORS } from '../../prefs/card-sizes';
import type { SessionLifetime } from '../../session/lifetime';
import type { NativeServerIdentity } from '../../session/native-client';
import type { ActorScope } from '../../storage/scope';
import { PREVIEW_TYPES } from './types';

export { PREVIEW_TYPES };

interface LibraryItem extends ArtworkItem {
    Overview?: string;
}

type LibrarySnapshot = LibraryItem & { UserData: ReadUserData };

interface ArtworkRecord {
    actor: ActorScope;
    observers: MutationObserver[];
    watchStyle: boolean;
    libraryWidth: number;
    cleanup?: () => void;
    onStop(): void;
    restoreArtwork?: () => void;
}

interface LibraryPage extends HTMLElement {
    _mqCardArtwork?: ArtworkRecord | null;
}

interface Preview {
    root: HTMLElement | null;
    card: HTMLElement | null;
    menu: unknown;
    cancel(): void;
    close(immediate: boolean): void;
    attach(page: HTMLElement): void;
}

type LibrarySize = keyof typeof CARD_SIZE_FACTORS | null | undefined;

interface LibraryHoverDependencies {
    api(): NativeServerIdentity | null | undefined;
    userId(): ActorScope['uid'];
    libraryRoute(): boolean;
    themeOn(): boolean;
    browse: () => { syncLibrary(page?: HTMLElement | null): void };
    librarySize(): LibrarySize;
    cardSizeFactor(size: LibrarySize): number | undefined;
    data: { scope(): ActorScope; sessionLifetime: SessionLifetime };
    userState: {
        watchLists(client: NativeServerIdentity | null | undefined): void;
        read(item: LibraryItem): ReadUserData;
        copyPreviewState(data: ReadUserData, played?: boolean, favorite?: boolean): ReadUserData;
        load(item: { Id: string }): Promise<LibraryItem | null>;
    };
    pop(): Preview;
    startArtwork(record: ArtworkRecord, roots: LibraryPage[]): void;
    dpr(): number;
    imageUrl(id: string | undefined, type: string, tag: string, width: number): string | null;
    landscapeArt(item: LibraryItem, width: number): { url: string | null };
    uncroppedCardUrl(src: string): string | null;
}

interface NativeContainer extends HTMLElement {
    fetchData?: unknown;
    getItemsHtml?: unknown;
}

interface FetchResult {
    Items?: unknown;
}

type NativeFetch = (this: NativeContainer, ...args: unknown[]) => Promise<FetchResult | unknown[] | null | undefined>;
type NativeRender = (this: NativeContainer, ...args: unknown[]) => unknown;

interface LibraryHover {
    cache: Map<string, { at: number; item: LibraryItem }>;
    requests: Map<string, Promise<LibraryItem | null>>;
    lists: Map<string, LibrarySnapshot>;
    containers: WeakSet<NativeContainer>;
    renderActors: WeakMap<unknown[], ActorScope>;
    identity: string | null | undefined;
    owner: NativeServerIdentity | null | undefined;
    eligible(page?: LibraryPage | null, preparing?: boolean): boolean;
    scope(): string | null | undefined;
    capture(items: readonly (LibraryItem | null | undefined)[]): void;
    peek(card: HTMLElement): LibrarySnapshot | null;
    cardsHtml(html: unknown, items: unknown): unknown;
    prepare(page: LibraryPage | null): void;
    load(card: HTMLElement): Promise<LibraryItem | null>;
    host(card: HTMLElement): HTMLElement | null;
    syncArtwork(page: LibraryPage, enabled: boolean): void;
    stopArtwork(page: LibraryPage | null): void;
    refresh(): void;
}

const rewriteArtwork = (deps: LibraryHoverDependencies, byId: ReadonlyMap<string, LibraryItem>,
    match: string, tag: string, original: string): string => {
    const src = /\bdata-src="([^"]+)"/.exec(original)?.[1];
    const id = src && /\/Items\/([^/?]+)\/Images\//i.exec(src)?.[1];
    const item = id && byId.get(norm(id));
    if (!item || !src) return match;
    const poster = item.ImageTags?.Primary;
    const url = (poster
        ? deps.imageUrl(item.Id, 'Primary', poster, 400 * Math.max(1, deps.cardSizeFactor(deps.librarySize()) || 1) * deps.dpr())
        : deps.landscapeArt(item, 400).url) || deps.uncroppedCardUrl(src.replace(/&amp;/g, '&'));
    if (!url) return match;
    const safeUrl = url.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    let attrs = original.replace(/\bdata-src="[^"]*"/,
        () => 'data-mqh-native-src="' + src + '" data-mqh-landscape-src="' + safeUrl + '" data-src="' + safeUrl + '"').replace(/\sdata-blurhash="[^"]*"/g, '');
    if (/\/Images\/Primary(?:[/?]|$)/i.test(url) && item.Type !== 'Episode') attrs = attrs.replace(/\bclass="/, 'class="mqh-library-poster-fallback ');
    return '<' + tag + attrs + '>';
};

const rewriteCards = (deps: LibraryHoverDependencies, owner: LibraryHover, html: unknown, items: unknown): unknown => {
    if (typeof html !== 'string' || !Array.isArray(items) || !items.length) return html;
    const titles = items as LibraryItem[];
    if (!titles.every(item => PREVIEW_TYPES.includes(item.Type!)) || !html.includes('cardImageContainer')) return html;
    owner.capture(titles);
    const byId = new Map(titles.map(item => [norm(item.Id), item]));
    const cards = html.replace(/\bclass="([^"]*)"/g, (_match, classes: string) =>
        'class="' + classes.replace(/\bbackdropCard\b/g, 'portraitCard').replace(/\boverflowBackdropCard\b/g, 'overflowPortraitCard')
            .replace(/\bcardPadder-backdrop\b/g, 'cardPadder-portrait') + '"');
    return cards.replace(/<(a|div)\b([^>]*\bclass="[^"]*\bcardImageContainer\b[^"]*"[^>]*)>/g,
        (match, tag: string, attrs: string) => rewriteArtwork(deps, byId, match, tag, attrs));
};

const createArtworkRecord = (deps: LibraryHoverDependencies, owner: LibraryHover, page: LibraryPage,
    actor: ActorScope, width: number): void => {
    const record: ArtworkRecord = { actor, observers: [], watchStyle: false, libraryWidth: width, onStop() {
        record.cleanup?.();
        if (page._mqCardArtwork === record) page._mqCardArtwork = null;
    } };
    deps.startArtwork(record, [page]);
    page._mqCardArtwork = record;
    let resizeJob: ReturnType<typeof createDeferredJob> | undefined;
    const onResize = () => {
        resizeJob?.finish();
        const job = createDeferredJob();
        resizeJob = job;
        job.schedule(150, () => {
            job.finish();
            resizeJob = undefined;
            if (page._mqCardArtwork === record && deps.data.sessionLifetime.isActive(record.actor) && page.isConnected) owner.prepare(page);
        });
    };
    window.addEventListener('resize', onResize);
    record.cleanup = () => { resizeJob?.finish(); window.removeEventListener?.('resize', onResize); };
};

const prepareArtwork = (deps: LibraryHoverDependencies, owner: LibraryHover, page: LibraryPage): void => {
    const size = deps.librarySize(), viewport = window.innerWidth;
    // The viewport is a conservative upper bound before the native cards mount.
    let columns = 0;
    try { columns = parseFloat(window.getComputedStyle(document.documentElement).getPropertyValue('--mq-library-columns')); }
    catch { /* host without computed styles */ }
    const columnsToMeasure = columns > 0 ? columns : 1;
    const width = size === 'large' || size === 'x-large'
        ? Math.min(1600, Math.ceil(viewport / columnsToMeasure * deps.dpr())) : 0;
    const prior = page._mqCardArtwork;
    if (prior && (!deps.data.sessionLifetime.isActive(prior.actor) || prior.libraryWidth !== width)) owner.stopArtwork(page);
    const actor = deps.data.scope();
    if (!page._mqCardArtwork && actor.uid && actor.client) createArtworkRecord(deps, owner, page, actor, width);
};

const wrapFetch = (deps: LibraryHoverDependencies, owner: LibraryHover, container: NativeContainer): void => {
    let fetching = container.fetchData, wrapped: NativeFetch, wrappedFor: unknown;
    Object.defineProperty(container, 'fetchData', {
        configurable: true,
        get(): unknown {
            if (typeof fetching !== 'function') return fetching;
            if (wrappedFor !== fetching) {
                wrappedFor = fetching;
                const original = fetching as NativeFetch;
                wrapped = function (...args) {
                    const actor = deps.data.scope();
                    return original.apply(this, args).then(result => {
                        const items = result && ((result as FetchResult).Items || result);
                        if (Array.isArray(items)) owner.renderActors.set(items, actor);
                        return result;
                    });
                };
            }
            return wrapped;
        },
        set(value: unknown) { fetching = value; }
    });
};

const renderCards = (deps: LibraryHoverDependencies, owner: LibraryHover, actor: ActorScope, page: LibraryPage,
    container: NativeContainer, receiver: NativeContainer, original: NativeRender, args: unknown[]): unknown => {
    const items = args[0];
    const nativeActor = Array.isArray(items) ? owner.renderActors.get(items) : undefined;
    const enhance = deps.data.sessionLifetime.isActive(actor) && (!nativeActor || deps.data.sessionLifetime.isActive(nativeActor)) && owner.eligible(page, true);
    if (enhance) {
        const pop = deps.pop();
        if (pop.root === page && pop.card && container.contains(pop.card) && !pop.menu) { pop.cancel(); pop.close(true); }
    }
    const html = original.apply(receiver, args);
    return enhance ? owner.cardsHtml(html, items) : html;
};

const wrapRenderer = (deps: LibraryHoverDependencies, owner: LibraryHover, page: LibraryPage, container: NativeContainer): void => {
    let current = container.getItemsHtml, wrapped: NativeRender, wrappedFor: unknown, wrappedActor: ActorScope | undefined;
    Object.defineProperty(container, 'getItemsHtml', {
        configurable: true,
        get(): unknown {
            if (typeof current !== 'function') return current;
            if (wrappedFor !== current || !deps.data.sessionLifetime.isActive(wrappedActor)) {
                wrappedFor = current;
                const actor = wrappedActor = deps.data.scope(), original = current as NativeRender;
                wrapped = function (...args) { return renderCards(deps, owner, actor, page, container, this, original, args); };
            }
            return wrapped;
        },
        set(value: unknown) { current = value; }
    });
};

const prepareContainer = (deps: LibraryHoverDependencies, owner: LibraryHover, page: LibraryPage, container: NativeContainer): void => {
    if (owner.containers.has(container)) return;
    const descriptor = Object.getOwnPropertyDescriptor(container, 'getItemsHtml');
    if (descriptor && !descriptor.configurable) return;
    const fetchDescriptor = Object.getOwnPropertyDescriptor(container, 'fetchData');
    if (fetchDescriptor && !fetchDescriptor.configurable) return;
    wrapFetch(deps, owner, container);
    wrapRenderer(deps, owner, page, container);
    owner.containers.add(container);
};

const rememberLibraryEntry = <T>(items: Map<string, T>, id: string, value: T, max: number): void => {
    items.delete(id);
    items.set(id, value);
    if (items.size > max) items.delete(items.keys().next().value!);
};

const readCardState = (card: HTMLElement, item: LibrarySnapshot, userState: LibraryHoverDependencies['userState']): LibrarySnapshot => {
    const played = card.querySelector('button[is="emby-playstatebutton"]')?.getAttribute('data-played');
    const favorite = card.querySelector('button[is="emby-ratingbutton"]')?.getAttribute('data-isfavorite');
    return {
        ...item,
        UserData: userState.copyPreviewState(item.UserData,
            played === null || played === undefined ? undefined : played === 'true',
            favorite === null || favorite === undefined ? undefined : favorite === 'true')
    };
};

const loadMetadata = (deps: LibraryHoverDependencies, owner: LibraryHover, card: HTMLElement): Promise<LibraryItem | null> => {
    const client = deps.api(), uid = deps.userId(), id = card.getAttribute('data-id');
    if (!client || !uid || !id) return Promise.resolve(null);
    const server = client.serverId!(), cardServer = card.getAttribute('data-serverid');
    if (cardServer && norm(cardServer) !== norm(server)) return Promise.resolve(null);
    const key = server + ':' + (uid as string) + ':' + id;
    owner.scope();
    const cached = owner.cache.get(key);
    if (cached && Date.now() - cached.at < 60000) return Promise.resolve(cached.item);
    const snapshot = owner.lists.get(id);
    if (snapshot && Object.prototype.hasOwnProperty.call(snapshot, 'Overview')) return Promise.resolve(snapshot);
    const pending = owner.requests.get(key);
    if (pending) return pending;
    const request = deps.userState.load({ Id: id }).then(item => {
        if (client !== deps.api() || uid !== deps.userId() || server !== client.serverId!() || !item || norm(item.Id) !== norm(id)) return null;
        rememberLibraryEntry(owner.cache, key, { at: Date.now(), item }, 100);
        return item;
    }).catch(() => null).finally(() => {
        if (owner.requests.get(key) === request) owner.requests.delete(key);
    });
    owner.requests.set(key, request);
    return request;
};

const syncLibraryArtwork = (page: LibraryPage, enabled: boolean): void => {
    const source = enabled ? 'data-mqh-landscape-src' : 'data-mqh-native-src';
    page.querySelectorAll<HTMLElement>('.cardImageContainer[data-mqh-native-src]').forEach(image => {
        const url = image.getAttribute(source);
        if (!url || image.getAttribute('data-src') === url) return;
        image.setAttribute('data-src', url);
        if (image.style.backgroundImage) image.style.backgroundImage = 'url(' + JSON.stringify(url) + ')';
    });
};

const refreshLibrary = (deps: LibraryHoverDependencies, owner: LibraryHover): void => {
    const pages = document.querySelectorAll<LibraryPage>('.libraryPage:not(#itemDetailPage,#indexPage)');
    let page: LibraryPage | undefined;
    pages.forEach(candidate => { if (!candidate.classList.contains('hide')) page = candidate; });
    deps.browse().syncLibrary(page);
    pages.forEach(candidate => {
        const mounted = candidate.classList.contains('mqh-library-mounted');
        const enabled = owner.eligible(candidate, true);
        candidate.classList.toggle('mqh-library-page', enabled);
        if (!mounted) owner.syncArtwork(candidate, enabled);
        if (!enabled || mounted) owner.stopArtwork(candidate);
    });
    const pop = deps.pop();
    if (pop.root && !pop.root.classList.contains('mqh-root') && !owner.eligible(pop.root)) {
        pop.cancel(); pop.close(true); pop.root = null;
    }
    if (page && owner.eligible(page)) {
        owner.prepare(page);
        pop.attach(page);
    }
};

/**
 * Create the native library preview controller and its actor-owned metadata caches.
 * @param deps Live native rendering, preferences, artwork, and preview collaborators.
 * @returns The native library controller used by preview and view lifecycle.
 */
export function createLibraryHover(deps: LibraryHoverDependencies): LibraryHover {
    return {
        cache: new Map(),
        requests: new Map(),
        lists: new Map(),
        containers: new WeakSet(),
        renderActors: new WeakMap(),
        identity: null,
        owner: null,
        eligible(page, preparing) {
            return !!(page && !['itemDetailPage', 'indexPage', 'videoOsdPage'].includes(page.id) &&
                !page.classList.contains('mqh-library-mounted') && deps.libraryRoute() &&
                (preparing || !page.classList.contains('hide')) && page.classList.contains('libraryPage') &&
                deps.themeOn() && !document.documentElement.classList.contains('layout-tv'));
        },
        scope() {
            const client = deps.api(), key = client && client.serverId!() + ':' + (deps.userId() as string);
            if (this.owner !== client || this.identity !== key) {
                this.cache.clear(); this.requests.clear(); this.lists.clear(); this.owner = client; this.identity = key;
            }
            return key;
        },
        capture(items) {
            this.scope();
            for (const item of items) {
                if (!item?.Id) continue;
                rememberLibraryEntry(this.lists, item.Id, { ...item, UserData: deps.userState.read(item) }, 1000);
            }
        },
        peek(card) {
            this.scope();
            if (!deps.api() || !deps.userId()) return null;
            const server = card.getAttribute('data-serverid');
            if (server && norm(server) !== norm(deps.api()!.serverId!())) return null;
            const id = card.getAttribute('data-id'), item = id && this.lists.get(id);
            return item ? readCardState(card, item, deps.userState) : null;
        },
        cardsHtml(html, items) { return rewriteCards(deps, this, html, items); },
        prepare(page) {
            if (!this.eligible(page, true)) return;
            deps.userState.watchLists(deps.api());
            page!.classList.add('mqh-library-page');
            prepareArtwork(deps, this, page!);
            // Native controllers can assign their renderer before or after viewbeforeshow.
            page!.querySelectorAll<NativeContainer>('.itemsContainer').forEach(container => { prepareContainer(deps, this, page!, container); });
        },
        load(card) { return loadMetadata(deps, this, card); },
        host(card) { return card.closest<HTMLElement>('.itemsContainer'); },
        syncArtwork: syncLibraryArtwork,
        stopArtwork(page) {
            const record = page?._mqCardArtwork;
            if (!page || !record) return;
            record.cleanup?.();
            record.observers.forEach(observer => { observer.disconnect(); });
            record.restoreArtwork!();
            page._mqCardArtwork = null;
        },
        refresh() { refreshLibrary(deps, this); }
    };
}

import { bindClick, el } from '../../core/dom';
import { hasLocalTrailers, loadLocalTrailer } from '../../data/local-trailers';
import { icon } from '../../icons/icons';
import type { ArtworkItem } from '../../media/artwork';
import { duration, episodeLabel } from '../../media/playback';
import { createSpecBadge, extractMediaSpecs, type SpecItem } from '../../media/specs';
import { createViewLifetime, type SessionLifetime } from '../../session/lifetime';
import type { NativeServerId } from '../../session/native-client';
import type { ActorScope } from '../../storage/scope';
import type { ShortcutAttributes } from '../cards/factory';

interface PreviewContentItem extends ArtworkItem, SpecItem {
    Name?: string;
    SeriesName?: string;
    ParentIndexNumber?: number;
    IndexNumber?: number;
    RunTimeTicks?: number;
    ProductionYear?: number;
    OfficialRating?: string;
    ChildCount?: number;
    CommunityRating?: number;
    Genres?: string[];
    Overview?: string;
    LocalTrailerCount?: number | null;
    UserData?: { PlaybackPositionTicks?: number; Played?: boolean; IsFavorite?: boolean };
}

type SelectPlayback = (item: PreviewContentItem) => void;

interface ContentDependencies {
    data: { scope(): ActorScope; sessionLifetime: SessionLifetime; nextUpFor(id: string | undefined, signal?: AbortSignal): Promise<PreviewContentItem | null> };
    userState: { refreshOnOpen(item: PreviewContentItem): void; read(item: PreviewContentItem): PreviewContentItem['UserData'] };
    playback: { attach(button: HTMLButtonElement, item: PreviewContentItem, ready: SelectPlayback, defer: boolean, signal?: AbortSignal): SelectPlayback };
    remember(item: PreviewContentItem): void;
    shortcutAttrs(item: PreviewContentItem): ShortcutAttributes;
    setShortcutAttrs(node: HTMLElement, item: PreviewContentItem): void;
    posterUrl(item: PreviewContentItem, width: number): string | null;
    landscapeArt(item: PreviewContentItem, width: number): { url: string | null; titled: boolean };
    backdropUrl(item: PreviewContentItem, width: number): string | null;
    logoUrl(item: PreviewContentItem, width: number): string | null;
    imageUrl(id: string | undefined, type: string, tag: string, width: number): string | null;
    dpr(): number;
    img(src: string | null, className: string, alt?: string, signal?: AbortSignal): HTMLImageElement | null;
    progress(item: PreviewContentItem): number;
    remaining(item: PreviewContentItem): string | null | undefined;
    favButton(item: PreviewContentItem, className: string, text: boolean, preview: boolean, defer: boolean, signal?: AbortSignal): HTMLElement;
    watchedButton(item: PreviewContentItem, signal?: AbortSignal): HTMLElement;
    pop(this: void): { touchArtworkFor(source: Element): Element | null; holdForMenu(): void };
    openCast(this: void, item: PreviewContentItem, opener: HTMLButtonElement): void;
    /** The native URL parser stringifies the original shortcut values. */
    searchParams(this: void, query: { id: string; serverId: NativeServerId }): URLSearchParams;
}

const sourceAttributes = ['data-context', 'data-parentid', 'data-playlistid', 'data-playlistitemid', 'data-collectionid',
    'data-serverid', 'data-isfolder', 'data-mediatype', 'data-seriesid'];

const previewTitle = (item: PreviewContentItem): string | undefined =>
    item.Type === 'Episode' ? (item.SeriesName || item.Name) : item.Name;

const previewDestination = (item: PreviewContentItem, source: HTMLElement | null | undefined, deps: ContentDependencies) => {
    const attrs = deps.shortcutAttrs(item);
    for (const key of sourceAttributes) {
        const value = source?.getAttribute(key);
        if (value !== null && value !== undefined) Reflect.set(attrs, key, value);
    }
    const sourceLink = source && (source.querySelector('.cardImageContainer[href]') ||
        Array.from(source.querySelectorAll('.cardScalable > a[href]')).find(link => deps.pop().touchArtworkFor(link) === source));
    const href = sourceLink?.getAttribute('href') ||
        '#/details?' + deps.searchParams({ id: item.Id!, serverId: attrs['data-serverid'] }).toString();
    return { attrs, href };
};

const isTitledArtwork = (item: PreviewContentItem, poster: string | null | undefined, backdrop: string | null | undefined,
    portrait: boolean | undefined, pictureTitled: boolean): boolean => {
    if (poster) return item.Type !== 'Episode' || (!!portrait && !!(item.SeriesId && item.SeriesPrimaryImageTag));
    if (!backdrop) return false;
    if (item.Type === 'Episode') return pictureTitled;
    const hasBackdrop = !!(item.BackdropImageTags?.length || (item.ParentBackdropItemId && item.ParentBackdropImageTags?.length));
    return !hasBackdrop && (pictureTitled || !!item.ImageTags?.Primary);
};

const previewBodyTitle = (item: PreviewContentItem): string | undefined => {
    if (item.Type === 'Episode') {
        return item.SeriesName && item.Name && item.SeriesName !== item.Name
            ? item.SeriesName + ' · ' + item.Name
            : (item.Name || item.SeriesName);
    }
    return item.Name;
};

const previewArtwork = (item: PreviewContentItem, source: HTMLElement | null | undefined, portrait: boolean | undefined,
    name: string | undefined, deps: ContentDependencies, signal?: AbortSignal): HTMLDivElement => {
    const art = el('div', { class: 'mqh-art' });
    const picture = deps.landscapeArt(item, 560);
    const nativePoster = source && item.ImageTags && item.ImageTags.Primary;
    const poster = portrait ? deps.posterUrl(item, 560) : (nativePoster && deps.imageUrl(item.Id, 'Primary', nativePoster, 560 * deps.dpr()));
    const backdrop = poster || (item.Type === 'Episode' ? picture.url : (deps.backdropUrl(item, 560) || picture.url));
    art.append(deps.img(backdrop, 'mqh-img', '', signal) || '');
    if (!isTitledArtwork(item, poster, backdrop, portrait, picture.titled)) {
        const logo = deps.logoUrl(item, 340);
        if (logo) {
            art.classList.add('has-logo');
            art.append(deps.img(logo, 'mqh-art-logo mqh-img', name, signal)!);
        } else if (!backdrop) {
            art.classList.add('has-text');
            art.append(el('div', { class: 'mqh-art-text', text: name }));
        }
    }
    return art;
};

const setPreviewProgress = (art: HTMLDivElement, bar: Element | null, value: number): void => {
    if (value > 0) {
        art.classList.add('has-progress');
        if (!bar) { bar = el('div', { class: 'mqh-bar' }, el('i')); art.append(bar); }
        (bar.children[0] as HTMLElement).style.width = value.toFixed(1) + '%';
    } else { art.classList.remove('has-progress'); if (bar) bar.remove(); }
};

const previewDetailsLink = (destination: ReturnType<typeof previewDestination>, name: string | undefined,
    className: string, child: Node, signal?: AbortSignal): HTMLAnchorElement => {
    const { attrs, href } = destination;
    const link = el('a', Object.assign({ href, class: className + ' itemAction', 'data-action': 'link',
        'aria-label': 'Open details for ' + name, title: 'Open details' }, attrs), child);
    const retire = (): void => {
        link.classList.remove('itemAction');
        link.removeAttribute('href');
    };
    if (signal?.aborted) retire();
    else signal?.addEventListener('abort', retire, { once: true });
    return link;
};

const previewActions = (item: PreviewContentItem, name: string | undefined, play: HTMLButtonElement,
    destination: ReturnType<typeof previewDestination>, deps: ContentDependencies, signal?: AbortSignal): HTMLDivElement => {
    const more = el('button', Object.assign({ type: 'button', class: 'mqh-icon', 'data-action': 'menu',
        'aria-label': 'More options for ' + name, title: 'More options', 'aria-haspopup': 'dialog' }, destination.attrs), icon('more'));
    if (!signal?.aborted) {
        more.classList.add('itemAction');
        bindClick(more, () => { deps.pop().holdForMenu(); }, signal);
        signal?.addEventListener('abort', () => { more.classList.remove('itemAction'); }, { once: true });
    }
    const cast = ['Movie', 'Series', 'Season', 'Episode'].includes(item.Type!) ?
        el('button', { type: 'button', class: 'mqh-icon', 'aria-label': 'Cast of ' + name, title: 'Cast', 'aria-haspopup': 'dialog' }, icon('cast')) : null;
    if (cast) bindClick(cast, event => { event.preventDefault(); event.stopPropagation(); deps.openCast(item, cast); }, signal);
    return el('div', { class: 'mqh-pop-actions' }, play, deps.favButton(item, 'mqh-icon', false, true, false, signal),
        deps.watchedButton(item, signal), cast, more);
};

const previewMeta = (item: PreviewContentItem, runtimeText: HTMLSpanElement | null): HTMLDivElement => {
    const episode = item.Type === 'Episode' ? el('span', { text: episodeLabel(item) }) : null;
    const year = item.ProductionYear && item.Type !== 'Episode' ? el('span', { text: String(item.ProductionYear) }) : null;
    const rating = item.OfficialRating ? el('span', { class: 'mqh-badge', text: item.OfficialRating }) : null;
    let length = runtimeText;
    if (item.Type === 'Series') {
        length = item.ChildCount ? el('span', { text: item.ChildCount + (item.ChildCount === 1 ? ' season' : ' seasons') }) : null;
    }
    return el('div', { class: 'mqh-meta' }, episode, year, rating, length,
        item.CommunityRating ? el('span', { class: 'mqh-star', text: item.CommunityRating.toFixed(1) }) : null);
};

const pendingPreviewTrailers = new WeakSet<HTMLDivElement>();

interface PreviewTrailerHost extends HTMLDivElement {
    _mqAttachTrailer?: (item: PreviewContentItem) => void;
    _mqUpdateSpecs?: (item: PreviewContentItem) => void;
}

const fillPreviewSpecs = (node: HTMLElement, item: PreviewContentItem): void => {
    const specs = extractMediaSpecs(item);
    node.textContent = '';
    specs.forEach(spec => { node.append(createSpecBadge(node.ownerDocument, 'mqh-pop-spec', spec)); });
    node.hidden = !specs.length;
};

const attachPreviewTrailer = (
    actions: HTMLDivElement, play: HTMLButtonElement, item: PreviewContentItem,
    name: string | undefined, deps: ContentDependencies, signal?: AbortSignal
): void => {
    if (!hasLocalTrailers(item) || signal?.aborted || actions.querySelector('.mqh-icon--trailer') || pendingPreviewTrailers.has(actions)) return;
    const actor = deps.data.scope();
    pendingPreviewTrailers.add(actions);
    void loadLocalTrailer(item, actor, deps.data.sessionLifetime, signal).then(found => {
        if (!found || signal?.aborted || !deps.data.sessionLifetime.isActive(actor) ||
            !actions.isConnected || actions.querySelector('.mqh-icon--trailer')) return;
        const button = el('button', Object.assign({
            type: 'button',
            class: 'mqh-icon mqh-icon--trailer itemAction',
            'data-action': 'play',
            'aria-label': 'Play trailer for ' + name,
            title: 'Play trailer'
        }, deps.shortcutAttrs(found)), icon('trailer'));
        signal?.addEventListener('abort', () => { button.classList.remove('itemAction'); }, { once: true });
        actions.insertBefore(button, play.nextSibling);
    }).finally(() => { pendingPreviewTrailers.delete(actions); });
};

/**
 * Create the preview DOM builder with the existing item and action owners.
 * @param deps Live artwork, user state and native actions.
 * @returns The builder installed on Pop.
 */
export function createPreviewContent(deps: ContentDependencies) {
    return function buildPreview(item: PreviewContentItem, source?: HTMLElement | null, portrait?: boolean, signal?: AbortSignal): HTMLDivElement {
        deps.userState.refreshOnOpen(item);
        item.UserData = deps.userState.read(item);
        const name = previewTitle(item), destination = previewDestination(item, source, deps);
        const node = el('div', Object.assign({ class: 'mqh-pop', role: 'dialog', 'aria-label': name }, destination.attrs)) as PreviewTrailerHost;
        const art = previewArtwork(item, source, portrait, name, deps, signal);
        const pct = deps.progress(item);
        if (pct > 0) setPreviewProgress(art, null, pct);
        const play = el('button', Object.assign({ type: 'button', class: 'mqh-icon mqh-icon--play itemAction',
            'data-action': pct > 0 ? 'resume' : 'play', 'aria-label': (pct > 0 ? 'Resume ' : 'Play ') + name }, deps.shortcutAttrs(item)), icon('play'));
        const specs = el('div', { class: 'mqh-pop-specs', 'aria-label': 'Technical details', hidden: true });
        fillPreviewSpecs(specs, item);
        node._mqUpdateSpecs = (candidate: PreviewContentItem) => {
            if (extractMediaSpecs(candidate).length || !specs.childElementCount) fillPreviewSpecs(specs, candidate);
        };
        if (item.Type === 'Series') {
            const nextUpScope = deps.data.scope();
            const nextUp = signal ? createViewLifetime(signal) : undefined;
            void deps.data.nextUpFor(item.Id, nextUp?.signal).then(episode => {
                if (!episode || nextUp?.signal.aborted || !deps.data.sessionLifetime.isActive(nextUpScope)) return;
                deps.remember(episode);
                usePlayback(episode);
                if (node.isConnected) fillPreviewSpecs(specs, episode);
            }).finally(() => { nextUp?.abort(); });
        }
        const actions = previewActions(item, name, play, destination, deps, signal);
        node._mqAttachTrailer = (candidate: PreviewContentItem) => { attachPreviewTrailer(actions, play, candidate, name, deps, signal); };
        node._mqAttachTrailer(item);
        const runtimeText = item.Type !== 'Series' && item.RunTimeTicks ?
            el('span', { text: pct > 0 ? deps.remaining(item) : duration(item.RunTimeTicks) }) : null;
        const meta = previewMeta(item, runtimeText);
        const genres = el('div', { class: 'mqh-pop-genres', hidden: !(item.Genres || []).length },
            (item.Genres || []).slice(0, 3).map(genre => el('span', { text: genre })));
        const overview = el('p', { class: 'mqh-pop-overview', text: item.Overview || '', hidden: !item.Overview });
        const titleText = previewBodyTitle(item);
        const title = titleText ? el('p', { class: 'mqh-pop-title', text: titleText }) : null;
        const artLink = previewDetailsLink(destination, name, 'mqh-hit mqh-pop-art', art, signal);
        node.append(artLink, el('div', { class: 'mqh-pop-body' }, actions, title, meta, specs, genres, overview));
        const usePlayback = deps.playback.attach(play, item, target => {
            deps.setShortcutAttrs(play, target);
            const value = deps.progress(target);
            play.setAttribute('data-action', value > 0 ? 'resume' : 'play');
            const action = value > 0 ? 'Resume ' : 'Play ';
            play.setAttribute('aria-label', target === item ? action + name : 'Play ' + episodeLabel(target));
            if (target !== item) return;
            setPreviewProgress(art, art.querySelector('.mqh-bar'), value);
            if (runtimeText) runtimeText.textContent = (value > 0 ? deps.remaining(item) : duration(item.RunTimeTicks)) as string | null;
        }, false, signal);
        return node;
    };
}

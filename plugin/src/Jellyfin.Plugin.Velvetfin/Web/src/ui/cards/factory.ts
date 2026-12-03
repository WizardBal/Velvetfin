import { el } from '../../core/dom';
import type { ResolvedField } from '../../data/user-state-fields';
import type { ArtworkItem } from '../../media/artwork';
import { episodeLabel } from '../../media/playback';
import type { NativeServerId, NativeServerIdentity } from '../../session/native-client';
import { paintCardBadge } from './badges';

interface CardItem extends ArtworkItem {
    Name?: string;
    SeriesName?: string;
    ProductionYear?: number;
    PremiereDate?: string;
    EndDate?: string;
    ServerId?: string;
    MediaType?: string;
    IsFolder?: boolean;
    ChannelId?: string;
    CollectionType?: string;
}
type ShortcutItem = Pick<CardItem, 'Id' | 'ServerId' | 'Type' | 'MediaType' | 'IsFolder' | 'ChannelId' | 'CollectionType'>;
export type ShortcutAttributes = Record<string, NativeServerId>;
interface CardOptions { action?: string; poster?: boolean; caption?: boolean; tag?: string | null; sourceWidth?: number }
interface CardSizes { home?: string; browse?: string }
interface CardFactoryDependencies {
    api(): NativeServerIdentity | null | undefined;
    userState(): { readPlaybackPosition(item: ShortcutItem): ResolvedField; read(item: CardItem): { __mqUnknown?: string[]; Played?: unknown; UnplayedItemCount?: unknown } };
    prefs: { values?: { cardSizes?: CardSizes | null; cardTitles?: string | null } | null };
    sizeFactors: Record<string, number | undefined>;
    serviceTitleRecord: symbol;
    remember(item: CardItem): void;
    img(src: string | null, className: string, alt: string | undefined, deferred: boolean): HTMLImageElement | null;
    posterUrl(item: CardItem, width: number): string | null;
    logoUrl(item: CardItem, width: number): string | null;
    landscapeArt(item: CardItem, width: number): { url: string | null; titled: boolean };
    imageUrl(id: string | undefined, type: string, tag: string | undefined, width: number): string | null;
    dpr(): number;
    remaining(this: void, item: CardItem): string | null | undefined;
    progress(item: CardItem): number;
    playback(): { attach(button: HTMLButtonElement, item: CardItem, ready: (target: CardItem) => void): unknown };
}
interface CardPresentation {
    cardWidth(this: void, kind: string): number;
    shortcutAttrs(this: void, item: ShortcutItem, extra?: ShortcutAttributes | null): ShortcutAttributes;
    setShortcutAttrs(this: void, node: HTMLElement, item: ShortcutItem): void;
}

/**
 * Build the native Jellyfin action attributes from the current item and state.
 * @param item The title or library acted on by Jellyfin.
 * @param extra Any original caller-supplied attributes.
 * @param deps The current Jellyfin client and playback state.
 * @returns The attributes consumed by native item actions.
 */
function shortcutAttributes(item: ShortcutItem, extra: ShortcutAttributes | null | undefined, deps: CardFactoryDependencies): ShortcutAttributes {
    const attrs: ShortcutAttributes = {
        'data-id': item.Id,
        'data-serverid': item.ServerId || (deps.api() && deps.api()!.serverId!()),
        'data-type': item.Type,
        'data-mediatype': item.MediaType || '',
        'data-isfolder': String(!!item.IsFolder)
    };
    if (item.ChannelId) attrs['data-channelid'] = item.ChannelId;
    if (item.CollectionType) attrs['data-collectiontype'] = item.CollectionType;
    const position = deps.userState().readPlaybackPosition(item);
    if (position.known && typeof position.value === 'number' && position.value) attrs['data-positionticks'] = String(position.value);
    return Object.assign(attrs, extra || {});
}

/**
 * Build the card's deferred poster or landscape image and its title fallback.
 * @param item The visible item record.
 * @param poster Whether the row requests poster artwork.
 * @param name The displayed title.
 * @param width The source width chosen for this card or its batch.
 * @param deps The live image and artwork helpers.
 * @returns The artwork element.
 */
function cardArtwork(item: CardItem, poster: boolean, name: string | undefined,
    width: number, deps: CardFactoryDependencies): HTMLDivElement {
    const art = el('div', { class: 'mqh-art' });
    const title = () => {
        art.classList.add('has-text');
        art.append(el('div', { class: 'mqh-art-text', text: name }));
    };
    if (poster) {
        art.append(deps.img(deps.posterUrl(item, width), 'mqh-img', '', true) || '');
        if (!deps.posterUrl(item, 10)) title();
        return art;
    }
    const picture = deps.landscapeArt(item, width);
    art.append(deps.img(picture.url, 'mqh-img', '', true) || '');
    if (!picture.titled) {
        const logo = deps.logoUrl(item, width * 0.6);
        if (logo) {
            art.classList.add('has-logo');
            art.append(deps.img(logo, 'mqh-art-logo mqh-img', name, true)!);
        } else title();
    }
    return art;
}

const progressWidth = (value: number): string => Number(value.toFixed(1)) + '%';

const progressBar = (value: number): HTMLDivElement => {
    const indicator = el('i');
    indicator.style.width = progressWidth(value);
    return el('div', { class: 'mqh-bar' }, indicator);
};

const yearText = (value: unknown): string => typeof value === 'string' && /^\d{4}/.test(value) ? value.slice(0, 4) : '';

const captionSubtitle = (item: CardItem): string => {
    const year = typeof item.ProductionYear === 'number' && Number.isFinite(item.ProductionYear) ? String(item.ProductionYear) : yearText(item.PremiereDate);
    const end = yearText(item.EndDate);
    if (item.Type === 'Episode') return [episodeLabel(item), item.SeriesName ? item.Name : ''].filter(Boolean).join(' · ') || year;
    return item.Type === 'Series' && year && end > year ? year + '–' + end : year;
};

const resumeSubtitle = (item: CardItem, remaining: CardFactoryDependencies['remaining']): string => {
    if (item.Type === 'Episode') return [episodeLabel(item), remaining(item) || item.Name].filter(Boolean).join(' · ');
    return remaining(item) || (item.ProductionYear ? String(item.ProductionYear) : '');
};

/**
 * Add optional Title + Year captions and update native Resume targets when playback state resolves.
 * @param item The visible title.
 * @param name The title shown on the card.
 * @param kind The rendered card shape.
 * @param action The card's native action.
 * @param caption Whether the card renders in a Browse or library grid.
 * @param parts The existing card, action button, and artwork elements.
 * @param parts.card The card itself.
 * @param parts.hit The native action button.
 * @param parts.art The artwork surface.
 * @param presentation The shared native action attribute helper.
 * @param deps The live playback, progress and duration dependencies.
 */
function attachCardResume(item: CardItem, name: string | undefined, kind: string, action: string, caption: boolean,
    { card, hit, art }: { card: HTMLElement; hit: HTMLButtonElement; art: HTMLElement },
    presentation: CardPresentation, deps: CardFactoryDependencies): void {
    const mode = deps.prefs.values?.cardTitles || 'browse';
    const showTitle = kind === 'continue' || mode === 'all' || (mode === 'browse' && caption);
    let line: HTMLButtonElement | null = null, subtitle: HTMLSpanElement | null = null;
    if (showTitle) {
        const sub = kind === 'continue' ? resumeSubtitle(item, deps.remaining) : captionSubtitle(item);
        subtitle = sub ? el('span', { text: sub }) : null;
        line = el('button', { type: 'button', class: 'mqh-meta-line itemAction', 'data-action': 'link', tabindex: '-1' },
            el('strong', { text: name }), subtitle);
        card.append(line);
    }
    if (action !== 'resume') return;
    deps.playback().attach(hit, item, target => {
        presentation.setShortcutAttrs(card, target);
        if (hit.getAttribute('data-action') !== 'resume') hit.setAttribute('data-action', 'resume');
        const value = deps.progress(target), bar = art.querySelector('.mqh-bar');
        const indicator = bar?.querySelector('i');
        art.classList.toggle('has-progress', value > 0);
        if (value > 0 && indicator) {
            const width = progressWidth(value);
            if (indicator.style.width !== width) indicator.style.width = width;
        } else {
            bar?.remove();
            if (value > 0) art.append(progressBar(value));
        }
        if (!line) return;
        const sub = resumeSubtitle(target, deps.remaining);
        if (!sub && subtitle) { subtitle.remove(); subtitle = null; }
        if (sub && !subtitle) { subtitle = el('span'); line.append(subtitle); }
        if (subtitle && subtitle.textContent !== sub) subtitle.textContent = sub;
    });
}

/**
 * Build visible item and library cards with the runtime's current preferences and native actions.
 * @param deps The runtime's live card dependencies.
 * @returns The card and action attribute helpers used across the runtime.
 */
export function createCardFactory(deps: CardFactoryDependencies) {
    let viewportWidth = window.innerWidth;
    const presentation: CardPresentation = {
        cardWidth: kind => {
            const mobile = viewportWidth < 700, sizes = deps.prefs.values?.cardSizes;
            let columns = mobile ? 1.55 : 5;
            if (kind === 'poster') columns = mobile ? 2.9 : 7;
            const factors = sizes ? [sizes.home, sizes.browse].map(value => deps.sizeFactors[value!] || 1) : [1];
            return Math.min(900, viewportWidth / columns * Math.max(1, ...factors));
        },
        shortcutAttrs: (item, extra) => shortcutAttributes(item, extra, deps),
        setShortcutAttrs(node, item) {
            const attrs = presentation.shortcutAttrs(item);
            for (const [key, value] of Object.entries(attrs)) {
                const attribute = String(value);
                if (node.getAttribute(key) !== attribute) node.setAttribute(key, attribute);
            }
            if (!attrs['data-positionticks'] && node.hasAttribute('data-positionticks')) node.removeAttribute('data-positionticks');
        }
    };
    return {
        ...presentation,
        setViewportWidth: (width: number) => { viewportWidth = width; },
        buildCard(this: void, item: CardItem, kind: string, options?: CardOptions | null) {
            const poster = kind === 'poster' || !!options?.poster;
            const width = options?.sourceWidth ?? presentation.cardWidth(poster ? 'poster' : kind);
            // Mutable visible copies cannot hydrate compact catalog records in place.
            if ((item as CardItem & Record<symbol, unknown>)[deps.serviceTitleRecord]) item = Object.assign({}, item);
            deps.remember(item);
            const name = item.Type === 'Episode' ? (item.SeriesName || item.Name) : item.Name;
            const action = options?.action || 'link';
            const card = el('div', Object.assign({ class: 'mqh-card mqh-card--' + kind, role: 'listitem' }, presentation.shortcutAttrs(item)));
            const label = name + (item.Type === 'Episode' ? ', ' + episodeLabel(item) : '');
            const hit = el('button', { type: 'button', class: 'mqh-hit itemAction', 'data-action': action, 'aria-label': label });
            const art = cardArtwork(item, poster, name, width, deps);
            const percent = kind === 'continue' ? deps.progress(item) : 0;
            if (percent > 0) { art.classList.add('has-progress'); art.append(progressBar(percent)); }
            if (options?.tag) art.append(el('span', { class: 'mqh-tag', text: options.tag }));
            if (kind !== 'continue') paintCardBadge(art, item.Type, deps.userState().read(item));
            hit.append(art);
            card.append(hit);
            attachCardResume(item, name, kind, action, !!options?.caption, { card, hit, art }, presentation, deps);
            return card;
        },
        buildLibraryCard(this: void, view: CardItem, width = presentation.cardWidth('library')) {
            const card = el('div', Object.assign({ class: 'mqh-card mqh-card--library', role: 'listitem' }, presentation.shortcutAttrs(view)));
            const hit = el('button', { type: 'button', class: 'mqh-hit itemAction', 'data-action': 'link', 'aria-label': view.Name });
            const tag = view.ImageTags && (view.ImageTags.Thumb || view.ImageTags.Primary);
            const type = view.ImageTags && view.ImageTags.Thumb ? 'Thumb' : 'Primary';
            // Jellyfin's library image already shows its name; only label libraries without one.
            const art = el('div', { class: 'mqh-art' + (tag ? '' : ' has-text') });
            const image = deps.img(deps.imageUrl(view.Id, type, tag, width * deps.dpr()), 'mqh-img', '', true) || '';
            art.append(image);
            if (!tag) art.append(el('div', { class: 'mqh-art-text', text: view.Name }));
            hit.append(art);
            card.append(hit);
            return card;
        }
    };
}

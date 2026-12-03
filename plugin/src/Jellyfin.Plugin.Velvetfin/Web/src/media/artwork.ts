import { norm } from '../data/collections';

/** Jellyfin metadata used to select artwork. */
export interface ArtworkItem {
    DateLastMediaAdded?: string | null;
    Id?: string;
    Type?: string;
    ImageTags?: Record<string, string | undefined>;
    BackdropImageTags?: string[];
    ParentThumbItemId?: string;
    ParentThumbImageTag?: string;
    ParentBackdropItemId?: string;
    ParentBackdropImageTags?: string[];
    SeriesId?: string;
    SeriesPrimaryImageTag?: string;
    ParentLogoItemId?: string;
    ParentLogoImageTag?: string;
}

/** Backdrop selection also accepts a cached item with its original identifier. */
export type BackdropItem = Omit<ArtworkItem, 'Id'> & { Id?: Exclude<Parameters<typeof norm>[0], undefined> };

type ArtworkImageParameters = { tag: string; quality: number; maxWidth?: number };
interface ArtworkClient { getUrl?: (path: string, params?: ArtworkImageParameters) => string }
interface CropUrlDependencies {
    getApi: () => ArtworkClient | null | undefined;
    getBaseUri: () => string;
    parseUrl: (value: string, base?: string) => URL;
}
export interface ArtworkDependencies extends CropUrlDependencies {
    getDevicePixelRatio: () => number | undefined;
    getTextTitles: () => ReadonlySet<string>;
}

interface CropQuery { changed: boolean; hasMaxWidth: boolean; width: number }
type ImageUrl = (id: BackdropItem['Id'], type: string, tag: string | undefined, width: number) => string | null;
interface LandscapeImage { url: string | null; titled: boolean }

/**
 * Check the current Jellyfin origin and item-image route.
 * @param dependencies Browser URL accessors.
 * @param value Native image source.
 * @returns Whether this source belongs to the current Jellyfin image endpoint.
 */
function sameServerArtwork(dependencies: CropUrlDependencies, value: string): boolean {
    const parsed = dependencies.parseUrl(value, dependencies.getBaseUri());
    const origin = dependencies.parseUrl(dependencies.getBaseUri()).origin;
    const client = dependencies.getApi();
    if (typeof client?.getUrl !== 'function') return false;
    const items = dependencies.parseUrl(client.getUrl('Items/'), dependencies.getBaseUri());
    if (parsed.origin !== origin || items.origin !== origin || !/^https?:$/.test(parsed.protocol)) return false;
    if (!parsed.pathname.toLowerCase().startsWith(items.pathname.toLowerCase())) return false;
    const parts = parsed.pathname.slice(items.pathname.length).split('/');
    return (parts.length === 3 || parts.length === 4) && parts.every(Boolean) && parts[1].toLowerCase() === 'images';
}

/**
 * Remove crop dimensions and adjust an existing maximum width in place.
 * @param part Original query field.
 * @param query Resize state for this image.
 * @param minWidth Minimum requested source width.
 * @returns The retained field, or null when removing it.
 */
function resizeQueryPart(part: string, query: CropQuery, minWidth?: number): string | null {
    const equals = part.indexOf('=');
    const encodedKey = equals < 0 ? part : part.slice(0, equals);
    const key = decodeURIComponent(encodedKey.replace(/\+/g, ' ')).toLowerCase();
    const recordWidth = key === 'fillwidth' || key === 'fillheight' || (minWidth && key === 'width');
    const removeHeight = minWidth && (key === 'height' || key === 'maxheight');
    if (!recordWidth && !removeHeight && key !== 'maxwidth') return part;
    if (removeHeight) { query.changed = true; return null; }

    const size = Number(decodeURIComponent(equals < 0 ? '' : part.slice(equals + 1)));
    const validWidth = Number.isFinite(size) && size > 0;
    if (recordWidth) {
        if (validWidth) query.width = Math.max(query.width, size);
        query.changed = true;
        return null;
    }
    query.hasMaxWidth = true;
    if (minWidth && validWidth && size < minWidth) {
        query.changed = true;
        return encodedKey + '=' + Math.ceil(minWidth);
    }
    return part;
}

/**
 * Rewrite a same-server artwork URL while retaining original query bytes.
 * @param dependencies Browser URL accessors.
 * @param value Native image source.
 * @param minWidth Minimum requested source width.
 * @returns The changed source, or null to keep the original.
 */
function uncropUrl(dependencies: CropUrlDependencies, value: unknown, minWidth?: number): string | null {
    if (typeof value !== 'string' || !value.includes('?')) return null;
    try {
        if (!sameServerArtwork(dependencies, value)) return null;
        const hash = value.indexOf('#');
        const suffix = hash < 0 ? '' : value.slice(hash);
        const address = hash < 0 ? value : value.slice(0, hash);
        const split = address.indexOf('?');
        const query: CropQuery = { changed: false, hasMaxWidth: false, width: 0 };
        const kept = address.slice(split + 1).split('&').map(function (part) {
            return resizeQueryPart(part, query, minWidth);
        }).filter(part => part !== null);
        if (!query.hasMaxWidth && (query.changed || minWidth)) {
            const width = query.width || (minWidth ? 0 : 900);
            kept.push('maxWidth=' + Math.min(4096, Math.max(Math.ceil(width), Math.ceil(minWidth || 0))));
            query.changed = true;
        }
        return query.changed ? address.slice(0, split) + '?' + kept.join('&') + suffix : null;
    } catch {
        // Invalid URLs or percent-encoded dimensions stay owned by Jellyfin.
        return null;
    }
}

/**
 * Recognize native integer-width and integer or decimal density descriptors.
 * @param descriptor Trimmed srcset descriptor.
 * @returns Whether the descriptor is empty or valid.
 */
function validDescriptor(descriptor: string): boolean {
    if (!descriptor) return true;
    const value = descriptor.slice(0, -1), suffix = descriptor.slice(-1);
    if (suffix === 'w') return /^\d+$/.test(value);
    if (suffix !== 'x') return false;
    const parts = value.split('.');
    return parts.length <= 2 && parts.every(part => /^\d+$/.test(part));
}

/**
 * Rewrite native srcset URLs while preserving descriptors and spacing.
 * @param dependencies Browser URL accessors.
 * @param value Native srcset.
 * @param minWidth Minimum requested source width.
 * @returns The changed srcset, or null to keep the original.
 */
function uncropSrcset(dependencies: CropUrlDependencies, value: unknown, minWidth?: number): string | null {
    if (typeof value !== 'string' || !value || /(?:^|[\s,])data:/i.test(value) || /,\S/.test(value)) return null;
    let changed = false, valid = true;
    const candidates = value.split(',').map(function (part) {
        const url = /\S+/.exec(part);
        const end = url ? url.index + url[0].length : 0;
        if (!url || !validDescriptor(part.slice(end).trim())) { valid = false; return part; }
        const next = uncropUrl(dependencies, url[0], minWidth);
        if (!next) return part;
        changed = true;
        return part.slice(0, url.index) + next + part.slice(end);
    });
    return valid && changed ? candidates.join(',') : null;
}

/**
 * Select a still or series artwork ahead of a season or episode's general fallbacks.
 * @param item Jellyfin item metadata.
 * @param width Requested artwork width.
 * @param imageUrl Image URL builder.
 * @returns The preferred artwork when present.
 */
function episodicImage(item: BackdropItem, width: number, imageUrl: ImageUrl): LandscapeImage | null {
    const primary = item.ImageTags?.Primary;
    if (item.Type === 'Episode' && primary) return { url: imageUrl(item.Id, 'Primary', primary, width), titled: false };
    if (item.ParentThumbItemId && item.ParentThumbImageTag) return { url: imageUrl(item.ParentThumbItemId, 'Thumb', item.ParentThumbImageTag, width), titled: true };
    if (item.ParentBackdropItemId && item.ParentBackdropImageTags?.length) return { url: imageUrl(item.ParentBackdropItemId, 'Backdrop', item.ParentBackdropImageTags[0], width), titled: false };
    return primary ? { url: imageUrl(item.Id, 'Primary', primary, width), titled: false } : null;
}

/**
 * Select landscape artwork in the order used by Velvetfin cards.
 * @param item Jellyfin item metadata.
 * @param width Requested artwork width.
 * @param imageUrl Image URL builder.
 * @returns Artwork URL and whether it contains the title.
 */
function landscapeImage(item: BackdropItem, width: number, imageUrl: ImageUrl): LandscapeImage {
    if (item.Type === 'Episode' || item.Type === 'Season') {
        const preferred = episodicImage(item, width, imageUrl);
        if (preferred) return preferred;
    }
    const tags = item.ImageTags;
    if (tags?.Thumb) return { url: imageUrl(item.Id, 'Thumb', tags.Thumb, width), titled: true };
    if (item.BackdropImageTags?.length) return { url: imageUrl(item.Id, 'Backdrop', item.BackdropImageTags[0], width), titled: false };
    if (item.ParentBackdropItemId && item.ParentBackdropImageTags?.length) return { url: imageUrl(item.ParentBackdropItemId, 'Backdrop', item.ParentBackdropImageTags[0], width), titled: false };
    if (tags?.Primary) return { url: imageUrl(item.Id, 'Primary', tags.Primary, width), titled: false };
    return { url: null, titled: false };
}

/**
 * Create the artwork helpers without reading browser state during startup.
 * @param dependencies Live browser and settings accessors.
 * @returns Artwork URL and selection helpers for the runtime.
 */
export function createArtwork(dependencies: ArtworkDependencies) {
    const dpr = () => Math.min(dependencies.getDevicePixelRatio() || 1, 2);
    const imageUrl = (id: BackdropItem['Id'], type: string, tag: string | undefined, maxWidth?: number, index?: number) => {
        if (!id || !tag) return null;
        const client = dependencies.getApi();
        const params: ArtworkImageParameters = { tag, quality: 90 };
        if (maxWidth) params.maxWidth = Math.round(maxWidth);
        return client!.getUrl!('Items/' + id + '/Images/' + type + (index ? '/' + index : ''), params);
    };
    const landscapeArt = (item: BackdropItem, width: number) => landscapeImage(item, width * dpr(), imageUrl);
    return {
        imageUrl, dpr, landscapeArt,
        uncroppedCardUrl: (value: unknown, minWidth?: number) => uncropUrl(dependencies, value, minWidth),
        uncroppedCardSrcset: (value: unknown, minWidth?: number) => uncropSrcset(dependencies, value, minWidth),
        backdropUrl: (item: BackdropItem, width: number) => {
            const w = width * dpr();
            if (item.BackdropImageTags?.length) return imageUrl(item.Id, 'Backdrop', item.BackdropImageTags[0], w);
            if (item.ParentBackdropItemId && item.ParentBackdropImageTags?.length) return imageUrl(item.ParentBackdropItemId, 'Backdrop', item.ParentBackdropImageTags[0], w);
            return landscapeArt(item, width).url;
        },
        posterUrl: (item: ArtworkItem, width: number) => {
            const w = width * dpr(), primary = item.ImageTags?.Primary;
            if (primary && item.Type !== 'Episode') return imageUrl(item.Id, 'Primary', primary, w);
            if (item.SeriesId && item.SeriesPrimaryImageTag) return imageUrl(item.SeriesId, 'Primary', item.SeriesPrimaryImageTag, w);
            return primary ? imageUrl(item.Id, 'Primary', primary, w) : null;
        },
        logoUrl: (item: ArtworkItem, width: number) => {
            const w = width * dpr(), text = dependencies.getTextTitles();
            if (item.ImageTags?.Logo && !text.has(norm(item.Id))) return imageUrl(item.Id, 'Logo', item.ImageTags.Logo, w);
            if (item.ParentLogoItemId && item.ParentLogoImageTag && !text.has(norm(item.ParentLogoItemId))) return imageUrl(item.ParentLogoItemId, 'Logo', item.ParentLogoImageTag, w);
            return null;
        }
    };
}

import type { ActorScope } from '../../storage/scope';

type SvgElementSpec = readonly [string, Readonly<Record<string, string>>];

/** Minimal Jellyfin API client surface needed to list and address local service logos. */
export interface ServiceLogoClient {
    getUrl(this: void, path: string, params?: Record<string, string>): string;
    getJSON?(this: void, url: string): Promise<unknown>;
}

interface LogoCacheEntry {
    revision: number;
    logos: Record<string, string> | null;
    pending: Promise<Record<string, string>> | null;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const VALID_KEY = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const VALID_TAG = /^[a-f0-9]{8,32}$/;
const LOGO_REVISION = Symbol.for('velvetfin.serviceLogoRevision');

const SERVICE_BRAND_RGB = new Map<string, string>([
    ['netflix', '229 9 20'],
    ['hbo', '147 83 255'],
    ['prime', '0 168 225'],
    ['apple', '176 184 200'],
    ['hulu', '28 231 131'],
    ['paramount', '20 120 255'],
    ['disney', '36 146 255'],
    ['showtime', '224 28 48'],
    ['peacock', '250 185 10'],
]);

const DEFAULT_MARK: readonly SvgElementSpec[] = [
    ['rect', { x: '4', y: '4', width: '7', height: '7', rx: '2', fill: 'currentColor' }],
    ['rect', { x: '13', y: '4', width: '7', height: '7', rx: '2', fill: 'currentColor', opacity: '0.68' }],
    ['rect', { x: '4', y: '13', width: '7', height: '7', rx: '2', fill: 'currentColor', opacity: '0.68' }],
    ['rect', { x: '13', y: '13', width: '7', height: '7', rx: '2', fill: 'currentColor' }],
];

// Neutral, original geometric cinema/broadcast glyphs (no third-party logos or trademarks).
const SERVICE_MARKS = new Map<string, readonly SvgElementSpec[]>([
    ['netflix', [
        ['rect', { x: '4', y: '4.5', width: '4.2', height: '15', rx: '1.2', fill: 'currentColor' }],
        ['rect', { x: '9.9', y: '4.5', width: '4.2', height: '15', rx: '1.2', fill: 'currentColor', opacity: '0.68' }],
        ['rect', { x: '15.8', y: '4.5', width: '4.2', height: '15', rx: '1.2', fill: 'currentColor' }],
    ]],
    ['hbo', [
        ['polygon', { points: '12,3.5 20.5,12 12,20.5 3.5,12', fill: 'none', stroke: 'currentColor', 'stroke-width': '2.2' }],
        ['circle', { cx: '12', cy: '12', r: '2.6', fill: 'currentColor' }],
    ]],
    ['prime', [
        ['rect', { x: '3.5', y: '5.5', width: '17', height: '13', rx: '2.8', fill: 'none', stroke: 'currentColor', 'stroke-width': '2' }],
        ['path', { d: 'M10 9l5.2 3-5.2 3z', fill: 'currentColor' }],
    ]],
    ['apple', [
        ['rect', { x: '3.5', y: '4.5', width: '17', height: '11.5', rx: '2.4', fill: 'none', stroke: 'currentColor', 'stroke-width': '2' }],
        ['path', { d: 'M8 19.5h8', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round' }],
    ]],
    ['hulu', [
        ['rect', { x: '4', y: '12.5', width: '4.2', height: '7.5', rx: '1.6', fill: 'currentColor' }],
        ['rect', { x: '9.9', y: '8.5', width: '4.2', height: '11.5', rx: '1.6', fill: 'currentColor' }],
        ['rect', { x: '15.8', y: '4.5', width: '4.2', height: '15.5', rx: '1.6', fill: 'currentColor' }],
    ]],
    ['paramount', [
        ['path', { d: 'M4 17.5L12 5.5l8 12z', fill: 'none', stroke: 'currentColor', 'stroke-width': '2.1', 'stroke-linejoin': 'round' }],
        ['circle', { cx: '12', cy: '13.6', r: '1.9', fill: 'currentColor' }],
    ]],
    ['disney', [
        ['path', { d: 'M12 3.8l2 5.2 5.2 2-5.2 2-2 5.2-2-5.2-5.2-2 5.2-2z', fill: 'currentColor' }],
    ]],
    ['showtime', [
        ['circle', { cx: '12', cy: '12', r: '8', fill: 'none', stroke: 'currentColor', 'stroke-width': '2' }],
        ['path', { d: 'M10 8.8l5.6 3.2-5.6 3.2z', fill: 'currentColor' }],
    ]],
    ['peacock', [
        ['circle', { cx: '12', cy: '12', r: '2.4', fill: 'currentColor' }],
        ['path', { d: 'M7.5 16.5a6.4 6.4 0 0 1 0-9M16.5 7.5a6.4 6.4 0 0 1 0 9', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round' }],
        ['path', { d: 'M4.8 19.2a10.2 10.2 0 0 1 0-14.4M19.2 4.8a10.2 10.2 0 0 1 0 14.4', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.7', 'stroke-linecap': 'round', opacity: '0.68' }],
    ]],
]);

const logoCaches = new WeakMap<object, LogoCacheEntry>();

/**
 * Compute the combined logo cache revision for the active client and Services generation.
 * @param scope Active actor scope owning the rendered Streaming Services section.
 * @param baseRevision Services invalidation counter (`services.generation`).
 * @returns Combined cache key combining Services invalidation and admin logo edits.
 */
export function serviceLogoRevision(scope: ActorScope, baseRevision: number): number {
    const client = logoClient(scope);
    const local: unknown = client ? Reflect.get(client, LOGO_REVISION) : 0;
    return baseRevision + (typeof local === 'number' ? local : 0);
}

/**
 * Invalidate cached service logo tags on the shared API client after an admin upload or removal.
 * @param client Active Jellyfin API client.
 */
export function invalidateClientServiceLogos(client: object): void {
    const current: unknown = Reflect.get(client, LOGO_REVISION);
    Reflect.set(client, LOGO_REVISION, (typeof current === 'number' ? current : 0) + 1);
    logoCaches.delete(client);
}

/**
 * Look up the signature RGB triplet for a built-in streaming service key.
 * @param key Normalized service group key.
 * @returns Space-separated RGB triplet, or null for custom/Other groups.
 */
export function serviceBrandRgb(key: string): string | null {
    return SERVICE_BRAND_RGB.get(key) ?? null;
}

/**
 * Build an original offline geometric SVG emblem representing a streaming service.
 * @param key Normalized service group key.
 * @returns Decorative SVG element sized to inherit CSS font/text color.
 */
export function buildServiceMarkSvg(key: string): SVGSVGElement {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('class', 'mqh-svc-glyph');
    svg.setAttribute('aria-hidden', 'true');
    const shapes = SERVICE_MARKS.get(key) ?? DEFAULT_MARK;
    for (const [tag, attrs] of shapes) {
        const node = document.createElementNS(SVG_NS, tag);
        for (const [attr, value] of Object.entries(attrs)) {
            node.setAttribute(attr, value);
        }
        svg.append(node);
    }
    return svg;
}

/**
 * Resolve the Jellyfin API client interface from an actor scope or global fallback.
 * @param scope Active actor scope owning the request.
 * @returns Validated client helpers, or null when offline/unconfigured.
 */
function logoClient(scope: ActorScope | null | undefined): ServiceLogoClient | null {
    const candidate = scope?.client ?? (window as { ApiClient?: unknown }).ApiClient;
    if (!candidate || typeof candidate !== 'object') return null;
    const client = candidate as Partial<ServiceLogoClient>;
    if (typeof client.getUrl !== 'function') return null;
    return candidate as ServiceLogoClient;
}

/**
 * Build a cache-busted server URL for a locally uploaded streaming service logo.
 * @param client Jellyfin API client providing endpoint resolution.
 * @param key Validated service identifier.
 * @param tag Content hash tag returned by `/Velvetfin/ServiceLogos`.
 * @returns Absolute/relative image URL on the user's Jellyfin server.
 */
export function serviceLogoUrl(client: Pick<ServiceLogoClient, 'getUrl'>, key: string, tag: string): string {
    return client.getUrl('Velvetfin/ServiceLogos/' + encodeURIComponent(key), { tag });
}

/**
 * Validate and extract the map of service key to logo hash tag from an API response.
 * @param raw Raw JSON payload returned by `/Velvetfin/ServiceLogos`.
 * @returns Map linking valid service keys to valid content hash tags.
 */
export function parseServiceLogoMap(raw: unknown): Map<string, string> {
    const parsed = new Map<string, string>();
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return parsed;
    for (const [key, entry] of Object.entries(raw)) {
        if (!VALID_KEY.test(key) || !entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
        const tag = (entry as { tag?: unknown }).tag;
        if (typeof tag === 'string' && VALID_TAG.test(tag)) parsed.set(key, tag);
    }
    return parsed;
}

const urlMapFromTags = (client: Pick<ServiceLogoClient, 'getUrl'>, record: Record<string, string>): Map<string, string> => {
    const urls = new Map<string, string>();
    for (const [key, tag] of Object.entries(record)) {
        urls.set(key, serviceLogoUrl(client, key, tag));
    }
    return urls;
};

/**
 * Read synchronously cached local logo URLs for the given actor scope and invalidation generation.
 * @param scope Active actor scope owning the rendered Streaming Services section.
 * @param revision Services invalidation counter bumped when an admin updates logos.
 * @returns Cached key-to-URL map when fresh, or null when a fetch is required.
 */
export function peekServiceLogos(scope: ActorScope, revision: number): Map<string, string> | null {
    const client = logoClient(scope);
    if (!client) return new Map();
    const cached = logoCaches.get(client);
    if (!cached || cached.revision !== revision || !cached.logos) return null;
    return urlMapFromTags(client, cached.logos);
}

/**
 * Load and cache the server's uploaded streaming service logo URLs for the active client and generation.
 * @param scope Active actor scope owning the rendered Streaming Services section.
 * @param revision Services invalidation counter bumped when an admin updates logos.
 * @returns Resolved key-to-URL map (empty map if none saved or endpoint unavailable).
 */
export async function loadServiceLogos(scope: ActorScope, revision: number): Promise<Map<string, string>> {
    const client = logoClient(scope);
    if (!client || typeof client.getJSON !== 'function') return new Map();
    const existing = logoCaches.get(client);
    if (existing && existing.revision === revision && existing.pending) {
        return urlMapFromTags(client, await existing.pending);
    }
    const entry: LogoCacheEntry = { revision, logos: null, pending: null };
    const fetchLogos = Promise.resolve(client.getJSON(client.getUrl('Velvetfin/ServiceLogos'))).then(
        raw => {
            const record = Object.fromEntries(parseServiceLogoMap(raw));
            entry.logos = record;
            entry.pending = null;
            return record;
        },
        () => {
            entry.logos = {};
            entry.pending = null;
            return {};
        }
    );
    entry.pending = fetchLogos;
    logoCaches.set(client, entry);
    return urlMapFromTags(client, await fetchLogos);
}

/**
 * Render either an uploaded local logo image (with geometric fallback on error) or the built-in emblem.
 * @param slot Container element receiving either an `<img>` or decorative SVG mark.
 * @param key Normalized service key for fallback emblem rendering.
 * @param logoUrl Cache-busted logo URL, or null to show the built-in emblem.
 */
export function renderServiceBrand(slot: HTMLElement, key: string, logoUrl: string | null): void {
    if (!logoUrl) {
        slot.classList.remove('is-logo');
        slot.replaceChildren(buildServiceMarkSvg(key));
        return;
    }
    const image = document.createElement('img');
    image.alt = '';
    image.className = 'mqh-svc-logo';
    image.decoding = 'async';
    image.loading = 'lazy';
    image.src = logoUrl;
    image.onerror = () => {
        image.onerror = null;
        renderServiceBrand(slot, key, null);
    };
    slot.classList.add('is-logo');
    slot.replaceChildren(image);
}

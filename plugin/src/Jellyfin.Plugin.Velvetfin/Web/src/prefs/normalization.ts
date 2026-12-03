import { objectRecord, own, type ServiceGroupChoices } from './service-groups';
import type { ActorScope } from '../storage/scope';
import { SETTINGS_SCHEMA } from '../config/schema';

type Toggle = 'on' | 'off';
type HomeOrientation = 'vertical' | 'horizontal';
type ArtFit = 'cover' | 'contain';
type CardTitles = 'off' | 'browse' | 'all';
type ServiceStyle = 'tiles' | 'rows' | 'bar' | 'off';
type CardSize = 'small' | 'medium' | 'large' | 'x-large';
type CardSizeKey = 'home' | 'browse' | 'library' | 'seasons' | 'episodes' | 'details';
type CardSizes = Partial<Record<CardSizeKey, CardSize>>;
type CustomPrefs = Record<string, string | null>;
export type PinnedRowKind = 'collection' | 'playlist' | 'tag';
export interface PinnedRow { id: string; kind: PinnedRowKind; value: string; name: string }

export interface PreferenceValues {
    home: Toggle;
    theme: Toggle;
    motion: Toggle;
    infiniteScroll: Toggle;
    libraryBrowse: Toggle;
    cardBadges: Toggle;
    homeWatched: Toggle;
    sidebar: Toggle;
    homeOrientation: HomeOrientation;
    cardTitles: CardTitles;
    artFit: ArtFit;
    rowsOff: string[];
    rowsOrder: string[];
    pinnedRows: PinnedRow[];
    libsHidden: string[] | null;
    services: ServiceStyle | null;
    look: object | null;
    hero: string | null;
    cardSizes: CardSizes;
    serviceGroups: ServiceGroupChoices;
}

export interface DisplayPreferencesRecord extends Record<string, unknown> {
    CustomPrefs: CustomPrefs;
}

interface LocalRecord {
    version: 1;
    serverId: unknown;
    userId: unknown;
    values: Record<string, unknown> & { libsHidden: string[] | null };
}

interface NormalizationOwner {
    blank(): PreferenceValues;
    sanitize(cached: unknown): PreferenceValues;
}

interface NormalizationDependencies {
    cardSizeKeys: readonly CardSizeKey[];
    cardSizeFactors: Record<CardSize, number>;
    getHeroChoices(this: void): ReadonlyArray<{ key: string }>;
    cleanServiceGroups(this: void, choices: unknown): ServiceGroupChoices;
}

const ownPrefs = new Set([
    'home', 'theme', 'motion', 'infiniteScroll', 'libraryBrowse', 'cardBadges', 'homeWatched', 'sidebar', 'homeOrientation', 'cardTitles', 'artFit', 'rowsOff', 'rowsOrder', 'pinnedRows', 'libsCustom', 'libsHidden',
    'services', 'look', 'hero', 'cardSizes', 'serviceGroups'
]);

const strings = (value: unknown): value is string[] =>
    Array.isArray(value) && value.every(id => typeof id === 'string');

/**
 * Create fresh defaults for one preference owner or draft.
 * @returns Fresh preference values and nested collections.
 */
export function blankPreferences(): PreferenceValues {
    return {
        home: 'on', theme: 'on', motion: 'on', infiniteScroll: 'on', libraryBrowse: 'on', cardBadges: 'on', homeWatched: 'off', sidebar: 'off', homeOrientation: 'vertical', cardTitles: 'browse', artFit: 'cover',
        rowsOff: [], rowsOrder: [], pinnedRows: [], libsHidden: null, services: null, look: null, hero: null, cardSizes: {},
        serviceGroups: { hidden: [], custom: {}, order: [] }
    };
}

const validLocalValues = (values: unknown): values is LocalRecord['values'] =>
    objectRecord(values) && own(values, 'libsHidden') && (values.libsHidden === null || strings(values.libsHidden));

/**
 * Read a locally cached record only when its persisted identity matches.
 * @param raw The stored string or absent entry.
 * @param scope The requested user and server identity.
 * @returns The owned record, or no usable record.
 */
export function readLocalPreferenceRecord(raw: string | null, scope: Pick<ActorScope, 'server' | 'uid'>): LocalRecord | null {
    try {
        const record = JSON.parse(raw!) as unknown;
        if (!objectRecord(record) || record.version !== 1 || record.serverId !== scope.server || record.userId !== scope.uid) return null;
        if (!validLocalValues(record.values)) return null;
        return record as unknown as LocalRecord;
    } catch {
        return null;
    }
}

const plainRecord = (value: unknown): value is Record<string, unknown> => {
    if (!objectRecord(value)) return false;
    // Native and test clients can return records from a different realm.
    const proto = Object.getPrototypeOf(value) as { constructor?: unknown } | null;
    return proto === null || (own(proto, 'constructor') && typeof proto.constructor === 'function' && proto.constructor.name === 'Object');
};

const validStoredValue = (current: Record<string, unknown>, key: string): boolean =>
    typeof Reflect.get(current, key) === 'string' || (Reflect.get(current, key) === null && !ownPrefs.has(key));

/**
 * Require a readable current record before a load or a full-record save.
 * @param record The value read from Jellyfin.
 * @returns The same validated record, including opaque native fields.
 */
export function requireDisplayPreferencesRecord(record: unknown): DisplayPreferencesRecord {
    if (plainRecord(record) && plainRecord(record.CustomPrefs)) {
        const current = record.CustomPrefs;
        // Jellyfin can supply null for its own tvhome and dashboardTheme keys.
        if (Object.keys(current).every(key => validStoredValue(current, key))) {
            return record as DisplayPreferencesRecord;
        }
    }
    throw new Error('Unreadable display preferences record');
}

const toggle = (value: unknown): value is Toggle => value === 'on' || value === 'off';

const serviceStyles: ReadonlySet<unknown> = new Set<ServiceStyle>(['tiles', 'rows', 'bar', 'off']);

const sanitizeLook = (raw: unknown): Record<string, unknown> | null => {
    if (!objectRecord(raw)) return null;
    const look: Record<string, unknown> = {};
    const { cornerRadius, glassBlur } = SETTINGS_SCHEMA.ranges;
    const inRange = (val: unknown, range: { min: number; max: number }): val is number =>
        typeof val === 'number' && Number.isFinite(val) && val >= range.min && val <= range.max;
    if (typeof raw.accent === 'string' && /^#[0-9a-f]{6}$/i.test(raw.accent)) look.accent = raw.accent;
    if (['graphite', 'oled', 'midnight'].includes(raw.background as string)) look.background = raw.background;
    if (raw.play === 'white' || raw.play === 'accent') look.play = raw.play;
    if (inRange(raw.radius, cornerRadius)) look.radius = raw.radius;
    if (inRange(raw.blur, glassBlur)) look.blur = raw.blur;
    return Object.keys(look).length ? look : null;
};

const sanitizeCardSizes = (deps: NormalizationDependencies, target: CardSizes, values: Record<string, unknown>): void => {
    for (const key of deps.cardSizeKeys) {
        if (own(deps.cardSizeFactors, Reflect.get(values, key) as CardSize)) Reflect.set(target, key, Reflect.get(values, key));
    }
};

const sanitizePinnedRows = (raw: unknown): PinnedRow[] => Array.isArray(raw) ? raw.reduce<PinnedRow[]>((out, e) => {
    const o = objectRecord(e) ? e : null, id = o?.id, kind = o?.kind;
    const val = typeof o?.value === 'string' ? o.value.trim() : '', name = typeof o?.name === 'string' ? o.name.trim().slice(0, 60) : '';
    if (out.length < 12 && typeof id === 'string' && /^[a-z0-9_-]{1,48}$/.test(id) && !out.some(p => p.id === id) &&
        (kind === 'collection' || kind === 'playlist' || kind === 'tag') && val && name && val.length <= 80) {
        out.push({ id, kind, value: val, name });
    }
    return out;
}, []) : [];

/**
 * Normalize the preferences consumed by the browser while retaining the current draft shapes.
 * @param deps Current configuration and shared service-group normalization.
 * @param owner The existing defaults provider.
 * @param cached The source of decoded or locally cached preferences.
 * @returns The normalized values.
 */
function sanitizePreferences(deps: NormalizationDependencies, owner: NormalizationOwner, cached: unknown): PreferenceValues {
    const values = owner.blank();
    const input = cached && typeof cached === 'object' ? cached as Record<string, unknown> : {};
    for (const key of ['home', 'theme', 'motion', 'infiniteScroll', 'libraryBrowse', 'cardBadges', 'homeWatched', 'sidebar'] as const) {
        const value = Reflect.get(input, key);
        if (toggle(value)) Reflect.set(values, key, value);
    }
    if (input.homeOrientation === 'vertical' || input.homeOrientation === 'horizontal') values.homeOrientation = input.homeOrientation;
    if (input.artFit === 'cover' || input.artFit === 'contain') values.artFit = input.artFit;
    if (['off', 'browse', 'all'].includes(input.cardTitles as string)) values.cardTitles = input.cardTitles as CardTitles;
    if (strings(input.rowsOff)) values.rowsOff = input.rowsOff;
    if (strings(input.rowsOrder)) values.rowsOrder = input.rowsOrder;
    values.pinnedRows = sanitizePinnedRows(input.pinnedRows);
    if (strings(input.libsHidden)) values.libsHidden = input.libsHidden;
    if (serviceStyles.has(input.services)) values.services = input.services as ServiceStyle;
    values.look = sanitizeLook(input.look);
    if (objectRecord(input.cardSizes)) sanitizeCardSizes(deps, values.cardSizes, input.cardSizes);
    values.serviceGroups = deps.cleanServiceGroups(input.serviceGroups);
    const sources = deps.getHeroChoices().map(choice => choice.key);
    if (sources.includes(input.hero as string)) values.hero = input.hero as string;
    return values;
}

const decodeJson = (current: CustomPrefs, key: 'look' | 'cardSizes' | 'serviceGroups' | 'pinnedRows'): unknown => {
    try {
        return Reflect.get(current, key) ? JSON.parse(Reflect.get(current, key) as string) as unknown : null;
    } catch {
        return null;
    }
};

const decodeIds = (value: unknown): string[] =>
    typeof value === 'string' ? value.split(',').filter(Boolean) : [];

/**
 * Decode the stored strings independently so one malformed field does not erase others.
 * @param owner The current sanitizer owner.
 * @param record The validated Jellyfin preferences envelope.
 * @returns The decoded preferences.
 */
function decodePreferences(owner: NormalizationOwner, record: DisplayPreferencesRecord): PreferenceValues {
    const current = record.CustomPrefs;
    const look = decodeJson(current, 'look'), cardSizes = decodeJson(current, 'cardSizes'),
        serviceGroups = decodeJson(current, 'serviceGroups'), pinnedRows = decodeJson(current, 'pinnedRows');
    return owner.sanitize(Object.assign({}, current, {
        rowsOff: decodeIds(current.rowsOff),
        rowsOrder: decodeIds(current.rowsOrder),
        pinnedRows,
        libsHidden: current.libsCustom === '1' ? decodeIds(current.libsHidden) : null,
        look, cardSizes, serviceGroups
    }));
}

/**
 * Create the normalization methods used by the existing Prefs controller.
 * @param deps The live configuration and shared preference helpers.
 * @returns Methods that operate on the current Prefs owner.
 */
export function createPreferenceNormalization(deps: NormalizationDependencies) {
    return {
        blank: blankPreferences,
        readLocalRecord: readLocalPreferenceRecord,
        sanitize(this: NormalizationOwner, cached: unknown) { return sanitizePreferences(deps, this, cached); },
        decode(this: NormalizationOwner, record: DisplayPreferencesRecord) { return decodePreferences(this, record); }
    };
}

import { norm } from './collections';
import type { PlaybackState } from '../media/playback';
import type { ActorScope } from '../storage/scope';

type UserData = Record<string, unknown>;
interface UserStateItem { Id?: Exclude<Parameters<typeof norm>[0], undefined>; UserData?: unknown }
interface FieldToken { at: number; revision: number; kind: string }
interface StoredEntry {
    patch?: UserData;
    state?: Map<string, unknown>;
    versions?: Map<string, number>;
    times?: Map<string, number>;
    revision: number;
}
type FieldEntry = Required<StoredEntry>;
export type ResolvedField = { known: false } | { known: true; value: unknown };
interface UserFieldRead {
    id: string;
    data: object;
    entry: StoredEntry | null | undefined;
    valid: boolean;
    revision: number;
}
export type ReadUserData = UserData & {
    __mqUnknown: string[];
    Played?: boolean;
    IsFavorite?: boolean;
    LastPlayedDate?: string | null;
    PlaybackPositionTicks?: number;
    PlayedPercentage?: number;
};
interface FieldOwner<Token extends FieldToken> {
    values: Map<string, StoredEntry>;
    writes: Map<string, { event: boolean }>;
    failures: Map<string, number>;
    epoch: number;
    floor: number;
    fields: string[];
    ensure(scope: ActorScope): void;
    begin(scope: ActorScope): Token;
    isCurrentRevision(token: unknown): token is Token;
    queuePaint(id: string): void;
    flushPaint(): void;
    valid(key: string, value: unknown): boolean;
    entry(id: string): StoredEntry | undefined;
    canPublish(id: unknown, data: unknown, token: unknown): data is UserData;
    normalizeEntry(entry: StoredEntry | null | undefined): FieldEntry;
    store(id: string, entry: FieldEntry): void;
    acceptField(entry: FieldEntry, id: string, key: string, value: unknown, token: Token): boolean;
    publish(id: string, data: unknown, token: Token): boolean;
    read(item: UserStateItem | null | undefined): ReadUserData;
}
interface FieldDependencies {
    data: { scope(): ActorScope };
    stateRequest(item: UserStateItem): unknown;
    unknownField: symbol;
}

const ENTRY_LIMIT = 5000;

/**
 * Validate one user-data field against the native value shape.
 * @param key The user-data field.
 * @param value The value to validate.
 * @returns Whether the value is valid for that field.
 */
function validUserField(key: string, value: unknown): boolean {
    if (key === 'IsFavorite' || key === 'Played') return typeof value === 'boolean';
    if (value === null) return key === 'LastPlayedDate' || key === 'UnplayedItemCount';
    if (key === 'LastPlayedDate') return typeof value === 'string' && value.length <= 64;
    return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

/**
 * Touch the requested entry in the bounded actor-owned store.
 * @param this The live UserState receiver.
 * @param id The normalized title ID.
 * @returns The retained entry if present.
 */
function userFieldEntry(this: Pick<FieldOwner<FieldToken>, 'values'>, id: string): StoredEntry | undefined {
    const entry = this.values.get(id);
    if (entry) { this.values.delete(id); this.values.set(id, entry); }
    return entry;
}

/**
 * Check ownership and input shape before accepting native user data.
 * @param this The live UserState receiver.
 * @param id The normalized title ID.
 * @param data The native user-data value.
 * @param token The token identifying its actor and revision.
 * @returns Whether the value can be considered for publication.
 */
function canPublishUserFields<Token extends FieldToken>(this: FieldOwner<Token>, id: unknown, data: unknown, token: unknown): data is UserData {
    return this.isCurrentRevision(token) && typeof id === 'string' && !!id && id.length <= 128 && !!data && typeof data === 'object' && !Array.isArray(data);
}

/**
 * Initialize the field maps, retaining identity for older patch-only entries.
 * @param entry The retained entry if present.
 * @returns The normalized entry and all its field ledgers.
 */
function normalizeUserFieldEntry(entry: StoredEntry | null | undefined): FieldEntry {
    if (!entry) return { patch: {}, state: new Map(), versions: new Map(), times: new Map(), revision: 0 };
    if (!(entry.versions instanceof Map)) entry.versions = new Map();
    if (!(entry.state instanceof Map)) entry.state = new Map(Object.entries(entry.patch || {}));
    if (!(entry.times instanceof Map)) entry.times = new Map();
    return entry as FieldEntry;
}

/**
 * Store a revision and invalidate evicted values for any mounted controls.
 * @param this The live UserState receiver.
 * @param id The normalized title ID.
 * @param entry The revised field values and provenance.
 */
function storeUserFields<Token extends FieldToken>(this: FieldOwner<Token>, id: string, entry: FieldEntry): void {
    entry.patch = Object.fromEntries(this.fields.map(key => [key, entry.state.get(key)]));
    this.values.set(id, entry);
    while (this.values.size > ENTRY_LIMIT) {
        const [oldestId, oldest] = this.values.entries().next().value!;
        this.floor = Math.max(this.floor, oldest.revision || 0);
        this.values.delete(oldestId);
        this.queuePaint(oldestId);
    }
    this.queuePaint(id);
}

/**
 * Record a field only when its revision and pending-write rules allow it.
 * @param this The live UserState receiver.
 * @param entry The retained title entry.
 * @param id The normalized title ID.
 * @param key The field being offered.
 * @param value The native field value.
 * @param token The token identifying its actor and revision.
 * @returns Whether the field was accepted.
 */
function acceptUserField<Token extends FieldToken>(this: FieldOwner<Token>, entry: FieldEntry, id: string, key: string, value: unknown, token: Token): boolean {
    if (!this.valid(key, value)) return false;
    const write = this.writes.get(id + '|' + key);
    if (write && token.kind === 'read') return false;
    if (write && token.kind === 'event') write.event = true;
    const prior = entry.versions.get(key);
    if (prior === undefined && token.revision <= this.floor) return false;
    if (prior !== undefined && token.revision < prior) return false;
    entry.state.set(key, value);
    entry.versions.set(key, token.revision);
    entry.times.set(key, token.at);
    entry.revision = Math.max(entry.revision || 0, token.revision);
    return true;
}

/**
 * Merge only fields accepted for the current title and actor.
 * @param this The live UserState receiver.
 * @param id The normalized title ID.
 * @param data The incoming native fields.
 * @param token The token identifying their actor and revision.
 * @returns Whether any field was accepted.
 */
function publishUserFields<Token extends FieldToken>(this: FieldOwner<Token>, id: string, data: unknown, token: Token): boolean {
    if (!this.canPublish(id, data, token)) return false;
    const previous = this.entry(id);
    if (!previous && token.revision <= this.floor) return false;
    const entry = this.normalizeEntry(previous), incoming = new Map(Object.entries(data));
    let accepted = false;
    for (const key of this.fields) {
        if (incoming.has(key) && this.acceptField(entry, id, key, incoming.get(key), token)) accepted = true;
    }
    if (!accepted) return false;
    this.store(id, entry);
    if (token.kind === 'event') this.failures.delete(id);
    return true;
}

/**
 * Prefer the retained field when a pending write blocks a cached incoming read.
 * @param owner The live UserState receiver.
 * @param unknownField The existing marker for deliberately uncertain values.
 * @param key The field being resolved.
 * @param read The caller's current ownership, revision and retained title state.
 * @param has Whether the native response supplies this field.
 * @param incoming The native field value when present.
 * @returns The field value or an explicit unknown state.
 */
function readUserField<Token extends FieldToken>(owner: FieldOwner<Token>, unknownField: symbol, key: string,
    read: UserFieldRead, has: boolean, incoming: unknown): ResolvedField {
    const { entry, valid, revision, id } = read;
    const field = entry?.versions instanceof Map ? entry.versions.get(key) : undefined;
    const pending = owner.writes.has(id + '|' + key);
    if (field !== undefined && (pending || field >= revision || !has)) {
        const value = entry!.state!.get(key);
        if (value === unknownField) return { known: false };
        return { known: true, value };
    }
    if (pending) return { known: false };
    if (id.length <= 128 && valid && (revision > owner.floor || owner.floor === 0) && has && owner.valid(key, incoming)) {
        return { known: true, value: incoming };
    }
    return { known: false };
}

/**
 * Read native data once and keep modeled fields out of the metadata copy.
 * @param data The native user's data object.
 * @param fields The fields Velvetfin checks for ownership and validity.
 * @returns The modeled inputs and the remaining native metadata.
 */
function snapshotNativeUserFields(data: object, fields: readonly string[]) {
    const incoming = new Map<string, unknown>(), values: UserData = {};
    for (const key of Reflect.ownKeys(data)) {
        if (!Object.prototype.propertyIsEnumerable.call(data, key)) continue;
        const value: unknown = Reflect.get(data, key);
        if (typeof key === 'string' && fields.includes(key)) incoming.set(key, value);
        else Object.defineProperty(values, key, { value, writable: true, configurable: true, enumerable: true });
    }
    return { incoming, values };
}

/**
 * Project valid native fields for a compact Services catalog snapshot.
 * @param this The live UserState receiver.
 * @param item The catalog title at the original native response revision.
 * @param item.UserData The native user data carried by the title.
 * @returns A detached field snapshot when the response includes user data.
 */
function copyCatalogUserData(this: Pick<FieldOwner<FieldToken>, 'fields' | 'valid'>, item: { UserData?: unknown }): UserData | undefined {
    const data = item.UserData;
    if (!data || typeof data !== 'object') return;
    const fields: UserData = {};
    this.fields.forEach(key => {
        const value: unknown = Reflect.get(data, key);
        if (this.valid(key, value)) Reflect.set(fields, key, value);
    });
    return fields;
}

/**
 * Copy a captured user's fields for one card's display and actions.
 * @param data The captured library snapshot's fields.
 * @param played The native card's watched value when present.
 * @param favorite The native card's favorite value when present.
 * @returns A copy that keeps the snapshot's uncertainty marker.
 */
function copyPreviewState(data: ReadUserData, played?: boolean, favorite?: boolean): ReadUserData {
    const copy = { ...data };
    Object.defineProperty(copy, '__mqUnknown', { value: data.__mqUnknown });
    if (played !== undefined) copy.Played = played;
    if (favorite !== undefined) copy.IsFavorite = favorite;
    return copy;
}

/**
 * Capture the same field ownership for a full snapshot or a single read.
 * @param owner The live UserState receiver.
 * @param item The native item.
 * @param deps The existing request ownership adapter.
 * @returns The source data and field revision for this read.
 */
function captureUserFieldRead<Token extends FieldToken>(owner: FieldOwner<Token>, item: UserStateItem | null | undefined,
    deps: FieldDependencies): UserFieldRead {
    owner.ensure(deps.data.scope());
    const id = norm(item?.Id), stamp = item && deps.stateRequest(item);
    const currentStamp = !!stamp && owner.isCurrentRevision(stamp);
    const valid = stamp ? currentStamp : owner.epoch === 1;
    const revision = currentStamp ? stamp.revision : 0;
    const source = item?.UserData;
    const data = source && typeof source === 'object' ? source : {};
    const entry = id && id.length <= 128 ? owner.entry(id) : null;
    return { id, data, entry, valid, revision };
}

/**
 * Resolve one modeled field without collecting unrelated native metadata.
 * @param owner The live UserState receiver.
 * @param read The native item and its current field ownership.
 * @param key The single field the caller needs.
 * @param unknownField The marker for deliberately uncertain values.
 * @returns The owned value or an explicit unknown field.
 */
function readNativeUserField<Token extends FieldToken>(owner: FieldOwner<Token>, read: UserFieldRead, key: string,
    unknownField: symbol): ResolvedField {
    const has = Object.prototype.propertyIsEnumerable.call(read.data, key);
    const value: unknown = has ? Reflect.get(read.data, key) : undefined;
    return readUserField(owner, unknownField, key, read, has, value);
}

const numericFieldValue = (field: ResolvedField): number | undefined =>
    field.known && typeof field.value === 'number' ? field.value : undefined;

/**
 * Read known native and retained fields without inventing unknown values.
 * @param owner The live UserState receiver.
 * @param item The native item.
 * @param deps The existing request ownership adapter.
 * @returns The copied native data and current user fields.
 */
function readUserFields<Token extends FieldToken>(owner: FieldOwner<Token>, item: UserStateItem | null | undefined,
    deps: FieldDependencies): ReadUserData {
    const read = captureUserFieldRead(owner, item, deps);
    const { incoming, values } = snapshotNativeUserFields(read.data, owner.fields);
    const unknown: string[] = [];
    for (const key of owner.fields) {
        const field = readUserField(owner, deps.unknownField, key, read, incoming.has(key), incoming.get(key));
        if (field.known) Reflect.set(values, key, field.value);
        else unknown.push(key);
    }
    Object.defineProperty(values, '__mqUnknown', { value: unknown, enumerable: false });
    return values as ReadUserData;
}

/**
 * Bind field provenance, revision handling, and reads to the existing UserState owner.
 * @param deps The runtime's existing actor and request metadata.
 * @returns The field methods used by UserState and its existing callers.
 */
export function createUserStateFields<Token extends FieldToken>(deps: FieldDependencies) {
    return {
        valid: validUserField,
        entry: userFieldEntry,
        canPublish: canPublishUserFields,
        normalizeEntry: normalizeUserFieldEntry,
        store: storeUserFields,
        acceptField: acceptUserField,
        publish: publishUserFields,
        accept(this: FieldOwner<Token>, item: UserStateItem | null | undefined) {
            if (!item || typeof item !== 'object') return;
            this.ensure(deps.data.scope());
            const id = norm(item.Id), stamp = deps.stateRequest(item);
            if (this.isCurrentRevision(stamp)) this.publish(id, item.UserData, stamp);
            item.UserData = this.read(item);
        },
        readPlaybackPosition(this: FieldOwner<Token>, item: UserStateItem): ResolvedField {
            return readNativeUserField(this, captureUserFieldRead(this, item, deps), 'PlaybackPositionTicks', deps.unknownField);
        },
        readPlaybackState(this: FieldOwner<Token>, item: UserStateItem): PlaybackState {
            const read = captureUserFieldRead(this, item, deps);
            return {
                PlaybackPositionTicks: numericFieldValue(readNativeUserField(this, read, 'PlaybackPositionTicks', deps.unknownField)),
                PlayedPercentage: numericFieldValue(readNativeUserField(this, read, 'PlayedPercentage', deps.unknownField))
            };
        },
        readFavorite(this: FieldOwner<Token>, item: UserStateItem): ResolvedField {
            return readNativeUserField(this, captureUserFieldRead(this, item, deps), 'IsFavorite', deps.unknownField);
        },
        copyCatalogUserData,
        copyPreviewState,
        read(this: FieldOwner<Token>, item: UserStateItem | null | undefined) { return readUserFields(this, item, deps); },
        set(this: FieldOwner<Token>, item: UserStateItem, patch: unknown, ownedToken?: Token) {
            const token = ownedToken || this.begin(deps.data.scope());
            this.publish(norm(item.Id), patch, token);
            item.UserData = this.read(item);
            this.flushPaint();
        }
    };
}

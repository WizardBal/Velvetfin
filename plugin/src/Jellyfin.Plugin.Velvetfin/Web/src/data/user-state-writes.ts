import type { SessionLifetime } from '../session/lifetime';
import type { ActorScope } from '../storage/scope';

type UserDataPatch = Record<string, unknown>;
interface StateItem { Id?: string; UserData?: UserDataPatch }
export interface UserStateWritePreview {
    previous: boolean | undefined;
    data?: object;
}
export type UserStateToggleField = 'IsFavorite' | 'Played';
interface WriteToken { scope: ActorScope; revision: number }
interface UserStateWrite<Token> { key: string; id: string; field: string; token: Token; event: boolean; previous?: boolean }
interface StateEntry { state: Map<string, unknown>; versions: Map<string, number>; revision: number }
interface WriteOwner<Token extends WriteToken, Entry extends StateEntry> {
    writes: Map<string, UserStateWrite<Token>>;
    queued: ReadonlyMap<string, unknown>;
    pending: Map<string, unknown>;
    floor: number;
    playedGeneration: number;
    ensure(scope: ActorScope): void;
    begin(scope: ActorScope, kind: 'write' | 'commit'): Token;
    isCurrentRevision(token: Token): boolean;
    valid(field: string, value: unknown): boolean;
    entry(id: string): unknown;
    normalizeEntry(entry: unknown): Entry;
    store(id: string, entry: Entry): void;
    publish(id: string, patch: UserDataPatch, token: Token): boolean;
    read(item: StateItem): UserDataPatch & { __mqUnknown: string[] };
    flushPaint(): void;
    playedChanged(scope: ActorScope): void;
    resolve(item: StateItem, force: boolean): Promise<unknown>;
}
interface WriteDependencies {
    data: { sessionLifetime: SessionLifetime };
    browse(): { favoriteChanged(scope: ActorScope): void; playedChanged(scope: ActorScope): void };
    unknownField: symbol;
}

const MAX_PENDING_WRITES = 64;
const isCurrentWrite = <Token extends WriteToken, Entry extends StateEntry>(owner: WriteOwner<Token, Entry>,
    write: UserStateWrite<Token> | null | undefined): write is UserStateWrite<Token> =>
    !!write && owner.isCurrentRevision(write.token) && owner.writes.get(write.key) === write;

/**
 * Reserve a field write for the current actor and title.
 * @param this The live UserState receiver.
 * @param scope The actor beginning the write.
 * @param id The normalized item identifier.
 * @param field The field being written.
 * @returns The owned write or null when one cannot begin.
 */
function startWrite<Token extends WriteToken, Entry extends StateEntry>(this: WriteOwner<Token, Entry>, scope: ActorScope,
    id: string, field: string): UserStateWrite<Token> | null {
    this.ensure(scope);
    const key = id + '|' + field;
    if (!scope.uid || !scope.client || !id || id.length > 128 || this.writes.size >= MAX_PENDING_WRITES || this.writes.has(key)) return null;
    const write = { key, id, field, token: this.begin(scope, 'write'), event: false };
    this.writes.set(key, write);
    return write;
}

/**
 * Release only the write still occupying this field's slot.
 * @param this The live UserState receiver.
 * @param write The write that failed or was canceled.
 */
function cancelWrite<Token extends WriteToken, Entry extends StateEntry>(this: WriteOwner<Token, Entry>,
    write: UserStateWrite<Token> | null | undefined): void {
    if (write && this.writes.get(write.key) === write) this.writes.delete(write.key);
}

/**
 * Preserve the source's existing data while the control paints its pending value.
 * @param this The live UserState receiver.
 * @param item The source item displayed in the control.
 * @param write The currently owned native write.
 * @param want The optimistic field value.
 * @param before The previous field and optional resolved source data.
 */
function previewUserStateWrite<Token extends WriteToken, Entry extends StateEntry>(this: WriteOwner<Token, Entry>,
    item: StateItem, write: UserStateWrite<Token>, want: boolean, before: UserStateWritePreview): void {
    if (!isCurrentWrite(this, write)) return;
    write.previous = before.previous;
    item.UserData = { ...(before.data ?? item.UserData) };
    Reflect.set(item.UserData, write.field, want);
}

/**
 * Release an unsuccessful write and restore the current field's canonical value.
 * @param this The live UserState receiver.
 * @param item The source item displayed in the control.
 * @param write The native write that failed.
 */
function rejectUserStateWrite<Token extends WriteToken, Entry extends StateEntry>(this: WriteOwner<Token, Entry>,
    item: StateItem, write: UserStateWrite<Token>): void {
    if (!isCurrentWrite(this, write)) return;
    const entry = this.normalizeEntry(this.entry(write.id));
    const newer = (entry.versions.get(write.field) ?? 0) > write.token.revision || this.floor >= write.token.revision;
    this.writes.delete(write.key);
    const current = newer ? this.read(item) : null;
    if (current?.__mqUnknown.includes(write.field)) {
        if (item.UserData) Reflect.deleteProperty(item.UserData, write.field);
        return;
    }
    if (!item.UserData) item.UserData = {};
    Reflect.set(item.UserData, write.field, current ? Reflect.get(current, write.field) : write.previous);
}

/**
 * Mark fields requiring a fresh read when a successful write raced newer data.
 * @param entry The current field ledger.
 * @param patch The response fields, with uncertain fields removed in place.
 * @param write The request that owned the native write.
 * @param commit The new revision allocated to this commit.
 * @param floor The current revision floor.
 * @param unknownField The runtime's shared uncertainty marker.
 * @returns Whether the write must be reconciled against a fresh item read.
 */
function markUncertainWriteFields(entry: StateEntry, patch: UserDataPatch, write: UserStateWrite<WriteToken>, commit: WriteToken,
    floor: number, unknownField: symbol): boolean {
    let reconcile = false;
    for (const field of Object.keys(patch)) {
        const newer = entry.versions.get(field);
        if ((field === write.field && write.event) || (newer !== undefined && newer > write.token.revision) || floor >= write.token.revision) {
            entry.state.set(field, unknownField);
            entry.versions.set(field, commit.revision);
            if (!Reflect.deleteProperty(patch, field)) throw new TypeError('Cannot remove an uncertain write field');
            reconcile = true;
        }
    }
    return reconcile;
}

/**
 * Publish a successful owned write and reconcile fields with competing revisions.
 * @param owner The live UserState receiver.
 * @param item The source item displayed in the UI.
 * @param patch The successful response fields.
 * @param write The write that produced the response.
 * @param deps The existing Browse membership and uncertainty dependencies.
 */
function finishUserStateWrite<Token extends WriteToken, Entry extends StateEntry>(owner: WriteOwner<Token, Entry>, item: StateItem,
    patch: UserDataPatch, write: UserStateWrite<Token> | null | undefined, deps: WriteDependencies): void {
    if (!isCurrentWrite(owner, write)) return;
    const favoriteMutation = write.field === 'IsFavorite' && owner.valid('IsFavorite', patch.IsFavorite);
    const playedMutation = write.field === 'Played' && owner.valid('Played', patch.Played);
    owner.writes.delete(write.key);
    const commit = owner.begin(write.token.scope, 'commit'), entry = owner.normalizeEntry(owner.entry(write.id));
    const reconcile = markUncertainWriteFields(entry, patch, write, commit, owner.floor, deps.unknownField);
    if (reconcile) {
        entry.revision = Math.max(entry.revision || 0, commit.revision);
        owner.store(write.id, entry);
        if (!owner.queued.has(write.id)) owner.pending.delete(write.id);
    }
    owner.publish(write.id, patch, commit);
    item.UserData = owner.read(item);
    owner.flushPaint();
    // Server membership changed even if the field itself needs a fresh read.
    if (favoriteMutation) deps.browse().favoriteChanged(commit.scope);
    if (playedMutation) owner.playedChanged(commit.scope);
    if (reconcile) void owner.resolve(item, true);
}

/**
 * Bind native write reconciliation and membership updates to the existing UserState.
 * @param deps Live Browse, actor and field dependencies.
 * @returns The native write and playback history methods.
 */
export function createUserStateWrites<Token extends WriteToken, Entry extends StateEntry>(deps: WriteDependencies) {
    return {
        startWrite,
        cancelWrite,
        previewWrite: previewUserStateWrite,
        rejectWrite: rejectUserStateWrite,
        finishWrite(this: WriteOwner<Token, Entry>, item: StateItem, patch: UserDataPatch, write: UserStateWrite<Token> | null | undefined) {
            finishUserStateWrite(this, item, patch, write, deps);
        },
        playedChanged(this: WriteOwner<Token, Entry>, scope: ActorScope) {
            if (!deps.data.sessionLifetime.isActive(scope)) return;
            this.playedGeneration++;
            deps.browse().playedChanged(scope);
        }
    };
}

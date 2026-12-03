import { el } from '../../core/dom';
import type { PinnedRow, PinnedRowKind } from '../../prefs/normalization';
import { createViewLifetime, waitForView } from '../../session/lifetime';
import type { AdminClient } from './admin-inline';

export interface PinnedRowTarget {
    client: AdminClient | null;
    uid: string;
}

export interface PinnedRowEditorDeps {
    signal: AbortSignal;
    isCurrent(this: void): boolean;
    getTarget(this: void): PinnedRowTarget;
    onAdd(this: void, pin: PinnedRow): string | null;
}

interface SourceChoice {
    value: string;
    label: string;
}

const MAX_TITLE_LENGTH = 60;
const MAX_ID_LENGTH = 48;

const cleanId = (value: string): string => value.replace(/-/g, '').toLowerCase();

const hashTag = (text: string): string => {
    let hash = 2166136261;
    for (let i = 0; i < text.length; i++) {
        hash = ((hash * 16777619) + text.charCodeAt(i)) % 4294967296;
    }
    return hash.toString(36);
};

/**
 * Create a stable preference ID matching `^[a-z0-9_-]{1,48}$` for a newly pinned row.
 * @param kind Source row kind.
 * @param value Raw collection/playlist ID or tag string.
 * @param existing Currently pinned row IDs to avoid collisions.
 * @returns Unique preference ID safe for DOM attributes and DisplayPreferences.
 */
export function buildPinnedRowId(kind: PinnedRowKind, value: string, existing: ReadonlySet<string>): string {
    let base: string;
    if (kind === 'tag') {
        const slug = value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 32);
        base = 't-' + (slug ? slug + '-' : '') + hashTag(value.toLowerCase());
    } else {
        const prefix = kind === 'collection' ? 'c-' : 'p-';
        base = prefix + (cleanId(value).replace(/[^a-z0-9_-]/g, '') || hashTag(value));
    }
    let id = base.slice(0, MAX_ID_LENGTH);
    let suffix = 2;
    while (existing.has(id)) {
        const tail = '-' + suffix++;
        id = base.slice(0, MAX_ID_LENGTH - tail.length) + tail;
    }
    return id;
}

const parseNamedItems = (raw: unknown): SourceChoice[] => {
    const envelope = raw && typeof raw === 'object' ? (raw as { Items?: unknown }).Items : null;
    if (!Array.isArray(envelope)) return [];
    const list: SourceChoice[] = [];
    for (const entry of envelope) {
        if (!entry || typeof entry !== 'object') continue;
        const id = (entry as { Id?: unknown }).Id, name = (entry as { Name?: unknown }).Name;
        if (typeof id === 'string' && id && typeof name === 'string' && name.trim()) {
            list.push({ value: id, label: name.trim() });
        }
    }
    return list;
};

const parseTagFilters = (raw: unknown): SourceChoice[] => {
    const tags = raw && typeof raw === 'object' ? (raw as { Tags?: unknown }).Tags : null;
    if (!Array.isArray(tags)) return [];
    const seen = new Set<string>(), list: SourceChoice[] = [];
    for (const entry of tags) {
        if (typeof entry !== 'string') continue;
        const text = entry.trim();
        if (text && !seen.has(text.toLowerCase())) {
            seen.add(text.toLowerCase());
            list.push({ value: text, label: text });
        }
    }
    return list.sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: 'base' }));
};

const readSourceChoices = async (kind: PinnedRowKind, target: PinnedRowTarget, signal: AbortSignal): Promise<SourceChoice[]> => {
    const { client, uid } = target;
    if (!client || !uid) throw new Error('Source list unavailable');
    if (kind === 'tag') {
        const raw = await waitForView(Promise.resolve(client.getJSON(client.getUrl('Items/Filters', {
            userId: uid, Recursive: true, IncludeItemTypes: 'Movie,Series'
        }))), signal);
        return parseTagFilters(raw);
    }
    const itemType = kind === 'collection' ? 'BoxSet' : 'Playlist';
    const raw = await waitForView(Promise.resolve(client.getJSON(client.getUrl('Items', {
        userId: uid, IncludeItemTypes: itemType, Recursive: true, SortBy: 'SortName', SortOrder: 'Ascending', Limit: 100
    }))), signal);
    return parseNamedItems(raw);
};

const PLACEHOLDER_LABELS: Readonly<Record<PinnedRowKind, string>> = {
    collection: 'Choose a collection…',
    playlist: 'Choose a playlist…',
    tag: 'Choose a detected tag…'
};

const EMPTY_HINTS: Readonly<Record<PinnedRowKind, string>> = {
    collection: 'No items found.',
    playlist: 'No items found.',
    tag: 'Type a tag name below.'
};

const ERROR_HINTS: Readonly<Record<PinnedRowKind, string>> = {
    collection: 'Could not load items from server.',
    playlist: 'Could not load items from server.',
    tag: 'Could not load tags; enter one below.'
};

const fillSourceSelect = (select: HTMLSelectElement, kind: PinnedRowKind, list: readonly SourceChoice[]): void => {
    select.textContent = '';
    select.append(el('option', { value: '', text: list.length ? Reflect.get(PLACEHOLDER_LABELS, kind) : 'No items found' }));
    list.forEach(item => { select.append(el('option', { value: item.value, text: item.label })); });
};

const createEditorNodes = () => {
    const kindSelect = el('select', { class: 'mqx-select', 'aria-label': 'Row source type' },
        el('option', { value: 'collection', text: 'Collection' }),
        el('option', { value: 'playlist', text: 'Playlist' }),
        el('option', { value: 'tag', text: 'Tag' }));
    const pickSelect = el('select', { class: 'mqx-select', 'aria-label': 'Choose source' });
    const tagInput = el('input', { type: 'text', class: 'mqx-service-input', 'aria-label': 'Tag name', placeholder: 'Or type any tag name' });
    const tagField = el('label', { class: 'mqx-field', hidden: true }, el('span', { class: 'mqx-label', text: 'Tag name' }), tagInput);
    const titleInput = el('input', { type: 'text', class: 'mqx-service-input', 'aria-label': 'Row title', maxlength: String(MAX_TITLE_LENGTH) });
    const status = el('p', { class: 'mqx-hint mqx-pin-status', role: 'status', 'aria-live': 'polite' });
    const error = el('p', { class: 'mqx-hint mqx-pin-error', role: 'alert', tabindex: '-1', hidden: true });
    const saveBtn = el('button', { type: 'button', class: 'mqx-link mqx-pin-save', text: 'Pin' });
    const cancelBtn = el('button', { type: 'button', class: 'mqx-link mqx-pin-cancel', text: 'Cancel' });
    const openBtn = el('button', { type: 'button', class: 'mqx-link mqx-pin-open', text: 'Pin a row' });
    const formNodes = [
        el('label', { class: 'mqx-field' }, el('span', { class: 'mqx-label', text: 'Source type' }), kindSelect),
        el('label', { class: 'mqx-field' }, el('span', { class: 'mqx-label', text: 'Source' }), pickSelect),
        tagField,
        el('label', { class: 'mqx-field' }, el('span', { class: 'mqx-label', text: 'Row title' }), titleInput),
        status, error, el('div', { class: 'mqx-service-actions' }, saveBtn, cancelBtn)
    ];
    const editor = el('div', { class: 'mqx-pin-editor', hidden: true });
    return { kindSelect, pickSelect, tagInput, tagField, titleInput, status, error, saveBtn, cancelBtn, openBtn, formNodes, editor };
};

type EditorNodes = ReturnType<typeof createEditorNodes>;

const readDraftPin = (nodes: EditorNodes): { pin: PinnedRow | null; error: string | null } => {
    const kind = nodes.kindSelect.value as PinnedRowKind;
    const value = (kind === 'tag' ? (nodes.tagInput.value || nodes.pickSelect.value) : nodes.pickSelect.value).trim();
    if (!value) return { pin: null, error: kind === 'tag' ? 'Choose or enter a tag name.' : 'Choose a collection or playlist.' };
    const idx = nodes.pickSelect.selectedIndex;
    const selectedLabel = idx >= 0 ? nodes.pickSelect.options.item(idx)?.textContent?.trim() : '';
    const name = (nodes.titleInput.value.trim() || selectedLabel || value).slice(0, MAX_TITLE_LENGTH);
    return name ? { pin: { id: buildPinnedRowId(kind, value, new Set()), kind, value, name }, error: null }
        : { pin: null, error: 'Enter a row title.' };
};

/**
 * Create the inline Customize -> Feeds editor for pinning Collections, Playlists, and Tags.
 * @param deps Live session guards, client/user resolver, and draft add callback.
 * @returns The trigger button, collapsible inline form element, and close handle.
 */
export function createPinnedRowEditor(deps: PinnedRowEditorDeps) {
    const nodes = createEditorNodes();
    const { kindSelect, pickSelect, tagInput, tagField, titleInput, status, error, saveBtn, cancelBtn, openBtn, editor } = nodes;
    const cache = new Map<PinnedRowKind, SourceChoice[]>();
    let pending: AbortController | null = null;
    const showError = (msg: string): void => { error.textContent = msg; error.hidden = !msg; };
    const close = (): void => { pending?.abort(); pending = null; editor.hidden = true; editor.replaceChildren(); openBtn.hidden = false; showError(''); };
    const loadKind = async (kind: PinnedRowKind): Promise<void> => {
        pending?.abort();
        const request = pending = createViewLifetime(deps.signal);
        showError(''); tagField.hidden = kind !== 'tag';
        const cached = cache.get(kind);
        if (cached) { fillSourceSelect(pickSelect, kind, cached); status.textContent = ''; return; }
        fillSourceSelect(pickSelect, kind, []);
        status.textContent = 'Loading available sources…';
        try {
            const items = await readSourceChoices(kind, deps.getTarget(), request.signal);
            if (request.signal.aborted || !deps.isCurrent() || editor.hidden) return;
            cache.set(kind, items);
            if (kindSelect.value === kind) fillSourceSelect(pickSelect, kind, items);
            status.textContent = items.length ? '' : Reflect.get(EMPTY_HINTS, kind);
        } catch {
            if (!request.signal.aborted && deps.isCurrent() && !editor.hidden) {
                status.textContent = Reflect.get(ERROR_HINTS, kind);
            }
        } finally {
            if (pending === request) pending = null;
            request.abort();
        }
    };
    kindSelect.addEventListener('change', () => { titleInput.value = ''; tagInput.value = ''; void loadKind(kindSelect.value as PinnedRowKind); });
    pickSelect.addEventListener('change', () => {
        const idx = pickSelect.selectedIndex, selected = idx >= 0 ? pickSelect.options.item(idx) : null;
        if (!pickSelect.value || !selected) return;
        if (kindSelect.value === 'tag') tagInput.value = pickSelect.value;
        titleInput.value = (selected.textContent || '').trim().slice(0, MAX_TITLE_LENGTH); showError('');
    });
    openBtn.addEventListener('click', () => {
        editor.replaceChildren(...nodes.formNodes);
        openBtn.hidden = true; editor.hidden = false; kindSelect.value = 'collection'; titleInput.value = ''; tagInput.value = '';
        void loadKind('collection'); kindSelect.focus();
    });
    cancelBtn.addEventListener('click', () => { close(); if (openBtn.isConnected && deps.isCurrent()) openBtn.focus(); });
    saveBtn.addEventListener('click', () => {
        const { pin, error: inputError } = readDraftPin(nodes);
        const failure = inputError || deps.onAdd(pin!);
        if (failure) { showError(failure); error.focus(); return; }
        close();
    });
    return { openButton: openBtn, editor, close };
}

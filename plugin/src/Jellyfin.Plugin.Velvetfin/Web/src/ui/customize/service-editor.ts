import { el } from '../../core/dom';
import { createViewLifetime } from '../../session/lifetime';
import type { createServiceGroups, ServiceDefinition, ServiceGroupChoices } from '../../prefs/service-groups';
import type { customizeSection, switchRow } from './controls';

type Validation = Pick<ReturnType<typeof createServiceGroups>, 'SERVICE_BUILTIN_KEYS' | 'SERVICE_GROUP_LIMIT' |
    'SERVICE_ALIAS_LIMIT' | 'SERVICE_TEXT_LIMIT' | 'serviceText' | 'ServiceValidationError' |
    'serviceGroups' | 'cleanServiceDefinition' | 'serviceCustomOrder'>;
type Section = ReturnType<typeof customizeSection>;
type Discover = { studios?: unknown; tags?: unknown } | null | undefined;
interface Choice { name: string; sources: string[] }
interface Draft { serviceGroups: ServiceGroupChoices }
interface Dependencies {
    owner: { open: boolean; section: typeof customizeSection; sectionOpen: ThisParameterType<typeof customizeSection>['sectionOpen']; switchRow: typeof switchRow };
    isCurrent(this: void): boolean;
    services: { discover(options: { force: boolean; signal: AbortSignal }): Promise<Discover> };
    signal: AbortSignal;
    builtins: readonly { key: string; name: string }[];
    validation: Validation;
}

const editorControls = () => ({
    serviceList: el('div', { class: 'mqx-service-list' }),
    customList: el('div', { class: 'mqx-service-list' }),
    editor: el('div', { class: 'mqx-service-editor', hidden: true }),
    nameInput: el('input', { type: 'text', class: 'mqx-service-input', 'aria-label': 'Service name' }),
    aliasInput: el('textarea', { rows: '3', class: 'mqx-service-input', 'aria-label': 'Matching metadata names' }),
    searchInput: el('input', { type: 'search', class: 'mqx-service-input', 'aria-label': 'Search detected metadata', placeholder: 'Search detected names' }),
    detected: el('select', { class: 'mqx-select mqx-service-select', size: '5', 'aria-label': 'Detected metadata names', hidden: true }),
    status: el('p', { class: 'mqx-hint', role: 'status', 'aria-live': 'polite' }),
    error: el('p', { class: 'mqx-hint mqx-service-error', role: 'alert', tabindex: '-1', hidden: true }),
    find: el('button', { type: 'button', class: 'mqx-link', text: 'Find detected names' }),
    addMatch: el('button', { type: 'button', class: 'mqx-link', text: 'Add selected match', hidden: true }),
    saveGroup: el('button', { type: 'button', class: 'mqx-link', text: 'Save service' }),
    cancelGroup: el('button', { type: 'button', class: 'mqx-link', text: 'Cancel' }),
    addGroup: el('button', { type: 'button', class: 'mqx-link', text: 'Add service' })
});
type Controls = ReturnType<typeof editorControls>;
type ShowError = (message: string) => void;

const discoveryChoices = (result: Discover, validation: Validation): Choice[] => {
    const byName = new Map<string, Choice>();
    const sources = [['studios', 'Studio/network'], ['tags', 'Tag']] as const;
    for (const [field, label] of sources) {
        const value: unknown = result && Reflect.get(Object(result), field);
        const list: unknown[] = Array.isArray(value) ? value : [];
        for (const raw of list) {
            const name = validation.serviceText(raw), key = name.toLowerCase();
            if (!name || name.length > validation.SERVICE_TEXT_LIMIT) continue;
            if (!byName.has(key)) byName.set(key, { name, sources: [] });
            const entry = byName.get(key)!;
            if (!entry.sources.includes(label)) entry.sources.push(label);
        }
    }
    return Array.from(byName.values()).sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
};

const resultLabel = (length: number): string => {
    if (!length) return 'No matching names found.';
    if (length > 100) return 'Showing 100 of ' + length + ' detected names.';
    return length + (length === 1 ? ' detected name.' : ' detected names.');
};

const readAliases = (control: HTMLTextAreaElement, validation: Validation): string[] =>
    control.value.split(/\r?\n/).map(validation.serviceText).filter(Boolean);

const serviceDefinition = (groups: ServiceGroupChoices, id: string): ServiceDefinition | undefined =>
    Reflect.get(groups.custom, id);

const bindDiscovery = (c: Controls, deps: Dependencies, showError: ShowError) => {
    const { find, status, editor, searchInput, detected, addMatch, aliasInput, nameInput } = c;
    const { owner, services, validation, isCurrent } = deps;
    let choices: Choice[] = [], pending: AbortController | null = null;
    const render = (): void => {
        const query = validation.serviceText(searchInput.value).toLowerCase();
        const matches = choices.filter(entry => entry.name.toLowerCase().includes(query));
        detected.textContent = '';
        for (const entry of matches.slice(0, 100)) {
            detected.append(el('option', { value: entry.name, text: entry.name + ' (' + entry.sources.join(' / ') + ')' }));
        }
        detected.hidden = !matches.length; addMatch.hidden = !matches.length;
        status.textContent = resultLabel(matches.length);
    };
    searchInput.addEventListener('input', () => { if (choices.length) render(); });
    const discover = async (): Promise<void> => {
        pending?.abort();
        const request = pending = createViewLifetime(deps.signal);
        const current = () => !request.signal.aborted && isCurrent() && owner.open;
        find.disabled = true; status.textContent = 'Loading detected names…'; showError('');
        try {
            const result = await services.discover({ force: find.textContent === 'Refresh detected names', signal: request.signal });
            if (!current() || editor.hidden) return;
            choices = discoveryChoices(result, validation);
            render(); find.textContent = 'Refresh detected names';
        } catch {
            if (!current() || editor.hidden) return;
            choices = []; detected.hidden = true; addMatch.hidden = true;
            status.textContent = 'Detected names are unavailable. Retry to load them.';
            find.textContent = 'Retry detected names';
        } finally {
            if (current()) find.disabled = false;
            if (pending === request) pending = null;
            request.abort();
        }
    };
    find.addEventListener('click', () => { void discover(); });
    addMatch.addEventListener('click', () => {
        const name = validation.serviceText(detected.value);
        if (!name) return;
        const aliases = readAliases(aliasInput, validation);
        if (aliases.some(alias => alias.toLowerCase() === name.toLowerCase())) { showError('The selected name is already listed.'); return; }
        if (aliases.length >= validation.SERVICE_ALIAS_LIMIT) { showError('A service can have at most ' + validation.SERVICE_ALIAS_LIMIT + ' matching names.'); return; }
        aliases.push(name); aliasInput.value = aliases.join('\n');
        if (!validation.serviceText(nameInput.value)) nameInput.value = name;
        showError('');
    });
    return {
        invalidate() { pending?.abort(); pending = null; find.disabled = false; },
        clear() {
            searchInput.value = ''; choices = []; detected.hidden = true; addMatch.hidden = true;
            status.textContent = ''; find.textContent = 'Find detected names';
        }
    };
};

const validatedAliases = (c: Controls, validation: Validation, showError: ShowError): { name: string; aliases: string[] } | null => {
    const name = validation.serviceText(c.nameInput.value), raw = readAliases(c.aliasInput, validation);
    if (!name || name.length > validation.SERVICE_TEXT_LIMIT) {
        showError('Enter a service name of at most ' + validation.SERVICE_TEXT_LIMIT + ' characters.'); return null;
    }
    if (raw.some(value => value.length > validation.SERVICE_TEXT_LIMIT)) {
        showError('Matching names must be at most ' + validation.SERVICE_TEXT_LIMIT + ' characters.'); return null;
    }
    const aliases = raw.length ? raw : [name], unique = new Set(aliases.map(alias => alias.toLowerCase()));
    if (unique.size > validation.SERVICE_ALIAS_LIMIT) {
        showError('A service can have at most ' + validation.SERVICE_ALIAS_LIMIT + ' matching names.'); return null;
    }
    // Check immutable built-in names immediately and the final draft when Done is pressed.
    try { validation.serviceGroups.validate({ custom: { draft: { name } } }); }
    catch (err) {
        if (!(err instanceof validation.ServiceValidationError)) throw err;
        showError('A service with this name already exists.'); return null;
    }
    return { name, aliases };
};

const newId = (groups: ServiceGroupChoices, deps: Dependencies, showError: ShowError): string | null => {
    if (Object.keys(groups.custom).length >= deps.validation.SERVICE_GROUP_LIMIT) {
        showError('A maximum of ' + deps.validation.SERVICE_GROUP_LIMIT + ' custom services is supported.'); return null;
    }
    const bytes = new Uint8Array(16);
    try { window.crypto.getRandomValues(bytes); }
    catch { showError('A service could not be created. Try again.'); return null; }
    const id = 'custom-' + Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
    if (Object.prototype.hasOwnProperty.call(groups.custom, id)) { showError('A service could not be created. Try again.'); return null; }
    return id;
};

const mountEditorControls = (c: Controls): void => {
    const { editor, nameInput, aliasInput, find, searchInput, detected, addMatch, status, error, saveGroup, cancelGroup } = c;
    editor.append(el('label', { class: 'mqx-field' }, el('span', { class: 'mqx-label', text: 'Service name' }), nameInput),
        el('label', { class: 'mqx-field' }, el('span', { class: 'mqx-label', text: 'Matching names, one per line' }), aliasInput),
        el('p', { class: 'mqx-hint', text: 'Names match studios, networks or tags exactly. An empty list uses the service name.' }),
        find, searchInput, detected, addMatch, status, error, el('div', { class: 'mqx-service-actions' }, saveGroup, cancelGroup));
};

const focusServiceRow = (c: Controls, section: Section, id: string | null | undefined, isCurrent: Dependencies['isCurrent']): void => {
    const row = Array.from(c.customList.children).find(node => node.getAttribute('data-service-id') === id);
    const target = row?.querySelector<HTMLButtonElement>('button[aria-label^="Edit service"]') ||
        (!c.addGroup.disabled && c.addGroup) || section.querySelector<HTMLButtonElement>('.mqx-sec-head');
    if (target?.isConnected && isCurrent()) target.focus();
};

const prepareChanges = (c: Controls, section: Section): boolean => {
    if (c.editor.hidden) return true;
    c.saveGroup.click();
    if (c.error.hidden) return true;
    if (section.querySelector<HTMLElement>('.mqx-sec-body')!.hidden) section.querySelector<HTMLButtonElement>('.mqx-sec-head')!.click();
    if (c.error.scrollIntoView) c.error.scrollIntoView({ block: 'nearest' });
    c.error.focus();
    return false;
};

const renderServiceRows = (groups: ServiceGroupChoices, c: Controls, deps: Dependencies, callbacks: {
    hidden(id: string): boolean; setHidden(id: string, on: boolean): void; open(id: string): void; remove(id: string): void;
}): void => {
    c.customList.textContent = '';
    for (const id of deps.validation.serviceCustomOrder(groups.custom, groups.order)) {
        const item = serviceDefinition(groups, id)!;
        const toggle = deps.owner.switchRow('Show ' + item.name, item.aliases.join(', '), !callbacks.hidden(id), on => { callbacks.setHidden(id, on); });
        const edit = el('button', { type: 'button', class: 'mqx-link', 'aria-label': 'Edit service ' + item.name, onclick: () => { callbacks.open(id); } }, 'Edit');
        const remove = el('button', { type: 'button', class: 'mqx-link', 'aria-label': 'Remove service ' + item.name, onclick: () => { callbacks.remove(id); } }, 'Remove');
        c.customList.append(el('div', { class: 'mqx-service-group', 'data-service-id': id }, toggle, el('div', { class: 'mqx-service-actions' }, edit, remove)));
    }
    c.addGroup.disabled = Object.keys(groups.custom).length >= deps.validation.SERVICE_GROUP_LIMIT;
};

const bindEditor = (v: Draft, c: Controls, deps: Dependencies) => {
    const { editor, nameInput, aliasInput, customList, saveGroup, cancelGroup, addGroup } = c;
    const { validation, owner, isCurrent } = deps;
    let editing: string | null = null, editorOpener: (HTMLElement & { disabled?: boolean }) | null = null, section: Section;
    const showError = (message: string): void => { c.error.textContent = message; c.error.hidden = !message; };
    const discovery = bindDiscovery(c, deps, showError);
    const closeEditor = (): void => { discovery.invalidate(); editor.hidden = true; editing = null; showError(''); };
    const openEditor = (id: string | null): void => {
        discovery.invalidate(); editing = id; editorOpener = document.activeElement as typeof editorOpener;
        const item = id ? serviceDefinition(v.serviceGroups, id) : null;
        nameInput.value = item ? item.name : ''; aliasInput.value = item ? item.aliases.join('\n') : '';
        discovery.clear(); showError(''); editor.hidden = false; nameInput.focus();
    };
    const hidden = (id: string): boolean => v.serviceGroups.hidden.includes(id);
    const setHidden = (id: string, on: boolean): void => {
        v.serviceGroups.hidden = v.serviceGroups.hidden.filter(key => key !== id);
        if (!on) v.serviceGroups.hidden.push(id);
        section._refresh!();
    };
    const focus = (id: string | null | undefined): void => focusServiceRow(c, section, id, isCurrent);
    const rerender = (): void => { renderServiceRows(v.serviceGroups, c, deps, { hidden, setHidden, open: openEditor, remove }); section._refresh!(); };
    const remove = (id: string): void => {
        const focused = customList.contains(document.activeElement) || editing === id && editor.contains(document.activeElement);
        const ids = validation.serviceCustomOrder(v.serviceGroups.custom, v.serviceGroups.order), index = ids.indexOf(id);
        Reflect.deleteProperty(v.serviceGroups.custom, id);
        v.serviceGroups.hidden = v.serviceGroups.hidden.filter(key => key !== id);
        v.serviceGroups.order = ids.filter(key => key !== id);
        if (editing === id) closeEditor();
        rerender();
        if (focused) focus(ids[index + 1] || ids[index - 1]);
    };
    for (const item of deps.builtins) c.serviceList.append(owner.switchRow('Show ' + item.name, null, !hidden(item.key), on => { setHidden(item.key, on); }));
    addGroup.addEventListener('click', () => { openEditor(null); });
    cancelGroup.addEventListener('click', () => {
        const focused = editor.contains(document.activeElement), target = editorOpener;
        closeEditor();
        if (focused && target?.isConnected && !target.disabled && isCurrent()) target.focus();
        else if (focused) focus(null);
    });
    saveGroup.addEventListener('click', () => {
        const definition = validatedAliases(c, validation, showError);
        if (!definition) return;
        const id = editing || newId(v.serviceGroups, deps, showError);
        if (!id) return;
        const focused = editor.contains(document.activeElement) || customList.contains(document.activeElement);
        const order = validation.serviceCustomOrder(v.serviceGroups.custom, v.serviceGroups.order);
        Reflect.set(v.serviceGroups.custom, id, validation.cleanServiceDefinition(definition));
        if (!order.includes(id)) order.push(id);
        v.serviceGroups.order = order;
        closeEditor(); rerender();
        if (focused) focus(id);
    });
    return {
        start(mounted: Section) {
            section = mounted;
            renderServiceRows(v.serviceGroups, c, deps, { hidden, setHidden, open: openEditor, remove });
        }
    };
};

/**
 * Build one panel's service editor and keep its draft, discovery and focus local.
 * @param draft The existing mutable Customize draft.
 * @param deps The live Customize and service owners and shared validation.
 * @returns The section and the callback used by the panel's Done action.
 */
export function createServiceEditor(draft: Draft, deps: Dependencies) {
    const c = editorControls(), editor = bindEditor(draft, c, deps);
    mountEditorControls(c);
    const section = deps.owner.section('service-groups', 'stack', 'Streaming services', () => {
        const total = deps.validation.SERVICE_BUILTIN_KEYS.length + Object.keys(draft.serviceGroups.custom).length;
        return (total - draft.serviceGroups.hidden.length) + ' of ' + total + ' shown';
    }, [el('p', { class: 'mqx-hint', text: 'Choose built-in services or add names from library metadata.' }),
        c.serviceList, el('p', { class: 'mqx-label', text: 'Custom services' }), c.customList, c.addGroup, c.editor], false);
    return { section, render: () => { editor.start(section); }, prepareChanges: () => prepareChanges(c, section) };
}

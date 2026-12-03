import { el } from '../../core/dom';
import { createDeferredJob } from '../../core/scheduler';
import { createViewLifetime, waitForView } from '../../session/lifetime';
import { mergeRecord } from '../../prefs/persistence';
import { requireDisplayPreferencesRecord, type DisplayPreferencesRecord, type PreferenceValues } from '../../prefs/normalization';
import { createServiceGroups, objectRecord } from '../../prefs/service-groups';
import { createAdminSaveToast, type AdminSaveToast } from './admin-toast';
import { isCurrentUserAdmin, resolveAdminClient, type AdminClient } from './admin-inline';
import type { collectCustomizeChanges } from './changes';
import type { CustomizeControlOwner } from './controls';
import { watchPanelRoute } from './history';
import { disablePanelControls, hasHomeCustomizeChange, restorePanelControls } from './save-controller';
import type { CustomizeSectionOwner, CustomizeViews, createCustomizeSections } from './sections/index';

interface AdminUser { id: string; name: string }
type AdminHost = HTMLElement & { _velvetfinUnmount?: () => void };
type ValidationReport = (this: void, error: Error) => void;

/** Dependencies provided by the Customize controller when mounting the inline Dashboard editor. */
export interface InlineAdminDependencies {
    host: HTMLElement;
    selfUid: string;
    preferenceScope: unknown;
    session: AbortSignal;
    isCurrent(this: void): boolean;
    validateServices(this: void, draft: PreferenceValues): string | null;
    buildSections: typeof createCustomizeSections;
    diffChanges: typeof collectCustomizeChanges;
    sectionDeps: Omit<Parameters<typeof createCustomizeSections>[1], 'views' | 'settings' | 'prefs' | 'saveReset' | 'signal' | 'isCurrent'>;
    prefs: {
        blank(): PreferenceValues; decode(record: unknown): PreferenceValues; sanitize(cached: unknown): PreferenceValues; apply(): void;
        save(changes: Record<string, unknown>, accept: () => boolean, onValidation: ValidationReport): Promise<boolean>;
    };
    sizeKeys: Parameters<typeof collectCustomizeChanges>[2]['sizeKeys'];
    invalidateServiceViews(this: void): void;
    refreshHome(this: void): void;
}

interface TargetData { record: DisplayPreferencesRecord; views: CustomizeViews; defaultHidden: string[] }

interface TargetEditor {
    saveLabel: string;
    noChangesMessage: string;
    collectPayload(showValidation: (this: void, message: string) => void): { changes: Record<string, unknown>; serviceChanged: boolean } | null;
    save(changes: Record<string, unknown>, accept: () => boolean, onValidation: ValidationReport): Promise<boolean>;
    markSaved(): void;
    resetAll(): void;
}

const FEED_TYPES = new Set(['movies', 'tvshows', 'homevideos', 'musicvideos', 'mixed']);
const normId = (value: unknown): string => typeof value === 'string' ? value.toLowerCase() : '';
const hasKey = (record: Record<string, unknown>, key: string): boolean => Object.prototype.hasOwnProperty.call(record, key);
const emptySelectionNote = (): HTMLElement => el('p', { class: 'mqx-hint mqx-inline-empty', text: 'Choose a user above to view or edit their Velvetfin settings.' });

const compareUsers = (left: AdminUser, right: AdminUser, selfKey: string): number => {
    const leftSelf = normId(left.id) === selfKey, rightSelf = normId(right.id) === selfKey;
    if (leftSelf !== rightSelf) return leftSelf ? -1 : 1;
    return left.name.localeCompare(right.name, undefined, { sensitivity: 'base' }) || left.id.localeCompare(right.id);
};

const fetchAdminUsers = async (client: AdminClient, selfUid: string, signal: AbortSignal): Promise<AdminUser[]> => {
    try {
        const raw = await waitForView(Promise.resolve(client.getJSON(client.getUrl('Users'))), signal);
        if (!Array.isArray(raw)) return [];
        const users: AdminUser[] = [];
        for (const entry of raw) {
            if (!objectRecord(entry) || typeof entry.Id !== 'string' || !entry.Id) continue;
            const name = typeof entry.Name === 'string' && entry.Name.trim() ? entry.Name.trim() : entry.Id;
            users.push({ id: entry.Id, name });
        }
        return users.sort((a, b) => compareUsers(a, b, normId(selfUid)));
    } catch {
        return [];
    }
};

const parseFeedViews = (raw: unknown): CustomizeViews => {
    const items = objectRecord(raw) && Array.isArray(raw.Items) ? raw.Items : [];
    const views: Array<{ Id: string; Name: string | null; CollectionType?: string }> = [];
    for (const item of items) {
        if (!objectRecord(item) || typeof item.Id !== 'string') continue;
        const kind = typeof item.CollectionType === 'string' ? item.CollectionType : undefined;
        if (!kind || FEED_TYPES.has(kind)) {
            views.push({ Id: item.Id, Name: typeof item.Name === 'string' ? item.Name : null, CollectionType: kind });
        }
    }
    return views;
};

const parseDefaultHidden = (raw: unknown): string[] => {
    if (!objectRecord(raw) || !Array.isArray(raw.defaultHidden)) throw new Error('Target settings unavailable');
    return raw.defaultHidden.filter((id): id is string => typeof id === 'string');
};

const readTargetData = async (client: AdminClient, uid: string, signal: AbortSignal): Promise<TargetData> => {
    const [rawDp, rawViews, rawSettings] = await Promise.all([
        waitForView(Promise.resolve(client.getJSON(client.getUrl('DisplayPreferences/velvetfin', { userId: uid, client: 'velvetfin' }))), signal),
        waitForView(Promise.resolve(client.getJSON(client.getUrl('UserViews', { userId: uid }))), signal),
        waitForView(Promise.resolve(client.getJSON(client.getUrl('Velvetfin/Admin/UserSettings', { userId: uid }))), signal),
    ]);
    return {
        record: requireDisplayPreferencesRecord(rawDp),
        views: parseFeedViews(rawViews),
        defaultHidden: parseDefaultHidden(rawSettings),
    };
};

const createInlineShell = (host: HTMLElement, users: AdminUser[], selfUid: string) => {
    const selfKey = normId(selfUid);
    const select = el('select', { id: 'vf-admin-user-picker', class: 'mqx-select mqx-admin-picker' },
        el('option', { value: '', text: 'Select a user\u2026' }),
        ...users.map(user => el('option', { value: user.id, text: normId(user.id) === selfKey ? user.name + ' (You)' : user.name })));
    const resetAll = el('button', { type: 'button', class: 'mqx-link mqx-admin-reset', text: 'Reset all to defaults', hidden: true });
    const status = el('p', { class: 'mqx-hint mqx-admin-status', role: 'status', hidden: true });
    const bar = el('div', { class: 'mqx-admin-bar' },
        el('label', { class: 'mqx-label mqx-admin-label', for: 'vf-admin-user-picker', text: 'Editing settings for' }),
        el('div', { class: 'mqx-admin-controls' }, select, resetAll), status);
    const sectionsHost = el('div', { class: 'mqx-inline-sections' }, emptySelectionNote());
    const saveError = el('p', { class: 'mqx-hint mqx-service-save-error', role: 'alert', tabindex: '-1', hidden: true });
    const note = el('span', { class: 'mqx-note' });
    const saveButton = el('button', { type: 'button', class: 'mqx-done', disabled: true, text: 'Save user settings' });
    const footer = el('div', { class: 'mqx-inline-foot', hidden: true }, note, saveButton);
    host.replaceChildren(bar, sectionsHost, saveError, footer);
    return { select, resetAll, status, sectionsHost, saveError, note, saveButton, footer };
};

const saveOtherUser = async (deps: InlineAdminDependencies, client: AdminClient, user: AdminUser,
    serviceGroups: ReturnType<typeof createServiceGroups>, changes: Record<string, unknown>,
    accept: () => boolean, onValidation: ValidationReport): Promise<boolean> => {
    const prefUrl = client.getUrl('DisplayPreferences/velvetfin', { userId: user.id, client: 'velvetfin' });
    try {
        const latest = requireDisplayPreferencesRecord(await Promise.resolve(client.getJSON(prefUrl)));
        if (!accept()) return false;
        mergeRecord(latest, changes, deps.prefs, { cardSizeKeys: deps.sizeKeys, serviceChoices: serviceGroups });
        await Promise.resolve(client.ajax({ type: 'POST', url: prefUrl, data: JSON.stringify(latest), contentType: 'application/json' }));
        return accept();
    } catch (error) {
        if (error instanceof Error && error.name === 'ServiceValidationError') onValidation(error);
        return false;
    }
};

const saveSelfUser = async (deps: InlineAdminDependencies, changes: Record<string, unknown>,
    accept: () => boolean, onValidation: ValidationReport): Promise<boolean> => {
    const saved = await deps.prefs.save(changes, accept, onValidation);
    if (!saved || !accept()) return false;
    if (hasKey(changes, 'serviceGroups')) deps.invalidateServiceViews();
    if (hasHomeCustomizeChange(changes)) deps.refreshHome();
    deps.prefs.apply();
    return true;
};

const buildInlineOwner = (base: InlineAdminDependencies['sectionDeps']['owner'],
    openSections: Set<string>): CustomizeSectionOwner & CustomizeControlOwner => ({
    ...base,
    open: true,
    sectionIdPrefix: 'vf-admin-sec-',
    sectionOpen: (key: string) => openSections.has(key),
    onSectionToggle: (key: string, open: boolean) => {
        if (open) openSections.add(key);
        else openSections.delete(key);
    },
});

const collectTargetPayload = (deps: InlineAdminDependencies, before: string, draft: PreferenceValues,
    defaultHidden: string[], librariesEdited: boolean, current: { prepareServiceChanges(): boolean; librariesEdited(): boolean },
    showValidation: (this: void, message: string) => void) => {
    if (!current.prepareServiceChanges()) return null;
    const changes = deps.diffChanges(before, draft, {
        defaultHidden,
        librariesEdited: librariesEdited || current.librariesEdited(),
        sizeKeys: deps.sizeKeys,
    });
    const serviceChanged = hasKey(changes, 'serviceGroups');
    if (serviceChanged) {
        const message = deps.validateServices(draft);
        if (message !== null) { showValidation(message); return null; }
    }
    return { changes, serviceChanged };
};

const mountTargetEditor = (deps: InlineAdminDependencies, client: AdminClient, user: AdminUser, isSelf: boolean,
    data: TargetData, sectionsHost: HTMLElement, targetSignal: AbortSignal,
    isUserActive: () => boolean, showStatus: (this: void, message: string) => void, toast: AdminSaveToast): TargetEditor => {
    let before = JSON.stringify(deps.prefs.decode(data.record));
    const draft = JSON.parse(before) as PreferenceValues;
    const serviceGroups = createServiceGroups({ getBuiltins: () => [...deps.sectionDeps.builtins()] });
    const openSections = new Set<string>();
    const owner = buildInlineOwner(deps.sectionDeps.owner, openSections);
    let editedLibraries = false;
    let current: ReturnType<typeof deps.buildSections> | null = null;

    const renderTarget = (): void => {
        if (current) editedLibraries = editedLibraries || current.librariesEdited();
        const mounted = deps.buildSections(draft, {
            ...deps.sectionDeps, owner, views: data.views, settings: { defaultHidden: data.defaultHidden },
            prefs: { apply() { /* Draft edits stay isolated until the admin selects Save. */ } },
            isCurrent: () => !targetSignal.aborted && isUserActive(), signal: targetSignal,
            pinTarget: () => ({ client, uid: user.id }),
            saveReset() { openSections.add('look'); renderTarget(); showStatus('Look reset to default \u2014 select Save to apply.'); },
        });
        current = mounted;
        sectionsHost.replaceChildren(...mounted.sections);
    };

    renderTarget();
    return {
        saveLabel: isSelf ? 'Save your settings' : 'Save settings for ' + user.name,
        noChangesMessage: isSelf ? 'No changes to save.' : 'No changes to save for ' + user.name + '.',
        collectPayload: showValidation => collectTargetPayload(deps, before, draft, data.defaultHidden, editedLibraries, current!, showValidation),
        save: (changes, accept, onValidation) => isSelf
            ? saveSelfUser(deps, changes, accept, onValidation) : saveOtherUser(deps, client, user, serviceGroups, changes, accept, onValidation),
        markSaved() {
            before = JSON.stringify(draft); editedLibraries = false;
            const message = isSelf ? 'Saved your settings.' : 'Saved ' + user.name + '\u2019s settings.';
            showStatus(message); toast.show(message);
        },
        resetAll() {
            const fresh = deps.prefs.blank();
            Object.keys(draft).forEach(key => { Reflect.deleteProperty(draft, key); });
            Object.assign(draft, fresh);
            current = null; editedLibraries = false;
            renderTarget(); showStatus('Reset to defaults \u2014 select Save to apply.');
        },
    };
};

interface InlineFeedback {
    showStatus(this: void, message: string): void;
    hideStatus(this: void): void;
    hideError(this: void): void;
    showError(this: void, message: string, focusError?: boolean): void;
}

const createInlineFeedback = (status: HTMLElement, saveError: HTMLElement): InlineFeedback => ({
    showStatus(message: string): void { status.textContent = message; status.hidden = false; },
    hideStatus(): void { status.hidden = true; status.textContent = ''; },
    hideError(): void { saveError.hidden = true; saveError.textContent = ''; },
    showError(message: string, focusError = true): void {
        saveError.textContent = message; saveError.hidden = false;
        if (focusError) { saveError.scrollIntoView?.({ block: 'nearest' }); saveError.focus(); }
    },
});

const createInlineSaver = (deps: InlineAdminDependencies, shell: ReturnType<typeof createInlineShell>, feedback: InlineFeedback, toast: AdminSaveToast,
    state: { currentEditor(): TargetEditor | null; currentTarget(): { seq: number; signal: AbortSignal } | null; isActive(): boolean }) => {
    const { saveButton, saveError } = shell;
    let pending = false, activeDeadline: ReturnType<typeof createDeferredJob> | null = null;
    const cancel = (): void => { activeDeadline?.finish(); activeDeadline = null; };
    const triggerSave = (): void => {
        const editor = state.currentEditor(), target = state.currentTarget();
        if (pending || !editor || !target) return;
        const payload = editor.collectPayload(feedback.showError);
        if (!payload) return;
        if (!Object.keys(payload.changes).length) { feedback.hideError(); feedback.showStatus(editor.noChangesMessage); toast.show(editor.noChangesMessage, false); return; }
        pending = true;
        feedback.showError('Saving settings\u2026', deps.host.contains(document.activeElement));
        const controls = disablePanelControls(deps.host);
        saveButton.textContent = 'Saving\u2026';
        const deadline = activeDeadline = createDeferredJob();
        const accept = (): boolean => state.currentTarget()?.seq === target.seq && !target.signal.aborted && state.isActive();
        deadline.schedule(15000, () => { if (pending && accept()) feedback.showError('Saving is taking longer than expected. The pending request cannot be canceled.', false); });
        let validationError: string | null = null;
        const complete = (saved: boolean): void => {
            deadline.finish();
            if (activeDeadline === deadline) activeDeadline = null;
            pending = false;
            if (!accept()) return;
            const focusOnError = document.activeElement === saveError;
            restorePanelControls(controls);
            saveButton.textContent = editor.saveLabel;
            if (!saved) { feedback.showError(validationError || 'Settings could not be saved. Check the connection and your choices, then try again.', focusOnError); return; }
            feedback.hideError(); editor.markSaved();
            if (focusOnError) saveButton.focus();
        };
        void editor.save(payload.changes, accept, error => { validationError = error.message; }).then(complete);
    };
    return { cancel, triggerSave };
};

const bindInlineEvents = (deps: InlineAdminDependencies, client: AdminClient, users: AdminUser[],
    shell: ReturnType<typeof createInlineShell>, lifeSignal: AbortSignal, isActive: () => boolean): void => {
    const { select, resetAll, status, sectionsHost, saveError, note, saveButton, footer } = shell;
    const usersById = new Map(users.map(user => [user.id, user]));
    const feedback = createInlineFeedback(status, saveError);
    const toast = createAdminSaveToast(lifeSignal);
    let switchLife: ReturnType<typeof createViewLifetime> | null = null, activeEditor: TargetEditor | null = null, seq = 0;

    const saver = createInlineSaver(deps, shell, feedback, toast, {
        currentEditor: () => activeEditor, currentTarget: () => switchLife ? { seq, signal: switchLife.signal } : null, isActive,
    });

    lifeSignal.addEventListener('abort', () => { saver.cancel(); switchLife?.abort(); switchLife = null; activeEditor = null; }, { once: true });

    const clearSelection = (): void => {
        toast.clear(); switchLife?.abort(); switchLife = null; seq++; activeEditor = null;
        feedback.hideError(); feedback.hideStatus(); resetAll.hidden = true; footer.hidden = true;
        saveButton.disabled = true; saveButton.textContent = 'Save user settings'; note.textContent = '';
        sectionsHost.replaceChildren(emptySelectionNote());
    };

    const loadUser = async (user: AdminUser): Promise<void> => {
        toast.clear(); switchLife?.abort();
        const userLife = switchLife = createViewLifetime(lifeSignal);
        const requestSeq = ++seq, isSelf = normId(user.id) === normId(deps.selfUid);
        const isUserActive = (): boolean => requestSeq === seq && !userLife.signal.aborted && isActive();
        activeEditor = null; feedback.hideError(); resetAll.hidden = true;
        footer.hidden = false; saveButton.disabled = true;
        saveButton.textContent = isSelf ? 'Save your settings' : 'Save settings for ' + user.name;
        note.textContent = isSelf ? 'Saved to your account on every device.' : 'Saved to ' + user.name + '\u2019s account on every device.';
        sectionsHost.replaceChildren(); feedback.showStatus('Loading ' + user.name + '\u2019s settings\u2026');
        try {
            const data = await readTargetData(client, user.id, userLife.signal);
            if (!isUserActive()) return;
            feedback.hideStatus();
            activeEditor = mountTargetEditor(deps, client, user, isSelf, data, sectionsHost, userLife.signal, isUserActive, msg => { feedback.showStatus(msg); }, toast);
            resetAll.hidden = false; saveButton.disabled = false;
        } catch { if (isUserActive()) { sectionsHost.replaceChildren(); feedback.showStatus('Could not load ' + user.name + '\u2019s settings.'); } }
    };

    resetAll.addEventListener('click', () => { activeEditor?.resetAll(); });
    saveButton.addEventListener('click', saver.triggerSave);
    select.addEventListener('change', () => {
        if (!select.value) { clearSelection(); return; }
        const target = usersById.get(select.value);
        if (target) void loadUser(target);
    });
};

/**
 * Mount the admin-only per-user settings editor directly inside the Dashboard configuration card.
 * @param deps Live runtime dependencies, inline host container, and preference handlers.
 */
export async function mountInlineAdminUsers(deps: InlineAdminDependencies): Promise<void> {
    const host = deps.host as AdminHost;
    host._velvetfinUnmount?.();
    const client = resolveAdminClient(deps.preferenceScope);
    if (!client) return;
    const life = createViewLifetime(deps.session);
    let mounted = true;
    const route = watchPanelRoute(() => { unmount(); }, life.signal);
    const isActive = (): boolean => mounted && !life.signal.aborted && host.isConnected && deps.isCurrent();
    const unmount = (): void => {
        if (!mounted) return;
        mounted = false;
        life.abort();
        route.close();
        host.replaceChildren();
        delete host._velvetfinUnmount;
    };
    host._velvetfinUnmount = unmount;
    host.replaceChildren(el('p', { class: 'mqx-hint mqx-admin-status', role: 'status', text: 'Loading users\u2026' }));
    const isAdmin = await isCurrentUserAdmin(client, life.signal);
    if (!isAdmin || !isActive()) { unmount(); return; }
    const users = await fetchAdminUsers(client, deps.selfUid, life.signal);
    if (!isActive()) { unmount(); return; }
    if (!users.length) {
        host.replaceChildren(el('p', { class: 'mqx-hint mqx-admin-status', role: 'status', text: 'Could not load users.' }));
        return;
    }
    const shell = createInlineShell(host, users, deps.selfUid);
    bindInlineEvents(deps, client, users, shell, life.signal, isActive);
}

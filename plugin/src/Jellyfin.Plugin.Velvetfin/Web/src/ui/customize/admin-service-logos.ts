import { el } from '../../core/dom';
import { objectRecord } from '../../prefs/service-groups';
import { createViewLifetime, waitForView } from '../../session/lifetime';
import { invalidateClientServiceLogos, parseServiceLogoMap, renderServiceBrand, serviceBrandRgb, serviceLogoUrl } from '../rows/service-branding';
import { createAdminSaveToast } from './admin-toast';
import { isCurrentUserAdmin, resolveAdminClient, type AdminClient } from './admin-inline';
import { watchPanelRoute } from './history';

interface ServiceItem { key: string; name: string }
type AdminHost = HTMLElement & { _velvetfinUnmount?: () => void };

/** Dependencies passed from Customize controller to the Dashboard service logo uploader. */
export interface InlineServiceLogosDependencies {
    host: HTMLElement;
    preferenceScope: unknown;
    session: AbortSignal;
    isCurrent(this: void): boolean;
    builtins(this: void): ReadonlyArray<ServiceItem>;
    services: { definitions?(): ReadonlyArray<ServiceItem> };
    invalidateServiceViews(this: void): void;
    refreshHome(this: void): void;
}

interface LogoRowHandles {
    service: ServiceItem;
    preview: HTMLElement;
    detail: HTMLElement;
    uploadButton: HTMLButtonElement;
    removeButton: HTMLButtonElement;
    input: HTMLInputElement;
}

const MAX_LOGO_BYTES = 512 * 1024;
const READ_ERROR = 'Could not read the selected image file.';
const ACCEPTED_TYPES = 'image/png,image/webp,image/jpeg,image/svg+xml,.png,.webp,.jpg,.jpeg,.svg';

/**
 * Extract the plain-language validation message from a failed JSON/fetch response.
 * @param error Thrown rejection value from file read or `client.ajax`.
 * @param fallback Default error copy if no specific message is present.
 * @returns Readable error string for the inline alert banner.
 */
async function extractAjaxError(error: unknown, fallback: string): Promise<string> {
    if (error instanceof Error && error.message === READ_ERROR) return READ_ERROR;
    if (objectRecord(error) && typeof error.json === 'function') {
        const body: unknown = await (error.json as () => Promise<unknown>)().catch(() => null);
        if (objectRecord(body) && typeof body.error === 'string' && body.error) return body.error;
    }
    return fallback;
}

/**
 * Decode a local browser image File into raw base64 bytes cleanly across target engines.
 * @param file Selected PNG, WebP, JPEG, or SVG file.
 * @param signal Abort signal bound to the inline host lifetime.
 * @returns Base64 payload string without any data-URL prefix.
 */
function readFileBase64(file: File, signal: AbortSignal): Promise<string> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        const cleanup = () => { signal.removeEventListener('abort', onAbort); };
        const onAbort = () => { reader.abort(); cleanup(); reject(new Error('Canceled')); };
        reader.onload = () => {
            cleanup();
            const raw = typeof reader.result === 'string' ? reader.result : '';
            const comma = raw.indexOf(',');
            if (comma === -1) reject(new Error(READ_ERROR));
            else resolve(raw.slice(comma + 1));
        };
        reader.onerror = () => { cleanup(); reject(new Error(READ_ERROR)); };
        signal.addEventListener('abort', onAbort, { once: true });
        reader.readAsDataURL(file);
    });
}

/**
 * Build an ordered unique list of built-in, custom, and already-stored service entries.
 * @param deps Runtime service lists passed by Customize.
 * @param logos Existing uploaded key-to-tag map from the server.
 * @returns Unique service entries for the uploader list.
 */
function collectServices(deps: InlineServiceLogosDependencies, logos: Map<string, string>): ServiceItem[] {
    const seen = new Set<string>();
    const items: ServiceItem[] = [];
    const append = (entry: ServiceItem) => {
        if (seen.has(entry.key)) return;
        seen.add(entry.key);
        items.push(entry);
    };
    deps.builtins().forEach(append);
    deps.services.definitions?.().forEach(append);
    Array.from(logos.keys()).sort((a, b) => a.localeCompare(b)).forEach(key => append({ key, name: key }));
    return items;
}

/**
 * Synchronize one service row's preview graphic, subtitle, and action buttons with the current tag.
 * @param client Active Jellyfin API client.
 * @param handles Row DOM elements.
 * @param tag Saved hash tag, or null when using the built-in badge.
 */
function paintLogoRow(client: AdminClient, handles: LogoRowHandles, tag: string | null): void {
    const { service, preview, detail, uploadButton, removeButton } = handles;
    const rgb = serviceBrandRgb(service.key);
    if (rgb) preview.style.setProperty('--svc-rgb', rgb);
    const url = tag ? serviceLogoUrl(client, service.key, tag) : null;
    renderServiceBrand(preview, service.key, url);
    detail.textContent = url ? 'Custom logo' : 'Built-in badge';
    uploadButton.textContent = url ? 'Replace logo' : 'Upload logo';
    removeButton.hidden = !url;
}

/**
 * Fetch the fresh logo tag map from `/Velvetfin/ServiceLogos`.
 * @param client Active Jellyfin API client.
 * @param signal Cancellation signal.
 * @returns Parsed key-to-tag map.
 */
async function fetchLogoMap(client: AdminClient, signal: AbortSignal): Promise<Map<string, string>> {
    const raw = await waitForView(Promise.resolve(client.getJSON(client.getUrl('Velvetfin/ServiceLogos'))), signal);
    return parseServiceLogoMap(raw);
}

/**
 * Upload one selected image file to the local Jellyfin server and refresh service caches.
 * @param deps Inline host dependencies.
 * @param client Active Jellyfin API client.
 * @param handles Row DOM elements for the updated service.
 * @param file Chosen image file.
 * @param signal Host abort signal.
 * @param isActive Checks whether the inline host is still mounted.
 * @param showError Displays inline error feedback on invalid uploads.
 * @param toast Center-screen confirmation toast helper.
 */
async function uploadLogoFile(
    deps: InlineServiceLogosDependencies,
    client: AdminClient,
    handles: LogoRowHandles,
    file: File,
    signal: AbortSignal,
    isActive: () => boolean,
    showError: (message: string) => void,
    toast: ReturnType<typeof createAdminSaveToast>
): Promise<void> {
    if (file.size <= 0 || file.size > MAX_LOGO_BYTES) {
        showError(file.size <= 0 ? 'Choose a non-empty image file.' : 'Logo file must be 512 KB or smaller.');
        return;
    }
    handles.uploadButton.disabled = true;
    handles.removeButton.disabled = true;
    try {
        const data = await readFileBase64(file, signal);
        if (!isActive()) return;
        const url = client.getUrl('Velvetfin/ServiceLogos/' + encodeURIComponent(handles.service.key));
        const response = await waitForView(Promise.resolve(client.ajax({
            type: 'PUT', url, data: JSON.stringify({ data }), contentType: 'application/json', dataType: 'json'
        })), signal);
        if (!isActive()) return;
        let nextTag = objectRecord(response) && typeof response.tag === 'string' ? response.tag : null;
        if (!nextTag) nextTag = (await fetchLogoMap(client, signal)).get(handles.service.key) ?? null;
        if (!isActive()) return;
        paintLogoRow(client, handles, nextTag);
        invalidateClientServiceLogos(client);
        deps.invalidateServiceViews();
        deps.refreshHome();
        toast.show('Saved logo for ' + handles.service.name);
    } catch (error) {
        if (isActive()) showError(await extractAjaxError(error, 'Could not upload logo. Check the file format and try again.'));
    } finally {
        if (isActive()) {
            handles.uploadButton.disabled = false;
            handles.removeButton.disabled = false;
        }
    }
}

/**
 * Remove a locally uploaded logo from the server and restore the built-in service mark.
 * @param deps Inline host dependencies.
 * @param client Active Jellyfin API client.
 * @param handles Row DOM elements for the target service.
 * @param signal Host abort signal.
 * @param isActive Checks whether the inline host is still mounted.
 * @param showError Displays inline error feedback if removal fails.
 * @param toast Center-screen confirmation toast helper.
 */
async function removeLogoFile(
    deps: InlineServiceLogosDependencies,
    client: AdminClient,
    handles: LogoRowHandles,
    signal: AbortSignal,
    isActive: () => boolean,
    showError: (message: string) => void,
    toast: ReturnType<typeof createAdminSaveToast>
): Promise<void> {
    handles.uploadButton.disabled = true;
    handles.removeButton.disabled = true;
    try {
        const url = client.getUrl('Velvetfin/ServiceLogos/' + encodeURIComponent(handles.service.key));
        await waitForView(Promise.resolve(client.ajax({ type: 'DELETE', url })), signal);
        if (!isActive()) return;
        paintLogoRow(client, handles, null);
        invalidateClientServiceLogos(client);
        deps.invalidateServiceViews();
        deps.refreshHome();
        toast.show('Removed logo for ' + handles.service.name);
    } catch {
        if (isActive()) showError('Could not remove logo. Try again.');
    } finally {
        if (isActive()) {
            handles.uploadButton.disabled = false;
            handles.removeButton.disabled = false;
        }
    }
}

/**
 * Create one service row element and attach its file picker and removal actions.
 * @param deps Inline host dependencies.
 * @param client Active Jellyfin API client.
 * @param service Target service descriptor.
 * @param initialTag Initial saved hash tag, if present.
 * @param signal Host abort signal.
 * @param isActive Checks whether the inline host is still mounted.
 * @param clearError Clears prior inline validation errors before a new action.
 * @param showError Displays inline validation or request errors.
 * @param toast Center-screen confirmation toast helper.
 * @returns Constructed DOM row element.
 */
function buildLogoRow(
    deps: InlineServiceLogosDependencies,
    client: AdminClient,
    service: ServiceItem,
    initialTag: string | null,
    signal: AbortSignal,
    isActive: () => boolean,
    clearError: () => void,
    showError: (message: string) => void,
    toast: ReturnType<typeof createAdminSaveToast>
): HTMLElement {
    const preview = el('span', { class: 'mqx-logo-preview', 'aria-hidden': 'true' });
    const detail = el('span');
    const uploadButton = el('button', { type: 'button', class: 'mqx-logo-btn' });
    const removeButton = el('button', { type: 'button', class: 'mqx-logo-btn mqx-logo-remove', text: 'Remove', hidden: true });
    const input = el('input', { type: 'file', class: 'mqx-logo-file', accept: ACCEPTED_TYPES, 'aria-label': 'Upload logo for ' + service.name });
    const handles: LogoRowHandles = { service, preview, detail, uploadButton, removeButton, input };
    paintLogoRow(client, handles, initialTag);
    uploadButton.addEventListener('click', () => { clearError(); input.click(); });
    input.addEventListener('change', () => {
        clearError();
        const file = input.files?.[0];
        input.value = '';
        if (file) void uploadLogoFile(deps, client, handles, file, signal, isActive, showError, toast);
    });
    removeButton.addEventListener('click', () => {
        clearError();
        void removeLogoFile(deps, client, handles, signal, isActive, showError, toast);
    });
    return el('div', { class: 'mqx-logo-row', 'data-service': service.key },
        preview,
        el('div', { class: 'mqx-logo-meta' }, el('strong', { text: service.name }), detail),
        el('div', { class: 'mqx-logo-actions' }, uploadButton, removeButton, input));
}

/**
 * Mount the admin-only streaming service logo uploader directly inside the Dashboard card.
 * @param deps Inline host container, runtime callbacks, and cancellation signal.
 */
export async function mountInlineServiceLogos(deps: InlineServiceLogosDependencies): Promise<void> {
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
    host.replaceChildren(el('p', { class: 'mqx-hint mqx-admin-status', role: 'status', text: 'Loading service logos\u2026' }));
    if (!(await isCurrentUserAdmin(client, life.signal)) || !isActive()) { unmount(); return; }
    try {
        const logos = await fetchLogoMap(client, life.signal);
        if (!isActive()) return;
        const toast = createAdminSaveToast(life.signal);
        const errorBox = el('p', { class: 'mqx-hint mqx-service-save-error', role: 'alert', tabindex: '-1', hidden: true });
        const clearError = () => { errorBox.hidden = true; errorBox.textContent = ''; };
        const showError = (message: string) => { errorBox.textContent = message; errorBox.hidden = false; errorBox.focus(); };
        const list = el('div', { class: 'mqx-logo-list' },
            collectServices(deps, logos).map(service => buildLogoRow(deps, client, service, logos.get(service.key) ?? null, life.signal, isActive, clearError, showError, toast)));
        host.replaceChildren(errorBox, list);
    } catch {
        if (isActive()) host.replaceChildren(el('p', { class: 'mqx-hint mqx-admin-status', role: 'status', text: 'Could not load streaming service logos.' }));
    }
}

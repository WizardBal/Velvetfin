import { ensureStylesheet } from '../../core/lazy-style';
import { consumeDashboardAdminInline, resolveAdminClient, type AdminInlineRequest } from './admin-inline';
import { mountInlineAdminUsers } from './admin-users';
import { mountInlineServiceLogos } from './admin-service-logos';
import { collectCustomizeChanges } from './changes';
import { createCustomizePanel, showPendingCustomize } from './panel';
import { createResetReopen } from './reset-reopen';
import { createCustomizeSaveController } from './save-controller';
import { createCustomizeSections } from './sections/index';
import type { CustomizeSectionOptions, CustomizeSectionOwner, CustomizeViews } from './sections/index';
import { watchPanelRoute, type createPanelHistory } from './history';
import type { PreferenceValues } from '../../prefs/normalization';
import type { DisplayValues } from '../../prefs/appearance-effects';
import type { ActorScope } from '../../storage/scope';
import { createViewLifetime, waitForSession } from '../../session/lifetime';

/**
 * Wait for Back while the queued opening still belongs to its session and route.
 * @param history The shared panel history coordinator.
 * @param parent The lifetime of the session requesting Customize.
 * @param reset The optional Look reset's separate lifetime.
 * @returns Whether the opening was still current when Back settled.
 */
async function waitForPanelBack(history: ReturnType<typeof createPanelHistory>, parent: AbortSignal, reset?: AbortSignal): Promise<boolean> {
    if (reset?.aborted) return false;
    const route = watchPanelRoute(() => route.close(), parent);
    reset?.addEventListener('abort', route.close, { once: true });
    try {
        await history.wait(route.signal);
        return route.current();
    } finally {
        reset?.removeEventListener('abort', route.close);
        route.close();
    }
}

type Allowed = () => boolean;
type SavePrefs = Parameters<typeof createCustomizeSaveController>[0]['prefs'];
type SizeKeys = Parameters<typeof collectCustomizeChanges>[2]['sizeKeys'];
type CurrentDraft<PreferenceScope> = { scope: PreferenceScope; values: DisplayValues };
interface Owner<Actor> extends CustomizeSectionOwner {
    actor?: Actor;
    dismiss?: (() => void) | null;
    retireResetReopen?: () => void;
    show(allowed?: Allowed, signal?: AbortSignal): Promise<void>;
    showPending(actor: Actor): void;
}
interface Dependencies<Actor, PreferenceScope> extends CustomizeSectionOptions {
    history: ReturnType<typeof createPanelHistory>;
    services: CustomizeSectionOptions['services'] & { definitions?(): ReadonlyArray<{ key: string; name: string }> };
    userId(this: void): ActorScope['uid'];
    data: { scope(): Actor; sessionLifetime: { isActive(actor: Actor): boolean } };
    sessionSignal(this: void, actor: Actor): AbortSignal;
    prefs: SavePrefs & {
        scope(): PreferenceScope; sessionLifetime: { isActive(target: PreferenceScope): boolean }; load(fresh: boolean): Promise<PreferenceValues | null>;
        blank(): PreferenceValues; decode(record: unknown): PreferenceValues; sanitize(cached: unknown): PreferenceValues;
        values: PreferenceValues | null; lookPreview: CurrentDraft<PreferenceScope> | null;
        pendingFor(actor: Actor): number;
    };
    settings: CustomizeSectionOptions['settings'] & { load(): Promise<void> };
    visibility: { feedViews(): Promise<CustomizeViews> };
    sizeKeys: SizeKeys;
    reopen(this: void, allowed: Allowed, signal: AbortSignal): Promise<void>;
    clearStalePreview(this: void): void;
    invalidateServiceViews(this: void): void;
    refreshHome(this: void): void;
}
interface MountedPanel<Actor, PreferenceScope> {
    owner: Owner<Actor>;
    actor: Actor;
    preferenceScope: PreferenceScope;
    views: CustomizeViews;
    isCurrent(): boolean;
}

const validateServices = (draft: PreferenceValues, validation: CustomizeSectionOptions['validation']): string | null => {
    try { validation.serviceGroups.validate(draft.serviceGroups); return null; }
    catch (error) {
        if (!(error instanceof validation.ServiceValidationError)) throw error;
        return error.message;
    }
};

const mountPanel = <Actor, PreferenceScope>(deps: Dependencies<Actor, PreferenceScope>, current: MountedPanel<Actor, PreferenceScope>): void => {
    const { history, data, prefs, settings, sizeKeys, validation, reopen, clearStalePreview, invalidateServiceViews, refreshHome } = deps;
    const { owner, actor, preferenceScope, views } = current;
    const session = deps.sessionSignal(actor);
    const isCurrentActor = (): boolean => !session.aborted && data.sessionLifetime.isActive(actor);
    const isCurrent = (): boolean => !session.aborted && current.isCurrent();
    const before = JSON.stringify(prefs.values);
    const draft = JSON.parse(before) as PreferenceValues;
    const lookPreview = { scope: preferenceScope, values: draft };
    const lifetime = createViewLifetime(session);
    const sectionState = createCustomizeSections(draft, {
        ...deps, owner, views, isCurrent, signal: lifetime.signal,
        pinTarget: () => ({ client: resolveAdminClient(preferenceScope), uid: typeof deps.userId() === 'string' ? deps.userId() as string : '' }),
        saveReset() { reset.start(); panel.done.click(); }
    });
    const panel = createCustomizePanel(sectionState.sections, {
        owner, history, isCurrent,
        applyPreview() { prefs.lookPreview = lookPreview; },
        retireDraft() {
            lifetime.signal.removeEventListener('abort', retirePanel);
            lifetime.abort();
            if (prefs.lookPreview === lookPreview) prefs.lookPreview = null;
        },
        clearStalePreview, applyPreferences() { prefs.apply(); }
    });
    const retirePanel = () => { panel.close(); };
    const reset = createResetReopen({ owner, isCurrentActor, reopen, session });
    const save = createCustomizeSaveController({
        panel: panel.panel, done: panel.done, saveError: panel.saveError, pendingClose: panel.pendingClose,
        reset, isCurrent, isCurrentActor, closed: panel.closed, close: panel.close, prefs, prepareServiceChanges: sectionState.prepareServiceChanges,
        collectChanges() {
            return collectCustomizeChanges(before, draft, { defaultHidden: settings.defaultHidden, librariesEdited: sectionState.librariesEdited(), sizeKeys });
        },
        validateServices() { return validateServices(draft, validation); },
        invalidateServiceViews, refreshHome
    });
    lifetime.signal.addEventListener('abort', retirePanel, { once: true });
    panel.mount(save);
};

const loadAndMount = async <Actor, PreferenceScope>(deps: Dependencies<Actor, PreferenceScope>,
    current: Omit<MountedPanel<Actor, PreferenceScope>, 'views'>, allowed?: Allowed, signal?: AbortSignal): Promise<void> => {
    const { prefs, settings, visibility } = deps;
    const { owner, actor } = current;
    const stillAllowed = (): boolean => current.isCurrent() && (!allowed || allowed());
    let mounted = false;
    try {
        await waitForSession(prefs.load(true), signal);
        if (!stillAllowed()) return;
        await waitForSession(settings.load(), signal);
        if (!stillAllowed()) return;
        const views = await waitForSession(visibility.feedViews().catch(() => []), signal);
        if (!stillAllowed()) return;
        mountPanel(deps, { ...current, views });
        mounted = true;
    } catch (error) {
        if (!signal?.aborted) throw error;
    } finally {
        if (!mounted && owner.actor === actor) owner.open = false;
    }
};

const loadInRoute = <Actor, PreferenceScope>(deps: Dependencies<Actor, PreferenceScope>,
    current: Omit<MountedPanel<Actor, PreferenceScope>, 'views'>, allowed?: Allowed, signal?: AbortSignal): Promise<void> => {
    if (signal) return loadAndMount(deps, current, allowed, signal);
    const { owner } = current;
    const release = () => {
        route.signal.removeEventListener('abort', release);
        route.close();
        if (owner.dismiss === release) {
            owner.dismiss = null;
            owner.open = false;
        }
    };
    const route = watchPanelRoute(release, deps.sessionSignal(current.actor));
    owner.dismiss = release;
    route.signal.addEventListener('abort', release, { once: true });
    const stillAllowed = () => route.current() && (!allowed || allowed());
    return loadAndMount(deps, current, stillAllowed, route.signal).finally(release);
};

const startInlineAdmin = <Actor, PreferenceScope>(deps: Dependencies<Actor, PreferenceScope>, owner: Owner<Actor>,
    target: AdminInlineRequest, rawUid: unknown, signal?: AbortSignal): Promise<void> => {
    const actor = deps.data.scope(), preferenceScope = deps.prefs.scope(), session = signal || deps.sessionSignal(actor);
    const isCurrent = (): boolean => deps.data.sessionLifetime.isActive(actor) && deps.prefs.sessionLifetime.isActive(preferenceScope);
    if (target.kind === 'serviceLogos') {
        return mountInlineServiceLogos({
            host: target.host,
            preferenceScope,
            session,
            isCurrent,
            builtins: deps.builtins,
            services: deps.services,
            invalidateServiceViews: deps.invalidateServiceViews,
            refreshHome: deps.refreshHome,
        });
    }
    return mountInlineAdminUsers({
        host: target.host,
        selfUid: typeof rawUid === 'string' ? rawUid : '',
        preferenceScope,
        session,
        isCurrent,
        validateServices: targetDraft => validateServices(targetDraft, deps.validation),
        buildSections: createCustomizeSections,
        diffChanges: collectCustomizeChanges,
        sectionDeps: { ...deps, owner },
        prefs: deps.prefs,
        sizeKeys: deps.sizeKeys,
        invalidateServiceViews: deps.invalidateServiceViews,
        refreshHome: deps.refreshHome,
    });
};

const settlePanelBack = async <Actor, PreferenceScope>(deps: Dependencies<Actor, PreferenceScope>, signal?: AbortSignal): Promise<boolean> => {
    const requestedBy = deps.data.scope(), requestedAt = location.href;
    const session = deps.sessionSignal(requestedBy);
    return await waitForPanelBack(deps.history, session, signal) && !session.aborted &&
        deps.data.sessionLifetime.isActive(requestedBy) && location.href === requestedAt;
};

/**
 * Bind the Customize entry points to their live ownership and preference sources.
 * @param deps The runtime's existing account, settings, view and display owners.
 * @returns Methods to install on the existing Customize controller.
 */
export function createCustomizeController<Actor, PreferenceScope>(deps: Dependencies<Actor, PreferenceScope>) {
    const { history, userId, data, prefs } = deps;
    const showPending = function (this: Owner<Actor>, actor: Actor): void {
        ensureStylesheet('customize.css', 'velvetfin-customize');
        const session = deps.sessionSignal(actor);
        showPendingCustomize({ owner: this, history, session, isCurrentActor: () => !session.aborted && data.sessionLifetime.isActive(actor),
            pendingForActor: () => prefs.pendingFor(actor) });
    };
    const show = async function (this: Owner<Actor>, allowed?: Allowed, signal?: AbortSignal): Promise<void> {
        if (allowed && !allowed()) return;
        const inlineTarget = allowed ? null : consumeDashboardAdminInline();
        if (!inlineTarget && history.pending) {
            if (await settlePanelBack(deps, signal)) return this.show(allowed, signal);
            return;
        }
        const rawUid = userId();
        if (!rawUid) return;
        ensureStylesheet('customize.css', 'velvetfin-customize');
        if (inlineTarget) return startInlineAdmin(deps, this, inlineTarget, rawUid, signal);
        if (this.open && (!this.actor || data.sessionLifetime.isActive(this.actor))) return;
        if (this.open) this.dismiss?.();
        if (!allowed) this.retireResetReopen?.();
        const actor = data.scope(), preferenceScope = prefs.scope();
        const isCurrent = (): boolean => this.actor === actor && data.sessionLifetime.isActive(actor) && prefs.sessionLifetime.isActive(preferenceScope);
        this.actor = actor;
        this.open = true;
        if (prefs.pendingFor(actor)) { this.showPending(actor); return; }
        return loadInRoute(deps, { owner: this, actor, preferenceScope, isCurrent }, allowed, signal);
    };
    return { show, showPending };
}

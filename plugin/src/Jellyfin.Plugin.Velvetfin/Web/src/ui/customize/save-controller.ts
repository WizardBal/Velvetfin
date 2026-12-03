import { createDeferredJob } from '../../core/scheduler';
import type { createResetReopen } from './reset-reopen';

type Control = HTMLButtonElement | HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
/** Saved disabled state of one interactive control before a Save request locks the panel. */
export interface DisabledControl { node: Control; disabled: boolean }
interface SaveAttempt {
    controls: DisabledControl[];
    validationError: string | null;
    serviceChanged: boolean;
    homeChanged: boolean;
}
interface Dependencies {
    panel: HTMLElement;
    done: HTMLButtonElement;
    saveError: HTMLElement;
    pendingClose: HTMLButtonElement;
    reset: ReturnType<typeof createResetReopen>;
    isCurrent(this: void): boolean;
    isCurrentActor(this: void): boolean;
    closed(this: void): boolean;
    close(this: void, focusWasInPanel?: boolean): void;
    prepareServiceChanges(this: void): boolean;
    collectChanges(this: void): Record<string, unknown>;
    validateServices(this: void): string | null;
    prefs: { apply(): void; save(changes: Record<string, unknown>, accept: () => boolean, onValidation: (error: Error) => void): Promise<boolean> };
    invalidateServiceViews(this: void): void;
    refreshHome(this: void): void;
}

const homeKeys = ['home', 'motion', 'homeWatched', 'infiniteScroll', 'libraryBrowse', 'cardTitles', 'homeOrientation', 'rowsOff', 'rowsOrder', 'pinnedRows', 'libsHidden', 'services', 'hero', 'cardSizes', 'serviceGroups'];
const has = (changes: Record<string, unknown>, key: string): boolean => Object.prototype.hasOwnProperty.call(changes, key);

/**
 * Determine whether a diff patch affects Home rows, Featured, or library card layout.
 * @param changes The changed preference keys collected for saving.
 * @returns True when Home should be refreshed after saving.
 */
export const hasHomeCustomizeChange = (changes: Record<string, unknown>): boolean => homeKeys.some(key => has(changes, key));

/**
 * Disable interactive controls within a container while a save request is in flight.
 * @param root The Customize panel or inline user settings host.
 * @returns The prior disabled state of each affected control.
 */
export const disablePanelControls = (root: HTMLElement): DisabledControl[] => Array.from(root.querySelectorAll<Control>('button, input, select, textarea'), node => {
    const disabled = node.disabled;
    node.disabled = true;
    return { node, disabled };
});

/**
 * Restore control disabled states captured before a save request began.
 * @param controls The captured control states from `disablePanelControls`.
 */
export const restorePanelControls = (controls: DisabledControl[]): void => {
    controls.forEach(({ node, disabled }) => { node.disabled = disabled; });
};

const refreshAfterSave = (deps: Pick<Dependencies, 'invalidateServiceViews' | 'refreshHome'>, serviceChanged: boolean, homeChanged: boolean): void => {
    if (serviceChanged) deps.invalidateServiceViews();
    if (homeChanged) deps.refreshHome();
};

const finishSave = (deps: Dependencies, saved: boolean, attempt: SaveAttempt): void => {
    const { done, saveError, pendingClose, reset, isCurrent, isCurrentActor, closed, close } = deps;
    const { controls, validationError, serviceChanged, homeChanged } = attempt;
    if (!saved || closed() || !isCurrent()) reset.clear();
    if (closed()) {
        // An accepted save still refreshes its original actor after timeout dismissal.
        if (saved && isCurrentActor()) refreshAfterSave(deps, serviceChanged, homeChanged);
        return;
    }
    if (!isCurrent()) { close(); return; }
    const pendingHadFocus = document.activeElement === saveError || document.activeElement === pendingClose;
    restorePanelControls(controls);
    done.textContent = 'Done';
    pendingClose.hidden = true;
    if (!saved) {
        deps.prefs.apply();
        saveError.textContent = validationError || 'Settings could not be saved. Check the connection and your choices, then select Done to retry.';
        saveError.hidden = false;
        if (pendingHadFocus) saveError.focus();
        return;
    }
    if (serviceChanged) deps.invalidateServiceViews();
    close(pendingHadFocus);
    if (homeChanged) deps.refreshHome();
    reset.afterSave();
};

/**
 * Own the save and explicit timeout dismissal for one mounted Customize panel.
 * @param deps The mounted panel, its draft and existing preference/save owners.
 * @returns The pending state and dismissal cleanup used by the panel shell.
 */
export function createCustomizeSaveController(deps: Dependencies) {
    const { panel, done, saveError, pendingClose, reset, isCurrent, closed, close } = deps;
    let pending = false, timeout: ReturnType<typeof createDeferredJob> | null = null;
    const clearForClose = (): void => {
        if (pending || !isCurrent()) reset.clear();
        timeout?.finish();
    };
    const showValidation = (message: string): void => {
        reset.clear();
        saveError.textContent = message;
        saveError.hidden = false;
        if (saveError.scrollIntoView) saveError.scrollIntoView({ block: 'nearest' });
        saveError.focus();
    };
    const showTimeout = (): void => {
        if (closed() || !pending || !isCurrent()) return;
        saveError.textContent = 'Saving is taking longer than expected. The pending request cannot be canceled; Close dismisses this panel.';
        saveError.hidden = false;
        pendingClose.hidden = false;
        pendingClose.disabled = false;
    };
    done.addEventListener('click', () => {
        if (closed() || pending || !isCurrent()) { reset.clear(); return; }
        if (!deps.prepareServiceChanges()) { reset.clear(); return; }
        const changes = deps.collectChanges();
        if (!Object.keys(changes).length) { close(); reset.afterSave(); return; }
        const serviceChanged = has(changes, 'serviceGroups');
        if (serviceChanged) {
            const message = deps.validateServices();
            if (message !== null) { showValidation(message); return; }
        }
        const homeChanged = hasHomeCustomizeChange(changes);
        pending = true;
        const hadPanelFocus = panel.contains(document.activeElement);
        saveError.textContent = 'Saving settings…';
        saveError.hidden = false;
        if (hadPanelFocus) saveError.focus();
        const controls = disablePanelControls(panel);
        done.textContent = 'Saving…';
        const deadline = timeout = createDeferredJob();
        deadline.schedule(15000, showTimeout);
        const attempt: SaveAttempt = { controls, validationError: null, serviceChanged, homeChanged };
        const complete = (saved: boolean): void => {
            deadline.finish();
            pending = false;
            finishSave(deps, saved, attempt);
        };
        void deps.prefs.save(changes, () => !closed() && isCurrent(), error => { attempt.validationError = error.message; })
            .then(complete, () => { complete(false); });
    });
    pendingClose.addEventListener('click', () => {
        if (!pending || !isCurrent()) return;
        reset.clear();
        pending = false;
        close();
    });
    return { pending: () => pending, clearForClose };
}

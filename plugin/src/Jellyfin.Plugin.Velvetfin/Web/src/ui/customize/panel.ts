import { el } from '../../core/dom';
import { createDeferredJob } from '../../core/scheduler';
import { icon } from '../../icons/icons';
import { watchPanelRoute, type createPanelHistory } from './history';

type History = ReturnType<typeof createPanelHistory>;
type Control = HTMLButtonElement | HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
interface PanelOwner { open: boolean; dismiss?: (() => void) | null }
interface Dependencies {
    owner: PanelOwner;
    history: History;
    isCurrent(this: void): boolean;
    applyPreview(this: void): void;
    retireDraft(this: void): void;
    clearStalePreview(this: void): void;
    applyPreferences(this: void): void;
}
interface SaveState { pending(): boolean; clearForClose(): void }
interface PendingDependencies {
    owner: PanelOwner & { show(): Promise<void> };
    history: History;
    session: AbortSignal;
    isCurrentActor(this: void): boolean;
    pendingForActor(this: void): number;
}

const focusNextControl = (panel: HTMLElement, event: KeyboardEvent): void => {
    const controls = Array.from(panel.querySelectorAll<Control>('button, input, select, textarea'))
        .filter(control => control.offsetParent !== null && !control.disabled);
    if (!controls.length) { event.preventDefault(); return; }
    const active = document.activeElement as Control, first = controls[0], last = controls[controls.length - 1];
    if (!panel.contains(active)) { first.focus(); event.preventDefault(); return; }
    if (!controls.includes(active)) {
        // Focus on the body or a status message carries on in document order.
        const count = controls.length;
        const ahead = controls.filter(control => active.compareDocumentPosition(control) & active.DOCUMENT_POSITION_FOLLOWING).length;
        Reflect.get<typeof controls, number>(controls, (count - ahead - (event.shiftKey ? 1 : 0) + count) % count).focus();
        event.preventDefault();
        return;
    }
    if (event.shiftKey && active === first) { last.focus(); event.preventDefault(); }
    else if (!event.shiftKey && active === last) { first.focus(); event.preventDefault(); }
};

const panelControls = (sections: HTMLElement[], close: () => void) => {
    const done = el('button', { type: 'button', class: 'mqx-done', text: 'Done' });
    const saveError = el('p', { class: 'mqx-hint mqx-service-save-error', role: 'alert', tabindex: '-1', hidden: true });
    const pendingClose = el('button', { type: 'button', class: 'mqx-link mqx-service-pending-close', text: 'Close', hidden: true });
    const closeButton = el('button', { type: 'button', class: 'mqx-x', 'aria-label': 'Close', onclick: close }, icon('close'));
    const body = el('div', { class: 'mqx-body', tabindex: '-1' }, sections);
    const note = el('span', { class: 'mqx-note', text: 'Saved to your account on every device.' });
    const panel = el('div', { class: 'mqx-panel', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'mqx-title' },
        el('header', { class: 'mqx-head' }, el('h2', { id: 'mqx-title', text: 'Customize' }), closeButton),
        body, saveError, pendingClose,
        el('footer', { class: 'mqx-foot' }, note, done));
    return { panel, body, note, closeButton, done, saveError, pendingClose };
};

const watchPanelControls = (panel: HTMLElement, isCurrent: () => boolean, close: () => void): void => {
    // Firefox and Safari may otherwise stop on a partly obscured control.
    panel.addEventListener('focusin', event => {
        const target = event.target as HTMLElement;
        if (target.tabIndex >= 0 && target.matches(':focus-visible') && target.scrollIntoView) target.scrollIntoView({ block: 'nearest' });
    });
    for (const name of ['click', 'input', 'change']) {
        panel.addEventListener(name, event => {
            if (isCurrent()) return;
            event.preventDefault(); event.stopImmediatePropagation(); close();
        }, true);
    }
};

/**
 * Own one mounted Customize panel's focus, dismissal and Back entry.
 * @param sections The ordered, existing disclosure sections.
 * @param deps The live panel and appearance owners.
 * @returns The shell and controls to wire before mounting.
 */
export function createCustomizePanel(sections: HTMLElement[], deps: Dependencies) {
    const { owner, history, isCurrent } = deps;
    const controls = panelControls(sections, () => { close(); });
    const { panel, closeButton } = controls;
    const scrim = el('div', { class: 'mqx-scrim' }, panel);
    const opener = document.activeElement as HTMLElement | null, openedUrl = location.href;
    let navigated = false, closed = false, outsideDown = false, save: SaveState, releaseHistory: (() => void) | null = null;
    const markNavigation = (): void => { navigated = true; };
    document.addEventListener('viewbeforeshow', markNavigation, true);
    const close = (focusWasInPanel?: boolean): void => {
        if (closed || save.pending() && isCurrent()) return;
        save.clearForClose();
        closed = true;
        owner.dismiss = null;
        const restore = (focusWasInPanel || panel.contains(document.activeElement)) && !navigated && location.href === openedUrl;
        document.removeEventListener('keydown', onKey, true);
        document.removeEventListener('viewbeforeshow', markNavigation, true);
        scrim.remove();
        if (releaseHistory) releaseHistory();
        owner.open = false;
        deps.retireDraft();
        if (!isCurrent()) { deps.clearStalePreview(); return; }
        if (restore && opener?.isConnected) opener.focus();
        deps.applyPreferences();
    };
    const onKey = (event: KeyboardEvent): void => {
        if (!isCurrent()) { close(); return; }
        if (event.key === 'Escape') { event.stopPropagation(); close(); }
        if (event.key === 'Tab') focusNextControl(panel, event);
    };
    const back = (): void => {
        if (save.pending() && isCurrent()) { releaseHistory = history.enter(back); return; }
        close();
    };
    watchPanelControls(panel, isCurrent, close);
    return { ...controls, closed: () => closed, close, mount(state: SaveState) {
        save = state;
        scrim.addEventListener('pointerdown', event => { outsideDown = event.target === scrim; });
        scrim.addEventListener('click', event => { if (event.target === scrim && outsideDown) close(); });
        document.addEventListener('keydown', onKey, true);
        owner.dismiss = () => { close(); };
        deps.applyPreview();
        document.body.append(scrim);
        releaseHistory = history.enter(back);
        closeButton.focus();
    } };
}

/**
 * Show the closable status for an actor's previously sent preferences request.
 * @param deps The current owner and pending save checks.
 */
export function showPendingCustomize(deps: PendingDependencies): void {
    const { owner, history, session, isCurrentActor, pendingForActor } = deps;
    let closed = false, releaseHistory: ReturnType<History['enter']> | null = null;
    const dismiss = (navigate = true): void => {
        if (closed) return;
        closed = true;
        route.signal.removeEventListener('abort', close);
        route.close();
        document.removeEventListener('keydown', onKey, true);
        scrim.remove();
        releaseHistory?.(navigate);
        if (owner.dismiss === dismiss) { owner.dismiss = null; owner.open = false; }
    };
    const close = (): void => { dismiss(); };
    const route = watchPanelRoute(() => { dismiss(false); }, session);
    const closeButton = el('button', { type: 'button', class: 'mqx-done', text: 'Close', onclick: close });
    const scrim = el('div', { class: 'mqx-scrim' }, el('div', { class: 'mqx-panel', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'mqx-title' },
        el('header', { class: 'mqx-head' }, el('h2', { id: 'mqx-title', text: 'Customize' })),
        el('div', { class: 'mqx-body' }, el('p', { class: 'mqx-hint', role: 'status', text: 'A previous settings request is still pending and cannot be canceled. No new changes can be saved until it completes.' })),
        el('footer', { class: 'mqx-foot' }, closeButton)));
    let scrimPressed = false;
    scrim.addEventListener('pointerdown', event => { scrimPressed = event.target === scrim; });
    scrim.addEventListener('click', event => {
        const clicked = scrimPressed && event.target === scrim;
        scrimPressed = false;
        if (clicked) close();
    });
    const onKey = (event: KeyboardEvent): void => {
        if (event.key === 'Escape') { event.stopPropagation(); dismiss(); }
        else if (event.key === 'Tab') { event.preventDefault(); closeButton.focus(); }
    };
    const check = (): void => {
        if (!isCurrentActor()) { dismiss(); return; }
        if (!route.current()) { dismiss(false); return; }
        if (!pendingForActor()) { dismiss(); void owner.show(); return; }
        const job = createDeferredJob(route.signal);
        job.schedule(500, () => { job.finish(); check(); });
    };
    owner.dismiss = dismiss;
    route.signal.addEventListener('abort', close, { once: true });
    document.addEventListener('keydown', onKey, true);
    document.body.append(scrim);
    releaseHistory = history.enter(close);
    closeButton.focus();
    check();
}

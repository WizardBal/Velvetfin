import { el } from '../../core/dom';
import { createDeferredJob } from '../../core/scheduler';
import { icon } from '../../icons/icons';

/** Viewport-centered confirmation toast for inline Dashboard user saves. */
export interface AdminSaveToast {
    show(this: void, message: string, showCheck?: boolean): void;
    clear(this: void): void;
}

/**
 * Create a self-cleaning center-screen toast bound to an inline admin view lifetime.
 * @param signal Abort signal that dismisses any active toast on unmount or navigation.
 * @returns Methods to show or immediately clear the confirmation toast.
 */
export function createAdminSaveToast(signal: AbortSignal): AdminSaveToast {
    const iconBox = el('span', { class: 'mqx-admin-toast-icon', 'aria-hidden': 'true' }, icon('check'));
    const label = el('span', { class: 'mqx-admin-toast-text' });
    const root = el('div', { class: 'mqx-admin-toast', role: 'status', 'aria-live': 'polite' },
        el('div', { class: 'mqx-admin-toast-card' }, iconBox, label));
    let timer: ReturnType<typeof createDeferredJob> | null = null;

    const clear = (): void => {
        timer?.finish();
        timer = null;
        root.remove();
    };

    const show = (message: string, showCheck = true): void => {
        timer?.finish();
        iconBox.hidden = !showCheck;
        label.textContent = message;
        if (!root.isConnected) document.body.append(root);
        const job = timer = createDeferredJob();
        job.schedule(2400, clear);
    };

    signal.addEventListener('abort', clear, { once: true });
    return { show, clear };
}

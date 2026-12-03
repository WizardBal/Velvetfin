import { createDeferredJob } from '../../core/scheduler';

/**
 * Defer native scrollIntoView onto a microtask so expanding a service panel reveals it inside
 * whichever container scrolls on the device without allocating an extra animation frame.
 * @param panel The shared service panel element.
 * @param motionOn Whether smooth scrolling is allowed by user and OS motion settings.
 * @returns Helpers to schedule or cancel the pending reveal.
 */
export function createPanelRevealer(panel: HTMLElement, motionOn: () => boolean): { cancel: () => void; queue: () => void } {
    let revision = 0;
    const cancel = () => {
        revision += 1;
    };
    const queue = () => {
        cancel();
        const ticket = revision;
        void Promise.resolve().then(() => {
            if (ticket !== revision || !panel.isConnected || panel.hidden) return;
            panel.scrollIntoView?.({ behavior: motionOn() ? 'smooth' : 'auto', block: 'nearest', inline: 'nearest' });
        });
    };
    return { cancel, queue };
}

/**
 * Smoothly collapse a Streaming Services panel when dismissed with motion enabled,
 * cleaning up on `transitionend` or a bounded fallback timer.
 * @param panel The shared service panel element.
 * @returns Controls to cancel or trigger collapse on the panel.
 */
export function createPanelCollapse(panel: HTMLElement) {
    let fallback: ReturnType<typeof createDeferredJob> | null = null;
    let onEnd: ((event: Event) => void) | null = null;
    const cancel = () => {
        fallback?.finish();
        fallback = null;
        if (onEnd) {
            panel.removeEventListener('transitionend', onEnd);
            onEnd = null;
        }
        panel.classList.remove('is-leaving');
        panel.style.removeProperty('block-size');
        panel.removeAttribute('aria-hidden');
        panel.removeAttribute('inert');
    };
    const hideNow = () => {
        cancel();
        panel.classList.remove('is-entering');
        panel.hidden = true;
        panel.textContent = '';
    };
    const collapse = (animate: boolean) => {
        const height = animate ? (panel.getBoundingClientRect().height || panel.offsetHeight) : 0;
        if (height <= 0) {
            hideNow();
            return;
        }
        cancel();
        panel.classList.remove('is-entering');
        panel.setAttribute('aria-hidden', 'true');
        panel.toggleAttribute('inert', true);
        panel.style.blockSize = height + 'px';
        // Read layout so transitioning block-size to 0px animates from the current height.
        // eslint-disable-next-line sonarjs/void-use
        void panel.offsetHeight;
        panel.classList.add('is-leaving');
        panel.style.blockSize = '0px';
        onEnd = event => {
            const name = (event as TransitionEvent).propertyName;
            if (event.target === panel && (name === 'block-size' || name === 'height')) hideNow();
        };
        panel.addEventListener('transitionend', onEnd);
        fallback = createDeferredJob();
        fallback.schedule(360, hideNow);
    };
    return { cancel, collapse };
}

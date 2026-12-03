/** Writes fallback names while preserving labels supplied by Jellyfin. */
export interface NativeAccessibleName {
    name: (control: HTMLElement, label?: string | null) => void;
}

/**
 * Create a fallback-name writer owned by this runtime.
 * @returns A writer that only updates or clears the names it supplied.
 */
export function createNativeAccessibleName(): NativeAccessibleName {
    const labels = new WeakMap<HTMLElement, string>();
    return {
        name(control, label) {
            const current = control.getAttribute('aria-label');
            const owned = current !== null && current === labels.get(control);
            if (current && !owned) return;
            if (!label || control.title || control.getAttribute('aria-labelledby')) {
                if (owned) control.removeAttribute('aria-label');
                labels.delete(control);
                return;
            }
            control.setAttribute('aria-label', label);
            labels.set(control, label);
        }
    };
}

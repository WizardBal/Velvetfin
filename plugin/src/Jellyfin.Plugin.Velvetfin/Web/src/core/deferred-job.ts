/**
 * Coalesce one deferred job until its consumer is ready or its owner retires.
 * @param signal The owning session or view, when its lifetime is signaled.
 * @returns A job whose timer and pending work share the owner's lifetime.
 */
export function createDeferredJob(signal?: AbortSignal) {
    let timer: number | null = null;
    let pending = true;
    let owner: AbortSignal | null | undefined = signal;
    const finish = (): void => {
        pending = false;
        if (timer !== null) window.clearTimeout(timer);
        timer = null;
        owner?.removeEventListener('abort', finish);
        owner = null;
    };
    if (signal?.aborted) finish();
    else signal?.addEventListener('abort', finish, { once: true });
    return {
        get pending() { return pending; },
        schedule(delay: number, run: () => void): void {
            if (!pending || timer !== null) return;
            timer = window.setTimeout(() => {
                timer = null;
                if (pending) run();
            }, delay);
        },
        finish
    };
}

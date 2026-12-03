export { createDeferredJob } from './deferred-job';

export type ScheduleDeadline = (wait: number, expire: () => void) => () => void;

// Jellyfin Web already uses the monotonic browser clock in its main bundle.
export const monotonicNow = (): number => performance.now();

/**
 * Schedule work on the current browser animation frame queue.
 * @param callback The work to run on the next frame.
 * @returns The native animation frame handle.
 */
export function scheduleFrame(callback: FrameRequestCallback): number {
    // Jellyfin Web's supported engines provide animation frames.
    return requestAnimationFrame(callback);
}

/**
 * Share one native timer between a visible cadence and exact deadlines.
 * @param run Work to run at the requested cadence.
 * @param delay Milliseconds between visible runs.
 * @returns The visibility update and deadline registration.
 */
export function createVisibleInterval(run: () => void, delay: number) {
    let timer: { id: number; at: number; repeating: boolean } | null = null;
    let pollAt = Infinity;
    const deadlines = new Set<{ at: number; expire(): void }>();

    /** Select the earlier wakeup for the current document state. */
    function updateVisibility(): void {
        const now = monotonicNow();
        if (document.hidden) pollAt = Infinity;
        else if (pollAt === Infinity) pollAt = now + delay;
        let at = pollAt;
        for (const deadline of deadlines) at = Math.min(at, deadline.at);
        if (timer?.repeating) {
            if (at === pollAt && Number.isFinite(at)) return;
            window.clearInterval(timer.id);
        } else if (timer) {
            if (timer.at === at) return;
            window.clearTimeout(timer.id);
        }
        timer = null;
        if (!Number.isFinite(at)) return;
        const wait = Math.max(0, at - now);
        const repeating = at === pollAt && Math.ceil(wait) === delay;
        const wake = (): void => {
            if (timer !== scheduled) return;
            if (!repeating) timer = null;
            const observed = monotonicNow();
            try {
                if (!document.hidden && (repeating || pollAt <= observed)) {
                    pollAt = observed + delay;
                    run();
                }
                const cutoff = monotonicNow();
                const due = [...deadlines].filter(deadline => deadline.at <= cutoff).sort((a, b) => a.at - b.at);
                for (const current of due) {
                    if (deadlines.delete(current)) current.expire();
                }
            } finally {
                updateVisibility();
            }
        };
        const scheduled = {
            id: repeating ? window.setInterval(wake, delay) : window.setTimeout(wake, Math.ceil(wait)),
            at, repeating
        };
        timer = scheduled;
    }

    const scheduleDeadline: ScheduleDeadline = (wait, expire) => {
        const next = { at: monotonicNow() + wait, expire };
        deadlines.add(next);
        updateVisibility();
        return () => {
            if (deadlines.delete(next)) updateVisibility();
        };
    };

    return Object.assign(updateVisibility, { scheduleDeadline });
}

interface ReadinessJob {
    ready(): boolean;
    finish(ready: boolean): void;
    interval: number;
    maxWait: number;
}

/**
 * Own one readiness poll, with an elapsed-time deadline while its document is hidden.
 * @param job The readiness check, completion and timing.
 * @returns Methods to start the job and probe immediately on a native view event.
 */
export function createVisibleReadinessJob(job: ReadinessJob) {
    let timer: { id: number } | null = null;
    let hidden = false, deadline = 0;

    const clearTimer = (): void => {
        if (timer !== null) window.clearTimeout(timer.id);
        timer = null;
    };
    const visibilityChanged = (): void => {
        if (document.hidden !== hidden) probe();
    };
    const finish = (ready: boolean): void => {
        document.removeEventListener('visibilitychange', visibilityChanged);
        job.finish(ready);
    };
    /**
     * Probe once and keep only the next poll or deadline wakeup.
     * @param explicit A native view event confirmed the actor, even while hidden.
     */
    function probe(explicit = false): void {
        clearTimer();
        hidden = document.hidden;
        const remaining = deadline - monotonicNow();
        if ((explicit || (remaining >= 0 && !hidden)) && job.ready()) { finish(true); return; }
        if (remaining <= 0) { finish(false); return; }
        const wake = (): void => {
            if (timer !== scheduled) return;
            timer = null;
            probe();
        };
        const scheduled = { id: window.setTimeout(wake, Math.ceil(hidden ? remaining : Math.min(job.interval, remaining))) };
        timer = scheduled;
    }

    return {
        probe(): void { probe(true); },
        start(): void {
            deadline = monotonicNow() + job.maxWait;
            document.addEventListener('visibilitychange', visibilityChanged);
            probe();
        }
    };
}

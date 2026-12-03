import { createVisibleReadinessJob } from '../core/scheduler';
import type { SessionLifetime } from './lifetime';
import type { ActorScope } from '../storage/scope';

type Callback = () => void;

interface ReadyCycle {
    waiters: Map<string, Callback>;
    job: ReturnType<typeof createVisibleReadinessJob>;
}

interface StartupDependencies {
    api(): unknown;
    userId(): unknown;
    data: { scope(): ActorScope; sessionLifetime: SessionLifetime };
    home: { show(page: HTMLElement): unknown };
}

/**
 * Run the queued callbacks for the actor who finished signing in.
 * @param cycle The pending first-sign-in cycle.
 * @param data The live actor reader.
 */
function finishReadiness(cycle: ReadyCycle, data: StartupDependencies['data']): void {
    const actor = data.scope();
    cycle.waiters.forEach(callback => {
        if (!data.sessionLifetime.isActive(actor)) return;
        try { callback(); } catch (err) { console.warn('[Velvetfin] readiness callback failed', err); }
    });
    cycle.waiters.clear();
}

/**
 * Coalesce startup callbacks and track which visible Home was already shown.
 * @param deps The current startup dependencies.
 * @returns The readiness callbacks used by the runtime.
 */
export function createStartupReadiness(deps: StartupDependencies) {
    let readyCycle: ReadyCycle | null = null;
    let readyHomeRevision = 0;
    return {
        whenReady(this: void, key: string, fn: Callback) {
            if (readyCycle) {
                readyCycle.waiters.set(key, fn);
                if (deps.api() && deps.userId()) readyCycle.job.probe();
                return;
            }
            if (deps.api() && deps.userId()) { fn(); return; }
            const job = createVisibleReadinessJob({
                interval: 250,
                // The first probe is immediate, followed by at most 1199 polls.
                maxWait: 299750,
                ready: () => Boolean(deps.api() && deps.userId()),
                finish(ready) {
                    readyCycle = null;
                    if (ready) finishReadiness(cycle, deps.data);
                    else cycle.waiters.clear();
                }
            });
            const cycle: ReadyCycle = { waiters: new Map([[key, fn]]), job };
            readyCycle = cycle;
            job.start();
        },
        showReadyHome(this: void) {
            const page = document.querySelector<HTMLElement>('#indexPage:not(.hide)');
            if (page && page.isConnected && page.querySelector('#homeTab')) {
                ++readyHomeRevision;
                deps.home.show(page);
            }
        },
        revision(this: void) { return readyHomeRevision; }
    };
}

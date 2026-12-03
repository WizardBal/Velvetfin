import { createDeferredJob } from '../../core/scheduler';
import { watchPanelRoute } from './history';

interface RouteWatch {
    allowed(this: void): boolean;
    cleanup(this: void): void;
    job: ReturnType<typeof createDeferredJob>;
    signal: AbortSignal;
}
interface Dependencies {
    owner: { retireResetReopen?: () => void };
    isCurrentActor(this: void): boolean;
    reopen(this: void, allowed: () => boolean, signal: AbortSignal): Promise<void>;
    session: AbortSignal;
}

/**
 * Own the route guard for reopening Customize after a successful Look reset.
 * @param deps The mounted panel's actor, session and existing Customize entry point.
 * @returns The reset route lifecycle used by the panel's save controller.
 */
export function createResetReopen(deps: Dependencies) {
    const { owner, isCurrentActor, reopen, session } = deps;
    let resetRoute: RouteWatch | null = null;
    const clear = (): void => {
        if (resetRoute) resetRoute.cleanup();
        resetRoute = null;
        if (owner.retireResetReopen === clear) delete owner.retireResetReopen;
    };
    const start = (): void => {
        clear();
        if (session.aborted) return;
        const route = watchPanelRoute(clear, session), job = createDeferredJob(route.signal);
        const cleanup = (): void => {
            route.signal.removeEventListener('abort', clear);
            route.close();
        };
        const allowed = (): boolean => job.pending && route.current() && isCurrentActor();
        resetRoute = { allowed, cleanup, job, signal: route.signal };
        owner.retireResetReopen = clear;
        route.signal.addEventListener('abort', clear, { once: true });
    };
    const afterSave = (): void => {
        if (!resetRoute) return;
        const watch = resetRoute;
        const finish = (): void => { if (resetRoute === watch) clear(); };
        watch.job.schedule(200, () => {
            if (!watch.allowed()) { finish(); return; }
            void reopen(watch.allowed, watch.signal).then(finish, finish);
        });
    };
    return { clear, start, afterSave };
}

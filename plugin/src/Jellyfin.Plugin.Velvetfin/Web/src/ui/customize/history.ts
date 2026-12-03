import { createDeferredJob } from '../../core/scheduler';
import { createViewLifetime } from '../../session/lifetime';

/**
 * Track the route that owns a pending panel action.
 * @param leave Retire the action when native navigation leaves its route.
 * @param parent The view signal when a mounted view owns the action.
 * @returns The route guard and the cleanup for its pending work.
 */
export function watchPanelRoute(leave: () => void, parent?: AbortSignal) {
    const route = location.href, lifetime = parent ? createViewLifetime(parent) : new AbortController();
    const check = (event: Event): void => {
        const change = event as Partial<HashChangeEvent>;
        if (location.href !== route || change.oldURL === route && change.newURL && change.newURL !== route) leave();
    };
    window.addEventListener('hashchange', check, true);
    window.addEventListener('popstate', check, true);
    document.addEventListener('viewbeforeshow', check, true);
    return {
        signal: lifetime.signal,
        current: () => !lifetime.signal.aborted && location.href === route,
        close(this: void) {
            lifetime.abort();
            window.removeEventListener('hashchange', check, true);
            window.removeEventListener('popstate', check, true);
            document.removeEventListener('viewbeforeshow', check, true);
        }
    };
}

/**
 * Read the marker from a native history entry.
 * @param state - The current entry's state.
 * @returns The marker value if present.
 */
function panelMarker(state: unknown): unknown {
    return state ? (state as { velvetfinPanel?: unknown }).velvetfinPanel : undefined;
}

/**
 * Creates the runtime-owned history coordinator.
 * @returns The panel history coordinator.
 */
export function createPanelHistory() {
    const PanelHistory = {
        next: 0,
        pending: null as Set<() => void> | null,
        wait(signal?: AbortSignal) {
            return { then: (resolve: () => void) => {
                const pending = this.pending;
                if (!pending || signal?.aborted) { resolve(); return; }
                const done = () => {
                    signal?.removeEventListener('abort', abort);
                    resolve();
                };
                const abort = () => {
                    pending.delete(done);
                    done();
                };
                pending.add(done);
                signal?.addEventListener('abort', abort, { once: true });
            } };
        },
        enter(onBack: () => void) {
            if (typeof history === 'undefined' || typeof history.pushState !== 'function') return function () {};
            const prior: unknown = history.state;
            let id: string;
            // A reload resets the counter but preserves the current entry's
            // state. Its old marker must never identify the new entry too.
            do { id = 'velvetfin-panel-' + (++this.next); } while (panelMarker(prior) === id);
            const state = Object.assign({}, prior && typeof prior === 'object' ? prior : {}, { velvetfinPanel: id });
            let active = false;
            const pop = function () {
                if (!active || panelMarker(history.state) === id) return;
                active = false; window.removeEventListener('popstate', pop, true); onBack();
            };
            try { history.pushState(state, ''); active = true; window.addEventListener('popstate', pop, true); }
            catch (err) { console.debug('[Velvetfin] Panel history unavailable', err); }
            return (navigate = true) => {
                if (!active) return;
                active = false; window.removeEventListener('popstate', pop, true);
                if (!navigate || panelMarker(history.state) !== id) return;
                const pending = new Set<() => void>();
                this.pending = pending;
                const deadline = createDeferredJob();
                const settled = () => {
                    deadline.finish();
                    window.removeEventListener('popstate', settled, true);
                    if (this.pending === pending) this.pending = null;
                    const waiting = Array.from(pending);
                    pending.clear();
                    waiting.forEach(function (resolve) { resolve(); });
                };
                window.addEventListener('popstate', settled, true);
                deadline.schedule(700, settled);
                try { history.back(); } catch (err) { console.debug('[Velvetfin] Panel history could not close', err); settled(); }
            };
        }
    };
    return PanelHistory;
}

import { scheduleFrame } from '../../core/scheduler';
import type { SessionLifetime } from '../../session/lifetime';
import type { HomeRoot as MountedHomeRoot } from '../rows/home-state';

type HomeRoot = HTMLElement & Pick<MountedHomeRoot, '_mqHome' | '_mqActor'>;

export interface HomeReturn {
    root: HTMLElement;
    opener: HTMLElement | null;
    scrollY: number;
}

interface ReturnOwner { stopHomeReturn: (() => void) | null }
interface ReturnDependencies {
    home: { root: HomeRoot | null };
    sessionLifetime: SessionLifetime;
    homeVisible(root: HomeRoot): boolean;
}

const interruptionEvents = ['wheel', 'touchstart', 'keydown', 'pointerdown'];
const routeEvents = ['hashchange', 'popstate'];

/**
 * Keep the return target with the root that opened Browse.
 * @param previous The existing opener and offset.
 * @param root The Home opening the feed.
 * @param capture Whether this is a new user activation from Home.
 * @returns The current root's return target, when known.
 */
export function openHomeReturn(previous: HomeReturn | null, root: HTMLElement, capture: boolean): HomeReturn | null {
    if (!capture) return previous?.root === root ? previous : null;
    const active = document.activeElement as HTMLElement | null;
    return { root, opener: active && root.contains(active) ? active : null, scrollY: window.scrollY };
}

const queueHistoryScroll = (deps: ReturnDependencies, owner: ReturnOwner, root: HomeRoot, y: number): void => {
    const signal = root._mqHome?.lifetime?.signal, actor = root._mqActor, url = location.href;
    if (!signal || signal.aborted || !actor || !deps.sessionLifetime.isActive(actor)) return;
    let frame: number | null = null;
    const cancel = () => {
        if (owner.stopHomeReturn !== cancel) return;
        owner.stopHomeReturn = null;
        signal.removeEventListener('abort', cancel);
        interruptionEvents.forEach(type => { window.removeEventListener(type, cancel, true); });
        routeEvents.forEach(type => { window.removeEventListener(type, routeChanged); });
        if (frame !== null) window.cancelAnimationFrame(frame);
    };
    const routeChanged = () => { if (location.href !== url) cancel(); };
    const restore = () => {
        if (owner.stopHomeReturn !== cancel) return;
        frame = null;
        cancel();
        if (deps.home.root === root && deps.homeVisible(root) && deps.sessionLifetime.isActive(actor) &&
            location.href === url && Math.abs(window.scrollY - y) > 1) window.scrollTo(0, y);
    };
    owner.stopHomeReturn = cancel;
    signal.addEventListener('abort', cancel, { once: true });
    interruptionEvents.forEach(type => { window.addEventListener(type, cancel, { passive: true, capture: true }); });
    routeEvents.forEach(type => { window.addEventListener(type, routeChanged); });
    // Native history can overwrite the synchronous position after popstate.
    frame = scheduleFrame(restore);
};

/**
 * Restore Home's original focus and offset, including the browser's native history turn.
 * @param deps The live Home and actor owners.
 * @param owner The Browse receiver holding an active correction.
 * @param host The root that just removed Browse.
 * @param target The Home control and offset recorded at opening.
 * @param historyTraversal Whether the close ran during popstate.
 */
export function restoreHomeReturn(deps: ReturnDependencies, owner: ReturnOwner, host: HomeRoot | null,
    target: HomeReturn | null, historyTraversal?: boolean): void {
    if (!host?.isConnected || host !== deps.home.root) return;
    const owned = target?.root === host ? target : null, opener = owned?.opener;
    if (opener && host.contains(opener)) opener.focus({ preventScroll: true });
    window.scrollTo(0, owned?.scrollY || 0);
    if (historyTraversal && owned) queueHistoryScroll(deps, owner, host, owned.scrollY);
}

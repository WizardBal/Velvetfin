import { bindClick, el, reserveMinHeight } from '../../core/dom';
import { createDeferredJob } from '../../core/scheduler';
import { createViewLifetime } from '../../session/lifetime';
import type { ActorScope } from '../../storage/scope';
import { releaseHomeRowStaging } from './home-state';
import type { HomeCache as RefreshCache, HomeHero, HomeRenderRequest, HomeRoot as RefreshRoot, HomeState as RefreshState } from './home-state';

interface HomeOwner {
    root: RefreshRoot | null;
    roots: Set<RefreshRoot>;
    pendingRender: HomeRenderRequest | null;
    renderSeq: number;
    cache: RefreshCache | null;
    hero: HomeHero | null;
    clearRowRetries(state?: RefreshState): void;
    show(page: HTMLElement, featuredAfter?: Promise<unknown>): unknown;
}
interface RefreshDependencies {
    data: { scope(): ActorScope; sessionLifetime: { isActive(actor: ActorScope): boolean }; emptyParents: { clear(): void } };
    visibility: { cancelLibraryRefresh(): void };
    browse(): {
        node: unknown;
        isOpen(): boolean;
        key: string | null;
        urlKey(): string | null;
        rememberRefresh(height: number): void;
        reset(keepRefresh: boolean): void;
        last: unknown;
        setUrl(key: null, push: boolean): void;
    };
    lazy: { release(root: RefreshRoot): void };
    pop: { cancel(): void; close(immediate: boolean): void };
    home(): {
        clearRowRetries(state?: RefreshState): void;
        destroy(root: RefreshRoot): void;
        refreshAll(): void;
    };
    releaseTracks(root: RefreshRoot): void;
    afterFeaturedReads(): Promise<unknown> | undefined;
}

/**
 * Return to Home from a concealed feed, guarding the native history fallback.
 * @param root The affected Home root.
 * @param feedKey The concealed feed key.
 * @param scope The original actor.
 * @param signal The refresh banner's lifetime.
 * @param retry The immediate refresh action.
 * @param deps The live runtime owners.
 * @returns Whether the current refresh banner accepted the action.
 */
function backToHome(root: RefreshRoot, feedKey: string, scope: ActorScope, signal: AbortSignal,
    retry: () => void, deps: RefreshDependencies): boolean {
    const browse = deps.browse();
    if (signal.aborted || !root.isConnected || !deps.data.sessionLifetime.isActive(scope) || browse.urlKey() !== feedKey) return false;
    if (!history.state || !(history.state as { mqBrowse?: unknown }).mqBrowse) {
        browse.setUrl(null, false);
        retry();
        return true;
    }
    const fallback = createDeferredJob();
    const release = () => {
        fallback.finish();
        window.removeEventListener('popstate', finish);
        signal.removeEventListener('abort', release);
    };
    const finish = () => {
        if (!fallback.pending) return;
        release();
        if (!root.isConnected || !deps.data.sessionLifetime.isActive(scope)) return;
        if (browse.urlKey() === feedKey) browse.setUrl(null, false);
        retry();
    };
    window.addEventListener('popstate', finish, { once: true });
    signal.addEventListener('abort', release, { once: true });
    fallback.schedule(700, finish);
    history.back();
    return true;
}

/**
 * Replace stale content with the original status and retry actions.
 * @param root The current Home root.
 * @param hadFocus Whether stale Home content held keyboard focus.
 * @param previousHeight The original rendered height.
 * @param feedKey The active or address-bar feed.
 * @param scope The original actor.
 * @param deps The live runtime owners.
 */
function showRefresh(root: RefreshRoot, hadFocus: boolean, previousHeight: number, feedKey: string | null,
    scope: ActorScope, deps: RefreshDependencies): void {
    const state = root._mqHome;
    const existing = root.querySelector(':scope > .mqh-refresh');
    if (!state || (existing && root.children.length === 1)) return;
    state.refreshLifetime?.abort();
    const parent = state.lifetime?.signal;
    const { signal } = state.refreshLifetime = parent ? createViewLifetime(parent) : new AbortController();
    deps.releaseTracks(root);
    root.textContent = '';
    root._mqhHero = null;
    const message = el('p', { class: 'mqh-refresh-message', role: 'status', tabindex: '-1', text: 'Refreshing library…' });
    const content = el('div', { class: 'mqh-refresh-content' }, message);
    const retry = () => {
        if (!root.isConnected || !deps.data.sessionLifetime.isActive(scope)) return;
        deps.visibility.cancelLibraryRefresh();
        deps.home().refreshAll();
    };
    if (feedKey) {
        let returning = false;
        const back = el('button', { type: 'button', class: 'mqh-refresh-action', text: 'Back to Home' });
        bindClick(back, () => {
            if (parent && !returning) returning = backToHome(root, feedKey, scope, signal, retry, deps);
        }, signal);
        content.append(back);
    }
    const retryButton = el('button', { type: 'button', class: 'mqh-refresh-action', text: 'Retry now' });
    bindClick(retryButton, retry, signal);
    content.append(retryButton);
    const status = el('div', { class: 'mqh-refresh' }, content);
    if (previousHeight > 0) status.style.minHeight = Math.ceil(previousHeight) + 'px';
    root.append(status);
    if (hadFocus) message.focus({ preventScroll: true });
}

/**
 * Invalidate this actor's visible and retained Home before a coalesced reread.
 * @param owner The live Home receiver.
 * @param deps The live runtime owners.
 */
function concealHome(owner: HomeOwner, deps: RefreshDependencies): void {
    const root = owner.root;
    const hadFocus = !!(root && root.contains(document.activeElement));
    const previousHeight = root && root.isConnected ? root.getBoundingClientRect().height : 0;
    const browse = deps.browse(), feedKey = browse.isOpen() ? browse.key : browse.urlKey();
    const scope = deps.data.scope();
    owner.pendingRender = null;
    ++owner.renderSeq;
    owner.clearRowRetries();
    if (owner.cache) owner.cache.disposed = true;
    owner.cache = null;
    const state = root?._mqHome;
    if (state) releaseHomeRowStaging(state);
    owner.roots.forEach(saved => { if (saved !== root) deps.home().destroy(saved); });
    if (root) deps.lazy.release(root);
    const releaseHeight = reserveMinHeight(root, previousHeight);
    try {
        browse.rememberRefresh(previousHeight);
        browse.reset(true);
        if (!browse.node) browse.last = null;
        if (owner.hero) owner.hero.destroy();
        owner.hero = null;
        if (root?.isConnected) showRefresh(root, hadFocus, previousHeight, feedKey, scope, deps);
    } finally { releaseHeight(); }
    deps.pop.cancel();
    deps.pop.close(true);
}

/**
 * Retire all saved render state and rebuild only the visible native Home.
 * @param owner The live Home receiver.
 * @param deps The live runtime owners.
 * @param source Whether this refresh comes from a native library notification.
 */
function refreshHomeRoots(owner: HomeOwner, deps: RefreshDependencies, source?: 'library-change'): void {
    const featuredAfter = source === 'library-change' ? deps.afterFeaturedReads() : undefined;
    owner.pendingRender = null;
    ++owner.renderSeq;
    deps.data.emptyParents.clear();
    owner.roots.forEach(root => {
        const state = root._mqHome!;
        ++state.seq; state.pending = null;
        deps.home().clearRowRetries(state);
        if (state.cache) state.cache.disposed = true;
        state.cache = null;
        releaseHomeRowStaging(state);
        deps.lazy.release(root);
    });
    const page = document.querySelector<HTMLElement>('#indexPage:not(.hide)');
    if (page?.querySelector('#homeTab') && !page.classList.contains('hide') && page.offsetParent !== null) owner.show(page, featuredAfter);
}

/**
 * Bind the existing Home invalidation and explicit refresh methods.
 * @param deps The live runtime collaborators.
 * @returns The refresh methods installed on the current Home controller.
 */
export function createHomeRefresh(deps: RefreshDependencies) {
    return {
        invalidateVisibility(this: HomeOwner) { concealHome(this, deps); },
        refreshAll(this: HomeOwner, source?: 'library-change') { refreshHomeRoots(this, deps, source); }
    };
}

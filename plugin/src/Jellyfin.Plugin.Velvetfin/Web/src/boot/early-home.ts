import { createDeferredJob } from '../core/deferred-job';
import { validBootCache } from './cache-owner';
import { matchingOwner, sameBootOwner } from './credentials';

type MatchedOwner = NonNullable<ReturnType<typeof matchingOwner>>;
interface NativeIdentity { getCurrentUserId?: () => unknown; serverId?: () => unknown }
interface EarlyHomeScope {
    route: URL; webPath: RegExpMatchArray | null; match: MatchedOwner;
    cacheKey: string; cacheRaw: string | null; credentialsRaw: string | null;
}

const readScope = (): EarlyHomeScope | null => {
    // Use the same native URL and query parsers as the boot entrypoint.
    const route = new URL(location.href);
    const webPath = /^(.*)\/web\/(?:index\.html)?$/i.exec(route.pathname);
    const homeHash = route.hash.split('?')[0];
    const homeRoute = homeHash === '#/home' && !/[\n\r\u2028\u2029]/.test(route.hash);
    const tab = homeRoute ? new URLSearchParams(route.hash.split('?')[1] || '').get('tab') : null;
    const credentialsRaw = window.localStorage.getItem('jellyfin_credentials');
    const match = homeRoute && (tab === null || tab === '0') ? matchingOwner(credentialsRaw, route, webPath) : null;
    if (!match) return null;
    const owner = match.server;
    const cacheKey = 'velvetfin:prefs:server:' + encodeURIComponent(owner.Id) + ':' + encodeURIComponent(owner.UserId);
    const cacheRaw = window.localStorage.getItem(cacheKey);
    const cache = JSON.parse(cacheRaw || 'null') as { values?: unknown } | null;
    const values = cache && cache.values;
    if (!validBootCache(cache, owner, values, 'home')) return null;
    return { route, webPath, match, cacheKey, cacheRaw, credentialsRaw };
};

// Unrestored native identities may be absent until the authenticated client becomes available.
/**
 * Reject only an available native identity that conflicts with the saved owner.
 * @param value Identity reported by the live client.
 * @param expected Identity captured from the saved credential.
 * @returns Whether the available identity differs.
 */
function identityMismatch(value: unknown, expected: string): boolean {
    return value !== null && value !== undefined && value !== '' && value !== expected;
}

const clientMismatch = (client: NativeIdentity, owner: MatchedOwner['server']): boolean =>
    (typeof client.getCurrentUserId === 'function' && identityMismatch(client.getCurrentUserId(), owner.UserId)) ||
    (typeof client.serverId === 'function' && identityMismatch(client.serverId(), owner.Id));

const shouldRetire = (root: HTMLElement, scope: EarlyHomeScope): boolean => {
    const client = (window as Window & { ApiClient?: NativeIdentity }).ApiClient;
    const latestRaw = window.localStorage.getItem('jellyfin_credentials');
    if (latestRaw !== scope.credentialsRaw) {
        if (!sameBootOwner(matchingOwner(latestRaw, scope.route, scope.webPath), scope.match)) return true;
        scope.credentialsRaw = latestRaw;
    }
    return !root.classList.contains('mqh-early-home') || root.classList.contains('mqh-home') || root.classList.contains('layout-tv') ||
        location.href !== scope.route.href || window.localStorage.getItem(scope.cacheKey) !== scope.cacheRaw ||
        Boolean(client && clientMismatch(client, scope.match.server));
};

const createMask = (scope: EarlyHomeScope) => {
    const root = document.documentElement;
    let retired = false, pollJob: ReturnType<typeof createDeferredJob> | undefined;
    const deadline = createDeferredJob();
    const retire = (): void => {
        if (retired) return;
        retired = true;
        root.classList.remove('mqh-early-home');
        observer.disconnect();
        pollJob?.finish();
        deadline.finish();
        window.removeEventListener('hashchange', retire);
        window.removeEventListener('popstate', retire);
        window.removeEventListener('storage', check);
    };
    const check = (): void => {
        if (retired) return;
        try {
            if (shouldRetire(root, scope)) { retire(); return; }
        } catch { retire(); }
    };
    const observer = new MutationObserver(check);
    const armPoll = (): void => {
        const job = pollJob = createDeferredJob();
        job.schedule(250, () => {
            job.finish();
            check();
            if (!retired) armPoll();
        });
    };
    const arm = (): void => {
        root.classList.add('mqh-early-home');
        observer.observe(root, { attributes: true, attributeFilter: ['class'] });
        window.addEventListener('hashchange', retire);
        window.addEventListener('popstate', retire);
        window.addEventListener('storage', check);
        deadline.schedule(5000, retire);
        armPoll();
        check();
    };
    return { retire, arm };
};

/**
 * Arm the startup mask only for a confirmed saved Home preference.
 * @param enabled Whether admin configuration allows Velvetfin Home.
 */
export function startEarlyHome(enabled: boolean): void {
    if (!enabled) return;
    let retireEarlyHome: (() => void) | null = null;
    try {
        const scope = readScope();
        if (!scope) return;
        const mask = createMask(scope);
        retireEarlyHome = mask.retire;
        mask.arm();
    } catch {
        // The page must recover even if reading storage or starting observation fails.
        if (retireEarlyHome) retireEarlyHome();
        else document.documentElement.classList.remove('mqh-early-home');
    }
}

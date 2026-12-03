type Candidate = Partial<Record<'Id' | 'UserId' | 'AccessToken' | 'ManualAddress' | 'LocalAddress' | 'RemoteAddress', unknown>>;
type AuthenticatedServer = { Id: string; UserId: string; AccessToken: string };
interface MatchedOwner { server: AuthenticatedServer; addresses: string }

/**
 * Match a refreshed credential record to the account that owns startup.
 * @param latest The current owning credential, if one is available.
 * @param match The credential that authorized the startup state.
 * @returns Whether the server, user, token and matched addresses still agree.
 */
export function sameBootOwner(latest: MatchedOwner | null, match: MatchedOwner): boolean {
    const owner = match.server;
    return Boolean(latest && latest.server.Id === owner.Id && latest.server.UserId === owner.UserId &&
        latest.server.AccessToken === owner.AccessToken && latest.addresses === match.addresses);
}

/**
 * Find the one stored native account whose address owns this Jellyfin web path.
 * @param raw The native credential record from local storage.
 * @param route The current page URL.
 * @param webPath The native web route match containing the case-sensitive base path.
 * @returns The authenticated account and its ordered raw address signature.
 */
export function matchingOwner(raw: string | null, route: URL, webPath: RegExpMatchArray | null): MatchedOwner | null {
    if (!webPath) return null;
    const credentials = JSON.parse(raw || 'null') as { Servers?: unknown } | null;
    const matches: MatchedOwner[] = [];
    let invalidMatch = false;
    if (!credentials || !Array.isArray(credentials.Servers)) return null;
    credentials.Servers.forEach(function (entry: unknown) {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) { invalidMatch = true; return; }
        const server = entry as Candidate;
        const addresses: string[] = [];
        const fields = [
            ['ManualAddress', server.ManualAddress], ['LocalAddress', server.LocalAddress], ['RemoteAddress', server.RemoteAddress]
        ] as const;
        fields.forEach(function ([field, address]) {
            if (typeof address !== 'string' || !address) return;
            try {
                // Match addresses with the same native URL parser as the boot route.
                const url = new URL(address);
                if (url.origin === route.origin && url.pathname.replace(/\/$/, '') === webPath[1] &&
                    !url.search && !url.hash && !url.username && !url.password) addresses.push(field + ':' + address);
            } catch { /* Invalid native addresses are not ownership candidates. */ }
        });
        if (addresses.length) {
            if (typeof server.Id !== 'string' || !server.Id || typeof server.UserId !== 'string' || !server.UserId ||
                typeof server.AccessToken !== 'string' || !server.AccessToken) invalidMatch = true;
            else matches.push({ server: server as AuthenticatedServer, addresses: addresses.join('\n') });
        }
    });
    return !invalidMatch && matches.length === 1 ? matches[0] : null;
}

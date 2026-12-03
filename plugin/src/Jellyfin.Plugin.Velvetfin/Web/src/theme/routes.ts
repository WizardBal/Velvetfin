/**
 * Check whether this document is Jellyfin's native web entrypoint.
 * @returns Whether this is the native web path.
 */
export function nativeWeb(): boolean {
    return /\/web\/(?:index\.html)?$/i.test(location.pathname);
}

/**
 * Check whether the current route is a supported native library view.
 * @returns Whether the route is a native library.
 */
export function libraryRoute(): boolean {
    return /^#\/(?:movies|tv|music|books|homevideos|musicvideos|boxsets|playlists|mixed|list|livetv)(?:[/?]|$)/i.test(location.hash);
}

/**
 * Check whether the restrained admin stylesheet applies on this route.
 * @returns Whether the route is an admin, setup or metadata page.
 */
export function adminRoute(): boolean {
    return /^#\/(?:dashboard|configurationpage|wizard|metadata(?:editor)?)(?:[/?]|$)/i.test(location.hash);
}

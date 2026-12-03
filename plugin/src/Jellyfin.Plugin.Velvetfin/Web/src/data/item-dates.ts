const millisecondsPerDay = 86400000;

/**
 * Derive the existing daily shuffle seed from the viewer's local calendar.
 * @returns The year and the days since the local year began.
 */
export function daySeed(): number {
    const d = new Date();
    return d.getFullYear() * 1000 + Math.floor(((d as unknown as number) - (new Date(d.getFullYear(), 0, 0) as unknown as number)) / millisecondsPerDay);
}

/**
 * Parse a Jellyfin date while accepting fractional seconds beyond milliseconds.
 * @param value The metadata date supplied by Jellyfin.
 * @returns The parsed date or NaN.
 */
export function parseDate(value: unknown): number {
    return Date.parse(typeof value === 'string' ? value.replace(/(\.\d{3})\d+(?=Z|[+-]\d{2}:?\d{2}$)/, '$1') : value as string);
}

/**
 * Label shows whose last content was added within the previous week.
 * @param item The show metadata.
 * @param item.DateLastMediaAdded The Jellyfin content date.
 * @returns The new-episode label or no label.
 */
export function newEpisodesTag(item: { DateLastMediaAdded?: string | null }): string | null {
    const added = parseDate(item.DateLastMediaAdded || '');
    return added && Date.now() - added < 7 * millisecondsPerDay ? 'New episodes' : null;
}

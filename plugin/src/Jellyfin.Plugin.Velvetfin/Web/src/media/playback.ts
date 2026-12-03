/** Jellyfin item fields used when showing playback progress. */
export interface PlaybackItem {
    RunTimeTicks?: number | null;
}

/** Current playback fields resolved for the signed-in viewer. */
export interface PlaybackState {
    PlaybackPositionTicks?: number | null;
    PlayedPercentage?: number | null;
}

/** Jellyfin fields used for an episode's label. */
export interface EpisodeItem {
    Type?: string | null;
    ParentIndexNumber?: number | null;
    IndexNumber?: number | null;
    Name?: string | null;
}

const TICKS_PER_MINUTE = 600000000;

/**
 * Round ticks to minutes, retaining the existing one-minute minimum.
 * @param ticks - Duration in Jellyfin ticks.
 * @returns The rounded duration in minutes.
 */
export function minutes(ticks: number | null | undefined): number {
    return Math.max(1, Math.round((ticks || 0) / TICKS_PER_MINUTE));
}

/**
 * Format a playback duration.
 * @param ticks - Duration in Jellyfin ticks.
 * @returns The displayed hours and minutes.
 */
export function duration(ticks: number | null | undefined): string {
    const m = minutes(ticks);
    if (m < 60) return m + 'm';
    return Math.floor(m / 60) + 'h' + (m % 60 ? ' ' + (m % 60) + 'm' : '');
}

/**
 * Format the remaining time on an item.
 * @param item - The item and its playback state.
 * @param state - The current user state resolved by the runtime.
 * @returns Remaining time or an empty string when unavailable.
 */
export function formatRemaining(item: PlaybackItem, state: PlaybackState): string {
    if (!item.RunTimeTicks || !state.PlaybackPositionTicks) return '';
    const left = minutes(item.RunTimeTicks - state.PlaybackPositionTicks);
    return left >= 60 ? Math.floor(left / 60) + 'h ' + (left % 60) + 'm left' : left + 'm left';
}

/**
 * Calculate the percentage used by progress bars.
 * @param item - The item and its playback state.
 * @param state - The current user state resolved by the runtime.
 * @returns The stored or calculated percentage.
 */
export function playbackProgress(item: PlaybackItem, state: PlaybackState): number {
    const percentage = state.PlayedPercentage;
    if (percentage && percentage > 0 && percentage < 100) return percentage;
    if (state.PlaybackPositionTicks && item.RunTimeTicks) return Math.min(99, state.PlaybackPositionTicks / item.RunTimeTicks * 100);
    return 0;
}

/**
 * Present playback using the state resolved at the time of each call.
 * @param readState The live UserState reader.
 * @returns The current remaining-time and progress formatters.
 */
export function createPlaybackPresentation<Item extends PlaybackItem>(readState: (this: void, item: Item) => PlaybackState) {
    return {
        remaining(this: void, item: Item): string { return formatRemaining(item, readState(item)); },
        progress(this: void, item: Item): number { return playbackProgress(item, readState(item)); }
    };
}

/**
 * Format the season and episode label for an item.
 * @param item - The item's episode fields.
 * @returns The episode label, or an empty string for other item types.
 */
export function episodeLabel(item: EpisodeItem): string {
    if (item.Type !== 'Episode') return '';
    const s = item.ParentIndexNumber, e = item.IndexNumber;
    if (s === undefined || s === null || e === undefined || e === null) return item.Name || '';
    return (s === 0 ? 'Special' : 'S' + s) + ' · E' + e;
}

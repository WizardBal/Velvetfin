import { uniqueBy } from './collections';
import type { ItemsEnvelope } from './item-request';
import { requireCurrentSession, waitForSession, type SessionLifetime } from '../session/lifetime';
import type { ActorScope } from '../storage/scope';
import type { VisibilityRevision } from '../visibility/readiness';

interface PlaybackItem { Id?: string; SeriesId?: string }
type PlaybackItems = PlaybackItem[] & { _mqPartial?: boolean };
type PlaybackPath = 'Shows/NextUp' | 'UserItems/Resume';
type PlaybackParams = Record<string, unknown>;

interface PlaybackLoaderOwner {
    scope(): ActorScope;
}

interface PlaybackLoaderDependencies {
    sessionLifetime: SessionLifetime;
    visibility: {
        ready(): Promise<void>;
        verified(items: PlaybackItem[], scope: ActorScope): Promise<PlaybackItem[]>;
        captureRevision(scan: VisibilityRevision, scope: ActorScope): void;
        isCurrentRevision(scan: VisibilityRevision): boolean;
    };
    getJSON(this: void, path: PlaybackPath, params: PlaybackParams, signal?: AbortSignal): Promise<ItemsEnvelope>;
    userId(this: void): unknown;
    fields: string;
    imageTypes: string;
    all<T>(this: void, pending: Promise<T>[]): Promise<T[]>;
    allSettled<T>(this: void, pending: Promise<T>[]): Promise<PromiseSettledResult<T>[]>;
    VisibilityChangedError: new () => Error;
}

/**
 * Read the one visible episode a series card can offer for playback.
 * @param deps The current native client and library visibility.
 * @param owner The live Data controller.
 * @param seriesId The selected series.
 * @param signal The lifetime of the preview that requested the target, when present.
 * @returns A verified episode, or no playable target.
 */
async function nextUpFor(deps: PlaybackLoaderDependencies, owner: PlaybackLoaderOwner,
    seriesId: string | null | undefined, signal?: AbortSignal): Promise<PlaybackItem | null> {
    if (!seriesId || signal?.aborted) return null;
    const scope = owner.scope(), { visibility, sessionLifetime } = deps;
    try {
        await waitForSession(visibility.ready(), signal);
        requireCurrentSession(signal);
        if (!sessionLifetime.isActive(scope)) return null;
        const scan = {};
        visibility.captureRevision(scan, scope);
        const response = await deps.getJSON('Shows/NextUp', {
            userId: deps.userId(), SeriesId: seriesId, Limit: 1, Fields: deps.fields + ',MediaSources',
            EnableResumable: true, EnableRewatching: false, DisableFirstEpisode: false
        }, signal);
        requireCurrentSession(signal);
        if (!sessionLifetime.isActive(scope) || !visibility.isCurrentRevision(scan)) return null;
        const safe = await waitForSession(visibility.verified(response.Items as PlaybackItem[], scope), signal);
        requireCurrentSession(signal);
        return visibility.isCurrentRevision(scan) ? safe[0] || null : null;
    } catch {
        return null;
    }
}

const commonParams = (deps: PlaybackLoaderDependencies, uid: ActorScope['uid']): PlaybackParams => ({
    userId: uid, Limit: 40, Fields: deps.fields, EnableImageTypes: deps.imageTypes,
    ImageTypeLimit: 1, EnableTotalRecordCount: false
});

const readContinueSources = (deps: PlaybackLoaderDependencies, uid: ActorScope['uid'], cutoff: string, signal?: AbortSignal) =>
    deps.allSettled([
        deps.getJSON('UserItems/Resume', { ...commonParams(deps, uid), MediaTypes: 'Video' }, signal),
        deps.getJSON('Shows/NextUp', {
            ...commonParams(deps, uid), EnableResumable: false, EnableRewatching: false, NextUpDateCutoff: cutoff
        }, signal)
    ]);

const availableItems = (result: PromiseSettledResult<ItemsEnvelope>): PlaybackItem[] => {
    const response = result.status === 'fulfilled' ? result.value : null;
    return (response?.Items as PlaybackItem[] | undefined) || [];
};

/**
 * Keep resume titles ahead of Next Up, with at most one title per series.
 * @param resumeItems Verified resume items.
 * @param nextUpItems Verified next episodes.
 * @param partial Whether one source failed and should be read again later.
 * @returns The current Continue Watching items and optional retry marker.
 */
function combineContinueItems(resumeItems: PlaybackItem[], nextUpItems: PlaybackItem[], partial: boolean): PlaybackItems {
    const seriesInResume = new Set(resumeItems.map(item => item.SeriesId).filter(Boolean));
    const upNext = nextUpItems.filter(item => !seriesInResume.has(item.SeriesId));
    const items = uniqueBy(resumeItems.concat(upNext), item => item.SeriesId || item.Id).slice(0, 24);
    if (partial) Object.defineProperty(items, '_mqPartial', { value: true });
    return items;
}

/**
 * Read both Continue Watching sources and verify them against the captured actor.
 * @param deps The current native client and library visibility.
 * @param owner The live Data controller.
 * @param signal The owning Browse view when reading for See all.
 * @returns Verified titles, or the successful subset when one source failed.
 */
async function continueWatching(deps: PlaybackLoaderDependencies, owner: PlaybackLoaderOwner, signal?: AbortSignal): Promise<PlaybackItems> {
    requireCurrentSession(signal);
    const scope = owner.scope(), uid = scope.uid, { visibility, sessionLifetime } = deps;
    const cutoff = new Date(Date.now() - 365 * 86400000).toISOString();
    await waitForSession(visibility.ready(), signal);
    requireCurrentSession(signal);
    if (!sessionLifetime.isActive(scope)) return [];
    const scan = {};
    visibility.captureRevision(scan, scope);
    const [resume, nextUp] = await readContinueSources(deps, uid, cutoff, signal);
    requireCurrentSession(signal);
    if (!sessionLifetime.isActive(scope)) return [];
    if (!visibility.isCurrentRevision(scan)) throw new deps.VisibilityChangedError();
    if (resume.status === 'rejected' && nextUp.status === 'rejected') throw resume.reason;
    const [resumeItems, nextUpItems] = await waitForSession(deps.all([
        visibility.verified(availableItems(resume), scope), visibility.verified(availableItems(nextUp), scope)
    ]), signal);
    requireCurrentSession(signal);
    if (!visibility.isCurrentRevision(scan)) throw new deps.VisibilityChangedError();
    return combineContinueItems(resumeItems, nextUpItems, resume.status === 'rejected' || nextUp.status === 'rejected');
}

/**
 * Create playback-related loaders for the existing Data controller.
 * @param deps The live native transport and visibility dependencies.
 * @returns The Next Up and Continue Watching loaders.
 */
export function createContinueWatchingLoaders(deps: PlaybackLoaderDependencies) {
    return {
        nextUpFor(this: PlaybackLoaderOwner, seriesId: string | null | undefined, signal?: AbortSignal) { return nextUpFor(deps, this, seriesId, signal); },
        continueWatching(this: PlaybackLoaderOwner, signal?: AbortSignal) { return continueWatching(deps, this, signal); }
    };
}

import { createDeferredJob } from '../../core/scheduler';
import type { LazyController, LazyNode } from './lazy';

type LoadRow = () => Promise<void> | void;
type CommitRow = () => void;

interface RowStage {
    commit: CommitRow | null;
    content: boolean;
    nonBlocking?: boolean;
    started: boolean;
    start: LoadRow | null;
    done: boolean;
}

interface StagingDependencies {
    root: Element;
    lazy: Pick<LazyController, 'next' | 'load' | 'forget' | 'observe'>;
    current: () => boolean;
    homeRoute: () => string | null;
    visible: () => boolean;
    browsing: () => boolean;
    phone: () => boolean;
    frame: (callback: FrameRequestCallback) => number;
    rowError: (placeholder: LazyNode, error: unknown, retry: LoadRow | null | undefined) => void;
}

/**
 * Pick the settled prefix for the first paint, then accept independent rows.
 * @param startup The render's stages in row order.
 * @param hasContent Whether the render has already committed its first content.
 * @returns The current batch, or the leading row that must start first.
 */
function pendingRows(startup: readonly RowStage[], hasContent: boolean) {
    const pending: RowStage[] = [];
    let fallbackWaiting: RowStage | null = null;
    for (const stage of startup) {
        if (stage.done || (!stage.commit && hasContent)) continue;
        if (!stage.commit) {
            if (!stage.nonBlocking) return { pending, waiting: stage, firstContent: false };
            fallbackWaiting ??= stage;
            continue;
        }
        pending.push(stage);
        if (!hasContent && stage.content) return { pending, waiting: null, firstContent: true };
    }
    return { pending, waiting: hasContent ? null : fallbackWaiting, firstContent: hasContent };
}

/**
 * Load rows in DOM order while the current Home is visible.
 * @param deps The render's live visibility and loader callbacks.
 * @param canDrain Whether the current render may start offscreen loads.
 * @returns The drain and release callbacks for this render.
 */
function createDrain(deps: StagingDependencies, canDrain: () => boolean) {
    const { root, lazy } = deps;
    let running = 0, synchronous = 0, nextPaint: number | null = null, retired = false;
    const free = () => { running--; drain(); };
    const waitForPaint = () => {
        synchronous++;
        if (nextPaint !== null) return;
        nextPaint = deps.frame(() => {
            if (retired) return;
            nextPaint = null;
            running -= synchronous;
            synchronous = 0;
            drain();
        });
    };
    const drain = () => {
        if (retired || !canDrain()) return;
        const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
        if (connection?.saveData) return;
        const capacity = deps.phone() ? 2 : 3;
        let node = running < capacity ? lazy.next(root) : null;
        if (!node || !deps.visible()) return;
        if (document.hidden) { document.addEventListener('visibilitychange', drain, { once: true }); return; }
        while (node) {
            const started = lazy.load(node);
            // The service scan issues one request at a time and does not take a slot.
            if (node.getAttribute('data-row') !== 'services') {
                running++;
                if (started) void started.then(free, free);
                else waitForPaint();
            }
            node = running < capacity ? lazy.next(root) : null;
        }
    };
    const retire = () => {
        retired = true;
        if (nextPaint !== null) cancelAnimationFrame(nextPaint);
        nextPaint = null;
    };
    return { drain, retire };
}

/**
 * Publish a render's staged rows in order, and hold completions during navigation.
 * @param startup The staged rows owned by this render.
 * @param current Whether this render still owns the page.
 * @param leftHome Whether the viewer has left its Home route.
 * @param openRows The callback for the first populated batch.
 * @param drain The callback for continuing offscreen loads.
 * @returns The publication callbacks for this render.
 */
function createPublisher(startup: RowStage[], current: () => boolean, leftHome: () => boolean, openRows: () => void, drain: () => void) {
    const late: CommitRow[] = [];
    let firstContent = false;
    const commitRows = () => {
        if (!current() || leftHome()) return;
        const { pending, waiting, firstContent: hasContent } = pendingRows(startup, firstContent);
        if (waiting) { void waiting.start!(); return; }
        firstContent = hasContent;
        pending.forEach(stage => {
            if (current()) stage.commit!();
            stage.commit = null;
            stage.start = null;
            stage.done = true;
        });
        if (firstContent && pending.length) commitRows();
        else if (firstContent) openRows();
    };
    const readyRow = (stage: RowStage, commit: CommitRow, content: boolean) => {
        if (!current()) return;
        if (stage.done) {
            if (leftHome()) { late.push(commit); return; }
            commit(); drain(); return;
        }
        stage.commit = commit;
        stage.content = content;
        commitRows();
    };
    const drainRows = () => {
        while (late.length && current() && !leftHome()) late.shift()!();
        commitRows();
        drain();
    };
    const release = () => { late.length = 0; };
    return { commitRows, readyRow, drainRows, release, hasContent: () => firstContent };
}

/**
 * Release the artwork listeners and deadline together whenever the handoff ends.
 * @param onReady The current render's notification that remaining rows may start.
 * @returns Callbacks to observe the current artwork or retire the handoff.
 */
function createHeroArtworkHandoff(onReady: () => void) {
    const wait = createDeferredJob();
    let artwork: HTMLImageElement | null = null;
    const releaseArtwork = () => {
        if (!artwork) return;
        artwork.removeEventListener('load', settle);
        artwork.removeEventListener('error', settle);
        artwork = null;
    };
    const retire = () => {
        releaseArtwork();
        wait.finish();
    };
    const settle = () => {
        if (!wait.pending) return;
        retire();
        onReady();
    };
    const watch = (art: HTMLImageElement | null) => {
        if (!wait.pending) return;
        if (!art || art.complete) { settle(); return; }
        releaseArtwork();
        artwork = art;
        art.addEventListener('load', settle);
        art.addEventListener('error', settle);
    };
    wait.schedule(1500, settle);
    return { watch, retire };
}

/**
 * Stage rows for one Home render and load the rest after its first paint.
 * @param deps The current render, existing row loader and visibility checks.
 * @returns Row staging and lifecycle callbacks for this render.
 */
export function createHomeRowStaging(deps: StagingDependencies) {
    const { lazy } = deps;
    const startup: RowStage[] = [];
    let released = false;
    const current = () => !released && deps.current();
    let heroSettled = false, opened = false;
    let firstPaintFrame: number | null = null;
    // A render that starts on an unrecognized Home address still fills its rows.
    const homeAddress = Boolean(deps.homeRoute());
    const leftHome = () => homeAddress && !deps.homeRoute();
    const { drain, retire } = createDrain(deps, () => opened && current() && !deps.browsing() && !leftHome());
    const openRows = () => {
        if (!publisher.hasContent() || !heroSettled) return;
        if (opened) { drain(); return; }
        opened = true;
        firstPaintFrame = deps.frame(() => {
            firstPaintFrame = null;
            drain();
        });
    };
    const publisher = createPublisher(startup, current, leftHome, openRows, drain);
    const heroArtwork = createHeroArtworkHandoff(() => {
        heroSettled = true;
        openRows();
    });
    const stageRow = (nonBlocking = false) => {
        const stage: RowStage = { commit: null, content: false, nonBlocking, started: false, start: null, done: false };
        startup.push(stage);
        return stage;
    };
    const watchRow = (placeholder: LazyNode, stage: RowStage) => {
        const load = placeholder._load!;
        placeholder._load = () => {
            if (!current() || stage.started) return;
            stage.started = true;
            lazy.forget(placeholder);
            return load();
        };
        stage.start = placeholder._load;
        lazy.observe(placeholder);
    };
    const failedRow = (stage: RowStage, placeholder: LazyNode, error: unknown, retry: LoadRow) => {
        publisher.readyRow(stage, () => deps.rowError(placeholder, error, retry), true);
    };
    const releaseRender = () => {
        if (released) return;
        released = true;
        heroArtwork.retire();
        retire();
        if (firstPaintFrame !== null) cancelAnimationFrame(firstPaintFrame);
        firstPaintFrame = null;
        document.removeEventListener('visibilitychange', drain);
        publisher.release();
        startup.forEach(stage => { stage.commit = stage.start = null; stage.done = true; });
        startup.length = 0;
    };
    const { readyRow, commitRows, drainRows } = publisher;
    return { stageRow, readyRow, watchRow, failedRow, commitRows, heroReady: heroArtwork.watch, drainRows, releaseRender };
}

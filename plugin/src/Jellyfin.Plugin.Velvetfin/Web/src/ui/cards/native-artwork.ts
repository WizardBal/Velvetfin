import type { SessionLifetime } from '../../session/lifetime';
import type { ActorScope } from '../../storage/scope';
import { PREVIEW_TYPES } from '../preview/types';

interface NativeArtworkDependencies {
    data: { sessionLifetime: SessionLifetime };
    uncroppedCardUrl(value: string | null, minWidth?: number): string | null;
    uncroppedCardSrcset(value: string | null, minWidth?: number): string | null;
}

interface NativeArtworkRecord {
    actor: ActorScope;
    observers: MutationObserver[];
    watchStyle?: boolean;
    libraryWidth?: number;
    onStop?: () => void;
    restoreArtwork?: () => void;
}

interface SourceChange {
    before: string | null;
    after: string;
}

interface ArtworkEntry {
    data?: SourceChange;
    src?: SourceChange;
    srcset?: SourceChange;
    background?: SourceChange;
}

const artworkSelector = '.cardImageContainer, .listItemImage, .cardContent > .cardImageContainer img, ' +
    '.cardImageContainer.cardContent img, .listItem[data-type="Episode"] .listItemImage img';

const eligibleArtwork = (node: HTMLElement): boolean => {
    if (!node.matches || !node.matches(artworkSelector)) return false;
    const card = node.closest('.card[data-type], .listItem[data-type]');
    return !!card && PREVIEW_TYPES.includes(card.getAttribute('data-type')!);
};

const inlineArtworkUrl = (node: HTMLElement): string | null =>
    /^url\(["']?(.*?)["']?\)$/.exec(node.style.backgroundImage || '')?.[1] ?? null;

const setArtworkBackground = (node: HTMLElement, url: string | null): void => {
    node.style.backgroundImage = 'url(' + JSON.stringify(url) + ')';
};

const updateArtwork = (deps: NativeArtworkDependencies, node: HTMLElement, record: NativeArtworkRecord,
    entries: Map<HTMLElement, ArtworkEntry>): void => {
    const minWidth = record.libraryWidth && node.closest('.mqh-library-page .vertical-wrap > .card') ? record.libraryWidth : 0;
    const data = node.getAttribute('data-src'), dataNew = deps.uncroppedCardUrl(data, minWidth);
    const src = node.getAttribute('src'), srcNew = deps.uncroppedCardUrl(src, minWidth);
    const srcset = node.getAttribute('srcset'), srcsetNew = deps.uncroppedCardSrcset(srcset, minWidth);
    const background = inlineArtworkUrl(node), backgroundNew = deps.uncroppedCardUrl(background, minWidth);
    if (!dataNew && !srcNew && !srcsetNew && !backgroundNew) return;
    let entry = entries.get(node);
    if (!entry) { entry = {}; entries.set(node, entry); }
    if (dataNew) { entry.data = { before: data, after: dataNew }; node.setAttribute('data-src', dataNew); }
    if (srcNew) { entry.src = { before: src, after: srcNew }; node.setAttribute('src', srcNew); }
    if (srcsetNew) { entry.srcset = { before: srcset, after: srcsetNew }; node.setAttribute('srcset', srcsetNew); }
    if (backgroundNew) { entry.background = { before: background, after: backgroundNew }; setArtworkBackground(node, backgroundNew); }
};

const restoreArtworkEntry = (node: HTMLElement, entry: ArtworkEntry, parked: WeakMap<HTMLElement, ArtworkEntry>): void => {
    const source = node.getAttribute('data-src'), background = inlineArtworkUrl(node);
    if (entry.data && entry.data.after === source) node.setAttribute('data-src', entry.data.before!);
    // A detached image fetches any source it is given but never shows it (L-10).
    if (node.isConnected) {
        const src = node.getAttribute('src'), srcset = node.getAttribute('srcset');
        if (entry.src && entry.src.after === src) node.setAttribute('src', entry.src.before!);
        if (entry.srcset && entry.srcset.after === srcset) node.setAttribute('srcset', entry.srcset.before!);
    } else parked.set(node, entry);
    if (entry.background && entry.background.after === background) setArtworkBackground(node, entry.background.before);
    else if (entry.data && entry.data.after === background) setArtworkBackground(node, entry.data.before);
};

const startArtwork = (deps: NativeArtworkDependencies, record: NativeArtworkRecord, roots: Element[]): void => {
    // Native rendering may reinsert detached images, so hold their records weakly.
    const entries = new Map<HTMLElement, ArtworkEntry>(), parked = new WeakMap<HTMLElement, ArtworkEntry>();
    const check = (target: Node) => {
        const node = target as HTMLElement;
        if (!node.isConnected || !eligibleArtwork(node)) return;
        const prior = parked.get(node);
        if (prior) { entries.set(node, prior); parked.delete(node); }
        updateArtwork(deps, node, record, entries);
    };
    const scan = (target: Node) => {
        if (target?.nodeType !== 1) return;
        const node = target as HTMLElement;
        check(node);
        node.querySelectorAll(artworkSelector).forEach(check);
    };
    const restore = (node: HTMLElement) => {
        const entry = entries.get(node);
        if (!entry) return;
        restoreArtworkEntry(node, entry, parked);
        entries.delete(node);
    };
    const release = (target: Node) => {
        if (target?.nodeType !== 1 || roots.some(root => root.contains(target))) return;
        const node = target as HTMLElement;
        restore(node);
        node.querySelectorAll<HTMLElement>('img, .cardImageContainer, .listItemImage').forEach(restore);
    };
    const observer = new MutationObserver(mutations => {
        if (!deps.data.sessionLifetime.isActive(record.actor) || !roots.some(root => root.isConnected)) {
            observer.disconnect();
            record.restoreArtwork!();
            record.onStop?.();
            return;
        }
        mutations.forEach(mutation => {
            if (mutation.type === 'attributes') check(mutation.target);
            else { mutation.removedNodes.forEach(release); mutation.addedNodes.forEach(scan); }
        });
    });
    roots.forEach(root => {
        scan(root);
        const attributes = ['data-src', 'src', 'srcset'];
        if (record.watchStyle !== false) attributes.push('style');
        observer.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: attributes });
    });
    record.observers.push(observer);
    record.restoreArtwork = () => { entries.forEach((_entry, node) => { restore(node); }); };
};

/**
 * Bind native image rewriting to the current library or Details record.
 * @param deps The live actor check and shared Jellyfin image URL helpers.
 * @returns The controller used by both native views.
 */
export function createNativeArtwork(deps: NativeArtworkDependencies) {
    return {
        start(record: NativeArtworkRecord, roots: Element[]) { startArtwork(deps, record, roots); }
    };
}

import type { NativeAccessibleName } from './native-name';

interface PlaybackHost {
    NativeShell?: unknown;
    Dashboard?: { setBackdropTransparency?: (mode: string) => void } | null;
}

const SELECTOR = '.page#videoOsdPage, .page#nowPlayingPage, .nowPlayingBar, .slideshowDialog, #bookPlayer, #dialogToc';
const PHOTO_ACTIONS = new Map([
    ['btnSlideshowPrevious', 'Previous photo'], ['btnSlideshowNext', 'Next photo'],
    ['btnSlideshowPause', 'Play or pause slideshow'], ['btnDownload', 'Download photo'],
    ['btnShare', 'Share photo'], ['btnFullscreen', 'Enter fullscreen'],
    ['btnFullscreenExit', 'Exit fullscreen'], ['btnSlideshowExit', 'Close photo viewer']
]);
const BOOK_ACTIONS = new Map([['btnBookplayerTocClose', 'Close table of contents']]);
const VIDEO_ACTIONS = new Map([['btnPause', 'Play or pause']]);

/**
 * Restore Jellyfin's background after leaving its idle video controls.
 * @param page The departing native page, if known.
 */
function restoreBackground(page: Element | null | undefined): void {
    const host = window as Window & PlaybackHost;
    if (page?.id !== 'videoOsdPage' || host.NativeShell ||
        !document.documentElement.classList.contains('transparentDocument') ||
        document.querySelector('.videoPlayerContainer, .youtubePlayerContainer, video')) return;
    const dashboard = host.Dashboard;
    if (typeof dashboard?.setBackdropTransparency === 'function') dashboard.setBackdropTransparency('none');
}

/**
 * Read a native button's supplied content without counting decorative glyphs.
 * @param button The native control.
 * @returns Whether the control has a text or descendant alternative.
 */
function hasButtonContent(button: HTMLButtonElement): boolean {
    const content = button.cloneNode(true) as HTMLButtonElement;
    content.querySelectorAll('[aria-hidden="true"]').forEach(node => node.remove());
    return Boolean(content.textContent?.trim() || content.querySelector('[aria-label]:not([aria-label=""]), [aria-labelledby]:not([aria-labelledby=""]), img[alt]:not([alt=""])'));
}

/**
 * Name the native queue artwork link using the current title.
 * @param page The native queue page.
 * @param names The runtime's fallback-name writer.
 */
function nameQueueArtwork(page: Element, names: NativeAccessibleName): void {
    const title = page.querySelector('.nowPlayingSongName')?.textContent?.trim();
    const label = title ? 'Open ' + title : 'Open playing item';
    page.querySelectorAll<HTMLButtonElement>('.nowPlayingPageImageContainer button').forEach(button => {
        const named = hasButtonContent(button);
        const link = button.matches('.nowPlayingPageImageContainerNoAlbum > button.cardImageContainer[data-action="link"]');
        names.name(button, !named && link ? label : null);
    });
}

/**
 * Read the title of a native slideshow image from the current document.
 * @param slide The native slide containing the image.
 * @returns A native title or the generic photo alternative.
 */
function photoLabel(slide: Element): string {
    const id = slide.getAttribute('data-itemid'), server = slide.getAttribute('data-serverid');
    // A matching native card can provide the title without a metadata request.
    const card = id && server && /^[a-f\d]{32}$/i.test(id) && /^[a-f\d]{32}$/i.test(server) &&
        document.querySelector('.card[data-id="' + id + '"][data-serverid="' + server + '"] .cardImageContainer[aria-label]');
    const caption = slide.querySelector('.slideTitle');
    return caption?.textContent?.trim() || (card && card.getAttribute('aria-label')?.trim()) || 'Photo';
}

/**
 * Name native slideshow images, preserving original and newer alternatives.
 * @param page The native slideshow dialog.
 * @param labels The runtime's owned image labels.
 */
function nameImages(page: Element, labels: WeakMap<HTMLImageElement, string>): void {
    page.querySelectorAll<HTMLImageElement>('.swiper-slide[data-itemid] img.swiper-slide-img').forEach(image => {
        const current = image.getAttribute('alt'), owned = current !== null && current === labels.get(image);
        if (current !== null && !owned) return;
        if (image.title || image.getAttribute('aria-label') || image.getAttribute('aria-labelledby')) {
            if (owned) image.removeAttribute('alt');
            labels.delete(image);
            return;
        }
        const label = photoLabel(image.closest('.swiper-slide')!);
        image.setAttribute('alt', label);
        labels.set(image, label);
    });
}

/**
 * Name playback action buttons when the native control has no alternative.
 * @param page The native action surface.
 * @param actions Available action labels in native priority order.
 * @param names The runtime's fallback-name writer.
 */
function nameActions(page: Element, actions: ReadonlyMap<string, string>, names: NativeAccessibleName): void {
    const keys = Array.from(actions.keys());
    page.querySelectorAll('button').forEach(button => {
        const action = keys.find(key => button.classList.contains(key));
        const named = hasButtonContent(button);
        names.name(button, named || !action ? null : actions.get(action));
    });
}

/**
 * Name native timeline and volume ranges without modifying their controls.
 * @param page The native playback surface.
 * @param names The runtime's fallback-name writer.
 */
function nameSliders(page: Element, names: NativeAccessibleName): void {
    page.querySelectorAll<HTMLInputElement>('input[type="range"]').forEach(input => {
        const named = Array.from(input.labels || []).some(label => label.textContent?.trim());
        let label: string | null = null;
        if (input.matches('.osdPositionSlider, .nowPlayingPositionSlider, .nowPlayingBarPositionSlider')) label = 'Playback position';
        else if (input.matches('.osdVolumeSlider, .nowPlayingVolumeSlider, .nowPlayingBarVolumeSlider')) label = 'Volume';
        names.name(input, named ? null : label);
    });
}

/**
 * Apply fallbacks to one native playback surface.
 * @param page The current surface.
 * @param names The runtime's fallback-name writer.
 * @param labels The runtime's owned image labels.
 */
function namePage(page: Element, names: NativeAccessibleName, labels: WeakMap<HTMLImageElement, string>): void {
    if (!page.isConnected) return;
    if (page.matches('#bookPlayer')) {
        const title = page.querySelector('#bookOsdMount .bookOsdTitle')?.textContent?.trim();
        const label = title ? 'Book content: ' + title : 'Book content';
        page.querySelectorAll<HTMLIFrameElement>('#bookPlayerContainer iframe').forEach(frame => names.name(frame, label));
    }
    if (page.matches('.page#nowPlayingPage')) nameQueueArtwork(page, names);
    if (page.matches('.slideshowDialog')) {
        nameImages(page, labels);
        nameActions(page, PHOTO_ACTIONS, names);
    } else if (page.matches('#dialogToc')) nameActions(page, BOOK_ACTIONS, names);
    else if (page.matches('.page#videoOsdPage')) nameActions(page, VIDEO_ACTIONS, names);
    nameSliders(page, names);
}

/**
 * Find connected native playback surfaces affected by a DOM batch.
 * @param records Mutation records from the existing document observer.
 * @returns The surfaces to update, once each.
 */
function changedPages(records: readonly MutationRecord[]): Set<Element> {
    const pages = new Set<Element>();
    const collect = (node: Node, added: boolean) => {
        if (node.nodeType !== 1 || !node.isConnected) return;
        const element = node as Element;
        const page = element.closest(SELECTOR);
        if (page) pages.add(page);
        else if (added) element.querySelectorAll(SELECTOR).forEach(child => pages.add(child));
    };
    records.forEach(record => {
        collect(record.target, false);
        record.addedNodes.forEach(node => collect(node, true));
    });
    return pages;
}

/**
 * Create the runtime's native playback repairs and retain native ownership.
 * @param names The shared fallback-name writer for this runtime.
 * @returns Hooks for the existing page lifecycle and mutation stream.
 */
export function createNativePlaybackControls(names: NativeAccessibleName) {
    let videoPage: Element | null = null;
    const labels = new WeakMap<HTMLImageElement, string>();
    const name = (pages: NodeListOf<Element> | ReadonlySet<Element>) => {
        pages.forEach(page => namePage(page, names, labels));
    };
    return {
        selector: SELECTOR,
        restoreBackground(page: Element | null | undefined) {
            if (page?.id === 'videoOsdPage' && videoPage === page) videoPage = null;
            restoreBackground(page);
        },
        shown(page: Element) {
            if (!page.isConnected || page.classList.contains('hide')) return;
            const previous = videoPage;
            videoPage = page.id === 'videoOsdPage' ? page : null;
            // A React page can replace a legacy player without a hide event.
            if (previous && previous !== page) restoreBackground(previous);
        },
        name,
        changed: (records: readonly MutationRecord[]) => name(changedPages(records))
    };
}

import type { NativeAccessibleName } from './native-name';

type Elements = NodeListOf<Element> | ReadonlySet<Element> | readonly Element[];

const GUIDE_SELECTOR = '.timeslotHeaders.scrollX.guideScroller';
const PAGING_SELECTOR = '.listPaging, .emby-scrollbuttons';
const ACTION_NAMES = new Map([
    ['M14 10H3v2h11zm0-4H3v2h11zm4 8v-4h-2v4h-4v2h4v4h2v-4h4v-2zM3 16h7v-2H3z', 'New playlist'],
    ['M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6z', 'New collection']
]);

/**
 * Identify the native Live TV guide's route.
 * @returns Whether the current address can host the guide.
 */
function guideRoute(): boolean {
    return /^#\/livetv\/?(?:\?|$)/.test(location.hash);
}

/**
 * Allow keyboard scrolling on native guide headers without changing an explicit tab order.
 * @param groups Elements in the current native guide.
 */
function focusGuide(groups: Elements): void {
    if (!guideRoute()) return;
    groups.forEach(group => {
        if (group.isConnected && group.matches(GUIDE_SELECTOR) && !group.hasAttribute('tabindex')) {
            (group as HTMLElement).tabIndex = 0;
        }
    });
}

/**
 * Read native button content without counting decorative glyphs.
 * @param button The native button.
 * @returns Whether a label is already supplied by content.
 */
function hasButtonContent(button: HTMLButtonElement): boolean {
    const content = button.cloneNode(true) as HTMLButtonElement;
    content.querySelectorAll('[aria-hidden="true"]').forEach(node => node.remove());
    return Boolean(content.textContent?.trim() || content.querySelector('[aria-label]:not([aria-label=""]), [aria-labelledby]:not([aria-labelledby=""]), img[alt]:not([alt=""])'));
}

/**
 * Identify a paging action, preserving previous-button precedence.
 * @param button The native paging control.
 * @param row Whether the control belongs to a scrolling row.
 * @returns The paging action or null for another control.
 */
function pagingLabel(button: HTMLButtonElement, row: boolean): string | null {
    const previous = row ? button.matches('.emby-scrollbuttons-button.btnPrev') : button.classList.contains('btnPreviousPage');
    const next = row ? button.matches('.emby-scrollbuttons-button.btnNext') : button.classList.contains('btnNextPage');
    if (previous) return row ? 'Previous items' : 'Previous page';
    if (next) return row ? 'Next items' : 'Next page';
    return null;
}

/**
 * Apply missing fallback names to the native library pager and row arrows.
 * @param groups Paging groups from the current document.
 * @param names The runtime's accessible-name writer.
 */
function namePaging(groups: Elements, names: NativeAccessibleName): void {
    groups.forEach(group => {
        if (!group.isConnected || !group.closest('.page.libraryPage') || group.closest('.mqh-root')) return;
        group.querySelectorAll('button').forEach(button => {
            const named = hasButtonContent(button);
            const label = pagingLabel(button, group.classList.contains('emby-scrollbuttons'));
            names.name(button, named ? null : label);
        });
    });
}

/**
 * Name icon-only create actions in Jellyfin's library toolbar.
 * @param headers Native headers in the current document.
 * @param names The runtime's accessible-name writer.
 */
function nameHeaders(headers: Elements, names: NativeAccessibleName): void {
    if (!/^#\/(?:books|boxsets|movies|music|tv|homevideos|musicvideos|playlists|mixed)\/?(?:\?|$)/.test(location.hash)) return;
    headers.forEach(header => {
        if (!header.isConnected || !header.classList.contains('MuiAppBar-root')) return;
        header.querySelectorAll<HTMLButtonElement>('.MuiToolbar-root.padded-left.padded-right button.MuiButton-contained').forEach(button => {
            const icon = button.querySelector('svg.MuiSvgIcon-root path');
            const named = hasButtonContent(button);
            names.name(button, !named && icon ? ACTION_NAMES.get(icon.getAttribute('d')!) : null);
        });
    });
}

/**
 * Collect native library controls touched by the shared document observer.
 * @param records A native DOM mutation batch.
 * @param guide Whether to include the guide header selector.
 * @returns The affected controls in delivery order.
 */
function changedGroups(records: readonly MutationRecord[], guide: boolean): Set<Element> {
    const groups = new Set<Element>();
    const selector = PAGING_SELECTOR + (guide ? ', ' + GUIDE_SELECTOR : '');
    const collect = (node: Node, added: boolean) => {
        if (node.nodeType !== 1) return;
        const element = node as Element;
        if (element.closest('.mqh-root')) return;
        const group = element.closest(selector);
        if (group) groups.add(group);
        else if (added) element.querySelectorAll(selector).forEach(child => groups.add(child));
    };
    records.forEach(record => {
        collect(record.target, false);
        record.addedNodes.forEach(node => collect(node, true));
    });
    return groups;
}

/**
 * Create the native library repairs used by the runtime's existing observer.
 * @param names The shared fallback-name writer for this runtime.
 * @returns Hooks for startup scans and mutation batches.
 */
export function createNativeLibraryControls(names: NativeAccessibleName) {
    return {
        guideSelector: GUIDE_SELECTOR,
        pagingSelector: PAGING_SELECTOR,
        focusGuide,
        namePaging: (groups: Elements) => namePaging(groups, names),
        name: (headers: Elements) => nameHeaders(headers, names),
        changed(records: readonly MutationRecord[]) {
            const guide = guideRoute();
            const groups = changedGroups(records, guide);
            namePaging(groups, names);
            if (guide) focusGuide(groups);
        }
    };
}

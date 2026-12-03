import { loadChunk } from '../core/chunk-loader';
import type { createMetadataTree } from './metadata-tree';
import type { createNativeAdminControls } from './native-admin-controls';
import type { createNativeCardLabels } from './native-card-labels';
import type { createNativeEditorControls } from './native-editor-controls';
import type { createNativeLibraryControls } from './native-library-controls';
import type { createNativePlaybackControls } from './native-playback';

export interface NativeRepairsOwner {
    playback: ReturnType<typeof createNativePlaybackControls>;
    library: ReturnType<typeof createNativeLibraryControls>;
    cards: ReturnType<typeof createNativeCardLabels>;
    admin: ReturnType<typeof createNativeAdminControls>;
    editor: ReturnType<typeof createNativeEditorControls>;
    metadataTree: ReturnType<typeof createMetadataTree>;
}

interface PlaybackHost {
    NativeShell?: unknown;
    Dashboard?: { setBackdropTransparency?: (mode: string) => void } | null;
}

type NodeListArg = NodeListOf<Element> | ReadonlySet<Element> | readonly Element[];
type ChunkFactory = () => NativeRepairsOwner;

interface RepairsState {
    mounted: boolean;
    loading: boolean;
    pendingMetadata: Element | null;
    pendingPlayback: Element | null;
    readonly owner: NativeRepairsOwner;
}

const PLAYBACK_SELECTOR = '.page#videoOsdPage, .page#nowPlayingPage, .nowPlayingBar, .slideshowDialog, #bookPlayer, #dialogToc';
const GUIDE_SELECTOR = '.timeslotHeaders.scrollX.guideScroller';
const PAGING_SELECTOR = '.listPaging, .emby-scrollbuttons';
const CARD_SELECTOR = '.card[data-id], .card[data-userid]';
const DEVICE_SELECTOR = '#devicesPage button.MuiIconButton-root.MuiIconButton-colorError';
const ADMIN_SELECTOR = '.MuiDrawer-root, .MuiCard-root, .MuiListItemText-root, .MuiFormControl-root, .MuiListItem-root, ' + DEVICE_SELECTOR;
const EDITOR_SELECTOR = '.editItemMetadataForm, .dlg-libraryeditor, .page#userProfilePage, .xmltvForm, #liveTvGuideProviderPage .formLogin';
const LIBRARY_HEADER_ROUTE = /^#\/(?:books|boxsets|movies|music|tv|homevideos|musicvideos|playlists|mixed)\/?(?:\?|$)/;
const GUIDE_ROUTE = /^#\/livetv\/?(?:\?|$)/;
const ADMIN_LOG_ROUTE = /^#\/dashboard\/logs\/[^/?#]+\/?(?:\?|$)/;

const isActiveNode = (node: Element | null | undefined): boolean =>
    Boolean(node?.isConnected && !node.classList.contains('hide'));

const hasNodes = (nodes: NodeListArg): boolean => Array.from(nodes).length > 0;

const elementMatches = (node: Node, selector: string, checkChildren: boolean): boolean => {
    if (node.nodeType !== 1 || !node.isConnected) return false;
    const element = node as Element;
    return Boolean(element.closest(selector) || (checkChildren && element.querySelector(selector)));
};

const mutationMatches = (records: readonly MutationRecord[], selector: string): boolean =>
    records.some(record => elementMatches(record.target, selector, false) ||
        Array.from(record.addedNodes).some(node => elementMatches(node, selector, true)));

/**
 * Restore Jellyfin's background synchronously after leaving its idle video controls.
 * @param page The departing native page, if known.
 */
function restorePlaybackBackground(page: Element | null | undefined): void {
    const host = window as Window & PlaybackHost;
    if (page?.id !== 'videoOsdPage' || host.NativeShell ||
        !document.documentElement.classList.contains('transparentDocument') ||
        document.querySelector('.videoPlayerContainer, .youtubePlayerContainer, video')) return;
    const dashboard = host.Dashboard;
    if (typeof dashboard?.setBackdropTransparency === 'function') dashboard.setBackdropTransparency('none');
}

export const replayNativeDom = ({ playback, library, cards, admin, editor }: Omit<NativeRepairsOwner, 'metadataTree'>): void => {
    editor.name(document.querySelectorAll(editor.selector));
    playback.name(document.querySelectorAll(playback.selector));
    admin.repair(document.querySelectorAll('.MuiDrawer-root'));
    const nativeCards = document.querySelectorAll('.MuiCard-root');
    admin.nameCards(nativeCards);
    admin.repairSessions(nativeCards);
    admin.nameProgress(document.querySelectorAll('.MuiListItemText-root'));
    admin.namePaths(document.querySelectorAll('.MuiFormControl-root'));
    admin.nameTasks(document.querySelectorAll('.MuiListItem-root'));
    admin.nameDevices(document.querySelectorAll(admin.deviceSelector));
    admin.focusLog();
    cards.repair(document.querySelectorAll(cards.selector));
    library.namePaging(document.querySelectorAll(library.pagingSelector));
    library.focusGuide(document.querySelectorAll(library.guideSelector));
    library.name(document.querySelectorAll('.MuiAppBar-root'));
};

const mountRepairsChunk = (state: RepairsState, factory: ChunkFactory): void => {
    const loaded = factory();
    Object.assign(state.owner.playback, loaded.playback);
    Object.assign(state.owner.library, loaded.library);
    Object.assign(state.owner.cards, loaded.cards);
    Object.assign(state.owner.admin, loaded.admin);
    Object.assign(state.owner.editor, loaded.editor);
    Object.assign(state.owner.metadataTree, loaded.metadataTree);
    state.mounted = true;
};

const replayPendingRepairs = (state: RepairsState): void => {
    const { pendingMetadata, pendingPlayback, owner } = state;
    state.pendingMetadata = null;
    state.pendingPlayback = null;
    replayNativeDom(owner);
    if (pendingPlayback && isActiveNode(pendingPlayback)) owner.playback.shown(pendingPlayback);
    if (pendingMetadata && isActiveNode(pendingMetadata)) owner.metadataTree.mount(pendingMetadata);
};

const requestRepairsChunk = (state: RepairsState): void => {
    if (state.mounted || state.loading) return;
    state.loading = true;
    void loadChunk<ChunkFactory>('repairs.js', 'repairs').then(factory => {
        state.loading = false;
        mountRepairsChunk(state, factory);
        replayPendingRepairs(state);
    }, () => {
        state.loading = false;
        state.pendingMetadata = null;
        state.pendingPlayback = null;
    });
};

const createMediaAndTreeShell = (
    state: RepairsState, onNodes: (nodes: NodeListArg) => void, onMutation: (records: readonly MutationRecord[], selector: string) => void
) => ({
    playback: {
        selector: PLAYBACK_SELECTOR,
        restoreBackground: restorePlaybackBackground,
        shown(page: Element) {
            if (!page || !isActiveNode(page)) return;
            if (state.pendingPlayback && state.pendingPlayback !== page) {
                restorePlaybackBackground(state.pendingPlayback);
                state.pendingPlayback = null;
            }
            if (page.id !== 'videoOsdPage') return;
            state.pendingPlayback = page;
            requestRepairsChunk(state);
        },
        name: onNodes,
        changed(records: readonly MutationRecord[]) { onMutation(records, PLAYBACK_SELECTOR); }
    },
    library: {
        guideSelector: GUIDE_SELECTOR,
        pagingSelector: PAGING_SELECTOR,
        focusGuide(groups: NodeListArg) { if (GUIDE_ROUTE.test(location.hash)) onNodes(groups); },
        namePaging: onNodes,
        name(headers: NodeListArg) {
            if (LIBRARY_HEADER_ROUTE.test(location.hash) &&
                Array.from(headers).some(header => header.isConnected && header.classList.contains('MuiAppBar-root'))) {
                requestRepairsChunk(state);
            }
        },
        changed(records: readonly MutationRecord[]) {
            const selector = '.page.libraryPage .listPaging, .page.libraryPage .emby-scrollbuttons' +
                (GUIDE_ROUTE.test(location.hash) ? ', ' + GUIDE_SELECTOR : '');
            onMutation(records, selector);
        }
    },
    metadataTree: {
        active: null,
        stop(page?: Element | null) { if (!page || state.pendingMetadata === page) state.pendingMetadata = null; },
        mount(page: Element | null) {
            if (!page || !isActiveNode(page) || !page.matches('.metadataEditorPage')) return;
            state.pendingMetadata = page;
            requestRepairsChunk(state);
        }
    }
});

const createShellOwner = (state: RepairsState): NativeRepairsOwner => {
    const onNodes = (nodes: NodeListArg) => { if (hasNodes(nodes)) requestRepairsChunk(state); };
    const onMutation = (records: readonly MutationRecord[], selector: string) => {
        if (mutationMatches(records, selector)) requestRepairsChunk(state);
    };
    return {
        ...createMediaAndTreeShell(state, onNodes, onMutation),
        cards: {
            selector: CARD_SELECTOR,
            repair: onNodes,
            changed(records) { onMutation(records, CARD_SELECTOR); }
        },
        admin: {
            deviceSelector: DEVICE_SELECTOR,
            focusLog() { if (ADMIN_LOG_ROUTE.test(location.hash)) requestRepairsChunk(state); },
            nameDevices: onNodes, nameTasks: onNodes, namePaths: onNodes, nameProgress: onNodes,
            repairSessions: onNodes, nameCards: onNodes, repair: onNodes,
            changed(records) { onMutation(records, ADMIN_SELECTOR); }
        },
        editor: {
            selector: EDITOR_SELECTOR,
            name: onNodes,
            changed(records) { onMutation(records, EDITOR_SELECTOR); }
        }
    };
};

/**
 * Assemble the lazy native accessibility repair shells until a native target requires them.
 * @returns The live repair owners consumed by route wiring, Customize headers, and session cleanup.
 */
export function createNativeRepairs(): NativeRepairsOwner {
    const state = {
        mounted: false,
        loading: false,
        pendingMetadata: null,
        pendingPlayback: null
    } as RepairsState;
    const owner = createShellOwner(state);
    (state as { owner: NativeRepairsOwner }).owner = owner;
    const preloaded = window.__velvetfinChunks?.repairs as ChunkFactory | undefined;
    if (typeof preloaded === 'function') mountRepairsChunk(state, preloaded);
    return owner;
}

import type { createNativeAdminControls } from '../../accessibility/native-admin-controls';
import type { createNativeCardLabels } from '../../accessibility/native-card-labels';
import type { createNativeEditorControls } from '../../accessibility/native-editor-controls';
import type { createNativeLibraryControls } from '../../accessibility/native-library-controls';
import type { createNativePlaybackControls } from '../../accessibility/native-playback';
import { replayNativeDom } from '../../accessibility/native-repairs';
import { el } from '../../core/dom';
import { icon } from '../../icons/icons';
import { isLoginRoute } from '../../router/hash';
import type { ActorScope } from '../../storage/scope';

interface HeaderOwner {
    available(): boolean;
    ensureButton(): void;
    makeButton(): HTMLButtonElement;
    show(): unknown;
}

interface NativeRepairs {
    cards: ReturnType<typeof createNativeCardLabels>;
    library: ReturnType<typeof createNativeLibraryControls>;
    editor: ReturnType<typeof createNativeEditorControls>;
    playback: ReturnType<typeof createNativePlaybackControls>;
    admin: ReturnType<typeof createNativeAdminControls>;
}

interface HeaderDependencies {
    config: { home: boolean; theme: boolean };
    userId(this: void): ActorScope['uid'];
    customize(this: void): HeaderOwner;
    requestFrame(this: void, callback: FrameRequestCallback): unknown;
    nativeRepairs(this: void): NativeRepairs;
}

const HEADER_SELECTOR = '.MuiAppBar-root, .skinHeader';
const PLAYBACK_ROUTE = /^#\/(?:video|videoplayer)(?:[/?]|$)/i;

const visible = (node: Element): boolean => {
    // Toolbar selection only needs the box's visibility, without its dimensions.
    if (typeof node.checkVisibility === 'function') return node.checkVisibility({ checkVisibilityCSS: true });
    return node.getClientRects().length > 0 && getComputedStyle(node).visibility !== 'hidden';
};

const canDisplayToolbar = (avatar: HTMLElement): boolean => {
    // Jellyfin keeps an inactive toolbar mounted inside an inline display:none wrapper.
    for (let node: HTMLElement | null = avatar; node; node = node.parentElement) {
        if (node.style.display === 'none') return false;
    }
    return true;
};

const reactPlacement = (userButton: Element): { host: Element; anchor: Element | null } => {
    const userBox = userButton.parentElement!;
    const previous = userBox.previousElementSibling;
    if (previous?.querySelector('button')) return { host: previous, anchor: null };
    return { host: userBox.parentElement!, anchor: userBox };
};

const watchHeaderAncestors = (observer: MutationObserver): void => {
    observer.disconnect();
    const seen = new Set<HTMLElement>();
    document.querySelectorAll<HTMLElement>(HEADER_SELECTOR).forEach(header => {
        for (let node: HTMLElement | null = header; node; node = node.parentElement) {
            if (seen.has(node)) continue;
            seen.add(node);
            observer.observe(node, { attributes: true, attributeFilter: ['class', 'style', 'hidden'] });
        }
    });
};

const headerIsExposed = (header: HTMLElement): boolean => {
    for (let node: HTMLElement | null = header; node; node = node.parentElement) {
        if (node.hidden || (node.classList && node.classList.contains('hide')) ||
            (node.style && (node.style.display === 'none' || node.style.visibility === 'hidden'))) return false;
    }
    return true;
};

const cardBatch = (records: MutationRecord[]): boolean => records.every(record => {
    const target = record.target as Element;
    return target.closest && target.closest('.itemsContainer, .mqh-root, .mq-detail-modal-body');
});

const containsHeader = (node: Node): boolean =>
    node instanceof Element && (node.matches(HEADER_SELECTOR) || !!node.querySelector(HEADER_SELECTOR));

const changesHeader = (record: MutationRecord): boolean =>
    (record.target instanceof Element && !!record.target.closest(HEADER_SELECTOR)) ||
    Array.from(record.addedNodes).some(containsHeader) || Array.from(record.removedNodes).some(containsHeader);

const watchHeader = (owner: HeaderOwner, dependencies: HeaderDependencies): (() => void) => {
    const repairs = dependencies.nativeRepairs();
    const { cards, library, editor, playback, admin } = repairs;
    let queued = false, headerShape = '', headerRoute = location.hash;
    const visibility = new MutationObserver(() => enqueue());
    /** Coalesce a burst of mutations until the next frame. */
    function enqueue(): void {
        if (queued) return;
        queued = true;
        dependencies.requestFrame(() => { queued = false; watchHeaderAncestors(visibility); owner.ensureButton(); });
    }
    new MutationObserver(records => {
        // Changes confined to Velvetfin's Home need no native repair or header scan.
        if (records.every(({ target }) => target instanceof Element && target.closest('.mqh-root'))) return;
        cards.changed(records);
        library.changed(records);
        // Card, image and metadata changes do not require a header scan.
        if (cardBatch(records)) return;
        editor.changed(records);
        playback.changed(records);
        admin.changed(records);
        const route = location.hash;
        if (route === headerRoute && !records.some(changesHeader)) return;
        headerRoute = route;
        const headers = Array.from(document.querySelectorAll<HTMLElement>(HEADER_SELECTOR)).filter(headerIsExposed);
        library.name(headers);
        if (!headers.length || PLAYBACK_ROUTE.test(location.hash)) return;
        const shape = headers.map(header => header.childElementCount + ':' + header.querySelectorAll('*').length).join('|');
        if (shape === headerShape && document.querySelector('.mqx-hbtn')) return;
        headerShape = shape;
        enqueue();
    }).observe(document.body, { childList: true, subtree: true });
    // Only header ancestors need attribute observation.
    watchHeaderAncestors(visibility);
    replayNativeDom(repairs);
    owner.ensureButton();
    return enqueue;
};

/**
 * Create the Customize header and start its shared native repair observer when asked.
 * @param dependencies The live config, user, Customize and native repair owners.
 * @returns Methods that retain the live Customize receiver.
 */
export function createCustomizeHeader(dependencies: HeaderDependencies) {
    const { config, userId, customize } = dependencies;
    const canShow = (owner: HeaderOwner) => owner.available() && !isLoginRoute(location.hash) && userId();
    let enqueue: (() => void) | undefined;
    return {
        available() {
            return config.home || config.theme;
        },
        ensureButton(this: HeaderOwner): void {
            if (!canShow(this)) {
                document.querySelectorAll('.mqx-hbtn').forEach(button => button.remove());
                return;
            }
            if (PLAYBACK_ROUTE.test(location.hash)) return;
            const existing = document.querySelector('.mqx-hbtn');
            const reactUsers = Array.from(document.querySelectorAll<HTMLElement>('.MuiAppBar-root button[aria-controls="app-user-menu"]'))
                .filter(canDisplayToolbar);
            const legacyUsers = Array.from(document.querySelectorAll<HTMLElement>('.skinHeader .headerUserButton'))
                .filter(canDisplayToolbar);
            if (existing && reactUsers.length + legacyUsers.length === 1) {
                const host = reactUsers[0] ? reactPlacement(reactUsers[0]).host : legacyUsers[0].parentElement;
                // Showing or hiding a lone, settled header never changes button placement.
                if (Object.is(existing.parentElement, host)) return;
            }
            const userButton = reactUsers.find(visible);
            if (userButton) {
                // Prefer the live React header and move the existing button with its click listener.
                const { host, anchor } = reactPlacement(userButton);
                if (!Object.is(existing?.parentElement, host)) host.insertBefore(existing || this.makeButton(), anchor);
                return;
            }
            const legacyUser = legacyUsers.find(visible);
            if (legacyUser) {
                const host = legacyUser.parentElement!;
                if (!Object.is(existing?.parentElement, host)) host.insertBefore(existing || this.makeButton(), legacyUser);
            }
        },
        refreshButton(this: HeaderOwner): void {
            // Keep sign-out cleanup synchronous; measure a live toolbar once the native view settles.
            if (enqueue && canShow(this)) enqueue();
            else this.ensureButton();
        },
        makeButton() {
            return el('button', { type: 'button', class: 'mqx-hbtn', title: 'Customize your home and look', 'aria-label': 'Customize', 'aria-haspopup': 'dialog',
                onclick: () => { void Promise.resolve(customize().show()).catch(() => { /* retryable on next click */ }); } }, icon('tune'), el('span', { class: 'mqx-hbtn-label', text: 'Customize' }));
        },
        watch(this: HeaderOwner): void {
            enqueue = watchHeader(this, dependencies);
        }
    };
}

import type { NativeAccessibleName } from './native-name';

type AdminElements = NodeListOf<Element> | ReadonlySet<Element>;
type AdminLabels = WeakMap<HTMLElement, string>;

const DEVICE_SELECTOR = '#devicesPage button.MuiIconButton-root.MuiIconButton-colorError';
const DRAWER_SELECTOR = '.MuiDrawer-root';
const CARD_SELECTOR = '.MuiCard-root';
const PROGRESS_SELECTOR = '.MuiListItemText-root';
const PATH_SELECTOR = '.MuiFormControl-root';
const TASK_SELECTOR = '.MuiListItem-root';
const CONTROL_ALTERNATIVES = '[aria-label]:not([aria-label=""]), [aria-labelledby]:not([aria-labelledby=""]), img[alt]:not([alt=""])';
const CARD_ALTERNATIVES = CONTROL_ALTERNATIVES + ', [role="img"][title]:not([title=""])';
const DELETE_ICON = 'M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6zM19 4h-3.5l-1-1h-5l-1 1H5v2h14z';
const SEARCH_ICON = 'M15.5 14h-.79l-.28-.27C15.41 12.59 16 11.11 16 9.5 16 5.91 13.09 3 9.5 3S3 5.91 3 9.5 5.91 16 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14';
const PLAY_ICON = 'M8 5v14l11-7z';
const STOP_ICON = 'M6 6h12v12H6z';
const PATH_ROUTES = new Map([
    ['#/dashboard/settings', ['CachePath', 'MetadataPath']],
    ['#/dashboard/networking', ['CertificatePath']],
    ['#/dashboard/playback/transcoding', ['TranscodingTempPath', 'FallbackFontPath']],
    ['#/dashboard/livetv/recordings', ['RecordingPath', 'MovieRecordingPath', 'SeriesRecordingPath', 'RecordingPostProcessor']]
]);
const SESSION_ACTIONS = new Map([
    ['M21.99 4c0-1.1-.89-2-1.99-2H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h14l4 4zM18 14H6v-2h12zm0-3H6V9h12zm0-3H6V6h12z', 'Send message'],
    [PLAY_ICON, 'Resume playback'],
    ['M6 19h4V5H6zm8-14v14h4V5z', 'Pause playback'],
    [STOP_ICON, 'Stop playback'],
    ['M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2m1 15h-2v-6h2zm0-8h-2V7h2z', 'Playback information']
]);

const onDashboard = () => /^#\/dashboard\/?(?:\?|$)/.test(location.hash);
const onCards = () => /^#\/dashboard\/(?:libraries|plugins)\/?(?:\?|$)/.test(location.hash);
const onDevices = () => /^#\/dashboard\/devices\/?(?:\?|$)/.test(location.hash);
const onTasks = () => /^#\/dashboard\/tasks\/?(?:\?|$)/.test(location.hash);
const pathFields = () => PATH_ROUTES.get(location.hash.split('?')[0].replace(/\/$/, ''));

/** Make native log output focusable when Jellyfin supplies no tab order. */
function focusAdminLog(): void {
    if (!/^#\/dashboard\/logs\/[^/?#]+\/?(?:\?|$)/.test(location.hash)) return;
    const output = document.querySelector<HTMLElement>('#logPage:not(.hide) code > pre');
    if (output && !output.hasAttribute('tabindex')) output.tabIndex = 0;
}

/**
 * Read the action shape from the native button's bundled glyph.
 * @param button The native control.
 * @returns The SVG path, if present.
 */
function adminIcon(button: Element): string | null | undefined {
    return button.querySelector('svg.MuiSvgIcon-root path')?.getAttribute('d');
}

/**
 * Inspect control contents without treating decorative icons as supplied names.
 * @param button The native control.
 * @returns A detached copy without decorative descendants.
 */
function adminLabelContent(button: HTMLElement): HTMLElement {
    const content = button.cloneNode(true) as HTMLElement;
    content.querySelectorAll('[aria-hidden="true"]').forEach(node => { node.remove(); });
    return content;
}

/**
 * Name the native delete buttons without changing their action or disabled state.
 * @param buttons The matching native controls.
 * @param names The runtime's shared fallback-name writer.
 */
function nameAdminDevices(buttons: AdminElements, names: NativeAccessibleName): void {
    if (!onDevices()) return;
    buttons.forEach(node => {
        if (!node.isConnected || !node.matches(DEVICE_SELECTOR)) return;
        const button = node as HTMLElement;
        const remove = adminIcon(button) === DELETE_ICON;
        const content = adminLabelContent(button);
        const named = content.textContent.trim() || content.querySelector(CONTROL_ALTERNATIVES);
        names.name(button, remove && !named ? 'Delete device' : null);
    });
}

/**
 * Name the scheduled task actions from the native action and task title.
 * @param rows The current task rows.
 * @param names The runtime's shared fallback-name writer.
 */
function nameAdminTasks(rows: AdminElements, names: NativeAccessibleName): void {
    if (!onTasks()) return;
    rows.forEach(row => {
        if (!row.isConnected) return;
        const title = row.querySelector('a.MuiListItemButton-root[href^="#/dashboard/tasks/"] .MuiTypography-h3');
        const text = title?.textContent?.trim();
        row.querySelectorAll<HTMLElement>(':scope > .MuiListItemSecondaryAction-root button.MuiIconButton-root').forEach(button => {
            const shape = adminIcon(button);
            let action = '';
            if (shape === PLAY_ICON) action = 'Run task: ';
            if (shape === STOP_ICON) action = 'Stop task: ';
            const content = adminLabelContent(button);
            const named = content.textContent.trim() || content.querySelector(CONTROL_ALTERNATIVES);
            names.name(button, action && text && !named ? action + text : null);
        });
    });
}

/**
 * Name known path pickers from the associated native input labels.
 * @param groups The current native form groups.
 * @param names The runtime's shared fallback-name writer.
 */
function nameAdminPaths(groups: AdminElements, names: NativeAccessibleName): void {
    const fields = pathFields();
    if (!fields) return;
    groups.forEach(group => {
        if (!group.isConnected) return;
        const input = group.querySelector<HTMLInputElement>('input[name]'), known = input && fields.includes(input.name);
        const text = known && Array.from(input.labels || []).map(label => label.textContent.trim()).filter(Boolean).join(' ');
        group.querySelectorAll<HTMLElement>('.MuiInputAdornment-root button.MuiIconButton-root').forEach(button => {
            const shape = adminIcon(button), content = adminLabelContent(button);
            const named = content.textContent.trim() || content.querySelector(CONTROL_ALTERNATIVES);
            const browse = known && shape === SEARCH_ICON;
            const label = text ? 'Browse: ' + text : 'Browse for a path';
            names.name(button, browse && !named ? label : null);
        });
    });
}

/**
 * Use the heading of each native storage row without altering its progress values.
 * @param groups The current dashboard storage groups.
 * @param names The runtime's shared fallback-name writer.
 */
function nameAdminProgress(groups: AdminElements, names: NativeAccessibleName): void {
    if (!onDashboard()) return;
    groups.forEach(group => {
        const heading = group.querySelector(':scope > .MuiTypography-root');
        const label = heading?.textContent?.trim() || '';
        group.querySelectorAll<HTMLElement>('.MuiLinearProgress-root[role="progressbar"]').forEach(bar => {
            if (bar.closest(PROGRESS_SELECTOR) === group) names.name(bar, label);
        });
    });
}

/**
 * Update only the fallback name owned by this runtime.
 * @param button The original native control.
 * @param labels The labels previously written to this type of card.
 * @param owned Whether the current label belongs to this runtime.
 * @param name The fallback action or card label, when needed.
 */
function updateAdminCardLabel(button: HTMLElement, labels: AdminLabels, owned: boolean, name?: string): void {
    if (!name) {
        if (owned) button.removeAttribute('aria-label');
        labels.delete(button);
        return;
    }
    button.setAttribute('aria-label', name);
    labels.set(button, name);
}

/**
 * Name library and plugin card controls from the visible native card title.
 * @param cards The current dashboard cards.
 * @param labels The runtime's native admin card label ownership.
 */
function nameAdminCards(cards: AdminElements, labels: AdminLabels): void {
    if (!onCards()) return;
    cards.forEach(card => {
        const title = card.querySelector('.MuiCardContent-root .MuiTypography-gutterBottom');
        if (!title?.textContent?.trim()) return;
        card.querySelectorAll<HTMLElement>('.MuiCardActionArea-root, .MuiCardContent-root .MuiIconButton-root').forEach(button => {
            const current = button.getAttribute('aria-label');
            const owned = current !== null && current === labels.get(button);
            if (current && !owned) return;
            const content = adminLabelContent(button);
            const named = button.title || button.getAttribute('aria-labelledby') || content.textContent.trim() || content.querySelector(CARD_ALTERNATIVES);
            if (named) { updateAdminCardLabel(button, labels, owned); return; }
            const label = (button.classList.contains('MuiIconButton-root') ? 'More options for ' : '') + title.textContent.trim();
            updateAdminCardLabel(button, labels, owned, label);
        });
    });
}

/**
 * Expose native session device and title text when the backdrop is decorative.
 * @param media The native session card backdrop container.
 */
function repairSessionBackdrop(media: HTMLElement): void {
    if (media.getAttribute('role') === 'img' && media.style.backgroundImage && media.style.backgroundImage !== 'none' && media.textContent.trim() &&
        !media.title && !media.getAttribute('aria-label') && !media.getAttribute('aria-labelledby')) media.removeAttribute('role');
}

/**
 * Repair native session cards while leaving their images, playback and actions intact.
 * @param cards The current dashboard cards.
 * @param labels The runtime's native admin card label ownership.
 * @param names The shared writer used for progress controls.
 */
function repairAdminSessions(cards: AdminElements, labels: AdminLabels, names: NativeAccessibleName): void {
    if (!onDashboard()) return;
    cards.forEach(card => {
        const media = card.querySelector<HTMLElement>('.MuiCardMedia-root');
        if (!media?.querySelector('img[alt]')) return;
        repairSessionBackdrop(media);
        card.querySelectorAll<HTMLElement>(':scope > .MuiLinearProgress-root[role="progressbar"]').forEach(bar => { names.name(bar, 'Playback progress'); });
        card.querySelectorAll<HTMLElement>('.MuiCardActions-root .MuiIconButton-root').forEach(button => {
            const current = button.getAttribute('aria-label');
            const owned = current !== null && current === labels.get(button);
            if (current && !owned) return;
            const shape = adminIcon(button);
            const name = shape ? SESSION_ACTIONS.get(shape) : undefined;
            const content = adminLabelContent(button);
            if (!name || button.title || button.getAttribute('aria-labelledby') || content.textContent.trim()) {
                updateAdminCardLabel(button, labels, owned);
                return;
            }
            updateAdminCardLabel(button, labels, owned, name);
        });
    });
}

/**
 * Resolve only a directly focused native drawer item.
 * @param event The existing drawer event.
 * @returns The native item, if this event belongs to one.
 */
function drawerControl(event: Event): HTMLElement | null {
    const target = event.target as HTMLElement;
    return target.matches && target.matches('.MuiListItemButton-root') ? target : null;
}

const customButton = (node: HTMLElement) => node.getAttribute('role') === 'button' && node.tagName !== 'BUTTON';

/**
 * Keep the mobile drawer open through native focus movement and Space activation.
 * @param drawer The existing native drawer.
 * @param keyed The drawer boxes already bound by this runtime.
 */
function bindAdminDrawer(drawer: Element, keyed: WeakSet<Element>): void {
    if (!drawer.classList.contains('MuiDrawer-modal')) return;
    const box = drawer.querySelector<HTMLElement>('.MuiDrawer-paper > [role="presentation"]');
    if (!box || keyed.has(box)) return;
    keyed.add(box);
    const pressed = new WeakSet<HTMLElement>();
    box.addEventListener('keydown', event => {
        const node = drawerControl(event);
        if (!node || event.key === 'Escape' || event.key === 'Enter' && customButton(node)) return;
        if (event.key === ' ' && customButton(node)) { event.preventDefault(); pressed.add(node); }
        event.stopPropagation();
    });
    box.addEventListener('keyup', event => {
        const node = drawerControl(event);
        if (!node || event.key !== ' ' || !customButton(node)) return;
        event.preventDefault();
        event.stopPropagation();
        if (pressed.has(node)) { pressed.delete(node); node.click(); }
    });
    box.addEventListener('focusout', event => { const node = drawerControl(event); if (node) pressed.delete(node); });
}

/**
 * Keep the mixed native drawer sections in place and expose their existing heading as the group label.
 * @param list The native drawer section.
 * @param grouped The sections whose role this runtime owns.
 */
function groupAdminDrawer(list: Element, grouped: WeakSet<Element>): void {
    if (!grouped.has(list)) {
        if (list.hasAttribute('role') || Array.from(list.children).every(child => /^(LI|SCRIPT|TEMPLATE)$/.test(child.tagName))) return;
        const named = list.getAttribute('aria-labelledby')!.trim().split(/\s+/).some(id => {
            const label = document.getElementById(id);
            return label && list.contains(label) && label.classList.contains('MuiListSubheader-root') && label.textContent.trim();
        });
        if (!named) return;
        list.setAttribute('role', 'group');
        grouped.add(list);
    }
    if (list.getAttribute('role') !== 'group') return;
    Array.from(list.children).forEach(child => {
        if (child.tagName === 'LI' && !child.hasAttribute('role')) child.setAttribute('role', 'none');
    });
}

/**
 * Collect the affected owner or newly added descendant owners for one selector.
 * @param node The current connected native element.
 * @param added Whether it was inserted by this mutation.
 * @param selector The native owner selector.
 * @param found The active route's pending owners.
 */
function collectAdminElements(node: Element, added: boolean, selector: string, found: Set<Element> | null): void {
    if (!found) return;
    const closest = node.closest(selector);
    if (closest) found.add(closest);
    else if (added) node.querySelectorAll(selector).forEach(child => { found.add(child); });
}

/**
 * Create native admin repairs that consume the existing startup and DOM mutation stream.
 * @param names The shared runtime fallback-name writer.
 * @returns The current native admin repairs.
 */
export function createNativeAdminControls(names: NativeAccessibleName) {
    const labels: AdminLabels = new WeakMap(), keyed = new WeakSet<Element>(), grouped = new WeakSet<Element>();
    const repair = (drawers: AdminElements) => {
        drawers.forEach(drawer => {
            bindAdminDrawer(drawer, keyed);
            drawer.querySelectorAll('ul.MuiList-root[aria-labelledby]').forEach(list => { groupAdminDrawer(list, grouped); });
            drawer.querySelectorAll<HTMLImageElement>('a.MuiListItemButton-root[href="#/"] .MuiListItemIcon-root img:not([alt])').forEach(image => {
                const label = image.closest('a')!.querySelector('.MuiListItemText-primary');
                if (label && label.textContent.trim() && !image.hasAttribute('aria-label') && !image.hasAttribute('aria-labelledby') && !image.title) image.alt = '';
            });
        });
    };
    return {
        deviceSelector: DEVICE_SELECTOR,
        focusLog: focusAdminLog,
        nameDevices: (buttons: AdminElements) => { nameAdminDevices(buttons, names); },
        nameTasks: (rows: AdminElements) => { nameAdminTasks(rows, names); },
        namePaths: (groups: AdminElements) => { nameAdminPaths(groups, names); },
        nameProgress: (groups: AdminElements) => { nameAdminProgress(groups, names); },
        repairSessions: (cards: AdminElements) => { repairAdminSessions(cards, labels, names); },
        nameCards: (cards: AdminElements) => { nameAdminCards(cards, labels); },
        repair,
        changed(records: MutationRecord[]) {
            const drawers = new Set<Element>();
            const cards = onCards() || onDashboard() ? new Set<Element>() : null;
            const progress = onDashboard() ? new Set<Element>() : null;
            const paths = pathFields() ? new Set<Element>() : null;
            const tasks = onTasks() ? new Set<Element>() : null;
            const devices = onDevices() ? new Set<Element>() : null;
            const collect = (node: Node, added: boolean) => {
                if (node.nodeType !== 1 || !node.isConnected) return;
                const element = node as Element;
                collectAdminElements(element, added, DRAWER_SELECTOR, drawers);
                collectAdminElements(element, added, CARD_SELECTOR, cards);
                collectAdminElements(element, added, PROGRESS_SELECTOR, progress);
                collectAdminElements(element, added, PATH_SELECTOR, paths);
                collectAdminElements(element, added, TASK_SELECTOR, tasks);
                collectAdminElements(element, added, DEVICE_SELECTOR, devices);
            };
            records.forEach(record => { collect(record.target, false); record.addedNodes.forEach(node => { collect(node, true); }); });
            this.repair(drawers);
            if (cards) { this.nameCards(cards); this.repairSessions(cards); }
            if (progress) this.nameProgress(progress);
            if (paths) this.namePaths(paths);
            if (tasks) this.nameTasks(tasks);
            if (devices) this.nameDevices(devices);
            this.focusLog();
        }
    };
}

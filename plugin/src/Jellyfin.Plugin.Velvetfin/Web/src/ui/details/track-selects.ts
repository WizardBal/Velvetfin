import type { el } from '../../core/dom';

export interface TrackSelectDependencies {
    el: typeof el;
    icon: (name: string) => Node;
}

interface TrackEntry {
    select: HTMLSelectElement;
    field: Element;
    button: HTMLButtonElement;
    menu: HTMLDivElement;
    label: HTMLSpanElement;
    value: HTMLSpanElement;
}

type MountedTrackEntry = TrackEntry & { unbind: () => void };

interface TrackActive {
    entry: TrackEntry;
    move: (key: string) => void;
    cleanup: () => void;
}

interface TrackSelectController {
    active: TrackActive | null;
    close: () => void;
    mount: (tracks: Element) => () => void;
    open: (entry: TrackEntry) => void;
}

/**
 * Install the permanent control listeners before any temporary menu listener.
 * @param controller - The runtime's shared dropdown controller.
 * @param entry - The newly created control and its native select.
 * @returns Cleanup for the companion button's listeners.
 */
function bindControl(controller: TrackSelectController, entry: TrackEntry): () => void {
    const { button } = entry;
    const isOpen = () => controller.active?.entry === entry;
    const click = () => {
        if (isOpen()) controller.close();
        else controller.open(entry);
    };
    const keyUp = (event: KeyboardEvent) => { if (event.key === ' ') event.preventDefault(); };
    const keyDown = (event: KeyboardEvent) => {
        if (event.key === ' ' && !isOpen()) {
            event.preventDefault();
            event.stopImmediatePropagation();
            controller.open(entry);
            return;
        }
        if (['ArrowDown', 'ArrowUp', 'Home', 'End'].indexOf(event.key) === -1) return;
        event.preventDefault();
        if (!isOpen()) controller.open(entry);
        if (controller.active) controller.active.move(event.key);
    };
    button.addEventListener('click', click);
    button.addEventListener('keyup', keyUp);
    button.addEventListener('keydown', keyDown);
    return () => {
        button.removeEventListener('click', click);
        button.removeEventListener('keyup', keyUp);
        button.removeEventListener('keydown', keyDown);
    };
}

/**
 * Create the companion controls while leaving the native select in place.
 * @param dependencies - The runtime's DOM helpers.
 * @param select - The original Jellyfin control.
 * @param field - The native field containing the select.
 * @returns The companion control entry.
 */
function createEntry(dependencies: TrackSelectDependencies, select: HTMLSelectElement, field: Element): TrackEntry {
    const { el, icon } = dependencies;
    // The random suffix distinguishes DOM control IDs and carries no security authority.
    // eslint-disable-next-line sonarjs/pseudo-random
    const id = 'mq-track-' + Math.random().toString(36).slice(2);
    const label = el('span', { class: 'mq-track-label' });
    const value = el('span', { class: 'mq-track-value' });
    const button = el('button', { type: 'button', class: 'mq-track-ui mq-track-control', role: 'combobox', 'aria-haspopup': 'listbox', 'aria-expanded': 'false', 'aria-controls': id });
    const menu = el('div', { class: 'mq-track-ui mq-track-menu', id, role: 'listbox', hidden: true });
    button.append(label, value, icon('down'));
    return { select, field, button, menu, label, value };
}

/**
 * Update the companion control from the current native label and selection.
 * @param entry - The control entry to synchronize.
 */
function syncEntry(entry: TrackEntry): void {
    const { select, field, button, label, value } = entry;
    const nativeLabel = field.querySelector('.selectLabel');
    const labelText = nativeLabel ? nativeLabel.textContent : (select.getAttribute('label') || select.getAttribute('aria-label') || 'Track');
    const selected = select.selectedOptions[0];
    const text = selected ? selected.textContent : '—';
    if (label.textContent !== labelText) label.textContent = labelText;
    if (value.textContent !== text) value.textContent = text;
    button.setAttribute('aria-label', labelText + ': ' + text);
    button.title = text;
    button.disabled = select.disabled || !select.options.length;
}

/**
 * Remove only the companion controls and their field class.
 * @param entry - The control entry being removed.
 */
function removeEntry(entry: MountedTrackEntry): void {
    const { button, menu, field } = entry;
    entry.unbind();
    button.remove();
    menu.remove();
    field.classList.remove('mq-track-enhanced');
}

/**
 * Identify native mutations that need synchronization.
 * @param mutation - The observed mutation.
 * @returns Whether the change came from outside the companion controls.
 */
function isNativeMutation(mutation: MutationRecord): boolean {
    const target = mutation.target instanceof Element ? mutation.target : mutation.target.parentElement;
    return !target || !target.closest('.mq-track-ui');
}

/**
 * Attach controls to one native track container and follow its changes.
 * @param dependencies - The runtime's DOM helpers.
 * @param controller - The runtime's shared dropdown controller.
 * @param tracks - The native track selection container.
 * @returns Cleanup for this container only.
 */
function mountTracks(dependencies: TrackSelectDependencies, controller: TrackSelectController, tracks: Element): () => void {
    const entries = new Map<HTMLSelectElement, MountedTrackEntry>();
    const closeActiveEntry = () => {
        if (controller.active && entries.has(controller.active.entry.select)) controller.close();
    };
    const sync = () => {
        closeActiveEntry();
        tracks.querySelectorAll('select').forEach(select => {
            let entry = entries.get(select);
            if (!entry) {
                const field = select.closest('.trackSelectionFieldContainer');
                if (!field) return;
                const created = createEntry(dependencies, select, field);
                entry = Object.assign(created, { unbind: bindControl(controller, created) });
                entries.set(select, entry);
                field.classList.add('mq-track-enhanced');
                field.append(entry.button, entry.menu);
            }
            syncEntry(entry);
        });
        for (const [select, entry] of entries) {
            if (tracks.contains(select)) continue;
            removeEntry(entry);
            entries.delete(select);
        }
    };
    sync();
    const observer = new MutationObserver(mutations => { if (mutations.some(isNativeMutation)) sync(); });
    observer.observe(tracks, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['disabled', 'selected', 'label', 'aria-label', 'class', 'hidden'] });
    tracks.addEventListener('change', sync);
    return () => {
        closeActiveEntry();
        observer.disconnect();
        tracks.removeEventListener('change', sync);
        for (const entry of entries.values()) removeEntry(entry);
    };
}

/**
 * Check whether a visible native option can be selected.
 * @param option - A native option.
 * @returns Whether neither the option nor its group is disabled.
 */
function isEnabled(option: HTMLOptionElement): boolean {
    const parent = option.parentElement;
    return !option.disabled && !(parent?.tagName === 'OPTGROUP' && (parent as HTMLOptGroupElement).disabled);
}

/**
 * Render the original option order, including visible disabled entries.
 * @param dependencies - The runtime's DOM helpers.
 * @param menu - The companion listbox.
 * @param options - The native options shown in the listbox.
 * @param enabled - The selectable options.
 * @returns The native options paired with their companion rows.
 */
function optionRows(dependencies: TrackSelectDependencies, menu: HTMLDivElement, options: HTMLOptionElement[], enabled: HTMLOptionElement[]): Map<HTMLOptionElement, HTMLDivElement> {
    const { el, icon } = dependencies;
    const rows = new Map<HTMLOptionElement, HTMLDivElement>();
    options.forEach((option, index) => {
        const disabled = enabled.indexOf(option) === -1;
        const row = el('div', { class: 'mq-track-option', id: menu.id + '-' + index, role: 'option', 'aria-selected': String(option.selected), 'aria-disabled': String(disabled) }, el('span', { text: option.textContent }), icon('check'));
        rows.set(option, row);
        menu.append(row);
    });
    return rows;
}

/**
 * Size the open listbox to the available space on the button's block axis.
 * @param entry - The control whose menu has just opened.
 * @returns The physical direction of the block axis.
 */
function placeMenu(entry: TrackEntry): 'down' | 'left' | 'right' {
    const { button, menu } = entry;
    const rect = button.getBoundingClientRect();
    const mode = window.getComputedStyle(button).writingMode;
    const vertical = mode.startsWith('vertical-') || mode.startsWith('sideways-');
    let direction: 'down' | 'left' | 'right' = 'down';
    if (vertical) direction = mode.endsWith('-rl') ? 'left' : 'right';
    let before = rect.top;
    let after = window.innerHeight - rect.bottom;
    if (direction === 'left') {
        before = window.innerWidth - rect.right;
        after = rect.left;
    } else if (direction === 'right') {
        before = rect.left;
        after = window.innerWidth - rect.right;
    }
    const content = vertical ? menu.scrollWidth : menu.scrollHeight;
    const flip = after - 12 < Math.min(288, content + 2) && before > after;
    menu.classList.toggle('mq-track-menu-above', flip);
    menu.style.maxBlockSize = Math.max(80, Math.min(288, (flip ? before : after) - 12)) + 'px';
    if (!vertical) {
        const rtl = window.getComputedStyle(button).direction === 'rtl';
        const menuWidth = Math.max(rect.width, Math.min(256, Math.max(0, window.innerWidth - 32)));
        const overflowsEnd = rtl ? rect.right - menuWidth < 8 : rect.left + menuWidth > window.innerWidth - 8;
        const startHasMore = rtl ? window.innerWidth - rect.left > rect.right : rect.right > window.innerWidth - rect.left;
        menu.classList.toggle('mq-track-menu-end', overflowsEnd && startHasMore);
    } else {
        menu.classList.remove('mq-track-menu-end');
    }
    return direction;
}

/**
 * Listen for menu-specific keys and dismiss on leaving the native field.
 * @param controller - The runtime's shared dropdown controller.
 * @param entry - The control whose menu is opening.
 * @param chooseCurrent - The action for the keyboard-highlighted option.
 * @param chooseClick - The action for a click inside this listbox.
 * @returns Cleanup for the transient menu listeners.
 */
function bindMenu(controller: TrackSelectController, entry: TrackEntry, chooseCurrent: () => void, chooseClick: (event: MouseEvent) => void): () => void {
    const { button, field, menu } = entry;
    const onKey = (event: KeyboardEvent) => {
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); controller.close(); }
        else if (event.key === 'Tab') controller.close();
        else if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); chooseCurrent(); }
    };
    const outside = (event: Event) => { if (!field.contains(event.target as Node)) controller.close(); };
    const scroll = (event: Event) => { if (!menu.contains(event.target as Node)) controller.close(); };
    const onResize = () => controller.close();
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('focusin', outside);
    document.addEventListener('scroll', scroll, true);
    window.addEventListener('resize', onResize);
    button.addEventListener('keydown', onKey);
    menu.addEventListener('click', chooseClick);
    return () => {
        document.removeEventListener('pointerdown', outside, true);
        document.removeEventListener('focusin', outside);
        document.removeEventListener('scroll', scroll, true);
        window.removeEventListener('resize', onResize);
        button.removeEventListener('keydown', onKey);
        menu.removeEventListener('click', chooseClick);
    };
}

/**
 * Open the listbox and choose by updating the original Jellyfin select.
 * @param dependencies - The runtime's DOM helpers.
 * @param controller - The runtime's shared dropdown controller.
 * @param entry - The native field and its companion control.
 */
function openMenu(dependencies: TrackSelectDependencies, controller: TrackSelectController, entry: TrackEntry): void {
    controller.close();
    const { select, button, menu } = entry;
    if (select.disabled || !select.isConnected) return;
    const options = Array.from(select.options).filter(option => !option.hidden);
    const enabled = options.filter(isEnabled);
    if (!enabled.length) return;
    const lifetime = new AbortController();
    menu.replaceChildren();
    let current = Math.max(0, enabled.indexOf(select.selectedOptions[0]));
    // Selection starts in range and the movement below keeps this array index bounded.
    // eslint-disable-next-line security/detect-object-injection
    const currentOption = () => enabled[current];
    const choose = (option: HTMLOptionElement) => {
        if (lifetime.signal.aborted) return;
        const changed = select.value !== option.value;
        controller.close();
        select.value = option.value;
        if (changed) select.dispatchEvent(new Event('change', { bubbles: true }));
        button.focus({ preventScroll: true });
    };
    const rows = optionRows(dependencies, menu, options, enabled);
    const chooseClick = (event: MouseEvent) => {
        if (!(event.target instanceof Element)) return;
        const row = event.target.closest<HTMLDivElement>('.mq-track-option');
        if (!row) return;
        const option = enabled.find(candidate => rows.get(candidate) === row);
        if (option) choose(option);
    };
    menu.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    const direction = placeMenu(entry);
    const highlight = () => {
        const option = currentOption();
        rows.forEach((row, nativeOption) => { row.classList.toggle('mq-track-current', nativeOption === option); });
        const row = rows.get(option)!;
        button.setAttribute('aria-activedescendant', row.id);
        if (direction === 'left') menu.scrollLeft = Math.min(0, row.offsetLeft);
        else if (direction === 'right') menu.scrollLeft = Math.max(0, row.offsetLeft + row.offsetWidth - menu.clientWidth);
        else menu.scrollTop = Math.max(0, row.offsetTop + row.offsetHeight - menu.clientHeight);
    };
    const move = (key: string) => {
        if (key === 'Home') current = 0;
        else if (key === 'End') current = enabled.length - 1;
        else current = (current + (key === 'ArrowUp' ? -1 : 1) + enabled.length) % enabled.length;
        highlight();
    };
    const unbind = bindMenu(controller, entry, () => choose(currentOption()), chooseClick);
    controller.active = { entry, move, cleanup() { lifetime.abort(); unbind(); } };
    highlight();
}

/**
 * Create the native track-select enhancement controller.
 * @param dependencies - The runtime's DOM helpers.
 * @returns The controller owned by this runtime.
 */
export function createTrackSelects(dependencies: TrackSelectDependencies): TrackSelectController {
    return {
        active: null,
        close(this: TrackSelectController) {
            const active = this.active;
            if (!active) return;
            this.active = null;
            active.cleanup();
            active.entry.menu.hidden = true;
            active.entry.menu.replaceChildren();
            active.entry.button.setAttribute('aria-expanded', 'false');
            active.entry.button.removeAttribute('aria-activedescendant');
        },
        mount(this: TrackSelectController, tracks) { return mountTracks(dependencies, this, tracks); },
        open(this: TrackSelectController, entry) { openMenu(dependencies, this, entry); }
    };
}

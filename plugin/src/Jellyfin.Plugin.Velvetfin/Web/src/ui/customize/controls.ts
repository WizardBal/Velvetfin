import { el } from '../../core/dom';
import { icon } from '../../icons/icons';
import { storageGet, storageSet } from '../../storage/browser-storage';

interface CustomizeSection extends HTMLElement { _refresh?: () => void }
export interface CustomizeControlOwner {
    sectionOpen(key: string, fallback: boolean): boolean;
    sectionIdPrefix?: string;
    onSectionToggle?: (key: string, open: boolean) => void;
}
type ControlChildren = Parameters<typeof el>[2];
type RadioOption<Key> = readonly [Key, string];
let nextCustomizeHint = 0;

/**
 * Read the locally stored expansion state of a Customize section.
 * @param key The section key.
 * @param fallback The default when storage has no value.
 * @returns Whether the section should open expanded.
 */
export function sectionOpen(key: string, fallback: boolean): boolean {
    const value = storageGet('velvetfin:section:' + key);
    return value === null ? fallback : value === '1';
}

/**
 * Build one expandable section with its live summary and existing focus order.
 * @param this The Customize controller.
 * @param key The section's stable key.
 * @param iconName The section icon.
 * @param title The section name.
 * @param summary The live summary text.
 * @param bodyChildren The controls inside the section.
 * @param openByDefault The default expansion state.
 * @returns The new section.
 */
export function customizeSection(this: CustomizeControlOwner, key: string, iconName: string, title: string, summary: () => string,
    bodyChildren: ControlChildren, openByDefault: boolean): CustomizeSection {
    const isOpen = this.sectionOpen(key, openByDefault);
    const bodyId = (this.sectionIdPrefix || 'mqx-sec-') + key;
    const body = el('div', { class: 'mqx-sec-body', id: bodyId, hidden: !isOpen }, bodyChildren);
    const summaryNode = el('span', { class: 'mqx-sec-summary', text: summary() });
    const head = el('button', { type: 'button', class: 'mqx-sec-head', 'aria-expanded': String(isOpen), 'aria-controls': bodyId },
        el('span', { class: 'mqx-sec-icon' }, icon(iconName)),
        el('span', { class: 'mqx-sec-title' }, el('strong', { text: title }), summaryNode),
        el('span', { class: 'mqx-sec-caret' }, icon('down')));
    head.addEventListener('click', () => {
        const now = Boolean(body.hidden);
        body.hidden = !now;
        head.setAttribute('aria-expanded', String(now));
        if (this.onSectionToggle) this.onSectionToggle(key, now);
        else storageSet('velvetfin:section:' + key, now ? '1' : '0');
    });
    const result: CustomizeSection = el('section', { class: 'mqx-sec' }, head, body);
    result._refresh = () => { summaryNode.textContent = summary(); };
    return result;
}

/**
 * Build a switch with its optional linked hint.
 * @param title The switch's name.
 * @param text The optional hint.
 * @param on The current setting.
 * @param onChange The callback for the new setting.
 * @returns The switch row.
 */
export function switchRow(title: string, text: string | null, on: boolean, onChange: (value: boolean) => void): HTMLDivElement {
    const hint = text ? el('span', { id: 'mqx-hint-' + (++nextCustomizeHint), text }) : null;
    const button = el('button', { type: 'button', class: 'mqx-switch', role: 'switch', 'aria-checked': String(on), 'aria-label': title, 'aria-describedby': hint && hint.id });
    button.addEventListener('click', () => {
        const next = button.getAttribute('aria-checked') !== 'true';
        button.setAttribute('aria-checked', String(next));
        onChange(next);
    });
    return el('div', { class: 'mqx-line' }, el('div', { class: 'mqx-line-text' }, el('strong', { text: title }), hint), button);
}

/**
 * Build an exclusive group of native button controls.
 * @param label The group's visible and accessible name.
 * @param options The available keys and labels.
 * @param value The current setting.
 * @param onChange The callback for the selected key.
 * @returns The radio field.
 */
export function customizeSegmented<Key>(label: string, options: readonly RadioOption<Key>[], value: Key | null | undefined,
    onChange: (value: Key) => void): HTMLDivElement {
    const group = el('div', { class: 'mqx-seg', role: 'radiogroup', 'aria-label': label });
    options.forEach(([key, text]) => {
        const button = el('button', { type: 'button', role: 'radio', 'aria-checked': String(key === value), text });
        button.addEventListener('click', () => {
            group.querySelectorAll('button').forEach(choice => { choice.setAttribute('aria-checked', 'false'); });
            button.setAttribute('aria-checked', 'true');
            onChange(key);
        });
        group.append(button);
    });
    return el('div', { class: 'mqx-field' }, el('span', { class: 'mqx-label', text: label }), group);
}

/**
 * Build independently selectable buttons for an existing set of items.
 * @param label The accessible group name.
 * @param items The items and their display names.
 * @param isOn The current selection for an item.
 * @param onToggle The callback for a changed item.
 * @returns The group of selectable chips.
 */
export function chips<Key>(label: string, items: readonly { key: Key; name: string | null | undefined }[], isOn: (key: Key) => boolean,
    onToggle: (key: Key, value: boolean) => void): HTMLDivElement {
    const wrap = el('div', { class: 'mqx-chips', role: 'group', 'aria-label': label });
    items.forEach(item => {
        const chip = el('button', { type: 'button', class: 'mqx-chip', 'aria-pressed': String(isOn(item.key)) }, icon('check'), el('span', { text: item.name }));
        chip.addEventListener('click', () => {
            const next = chip.getAttribute('aria-pressed') !== 'true';
            chip.setAttribute('aria-pressed', String(next));
            onToggle(item.key, next);
        });
        wrap.append(chip);
    });
    return wrap;
}

/**
 * Build a range input and update its visible output on every native input.
 * @param label The range's visible and accessible name.
 * @param min The smallest value.
 * @param max The largest value.
 * @param value The current value.
 * @param unit The output unit.
 * @param onInput The callback for the new numeric value.
 * @returns The range field.
 */
export function slider(label: string, min: number, max: number, value: number, unit: string,
    onInput: (value: number) => void): HTMLDivElement {
    const out = el('output', { text: value + unit });
    const input = el('input', { type: 'range', min: String(min), max: String(max), step: '1', value: String(value), 'aria-label': label });
    input.addEventListener('input', () => {
        out.textContent = input.value + unit;
        onInput(Number(input.value));
    });
    return el('div', { class: 'mqx-field mqx-range' }, el('span', { class: 'mqx-label' }, label, out), input);
}

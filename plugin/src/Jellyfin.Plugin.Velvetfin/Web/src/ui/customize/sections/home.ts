import { el } from '../../../core/dom';
import { icon } from '../../../icons/icons';
import type { FeaturedChoice } from '../../../config/schema';
import type { PinnedRow, PinnedRowKind, PreferenceValues } from '../../../prefs/normalization';
import type { customizeSection, customizeSegmented, switchRow } from '../controls';
import { buildPinnedRowId, createPinnedRowEditor, type PinnedRowTarget } from '../pinned-rows';

interface SectionOwner {
    section: typeof customizeSection;
    sectionOpen: ThisParameterType<typeof customizeSection>['sectionOpen'];
    segmented: typeof customizeSegmented;
    switchRow: typeof switchRow;
}
type HomeDraft = Pick<PreferenceValues, 'hero' | 'home' | 'homeOrientation' | 'motion' | 'homeWatched' | 'sidebar'>;
type FeedDraft = Pick<PreferenceValues, 'rowsOff' | 'rowsOrder' | 'pinnedRows' | 'services'>;
type FeaturedOption = readonly [key: string, label: string];
interface HomeDependencies {
    owner: SectionOwner;
    config: {
        userHomeOptOut: boolean; heroChoices?: readonly FeaturedChoice[] | null;
        heroCollection: string; heroTag: string; heroSource: string;
    };
    featuredChoices: readonly FeaturedChoice[];
    refreshSizeControls(this: void): void;
}
interface FeedDependencies {
    owner: SectionOwner;
    config: { rows: readonly string[]; serviceStyle: string | null };
    names: Readonly<Record<string, string>>;
    descriptions: Readonly<Record<string, string>>;
    signal: AbortSignal;
    isCurrent(this: void): boolean;
    pinTarget(this: void): PinnedRowTarget;
}

const availableFeaturedChoices = ({ config, featuredChoices }: HomeDependencies): readonly FeaturedOption[] => {
    const options = config.heroChoices || featuredChoices;
    return options.filter(choice => choice.key !== 'collection' && choice.key !== 'tag' ||
        !!(choice.key === 'collection' ? config.heroCollection : config.heroTag))
        .map(choice => [choice.key, choice.label + (choice.unwatchedOnly ? ' (unwatched only)' : '')]);
};

const featuredSourceControl = (draft: HomeDraft, deps: HomeDependencies): HTMLLabelElement => {
    const options = availableFeaturedChoices(deps);
    const adminSource = String(deps.config.heroSource || 'random').toLowerCase();
    const source = draft.hero || adminSource;
    const select = el('select', { class: 'mqx-select', 'aria-label': 'Featured titles' },
        options.map(([value, text]) => el('option', { value, text })));
    select.value = options.some(([value]) => value === source) ? source : 'auto';
    select.addEventListener('change', () => { draft.hero = select.value; });
    return el('label', { class: 'mqx-home-choice' }, el('span', { class: 'mqx-label', text: 'Featured titles' }), select);
};

/**
 * Build the Home section for one existing Customize draft.
 * @param draft The panel's mutable preference draft.
 * @param deps The live controls owner and current admin choices.
 * @returns The existing Home disclosure and its controls.
 */
export function createHomeSection(draft: HomeDraft, deps: HomeDependencies) {
    const { owner, config, refreshSizeControls } = deps;
    const home: HTMLElement[] = [];
    if (config.userHomeOptOut) {
        home.push(owner.switchRow('Velvetfin home', 'Off uses the standard Jellyfin home.', draft.home !== 'off', on => {
            draft.home = on ? 'on' : 'off';
            refreshSizeControls();
        }));
    }
    home.push(featuredSourceControl(draft, deps));
    home.push(owner.segmented<HomeDraft['homeOrientation']>('Home card orientation', [['vertical', 'Vertical'], ['horizontal', 'Horizontal']],
        draft.homeOrientation, value => { draft.homeOrientation = value; }));
    home.push(owner.switchRow('Motion', 'Rotate featured titles and slowly zoom the artwork.', draft.motion !== 'off', on => {
        draft.motion = on ? 'on' : 'off';
    }));
    home.push(owner.switchRow('Show watched titles', 'Include already-watched titles in Home discovery feeds.', draft.homeWatched === 'on', on => {
        draft.homeWatched = on ? 'on' : 'off';
    }));
    home.push(owner.switchRow('Desktop sidebar', 'Show a collapsible navigation rail along the side on desktop.', draft.sidebar === 'on', on => {
        draft.sidebar = on ? 'on' : 'off';
    }));
    return owner.section('home', 'home', 'Home', () => 'Featured titles and motion', home, true);
}

const serviceLayouts = [['tiles', 'Tiles'], ['bar', 'Bar'], ['rows', 'Rows']] as const;
type ServiceLayout = (typeof serviceLayouts)[number][0];

const createServiceLayout = (draft: FeedDraft, owner: SectionOwner, style: string): HTMLDivElement => {
    const layout = owner.segmented('Service layout', serviceLayouts, style as ServiceLayout, value => { draft.services = value; });
    layout.classList.add('mqx-feed-layout');
    layout.querySelectorAll<HTMLButtonElement>('[role="radio"]').forEach((button, index) => {
        button.dataset.style = Reflect.get<typeof serviceLayouts, number>(serviceLayouts, index)?.[0];
    });
    return layout;
};

const MAX_PINNED_ROWS = 12;
const PINNED_LABELS: Readonly<Record<PinnedRowKind, string>> = {
    collection: 'Pinned collection',
    playlist: 'Pinned playlist',
    tag: 'Pinned tag'
};

const orderFeedKeys = (available: readonly string[], saved?: readonly string[]): string[] =>
    [...new Set((saved || []).filter(key => available.includes(key)).concat(available))];

const normalizeFeedOrder = (available: readonly string[], next: readonly string[]): string[] =>
    next.length === available.length && next.every((key, i) => key === Reflect.get(available, i)) ? [] : next.slice();

const focusAfterFeedMove = (row: HTMLDivElement, trigger: HTMLButtonElement): void => {
    if (!trigger.disabled) { trigger.focus(); return; }
    const fallback = Array.from(row.querySelectorAll<HTMLButtonElement>('.mqx-feed-btn')).find(btn => !btn.disabled);
    fallback?.focus();
};

const addFeedControls = (row: HTMLDivElement, name: string, onMove: (delta: -1 | 1, trigger: HTMLButtonElement) => void,
    onRemove?: () => void): void => {
    const up = el('button', { type: 'button', class: 'mqx-feed-btn mqx-feed-btn--up', 'data-move': '-1', 'aria-label': 'Move ' + name + ' up' }, icon('down'));
    const down = el('button', { type: 'button', class: 'mqx-feed-btn', 'data-move': '1', 'aria-label': 'Move ' + name + ' down' }, icon('down'));
    up.addEventListener('click', () => { onMove(-1, up); });
    down.addEventListener('click', () => { onMove(1, down); });
    const group = el('div', { class: 'mqx-feed-move' }, up, down);
    if (onRemove) {
        const remove = el('button', { type: 'button', class: 'mqx-feed-btn mqx-feed-remove', 'aria-label': 'Remove pinned row ' + name, title: 'Remove' }, icon('close'));
        remove.addEventListener('click', onRemove);
        group.append(remove);
    }
    row.insertBefore(group, row.querySelector<HTMLButtonElement>('[role="switch"]'));
};

const renderFeedOrder = (feeds: HTMLElement, rowsByKey: Map<string, HTMLDivElement>, keys: readonly string[], serviceLayout?: HTMLElement): void => {
    feeds.textContent = '';
    keys.forEach((key, index) => {
        const row = rowsByKey.get(key)!;
        row.querySelector<HTMLButtonElement>('[data-move="-1"]')!.disabled = index === 0;
        row.querySelector<HTMLButtonElement>('[data-move="1"]')!.disabled = index === keys.length - 1;
        feeds.append(row);
        if (key === 'services' && serviceLayout) feeds.append(serviceLayout);
    });
};

const syncServiceLayout = (layout: HTMLElement | undefined, shown: boolean, activeStyle: string): void => {
    if (!layout) return;
    layout.hidden = !shown;
    layout.querySelectorAll<HTMLButtonElement>('[role="radio"]').forEach(button => {
        button.setAttribute('aria-checked', String(button.dataset.style === activeStyle));
    });
};

const validatePinnedAddition = (draft: FeedDraft, candidate: PinnedRow): string | null => {
    if (draft.pinnedRows.length >= MAX_PINNED_ROWS) return 'You can pin at most ' + MAX_PINNED_ROWS + ' custom rows.';
    const needle = candidate.value.toLowerCase();
    if (draft.pinnedRows.some(existing => existing.kind === candidate.kind && existing.value.toLowerCase() === needle)) {
        return 'This source is already pinned.';
    }
    return null;
};

interface FeedListContext {
    draft: FeedDraft;
    deps: FeedDependencies;
    feeds: HTMLDivElement;
    rowsByKey: Map<string, HTMLDivElement>;
    switches: Array<[string, HTMLButtonElement]>;
    enabled(this: void, key: string): boolean;
    availableKeys(this: void): string[];
    serviceLayout: HTMLDivElement | undefined;
    refresh(this: void): void;
    onMove(this: void, key: string, delta: -1 | 1, trigger: HTMLButtonElement): void;
    onRemovePin(this: void, id: string): void;
}

const populateFeedRows = (ctx: FeedListContext): void => {
    const { draft, deps, feeds, rowsByKey, switches, enabled, availableKeys, serviceLayout, refresh, onMove, onRemovePin } = ctx;
    rowsByKey.clear();
    switches.length = 0;
    const pinnedByKey = new Map(draft.pinnedRows.map(pin => ['pin:' + pin.id, pin]));
    for (const key of availableKeys()) {
        const pin = pinnedByKey.get(key);
        const name = pin ? pin.name : Reflect.get<typeof deps.names, string>(deps.names, key);
        const desc = pin ? Reflect.get<typeof PINNED_LABELS, PinnedRowKind>(PINNED_LABELS, pin.kind) : Reflect.get<typeof deps.descriptions, string>(deps.descriptions, key);
        const row = deps.owner.switchRow(name, desc, enabled(key), on => {
            draft.rowsOff = draft.rowsOff.filter(rowKey => rowKey !== key);
            if (!on) draft.rowsOff.push(key);
            if (key === 'services' && on && (draft.services || deps.config.serviceStyle || 'tiles') === 'off') {
                draft.services = deps.config.serviceStyle === 'bar' || deps.config.serviceStyle === 'rows' ? deps.config.serviceStyle : 'tiles';
            }
            refresh();
        });
        row.dataset.feed = key;
        addFeedControls(row, name, (delta, trigger) => { onMove(key, delta, trigger); }, pin ? () => { onRemovePin(pin.id); } : undefined);
        switches.push([key, row.querySelector<HTMLButtonElement>('[role="switch"]')!]);
        rowsByKey.set(key, row);
    }
    renderFeedOrder(feeds, rowsByKey, orderFeedKeys(availableKeys(), draft.rowsOrder), serviceLayout);
};

/**
 * Build the configured feed switches, per-user move controls, pinned rows, and layout/reset controls.
 * @param draft The panel's mutable preference draft.
 * @param deps The live controls owner, row configuration, names, descriptions and pin target.
 * @returns The disclosure and its refresh, which runs after the panel adds it.
 */
export function createFeedsSection(draft: FeedDraft, deps: FeedDependencies) {
    const { owner, config } = deps;
    const style = () => draft.services || config.serviceStyle || 'tiles';
    const availableKeys = () => config.rows.concat(draft.pinnedRows.map(pin => 'pin:' + pin.id));
    const enabled = (key: string): boolean => !draft.rowsOff.includes(key) && (key !== 'services' || style() !== 'off');
    const feeds = el('div', { class: 'mqx-feeds', role: 'group', 'aria-label': 'Feeds' });
    const rowsByKey = new Map<string, HTMLDivElement>(), switches: Array<[string, HTMLButtonElement]> = [];
    const serviceLayout = config.rows.includes('services') ? createServiceLayout(draft, owner, style()) : undefined;
    const refresh = (): void => {
        switches.forEach(([key, button]) => { button.setAttribute('aria-checked', String(enabled(key))); });
        syncServiceLayout(serviceLayout, enabled('services'), style());
        section._refresh!();
    };
    const syncOrder = () => { renderFeedOrder(feeds, rowsByKey, orderFeedKeys(availableKeys(), draft.rowsOrder), serviceLayout); };
    const onMove = (key: string, delta: -1 | 1, trigger: HTMLButtonElement): void => {
        const avail = availableKeys(), keys = orderFeedKeys(avail, draft.rowsOrder), from = keys.indexOf(key), to = from + delta;
        if (from < 0 || to < 0 || to >= keys.length) return;
        const focused = document.activeElement === trigger;
        keys.splice(to, 0, ...keys.splice(from, 1));
        draft.rowsOrder = normalizeFeedOrder(avail, keys);
        syncOrder(); refresh();
        if (focused) focusAfterFeedMove(rowsByKey.get(key)!, trigger);
    };
    const rebuild = (): void => {
        populateFeedRows({ draft, deps, feeds, rowsByKey, switches, enabled, availableKeys, serviceLayout, refresh, onMove, onRemovePin });
    };
    const onRemovePin = (id: string): void => {
        const key = 'pin:' + id, avail = availableKeys(), remaining = avail.filter(entry => entry !== key);
        draft.pinnedRows = draft.pinnedRows.filter(pin => pin.id !== id);
        draft.rowsOff = draft.rowsOff.filter(entry => entry !== key);
        draft.rowsOrder = normalizeFeedOrder(remaining, orderFeedKeys(avail, draft.rowsOrder).filter(entry => entry !== key));
        rebuild(); refresh();
    };
    const pinEditor = createPinnedRowEditor({
        signal: deps.signal, isCurrent: deps.isCurrent, getTarget: deps.pinTarget,
        onAdd(candidate) {
            const err = validatePinnedAddition(draft, candidate);
            if (err) return err;
            const id = buildPinnedRowId(candidate.kind, candidate.value, new Set(draft.pinnedRows.map(pin => pin.id)));
            draft.pinnedRows.push({ ...candidate, id });
            if (draft.rowsOrder.length) draft.rowsOrder.push('pin:' + id);
            rebuild(); refresh();
            return null;
        }
    });
    const reset = el('button', { type: 'button', class: 'mqx-link', text: 'Reset to defaults', 'aria-label': 'Reset feeds to defaults' });
    reset.addEventListener('click', () => {
        draft.rowsOff = []; draft.rowsOrder = []; draft.pinnedRows = []; draft.services = null;
        pinEditor.close(); rebuild(); refresh();
    });
    const section = owner.section('feeds', 'stack', 'Feeds', () => {
        const all = availableKeys();
        return all.filter(enabled).length + ' of ' + all.length + ' shown';
    }, [feeds, el('div', { class: 'mqx-feed-actions' }, pinEditor.openButton, reset), pinEditor.editor], false);
    rebuild();
    return { section, refresh };
}

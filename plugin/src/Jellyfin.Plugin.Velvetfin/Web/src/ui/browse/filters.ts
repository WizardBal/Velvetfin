import { el } from '../../core/dom';
import { createDeferredJob } from '../../core/scheduler';
import { icon } from '../../icons/icons';
import { emptyFacets, emptyFilters, hasActiveFilters, type FilterFacets } from './filter-query';
import type { BrowseFilters, FilterKey } from './types';

export {
    applyFiltersToQuery, browseStorageKey, canToggleOrder, clearBrowseStorage, clearFilterFacetCache,
    defaultOrderFor, emptyFilters, facetsFromItems, hasActiveFilters, matchesFilters, readFilterFacets,
    sanitizeFilters, type FacetVisibility, type FilterFacets
} from './filter-query';

interface FilterBarOptions {
    fixed?: readonly FilterKey[];
    signal: AbortSignal;
    getFilters(): BrowseFilters;
    onChange(patch: Partial<BrowseFilters> | BrowseFilters): void;
}

interface FilterMenuSpec {
    key: 'genre' | 'year' | 'rating' | 'letter';
    label: string;
    activeLabel: (value: string) => string;
    buildOptions: (facets: FilterFacets, current: string, pick: (value: string) => void) => HTMLElement;
}

interface TriggerEntry {
    wrap: HTMLDivElement;
    button: HTMLButtonElement;
    label: HTMLElement;
    spec: FilterMenuSpec;
}

const DECADES = ['2020s', '2010s', '2000s', '1990s', '1980s'] as const;
const LETTERS = ['#', ...Array.from({ length: 26 }, (_, index) => String.fromCharCode(65 + index))];
const yearLabel = (value: string): string => value === 'classic' ? 'Before 1980' : value;

const buildMenuList = (items: readonly { value: string; text: string }[], current: string, pick: (value: string) => void): HTMLElement => {
    const list = el('div', { class: 'mqh-filter-options', role: 'listbox' });
    items.forEach(({ value, text }) => {
        const option = el('button', {
            type: 'button', class: 'mqh-filter-option', role: 'option', 'aria-selected': String(value === current), text
        });
        option.addEventListener('click', () => { pick(value); });
        list.append(option);
    });
    return list;
};

const buildLetterGrid = (current: string, pick: (value: string) => void): HTMLElement => {
    const wrap = el('div', { class: 'mqh-filter-letters', role: 'listbox', 'aria-label': 'Starting letter' });
    const allBtn = el('button', {
        type: 'button', class: 'mqh-filter-option mqh-filter-letter-all', role: 'option', 'aria-selected': String(!current), text: 'All letters'
    });
    allBtn.addEventListener('click', () => { pick(''); });
    wrap.append(allBtn);
    LETTERS.forEach(letter => {
        const btn = el('button', {
            type: 'button', class: 'mqh-filter-letter', role: 'option', 'aria-selected': String(letter === current), text: letter
        });
        btn.addEventListener('click', () => { pick(current === letter ? '' : letter); });
        wrap.append(btn);
    });
    return wrap;
};

const MENU_SPECS: readonly FilterMenuSpec[] = [
    {
        key: 'genre',
        label: 'Genre',
        activeLabel: value => 'Genre: ' + value,
        buildOptions: (facets, current, pick) => {
            const values = facets.genres.slice();
            if (current && !values.includes(current)) values.unshift(current);
            return buildMenuList([{ value: '', text: 'All genres' }, ...values.map(g => ({ value: g, text: g }))], current, pick);
        }
    },
    {
        key: 'year',
        label: 'Year',
        activeLabel: value => 'Year: ' + yearLabel(value),
        buildOptions: (facets, current, pick) => {
            const items: { value: string; text: string }[] = [
                { value: '', text: 'All years' },
                ...DECADES.map(decade => ({ value: decade, text: decade })),
                { value: 'classic', text: 'Before 1980' }
            ];
            for (const yr of facets.years.slice(0, 30)) items.push({ value: String(yr), text: String(yr) });
            return buildMenuList(items, current, pick);
        }
    },
    {
        key: 'rating',
        label: 'Rating',
        activeLabel: value => 'Rating: ' + value,
        buildOptions: (facets, current, pick) => {
            const values = facets.ratings.slice();
            if (current && !values.includes(current)) values.unshift(current);
            return buildMenuList([{ value: '', text: 'All ratings' }, ...values.map(r => ({ value: r, text: r }))], current, pick);
        }
    },
    {
        key: 'letter',
        label: 'A–Z',
        activeLabel: value => 'Letter: ' + value,
        buildOptions: (_facets, current, pick) => buildLetterGrid(current, pick)
    }
];

const addTogglePills = (bar: HTMLElement, fixed: ReadonlySet<FilterKey>, options: FilterBarOptions, closeMenu: () => void) => {
    const unplayed = !fixed.has('played') ? el('button', { type: 'button', class: 'mqh-filter-pill', 'aria-pressed': 'false', text: 'Unplayed' }) : null;
    const played = !fixed.has('played') ? el('button', { type: 'button', class: 'mqh-filter-pill', 'aria-pressed': 'false', text: 'Played' }) : null;
    const favorites = !fixed.has('favorite') ? el('button', { type: 'button', class: 'mqh-filter-pill', 'aria-pressed': 'false', text: 'Favorites' }) : null;
    unplayed?.addEventListener('click', () => {
        closeMenu();
        options.onChange({ played: options.getFilters().played === 'unplayed' ? '' : 'unplayed' });
    });
    played?.addEventListener('click', () => {
        closeMenu();
        options.onChange({ played: options.getFilters().played === 'played' ? '' : 'played' });
    });
    favorites?.addEventListener('click', () => {
        closeMenu();
        options.onChange({ favorite: !options.getFilters().favorite });
    });
    if (unplayed) bar.append(unplayed);
    if (played) bar.append(played);
    if (favorites) bar.append(favorites);
    return { unplayed, played, favorites };
};

const syncMenuTriggers = (triggers: ReadonlyMap<FilterMenuSpec['key'], TriggerEntry>, current: BrowseFilters, facets: FilterFacets): void => {
    for (const [key, entry] of triggers) {
        const value = Reflect.get<BrowseFilters, FilterMenuSpec['key']>(current, key);
        const active = Boolean(value);
        entry.label.textContent = active ? entry.spec.activeLabel(value) : entry.spec.label;
        entry.button.classList.toggle('is-active', active);
        entry.button.setAttribute('aria-pressed', String(active));
        if (key === 'genre') entry.button.hidden = !active && facets.genres.length === 0 && facets.years.length > 0;
        if (key === 'rating') entry.button.hidden = !active && facets.ratings.length === 0;
    }
};

const bindMenuDismiss = (signal: AbortSignal, popover: HTMLElement, triggers: ReadonlyMap<FilterMenuSpec['key'], TriggerEntry>,
    getOpen: () => FilterMenuSpec['key'] | null, closeMenu: (restoreFocus?: boolean) => void): void => {
    const onDocDown = (event: Event): void => {
        if (!getOpen()) return;
        const target = event.target as Node | null;
        if (target && (popover.contains(target) || Array.from(triggers.values()).some(entry => entry.button.contains(target)))) return;
        closeMenu();
    };
    const onDocKey = (event: KeyboardEvent): void => {
        if (getOpen() && event.key === 'Escape') {
            event.stopPropagation();
            closeMenu(true);
        }
    };
    document.addEventListener('pointerdown', onDocDown, true);
    document.addEventListener('keydown', onDocKey, true);
    signal.addEventListener('abort', () => {
        closeMenu();
        document.removeEventListener('pointerdown', onDocDown, true);
        document.removeEventListener('keydown', onDocKey, true);
    }, { once: true });
};

const addMenuPills = (bar: HTMLElement, fixed: ReadonlySet<FilterKey>, openMenu: (spec: FilterMenuSpec, wrap: HTMLDivElement, button: HTMLButtonElement) => void) => {
    const triggers = new Map<FilterMenuSpec['key'], TriggerEntry>();
    for (const spec of MENU_SPECS) {
        if (fixed.has(spec.key)) continue;
        const wrap = el('div', { class: 'mqh-filter-item' });
        const label = el('span', { class: 'mqh-filter-pill-label', text: spec.label });
        const button = el('button', {
            type: 'button', class: 'mqh-filter-pill mqh-filter-pill--menu', 'aria-haspopup': 'listbox', 'aria-expanded': 'false'
        }, label, icon('down'));
        button.addEventListener('click', () => openMenu(spec, wrap, button));
        wrap.append(button);
        bar.append(wrap);
        triggers.set(spec.key, { wrap, button, label, spec });
    }
    return triggers;
};

const addQuickFilter = (bar: HTMLElement, fixed: ReadonlySet<FilterKey>, options: FilterBarOptions, closeMenu: () => void) => {
    if (fixed.has('query')) return null;
    const input = el('input', {
        type: 'search', class: 'mqh-filter-input', placeholder: 'Filter titles\u2026',
        'aria-label': 'Filter titles in this list', autocomplete: 'off', spellcheck: 'false'
    });
    let debounce: ReturnType<typeof createDeferredJob> | null = null;
    const cancelDebounce = (): void => { debounce?.finish(); debounce = null; };
    const flush = (): void => {
        cancelDebounce();
        const next = input.value.trim().slice(0, 120);
        if (next !== options.getFilters().query) options.onChange({ query: next });
    };
    input.addEventListener('input', () => {
        closeMenu();
        cancelDebounce();
        if (!options.signal.aborted) {
            debounce = createDeferredJob(options.signal);
            debounce.schedule(220, flush);
        }
    });
    input.addEventListener('keydown', event => {
        if (event.key === 'Enter') flush();
        else if (event.key === 'Escape' && input.value) {
            event.stopPropagation();
            input.value = '';
            flush();
        }
    });
    bar.append(el('label', { class: 'mqh-filter-search' }, input));
    return {
        reset() { cancelDebounce(); input.value = ''; },
        sync(query: string) { if (document.activeElement !== input && input.value !== query) input.value = query; }
    };
};

/**
 * Build the separated filter bar with 1-click toggles and focused dropdown menus.
 * @param options Fixed-filter exclusions, view abort signal, and state callbacks.
 * @returns The mounted filter bar, a facet updater, and a control state sync callback.
 */
export function buildFilterBar(options: FilterBarOptions) {
    const fixed = new Set<FilterKey>(options.fixed || []);
    const bar = el('div', { class: 'mqh-browse-filters', role: 'group', 'aria-label': 'Filters' });
    let facets = emptyFacets(), openKey: FilterMenuSpec['key'] | null = null;
    const popover = el('div', { class: 'mqh-filter-popover', hidden: true });
    let triggers = new Map<FilterMenuSpec['key'], TriggerEntry>();

    const closeMenu = (restoreFocus = false): void => {
        if (!openKey) return;
        const active = triggers.get(openKey)!;
        openKey = null;
        popover.hidden = true;
        popover.textContent = '';
        popover.classList.remove('mqh-filter-popover--end');
        active.button.setAttribute('aria-expanded', 'false');
        if (restoreFocus && active.button.isConnected) active.button.focus();
    };

    const toggles = addTogglePills(bar, fixed, options, closeMenu);
    const openMenu = (spec: FilterMenuSpec, wrap: HTMLDivElement, button: HTMLButtonElement): void => {
        const wasOpen = openKey === spec.key;
        closeMenu();
        if (wasOpen) return;
        openKey = spec.key;
        button.setAttribute('aria-expanded', 'true');
        const current = Reflect.get<BrowseFilters, FilterMenuSpec['key']>(options.getFilters(), spec.key);
        popover.textContent = '';
        popover.append(spec.buildOptions(facets, current, value => {
            closeMenu(true);
            options.onChange({ [spec.key]: value });
        }));
        popover.classList.remove('mqh-filter-popover--end');
        popover.hidden = false;
        wrap.append(popover);
        const rect = popover.getBoundingClientRect();
        const rtl = getComputedStyle(popover).direction === 'rtl';
        popover.classList.toggle('mqh-filter-popover--end', rect.width > 0 && (rtl ? rect.left < 8 : rect.right > window.innerWidth - 8));
    };
    triggers = addMenuPills(bar, fixed, openMenu);
    const quickFilter = addQuickFilter(bar, fixed, options, closeMenu);
    const clear = el('button', { type: 'button', class: 'mqh-filter-clear', hidden: true, text: 'Clear' });
    clear.addEventListener('click', () => { quickFilter?.reset(); closeMenu(); options.onChange(emptyFilters()); });
    bar.append(clear);

    const sync = (): void => {
        const current = options.getFilters();
        toggles.unplayed?.setAttribute('aria-pressed', String(current.played === 'unplayed'));
        toggles.played?.setAttribute('aria-pressed', String(current.played === 'played'));
        toggles.favorites?.setAttribute('aria-pressed', String(current.favorite));
        syncMenuTriggers(triggers, current, facets);
        quickFilter?.sync(current.query);
        clear.hidden = !hasActiveFilters(current);
    };

    bindMenuDismiss(options.signal, popover, triggers, () => openKey, closeMenu);
    sync();
    return { node: bar, sync, setFacets(next: FilterFacets) { facets = next; sync(); } };
}

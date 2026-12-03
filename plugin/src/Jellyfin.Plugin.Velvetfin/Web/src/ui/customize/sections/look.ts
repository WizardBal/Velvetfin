import { el } from '../../../core/dom';
import { SETTINGS_SCHEMA, type SettingRange } from '../../../config/schema';
import type { PreferenceValues } from '../../../prefs/normalization';
import type { customizeSection, customizeSegmented, slider, switchRow } from '../controls';
import { LOOK_MOODS, type LookMood } from './look-presets';

interface LookValues { accent: string; background: string; play: string; radius: number; blur: number }
type LookDraft = Pick<PreferenceValues, 'theme'> & { look: Partial<LookValues> | null };
type Accent = readonly [label: string, hex: string];
interface Dependencies {
    owner: {
        section: typeof customizeSection; sectionOpen: ThisParameterType<typeof customizeSection>['sectionOpen'];
        segmented: typeof customizeSegmented; slider: typeof slider; switchRow: typeof switchRow;
    };
    config: {
        userThemeOptOut: boolean; userLook: boolean; look: LookValues;
        ranges?: { cornerRadius?: SettingRange | null; glassBlur?: SettingRange | null } | null;
    };
    prefs: { apply(): void };
    accents: readonly Accent[];
    backgrounds: Readonly<Record<string, { name: string }>>;
    refreshSizeControls(this: void): void;
    saveReset(this: void): void;
}

const currentLook = (draft: LookDraft, deps: Dependencies): LookValues =>
    Object.assign({}, deps.config.look, draft.look || {});

const accentControl = (draft: LookDraft, deps: Dependencies, set: (patch: Partial<LookValues>) => void) => {
    const swatches = el('div', { class: 'mqx-swatches', role: 'radiogroup', 'aria-label': 'Accent colour' });
    const custom = el('input', { type: 'color', class: 'mqx-color', value: currentLook(draft, deps).accent, 'aria-label': 'Custom accent colour' });
    const paint = (): void => {
        const accent = currentLook(draft, deps).accent.toLowerCase();
        swatches.querySelectorAll<HTMLButtonElement>('.mqx-swatch').forEach(swatch => {
            swatch.setAttribute('aria-checked', String(swatch.dataset.hex === accent));
        });
        custom.value = accent;
    };
    for (const [label, hex] of deps.accents) {
        const style = { background: hex };
        const swatch = el('button', { type: 'button', class: 'mqx-swatch', role: 'radio', 'data-hex': hex,
            title: label, 'aria-label': label, style });
        swatch.addEventListener('click', () => { set({ accent: hex }); paint(); });
        swatches.append(swatch);
    }
    custom.addEventListener('input', () => { set({ accent: custom.value }); paint(); });
    swatches.append(custom);
    return { control: el('div', { class: 'mqx-field' }, el('span', { class: 'mqx-label', text: 'Accent colour' }), swatches), paint };
};

const syncSegmented = (field: HTMLElement, options: ReadonlyArray<readonly [string, string]>, value: string): void => {
    const selected = options.findIndex(([key]) => key === value);
    field.querySelectorAll('button').forEach((button, index) => {
        button.setAttribute('aria-checked', String(index === selected));
    });
};

const syncSlider = (field: HTMLElement, value: number, unit: string): void => {
    const input = field.querySelector('input');
    const out = field.querySelector('output');
    if (input) input.value = String(value);
    if (out) out.textContent = value + unit;
};

const moodControl = (draft: LookDraft, deps: Dependencies, applyMood: (values: LookValues) => void) => {
    const group = el('div', { class: 'mqx-moods', role: 'radiogroup', 'aria-label': 'Mood' });
    const entries: Array<{ button: HTMLButtonElement; mood: LookMood }> = [];
    const paintMoods = (): void => {
        const cur = currentLook(draft, deps);
        const accent = cur.accent.toLowerCase();
        entries.forEach(({ button, mood }) => {
            const match = mood.accent === accent && mood.background === cur.background &&
                mood.play === cur.play && mood.radius === cur.radius && mood.blur === cur.blur;
            button.setAttribute('aria-checked', String(match));
        });
    };
    for (const mood of LOOK_MOODS) {
        const style = { background: mood.accent };
        const button = el('button', { type: 'button', class: 'mqx-mood', role: 'radio', 'data-mood': mood.key },
            el('span', { class: 'mqx-mood-dot', style }),
            el('span', { text: mood.label }));
        button.addEventListener('click', () => {
            applyMood({ accent: mood.accent, background: mood.background, play: mood.play, radius: mood.radius, blur: mood.blur });
        });
        entries.push({ button, mood });
        group.append(button);
    }
    return { control: el('div', { class: 'mqx-field' }, el('span', { class: 'mqx-label', text: 'Mood' }), group), paintMoods };
};

const appearanceControls = (draft: LookDraft, deps: Dependencies, preview: () => void): HTMLElement[] => {
    const { owner, backgrounds, config, saveReset } = deps;
    let paintMoods = (): void => { /* Bound after controls initialize below. */ };
    const set = (patch: Partial<LookValues>): void => {
        draft.look = Object.assign({}, draft.look || {}, patch);
        paintMoods();
        preview();
    };
    const { control, paint } = accentControl(draft, deps, set);
    const backgroundChoices = Object.entries(backgrounds).map(([key, value]) => [key, value.name] as const);
    const playChoices = [['white', 'White'], ['accent', 'Accent']] as const;
    const background = owner.segmented('Background', backgroundChoices, currentLook(draft, deps).background, value => { set({ background: value }); });
    const play = owner.segmented('Play button', playChoices, currentLook(draft, deps).play, value => { set({ play: value }); });
    const cornerRange = config.ranges?.cornerRadius || SETTINGS_SCHEMA.ranges.cornerRadius;
    const blurRange = config.ranges?.glassBlur || SETTINGS_SCHEMA.ranges.glassBlur;
    const corners = owner.slider('Card corners', cornerRange.min, cornerRange.max,
        currentLook(draft, deps).radius, 'px', value => { set({ radius: value }); });
    const blur = owner.slider('Glass blur', blurRange.min, blurRange.max,
        currentLook(draft, deps).blur, 'px', value => { set({ blur: value }); });
    const mood = moodControl(draft, deps, values => {
        draft.look = Object.assign({}, draft.look || {}, values);
        paint();
        syncSegmented(background, backgroundChoices, values.background);
        syncSegmented(play, playChoices, values.play);
        syncSlider(corners, values.radius, 'px');
        syncSlider(blur, values.blur, 'px');
        paintMoods();
        preview();
    });
    paintMoods = mood.paintMoods;
    const reset = el('button', { type: 'button', class: 'mqx-link', text: 'Reset look to default' });
    reset.addEventListener('click', () => {
        draft.look = null;
        preview();
        // Validate an open service draft through the panel's existing Done flow.
        saveReset();
    });
    paint();
    paintMoods();
    return [mood.control, control, background, play, corners, blur, reset];
};

const lookSummary = (draft: LookDraft, deps: Dependencies): string => {
    if (draft.theme === 'off') return 'Standard Jellyfin';
    const accent = (draft.look && draft.look.accent) || deps.config.look.accent;
    const preset = deps.accents.find(([, hex]) => hex === String(accent).toLowerCase());
    return (preset ? preset[0] : 'Custom colour') + (draft.look ? '' : ' (default)');
};

/**
 * Build the existing Look disclosure and connect preview and reset to its panel.
 * @param draft The panel's mutable preference draft.
 * @param deps The live owners, appearance choices and panel callbacks.
 * @returns The disclosure containing this draft's appearance controls.
 */
export function createLookSection(draft: LookDraft, deps: Dependencies) {
    const { owner, config, prefs, refreshSizeControls } = deps;
    const controls: HTMLElement[] = [];
    if (config.userThemeOptOut) {
        controls.push(owner.switchRow('Velvetfin look', 'Off uses Jellyfin’s standard colours.', draft.theme !== 'off', on => {
            draft.theme = on ? 'on' : 'off';
            prefs.apply();
            refreshSizeControls();
        }));
    }
    const preview = (): void => { prefs.apply(); section._refresh!(); };
    if (config.userLook) controls.push(...appearanceControls(draft, deps, preview));
    const section = owner.section('look', 'palette', 'Look', () => lookSummary(draft, deps), controls, false);
    return section;
}

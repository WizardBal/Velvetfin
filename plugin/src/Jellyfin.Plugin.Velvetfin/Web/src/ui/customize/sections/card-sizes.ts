import type { PreferenceValues } from '../../../prefs/normalization';
import type { customizeSection, customizeSegmented } from '../controls';

type SizeDraft = Pick<PreferenceValues, 'cardSizes' | 'home' | 'theme'>;
type CardSizes = SizeDraft['cardSizes'];
type SizeKey = keyof CardSizes;
type Size = NonNullable<CardSizes[SizeKey]>;
interface Dependencies {
    owner: { section: typeof customizeSection; sectionOpen: ThisParameterType<typeof customizeSection>['sectionOpen']; segmented: typeof customizeSegmented };
    config: { home: boolean; theme: boolean; userHomeOptOut: boolean; userThemeOptOut: boolean };
}

const sizes = [['small', 'Small'], ['medium', 'Medium'], ['large', 'Large'], ['x-large', 'X-Large']] as const;
const categories = [
    ['home', 'Home cards'], ['browse', 'Browse and See all cards'], ['library', 'Library cards'],
    ['seasons', 'Season cards'], ['episodes', 'Episode cards'], ['details', 'Details cards']
] as const;

/**
 * Build the size controls for all supported surfaces in their current order.
 * @param draft The panel's mutable preference draft.
 * @param deps The live controls owner and feature flags.
 * @returns The disclosure and a refresh for Home, Look and TV visibility.
 */
export function createCardSizesSection(draft: SizeDraft, deps: Dependencies) {
    const { owner, config } = deps;
    const fields = categories.map(([key, label]) => {
        const selected = Reflect.get<CardSizes, SizeKey>(draft.cardSizes, key) || 'medium';
        const control = owner.segmented<Size>(label, sizes, selected, value => {
            if (value === 'medium') Reflect.deleteProperty(draft.cardSizes, key);
            else Reflect.set(draft.cardSizes, key, value);
            section._refresh!();
        });
        return { control, home: key === 'home' || key === 'browse' };
    });
    const section = owner.section('card-sizes', 'tune', 'Card sizes', () => {
        const count = Object.keys(draft.cardSizes).length;
        if (!count) return 'Default sizes';
        return count + (count === 1 ? ' size changed' : ' sizes changed');
    }, fields.map(field => field.control), false);
    const refresh = (): void => {
        const tv = document.documentElement.classList.contains('layout-tv');
        const homeEnabled = config.home && !(config.userHomeOptOut && draft.home === 'off');
        const themeEnabled = config.theme && !(config.userThemeOptOut && draft.theme === 'off');
        fields.forEach(({ control, home }) => { control.hidden = tv || !(home ? homeEnabled : themeEnabled); });
        section.hidden = tv || !fields.some(({ control }) => !control.hidden);
    };
    return { section, refresh };
}

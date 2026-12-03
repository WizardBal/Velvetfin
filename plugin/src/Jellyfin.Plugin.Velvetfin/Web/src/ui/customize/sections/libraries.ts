import { el } from '../../../core/dom';
import { norm } from '../../../data/collections';
import type { PreferenceValues } from '../../../prefs/normalization';
import type { chips, customizeSection, customizeSegmented, switchRow } from '../controls';

type LibraryDraft = Pick<PreferenceValues, 'libsHidden' | 'infiniteScroll' | 'libraryBrowse' | 'cardTitles' | 'cardBadges' | 'artFit'>;
interface LibraryView { Id: Parameters<typeof norm>[0]; Name?: string | null }
interface Dependencies {
    owner: {
        section: typeof customizeSection; sectionOpen: ThisParameterType<typeof customizeSection>['sectionOpen'];
        chips: typeof chips; segmented: typeof customizeSegmented; switchRow: typeof switchRow;
    };
    views: readonly LibraryView[];
    settings: { defaultHidden: readonly string[] | null };
    feedLibraries: boolean;
    markEdited(this: void): void;
}

/**
 * Build the library browsing switches and feed visibility choices for one Customize draft.
 * @param draft The panel's mutable preference draft.
 * @param deps The live controls owner, visible library list and default settings.
 * @returns The existing library disclosure and its controls.
 */
export function createLibrariesSection(draft: LibraryDraft, deps: Dependencies) {
    const { owner, views, settings, feedLibraries, markEdited } = deps;
    const hiddenNow = (): string[] => (draft.libsHidden || settings.defaultHidden || []).map(norm);
    const controls: HTMLElement[] = [
        owner.switchRow('Velvetfin libraries', 'Use Velvetfin\u2019s grid, sort and filter controls on video library pages. Off uses classic Jellyfin.', draft.libraryBrowse !== 'off', on => {
            draft.libraryBrowse = on ? 'on' : 'off';
            section._refresh!();
        }),
        owner.switchRow('Infinite scroll', 'Load more titles automatically as you scroll. Off shows page buttons instead.', draft.infiniteScroll !== 'off', on => {
            draft.infiniteScroll = on ? 'on' : 'off';
            section._refresh!();
        }),
        owner.segmented<LibraryDraft['cardTitles']>('Card titles', [['off', 'Off'], ['browse', 'Libraries & Browse'], ['all', 'Everywhere']], draft.cardTitles, value => {
            draft.cardTitles = value;
            section._refresh!();
        }),
        owner.segmented<LibraryDraft['artFit']>('Artwork fit', [['cover', 'Fill frame'], ['contain', 'Fit full']], draft.artFit, value => {
            draft.artFit = value;
            section._refresh!();
        }),
        owner.switchRow('Watched badges', 'Show watched checkmarks and unwatched episode counts on cards.', draft.cardBadges !== 'off', on => {
            draft.cardBadges = on ? 'on' : 'off';
            section._refresh!();
        })
    ];
    if (feedLibraries && views.length) {
        const libraryChips = owner.chips('Libraries', views.map(view => ({ key: norm(view.Id), name: view.Name })),
            key => !hiddenNow().includes(key), (key, on) => {
                markEdited();
                const hidden = hiddenNow().filter(id => id !== key);
                if (!on) hidden.push(key);
                draft.libsHidden = hidden;
                section._refresh!();
            });
        const reset = el('button', { type: 'button', class: 'mqx-link', text: 'Reset to default' });
        reset.addEventListener('click', () => {
            draft.libsHidden = null;
            const hidden = (settings.defaultHidden || []).map(norm);
            libraryChips.querySelectorAll('.mqx-chip').forEach((chip, index) => {
                const view = Reflect.get<typeof views, number>(views, index);
                chip.setAttribute('aria-pressed', String(!hidden.includes(norm(view.Id))));
            });
            section._refresh!();
        });
        controls.push(el('p', { class: 'mqx-hint', text: 'Turned-off libraries leave every feed except Your Libraries.' }), libraryChips, reset);
    }
    const section = owner.section('libraries', 'stack', 'Libraries', () => {
        if (feedLibraries && views.length) {
            const hidden = hiddenNow();
            const shown = views.filter(view => !hidden.includes(norm(view.Id))).length;
            return shown + ' of ' + views.length + ' in your feeds';
        }
        return (draft.libraryBrowse === 'off' ? 'Classic libraries' : 'Velvetfin libraries') +
            ' · ' + (draft.infiniteScroll === 'off' ? 'Pages' : 'Infinite scroll');
    }, controls, false);
    return section;
}

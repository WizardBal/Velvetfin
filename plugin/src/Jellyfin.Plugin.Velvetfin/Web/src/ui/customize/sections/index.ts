import { createCardSizesSection } from './card-sizes';
import { createFeedsSection, createHomeSection } from './home';
import { createLibrariesSection } from './libraries';
import { createLookSection } from './look';
import { createServiceEditor } from '../service-editor';
import type { PreferenceValues } from '../../../prefs/normalization';

type SectionDependencies<Factory> = Factory extends (draft: never, deps: infer Dependencies) => unknown ? Dependencies : never;
type HomeDeps = SectionDependencies<typeof createHomeSection>;
type FeedDeps = SectionDependencies<typeof createFeedsSection>;
type SizesDeps = SectionDependencies<typeof createCardSizesSection>;
type LibrariesDeps = SectionDependencies<typeof createLibrariesSection>;
type LookDeps = SectionDependencies<typeof createLookSection>;
type ServicesDeps = SectionDependencies<typeof createServiceEditor>;

export type CustomizeSectionOwner = HomeDeps['owner'] & SizesDeps['owner'] & LibrariesDeps['owner'] & LookDeps['owner'] & ServicesDeps['owner'];
export type CustomizeViews = LibrariesDeps['views'];

export interface CustomizeSectionOptions {
    config: HomeDeps['config'] & FeedDeps['config'] & SizesDeps['config'] & LookDeps['config'];
    featuredChoices: HomeDeps['featuredChoices'];
    rowNames: FeedDeps['names'];
    rowDescriptions: FeedDeps['descriptions'];
    services: ServicesDeps['services'];
    builtins(this: void): ServicesDeps['builtins'];
    validation: ServicesDeps['validation'];
    settings: LibrariesDeps['settings'];
    prefs: LookDeps['prefs'];
    accents: LookDeps['accents'];
    backgrounds: LookDeps['backgrounds'];
}
interface Dependencies extends CustomizeSectionOptions {
    owner: CustomizeSectionOwner;
    views: CustomizeViews;
    signal: AbortSignal;
    isCurrent(this: void): boolean;
    pinTarget?: FeedDeps['pinTarget'];
    saveReset(this: void): void;
}

/**
 * Assemble the mounted panel's disclosures in the existing order.
 * @param draft The panel's mutable preference draft.
 * @param deps The live controls and preference owners.
 * @returns The ordered sections and state used by Done.
 */
export function createCustomizeSections(draft: PreferenceValues, deps: Dependencies) {
    const { owner, config, views, isCurrent, saveReset, settings, services, validation, builtins, prefs, featuredChoices, rowNames, rowDescriptions } = deps;
    const sections: HTMLElement[] = [];
    let librariesEdited = false;
    let prepareServiceChanges = (): boolean => true;
    const refreshSizeControls = (): void => { cardSizesSection.refresh(); };
    if (config.home) {
        sections.push(createHomeSection(draft, { owner, config, featuredChoices, refreshSizeControls }));
        const feedSection = createFeedsSection(draft, {
            owner, config, names: rowNames, descriptions: rowDescriptions,
            signal: deps.signal, isCurrent,
            pinTarget: deps.pinTarget || (() => ({ client: null, uid: '' }))
        });
        sections.push(feedSection.section);
        feedSection.refresh();
    }
    if (config.home && config.rows.includes('services')) {
        const serviceEditor = createServiceEditor(draft, { owner, isCurrent, services, signal: deps.signal, builtins: builtins(), validation });
        sections.push(serviceEditor.section);
        serviceEditor.render();
        prepareServiceChanges = serviceEditor.prepareChanges;
    }
    if ((config.home && views.length) || config.theme) {
        sections.push(createLibrariesSection(draft, { owner, views, settings, feedLibraries: config.home && views.length > 0, markEdited() { librariesEdited = true; } }));
    }
    const cardSizesSection = createCardSizesSection(draft, { owner, config });
    refreshSizeControls();
    sections.push(cardSizesSection.section);
    if (config.theme && (config.userThemeOptOut || config.userLook)) {
        const { accents, backgrounds } = deps;
        sections.push(createLookSection(draft, { owner, config, prefs, accents, backgrounds, refreshSizeControls, saveReset }));
    }
    return { sections, prepareServiceChanges, librariesEdited: () => librariesEdited };
}

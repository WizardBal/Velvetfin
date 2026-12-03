'use strict';

import { ROW_NAMES, ROW_DESCRIPTIONS } from './config/home-choices';
import { SETTINGS_SCHEMA } from './config/schema';
import { ICON_CLOSE, ICON_DOWN, ICON_HOME, ICON_PALETTE, ICON_STACK, provideIcons } from './icons/chunk-icons';
import { CARD_SIZE_KEYS } from './prefs/card-sizes';
import { createCustomizeController } from './ui/customize/controller';
import { sectionOpen, customizeSection, switchRow, customizeSegmented, chips, slider } from './ui/customize/controls';
import { createResetReopen } from './ui/customize/reset-reopen';
import { ACCENTS, CUSTOMIZE_BACKGROUNDS } from './ui/customize/sections/look-presets';

type ControllerDependencies<Actor, PreferenceScope> = Parameters<typeof createCustomizeController<Actor, PreferenceScope>>[0];
type ChunkDependencies<Actor, PreferenceScope> = Omit<ControllerDependencies<Actor, PreferenceScope>,
    'featuredChoices' | 'rowNames' | 'rowDescriptions' | 'sizeKeys' | 'accents' | 'backgrounds'>;

/**
 * Assemble the deferred Customize panel controller and UI helpers using live owners passed from the main runtime.
 * @param deps Shared account, preference, service, and view owners from `velvetfin.js`.
 * @returns The mounted Customize panel methods and control builders.
 */
function createCustomizeChunk<Actor, PreferenceScope>(deps: ChunkDependencies<Actor, PreferenceScope>) {
    const { show, showPending } = createCustomizeController({
        ...deps,
        featuredChoices: SETTINGS_SCHEMA.heroChoices,
        rowNames: ROW_NAMES,
        rowDescriptions: ROW_DESCRIPTIONS,
        sizeKeys: CARD_SIZE_KEYS,
        accents: ACCENTS,
        backgrounds: CUSTOMIZE_BACKGROUNDS
    });
    return {
        show,
        showPending,
        sectionOpen,
        section: customizeSection,
        switchRow,
        segmented: customizeSegmented,
        chips,
        slider,
        _createResetReopen: createResetReopen
    };
}

/** Register the Customize chunk factory for on-demand and preloaded execution. */
function startCustomizeChunk(): void {
    provideIcons([ICON_HOME, ICON_STACK, ICON_PALETTE, ICON_CLOSE, ICON_DOWN]);
    window.__velvetfinChunks = window.__velvetfinChunks || {};
    window.__velvetfinChunks.customize = createCustomizeChunk;
}

startCustomizeChunk();

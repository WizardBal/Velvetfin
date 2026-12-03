import type { readRuntimeConfig } from '../config/config';
import { SETTINGS_SCHEMA } from '../config/schema';
import type { SessionLifetime } from '../session/lifetime';
import { appearanceStamp, appearanceTokens } from '../theme/appearance';
import { CARD_SIZE_FACTORS, CARD_SIZE_KEYS } from './card-sizes';
import { createPreferenceController } from './controller';
import { createPrivateSettings } from './private-settings';

type Preferences = Parameters<typeof createPreferenceController>[0];
type PreferenceRuntimeDependencies = Pick<Preferences, 'api' | 'userId' | 'themeGate' | 'reducedMotion' |
    'cleanServiceGroups' | 'serviceChoices' | 'refreshDetails' | 'refreshLibrary'> & {
        config: ReturnType<typeof readRuntimeConfig>;
        sessionLifetime: SessionLifetime;
    };

/**
 * Install personal preferences, their native storage listener and private server settings.
 * @param deps The live actor, appearance and service collaborators.
 * @returns The same preference and settings owners used by all runtime surfaces.
 */
export function createPreferenceRuntime(deps: PreferenceRuntimeDependencies) {
    const { api, userId, config, themeGate, reducedMotion, cleanServiceGroups, serviceChoices, refreshDetails, refreshLibrary } = deps;
    const { prefs, Look, applyCardSizes, applySignedOutTheme, onStorage } = createPreferenceController({
        api, userId, sessionLifetime: deps.sessionLifetime, config, themeGate, reducedMotion, settings: function () { return settings; },
        cardSizeKeys: CARD_SIZE_KEYS, cardSizeFactors: CARD_SIZE_FACTORS,
        getHeroChoices: function () { return config.heroChoices || SETTINGS_SCHEMA.heroChoices; },
        cleanServiceGroups, serviceChoices,
        tokens: function (look) { return appearanceTokens(look, config); },
        appearanceStamp: function () { return appearanceStamp(config); },
        refreshDetails, refreshLibrary,
        // Jellyfin Web already relies on native promises for settings reads.
        initialSave: function () { return Promise.resolve(); }
    });
    window.addEventListener('storage', onStorage);
    const settings = createPrivateSettings(prefs, config, deps.sessionLifetime);
    return { prefs, Look, applyCardSizes, applySignedOutTheme, settings };
}

import { createPreferenceAppearanceEffects } from './appearance-effects';
import { createPreferenceNormalization } from './normalization';
import { createPreferenceOwner } from './owner';
import { createPreferencePersistence } from './persistence';

type Effects = Parameters<typeof createPreferenceAppearanceEffects>[0];
type Normalization = Parameters<typeof createPreferenceNormalization>[0];
type Owner = Parameters<typeof createPreferenceOwner>[0];
type Persistence = Parameters<typeof createPreferencePersistence>[0];
type PersistenceOwner = ThisParameterType<ReturnType<typeof createPreferencePersistence>['load']>;
type AppearanceOwner = ReturnType<Effects['prefs']>;
type IdentityOwner = ThisParameterType<ReturnType<typeof createPreferenceOwner>['scope']>;
type AppearanceEffects = Omit<ReturnType<typeof createPreferenceAppearanceEffects>, 'onStorage'> & { onStorage(this: void, event: StorageEvent): void };

interface PreferenceDependencies {
    api: Owner['api'];
    userId: Effects['userId'];
    sessionLifetime: PersistenceOwner['sessionLifetime'];
    config: Owner['config'] & Effects['config'];
    themeGate: Effects['themeGate'];
    reducedMotion: Effects['reducedMotion'];
    settings: Owner['settings'];
    cardSizeKeys: Normalization['cardSizeKeys'];
    cardSizeFactors: Normalization['cardSizeFactors'];
    getHeroChoices: Normalization['getHeroChoices'];
    cleanServiceGroups: Normalization['cleanServiceGroups'];
    serviceChoices: Persistence['serviceChoices'];
    tokens: Effects['tokens'];
    appearanceStamp(this: void): ReturnType<Persistence['appearanceStamp']>;
    refreshDetails: Effects['refreshDetails'];
    refreshLibrary: Effects['refreshLibrary'];
    initialSave(this: void): PersistenceOwner['saving'];
}

/**
 * Assemble one live preference owner and expose its display and storage effects.
 * @param deps The runtime's existing native actor, settings, and appearance dependencies.
 * @returns The mutable preference owner and its existing runtime effects.
 */
export function createPreferenceController(deps: PreferenceDependencies) {
    const { api, userId, config, themeGate, reducedMotion, settings, cardSizeKeys, cardSizeFactors, getHeroChoices,
        cleanServiceGroups, serviceChoices, tokens, appearanceStamp, refreshDetails, refreshLibrary, initialSave } = deps;
    const normalization = createPreferenceNormalization({ cardSizeKeys, cardSizeFactors, getHeroChoices, cleanServiceGroups });
    const effects: AppearanceEffects = createPreferenceAppearanceEffects({
        config, userId, tokens, cardSizeKeys, cardSizeFactors, themeGate, reducedMotion, prefs: currentPreferences, refreshDetails, refreshLibrary
    });
    const { Look, applyCardSizes, applySignedOutTheme, onStorage, ...appearance } = effects;
    const persistence = createPreferencePersistence({ appearanceStamp, themeGate, applySignedOutTheme, cardSizeKeys, serviceChoices });
    const ownership = createPreferenceOwner({ api, userId, config, themeGate, settings });
    const prefs = {
        sessionLifetime: deps.sessionLifetime,
        values: null as PersistenceOwner['values'], loadedFor: null as PersistenceOwner['loadedFor'],
        loadedScope: null as PersistenceOwner['loadedScope'], themeScope: null as PersistenceOwner['themeScope'],
        failedReadScope: null as PersistenceOwner['failedReadScope'],
        ownerIdentity: null as IdentityOwner['ownerIdentity'], ownerGeneration: 0,
        prefLifetime: null as IdentityOwner['prefLifetime'],
        loading: null as PersistenceOwner['loading'], saving: initialSave(), saveQueues: [] as PersistenceOwner['saveQueues'],
        pendingSaves: 0, revision: 0, cachedFor: null as PersistenceOwner['cachedFor'], cachedScope: null as PersistenceOwner['cachedScope'],
        unconfirmed: true, lookPreview: null as AppearanceOwner['lookPreview'],
        ...normalization, ...persistence, ...ownership, ...appearance
    } satisfies Omit<PersistenceOwner, 'scope' | 'identityReady'> & AppearanceOwner & IdentityOwner;

    /** @returns The live owner of personal appearance. */
    function currentPreferences(): AppearanceOwner { return prefs; }
    return { prefs, Look, applyCardSizes, applySignedOutTheme, onStorage };
}

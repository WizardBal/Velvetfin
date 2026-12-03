import type { SessionLifetime } from '../session/lifetime';
import type { ActorScope } from '../storage/scope';
import type { AppearanceConfig, AppearanceLook } from '../theme/appearance';
import { hexToRgb, lighten, luminance, readableOn } from '../theme/appearance';
import type { velvetfinThemeGate } from '../theme/theme-gate';
import { syncSidebar } from '../ui/sidebar/runtime';
import type { PreferenceValues } from './normalization';

export type DisplayValues = Pick<PreferenceValues, 'theme' | 'motion' | 'look' | 'cardSizes' | 'cardBadges' | 'artFit' | 'sidebar'>;
type CardSizes = DisplayValues['cardSizes'];
type CardSizeKey = keyof CardSizes;
type CardSize = NonNullable<CardSizes[CardSizeKey]>;

interface AppearanceOwner {
    sessionLifetime: SessionLifetime;
    values: DisplayValues | null;
    themeScope: ActorScope | null;
    lookPreview: { scope: ActorScope; values: DisplayValues } | null;
    scope(): ActorScope;
    hasCurrentValues(): boolean;
    displayThemeOn(): boolean;
    motionOn(): boolean;
    look(): AppearanceLook | null;
    localKey(scope: ActorScope): string | null;
    invalidateOwner(): void;
    load(force: boolean): Promise<unknown>;
}

interface EffectsDependencies {
    config: AppearanceConfig & { theme: boolean };
    userId(this: void): ActorScope['uid'];
    tokens(this: void, look: AppearanceLook): Record<string, string>;
    cardSizeKeys: readonly CardSizeKey[];
    cardSizeFactors: Record<CardSize, number>;
    themeGate: ReturnType<typeof velvetfinThemeGate>;
    reducedMotion: { matches: boolean };
    prefs(this: void): AppearanceOwner;
    refreshDetails(this: void): void;
    refreshLibrary(this: void): void;
}

interface LookEffects {
    names: string[];
    tokens(look: AppearanceLook): Record<string, string>;
    clear(): void;
    apply(look: AppearanceLook | null, preview?: boolean): void;
}

const themeEnabled = (owner: AppearanceOwner, values: DisplayValues | null, config: EffectsDependencies['config']): boolean =>
    owner.hasCurrentValues() && owner.sessionLifetime.isActive(owner.themeScope) && config.theme && !(config.userThemeOptOut && values && values.theme === 'off');

const personalLook = (config: EffectsDependencies['config'], values: DisplayValues | null): AppearanceLook | null =>
    config.userLook && values?.look ? Object.assign({}, config.look, values.look) : null;

const storedSession = (prefs: EffectsDependencies['prefs']): boolean => {
    try {
        const server = prefs().scope().server;
        const value = JSON.parse(window.localStorage.getItem('jellyfin_credentials')!) as {
            Servers: { AccessToken?: unknown; Id?: unknown }[];
        };
        return value.Servers.some(entry => Boolean(entry.AccessToken && (!server || entry.Id === server)));
    } catch { return false; }
};

const createLookEffects = (tokens: EffectsDependencies['tokens']): LookEffects & {
    hexToRgb: typeof hexToRgb; luminance: typeof luminance; readableOn: typeof readableOn; lighten: typeof lighten;
} => ({
    hexToRgb, luminance, readableOn, lighten, tokens,
    names: ['--mq-accent-rgb', '--mq-accent-hover-rgb', '--mq-on-accent-rgb', '--mq-focus-rgb', '--mq-accent-text-rgb',
        '--mq-bg-rgb', '--mq-raised-rgb', '--mq-play-bg-rgb', '--mq-play-fg-rgb', '--mq-radius', '--mq-blur'],
    clear(): void {
        const style = document.documentElement.style;
        this.names.forEach(name => { style.removeProperty(name); });
    },
    apply(look: AppearanceLook | null): void {
        this.clear();
        if (!look) return;
        const tokens = this.tokens(look);
        const style = document.documentElement.style;
        for (const [name, value] of Object.entries(tokens)) style.setProperty(name, value);
    }
});

const setCardSizes = ({ cardSizeKeys, cardSizeFactors }: EffectsDependencies, sizes: CardSizes | null | undefined): void => {
    const root = document.documentElement;
    for (const key of cardSizeKeys) {
        const selected = sizes && Reflect.get(sizes, key) as CardSize;
        const value = sizes && Object.prototype.hasOwnProperty.call(cardSizeFactors, selected!) ? selected! : 'medium';
        if (value === 'medium') root.removeAttribute('data-mq-size-' + key);
        else root.setAttribute('data-mq-size-' + key, value);
        root.style.setProperty('--mq-size-' + key, String(Reflect.get(cardSizeFactors, value)));
        root.style.setProperty('--mq-cols-' + key, 'var(--mq-cols-' + value + ')');
    }
};

/**
 * Apply the existing display effects while Prefs retains actor and save ownership.
 * @param dependencies The current runtime owners and display settings.
 * @returns The Look controller and the methods bound to Prefs.
 */
export function createPreferenceAppearanceEffects(dependencies: EffectsDependencies) {
    const { config, themeGate, prefs, reducedMotion } = dependencies;
    const Look = createLookEffects(dependencies.tokens);
    const applyCardSizes = (sizes: CardSizes | null | undefined): void => setCardSizes(dependencies, sizes);
    const applySignedOutTheme = (): void => {
        // A stored session still awaiting native restoration keeps its owner's appearance.
        if (storedSession(prefs) && !themeGate.signedOutPage()) return;
        themeGate.retire();
        document.documentElement.classList.remove('mqh-badges-off', 'mqh-art-contain');
        Look.clear();
        applyCardSizes(null);
        themeGate.set(config.theme, () => !dependencies.userId(), 'dashboard');
        try { syncSidebar(); }
        catch (err) { console.debug('[Velvetfin] sidebar signed-out effect unavailable', err); }
    };
    return {
        Look, applyCardSizes, applySignedOutTheme,
        onStorage(event: StorageEvent): void {
            if (event.storageArea && event.storageArea !== window.localStorage) return;
            const owner = prefs(), scope = owner.scope(), key = owner.localKey(scope);
            if (event.key !== null && event.key !== 'jellyfin_credentials' && event.key !== key) return;
            owner.invalidateOwner();
            if (!scope.uid) applySignedOutTheme();
            else void owner.load(true);
        },
        displayThemeOn(this: AppearanceOwner): boolean {
            const preview = this.lookPreview;
            const values = preview && this.sessionLifetime.isActive(preview.scope) ? preview.values : this.values;
            return themeEnabled(this, values, config);
        },
        themeOn(this: AppearanceOwner): boolean {
            return themeEnabled(this, this.values, config);
        },
        motionOn(this: AppearanceOwner): boolean {
            return !(this.values && this.values.motion === 'off') && !reducedMotion.matches;
        },
        look(this: AppearanceOwner): AppearanceLook | null {
            return personalLook(config, this.values);
        },
        apply(this: AppearanceOwner): void {
            const preview = this.lookPreview && this.sessionLifetime.isActive(this.lookPreview.scope) ? this.lookPreview : null;
            const on = this.displayThemeOn(), owner = this.scope();
            themeGate.set(on, () => this.sessionLifetime.isActive(owner) && this.hasCurrentValues() && this.sessionLifetime.isActive(this.themeScope));
            applyCardSizes(this.values && this.values.cardSizes);
            const classes = document.documentElement.classList;
            classes.toggle('mqh-still', !this.motionOn());
            classes.toggle('mqh-badges-off', this.values?.cardBadges === 'off');
            classes.toggle('mqh-art-contain', this.values?.artFit === 'contain');
            const look = preview ? personalLook(config, preview.values) : this.look();
            Look.apply(on ? look : null, !!preview);
            try { dependencies.refreshDetails(); }
            catch (err) { console.debug('[Velvetfin] details preference effect unavailable', err); }
            try { dependencies.refreshLibrary(); }
            catch (err) { console.debug('[Velvetfin] library preference effect unavailable', err); }
            try { syncSidebar(); }
            catch (err) { console.debug('[Velvetfin] sidebar preference effect unavailable', err); }
        }
    };
}

import type { readRuntimeConfig } from '../config/config';
import type { createPreferenceController } from '../prefs/controller';

type Config = ReturnType<typeof readRuntimeConfig>;
type Prefs = ReturnType<typeof createPreferenceController>['prefs'];

interface PublicRuntime {
    config: Config;
    prefs: Prefs;
    customize(): void;
    refresh(): void;
    browse(key: string): void;
}

interface PublicRuntimeDependencies {
    config: Config;
    prefs: Prefs;
    customize: { show(): Promise<void> };
    home: { refreshAll(): void };
    browse: { open(key: string): void };
}

/**
 * Expose the live runtime controls after session and navigation startup.
 * @param deps The runtime config, preferences, and current surface owners.
 */
export function installRuntimePublicSurface(deps: PublicRuntimeDependencies): void {
    const { config, prefs, customize, home, browse } = deps;
    const native = window as Window & { Velvetfin?: PublicRuntime };
    native.Velvetfin = {
        config,
        prefs,
        customize: function () { void customize.show(); },
        refresh: function () { home.refreshAll(); },
        browse: function (key) { browse.open(key); }
    };
}

export interface ServiceDefinition {
    key: string;
    name: string;
    description?: string;
    test?: RegExp;
    aliases?: string[];
}

export interface ServiceSettings {
    hidden: string[];
    custom: ServiceDefinition[];
}

export interface RawServiceSettings {
    hidden?: unknown;
    custom?: unknown;
    order?: unknown;
}

interface RawServiceDefinition {
    name?: unknown;
    aliases?: unknown;
}

export interface ServiceSettingsDependencies {
    prefs: { hasCurrentValues(): boolean; values: { serviceGroups?: RawServiceSettings } | null };
    services: ServiceDefinition[];
    networks: ServiceDefinition;
    serviceCustomOrder(custom: Record<string, unknown>, order: unknown): string[];
}

// Persisted cache keys use UTF-16 order, independent of the browser locale.
export const compareServiceCodeUnits = (left: string, right: string): number => {
    if (left < right) return -1;
    if (left > right) return 1;
    return 0;
};

/**
 * Normalize a streaming network or studio name for case-insensitive matching and deduplication.
 * @param name Raw studio or tag value.
 * @returns Normalized whitespace-collapsed lowercase name.
 */
export function normalizeServiceName(name: unknown): string {
    return typeof name === 'string' ? name.trim().replace(/\s+/g, ' ').toLowerCase() : '';
}

/**
 * Apply the existing custom-group limits and retain the configured order.
 * @param owner The live Services callbacks.
 * @param owner.normalizeName Normalization helper for alias cleanup.
 * @param deps The built-in definitions and preference callbacks.
 * @returns The normalized group choices used to key cached groups.
 */
export function readServiceSettings(
    owner: { normalizeName(this: void, name: unknown): string },
    deps: ServiceSettingsDependencies
): ServiceSettings {
    const raw = deps.prefs.hasCurrentValues() && deps.prefs.values!.serviceGroups || {};
    const custom = raw.custom && typeof raw.custom === 'object' && !Array.isArray(raw.custom) ? raw.custom : {};
    const definitions = deps.serviceCustomOrder(custom as Record<string, unknown>, raw.order).slice(0, 40).map(id => {
        const value = Reflect.get(custom, id) as RawServiceDefinition | undefined;
        if (!value || typeof value.name !== 'string' || !value.name.trim() || value.name.length > 80 || !Array.isArray(value.aliases)) return null;
        const aliases = Array.from(new Set(value.aliases.filter((name: unknown) => typeof name === 'string' && name.length <= 80)
            .map(owner.normalizeName).filter(Boolean))).slice(0, 20).sort(compareServiceCodeUnits);
        return aliases.length ? { key: id, name: value.name.trim().replace(/\s+/g, ' '), aliases } : null;
    }).filter((definition): definition is NonNullable<typeof definition> => Boolean(definition));
    const known = new Set(deps.services.concat([deps.networks], definitions).map(item => item.key));
    const hidden = Array.isArray(raw.hidden)
        ? Array.from(new Set(raw.hidden.filter((id: unknown): id is string => typeof id === 'string' && known.has(id)))).sort(compareServiceCodeUnits)
        : [];
    return { hidden, custom: definitions };
}

import { compareServiceCodeUnits } from '../data/service-settings';

/** Validated service definitions retained by preferences and the service editor. */
export interface ServiceDefinition {
    name: string;
    aliases: string[];
}

export interface ServiceGroupChoices {
    hidden: string[];
    custom: Record<string, ServiceDefinition>;
    order: string[];
}

interface ServiceDefinitionInput { name?: unknown; aliases?: unknown }
interface ValidationGroups { custom?: Record<string, { name?: unknown } | null | undefined> }
type RecordValues = Record<string, unknown>;
interface SavedGroups extends RecordValues { hidden: unknown[]; custom: RecordValues; order?: unknown }

export interface ServiceGroupDependencies {
    /** Read at validation time: the legacy builtin catalog initializes after this factory. */
    getBuiltins: () => { name: string }[];
}

const SERVICE_GROUP_LIMIT = 40, SERVICE_ALIAS_LIMIT = 20, SERVICE_TEXT_LIMIT = 80;
const SERVICE_BUILTIN_KEYS = [
    'netflix', 'hbo', 'prime', 'apple', 'hulu', 'paramount', 'disney', 'showtime', 'peacock', 'networks'
];
export const own = (value: object, key: string): boolean => Object.prototype.hasOwnProperty.call(value, key);
export const objectRecord = (value: unknown): value is RecordValues => !!value && typeof value === 'object' && !Array.isArray(value);

/**
 * Recognize a persisted custom service key.
 * @param id Candidate identifier.
 * @returns Whether the identifier matches the custom key format.
 */
function serviceGroupId(id: unknown): id is string {
    return typeof id === 'string' && /^custom-[a-z0-9]{1,40}$/.test(id);
}

/**
 * Normalize service text using the persisted whitespace convention.
 * @param text Candidate text.
 * @returns Normalized text, or an empty string for other inputs.
 */
function serviceText(text: unknown): string {
    return typeof text === 'string' ? text.trim().replace(/\s+/g, ' ') : '';
}

/**
 * Retain a valid name and the first spelling of each alias.
 * @param value Candidate definition.
 * @returns A fresh definition, or null when invalid.
 */
function cleanServiceDefinition(value: unknown): ServiceDefinition | null {
    if (!objectRecord(value)) return null;
    const name = serviceText((value as ServiceDefinitionInput).name);
    if (!name || name.length > SERVICE_TEXT_LIMIT ||
        !Array.isArray((value as ServiceDefinitionInput).aliases)) return null;
    const seen = new Set<string>(), aliases: string[] = [];
    for (const raw of (value as { aliases: unknown[] }).aliases) {
        const alias = serviceText(raw), key = alias.toLowerCase();
        if (typeof raw !== 'string' || alias.length > SERVICE_TEXT_LIMIT) return null;
        if (!alias || seen.has(key)) continue;
        seen.add(key); aliases.push(alias);
        if (aliases.length > SERVICE_ALIAS_LIMIT) return null;
    }
    return aliases.length ? { name: name, aliases: aliases } : null;
}

/**
 * Preserve requested custom order and append the remaining keys lexicographically.
 * @param custom Custom definitions.
 * @param order Requested order.
 * @returns Ordered custom identifiers.
 */
function serviceCustomOrder(custom: Record<string, unknown>, order: unknown): string[] {
    const ids = Object.keys(custom).filter(serviceGroupId).sort(compareServiceCodeUnits), known = new Set(ids);
    return [...new Set([...(Array.isArray(order) ? order.filter((id): id is string => typeof id === 'string' && known.has(id)) : []), ...ids])];
}

const readStoredGroups = (raw: string | null | undefined): RecordValues => {
    const current: unknown = raw ? JSON.parse(raw) : {};
    if (!objectRecord(current) || current.hidden !== undefined && !Array.isArray(current.hidden) ||
        current.custom !== undefined && !objectRecord(current.custom)) throw new Error('Unreadable service choices');
    return current;
};

/**
 * Apply removals before validated additions, allowing reuse of a full slot.
 * @param saved The copied definitions and hidden set.
 * @param definitions The proposed definitions.
 */
function mergeServiceDefinitions(saved: SavedGroups, definitions: unknown): void {
    if (!objectRecord(definitions)) return;
    Object.keys(definitions).forEach(id => {
        if (serviceGroupId(id) && Reflect.get(definitions, id) === null) {
            Reflect.deleteProperty(saved.custom, id);
            saved.hidden = saved.hidden.filter(key => key !== id);
        }
    });
    Object.keys(definitions).forEach(id => {
        if (!serviceGroupId(id) || Reflect.get(definitions, id) === null) return;
        const definition = cleanServiceDefinition(Reflect.get(definitions, id));
        if (!definition) throw new Error('Invalid service definition');
        if (!own(saved.custom, id) && Object.keys(saved.custom).filter(serviceGroupId).length >= SERVICE_GROUP_LIMIT) throw new Error('Too many custom services');
        Reflect.set(saved.custom, id, definition);
    });
}

/**
 * Retain bounded custom definitions and independent hidden/order choices.
 * @param value Candidate choices.
 * @returns Fresh sanitized choices.
 */
function sanitizeServiceGroups(value: unknown): ServiceGroupChoices {
    const result: ServiceGroupChoices = { hidden: [], custom: {}, order: [] };
    if (!objectRecord(value)) return result;
    const custom: Record<string, unknown> = objectRecord(value.custom) ? value.custom : {};
    Object.keys(custom).slice(0, SERVICE_GROUP_LIMIT).forEach(function (id) {
        const definition = serviceGroupId(id) && cleanServiceDefinition(Reflect.get(custom, id));
        if (definition) Object.assign(result.custom, { [id]: definition });
    });
    if (Array.isArray(value.hidden))
        (value.hidden as string[]).forEach(function (id) {
            if ((SERVICE_BUILTIN_KEYS.indexOf(id) !== -1 || own(result.custom, id)) && result.hidden.indexOf(id) === -1) result.hidden.push(id);
        });
    result.order = serviceCustomOrder(result.custom, value.order);
    return result;
}

/**
 * Preserve independently edited order when the draft only adds or removes services.
 * @param current The latest saved choices.
 * @param change The proposed service patch.
 * @returns The requested order, merged with the latest order when applicable.
 */
function mergeServiceOrder(current: RecordValues, change: RecordValues): unknown {
    const order = change.order, orderBase = change.orderBase;
    if (!Array.isArray(order) || !Array.isArray(orderBase)) return order;
    const base = orderBase.filter(id => order.indexOf(id) !== -1);
    const retained = order.filter(id => orderBase.indexOf(id) !== -1);
    return JSON.stringify(base) === JSON.stringify(retained)
        ? serviceCustomOrder((current.custom || {}) as RecordValues, current.order).concat(order)
        : order;
}

/**
 * Create the runtime's validator and error identity without reading the later builtin catalog.
 * @param dependencies Live builtin catalog provider.
 * @returns Sanitizers, validator and the per-runtime error identity.
 */
export function createServiceGroups(dependencies: ServiceGroupDependencies) {
    class ServiceValidationError extends Error {
        constructor(name: string) {
            super("Two services can't have the same name: " + name);
            this.name = 'ServiceValidationError';
        }
    }
    const serviceGroups = {
        // A draft may temporarily contain duplicates while two names are swapped.
        validate: function (groups: ValidationGroups): void {
            const names = new Set(dependencies.getBuiltins().map(function (item) {
                return serviceText(item.name).toLowerCase();
            }));
            Object.keys(groups.custom || {}).forEach(function (id) {
                const { [id]: value } = groups.custom!, name = value && serviceText(value.name),
                    key = name && name.toLowerCase();
                if (!key) return;
                if (names.has(key)) throw new ServiceValidationError(name);
                names.add(key);
            });
        }
    };

    /**
     * Merge service edits into the latest server record and preserve independently edited order.
     * @param raw The stored service choices from the current native record.
     * @param change The proposed service patch.
     * @returns The stored service groups including untouched fields.
     */
    function mergeServiceGroups(raw: string | null | undefined, change: unknown): SavedGroups {
        if (!objectRecord(change)) throw new Error('Invalid service choices');
        const current = readStoredGroups(raw);
        const saved = Object.assign(Object.create(null) as SavedGroups, current, {
            hidden: ((current.hidden || []) as unknown[]).slice(),
            custom: Object.assign(Object.create(null) as RecordValues, current.custom || {})
        });
        mergeServiceDefinitions(saved, change.custom);
        const requestedOrder = mergeServiceOrder(current, change);
        saved.order = serviceCustomOrder(saved.custom, Array.isArray(requestedOrder) ? requestedOrder : current.order);
        serviceGroups.validate(saved as Parameters<typeof serviceGroups.validate>[0]);
        const hidden = change.hidden;
        if (objectRecord(hidden)) Object.keys(hidden).forEach(id => {
            if (SERVICE_BUILTIN_KEYS.indexOf(id) === -1 && !own(saved.custom, id)) return;
            if (Reflect.get(hidden, id) === true && saved.hidden.indexOf(id) === -1) saved.hidden.push(id);
            if (Reflect.get(hidden, id) === false) saved.hidden = saved.hidden.filter(key => key !== id);
        });
        return saved;
    }

    return {
        SERVICE_BUILTIN_KEYS, SERVICE_GROUP_LIMIT, SERVICE_ALIAS_LIMIT, SERVICE_TEXT_LIMIT,
        serviceGroupId, serviceText, ServiceValidationError, serviceGroups,
        cleanServiceDefinition, serviceCustomOrder, cleanServiceGroups: sanitizeServiceGroups, mergeServiceGroups
    };
}

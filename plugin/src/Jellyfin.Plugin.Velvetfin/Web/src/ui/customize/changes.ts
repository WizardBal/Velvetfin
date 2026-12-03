import { norm } from '../../data/collections';
import type { PreferenceValues } from '../../prefs/normalization';
import type { ServiceDefinition, ServiceGroupChoices } from '../../prefs/service-groups';

type SizeKey = keyof PreferenceValues['cardSizes'];
interface ServicePatch {
    hidden: Record<string, boolean>;
    custom: Record<string, ServiceDefinition | null>;
    order?: string[];
    orderBase?: string[];
}
interface Dependencies {
    defaultHidden: readonly string[] | null;
    librariesEdited: boolean;
    sizeKeys: readonly SizeKey[];
}

const changed = (before: unknown, after: unknown): boolean => JSON.stringify(after) !== JSON.stringify(before);
const compareIds = (left: string, right: string): number => left < right ? -1 : Number(left > right);

const serviceChanges = (before: ServiceGroupChoices, after: ServiceGroupChoices): ServicePatch => {
    const hidden = Object.create(null) as ServicePatch['hidden'], custom = Object.create(null) as ServicePatch['custom'];
    for (const id of new Set(before.hidden.concat(after.hidden))) {
        const next = after.hidden.includes(id);
        if (before.hidden.includes(id) !== next) Reflect.set(hidden, id, next);
    }
    for (const id of new Set(Object.keys(before.custom).concat(Object.keys(after.custom)))) {
        const prior = Reflect.get<typeof before.custom, string>(before.custom, id);
        const next = Reflect.get<typeof after.custom, string>(after.custom, id);
        if (changed(prior, next)) Reflect.set(custom, id, next || null);
    }
    const patch: ServicePatch = { hidden, custom };
    if (changed(before.order, after.order)) {
        patch.order = after.order.slice();
        patch.orderBase = before.order.slice();
    }
    return patch;
};

const sizeChanges = (before: PreferenceValues['cardSizes'], after: PreferenceValues['cardSizes'], keys: readonly SizeKey[]) => {
    const patch: Partial<Record<SizeKey, string | null>> = {};
    for (const key of keys) {
        const next = Reflect.get<typeof after, SizeKey>(after, key);
        if (next !== Reflect.get<typeof before, SizeKey>(before, key)) Reflect.set(patch, key, next || null);
    }
    return patch;
};

/**
 * Collect the mounted panel's merge patch using the original preference snapshot.
 * @param before The serialized snapshot taken after loading the current actor.
 * @param draft The mounted panel's mutable draft.
 * @param deps The current admin library defaults and supported card sizes.
 * @returns The changes to pass to Prefs.save.
 */
export function collectCustomizeChanges(before: string, draft: PreferenceValues, deps: Dependencies): Record<string, unknown> {
    const { defaultHidden, librariesEdited, sizeKeys } = deps;
    if (librariesEdited && draft.libsHidden && defaultHidden !== null) {
        // When edited choices match the admin default, continue following it.
        const defaults = defaultHidden.map(norm).sort(compareIds).join(',');
        if (draft.libsHidden.map(norm).sort(compareIds).join(',') === defaults) draft.libsHidden = null;
    }
    const previous = JSON.parse(before) as PreferenceValues;
    const changes: Record<string, unknown> = {};
    for (const key of Object.keys(draft)) {
        const prior: unknown = Reflect.get(previous, key), next: unknown = Reflect.get(draft, key);
        if (!changed(prior, next)) continue;
        if (key === 'serviceGroups') changes.serviceGroups = serviceChanges(previous.serviceGroups, draft.serviceGroups);
        else if (key === 'cardSizes') changes.cardSizes = sizeChanges(previous.cardSizes, draft.cardSizes, sizeKeys);
        else Reflect.set(changes, key, next);
    }
    return changes;
}

import { norm, uniqueBy } from '../../data/collections';
import { storageGet, storageSet } from '../../storage/browser-storage';
import type { ActorScope } from '../../storage/scope';

type HeroId = string | number | boolean | null | undefined;
interface HeroItem { Id: HeroId; Name?: string | null; BackdropImageTags?: unknown[] | null; ProviderIds?: { TmdbCollection?: unknown } | null }
interface HeroEntry { id: string; at: number }

/**
 * Recognize decimal suffixes and short canonical Roman numerals.
 * @param suffix - The final word of a title.
 * @returns Whether the suffix denotes a sequel number.
 */
function isSequelNumber(suffix: string): boolean {
    if (/^\d+$/.test(suffix)) return true;
    return suffix.length > 0 && suffix.length <= 4 &&
        /^m{0,3}(?:cm|cd|d?c{0,3})(?:xc|xl|l?x{0,3})(?:ix|iv|v?i{0,3})$/.test(suffix);
}

/**
 * Identify an item's franchise for hero selection.
 * @param item - The candidate item.
 * @param shortSequels - Short names known to have sequels.
 * @returns The franchise key.
 */
function heroFranchise(item: HeroItem, shortSequels?: Set<string>) {
    const collection = item.ProviderIds && item.ProviderIds.TmdbCollection;
    if ((typeof collection === 'string' && collection.trim()) ||
        (typeof collection === 'number' && Number.isFinite(collection) && collection > 0)) {
        return 'collection:' + String(collection).trim();
    }
    const name = String(item.Name || '').toLowerCase().trim();
    const words = name.split(/\s+/);
    if (isSequelNumber(words[words.length - 1])) words.pop();
    const stem = words.join(' ');
    const knownName = words.length >= 2 || stem.replace(/[^a-z]/g, '').length >= 6 || (shortSequels && shortSequels.has(stem));
    return knownName ? 'name:' + stem : 'id:' + norm(item.Id);
}

/**
 * Create the hero history for the current browser runtime.
 * @param userId - Read the live user's identifier before persisting history.
 * @returns The franchise and hero history helpers.
 */
export function createHeroSeen(userId: () => ActorScope['uid']) {
    const HeroSeen = {
        read: function (uid: ActorScope['uid']): HeroEntry[] {
            try {
                const saved = JSON.parse(storageGet('velvetfin:hero-seen:' + norm(uid as HeroId)) || '[]') as HeroEntry[];
                return Array.isArray(saved) ? saved.filter(function (entry) { return entry && typeof entry.id === 'string' && Number.isFinite(entry.at); }).slice(-30) : [];
            } catch { return []; }
        },
        prioritize: function <Item extends HeroItem>(items: Item[], history: HeroEntry[]): Item[] {
            const now = Date.now();
            const seen = new Set(history.filter(function (entry) { return entry.at >= now - 3 * 86400000 && entry.at <= now; }).map(function (entry) { return norm(entry.id); }));
            return items.filter(function (item) { return !seen.has(norm(item.Id)); }).concat(items.filter(function (item) { return seen.has(norm(item.Id)); }));
        },
        record: function (uid: ActorScope['uid'], items: HeroItem[]) {
            if (uid !== userId()) return;
            const history = new Map<string, HeroEntry>(this.read(uid).map(function (entry) { return [norm(entry.id), entry] as [string, HeroEntry]; }));
            items.forEach(function (item) { const id = norm(item.Id); history.delete(id); history.set(id, { id: id, at: Date.now() }); });
            storageSet('velvetfin:hero-seen:' + norm(uid as HeroId), JSON.stringify(Array.from(history.values()).slice(-30)));
        },
        select: function <Item extends HeroItem>(items: Item[], count: number, limitFranchise = true): Item[] {
            const franchises = new Set();
            const names = new Set(items.filter(function (item) { return item.BackdropImageTags && item.BackdropImageTags.length; }).map(function (item) { return String(item.Name || '').toLowerCase().trim(); }));
            const shortSequels = new Set<string>();
            names.forEach(function (name) {
                const match = /^(\S+)\s+(\d+|[mdclxvi]{1,4})$/.exec(name);
                if (match && names.has(match[1]) && isSequelNumber(match[2])) shortSequels.add(match[1]);
            });
            return uniqueBy(items, function (item) { return norm(item.Id); }).filter(function (item) {
                if (!item.BackdropImageTags || !item.BackdropImageTags.length) return false;
                const franchise = heroFranchise(item, shortSequels);
                if (limitFranchise && franchises.has(franchise)) return false;
                franchises.add(franchise);
                return true;
            }).slice(0, count);
        }
    };
    return { heroFranchise, HeroSeen };
}

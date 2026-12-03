import { norm } from './collections';
import type { SessionLifetime } from '../session/lifetime';
import type { ActorScope } from '../storage/scope';

type ItemId = Parameters<typeof norm>[0];
interface CacheItem { Id?: Exclude<ItemId, undefined> }
interface CacheData {
    scope(): ActorScope;
    sessionLifetime: SessionLifetime;
}
interface ItemCache extends Map<ItemId, CacheItem> {
    actor: ActorScope | null;
    scope(): void;
}

const maxItems = 2000;

/**
 * Remember native item identity only while it belongs to the current account.
 * @param data The live actor owner.
 * @param userState Read the current user-state owner when remembering an item.
 * @returns The shared item cache and card memory callback.
 */
export function createItemCache(data: CacheData, userState: () => { accept(item: CacheItem): void }) {
    const Items: ItemCache = Object.assign(new Map<ItemId, CacheItem>(), {
        actor: null,
        scope(this: ItemCache) {
            if (!this.actor || !data.sessionLifetime.isActive(this.actor)) {
                this.clear();
                this.actor = data.scope();
            }
        }
    });
    const native = Map.prototype as Map<ItemId, CacheItem>;
    Items.get = function (id) {
        this.scope();
        return native.get.call(this, id);
    };
    Items.set = function (id, item) {
        this.scope();
        const key = norm(id);
        native.delete.call(this, key);
        native.set.call(this, key, item);
        if (this.size > maxItems) this.delete(this.keys().next().value);
        return this;
    };
    const remember = <Item extends CacheItem | null | undefined>(item: Item): Item => {
        if (item?.Id) { userState().accept(item); Items.set(item.Id, item); }
        return item;
    };
    return { Items, remember };
}

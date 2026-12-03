import type { HomeRoot } from './home-state';

/** @returns The detached Jellyfin items container used by Home. */
export function createHomeRoot(): HomeRoot {
    const holder = document.createElement('div');
    // Static native markup preserves Jellyfin's customized built-in upgrade order.
    // eslint-disable-next-line no-restricted-properties
    holder.innerHTML = '<div is="emby-itemscontainer" class="mqh-root itemsContainer" data-multiselect="false"></div>';
    return holder.firstChild as HomeRoot;
}

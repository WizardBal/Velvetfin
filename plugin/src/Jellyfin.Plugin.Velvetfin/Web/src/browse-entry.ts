'use strict';

import { createGenreLoaders } from './data/genres';
import { createItemMergePage } from './data/item-merge-page';
import { createItemPageQueries } from './data/item-query-page';
import { ICON_DOWN, provideIcons } from './icons/chunk-icons';
import { createBrowseChunk } from './ui/browse/chunk';

/** Register the Browse chunk and genre loader factories for on-demand and preloaded execution. */
function startBrowseChunk(): void {
    provideIcons([ICON_DOWN]);
    window.__velvetfinChunks = window.__velvetfinChunks || {};
    window.__velvetfinChunks.browse = { createBrowseChunk, createGenreLoaders, createItemMergePage, createItemPageQueries };
}

startBrowseChunk();

'use strict';

import { createServiceCatalogLoaders } from './data/services-catalog';
import { ICON_CLOSE, provideIcons } from './icons/chunk-icons';
import { createServicesChunk } from './ui/rows/service-chunk';

/** Register the Streaming Services chunk factories for on-demand and preloaded execution. */
function startServicesChunk(): void {
    provideIcons([ICON_CLOSE]);
    window.__velvetfinChunks = window.__velvetfinChunks || {};
    window.__velvetfinChunks.services = { createServicesChunk, createServiceCatalogLoaders };
}

startServicesChunk();

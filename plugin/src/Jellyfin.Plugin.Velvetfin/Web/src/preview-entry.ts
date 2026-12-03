'use strict';

import { ICON_CAST, ICON_CLOSE, ICON_MORE, provideIcons } from './icons/chunk-icons';
import { createPreviewChunk } from './ui/preview/chunk';
import { createLibraryHover } from './ui/preview/library-hover';

/** Register the Preview chunk factory for on-demand and preloaded execution. */
function startPreviewChunk(): void {
    provideIcons([ICON_MORE, ICON_CAST, ICON_CLOSE]);
    window.__velvetfinChunks = window.__velvetfinChunks || {};
    window.__velvetfinChunks.preview = { createPreviewChunk, createLibraryHover };
}

startPreviewChunk();

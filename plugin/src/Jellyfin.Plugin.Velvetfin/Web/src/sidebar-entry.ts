'use strict';

import { ICON_HOME, ICON_SEARCH, ICON_STACK, provideIcons } from './icons/chunk-icons';
import { createSidebarController } from './ui/sidebar/controller';

/** Register the Desktop Sidebar chunk factory and icons for on-demand execution. */
function startSidebarChunk(): void {
    provideIcons([ICON_HOME, ICON_STACK, ICON_SEARCH]);
    window.__velvetfinChunks = window.__velvetfinChunks || {};
    window.__velvetfinChunks.sidebar = createSidebarController;
}

startSidebarChunk();

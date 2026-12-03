'use strict';

import { createMetadataTree } from './accessibility/metadata-tree';
import { createNativeAdminControls } from './accessibility/native-admin-controls';
import { createNativeCardLabels } from './accessibility/native-card-labels';
import { createNativeEditorControls } from './accessibility/native-editor-controls';
import { createNativeLibraryControls } from './accessibility/native-library-controls';
import { createNativeAccessibleName } from './accessibility/native-name';
import { createNativePlaybackControls } from './accessibility/native-playback';
import type { NativeRepairsOwner } from './accessibility/native-repairs';

/**
 * Assemble the native accessibility repair controllers on demand.
 * @returns The six live repair controllers shared with navigation and Customize header observers.
 */
function createRepairsChunk(): NativeRepairsOwner {
    const names = createNativeAccessibleName();
    return {
        playback: createNativePlaybackControls(names),
        library: createNativeLibraryControls(names),
        cards: createNativeCardLabels(names),
        admin: createNativeAdminControls(names),
        editor: createNativeEditorControls(names),
        metadataTree: createMetadataTree()
    };
}

/** Register the accessibility repairs chunk factory for on-demand and preloaded execution. */
function startRepairsChunk(): void {
    window.__velvetfinChunks = window.__velvetfinChunks || {};
    window.__velvetfinChunks.repairs = createRepairsChunk;
}

startRepairsChunk();

import type { IconEntry, SvgShape } from './icons';

export const ICON_MORE: IconEntry = [
    'more',
    [
        ['circle', { cx: '5', cy: '12', r: '1.8', fill: 'currentColor' }],
        ['circle', { cx: '12', cy: '12', r: '1.8', fill: 'currentColor' }],
        ['circle', { cx: '19', cy: '12', r: '1.8', fill: 'currentColor' }],
    ],
];

export const ICON_DOWN: IconEntry = [
    'down',
    [
        [
            'path',
            {
                d: 'M6.5 9.5L12 15l5.5-5.5',
                stroke: 'currentColor',
                'stroke-width': '2.2',
                'stroke-linecap': 'round',
                'stroke-linejoin': 'round',
                fill: 'none',
            },
        ],
    ],
];

export const ICON_CLOSE: IconEntry = [
    'close',
    [
        [
            'path',
            {
                d: 'M6.5 6.5l11 11M17.5 6.5l-11 11',
                stroke: 'currentColor',
                'stroke-width': '2.2',
                'stroke-linecap': 'round',
                fill: 'none',
            },
        ],
    ],
];

export const ICON_HOME: IconEntry = [
    'home',
    [
        [
            'path',
            {
                d: 'M4 11l8-6.5 8 6.5V19a1 1 0 0 1-1 1h-4.5v-5h-5v5H5a1 1 0 0 1-1-1z',
                fill: 'none',
                stroke: 'currentColor',
                'stroke-width': '1.9',
                'stroke-linejoin': 'round',
            },
        ],
    ],
];

export const ICON_STACK: IconEntry = [
    'stack',
    [
        [
            'rect',
            {
                x: '4',
                y: '5',
                width: '16',
                height: '4',
                rx: '1.5',
                fill: 'none',
                stroke: 'currentColor',
                'stroke-width': '1.9',
            },
        ],
        [
            'rect',
            {
                x: '4',
                y: '11',
                width: '16',
                height: '4',
                rx: '1.5',
                fill: 'none',
                stroke: 'currentColor',
                'stroke-width': '1.9',
            },
        ],
        ['path', { d: 'M6 19h12', stroke: 'currentColor', 'stroke-width': '1.9', 'stroke-linecap': 'round' }],
    ],
];

export const ICON_CAST: IconEntry = [
    'cast',
    [
        ['circle', { cx: '9', cy: '8.5', r: '3.5', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.9' }],
        [
            'path',
            {
                d: 'M2.8 19.5c.6-3.5 3.1-5.4 6.2-5.4s5.6 1.9 6.2 5.4',
                fill: 'none',
                stroke: 'currentColor',
                'stroke-width': '1.9',
                'stroke-linecap': 'round',
            },
        ],
        [
            'path',
            {
                d: 'M15.4 5.3a3.5 3.5 0 0 1 0 6.4M17.5 14.6c2 .7 3.2 2.4 3.7 4.9',
                fill: 'none',
                stroke: 'currentColor',
                'stroke-width': '1.9',
                'stroke-linecap': 'round',
            },
        ],
    ],
];

export const ICON_PALETTE: IconEntry = [
    'palette',
    [
        [
            'path',
            {
                d: 'M12 4a8 8 0 1 0 0 16c1.1 0 1.6-.7 1.6-1.5 0-1.1-.9-1.4-.9-2.4 0-.8.7-1.4 1.6-1.4H16a4 4 0 0 0 4-4C20 6.9 16.4 4 12 4z',
                fill: 'none',
                stroke: 'currentColor',
                'stroke-width': '1.9',
                'stroke-linejoin': 'round',
            },
        ],
        ['circle', { cx: '8', cy: '11', r: '1.3', fill: 'currentColor' }],
        ['circle', { cx: '11', cy: '7.6', r: '1.3', fill: 'currentColor' }],
        ['circle', { cx: '15', cy: '8.2', r: '1.3', fill: 'currentColor' }],
    ],
];

export const ICON_SEARCH: IconEntry = [
    'search',
    [
        ['circle', { cx: '11', cy: '11', r: '6', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.9' }],
        ['path', { d: 'M15.8 15.8l4.2 4.2', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.9', 'stroke-linecap': 'round' }],
    ],
];

/**
 * Register chunk-owned SVG icon definitions into the shared runtime icon registry.
 * Works identically whether a chunk is preloaded before `velvetfin.js` or loaded lazily afterward.
 * @param entries Icon name and shape pairs owned by the loading chunk.
 */
export function provideIcons(entries: readonly IconEntry[]): void {
    const chunks = window.__velvetfinChunks || (window.__velvetfinChunks = {});
    const icons = chunks.icons || (chunks.icons = new Map<string, readonly SvgShape[]>());
    for (const [name, shapes] of entries) icons.set(name, shapes);
}

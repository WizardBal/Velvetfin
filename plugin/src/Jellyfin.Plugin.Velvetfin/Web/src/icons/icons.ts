export type SvgShape = readonly [string, Readonly<Record<string, string>>];
export type IconEntry = readonly [string, readonly SvgShape[]];

const ICONS = new Map<string, readonly SvgShape[]>([
    [
        'play',
        [
            [
                'path',
                {
                    d: 'M8 5.14v13.72a1 1 0 0 0 1.52.85l11-6.86a1 1 0 0 0 0-1.7l-11-6.86A1 1 0 0 0 8 5.14z',
                    fill: 'currentColor',
                },
            ],
        ],
    ],
    [
        'trailer',
        [
            ['rect', { x: '3', y: '5', width: '18', height: '14', rx: '2', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.9' }],
            ['path', { d: 'M10 9.2v5.6l5-2.8-5-2.8z', fill: 'currentColor' }],
        ],
    ],
    [
        'pause',
        [
            ['rect', { x: '6', y: '5', width: '4', height: '14', rx: '1.2', fill: 'currentColor' }],
            ['rect', { x: '14', y: '5', width: '4', height: '14', rx: '1.2', fill: 'currentColor' }],
        ],
    ],
    [
        'info',
        [
            ['circle', { cx: '12', cy: '12', r: '9.25', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.8' }],
            ['path', { d: 'M12 10.6v6', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round' }],
            ['circle', { cx: '12', cy: '7.4', r: '1.25', fill: 'currentColor' }],
        ],
    ],
    [
        'plus',
        [
            [
                'path',
                {
                    d: 'M12 5v14M5 12h14',
                    stroke: 'currentColor',
                    'stroke-width': '2.2',
                    'stroke-linecap': 'round',
                    fill: 'none',
                },
            ],
        ],
    ],
    [
        'heart',
        [
            [
                'path',
                {
                    d: 'M20.4 5.6a5.2 5.2 0 0 0-7.4 0L12 6.7l-1.1-1.1a5.2 5.2 0 0 0-7.4 7.4L12 21l8.4-8a5.2 5.2 0 0 0 0-7.4z',
                    fill: 'currentColor',
                },
            ],
        ],
    ],
    [
        'check',
        [
            [
                'path',
                {
                    d: 'M5 12.5l4.5 4.5L19 7.5',
                    stroke: 'currentColor',
                    'stroke-width': '2.2',
                    'stroke-linecap': 'round',
                    'stroke-linejoin': 'round',
                    fill: 'none',
                },
            ],
        ],
    ],
    [
        'left',
        [
            [
                'path',
                {
                    d: 'M15 5.5L8.5 12 15 18.5',
                    stroke: 'currentColor',
                    'stroke-width': '2.4',
                    'stroke-linecap': 'round',
                    'stroke-linejoin': 'round',
                    fill: 'none',
                },
            ],
        ],
    ],
    [
        'right',
        [
            [
                'path',
                {
                    d: 'M9 5.5l6.5 6.5L9 18.5',
                    stroke: 'currentColor',
                    'stroke-width': '2.4',
                    'stroke-linecap': 'round',
                    'stroke-linejoin': 'round',
                    fill: 'none',
                },
            ],
        ],
    ],
    [
        'tune',
        [
            [
                'path',
                {
                    d: 'M4 7h10M18 7h2M4 17h4M12 17h8',
                    stroke: 'currentColor',
                    'stroke-width': '2',
                    'stroke-linecap': 'round',
                    fill: 'none',
                },
            ],
            ['circle', { cx: '16', cy: '7', r: '2.2', fill: 'none', stroke: 'currentColor', 'stroke-width': '2' }],
            ['circle', { cx: '10', cy: '17', r: '2.2', fill: 'none', stroke: 'currentColor', 'stroke-width': '2' }],
        ],
    ],
]);

/**
 * Create one of the product's built-in icons without parsing markup.
 * @param name - Name of the icon.
 * @returns An SVG element.
 */
export function icon(name: string): SVGSVGElement {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    const shapes = ICONS.get(name) || window.__velvetfinChunks?.icons?.get(name);
    if (!shapes) {
        svg.textContent = 'undefined';
        return svg;
    }
    for (const [tag, attributes] of shapes) {
        const shape = document.createElementNS('http://www.w3.org/2000/svg', tag);
        for (const [key, value] of Object.entries(attributes)) shape.setAttribute(key, value);
        svg.append(shape);
    }
    return svg;
}

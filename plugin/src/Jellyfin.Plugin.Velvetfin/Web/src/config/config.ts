import type { FeaturedChoice } from './schema';

const ALL_ROWS = ['continue', 'services', 'latestMovies', 'latestShows', 'recent', 'because', 'mylist', 'rewatch', 'gems', 'decades', 'genres', 'libraries'];

type ServerHeroChoices = { heroChoices?: readonly FeaturedChoice[] | null };

/**
 * Read the public configuration into a mutable object owned by this runtime.
 * @returns The server configuration with fallback values and supported rows.
 */
export function readRuntimeConfig() {
    const defaults = {
        theme: true, home: true, homeReads: false, userThemeOptOut: true, userHomeOptOut: true, userLook: true,
        heroSource: 'random', heroCollection: '', heroTag: '', heroCount: 7, heroSeconds: 9,
        rows: ALL_ROWS.slice(), serviceStyle: 'tiles', defaultHidden: [] as string[],
        look: { accent: '#e50914', background: 'graphite', play: 'white', radius: 14, blur: 24 }
    };
    try {
        const node = document.getElementById('velvetfin-config');
        const parsed = node ? JSON.parse(node.textContent ?? 'null') as { look?: unknown } & ServerHeroChoices : {};
        const merged = Object.assign({}, defaults, parsed);
        const look = parsed.look;
        merged.look = Object.assign({}, defaults.look, look && typeof look === 'object' && !Array.isArray(look) ? look : {});
        merged.rows = (Array.isArray(merged.rows) ? merged.rows : defaults.rows).filter(row => ALL_ROWS.indexOf(row) !== -1);
        return merged;
    } catch (error) {
        console.warn('[Velvetfin] bad config, using defaults', error);
        return defaults as typeof defaults & ServerHeroChoices;
    }
}

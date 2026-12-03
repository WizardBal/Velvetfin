export interface SettingRange {
    readonly min: number;
    readonly max: number;
}

export interface FeaturedChoice {
    readonly key: string;
    readonly label: string;
    readonly unwatchedOnly?: boolean;
}

// The server gate compares these fallbacks to the authenticated Schema response.
export const SETTINGS_SCHEMA = {
    ranges: {
        cornerRadius: { min: 0, max: 32 },
        glassBlur: { min: 0, max: 48 },
        hoverScalePercent: { min: 100, max: 115 },
        detailsHeroHeight: { min: 40, max: 90 },
        glassOpacityPercent: { min: 0, max: 100 },
        backdropShadePercent: { min: 0, max: 100 },
        heroCount: { min: 1, max: 12 },
        heroSeconds: { min: 0, max: 60 }
    },
    heroChoices: [
        { key: 'auto', label: 'Balanced mix', unwatchedOnly: false },
        { key: 'latest', label: 'Newly added', unwatchedOnly: true },
        { key: 'favorites', label: 'My List', unwatchedOnly: false },
        { key: 'random', label: 'Surprise me', unwatchedOnly: true },
        { key: 'collection', label: 'Featured collection', unwatchedOnly: false },
        { key: 'tag', label: 'Featured tag', unwatchedOnly: false }
    ]
} as const satisfies { ranges: Record<string, SettingRange>; heroChoices: readonly FeaturedChoice[] };

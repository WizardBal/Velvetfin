export const ACCENTS = [['Cinema red', '#e50914'], ['Studio silver', '#d6d8de'], ['Ocean', '#0a84ff'], ['Lagoon', '#2ec4b6'], ['Orchid', '#bf5af2'], ['Ember', '#ff8a00']] as const;

export const CUSTOMIZE_BACKGROUNDS = {
    graphite: { name: 'Graphite', bg: [11, 12, 15], raised: [27, 28, 34] },
    oled: { name: 'OLED black', bg: [0, 0, 0], raised: [20, 20, 23] },
    midnight: { name: 'Midnight', bg: [8, 12, 24], raised: [22, 29, 48] }
};

export interface LookMood {
    readonly key: string;
    readonly label: string;
    readonly accent: string;
    readonly background: 'graphite' | 'oled' | 'midnight';
    readonly play: 'white' | 'accent';
    readonly radius: number;
    readonly blur: number;
}

export const LOOK_MOODS: readonly LookMood[] = [
    { key: 'cinema', label: 'Cinema', accent: '#e50914', background: 'graphite', play: 'white', radius: 14, blur: 24 },
    { key: 'oled-noir', label: 'OLED Noir', accent: '#d6d8de', background: 'oled', play: 'white', radius: 12, blur: 18 },
    { key: 'midnight-glass', label: 'Midnight Glass', accent: '#0a84ff', background: 'midnight', play: 'accent', radius: 18, blur: 32 },
    { key: 'nordic-frost', label: 'Nordic Frost', accent: '#2ec4b6', background: 'graphite', play: 'white', radius: 16, blur: 28 },
    { key: 'velvet-orchid', label: 'Velvet Orchid', accent: '#bf5af2', background: 'midnight', play: 'accent', radius: 16, blur: 26 }
];

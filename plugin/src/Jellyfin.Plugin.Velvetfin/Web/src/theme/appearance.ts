import { SETTINGS_SCHEMA, type SettingRange } from '../config/schema';

type Rgb = readonly [number, number, number];
interface Background { bg: Rgb; raised: Rgb }
type AppearanceRange = Partial<SettingRange>;

/** Appearance values can come from persisted Jellyfin preferences. */
export interface AppearanceLook {
    accent?: unknown;
    background?: unknown;
    play?: unknown;
    radius?: unknown;
    blur?: unknown;
}

/** Dashboard fields used by the appearance cache and token calculations. */
export interface AppearanceConfig {
    theme?: unknown;
    userThemeOptOut?: unknown;
    userLook?: unknown;
    look?: unknown;
    ranges?: { cornerRadius?: AppearanceRange | null; glassBlur?: AppearanceRange | null } | null;
}

const BACKGROUNDS: Record<string, Background> = {
    graphite: { bg: [11, 12, 15], raised: [27, 28, 34] },
    oled: { bg: [0, 0, 0], raised: [20, 20, 23] },
    midnight: { bg: [8, 12, 24], raised: [22, 29, 48] }
};

/**
 * Identify the dashboard configuration that owns a saved appearance.
 * @param config Dashboard appearance settings.
 * @returns The stamp used in existing preference cache records.
 */
export function appearanceStamp(config: AppearanceConfig): string {
    return JSON.stringify([config.theme !== false, config.userThemeOptOut !== false, config.userLook !== false,
        Object.assign({ accent: '#e50914', background: 'graphite', play: 'white', radius: 14, blur: 24 }, config.look || {}), config.ranges || null]);
}

/**
 * Decode the channels of a six-digit hex colour.
 * @param hex The colour to decode.
 * @returns Red, green and blue channels.
 */
export function hexToRgb(hex: unknown): Rgb {
    const n = Number.parseInt(String(hex).slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/**
 * Calculate sRGB relative luminance with the server's transfer threshold.
 * @param rgb Red, green and blue channels.
 * @returns Relative luminance.
 */
export function luminance(rgb: Rgb): number {
    const channels = rgb.map(function (channel) {
        const value = channel / 255;
        return value <= 0.03928 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

/**
 * Compare the luminance of two colours.
 * @param a The first luminance.
 * @param b The second luminance.
 * @returns The brighter to darker contrast ratio.
 */
function contrastRatio(a: number, b: number): number {
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

/**
 * Choose white or the page background for text on a filled control.
 * @param fill The control's colour.
 * @param dark The page background colour.
 * @returns The channels of the more readable colour, with ties keeping white.
 */
export function readableOn(fill: Rgb, dark: Rgb): string {
    const filled = luminance(fill);
    return contrastRatio(filled, 1) >= contrastRatio(filled, luminance(dark)) ? '255 255 255' : dark.join(' ');
}

/**
 * Lift the accent toward white until it meets the contrast of the server's appearance tokens.
 * @param accent The original accent channels.
 * @param background The page surface channels.
 * @param raised The raised control channels.
 * @param ratio The required contrast ratio.
 * @returns The first compliant accent or the bounded white fallback.
 */
export function liftOn(accent: Rgb, background: Rgb, raised: Rgb, ratio: number): string {
    // The brightest backing for 94% raised glass is white. Round up the
    // composited channels and round each lift step as ThemeCssBuilder does.
    const glass = raised.map(channel => Math.ceil((channel * 94 + 255 * 6) / 100)) as [number, number, number];
    const surfaces = [background, raised, glass].map(luminance);
    for (let step = 0; step < 255; step++) {
        const color = accent.map(channel => channel + Math.floor(((255 - channel) * step + 127) / 255)) as [number, number, number];
        const lifted = luminance(color);
        if (surfaces.every(surface => contrastRatio(lifted, surface) >= ratio)) return color.join(' ');
    }
    return '255 255 255';
}

/**
 * Calculate the normalized hue for a saturated colour.
 * @param rgb Red, green and blue channels normalized to 0–1.
 * @param max The maximum channel.
 * @param delta The difference between the maximum and minimum channels.
 * @returns Hue in turns.
 */
function hue(rgb: Rgb, max: number, delta: number): number {
    const [r, g, b] = rgb;
    if (max === r) return ((g - b) / delta + (g < b ? 6 : 0)) / 6;
    if (max === g) return ((b - r) / delta + 2) / 6;
    return ((r - g) / delta + 4) / 6;
}

/**
 * Convert one HSL channel back to RGB.
 * @param t Channel hue in turns.
 * @param p Lower lightness bound.
 * @param q Upper lightness bound.
 * @returns Channel value normalized to 0–1.
 */
function hueChannel(t: number, p: number, q: number): number {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
}

/**
 * Increase HSL lightness for hover colours, retaining the original rounding.
 * @param rgb Original colour channels.
 * @param amount Increase in lightness.
 * @returns Lightened colour channels.
 */
export function lighten(rgb: Rgb, amount: number): Rgb {
    const channels: Rgb = [rgb[0] / 255, rgb[1] / 255, rgb[2] / 255];
    const max = Math.max(...channels), min = Math.min(...channels);
    const original = (max + min) / 2;
    const lightness = Math.min(0.92, original + amount);
    if (max === min) {
        const channel = Math.round(lightness * 255);
        return [channel, channel, channel];
    }
    const delta = max - min;
    const saturation = original > 0.5 ? delta / (2 - max - min) : delta / (max + min);
    const h = hue(channels, max, delta);
    const q = lightness < 0.5 ? lightness * (1 + saturation) : lightness + saturation - lightness * saturation;
    const p = 2 * lightness - q;
    return [Math.round(hueChannel(h + 1 / 3, p, q) * 255), Math.round(hueChannel(h, p, q) * 255),
        Math.round(hueChannel(h - 1 / 3, p, q) * 255)];
}

/**
 * Clamp a radius or blur preference against its dashboard range.
 * @param value The saved preference.
 * @param range The selected range.
 * @returns The CSS length in pixels.
 */
function boundedLength(value: unknown, range: AppearanceRange): string {
    return Math.max(range.min!, Math.min(range.max!, Number(value) || 0)) + 'px';
}

/**
 * Compute the inline CSS properties used for boot and live appearance.
 * @param look Saved or previewed appearance preferences.
 * @param config Dashboard appearance settings.
 * @returns The complete set of appearance overrides.
 */
export function appearanceTokens(look: AppearanceLook, config: AppearanceConfig): Record<string, string> {
    const accent: Rgb = /^#[0-9a-f]{6}$/i.test((look.accent || '') as string) ? hexToRgb(look.accent) : [229, 9, 20];
    const background = look.background as string;
    const { bg, raised } = Object.prototype.hasOwnProperty.call(BACKGROUNDS, background) ?
        Reflect.get<Record<string, Background>, string>(BACKGROUNDS, background) : BACKGROUNDS.graphite;
    const playBg: Rgb = look.play === 'accent' ? accent : [245, 245, 247];
    return {
        '--mq-accent-rgb': accent.join(' '),
        '--mq-accent-hover-rgb': lighten(accent, 0.1).join(' '),
        '--mq-on-accent-rgb': readableOn(accent, bg),
        '--mq-focus-rgb': liftOn(accent, bg, raised, 3),
        '--mq-accent-text-rgb': liftOn(accent, bg, raised, 4.5),
        '--mq-bg-rgb': bg.join(' '),
        '--mq-raised-rgb': raised.join(' '),
        '--mq-play-bg-rgb': playBg.join(' '),
        '--mq-play-fg-rgb': readableOn(playBg, bg),
        '--mq-radius': boundedLength(look.radius, config.ranges?.cornerRadius || SETTINGS_SCHEMA.ranges.cornerRadius),
        '--mq-blur': boundedLength(look.blur, config.ranges?.glassBlur || SETTINGS_SCHEMA.ranges.glassBlur)
    };
}

import type { AppearanceLook } from '../theme/appearance';

/**
 * Validate the optional cached personal appearance before first paint.
 * @param look The scoped record's saved appearance.
 * @returns Whether the supplied appearance can be applied.
 */
export function validCachedLook(look: unknown): boolean {
    if (look === null || look === undefined) return true;
    if (typeof look !== 'object' || Array.isArray(look)) return false;
    const { accent, background, play, radius, blur } = look as AppearanceLook;
    const fields = ['accent', 'background', 'play', 'radius', 'blur'];
    const validSize = (value: unknown, maximum: number): boolean => value === undefined ||
        typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= maximum;
    // The native regular expression keeps the existing cached accent coercion.
    return Object.keys(look).every(function (name) { return fields.indexOf(name) !== -1; }) &&
        (accent === undefined || /^#[0-9a-f]{6}$/i.test(accent as string)) &&
        (background === undefined || ['graphite', 'oled', 'midnight'].indexOf(background as string) !== -1) &&
        (play === undefined || ['white', 'accent'].indexOf(play as string) !== -1) &&
        validSize(radius, 32) && validSize(blur, 48);
}

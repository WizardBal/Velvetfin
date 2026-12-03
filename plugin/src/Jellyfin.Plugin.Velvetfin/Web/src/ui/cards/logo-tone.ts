interface BackgroundLogo extends Element {
    _mqLogoSrc?: string | null;
}

interface LogoTone {
    cache: Map<string, boolean | undefined>;
    cached(src: string): boolean | undefined;
    check(node: HTMLImageElement): boolean | undefined;
    background(logo: BackgroundLogo | null, signal?: AbortSignal): void;
}

const maxEntries = 500;
const sampleSize = 48;

const isDarkLogo = (node: HTMLImageElement): boolean => {
    try {
        const naturalWidth = node.naturalWidth || 1, naturalHeight = node.naturalHeight || 1;
        const longestSide = Math.max(naturalWidth, naturalHeight);
        const width = Math.max(1, Math.round(sampleSize * naturalWidth / longestSide));
        const height = Math.max(1, Math.round(sampleSize * naturalHeight / longestSide));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext('2d', { willReadFrequently: true });
        if (!context) return false;
        context.drawImage(node, 0, 0, width, height);
        const pixels = context.getImageData(0, 0, width, height).data;
        let sum = 0, weight = 0;
        for (let i = 0; i < pixels.length; i += 4) {
            const alpha = pixels[i + 3] / 255;
            if (alpha < 0.5) continue;
            // The loop advances by one RGBA pixel over ImageData.
            // eslint-disable-next-line security/detect-object-injection
            sum += (0.299 * pixels[i] + 0.587 * pixels[i + 1] + 0.114 * pixels[i + 2]) / 255 * alpha;
            weight += alpha;
        }
        return weight > 0 && sum / weight < 0.2;
    } catch {
        // Unreadable pixels keep the original artwork.
        return false;
    }
};

const clearBackgroundTone = (logo: BackgroundLogo): void => {
    logo._mqLogoSrc = null;
    logo.classList.remove('mq-logo-dark');
};

/**
 * Sample a native background while its view still owns the read.
 * @param logo The native element displaying the background.
 * @param src The resolved same-origin artwork URL.
 * @param signal The Details view lifetime, when present.
 * @param pending The active read's cancellation by logo element.
 * @param check The shared artwork tone sampler.
 */
function loadBackgroundTone(logo: BackgroundLogo, src: string, signal: AbortSignal | undefined,
    pending: WeakMap<BackgroundLogo, () => void>, check: LogoTone['check']): void {
    const image = new Image();
    let active = true;
    const release = () => {
        active = false;
        image.onload = image.onerror = null;
        signal?.removeEventListener('abort', cancel);
        pending.delete(logo);
    };
    const cancel = () => {
        release();
        logo._mqLogoSrc = null;
        image.removeAttribute('src');
    };
    image.onload = () => {
        if (!active) return;
        release();
        if (logo.isConnected) logo.classList.toggle('mq-logo-dark', check(image));
    };
    image.onerror = () => {
        if (!active) return;
        release();
        clearBackgroundTone(logo);
    };
    pending.set(logo, cancel);
    signal?.addEventListener('abort', cancel, { once: true });
    image.src = src;
}

/**
 * Keep one shared tone cache for card images and Jellyfin's background logos.
 * @param parseUrl The runtime URL parser.
 * @returns The image and background tone controller.
 */
export function createLogoTone(parseUrl: (value: string, base?: string) => URL): LogoTone {
    const pending = new WeakMap<BackgroundLogo, () => void>();
    const tone: LogoTone = {
        cache: new Map(),
        cached(src) {
            const dark = this.cache.get(src);
            this.cache.delete(src);
            this.cache.set(src, dark);
            return dark;
        },
        check(node) {
            const src = node.currentSrc || node.src;
            if (this.cache.has(src)) {
                const dark = this.cached(src);
                node.classList.toggle('is-dark', dark);
                return dark;
            }
            const dark = isDarkLogo(node);
            this.cache.set(src, dark);
            if (this.cache.size > maxEntries) this.cache.delete(this.cache.keys().next().value!);
            node.classList.toggle('is-dark', dark);
            return dark;
        },
        background(logo, signal) {
            if (!logo || signal?.aborted) return;
            const match = /^url\(["']?(.*?)["']?\)$/.exec(getComputedStyle(logo).backgroundImage);
            const src = match && parseUrl(match[1], location.href);
            if (!src || src.origin !== location.origin) {
                pending.get(logo)?.();
                clearBackgroundTone(logo);
                return;
            }
            if (this.cache.has(src.href)) {
                pending.get(logo)?.();
                logo._mqLogoSrc = src.href;
                logo.classList.toggle('mq-logo-dark', this.cached(src.href));
                return;
            }
            if (logo._mqLogoSrc === src.href) return;
            pending.get(logo)?.();
            clearBackgroundTone(logo);
            logo._mqLogoSrc = src.href;
            loadBackgroundTone(logo, src.href, signal, pending, image => tone.check(image));
        }
    };
    return tone;
}

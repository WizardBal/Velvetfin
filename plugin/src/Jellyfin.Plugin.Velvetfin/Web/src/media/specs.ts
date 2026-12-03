/** Video or audio stream metadata emitted by Jellyfin's MediaSources field. */
export interface MediaStream {
    Type?: string | null;
    Codec?: string | null;
    Width?: number | null;
    Height?: number | null;
    VideoRange?: string | null;
    VideoRangeType?: string | null;
    Profile?: string | null;
    Title?: string | null;
    DisplayTitle?: string | null;
    Channels?: number | null;
    ChannelLayout?: string | null;
    IsDefault?: boolean | null;
}

/** Container source metadata for an item. */
export interface MediaSource {
    MediaStreams?: readonly MediaStream[] | null;
}

/** Item metadata carrying optional MediaSources. */
export interface SpecItem {
    MediaSources?: readonly MediaSource[] | null;
}

/** Category of a technical media badge. */
export type SpecKind = 'res' | 'hdr' | 'audio';

/** Visual emphasis tier for a technical media badge. */
export type SpecTier = 'std' | 'premium';

/** Structured technical badge rendered as a high-contrast split hardware emblem. */
export interface MediaSpecBadge {
    readonly kind: SpecKind;
    readonly tier: SpecTier;
    readonly primary: string;
    readonly secondary?: string;
    readonly ariaLabel: string;
}

interface ChannelToken {
    readonly sub: string;
    readonly solo: string;
    readonly soloSub?: string;
    readonly aria: string;
}

interface AudioFormat {
    readonly label: string;
    readonly aria: string;
    readonly tier: SpecTier;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

const resBadge = (primary: string, ariaLabel: string, secondary?: string, tier: SpecTier = 'std'): MediaSpecBadge => (
    secondary ? { kind: 'res', tier, primary, secondary, ariaLabel } : { kind: 'res', tier, primary, ariaLabel }
);

const videoResolutionBadge = (video: MediaStream): MediaSpecBadge | null => {
    const width = video.Width ?? 0;
    const height = video.Height ?? 0;
    if (width <= 0 && height <= 0) return null;
    if (width >= 7600 || height >= 4200) return resBadge('8K', '8K Ultra HD', 'UHD', 'premium');
    if (width >= 3800 || height >= 2100) return resBadge('4K', '4K Ultra HD', 'UHD', 'premium');
    if (width >= 2500 || height >= 1400) return resBadge('1440p', '1440p Quad HD', 'QHD');
    if (width >= 1900 || height >= 1000) return resBadge('1080p', '1080p Full HD', 'FULL HD');
    if (width >= 1200 || height >= 700) return resBadge('720p', '720p HD', 'HD');
    if (height >= 540) return resBadge('576p', '576p Standard Definition', 'SD');
    if (height >= 400 || width >= 640) return resBadge('480p', '480p Standard Definition', 'SD');
    return resBadge('SD', 'Standard Definition');
};

const hdrBadge = (video: MediaStream): MediaSpecBadge | null => {
    const range = `${video.VideoRangeType ?? ''} ${video.VideoRange ?? ''}`;
    if (/dovi/i.test(range)) return { kind: 'hdr', tier: 'premium', primary: 'DV', secondary: 'HDR', ariaLabel: 'Dolby Vision' };
    if (/hdr10\+|hdr10plus/i.test(range)) return { kind: 'hdr', tier: 'premium', primary: 'HDR', secondary: '10+', ariaLabel: 'HDR10+' };
    if (/hdr10/i.test(range)) return { kind: 'hdr', tier: 'premium', primary: 'HDR', secondary: '10', ariaLabel: 'HDR10' };
    if (/hlg/i.test(range)) return { kind: 'hdr', tier: 'premium', primary: 'HDR', secondary: 'HLG', ariaLabel: 'HLG HDR' };
    if (/hdr/i.test(range)) return { kind: 'hdr', tier: 'premium', primary: 'HDR', ariaLabel: 'HDR' };
    return null;
};

const audioChannels = (audio: MediaStream): ChannelToken | null => {
    const ch = audio.Channels ?? 0;
    const layout = `${audio.ChannelLayout ?? ''} ${audio.DisplayTitle ?? ''}`;
    if (ch >= 8 || /\b7\.1\b/i.test(layout)) return { sub: '7.1', solo: '7.1', aria: '7.1 Surround' };
    if (ch === 7 || /\b6\.1\b/i.test(layout)) return { sub: '6.1', solo: '6.1', aria: '6.1 Surround' };
    if (ch >= 6 || /\b5\.1\b/i.test(layout)) return { sub: '5.1', solo: '5.1', aria: '5.1 Surround' };
    if (ch === 4 || /\b4\.0\b|\bquad\b/i.test(layout)) return { sub: '4.0', solo: '4.0', aria: '4.0 Quad' };
    if (ch === 3 || /\b2\.1\b/i.test(layout)) return { sub: '2.1', solo: '2.1', aria: '2.1 Audio' };
    if (ch === 2 || /\bstereo\b|\b2\.0\b/i.test(layout)) return { sub: 'STEREO', solo: 'STEREO', soloSub: '2.0', aria: '2.0 Stereo' };
    if (ch === 1 || /\bmono\b|\b1\.0\b/i.test(layout)) return { sub: 'MONO', solo: 'MONO', soloSub: '1.0', aria: '1.0 Mono' };
    return null;
};

const audioFormat = (audio: MediaStream): AudioFormat | null => {
    const descriptor = `${audio.Profile ?? ''} ${audio.Title ?? ''} ${audio.DisplayTitle ?? ''}`;
    const codec = (audio.Codec ?? '').trim().toLowerCase();
    if (/atmos/i.test(descriptor)) return { label: 'ATMOS', aria: 'Dolby Atmos', tier: 'premium' };
    if (/dts[:\s-]?x/i.test(descriptor)) return { label: 'DTS:X', aria: 'DTS:X', tier: 'premium' };
    if (/truehd/i.test(descriptor) || codec === 'truehd') return { label: 'TRUEHD', aria: 'TrueHD', tier: 'premium' };
    if (/dts[-\s]?hd/i.test(descriptor)) return { label: 'DTS-HD', aria: 'DTS-HD', tier: 'premium' };
    if (/\bdts\b/i.test(descriptor) || codec === 'dts' || codec === 'dca') return { label: 'DTS', aria: 'DTS', tier: 'std' };
    if (/e-?ac-?3|dolby\s+digital\s*\+|dd\+|ddp/i.test(descriptor) || codec === 'eac3') return { label: 'DD+', aria: 'Dolby Digital Plus', tier: 'std' };
    if (/\bac-?3\b|dolby\s+digital\b|\bdd\b/i.test(descriptor) || codec === 'ac3') return { label: 'DD', aria: 'Dolby Digital', tier: 'std' };
    if (codec === 'flac' || /\bflac\b/i.test(descriptor)) return { label: 'FLAC', aria: 'FLAC', tier: 'premium' };
    if (codec.startsWith('pcm') || /\bl?pcm\b/i.test(descriptor)) return { label: 'PCM', aria: 'PCM', tier: 'std' };
    if (codec === 'opus' || /\bopus\b/i.test(descriptor)) return { label: 'OPUS', aria: 'Opus', tier: 'std' };
    if (codec === 'aac' || /\baac\b/i.test(descriptor)) return { label: 'AAC', aria: 'AAC', tier: 'std' };
    if (codec === 'mp3' || /\bmp3\b/i.test(descriptor)) return { label: 'MP3', aria: 'MP3', tier: 'std' };
    return null;
};

const audioBadge = (audio: MediaStream): MediaSpecBadge | null => {
    const fmt = audioFormat(audio);
    const ch = audioChannels(audio);
    if (fmt && ch) {
        return { kind: 'audio', tier: fmt.tier, primary: fmt.label, secondary: ch.sub, ariaLabel: `${fmt.aria} ${ch.aria}` };
    }
    if (fmt) return { kind: 'audio', tier: fmt.tier, primary: fmt.label, ariaLabel: fmt.aria };
    if (ch) {
        return ch.soloSub
            ? { kind: 'audio', tier: 'std', primary: ch.solo, secondary: ch.soloSub, ariaLabel: ch.aria }
            : { kind: 'audio', tier: 'std', primary: ch.solo, ariaLabel: ch.aria };
    }
    return null;
};

const sourceStreams = (item: SpecItem | null | undefined): readonly MediaStream[] => {
    const raw = item?.MediaSources?.[0]?.MediaStreams;
    return raw && typeof raw.length === 'number' && typeof raw.find === 'function' ? raw : [];
};

const speakerIcon = (doc: Document): SVGSVGElement => {
    const svg = doc.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', 'mq-spec-ico');
    svg.setAttribute('viewBox', '0 0 16 16');
    svg.setAttribute('aria-hidden', 'true');
    const cone = doc.createElementNS(SVG_NS, 'path');
    cone.setAttribute('d', 'M2.2 6h2.7L8.6 3v10L4.9 10H2.2z');
    cone.setAttribute('fill', 'currentColor');
    const waves = doc.createElementNS(SVG_NS, 'path');
    waves.setAttribute('d', 'M10.7 5.5a3.4 3.4 0 0 1 0 5M12.6 3.7a5.9 5.9 0 0 1 0 8.6');
    waves.setAttribute('fill', 'none');
    waves.setAttribute('stroke', 'currentColor');
    waves.setAttribute('stroke-width', '1.45');
    waves.setAttribute('stroke-linecap', 'round');
    svg.append(cone, waves);
    return svg;
};

/**
 * Extract up to three structured technical badges (resolution, HDR, audio) from an item's primary MediaSource.
 * @param item Jellyfin item with optional MediaSources.
 * @returns Structured badge descriptors in display order.
 */
export function extractMediaSpecs(item: SpecItem | null | undefined): MediaSpecBadge[] {
    const streams = sourceStreams(item);
    if (!streams.length) return [];
    const video = streams.find(stream => stream?.Type === 'Video');
    const audioStreams = streams.filter(stream => stream?.Type === 'Audio');
    const audio = audioStreams.find(stream => stream.IsDefault) ?? audioStreams[0];
    const badges: MediaSpecBadge[] = [];
    for (const candidate of [
        video ? videoResolutionBadge(video) : null,
        video ? hdrBadge(video) : null,
        audio ? audioBadge(audio) : null
    ]) {
        if (candidate) badges.push(candidate);
    }
    return badges.slice(0, 3);
}

/**
 * Render one structured technical badge as a high-contrast split hardware emblem.
 * @param doc Owner document used to create DOM and SVG nodes.
 * @param className Surface-specific badge class (`mqh-spec`, `mqh-pop-spec`, or `mq-detail-spec`).
 * @param spec Structured badge descriptor from `extractMediaSpecs`.
 * @returns The constructed badge span element.
 */
export function createSpecBadge(doc: Document, className: string, spec: MediaSpecBadge): HTMLSpanElement {
    const chip = doc.createElement('span');
    chip.className = className;
    chip.setAttribute('data-spec-kind', spec.kind);
    chip.setAttribute('data-spec-tier', spec.tier);
    chip.setAttribute('aria-label', spec.ariaLabel);
    chip.setAttribute('title', spec.ariaLabel);
    const main = doc.createElement('span');
    main.className = 'mq-spec-main';
    if (spec.kind === 'audio') main.append(speakerIcon(doc));
    main.append(doc.createTextNode(spec.primary));
    chip.append(main);
    if (spec.secondary) {
        const sub = doc.createElement('span');
        sub.className = 'mq-spec-sub';
        sub.textContent = spec.secondary;
        chip.append(sub);
    }
    return chip;
}

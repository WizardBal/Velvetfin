import type { SvgShape } from '../icons/icons';
import type { ChunkHost } from './chunk-host';

export interface VelvetfinChunks {
    host?: ChunkHost;
    icons?: Map<string, readonly SvgShape[]>;
    customize?: unknown;
    details?: unknown;
    repairs?: unknown;
    browse?: unknown;
    services?: unknown;
    preview?: unknown;
    sidebar?: unknown;
}

declare global {
    interface Window {
        __velvetfinChunks?: VelvetfinChunks;
    }
}

const inFlight = new Map<string, Promise<unknown>>();

const readRegisteredChunk = (key: keyof VelvetfinChunks): unknown => {
    const chunks = window.__velvetfinChunks;
    return chunks ? Reflect.get(chunks, key) : undefined;
};

/**
 * Resolve an on-demand Velvetfin chunk URL next to the running main script, preserving cache-busting queries.
 * @param file The chunk asset filename, such as `customize.js`.
 * @returns The resolved relative or absolute URL for the chunk script.
 */
export function resolveChunkUrl(file: string): string {
    const script = document.querySelector<HTMLScriptElement>('script[src*="velvetfin.js"]');
    const src = script?.getAttribute('src');
    if (src) {
        const replaced = src.replace(/velvetfin\.js(?=[?#]|$)/, file);
        if (replaced !== src) return replaced;
    }
    return `velvetfin/${file}`;
}

/**
 * Load a named Velvetfin script chunk once, deduplicating concurrent requests and cleaning failed tags for retry.
 * @param file The chunk filename under the Velvetfin asset prefix.
 * @param key The global registry property written when the chunk executes.
 * @returns The registered factory from `window.__velvetfinChunks`.
 */
export function loadChunk<T>(file: string, key: keyof VelvetfinChunks): Promise<T> {
    const loaded = readRegisteredChunk(key);
    if (loaded !== undefined) return Promise.resolve(loaded as T);
    const pending = inFlight.get(key);
    if (pending) return pending as Promise<T>;

    const url = resolveChunkUrl(file);
    const request = new Promise<T>((resolve, reject) => {
        const tag = document.createElement('script');
        tag.defer = true;
        const cleanup = () => {
            tag.removeEventListener('load', onLoad);
            tag.removeEventListener('error', onError);
        };
        const fail = (message: string) => {
            cleanup();
            tag.remove();
            inFlight.delete(key);
            reject(new Error(message));
        };
        const onLoad = () => {
            const factory = readRegisteredChunk(key);
            if (factory === undefined) { fail(`Velvetfin chunk missing registration: ${file}`); return; }
            cleanup();
            inFlight.delete(key);
            resolve(factory as T);
        };
        const onError = () => { fail(`Failed to load Velvetfin chunk: ${file}`); };
        tag.addEventListener('load', onLoad, { once: true });
        tag.addEventListener('error', onError, { once: true });
        tag.setAttribute('src', url);
        (document.head || document.documentElement).append(tag);
    });
    inFlight.set(key, request);
    return request;
}

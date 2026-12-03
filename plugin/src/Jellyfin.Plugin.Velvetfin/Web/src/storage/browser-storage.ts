/**
 * Read a local value, returning null when storage is unavailable.
 * @param key - Local storage key.
 * @returns The stored value or null.
 */
export function storageGet(key: string): string | null {
    try {
        return localStorage.getItem(key);
    } catch {
        return null;
    }
}

/**
 * Write or remove a local value; unavailable storage is ignored.
 * @param key - Local storage key.
 * @param value - The value, or null to remove it.
 */
export function storageSet(key: string, value: string | null): void {
    try {
        if (value === null) localStorage.removeItem(key);
        else localStorage.setItem(key, value);
    } catch {
        // Storage is unavailable.
    }
}

/**
 * Read a session value, returning null when storage is unavailable.
 * @param key - Session storage key.
 * @returns The stored value or null.
 */
export function sessionGet(key: string): string | null {
    try {
        return sessionStorage.getItem(key);
    } catch {
        return null;
    }
}

/**
 * Write or remove a session value; unavailable storage is ignored.
 * @param key - Session storage key.
 * @param value - The value, or null to remove it.
 */
export function sessionSet(key: string, value: string | null): void {
    try {
        if (value === null) sessionStorage.removeItem(key);
        else sessionStorage.setItem(key, value);
    } catch {
        // Storage is unavailable.
    }
}

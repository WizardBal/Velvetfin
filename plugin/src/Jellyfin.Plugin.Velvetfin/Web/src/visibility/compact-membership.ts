const GUID_ID = /^[a-f\d]{32}$/;
const GUID_BYTES = 16;

interface CompactMembership {
    size: number;
    bytes: Uint8Array;
    other: Set<string>;
    has(id: string): boolean;
}

/**
 * Pack all 128 bits of each normalized GUID for exact membership checks.
 * @param ids - The complete, validated inventory of visible title IDs.
 * @returns The packed inventory, or null when it exceeds the retention limit.
 */
export function compactMembership(ids: ReadonlySet<string>): CompactMembership | null {
    if (ids.size > 500000) return null;
    const guids: string[] = [], other = new Set<string>();
    for (const id of ids) {
        if (GUID_ID.test(id)) guids.push(id);
        else {
            other.add(id);
            // Inventory validation limits each identifier to 128 characters.
            if (other.size > 1000) return null;
        }
    }
    guids.sort(function (left, right) {
        if (left < right) return -1;
        if (left > right) return 1;
        return 0;
    });
    const bytes = new Uint8Array(guids.length * GUID_BYTES);
    guids.forEach(function (id, index) {
        for (let offset = 0; offset < GUID_BYTES; offset++) {
            bytes[index * GUID_BYTES + offset] = Number.parseInt(id.slice(offset * 2, offset * 2 + 2), 16);
        }
    });
    return { size: ids.size, bytes, other, has: compactMembershipHas };
}

/**
 * Search the sorted byte records, with exact lookup for non-GUID identifiers.
 * @param id - A normalized candidate title ID.
 * @returns Whether the complete candidate identity is in the inventory.
 */
function compactMembershipHas(this: CompactMembership, id: string): boolean {
    if (!GUID_ID.test(id)) return this.other.has(id);
    let low = 0, high = this.bytes.length / GUID_BYTES - 1;
    while (low <= high) {
        const middle = Math.floor((low + high) / 2);
        let order = 0;
        for (let offset = 0; offset < GUID_BYTES; offset++) {
            order = Number.parseInt(id.slice(offset * 2, offset * 2 + 2), 16) - this.bytes[middle * GUID_BYTES + offset];
            if (order) break;
        }
        if (!order) return true;
        if (order < 0) high = middle - 1;
        else low = middle + 1;
    }
    return false;
}

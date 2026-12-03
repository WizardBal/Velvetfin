type RowFocus = { rowControl: string; wasVisible: boolean };
type ItemFocus = { id: string | null; index: number; position: number };
type CardFocus = RowFocus | ItemFocus;

const controlSelector = 'button, a, [tabindex]';

/**
 * Capture the current keyboard control in a Home row or Browse grid.
 * @param root The row or grid that may contain the active control.
 * @returns The card identity, control position or row control.
 */
export function cardFocus(root: HTMLElement | null): CardFocus | null {
    const active = document.activeElement as HTMLElement | null;
    if (!root || !root.contains(active)) return null;
    const rowControl = ['mqh-row-link', 'mqh-more', 'mqh-arrow--prev', 'mqh-arrow--next']
        .find(function (name) { return active!.classList.contains(name); });
    if (rowControl) return { rowControl, wasVisible: !active!.hidden };
    const card = active!.closest('[data-id]');
    if (!card || !root.contains(card)) return null;
    const controls = Array.from(card.querySelectorAll(controlSelector));
    const index = controls.indexOf(active!);
    if (index < 0) return null;
    const position = root.classList.contains('mqh-grid') ? Array.from(root.children).indexOf(card) : -1;
    return { id: card.getAttribute('data-id'), index, position };
}

/**
 * Restore a row control, or the corresponding card action after content changes.
 * @param root The replacement row or grid.
 * @param snapshot The capture retained by the current row or feed.
 */
export function restoreCardFocus(root: HTMLElement | null, snapshot: unknown): void {
    const saved = snapshot as CardFocus | null | undefined;
    if (!root || !saved) return;
    if ((saved as RowFocus).rowControl) {
        const row = saved as RowFocus;
        const control = root.querySelector<HTMLElement>('.' + row.rowControl);
        if (control) {
            if (row.wasVisible && control.hidden) control.hidden = false;
            control.focus({ preventScroll: true });
        }
        return;
    }
    const item = saved as ItemFocus;
    const cards = Array.from(root.querySelectorAll('[data-id]'));
    let card = cards.find(function (candidate) { return candidate.getAttribute('data-id') === item.id; });
    let fallback = false;
    if (!card && root.classList.contains('mqh-grid') && item.position >= 0) {
        const gridCards = Array.from(root.children).filter(function (candidate) { return candidate.matches('.mqh-card[data-id]'); });
        card = gridCards[Math.min(item.position, gridCards.length - 1)];
        fallback = true;
    }
    const controls = card && card.querySelectorAll<HTMLElement>(controlSelector);
    const control = controls && (controls[item.index] || (fallback && controls[0]));
    if (control) control.focus({ preventScroll: true });
}

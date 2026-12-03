import { el } from '../../core/dom';
import { icon } from '../../icons/icons';

export interface CardBadgeState {
    __mqUnknown?: string[];
    Played?: unknown;
    UnplayedItemCount?: unknown;
}

/**
 * Paint or clear the watched checkmark or remaining episode count badge on a poster card.
 * @param art Card artwork container inside `.mqh-card`.
 * @param type Jellyfin item type (`Series`, `Season`, `Movie`, etc.).
 * @param data User-state snapshot resolved for the item.
 */
export function paintCardBadge(
    art: Element | null | undefined,
    type: string | null | undefined,
    data: CardBadgeState | null | undefined
): void {
    if (!art) return;
    art.querySelector('.mqh-card-badge')?.remove();
    if (!data) return;
    const unknown = data.__mqUnknown;
    const watched = !unknown?.includes('Played') && data.Played === true;
    const count = !watched && !unknown?.includes('UnplayedItemCount') && (type === 'Series' || type === 'Season') &&
        typeof data.UnplayedItemCount === 'number' && data.UnplayedItemCount > 0 ? String(data.UnplayedItemCount) : '';
    if (watched || count) {
        art.append(el('span', { class: 'mqh-card-badge mqh-card-' + (watched ? 'watched' : 'count'), 'aria-hidden': 'true' }, watched ? icon('check') : count));
    }
}

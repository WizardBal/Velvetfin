import { el } from '../../core/dom';
import { icon } from '../../icons/icons';

/**
 * Paint the label, icon and current state of the existing favorite button.
 * @param button The favorite button.
 * @param heart Use native Favorites wording and artwork.
 * @param labelled Include the visible My List label.
 * @param on Whether the title is selected.
 * @param uncertain Whether the state needs a fresh read.
 */
export function paintFavoriteControl(button: HTMLButtonElement, heart: boolean, labelled: boolean, on: boolean, uncertain: boolean): void {
    const wasOn = button.getAttribute('aria-pressed') === 'true';
    if (uncertain) {
        button.removeAttribute('aria-pressed');
        button.setAttribute('aria-label', 'Refresh My List status');
        button.setAttribute('title', 'Refresh My List status');
    } else {
        const list = heart ? 'Favorites' : 'My List';
        const action = on ? 'Remove from ' : 'Add to ';
        button.setAttribute('aria-pressed', String(on));
        button.setAttribute('aria-label', list);
        button.setAttribute('title', action + list);
    }

    const listIcon = on ? 'check' : 'plus';
    const graphic = button.firstElementChild;
    if (graphic?.localName !== 'svg') button.replaceChildren(icon(heart ? 'heart' : listIcon));
    else if (!heart && wasOn !== on) graphic.replaceWith(icon(listIcon));

    const label = button.children.item(1);
    if (labelled && !label) button.append(el('span', { text: 'My List' }));
    if (!labelled) label?.remove();
}

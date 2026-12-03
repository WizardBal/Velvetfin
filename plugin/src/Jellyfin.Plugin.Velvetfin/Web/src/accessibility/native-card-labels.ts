import type { NativeAccessibleName } from './native-name';

const cardSelector = '.card[data-id], .card[data-userid]';
const hiddenContent = '[hidden], .hide, [aria-hidden="true"]';
const controlAlternatives = '[aria-label]:not([aria-label=""]), [aria-labelledby]:not([aria-labelledby=""]), img[alt]:not([alt=""])';
const userAlternatives = controlAlternatives + ', [role="img"][title]:not([title=""])';

const visibleText = (node: Element | null): string =>
    node && !node.closest(hiddenContent) ? node.textContent?.trim() || '' : '';

const controlHasName = (control: HTMLElement, alternatives: string): boolean => {
    const content = control.cloneNode(true) as HTMLElement;
    content.querySelectorAll('[aria-hidden="true"]').forEach(node => { node.remove(); });
    return !!(content.textContent?.trim() || content.querySelector(alternatives));
};

const nameUserCard = (card: Element, names: NativeAccessibleName): void => {
    if (!/^#\/dashboard\/users\/?(?:\?|$)/.test(location.hash)) return;
    const name = visibleText(card.querySelector('.cardFooter > .cardText:not(.cardText-secondary)'));
    card.querySelectorAll<HTMLElement>('a.cardContent, button.btnUserMenu').forEach(control => {
        if (control.closest(cardSelector) !== card) return;
        const prefix = control.classList.contains('btnUserMenu') ? 'More options for ' : '';
        names.name(control, !controlHasName(control, userAlternatives) && name ? prefix + name : null);
    });
};

const nameWizardMenu = (card: Element, names: NativeAccessibleName): void => {
    const footer = card.querySelector(':scope > .visualCardBox > .visualCardBox-cardFooter');
    const menu = footer?.querySelector<HTMLButtonElement>('button.btnCardMenu[is="paper-icon-button-light"]');
    if (!menu) return;
    const name = visibleText(footer!.querySelector('.cardText:not(.cardText-secondary)'));
    names.name(menu, name && !controlHasName(menu, controlAlternatives) ? 'More options for ' + name : null);
};

const isNativeCardContent = (card: Element, element: Element): boolean =>
    element.closest('.card[data-id]') === card;

const repairMediaCard = (card: Element, names: NativeAccessibleName): void => {
    // Visible native captions already describe these redundant thumbnails.
    const titled = Array.from(card.querySelectorAll('.cardText')).some(title => !!visibleText(title));
    if (titled) {
        card.querySelectorAll<HTMLImageElement>('.cardContent .cardImageContainer img:not([alt]):not([role]):not([tabindex])').forEach(image => {
            if (isNativeCardContent(card, image) && !image.closest('a, button') &&
                !image.hasAttribute('aria-label') && !image.hasAttribute('aria-labelledby') && !image.title) image.alt = '';
        });
    }
    card.querySelectorAll<HTMLElement>('.cardContent .itemLinearProgress[role="progressbar"]').forEach(bar => {
        if (isNativeCardContent(card, bar)) names.name(bar, 'Playback progress');
    });
};

type CardElements = NodeListOf<Element> | ReadonlySet<Element>;

const repairCards = (cards: CardElements, names: NativeAccessibleName): void => {
    const wizardLibrary = /^#\/wizard\/library\/?(?:\?|$)/.test(location.hash);
    cards.forEach(card => {
        if (!card.isConnected || card.closest('.mqh-root')) return;
        if (card.hasAttribute('data-userid')) { nameUserCard(card, names); return; }
        if (wizardLibrary && card.closest('#wizardLibraryPage #divVirtualFolders')) nameWizardMenu(card, names);
        repairMediaCard(card, names);
    });
};

const affectedCards = (records: MutationRecord[]): Set<Element> => {
    const cards = new Set<Element>();
    const collect = (target: Node, added: boolean) => {
        if (target.nodeType !== 1 || !target.isConnected) return;
        const node = target as Element;
        if (node.closest('.mqh-root')) return;
        const card = node.closest(cardSelector);
        if (card) cards.add(card);
        else if (added) node.querySelectorAll(cardSelector).forEach(child => { cards.add(child); });
    };
    records.forEach(record => {
        collect(record.target, false);
        record.addedNodes.forEach(node => { collect(node, true); });
    });
    return cards;
};

/**
 * Share native card repairs between the startup scan and existing mutation batch.
 * @param names The shared writer that preserves names supplied by Jellyfin.
 * @returns The native card selector and repair operations.
 */
export function createNativeCardLabels(names: NativeAccessibleName) {
    return {
        selector: cardSelector,
        repair(cards: CardElements) { repairCards(cards, names); },
        changed(records: MutationRecord[]) { this.repair(affectedCards(records)); }
    };
}

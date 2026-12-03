interface ActiveMetadataTree {
    page: Element;
    tree: Element;
    observer: MutationObserver;
}

interface MetadataTree {
    active: ActiveMetadataTree | null;
    stop(page?: Element | null): void;
    mount(page: Element | null): void;
}

const expandIcon = '.jstree-ocl[aria-expanded]';

const repairExpandedState = (tree: Element, target: Node): void => {
    if (target.nodeType !== 1 || !tree.isConnected || !tree.contains(target)) return;
    const root = target as Element;
    const icons = root.matches(expandIcon) ? [root] : root.querySelectorAll(expandIcon);
    icons.forEach(icon => {
        const branch = icon.parentElement!;
        const item = branch.querySelector(':scope > .jstree-anchor[role="treeitem"]');
        if (!item) return;
        // A newer native close may have changed the branch after the icon was queued.
        item.setAttribute('aria-expanded', String(branch.classList.contains('jstree-open')));
        icon.removeAttribute('aria-expanded');
    });
};

/**
 * Move jsTree's expansion state onto the current native tree item.
 * @returns A controller scoped to one active metadata editor.
 */
export function createMetadataTree(): MetadataTree {
    return {
        active: null,
        stop(page) {
            const active = this.active;
            if (!active || (page && active.page !== page)) return;
            active.observer.disconnect();
            this.active = null;
        },
        mount(page) {
            const tree = page?.isConnected && !page.classList.contains('hide') && page.matches('.metadataEditorPage')
                ? page.querySelector('.libraryTree') : null;
            if (this.active && this.active.tree === tree) return;
            this.stop();
            if (!tree || !page) return;
            const repair = (node: Node) => { repairExpandedState(tree, node); };
            const observer = new MutationObserver(records => {
                records.forEach(record => {
                    if (record.type === 'attributes') repair(record.target);
                    else record.addedNodes.forEach(repair);
                });
            });
            this.active = { page, tree, observer };
            observer.observe(tree, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-expanded'] });
            repair(tree);
        }
    };
}

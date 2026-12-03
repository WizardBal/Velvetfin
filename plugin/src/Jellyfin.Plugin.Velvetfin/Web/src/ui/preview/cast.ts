import { el } from '../../core/dom';
import { icon } from '../../icons/icons';
import { createViewLifetime, waitForView, type SessionLifetime } from '../../session/lifetime';
import type { NativeItemMethod } from '../../session/native-client';
import type { ActorScope } from '../../storage/scope';

interface CastItem {
    Id?: string;
    Type?: string;
    Name?: string;
    SeriesId?: string;
    SeriesName?: string;
}

interface Person {
    Id?: string;
    Type?: string;
    Name?: string;
    Role?: string;
    PrimaryImageTag?: string;
}

type CastClient = { getItem?: NativeItemMethod };
type CastResult = { People?: Person[] };

interface PreviewHold {
    node: HTMLElement;
}

interface CastDependencies {
    data: { scope(): ActorScope };
    sessionLifetime: SessionLifetime;
    history: { enter(close: () => void): () => void };
    defer(this: void, read: () => ReturnType<NativeItemMethod> | undefined): ReturnType<NativeItemMethod>;
    pop(this: void): {
        node: HTMLElement | null;
        holdFor(close: () => void): PreviewHold;
        releaseHold(hold: PreviewHold): void;
        close(immediate?: boolean): void;
    };
    imageUrl(this: void, id: string | undefined, type: string, tag: string | undefined, width: number): string | null;
    img(this: void, url: string | null, className: string, alt: string): HTMLImageElement | null;
}

const castHref = (personId: string, scope: ActorScope, personServerId: unknown): { href: string; serverId: string } => {
    let serverId = '';
    if (typeof personServerId === 'string' && personServerId) serverId = personServerId;
    else if (typeof scope.server === 'string') serverId = scope.server;
    const href = '#/details?id=' + encodeURIComponent(personId) + (serverId ? '&serverId=' + encodeURIComponent(serverId) : '');
    return { href, serverId };
};

const nextCastFocus = (button: HTMLButtonElement, list: HTMLUListElement, shiftKey: boolean): HTMLElement => {
    const links = Array.from(list.querySelectorAll<HTMLAnchorElement>('.mqh-cast-link'));
    const targets: HTMLElement[] = links.length ? [button, ...links] : [button, list];
    const index = targets.indexOf(document.activeElement as HTMLElement);
    if (index === -1) return (shiftKey ? targets.at(-1) : targets.at(0)) || button;
    const step = shiftKey ? -1 : 1;
    return targets.at((index + step + targets.length) % targets.length) || button;
};

const castPerson = (person: Person, deps: CastDependencies, scope: ActorScope, onNavigate: () => void): HTMLLIElement => {
    const face = deps.img(deps.imageUrl(person.Id, 'Primary', person.PrimaryImageTag, 120), 'mqh-cast-face', '') ||
        el('span', { class: 'mqh-cast-face', 'aria-hidden': 'true', text: (person.Name || '?').charAt(0) });
    const name = el('strong', { text: person.Name || '' });
    const role = person.Role ? el('span', { class: 'mqh-cast-role', text: person.Role }) : null;
    const personId = typeof person.Id === 'string' ? person.Id : '';
    if (!personId) return el('li', { class: 'mqh-cast-person' }, face, name, role);
    const { href, serverId } = castHref(personId, scope, (person as { ServerId?: unknown }).ServerId);
    const link = el('a', {
        href,
        class: 'mqh-cast-link itemAction',
        'data-action': 'link',
        'data-id': personId,
        'data-serverid': serverId || undefined,
        'data-type': 'Person',
        'data-isfolder': 'false'
    }, face, name, role);
    link.addEventListener('click', onNavigate);
    return el('li', { class: 'mqh-cast-person has-link' }, link);
};

const bindCastDismissal = (scrim: HTMLDivElement, button: HTMLButtonElement, list: HTMLUListElement, close: () => void): (() => void) => {
    let outsideDown = false;
    const onPointerDown = (event: PointerEvent): void => { outsideDown = event.target === scrim; };
    const onOutsideClick = (event: MouseEvent): void => { if (event.target === scrim && outsideDown) close(); };
    // Home stays exactly where it was behind the panel.
    const onWheel = (event: WheelEvent): void => { if (!list.contains(event.target as Node)) event.preventDefault(); };
    const onKey = (event: KeyboardEvent): void => {
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); }
        else if (event.key === 'Tab') { event.preventDefault(); nextCastFocus(button, list, event.shiftKey).focus({ preventScroll: true }); }
    };
    button.addEventListener('click', close);
    scrim.addEventListener('pointerdown', onPointerDown);
    scrim.addEventListener('click', onOutsideClick);
    scrim.addEventListener('wheel', onWheel, { passive: false });
    document.addEventListener('keydown', onKey, true);
    return () => {
        button.removeEventListener('click', close);
        scrim.removeEventListener('pointerdown', onPointerDown);
        scrim.removeEventListener('click', onOutsideClick);
        scrim.removeEventListener('wheel', onWheel);
        document.removeEventListener('keydown', onKey, true);
    };
};

/**
 * Filter returned people to visible cast members.
 * @param full Item payload containing People.
 * @returns Filtered cast entries capped at 24.
 */
function filterCastPeople(full: unknown): Person[] {
    return (((full as CastResult | null | undefined) && (full as CastResult).People) || [])
        .filter(person => person.Type === 'Actor' || person.Type === 'GuestStar').slice(0, 24);
}

/**
 * Fetch cast from the item itself, falling back to its series for castless episodes.
 * @param item Previewed title metadata.
 * @param scope Active user/client scope.
 * @param current Active view predicate.
 * @param signal Cast dialog abort signal.
 * @param deps Preview Cast dependencies.
 * @returns Filtered cast list for display.
 */
async function readCastPeople(item: CastItem, scope: ActorScope, current: () => boolean,
    signal: AbortSignal, deps: CastDependencies): Promise<Person[]> {
    const primaryId = item.Type === 'Season' && item.SeriesId ? item.SeriesId : item.Id;
    const read = (targetId: string | undefined) => () => current() ? (scope.client as CastClient).getItem!(scope.uid, targetId) : undefined;
    const people = filterCastPeople(await waitForView(deps.defer(read(primaryId)), signal));
    if (people.length || !current() || item.Type !== 'Episode' || !item.SeriesId || item.SeriesId === primaryId) return people;
    return filterCastPeople(await waitForView(deps.defer(read(item.SeriesId)), signal));
}

/**
 * Create the Cast panel opened from a live preview.
 * @param deps The existing preview, history, item and artwork owners.
 * @returns The controller that owns the mounted Cast panel.
 */
export function createPreviewCast(deps: CastDependencies) {
    return {
        node: null as HTMLDivElement | null,
        undo: null as (() => void) | null,
        open(item: CastItem, opener: HTMLButtonElement): void {
            const scope = deps.data.scope();
            if (this.node || !deps.pop().node || !scope.uid || !scope.client) return;
            const view = createViewLifetime(deps.sessionLifetime.adopt(scope).signal);
            const current = () => !view.signal.aborted && deps.sessionLifetime.isActive(scope);
            let shouldRestoreFocus = true;
            const close = (restoreFocus = true): void => {
                shouldRestoreFocus = restoreFocus;
                this.close();
            };
            const name = item.Type === 'Episode' ? (item.SeriesName || item.Name) : item.Name;
            const button = el('button', { type: 'button', class: 'mqh-cast-close', 'aria-label': 'Close cast', title: 'Close' }, icon('close'));
            const list = el('ul', { class: 'mqh-cast-list', tabindex: '0' });
            const status = el('p', { class: 'mqh-cast-status', role: 'status', text: 'Loading…' });
            const panel = el('section', { class: 'mqh-cast', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Cast of ' + name },
                el('header', { class: 'mqh-cast-head' }, el('h2', { text: 'Cast' }), el('span', { text: name }), button), status, list);
            const scrim = el('div', { class: 'mqh-cast-scrim' }, panel);
            const unbind = bindCastDismissal(scrim, button, list, close);
            const hold = deps.pop().holdFor(close);
            const release = deps.history.enter(close);
            this.node = scrim;
            this.undo = () => {
                view.abort();
                unbind();
                scrim.remove();
                release();
                if (shouldRestoreFocus) opener.focus({ preventScroll: true });
                deps.pop().releaseHold(hold);
            };
            document.body.append(scrim);
            button.focus({ preventScroll: true });
            void readCastPeople(item, scope, current, view.signal, deps).then(people => {
                if (!current()) return;
                status.hidden = people.length > 0;
                status.textContent = 'No cast listed';
                const activeScope = deps.data.scope();
                const onNavigate = (): void => {
                    close(false);
                    deps.pop().close(true);
                };
                people.forEach(person => { list.append(castPerson(person, deps, activeScope, onNavigate)); });
            }).catch((err: unknown) => {
                if (!current()) return;
                console.debug('[Velvetfin] cast unavailable', err);
                status.textContent = 'The cast could not be loaded.';
            });
        },
        close(): void {
            const undo = this.undo;
            if (!undo) return;
            this.undo = null;
            this.node = null;
            undo();
        }
    };
}

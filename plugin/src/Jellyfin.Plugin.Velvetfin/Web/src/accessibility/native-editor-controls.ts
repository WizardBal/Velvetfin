import type { NativeAccessibleName } from './native-name';

type Forms = NodeListOf<Element> | ReadonlySet<Element>;

const GUIDE_LOGIN = '#liveTvGuideProviderPage .formLogin';
const EDITOR_SELECTOR = '.editItemMetadataForm, .dlg-libraryeditor, .page#userProfilePage, .xmltvForm, ' + GUIDE_LOGIN;
const EDITOR_HOSTS = '.page, .metadataEditorPage, .dialogContainer, .dialog, #userProfilePage';

/**
 * Identify Jellyfin's visually hidden pair of autofill decoys.
 * @param trap The native form's candidate container.
 * @returns Whether the container has the exact hidden decoy fields.
 */
function isAutofillTrap(trap: HTMLDivElement): boolean {
    if (trap.style.height !== '0px' || trap.style.overflow !== 'hidden' || trap.children.length !== 2) return false;
    const [username, password] = Array.from(trap.children) as HTMLInputElement[];
    return username.matches('input[type="text"][name="fakeusernameremembered"]') &&
        password.matches('input[type="password"][name="fakepasswordremembered"]') &&
        username.tabIndex < 0 && password.tabIndex < 0;
}

/**
 * Hide only the exact autofill decoys from assistive technology.
 * @param form A form inside the native editor or settings page.
 * @param owned Containers hidden by this runtime.
 */
function hideAutofillTraps(form: Element, owned: WeakSet<Element>): void {
    if (!form.matches(GUIDE_LOGIN)) return;
    form.querySelectorAll<HTMLDivElement>(':scope > div').forEach(trap => {
        if (!isAutofillTrap(trap)) {
            if (!owned.has(trap)) return;
            if (trap.getAttribute('aria-hidden') === 'true') trap.removeAttribute('aria-hidden');
            owned.delete(trap);
            return;
        }
        if (!trap.hasAttribute('aria-hidden')) {
            trap.setAttribute('aria-hidden', 'true');
            owned.add(trap);
        }
    });
}

/**
 * Name the original profile image input from the existing upload action.
 * @param form A candidate native form.
 * @param names The runtime's shared fallback name writer.
 */
function nameUploads(form: Element, names: NativeAccessibleName): void {
    form.querySelectorAll<HTMLInputElement>('#userProfilePage .imagePlaceHolder > input[type="file"]#uploadImage').forEach(input => {
        const named = Array.from(input.labels || []).some(label => label.textContent?.trim());
        const action = form.querySelector<HTMLElement>('#btnAddImage');
        const text = (action?.title || action?.textContent)?.trim();
        names.name(input, named ? null : text || 'Upload image');
    });
}

/**
 * Read the text of a provider's native label without its input or decorative nodes.
 * @param label A label associated with the native checkbox.
 * @returns The label's nondecorative text, if present.
 */
function providerLabelText(label: HTMLLabelElement): string | undefined {
    const content = label.cloneNode(true) as HTMLLabelElement;
    content.querySelectorAll('input, [aria-hidden="true"]').forEach(node => node.remove());
    return content.textContent?.trim();
}

/**
 * Name an otherwise unnamed provider checkbox using its visible label and heading.
 * @param input A native library provider checkbox.
 * @param labels Names this runtime owns.
 */
function nameProvider(input: HTMLInputElement, labels: WeakMap<HTMLElement, string>): void {
    const current = input.getAttribute('aria-label');
    const owned = current !== null && current === labels.get(input);
    if (current && !owned) return;
    const implicit = Array.from(input.labels || []).some(providerLabelText);
    if (input.title || input.getAttribute('aria-labelledby') || implicit) {
        if (owned) input.removeAttribute('aria-label');
        labels.delete(input);
        return;
    }
    const value = input.closest('.listItem')?.querySelector('.listItemBodyText')?.textContent?.trim();
    if (!value) return;
    const previous = input.closest('.checkboxList')?.previousElementSibling;
    const heading = previous?.matches('.checkboxListLabel') ? previous : previous?.querySelector('.checkboxListLabel');
    const context = heading?.textContent?.trim();
    const label = (context ? context + ': ' : '') + value;
    input.setAttribute('aria-label', label);
    labels.set(input, label);
}

/**
 * Name an otherwise unnamed native removal control using its visible row value.
 * @param button An editor's native removal button.
 * @param labels Names this runtime owns.
 */
function nameRemoval(button: HTMLButtonElement, labels: WeakMap<HTMLElement, string>): void {
    const current = button.getAttribute('aria-label');
    if (current && current !== labels.get(button) || button.getAttribute('aria-labelledby') || button.title) return;
    const path = button.classList.contains('btnRemovePath');
    const text = button.closest('.listItem')?.querySelector(path ? '.listItemBodyText' : '.textValue')?.textContent?.trim();
    const folder = text ? 'Remove folder ' + text : 'Remove folder';
    const label = path ? folder : 'Remove ' + (text || 'entry');
    button.setAttribute('aria-label', label);
    labels.set(button, label);
}

/**
 * Name the native XMLTV browse control when its contents supply no name.
 * @param button The native XMLTV file picker button.
 * @param names The runtime's shared fallback name writer.
 */
function nameXmltvBrowse(button: HTMLButtonElement, names: NativeAccessibleName): void {
    const content = button.cloneNode(true) as HTMLButtonElement;
    content.querySelectorAll('[aria-hidden="true"]').forEach(node => node.remove());
    const named = content.textContent?.trim() || content.querySelector('[aria-label]:not([aria-label=""]), [aria-labelledby]:not([aria-labelledby=""]), img[alt]:not([alt=""])');
    names.name(button, named ? null : 'Browse XMLTV file');
}

/**
 * Find forms touched by the runtime's existing document observer.
 * @param records The current mutation batch.
 * @returns Connected forms in delivery order.
 */
function changedForms(records: readonly MutationRecord[]): Set<Element> {
    const forms = new Set<Element>();
    const collect = (node: Node) => {
        if (node.nodeType !== 1 || !node.isConnected) return;
        const element = node as Element;
        const form = element.closest(EDITOR_SELECTOR);
        if (form) forms.add(form);
        else if (element.closest(EDITOR_HOSTS)) element.querySelectorAll(EDITOR_SELECTOR).forEach(child => forms.add(child));
    };
    records.forEach(record => {
        collect(record.target);
        record.addedNodes.forEach(collect);
    });
    return forms;
}

/**
 * Create native editor repairs sharing the runtime's accessibility observation.
 * @param names The runtime's shared fallback name writer.
 * @returns Hooks for startup and document mutation repairs.
 */
export function createNativeEditorControls(names: NativeAccessibleName) {
    const labels = new WeakMap<HTMLElement, string>();
    const autofillTraps = new WeakSet<Element>();
    const name = (forms: Forms) => forms.forEach(form => {
        form.querySelectorAll<HTMLButtonElement>('button.btnRemoveFromEditorList, button.btnDeletePerson, button.btnRemovePath').forEach(button => nameRemoval(button, labels));
        form.querySelectorAll<HTMLInputElement>('.libraryOptions .listItemCheckboxContainer input[type="checkbox"][data-pluginname]').forEach(input => nameProvider(input, labels));
        nameUploads(form, names);
        hideAutofillTraps(form, autofillTraps);
        form.querySelectorAll<HTMLButtonElement>('.xmltvForm button#btnSelectPath.emby-input-iconbutton').forEach(button => nameXmltvBrowse(button, names));
    });
    return {
        selector: EDITOR_SELECTOR,
        name,
        changed(records: readonly MutationRecord[]) { name(changedForms(records)); }
    };
}

import { loadChunk } from '../../core/chunk-loader';
import { scheduleFrame } from '../../core/scheduler';
import type { ActorScope } from '../../storage/scope';
import { SERVICES, NETWORKS } from '../rows/service-runtime';
import type { createCustomizeController } from './controller';
import type { sectionOpen, customizeSection, switchRow, customizeSegmented, chips, slider } from './controls';
import { createCustomizeHeader } from './header';
import type { createResetReopen } from './reset-reopen';

type Panel<PreferenceScope> = Parameters<typeof createCustomizeController<ActorScope, PreferenceScope>>[0];
type Header = Parameters<typeof createCustomizeHeader>[0];
type Allowed = () => boolean;
type MountedChunk<PreferenceScope> = ReturnType<typeof createCustomizeController<ActorScope, PreferenceScope>> & {
    sectionOpen: typeof sectionOpen;
    section: typeof customizeSection;
    switchRow: typeof switchRow;
    segmented: typeof customizeSegmented;
    chips: typeof chips;
    slider: typeof slider;
    _createResetReopen: typeof createResetReopen;
};
type ChunkDeps<PreferenceScope> = Omit<Panel<PreferenceScope>,
    'featuredChoices' | 'rowNames' | 'rowDescriptions' | 'sizeKeys' | 'accents' | 'backgrounds'>;
type ChunkFactory<PreferenceScope> = (deps: ChunkDeps<PreferenceScope>) => MountedChunk<PreferenceScope>;
type RuntimeDependencies<PreferenceScope> =
    Omit<Panel<PreferenceScope>, 'featuredChoices' | 'rowNames' | 'rowDescriptions' | 'sizeKeys' |
    'accents' | 'backgrounds' | 'builtins' | 'reopen'> & Pick<Header, 'nativeRepairs'>;
type FullCustomizeOwner<PreferenceScope> = ReturnType<typeof createCustomizeHeader> &
    Omit<ReturnType<typeof createCustomizeController<ActorScope, PreferenceScope>>, 'show' | 'showPending'> & {
        open: boolean;
        actor?: ActorScope;
        dismiss?: (() => void) | null;
        retireResetReopen?: () => void;
        sectionOpen: typeof sectionOpen;
        section: typeof customizeSection;
        switchRow: typeof switchRow;
        segmented: typeof customizeSegmented;
        chips: typeof chips;
        slider: typeof slider;
        _createResetReopen?: typeof createResetReopen;
        show(allowed?: Allowed, signal?: AbortSignal): Promise<void>;
        showPending(actor: ActorScope): void;
    };
type RuntimeOwner<PreferenceScope> = Omit<FullCustomizeOwner<PreferenceScope>,
    'sectionOpen' | 'section' | 'switchRow' | 'segmented' | 'chips' | 'slider'> &
    Partial<Pick<FullCustomizeOwner<PreferenceScope>, 'sectionOpen' | 'section' | 'switchRow' | 'segmented' | 'chips' | 'slider'>>;

/**
 * Compose the live Customize owner without loading the panel implementation until needed.
 * @param deps Existing runtime owners and read-late surface effects.
 * @returns The owner used by header, lifecycle wiring, and lazy Customize opening.
 */
export function createCustomizeRuntime<PreferenceScope>(deps: RuntimeDependencies<PreferenceScope>): RuntimeOwner<PreferenceScope> {
    const { config, history, userId, data, sessionSignal, prefs, settings, visibility, services, validation,
        nativeRepairs, clearStalePreview, invalidateServiceViews, refreshHome } = deps;
    // Install these methods on the live Customize owner that supplies their receiver.
    // eslint-disable-next-line @typescript-eslint/unbound-method
    const { available, ensureButton, refreshButton, makeButton, watch } = createCustomizeHeader({
        config, userId, customize: function () { return customize; },
        requestFrame: scheduleFrame,
        nativeRepairs
    });
    const builtins: Panel<PreferenceScope>['builtins'] = () => [...SERVICES, NETWORKS];
    const panelDeps: ChunkDeps<PreferenceScope> = {
        config, history, userId, data, sessionSignal, prefs, settings, visibility, services, builtins, validation,
        reopen: function (allowed, signal) { return customize.show(allowed, signal); },
        clearStalePreview, invalidateServiceViews, refreshHome
    };
    let panel: MountedChunk<PreferenceScope> | null = null;
    const mountPanel = (factory: ChunkFactory<PreferenceScope>): MountedChunk<PreferenceScope> => {
        if (panel) return panel;
        panel = factory(panelDeps);
        customize.sectionOpen = panel.sectionOpen;
        customize.section = panel.section;
        customize.switchRow = panel.switchRow;
        customize.segmented = panel.segmented;
        customize.chips = panel.chips;
        customize.slider = panel.slider;
        customize._createResetReopen = panel._createResetReopen;
        return panel;
    };
    const loadPanel = async (): Promise<MountedChunk<PreferenceScope>> => {
        const factory = await loadChunk<ChunkFactory<PreferenceScope>>('customize.js', 'customize');
        return mountPanel(factory);
    };
    const customize: RuntimeOwner<PreferenceScope> = {
        open: false,
        available, ensureButton, refreshButton, makeButton, watch,
        async show(allowed?: Allowed, signal?: AbortSignal) {
            const owner = customize as FullCustomizeOwner<PreferenceScope>;
            if (panel) return panel.show.call(owner, allowed, signal);
            const actor = data.scope();
            const openSignal = signal || sessionSignal(actor);
            const mounted = await loadPanel();
            if (openSignal.aborted || !data.sessionLifetime.isActive(actor)) return;
            return mounted.show.call(owner, allowed, signal);
        },
        showPending(actor: ActorScope) {
            const owner = customize as FullCustomizeOwner<PreferenceScope>;
            if (panel) { panel.showPending.call(owner, actor); return; }
            const openSignal = sessionSignal(actor);
            void loadPanel().then(mounted => {
                if (openSignal.aborted || !data.sessionLifetime.isActive(actor)) return;
                mounted.showPending.call(owner, actor);
            }, () => { /* caller checks pending state if chunk fails */ });
        }
    };
    const preloaded = window.__velvetfinChunks?.customize as ChunkFactory<PreferenceScope> | undefined;
    if (typeof preloaded === 'function') mountPanel(preloaded);
    return customize;
}

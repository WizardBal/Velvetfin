import type { SessionLifetime } from '../../session/lifetime';
import type { createPreferenceController } from '../../prefs/controller';
import type { createDetailsRuntime } from '../details/runtime';

type Prefs = ReturnType<typeof createPreferenceController>['prefs'];
type DetailPage = Parameters<ReturnType<typeof createDetailsRuntime>['details']['invalidate']>[0];
type LookOwner = { clear(): void };
type ThemeOwner = { retire(): void };
type ActorOwner = { sessionLifetime: SessionLifetime };
type DetailOwner = { invalidate(page: DetailPage): void };
type ServiceOwner = { invalidateGroups(): void };

interface ServiceBrowse {
    last: { key: string | null } | null;
    key: string | null;
    isOpen(): boolean;
    close(options: { fromUrl: boolean }): void;
}

/**
 * Release a retired Customize draft before the account monitor loads its replacement.
 * @param prefs The live preferences owner.
 * @param look The appearance token owner.
 * @param themeGate The active theme gate.
 * @param data The current actor reader.
 * @param details The live Details owner.
 */
export function clearStaleCustomizePreview(prefs: Prefs, look: LookOwner, themeGate: ThemeOwner,
    data: ActorOwner, details: DetailOwner): void {
    if (prefs.hasCurrentValues() && prefs.sessionLifetime.isActive(prefs.themeScope)) {
        prefs.apply();
        return;
    }
    look.clear();
    themeGate.retire();
    document.documentElement.classList.remove('mq-look-on');
    document.querySelectorAll<DetailPage>('#itemDetailPage').forEach(function (page) {
        if (!page._mqDetailActor || !data.sessionLifetime.isActive(page._mqDetailActor)) details.invalidate(page);
    });
}

/**
 * Retire only service Browse data after the active Customize draft changes it.
 * @param services The live service group owner.
 * @param browse The current Browse owner.
 */
export function invalidateCustomizeServiceViews(services: ServiceOwner, browse: ServiceBrowse): void {
    services.invalidateGroups();
    if (browse.last?.key?.indexOf('service:') === 0) browse.last = null;
    if (browse.isOpen() && browse.key?.indexOf('service:') === 0) browse.close({ fromUrl: true });
}

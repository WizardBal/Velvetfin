import { createVisibleInterval, type ScheduleDeadline } from '../core/scheduler';
import { createSessionMonitor } from '../session/account-monitor';
import { bindRuntimeNavigation, startRuntimeViews } from './wiring';

type Navigation = Omit<Parameters<typeof bindRuntimeNavigation>[0], 'runMaintenance' | 'updateMaintenanceTimer'>;
type Bootstrap = Parameters<typeof startRuntimeViews>[0];
type Monitor = Parameters<typeof createSessionMonitor>[0];
type RuntimeLifecycleDependencies = Navigation & Bootstrap & Monitor & {
    visibility: { bindMembershipClock(schedule: ScheduleDeadline): void };
    services: { bindCatalogClock(schedule: ScheduleDeadline): void };
};

/**
 * Start native routes, views and account monitoring in their original order.
 * @param deps Live runtime owners and readiness callbacks.
 */
export function startRuntimeLifecycle(deps: RuntimeLifecycleDependencies): void {
    const { api, userId, whenReady, showReadyHome, readyRevision, lifetime, exposedEvents, exposedManager,
        applySignedOutTheme, applyCardSizes, config, prefs, privateSettings, visibility, userState, home, services,
        data, items, browse, libraryHover, cardImages, details, customize, metadataTree, themeGate, pop, look,
        trackSelects, playback } = deps;
    const updateMaintenanceTimer = createVisibleInterval(function () { runMaintenance(); }, 5000);
    visibility.bindMembershipClock(updateMaintenanceTimer.scheduleDeadline);
    services.bindCatalogClock(updateMaintenanceTimer.scheduleDeadline);
    bindRuntimeNavigation({
        runMaintenance: function (historyTraversal) { runMaintenance(historyTraversal); }, updateMaintenanceTimer, userId, userState, data,
        customize, home, browse, pop, libraryHover, trackSelects, details, playback, metadataTree, themeGate,
        services, visibility, whenReady, showReadyHome
    });
    startRuntimeViews({ whenReady, showReadyHome, metadataTree, details, visibility, prefs, privateSettings,
        config, browse, services, libraryHover, pop, customize });

    const { runMaintenance, watchSessionEvents } = createSessionMonitor({
        api, userId, readyRevision, lifetime, exposedEvents, exposedManager, applySignedOutTheme, applyCardSizes,
        config, prefs, privateSettings, visibility, userState, home, services, data, items, browse, libraryHover,
        cardImages, details, customize, metadataTree, themeGate, pop, look
    });
    watchSessionEvents();
    updateMaintenanceTimer();
}

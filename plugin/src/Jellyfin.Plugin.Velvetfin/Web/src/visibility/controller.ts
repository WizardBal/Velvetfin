import { createLibraryViews } from './library-views';
import { createVisibilityMembership } from './membership';
import { createVisibilityReadiness } from './readiness';
import { createVisibilitySubscription } from './subscription';
import type { ActorScope } from '../storage/scope';

type Views = Parameters<typeof createLibraryViews>[0];
type Membership = Parameters<typeof createVisibilityMembership>[0];
type Readiness = Parameters<typeof createVisibilityReadiness>[0];
type Subscription = Parameters<typeof createVisibilitySubscription>[0];
type ViewsOwner = ThisParameterType<ReturnType<typeof createLibraryViews>['getViews']>;
type MembershipOwner = ThisParameterType<ReturnType<typeof createVisibilityMembership>['verified']>;
type ReadinessOwner = ThisParameterType<ReturnType<typeof createVisibilityReadiness>['ready']>;
type SubscriptionOwner = ThisParameterType<ReturnType<typeof createVisibilitySubscription>['reset']>;

interface VisibilityDependencies {
    prefs: Views['prefs'] & Readiness['prefs'];
    settings: Readiness['settings'];
    getJSON: Views['getJSON'] & Membership['getJSON'];
    all: Membership['all'] & Readiness['all'];
    resolved: Readiness['resolved'];
    home: Membership['home'] & Subscription['home'];
    browse: Readiness['browse'] & Subscription['browse'];
    userState: Subscription['userState'];
    sessionLifetime: Subscription['sessionLifetime'];
    refreshHome: Readiness['refreshHome'];
    coldHome: Readiness['coldHome'];
    clearEmptyParents: Membership['clearEmptyParents'];
    invalidateServices: Membership['invalidateServices'];
    VisibilityUnknownError: Membership['VisibilityUnknownError'];
    VisibilityChangedError: Membership['VisibilityChangedError'];
}

/**
 * Assemble the single owner for library views, membership, readiness and notifications.
 * @param deps The runtime's current preferences, native transport and presentation collaborators.
 * @returns The mutable visibility state used across Data, Home and Browse.
 */
export function createVisibilityController(deps: VisibilityDependencies) {
    const { prefs, settings, getJSON, all, resolved, home, browse, userState, sessionLifetime, refreshHome, coldHome,
        clearEmptyParents, invalidateServices, VisibilityUnknownError, VisibilityChangedError } = deps;
    const owner = {
        views: null as ViewsOwner['views'], viewsFor: null as ViewsOwner['viewsFor'],
        viewsOwner: null as ViewsOwner['viewsOwner'], viewsServer: null as ViewsOwner['viewsServer'],
        viewsLoading: null as ViewsOwner['viewsLoading'], viewsGeneration: 0, viewsAt: 0,
        subscription: null as SubscriptionOwner['subscription'], subscribedClient: null as SubscriptionOwner['subscribedClient'],
        subscriptionScope: null as SubscriptionOwner['subscriptionScope'], libraryRefresh: null as SubscriptionOwner['libraryRefresh'],
        retryJob: null as ReadinessOwner['retryJob'], retryScope: null as ReadinessOwner['retryScope'], retryAttempts: 0,
        retryStartup: null as ReadinessOwner['retryStartup'], recovering: false, recoveryLifetime: null as AbortController | null,
        index: null as ReadinessOwner['index'], indexScope: null as ReadinessOwner['indexScope'],
        actorScope: null as ReadinessOwner['actorScope'], indexKey: null as ReadinessOwner['indexKey'],
        building: null as ReadinessOwner['building'], settingsRead: null as ReadinessOwner['settingsRead'], builtAt: 0,
        unknown: new Set<string>(), failures: new Map() as ReadinessOwner['failures'],
        membershipPending: null as MembershipOwner['membershipPending'], membershipCache: null as MembershipOwner['membershipCache'],
        membershipExpiry: null as MembershipOwner['membershipExpiry'],
        ...createVisibilityMembership({ sessionLifetime, getJSON, all, clearEmptyParents, invalidateServices, home, VisibilityUnknownError, VisibilityChangedError }),
        ...createLibraryViews({ prefs, sessionLifetime, getJSON, clearEmptyParents, onViewsPublished }),
        ...createVisibilityReadiness({ prefs, settings, browse, refreshHome, coldHome, all, resolved, VisibilityUnknownError, VisibilityChangedError, sessionLifetime }),
        ...createVisibilitySubscription({ prefs, userState, home, browse, clearEmptyParents, invalidateServices, sessionLifetime })
    } satisfies ViewsOwner & MembershipOwner & ReadinessOwner & SubscriptionOwner;
    /**
     * Resume the live owner only after its native views are published.
     * @param scope The captured actor that owns the native views.
     * @param generation The published view generation.
     */
    function onViewsPublished(scope: ActorScope, generation: number): void { owner.resumeAfterViews(scope, generation); }
    return owner;
}

/* Optional local diagnostic. Paste into Jellyfin's DevTools console, navigate
   to a slow page, then run velvetfinLoadingDiagnostics.report(). Sends nothing.
   stop() removes every observer/listener. Reports omit URLs, IDs and tokens. */
(function () {
    'use strict';
    if (window.velvetfinLoadingDiagnostics) window.velvetfinLoadingDiagnostics.stop();
    const pages = [], tasks = [];
    const observedResources = [];
    let current, domObserver, taskObserver, resourceObserver, stopped = false;
    function kind(name) {
        try {
            const path = new URL(name, location.href).pathname;
            const image = /\/Images\/([^/]+)/i.exec(path);
            if (image) return 'Images/' + image[1];
            for (const endpoint of ['Shows/NextUp','UserItems/Resume','DisplayPreferences','UserViews','Velvetfin/Settings','Items','Genres']) {
                if (path.includes('/' + endpoint)) return endpoint;
            }
            return 'Other asset';
        } catch (err) { return 'Other asset'; }
    }
    function begin(event) {
        if (stopped) return;
        if (domObserver) domObserver.disconnect();
        const root = event && event.target && event.target.querySelectorAll ? event.target : document;
        current = {start: performance.now(), firstCardDomMs: null};
        pages.push(current);
        const check = function () {
            if (current.firstCardDomMs !== null) return;
            const cards = root.querySelectorAll('.card[data-id], .listItem[data-id], .mqh-card[data-id]');
            if (Array.from(cards).some(card => !card.closest('.hide, [hidden]') && card.getClientRects().length)) {
                current.firstCardDomMs = performance.now() - current.start;
                if (domObserver) domObserver.disconnect();
            }
        };
        domObserver = new MutationObserver(check);
        domObserver.observe(root, {childList: true, subtree: true, attributes: true, attributeFilter: ['class','hidden']});
        requestAnimationFrame(check);
    }
    try {
        // The native client can fill the default Resource Timing buffer before
        // diagnostics starts. Observe new responses instead of losing them.
        resourceObserver = new PerformanceObserver(list => observedResources.push.apply(observedResources, list.getEntries()));
        resourceObserver.observe({type: 'resource', buffered: true});
    } catch (err) { resourceObserver = null; }
    try {
        taskObserver = new PerformanceObserver(list => {
            for (const task of list.getEntries()) tasks.push({start: task.startTime, duration: task.duration});
        });
        taskObserver.observe({type: 'longtask', buffered: true});
    } catch (err) { taskObserver = null; }
    document.addEventListener('viewbeforeshow', begin, true);
    window.addEventListener('hashchange', begin);
    begin();
    function report() {
        const entries = resourceObserver ? observedResources : performance.getEntriesByType('resource');
        const report = pages.map((page, index) => {
            const end = pages[index + 1] ? pages[index + 1].start : performance.now();
            const resources = entries.filter(entry => entry.startTime >= page.start && entry.startTime < end);
            const groups = new Map();
            for (const entry of resources) {
                const name = kind(entry.name), group = groups.get(name) || {kind: name, requests: 0, maxDurationMs: 0, maxTimeToFirstByteMs: 0, transferredBytes: 0};
                group.requests++;
                group.maxDurationMs = Math.max(group.maxDurationMs, entry.duration);
                group.maxTimeToFirstByteMs = Math.max(group.maxTimeToFirstByteMs, entry.responseStart - entry.requestStart);
                group.transferredBytes += entry.transferSize || 0;
                groups.set(name, group);
            }
            return {page: index + 1, firstCardDomMs: page.firstCardDomMs,
                longTasks: tasks.filter(task => task.start >= page.start && task.start < end),
                resources: Array.from(groups.values()).sort((a,b) => b.maxDurationMs - a.maxDurationMs)};
        });
        return {note: 'Browser timings from this Jellyfin server. TTFB includes server/network wait; it does not isolate disk seek time. Zero transfer may be cached or unavailable. CSS image response timings do not prove image decode/paint time.', longTaskTimingSupported: !!taskObserver, pages: report};
    }
    window.velvetfinLoadingDiagnostics = {report: report, stop: function () {
        stopped = true;
        if (domObserver) domObserver.disconnect();
        if (taskObserver) taskObserver.disconnect();
        if (resourceObserver) resourceObserver.disconnect();
        document.removeEventListener('viewbeforeshow', begin, true);
        window.removeEventListener('hashchange', begin);
        return report();
    }};
    console.info('Velvetfin loading diagnostics started locally. Navigate to the slow page, then run velvetfinLoadingDiagnostics.report(). Run velvetfinLoadingDiagnostics.stop() when finished.');
})();

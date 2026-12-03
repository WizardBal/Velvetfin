/* Paste into DevTools on the installed beta, then navigate through home, a feed,
   details and a library. velvetfinNasProbe.download() saves a local receipt.
   Read-only: no requests, settings writes, user actions or route changes. */
(function () {
    'use strict';
    if (window.velvetfinNasProbe) window.velvetfinNasProbe.stop();
    const began = performance.now(), samples = [], observers = [];
    const counters = { longTasks: [], shifts: [], resources: [] };
    let stopped = false, current = null, build = null;
    const classify = function () {
        const route = location.hash.toLowerCase();
        if (/[?&]mq=/.test(route)) return 'feed';
        if (/details|item\?/.test(route)) return 'details';
        if (/movies|tvshows|library|list\?|music/.test(route)) return 'library';
        return /^#\/(?:home(?:\?|$)|\?|$)/.test(route) ? 'home' : 'other';
    };
    function observe(type, accept) {
        try {
            const observer = new PerformanceObserver(function (list) { list.getEntries().forEach(accept); });
            observer.observe({ type: type, buffered: false }); observers.push(observer);
        } catch (_) { /* Availability is included explicitly in the receipt. */ }
    }
    observe('longtask', function (entry) { counters.longTasks.push({ at: entry.startTime, duration: entry.duration }); });
    observe('layout-shift', function (entry) { if (!entry.hadRecentInput) counters.shifts.push({ at: entry.startTime, value: entry.value }); });
    observe('resource', function (entry) {
        let external = false, image = entry.initiatorType === 'img';
        try { const url = new URL(entry.name); external = /^https?:$/.test(url.protocol) && url.origin !== location.origin; image = image || /\/images\//i.test(url.pathname); } catch (_) {}
        // Request keys remain private inside this closure. Exports contain
        // counts and durations only, never URLs, item IDs, tokens or names.
        counters.resources.push({ at: entry.startTime, key: entry.name, image: image,
            bytes: entry.transferSize, bodyBytes: entry.encodedBodySize, duration: entry.duration,
            ttfb: Math.max(0, entry.responseStart - entry.requestStart), external: external });
    });
    function visible(node) {
        if (!node || !node.isConnected) return false;
        const rect = node.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < innerHeight && getComputedStyle(node).visibility !== 'hidden';
    }
    function route() {
        if (current) snapshot();
        current = { route: classify(), started: performance.now(), firstHeroMs: null, firstRowMs: null };
        samples.push(current);
    }
    function snapshot() {
        if (!current) return;
        const start = current.started, resources = counters.resources.filter(function (r) { return r.at >= start; });
        const keys = new Set(); let duplicates = 0;
        resources.forEach(function (r) { if (keys.has(r.key)) duplicates++; keys.add(r.key); });
        const longTasks = counters.longTasks.filter(function (r) { return r.at >= start; });
        Object.assign(current, { elapsedMs: performance.now() - start, requests: resources.length,
            duplicateRequests: duplicates, nonImageBytes: resources.filter(function (r) { return !r.image; }).reduce(function (n, r) { return n + r.bytes; }, 0),
            transferSizesUnavailable: resources.some(function (r) { return r.bytes === 0; }),
            resourceTtfbMs: resources.map(function (r) { return r.ttfb; }),
            externalResources: resources.filter(function (r) { return r.external; }).length,
            longTasks: longTasks.length, maxLongTaskMs: Math.max.apply(null, [0].concat(longTasks.map(function (r) { return r.duration; }))),
            totalBlockingMs: longTasks.reduce(function (n, r) { return n + Math.max(0, r.duration - 50); }, 0),
            layoutShift: counters.shifts.filter(function (r) { return r.at >= start; }).reduce(function (n, r) { return n + r.value; }, 0),
            heapBytes: performance.memory ? performance.memory.usedJSHeapSize : null,
            domNodes: document.getElementsByTagName('*').length });
    }
    const timer = setInterval(function () {
        if (stopped || !current) return;
        if (current.firstHeroMs === null && Array.from(document.querySelectorAll('.mqh-hero img,.mqh-hero-image')).some(function (node) { return visible(node) && (!('complete' in node) || node.complete && node.naturalWidth > 0); })) current.firstHeroMs = performance.now() - current.started;
        if (current.firstRowMs === null && Array.from(document.querySelectorAll('.mqh-row .mqh-card,.mqh-section .mqh-card')).some(visible)) current.firstRowMs = performance.now() - current.started;
    }, 100);
    window.addEventListener('hashchange', route);
    route();
    window.velvetfinNasProbe = {
        identify: function (identity) {
            if (!identity || !/^\d+\.\d+\.\d+\.\d+$/.test(identity.version) || !/^[a-f0-9]{64}$/.test(identity.dllSha256) || !/^[a-f0-9]{64}$/.test(identity.zipSha256)) throw new Error('Supply the version and DLL/ZIP hashes from the installed candidate receipt.');
            build = { version: identity.version, dllSha256: identity.dllSha256, zipSha256: identity.zipSha256 };
        },
        report: function () {
            snapshot(); const routes = new Set(samples.map(function (sample) { return sample.route; }));
            const gaps = ['NAS timings are trend evidence; timers, listeners and observer counts require the instrumented rig.'];
            if (!build) gaps.push('Installed build identity has not been supplied.');
            ['home', 'feed', 'details', 'library'].forEach(function (name) { if (!routes.has(name)) gaps.push('Route not sampled: ' + name); });
            if (!PerformanceObserver.supportedEntryTypes.includes('longtask')) gaps.push('Long-task timing unavailable in this browser.');
            if (!PerformanceObserver.supportedEntryTypes.includes('layout-shift')) gaps.push('Layout-shift timing unavailable in this browser.');
            return { schema_version: 1, generated_at_utc: new Date().toISOString(), manual: true, read_only: true,
                identity: build, durationMs: performance.now() - began, samples: JSON.parse(JSON.stringify(samples)), gaps: gaps,
                browser: navigator.userAgent, passed: !!build && ['home','feed','details','library'].every(function (name) { return routes.has(name); }) };
        },
        download: function () {
            const blob = new Blob([JSON.stringify(this.report(), null, 2)], { type: 'application/json' });
            const url = URL.createObjectURL(blob), anchor = document.createElement('a'); anchor.href = url; anchor.download = 'velvetfin-nas-probe.json'; anchor.click(); setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
        },
        stop: function () { stopped = true; clearInterval(timer); observers.forEach(function (observer) { observer.disconnect(); }); window.removeEventListener('hashchange', route); snapshot(); }
    };
    console.info('Velvetfin read-only NAS probe started. Navigate home, feed, details and library; call velvetfinNasProbe.identify(candidateIdentity), then .download() and .stop().');
})();

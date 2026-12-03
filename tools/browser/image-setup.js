/* Real native image preloader, browser animation events and placeholder cleanup. */
const checks = [];
function check(ok, message) {
    checks.push({ ok: !!ok, message });
    if (!ok) throw Error(message);
}
const tick = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
async function run() {
    const nativeStyles = document.querySelector('link[href="image-loader.css"]').sheet;
    const lateStyles = document.createElement('style');
    lateStyles.textContent = Array.from(nativeStyles.cssRules, rule => rule.cssText).join('\n');
    document.head.append(lateStyles);
    const scoped = [['mqh-library-page', 'cardImageContainer'], ['mq-detail-layout', 'cardImageContainer'],
        ['mq-detail-layout', 'listItemImage'], ['native', 'cardImageContainer']];
    try {
        for (const order of ['native-first', 'native-last']) {
            nativeStyles.disabled = order === 'native-last';
            lateStyles.disabled = order === 'native-first';
            for (const [[scope, imageClass], fast] of scoped.flatMap(cell => [[cell, false], [cell, true]])) {
                const native = VelvetfinNativeTest.createImageLoader({
                    Worker: class { addEventListener() {} postMessage() {} },
                    userSettings: { enableFastFadein: () => fast }
                });
                const name = order + ' ' + scope + ' ' + imageClass + (fast ? ' fast' : ' standard');
                const host = document.createElement('div');
                host.className = scope;
                if (scope === 'mq-detail-layout') {
                    host.id = 'itemDetailPage';
                    document.documentElement.classList.add('mq-look-on');
                }
                host.innerHTML = '<div class="cardPadder"><span>Placeholder</span></div><canvas></canvas><div class="' +
                    imageClass + ' blurhashed" data-src="backdrop.svg?image=' + encodeURIComponent(name) + '"></div>';
                document.body.append(host);
                try {
                    const target = host.querySelector('[data-src]');
                    const canvas = host.querySelector('canvas');
                    let ended = false;
                    const loaded = new Promise(resolve => new MutationObserver((_, observer) => {
                        if (target.style.backgroundImage) {
                            observer.disconnect();
                            resolve();
                        }
                    }).observe(target, { attributes: true, attributeFilter: ['style'] }));
                    target.addEventListener('animationend', () => { ended = true; });
                    native.lazyImage(target);
                    await loaded;
                    check(target.classList.contains(fast ? 'lazy-image-fadein-fast' : 'lazy-image-fadein'), name + ' enters the native fade path');
                    const style = getComputedStyle(target);
                    check(style.animationName === 'fadein' && parseFloat(style.animationDuration) * 1000 ===
                        (scope === 'native' ? (fast ? 100 : 500) : 1) && parseFloat(style.animationDelay) === 0,
                    name + ' uses the expected artwork fade timing');
                    if (scope !== 'native') {
                        for (let i = 0; i < 12 && !ended; i++) await tick();
                        check(ended, name + ' retains native animationend cleanup');
                        await tick();
                        check(canvas.classList.contains('lazy-hidden'), name + ' clears the blurhash placeholder');
                        check(host.querySelector('.cardPadder').classList.contains('lazy-hidden-children'), name + ' clears fallback icons');
                        check(style.opacity === '1', name + ' reveals fully opaque art immediately after load');
                        check(target.style.animationDuration === '' && target.style.animationDelay === '', name + ' native loading does not write inline animation timing');
                        const href = scope === 'mqh-library-page' ? 'theme-core.css' : 'details.css';
                        const sheet = document.querySelector('link[href="' + href + '"]')?.sheet;
                        check(sheet, name + ' can inspect the enabled stylesheet');
                        const rule = [...sheet.cssRules].find(rule => rule.selectorText && target.matches(rule.selectorText) &&
                            rule.style.getPropertyValue('animation-duration'));
                        check(!!rule, name + ' has its owned duration declaration');
                        const value = rule.style.getPropertyValue('animation-duration');
                        const priority = rule.style.getPropertyPriority('animation-duration');
                        check(priority === '', name + ' duration uses normal priority');
                        const milliseconds = () => parseFloat(style.animationDuration) * 1000;
                        const nativeDuration = fast ? 100 : 500;
                        rule.style.removeProperty('animation-duration');
                        try {
                            check(milliseconds() === nativeDuration, name + ' omitting the owned duration restores native timing');
                        } finally { rule.style.setProperty('animation-duration', value, priority); }
                        check(milliseconds() === 1, name + ' restoring the owned duration restores 1ms');
                        if (scope === 'mq-detail-layout') {
                            const root = document.documentElement;
                            root.classList.remove('mq-look-on');
                            try {
                                check(milliseconds() === nativeDuration, name + ' personal look opt-out restores native timing');
                            } finally { root.classList.add('mq-look-on'); }
                            host.classList.remove('mq-detail-layout');
                            try {
                                check(milliseconds() === nativeDuration, name + ' a native Details ID alone retains native timing');
                            } finally { host.classList.add('mq-detail-layout'); }
                            check(milliseconds() === 1, name + ' restoring the Details owner restores 1ms');
                        }
                        // Jellyfin writes the image, not an inline duration. An explicit inline
                        // override follows normal precedence for both Library and Details.
                        target.style.animationDuration = '17ms';
                        target.style.animationDelay = '13ms';
                        check(parseFloat(style.animationDelay) * 1000 === 13, name + ' accepts an explicit animation delay');
                        check(parseFloat(style.animationDuration) * 1000 === 17, name + ' accepts an explicit animation duration');
                    }
                } finally { host.remove(); }
            }
        }
    } finally {
        nativeStyles.disabled = false;
        lateStyles.remove();
    }
    const image = document.createElement('img');
    image.className = 'mqh-img is-loaded';
    image.src = 'backdrop.svg';
    document.body.append(image);
    await tick();
    check(parseFloat(getComputedStyle(image).transitionDuration) === 0, 'Home artwork adds no 400ms fade after image load');
    image.remove();
    document.querySelector('#testResult').textContent = 'PASS: ' + checks.length + ' native image-loader checks';
    return { results: checks };
}
run().then(report => parent.postMessage({ type: 'velvetfin-season-test', ok: true, report }, location.origin)).catch(error => {
    document.querySelector('#testResult').textContent = 'FAIL: ' + error.message;
    parent.postMessage({ type: 'velvetfin-season-test', ok: false, message: error.message, results: checks }, location.origin);
});

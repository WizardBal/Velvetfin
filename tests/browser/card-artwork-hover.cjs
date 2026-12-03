/* Browser regression for native title clicks and uncropped card artwork. */
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
process.env.PLAYWRIGHT_BROWSERS_PATH = path.resolve(__dirname, '../../.test-results/playwright-browsers');
const { chromium } = require('../../tools/test-deps/node_modules/playwright');
const { card, legacyCard } = require('../../tools/fixtures/jellyfin/library-card.cjs');
const { nativeFiles } = require('../../tools/browser/f14-search-inputs.cjs');
const { assetPath } = require('../../tools/test_assets.cjs');
const { injectRuntimeExports } = require('../../tools/source-fixture.cjs');
const root = path.resolve(__dirname, '../..');

async function assertArtworkBackgroundCascade(page, home, detailsStyles) {
    const retained = nativeFiles(root).main;
    const native = fs.readFileSync(path.join(root, retained), 'utf8');
    const stock = native.match(/(?<![^{}])(?:\.cardImageContainer|\.cardImage,\.coveredImage)\{[^{}]*background-size:cover[^{}]*\}/g);
    assert(stock?.some(rule => rule.startsWith('.cardImageContainer{')), 'retained stock card artwork uses cover');
    const late = await page.addStyleTag({ content: stock.join('\n') });
    try {
        const nextCard = legacyCard('background-next', 'Episode', '/jellyfin/Items/episode/Images/Primary');
        const proof = await page.evaluate(([home, detailsStyles, nextCard]) => {
            const root = document.documentElement;
            const next = document.createElement('div');
            next.className = 'mq-detail-next';
            next.innerHTML = nextCard;
            document.getElementById('itemDetailPage').append(next);
            const nodes = ['#moviesPage .cardImageContainer', '#season', '#similar-movie'].map(selector => document.querySelector(selector));
            nodes.push(next.querySelector('.cardImageContainer'));
            const rules = [home, detailsStyles].map((style, index) => [...style.sheet.cssRules].find(rule =>
                rule.style?.getPropertyValue('background-size') && nodes[index].matches(rule.selectorText)));
            const read = () => nodes.map(node => getComputedStyle(node).backgroundSize);
            const expected = read(), priorities = [], omissions = [];
            const active = root.classList.contains('mq-look-on');
            try {
                for (const rule of rules) {
                    const value = rule.style.getPropertyValue('background-size'), priority = rule.style.getPropertyPriority('background-size');
                    priorities.push(priority);
                    rule.style.removeProperty('background-size');
                    try { omissions.push(read()); } finally { rule.style.setProperty('background-size', value, priority); }
                }
                root.classList.remove('mq-look-on');
                const optedOut = read();
                root.classList.toggle('mq-look-on', active);
                return { expected, priorities, omissions, optedOut, restored: read() };
            } finally {
                root.classList.toggle('mq-look-on', active);
                next.remove();
            }
        }, [home, detailsStyles, nextCard]);
        assert.deepEqual(proof.priorities, ['', ''], 'the native Library and Details backgrounds use normal priority');
        assert.deepEqual(proof.expected, ['contain', 'contain', 'contain', 'contain']);
        assert.deepEqual(proof.omissions, [['cover', 'contain', 'contain', 'contain'], ['contain', 'cover', 'cover', 'cover']]);
        assert.deepEqual(proof.optedOut, ['contain', 'cover', 'cover', 'cover'], 'Details opt-out restores all three native backgrounds');
        assert.deepEqual(proof.restored, proof.expected);
    } finally { await late.evaluate(node => node.remove()); }
}

async function assertArtworkImageCascade(page, home) {
    const types = ['Movie', 'Series', 'Season', 'Episode', 'Video', 'Trailer', 'MusicVideo'];
    const fixtures = {
        library: types.map(type => card('image-library-' + type, type, { image: true })).join(''),
        episodes: card('image-season', 'Season', { image: true }),
        next: card('image-next', 'Episode', { image: true }),
        modal: legacyCard('image-modal', 'Movie', '/jellyfin/Items/movie/Images/Primary'),
        person: card('image-person', 'Person', { image: true }),
        decoy: card('image-unowned', 'Movie', { image: true })
    };
    const proof = await page.evaluate(([home, fixtures]) => {
        const library = document.querySelector('#moviesPage .itemsContainer');
        const detail = document.getElementById('itemDetailPage');
        const stage = document.createElement('div');
        stage.innerHTML = fixtures.library;
        library.append(stage);
        const owned = document.createElement('div');
        owned.innerHTML = '<div class="mq-detail-episodes">' + fixtures.episodes + '</div>' +
            '<div class="mq-detail-next">' + fixtures.next + '</div>' +
            '<div class="mq-detail-modal-body">' + fixtures.modal + fixtures.person + '</div>';
        detail.append(owned);
        const modalArt = owned.querySelector('[data-id="image-modal"] .cardImageContainer');
        modalArt.innerHTML = '<img>';
        const unowned = document.createElement('div');
        unowned.className = 'mq-detail-layout';
        unowned.innerHTML = '<div class="mq-detail-episodes">' + fixtures.decoy + '</div>';
        document.body.append(unowned);
        const videos = [...stage.querySelectorAll('img'), ...owned.querySelectorAll('.card:not([data-type="Person"]) img'),
            document.getElementById('react-episode')];
        const controls = [owned.querySelector('[data-type="Person"] img'), unowned.querySelector('img'), document.getElementById('collage')];
        for (const node of [...videos, ...controls.slice(0, 2)]) node.style.objectFit = 'cover';
        const rules = videos.map(node => [...home.sheet.cssRules].find(rule =>
            rule.style?.getPropertyValue('object-fit') && node.matches(rule.selectorText)));
        const read = nodes => nodes.map(node => getComputedStyle(node).objectFit);
        try {
            if (rules.some(rule => !rule) || !rules.every(rule => rule === rules[0])) {
                throw Error('Library and every owned Details image must share one object-fit declaration');
            }
            const rule = rules[0], value = rule.style.getPropertyValue('object-fit');
            const priority = rule.style.getPropertyPriority('object-fit');
            const active = read(videos), unaffected = read(controls);
            rule.style.removeProperty('object-fit');
            const omitted = read(videos);
            rule.style.setProperty('object-fit', value);
            const normal = read(videos);
            rule.style.setProperty('object-fit', value, priority);
            document.documentElement.classList.remove('mq-look-on');
            const lookOff = read(videos);
            document.documentElement.classList.add('mq-look-on');
            detail.classList.remove('mq-detail-layout');
            const unownedDetails = read(videos);
            detail.classList.add('mq-detail-layout');
            library.parentElement.classList.remove('mqh-library-page');
            const unownedLibrary = read(videos);
            library.parentElement.classList.add('mqh-library-page');
            return { priority, active, unaffected, omitted, normal, lookOff, unownedDetails, unownedLibrary,
                restored: read(videos), controlsRestored: read(controls) };
        } finally {
            stage.remove();
            owned.remove();
            unowned.remove();
        }
    }, [home, fixtures]);
    const contained = Array(11).fill('contain'), covered = Array(11).fill('cover');
    assert.equal(proof.priority, 'important', 'native React inline cover requires priority');
    assert.deepEqual(proof.active, contained, 'Library, Season, Next Up, modal and episode-list images retain all artwork');
    assert.deepEqual(proof.unaffected, ['cover', 'cover', 'cover'], 'Person, unowned Details and service collage keep native cover');
    assert.deepEqual(proof.omitted, covered, 'omitting the actual shared property restores every native inline cover');
    assert.deepEqual(proof.normal, covered, 'normal priority cannot override native React inline cover');
    assert.deepEqual(proof.lookOff, [...Array(7).fill('contain'), ...Array(4).fill('cover')], 'Details opt-out leaves independent Library artwork intact');
    assert.deepEqual(proof.unownedDetails, proof.lookOff, 'Details containment requires the exact enhanced native root');
    assert.deepEqual(proof.unownedLibrary, [...Array(7).fill('cover'), ...Array(4).fill('contain')], 'Library containment requires its native owner');
    assert.deepEqual(proof.restored, contained);
    assert.deepEqual(proof.controlsRestored, proof.unaffected);

    const probeSource = fs.readFileSync(path.join(root, 'tools/real/probe-routes.js'), 'utf8');
    const nativeReader = probeSource.match(/^async function cardBackgroundFit\(card\) \{[\s\S]*?^\}/m);
    assert(nativeReader, 'the actual native artwork reader is present');
    const inspect = new Function('return (' + nativeReader[0] + ');')();
    await page.locator('#react-library').evaluate(image => {
        image.src = '/jellyfin/Items/movie/Images/Primary';
        image.style.width = '100px';
        image.style.height = '100px';
    });
    await page.waitForFunction(() => document.getElementById('react-library').naturalWidth > 0);
    const native = await inspect(page.locator('#moviesPage .card').first());
    assert.equal(native.paint, 'background', 'the existing native Library background remains recorded');
    assert.equal(native.fade.opacity, 1, 'the actual native reader records loaded background opacity');
    assert.equal(native.fade.inlineDuration, '', 'the native background has no invented inline fade duration');
    assert.equal(native.images.length, 1, 'the native reader requires an actual loaded image witness');
    assert.equal(native.images[0].inlineFit, 'cover');
    assert.equal(native.images[0].fit, 'contain');
    assert.deepEqual([native.images[0].naturalWidth, native.images[0].naturalHeight], [400, 100]);
    const empty = await page.evaluateHandle(markup => {
        const holder = document.createElement('div');
        holder.innerHTML = markup;
        return holder.firstElementChild;
    }, card('empty-image', 'Movie'));
    try {
        await assert.rejects(() => inspect(empty), /never painted a background or loaded image/,
            'an absent image and background cannot qualify as native artwork');
    } finally { await empty.dispose(); }
}

async function assertOverlayCascade(page, home) {
    const retained = nativeFiles(root).main;
    const native = fs.readFileSync(path.join(root, retained), 'utf8');
    const stock = native.match(/(?<![^{}])(?:\.cardOverlayContainer(?: \*)?|\.card-hoverable:focus-within \.cardOverlayButton-hover[^{}]*)\{[^{}]*?(?:opacity|pointer-events):[^{}]+\}/g);
    assert(stock?.some(rule => rule.startsWith('.cardOverlayContainer *{pointer-events:auto')) &&
        stock.some(rule => rule.includes('.card-hoverable:hover .cardOverlayContainer{opacity:1')), 'retained native overlay rules are present');
    const late = await page.addStyleTag({ content: stock.join('\n') + '\n.cardOverlayContainer,.btnCardOptions,#moviesPage .cardScalable{transition:none}' });
    try {
        const proof = await page.evaluate(home => {
            const card = document.querySelector('#moviesPage .card'), overlay = card.querySelector('.cardOverlayContainer');
            const library = card.closest('.libraryPage'), artwork = card.querySelector('.cardScalable');
            const play = overlay.querySelector('.cardOverlayFab-primary'), art = overlay.querySelector('a.cardImageContainer');
            const menu = card.querySelector('.btnCardOptions');
            const rules = [...home.sheet.cssRules].filter(rule => rule.conditionText === '(hover: hover) and (pointer: fine)')
                .flatMap(rule => [...rule.cssRules]);
            const find = (node, property) => {
                const rule = rules.find(rule => rule.style?.getPropertyValue(property) && node.matches(rule.selectorText));
                if (!rule) throw Error('Missing native library ' + property + ' rule');
                return rule;
            };
            const read = () => {
                const button = play.getBoundingClientRect(), hit = document.elementFromPoint(button.x + button.width / 2, button.y + button.height / 2);
                const style = getComputedStyle(overlay), menuStyle = getComputedStyle(menu);
                return { shade: style.opacity, overlayPointer: style.pointerEvents, menuOpacity: menuStyle.opacity, menuPointer: menuStyle.pointerEvents,
                    playPointer: getComputedStyle(play).pointerEvents, artPointer: getComputedStyle(art).pointerEvents,
                    hit: play.contains(hit) ? 'play' : art.contains(hit) ? 'art' : null };
            };
            const omit = (rule, property) => {
                const value = rule.style.getPropertyValue(property), priority = rule.style.getPropertyPriority(property);
                rule.style.removeProperty(property);
                try { return { priority, state: read() }; } finally { rule.style.setProperty(property, value, priority); }
            };
            const hidden = read(), mask = find(overlay, 'opacity'), descendant = find(play, 'pointer-events');
            const withoutShade = omit(mask, 'opacity'), withoutMenu = omit(mask, 'pointer-events'), withoutDescendant = omit(descendant, 'pointer-events');
            play.focus();
            const focused = read();
            const restore = rules.find(rule => rule.selectorText?.includes(':focus-within') && overlay.matches(rule.selectorText) && rule.style.getPropertyValue('opacity'));
            const withoutFocusShade = omit(restore, 'opacity'), withoutFocusPointer = omit(restore, 'pointer-events');
            menu.focus();
            const menuFocused = menu.matches(':focus-visible') && read().menuPointer === 'auto' && read().menuOpacity === '1';
            menu.blur();
            const type = card.dataset.type;
            card.dataset.type = 'MusicAlbum';
            const otherType = read();
            card.dataset.type = type;
            library.classList.remove('mqh-library-page');
            const unowned = read();
            library.classList.add('mqh-library-page');
            card.style.setProperty('--mq-hover-scale', '1.08');
            const lift = find(artwork, 'transform');
            const transform = () => getComputedStyle(artwork).transform;
            const suppressedLift = transform(), declaration = lift.style.getPropertyValue('transform');
            lift.style.removeProperty('transform');
            const nativeScale = new DOMMatrixReadOnly(transform()).a;
            const normalMotion = !matchMedia('(prefers-reduced-motion: reduce)').matches;
            lift.style.setProperty('transform', declaration);
            const restoredLift = transform();
            card.style.removeProperty('--mq-hover-scale');
            return { hovered: card.matches(':hover'), hidden, withoutShade, withoutMenu, withoutDescendant, focused,
                withoutFocusShade, withoutFocusPointer, menuFocused, otherType, unowned, restored: read(), suppressedLift, nativeScale, restoredLift, normalMotion };
        }, home);
        const { hidden, withoutShade, withoutMenu, withoutDescendant, focused, withoutFocusShade, withoutFocusPointer } = proof;
        assert.deepEqual([withoutShade, withoutMenu, withoutDescendant, withoutFocusShade, withoutFocusPointer].map(result => result.priority),
            ['', '', '', '', ''], 'native library overlay guards use normal priority');
        assert(proof.hovered, 'the physical pointer still hovers the native card');
        assert.deepEqual(hidden, { shade: '0', overlayPointer: 'none', menuOpacity: '0', menuPointer: 'none', playPointer: 'none', artPointer: 'auto', hit: 'art' });
        assert.deepEqual(withoutShade.state, { ...hidden, shade: '1', menuOpacity: '1' }, 'omitting only hover opacity restores native shade and footer menu');
        assert.deepEqual(withoutMenu.state, { ...hidden, menuPointer: 'auto' }, 'omitting only hover pointer protection revives the hidden menu');
        assert.deepEqual(withoutDescendant.state, { ...hidden, playPointer: 'auto', hit: 'play' }, 'omitting only descendant pointer protection lets the hidden Play intercept artwork');
        assert.deepEqual(focused, { ...hidden, shade: '1', overlayPointer: 'auto', playPointer: 'auto', hit: 'play' }, 'focus restores the native overlay and its hit targets');
        assert.deepEqual(withoutFocusShade.state, { ...focused, shade: '0' }, 'omitting only focus opacity hides the focused overlay');
        assert.deepEqual(withoutFocusPointer.state, { ...focused, overlayPointer: 'none' }, 'omitting only focus pointer restoration leaves the overlay inactive');
        assert(proof.menuFocused, 'visible focus restores the separate menu');
        for (const stock of [proof.otherType, proof.unowned]) {
            assert.equal(stock.shade, '1', 'other media and unowned grids retain native hover');
            assert.equal(stock.playPointer, 'auto', 'other media and unowned grids retain native Play');
        }
        assert.deepEqual(proof.restored, hidden, 'restoring the owned video scope masks the native hit targets again');
        assert(proof.normalMotion, 'the artwork scale control requires normal motion');
        assert.equal(proof.suppressedLift, 'none');
        assert.equal(proof.nativeScale, 1.08, 'omitting the title hover guard lets native artwork lift');
        assert.equal(proof.restoredLift, 'none');
    } finally {
        await late.evaluate(node => node.remove());
    }
}

async function assertIdleCardLabels(page, theme, home, detailsStyles) {
    const fixture = card('idle-labels', 'Movie', { title: 'Native card title', footerMenu: true });
    const proof = await page.evaluate(([theme, home, detailsStyles, fixture]) => {
        const root = document.documentElement, library = document.getElementById('moviesPage');
        const token = '--mq-card-titles-idle', value = root.style.getPropertyValue(token), priority = root.style.getPropertyPriority(token);
        const rootClass = root.className, libraryClass = library.className;
        const stage = document.createElement('div');
        stage.innerHTML = `<div id="itemDetailPage" class="mq-detail-layout"><div class="mq-detail-episodes">${fixture}</div><div class="mq-detail-modal-body">${fixture}</div></div><div class="ordinary-card">${fixture}</div>`;
        const detail = stage.firstElementChild;
        document.body.append(stage);
        const transitions = document.createElement('style');
        transitions.textContent = '.cardBox > :is(.cardText, .cardFooter) { transition: none !important; }';
        document.head.append(transitions);
        root.classList.add('mq-look-on');
        root.style.setProperty(token, '0');
        const groups = [library.querySelector('.card'), ...stage.querySelectorAll('.card')]
            .map(card => [...card.querySelectorAll('.cardBox > :is(.cardText, .cardFooter)')]);
        const read = () => groups.map(labels => labels.map(label => Number(getComputedStyle(label).opacity)));
        const owner = (labels, sheet) => [...sheet.cssRules].find(rule => labels.every(label => rule.selectorText && label.matches(rule.selectorText)) &&
            (rule.style.getPropertyValue(token) || rule.style.getPropertyValue('opacity')));
        try {
            const libraryOwner = owner(groups[0], home.sheet), detailsOwner = owner(groups[1], detailsStyles.sheet);
            if (!libraryOwner || !detailsOwner || detailsOwner !== owner(groups[2], detailsStyles.sheet)) throw Error('Native label scopes are incomplete');
            const local = [libraryOwner, detailsOwner].map(rule => rule.style.getPropertyValue(token).trim());
            const labels = read();
            const omit = (rule, value) => {
                rule.style.removeProperty(token);
                try { return read(); } finally { rule.style.setProperty(token, value); }
            };
            const withoutLibrary = omit(libraryOwner, local[0]), withoutDetails = omit(detailsOwner, local[1]);
            library.classList.remove('mqh-library-page');
            detail.classList.remove('mq-detail-layout');
            root.classList.remove('mq-look-on');
            theme.sheet.disabled = true;
            return { local, labels, withoutLibrary, withoutDetails, stock: read() };
        } finally {
            theme.sheet.disabled = false;
            root.style.setProperty(token, value, priority);
            root.className = rootClass;
            library.className = libraryClass;
            transitions.remove();
            stage.remove();
        }
    }, [theme, home, detailsStyles, fixture]);
    const visible = [1, 1], hidden = [0, 0];
    assert.deepEqual(proof.local, ['1', '1'], 'Library and Details labels own idle opacity through the existing token');
    assert.deepEqual(proof.labels, [visible, visible, visible, hidden], 'Library and Details labels remain visible while the ordinary idle card fades');
    assert.deepEqual(proof.withoutLibrary, [hidden, visible, visible, hidden], 'omitting only the Library token restores inherited label opacity');
    assert.deepEqual(proof.withoutDetails, [visible, hidden, hidden, hidden], 'omitting only the Details token restores inherited label opacity');
    assert.deepEqual(proof.stock, [visible, visible, visible, visible], 'native look opt-out keeps the retained labels visible');
}

async function exerciseQueuedArtwork(page, requests) {
    const result = await page.evaluate(async () => {
        const { buildCard, CardImages, Home, Prefs } = window.cardReview;
        const nativeObserver = window.IntersectionObserver;
        const deliveries = new Map();
        const roots = [];
        window.IntersectionObserver = class extends nativeObserver {
            constructor(callback, options) {
                super((entries, observer) => {
                    for (const entry of entries) if (entry.isIntersecting)
                        deliveries.set(entry.target, () => callback([entry], observer));
                }, options);
            }
        };
        const mount = name => {
            const root = document.createElement('div');
            root.className = 'mqh-root';
            Object.assign(root.style, {position:'fixed',top:'70px',left:'32px',width:'260px'});
            const card = buildCard({Id:'queued-'+name,Name:name,Type:'Movie',ImageTags:{Primary:'poster'}}, 'poster');
            root.append(card);
            document.body.append(root);
            roots.push(root);
            return {root, image:card.querySelector('img[data-mqh-src]')};
        };
        const ready = async (...images) => {
            if (!images.every(Boolean)) throw new Error('Expected deferred artwork sources');
            const deadline = performance.now()+3000;
            while (!images.every(image => deliveries.has(image)) && performance.now()<deadline)
                await new Promise(requestAnimationFrame);
            if (!images.every(image => deliveries.has(image))) throw new Error('Expected visible artwork did not enter the native observer');
        };
        const state = image => ({pending:CardImages.pending.has(image),src:image.getAttribute('src')});
        const client = window.ApiClient;
        const user = client.getCurrentUserId, server = client.serverId;
        const hidden = Prefs.values.libsHidden;
        try {
            const retired = mount('retired'), retained = mount('retained');
            await ready(retired.image, retained.image);
            const initiallyQueued = [state(retired.image),state(retained.image)];
            Home.destroy(retired.root);
            const afterRemoval = [state(retired.image),state(retained.image)];
            deliveries.get(retired.image)();
            deliveries.get(retained.image)();
            const afterDelivery = [state(retired.image),state(retained.image)];
            await retained.image.decode();

            const retiredScopes = [];
            for (const reason of ['account', 'client', 'server', 'visibility']) {
                const {image} = mount(reason);
                await ready(image);
                const before = state(image);
                if (reason === 'account') client.getCurrentUserId = () => 'other-viewer';
                else if (reason === 'client') window.ApiClient = {...client};
                else if (reason === 'server') client.serverId = () => 'other-server';
                else Prefs.values.libsHidden = ['newly-hidden'];
                deliveries.get(image)();
                retiredScopes.push({reason,before,after:state(image)});
                window.ApiClient = client;
                client.getCurrentUserId = user;
                client.serverId = server;
                Prefs.values.libsHidden = hidden;
            }
            return {initiallyQueued,afterRemoval,afterDelivery,retiredScopes};
        } finally {
            window.ApiClient = client;
            client.getCurrentUserId = user;
            client.serverId = server;
            Prefs.values.libsHidden = hidden;
            for (const root of roots) if (root.isConnected) Home.destroy(root);
            window.IntersectionObserver = nativeObserver;
        }
    });
    const waiting = {pending:true,src:null};
    const released = {pending:false,src:null};
    // proves: VF-0462
    assert.deepEqual(result.initiallyQueued,[waiting,waiting]);
    assert.deepEqual(result.afterRemoval,[released,waiting],'removing one Home releases only that Home’s queued artwork');
    assert.deepEqual(result.afterDelivery[0],released,'the retired Home cannot start artwork after callback delivery');
    assert.equal(result.afterDelivery[1].pending,false);
    assert.match(result.afterDelivery[1].src,/\/Items\/queued-retained\/Images\/Primary/);
    // proves: VF-0461
    for (const scope of result.retiredScopes) {
        assert.deepEqual(scope.before,waiting);
        assert.deepEqual(scope.after,released,'a changed '+scope.reason+' retires artwork without requesting the source');
    }
    assert.deepEqual(requests,['queued-retained'],'only the retained Home’s artwork reaches the browser network');
}

async function main() {
    const browser = await chromium.launch({headless:true});
    try {
        const page = await browser.newPage({viewport:{width:1200,height:900},reducedMotion:'no-preference'}), errors = [], artworkRequests = [];
        page.on('pageerror', error => errors.push(String(error)));
        await page.route('**/*', route => {
            const url = new URL(route.request().url());
            if (url.origin !== 'https://card.test') return route.abort();
            const queued = url.pathname.match(/\/Items\/(queued-[^/]+)\/Images\//);
            if (queued) artworkRequests.push(queued[1]);
            if (url.pathname === '/jellyfin/web/') return route.fulfill({contentType:'text/html',body:'<!doctype html><html class="layout-desktop"><head><script id="velvetfin-config" type="application/json">{"home":true,"theme":true}</script></head><body></body></html>'});
            return route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="400" height="100"><rect width="400" height="100" fill="red"/><rect width="10" height="100" fill="lime"/><rect x="390" width="10" height="100" fill="blue"/></svg>'});
        });
        await page.goto('https://card.test/jellyfin/web/#/movies');
        await page.addStyleTag({content:fs.readFileSync(path.join(root,'tools/fixtures/jellyfin/card.css'),'utf8')});
        const theme=await page.addStyleTag({content:fs.readFileSync(assetPath('theme-core.css'),'utf8')});
        const detailsStyles=await page.addStyleTag({content:fs.readFileSync(assetPath('details.css'),'utf8')});
        const home=await page.addStyleTag({content:fs.readFileSync(assetPath('home.css'),'utf8')});
        await page.addStyleTag({content:'#moviesPage{position:relative;margin:40px;width:700px}.itemsContainer{position:relative}.card{width:240px}.cardText{height:35px}.cardText a{display:block;height:35px}.mqh-card{width:240px}.test-hero{width:200px;height:100px}'});
        await page.evaluate(() => {
            window.ApiClient = {serverId:()=> 'server',getCurrentUserId:()=>'viewer',getUrl:p=>'https://card.test/jellyfin/'+p,getItem:async()=>null};
        });
        let source = fs.readFileSync(assetPath('velvetfin.js',__filename),'utf8');
        source = injectRuntimeExports(source, 'window.cardReview={Pop,LibraryHover,Prefs,Data,buildCard,CardImages,Home};', {truncate:true});
        await page.addScriptTag({content:fs.readFileSync(assetPath('preview.js',__filename),'utf8')});
        await page.addScriptTag({content:source});
        await page.evaluate(html => {
            const r=window.cardReview;
            r.Prefs.values=r.Prefs.blank();r.Prefs.unconfirmed=false;r.Prefs.loadedScope=r.Prefs.themeScope=r.Data.scope();r.Prefs.loadedFor='viewer';
            document.body.insertAdjacentHTML('beforeend',`<div id="moviesPage" class="libraryPage mqh-library-page"><div class="itemsContainer">${html}</div></div>`);
            const art=document.querySelector('.cardContent .cardImageContainer');
            art.style.backgroundImage="url('/jellyfin/Items/movie/Images/Thumb?tag=a')";
            art.innerHTML='<img id="react-library" style="object-fit:cover">';
            document.querySelector('.cardBox').insertAdjacentHTML('beforeend','<div class="cardText"><a href="#title" id="title"><span>A very long film title that extends beyond the width of the card</span></a></div>');
            window.titleClicks=0;document.getElementById('title').addEventListener('click',e=>{e.preventDefault();window.titleClicks++;});
            r.LibraryHover.capture([{Id:'movie',Name:'Movie',Type:'Movie',Overview:'Overview',ImageTags:{Thumb:'art'},UserData:{}}]);
            r.Pop.attach(document.getElementById('moviesPage'));
        }, card('movie','Movie',{footerMenu:true}));
        await page.mouse.move(0, 0);
        await assertIdleCardLabels(page, theme, home, detailsStyles);
        await page.locator('#title').hover();await page.waitForTimeout(650);
        await assertOverlayCascade(page, home);
        await page.locator('.btnCardOptions').evaluate(node => node.closest('.cardFooter').remove());
        assert.equal(await page.locator('.mqh-pop').count(),0,'title hover must never start a preview');
        const nativeTitleState=await page.locator('.cardScalable').evaluate(node=>({transform:getComputedStyle(node).transform,overlay:getComputedStyle(node.querySelector('.cardOverlayContainer')).opacity}));
        assert.equal(nativeTitleState.transform,'none','title hover must not lift native artwork');
        assert.equal(nativeTitleState.overlay,'0','title hover must not show the native dark overlay or play control');
        await page.locator('.cardOverlayFab-primary').focus();await page.waitForTimeout(250);
        assert.equal(await page.locator('.cardOverlayContainer').evaluate(node=>getComputedStyle(node).opacity),'1','keyboard-focused native controls remain visible');
        await page.locator('.cardOverlayFab-primary').blur();
        await page.locator('#title').click();assert.equal(await page.evaluate(()=>window.titleClicks),1);
        // The overlay link covers the artwork, so only a real mouse move reaches the card here.
        const artBox=await page.locator('.cardContent .cardImageContainer').boundingBox();
        await page.mouse.move(artBox.x+artBox.width/2,artBox.y+artBox.height/2);await page.waitForFunction(()=>!!window.cardReview.Pop.node,{timeout:3000});
        const previewRatio=await page.locator('.mqh-pop--library .mqh-art').evaluate(node=>{const r=node.getBoundingClientRect();return r.height/r.width;});assert(Math.abs(previewRatio-1.5)<0.03,'native library preview must remain portrait');
        const homePreviewRatio=await page.evaluate(()=>{const preview=document.createElement('div');preview.className='mqh-pop';preview.style.width='200px';preview.innerHTML='<div class="mqh-art"></div>';document.body.append(preview);const r=preview.firstElementChild.getBoundingClientRect();preview.remove();return r.height/r.width;});assert(Math.abs(homePreviewRatio-0.5625)<0.03,'library preview styling must not change Home previews');
        const titleBox=await page.locator('#title').boundingBox();
        // F-04: the enlarged card covers its own title, and the way to its buttons crosses that spot.
        await page.mouse.move(titleBox.x+titleBox.width/2,titleBox.y+titleBox.height/2);await page.waitForTimeout(250);
        assert(await page.evaluate(()=>!!window.cardReview.Pop.node),'the preview must stay open over the title it covers');
        await page.mouse.move(2,2);await page.waitForFunction(()=>!document.querySelector('.mqh-pop'),null,{timeout:3000});
        await page.mouse.move(titleBox.x+titleBox.width/2,titleBox.y+titleBox.height/2);await page.waitForTimeout(250);
        assert.equal(await page.locator('.cardOverlayContainer').evaluate(node=>getComputedStyle(node).opacity),'0','returning from the preview to the title must hide the native overlay');
        await page.mouse.click(titleBox.x+titleBox.width/2,titleBox.y+titleBox.height/2);
        assert.equal(await page.evaluate(()=>window.titleClicks),2,'a preview must not steal the title click');
        // Reproduce scrolling a large portrait card to its title under a fixed header.
        // The real overlay link sits over the artwork there, so that link takes the pointer.
        await page.setViewportSize({width:1200,height:450});
        await page.evaluate(()=>{
            document.body.insertAdjacentHTML('afterbegin','<div id="fixture-header" style="position:fixed;top:0;left:0;right:0;height:64px;z-index:1000;background:black"></div>');
            document.querySelector('#moviesPage .card').style.width='320px';
        });
        await page.locator('#title').scrollIntoViewIfNeeded();
        const scrolled=await page.evaluate(()=>{
            const title=document.querySelector('#title').getBoundingClientRect(),art=document.querySelector('#moviesPage .cardImageContainer').getBoundingClientRect(),header=document.querySelector('#fixture-header').getBoundingClientRect();
            const left=Math.max(0,art.left),right=Math.min(innerWidth,art.right),top=Math.max(header.bottom,art.top),bottom=Math.min(innerHeight,art.bottom);
            const x=(left+right)/2,y=(top+bottom)/2,hit=document.elementFromPoint(x,y);
            return {title:title.toJSON(),art:art.toJSON(),header:header.toJSON(),x,y,hitLink:!!hit?.matches('.cardOverlayContainer > a.cardImageContainer'),stack:document.elementsFromPoint(x,y).slice(0,8).map(n=>({tag:n.tagName,id:n.id,className:n.className,rect:n.getBoundingClientRect().toJSON(),pointerEvents:getComputedStyle(n).pointerEvents}))};
        });
        assert(scrolled.art.top<scrolled.header.bottom,'large portrait artwork must be partially hidden by the header after scrolling to its title');
        assert(scrolled.title.bottom<=450&&scrolled.title.top>=scrolled.header.bottom,'scrolled title must remain visible');
        assert(scrolled.hitLink,'the pointer must land on the real overlay link: '+JSON.stringify(scrolled));
        await page.mouse.move(2,2);await page.mouse.move(scrolled.x,scrolled.y);
        await page.waitForFunction(()=>!!document.querySelector('.mqh-pop--library .mqh-art'),{timeout:3000});
        const scrolledTitle=await page.locator('#title').boundingBox();
        await page.mouse.move(2,2);await page.waitForFunction(()=>!document.querySelector('.mqh-pop'),null,{timeout:3000});
        await page.mouse.click(scrolledTitle.x+scrolledTitle.width/2,scrolledTitle.y+scrolledTitle.height/2);
        assert.equal(await page.evaluate(()=>window.titleClicks),3,'title remains clickable after preview at the scrolled position');
        await page.evaluate(()=>{document.querySelector('#fixture-header').remove();document.querySelector('#moviesPage .card').style.width='';});
        await page.setViewportSize({width:1200,height:900});
        await page.evaluate(()=>{document.body.insertAdjacentHTML('beforeend','<div id="home-hover" class="mqh-card"><button class="mqh-hit"><div class="mqh-art"></div></button><div class="mqh-meta-line"><strong>A long continue watching title that must not lift artwork</strong></div></div>');});
        await page.locator('#home-hover .mqh-meta-line').hover();await page.waitForTimeout(300);
        assert.equal(await page.locator('#home-hover .mqh-art').evaluate(node=>getComputedStyle(node).transform),'none','Home title hover must leave artwork unchanged');
        await page.locator('#home-hover .mqh-art').hover();await page.waitForTimeout(300);
        assert.notEqual(await page.locator('#home-hover .mqh-art').evaluate(node=>getComputedStyle(node).transform),'none','Home artwork hover retains its lift');
        const fits=await page.evaluate(()=>{
            // Details rules apply only while the look is on, and this page has no theme gate to set it.
            document.documentElement.classList.add('mq-look-on');
            document.body.insertAdjacentHTML('beforeend','<div class="mqh-art"><img id="art" class="mqh-img"><img id="logo" class="mqh-img mqh-art-logo"></div><div class="mqh-svc-collage"><img id="collage" class="mqh-img"></div><div id="itemDetailPage" class="mq-detail-layout"><div class="mq-detail-episodes"><div class="card" data-type="Season"><div class="cardContent"><div id="season" class="cardImageContainer"><img id="react-season" style="object-fit:cover"></div></div></div><div class="listItem" data-type="Episode"><div id="episode" class="listItemImage"><img id="react-episode" style="object-fit:cover"></div></div></div><div class="mq-detail-modal-body"><div class="card" data-type="Person"><div class="cardContent"><div id="person-art" class="cardImageContainer"><img id="react-person" style="object-fit:cover"></div></div></div><div class="card" data-type="Movie"><div id="similar-movie" class="cardImageContainer"></div></div></div></div>');
            const style=id=>getComputedStyle(document.getElementById(id));return {art:style('art').objectFit,logo:style('logo').objectFit,collage:style('collage').objectFit,library:getComputedStyle(document.querySelector('#moviesPage .cardImageContainer')).backgroundSize,season:style('season').backgroundSize,episode:style('episode').backgroundSize,person:style('person-art').backgroundSize,similar:style('similar-movie').backgroundSize,reactLibrary:style('react-library').objectFit,reactSeason:style('react-season').objectFit,reactEpisode:style('react-episode').objectFit,reactPerson:style('react-person').objectFit};
        });
        assert.deepEqual(fits,{art:'cover',logo:'contain',collage:'cover',library:'cover',season:'cover',episode:'cover',person:'cover',similar:'cover',reactLibrary:'cover',reactSeason:'cover',reactEpisode:'cover',reactPerson:'cover'});
        const fitsContain=await page.evaluate(()=>{
            document.documentElement.classList.add('mqh-art-contain');
            const style=id=>getComputedStyle(document.getElementById(id));return {art:style('art').objectFit,logo:style('logo').objectFit,collage:style('collage').objectFit,library:getComputedStyle(document.querySelector('#moviesPage .cardImageContainer')).backgroundSize,season:style('season').backgroundSize,episode:style('episode').backgroundSize,person:style('person-art').backgroundSize,similar:style('similar-movie').backgroundSize,reactLibrary:style('react-library').objectFit,reactSeason:style('react-season').objectFit,reactEpisode:style('react-episode').objectFit,reactPerson:style('react-person').objectFit};
        });
        assert.deepEqual(fitsContain,{art:'contain',logo:'contain',collage:'cover',library:'contain',season:'contain',episode:'contain',person:'cover',similar:'contain',reactLibrary:'contain',reactSeason:'contain',reactEpisode:'contain',reactPerson:'cover'});
        await assertArtworkImageCascade(page, home);
        await assertArtworkBackgroundCascade(page, home, detailsStyles);
        await exerciseQueuedArtwork(page, artworkRequests);
        assert.deepEqual(errors,[]);
        console.log('PASS: real pointer title clicks, preview dismissal and artwork fit, on the real library card');
    } finally { await browser.close(); }
}
main().catch(error=>{console.error(error);process.exitCode=1;});

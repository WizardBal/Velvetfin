'use strict';
// Every route jellyfin-web registers, walked on a real server at desktop, tablet and phone. Each address is recorded with
// the look off through the per-person opt-out, the look on with today's gate, and the look on with the sheet forced on
// from the page after it has loaded, which is measurement only. `tools/real/run-probe.sh stock` gives the plugin-free
// reference. Output: results.json, shots/ and contact-sheet.html in the probe's output folder.
// usage: VF_ACCOUNT=admin VF_TIMEOUT=3600 tools/real/run-probe.sh <build|stock> tools/real/probe-routes.js <output-dir>
// A second run into the same folder adds to results.json, so run the build and stock into one folder for the contact sheet.
// The admin pages need VF_ACCOUNT=admin. Optional env: VF_ROUTES=<regex over case names> VF_DEVICES=desktop,tablet,phone
// VF_DIRECTION=ltr|rtl selects native English/Arabic before boot and verifies native locale/direction at every capture.
// VF_RTL_HOME=1 checks Home card margins and progress in both directions, plus desktop Arabic row and Customize controls.
// VF_HOME_ART_FOCUS=1 checks the computed keyboard focus rings on an actual Home card and row link.
// VF_FEATURED_DOTS=1 checks actual Home dot geometry in the selected direction.
// VF_HOME_ACTION_SIZES=1 measures real Featured actions. VF_FEATURED_RESUME=1 uses the saved-position fixture.
// VF_SERVICE_POINTER=1 checks the selected native Services tile pointer and restores saved preferences.
// VF_SERVICE_BAR_HEADING=1 checks the real Services bar heading and restores saved preferences.
// VF_HOME_BACKDROP=1 compares mounted Home and native Movie Details backdrop paint.
// VF_DETAIL_BACKDROP=1 checks a native Movie backdrop's inline art, fade and overlay.
// VF_RESUME_LABELS=1 compares the Home resume label and fill against a native resume record.
// VF_EPISODE_DATES=1 compares native series media-added dates with Home badges and Newest Browse order.
// VF_HOME_MYLIST=1 toggles Featured My List twice on the same idle Home and restores its native state.
// VF_CUSTOMIZE_SAVE_FOCUS=1 checks keyboard focus while a real Home preference request stalls and fails.
// VF_CUSTOMIZE_TOUCH_SIZES=1 measures Customize controls and scrolling on the real touch profile.
// VF_LEGACY_PHONE_HEADER=1 measures the title and action spacing on real legacy phone pages.
// VF_FORCED_PREVIEW_FOCUS=1 checks the native library preview outline in forced colors.
// VF_ADMIN_FOCUS=1 checks regular and clipped native admin buttons under normal and forced colors.
// VF_LIBRARY_OVERLAY=1 checks native library labels, hover masking and keyboard restoration.
// VF_LIBRARY_RADIO_FOCUS=1 checks the native Movies Sort focus circle without changing the order.
// VF_LIBRARY_ALPHA=1 measures the visible desktop Library alphabet-picker gutter.
// VF_LIBRARY_BANNER=1 checks native Movies Banner sizing and restores View and card size.
// VF_CARD_BACKGROUND=1 checks native Library and Details artwork, including real React inline-cover images.
// VF_DASHBOARD_GRID=1 checks native dashboard card bounds and Settings navigation/return.
// VF_BUTTON_ICONS=1 checks native MUI icon/label spacing without changing button state.
// VF_PLUGIN_SEARCH=1 checks the native Plugins search icon gap and filters then restores the installed cards.
// VF_WIZARD_LIBRARY_MENU=1 verifies native wizard library menu names and opens and dismisses one menu.
// VF_LIBRARY=<fixture> for libraries beyond Movies and TV Shows; a route whose content is missing is listed with the reason.
// VF_ZOOM=1 checks a real touch pinch reaches 200% on tablet and phone, including personal opt-out.
// VF_TREE=1 checks native metadata tree keyboard/pointer expansion and its accessible state.
// VF_METADATA_NAMES=1 checks removal-button names and native genre/credit removal, save, readback and restoration.
// VF_TREE_CONTRAST=1 checks enabled metadata ink and selected/hovered native contrast with the look off.
// VF_DRAWER=1 checks the native drawer brand alternative and its Home navigation.
// VF_DRAWER_GROUPS=1 also checks named sections, keyboard collapse and Display navigation.
// VF_LIBRARY_NAMES=1 checks native library card names, edit/cancel and overflow actions.
// VF_LIBRARY_PATHS=1 also checks folder-removal names and native confirmation/cancel.
// VF_LIBRARY_PROVIDERS=1 checks provider checkbox names and reversible native toggles.
// VF_STORAGE_NAMES=1 checks the dashboard's native storage progress names and ranges.
// VF_SESSION_MESSAGES=1 checks native Send message names and Escape dismissal without sending.
// VF_SESSION_CARDS=1 measures native session fallback fills and text contrast.
// VF_SESSION_PLAYBACK=1 keeps a real paused clip open while walking the dashboard.
// VF_AVATARS=1 seeds a disposable native server warning and checks avatar contrast.
// VF_HELP_FONT=1 checks native MUI fonts and filled-input corners, section weights and Display helper text with either look setting.
// VF_SELECT_FOCUS=1 checks native legacy and plugin select focus borders without changing their values.
// VF_BUTTON_GROUP=1 checks the native library Play All/Shuffle group's joined corners and divider.
// VF_LIBRARY_A11Y=1 records native library artwork alternatives and resume-bar semantics.
// VF_LEGACY_RESUME_FILL=1 checks native legacy Movies resume fill, rendered width and numeric range.
// VF_LEGACY_COUNT_BADGE=1 checks one visible native Series count badge against its actor's server state.
// VF_APPBAR_SHADOW=1 checks modern AppBar fills and elevation on Home and enhanced Movie Details.
// VF_EPISODE_GEOMETRY=1 checks legacy Season thumbnail geometry and native hit testing.
// VF_EPISODE_SYNOPSIS=1 checks both native episode synopsis copies at the stock desktop and phone breakpoints.
// VF_DETAILS_INTRO_SYNOPSIS=1 compares the installed Movie synopsis with its native server text.
// VF_DETAILS_MODAL_GUTTERS=1 checks native Cast and More Like This layout, spacing, keyboard focus and desktop label opacity.
// VF_NATIVE_MOTION=1 checks real Details Play, Favorite and desktop More Like This Play hover under both motion preferences.
// VF_DETAILS_SCROLL_FRAME=1 checks the Similar and More From Season native scrollers with the look on and off.
// VF_DETAILS_TRACK_CONTROLS=1 checks the native Episode audio and subtitle controls with the look on and off.
// VF_DETAILS_DARK_LOGO=1 checks the corpus Movie with dark source artwork on desktop.
// VF_DETAIL_ACTION_MARGINS=1 records visible native Movie action geometry and checks all four margins.
// VF_DETAILS_STYLESHEET=1 verifies the served Details stylesheet on Home, first open, revisit and full reload.
// VF_DETAIL_NEXT_MARGIN=1 measures the native Series Next Up section and card (use VF_ACCOUNT=adult-history).
// VF_LIBRARY_CREATE=1 checks native playlist/collection names and open/cancel without saving.
// VF_LIBRARY_FALLBACK=1 checks text and unshaded-action contrast on native light-blue fallback tiles.
// VF_TV_FOCUS=1 measures native Users-card keyboard focus in the optional tv profile.
// VF_USER_NAMES=1 checks Users-card names, native profile/menu navigation and unchanged account settings.
// VF_TABLE_TEXT=1 measures native table text and ellipsis boundaries.
// VF_PAGING_NAMES=1 checks legacy pager names and real Next/Previous navigation.
// VF_NATIVE_ROWS=1 checks opt-out native row arrows/touch scrolling and card geometry on legacy pages.
// VF_GUIDE_SCROLL=1 checks native Live TV time-header Tab focus, its outline and arrow-key scrolling.
// VF_LOG_SCROLL=1 checks the native log output's Tab focus, outline and arrow-key scrolling when it overflows.
// VF_PLUGIN_NAMES=1 checks native plugin-card link names and fallback-card navigation.
// VF_PLUGIN_LOGO=1 checks the installed image bytes, safe margins and native card/detail crop.
// VF_PUBLIC_GALLERY=1 captures desktop Home orientations, See all and Customize for the README.
const fs = require('fs'), path = require('path');
const { launch } = require(path.join(process.env.VF_E2E, 'playwright.js'));
const { logout } = require(path.join(process.env.VF_E2E, 'run.js'));
const { contrast } = require('../focus_contrast_cases.cjs');
const ROOT = path.resolve(__dirname, '../..');
const ROUTES = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests/browser/fixtures/routes-12.x.json'), 'utf8')).routes;
const AXE = fs.readFileSync(path.join(ROOT, 'tools/test-deps/node_modules/axe-core/axe.min.js'), 'utf8');
const FAST = { captureJsInitiatorStacks: false, captureJsTraffic: false, captureJsLifecycle: false };
// Device profiles: desktop-chrome, tablet-touch, phone-touch, and tv.
const DEVICES = {
    desktop: { layout: 'desktop', legacy: 'desktop-legacy', context: { viewport: { width: 1920, height: 1080 }, hasTouch: false } },
    tablet: { layout: 'mobile', legacy: 'mobile-legacy', context: { viewport: { width: 768, height: 1024 }, hasTouch: true, isMobile: true, userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel Tablet) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36' } },
    phone: { layout: 'mobile', legacy: 'mobile-legacy', context: { viewport: { width: 412, height: 915 }, deviceScaleFactor: 2.625, hasTouch: true, isMobile: true, userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36' } },
    tv: { layout: 'tv', legacy: 'tv', context: { viewport: { width: 1920, height: 1080 }, hasTouch: false } }
};
const OSD = ['.btnPreviousTrack', '.btnRewind', '.btnPause', '.btnFastForward', '.btnNextTrack', '.btnSubtitles', '.btnAudio', '.buttonMute', '.btnVideoOsdSettings', '.btnFullscreen', '.osdPositionSlider', '.osdTitle', '.volumeSlider'];
const NO_CONTENT = 'the rig has none';
const NO_TUNER = 'empty state: the rig has no Live TV tuner';

const query = o => '?' + Object.entries(o).filter(([, v]) => v !== undefined).map(([k, v]) => k + '=' + encodeURIComponent(v)).join('&');

async function detailsStylesheetNavigation(raw) {
    const facts = () => raw.evaluate(() => {
        const link = document.getElementById('velvetfin-details');
        const detail = document.querySelector('#itemDetailPage:not(.hide).mq-detail-layout');
        const resources = performance.getEntriesByType('resource').filter(entry => new URL(entry.name).pathname.endsWith('/velvetfin/details.css'));
        return {
            deferred: !!link && !link.hasAttribute('href'),
            requests: resources.length,
            stylesheetOn: !!link?.sheet && !link.disabled,
            moved: !!detail,
            styled: !!detail && getComputedStyle(detail).isolation === 'isolate',
            ordered: link?.previousElementSibling?.id === 'velvetfin-theme'
        };
    });
    const cold = await facts();
    if (!cold.deferred || cold.requests !== 0 || cold.stylesheetOn) throw Error('Cold Home fetched the Details stylesheet');
    const card = raw.locator('#indexPage:not(.hide) .mqh-row[data-row="latestMovies"] .mqh-hit:visible').first();
    const styled = async name => {
        await raw.waitForURL(/#\/details(?:[/?]|$)/);
        await raw.waitForFunction(() => {
            const link = document.getElementById('velvetfin-details');
            const detail = document.querySelector('#itemDetailPage:not(.hide).mq-detail-layout');
            return link?.sheet && !link.disabled && detail && getComputedStyle(detail).isolation === 'isolate';
        }, null, { timeout: 15000 });
        const result = await facts();
        if (result.requests !== 1 || !result.ordered) throw Error(name + ' did not use one ordered Details stylesheet: ' + JSON.stringify(result));
        return result;
    };
    const matches = url => url.pathname.endsWith('/velvetfin/details.css');
    let release, resumed;
    const pending = new Promise(resolve => { release = resolve; });
    const hold = route => { resumed = pending.then(() => route.continue()); return resumed; };
    await raw.route(matches, hold);
    let pendingLayout;
    try {
        await card.click();
        await raw.waitForURL(/#\/details(?:[/?]|$)/);
        await raw.locator('#itemDetailPage:not(.hide).mq-detail-known .detailRibbon').waitFor({ state: 'attached', timeout: 15000 });
        pendingLayout = await facts();
        if (!resumed || pendingLayout.deferred || pendingLayout.stylesheetOn || pendingLayout.moved)
            throw Error('Details moved its native layout before the stylesheet arrived: ' + JSON.stringify(pendingLayout));
    } finally {
        release();
        await resumed;
        await raw.unroute(matches, hold);
    }
    const opened = await styled('Home to Details');
    await raw.goBack();
    await card.click();
    const revisited = await styled('Details revisit');
    await raw.reload();
    const direct = await styled('Direct Details reload');
    return { cold, pendingLayout, opened, revisited, direct };
}

function nativeAction(raw, id) {
    return raw.locator('.actionSheet:visible button[data-id=' + JSON.stringify(String(id)) + ']');
}

function paperAppearance(node) {
    const style = getComputedStyle(node);
    return { fill: style.backgroundColor, image: style.backgroundImage, radius: style.borderRadius,
        shadow: style.boxShadow, blur: style.backdropFilter };
}

async function keyboardScroll(raw, { selector, preceding, label, requireOverflow = true }) {
    const region = raw.locator(selector + ':visible');
    await preceding.focus();
    await raw.keyboard.press('Tab');
    const facts = await region.evaluate(node => {
        const style = getComputedStyle(node);
        return { focused: document.activeElement === node, tabIndex: node.getAttribute('tabindex'), before: node.scrollLeft,
            max: node.scrollWidth - node.clientWidth, direction: style.direction, outlineWidth: parseFloat(style.outlineWidth),
            outlineStyle: style.outlineStyle, outlineColor: style.outlineColor, textColor: style.color };
    });
    if (!facts.focused || facts.tabIndex !== '0') throw Error(label + ' is not keyboard accessible');
    if (facts.outlineWidth < 2 || facts.outlineStyle === 'none') throw Error(label + ' has no visible focus outline');
    if (facts.max <= 1) {
        if (requireOverflow) throw Error(label + ' has no horizontal content to scroll');
        return facts;
    }
    const towardEnd = Math.abs(facts.before) < facts.max * .75;
    facts.key = (facts.direction === 'rtl') === towardEnd ? 'ArrowLeft' : 'ArrowRight';
    await raw.keyboard.press(facts.key);
    await raw.waitForFunction(({ selector, before }) => {
        const node = [...document.querySelectorAll(selector)].find(element => element.offsetWidth > 0 && element.offsetHeight > 0);
        return node && Math.abs(node.scrollLeft - before) > 1;
    }, { selector, before: facts.before }, { timeout: 5000 });
    facts.after = await region.evaluate(node => node.scrollLeft);
    return facts;
}

async function rtlHome(raw, out, device, direction) {
    const root = raw.locator('.mqh-root:visible');
    const title = root.locator('.mqh-card[data-id] .mqh-art-text:visible').first();
    await title.waitFor({ state: 'visible', timeout: 15000 });
    const text = await title.evaluate(node => {
        const owner = node.closest('.mqh-art'), art = owner.getBoundingClientRect(), box = node.getBoundingClientRect();
        return { itemId: node.closest('.mqh-card').dataset.id, nonempty: node.textContent.trim().length > 0,
            direction: getComputedStyle(node).direction, width: box.width, height: box.height, artWidth: art.width,
            artHeight: art.height, progress: owner.classList.contains('has-progress'), bottom: art.bottom - box.bottom,
            left: box.left - art.left, right: art.right - box.right };
    });
    if (!text.itemId || !text.nonempty || text.width <= 0 || text.height <= 0 || text.artWidth <= 0 || !(text.artHeight > 0) ||
        text.direction !== direction || Math.abs(text.left / text.artWidth - 0.07) > 0.005 ||
        Math.abs(text.right / text.artWidth - 0.07) > 0.005 ||
        Math.abs(text.bottom / text.artHeight - (text.progress ? 0.13 : 0.1)) > 0.005)
        throw Error('Home fallback title lost its artwork margins');
    const progress = root.locator('.mqh-card[data-id] .mqh-art .mqh-bar:visible').first();
    await progress.waitFor({ state: 'visible', timeout: 15000 });
    const fill = await progress.evaluate(bar => {
        const track = bar.getBoundingClientRect(), paint = bar.firstElementChild.getBoundingClientRect();
        const art = bar.closest('.mqh-art').getBoundingClientRect(), direction = getComputedStyle(bar).direction;
        const card = bar.closest('.mqh-card'), metadata = card.querySelector('.mqh-meta-line');
        const subtitle = metadata?.querySelector('span'), heading = metadata?.querySelector('strong');
        return { itemId: card.dataset.id, direction, cardWidth: card.getBoundingClientRect().width,
            hitWidth: card.querySelector('.mqh-hit').getBoundingClientRect().width,
            minimum: getComputedStyle(card).minInlineSize, metadataMinimum: metadata && getComputedStyle(metadata).minInlineSize,
            subtitle: subtitle && heading ? { nonempty: subtitle.textContent.trim().length > 0,
                fontSize: Number.parseFloat(getComputedStyle(subtitle).fontSize),
                gap: subtitle.getBoundingClientRect().top - heading.getBoundingClientRect().bottom } : null,
            gap: direction === 'rtl' ? track.right - paint.right : paint.left - track.left,
            width: track.width, filled: paint.width, height: track.height,
            left: track.left - art.left, right: art.right - track.right, bottom: art.bottom - track.bottom };
    });
    if (!fill.itemId || fill.direction !== direction || Math.abs(fill.gap) >= 1 || fill.filled <= 0 || fill.filled >= fill.width ||
        Math.abs(fill.left) >= 1 || Math.abs(fill.right) >= 1 || Math.abs(fill.bottom) >= 1 || Math.abs(fill.height - 5) >= 0.5 ||
        fill.minimum !== '0px' || fill.metadataMinimum !== '0px' || Math.abs(fill.hitWidth - fill.cardWidth) >= 1 ||
        !fill.subtitle?.nonempty || !Number.isFinite(fill.subtitle.gap) || !(fill.subtitle.fontSize > 0) ||
        Math.abs(fill.subtitle.gap / fill.subtitle.fontSize - 0.15) > 0.01)
        throw Error('Home progress lost its full-width artwork edge or inline fill');
    const artwork = [];
    for (const logo of [false, true]) {
        const image = root.locator('.mqh-card[data-id] .mqh-art > .mqh-img' + (logo ? '.mqh-art-logo' : ':not(.mqh-art-logo)')).first();
        await image.waitFor({ state: 'visible', timeout: 15000 });
        const before = await image.evaluate(node => ({ x: scrollX, y: scrollY, track: node.closest('.mqh-track')?.scrollLeft }));
        let handle;
        try {
            await image.scrollIntoViewIfNeeded({ timeout: 10000 });
            handle = await image.elementHandle();
            await raw.waitForFunction(node => node.isConnected && node.complete && node.naturalWidth > 0 &&
                node.naturalHeight > 0 && node.classList.contains('is-loaded'), handle, { timeout: 15000 });
            const facts = await image.evaluate(node => {
                const box = node.getBoundingClientRect(), owner = node.closest('.mqh-art'), art = owner.getBoundingClientRect();
                return { itemId: node.closest('.mqh-card').dataset.id, width: box.width, height: box.height,
                    artWidth: art.width, artHeight: art.height, naturalWidth: node.naturalWidth, naturalHeight: node.naturalHeight,
                    progress: owner.classList.contains('has-progress'), bottom: art.bottom - box.bottom,
                    opacity: Number(getComputedStyle(node).opacity) };
            });
            artwork.push({ logo, ...facts });
            if (!facts.itemId || facts.width <= 0 || facts.height <= 0 || facts.artWidth <= 0 || facts.artHeight <= 0 ||
                facts.opacity !== 1 || Math.abs(facts.width / facts.artWidth - (logo ? 0.5 : 1)) > 0.005 ||
                Math.abs(facts.height / facts.artHeight - (logo ? 0.32 : 1)) > 0.005 ||
                logo && Math.abs(facts.bottom / facts.artHeight - (facts.progress ? 0.13 : 0.1)) > 0.005)
                throw Error('Home loaded artwork or logo lost its card dimensions');
        } finally {
            await handle?.dispose();
            await image.evaluate((node, before) => {
                const track = node.closest('.mqh-track');
                if (track && before.track !== undefined) track.scrollLeft = before.track;
                window.scrollTo(before.x, before.y);
            }, before);
        }
    }
    const badgeRow = root.locator('.mqh-row[data-row="recent"]').first();
    await badgeRow.waitFor({ state: 'visible', timeout: 15000 });
    const beforeTag = await badgeRow.evaluate(node => ({ x: scrollX, y: scrollY, track: node.querySelector('.mqh-track')?.scrollLeft }));
    let tag;
    try {
        await badgeRow.scrollIntoViewIfNeeded({ timeout: 10000 });
        const badge = badgeRow.locator('.mqh-card[data-id] .mqh-tag:visible').first();
        await badge.waitFor({ state: 'visible', timeout: 15000 });
        tag = await badge.evaluate(node => {
            const box = node.getBoundingClientRect(), art = node.closest('.mqh-art').getBoundingClientRect();
            return { itemId: node.closest('.mqh-card').dataset.id, nonempty: node.textContent.trim().length > 0,
                width: box.width, height: box.height, artHeight: art.height, top: box.top - art.top };
        });
        if (!tag.itemId || !tag.nonempty || tag.width <= 0 || tag.height <= 0 || tag.artHeight <= 0 ||
            Math.abs(tag.top / tag.artHeight - 0.08) > 0.005) throw Error('Home new-episode tag lost its artwork placement');
    } finally {
        await badgeRow.evaluate((node, before) => {
            const track = node.querySelector('.mqh-track');
            if (track && before.track !== undefined) track.scrollLeft = before.track;
            window.scrollTo(before.x, before.y);
        }, beforeTag);
    }
    if (device !== 'desktop' || direction !== 'rtl') return { text, fill, artwork, tag };

    const available = root.locator('.mqh-row[data-row] .mqh-viewport > .mqh-arrow--next:not([hidden]):visible').first();
    const row = await available.evaluate(button => button.closest('.mqh-row').dataset.row);
    const viewport = root.locator('.mqh-row[data-row=' + JSON.stringify(row) + '] .mqh-viewport');
    const next = viewport.locator('.mqh-arrow--next');
    const track = viewport.locator('.mqh-track');
    await viewport.hover();
    await next.click({ trial: true });
    const arrow = await next.evaluate(button => {
        const box = button.getBoundingClientRect(), viewport = button.parentElement.getBoundingClientRect();
        const icon = button.querySelector('svg'), style = getComputedStyle(button);
        return { label: button.getAttribute('aria-label'), gap: box.left - viewport.left, opacity: Number(style.opacity),
            direction: getComputedStyle(button).direction, iconScale: new DOMMatrixReadOnly(getComputedStyle(icon).transform).a };
    });
    if (!arrow.label?.startsWith('Show next titles in ') || Math.abs(arrow.gap) >= 2 ||
        arrow.opacity <= 0 || arrow.direction !== 'rtl' || arrow.iconScale >= 0) throw Error('RTL forward arrow is not visible and pointing left at the inline end');
    const before = await track.evaluate(node => node.scrollLeft);
    await next.screenshot({ path: path.join(out, 'rtl-home-next.png'), animations: 'disabled' });
    await next.click();
    arrow.after = await track.evaluate(async (node, from) => {
        const deadline = performance.now() + 3000;
        while (node.scrollLeft >= from - 8) {
            if (performance.now() >= deadline) throw Error('RTL forward click did not scroll toward the inline end');
            await new Promise(requestAnimationFrame);
        }
        return node.scrollLeft;
    }, before);
    arrow.before = before;

    await raw.locator('.mqx-hbtn:visible').first().click();
    const panel = raw.getByRole('dialog', { name: 'Customize', exact: true });
    await panel.waitFor({ state: 'visible' });
    const padding = await panel.locator(':is(.mqx-head, .mqx-foot)').evaluateAll(nodes => nodes.map(node => {
        const { direction, paddingInlineStart, paddingInlineEnd, paddingBlockStart, paddingBlockEnd } = getComputedStyle(node);
        return [direction, paddingInlineStart, paddingInlineEnd, paddingBlockStart, paddingBlockEnd];
    }));
    const toggle = panel.getByRole('switch', { name: 'Motion', exact: true });
    const measure = () => toggle.evaluate(async button => {
        await Promise.all(button.getAnimations({ subtree: true }).map(animation => animation.finished));
        const style = getComputedStyle(button, '::after');
        return { checked: button.getAttribute('aria-checked'), x: parseFloat(style.left) + new DOMMatrixReadOnly(style.transform).m41 };
    });
    const first = await measure();
    await toggle.screenshot({ path: path.join(out, 'rtl-home-switch-' + first.checked + '.png'), animations: 'disabled' });
    let second;
    try {
        await toggle.click();
        second = await measure();
        await toggle.screenshot({ path: path.join(out, 'rtl-home-switch-' + second.checked + '.png'), animations: 'disabled' });
    } finally {
        await raw.keyboard.press('Escape');
        await panel.waitFor({ state: 'hidden' });
        await raw.mouse.move(-1, -1);
    }
    const on = first.checked === 'true' ? first : second, off = first.checked === 'false' ? first : second;
    if (on.checked !== 'true' || off.checked !== 'false' || !(off.x > on.x + 8)) throw Error('RTL Customize switch does not move left when enabled');
    return { text, fill, artwork, tag, arrow, padding, switch: { off: off.x, on: on.x } };
}

async function featuredDots(raw, direction) {
    const handle = await raw.waitForFunction(direction => {
        const active = document.querySelector('.mqh-root .mqh-hero .mqh-dots .mqh-dot.is-active');
        const inactive = document.querySelector('.mqh-root .mqh-hero .mqh-dots .mqh-dot:not(.is-active)');
        if (!active?.getClientRects().length || !inactive?.getClientRects().length) return null;
        const compact = matchMedia('(max-width: 699px)').matches;
        const [short, long] = compact ? [6, 22] : [8, 36];
        const facts = [[inactive, '::before', short], [active, '::before', long], [active, '::after', long]].map(([node, pseudo, expected]) => {
            const style = getComputedStyle(node, pseudo);
            const width = parseFloat(style.width), hitWidth = node.getBoundingClientRect().width;
            const left = parseFloat(style.left), right = parseFloat(style.right);
            const edges = [Number.isFinite(left) ? left : hitWidth - width - right,
                Number.isFinite(right) ? right : hitWidth - width - left];
            return { width, hitWidth, edges, direction: style.direction,
                correct: style.direction === direction && Math.abs(hitWidth - 44) < 0.1 && Math.abs(width - expected) < 0.1 &&
                    edges.every(edge => Math.abs(edge - (hitWidth - expected) / 2) < 0.1) };
        });
        return facts.every(fact => fact.correct) ? facts : null;
    }, direction, { timeout: 10000 });
    try { return await handle.jsonValue(); }
    finally { await handle.dispose(); }
}

async function serviceLayout(raw, api, direction, layout = 'tiles') {
    const preferences = '/DisplayPreferences/velvetfin?userId={uid}&client=velvetfin';
    const original = await api(preferences);
    if (!original?.CustomPrefs) throw Error('Native Services preferences are unavailable');
    const viewport = await raw.evaluate(() => ({ x: scrollX, y: scrollY }));
    try {
        await raw.locator('.mqx-hbtn:visible').first().click();
        const section = raw.locator('[aria-controls="mqx-sec-feeds"]');
        if (await section.getAttribute('aria-expanded') === 'false') await section.click();
        const choice = raw.locator('.mqx-feed-layout [role="radio"][data-style="' + layout + '"]');
        await choice.click();
        if (await choice.getAttribute('aria-checked') !== 'true') throw Error('Native Services layout choice did not update');
        await raw.locator('.mqx-done:visible').click();
        await raw.locator('.mqx-panel:visible').waitFor({ state: 'hidden', timeout: 15000 });
        if ((await api(preferences))?.CustomPrefs?.services !== layout) throw Error('Native Services layout did not persist');
        const opener = raw.locator(layout === 'bar' ? '.mqh-services--bar .mqh-chip:visible' : '.mqh-services .mqh-svc-tile:visible').first();
        await opener.click({ timeout: 15000 });
        const header = raw.locator('.mqh-svc-panel:not([hidden]) .mqh-svc-panel-head');
        const more = header.locator('.mqh-svc-all:visible');
        await more.waitFor({ state: 'visible', timeout: 15000 });
        if (layout === 'bar') {
            const facts = await header.evaluate(node => {
                const title = node.querySelector('strong'), count = node.querySelector(':scope > span');
                return { title: title.textContent.trim(), titleDisplay: getComputedStyle(title).display,
                    count: count.textContent.trim(), countDisplay: getComputedStyle(count).display };
            });
            if (!facts.title || facts.titleDisplay !== 'none' || !facts.count || facts.countDisplay === 'none') {
                throw Error('Native Services bar heading repeats the chip label or hides the count');
            }
            await opener.click();
            return facts;
        }
        const facts = await opener.evaluate(button => {
            const card = button.closest('.mqh-card--service');
            const style = getComputedStyle(card, '::after'), matrix = new DOMMatrixReadOnly(style.transform);
            const width = parseFloat(style.width), cardWidth = card.getBoundingClientRect().width;
            const left = style.left.endsWith('%') ? cardWidth * parseFloat(style.left) / 100 : parseFloat(style.left);
            return { expanded: button.getAttribute('aria-expanded') === 'true', direction: style.direction,
                width, height: parseFloat(style.height), bottom: style.bottom, radius: style.borderTopLeftRadius,
                rotation: matrix.b, scale: Math.hypot(matrix.a, matrix.b),
                offset: left + parseFloat(style.marginLeft) + width / 2 + matrix.m41 - cardWidth / 2 };
        });
        if (!facts.expanded || facts.direction !== direction || facts.width !== 14 || facts.height !== 14 ||
            !(Math.abs(facts.offset) < 0.1) || !(Math.abs(facts.rotation - Math.SQRT1_2 * 0.6) < 0.001) ||
            !(Math.abs(facts.scale - 0.6) < 0.001)) throw Error('Native Services tile pointer lost its centering or shape');
        await opener.click();
        return facts;
    } finally {
        await api(preferences, { method: 'POST', body: JSON.stringify(original) });
        require('node:assert/strict').deepEqual((await api(preferences)).CustomPrefs, original.CustomPrefs);
        await raw.evaluate(() => window.Velvetfin.prefs.load(true));
        await raw.reload({ waitUntil: 'domcontentloaded' });
        await raw.locator('.mqh-root:visible').waitFor({ state: 'visible', timeout: 15000 });
        await raw.evaluate(({ x, y }) => window.scrollTo(x, y), viewport);
    }
}

async function episodeDates(raw, api) {
    const query = '/Items?userId={uid}&Recursive=true&IncludeItemTypes=Series&Fields=DateLastMediaAdded,DateCreated&SortBy=DateLastContentAdded,SortName&Limit=1000&EnableTotalRecordCount=true';
    const [homeResult, browseResult] = await Promise.all([
        api(query + '&SortOrder=Descending'), api(query + '&SortOrder=Descending,Ascending')
    ]);
    const now = Date.now();
    const inventory = result => {
        if (!Array.isArray(result?.Items) || result.TotalRecordCount !== result.Items.length) throw Error('Native series date inventory is incomplete');
        return result.Items.map(item => ({ id: item.Id, date: item.DateLastMediaAdded || null,
            created: item.DateCreated || null, fresh: Number.isFinite(Date.parse(item.DateLastMediaAdded)) &&
                now - Date.parse(item.DateLastMediaAdded) < 7 * 86400000 }));
    };
    const native = inventory(homeResult), browseNative = inventory(browseResult);
    const proof = { native, browseNative, fresh: native.filter(item => item.fresh).length, home: [], browse: [], errors: [], returned: false };
    if (!proof.fresh || native.length < 3) {
        return { ...proof, passed: false, errors: ['Native fixture needs at least three series and one recent media-added date'] };
    }
    const latest = raw.locator('.mqh-root:visible .mqh-row[data-row="latestShows"]').first();
    await latest.waitFor({ state: 'visible', timeout: 15000 });
    const before = await latest.evaluate(node => ({ x: scrollX, y: scrollY, track: node.querySelector('.mqh-track')?.scrollLeft }));
    const browse = raw.locator('.mqh-browse[data-browse="latestShows"]:visible');
    const check = (cards, label, ordered, limit) => {
        const expected = ordered.slice(0, limit);
        if (!cards.length || expected.length !== cards.length || new Set(cards.map(card => card.id)).size !== cards.length)
            proof.errors.push(label + ' contains missing, duplicate or unknown native series');
        if (JSON.stringify(cards.map(card => card.id)) !== JSON.stringify(expected.map(item => item.id)))
            proof.errors.push(label + ' order differs from native DateLastContentAdded sorting');
        for (const card of cards) {
            const item = ordered.find(item => item.id === card.id);
            if (!item || card.badge !== item.fresh) proof.errors.push(label + ' new-episode badge differs from native DateLastMediaAdded');
        }
        if (!cards.some(card => ordered.some(item => item.id === card.id && item.fresh)))
            proof.errors.push(label + ' has no rendered recent-media badge witness');
    };
    const cards = locator => locator.evaluateAll(nodes => nodes.map(node => ({ id: node.dataset.id,
        badge: node.querySelector('.mqh-tag')?.textContent.trim() === 'New episodes' })));
    try {
        await latest.scrollIntoViewIfNeeded({ timeout: 10000 });
        const homeCards = latest.locator('.mqh-card[data-id]');
        await homeCards.first().waitFor({ state: 'visible', timeout: 15000 });
        proof.home = await cards(homeCards);
        check(proof.home, 'Home', native, 24);
        await latest.locator('.mqh-row-link').click();
        await browse.waitFor({ state: 'visible', timeout: 15000 });
        const newest = browse.getByRole('radio', { name: 'Newest', exact: true });
        if (await newest.getAttribute('aria-checked') !== 'true') await newest.click();
        const browseCards = browse.locator('.mqh-grid:not(.mqh-skel) > .mqh-card[data-id]');
        await browseCards.first().waitFor({ state: 'visible', timeout: 15000 });
        await browse.locator('.mqh-skel').waitFor({ state: 'hidden', timeout: 15000 });
        proof.browse = await cards(browseCards);
        check(proof.browse, 'Browse', browseNative, 48);
    } finally {
        if (await browse.isVisible()) await browse.locator('.mqh-browse-back').click();
        await latest.waitFor({ state: 'visible', timeout: 15000 });
        await latest.evaluate((node, before) => {
            const track = node.querySelector('.mqh-track');
            if (track && before.track !== undefined) track.scrollLeft = before.track;
            window.scrollTo(before.x, before.y);
        }, before);
        proof.returned = true;
    }
    return { ...proof, passed: proof.errors.length === 0 && proof.returned };
}

async function resumeLabels(raw, api) {
    const minute = 600000000;
    const native = await api('/UserItems/Resume?userId={uid}&Limit=20&Fields=RunTimeTicks');
    const items = new Map((native?.Items || []).filter(item => item.Type === 'Movie' &&
        item.RunTimeTicks > 0 && item.UserData?.PlaybackPositionTicks > 0).map(item => [item.Id, item]));
    const cards = raw.locator('.mqh-row[data-row="continue"] .mqh-card[data-id]:visible');
    await cards.first().waitFor({ state: 'visible', timeout: 15000 });
    const facts = await cards.evaluateAll(nodes => nodes.map(card => {
        const fill = card.querySelector('.mqh-bar > i');
        return { id: card.dataset.id, label: card.querySelector('.mqh-meta-line > span')?.textContent,
            fill: fill ? parseFloat(fill.style.width) : null };
    }));
    const movies = facts.filter(card => items.has(card.id));
    if (!movies.length) throw Error('Home needs at least one native resumable movie');
    for (const card of movies) {
        const item = items.get(card.id), state = item.UserData;
        const left = Math.max(1, Math.round((item.RunTimeTicks - state.PlaybackPositionTicks) / minute));
        const label = left >= 60 ? Math.floor(left / 60) + 'h ' + left % 60 + 'm left' : left + 'm left';
        const percent = state.PlayedPercentage > 0 && state.PlayedPercentage < 100
            ? state.PlayedPercentage : Math.min(99, state.PlaybackPositionTicks / item.RunTimeTicks * 100);
        if (card.label !== label || !Number.isFinite(card.fill) || Math.abs(card.fill - percent) > 0.051) {
            throw Error('Home remaining time or progress differs from the native resume record');
        }
    }
    return { passed: true, movies: movies.length, labels: movies.map(({ label, fill }) => ({ label, fill })) };
}

async function homeMyList(raw, base, api, facts) {
    const root = raw.locator('#indexPage:not(.hide) .mqh-root:visible');
    await root.waitFor({ state: 'visible', timeout: 15000 });
    const context = await root.evaluateHandle(node => ({ root: node, client: window.ApiClient,
        actor: window.ApiClient.getCurrentUserId(), server: window.ApiClient.serverId(), hash: location.hash,
        x: scrollX, y: scrollY }));
    const assertOwner = () => context.evaluate(owner => {
        if (!owner.root.isConnected || document.querySelectorAll('#indexPage:not(.hide) .mqh-root').length !== 1 ||
            document.querySelector('#indexPage:not(.hide) .mqh-root') !== owner.root || window.ApiClient !== owner.client ||
            window.ApiClient.getCurrentUserId() !== owner.actor || window.ApiClient.serverId() !== owner.server || location.hash !== owner.hash) {
            throw Error('My List action left its original Home root, actor or route');
        }
    });
    const idle = async () => {
        await assertOwner();
        await raw.waitForFunction(owner => {
            const state = owner.root._mqHome, cache = state?.cache;
            const row = owner.root.querySelector('.mqh-row[data-row="mylist"]');
            return cache && !cache.pending?.mylist && !cache.livePending?.mylist && row && !row.classList.contains('mqh-skel');
        }, context, { timeout: 30000 });
        await assertOwner();
        return context.evaluate(owner => {
            const cache = owner.root._mqHome.cache;
            const row = owner.root.querySelector('.mqh-row[data-row="mylist"]');
            return { pending: !!cache.pending?.mylist, livePending: !!cache.livePending?.mylist,
                settled: !!row && !row.classList.contains('mqh-skel') };
        });
    };
    const pause = root.locator('.mqh-hero-pause');
    let initialPause, id, actor, original;
    const read = async () => {
        await assertOwner();
        const item = await api('/Users/{uid}/Items/' + encodeURIComponent(id));
        if (item.Id !== id || typeof item.UserData?.IsFavorite !== 'boolean') throw Error('Native My List item state is unreadable');
        return item.UserData.IsFavorite;
    };
    const write = async want => {
        await assertOwner();
        const button = root.locator('.mqh-slide.is-active[data-id=' + JSON.stringify(id) + '] :is(.mqh-hero-fav,.mqh-mobile-list)');
        await raw.waitForFunction(({ owner, id, want }) => {
            const slide = owner.root.querySelector('.mqh-slide.is-active');
            const button = slide?.querySelector('.mqh-hero-fav,.mqh-mobile-list');
            return slide?.dataset.id === id && button?.getAttribute('data-mq-userstate-id') === id && !button.disabled &&
                button.getAttribute('aria-pressed') === String(!want);
        }, { owner: context, id, want }, { timeout: 15000 });
        const before = await idle();
        if (before.pending || before.livePending || !before.settled) throw Error('My List was not idle immediately before its action');
        const endpoint = new URL('UserFavoriteItems/' + encodeURIComponent(id), base.endsWith('/') ? base : base + '/');
        const method = want ? 'POST' : 'DELETE';
        const [response] = await Promise.all([
            raw.waitForResponse(response => {
                const url = new URL(response.url());
                return url.origin === endpoint.origin && url.pathname === endpoint.pathname && url.searchParams.get('userId') === actor &&
                    response.request().method() === method && response.request().frame() === raw.mainFrame();
            }, { timeout: 15000 }),
            button.click({ timeout: 15000 })
        ]);
        if (!response.ok()) throw Error('Native My List write failed HTTP ' + response.status());
        if (await read() !== want) throw Error('Native My List readback differs from the successful write');
        return { method, status: response.status(), nativeFavorite: want, before };
    };
    try {
        const admission = await raw.evaluate(() => {
            const prefs = window.Velvetfin?.prefs;
            return { current: !!prefs?.hasCurrentValues(), enabled: !!prefs?.rowsOn().includes('mylist'), hidden: prefs?.hiddenLibs() };
        });
        facts.admission = admission;
        if (!admission.current || !admission.enabled || !Array.isArray(admission.hidden) || admission.hidden.some(id => typeof id !== 'string' || !id)) {
            throw Error('My List probe requires confirmed preferences, an enabled row and a readable hidden-library policy');
        }
        initialPause = await pause.getAttribute('aria-label');
        if (!['Pause Featured', 'Resume Featured'].includes(initialPause)) throw Error('Featured pause state is unavailable');
        if (initialPause === 'Pause Featured') await pause.click();
        if (await pause.getAttribute('aria-label') !== 'Resume Featured') throw Error('Featured did not pause');
        const slide = root.locator('.mqh-slide.is-active[data-id]');
        id = await slide.getAttribute('data-id');
        actor = await context.evaluate(owner => owner.actor);
        if (!id || !actor) throw Error('Featured item and actor are required');
        await idle();
        original = await read();
        facts.itemId = id;
        const ancestors = await api('/Items/' + encodeURIComponent(id) + '/Ancestors?userId={uid}');
        admission.ancestorIds = Array.isArray(ancestors) ? ancestors.map(item => item.Id) : null;
        const hidden = new Set(admission.hidden.map(id => id.toLowerCase()));
        admission.visible = !!admission.ancestorIds?.length && admission.ancestorIds.every(parent => typeof parent === 'string' && parent &&
            !hidden.has(parent.toLowerCase())) && !hidden.has(id.toLowerCase());
        if (!admission.visible) throw Error('Featured title has no verified native ancestor chain outside hidden libraries');
        await assertOwner();
        const favorites = await api('/Items?userId={uid}&Recursive=true&IncludeItemTypes=Movie,Series&IsFavorite=true&SortBy=DateCreated&SortOrder=Descending&Limit=30');
        if (!Array.isArray(favorites.Items) || !Number.isInteger(favorites.TotalRecordCount) || favorites.TotalRecordCount > (original ? 30 : 29) ||
            favorites.Items.some(item => item.Id === id) !== original) throw Error('Featured title is not admitted by the native My List top-30 fixture');
        Object.assign(facts, { itemId: id, originalFavorite: original, initialPause, nativeFavoriteCount: favorites.TotalRecordCount });
        for (const want of [!original, original]) {
            const step = await write(want);
            facts.steps.push(step);
            await raw.waitForFunction(({ owner, id, want }) => {
                const row = owner.root.querySelector('.mqh-row[data-row="mylist"]');
                return row && !row.classList.contains('mqh-skel') &&
                    [...row.querySelectorAll('.mqh-card[data-id]')].some(card => card.dataset.id === id) === want;
            }, { owner: context, id, want }, { timeout: 15000 });
            await assertOwner();
            step.membership = want;
        }
        facts.sameRoot = facts.sameActor = facts.sameRoute = true;
    } finally {
        try {
            if (typeof original === 'boolean') {
                if (await read() !== original) {
                    try { facts.cleanup = { ui: await write(original) }; }
                    catch {
                        await assertOwner();
                        facts.cleanup = { apiFallback: true };
                        await api('/UserFavoriteItems/' + encodeURIComponent(id) + '?userId={uid}', { method: original ? 'POST' : 'DELETE' });
                    }
                }
                facts.restoredFavorite = await read() === original;
                if (!facts.restoredFavorite) throw Error('My List cleanup did not restore the native favorite state');
            }
        } finally {
            try {
                if (initialPause === 'Pause Featured' && await pause.getAttribute('aria-label') === 'Resume Featured') await pause.click();
                if (initialPause) {
                    facts.restoredPause = await pause.getAttribute('aria-label') === initialPause;
                    if (!facts.restoredPause) throw Error('My List cleanup did not restore Featured pause');
                }
                await context.evaluate(owner => window.scrollTo({ left: owner.x, top: owner.y, behavior: 'instant' }));
                await raw.mouse.move(-1, -1);
            } finally { await context.dispose(); }
        }
    }
    facts.passed = true;
}

async function legacyResumeFill(raw, api, look) {
    const native = await api('/UserItems/Resume?userId={uid}&IncludeItemTypes=Movie&Limit=20');
    const expected = new Map((native?.Items || []).map(item => [item.Id, item.UserData?.PlayedPercentage]));
    const { bars, accent } = await raw.locator('#moviesPage:not(.hide) .card[data-id] .itemProgressBar > .itemProgressBarForeground:visible').evaluateAll(nodes => ({
        accent: getComputedStyle(document.documentElement).getPropertyValue('--mq-accent-rgb').trim(),
        bars: nodes.map(node => {
            const track = node.parentElement;
            return { id: node.closest('.card[data-id]').dataset.id, fill: getComputedStyle(node).backgroundColor,
                width: node.style.width, renderedPercent: 100 * node.getBoundingClientRect().width / track.getBoundingClientRect().width,
                range: ['aria-valuemin', 'aria-valuenow', 'aria-valuemax'].map(name => track.getAttribute(name)) };
        })
    }));
    const expectedFill = look ? 'rgb(' + accent.split(/\s+/).join(', ') + ')' : null;
    if (!bars.length) throw Error('Expected a visible native legacy Movies resume fill');
    for (const bar of bars) {
        const percent = expected.get(bar.id);
        const [min, now, max] = bar.range;
        const width = parseFloat(bar.width);
        const rangeValid = bar.range.every(value => value === null) ||
            (min === '0' && max === '100' && now !== null && Number.isFinite(Number(now)) && Math.abs(Number(now) - percent) <= 0.051);
        if (!(percent > 0 && percent < 100) || !bar.width.endsWith('%') || !Number.isFinite(width) || Math.abs(width - percent) > 0.001 ||
            !Number.isFinite(bar.renderedPercent) || Math.abs(bar.renderedPercent - percent) > 0.2 || !rangeValid || (look && bar.fill !== expectedFill)) {
            throw Error('Native legacy resume fill or range differs from the visible title and look: ' + JSON.stringify({ ...bar, percent, expectedFill }));
        }
    }
    return { expectedFill, bars };
}

async function legacyCountBadge(raw, api, look) {
    const badge = raw.locator('#tvRecommendedPage:not(.hide) #seriesTab .card[data-type="Series"][data-id] .countIndicator:visible').first();
    await badge.waitFor({ state: 'visible', timeout: 5000 });
    const sample = await badge.evaluate(node => {
        const style = getComputedStyle(node), bounds = node.getBoundingClientRect(), root = getComputedStyle(document.documentElement);
        return { id: node.closest('.card[data-id]').dataset.id, actor: window.ApiClient.getCurrentUserId(), text: node.textContent.trim(),
            fill: style.backgroundColor, ink: style.color, width: bounds.width, height: bounds.height,
            background: root.getPropertyValue('--mq-bg-rgb').trim(), foreground: root.getPropertyValue('--mq-text-rgb').trim() };
    });
    const { id, actor, text, fill, ink, width, height, background, foreground } = sample;
    if (!id || !actor || !(width > 0 && height > 0)) throw Error('A visible native Series count badge and its actor are required');
    const query = new URLSearchParams({ userId: actor, Ids: id, IncludeItemTypes: 'Series', Recursive: 'true', EnableUserData: 'true', Limit: '1' });
    const result = await api('/Items?' + query);
    const item = result?.Items?.find(row => row.Id === id && row.Type === 'Series');
    const expectedCount = item?.UserData?.UnplayedItemCount;
    const expectedText = expectedCount >= 100 ? '99+' : String(expectedCount);
    if (!Number.isInteger(expectedCount) || expectedCount < 1 || text !== expectedText) {
        throw Error('Native Series count badge does not match its current actor: ' + JSON.stringify({ id, text, expectedCount }));
    }
    const expectedFill = look ? 'rgba(' + background.split(/\s+/).join(', ') + ', 0.72)' : null;
    const expectedInk = look ? 'rgb(' + foreground.split(/\s+/).join(', ') + ')' : null;
    if (look && (fill !== expectedFill || ink !== expectedInk)) {
        throw Error('Native Series count badge does not match the enabled look: ' + JSON.stringify({ fill, ink, expectedFill, expectedInk }));
    }
    return { id, actor, text, expectedCount, fill, ink, width, height, expectedFill, expectedInk };
}

async function appBarShadow(raw, item, look) {
    const viewport = raw.viewportSize(), details = item.name === 'modern-details-movie';
    const measurement = { width: Math.min(viewport.width, 1024), height: Math.min(viewport.height, 480) };
    const header = raw.locator('.MuiAppBar-root:visible').first();
    const nextPaint = () => raw.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const sample = () => header.evaluate(async node => {
        const transitions = node.getAnimations().filter(animation => ['box-shadow', 'background-color'].includes(animation.transitionProperty));
        await Promise.allSettled(transitions.map(animation => animation.finished));
        const mode = node.classList.contains('MuiAppBar-colorDefault') ? 'default' :
            node.classList.contains('MuiAppBar-colorTransparent') ? 'transparent' : null;
        const style = getComputedStyle(node);
        return { mode, shadow: style.boxShadow, y: scrollY, fill: style.backgroundColor,
            inlineFill: node.style.backgroundColor, nativeFillToken: style.getPropertyValue('--AppBar-background').trim(),
            image: style.backgroundImage, inlineImage: node.style.backgroundImage,
            nativeOverlayToken: style.getPropertyValue('--Paper-overlay').trim(),
            detailLayout: !!document.querySelector('#itemDetailPage.mq-detail-layout:not(.hide)') };
    });
    try {
        await raw.setViewportSize(measurement);
        await raw.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
        await header.waitFor({ state: 'visible', timeout: 5000 });
        await nextPaint();
        const top = await sample();
        await raw.evaluate(() => scrollTo({ top: 170, behavior: 'instant' }));
        await raw.waitForFunction(() => scrollY > 0 && [...document.querySelectorAll('.MuiAppBar-root.MuiAppBar-colorDefault')]
            .some(node => node.getBoundingClientRect().height > 0 && getComputedStyle(node).visibility === 'visible'), null, { timeout: 5000 });
        await nextPaint();
        const scrolled = await sample();
        if (top.y !== 0 || (!details && top.mode !== 'transparent') || scrolled.mode !== 'default' || scrolled.y <= 0) {
            throw Error('Native AppBar did not reach the expected scroll states: ' + JSON.stringify({ top, scrolled }));
        }
        if (top.mode === 'transparent' && (top.inlineFill || top.nativeFillToken !== 'transparent' ||
            (top.fill === 'rgba(0, 0, 0, 0)') === look)) {
            throw Error('Native transparent AppBar fill does not match the personal look: ' + JSON.stringify(top));
        }
        const expected = details ? 'none' : 'rgba(255, 255, 255, 0.06) 0px 1px 0px 0px, rgba(0, 0, 0, 0.9) 0px 12px 30px -22px';
        if (look && (scrolled.detailLayout !== details || scrolled.shadow !== expected || (details && (!top.detailLayout || top.shadow !== 'none')))) {
            throw Error('Native AppBar shadow does not match the enabled look: ' + JSON.stringify({ top, scrolled, expected }));
        }
        return { top, scrolled, viewport: measurement };
    } finally {
        await raw.setViewportSize(viewport);
        await raw.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
        await nextPaint();
    }
}

async function mountedHomeBackdrop(raw, item, device, look) {
    const home = item.name === 'legacy-home-home';
    const mounted = home && device !== 'tv';
    const selector = mounted ? '#indexPage:not(.hide) #homeTab > .mqh-root:visible' :
        home ? '#indexPage:not(.hide) #homeTab > .homeSectionsContainer:visible' : '#itemDetailPage:not(.hide):visible';
    const surface = raw.locator(selector);
    await surface.waitFor({ state: 'visible', timeout: 10000 });
    const proof = await surface.evaluate(node => {
        const html = document.documentElement;
        const backdrop = document.querySelector('.backdropContainer'), background = document.querySelector('.backgroundContainer');
        if (!backdrop || !background) throw Error('Jellyfin did not mount both native backdrop layers');
        const withBackdrop = background.classList.contains('withBackdrop');
        const sample = () => {
            const style = getComputedStyle(background);
            return { backdropDisplay: getComputedStyle(backdrop).display, backdropWidth: backdrop.getBoundingClientRect().width,
                backgroundWidth: background.getBoundingClientRect().width, fill: style.backgroundColor, opacity: Number(style.opacity) };
        };
        const original = sample();
        let witness;
        try {
            // Home can clear this native class. Check the live wrapper with both cascade states.
            background.classList.add('withBackdrop');
            witness = sample();
        } finally { background.classList.toggle('withBackdrop', withBackdrop); }
        return { mounted: html.classList.contains('mqh-home'), withBackdrop, backdropHidden: backdrop.classList.contains('hide'),
            viewportWidth: innerWidth, activeWidth: node.getBoundingClientRect().width,
            mountedLayout: node.matches('.mqh-root') ? {
                rootDisplay: getComputedStyle(node).display,
                tabDisplay: getComputedStyle(node.parentElement).display,
                inset: Number.parseFloat(getComputedStyle(node).marginBlockStart),
                rootOffset: node.getBoundingClientRect().top - node.parentElement.getBoundingClientRect().top,
                nativeSections: [...node.parentElement.children].filter(child => child.matches('.sections, .homeSectionsContainer'))
                    .map(child => getComputedStyle(child).display),
            } : null,
            token: getComputedStyle(background).getPropertyValue('--mq-bg-rgb').trim(), original, witness, restored: sample() };
    });
    const { original, witness, restored } = proof;
    if (proof.mounted !== mounted || proof.activeWidth <= 0 || Math.abs(original.backgroundWidth - proof.viewportWidth) > 1 ||
        witness.backgroundWidth !== original.backgroundWidth || JSON.stringify(restored) !== JSON.stringify(original)) {
        throw Error('Native backdrop scope or bounds changed: ' + JSON.stringify(proof));
    }
    if (mounted) {
        const layout = proof.mountedLayout;
        if (!layout || layout.rootDisplay !== 'block' || layout.tabDisplay !== 'flow-root' ||
            !Number.isFinite(layout.inset) || Math.abs(layout.rootOffset - layout.inset) > 1 ||
            !layout.nativeSections.length || layout.nativeSections.some(section => section !== 'none')) {
            throw Error('Mounted Home inset or native section visibility changed: ' + JSON.stringify(layout));
        }
        const fill = proof.token ? 'rgb(' + proof.token.split(/\s+/).join(', ') + ')' : 'rgba(0, 0, 0, 0)';
        if (witness.backdropDisplay !== 'none' || witness.backdropWidth !== 0 || witness.fill !== fill || witness.opacity !== 1 ||
            JSON.stringify(witness) !== JSON.stringify(original)) throw Error('Mounted Home backdrop changed: ' + JSON.stringify(proof));
    } else {
        const display = proof.backdropHidden ? 'none' : 'block';
        const dim = !home && device === 'desktop' && look ? 0 : 0.86;
        if (witness.backdropDisplay !== display || (display === 'block' && witness.backdropWidth <= 0) || witness.opacity !== dim) {
            throw Error('Native backdrop outside mounted Home changed: ' + JSON.stringify(proof));
        }
    }
    return proof;
}

async function customizeTouchSizes(raw) {
    const capabilities = await raw.evaluate(() => ({ coarse: matchMedia('(hover: none), (pointer: coarse), (any-pointer: coarse)').matches,
        touchPoints: navigator.maxTouchPoints }));
    if (!capabilities.coarse || !capabilities.touchPoints) throw Error('Customize size probe requires a touch browser');
    await raw.locator('.mqx-hbtn:visible').first().tap();
    const panel = raw.locator('.mqx-panel');
    await panel.waitFor({ state: 'visible' });
    const targets = await panel.evaluate(async node => {
        await Promise.allSettled(node.getAnimations().map(animation => animation.finished));
        return ['.mqx-x', '.mqx-done'].map(selector => {
            const target = node.querySelector(selector), { width, height, left, top } = target.getBoundingClientRect();
            const hit = document.elementFromPoint(left + width / 2, top + height / 2);
            const { minBlockSize, minInlineSize } = getComputedStyle(target);
            return { width, height, hit: target.contains(hit), minBlockSize, minInlineSize };
        });
    });
    if (targets.some(target => !target.hit || target.height <= 0 || target.width <= 0)) throw Error('A real Customize touch target is clipped');
    const disclosures = [];
    for (const heading of await panel.locator('.mqx-sec-head').all()) {
        const read = () => heading.locator('.mqx-sec-caret svg').evaluate(async node => {
            await Promise.allSettled(node.getAnimations().map(animation => animation.finished));
            return getComputedStyle(node).transform;
        });
        const expanded = await heading.getAttribute('aria-expanded') === 'true';
        const initial = await read();
        if (!expanded) await heading.tap();
        const opened = await read(), rotated = 'matrix(-1, 0, 0, -1, 0, 0)';
        if (initial !== (expanded ? rotated : 'none') || opened !== rotated) {
            throw Error('Native Customize caret does not follow the disclosure state');
        }
        disclosures.push({ expanded, initial, opened });
    }
    const body = panel.locator('.mqx-body');
    const layout = () => body.evaluate(node => {
        const shell = node.closest('.mqx-panel'), { width, height } = shell.getBoundingClientRect();
        const { maxBlockSize } = getComputedStyle(shell), { overflowX, overflowY, minBlockSize } = getComputedStyle(node);
        const grip = getComputedStyle(shell, '::before');
        return { width, height, maxBlockSize, minBlockSize, overflowX, overflowY,
            grip: [grip.width, grip.height, grip.marginTop],
            bodyHeight: node.clientHeight, canScroll: node.scrollHeight > node.clientHeight, inlineFit: node.scrollWidth === node.clientWidth,
            bodyY: node.scrollTop, pageY: scrollY, head: shell.querySelector('.mqx-head').getBoundingClientRect().top,
            foot: shell.querySelector('.mqx-foot').getBoundingClientRect().top };
    });
    await body.evaluate(node => { node.scrollTop = 0; });
    const before = await layout();
    if (!before.canScroll || !before.inlineFit || before.overflowX !== 'auto' || before.overflowY !== 'auto') {
        throw Error('The real Customize panel does not confine scrolling to its body: ' + JSON.stringify(before));
    }
    await body.hover();
    await raw.mouse.wheel(0, 120);
    await raw.waitForFunction(() => document.querySelector('.mqx-panel .mqx-body')?.scrollTop > 0);
    const after = await layout();
    if (after.pageY !== before.pageY || after.head !== before.head || after.foot !== before.foot) {
        throw Error('Scrolling the Customize panel moved the page, header or footer');
    }
    await panel.locator('.mqx-x').tap();
    await panel.waitFor({ state: 'hidden' });
    return { capabilities, targets, panel: before, scrolled: after.bodyY, disclosures };
}

async function customizeSaveFocus(raw, base, api) {
    const assert = require('node:assert/strict');
    const endpoint = new URL('DisplayPreferences/velvetfin', base.endsWith('/') ? base : base + '/');
    const preferences = '/DisplayPreferences/velvetfin?userId={uid}&client=velvetfin';
    const before = (await api(preferences))?.CustomPrefs;
    assert(before && typeof before === 'object', 'Native preferences are required');
    const matches = url => url.origin === endpoint.origin && url.pathname === endpoint.pathname;
    let requests = 0, release;
    const held = new Promise(resolve => { release = resolve; });
    const fail = async route => {
        if (route.request().method() !== 'POST') return route.fallback();
        requests++;
        await held;
        return route.fulfill({ status: 503, contentType: 'application/json', body: '{}' });
    };
    await raw.route(matches, fail);
    const opener = raw.locator('.mqx-hbtn:visible').first();
    const panel = raw.locator('.mqx-panel');
    const done = panel.locator('.mqx-done');
    const alert = panel.locator('.mqx-service-save-error');
    const close = panel.locator('.mqx-service-pending-close');
    const focused = async (target, label) => assert(await target.evaluate(node => node === document.activeElement), label);
    const tab = async (key, target, label) => {
        await raw.keyboard.press(key);
        await focused(target, label);
    };
    try {
        await opener.focus();
        await raw.keyboard.press('Enter');
        const featured = panel.getByRole('combobox', { name: 'Featured titles', exact: true });
        await featured.focus();
        const previous = await featured.inputValue();
        await raw.keyboard.press('End');
        if (await featured.inputValue() === previous) await raw.keyboard.press('Home');
        assert.notEqual(await featured.inputValue(), previous, 'The keyboard must change a real preference');
        await done.focus();
        await raw.keyboard.press('Enter');
        await panel.getByText('Saving settings…', { exact: true }).waitFor({ state: 'visible' });
        await focused(alert, 'The saving alert must receive focus before Done is disabled');
        await tab('Tab', alert, 'Tab must stay on the saving alert');
        await tab('Shift+Tab', alert, 'Shift+Tab must stay on the saving alert');
        await close.waitFor({ state: 'visible', timeout: 22000 });
        assert.equal(requests, 1, 'One preference POST must be held');
        assert.match(await alert.textContent(), /Saving is taking longer/);
        await tab('Tab', close, 'Tab must reach the pending Close control');
        await tab('Tab', close, 'Tab must wrap to the only enabled control');
        await tab('Shift+Tab', close, 'Shift+Tab must wrap to the only enabled control');
        const rejected = raw.waitForResponse(response => matches(new URL(response.url())) && response.request().method() === 'POST');
        release();
        assert.equal((await rejected).status(), 503);
        await panel.getByText(/^Settings could not be saved/).waitFor({ state: 'visible' });
        await focused(alert, 'The failure alert must receive focus when pending Close disappears');
        assert(await done.isEnabled(), 'Done must be enabled for retry');
        const headerClose = panel.locator('.mqx-x');
        await tab('Tab', done, 'Tab from the failure alert must reach Done');
        await tab('Tab', headerClose, 'Tab from Done must wrap to header Close');
        await tab('Shift+Tab', done, 'Shift+Tab from header Close must wrap to Done');
        assert.deepEqual((await api(preferences))?.CustomPrefs, before, 'The failed POST must leave saved preferences intact');
        await raw.keyboard.press('Escape');
        await panel.waitFor({ state: 'hidden' });
        await focused(opener, 'Escape must restore focus to Customize');
        return { passed: true, requests, status: 503, pendingTabChecks: 5, failureTabChecks: 3 };
    } finally {
        release();
        await raw.unroute(matches, fail);
    }
}

async function idleCardLabels(card) {
    const proof = await card.evaluate(node => {
        const root = document.documentElement, token = '--mq-card-titles-idle';
        const previous = root.style.getPropertyValue(token), priority = root.style.getPropertyPriority(token);
        const labels = [...node.querySelectorAll('.cardBox:not(.visualCardBox) > :is(.cardText, .cardFooter)')]
            .filter(label => label.textContent.trim() && label.getBoundingClientRect().width > 0);
        const styles = labels.map(label => label.style.cssText);
        const read = () => labels.map(label => {
            const style = getComputedStyle(label);
            return { opacity: Number(style.opacity), color: style.color };
        });
        const before = read();
        let inheritedOff, restored;
        try {
            for (const label of labels) label.style.setProperty('transition', 'none', 'important');
            root.style.setProperty(token, '0');
            inheritedOff = read();
        } finally {
            root.style.setProperty(token, previous, priority);
            restored = read();
            labels.forEach((label, index) => { label.style.cssText = styles[index]; });
        }
        return { itemId: node.dataset.id, idle: !node.matches('.card-hoverable:hover, :focus-visible'), before, inheritedOff, restored };
    });
    if (!proof.itemId || !proof.idle || !proof.before.length || proof.before.some(label => label.opacity !== 1) ||
        JSON.stringify(proof.inheritedOff) !== JSON.stringify(proof.before) || JSON.stringify(proof.restored) !== JSON.stringify(proof.before)) {
        throw Error('Native card labels must stay visible at idle: ' + JSON.stringify(proof));
    }
    return proof;
}

async function libraryOverlay(raw) {
    const card = raw.locator('.mqh-library-page:not(.hide) .card[data-type="Movie"][data-id]:visible')
        .filter({ has: raw.locator('.cardOverlayContainer .cardOverlayFab-primary') }).first();
    const title = card.locator('.cardText a[href*="/details?"]:visible').first();
    const overlay = card.locator('.cardOverlayContainer').first(), play = overlay.locator('.cardOverlayFab-primary');
    const position = await raw.evaluate(() => [scrollX, scrollY]);
    const motion = await raw.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches ? 'reduce' : 'no-preference');
    const read = () => play.evaluate(async button => {
        const overlay = button.closest('.cardOverlayContainer'), card = overlay.closest('.card');
        const artwork = overlay.closest('.cardScalable');
        if (!artwork) throw Error('The native Library artwork wrapper did not render');
        await Promise.all(artwork.getAnimations().filter(animation => animation.transitionProperty === 'transform')
            .map(animation => animation.finished));
        const style = getComputedStyle(overlay), rect = button.getBoundingClientRect();
        const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
        const art = hit?.closest('.cardImageContainer'), menu = card.querySelector('.btnCardOptions');
        const artTransform = getComputedStyle(artwork).transform;
        return { itemId: card.dataset.id, hovered: card.matches(':hover'), focused: document.activeElement === button,
            opacity: Number(style.opacity), overlayPointer: style.pointerEvents, playPointer: getComputedStyle(button).pointerEvents,
            artTransform, artScale: new DOMMatrixReadOnly(artTransform).a,
            playHit: button.contains(hit), artHit: !!art && card.contains(art), preview: !!document.querySelector('.mqh-pop--library'),
            menu: menu ? [Number(getComputedStyle(menu).opacity), getComputedStyle(menu).pointerEvents] : null };
    });
    try {
        await raw.emulateMedia({ reducedMotion: 'no-preference' });
        await raw.mouse.move(-1, -1);
        const idleLabels = await idleCardLabels(card);
        await title.hover({ timeout: 15000 });
        const hidden = await read();
        await raw.keyboard.press('Shift');
        await play.focus({ timeout: 5000 });
        const active = await overlay.elementHandle();
        try {
            await raw.waitForFunction(node => getComputedStyle(node).opacity === '1', active, { timeout: 5000 });
        } finally { await active.dispose(); }
        return { idleLabels, hidden, focused: await read() };
    } finally {
        await raw.emulateMedia({ reducedMotion: motion });
        await raw.evaluate(() => document.activeElement?.closest('.mqh-library-page .cardOverlayFab-primary')?.blur());
        await raw.mouse.move(0, 0);
        await raw.evaluate(([left, top]) => window.scrollTo({ left, top, behavior: 'instant' }), position);
    }
}

async function libraryRadioFocus(raw, lookOn) {
    const route = raw.url();
    const opener = raw.locator('.libraryPage:not(.hide) .btnSort:visible').first();
    const dialogs = raw.locator('.dialog:visible').filter({ has: raw.locator('input[name="SortBy"]') });
    const dialog = dialogs.last();
    await opener.focus({ timeout: 10000 });
    if (!await opener.evaluate(node => document.activeElement === node)) throw Error('Native Sort button could not receive focus');
    await raw.keyboard.press('Space');
    try {
        const radios = dialog.locator('input[name="SortBy"].mdl-radio__button');
        await radios.first().waitFor({ state: 'attached', timeout: 10000 });
        const selection = () => radios.evaluateAll(nodes => nodes.filter(node => node.checked).map(node => node.value));
        const before = await selection();
        const active = dialog.locator('input[name="SortBy"].mdl-radio__button:focus');
        for (let attempt = 0; attempt < 12; attempt++) {
            await raw.keyboard.press('Tab');
            if (await active.count()) break;
        }
        const facts = await active.evaluate(async node => {
            const label = node.closest('.mdl-radio');
            const circle = label?.querySelector('.mdl-radio__focus-circle');
            if (!circle) throw Error('Native Sort focus circle did not render');
            await Promise.all(circle.getAnimations().map(animation => animation.finished));
            const style = getComputedStyle(circle);
            return { focused: document.activeElement === node, focusVisible: node.matches(':focus-visible'),
                focusEnabled: label.classList.contains('show-focus'), color: style.backgroundColor,
                accent: style.getPropertyValue('--mq-accent-text-rgb').trim(), scale: new DOMMatrixReadOnly(style.transform).m11 };
        }, undefined, { timeout: 5000 });
        const after = await selection();
        const expected = lookOn ? 'rgb(' + facts.accent.split(/\s+/).join(', ') + ')' : 'rgb(0, 164, 220)';
        if (!facts.focused || !facts.focusVisible || !facts.focusEnabled || facts.color !== expected || facts.scale !== 1.75 ||
            before.length !== 1 || before[0] !== after[0] || after.length !== 1) {
            throw Error('Native Sort focus color, scale or selected order changed: ' + JSON.stringify({ ...facts, before, after, expected }));
        }
        return { ...facts, selected: before[0] };
    } finally {
        if (await dialogs.count()) {
            await raw.evaluate(() => window.history.back());
            await dialogs.first().waitFor({ state: 'hidden', timeout: 10000 });
            if (raw.url() !== route) throw Error('Closing native Sort left the original library route');
        }
    }
}

async function forcedPreviewFocus(raw, out) {
    const card = raw.locator('.libraryPage:not(.hide) .card[data-type="Movie"][data-id]:visible').first();
    await raw.emulateMedia({ forcedColors: 'active', reducedMotion: 'reduce' });
    try {
        const id = await card.getAttribute('data-id');
        if (!id) throw Error('Forced-colors preview needs a native movie card');
        // The native Play overlay can be the hit target inside the same card.
        await card.hover({ timeout: 12000 });
        const preview = raw.locator('.mqh-pop--library:not(.is-leaving)[data-id=' + JSON.stringify(id) + ']');
        const artwork = preview.locator('.mqh-pop-art');
        await artwork.waitFor({ state: 'visible', timeout: 12000 });
        // A trusted keyboard event sets the focus-visible modality for the popup link.
        await raw.keyboard.press('Shift');
        await artwork.focus();
        const facts = await artwork.evaluate(link => {
            const clip = link.closest('.mqh-pop'), panel = clip.getBoundingClientRect(), box = link.getBoundingClientRect();
            const style = getComputedStyle(link), reference = document.createElement('span');
            reference.style.color = 'Highlight';
            document.body.append(reference);
            const highlight = getComputedStyle(reference).color;
            reference.remove();
            const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
            return { active: matchMedia('(forced-colors: active)').matches, focus: link === document.activeElement && link.matches(':focus-visible'),
                color: style.outlineColor, highlight, style: style.outlineStyle, width: parseFloat(style.outlineWidth),
                offset: parseFloat(style.outlineOffset), clip: getComputedStyle(clip).overflow, topGap: box.top - panel.top,
                hit: link.contains(hit) };
        });
        await preview.screenshot({ path: path.join(out, 'forced-library-preview-focus.png'), animations: 'disabled' });
        return facts;
    } finally {
        await raw.mouse.move(-1, -1);
        await raw.emulateMedia({ forcedColors: 'none', reducedMotion: 'no-preference' });
    }
}

async function pluginSearch(raw) {
    const page = raw.locator('#pluginsPage:visible');
    const input = page.locator('input.MuiInputBase-input[placeholder]');
    const facts = await input.evaluate(node => {
        const icon = node.closest('.MuiInputBase-root').previousElementSibling?.querySelector('svg');
        const glyph = icon?.getBoundingClientRect(), field = node.getBoundingClientRect(), style = getComputedStyle(node);
        if (!glyph?.width || !node.placeholder || !field.width) throw Error('Native Plugins search fixture is incomplete');
        const left = field.left + parseFloat(style.borderLeftWidth) + parseFloat(style.paddingLeft);
        const right = field.right - parseFloat(style.borderRightWidth) - parseFloat(style.paddingRight);
        const gap = style.direction === 'rtl' ? glyph.left - right : left - glyph.right;
        return { gap, width: field.width, textWidth: right - left, direction: style.direction };
    });
    if (facts.gap < 1) throw Error('Native Plugins search icon overlaps its text area: ' + facts.gap);
    const cards = '#pluginsPage .MuiCard-root', title = 'MusicBrainz';
    const count = await raw.locator(cards).count();
    if (count < 2) throw Error('Native Plugins search needs multiple installed plugins');
    try {
        await input.fill(title);
        await raw.waitForFunction(({ cards, title }) => {
            const matches = document.querySelectorAll(cards);
            return matches.length === 1 && matches[0].textContent.includes(title);
        }, { cards, title }, { timeout: 5000 });
    } finally {
        await input.fill('');
        await input.blur();
    }
    await raw.waitForFunction(({ cards, count }) => document.querySelectorAll(cards).length === count, { cards, count }, { timeout: 5000 });
    return { ...facts, cards: count, filtered: true, restored: true };
}

async function guideProvider(raw, address, show) {
    // The native provider requests its country list on entry. In the offline
    // rig it can fail: audit the actual form after acknowledging that alert.
    const alreadyLoaded = await raw.evaluate(target => location.hash === target && !!document.querySelector('#liveTvGuideProviderPage:not(.hide) .formLogin .txtUser'), address);
    let countryStatus = null;
    if (!alreadyLoaded) {
        const lookup = raw.waitForResponse(response => response.url().split('?')[0].endsWith('/LiveTv/ListingProviders/SchedulesDirect/Countries'), { timeout: 20000 });
        lookup.catch(() => {});
        await raw.evaluate(target => { location.hash = target; }, address);
        countryStatus = (await lookup).status();
    }
    const dismissedLookupError = countryStatus !== null && countryStatus >= 400;
    if (dismissedLookupError) {
        const alert = raw.locator('.dialogContainer .dialog:visible');
        await alert.waitFor({ state: 'visible', timeout: 15000 });
        if (await alert.locator('button').count() !== 1) throw Error('Unexpected native guide lookup dialog actions');
        await alert.locator('button').click();
        await alert.waitFor({ state: 'hidden', timeout: 15000 });
    }
    const form = raw.locator('#liveTvGuideProviderPage .formLogin');
    await form.locator('.txtUser').waitFor({ state: 'visible', timeout: 15000 });
    const facts = await form.evaluate(node => {
        const details = input => ({ type: input.type, tabIndex: input.tabIndex, disabled: input.disabled, hidden: !!input.closest('[aria-hidden="true"]') });
        return { decoys: [...node.querySelectorAll('[name="fakeusernameremembered"], [name="fakepasswordremembered"]')].map(details),
            loginFields: [...node.querySelectorAll('.txtUser, .txtPass')].map(details) };
    });
    if (facts.decoys.length !== 2 || facts.loginFields.length !== 2 || facts.loginFields.some(input => input.hidden || input.disabled)) throw Error('Native guide login fields are missing or inaccessible');
    await show();
    return { countryStatus, dismissedLookupError, ...facts };
}

async function photoViewer(raw, id, show) {
    const card = raw.locator('.card[data-id=' + JSON.stringify(id) + ']:visible');
    const dialog = raw.locator('.slideshowDialog:visible');
    const facts = {};
    const reveal = async () => { await raw.mouse.move(50, 50); await raw.mouse.move(90, 90, { steps: 3 }); };
    await card.hover({ timeout: 15000 });
    const play = card.locator('.cardOverlayContainer[data-action="play"]:visible');
    await (await play.count() ? play : card.locator('.cardImageContainer')).click({ timeout: 15000 });
    try {
        await dialog.waitFor({ state: 'visible', timeout: 15000 });
        const active = dialog.locator('.swiper-slide-active');
        const loaded = async () => {
            await active.locator('img').evaluate(image => image.decode());
            const image = await active.locator('img').evaluate(image => ({ width: image.naturalWidth, height: image.naturalHeight, alt: image.getAttribute('alt') }));
            if (!image.width || !image.height) throw Error('Native photo failed to decode');
            return { id: await active.getAttribute('data-itemid'), ...image };
        };
        facts.first = await loaded();
        if (facts.first.id !== id) throw Error('Native photo viewer opened the wrong item');
        if (await dialog.locator('.swiper-slide').count() < 2) throw Error('Native photo comparison needs two photos');
        await reveal();
        await show();
        await reveal();
        await dialog.locator('.btnSlideshowNext').click({ timeout: 5000 });
        facts.next = await loaded();
        if (!facts.next.id || facts.next.id === id) throw Error('Native Next photo did not change the image');
        await reveal();
        await dialog.locator('.btnSlideshowPrevious').click({ timeout: 5000 });
        facts.previous = await loaded();
        if (facts.previous.id !== id) throw Error('Native Previous photo did not restore the image');
    } finally {
        if (await dialog.count()) { await reveal(); await dialog.locator('.btnSlideshowExit').click({ timeout: 5000 }); }
        await dialog.waitFor({ state: 'hidden', timeout: 5000 });
    }
    facts.returned = await card.isVisible();
    if (!facts.returned) throw Error('Native photo exit did not return to its album');
    return facts;
}

async function audioPlayback(raw, route, show) {
    const queue = raw.locator('#nowPlayingPage:not(.hide)'), facts = {};
    await raw.locator('#itemDetailPage:not(.hide) .btnPlay').first().click({ timeout: 15000 });
    try {
        await raw.waitForFunction(() => [...document.querySelectorAll('audio')].some(audio => audio.currentTime > 0 && !audio.paused), null, { timeout: 60000 });
        await raw.evaluate(() => { location.hash = '#/queue'; });
        await queue.waitFor({ state: 'visible', timeout: 15000 });
        await queue.locator('.btnPlayPause').click({ timeout: 5000 });
        await raw.waitForFunction(() => document.querySelector('audio')?.paused, null, { timeout: 5000 });
        facts.firstTitle = (await queue.locator('.nowPlayingSongName').innerText()).trim();
        if (!facts.firstTitle) throw Error('Native audio queue has no playing title');
        const source = await raw.locator('audio').evaluate(audio => audio.currentSrc);
        facts.paused = true;
        if (route === '#/lyrics') {
            const lyrics = queue.locator('.btnLyrics:visible');
            if (await lyrics.count()) await lyrics.click();
            else { await queue.locator('.btnToggleContextMenu').click(); await nativeAction(raw, 'lyrics').click({ timeout: 5000 }); }
            await raw.waitForFunction(() => document.querySelector('#lyricPage:not(.hide) .lyricsContainer')?.textContent.includes('Fixture lyric'), null, { timeout: 15000 });
            facts.localLyrics = true;
        }
        await show();
        if (route === '#/lyrics') { await raw.goBack(); await queue.waitFor({ state: 'visible', timeout: 10000 }); }
        const before = await raw.locator('audio').evaluate(audio => audio.currentTime);
        await queue.locator('.btnPlayPause').click();
        await raw.waitForFunction(before => { const audio = document.querySelector('audio'); return audio && !audio.paused && audio.currentTime > before + .1; }, before, { timeout: 5000 });
        facts.resumed = true;
        await queue.locator('.btnPlayPause').click();
        await raw.waitForFunction(() => document.querySelector('audio')?.paused, null, { timeout: 5000 });
        const slider = queue.locator('.nowPlayingPositionSlider'), box = await slider.boundingBox();
        if (!box) throw Error('Native audio seek slider is hidden');
        await slider.click({ position: { x: box.width * .5, y: box.height * .5 } });
        await raw.waitForFunction(() => { const audio = document.querySelector('audio'); return audio && audio.currentTime > audio.duration * .4 && audio.currentTime < audio.duration * .6; }, null, { timeout: 10000 });
        facts.seeked = true;
        await queue.locator('.btnNextTrack').click();
        await raw.waitForFunction(([source, title]) => { const audio = document.querySelector('audio'); return audio && audio.currentSrc && audio.currentSrc !== source && audio.currentTime > 0 && document.querySelector('#nowPlayingPage .nowPlayingSongName')?.textContent.trim() !== title; }, [source, facts.firstTitle], { timeout: 15000 });
        facts.nextTitle = (await queue.locator('.nowPlayingSongName').innerText()).trim();
        facts.changedSource = true;
    } finally {
        if (await raw.locator('audio').evaluateAll(nodes => nodes.some(audio => audio.readyState > 0 || audio.getAttribute('src')))) {
            await raw.evaluate(() => { location.hash = '#/queue'; });
            await queue.waitFor({ state: 'visible', timeout: 10000 });
            const stop = queue.locator('.btnStop:visible');
            if (await stop.count()) await stop.click();
            else { await queue.locator('.btnToggleContextMenu').click(); await nativeAction(raw, 'stopPlayback').click({ timeout: 5000 }); }
            await raw.waitForFunction(() => ![...document.querySelectorAll('audio')].some(audio => !audio.paused || audio.readyState > 0 || audio.getAttribute('src') || audio.querySelector('source[src]:not([src=""])')), null, { timeout: 10000 });
            facts.stopped = true;
        }
    }
    return facts;
}

async function bookReader(raw, contents, show) {
    const reader = raw.locator('#bookPlayer:visible'), toc = raw.locator('#dialogToc:visible'), facts = {};
    const reveal = async () => { await raw.mouse.move(50, 50); await raw.mouse.move(90, 90, { steps: 3 }); };
    const action = icon => reader.locator('#bookOsdMount button:has(.' + icon + ')');
    const font = () => raw.locator('#bookPlayerContainer iframe').first().evaluate(frame => parseFloat(frame.contentWindow.getComputedStyle(frame.contentDocument.querySelector('p')).fontSize));
    await raw.locator('#itemDetailPage:not(.hide) .btnPlay').first().click({ timeout: 15000 });
    try {
        await reader.waitFor({ state: 'visible', timeout: 15000 });
        await raw.waitForFunction(() => [...document.querySelectorAll('#bookPlayerContainer iframe')].some(frame => frame.contentDocument?.body?.textContent.includes('This local chapter verifies the native book reader.') && frame.getBoundingClientRect().width > 0 && (!frame.closest('.epub-container') || getComputedStyle(frame.closest('.epub-container')).opacity !== '0')), null, { timeout: 30000 });
        facts.rendered = true;
        const before = await font();
        await reveal(); await action('text_increase').click({ timeout: 5000 });
        await raw.waitForFunction(before => { const frame = document.querySelector('#bookPlayerContainer iframe'), paragraph = frame?.contentDocument?.querySelector('p'); return paragraph && parseFloat(frame.contentWindow.getComputedStyle(paragraph).fontSize) > before; }, before, { timeout: 5000 });
        facts.larger = true;
        await reveal(); await action('text_decrease').click({ timeout: 5000 });
        await raw.waitForFunction(before => { const frame = document.querySelector('#bookPlayerContainer iframe'), paragraph = frame?.contentDocument?.querySelector('p'); return paragraph && Math.abs(parseFloat(frame.contentWindow.getComputedStyle(paragraph).fontSize) - before) < .1; }, before, { timeout: 5000 });
        facts.restored = true;
        await reveal();
        if (!contents) await show();
        await reveal(); await action('toc').click({ timeout: 5000 });
        await toc.waitFor({ state: 'visible', timeout: 5000 });
        if (contents) await show();
        await toc.locator('a').filter({ hasText: 'Fixture Book' }).click({ timeout: 5000 });
        await toc.waitFor({ state: 'hidden', timeout: 5000 });
        await raw.frameLocator('#bookPlayerContainer iframe').first().locator('p').filter({ hasText: 'This local chapter verifies the native book reader.' }).waitFor({ state: 'visible', timeout: 5000 });
        facts.chapterOpened = true;
        await reveal(); await action('toc').click({ timeout: 5000 });
        await toc.locator('.btnBookplayerTocClose').click({ timeout: 5000 });
        await toc.waitFor({ state: 'hidden', timeout: 5000 });
        facts.contentsClosed = true;
    } finally {
        if (await toc.count()) await toc.locator('.btnBookplayerTocClose').click({ timeout: 5000 });
        if (await reader.count()) { await reveal(); await action('arrow_back').click({ timeout: 5000 }); }
        await raw.locator('#bookPlayer').waitFor({ state: 'hidden', timeout: 5000 });
    }
    facts.returned = await raw.locator('#itemDetailPage:not(.hide)').isVisible();
    if (!facts.returned) throw Error('Native book exit did not return to Details');
    return facts;
}

async function libraryBannerPadder(raw) {
    const library = raw.locator('#moviesPage:not(.hide)');
    const first = library.locator('.card[data-type="Movie"][data-id]:visible').first();
    const itemId = await first.getAttribute('data-id', { timeout: 15000 });
    if (!itemId) throw Error('Native Movies view has no visible item');
    const views = raw.locator('button.actionSheetMenuItem[data-id]:visible');
    async function selectedView() {
        if (!await views.first().isVisible()) await library.locator('.btnSelectView:visible').first().click();
        const current = views.filter({ has: raw.locator('.actionsheetMenuItemIcon.check:visible') });
        await current.waitFor({ state: 'visible', timeout: 10000 });
        const id = await current.getAttribute('data-id');
        if (!id) throw Error('Native Movies menu has no selected View');
        return id;
    }
    async function chooseView(id) {
        await views.and(raw.locator('button[data-id=' + JSON.stringify(id) + ']')).click();
        await views.first().waitFor({ state: 'hidden', timeout: 10000 });
    }
    const original = await selectedView();
    const originalSize = await raw.evaluate(() => window.Velvetfin.prefs.values.cardSizes?.library || 'medium');
    async function setCardSize(size) {
        await raw.evaluate(library => window.Velvetfin.prefs.save({ cardSizes: { library } }), size);
        await raw.waitForFunction(expected => (document.documentElement.dataset.mqSizeLibrary || 'medium') === expected,
            size, { timeout: 10000 });
    }
    try {
        await chooseView('Banner');
        const padder = library.locator('.bannerCard[data-id=' + JSON.stringify(itemId) + '] .cardPadder-banner:visible');
        await padder.waitFor({ state: 'visible', timeout: 15000 });
        const sample = () => padder.evaluate(node => {
            const { width } = node.getBoundingClientRect();
            const padding = parseFloat(getComputedStyle(node).paddingBottom);
            const card = node.closest('.card'), grid = card.parentElement, style = getComputedStyle(grid);
            const gridContent = grid.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
            const columns = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--mq-library-columns')) || 0;
            return { itemId: card.dataset.id, width, ratio: padding / width, cardWidth: card.getBoundingClientRect().width,
                gridContent, columns, inlineWidth: card.style.width, wrapped: grid.matches('.vertical-wrap'),
                inlinePadding: node.style.paddingBottom, enhanced: !!node.closest('.mqh-library-page') };
        });
        await setCardSize('medium');
        const medium = await sample();
        await setCardSize('small');
        return { ...medium, small: await sample() };
    } finally {
        await setCardSize(originalSize);
        await selectedView();
        await chooseView(original);
        const restored = await selectedView();
        await chooseView(restored);
        if (restored !== original) throw Error('Native Movies View choice was not restored');
    }
}

async function cardBackgroundFit(card) {
    return card.evaluate(async node => {
        const deadline = performance.now() + 5000;
        const containers = () => [...node.querySelectorAll('.cardImageContainer, .listItemImage')];
        const painted = () => containers().find(art => art.style.backgroundImage.startsWith('url('));
        const loaded = () => containers().flatMap(art => [...art.querySelectorAll('img')]).filter(image => {
            const rect = image.getBoundingClientRect(), style = getComputedStyle(image);
            return image.complete && image.naturalWidth > 0 && image.naturalHeight > 0 && rect.width > 0 && rect.height > 0 &&
                style.display !== 'none' && style.visibility !== 'hidden' && Number(style.opacity) > 0;
        });
        let art = painted(), images = loaded();
        while (!art && !images.length && node.isConnected && performance.now() < deadline) {
            await new Promise(resolve => setTimeout(resolve, 50));
            art = painted();
            images = loaded();
        }
        if (!art && !images.length) throw Error('Native artwork never painted a background or loaded image');
        const theme = document.getElementById('velvetfin-theme');
        const fadeRule = theme?.sheet && [...theme.sheet.cssRules].find(rule =>
            rule.selectorText === '.mqh-library-page .cardImageContainer:is(.lazy-image-fadein, .lazy-image-fadein-fast)');
        const duration = fadeRule?.style.getPropertyValue('animation-duration');
        const delay = fadeRule?.style.getPropertyValue('animation-delay');
        const style = art && getComputedStyle(art);
        const canvas = art?.previousElementSibling;
        const padder = art?.parentElement.querySelector('.cardPadder');
        return { itemId: node.dataset.id, type: node.dataset.type, paint: art ? 'background' : 'image',
            artContain: document.documentElement.classList.contains('mqh-art-contain'),
            size: art ? getComputedStyle(art).backgroundSize : getComputedStyle(images[0]).objectFit,
            libraryOwned: !!node.closest('.mqh-library-page'),
            fade: art ? {
                className: art.classList.contains('lazy-image-fadein-fast') ? 'lazy-image-fadein-fast' :
                    art.classList.contains('lazy-image-fadein') ? 'lazy-image-fadein' : null,
                name: style.animationName, durationMs: Number.parseFloat(style.animationDuration) * 1000,
                delayMs: Number.parseFloat(style.animationDelay) * 1000, opacity: Number(style.opacity),
                inlineDuration: art.style.animationDuration,
                canvasHidden: canvas?.tagName === 'CANVAS' ? canvas.classList.contains('lazy-hidden') : null,
                padderHidden: padder ? padder.classList.contains('lazy-hidden-children') : null,
                override: fadeRule ? {
                    enabled: !theme.disabled, priority: fadeRule.style.getPropertyPriority('animation-duration'),
                    durationMs: Number.parseFloat(duration) * (duration.endsWith('ms') ? 1 : 1000),
                    delayMs: Number.parseFloat(delay) * (delay.endsWith('ms') ? 1 : 1000)
                } : null
            } : null,
            images: images.map(image => {
                const rect = image.getBoundingClientRect();
                return { className: image.className, containerClass: image.closest('.cardImageContainer, .listItemImage').className,
                    inlineFit: image.style.objectFit, fit: getComputedStyle(image).objectFit,
                    naturalWidth: image.naturalWidth, naturalHeight: image.naturalHeight, width: rect.width, height: rect.height };
            }) };
    });
}

async function detailsIntroSynopsis(raw, reference, enhanced) {
    const measured = await raw.waitForFunction(({ id, expected }) => {
        const page = document.querySelector('#itemDetailPage:not(.hide)');
        const native = page?.querySelector('.overview'), controls = page?.querySelector('.overview-controls');
        const current = new URLSearchParams(location.hash.split('?')[1] || '').get('id');
        if (current !== id || !native || !controls || native.textContent.trim() !== expected) return null;
        const copies = [...page.querySelectorAll('.mq-detail-synopsis-preview')];
        if (copies.some(copy => !copy.textContent.trim())) return null;
        const layout = node => {
            const style = getComputedStyle(node);
            return { display: style.display, visible: node.getClientRects().length > 0 && style.visibility === 'visible',
                clamp: style.webkitLineClamp, inlineDisplay: node.style.display, height: node.getBoundingClientRect().height };
        };
        const primary = page.querySelector('.detailPagePrimaryContent');
        const content = native.closest('.detailSectionContent');
        const ribbon = page.querySelector('.detailRibbon');
        if (!primary || !content || !ribbon) return null;
        const flow = getComputedStyle(primary), insets = getComputedStyle(content), ribbonStyle = getComputedStyle(ribbon);
        return { itemId: current, native: layout(native), controls: layout(controls),
            synopsis: copies.map(copy => ({ ...layout(copy), text: copy.textContent.trim() })), text: expected,
            flow: { desktop: document.documentElement.classList.contains('layout-desktop'), display: flow.display,
                after: getComputedStyle(primary, '::after').content,
                insets: [insets.paddingInlineStart, insets.paddingInlineEnd].map(Number.parseFloat),
                ribbonInsets: [ribbonStyle.paddingInlineStart, ribbonStyle.paddingInlineEnd].map(Number.parseFloat),
                available: content.parentElement.getBoundingClientRect().width } };
    }, reference, { timeout: 15000 });
    const facts = await measured.jsonValue();
    await measured.dispose();
    const [synopsis] = facts.synopsis;
    if (enhanced ? facts.native.display !== 'none' || facts.controls.display !== 'none' ||
        facts.synopsis.length !== 1 || !synopsis.visible || synopsis.text !== reference.expected || synopsis.clamp !== 'none' :
        !facts.native.visible || facts.synopsis.some(copy => copy.visible)) {
        throw Error('Native Movie synopsis or replacement display differs from its look setting');
    }
    if (facts.native.inlineDisplay || facts.controls.inlineDisplay) throw Error('Native Movie synopsis has unexpected inline display');
    const flow = facts.flow;
    const expectedFlow = flow.desktop ? flow.display === 'contents' && flow.after === 'none' && flow.ribbonInsets.every(inset => inset === 0) :
        flow.available > 0 && flow.insets.every(inset => Math.abs(inset - flow.available * 0.05) <= 0.1);
    if (enhanced ? !expectedFlow : flow.display === 'contents') throw Error('Native Details content flow differs from its look setting');
    return facts;
}

async function detailsMetadataSpacing(raw, enhanced) {
    const page = raw.locator('#itemDetailPage:not(.hide)');
    const group = page.locator('.itemDetailsGroup');
    const opener = page.getByRole('button', { name: 'Details', exact: true });
    const dialog = page.locator('.mq-detail-modal--details');
    const viewport = enhanced ? await raw.evaluate(() => ({ x: scrollX, y: scrollY, hash: location.hash })) : null;
    if (enhanced) await opener.click();
    try {
        if (enhanced) await dialog.waitFor({ state: 'visible' });
        const facts = await group.evaluate(node => {
            const style = getComputedStyle(node);
            const panel = node.closest('.mq-detail-modal--details');
            const overlay = panel?.closest('.mq-detail-overlay');
            const owner = getComputedStyle(node.closest('[id="itemDetailPage"]'));
            return { inDialog: Boolean(panel), gap: Number.parseFloat(style.marginBlockStart),
                rootEm: Number.parseFloat(getComputedStyle(document.documentElement).fontSize), em: Number.parseFloat(style.fontSize),
                contain: owner.contain, layer: owner.zIndex,
                hit: overlay ? overlay.contains(document.elementFromPoint(2, 2)) : null };
        });
        const expected = enhanced ? facts.rootEm * 0.75 : facts.em * 1.5;
        if (facts.inDialog !== enhanced || !(Math.abs(facts.gap - expected) <= 0.05)) {
            throw Error('Native Details metadata spacing changed: ' + JSON.stringify(facts));
        }
        if (enhanced ? facts.contain !== 'none' || facts.layer !== '2000' || !facts.hit : facts.layer === '2000') {
            throw Error('Native Details dialog stacking changed: ' + JSON.stringify(facts));
        }
        return facts;
    } finally {
        if (enhanced) {
            await raw.keyboard.press('Escape');
            await dialog.waitFor({ state: 'hidden' });
            await raw.waitForFunction(hash => location.hash === hash && !history.state?.velvetfinPanel, viewport.hash);
            await raw.evaluate(({ x, y }) => window.scrollTo({ left: x, top: y, behavior: 'instant' }), viewport);
        }
    }
}

function detailsScrollerFrame(frame) {
    const grid = frame.matches('.itemsContainer') ? frame : frame.querySelector('.itemsContainer');
    const section = frame.closest('.verticalSection'), heading = section?.querySelector(':scope > .sectionTitle');
    const layout = node => node ? { display: getComputedStyle(node).display, inlineDisplay: node.style.display } : null;
    const style = getComputedStyle(frame), { width, height } = frame.getBoundingClientRect();
    const contentWidth = width - [style.paddingLeft, style.paddingRight, style.borderLeftWidth, style.borderRightWidth]
        .reduce((total, length) => total + Number.parseFloat(length), 0);
    return { itemId: grid?.querySelector('.card[data-id]')?.dataset.id, width, height,
        contentHeight: grid?.getBoundingClientRect().height, nativeScroll: frame.classList.contains('scrollX'),
        overflow: [style.overflowX, style.overflowY], inline: [frame.style.overflowX, frame.style.overflowY, frame.style.height],
        contentWidth, distinctGrid: Boolean(grid && grid !== frame),
        grid: grid ? { ...layout(grid), width: grid.getBoundingClientRect().width, inlineWidth: grid.style.width } : null,
        heading: layout(heading), modal: Boolean(section?.closest('.mq-detail-modal-body')),
        buttons: [...section?.querySelectorAll(':scope > .emby-scrollbuttons') || []].map(node => ({ ...layout(node), count: node.querySelectorAll('button').length })) };
}

function assertDetailsScroller(frame, enhanced, desktop) {
    if (!frame?.itemId || frame.width <= 0 || frame.height <= 0 || !(frame.contentHeight > 0) || frame.inline.some(Boolean) ||
        (enhanced && (frame.overflow.some(value => value !== 'visible') || frame.height + 0.5 < frame.contentHeight))) {
        throw Error('Native Details scroller dimensions or overflow changed');
    }
    if (!frame.distinctGrid || !frame.grid || frame.grid.inlineWidth || frame.grid.width <= 0 ||
        !frame.heading || frame.heading.inlineDisplay || frame.heading.display !== (frame.modal ? 'none' : 'block') ||
        (desktop && frame.buttons.length !== 1) ||
        frame.buttons.some(buttons => buttons.count !== 2 || buttons.inlineDisplay || buttons.display !== (enhanced ? 'none' : 'flex')) ||
        (enhanced && (frame.grid.display !== 'grid' || Math.abs(frame.grid.width - frame.contentWidth) > 0.1))) {
        throw Error('Native Details gallery width, heading or scroll buttons changed: ' + JSON.stringify(frame));
    }
}

async function detailsTrackControls(page, itemId, enhanced) {
    const handle = await page.raw.waitForFunction(({ itemId, enhanced }) => {
        const currentId = new URLSearchParams(location.hash.split('?')[1] || '').get('id');
        const page = document.querySelector('#itemDetailPage:not(.hide)');
        if (currentId !== itemId || !page) return null;
        const controls = ['.selectAudio', '.selectSubtitles'].map(selector => {
            const native = page.querySelector(selector), field = native?.closest('.trackSelectionFieldContainer');
            if (!field || native.options.length < 2 || field.classList.contains('mq-track-enhanced') !== enhanced) return null;
            const label = field.querySelector(':scope > .selectLabel'), arrow = field.querySelector(':scope > .selectArrowContainer');
            const custom = field.querySelector(':scope > .mq-track-control');
            if (!label || !arrow || Boolean(custom) !== enhanced) return null;
            const children = [native, label, arrow];
            const fieldStyle = getComputedStyle(field);
            return { selector, value: native.value, options: [...native.options].map(option => option.value),
                direct: children.every(node => node.parentElement === field),
                displays: children.map(node => getComputedStyle(node).display),
                inline: children.map(node => node.style.display),
                margins: [fieldStyle.marginTop, fieldStyle.marginRight, fieldStyle.marginBottom, fieldStyle.marginLeft].map(Number.parseFloat),
                custom: custom ? getComputedStyle(custom).display : null };
        });
        return controls.every(Boolean) ? controls : null;
    }, { itemId, enhanced }, { timeout: 15000 });
    const controls = await handle.jsonValue();
    await handle.dispose();
    if (controls.some(row => !row.direct || row.inline.some(Boolean) || !row.options.includes(row.value) ||
        row.margins.some(value => !Number.isFinite(value) || enhanced && value !== 0) ||
        (enhanced ? row.custom !== 'grid' || row.displays.some(display => display !== 'none') :
            row.custom !== null || row.displays.some(display => display === 'none')))) {
        throw Error('Native Episode track controls or their replacement display changed: ' + JSON.stringify(controls));
    }
    const { choose } = require(path.join(process.env.VF_E2E, 'playback.js'));
    const original = { audio: { index: Number(controls[0].value) }, subtitle: { index: Number(controls[1].value) } };
    let selection;
    try { selection = await choose(page); }
    finally { await choose(page, original); }
    if (['audio', 'subtitle'].some(kind => selection[kind].control !== (enhanced ? 'velvetfin' : 'native') ||
        selection[kind].index === original[kind].index)) throw Error('Episode track selection or native owner changed');
    return { itemId, controls, selection };
}

function modalFocusStyle(node, artwork) {
    const ring = artwork ? node.closest('.cardBox') : node;
    const style = getComputedStyle(ring), reference = document.createElement('span');
    reference.style.color = matchMedia('(forced-colors: active)').matches ? 'Highlight' : 'rgb(var(--mq-focus-rgb))';
    ring.append(reference);
    const expected = getComputedStyle(reference).color;
    reference.remove();
    return {
        focused: document.activeElement === node,
        focusVisible: node.matches(':focus-visible'),
        marked: !artwork || ring.classList.contains('mq-detail-artwork-focus'),
        color: style.outlineColor,
        expected,
        style: style.outlineStyle,
        width: parseFloat(style.outlineWidth),
        offset: parseFloat(style.outlineOffset)
    };
}

async function adminFocusControls(raw) {
    const buttons = raw.locator('button.MuiIconButton-root:visible:enabled');
    const indices = await buttons.evaluateAll(nodes => ({
        clipped: nodes.findIndex(node => node.closest('.MuiAppBar-root')),
        regular: nodes.findIndex(node => !node.closest('.MuiAppBar-root'))
    }));
    if (indices.clipped < 0 || indices.regular < 0) throw Error('Native admin focus controls are missing');
    const previous = await raw.evaluateHandle(() => document.activeElement);
    const position = await raw.evaluate(() => ({ x: scrollX, y: scrollY }));
    const results = [];
    try {
        for (const forcedColors of ['none', 'active']) {
            await raw.emulateMedia({ forcedColors });
            await raw.keyboard.press('Shift');
            for (const [kind, index] of Object.entries(indices)) {
                const button = buttons.nth(index);
                await button.focus();
                await raw.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
                const facts = await button.evaluate(modalFocusStyle, false);
                results.push({ forcedColors, kind, ...facts,
                    pass: facts.focused && facts.focusVisible && facts.style === 'solid' && facts.width === 2 &&
                        facts.offset === (kind === 'clipped' ? -2 : 2) && facts.color === facts.expected });
            }
        }
    } finally {
        await raw.emulateMedia({ forcedColors: 'none' });
        await raw.evaluate(() => document.activeElement?.blur());
        await previous.evaluate(node => node?.isConnected && node.focus());
        await previous.dispose();
        await raw.evaluate(({ x, y }) => scrollTo({ left: x, top: y, behavior: 'instant' }), position);
    }
    return results;
}

async function nativeHoverMotion(raw, control) {
    const original = await raw.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches ? 'reduce' : 'no-preference');
    const results = [];
    try {
        for (const preference of ['no-preference', 'reduce']) {
            await raw.emulateMedia({ reducedMotion: preference });
            await raw.mouse.move(-1, -1);
            await control.hover({ timeout: 10000 });
            await control.evaluate(async node => { await Promise.all(node.getAnimations().map(animation => animation.finished)); });
            const facts = await control.evaluate(node => {
                const style = getComputedStyle(node);
                const rect = node.getBoundingClientRect();
                const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
                const matrix = new DOMMatrixReadOnly(style.transform);
                return { itemId: node.closest('.card')?.dataset.id || null,
                    desktop: document.documentElement.classList.contains('layout-desktop'),
                    hovered: node.matches('.detailButton:hover, .cardOverlayFab-primary:hover'),
                    hit: node.contains(hit), transform: style.transform, scale: matrix.a,
                    durations: style.transitionDuration.split(',').map(Number.parseFloat),
                    running: node.getAnimations().filter(animation => animation.playState === 'running').length };
            });
            const reduced = preference === 'reduce';
            const pass = facts.hovered && facts.hit && (reduced ? facts.transform === 'none' &&
                facts.durations.every(duration => duration === 0) && facts.running === 0 :
                (facts.desktop ? facts.scale > 1 : facts.scale === 1) && facts.durations.some(duration => duration > 0));
            results.push({ preference, ...facts, pass });
            if (!pass) throw Error('Native Details hover motion differs from its preference: ' + JSON.stringify(results.at(-1)));
        }
    } finally {
        await raw.emulateMedia({ reducedMotion: original });
        await raw.mouse.move(-1, -1);
    }
    return results;
}

async function detailsModalGutters(raw, measureLabels, measureFrame) {
    const collections = [], detail = raw.locator('#itemDetailPage:not(.hide)');
    const viewport = await raw.evaluate(() => ({ x: scrollX, y: scrollY, hash: location.hash }));
    try {
        for (const kind of ['cast', 'similar']) {
            const panel = detail.locator('.mq-detail-modal--' + kind);
            const panelId = await panel.getAttribute('id', { timeout: 15000 });
            if (!panelId) throw Error('Native Details ' + kind + ' modal has no ID');
            const opener = detail.locator('[aria-controls=' + JSON.stringify(panelId) + ']');
            let card;
            try {
                let proof;
                try {
                    await opener.click({ timeout: 15000 });
                    await panel.waitFor({ state: 'visible', timeout: 10000 });
                    card = await panel.locator('.mq-detail-modal-body .itemsContainer .card:visible').first().elementHandle({ timeout: 10000 });
                    proof = await card.evaluate(node => {
                        const grid = node.closest('.itemsContainer'), section = grid.closest('.verticalSection');
                        const margin = getComputedStyle(section), gridStyle = getComputedStyle(grid), cardStyle = getComputedStyle(node);
                        const box = getComputedStyle(node.querySelector('.cardBox'));
                        return { itemId: node.dataset.id, sectionWidth: section.getBoundingClientRect().width,
                            gridWidth: grid.getBoundingClientRect().width, cardWidth: node.getBoundingClientRect().width,
                            gridDisplay: gridStyle.display, cardTrackWidth: Number.parseFloat(gridStyle.gridTemplateColumns), cardMaxWidth: cardStyle.maxWidth,
                            margins: [margin.marginTop, margin.marginRight, margin.marginBottom, margin.marginLeft].map(Number.parseFloat),
                            gridMargins: [gridStyle.marginTop, gridStyle.marginRight, gridStyle.marginBottom, gridStyle.marginLeft].map(Number.parseFloat),
                            cardMargins: [cardStyle.marginTop, cardStyle.marginRight, cardStyle.marginBottom, cardStyle.marginLeft].map(Number.parseFloat),
                            cardBoxMargins: [box.marginTop, box.marginRight, box.marginBottom, box.marginLeft].map(Number.parseFloat),
                            padding: [gridStyle.paddingTop, gridStyle.paddingRight, gridStyle.paddingBottom, gridStyle.paddingLeft].map(Number.parseFloat) };
                    });
                    if (kind === 'similar' && measureLabels) {
                        await raw.mouse.move(-1, -1);
                        proof.idleLabels = await idleCardLabels(card);
                        if (process.env.VF_NATIVE_MOTION === '1') {
                            const play = panel.locator('.mq-detail-modal-body .card:visible .cardOverlayContainer .cardOverlayFab-primary').first();
                            proof.nativeMotion = await nativeHoverMotion(raw, play);
                            if (proof.nativeMotion.some(control => control.itemId !== proof.itemId)) {
                                throw Error('Native More Like This motion belongs to another card');
                            }
                        }
                    }
                    if (kind === 'similar' && process.env.VF_CARD_BACKGROUND === '1') {
                        proof.artworkFit = await cardBackgroundFit(card);
                        const expected = proof.artworkFit.artContain ? 'contain' : 'cover';
                        if (proof.artworkFit.itemId !== proof.itemId || proof.artworkFit.size !== expected ||
                            proof.artworkFit.images.some(image => image.fit !== expected))
                            throw Error('Native More Like This artwork changed its sizing');
                    }
                    if (kind === 'similar' && measureFrame) {
                        const frame = panel.locator('#similarCollapsible [is="emby-scroller"], #similarCollapsible .scrollX').first();
                        proof.scrollFrame = await frame.evaluate(detailsScrollerFrame, undefined, { timeout: 10000 });
                        assertDetailsScroller(proof.scrollFrame, true, measureLabels);
                    }
                    proof.focus = [];
                    try {
                        for (const forcedColors of ['none', 'active']) {
                            await raw.emulateMedia({ forcedColors });
                            await raw.keyboard.press('Shift');
                            const close = panel.locator('.mq-detail-modal-close');
                            const artwork = panel.locator('.mq-detail-modal-body .card:visible .cardImageContainer').first();
                            for (const [target, locator, isArtwork] of [['close', close, false], ['artwork', artwork, true]]) {
                                await locator.focus();
                                await raw.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
                                const facts = await locator.evaluate(modalFocusStyle, isArtwork);
                                const expectedOffset = forcedColors === 'active' || isArtwork ? -2 : 3;
                                proof.focus.push({ forcedColors, target, ...facts,
                                    pass: facts.focused && facts.focusVisible && facts.marked && facts.style === 'solid' &&
                                        facts.width === 2 && facts.offset === expectedOffset && facts.color === facts.expected });
                            }
                        }
                    } finally { await raw.emulateMedia({ forcedColors: 'none' }); }
                } finally {
                    if (await panel.isVisible()) {
                        await raw.keyboard.press('Escape');
                        await panel.waitFor({ state: 'hidden', timeout: 10000 });
                        await raw.waitForFunction(hash => location.hash === hash && !history.state?.velvetfinPanel, viewport.hash, { timeout: 10000 });
                    }
                }
                proof.closed = !await panel.isVisible();
                proof.openerRestored = await opener.evaluate(node => document.activeElement === node);
                proof.retained = await card.evaluate(node => node.isConnected && !!node.closest('.mq-detail-modal-body'));
                collections.push({ kind, ...proof });
            } finally { await card?.dispose(); }
        }
    } finally {
        await raw.evaluate(({ x, y }) => window.scrollTo({ left: x, top: y, behavior: 'instant' }), viewport);
    }
    return collections;
}

/** Real IDs from this server. Only the playlist and a few favourites are added, so those pages have something to show. */
async function realIds(api, raw) {
    const c = { serverId: await raw.evaluate(() => window.ApiClient.serverId()) };
    const user = await api('/Users/Me');
    c.userId = user.Id;
    c.isAdmin = user.Policy?.IsAdministrator === true;
    const items = async (q, limit = 1) => (await api('/Items?userId={uid}&Recursive=true&Limit=' + limit + '&' + q)).Items || [];
    const fixtures = await items('IncludeItemTypes=Movie&NameStartsWith=Fixture&SortBy=SortName', 4);
    const movies = fixtures.length ? fixtures : await items('IncludeItemTypes=Movie&SortBy=SortName', 4);
    if (!(await items('IncludeItemTypes=Playlist')).length) await api('/Playlists', { method: 'POST', body: JSON.stringify({ Name: 'Survey playlist', Ids: movies.map(m => m.Id), UserId: c.userId, MediaType: 'Video' }) });
    for (const m of movies.slice(0, 3)) await api('/UserFavoriteItems/' + m.Id + '?userId={uid}', { method: 'POST' });
    const views = (await api('/UserViews?userId={uid}')).Items;
    c.views = Object.fromEntries(views.map(v => [v.CollectionType || v.Name, v.Id]));
    c.viewNames = views.map(v => v.Name + ' (' + (v.CollectionType || 'mixed') + ')');
    c.mixed = (views.find(v => v.Name === 'Mixed') || {}).Id;
    c.movie = movies[0] && movies[0].Id;
    if (process.env.VF_DETAILS_DARK_LOGO === '1') {
        const catalogue = await items('IncludeItemTypes=Movie&HasLogo=true&SortBy=SortName', 100);
        const movie = catalogue.find(item => item.Name === 'A\u200bZeroWidth Film' && item.ImageTags?.Logo);
        if (!movie) throw Error('Native Details dark-logo probe needs the corpus Movie with dark artwork');
        c.movie = movie.Id;
    }
    if (process.env.VF_DETAILS_INTRO_SYNOPSIS === '1') {
        const catalogue = await items('IncludeItemTypes=Movie&Fields=Overview&SortBy=SortName', 100);
        const movie = catalogue.find(item => item.Overview?.trim().length >= 200 && !/[<>&]/.test(item.Overview));
        if (!movie) throw Error('Native Details synopsis probe needs a Movie with a long plain-text synopsis');
        c.movie = movie.Id;
        c.detailsSynopsis = { id: movie.Id, expected: movie.Overview.trim() };
    }
    if (process.env.VF_DETAIL_BACKDROP === '1') {
        const movie = movies.find(item => item.BackdropImageTags?.length) ||
            (await items('IncludeItemTypes=Movie&HasBackdrop=true&SortBy=SortName', 10)).find(item => item.BackdropImageTags?.length);
        if (!movie) throw Error('Native Details backdrop probe needs a movie with artwork');
        c.movie = movie.Id;
    }
    if (process.env.VF_DETAILS_MODAL_GUTTERS === '1' || process.env.VF_DETAILS_SCROLL_FRAME === '1') {
        const catalogue = await items('IncludeItemTypes=Movie&Fields=People&SortBy=SortName', 100000);
        c.movie = undefined;
        for (const movie of catalogue.filter(item => item.People?.some(person => person.Id))) {
            const similar = await api('/Items/' + movie.Id + '/Similar?userId={uid}&Limit=1');
            if (similar.Items?.length) { c.movie = movie.Id; break; }
        }
        if (!c.movie) throw Error('Native Details gutter probe needs a movie with Cast and More Like This items');
    }
    c.longClip = ((await items('IncludeItemTypes=Movie&SearchTerm=' + encodeURIComponent('Rig Long Clip')))[0] || {}).Id;
    const series = (await items('IncludeItemTypes=Series&SearchTerm=Astercoil'))[0] || (await items('IncludeItemTypes=Series'))[0];
    c.series = series && series.Id;
    if (process.env.VF_DETAIL_NEXT_MARGIN === '1') {
        const next = (await api('/Shows/NextUp?userId={uid}&Limit=1')).Items?.[0];
        if (!next?.SeriesId) throw Error('Native Next Up probe needs an actor with TV history');
        c.series = next.SeriesId;
        c.nextEpisode = (await api('/Shows/NextUp?userId={uid}&SeriesId=' + c.series + '&Limit=1')).Items?.[0]?.Id;
        if (!c.nextEpisode) throw Error('Selected Series has no native Next Up episode');
    }
    if (c.series) {
        c.season = (((await api('/Shows/' + c.series + '/Seasons?userId={uid}')).Items || [])[0] || {}).Id;
        c.episode = (((await api('/Shows/' + c.series + '/Episodes?userId={uid}&Limit=1')).Items || [])[0] || {}).Id;
        await api('/UserFavoriteItems/' + c.series + '?userId={uid}', { method: 'POST' });
    }
    if (process.env.VF_DETAILS_TRACK_CONTROLS === '1') {
        const episode = (await items('IncludeItemTypes=Episode&Fields=MediaSources,MediaStreams', 200)).find(item => {
            const streams = item.MediaSources?.[0]?.MediaStreams || item.MediaStreams || [];
            return item.RunTimeTicks >= 250000000 && item.ParentIndexNumber === 1 && item.IndexNumber === 1 &&
                streams.filter(stream => stream.Type === 'Audio').length > 1 && streams.some(stream => stream.Type === 'Subtitle');
        });
        if (!episode?.Id) throw Error('Native Details track probe needs an Episode with alternate audio and subtitles');
        c.episode = episode.Id;
    }
    c.album = ((await items('IncludeItemTypes=MusicAlbum'))[0] || {}).Id;
    c.book = ((await items('IncludeItemTypes=Book'))[0] || {}).Id;
    c.song = ((await items('IncludeItemTypes=Audio'))[0] || {}).Id;
    c.artist = (((await api('/Artists?userId={uid}&Limit=1')).Items || [])[0] || {}).Id;
    c.photo = ((await items('IncludeItemTypes=Photo&SortBy=SortName'))[0] || {}).Id;
    c.photoParent = c.photo && (await api('/Users/{uid}/Items/' + c.photo)).ParentId;
    c.playlist = ((await items('IncludeItemTypes=Playlist'))[0] || {}).Id;
    c.collection = ((await items('IncludeItemTypes=BoxSet'))[0] || {}).Id;
    const plain = list => (list || []).find(x => /^[\w ]{3,40}$/.test(x.Name)) || (list || [])[0] || {};
    c.person = plain((await api('/Persons?userId={uid}&Limit=20')).Items).Id;
    c.genre = plain((await api('/Genres?userId={uid}&Limit=20')).Items).Id;
    c.studio = plain((await api('/Studios?userId={uid}&Limit=20')).Items).Id;
    const plugins = await api('/Plugins'), pages = await api('/web/ConfigurationPages');
    c.plugin = (plugins || []).find(p => p.Name === 'Velvetfin') || (plugins || [])[0];
    c.configPage = (pages || []).find(p => /velvetfin/i.test(p.Name));
    c.otherConfigPage = (pages || []).find(p => !/velvetfin/i.test(p.Name));
    c.task = ((await api('/ScheduledTasks')) || [])[0];
    c.log = ((await api('/System/Logs')) || [])[0];
    return c;
}

/** The addresses a route is walked at: [variant, address] or [variant, null, why it cannot be reached]. */
function variants(e, c) {
    const details = (name, id) => id ? [name, '#/details' + query({ id, serverId: c.serverId })] : [name, null, NO_CONTENT];
    const library = (id, type) => {
        const tabs = e.app === 'modern' ? e.tabs?.length : e.panels?.length;
        return id ? Array.from({ length: tabs || 1 }, (_, tab) => [tabs ? 'tab-' + tab : '', e.route + query({ topParentId: id, collectionType: type, tab: tabs ? tab : undefined })]) : [['', null, NO_CONTENT]];
    };
    const list = (name, key, id) => id ? [name, '#/list' + query({ [key]: id, serverId: c.serverId })] : [name, null, NO_CONTENT];
    const plugin = c.plugin || {}, user = c.userId;
    switch (e.route) {
        case '#/*': return [['signed-out', '#/no-such-page', null, 'signed-out'], ['signed-in', '#/no-such-page', null, 'signed-in']];
        case '#/!/*': return [['', '#!/home']];
        case '#/books': return library(c.views.books, 'books');
        case '#/boxsets': return library(c.views.boxsets, 'boxsets');
        case '#/homevideos': return library(c.views.homevideos, 'homevideos');
        case '#/mixed': return library(c.mixed, 'mixed');
        case '#/musicvideos': return library(c.views.musicvideos, 'musicvideos');
        case '#/playlists': return library(c.views.playlists, 'playlists');
        case '#/movies': return library(c.views.movies, 'movies');
        case '#/tv': return library(c.views.tvshows, 'tvshows');
        case '#/music': return library(c.views.music, 'music');
        case '#/livetv': return Array.from({ length: e.tabs?.length || e.panels?.length }, (_, tab) => ['tab-' + tab, '#/livetv' + query({ collectionType: 'livetv', tab })]);
        case '#/home': return [['home', '#/home'], ['favorites', '#/home?tab=1']];
        case '#/search': return [['empty', '#/search'], ['results', '#/search?query=Fixture']];
        case '#/details': return [details('movie', c.movie), details('series', c.series), details('season', c.season), details('episode', c.episode), details('person', c.person), details('album', c.album), details('artist', c.artist), details('song', c.song), details('playlist', c.playlist), details('collection', c.collection), details('book-reader', c.book), details('book-contents', c.book)];
        case '#/list': return [list('library', 'parentId', c.views.movies), list('genre', 'genreId', c.genre), list('studio', 'studioId', c.studio), list('person', 'personId', c.person), list('photo-viewer', 'parentId', c.photoParent)];
        case '#/mypreferencesmenu': case '#/mypreferencescontrols': case '#/mypreferencesdisplay': case '#/mypreferenceshome': case '#/mypreferencesplayback': case '#/mypreferencessubtitles': case '#/quickconnect': case '#/userprofile':
            return [['', e.route + query({ userId: user })]];
        case '#/video': return [['nothing-playing', e.route]];
        case '#/queue': case '#/lyrics': return [['nothing-playing', e.route], details('audio-playing', c.album)];
        case '#/metadata': return [['no-item', '#/metadata'], ['item', '#/metadata' + query({ id: c.movie })]];
        case '#/configurationpage': return [c.configPage ? ['velvetfin', '#/configurationpage' + query({ name: c.configPage.Name })] : ['velvetfin', null, 'no Velvetfin on this server'], c.otherConfigPage ? ['other-plugin', '#/configurationpage' + query({ name: c.otherConfigPage.Name })] : ['other-plugin', null, NO_CONTENT]];
        case '#/dashboard/livetv/guide': return [['xmltv', '#/dashboard/livetv/guide?type=xmltv'], ['schedulesdirect', '#/dashboard/livetv/guide?type=schedulesdirect']];
        case '#/dashboard/logs/:file': return c.log ? [['', '#/dashboard/logs/' + encodeURIComponent(c.log.Name)]] : [['', null, NO_CONTENT]];
        case '#/dashboard/plugins/:pluginId': return plugin.Id ? [['', '#/dashboard/plugins/' + plugin.Id + query({ name: plugin.Name })]] : [['', null, NO_CONTENT]];
        case '#/dashboard/tasks/:id': return c.task ? [['', '#/dashboard/tasks/' + c.task.Id]] : [['', null, NO_CONTENT]];
        case '#/dashboard/users/:userId/:tab': return ['profile', 'access', 'parentalcontrol', 'password'].map(tab => [tab, '#/dashboard/users/' + user + '/' + tab]);
        default: return [['', e.route]];
    }
}

function caseName(e, variant) {
    const slug = e.route === '#/' ? 'root' : e.route === '#/*' ? 'any' : e.route === '#/!/*' ? 'bang' : e.route.replace(/^#\//, '').replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '');
    return [e.app === 'dashboard' ? slug.replace(/^dashboard-/, '') : slug].concat(variant || []).join('-').replace(/^/, e.app + '-');
}

function buildCases(c, filter) {
    const out = [];
    for (const e of ROUTES.filter(r => r.versions.includes('12.4'))) {
        const list = variants(e, c);
        for (const [variant, address, why, when] of list) {
            const name = caseName(e, variant);
            if (filter && !filter.test(name)) continue;
            const at = when || (e.app === 'wizard' ? 'wizard' : e.group === 'signed-out' ? 'signed-out' : 'signed-in');
            const tab = variant?.startsWith('tab-') ? Number(variant.slice(4)) : variant === 'favorites' ? 1 : 0;
            out.push({ name, route: e.route, app: e.app, group: e.group, phase: e.phase, variant: variant || null, address, why, when: at,
                nativePage: e.nativePage, nativePanel: tab > 0 ? e.panels?.[tab] : undefined,
                limit: /^#\/livetv/.test(e.route) ? NO_TUNER : undefined });
        }
    }
    return out;
}

const MEASURE = () => {
    const visible = n => { const r = n.getBoundingClientRect(), s = getComputedStyle(n); return r.width > 0 && r.height > 0 && s.display !== 'none' && s.visibility !== 'hidden' && Number(s.opacity) > 0; };
    const pages = [...document.querySelectorAll('.page,[data-role="page"],.mainAnimatedPage')].filter(n => visible(n) && !n.closest('.hide'));
    const main = pages[pages.length - 1] || document.body, html = document.documentElement, width = innerWidth;
    const text = (main.innerText || '').replace(/\s+/g, ' ').trim();
    const controls = [...main.querySelectorAll('a[href],button,input,select,textarea,[role=tab],[role=button]')].filter(visible);
    const media = [...main.querySelectorAll('img,video,canvas,.cardImageContainer')].filter(visible).length;
    const describe = n => n.tagName.toLowerCase() + (n.id ? '#' + n.id : '') + (typeof n.className === 'string' && n.className ? '.' + n.className.trim().split(/\s+/).slice(0, 2).join('.') : '');
    const clipped = controls.filter(n => {
        const r = n.getBoundingClientRect();
        if (r.right <= width + 1 && r.left >= -1) return false;
        for (let p = n.parentElement; p && p !== document.body; p = p.parentElement) { const o = getComputedStyle(p).overflowX; if (o === 'auto' || o === 'scroll') return false; }
        return true;
    });
    const link = document.getElementById('velvetfin-theme'), dashboard = document.getElementById('velvetfin-dashboard');
    const ribbon = main.querySelector('.detailRibbon'), ribbonStyle = ribbon && visible(ribbon) ? getComputedStyle(ribbon) : null;
    return {
        address: location.hash, title: document.title, pageId: main.id || null, pageClass: String(main.className).slice(0, 120),
        locale: { language: html.lang, root: html.dir, body: document.body.dir, computed: getComputedStyle(document.body).direction },
        heading: ((main.querySelector('h1,h2,.pageTitle,.sectionTitle') || {}).innerText || '').slice(0, 80),
        hovered: document.querySelectorAll(':hover').length,
        sheetOn: !!link && !link.disabled && !!link.sheet, lookClass: html.classList.contains('mq-look-on'), adminClass: html.classList.contains('mq-admin'), dashboardSheetOn: !!dashboard && !dashboard.disabled,
        scrollWidth: html.scrollWidth, innerWidth: width, overflow: html.scrollWidth > width, scrollHeight: html.scrollHeight, innerHeight,
        textLength: text.length, controls: controls.length, media, blank: text.length < 15 && controls.length < 2 && !media, nearlyBlank: text.length < 80 && controls.length < 5 && media < 2,
        clipped: clipped.length, clippedSample: clipped.slice(0, 4).map(describe),
        columns: [...main.querySelectorAll('th, [role=columnheader]')].filter(visible).length,
        colors: { body: getComputedStyle(document.body).backgroundColor, page: getComputedStyle(main).backgroundColor, text: getComputedStyle(main).color },
        detailRibbon: ribbonStyle && { color: ribbonStyle.backgroundColor, image: ribbonStyle.backgroundImage }
    };
};

/** Turns the sheet on and holds it there, counting every time the gate turns it back. */
const FORCE = () => {
    const link = document.getElementById('velvetfin-theme'), root = document.documentElement;
    if (!link) return false;
    if (window.__vfForce) window.__vfForce.observer.disconnect();
    const details = /^#\/details(?:[/?]|$)/i.test(location.hash) && document.getElementById('velvetfin-details');
    if (details?.dataset.href && !details.hasAttribute('href')) details.href = details.dataset.href;
    const hold = { reverts: 0, links: details ? [link, details] : [link] };
    const apply = () => {
        for (const sheet of hold.links) if (sheet.disabled) { sheet.disabled = false; hold.reverts++; }
        if (!root.classList.contains('mq-look-on')) { root.classList.add('mq-look-on'); hold.reverts++; }
    };
    apply();
    hold.reverts = 0;
    hold.observer = new MutationObserver(apply);
    for (const sheet of hold.links) hold.observer.observe(sheet, { attributes: true, attributeFilter: ['disabled'] });
    hold.observer.observe(root, { attributes: true, attributeFilter: ['class'] });
    window.__vfForce = hold;
    return new Promise(resolve => {
        const end = Date.now() + 3000;
        (function wait() {
            const ready = hold.links.every(sheet => !!sheet.sheet);
            if (ready || Date.now() > end) resolve(ready);
            else setTimeout(wait, 30);
        })();
    });
};

const RELEASE = () => {
    const hold = window.__vfForce, reverts = hold ? hold.reverts : 0;
    if (hold) hold.observer.disconnect();
    window.__vfForce = null;
    if (window.__velvetfinThemeGate) window.__velvetfinThemeGate.sync();
    return reverts;
};

const RUN_AXE = async () => {
    const run = await window.axe.run(document, { resultTypes: ['violations'], elementRef: false });
    const serious = run.violations.filter(v => v.impact === 'serious' || v.impact === 'critical');
    const count = impact => serious.filter(v => v.impact === impact).reduce((n, v) => n + v.nodes.length, 0);
    // A contrast failure lists its colours, so it can be compared with stock's.
    const colours = n => { const d = ((n.any || [])[0] || {}).data; return d && d.fgColor ? ' ' + d.fgColor + ' on ' + d.bgColor + ' ' + d.contrastRatio : ''; };
    return { critical: count('critical'), serious: count('serious'), rules: serious.map(v => ({ id: v.id, impact: v.impact, nodes: v.nodes.length, sample: v.nodes.slice(0, 2).map(n => n.target.join(' ').slice(0, 120) + colours(n)) })) };
};

/** Which theme rules reach the elements under `selector`, and what each one actually changes against the sheet being off. */
const AUDIT = async selector => {
    const hold = window.__vfForce, root = document.documentElement;
    const roots = [...document.querySelectorAll(selector)];
    const visible = n => { const r = n.getBoundingClientRect(), s = getComputedStyle(n); return r.width > 0 && r.height > 0 && s.display !== 'none' && s.visibility !== 'hidden'; };
    const rules = [];
    function walk(list) {
        for (const rule of list) {
            if (rule.selectorText) rules.push(rule);
            else if (rule.cssRules && (!rule.media || matchMedia(rule.media.mediaText).matches)) walk(rule.cssRules);
        }
    }
    for (const link of hold.links) if (link.sheet) walk(link.sheet.cssRules);
    const describe = n => n.tagName.toLowerCase() + (n.id ? '#' + n.id : '') + (typeof n.className === 'string' && n.className ? '.' + n.className.trim().split(/\s+/).slice(0, 2).join('.') : '');
    const hits = [];
    for (const rule of rules) {
        const plain = rule.selectorText.replace(/::?(before|after|placeholder|selection|-webkit-[a-z-]+|-moz-[a-z-]+)/g, '').replace(/:(hover|focus-visible|focus-within|focus|active)\b/g, '');
        let nodes = [];
        try { for (const r of roots) { if (r.matches(plain)) nodes.push(r); nodes.push(...r.querySelectorAll(plain)); for (let up = r.parentElement; up; up = up.parentElement) if (up.matches(plain)) nodes.push(up); } } catch { continue; }
        nodes = [...new Set(nodes)].filter(visible);
        const props = [...rule.style].filter(p => !p.startsWith('--'));
        if (!nodes.length) continue;
        hits.push({ rule, nodes: nodes.slice(0, 16), count: nodes.length, props, after: nodes.slice(0, 16).map(n => { const s = getComputedStyle(n); return props.map(p => s.getPropertyValue(p)); }) });
    }
    const rects = n => { const r = n.getBoundingClientRect(); return [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)].join(); };
    const WATCH = ['color', 'background-color', 'background-image', 'border-top-color', 'border-top-width', 'border-top-left-radius', 'box-shadow', 'backdrop-filter', 'font-family', 'font-size', 'font-weight', 'letter-spacing', 'line-height', 'opacity', 'outline-color', 'text-shadow', 'margin-top', 'margin-left', 'padding-top', 'padding-left', 'display', 'position', 'transform'];
    const elements = [...new Set(roots.flatMap(r => [r, ...r.querySelectorAll('*')]))].filter(visible).slice(0, 2000);
    const styles = () => elements.map(n => { const s = getComputedStyle(n); return WATCH.map(p => s.getPropertyValue(p)); });
    const onStyles = styles(), onRects = elements.map(rects);
    hold.observer.disconnect();
    for (const link of hold.links) link.disabled = true;
    root.classList.remove('mq-look-on');
    await new Promise(done => setTimeout(done, 400));
    const before = hits.map(h => h.nodes.map(n => { const s = getComputedStyle(n); return h.props.map(p => s.getPropertyValue(p)); }));
    const offStyles = styles(), offRects = elements.map(rects);
    for (const link of hold.links) link.disabled = false;
    root.classList.add('mq-look-on');
    for (const link of hold.links) hold.observer.observe(link, { attributes: true, attributeFilter: ['disabled'] });
    hold.observer.observe(root, { attributes: true, attributeFilter: ['class'] });
    await new Promise(done => setTimeout(done, 200));
    const moved = elements.map((n, i) => [n, offRects[i], onRects[i]]).filter(row => row[1] !== row[2]);
    const onScreen = {};
    WATCH.forEach((p, k) => elements.forEach((n, i) => {
        if (offStyles[i][k] === onStyles[i][k]) return;
        const row = onScreen[p] || (onScreen[p] = { elements: 0, from: offStyles[i][k].slice(0, 60), to: onStyles[i][k].slice(0, 60), on: describe(n) });
        row.elements++;
    }));
    const LAYOUT = /^(display|position|top|left|right|bottom|inset|width|height|min-|max-|margin|padding|flex|grid|gap|order|float|transform|overflow|align|justify|box-sizing|font-size|line-height|border-(top|right|bottom|left)-width|z-index|visibility|opacity|contain|aspect-ratio)/;
    const rows = hits.map((h, i) => {
        const changed = {};
        h.props.forEach((p, k) => h.nodes.forEach((n, j) => { if (before[i][j][k] !== h.after[j][k] && !changed[p]) changed[p] = { from: before[i][j][k].slice(0, 60), to: h.after[j][k].slice(0, 60), on: describe(n) }; }));
        return { selector: h.rule.selectorText.slice(0, 200), elements: h.count, changed, layout: Object.keys(changed).filter(p => LAYOUT.test(p)) };
    }).filter(row => Object.keys(row.changed).length);
    return { theme: rules.length, reached: hits.length, changing: rows.length, layoutChanging: rows.filter(r => r.layout.length).length, movedElements: moved.length, movedSample: moved.slice(0, 12).map(row => ({ on: describe(row[0]), from: row[1], to: row[2] })), onScreen, rows };
};

const CONTROLS = ([selectors, root]) => {
    const base = document.querySelector(root);
    return selectors.map(selector => {
        const n = base && base.querySelector(selector);
        if (!n) return { selector, missing: true };
        const r = n.getBoundingClientRect(), s = getComputedStyle(n), top = r.width ? document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) : null;
        return { selector, shown: r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none', rect: [r.x, r.y, r.width, r.height].map(Math.round), reachable: !!top && (top === n || n.contains(top) || top.contains(n)), color: s.color, background: s.backgroundColor, radius: s.borderRadius };
    });
};

function contactSheet(results, dir) {
    const esc = s => String(s === undefined || s === null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const columns = ['stock', 'off', 'current', 'forced'], rows = new Map();
    for (const run of Object.values(results)) for (const row of run.rows || []) {
        const key = row.name + '|' + row.device;
        const merged = rows.get(key) || { ...row, states: {} };
        Object.assign(merged.states, row.states);
        rows.set(key, merged);
    }
    const cell = s => {
        if (!s) return '<td class="none">not run</td>';
        if (s.skipped || s.error) return '<td class="none">' + esc(s.skipped || s.error) + '</td>';
        const flags = [s.sheetOn ? 'sheet on' : 'sheet off', s.redirected ? 'went to ' + s.address : '', s.overflow ? 'overflow ' + s.scrollWidth + '>' + s.innerWidth : '', s.clipped ? s.clipped + ' clipped' : '', s.blank ? 'blank' : s.nearlyBlank ? 'nearly blank' : '', s.axe ? 'axe ' + s.axe.critical + 'c ' + s.axe.serious + 's' : '', s.consoleErrors && s.consoleErrors.length ? s.consoleErrors.length + ' console' : '', s.gateReverts ? 'gate turned back ' + s.gateReverts + 'x' : ''].filter(Boolean);
        return '<td><a href="' + esc(s.shot) + '"><img loading="lazy" src="' + esc(s.shot) + '" alt=""></a><div class="m">' + esc(flags.join(' | ')) + '</div></td>';
    };
    let body = '', last = '';
    for (const row of [...rows.values()].sort((a, b) => a.name.localeCompare(b.name) || ['desktop', 'tablet', 'phone'].indexOf(a.device) - ['desktop', 'tablet', 'phone'].indexOf(b.device))) {
        if (row.name !== last) body += '<tr class="h" id="' + esc(row.name) + '"><th colspan="5">' + esc(row.name) + ' <small>' + esc([row.route, row.group, row.phase ? 'phase ' + row.phase : '', row.requested, row.limit].filter(Boolean).join(' | ')) + '</small></th></tr>';
        last = row.name;
        body += '<tr><th>' + esc(row.device) + '</th>' + columns.map(c => cell(row.states[c])).join('') + '</tr>';
    }
    const html = '<!doctype html><meta charset="utf-8"><title>Route survey</title><style>body{font:13px system-ui;margin:12px;background:#fff;color:#111}table{border-collapse:collapse;width:100%;table-layout:fixed}td,th{border:1px solid #bbb;padding:4px;vertical-align:top}thead th{position:sticky;top:0;background:#eee}tr.h th{background:#222;color:#fff;text-align:left}tr.h small{color:#ccc;font-weight:400}tr>th:first-child{width:64px}img{width:100%;display:block}.m{font-size:11px;color:#444;overflow-wrap:anywhere}.none{color:#777}</style><h1>Route survey</h1><table><thead><tr><th></th>' + columns.map(c => '<th>' + c + '</th>').join('') + '</tr></thead><tbody>' + body + '</tbody></table>';
    fs.writeFileSync(path.join(dir, 'contact-sheet.html'), html);
}

module.exports = async ({ raw: first, base, api, sleep, out, log, signIn, account }) => {
    const direction = process.env.VF_DIRECTION || 'ltr';
    if (!['ltr', 'rtl'].includes(direction)) throw Error('VF_DIRECTION must be ltr or rtl');
    const uiLanguage = direction === 'rtl' ? 'ar' : 'en';
    const stock = !(await first.evaluate(() => !!document.getElementById('velvetfin-config')));
    const started = Date.now(), deadline = started + Math.max(60, Number(process.env.VF_TIMEOUT || 900) - 420) * 1000;
    const shots = path.join(out, 'shots');
    fs.mkdirSync(shots, { recursive: true });
    const c = await realIds(api, first);
    const filter = process.env.VF_ROUTES ? new RegExp(process.env.VF_ROUTES) : null;
    const cases = buildCases(c, filter);
    if (!cases.length) throw Error('VF_ROUTES matched no route cases');
    const devices = (process.env.VF_DEVICES || 'desktop,tablet,phone').split(',');
    const file = path.join(out, 'results.json');
    const results = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
    const run = results[stock ? 'stock' : 'plugin'] = { startedAt: new Date(started).toISOString(), direction, uiLanguage, views: c.viewNames, rows: [], audits: {}, players: {}, notes: [] };
    if (process.env.VF_DETAILS_STYLESHEET === '1') run.detailsStylesheet = await detailsStylesheetNavigation(first);
    const save = () => { run.minutes = +((Date.now() - started) / 60000).toFixed(1); fs.writeFileSync(file, JSON.stringify(results, null, 1)); contactSheet(results, out); };
    const captureGallery = process.env.VF_PUBLIC_GALLERY === '1';
    if (captureGallery) {
        if (stock || !cases.some(item => item.name === 'modern-home-home') || !devices.includes('desktop'))
            throw Error('The public gallery requires the current desktop Home route');
        if ((await api('/System/Info/Public')).ServerName !== 'Velvetfin Test Library')
            throw Error('The public gallery requires the synthetic rig server name');
    }
    let removeWarning;
    if (process.env.VF_AVATARS === '1') {
        if (!c.isAdmin || !cases.some(item => item.route === '#/dashboard')) throw Error('Avatar check requires the admin dashboard');
        // A real database fixture: the native API, React renderer and CSS remain untouched.
        // Only the exact disposable rig owning this signed-in administrator may be seeded.
        const peopleIndex = process.argv.indexOf('--people');
        if (peopleIndex < 0) throw Error('Avatar fixture requires the disposable rig people file');
        const peoplePath = fs.realpathSync(process.argv[peopleIndex + 1]), rig = path.dirname(peoplePath);
        const testRoot = fs.realpathSync(path.join(ROOT, '.test-results')) + path.sep;
        if (!rig.startsWith(testRoot) || path.basename(path.dirname(rig)) !== 'velvetfin-rig' || !/^run-\d+$/.test(path.basename(rig)) || path.basename(peoplePath) !== 'people.json' || JSON.parse(fs.readFileSync(peoplePath, 'utf8')).users.admin.Id !== c.userId) throw Error('Refusing to seed a database outside this disposable rig');
        const dbPath = fs.realpathSync(path.join(rig, 'data', 'jellyfin.db'));
        if (!dbPath.startsWith(rig + path.sep)) throw Error('Rig database resolves outside its run');
        const alerts = await api('/System/ActivityLog/Entries?Limit=1');
        if (!alerts.Items?.length) throw Error('No native activity to seed a warning from');
        const { DatabaseSync } = require('node:sqlite');
        const db = new DatabaseSync(dbPath);
        let warningId;
        try {
            const source = db.prepare('SELECT * FROM ActivityLogs WHERE Id = ?').get(Number(alerts.Items[0].Id));
            if (!source || !('LogSeverity' in source) || !('Name' in source)) throw Error('Unexpected native activity schema');
            const columns = Object.keys(source).filter(name => name !== 'Id');
            if (!columns.every(name => /^[A-Za-z][A-Za-z0-9_]*$/.test(name))) throw Error('Unexpected activity column name');
            // Native server alerts use Guid.Empty. Preserve the observed SQLite
            // GUID encoding rather than inventing a different representation.
            if (typeof source.UserId === 'string' && /^(?:[0-9a-f]{32}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i.test(source.UserId)) source.UserId = source.UserId.replace(/[0-9a-f]/gi, '0');
            else if (ArrayBuffer.isView(source.UserId) && source.UserId.byteLength === 16) source.UserId = new Uint8Array(16);
            else throw Error('Unexpected native activity user identifier');
            source.Name = 'Avatar contrast warning fixture'; source.Type = 'AvatarContrastFixture'; source.LogSeverity = 3;
            source.ShortOverview = 'Native warning avatar contrast fixture'; source.Overview = source.ShortOverview;
            warningId = Number(db.prepare('INSERT INTO ActivityLogs (' + columns.map(name => '"' + name + '"').join(',') + ') VALUES (' + columns.map(() => '?').join(',') + ')').run(...columns.map(name => source[name])).lastInsertRowid);
        } finally { db.close(); }
        removeWarning = () => {
            const cleanup = new DatabaseSync(dbPath);
            try { cleanup.prepare('DELETE FROM ActivityLogs WHERE Id = ? AND Type = ?').run(warningId, 'AvatarContrastFixture'); }
            finally { cleanup.close(); }
        };
        let entries;
        try { entries = await api('/System/ActivityLog/Entries?HasUserId=false&Severity=Warning&Limit=20'); }
        catch (error) { removeWarning(); throw error; }
        if (!(entries.Items || []).some(entry => Number(entry.Id) === warningId && entry.Severity === 'Warning')) {
            removeWarning(); throw Error('Native API did not return the seeded warning');
        }
        run.warningFixture = { nativeWarning: true, serverAlert: true };
    }
    try {
    const rowOf = (item, device) => {
        let row = run.rows.find(r => r.name === item.name && r.device === device);
        if (!row) run.rows.push(row = { name: item.name, device, route: item.route, app: item.app, group: item.group, phase: item.phase, variant: item.variant, requested: item.address, limit: item.limit, states: {} });
        return row;
    };
    async function publicHomeGallery(page, home, device) {
        const raw = page.raw;
        const preferences = '/DisplayPreferences/velvetfin?userId={uid}&client=velvetfin';
        const before = await api(preferences);
        const row = raw.locator('#indexPage:not(.hide) .mqh-row[data-row="latestMovies"]');
        const files = [];
        const shot = async name => {
            await raw.screenshot({ path: path.join(shots, name + '.png'), animations: 'disabled' });
            files.push(name);
        };
        const waitForArtwork = selector => raw.waitForFunction(selector => {
            const visible = image => {
                const bounds = image.getBoundingClientRect();
                return bounds.width > 0 && bounds.height > 0 && bounds.bottom > 0 &&
                    bounds.top < innerHeight && bounds.right > 0 && bounds.left < innerWidth;
            };
            return [...document.querySelectorAll(selector)].filter(card =>
                [...card.querySelectorAll('.mqh-art img.is-loaded')].some(image =>
                    image.complete && image.naturalWidth > 0 && visible(image))).length >= 4;
        }, selector);
        const customize = () => raw.locator('.mqx-hbtn:visible').first().click();
        try {
            await visit(page, home, device, async () => {
                for (const [label, poster] of [['Vertical', true], ['Horizontal', false]]) {
                    await customize();
                    const display = raw.locator('[aria-controls="mqx-sec-home"]');
                    if (await display.getAttribute('aria-expanded') === 'false') await display.click();
                    await raw.locator('[aria-label="Home card orientation"]').getByRole('radio', { name: label, exact: true }).click();
                    await raw.locator('.mqx-done:visible').click();
                    await raw.locator('.mqx-panel').waitFor({ state: 'hidden' });
                    await raw.waitForFunction(wantPoster => {
                        const row = document.querySelector('#indexPage:not(.hide) .mqh-row[data-row="latestMovies"]');
                        return row?.querySelector('.mqh-card[data-id]') && row.classList.contains('mqh-row--poster') === wantPoster;
                    }, poster);
                    await row.scrollIntoViewIfNeeded();
                    await waitForArtwork('#indexPage:not(.hide) .mqh-row[data-row="latestMovies"] .mqh-card');
                    await shot('home-' + label.toLowerCase());
                }
                await row.locator('.mqh-more:visible').click();
                const results = raw.locator('#indexPage:not(.hide) .mqh-browse .mqh-card[data-id]');
                await results.first().waitFor({ state: 'visible' });
                await waitForArtwork('#indexPage:not(.hide) .mqh-browse .mqh-card[data-id]');
                await shot('see-all');
                await raw.goBack();
                await raw.locator('#indexPage:not(.hide) .mqh-browse').waitFor({ state: 'hidden' });
                await customize();
                await raw.waitForFunction(() => {
                    const scrim = document.querySelector('.mqx-scrim:not(.is-leaving)');
                    const panel = scrim?.querySelector('.mqx-panel');
                    return panel && Number(getComputedStyle(scrim).opacity) >= 0.99 &&
                        Number(getComputedStyle(panel).opacity) >= 0.99;
                });
                await shot('customize');
                await raw.locator('.mqx-x:visible').click();
            });
        } finally {
            await api(preferences, { method: 'POST', body: JSON.stringify(before) });
            const restored = await api(preferences);
            if (restored.CustomPrefs?.homeOrientation !== before.CustomPrefs?.homeOrientation)
                throw Error('The gallery did not restore the original Home orientation');
        }
        if (files.length !== 4) throw Error('The Home gallery is incomplete');
        run.gallery = files;
    }
    const routeOf = hash => String(hash).split('?')[0].replace(/\/$/, '').replace(/^#!/, '#');
    const timed = (promise, ms, what) => { let t; return Promise.race([promise, new Promise((_, no) => { t = setTimeout(() => no(Error(what + ' timed out')), ms); })]).finally(() => clearTimeout(t)); };

    // Real authenticated clients, selected by the native SessionInfo.Id colour rule.
    // Keep just the two light-blue examples; never replace API responses or page markup.
    const cardSessions = [];
    async function cardSessionRequest(device, token, endpoint, body) {
        if (!['127.0.0.1', 'localhost', '[::1]'].includes(new URL(base).hostname)) throw Error('Session colour fixtures require the disposable loopback rig');
        const response = await fetch(new URL(endpoint, base), { method: 'POST', headers: {
            Authorization: 'MediaBrowser Client="Contrast fixture", Device="Contrast fixture", DeviceId="' + device + '", Version="1"' + (token ? ', Token="' + token + '"' : ''),
            'Content-Type': 'application/json'
        }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(10000) });
        if (!response.ok) throw Error('Session colour fixture request failed: ' + response.status);
        return response.status === 204 ? null : response.json();
    }
    async function seedCardColours() {
        const needed = new Set([2, 3]);
        for (let index = 0; index < 32 && needed.size; index++) {
            const device = 'contrast-fixture-' + index;
            const signed = await cardSessionRequest(device, null, 'Users/AuthenticateByName', { Username: account.Name, Pw: account.Password });
            const id = signed.SessionInfo?.Id;
            if (!id || !signed.AccessToken) throw Error('Native session fixture has no identity');
            const client = { device, token: signed.AccessToken };
            cardSessions.push(client);
            // jellyfin-web's native defaultCardBackground utility uses the middle character's code.
            const colour = [...String(id.charCodeAt(Math.floor(id.length / 2)))].reduce((sum, digit) => sum + Number(digit), 0) % 5 + 1;
            if (needed.delete(colour)) continue;
            await cardSessionRequest(device, client.token, 'Sessions/Logout');
            cardSessions.pop();
        }
        if (needed.size) throw Error('Native session fixture did not cover both light-blue colours');
    }

    async function settle(page, ms = 9000) {
        const end = Date.now() + ms;
        let last = '', same = 0;
        await sleep(250);
        while (Date.now() < end) {
            const now = await page.raw.evaluate(() => [location.hash, document.querySelectorAll('*').length, (document.body.innerText || '').length].join()).catch(() => '');
            same = now && now === last && page.pendingByRequest.size === 0 ? same + 1 : 0;
            last = now;
            if (same >= 3) return true;
            await sleep(150);
        }
        return false;
    }

    async function checkTree(raw, facts) {
        const anchor = raw.locator('.metadataEditorPage:not(.hide) .libraryTree .jstree-node:is(.jstree-open,.jstree-closed) > .jstree-anchor').first();
        await anchor.scrollIntoViewIfNeeded({ timeout: 10000 });
        const id = await anchor.evaluate(a => a.parentElement.id);
        const node = raw.locator('.metadataEditorPage:not(.hide) .libraryTree [id="' + id + '"]');
        const toggle = node.locator(':scope > .jstree-ocl');
        const expanded = () => node.evaluate(n => n.classList.contains('jstree-open'));
        const wait = state => raw.waitForFunction(([id, open]) => document.getElementById(id)?.classList.contains(open ? 'jstree-open' : 'jstree-closed'), [id, state], { timeout: 10000 });
        const record = async action => facts.push({ action, ...await node.evaluate(n => ({ expanded: String(n.classList.contains('jstree-open')), announced: n.querySelector(':scope > .jstree-anchor').getAttribute('aria-expanded'), icon: n.querySelector(':scope > .jstree-ocl').getAttribute('aria-expanded') })) });
        const initiallyOpen = await expanded();
        await record('initial');
        if (!initiallyOpen) { await toggle.click(); await wait(true); }
        await anchor.focus(); await raw.keyboard.press('ArrowLeft'); await wait(false); await record('keyboard close');
        await raw.keyboard.press('ArrowRight'); await wait(true); await record('keyboard open');
        await toggle.click(); await wait(false); await record('pointer close');
        await toggle.click(); await wait(true); await record('pointer open');
        if (!initiallyOpen) { await toggle.click(); await wait(false); }
        if (facts.some(f => f.announced !== f.expanded || f.icon !== null)) throw Error('Metadata tree announces the wrong expanded state: ' + JSON.stringify(facts));
    }

    async function checkTreeContrast(raw, facts) {
        const tree = raw.locator('.metadataEditorPage:not(.hide) .libraryTree');
        const selected = tree.locator('.jstree-anchor.jstree-clicked').first();
        const measure = async (anchor, state, expected) => {
            // The approved native sheet fades the fill. Compare its settled
            // colour too; the browser regression covers the first hover frame.
            await anchor.evaluate(async a => {
                const fill = a.parentElement.querySelector(':scope > .jstree-wholerow');
                getComputedStyle(fill).backgroundColor;
                await Promise.all(fill.getAnimations().map(animation => animation.finished));
            });
            const colours = await anchor.evaluate(a => ({ ink: getComputedStyle(a.querySelector('.editorNode') || a).color, icon: a.querySelector('.metadataSidebarIcon') ? getComputedStyle(a.querySelector('.metadataSidebarIcon')).color : null, background: getComputedStyle(a.parentElement.querySelector(':scope > .jstree-wholerow')).backgroundColor }));
            const rgba = value => value.match(/[\d.]+/g).map(Number);
            const ink = rgba(colours.ink), bg = rgba(colours.background);
            if (bg.length === 4 && bg[3] !== 1 || bg.slice(0, 3).join() !== expected.join()) throw Error('Native metadata selection background changed: ' + colours.background);
            const alpha = ink.length === 4 ? ink[3] : 1;
            if (!colours.icon) throw Error('Native metadata item-type icon is missing');
            const icon = rgba(colours.icon), iconAlpha = icon.length === 4 ? icon[3] : 1;
            facts.push({ state, ...colours, ratio: contrast(ink.slice(0, 3).map((v, i) => v * alpha + bg[i] * (1 - alpha)), bg.slice(0, 3)), iconRatio: contrast(icon.slice(0, 3).map((v, i) => v * iconAlpha + bg[i] * (1 - iconAlpha)), bg.slice(0, 3)) });
        };
        await selected.evaluate(a => a.scrollIntoView({ block: 'center' }));
        await raw.mouse.move(-1, -1); await measure(selected, 'selected', [0, 164, 220]);
        await selected.hover();
        if (!await selected.evaluate(a => a.classList.contains('jstree-hovered'))) throw Error('Native selected-node hover did not activate');
        await measure(selected, 'selected-hovered', [0, 164, 220]);
        const other = tree.locator('.jstree-anchor:not(.jstree-clicked):has(.metadataSidebarIcon)').first();
        await other.evaluate(a => a.scrollIntoView({ block: 'center' }));
        await other.hover();
        if (!await other.evaluate(a => a.classList.contains('jstree-hovered'))) throw Error('Native tree hover did not activate');
        await measure(other, 'hovered', [51, 136, 204]);
        await raw.mouse.move(-1, -1);
        if (facts.some(f => f.ratio < 4.5)) throw Error('Native metadata contrast is below 4.5:1: ' + JSON.stringify(facts));
        if (facts.some(f => f.iconRatio < 3)) throw Error('Native metadata icon contrast is below 3:1: ' + JSON.stringify(facts));
    }

    async function checkDrawerGroups(page, drawer, facts) {
        const raw = page.raw;
        facts.sections = await drawer.locator('ul.MuiList-root[aria-labelledby]').evaluateAll(lists => lists.map(list => ({ id: list.getAttribute('aria-labelledby'), role: list.getAttribute('role'), name: list.querySelector('.MuiListSubheader-root')?.textContent.trim(), children: [...list.children].map(n => ({ tag: n.tagName, role: n.getAttribute('role') })) })));
        const names = [];
        for (const section of facts.sections) {
            if (section.name) names.push(await drawer.getByRole('group', { name: section.name, exact: true }).count());
        }
        facts.namedGroups = names;
        facts.links = await drawer.getByRole('link').count();
        facts.semanticsPass = facts.sections.length === 5 && names.length === 5 && names.every(n => n === 1) && facts.links > 10 && facts.sections.every(s => s.role === 'group' && s.children.filter(n => n.tag === 'LI').every(n => n.role === 'none'));
        if (await drawer.evaluate(node => node.classList.contains('MuiDrawer-modal'))) {
            facts.tabStops = [];
            await drawer.locator('a.MuiListItemButton-root[href="#/"]').focus();
            for (const key of [...Array(28).fill('Tab'), ...Array(28).fill('Shift+Tab')]) {
                await raw.keyboard.press(key);
                await raw.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
                const stop = await raw.evaluate(() => {
                    const active = document.activeElement, root = active.closest('.MuiDrawer-modal');
                    return { inside: !!root && root.getAttribute('aria-hidden') !== 'true' && getComputedStyle(root).visibility !== 'hidden', target: active.tagName + ':' + (active.getAttribute('href') || active.textContent.trim().slice(0, 80)) };
                });
                facts.tabStops.push({ key, ...stop });
                if (!stop.inside) throw Error('Native mobile drawer closed or lost focus on ' + key);
            }
            if (new Set(facts.tabStops.map(s => s.target)).size < 10) throw Error('Native drawer keyboard focus did not traverse its controls');
        }
        const toggle = drawer.getByRole('button', { name: 'Libraries', exact: true });
        const display = drawer.getByRole('link', { name: 'Display', exact: true });
        // Native expansion is retained across visits, including after a failed
        // action in the preceding look state. Establish this case's starting state.
        if (!await display.isVisible()) await toggle.click();
        await display.waitFor({ state: 'visible' });
        await toggle.focus(); await raw.keyboard.press('Enter');
        await display.waitFor({ state: 'hidden' });
        await raw.keyboard.press('Space');
        await display.waitFor({ state: 'visible' });
        await display.focus(); await raw.keyboard.press('Enter');
        await raw.waitForFunction(() => location.hash === '#/dashboard/libraries/display');
        if (!await settle(page)) throw Error('Native drawer Display navigation did not settle');
        facts.display = await raw.evaluate(() => location.hash);
        facts.pass = facts.semanticsPass;
    }

    async function checkDrawer(page, item, facts, shot) {
        const raw = page.raw;
        const brand = raw.locator('.MuiDrawer-root a.MuiListItemButton-root[href="#/"]:visible').filter({ has: raw.locator('.MuiListItemIcon-root img') });
        const open = async () => {
            if (!await brand.isVisible()) await raw.getByRole('button', { name: 'Open Menu', exact: true }).click();
            await brand.waitFor({ state: 'visible' });
        };
        await open();
        const temporary = await brand.evaluate(a => !!a.closest('.MuiDrawer-modal'));
        if (temporary) {
            await raw.keyboard.press('Escape');
            await brand.waitFor({ state: 'hidden' });
            await open();
        }
        if (process.env.VF_DRAWER_GROUPS === '1') {
            facts.groups = {};
            const drawer = raw.locator('.MuiDrawer-root').filter({ has: raw.locator('a.MuiListItemButton-root[href="#/"]:visible') });
            await checkDrawerGroups(page, drawer, facts.groups);
            await raw.evaluate(address => { location.hash = address; }, item.address);
            if (!await settle(page)) throw Error('Return from native drawer Display navigation did not settle');
            await open();
        }
        Object.assign(facts, await brand.evaluate(a => ({ alt: a.querySelector('img').getAttribute('alt'), text: a.querySelector('.MuiListItemText-primary').textContent.trim(), href: a.getAttribute('href'), src: a.querySelector('img').getAttribute('src') })), { reopened: temporary });
        facts.paper = await brand.locator('xpath=ancestor::*[contains(concat(" ", normalize-space(@class), " "), " MuiDrawer-paper ")][1]').evaluate(paperAppearance);
        await raw.evaluate(source => { if (!window.axe) (0, eval)(source); }, AXE);
        facts.axe = await raw.evaluate(RUN_AXE);
        facts.shot = shot.replace('.png', '-drawer.png');
        await raw.screenshot({ path: path.join(out, facts.shot), animations: 'disabled', scale: 'css' });
        await brand.click();
        await raw.waitForFunction(() => /^#\/(?:home(?:[?]|$)|$)/.test(location.hash));
        if (!await settle(page)) throw Error('Native drawer Home navigation did not settle');
        facts.home = await raw.evaluate(() => location.hash);
        await raw.evaluate(address => { location.hash = address; }, item.address);
        if (!await settle(page)) throw Error('Return from native drawer Home navigation did not settle');
        facts.pass = facts.alt === '' && !!facts.text && !!facts.src && facts.href === '#/' && (!facts.groups || facts.groups.pass);
    }

    async function checkLibraryControls(raw, facts) {
        const snapshot = async () => JSON.stringify((await api('/Library/VirtualFolders')).map(v => ({ id: v.ItemId, name: v.Name, locations: v.Locations, options: v.LibraryOptions })).sort((a, b) => a.name.localeCompare(b.name)));
        const before = await snapshot(), cards = raw.locator('.MuiCard-root');
        const count = await cards.count();
        if (!count) throw Error('No native library cards to check');
        facts.cards = [];
        const closeEditor = async (title, result) => {
            const editor = raw.locator('.dlg-libraryeditor:visible');
            await editor.waitFor({ state: 'visible' });
            const heading = (await editor.locator('.formDialogHeaderTitle').innerText()).trim();
            if (heading !== title) throw Error('Native library editor opened the wrong library');
            result.editor = heading;
            // A visible native dialog can still be fading in. Audit its final
            // colours, not a varying intermediate opacity from the opening animation.
            await raw.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
            await editor.evaluate(async node => {
                const animations = [];
                for (let parent = node; parent; parent = parent.parentElement) animations.push(...parent.getAnimations());
                await Promise.all(animations.map(animation => animation.finished));
            });
            result.paper = await editor.evaluate(paperAppearance);
            result.editorAxe = await raw.evaluate(RUN_AXE);
            result.banners = await editor.locator('.infoBanner:visible').evaluateAll(nodes => nodes.map(node => {
                const style = getComputedStyle(node);
                return { color: style.color, background: style.backgroundColor, theme: document.documentElement.dataset.theme };
            }));
            for (const banner of result.banners) {
                const rgb = value => value.match(/[\d.]+/g).slice(0, 3).map(Number);
                banner.contrast = contrast(rgb(banner.color), rgb(banner.background));
                banner.pass = banner.contrast >= 4.5;
            }
            if (process.env.VF_LIBRARY_PROVIDERS === '1') {
                const inputs = editor.locator('.listItemCheckboxContainer input[type="checkbox"][data-pluginname]');
                result.providers = []; const toggled = new Set();
                for (let index = 0; index < await inputs.count(); index++) {
                    const input = inputs.nth(index);
                    const info = await input.evaluate(node => {
                        const row = node.closest('.listItem'), list = node.closest('.checkboxList');
                        const rect = row.getBoundingClientRect();
                        const heading = list.parentElement.querySelector('.checkboxListLabel');
                        return { visible: rect.width > 0 && rect.height > 0, provider: row.querySelector('.listItemBodyText').textContent.trim(), section: heading?.textContent.trim(), kind: [...node.classList].find(c => c.startsWith('chk')), checked: node.checked, disabled: node.disabled };
                    });
                    if (!info.visible) continue;
                    const expected = (info.section ? info.section + ': ' : '') + info.provider;
                    const fact = { ...info, named: await editor.getByRole('checkbox', { name: expected, exact: true }).count() === 1 }; result.providers.push(fact);
                    if (!info.disabled && !toggled.has(info.kind)) {
                        toggled.add(info.kind);
                        const label = input.locator('..');
                        await label.click();
                        if (await input.isChecked() === info.checked) throw Error('Native provider checkbox did not change');
                        await label.click();
                        fact.restored = await input.isChecked() === info.checked;
                        if (!fact.restored) throw Error('Native provider checkbox did not restore');
                    }
                }
                if (!result.providers.length) throw Error('No visible native providers to check');
            }
            if (process.env.VF_LIBRARY_PATHS === '1') {
                const buttons = editor.locator('.btnRemovePath:visible'), count = await buttons.count();
                result.folderControls = [];
                for (let index = 0; index < count; index++) {
                    const button = buttons.nth(index);
                    const named = await button.evaluate(node => node.getAttribute('aria-label') === 'Remove folder ' + node.closest('.listItem').querySelector('.listItemBodyText').textContent.trim());
                    const fact = { named }; result.folderControls.push(fact);
                    await button.click();
                    const confirm = raw.locator('.formDialog:visible').filter({ has: raw.getByRole('heading', { name: 'Remove Media Location', exact: true }) }).last();
                    await confirm.waitFor({ state: 'visible' });
                    fact.confirmed = await confirm.getByRole('button', { name: 'Delete', exact: true }).count() === 1;
                    if (!fact.confirmed) throw Error('Native folder-removal confirmation lost its action');
                    await confirm.getByRole('button', { name: 'Cancel', exact: true }).click();
                    await confirm.waitFor({ state: 'hidden' });
                    fact.cancelled = await buttons.count() === count;
                    if (!fact.cancelled) throw Error('Cancelling native folder removal changed the folder rows');
                }
            }
            await editor.locator('.btnCancel').click();
            await editor.waitFor({ state: 'hidden' });
        };
        for (let i = 0; i < count; i++) {
            const card = cards.nth(i), title = (await card.locator('.MuiCardContent-root .MuiTypography-gutterBottom').innerText()).trim();
            const result = { title, primaryNamed: await card.getByRole('button', { name: title, exact: true }).count() === 1, menuNamed: await card.getByRole('button', { name: 'More options for ' + title, exact: true }).count() === 1 };
            facts.cards.push(result);
            await card.locator('.MuiCardActionArea-root').click();
            result.primary = {}; await closeEditor(title, result.primary);
            await card.locator('.MuiCardContent-root .MuiIconButton-root').click();
            const menu = raw.getByRole('menu');
            await menu.waitFor({ state: 'visible' });
            result.menuPaper = await menu.locator('xpath=ancestor::*[contains(concat(" ", normalize-space(@class), " "), " MuiMenu-paper ")][1]').evaluate(paperAppearance);
            result.menuItems = await menu.getByRole('menuitem').count();
            if (result.menuItems < 3) throw Error('Native library overflow menu lost actions');
            await menu.getByRole('menuitem', { name: 'Manage library', exact: true }).click();
            // The editor can finish opening before the old MUI menu finishes
            // closing. Exclude that fading menu from the editor's colour audit.
            await raw.locator('.MuiMenu-paper:visible').waitFor({ state: 'hidden' });
            result.overflow = {}; await closeEditor(title, result.overflow);
        }
        facts.unchanged = before === await snapshot();
        if (!facts.unchanged) throw Error('Cancelling native library editors changed saved library settings');
        facts.pass = facts.cards.every(c => c.primaryNamed && c.menuNamed && [c.primary, c.overflow].every(entry => entry.banners.every(b => b.pass) && (entry.folderControls || []).every(f => f.named) && (entry.providers || []).every(p => p.named)));
    }

    async function checkSessionMessages(raw, facts) {
        const icons = fs.readFileSync(path.join(ROOT, '.test-results/rig-runtime-12.2/jellyfin-web/node_modules.@mui.icons-material.bundle.js'), 'utf8');
        const comment = icons.match(/"path",\{d:"([^"]+)"\}\),"Comment"\)/);
        if (!comment) throw Error('Native Comment icon is missing');
        const buttons = raw.locator('.MuiCard-root .MuiCardActions-root .MuiIconButton-root:visible').filter({ has: raw.locator('svg path[d="' + comment[1] + '"]') });
        if (!await buttons.count()) throw Error('No native message controls to check');
        let sends = 0;
        const sent = request => { if (request.method() === 'POST' && /\/Sessions\/[^/]+\/Message(?:\?|$)/i.test(request.url())) sends++; };
        raw.on('request', sent);
        try {
            facts.controls = [];
            for (let index = 0; index < await buttons.count(); index++) {
                const button = buttons.nth(index);
                const entry = { named: await button.and(raw.getByRole('button', { name: 'Send message', exact: true })).count() === 1 };
                facts.controls.push(entry);
                await button.click();
                const dialog = raw.getByRole('dialog', { name: /^send message$/i });
                await dialog.waitFor({ state: 'visible' });
                await raw.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
                await dialog.evaluate(async node => {
                    const animations = [];
                    for (let parent = node; parent; parent = parent.parentElement) animations.push(...parent.getAnimations());
                    await Promise.all(animations.map(animation => animation.finished));
                });
                entry.paper = await dialog.and(raw.locator('.MuiPaper-root.MuiDialog-paper')).evaluate(paperAppearance);
                entry.textbox = await dialog.getByRole('textbox').count() === 1;
                entry.send = await dialog.getByRole('button', { name: /^send$/i }).count() === 1;
                entry.axe = await raw.evaluate(RUN_AXE);
                await dialog.getByRole('textbox').focus();
                await raw.keyboard.press('Escape');
                await dialog.waitFor({ state: 'hidden' });
                entry.dismissed = true;
            }
        } finally { raw.off('request', sent); }
        facts.messagesSent = sends;
        facts.pass = sends === 0 && facts.controls.every(entry => entry.named && entry.textbox && entry.send && entry.dismissed);
    }

    async function capture(page, item, device, state, { axe = true, full = false } = {}) {
        const raw = page.raw, shot = 'shots/' + item.name + '--' + device + '--' + state + '.png';
        if (item.name === 'dashboard-metadata-item') {
            const id = new URLSearchParams(item.address.split('?')[1]).get('id');
            if (!id) throw Error('Metadata item capture needs the selected item ID');
            const selected = '#editItemMetadataPage:not(.hide) .libraryTree li.jstree-node[id=' +
                JSON.stringify(id) + '] > a.jstree-anchor[aria-selected="true"]';
            await raw.locator(selected).waitFor({ state: 'visible', timeout: 15000 });
            // Jellyfin schedules scrollIntoView 500 ms after this tree branch loads.
            // Let it reveal the item before the single viewport reset below.
            await sleep(525);
        }
        const viewportScroll = await timed(raw.evaluate(async () => {
            const before = scrollY;
            window.scrollTo({ top: 0, behavior: 'instant' });
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            return { before, after: scrollY };
        }), 20000, 'capture viewport');
        if (viewportScroll.after !== 0) throw Error('Capture viewport did not return to the top');
        const m = await timed(raw.evaluate(MEASURE), 20000, 'measure');
        m.viewportScroll = viewportScroll;
        if (process.env.VF_HOME_BACKDROP === '1' && ['legacy-details-movie', 'legacy-home-home'].includes(item.name)) {
            m.homeBackdrop = await mountedHomeBackdrop(raw, item, device, m.lookClass);
        }
        if (process.env.VF_DETAILS_INTRO_SYNOPSIS === '1' && item.name === 'legacy-details-movie') {
            m.detailsIntroSynopsis = await detailsIntroSynopsis(raw, c.detailsSynopsis, m.lookClass);
            if (device !== 'tv') m.detailsMetadataSpacing = await detailsMetadataSpacing(raw, m.lookClass);
        }
        if (process.env.VF_DETAILS_STYLESHEET === '1' && item.name === 'legacy-details-movie' && state !== 'forced') {
            m.detailsStylesheet = await raw.evaluate(() => {
                const link = document.getElementById('velvetfin-details');
                return { active: !!link?.sheet && !link.disabled, disabled: link?.disabled };
            });
            if (state === 'off' ? !m.detailsStylesheet.disabled : !m.detailsStylesheet.active) {
                throw Error('The Details stylesheet did not follow the saved look');
            }
        }
        if (process.env.VF_DETAILS_TRACK_CONTROLS === '1' && item.name === 'legacy-details-episode') {
            m.detailsTrackControls = await detailsTrackControls(page, c.episode, m.lookClass && device !== 'tv');
        }
        if (process.env.VF_DETAILS_DARK_LOGO === '1' && item.name === 'legacy-details-movie' && device === 'desktop') {
            const logo = raw.locator('#itemDetailPage:not(.hide) .detailLogo:visible');
            if (m.lookClass) await raw.locator('#itemDetailPage:not(.hide) .detailLogo.mq-logo-dark:visible').waitFor({ state: 'visible' });
            m.detailsDarkLogo = await logo.evaluate(node => {
                const style = getComputedStyle(node);
                return { detected: node.classList.contains('mq-logo-dark'), image: style.backgroundImage.startsWith('url('), filter: style.filter };
            });
            const { detected, image, filter } = m.detailsDarkLogo;
            if (!image || (m.lookClass ? !detected || !/brightness\(0\).*invert\(1\).*drop-shadow/.test(filter) : filter !== 'none')) {
                throw Error('Native Details dark-logo rendering changed: ' + JSON.stringify(m.detailsDarkLogo));
            }
        }
        if (process.env.VF_DETAIL_BACKDROP === '1' && item.name === 'legacy-details-movie' && device !== 'tv') {
            const backdrop = raw.locator('#itemDetailPage:not(.hide) .itemBackdrop');
            // Jellyfin assigns inline artwork here only in its mobile layout.
            const mobileArtwork = DEVICES[device].layout === 'mobile';
            if (mobileArtwork) {
                await raw.waitForFunction(() => document.querySelector('#itemDetailPage:not(.hide) .itemBackdrop')?.style.backgroundImage.startsWith('url('),
                    null, { timeout: 15000 });
            }
            m.detailsBackdrop = await backdrop.evaluate(node => {
                const page = node.closest('#itemDetailPage'), style = getComputedStyle(node);
                const { width, height } = node.getBoundingClientRect();
                const art = page.querySelector('.mq-detail-backdrop');
                const artStyle = art ? getComputedStyle(art) : null;
                const artworkLayer = artStyle ? { painted: artStyle.backgroundImage.startsWith('url('),
                    display: artStyle.display, position: artStyle.position, isolated: getComputedStyle(page).isolation === 'isolate' } : null;
                const wrappers = [page, ...page.querySelectorAll('.detailPageWrapperContainer, .detailPagePrimaryContainer, .detailPageSecondaryContainer')];
                return { nativeInlineArt: node.style.backgroundImage.startsWith('url('), paintsArt: style.backgroundImage.startsWith('url('),
                    knownHero: page.classList.contains('mq-detail-known') && page.classList.contains('mq-detail-hero'),
                    enhanced: page.classList.contains('mq-detail-layout') && document.documentElement.classList.contains('mq-look-on'),
                    width, height, fade: style.animationName, overlay: getComputedStyle(node, '::after').content, artworkLayer,
                    wrapperFills: wrappers.map(wrapper => getComputedStyle(wrapper).backgroundColor) };
            });
            const facts = m.detailsBackdrop;
            const stockFade = mobileArtwork ? 'fadein' : 'backdrop-fadein';
            const art = facts.artworkLayer;
            const ownsArtwork = art?.painted && art.display === 'block' && art.position === 'fixed' && art.isolated &&
                facts.wrapperFills.length >= 4 && facts.wrapperFills.every(fill => /^rgba\([^)]*, 0\)$/.test(fill));
            if (facts.nativeInlineArt !== mobileArtwork || facts.enhanced !== m.lookClass || facts.paintsArt !== (mobileArtwork && !facts.enhanced) ||
                facts.width <= 0 || facts.height <= 0 || facts.overlay !== 'none' ||
                (facts.enhanced ? !facts.knownHero || facts.fade !== 'none' || !ownsArtwork : facts.fade !== stockFade)) {
                rowOf(item, device).error = 'Native Details backdrop artwork, fade or overlay changed: ' + JSON.stringify({ look: m.lookClass, ...facts });
            }
        }
        const measureScrollFrame = process.env.VF_DETAILS_SCROLL_FRAME === '1';
        if ((process.env.VF_DETAILS_MODAL_GUTTERS === '1' || measureScrollFrame) && item.name === 'legacy-details-movie') {
            const detail = raw.locator('#itemDetailPage:not(.hide):visible');
            await detail.waitFor({ state: 'visible', timeout: 10000 });
            const shouldMeasure = ['current', 'forced'].includes(state) && device !== 'tv';
            const collections = shouldMeasure ? await detailsModalGutters(raw, device === 'desktop', measureScrollFrame) : [];
            if (shouldMeasure && process.env.VF_NATIVE_MOTION === '1') {
                m.nativeDetailsMotion = await nativeHoverMotion(raw, detail.locator('.mainDetailButtons .btnPlay:visible').first());
                m.nativeDetailsSecondaryMotion = await nativeHoverMotion(raw, detail.locator('.mainDetailButtons .btnUserRating:visible').first());
            }
            const visibility = await detail.evaluate(node => {
                const { width, height } = node.getBoundingClientRect(), style = getComputedStyle(node);
                const layoutClass = node.classList.contains('mq-detail-layout');
                return { nativePageVisible: width > 0 && height > 0 && style.display !== 'none' && style.visibility === 'visible',
                    layoutClass, enhanced: layoutClass && document.documentElement.classList.contains('mq-look-on') };
            });
            const visibleOpeners = await detail.locator('.mq-detail-collection-button:visible').count();
            m.detailsModalGutters = { ...visibility, visibleOpeners, collections };
            if (collections.some(collection => collection.focus.some(focus => !focus.pass))) {
                rowOf(item, device).error = 'Native Details modal keyboard focus has the wrong ring';
            }
            if (measureScrollFrame) {
                if (shouldMeasure) m.detailsScrollFrame = collections.find(collection => collection.kind === 'similar').scrollFrame;
                else {
                    const nativeFrame = detail.locator('#similarCollapsible [is="emby-scroller"], #similarCollapsible .scrollX').first();
                    m.detailsScrollFrame = await nativeFrame.evaluate(detailsScrollerFrame, undefined, { timeout: 15000 });
                    assertDetailsScroller(m.detailsScrollFrame, false, device === 'desktop');
                }
            }
            if (!visibility.nativePageVisible || visibility.enhanced !== shouldMeasure ||
                (shouldMeasure ? visibleOpeners < 2 : visibleOpeners !== 0) ||
                collections.some(row => !row.itemId || row.sectionWidth <= 0 || row.gridWidth <= 0 || row.cardWidth <= 0 || row.gridDisplay !== 'grid' ||
                !row.closed || !row.openerRestored || !row.retained || !Number.isFinite(row.cardTrackWidth) ||
                Math.abs(row.cardWidth - row.cardTrackWidth) > 0.1 || row.cardMaxWidth !== 'none' ||
                [...row.margins, ...row.gridMargins, ...row.cardMargins, ...row.cardBoxMargins, ...row.padding].some(value => value !== 0))) {
                rowOf(item, device).error = 'Native Details modal grid, gutters or retained controls changed';
            }
        }
        if (process.env.VF_DETAILS_MODAL_GUTTERS === '1' && item.name === 'legacy-details-series') {
            const boxes = raw.locator('#itemDetailPage:not(.hide) #listChildrenCollapsible .cardBox:visible');
            await boxes.first().waitFor({ state: 'visible', timeout: 15000 });
            m.episodeCardBoxes = await boxes.evaluateAll(nodes => nodes.map(node => {
                const card = node.closest('.card');
                const style = getComputedStyle(node);
                return { itemId: card.dataset.id, type: card.dataset.type,
                    enhanced: !!node.closest('.mq-detail-episodes') && document.documentElement.classList.contains('mq-look-on'),
                    margins: [style.marginTop, style.marginRight, style.marginBottom, style.marginLeft].map(Number.parseFloat) };
            }));
            const enhanced = m.lookClass && device !== 'tv';
            if (!m.episodeCardBoxes.length || m.episodeCardBoxes.some(box => !box.itemId || box.type !== 'Season' ||
                box.enhanced !== enhanced || box.margins.some(value => !Number.isFinite(value) || enhanced && value !== 0))) {
                rowOf(item, device).error = 'Native Details child card-box margins changed';
            }
        }
        if (process.env.VF_CARD_BACKGROUND === '1' && ['legacy-details-series', 'legacy-details-season'].includes(item.name)) {
            const selector = item.name === 'legacy-details-series' ? '#listChildrenCollapsible .card[data-type="Season"]' :
                '.listItem[data-type="Episode"]:has(.listItemImage)';
            const child = raw.locator('#itemDetailPage:not(.hide) ' + selector + ':visible').first();
            await child.waitFor({ state: 'visible', timeout: 15000 });
            await child.scrollIntoViewIfNeeded({ timeout: 10000 });
            m.detailsArtworkFit = await cardBackgroundFit(child);
            const expected = m.lookClass && device !== 'tv' ? 'contain' : 'cover';
            if (!m.detailsArtworkFit.itemId || m.detailsArtworkFit.size !== expected ||
                m.detailsArtworkFit.images.some(image => image.fit !== expected)) {
                rowOf(item, device).error = 'Native Details child artwork changed its sizing';
            }
        }
        if (measureScrollFrame && item.name === 'legacy-details-episode') {
            const frame = raw.locator('#itemDetailPage:not(.hide) .moreFromSeasonSection').locator('[is="emby-scroller"], .scrollX').first();
            m.detailsScrollFrame = await frame.evaluate(detailsScrollerFrame, undefined, { timeout: 15000 });
            assertDetailsScroller(m.detailsScrollFrame, m.lookClass && device !== 'tv', device === 'desktop');
        }
        if (process.env.VF_EPISODE_GEOMETRY === '1' && item.name === 'legacy-details-season') {
            const thumbnail = raw.locator('#itemDetailPage:not(.hide) .listItem[data-type="Episode"] .listItemImage:visible').first();
            const position = await raw.evaluate(() => [scrollX, scrollY]);
            try {
                await thumbnail.scrollIntoViewIfNeeded({ timeout: 15000 });
                m.episodeGeometry = await thumbnail.evaluate(node => {
                    const rect = node.getBoundingClientRect(), style = getComputedStyle(node);
                    const x = (Math.max(rect.left, 0) + Math.min(rect.right, innerWidth)) / 2;
                    const y = (Math.max(rect.top, 0) + Math.min(rect.bottom, innerHeight)) / 2;
                    const hit = document.elementFromPoint(x, y);
                    return { itemId: node.closest('.listItem').dataset.id, enhanced: !!node.closest('.mq-detail-layout'),
                        width: rect.width, height: rect.height, ratio: rect.width / rect.height,
                        margins: [style.marginTop, style.marginRight, style.marginBottom, style.marginLeft].map(Number.parseFloat),
                        reachesImage: node.contains(hit), hitAction: hit?.closest('[data-action]')?.getAttribute('data-action') ?? null };
                });
            } finally {
                await raw.evaluate(([left, top]) => window.scrollTo({ left, top, behavior: 'instant' }), position);
            }
            const facts = m.episodeGeometry, enhanced = m.lookClass && device !== 'tv';
            if (!facts.itemId || !facts.reachesImage || facts.width <= 0 || facts.height <= 0 || facts.enhanced !== enhanced ||
                (enhanced && (Math.abs(facts.ratio - 16 / 9) >= 0.03 || facts.margins.some(margin => margin !== 0)))) {
                rowOf(item, device).error = 'Native episode thumbnail geometry or hit target changed';
            }
        }
        if (process.env.VF_EPISODE_GEOMETRY === '1' && ['legacy-details-series', 'legacy-details-season', 'legacy-details-episode'].includes(item.name) && device !== 'tv') {
            const siblings = item.name === 'legacy-details-episode';
            const tile = item.name === 'legacy-details-series' ? '.card[data-type="Season"]' :
                siblings ? '.card[data-type="Episode"]' : '.listItem[data-type="Episode"]';
            const container = siblings ? '.moreFromSeasonSection .itemsContainer' : '.itemsContainer';
            const grid = raw.locator('#itemDetailPage:not(.hide) ' + container + ':has(> ' + tile + '):visible').first();
            await grid.waitFor({ state: 'visible', timeout: 15000 });
            m.detailsGrid = await grid.evaluate((node, selector) => {
                const { display, gridTemplateColumns, columnGap } = getComputedStyle(node);
                const tiles = [...node.querySelectorAll(':scope > ' + selector)];
                return { display, gridTemplateColumns, columnGap, width: node.getBoundingClientRect().width,
                    enhanced: !!node.closest('.mq-detail-episodes') && document.documentElement.classList.contains('mq-look-on'),
                    tileWidths: tiles.map(tile => tile.getBoundingClientRect().width) };
            }, tile);
            const facts = m.detailsGrid;
            if (facts.enhanced !== m.lookClass || facts.width <= 0 || !facts.tileWidths.length || facts.tileWidths.some(width => width <= 0) ||
                (facts.enhanced && (facts.display !== 'grid' || facts.gridTemplateColumns === 'none'))) {
                rowOf(item, device).error = 'Native Season or Episode grid columns or tile widths changed';
            }
            if (facts.enhanced && siblings && device === 'phone' && facts.gridTemplateColumns.trim().split(/\s+/).length !== 1) {
                rowOf(item, device).error = 'Native phone Episode siblings did not retain a single responsive track';
            }
        }
        if (process.env.VF_EPISODE_GEOMETRY === '1' && ['legacy-details-season', 'legacy-details-episode'].includes(item.name)) {
            const season = item.name === 'legacy-details-season';
            const selector = season ? '.itemsContainer:has(.listItem[data-type="Episode"] .listItemImage:visible)' :
                '.moreFromSeasonSection > .sectionTitle.padded-right';
            const section = raw.locator('#itemDetailPage:not(.hide) ' + selector + ':visible').first();
            await section.waitFor({ state: 'visible', timeout: 15000 });
            m.episodeGutters = await section.evaluate(node => {
                const style = getComputedStyle(node);
                return { itemId: new URLSearchParams(location.hash.split('?')[1]).get('id'),
                    width: node.getBoundingClientRect().width, hasContent: !!node.textContent.trim(),
                    section: node.closest('.detailVerticalSection')?.id ?? '',
                    paddedRight: node.classList.contains('padded-right'),
                    enhanced: !!node.closest('.mq-detail-episodes') && document.documentElement.classList.contains('mq-look-on'),
                    padding: [style.paddingInlineStart, style.paddingInlineEnd].map(Number.parseFloat) };
            });
            const facts = m.episodeGutters;
            if (facts.itemId !== (season ? c.season : c.episode) || !facts.hasContent || facts.width <= 0 ||
                facts.enhanced !== (m.lookClass && device !== 'tv') || !facts.padding.every(Number.isFinite) ||
                (facts.enhanced && device === 'desktop' && facts.padding.some(value => value !== 0))) {
                rowOf(item, device).error = 'Native episode heading or grid content and gutter changed';
            }
            if (!season) {
                const title = raw.locator('#itemDetailPage:not(.hide) .itemName.subtitle:visible').first();
                m.episodeHeading = await title.evaluate(node => {
                    const series = node.closest('#itemDetailPage').querySelector('.parentName, .itemName.parentNameLast');
                    if (!series) throw Error('Native Episode series heading did not render');
                    const titleStyle = getComputedStyle(node), seriesStyle = getComputedStyle(series);
                    const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
                    return { title: Number.parseFloat(titleStyle.fontSize), series: Number.parseFloat(seriesStyle.fontSize),
                        seriesOpacity: Number.parseFloat(seriesStyle.opacity), rem, viewport: innerWidth,
                        visible: node.getClientRects().length > 0 && series.getClientRects().length > 0 };
                }, undefined, { timeout: 15000 });
                const heading = m.episodeHeading;
                const expected = Math.max(heading.rem * 1.4, Math.min(heading.viewport * 0.025, heading.rem * 2.4));
                const hierarchy = Math.abs(heading.title - expected) <= 0.02 &&
                    Math.abs(heading.series - heading.rem) <= 0.02 && heading.seriesOpacity === 0.8;
                if (!heading.visible || !(heading.title > 0 && heading.series > 0) || (facts.enhanced && !hierarchy)) {
                    rowOf(item, device).error = 'Native Episode title or series heading is outside its intended hierarchy';
                }
            }
        }
        if (process.env.VF_EPISODE_SYNOPSIS === '1' && item.name === 'legacy-details-season') {
            const episode = raw.locator('#itemDetailPage:not(.hide) .listItem[data-type="Episode"]:has(.listItem-overview)').first();
            await episode.waitFor({ state: 'attached', timeout: 15000 });
            m.episodeSynopsis = await episode.evaluate(node => {
                const overview = node.querySelector('.listItem-overview');
                const bottom = node.querySelector('.listItem-bottomoverview');
                const text = overview.textContent.trim();
                return {
                    itemId: node.dataset.id,
                    matchingText: text.length > 0 && text === bottom?.textContent.trim(),
                    narrow: matchMedia('(max-width: 50em)').matches,
                    enhanced: !!node.closest('.mq-detail-episodes') && document.documentElement.classList.contains('mq-look-on'),
                    overviewVisible: overview.getClientRects().length > 0,
                    bottomVisible: !!bottom?.getClientRects().length
                };
            });
            const facts = m.episodeSynopsis;
            if (!facts.itemId || !facts.matchingText || facts.enhanced !== (m.lookClass && device !== 'tv') ||
                facts.overviewVisible !== (!facts.enhanced && !facts.narrow) ||
                facts.bottomVisible !== (!facts.enhanced && facts.narrow)) {
                rowOf(item, device).error = 'Native episode synopsis visibility or text changed';
            }
        }
        if (process.env.VF_DETAIL_NEXT_MARGIN === '1' && item.name === 'legacy-details-series') {
            const next = raw.locator('#itemDetailPage:not(.hide) .nextUpSection:not(.hide):visible');
            const episode = next.locator('.nextUpItems .card[data-id="' + c.nextEpisode + '"]:visible').first();
            await episode.waitFor({ state: 'visible', timeout: 15000 });
            m.nextUpMargin = await episode.evaluate(card => {
                const section = card.closest('.nextUpSection'), style = getComputedStyle(section);
                const { width, height } = section.getBoundingClientRect();
                const grid = card.closest('.nextUpItems'), gridStyle = getComputedStyle(grid);
                const contentWidth = grid.getBoundingClientRect().width -
                    ['paddingLeft', 'paddingRight', 'borderLeftWidth', 'borderRightWidth'].reduce((sum, key) => sum + parseFloat(gridStyle[key]), 0);
                const title = getComputedStyle(section.querySelector('.sectionTitle'));
                const box = getComputedStyle(card.querySelector('.cardBox'));
                return { episodeId: card.dataset.id, width, height, contentWidth, cardWidth: card.getBoundingClientRect().width,
                    backdrop: card.classList.contains('overflowBackdropCard') && !card.classList.contains('overflowBackdropCard-textCard'),
                    enhanced: !!section.closest('.mq-detail-next') && document.documentElement.classList.contains('mq-look-on'),
                    titleInsets: [title.marginBlockStart, title.marginBlockEnd, title.paddingBlockStart, title.paddingBlockEnd].map(Number.parseFloat),
                    titleGap: Number.parseFloat(getComputedStyle(document.documentElement).fontSize) * 0.75,
                    artworkMargins: [box.marginInlineStart, box.marginInlineEnd].map(Number.parseFloat),
                    margins: [style.marginTop, style.marginRight, style.marginBottom, style.marginLeft].map(Number.parseFloat) };
            });
            const facts = m.nextUpMargin;
            if (facts.episodeId !== c.nextEpisode || facts.enhanced !== (m.lookClass && device !== 'tv') ||
                facts.width <= 0 || facts.height <= 0 || !facts.backdrop || facts.cardWidth <= 0 ||
                (facts.enhanced && (facts.margins.some(margin => margin !== 0) || Math.abs(facts.cardWidth - facts.contentWidth) > 0.5 ||
                    facts.artworkMargins.some(margin => margin !== 0) ||
                    !facts.titleInsets.every((inset, index) => Math.abs(inset - (index === 1 ? facts.titleGap : 0)) <= 0.02)))) {
                rowOf(item, device).error = 'Native Next Up episode or panel, heading and artwork geometry changed';
            }
            if (process.env.VF_CARD_BACKGROUND === '1') {
                m.artworkFit = await cardBackgroundFit(episode);
                const expected = m.artworkFit.artContain ? 'contain' : 'cover';
                if (m.artworkFit.itemId !== c.nextEpisode || (facts.enhanced && m.artworkFit.size !== expected))
                    rowOf(item, device).error = 'Native Next Up background changed its sizing';
            }
        }
        if (process.env.VF_DETAIL_ACTION_MARGINS === '1' && item.name === 'legacy-details-movie') {
            const actions = raw.locator('#itemDetailPage:not(.hide) .mainDetailButtons button.detailButton:visible');
            await actions.first().waitFor({ state: 'visible', timeout: 15000 });
            m.detailActionMargins = await actions.evaluateAll(buttons => ({
                itemId: new URLSearchParams(location.hash.split('?')[1]).get('id'),
                layout: [...document.documentElement.classList].find(name => /^layout-(desktop|mobile|tv)$/.test(name)),
                direction: getComputedStyle(buttons[0]).direction,
                paint: Object.fromEntries(['raised', 'text', 'play'].map(name => [name,
                    getComputedStyle(document.documentElement).getPropertyValue(name === 'play' ? '--mq-play-bg-rgb' : '--mq-' + name + '-rgb').trim()])),
                actions: buttons.map(button => {
                    const action = [...button.classList].find(name => name.startsWith('btn'));
                    const style = getComputedStyle(button), { width, height } = button.getBoundingClientRect();
                    return { action, width, height, background: style.backgroundColor,
                        margins: [style.marginTop, style.marginRight, style.marginBottom, style.marginLeft].map(Number.parseFloat) };
                })
            }));
            const facts = m.detailActionMargins;
            if (facts.itemId !== c.movie || !facts.layout || facts.direction !== direction || facts.actions.length < 2 ||
                facts.actions.some(button => !button.action || button.width <= 0 || button.height <= 0 || button.margins.some(margin => margin !== 0))) {
                rowOf(item, device).error = 'Native Details action margins or geometry changed';
            }
        }
        if (process.env.VF_DIRECTION) {
            const expected = process.env.VF_DIRECTION, language = expected === 'rtl' ? 'ar' : 'en';
            if (m.locale.language.split('-')[0] !== language || ['root', 'body', 'computed'].some(key => m.locale[key] !== expected)) throw Error('Native locale does not match ' + expected + ': ' + JSON.stringify(m.locale));
        }
        if (process.env.VF_BUTTON_ICONS === '1') {
            m.buttonIcons = await raw.evaluate(() => [...document.querySelectorAll('.MuiButton-root:not(.MuiButton-loading) > .MuiButton-startIcon, .MuiButton-root:not(.MuiButton-loading) > .MuiButton-endIcon')].flatMap(icon => {
                const button = icon.parentElement, rect = icon.getBoundingClientRect(), box = button.getBoundingClientRect();
                if (!rect.width || !rect.height || button.closest('.hide') || getComputedStyle(button).visibility === 'hidden') return [];
                const text = [], walker = document.createTreeWalker(button, NodeFilter.SHOW_TEXT);
                while (walker.nextNode()) {
                    const node = walker.currentNode;
                    if (!node.textContent.trim() || node.parentElement.closest('.MuiButton-startIcon,.MuiButton-endIcon')) continue;
                    const range = document.createRange(); range.selectNodeContents(node);
                    for (const part of range.getClientRects()) if (part.width && part.height) text.push({ left: part.left, right: part.right });
                }
                if (!text.length) return [];
                const left = Math.min(...text.map(part => part.left)), right = Math.max(...text.map(part => part.right));
                const rtl = getComputedStyle(button).direction === 'rtl', start = icon.classList.contains('MuiButton-startIcon');
                const gap = start ? (rtl ? rect.left - right : left - rect.right) : (rtl ? left - rect.right : rect.left - right);
                return [{ name: button.textContent.trim(), kind: start ? 'start' : 'end', width: box.width, gap, pass: gap >= 7.5 }];
            }));
            if (item.route === '#/dashboard' && !['start', 'end'].every(kind => m.buttonIcons.some(icon => icon.kind === kind))) throw Error('Native dashboard icon fixture is incomplete');
            if (m.buttonIcons.some(icon => !icon.pass)) rowOf(item, device).error = 'Native button icon overlaps its label or loses the native gap';
        }
        if (item.nativePanel) {
            m.nativePanel = { id: item.nativePanel, selected: await raw.locator('#' + item.nativePage + ':not(.hide):visible #' + item.nativePanel).evaluate(node => {
                for (let parent = node; parent; parent = parent.parentElement) {
                    const style = getComputedStyle(parent);
                    if (parent.hidden || parent.classList.contains('hide') || style.display === 'none' || style.visibility === 'hidden') return false;
                }
                return true;
            }) };
            if (!m.nativePanel.selected) rowOf(item, device).error = 'The requested native legacy tab is not selected';
        }
        if (process.env.VF_TABLE_TEXT === '1') {
            await raw.evaluate(() => document.fonts.ready.then(() => undefined));
            m.tableText = await raw.locator('.MuiTable-root').evaluateAll(tables => tables.map(table => ({
                headers: [...table.querySelectorAll('th')].map(node => ({ text: node.textContent, width: node.getBoundingClientRect().width })),
                cells: [...table.querySelectorAll('td, td *')].flatMap(node => {
                    const style = getComputedStyle(node), rect = node.getBoundingClientRect();
                    if (!rect.width || !rect.height || style.textOverflow !== 'ellipsis' || !node.textContent.trim()) return [];
                    const range = document.createRange(); range.selectNodeContents(node);
                    return [{ text: node.textContent.trim(), column: node.closest('td').cellIndex, textWidth: range.getBoundingClientRect().width,
                        tag: node.tagName, classes: node.className, width: rect.width, clientWidth: node.clientWidth, scrollWidth: node.scrollWidth,
                        clipped: node.scrollWidth > node.clientWidth + 1, font: style.font, spacing: style.letterSpacing,
                        padding: [style.paddingLeft, style.paddingRight], whiteSpace: style.whiteSpace }];
                })
            })));
            // Keep the affected Activity Type column in the native scroller's
            // viewport for screenshot review, including narrow screens.
            const type = raw.locator('.MuiTable-root th').filter({ hasText: /^Type/ });
            if (await type.count() === 1) await type.scrollIntoViewIfNeeded();
        }
        if (process.env.VF_TV_FOCUS === '1') {
            const card = raw.locator('.card[data-userid]:visible').first();
            await card.waitFor({ state: 'visible' });
            await raw.keyboard.press('Tab');
            const target = await card.evaluate(node => node.tabIndex >= 0) ? card : card.locator('a.cardContent');
            await target.focus();
            await target.evaluate(node => Promise.all(node.getAnimations().map(animation => animation.finished)));
            m.tvFocus = await target.evaluate(node => {
                const read = element => { const style = getComputedStyle(element); return { tag: element.tagName, classes: element.className, tabIndex: element.tabIndex, radius: [style.borderTopLeftRadius, style.borderTopRightRadius, style.borderBottomRightRadius, style.borderBottomLeftRadius], shadow: style.boxShadow, outline: style.outline, offset: style.outlineOffset }; };
                const card = node.closest('.card');
                const bounds = node.getBoundingClientRect(), clips = [];
                for (let parent = node.parentElement; parent; parent = parent.parentElement) {
                    const style = getComputedStyle(parent), rect = parent.getBoundingClientRect();
                    const paint = /\b(paint|content|strict)\b/.test(style.contain);
                    const x = (paint || /^(hidden|clip|auto|scroll)$/.test(style.overflowX)) && (bounds.left < rect.left - 1 || bounds.right > rect.right + 1);
                    const y = (paint || /^(hidden|clip|auto|scroll)$/.test(style.overflowY)) && (bounds.top < rect.top - 1 || bounds.bottom > rect.bottom + 1);
                    if (x || y) clips.push({ classes: parent.className, contain: style.contain, x, y });
                }
                return { tv: document.documentElement.classList.contains('layout-tv'), focused: document.activeElement === node, visibleFocus: node.matches(':focus-visible'), target: read(node), card: read(card), box: read(card.querySelector('.cardBox')), scalable: read(card.querySelector('.cardScalable')), clips };
            });
            if (!m.tvFocus.tv || !m.tvFocus.focused || !m.tvFocus.visibleFocus) rowOf(item, device).error = 'Native TV card did not receive keyboard focus';
            if (m.tvFocus.target.tag !== 'A' || m.tvFocus.card.tabIndex >= 0 || m.tvFocus.target.radius.slice(0, 2).some((radius, index) => radius !== m.tvFocus.box.radius[index])) rowOf(item, device).error = 'Native Users focus no longer follows its link and card corners';
            if (m.sheetOn && m.lookClass && m.tvFocus.clips.length) rowOf(item, device).error = 'The enabled look clips native TV focus';
        }
        if (process.env.VF_LIBRARY_FALLBACK === '1') {
            const tiles = raw.locator('.cardContent:is(.defaultCardBackground2, .defaultCardBackground3):visible');
            m.libraryFallback = await tiles.evaluateAll(nodes => nodes.map(node => {
                const text = node.querySelector('.cardImageContainer > .cardDefaultText');
                const card = node.closest('.card'), rect = node.getBoundingClientRect();
                return { classes: node.className, fill: getComputedStyle(node).backgroundColor,
                    text: text?.textContent, ink: text && getComputedStyle(text).color,
                    box: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
                    actions: [...card.querySelectorAll('button')].map(button => ({ classes: button.className, title: button.title, ink: getComputedStyle(button).color, fill: getComputedStyle(button).backgroundColor,
                        unshaded: button.closest('a')?.previousElementSibling === node && !button.classList.contains('cardOverlayButton-centered') })) };
            }));
            // The legacy name hash gives this fixture's Studios colour 3 only;
            // the modern fixture contains both light colours. Never accept an empty sample.
            const requiredColours = item.app === 'legacy' && item.nativePanel === 'studiosTab' ? [3] : [2, 3];
            for (const colour of requiredColours) if (!m.libraryFallback.some(tile => tile.classes.split(' ').includes('defaultCardBackground' + colour))) throw Error('Missing native fallback colour ' + colour);
            for (const tile of m.libraryFallback) {
                if (!tile.text || !tile.ink) throw Error('Native fallback text is missing');
                const bg = tile.fill.match(/[\d.]+/g).map(Number), fg = tile.ink.match(/[\d.]+/g).map(Number), alpha = fg[3] ?? 1;
                tile.contrast = contrast(fg.slice(0, 3).map((value, i) => value * alpha + bg[i] * (1 - alpha)), bg.slice(0, 3));
                if (tile.contrast < 4.5) rowOf(item, device).error = 'Native fallback text contrast is below 4.5:1';
                for (const action of tile.actions.filter(action => action.unshaded)) {
                    const ink = action.ink.match(/[\d.]+/g).map(Number), opacity = ink[3] ?? 1;
                    action.contrast = contrast(ink.slice(0, 3).map((value, i) => value * opacity + bg[i] * (1 - opacity)), bg.slice(0, 3));
                    if (action.contrast < 3) rowOf(item, device).error = 'Native fallback action contrast is below 3:1';
                }
            }
        }
        if (process.env.VF_GUIDE_SCROLL === '1' && /^(?:modern|legacy)-livetv-tab-1$/.test(item.name)) {
            m.guideScroll = await keyboardScroll(raw, { selector: '.timeslotHeaders.scrollX.guideScroller',
                preceding: raw.locator('.btnGuideViewSettings:visible'), label: 'Native guide time header' });
        }
        if (process.env.VF_LOG_SCROLL === '1' && item.name === 'dashboard-logs-file') {
            m.logScroll = await keyboardScroll(raw, { selector: '#logPage code > pre',
                preceding: raw.locator('#logPage .MuiButtonGroup-root:visible').first().locator('button').last(),
                label: 'Native log output', requireOverflow: false });
        }
        if (process.env.VF_PLUGIN_SEARCH === '1' && item.name === 'dashboard-plugins') m.pluginSearch = await pluginSearch(raw);
        if (process.env.VF_WIZARD_LIBRARY_MENU === '1' && item.name === 'wizard-wizard-library') {
            const menus = raw.locator('#wizardLibraryPage #divVirtualFolders button.btnCardMenu:visible');
            const names = await menus.evaluateAll(buttons => buttons.map(button => {
                const title = button.closest('.cardFooter').querySelector('.cardText:not(.cardText-secondary)')?.textContent.trim();
                return { title, name: button.getAttribute('aria-label') };
            }));
            if (names.length !== 8 || names.some(({ title, name }) => !title || name !== 'More options for ' + title)) {
                throw Error('Native wizard library menu names are missing or incorrect');
            }
            await menus.first().click();
            const edit = nativeAction(raw, 'edit');
            await edit.waitFor({ state: 'visible', timeout: 5000 });
            const point = await edit.evaluate(button => {
                const backdrop = button.closest('.dialogContainer');
                const corners = [[4, 4], [innerWidth - 4, 4], [4, innerHeight - 4], [innerWidth - 4, innerHeight - 4]];
                return backdrop && corners.find(([x, y]) => document.elementFromPoint(x, y) === backdrop);
            });
            if (!point) throw Error('Native wizard menu backdrop is not reachable');
            await raw.mouse.click(...point);
            await edit.waitFor({ state: 'hidden', timeout: 5000 });
            m.wizardLibraryMenus = { named: names.length, opened: true, dismissed: true };
        }
        if (process.env.VF_LIBRARY_A11Y === '1' && (item.route === '#/movies' || item.name === 'modern-tv-tab-1')) {
            m.libraryCards = await raw.locator('.card[data-id]:visible').evaluateAll(cards => cards.map(card => {
                const facts = node => ({ tag: node.tagName, classes: node.className, role: node.getAttribute('role'), label: node.getAttribute('aria-label'), labelledby: node.getAttribute('aria-labelledby'), title: node.title, text: node.textContent.trim().slice(0, 160) });
                return { title: [...card.querySelectorAll('.cardText')].map(node => node.textContent.trim()),
                    media: [...card.querySelectorAll('.cardContent .cardImageContainer')].map(node => ({ ...facts(node), background: !!node.style.backgroundImage, children: [...node.children].map(facts), images: [...node.querySelectorAll('img')].map(image => ({ ...facts(image), alt: image.getAttribute('alt') })) })),
                    links: [...card.querySelectorAll('a.cardImageContainer')].map(facts),
                    progress: [...card.querySelectorAll('[role="progressbar"]')].map(node => ({ ...facts(node), now: node.getAttribute('aria-valuenow'), min: node.getAttribute('aria-valuemin'), max: node.getAttribute('aria-valuemax') })) };
            }));
            if (!m.libraryCards.length) throw Error('No native library cards were rendered');
            const images = m.libraryCards.flatMap(card => card.media.flatMap(media => media.images));
            m.libraryImageAlternatives = { count: images.length, decorative: images.filter(image => image.alt === '').length,
                unnamed: images.filter(image => image.alt === null && !image.label && !image.labelledby && !image.title && !['none', 'presentation'].includes(image.role)).length };
            if (!images.length || m.libraryImageAlternatives.unnamed) rowOf(item, device).error = 'Native library thumbnails have no image alternative';
            const bars = m.libraryCards.flatMap(card => card.progress);
            if (item.route === '#/movies' && !bars.length || bars.some(bar => !bar.label && !bar.labelledby && !bar.title || [bar.now, bar.min, bar.max].some(value => value === null || !Number.isFinite(Number(value))) || Number(bar.now) < Number(bar.min) || Number(bar.now) > Number(bar.max))) rowOf(item, device).error = 'Native library resume bars are unnamed or outside their range';
        }
        if (process.env.VF_LEGACY_RESUME_FILL === '1' && item.name === 'legacy-movies-tab-0') {
            m.legacyResumeFill = await legacyResumeFill(raw, api, m.lookClass);
        }
        if (process.env.VF_LEGACY_COUNT_BADGE === '1' && item.name === 'legacy-tv-tab-0') {
            m.legacyCountBadge = await legacyCountBadge(raw, api, m.lookClass);
        }
        if (process.env.VF_APPBAR_SHADOW === '1' && ['modern-home-home', 'modern-details-movie'].includes(item.name)) {
            m.appBarShadow = await appBarShadow(raw, item, m.lookClass);
        }
        if (process.env.VF_BUTTON_GROUP === '1' && item.route === '#/movies') {
            const group = raw.locator('.MuiButtonGroup-root:visible').filter({ has: raw.getByTitle('Shuffle', { exact: true }) });
            m.buttonGroup = await group.evaluate(node => {
                const direction = getComputedStyle(node).direction;
                const buttons = [...node.querySelectorAll('button.MuiButtonGroup-groupedContainedHorizontal')].map(button => {
                    const s = getComputedStyle(button), r = button.getBoundingClientRect();
                    return { title: button.title, corners: [s.borderStartStartRadius, s.borderStartEndRadius, s.borderEndStartRadius, s.borderEndEndRadius], divider: s.borderInlineEndWidth, left: r.left, right: r.right, disabled: button.disabled };
                });
                return { direction, buttons };
            });
            const { buttons, direction } = m.buttonGroup;
            if (buttons.length < 2 || !buttons.some(b => /play/i.test(b.title)) || !buttons.some(b => b.title === 'Shuffle')) throw Error('Native library play/shuffle group is missing');
            m.buttonGroup.pass = buttons.every((button, i) => {
                const joinedStart = i === 0 || [button.corners[0], button.corners[2]].every(value => value === '0px');
                const joinedEnd = i === buttons.length - 1 || [button.corners[1], button.corners[3]].every(value => value === '0px') && parseFloat(button.divider) > 0;
                const gap = i === 0 ? 0 : direction === 'rtl' ? buttons[i - 1].left - button.right : button.left - buttons[i - 1].right;
                return joinedStart && joinedEnd && Math.abs(gap) <= 1 && !button.disabled;
            }) && buttons[0].corners[0] !== '0px' && buttons.at(-1).corners[1] !== '0px';
            if (!m.buttonGroup.pass) rowOf(item, device).error = 'Native library buttons do not form one joined group';
        }
        if (process.env.VF_SELECT_FOCUS === '1') {
            const selects = raw.locator('select.emby-select-withcolor:visible:enabled');
            if (!await selects.count()) throw Error('No native focused select was rendered');
            m.selectFocus = [];
            const previousFocus = await raw.evaluateHandle(() => document.activeElement);
            try {
                for (const select of await selects.all()) {
                    const before = await select.inputValue();
                    await select.focus();
                    if (m.sheetOn && m.lookClass) await select.evaluate(node => new Promise((resolve, reject) => {
                        const style = getComputedStyle(node);
                        const accent = style.getPropertyValue('--mq-accent-text-rgb').trim() || style.getPropertyValue('--mq-accent-rgb').trim();
                        if (!accent) return reject(Error('Enabled look has no focus accent'));
                        const expected = 'rgb(' + accent.split(/\s+/).join(', ') + ')';
                        const deadline = performance.now() + 2000;
                        const read = () => {
                            if (getComputedStyle(node).borderTopColor === expected) return resolve();
                            if (performance.now() >= deadline) return reject(Error('Native select focus did not reach the lifted accent'));
                            requestAnimationFrame(read);
                        };
                        read();
                    }));
                    else await sleep(350);
                    m.selectFocus.push(await select.evaluate((node, before) => ({
                        focused: document.activeElement === node,
                        unchangedValue: node.value === before,
                        border: getComputedStyle(node).borderTopColor,
                        accent: getComputedStyle(node).getPropertyValue('--mq-accent-text-rgb').trim()
                    }), before));
                    await select.evaluate(node => node.blur());
                }
            } finally {
                await previousFocus.evaluate(node => node?.isConnected && node.focus());
                await previousFocus.dispose();
            }
            if (m.selectFocus.some(select => !select.focused || !select.unchangedValue)) throw Error('Native select focus changed its value or failed');
        }
        if (process.env.VF_ADMIN_FOCUS === '1' && m.adminClass && m.dashboardSheetOn) {
            m.adminFocus = await adminFocusControls(raw);
            if (m.adminFocus.some(focus => !focus.pass)) rowOf(item, device).error = 'Native admin keyboard focus has the wrong ring';
        }
        if (process.env.VF_HELP_FONT === '1') {
            const mui = '.MuiTypography-root,.MuiButtonBase-root,.MuiInputBase-root,.MuiFormLabel-root,.MuiFormHelperText-root,.MuiMenuItem-root,.MuiListItemText-primary,.MuiListItemText-secondary,.MuiTab-root,.MuiChip-root,.MuiTooltip-tooltip';
            m.typography = await raw.locator('.sectionTitle:visible,.sectionTitle-cards:visible,' + mui.split(',').map(selector => selector + ':visible').join(',')).evaluateAll(nodes => {
                const pageFont = getComputedStyle(document.body).fontFamily;
                return nodes.map(node => ({
                    section: node.matches('.sectionTitle,.sectionTitle-cards'),
                    font: getComputedStyle(node).fontFamily,
                    weight: getComputedStyle(node).fontWeight,
                    pageFont
                }));
            });
            if (!m.typography.length) rowOf(item, device).error = 'No native typography controls were rendered';
            else if (m.sheetOn && (m.lookClass || m.adminClass) && m.typography.some(node => node.section ? node.weight !== '650' : node.font.split(',')[0] !== node.pageFont.split(',')[0])) {
                rowOf(item, device).error = 'Native typography does not use its configured font or section weight';
            }
            m.filledInputRadii = await raw.locator('.MuiFilledInput-root:visible').evaluateAll(nodes => nodes.map(node => {
                const style = getComputedStyle(node);
                return { field: node.querySelector('input,textarea')?.name || null,
                    corners: [style.borderTopLeftRadius, style.borderTopRightRadius, style.borderBottomRightRadius, style.borderBottomLeftRadius]
                        .map(Number.parseFloat),
                    expected: Number.parseFloat(style.getPropertyValue('--mq-radius')) * 0.6 };
            }));
            if (item.app === 'modern' && item.route === '#/mypreferencesdisplay' &&
                !m.filledInputRadii.some(input => input.field === 'customCss')) {
                rowOf(item, device).error = 'Native Display filled Custom CSS input was not rendered';
            } else if (m.sheetOn && (m.lookClass || m.adminClass) && m.filledInputRadii.some(input =>
                !Number.isFinite(input.expected) || input.corners.some(corner =>
                    !Number.isFinite(corner) || Math.abs(corner - input.expected) > 0.01))) {
                rowOf(item, device).error = 'Native filled input corners do not use the configured radius';
            }
        }
        if (process.env.VF_HELP_FONT === '1' && item.app === 'modern' && item.route === '#/mypreferencesdisplay') {
            m.helpFonts = await raw.locator('.MuiFormHelperText-root:visible').evaluateAll(nodes => {
                const pageFont = getComputedStyle(document.body).fontFamily;
                return nodes.map(node => ({ font: getComputedStyle(node).fontFamily, pageFont }));
            });
            if (!m.helpFonts.length) rowOf(item, device).error = 'No native Display helper text was rendered';
            // Native body text has extra CJK fallbacks that MUI's helpers omit.
            // Compare the leading face, retaining both complete stacks for opt-out comparison.
            else if (m.helpFonts.some(help => help.font.split(',')[0] !== help.pageFont.split(',')[0])) rowOf(item, device).error = 'Native Display help does not use the page font';
        }
        if (process.env.VF_AVATARS === '1' && item.route === '#/dashboard') {
            const rgb = value => value.startsWith('#') ? value.slice(1).match(/../g).map(v => parseInt(v, 16)) : value.match(/[\d.]+/g).slice(0, 3).map(Number);
            m.avatars = await raw.locator('.MuiAvatar-root:visible').evaluateAll(nodes => nodes.flatMap(node => {
                const icon = node.querySelector('svg');
                if (!icon) return [];
                const style = getComputedStyle(node);
                return [{ color: getComputedStyle(icon).color, background: style.backgroundColor, warningFill: style.getPropertyValue('--jf-palette-warning-main').trim() }];
            }));
            for (const avatar of m.avatars) {
                avatar.warning = JSON.stringify(rgb(avatar.background)) === JSON.stringify(rgb(avatar.warningFill));
                avatar.contrast = contrast(rgb(avatar.color), rgb(avatar.background));
                avatar.pass = avatar.contrast >= 3;
            }
            if (!m.avatars.some(avatar => avatar.warning)) rowOf(item, device).error = 'No native warning avatar was rendered';
            else if (m.avatars.some(avatar => !avatar.pass)) rowOf(item, device).error = 'Native avatar contrast is below 3:1';
        }
        m.redirected = routeOf(m.address) !== routeOf(item.address);
        m.consoleErrors = page.console.slice(page.mark.console).filter(e => e.type === 'error').map(e => e.text.slice(0, 200)).concat(page.exceptions.slice(page.mark.exceptions).map(e => 'exception: ' + e.text.slice(0, 200)));
        m.badResponses = page.badResponses.slice(page.mark.bad).map(e => e.status + ' ' + e.url.replace(base, '/').slice(0, 120));
        m.shot = shot;
        await timed(raw.screenshot({ path: path.join(out, shot), animations: 'disabled', scale: 'css' }), 30000, 'screenshot');
        if (full && m.scrollHeight > m.innerHeight * 1.15) {
            m.fullShot = shot.replace('.png', '-full.png');
            await timed(raw.screenshot({ path: path.join(out, m.fullShot), fullPage: true, clip: { x: 0, y: 0, width: m.innerWidth, height: Math.min(m.scrollHeight, m.innerHeight * 3) }, animations: 'disabled', scale: 'css' }), 30000, 'screenshot');
        }
        if (axe) {
            await raw.evaluate(source => { if (!window.axe) (0, eval)(source); }, AXE);
            m.axe = await timed(raw.evaluate(RUN_AXE), 90000, 'axe');
        }
        if (process.env.VF_RTL_HOME === '1' && item.name === 'modern-home-home' && state === 'current') {
            m.rtlHome = await rtlHome(raw, out, device, direction);
        }
        if (process.env.VF_HOME_ART_FOCUS === '1' && item.name === 'modern-home-home' && state === 'current' && device === 'desktop') {
            const hit = raw.locator('.mqh-row--poster .mqh-card[data-id] .mqh-hit:visible').first();
            const previouslyFocused = await raw.evaluateHandle(() => document.activeElement);
            try {
                await raw.keyboard.press('Tab');
                await hit.focus();
                m.homeArtFocus = await hit.evaluate(node => {
                    const style = getComputedStyle(node.querySelector('.mqh-art'));
                    const expected = 'rgb(' + style.getPropertyValue('--mq-focus-rgb').trim().split(/\s+/).join(', ') + ')';
                    return { focused: document.activeElement === node && node.matches(':focus-visible'),
                        shadow: style.boxShadow, expected, transition: style.transitionProperty };
                });
                if (!m.homeArtFocus.focused || !m.homeArtFocus.shadow.includes(m.homeArtFocus.expected) ||
                    m.homeArtFocus.transition.includes('box-shadow')) {
                    rowOf(item, device).error = 'Native Home card loses its immediate artwork focus ring';
                }
                const rowLink = raw.locator('.mqh-row-link:visible').first();
                await rowLink.focus();
                m.homeRowLinkFocus = await rowLink.evaluate(node => {
                    const style = getComputedStyle(node);
                    return { focused: document.activeElement === node && node.matches(':focus-visible'),
                        width: Number.parseFloat(style.outlineWidth), offset: Number.parseFloat(style.outlineOffset),
                        style: style.outlineStyle, color: style.outlineColor };
                });
                const outline = m.homeRowLinkFocus;
                if (!outline.focused || outline.style !== 'solid' || outline.width < 3 || outline.color !== m.homeArtFocus.expected) {
                    rowOf(item, device).error = 'Native Home row link loses its keyboard focus ring';
                }
            } finally {
                try {
                    await previouslyFocused.evaluate(node => {
                        document.activeElement?.blur?.();
                        node?.focus?.({ preventScroll: true });
                        window.scrollTo({ top: 0, behavior: 'instant' });
                    });
                } finally { await previouslyFocused.dispose(); }
            }
        }
        if (process.env.VF_FEATURED_DOTS === '1' && item.name === 'modern-home-home' && state === 'current') {
            m.featuredDots = await featuredDots(raw, direction);
        }
        if (process.env.VF_HOME_ACTION_SIZES === '1' && item.name === 'modern-home-home' && state === 'current') {
            const hero = raw.locator('.mqh-hero:visible').first();
            const action = process.env.VF_FEATURED_RESUME === '1' ? 'resume' : 'play';
            const playback = `.mqh-btn--play[data-action="${action}"]`;
            const activePlay = hero.locator(`.mqh-slide.is-active ${playback}`);
            if (!await activePlay.isVisible()) {
                const index = await hero.locator('.mqh-slide').evaluateAll((slides, selector) =>
                    slides.findIndex(slide => slide.querySelector(selector)), playback);
                if (index < 0) throw Error('The Featured fixture needs a title with the requested action');
                await hero.locator('.mqh-dot').nth(index).click();
            }
            await activePlay.waitFor({ state: 'visible' });
            m.homeActionSizes = await hero.locator('.mqh-slide.is-active .mqh-actions').evaluate(row => {
                const targets = ['.mqh-btn--play', '.mqh-hero-fav,.mqh-mobile-list'].map(selector => {
                    const target = row.querySelector(selector), { width, height, left, top } = target.getBoundingClientRect();
                    const icon = target.querySelector('svg').getBoundingClientRect();
                    const hit = document.elementFromPoint(left + width / 2, top + height / 2);
                    return { width, height, icon: [icon.width, icon.height], hit: target.contains(hit),
                        action: target.getAttribute('data-action'), label: target.textContent.trim() };
                });
                const direction = getComputedStyle(row).direction;
                const bar = row.closest('.mqh-slide').querySelector('.mqh-resume .mqh-bar');
                let resume = null;
                if (bar) {
                    const track = bar.getBoundingClientRect(), fill = bar.firstElementChild.getBoundingClientRect();
                    resume = { width: track.width, height: track.height, filled: fill.width,
                        start: direction === 'rtl' ? track.right - fill.right : fill.left - track.left };
                }
                return { margin: getComputedStyle(row).marginBlockStart, direction, targets, resume };
            });
            if (m.homeActionSizes.targets.some(target => !target.hit || target.width <= 0 || target.height <= 0 || target.icon.some(size => size <= 0))) {
                throw Error('The actual Featured controls are clipped or missing an icon');
            }
            const resume = m.homeActionSizes.resume;
            if (action === 'resume' && (!resume || resume.height !== 4 || Math.abs(resume.filled / resume.width - 0.4) > 0.01 || Math.abs(resume.start) > 0.05)) {
                throw Error('The real Featured indicator does not reflect its saved position');
            }
        }
        if (process.env.VF_SERVICE_POINTER === '1' && item.name === 'modern-home-home' && state === 'current') {
            m.servicePointer = await serviceLayout(raw, api, direction);
        }
        if (process.env.VF_SERVICE_BAR_HEADING === '1' && item.name === 'modern-home-home' && state === 'current') {
            m.serviceBarHeading = await serviceLayout(raw, api, direction, 'bar');
        }
        if (process.env.VF_RESUME_LABELS === '1' && item.name === 'modern-home-home' && device === 'desktop' && state === 'current') {
            m.resumeLabels = await resumeLabels(raw, api);
        }
        if (process.env.VF_EPISODE_DATES === '1' && item.name === 'modern-home-home' && state === 'current') {
            m.episodeDates = await episodeDates(raw, api);
            if (!m.episodeDates.passed) rowOf(item, device).error = m.episodeDates.errors.join('; ');
        }
        if (process.env.VF_HOME_MYLIST === '1' && item.name === 'modern-home-home' && device === 'desktop' && state === 'current') {
            const facts = rowOf(item, device).homeMyList = { steps: [] };
            m.homeMyList = facts;
            await homeMyList(raw, base, api, facts);
        }
        if (process.env.VF_CUSTOMIZE_SAVE_FOCUS === '1' && item.name === 'modern-home-home' && device === 'desktop' && state === 'current') {
            m.customizeSaveFocus = await customizeSaveFocus(raw, base, api);
        }
        if (process.env.VF_CUSTOMIZE_TOUCH_SIZES === '1' && item.name === 'modern-home-home' && device === 'phone' && state === 'current') {
            m.customizeTouchSizes = await customizeTouchSizes(raw);
        }
        if (process.env.VF_LEGACY_PHONE_HEADER === '1' && item.app === 'legacy' && device === 'phone') {
            const actions = raw.locator('.skinHeader .headerRight:visible');
            await actions.locator('.mqx-hbtn:visible').waitFor({ state: 'visible' });
            m.legacyPhoneHeader = await actions.evaluate(node => {
                const measure = button => {
                    const style = getComputedStyle(button), bounds = button.getBoundingClientRect();
                    return { margins: [style.marginInlineStart, style.marginInlineEnd].map(Number.parseFloat), width: bounds.width, height: bounds.height };
                };
                const ordinary = [...node.querySelectorAll('.headerButton:not(.headerUserButton)')].filter(button => button.getClientRects().length);
                const title = node.closest('.skinHeader').querySelector('.pageTitle');
                return { actions: ordinary.map(measure), customize: measure(node.querySelector('.mqx-hbtn')),
                    profile: measure(node.querySelector('.headerUserButton')), titleWidth: title.getBoundingClientRect().width };
            });
            const header = m.legacyPhoneHeader;
            if (!header.actions.length || header.customize.width < 44 || header.customize.height < 44 ||
                (m.lookClass && [...header.actions, header.customize].some(action => action.margins.some(margin => margin !== 0)))) {
                rowOf(item, device).error = 'Native legacy phone header spacing or tap target differs from the configured look';
            }
        }
        if (process.env.VF_FORCED_PREVIEW_FOCUS === '1' && item.name === 'legacy-movies-tab-1' && device === 'desktop' && state === 'current') {
            const facts = m.forcedPreviewFocus = await forcedPreviewFocus(raw, out);
            if (!facts.active || !facts.focus || !facts.hit || facts.style !== 'solid' || facts.color !== facts.highlight ||
                facts.width < 2 || facts.offset + facts.width > facts.topGap + 0.5) {
                rowOf(item, device).error = 'Forced-color preview outline is missing or clipped';
            }
        }
        if (process.env.VF_LIBRARY_OVERLAY === '1' && item.name === 'legacy-movies-tab-1' && device === 'desktop' && state === 'current') {
            const { hidden, focused } = m.libraryOverlay = await libraryOverlay(raw);
            if (!hidden.itemId || hidden.itemId !== focused.itemId || !hidden.hovered || hidden.focused || hidden.preview || focused.preview ||
                hidden.opacity !== 0 || hidden.overlayPointer !== 'none' || hidden.playPointer !== 'none' || hidden.playHit || !hidden.artHit ||
                (hidden.menu && (hidden.menu[0] !== 0 || hidden.menu[1] !== 'none')) || !focused.focused ||
                focused.opacity !== 1 || focused.overlayPointer !== 'auto' || focused.playPointer !== 'auto' || !focused.playHit) {
                rowOf(item, device).error = 'Native library overlay did not mask hover or restore keyboard controls';
            }
        }
        if (process.env.VF_LIBRARY_OVERLAY === '1' && item.name === 'legacy-movies-tab-1' && device === 'desktop' && state === 'off') {
            await raw.mouse.move(-1, -1);
            const card = raw.locator('.libraryPage:not(.hide) .card[data-type="Movie"][data-id]:visible')
                .filter({ has: raw.locator('.cardBox:not(.visualCardBox) > :is(.cardText, .cardFooter)') }).first();
            m.libraryIdleLabels = await idleCardLabels(card);
        }
        if (process.env.VF_LIBRARY_RADIO_FOCUS === '1' && item.name === 'legacy-movies-tab-0' && device === 'desktop' && state !== 'forced') {
            m.libraryRadioFocus = await libraryRadioFocus(raw, m.lookClass);
        }
        if (process.env.VF_CARD_BACKGROUND === '1' && ['legacy-movies-tab-1', 'modern-movies-tab-0'].includes(item.name)) {
            const card = raw.locator('.libraryPage:not(.hide) .itemsContainer .card[data-type="Movie"][data-id]:visible').first();
            await card.waitFor({ state: 'visible', timeout: 15000 });
            await card.scrollIntoViewIfNeeded({ timeout: 10000 });
            m.artworkFit = await cardBackgroundFit(card);
            const expected = m.artworkFit.libraryOwned && m.artworkFit.artContain ? 'contain' : 'cover';
            if (!m.artworkFit.itemId || m.artworkFit.size !== expected ||
                m.artworkFit.images.some(image => image.fit !== expected) ||
                item.app === 'modern' && (!m.artworkFit.images.length || m.artworkFit.images.some(image => image.inlineFit !== 'cover')))
                rowOf(item, device).error = 'Native Library artwork or React inline-cover witness changed';
            if (item.name === 'legacy-movies-tab-1') {
                m.libraryFade = [];
                try {
                    for (const reducedMotion of ['no-preference', 'reduce']) {
                        await raw.emulateMedia({ reducedMotion });
                        const facts = await cardBackgroundFit(card), fade = facts.fade;
                        m.libraryFade.push({ reducedMotion, libraryOwned: facts.libraryOwned, ...fade });
                        const enabled = facts.libraryOwned && fade?.override?.enabled;
                        const expected = enabled ? 1 : fade?.className === 'lazy-image-fadein-fast' ? 100 : 500;
                        if (!fade || fade.inlineDuration !== '' ||
                            facts.libraryOwned && (!enabled || fade.override.durationMs !== 1 || fade.override.delayMs !== 0 ||
                                fade.opacity !== 1 || fade.canvasHidden === false || fade.padderHidden === false) ||
                            fade.className && (fade.name !== 'fadein' || fade.durationMs !== expected || fade.delayMs !== 0)) {
                            rowOf(item, device).error = 'Native Library fade or loaded-art placeholder cleanup changed';
                        }
                    }
                } finally { await raw.emulateMedia({ reducedMotion: 'no-preference' }); }
            }
        }
        if (process.env.VF_LIBRARY_ALPHA === '1' && item.name === 'legacy-movies-tab-0' && device === 'desktop') {
            const library = raw.locator('#moviesPage:not(.hide)');
            const grid = library.locator('.itemsContainer.padded-right-withalphapicker:visible')
                .filter({ has: raw.locator('.card[data-type="Movie"][data-id]:visible') }).first();
            await library.locator('.alphaPicker-fixed-right:visible').first().waitFor({ state: 'visible', timeout: 15000 });
            m.alphabetGutter = await grid.evaluate(node => {
                const style = getComputedStyle(node);
                return { itemId: node.querySelector('.card[data-type="Movie"][data-id]').dataset.id,
                    owned: !!node.closest('html.layout-desktop .mqh-library-page'),
                    direction: style.direction, width: node.getBoundingClientRect().width,
                    padding: [parseFloat(style.paddingInlineStart), parseFloat(style.paddingInlineEnd)],
                    rem: parseFloat(getComputedStyle(document.documentElement).fontSize) };
            }, undefined, { timeout: 15000 });
            const facts = m.alphabetGutter;
            if (!facts.itemId || facts.width <= 0 || facts.direction !== direction || !facts.padding.every(Number.isFinite) ||
                (facts.owned && Math.abs(facts.padding[1] - 3.5 * facts.rem) > 0.5)) {
                rowOf(item, device).error = 'Native Library alphabet-picker visibility or gutter changed';
            }
        }
        if (process.env.VF_LIBRARY_BANNER === '1' && item.name === 'legacy-movies-tab-0') {
            m.libraryBanner = await libraryBannerPadder(raw);
            const banner = m.libraryBanner;
            const small = banner.small;
            const expectedSmallWidth = banner.enhanced ? small.gridContent / small.columns : banner.cardWidth;
            if (!banner.itemId || banner.width <= 0 || banner.inlinePadding || !Number.isFinite(banner.ratio) ||
                Math.abs(banner.ratio - (banner.enhanced ? 1.5 : 0.185)) > 0.01 ||
                small.itemId !== banner.itemId || small.enhanced !== banner.enhanced || !small.wrapped || small.inlineWidth ||
                !Number.isFinite(expectedSmallWidth) || expectedSmallWidth <= 0 || Math.abs(small.cardWidth - expectedSmallWidth) > 1 ||
                (banner.enhanced && !(small.cardWidth < banner.cardWidth))) {
                rowOf(item, device).error = 'Native Movies Banner card geometry changed';
            }
        }
        rowOf(item, device).states[state] = m;
        if (process.env.VF_NATIVE_ROWS === '1' && !m.lookClass && item.nativePanel === 'genresTab' && device === 'desktop') {
            // Native desktop Genres is a wrapped grid, not a scrolling row.
            const link = raw.locator('.page:not(.hide) #genresTab a.sectionTitleTextButton:visible').first();
            const original = await raw.evaluate(() => location.hash), destination = await link.evaluate(node => new URL(node.href).hash);
            const facts = m.nativeRows = { method: 'genre link', title: (await link.textContent()).trim() };
            await link.click(); await raw.waitForURL(url => url.hash === destination);
            await raw.locator('.page.noSecondaryNavPage:not(.hide) .itemsContainer .card[data-id]:visible').first().waitFor({ state: 'visible' });
            facts.opened = true;
            await raw.goBack(); await raw.waitForURL(url => url.hash === original);
            await link.waitFor({ state: 'visible' });
            facts.returned = true; facts.pass = true;
        } else if (process.env.VF_NATIVE_ROWS === '1' && !m.lookClass) {
            const rows = raw.locator('.page:not(.hide) :is(.emby-scroller,.itemsContainer.scrollX):visible');
            const facts = m.nativeRows = {};
            let scroller;
            for (let i = 0; i < await rows.count(); i++) {
                const candidate = rows.nth(i);
                if (await candidate.evaluate(node => (node.getScrollSize ? node.getScrollSize() : node.scrollWidth) > node.clientWidth + 50 && node.querySelector('.card[data-id]'))) { scroller = candidate; break; }
            }
            if (!scroller) throw Error('No populated native row can scroll');
            await scroller.scrollIntoViewIfNeeded();
            const read = () => scroller.evaluate(node => {
                const card = node.querySelector('.card[data-id]'), rect = card.getBoundingClientRect();
                return { position: node.getScrollPosition ? node.getScrollPosition() : node.scrollLeft, first: card.dataset.id, width: rect.width, height: rect.height, pageX: scrollX };
            });
            facts.before = await read(); facts.method = device === 'desktop' ? 'native arrows' : 'touch swipe';
            if (Math.abs(facts.before.position) > 1) throw Error('Native row did not start at its first item');
            if (device === 'desktop') {
                const buttons = scroller.locator('..').locator('.emby-scrollbuttons');
                await buttons.locator('[data-direction="right"]').click();
                await raw.waitForFunction(node => node.getScrollPosition() > 20, await scroller.elementHandle(), { timeout: 5000 });
                facts.moved = await read();
                await buttons.locator('[data-direction="left"]').click();
                await raw.waitForFunction(node => Math.abs(node.getScrollPosition()) < 1, await scroller.elementHandle(), { timeout: 5000 });
            } else {
                const bounds = await scroller.boundingBox(), viewport = raw.viewportSize();
                const x = Math.min(viewport.width - 30, bounds.x + bounds.width * .8), y = Math.min(viewport.height - 40, Math.max(40, bounds.y + bounds.height / 2));
                const distance = Math.min(240, viewport.width * .5), cdp = await raw.context().newCDPSession(raw);
                const swipe = async (start, end) => {
                    const points = at => [{ x: at, y, id: 1, radiusX: 1, radiusY: 1, force: 1 }];
                    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: points(start) });
                    for (let step = 1; step <= 8; step++) {
                        await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: points(start + (end - start) * step / 8) });
                        await raw.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
                    }
                    // Hold before lifting so the comparison does not include fling distance.
                    await raw.evaluate(() => new Promise(resolve => setTimeout(resolve, 120)));
                    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: points(end) });
                    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
                    await raw.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
                };
                try {
                    await swipe(x, x - distance);
                    facts.moved = await read();
                    await swipe(x - distance, x);
                } finally { await cdp.detach(); }
            }
            facts.returned = await read();
            const sameCard = after => after.first === facts.before.first && after.width === facts.before.width && after.height === facts.before.height && after.pageX === facts.before.pageX;
            facts.pass = facts.moved.position > 20 && Math.abs(facts.returned.position - facts.before.position) <= 2 && sameCard(facts.moved) && sameCard(facts.returned);
            if (!facts.pass) rowOf(item, device).error = 'Native row scrolling or unchanged card geometry failed';
        }
        if (process.env.VF_PAGING_NAMES === '1') {
            if (!item.nativePage || !item.nativePanel) throw Error('Paging check requires a named native panel');
            const selector = '#' + item.nativePage + ':not(.hide) #' + item.nativePanel + ':not(.hide)';
            const panel = raw.locator(selector + ':visible');
            const buttons = panel.locator('.listPaging button:is(.btnPreviousPage,.btnNextPage)');
            const facts = m.pagingControls = { names: [] };
            for (let i = 0; i < await buttons.count(); i++) {
                const button = buttons.nth(i), previous = await button.evaluate(node => node.classList.contains('btnPreviousPage'));
                const expected = previous ? 'Previous page' : 'Next page';
                facts.names.push({ expected, pass: await button.and(raw.getByRole('button', { name: expected, exact: true })).count() === 1 });
            }
            if (facts.names.length !== 4) throw Error('Expected both native pagers');
            const read = () => panel.evaluate(node => ({ first: node.querySelector('.itemsContainer [data-id]')?.dataset.id,
                range: node.querySelector('.listPaging > span')?.textContent.trim() }));
            const before = await read();
            if (!before.first || !before.range) throw Error('Native pager has no populated page');
            const waitPage = async (original, returning) => raw.waitForFunction(({ selector, original, returning }) => {
                const node = document.querySelector(selector), first = node?.querySelector('.itemsContainer [data-id]')?.dataset.id;
                const range = node?.querySelector('.listPaging > span')?.textContent.trim();
                return first && range && (returning ? first === original.first && range === original.range : first !== original.first && range !== original.range);
            }, { selector, original, returning }, { timeout: 30000 });
            facts.initialPreviousDisabled = await panel.locator('.btnPreviousPage').first().isDisabled();
            await panel.locator('.btnNextPage').first().click(); await waitPage(before, false);
            facts.nextChanged = true; facts.previousEnabled = await panel.locator('.btnPreviousPage').first().isEnabled();
            await panel.locator('.btnPreviousPage').first().click(); await waitPage(before, true);
            facts.previousRestored = true;
            facts.pass = facts.names.every(name => name.pass) && facts.initialPreviousDisabled && facts.nextChanged && facts.previousEnabled && facts.previousRestored;
            if (!facts.pass) rowOf(item, device).error = 'Native pager names or Next/Previous navigation failed';
        }
        if (process.env.VF_TABLE_TEXT === '1' && state === 'off') {
            const on = rowOf(item, device).states.current.tableText;
            const checks = m.tableComparison = [];
            for (let i = 0; i < m.tableText.length; i++) {
                const native = m.tableText[i], current = on[i];
                if (!current || !native.cells.length) throw Error('Native table comparison has no matching populated table');
                const sameColumns = current.headers.length === native.headers.length && current.headers.every((header, index) => Math.abs(header.width - native.headers[index].width) <= 1);
                for (const cell of current.cells) {
                    const old = native.cells.find(other => other.column === cell.column && other.text === cell.text && other.tag === cell.tag);
                    if (old) checks.push({ column: cell.column, text: cell.text, sameColumns, nativeWidth: old.textWidth, lookWidth: cell.textWidth, pass: sameColumns && cell.textWidth <= old.textWidth + .1 });
                }
            }
            if (!checks.length || checks.some(check => !check.pass)) rowOf(item, device).error = 'The look widens native table text or changes its columns';
        }
        if (process.env.VF_USER_NAMES === '1' && item.route === '#/dashboard/users') {
            const cards = raw.locator('.card[data-userid]:visible');
            const facts = m.userControls = { cards: [] };
            const snapshot = async () => JSON.stringify((await api('/Users')).map(user => ({ id: user.Id, name: user.Name, policy: user.Policy, configuration: user.Configuration })).sort((a, b) => a.id.localeCompare(b.id)));
            const before = await snapshot();
            for (let i = 0; i < await cards.count(); i++) {
                const card = cards.nth(i), name = (await card.locator('.cardFooter > .cardText:not(.cardText-secondary)').textContent()).trim();
                facts.cards.push({ name,
                    profileNamed: await card.locator('a.cardContent').and(raw.getByRole('link', { name, exact: true })).count() === 1,
                    menuNamed: await card.locator('button.btnUserMenu').and(raw.getByRole('button', { name: 'More options for ' + name, exact: true })).count() === 1 });
            }
            if (!facts.cards.length) throw Error('No native Users cards to check');
            const card = cards.first(), link = card.locator('a.cardContent');
            const returnHash = await raw.evaluate(() => location.hash), profileHash = await link.evaluate(node => new URL(node.href).hash);
            const checkProfile = async () => {
                await raw.waitForURL(url => url.hash === profileHash);
                const nameInput = raw.locator('#txtUserName:visible');
                await nameInput.waitFor({ state: 'visible' });
                if (await nameInput.inputValue() !== facts.cards[0].name) throw Error('Native admin profile opened the wrong user');
                await raw.goBack(); await raw.waitForURL(url => url.hash === returnHash);
                await link.waitFor({ state: 'visible' });
            };
            await link.click(); await checkProfile(); facts.profileReturned = true;
            await card.locator('button.btnUserMenu').click();
            const menu = raw.locator('.actionSheet:visible');
            await menu.waitFor({ state: 'visible' });
            facts.actions = await menu.locator('.actionSheetMenuItem[data-id]').evaluateAll(nodes => nodes.map(node => node.dataset.id));
            await menu.locator('[data-id="open"]').click(); await checkProfile(); facts.menuReturned = true;
            facts.unchanged = before === await snapshot();
            facts.pass = facts.cards.every(card => card.profileNamed && card.menuNamed) && facts.profileReturned && facts.menuReturned && facts.unchanged && ['open', 'access', 'parentalcontrol', 'delete'].every(id => facts.actions.includes(id));
            if (!facts.pass) rowOf(item, device).error = 'Native Users names, navigation or account preservation failed';
        }
        if (process.env.VF_LIBRARY_CREATE === '1' && item.app === 'modern') {
            const tab = ROUTES.find(entry => entry.app === item.app && entry.route === item.route)?.tabs?.[Number(item.variant?.replace('tab-', ''))];
            const kind = tab === 'Collections' ? 'collection' : tab === 'Playlists' ? 'playlist' : null;
            if (!kind) throw Error('Create-action check requires a Collections or Playlists tab');
            const selector = '.MuiAppBar-root .MuiToolbar-root.padded-left.padded-right button.MuiButton-contained:visible';
            const button = raw.locator(selector);
            if (await button.count() !== 1) throw Error('Expected one native library Create action');
            const expected = 'New ' + kind, facts = m.libraryCreate = { expected,
                named: await raw.locator(selector).and(raw.getByRole('button', { name: new RegExp('^' + expected + '$', 'i') })).count() === 1 };
            const count = async () => (await api('/Items?userId={uid}&Recursive=true&IncludeItemTypes=Playlist,BoxSet&Limit=0')).TotalRecordCount;
            const before = await count();
            await button.click();
            const editor = raw.locator('.formDialog:visible').last();
            await editor.waitFor({ state: 'visible' });
            const input = editor.locator(kind === 'collection' ? '#txtNewCollectionName' : '#txtNewPlaylistName');
            await input.waitFor({ state: 'visible' });
            facts.opened = true;
            await editor.locator('.btnCancel').click();
            await editor.waitFor({ state: 'hidden' });
            facts.cancelled = true;
            facts.unchanged = typeof before === 'number' && before === await count();
            facts.pass = facts.named && facts.opened && facts.cancelled && facts.unchanged;
            if (!facts.pass) rowOf(item, device).error = 'Native library Create name or open/cancel check failed';
        }
        if (process.env.VF_PLUGIN_NAMES === '1' && item.route === '#/dashboard/plugins') {
            const cards = raw.locator('.MuiCard-root:visible'), count = await cards.count();
            m.pluginNames = [];
            for (let i = 0; i < count; i++) {
                const card = cards.nth(i), link = card.locator('a.MuiCardActionArea-root');
                const title = (await card.locator('.MuiTypography-gutterBottom').textContent()).trim();
                const named = await link.and(raw.getByRole('link', { name: title, exact: true })).count() === 1;
                const fallback = await card.locator('.MuiCardMedia-root').count() === 0;
                const fact = { title, named, fallback }; m.pluginNames.push(fact);
                if (fallback) {
                    const returnHash = await raw.evaluate(() => location.hash);
                    const hash = await link.evaluate(node => new URL(node.href).hash);
                    await link.click(); await raw.waitForURL(url => url.hash === hash);
                    const heading = raw.locator('.MuiTypography-h1').filter({ hasText: title });
                    await heading.waitFor({ state: 'visible' });
                    fact.navigated = (await heading.textContent()).trim() === title;
                    await raw.goBack(); await raw.waitForURL(url => url.hash === returnHash);
                    await raw.locator('.MuiCardContent-root .MuiTypography-gutterBottom').filter({ hasText: title }).waitFor({ state: 'visible' });
                    fact.returned = await link.isVisible();
                }
            }
            if (!count || !m.pluginNames.some(card => card.fallback) || m.pluginNames.some(card => !card.named || card.fallback && (!card.navigated || !card.returned))) rowOf(item, device).error = 'Native plugin-card names or navigation failed';
        }
        if (process.env.VF_PLUGIN_LOGO === '1' && ['#/dashboard/plugins', '#/dashboard/plugins/:pluginId'].includes(item.route)) {
            const node = item.route === '#/dashboard/plugins'
                ? raw.locator('.MuiCard-root').filter({ has: raw.getByText('Velvetfin', { exact: true }) }).locator('.MuiCardMedia-root')
                : raw.locator('img[alt="Velvetfin"]');
            // Native details intentionally hide their image below the lg breakpoint.
            const expectedVisible = item.route === '#/dashboard/plugins' || device === 'desktop';
            await node.waitFor({ state: expectedVisible ? 'visible' : 'attached' });
            m.pluginLogo = await node.evaluate(async (element, expectedVisible) => {
                const style = getComputedStyle(element), rect = element.getBoundingClientRect();
                const visible = rect.width > 0 && rect.height > 0;
                const nativeHidden = !visible && getComputedStyle(element.closest('.MuiGrid-item')).display === 'none';
                const image = new Image();
                image.src = element.tagName === 'IMG' ? element.currentSrc : style.backgroundImage.slice(5, -2);
                if (new URL(image.src).origin !== location.origin) throw Error('Plugin image is not server-local');
                await image.decode();
                const width = image.naturalWidth, height = image.naturalHeight;
                const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
                const ctx = canvas.getContext('2d'); ctx.drawImage(image, 0, 0);
                const pixels = ctx.getImageData(0, 0, width, height).data;
                let left = width, top = height, right = -1, bottom = -1;
                for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
                    const i = (y * width + x) * 4;
                    if (pixels[i + 3] > 200 && Math.max(pixels[i], pixels[i + 1], pixels[i + 2]) > 80) {
                        left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
                    }
                }
                const margins = [left / width, top / height, (width - right - 1) / width, (height - bottom - 1) / height];
                const box = element.tagName === 'IMG' ? element.parentElement.getBoundingClientRect() : rect;
                const scale = element.tagName === 'IMG' ? rect.width / width : Math.max(box.width / width, box.height / height);
                const dx = element.tagName === 'IMG' ? rect.left - box.left : (box.width - width * scale) / 2;
                const dy = element.tagName === 'IMG' ? rect.top - box.top : (box.height - height * scale) / 2;
                const displayedMargins = [dx + left * scale, dy + top * scale, box.width - dx - (right + 1) * scale, box.height - dy - (bottom + 1) * scale];
                const response = await fetch(image.src); if (!response.ok) throw Error('Plugin image failed to load');
                const bytes = await response.arrayBuffer();
                const sha256 = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(b => b.toString(16).padStart(2, '0')).join('');
                return { width, height, bytes: bytes.byteLength, sha256, margins, displayedMargins: visible ? displayedMargins : null, visible, expectedVisible, nativeHidden, box: { width: box.width, height: box.height },
                    backgroundSize: style.backgroundSize, backgroundPosition: style.backgroundPosition,
                    safe: right >= left && width >= 960 && Math.abs(width / height - 16 / 9) < .002 && margins.every(m => m >= .18) && visible === expectedVisible && (visible ? displayedMargins.every(m => m >= 8) : nativeHidden) };
            }, expectedVisible);
            const expected = require('crypto').createHash('sha256').update(fs.readFileSync(path.join(ROOT, 'plugin/package/logo.png'))).digest('hex');
            m.pluginLogo.currentArtwork = m.pluginLogo.sha256 === expected;
            if (m.pluginLogo.visible) {
                m.pluginLogo.shot = shot.replace('.png', '-artwork.png');
                await node.screenshot({ path: path.join(out, m.pluginLogo.shot), animations: 'disabled', scale: 'css' });
            }
            if (!m.pluginLogo.safe || !m.pluginLogo.currentArtwork) rowOf(item, device).error = 'Plugin artwork differs from current branding or lacks safe native margins';
        }
        if (process.env.VF_SESSION_PLAYBACK === '1' && item.route === '#/dashboard') {
            m.sessionPlayback = {};
            await checkSessionPlayback(raw, m.sessionPlayback, state, device);
            if (!m.sessionPlayback.pass) rowOf(item, device).error = 'Native session playback names or actions failed';
        }
        if (process.env.VF_SESSION_CARDS === '1' && item.route === '#/dashboard') {
            m.sessionCards = await raw.locator('.MuiCardMedia-root:visible').evaluateAll(nodes => nodes.filter(node => node.querySelector('img[alt]')).map(node => ({
                fillClass: [...node.classList].find(name => /^defaultCardBackground[1-5]$/.test(name)),
                image: getComputedStyle(node).backgroundImage !== 'none',
                background: getComputedStyle(node).backgroundColor,
                inks: [...node.querySelectorAll('.MuiTypography-root')].filter(text => text.textContent.trim()).map(text => getComputedStyle(text).color)
            })));
            if (!m.sessionCards.length) throw Error('No native session cards to measure');
            for (const colour of [2, 3]) if (!m.sessionCards.some(card => card.fillClass === 'defaultCardBackground' + colour && !card.image)) throw Error('Native session fixture is missing fallback colour ' + colour);
            for (const card of m.sessionCards) {
                const rgb = value => value.match(/[\d.]+/g).slice(0, 3).map(Number);
                if (!card.image) card.contrasts = card.inks.map(ink => contrast(rgb(ink), rgb(card.background)));
            }
            if (m.sessionCards.some(card => card.contrasts?.some(ratio => ratio < 4.5))) rowOf(item, device).error = 'Native session fallback text contrast is below 4.5:1';
        }
        if (process.env.VF_SESSION_MESSAGES === '1' && item.route === '#/dashboard') {
            m.sessionMessages = {};
            await checkSessionMessages(raw, m.sessionMessages);
            if (!m.sessionMessages.pass) rowOf(item, device).error = 'Native message names or Escape dismissal checks failed';
        }
        if (process.env.VF_STORAGE_NAMES === '1' && item.route === '#/dashboard') {
            const bars = raw.locator('.MuiListItemText-root .MuiLinearProgress-root[role="progressbar"]:visible');
            if (await bars.count() !== 7) throw Error('Expected the seven native dashboard storage bars');
            m.storageProgress = [];
            for (let index = 0; index < await bars.count(); index++) {
                const bar = bars.nth(index);
                const facts = await bar.evaluate(node => ({
                    heading: node.closest('.MuiListItemText-root').querySelector(':scope > .MuiTypography-root')?.textContent.trim(),
                    value: node.getAttribute('aria-valuenow'), min: node.getAttribute('aria-valuemin'), max: node.getAttribute('aria-valuemax')
                }));
                facts.named = !!facts.heading && await raw.getByRole('progressbar', { name: facts.heading, exact: true }).count() === 1;
                facts.range = facts.value === null || facts.min === '0' && facts.max === '100' && Number(facts.value) >= 0 && Number(facts.value) <= 100;
                m.storageProgress.push(facts);
            }
            if (m.storageProgress.some(bar => !bar.named || !bar.range)) rowOf(item, device).error = 'Native storage progress names or ranges are incorrect';
        }
        if (['VF_LIBRARY_NAMES', 'VF_LIBRARY_PATHS', 'VF_LIBRARY_PROVIDERS'].some(key => process.env[key] === '1') && item.name === 'dashboard-libraries') {
            m.libraryControls = {};
            await checkLibraryControls(raw, m.libraryControls);
            if (!m.libraryControls.pass) rowOf(item, device).error = 'Native library control or banner checks failed';
        }
        if ((process.env.VF_DRAWER === '1' || process.env.VF_DRAWER_GROUPS === '1') && item.app === 'dashboard' && item.route.startsWith('#/dashboard/')) {
            m.drawer = {};
            await checkDrawer(page, item, m.drawer, shot);
            if (!m.drawer.pass) rowOf(item, device).error = 'Native drawer brand or section semantics failed';
        }
        if (process.env.VF_TREE_CONTRAST === '1' && item.name === 'dashboard-metadata-item' &&
            m.sheetOn && m.adminClass && m.dashboardSheetOn) {
            const editor = raw.locator('.metadataEditorPage:not(.hide)');
            const selected = editor.locator('.libraryTree .jstree-anchor.jstree-clicked').first();
            const save = editor.locator('.btnHeaderSave.button-accent-flat:visible').first();
            m.metadataInk = [];
            m.metadataBackgrounds = [];
            const measure = async (control, state) => {
                const colors = await control.evaluate(node => {
                    const tokens = getComputedStyle(document.documentElement).getPropertyValue('--mq-accent-text-rgb')
                        .trim().split(/\s+/).map(Number);
                    if (tokens.length !== 3 || tokens.some(value => !Number.isFinite(value))) {
                        throw Error('Served metadata accent text token is missing');
                    }
                    return { ink: getComputedStyle(node.querySelector('.editorNode') || node).color,
                        expected: 'rgb(' + tokens.join(', ') + ')' };
                });
                m.metadataInk.push({ state, ...colors, pass: colors.ink === colors.expected });
            };
            const measureFill = async (anchor, state) => {
                const colors = await anchor.evaluate(async (node, state) => {
                    const fill = node.parentElement.querySelector(':scope > .jstree-wholerow');
                    if (!fill) throw Error('Native metadata tree row fill is missing');
                    getComputedStyle(fill).backgroundColor;
                    await Promise.all(fill.getAnimations().map(animation => animation.finished));
                    const token = state === 'hovered' ? '--mq-text-rgb' : '--mq-raised-rgb';
                    const tokens = getComputedStyle(document.documentElement).getPropertyValue(token).trim().split(/\s+/).map(Number);
                    if (tokens.length !== 3 || tokens.some(value => !Number.isFinite(value))) {
                        throw Error('Served metadata background token is missing');
                    }
                    const background = getComputedStyle(fill).backgroundColor;
                    const rgba = background.match(/[\d.]+/g).map(Number);
                    if (rgba.length === 3) rgba.push(1);
                    return { background, rgba, expected: [...tokens, state === 'hovered' ? 0.12 : 1],
                        selected: fill.classList.contains('jstree-wholerow-clicked'),
                        hovered: fill.classList.contains('jstree-wholerow-hovered') };
                }, state);
                m.metadataBackgrounds.push({ state, ...colors, pass: colors.selected === (state !== 'hovered') &&
                    colors.hovered === (state !== 'selected') && colors.rgba.length === 4 &&
                    colors.rgba.every((value, index) => value === colors.expected[index]) });
            };
            try {
                await selected.scrollIntoViewIfNeeded({ timeout: 10000 });
                await raw.mouse.move(-1, -1);
                await measure(selected, 'selected');
                await measureFill(selected, 'selected');
                await selected.hover();
                if (!await selected.evaluate(node => node.classList.contains('jstree-hovered'))) {
                    throw Error('Native selected metadata hover did not activate');
                }
                await measure(selected, 'selected-hovered');
                await measureFill(selected, 'selected-hovered');
                await measure(save, 'Save');
                const other = editor.locator('.libraryTree .jstree-anchor:not(.jstree-clicked):has(.metadataSidebarIcon)').first();
                await other.scrollIntoViewIfNeeded({ timeout: 10000 });
                await other.hover();
                if (!await other.evaluate(node => node.classList.contains('jstree-hovered'))) {
                    throw Error('Native unselected metadata hover did not activate');
                }
                await measureFill(other, 'hovered');
            } finally { await raw.mouse.move(-1, -1); }
            if (m.metadataInk.some(control => !control.pass)) {
                rowOf(item, device).error = 'Native metadata selection or Save has the wrong accent ink';
            }
            if (m.metadataBackgrounds.some(control => !control.pass)) {
                rowOf(item, device).error = 'Native metadata selection or hover has the wrong background';
            }
        }
        if (process.env.VF_TREE_CONTRAST === '1' && item.name === 'dashboard-metadata-item' && (state === 'off' || state === 'stock')) {
            m.treeContrast = [];
            await checkTreeContrast(raw, m.treeContrast);
        }
        if (process.env.VF_METADATA_NAMES === '1' && item.route === '#/metadata') {
            m.metadataNames = await raw.evaluate(() => [...document.querySelectorAll('.editItemMetadataForm button.btnRemoveFromEditorList, .editItemMetadataForm button.btnDeletePerson')].map(button => ({ expected: 'Remove ' + (button.closest('.listItem')?.querySelector('.textValue')?.textContent.trim() || 'entry'), actual: button.getAttribute('aria-label') })));
        }
        if (process.env.VF_TREE === '1' && item.route === '#/metadata') {
            m.tree = [];
            await checkTree(raw, m.tree);
        }
        if (process.env.VF_ZOOM === '1' && device !== 'desktop') {
            const cdp = await raw.context().newCDPSession(raw);
            try {
                m.zoom = await raw.evaluate(() => ({ before: visualViewport.scale, viewport: document.querySelector('meta[name="viewport"]')?.content }));
                const size = raw.viewportSize();
                // synthesizePinchGesture is a no-op in this headless Chromium,
                // even on a permissive control page. Two actual touch contacts
                // distinguish that control (zoomed) from maximum-scale=1.
                const points = distance => [{ id: 1, x: size.width / 2 - distance, y: size.height * .6 }, { id: 2, x: size.width / 2 + distance, y: size.height * .6 }];
                await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: points(40) });
                for (let distance = 45; distance <= 120; distance += 5) {
                    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: points(distance) });
                    await sleep(20);
                }
                await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
                await raw.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
                m.zoom.after = await raw.evaluate(() => visualViewport.scale);
                m.zoom.pass = m.zoom.after / m.zoom.before >= 1.99;
                if (!m.zoom.pass) throw Error('Touch pinch cannot reach 200% zoom: ' + JSON.stringify(m.zoom));
            } finally {
                await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: 1 });
                await cdp.detach();
            }
        }
        if (process.env.VF_DASHBOARD_GRID === '1' && item.route === '#/dashboard') {
            const dashboard = raw.locator('#dashboardPage:not(.hide):visible');
            const bounds = () => dashboard.locator('.MuiGrid-container').evaluateAll(grids => grids.map(grid => ({
                width: grid.getBoundingClientRect().width,
                cards: [...grid.querySelectorAll('.MuiPaper-root')].map(card => {
                    const rect = card.getBoundingClientRect();
                    return { left: rect.left, right: rect.right, width: rect.width, height: rect.height };
                })
            })));
            const before = await bounds();
            if (!before.length || !before.some(grid => grid.cards.length)) throw Error('Native dashboard grid has no cards');
            const facts = m.dashboardGrid = { before, inBounds: before.every(grid => grid.cards.every(card => card.width > 0 && card.left >= -.5 && card.right <= m.innerWidth + .5)) };
            const links = dashboard.locator('a[href="#/dashboard/settings"]'), count = await links.count();
            if (!count) throw Error('No native dashboard Settings links');
            facts.settingsOpened = 0; facts.returned = 0;
            // Native Server and Paths headings both lead to Settings.
            for (let index = 0; index < count; index++) {
                await links.nth(index).click();
                await raw.waitForURL(url => url.hash === '#/dashboard/settings', { timeout: 15000 });
                await raw.locator('.page:not(.hide) input[type="text"]:visible').first().waitFor({ state: 'visible', timeout: 15000 });
                facts.settingsOpened++;
                await raw.goBack();
                await dashboard.waitFor({ state: 'visible', timeout: 15000 });
                await settle(page);
                if (await raw.evaluate(() => location.hash === '#/dashboard')) facts.returned++;
            }
            facts.after = await bounds();
            facts.widthsPreserved = JSON.stringify(before.map(grid => [grid.width, grid.cards.map(card => card.width)])) === JSON.stringify(facts.after.map(grid => [grid.width, grid.cards.map(card => card.width)]));
            facts.pass = !m.overflow && facts.inBounds && facts.settingsOpened === count && facts.returned === count && facts.widthsPreserved;
            if (!facts.pass) rowOf(item, device).error = 'Native dashboard bounds or Settings round trip failed';
        }
        return m;
    }

    const mark = page => { page.mark = { console: page.console.length, exceptions: page.exceptions.length, bad: page.badResponses.length }; };

    /** The look on with today's gate, then held on by force. Nothing is reloaded in between. */
    async function looks(page, item, device) {
        const current = await capture(page, item, device, 'current');
        const row = rowOf(item, device);
        if (current.sheetOn && current.lookClass) {
            fs.copyFileSync(path.join(out, current.shot), path.join(out, current.shot.replace('--current.', '--forced.')));
            row.states.forced = { ...current, noChange: true, shot: current.shot.replace('--current.', '--forced.') };
            return;
        }
        mark(page);
        await page.raw.evaluate(FORCE);
        await sleep(350);
        const forced = await capture(page, item, device, 'forced', { full: true });
        forced.gateReverts = await page.raw.evaluate(RELEASE);
    }

    async function setLook(page, on) {
        await page.raw.evaluate(state => window.Velvetfin.prefs.save({ theme: state }), on ? 'on' : 'off');
        await page.raw.waitForFunction(off => document.getElementById('velvetfin-theme').disabled === off || !off, !on, { timeout: 15000 });
    }

    async function audit(page, name, selector) {
        run.audits[name] = await timed(page.raw.evaluate(AUDIT, selector), 60000, 'audit');
    }

    async function visit(page, item, device, show) {
        if (Date.now() > deadline) { rowOf(item, device).stopped = true; return; }
        if (!item.address) { rowOf(item, device).why = item.why; return; }
        try {
            mark(page);
            if (item.name === 'dashboard-livetv-guide-schedulesdirect') {
                const facts = await guideProvider(page.raw, item.address, async () => {
                    const settled = await settle(page);
                    await page.raw.mouse.move(-1, -1);
                    await show();
                    if (!settled) rowOf(item, device).unsettled = true;
                });
                (rowOf(item, device).guideVisits ||= []).push(facts);
                return;
            }
            await page.raw.evaluate(address => { location.hash = address; }, item.address);
            const settled = await settle(page);
            // Off the page, so a hover state is never in the shot. The corner is not: it is the brand link on a dashboard row.
            await page.raw.mouse.move(-1, -1);
            if (item.variant === 'photo-viewer') {
                const facts = await photoViewer(page.raw, c.photo, show);
                (rowOf(item, device).photoVisits ||= []).push(facts);
            } else if (item.variant === 'audio-playing') {
                const facts = await audioPlayback(page.raw, item.route, show);
                (rowOf(item, device).audioVisits ||= []).push(facts);
            } else if (item.variant === 'book-reader' || item.variant === 'book-contents') {
                const facts = await bookReader(page.raw, item.variant === 'book-contents', show);
                (rowOf(item, device).bookVisits ||= []).push(facts);
            } else await show();
            if (!settled) rowOf(item, device).unsettled = true;
        } catch (e) {
            rowOf(item, device).error = String(e.message || e).slice(0, 300);
            log(item.name + ' ' + device + ': ' + e.message);
            await page.raw.evaluate(RELEASE).catch(() => {});
        }
    }

    const showOsd = async page => { await page.raw.mouse.move(300, 300); await sleep(120); await page.raw.mouse.move(340, 340, { steps: 3 }); await sleep(450); };

    async function startSessionPlayback() {
        if (!c.longClip) throw Error('The session playback check needs Rig Long Clip');
        await first.evaluate(address => { location.hash = address; }, '#/details' + query({ id: c.longClip, serverId: c.serverId }));
        await first.locator('#itemDetailPage:not(.hide) .btnPlay').first().click({ timeout: 15000 });
        await first.waitForFunction(() => [...document.querySelectorAll('video')].some(v => v.currentTime > 0 && !v.paused), null, { timeout: 60000 });
        await showOsd({ raw: first });
        await first.locator('#videoOsdPage:not(.hide) .btnPause').click({ timeout: 5000 });
        await first.waitForFunction(() => document.querySelector('video')?.paused, null, { timeout: 10000 });
        run.sessionPlayback = { paused: true };
    }

    async function stopSessionPlayback() {
        if (!run.sessionPlayback) return;
        if (run.sessionPlayback.stoppedByDashboard) { run.sessionPlayback.exited = true; return; }
        await showOsd({ raw: first });
        await first.locator('.btnStop:visible,.btnStopPlayback:visible,[data-action=stop]:visible,.headerBackButton:visible,button[aria-label="Back"]:visible').first().click({ timeout: 5000 });
        await first.waitForFunction(() => ![...document.querySelectorAll('video')].some(v => v.currentSrc), null, { timeout: 8000 });
        run.sessionPlayback.exited = true;
    }

    async function checkSessionPlayback(raw, facts, state, device) {
        const icons = fs.readFileSync(path.join(ROOT, '.test-results/rig-runtime-12.2/jellyfin-web/node_modules.@mui.icons-material.bundle.js'), 'utf8');
        const paths = new Map([...icons.matchAll(/"path",\{d:"([^"]+)"\}\),"(\w+)"\)/g)].map(match => [match[2], match[1]]));
        const card = raw.locator('.MuiCard-root').filter({ hasText: 'Rig Long Clip' });
        await card.waitFor({ state: 'visible', timeout: 15000 });
        const media = card.locator('.MuiCardMedia-root');
        facts.artwork = await media.evaluate(node => ({
            role: node.getAttribute('role'), image: getComputedStyle(node).backgroundImage !== 'none',
            inks: [...node.querySelectorAll('.MuiTypography-root')].map(text => getComputedStyle(text).color)
        }));
        facts.artwork.titleExposed = (await media.ariaSnapshot()).includes('Rig Long Clip');
        facts.artwork.pass = facts.artwork.role !== 'img' && facts.artwork.image && facts.artwork.titleExposed && facts.artwork.inks.length > 0 && facts.artwork.inks.every(ink => ['rgb(255,255,255)', 'rgb(245,245,247)'].includes(ink.replace(/\s/g, '')));
        const progress = card.locator(':scope > .MuiLinearProgress-root[role="progressbar"]');
        await progress.waitFor({ state: 'visible' });
        facts.progress = await progress.evaluate(node => ({ value: node.getAttribute('aria-valuenow'), min: node.getAttribute('aria-valuemin'), max: node.getAttribute('aria-valuemax') }));
        facts.progress.named = await progress.and(raw.getByRole('progressbar', { name: 'Playback progress', exact: true })).count() === 1;
        facts.progress.range = facts.progress.value !== null && facts.progress.min === '0' && facts.progress.max === '100' && Number(facts.progress.value) >= 0 && Number(facts.progress.value) <= 100;
        const control = icon => {
            if (!paths.has(icon)) throw Error('Missing native session icon: ' + icon);
            return card.locator('.MuiIconButton-root').filter({ has: raw.locator('svg path[d="' + paths.get(icon) + '"]') });
        };
        facts.names = [];
        const named = async (icon, name) => {
            const button = control(icon);
            await button.waitFor({ state: 'visible', timeout: 15000 });
            facts.names.push({ name, pass: await button.and(raw.getByRole('button', { name, exact: true })).count() === 1 });
            return button;
        };
        const info = await named('Info', 'Playback information');
        await info.click();
        const dialog = raw.getByRole('dialog');
        await dialog.waitFor({ state: 'visible' });
        facts.information = !!(await dialog.locator('.MuiDialogContentText-root').innerText()).trim();
        await dialog.getByRole('button', { name: /^got it$/i }).click();
        await dialog.waitFor({ state: 'hidden' });
        const play = await named('PlayArrow', 'Resume playback');
        const position = await first.locator('video').evaluate(video => video.currentTime);
        await play.click();
        await first.waitForFunction(position => { const video = document.querySelector('video'); return video && !video.paused && video.currentTime > position + .2; }, position, { timeout: 15000 });
        facts.resumed = true;
        await (await named('Pause', 'Pause playback')).click();
        await first.waitForFunction(() => document.querySelector('video')?.paused, null, { timeout: 15000 });
        facts.paused = true;
        await named('PlayArrow', 'Resume playback');
        const stop = await named('Stop', 'Stop playback');
        if (device === devices.at(-1) && (state === 'off' || state === 'stock')) {
            await stop.click();
            await first.waitForFunction(() => ![...document.querySelectorAll('video')].some(v => v.currentSrc), null, { timeout: 10000 });
            facts.stopped = run.sessionPlayback.stoppedByDashboard = true;
        }
        facts.pass = facts.names.every(name => name.pass) && facts.information && facts.resumed && facts.paused && facts.progress.named && facts.progress.range && facts.artwork.pass;
    }

    /** The one short item, paused so it stays on screen, with the player's controls and the rules that reach them. */
    async function player(page, device) {
        const item = { name: 'modern-video-playing', route: '#/video', app: 'modern', group: 'player', phase: 'D', variant: 'playing', address: '#/video' };
        const menu = { name: 'modern-video-subtitle-menu', route: '#/video', app: 'modern', group: 'player', phase: 'D', variant: 'subtitle-menu', address: '#/video' };
        const facts = run.players[device] = {};
        // Rig Long Clip is a green video: a black clip cannot expose a stylesheet
        // covering the decoded picture. Sample the composited screenshot itself.
        const capturePlayer = async state => {
            const result = await capture(page, item, device, state);
            const point = await page.raw.locator('video:visible').first().evaluate(v => { const r = v.getBoundingClientRect(); return { x: Math.floor(r.x + r.width / 2), y: Math.floor(r.y + r.height * .4), width: 1, height: 1 }; });
            const png = await page.raw.screenshot({ clip: point, scale: 'css' });
            result.videoPixel = await page.raw.evaluate(async data => {
                const bytes = Uint8Array.from(atob(data), c => c.charCodeAt(0));
                const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
                const canvas = document.createElement('canvas'); canvas.width = canvas.height = 1;
                const ctx = canvas.getContext('2d'); ctx.drawImage(bitmap, 0, 0, 1, 1); bitmap.close();
                return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3);
            }, png.toString('base64'));
            const [r, g, b] = result.videoPixel;
            result.videoVisible = g > 80 && g > r + 40 && g > b + 30;
            if (state !== 'forced' && !result.videoVisible) throw Error('coloured video is covered: ' + result.videoPixel.join(','));
            return result;
        };
        const withMenu = async work => {
            await showOsd(page);
            await page.raw.locator('#videoOsdPage:not(.hide) .btnSubtitles').click({ timeout: 5000 });
            await page.raw.waitForSelector('.actionSheet', { timeout: 8000 });
            await sleep(500);
            await work();
            // Outside the sheet: Escape does not close it.
            await page.raw.mouse.click(4, 240);
            await page.raw.waitForSelector('.actionSheet', { state: 'detached', timeout: 4000 }).catch(() => { facts.menuStuck = true; });
            await sleep(300);
        };
        try {
            if (!c.longClip) throw Error('the player probe needs the coloured Rig Long Clip');
            mark(page);
            await page.raw.evaluate(address => { location.hash = address; }, '#/details' + query({ id: c.longClip, serverId: c.serverId }));
            await settle(page);
            await page.raw.locator('#itemDetailPage:not(.hide) .btnPlay').first().click({ timeout: 15000 });
            await page.raw.waitForFunction(() => [...document.querySelectorAll('video')].some(v => v.currentTime > 0 && !v.paused), null, { timeout: 60000 });
            await showOsd(page);
            await page.raw.locator('#videoOsdPage:not(.hide) .btnPause').click({ timeout: 5000 });
            await page.raw.waitForFunction(() => document.querySelector('video') && document.querySelector('video').paused, null, { timeout: 10000 });
            await showOsd(page);
            facts.pausedAt = await page.raw.evaluate(() => { const v = document.querySelector('video'); return { time: v.currentTime, duration: v.duration, src: !!v.currentSrc }; });
            if (stock) {
                await capturePlayer('stock');
                facts.controls = await page.raw.evaluate(CONTROLS, [OSD, '#videoOsdPage']);
                await withMenu(() => capture(page, menu, device, 'stock'));
            } else {
                await capturePlayer('current');
                facts.currentControls = await page.raw.evaluate(CONTROLS, [OSD, '#videoOsdPage']);
                await withMenu(() => capture(page, menu, device, 'current'));
                mark(page);
                await page.raw.evaluate(FORCE);
                await sleep(350);
                await showOsd(page);
                const forced = await capturePlayer('forced');
                facts.forcedControls = await page.raw.evaluate(CONTROLS, [OSD, '#videoOsdPage']);
                await audit(page, 'player-' + device, '#videoOsdPage, .videoPlayerContainer, .skinHeader');
                await withMenu(async () => {
                    await capture(page, menu, device, 'forced');
                    await audit(page, 'player-menu-' + device, '.dialogContainer .dialog');
                });
                forced.gateReverts = await page.raw.evaluate(RELEASE);
                await setLook(page, false);
                await showOsd(page);
                await capturePlayer('off');
                await withMenu(() => capture(page, menu, device, 'off'));
                await setLook(page, true);
            }
            await showOsd(page);
            const before = await page.raw.locator('video:visible').first().evaluate(v => v.currentTime);
            await page.raw.locator('#videoOsdPage:not(.hide) .btnPause').click({ timeout: 5000 });
            await page.raw.waitForFunction(t => { const v = document.querySelector('video'); return v && !v.paused && v.currentTime > t + .5; }, before, { timeout: 10000 });
            facts.resumed = true;
            await showOsd(page); await page.raw.locator('#videoOsdPage:not(.hide) .btnPause').click({ timeout: 5000 });
            await page.raw.waitForFunction(() => document.querySelector('video').paused, null, { timeout: 5000 });
            const slider = page.raw.locator('#videoOsdPage:not(.hide) .osdPositionSlider'), box = await slider.boundingBox();
            if (!box) throw Error('native seek slider is not visible');
            await slider.click({ position: { x: box.width * .5, y: box.height * .5 }, timeout: 5000 });
            await page.raw.waitForFunction(() => { const v = document.querySelector('video'); return v.currentTime > v.duration * .4 && v.currentTime < v.duration * .6; }, null, { timeout: 15000 });
            facts.seeked = true;
            const info = await timed(api('/Users/{uid}/Items/' + c.longClip), 15000, 'player tracks');
            const japanese = (info.MediaStreams || info.MediaSources?.[0]?.MediaStreams || []).find(s => s.Type === 'Subtitle' && s.Language === 'jpn');
            if (!japanese) throw Error('the player clip needs a Japanese subtitle track');
            await withMenu(async () => {
                await nativeAction(page.raw, japanese.Index).click({ timeout: 5000 });
                await page.raw.waitForFunction(async ([id, index]) => (await window.ApiClient.getSessions()).some(s => s.NowPlayingItem?.Id === id && s.PlayState?.SubtitleStreamIndex === index), [c.longClip, japanese.Index], { timeout: 15000, polling: 500 });
                facts.subtitlesChanged = true;
            });
            const queue = { name: 'modern-queue-playing', route: '#/queue', app: 'modern', group: 'user', phase: 'B', variant: 'playing', address: '#/queue' };
            await visit(page, queue, device, () => stock ? capture(page, queue, device, 'stock') : looks(page, queue, device));
            if (!stock) rowOf(queue, device).states.off = { skipped: 'the one playback ran with the look on' };
            await page.raw.evaluate(() => { location.hash = '#/video'; }); await showOsd(page);
        } catch (e) { facts.error = rowOf(item, device).error = String(e.message || e).slice(0, 300); log('player ' + device + ': ' + e.message); await timed(page.raw.evaluate(RELEASE), 5000, 'player release').catch(() => {}); }
        const stop = page.raw.locator('.btnStop:visible,.btnStopPlayback:visible,[data-action=stop]:visible,.headerBackButton:visible,button[aria-label="Back"]:visible').first();
        if (await stop.count().catch(() => 0)) await stop.click({ timeout: 5000 });
        else { await page.raw.keyboard.press('Escape'); await page.raw.goBack(); }
        await page.raw.waitForFunction(() => ![...document.querySelectorAll('video')].some(v => v.currentSrc), null, { timeout: 8000 }).then(() => { facts.exited = true; }).catch(() => { facts.stillPlaying = true; facts.exitError = 'native exit left video playing'; rowOf(item, device).error ||= facts.exitError; });
    }

    /** The native metadata dialog: save a title, reopen it, then restore that title. */
    async function metadata(page, device) {
        const item = { name: 'dashboard-metadata-dialog', route: '#/metadata', app: 'dashboard', group: 'admin', phase: 'D', variant: 'dialog', address: '#/details' };
        const facts = rowOf(item, device).save = {};
        try {
            mark(page);
            await page.raw.evaluate(address => { location.hash = address; }, '#/details' + query({ id: c.movie, serverId: c.serverId }));
            await settle(page);
            await page.raw.locator('#itemDetailPage:not(.hide) .btnMoreCommands').first().click({ timeout: 15000 });
            await nativeAction(page.raw, 'edit').click({ timeout: 15000 });
            await page.raw.waitForSelector('.dialog .editItemMetadataForm', { timeout: 20000 });
            await sleep(900);
            if (stock) await capture(page, item, device, 'stock');
            else {
                await looks(page, item, device);
                await page.raw.evaluate(FORCE);
                await audit(page, 'metadata-dialog-' + device, '.dialog:has(.editItemMetadataForm)');
                await page.raw.evaluate(RELEASE);
                await setLook(page, false);
                await sleep(300);
                await capture(page, item, device, 'off');
                await timed(setLook(page, true), 15000, 'metadata opt-in');
            }

            const form = page.raw.locator('.dialog .editItemMetadataForm');
            const title = form.locator('#txtName'), original = await title.inputValue({ timeout: 10000 }), changed = original + ' F14 save check';
            const read = () => timed(api('/Users/{uid}/Items/' + c.movie), 15000, 'metadata readback');
            const originalItem = process.env.VF_METADATA_NAMES === '1' ? await read() : null;
            let posted;
            const endpoint = request => request.method() === 'POST' && new URL(request.url()).pathname.toLowerCase().endsWith('/items/' + c.movie.toLowerCase());
            const remember = request => { if (endpoint(request)) posted = request.postDataJSON(); };
            page.raw.on('request', remember);
            try {
                if (originalItem) {
                    facts.removals = [];
                    for (const [selector, field] of [['#listGenres', 'Genres'], ['#peopleList', 'People']]) {
                        const list = form.locator(selector), rows = list.locator('.listItem'), count = await rows.count();
                        if (!count) throw Error('metadata removal fixture is missing ' + field);
                        const name = (await rows.first().locator('.textValue').textContent()).trim();
                        await rows.first().locator('button.btnRemoveFromEditorList, button.btnDeletePerson').click();
                        if (await rows.count() !== count - 1) throw Error('native removal changed the wrong row count: ' + field);
                        facts.removals.push({ field, name, before: count, after: await rows.count() });
                    }
                }
                await title.fill(changed, { timeout: 10000 });
                const [response] = await Promise.all([
                    page.raw.waitForResponse(response => endpoint(response.request()), { timeout: 15000 }),
                    form.locator('button[type="submit"]').click({ timeout: 10000 })
                ]);
                if (!response.ok()) throw Error('metadata save failed HTTP ' + response.status());
                // The native save returns 204 with no body. Read the stored item;
                // Chromium can leave response.finished() pending after navigation.
                facts.status = response.status();
                facts.submitted = true;

                const stored = await read();
                if (stored.Name !== changed) throw Error('metadata title readback differs');
                if (originalItem) for (const removal of facts.removals) {
                    const names = value => value.map(v => typeof v === 'string' ? v : v.Name);
                    const expected = names(originalItem[removal.field]);
                    const removedIndex = expected.indexOf(removal.name);
                    if (removedIndex < 0) throw Error('removed row did not belong to the original metadata: ' + removal.field);
                    expected.splice(removedIndex, 1);
                    if (JSON.stringify(names(stored[removal.field]).sort()) !== JSON.stringify(expected.sort())) throw Error('saved metadata removal differs: ' + removal.field);
                }
                facts.readback = true;

                await form.waitFor({ state: 'detached', timeout: 15000 });
                await page.raw.locator('#itemDetailPage:not(.hide) .btnMoreCommands').first().click({ timeout: 15000 });
                await nativeAction(page.raw, 'edit').click({ timeout: 15000 });
                await form.waitFor({ state: 'visible', timeout: 20000 });
                if (await form.locator('#txtName').inputValue({ timeout: 10000 }) !== changed) throw Error('reopened metadata title differs');
                facts.reopened = true;
            } finally {
                page.raw.off('request', remember);
                if (posted) {
                    const restore = { ...posted, Name: original, ...(originalItem ? { Genres: originalItem.Genres, People: originalItem.People } : {}) };
                    await timed(api('/Items/' + c.movie, { method: 'POST', body: JSON.stringify(restore) }), 15000, 'metadata restoration');
                    const restored = await read();
                    if (restored.Name !== original) throw Error('metadata title restoration failed');
                    if (originalItem && (JSON.stringify(restored.Genres) !== JSON.stringify(originalItem.Genres) || JSON.stringify(restored.People.map(p => [p.Name, p.Role, p.Type])) !== JSON.stringify(originalItem.People.map(p => [p.Name, p.Role, p.Type])))) throw Error('metadata removal restoration failed');
                    facts.restored = true;
                }
            }
            await page.raw.locator('.dialog:has(.editItemMetadataForm) .btnCancel:visible').first().click({ timeout: 10000 });
            await sleep(500);
        } catch (e) { rowOf(item, device).error = String(e.message || e).slice(0, 300); save(); log('metadata ' + device + ': ' + e.message); await timed(page.raw.evaluate(RELEASE), 5000, 'metadata release').catch(() => {}); await timed(page.raw.keyboard.press('Escape'), 5000, 'metadata close').catch(() => {}); }
    }

    // React recreates the native theme during the dashboard transition. The
    // subsequent user page must keep the look without a refresh or forced sheet.
    async function afterDashboard(page, device, state) {
        const item = { name: 'modern-search-after-dashboard', route: '#/search', app: 'modern', group: 'user', phase: 'B', address: '#/search' };
        await page.raw.evaluate(() => { location.hash = '#/dashboard'; });
        await settle(page);
        await visit(page, item, device, async () => {
            const result = await capture(page, item, device, state);
            result.search = await page.raw.locator('#searchPage:not(.hide) .searchfields-txtSearch').evaluate(n => {
                const sheet = document.getElementById('velvetfin-theme');
                const native = [...document.querySelectorAll('link[rel="stylesheet"]')].filter(l => /themes\/[^/]+\/theme\.css/.test(l.getAttribute('href') || '')).at(-1);
                return { background: getComputedStyle(n).backgroundColor, raised: getComputedStyle(document.documentElement).getPropertyValue('--mq-raised-rgb').trim(), ordered: !!native && !!sheet && !!(native.compareDocumentPosition(sheet) & Node.DOCUMENT_POSITION_FOLLOWING) };
            });
            if (state === 'current' && (!result.search.ordered || result.search.background !== 'rgb(' + result.search.raised.split(/\s+/).join(', ') + ')')) throw Error('Search lost the look after the dashboard: ' + JSON.stringify(result.search));
            if (state === 'off' && result.sheetOn) throw Error('Search opted out but the sheet stayed on');
            await page.raw.locator('#searchPage:not(.hide) .searchfields-txtSearch').fill('Fixture');
        });
    }

    async function walk(device, kind) {
        const spec = DEVICES[device], wanted = i => (kind === 'legacy' ? i.app === 'legacy' : i.app !== 'legacy' && i.when !== 'wizard');
        const list = cases.filter(wanted);
        if (!list.length) return;
        const browser = await launch({ engine: 'chromium', layout: kind === 'legacy' ? spec.legacy : spec.layout, base });
        try {
            const page = await browser.newPage({ ...spec.context, ...FAST, uiLanguage });
            // Jellyfin's signed-in settings use a per-user local key; the
            // launcher's unscoped language only covers signed-out pages.
            await page.raw.addInitScript(({ userId, language }) => {
                if (/^https?:$/.test(location.protocol)) localStorage.setItem(userId + '-language', language);
            }, { userId: c.userId, language: uiLanguage });
            await signIn(page, account.Name, account.Password);
            await sleep(1500);
            if (!stock) await setLook(page, true);
            const signedIn = list.filter(i => i.when === 'signed-in'), signedOut = list.filter(i => i.when === 'signed-out');
            for (const item of signedIn) await visit(page, item, device, () => stock ? capture(page, item, device, 'stock') : looks(page, item, device).then(() => /metadata-item$/.test(item.name) ? page.raw.evaluate(FORCE).then(() => audit(page, 'metadata-route-' + device, '.page:not(.hide)')).finally(() => page.raw.evaluate(RELEASE)) : null));
            if (captureGallery && device === 'desktop' && kind === 'modern')
                await publicHomeGallery(page, signedIn.find(item => item.name === 'modern-home-home'), device);
            if (kind === 'modern' && c.isAdmin && list.some(i => i.route === '#/search')) await afterDashboard(page, device, stock ? 'stock' : 'current');
            save();
            if (!stock) {
                await setLook(page, false);
                for (const item of signedIn) await visit(page, item, device, () => capture(page, item, device, 'off'));
                if (kind === 'modern' && c.isAdmin && list.some(i => i.route === '#/search')) await afterDashboard(page, device, 'off');
                await setLook(page, true);
                save();
            }
            // After this, because once a video has played #/video stops sending people Home and every later page changes.
            if (kind === 'modern' && Date.now() < deadline) {
                if (!filter || filter.test('dashboard-metadata-dialog')) await metadata(page, device);
                if (!filter || filter.test('modern-video-playing')) await player(page, device);
                save();
            }
            if (signedOut.length) {
                if (kind === 'legacy') {
                    // The legacy Sign Out link sits in the closed side menu.
                    await page.raw.evaluate(() => document.querySelector('.btnLogout').click());
                    await page.raw.waitForSelector('#txtManualName, .btnManual', { state: 'attached', timeout: 15000 });
                } else await logout(page, { nativeOnly: true });
            }
            for (const item of signedOut) {
                await visit(page, item, device, () => stock ? capture(page, item, device, 'stock') : looks(page, item, device));
                if (!stock) rowOf(item, device).states.off = { skipped: 'signed out: the opt-out belongs to a person' };
            }
            save();
        } finally { await browser.close(); }
    }

    /** Last of all, because it marks the startup wizard unfinished so its pages stop sending people Home. */
    async function wizard(device) {
        const spec = DEVICES[device], list = cases.filter(i => i.when === 'wizard');
        if (!list.length) return;
        const browser = await launch({ engine: 'chromium', layout: spec.layout, base });
        try {
            const page = await browser.newPage({ ...spec.context, ...FAST, uiLanguage });
            await page.navigate(new URL('web/#/wizard/start', base).toString());
            await settle(page);
            for (const item of list) {
                await visit(page, item, device, () => stock ? capture(page, item, device, 'stock') : looks(page, item, device));
                if (!stock) rowOf(item, device).states.off = { skipped: 'signed out: the opt-out belongs to a person' };
            }
            save();
        } finally { await browser.close(); }
    }

    try {
    if (process.env.VF_SESSION_CARDS === '1') await seedCardColours();
    if (process.env.VF_SESSION_PLAYBACK === '1') await startSessionPlayback();
    for (const device of devices) {
        for (const kind of ['modern', 'legacy']) await walk(device, kind).catch(e => { run.notes.push(device + ' ' + kind + ': ' + e.message); log(e.stack); });
        save();
    }
    } finally {
        await stopSessionPlayback();
        for (const client of cardSessions) await cardSessionRequest(client.device, client.token, 'Sessions/Logout');
    }
    if (cases.some(i => i.when === 'wizard')) {
        const config = await api('/System/Configuration');
        await api('/System/Configuration', { method: 'POST', body: JSON.stringify({ ...config, IsStartupWizardCompleted: false }) });
        for (const device of devices) await wizard(device).catch(e => { run.notes.push(device + ' wizard: ' + e.message); log(e.stack); });
        await api('/System/Configuration', { method: 'POST', body: JSON.stringify({ ...config, IsStartupWizardCompleted: true }) });
    }
    if (process.env.VF_METADATA_NAMES === '1') for (const row of run.rows) {
        const names = Object.values(row.states).flatMap(state => state.metadataNames || []);
        if (row.route === '#/metadata' && (!names.length || names.some(n => n.expected !== n.actual))) row.error ||= 'Native metadata removal buttons have missing or incorrect names';
    }
    save();
    if (captureGallery && run.gallery?.length !== 4) throw Error('The Home gallery did not finish');
    const states = {};
    for (const row of run.rows) for (const [name, s] of Object.entries(row.states)) if (s.shot) states[name] = (states[name] || 0) + 1;
    const report = { cases: cases.length, rows: run.rows.length, states, minutes: run.minutes, stopped: run.rows.filter(r => r.stopped).length, errors: run.rows.filter(r => r.error).length };
    if (run.detailsStylesheet) {
        report.detailsStylesheet = run.detailsStylesheet;
        report.passed = report.errors === 0 && report.stopped === 0 &&
            devices.every(device => run.rows.some(row => row.device === device && row.name === 'legacy-details-movie' &&
                row.states.current?.detailsStylesheet?.active && row.states.off?.detailsStylesheet?.disabled));
    }
    return report;
    } finally {
        if (removeWarning) {
            removeWarning();
            const entries = await api('/System/ActivityLog/Entries?HasUserId=false&Severity=Warning&Limit=20');
            if ((entries.Items || []).some(entry => entry.Type === 'AvatarContrastFixture')) throw Error('Disposable warning fixture was not removed');
            run.warningFixture.removed = true;
            save();
        }
    }
};

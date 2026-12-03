'use strict';
// A real mouse on a preview's Cast button, on a real server, on a library page and on Home.
const fs = require('fs'), path = require('path');
const CAST = [{ Name: 'Ann Actor', Type: 'Actor', Role: 'The lead' }, { Name: 'Ben Bright', Type: 'Actor', Role: 'The friend' }, { Name: 'Cleo Quinn', Type: 'Actor', Role: 'A very long role name that should never break the layout of the panel' }, { Name: 'Dan Director', Type: 'Director' },
    ...Array.from({ length: 21 }, (_, index) => ({ Name: 'Fixture cast member ' + (index + 4), Type: 'Actor', Role: 'A long credited role in the fixture movie' }))];
const actorCount = CAST.filter(person => person.Type === 'Actor').length;

module.exports = async ({ raw, base, sleep, ids, out, api }) => {
    const report = {};
    const save = () => fs.writeFileSync(path.join(out, 'cast.json'), JSON.stringify(report, null, 1));
    await raw.emulateMedia({ reducedMotion: 'no-preference' });
    const giveCast = id => raw.evaluate(async ([id, people]) => {
        const who = 'MediaBrowser Client="c", Device="d", DeviceId="d", Version="1"';
        const login = await (await fetch('/Users/AuthenticateByName', { method: 'POST', headers: { Authorization: who, 'Content-Type': 'application/json' }, body: JSON.stringify({ Username: 'rigadmin', Pw: 'rig-pass-1' }) })).json();
        const h = { Authorization: who + ', Token="' + login.AccessToken + '"', 'Content-Type': 'application/json' };
        const item = await (await fetch('/Users/' + login.User.Id + '/Items/' + id, { headers: h })).json();
        item.People = people;
        return (await fetch('/Items/' + id, { method: 'POST', headers: h, body: JSON.stringify(item) })).status;
    }, [id, CAST]);
    let reads = [];
    raw.on('request', r => { if (/\/Items\/[0-9a-f]{32}(\?|$)/i.test(r.url()) && r.resourceType() !== 'image') reads.push(r.url().replace(/^.*\/Items\//, '').slice(0, 12)); });
    const seen = () => raw.evaluate(() => ({ hash: location.hash.slice(0, 40), scrollY: Math.round(scrollY), panel: !!document.querySelector('.mqh-cast'), preview: !!document.querySelector('.mqh-pop:not(.is-leaving)'), names: [...document.querySelectorAll('.mqh-cast strong')].map(n => n.textContent), links: document.querySelectorAll('.mqh-cast a').length, status: (document.querySelector('.mqh-cast-status:not([hidden])') || {}).textContent }));
    const hoverCard = async (selector, id, artworkOnly = false) => {
        await raw.waitForFunction(value => {
            const card = document.querySelector(value);
            return card?.closest('.mqh-root, .mqh-library-page')?._mqPopBound === true;
        }, selector, { timeout: 15000 });
        await raw.mouse.move(4, 4);
        const card = raw.locator(selector).first();
        if (artworkOnly) {
            const art = card.locator('.cardImageContainer.coveredImage:visible').first();
            await art.evaluate(node => node.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' }));
            await sleep(250);
            const position = await art.evaluate(node => {
                const box = node.getBoundingClientRect(), owner = node.closest('.card[data-id]');
                // Jellyfin's native artwork link can cover the painted image.
                for (const [xRatio, yRatio] of [[.5, .35], [.3, .5], [.7, .5], [.5, .65]]) {
                    const x = box.left + box.width * xRatio, y = box.top + box.height * yRatio;
                    const hit = document.elementFromPoint(x, y);
                    if (hit?.closest('.card[data-id]') === owner && hit.closest('.cardImageContainer')) return { x, y };
                }
                throw Error('The watched movie artwork has no visible point owned by its native card');
            });
            await raw.mouse.move(position.x, position.y);
        } else await card.hover();
        const preview = raw.locator(`.mqh-pop[data-id="${id}"]:not(.is-leaving)`);
        await preview.waitFor({state: 'visible', timeout: 15000});
        return preview;
    };
    const clickCast = async () => {
        const button = raw.locator('.mqh-pop:not(.is-leaving) [title="Cast"]');
        const icon = await button.locator('svg').evaluate(node => ({
            viewBox: node.getAttribute('viewBox'), hidden: node.getAttribute('aria-hidden'),
            shapes: Array.from(node.children, shape => shape.localName)
        }));
        if (icon.viewBox !== '0 0 24 24' || icon.hidden !== 'true' || icon.shapes.join(',') !== 'circle,path,path') {
            throw Error('The native preview Cast button is missing its decorative icon');
        }
        await button.click({ timeout: 10000 });
        await raw.waitForFunction(() => document.querySelector('.mqh-cast li') || document.querySelector('.mqh-cast-status:not([hidden])') && !/Loading/.test(document.querySelector('.mqh-cast-status').textContent), null, { timeout: 8000 });
        await sleep(150);
    };
    for (const [name, url, selector] of [
        ['library', new URL('web/#/movies?topParentId=' + ids.movies, base).toString(), '.libraryPage:not(.hide):not(#indexPage) .card[data-id][data-type="Movie"]'],
        ['home', new URL('web/#/home', base).toString(), '.mqh-row--poster:not(.mqh-skel) .mqh-card[data-id][data-type="Movie"]']]) {
        const r = report[name] = {};
        await raw.goto('about:blank');
        await raw.goto(url);
        const first = raw.locator(selector).first();
        await first.waitFor({ state: 'visible', timeout: 30000 });
        const id = await first.getAttribute('data-id');
        if (!/^[a-f0-9]{32}$/i.test(id || '')) throw Error('Cast probe needs a real movie card');
        const card = `${selector}[data-id="${id}"]`;
        const castAbsent = process.env.VF_CAST_ABSENT === '1';
        const watched = name === 'library' && process.env.VF_PREVIEW_INDICATORS === '1';
        if (watched) {
            await api(`/UserItems/${id}/UserData?userId={uid}`, { method: 'POST', body: JSON.stringify({ Played: true, PlaybackPositionTicks: 0 }) });
            if (!(await api(`/Users/{uid}/Items/${id}`))?.UserData?.Played) throw Error('Native movie did not retain the watched state');
        }
        if (!castAbsent) {
            // Set up the native movie before interacting. Its metadata update can refresh the library.
            r.adminStatus = await giveCast(id);
            if (r.adminStatus !== 204) throw Error('The real Cast fixture update failed: ' + r.adminStatus);
        }
        if (!castAbsent || watched) await raw.reload();
        if (watched) await raw.locator(card).first().locator('.playedIndicator').waitFor({ state: 'attached' });
        const preview = await hoverCard(card, id, watched);
        r.previewSize = await preview.evaluate(async pop => {
            await Promise.allSettled(pop.getAnimations().map(animation => animation.finished));
            const { left, right, width } = pop.getBoundingClientRect();
            const play = pop.querySelector('.mqh-pop-actions .mqh-icon--play');
            const button = play.getBoundingClientRect();
            const hit = document.elementFromPoint(button.left + button.width / 2, button.top + button.height / 2);
            return { width, chosenWidth: parseFloat(pop.style.getPropertyValue('--pop-w')),
                viewportFit: left >= -0.1 && right <= innerWidth + 0.1,
                play: [button.width, button.height], playHit: play.contains(hit) };
        });
        if (!Number.isFinite(r.previewSize.chosenWidth) || Math.abs(r.previewSize.width - r.previewSize.chosenWidth) > 0.1 ||
            !r.previewSize.viewportFit || !r.previewSize.playHit) {
            throw Error('The native hover preview or Play action does not fit: ' + JSON.stringify(r.previewSize));
        }
        if (watched) {
            r.watched = await preview.evaluate(pop => {
                const art = pop.querySelector('.mqh-art'), group = art.querySelector('.mqh-native-indicators');
                const badge = group.querySelector('.mqh-native-watched:not([hidden])');
                const icon = badge?.querySelector('svg');
                if (!icon) throw Error('The actual native watched badge is not displayed');
                const originalDirection = pop.getAttribute('dir');
                try {
                    return ['ltr', 'rtl'].map(direction => {
                        pop.dir = direction;
                        const artwork = art.getBoundingClientRect(), box = group.getBoundingClientRect();
                        const mark = badge.getBoundingClientRect(), graphic = icon.getBoundingClientRect();
                        return { direction, blockStart: box.top - artwork.top,
                            inlineEnd: direction === 'rtl' ? box.left - artwork.left : artwork.right - box.right,
                            badge: [mark.width, mark.height], icon: [graphic.width, graphic.height],
                            rem: parseFloat(getComputedStyle(document.documentElement).fontSize) };
                    });
                } finally {
                    if (originalDirection === null) pop.removeAttribute('dir');
                    else pop.setAttribute('dir', originalDirection);
                }
            });
            for (const sample of r.watched) {
                const within = (values, multiplier) => values.every(value => Math.abs(value - multiplier * sample.rem) < .05);
                if (!within([sample.blockStart, sample.inlineEnd], .65) || !within(sample.badge, 1.8) || !within(sample.icon, 1.1)) {
                    throw Error('Native watched badge and icon geometry differs from the approved sizes: ' + JSON.stringify(sample));
                }
            }
        }
        if (castAbsent) {
            if (await preview.locator('[title="Cast"]').count()) throw Error('Approved baseline unexpectedly has a Cast button');
            r.castAbsent = true;
            save();
            continue;
        }
        const short = id.slice(0, 12);
        reads = [];
        await sleep(900);
        r.readsBeforeClick = reads.filter(x => x === short).length;
        r.before = await seen();
        reads = [];
        await clickCast();
        r.readsAfterClick = reads.filter(x => x === short).length;
        r.opened = await seen();
        if (r.readsBeforeClick !== 0 || r.readsAfterClick !== 1 || !r.opened.panel || !r.opened.preview || r.opened.links) {
            throw Error('Cast should read once on demand and leave the current preview in place');
        }
        r.layer = await raw.locator('.mqh-cast-scrim').evaluate(scrim => {
            const panel = scrim.querySelector('.mqh-cast'), box = panel.getBoundingClientRect();
            const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
            return { z: getComputedStyle(scrim).zIndex, receivesPointer: panel.contains(hit) };
        });
        if (r.layer.z !== '3000' || !r.layer.receivesPointer) throw Error('The Cast panel lost its layer above the preview');
        r.sizes = await raw.locator('.mqh-cast').evaluate(panel => {
            const box = node => {
                const { width, height } = node.getBoundingClientRect();
                return [width, height];
            };
            const close = panel.querySelector('.mqh-cast-close');
            const { left, top, width, height } = close.getBoundingClientRect();
            return { panel: box(panel), maxHeight: getComputedStyle(panel).maxHeight,
                close: box(close), icon: box(close.querySelector('svg')),
                faces: Array.from(panel.querySelectorAll('.mqh-cast-face'), box),
                rem: parseFloat(getComputedStyle(document.documentElement).fontSize),
                closeHit: close.contains(document.elementFromPoint(left + width / 2, top + height / 2)) };
        });
        if (!r.sizes.closeHit || r.sizes.close.join(',') !== '44,44' || r.sizes.icon.join(',') !== '22,22' ||
            r.sizes.faces.length !== actorCount || r.sizes.faces.some(face => face.some(size => Math.abs(size - 3 * r.sizes.rem) > 0.02))) {
            throw Error('The real Cast controls or avatars have incorrect geometry: ' + JSON.stringify(r.sizes));
        }
        const list = raw.locator('.mqh-cast-list');
        r.containment = await list.evaluate(node => {
            const { overflowX, overflowY } = getComputedStyle(node);
            const role = Array.from(node.querySelectorAll('.mqh-cast-role')).find(text => text.scrollWidth > text.clientWidth);
            return { overflowX, overflowY, canScroll: node.scrollHeight > node.clientHeight,
                inlineFit: node.scrollWidth === node.clientWidth,
                roleTruncated: !!role && getComputedStyle(role).textOverflow === 'ellipsis', pageY: scrollY };
        });
        const { overflowX, overflowY, canScroll, inlineFit, roleTruncated, pageY } = r.containment;
        if (overflowX !== 'auto' || overflowY !== 'auto' || !canScroll || !inlineFit || !roleTruncated) {
            throw Error('The real Cast list fails clipping or scrolling: ' + JSON.stringify(r.containment));
        }
        await list.hover();
        await raw.mouse.wheel(0, 120);
        await raw.waitForFunction(() => document.querySelector('.mqh-cast-list')?.scrollTop > 0);
        r.scroll = await list.evaluate(node => {
            const result = { listY: node.scrollTop, pageY: scrollY };
            node.scrollTop = 0;
            return result;
        });
        if (r.scroll.pageY !== pageY) throw Error('Wheeling the Cast list moved the page');
        await raw.screenshot({ path: path.join(out, 'cast-' + name + '.png') });
        const face = await raw.locator('.mqh-cast-person').first().boundingBox();
        await raw.mouse.click(face.x + 20, face.y + 20);
        await sleep(400);
        r.afterFaceClick = await seen();
        await raw.goBack();
        await sleep(600);
        r.afterBack = await seen();
        await hoverCard(card, id, watched);
        await clickCast();
        await raw.keyboard.press('Escape');
        await sleep(400);
        r.afterEscape = await seen();
        save();
    }
    return report;
};

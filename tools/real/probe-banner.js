'use strict';
// On a real server: click a banner dot with a real mouse, move away, and see whether the banner moves on by itself.
module.exports = async ({ raw, base, sleep, api, ids }) => {
    await raw.emulateMedia({ reducedMotion: 'no-preference' });
    // The test library has almost no backdrops, so widen only the banner's own list. Everything else is real.
    await raw.route(/\/Items\?.*ImageTypes=Backdrop/i, async route => {
        const url = new URL(route.request().url());
        url.searchParams.delete('ImageTypes'); url.searchParams.delete('MinCommunityRating'); url.searchParams.delete('IsPlayed');
        url.searchParams.set('Limit', '12');
        const res = await route.fetch({ url: url.toString() });
        const body = await res.json();
        (body.Items || []).forEach(i => { i.BackdropImageTags = i.BackdropImageTags && i.BackdropImageTags.length ? i.BackdropImageTags : ['test']; });
        await route.fulfill({ response: res, json: body });
    });
    const uploads = null;
    await raw.goto('about:blank');
    await raw.goto(new URL('web/#/home', base).toString());
    await raw.waitForSelector('.mqh-dot', { state: 'attached', timeout: 30000 });
    await sleep(2500);
    const state = () => raw.evaluate(() => {
        const dots = [...document.querySelectorAll('.mqh-dot')], index = dots.findIndex(d => d.classList.contains('is-active'));
        const bar = dots[index] && dots[index].getAnimations({ subtree: true }).find(a => a.animationName === 'mqh-fill');
        const hero = document.querySelector('.mqh-hero');
        return { index, dots: dots.length, paused: hero.classList.contains('is-paused'), staticBar: hero.classList.contains('is-static'), bar: bar ? Math.round(bar.currentTime) : null, focus: document.activeElement.className.toString().slice(0, 30) };
    });
    const until = async (from, ms) => {
        const start = Date.now();
        while (Date.now() - start < ms) { if ((await state()).index !== from) return Date.now() - start; await sleep(100); }
        return null;
    };
    const result = { uploads, start: await state() };
    const target = (result.start.index + 2) % result.start.dots;
    const dot = raw.locator('.mqh-dot').nth(target);
    await dot.scrollIntoViewIfNeeded().catch(() => {});
    const box = await dot.boundingBox();
    if (!box) return { uploads, start: result.start, target, why: await raw.evaluate(() => { const h = document.querySelector('.mqh-hero'), d = document.querySelector('.mqh-dots'); return { hero: !!h, cls: h && h.className, heroBox: h && JSON.stringify(h.getBoundingClientRect()), dotsHidden: d && d.hidden, dotsDisplay: d && getComputedStyle(d).display, count: d && d.children.length, slot: !!document.querySelector('.mqh-hero-dot-slot'), hash: location.hash }; }) };
    await raw.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 5 });
    await sleep(150);
    await raw.mouse.down(); await sleep(80); await raw.mouse.up();
    await sleep(150);
    result.afterClick = await state();
    await raw.mouse.move(4, 4, { steps: 5 });
    await sleep(100);
    result.afterLeave = await state();
    result.movedAfterMs = await until(result.afterLeave.index, 12000);
    // Hover part way through, then leave: the banner should move on when the bar fills, not a whole cycle later.
    const pre = await state();
    await sleep(4000);
    const box2 = await raw.locator('.mqh-hero').boundingBox();
    await raw.mouse.move(box2.x + box2.width / 2, box2.y + 60, { steps: 4 });
    await sleep(1500);
    result.hovering = await state();
    await raw.mouse.move(4, 4, { steps: 4 });
    const left = await state();
    result.left = left;
    result.movedAfterHoverMs = await until(left.index, 12000);
    result.note = pre;
    return result;
};

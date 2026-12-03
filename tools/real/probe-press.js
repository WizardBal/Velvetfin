'use strict';
// Sweep a real mouse press across the preview's entry animation on a real server and record what a person sees.
// Offsets are ms after the preview appears; a negative offset presses that long before it is due.
const list = (name, fallback) => String(process.env[name] || fallback).split(',').filter(Boolean);
const OFFSETS = list('VF_OFFSETS', '-60,0,60,120,180,230,300').map(Number);
const HOLDS = list('VF_HOLDS', '90').map(Number);
const SPOTS = list('VF_SPOTS', 'centre,low');
const PLACES = list('VF_PLACES', 'top,bottom');
const SURFACES = list('VF_SURFACES', 'library,shows,poster,wide,seeall');
const JITTER = Number(process.env.VF_JITTER || 0);
const SPOT = { centre: 0.5, low: 0.9, high: 0.1 };
const PLACE = { top: 0.3, middle: 0.5, bottom: 0.82 };
const NAV = /#\/(details|video)/;
const DWELL = 480;

const logger = latency => {
    if (window.__pc) return;
    const pc = window.__pc = { card: null, popAt: 0, events: [], ready: null, appeared: null, hoverAt:null, visibleAt:null, releaseAt:null, navigationAt:null,
        mark(card, offset) {
            this.card = card;
            this.popAt = 0;
            this.events.length = 0;
            this.hoverAt=this.visibleAt=this.releaseAt=this.navigationAt=null;
            this.appeared = null;
            this.ready = offset < 0 ? null : new Promise(done => {
                const deadline = setTimeout(() => {
                    this.appeared = null;
                    done(false);
                }, 2500);
                this.appeared = () => {
                    clearTimeout(deadline);
                    this.appeared = null;
                    setTimeout(() => done(true), offset);
                };
            });
        } };
    window.addEventListener('pointerover',e=>{
        if (e.isTrusted && e.pointerType === 'mouse' && pc.hoverAt === null && pc.card &&
            e.target.closest('.mqh-card,.card') === pc.card && !e.target.closest('.cardText,.cardFooter,.mqh-meta-line')) pc.hoverAt = e.timeStamp;
    },{capture:true,passive:true});
    const short = v => String(v || '').split(' ').slice(0, 3).join('.');
    const say = n => {
        if (!n || !n.closest) return 'none';
        const hit = n.closest('button,a');
        if (n.closest('.mqh-pop')) return 'pop:' + (hit ? short(hit.className) || hit.tagName : 'body');
        if (n.closest('.mqh-card,.card')) return 'card:' + (hit ? hit.tagName + '.' + short(hit.className.baseVal || hit.className) + (hit.title ? '[' + hit.title + ']' : '') : n.tagName + '.' + short(n.className));
        return 'page:' + n.tagName + '.' + short(n.className);
    };
    const when = () => pc.popAt ? Math.round(performance.now() - pc.popAt) : -1;
    // How visible the thing under the pointer really is: a control nobody can see must not take a click.
    const looks = n => {
        const hit = n && n.closest && n.closest('button,a');
        const over = n && n.closest && n.closest('.cardOverlayContainer');
        if (!over) return null;
        const seen = el => { let o = 1; for (let x = el; x && x !== document.body; x = x.parentElement) o *= Number(getComputedStyle(x).opacity); return Math.round(o * 100) / 100; };
        return { shown: seen(hit || over), overlayEvents: getComputedStyle(over).pointerEvents, hitEvents: hit ? getComputedStyle(hit).pointerEvents : null, page: !!n.closest('.mqh-library-page') };
    };
    for (const type of ['pointerdown', 'pointerup', 'click', 'pointercancel', 'dragstart']) window.addEventListener(type, e => {
        if(type==='pointerup' && e.isTrusted) pc.releaseAt=e.timeStamp;
        if(latency) return;
        const pop = document.querySelector('.mqh-pop:not(.is-leaving)');
        const box = pop && pop.getBoundingClientRect();
        pc.events.push({ type, t: when(), target: say(e.target), trusted: e.isTrusted,
            entering: !!(pop && pop.classList.contains('is-entering')),
            box: box && [box.left, box.top, box.right, box.bottom].map(Math.round), looks: looks(e.target) });
    }, { capture: true, passive: true });
    // How far each click got on its way back up, and whether anybody claimed it.
    if(!latency) for (const node of [document, window]) node.addEventListener('click', e => {
        pc.events.push({ type: 'bubbled:' + (node === window ? 'window' : 'document'), t: when(), target: say(e.target), trusted: e.isTrusted, prevented: e.defaultPrevented });
    });
    const navigation=()=>{
        if(pc.releaseAt!==null && pc.navigationAt===null && /^#\/(details|video)/.test(location.hash)) pc.navigationAt=performance.now();
    };
    if(latency) for(const name of ['pushState','replaceState']) {
        const native=history[name];
        history[name]=function(...args) {
            const before=location.href,result=Reflect.apply(native,this,args);
            if(location.href!==before) navigation();
            return result;
        };
    }
    window.addEventListener('hashchange', () => {
        navigation();
        if(!latency) pc.events.push({ type: 'hashchange', t: when(), target: location.hash.slice(0, 24) });
    });
    const real = EventTarget.prototype.dispatchEvent;
    if(!latency) EventTarget.prototype.dispatchEvent = function (event) {
        const out = real.call(this, event);
        if (event.type === 'click') pc.events.push({ type: 'dispatched', t: when(), target: say(this), tag: this.tagName, href: this.getAttribute && this.getAttribute('href'),
            action: this.getAttribute && this.getAttribute('data-action'), cls: String(this.className || ''), result: out, prevented: event.defaultPrevented });
        return out;
    };
    const matchingPreview = n => n.classList && n.classList.contains('mqh-pop') && pc.card && n.dataset.id === pc.card.dataset.id;
    new MutationObserver(records => {
        for (const m of records) {
            for (const n of m.addedNodes) if (pc.hoverAt !== null && matchingPreview(n)) {
                if (!pc.popAt) pc.popAt = performance.now();
                if(latency) {
                    const hover=pc.hoverAt,until=performance.now()+2500;
                    const visible=()=>{
                        if(!n.isConnected || pc.hoverAt!==hover || pc.visibleAt!==null || performance.now()>until) return;
                        if(n.checkVisibility({ opacityProperty:true, visibilityProperty:true, contentVisibilityAuto:true })) {
                            const box=n.getBoundingClientRect();
                            if(box.width>0 && box.height>0 && box.left<innerWidth && box.right>0 && box.top<innerHeight && box.bottom>0) {
                                pc.visibleAt=performance.now();
                                pc.appeared?.();
                                return;
                            }
                        }
                        requestAnimationFrame(visible);
                    };
                    requestAnimationFrame(visible);
                } else pc.appeared?.();
                pc.events.push({ type: 'added', t: when() });
            }
            for (const n of m.removedNodes) if (matchingPreview(n)) pc.events.push({ type: 'removed', t: when() });
        }
    }).observe(document, { subtree: true, childList: true });
};

const nativeLibraryCard = '.libraryPage:not(.hide, #indexPage, #itemDetailPage, #videoOsdPage) .card[data-id]:not(.mqh-card)';
const selector = surface => ({
    poster: '.mqh-row--poster:not(.mqh-skel) .mqh-card[data-id]:not(.mqh-card--library)',
    wide: '.mqh-row:not(.mqh-row--poster):not(.mqh-skel) .mqh-card[data-id]:not(.mqh-card--library)',
    seeall: '.mqh-grid .mqh-card[data-id]',
    library: nativeLibraryCard + '[data-type="Movie"]',
    shows: nativeLibraryCard + '[data-type="Series"]' })[surface];

const place = ([sel, wanted]) => {
    const art = c => c.querySelector('.mqh-art, .cardImageContainer');
    const seen = n => { const r = n.getBoundingClientRect(); return r.width > 40 && r.height > 40; };
    const cards = [...document.querySelectorAll(sel)].filter(c => !c.closest('.page.hide') && art(c) && seen(art(c)));
    if (!cards.length) return false;
    const box = art(cards[Math.min(3, cards.length - 1)]).getBoundingClientRect();
    window.scrollBy(0, box.top + box.height / 2 - innerHeight * wanted);
    return true;
};

const find = ([sel, wanted, spot, offset]) => {
    const seen = n => { const r = n.getBoundingClientRect(); return r.width > 40 && r.height > 40 && r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight; };
    const mid = n => { const r = n.getBoundingClientRect(); return r.top + r.height / 2; };
    const goal = innerHeight * wanted;
    const arts = [...document.querySelectorAll(sel)].filter(c => !c.closest('.page.hide')).map(c => c.querySelector('.mqh-art, .cardImageContainer')).filter(a => a && seen(a));
    arts.sort((a, b) => Math.abs(mid(a) - goal) - Math.abs(mid(b) - goal));
    if (!arts.length) return null;
    const top = arts[0].getBoundingClientRect().top;
    const near = arts.filter(a => Math.abs(a.getBoundingClientRect().top - top) < 4);
    const art = near[Math.min(3, near.length - 1)];
    const r = art.getBoundingClientRect();
    const card = art.closest(sel), x = r.left + r.width / 2, y = r.top + r.height * spot;
    const hit = document.elementFromPoint(x, y);
    const targetable = hit && hit.closest(sel) === card && !hit.closest('.cardText,.cardFooter,.mqh-meta-line');
    if (targetable) window.__pc.mark(card, offset);
    return { l: r.left, t: r.top, w: r.width, h: r.height, x, y, id: card.dataset.id, targetable: !!targetable };
};

module.exports = async ({ raw, base, sleep, ids, out }) => {
    const latency=process.env.VF_LATENCY==='1',cpuThrottles=list('VF_CPU','1').map(Number),repeats=Number(process.env.VF_REPEATS || 1);
    if(!Number.isInteger(repeats)||repeats<1||repeats>30) throw Error('VF_REPEATS must be between 1 and 30');
    if(!cpuThrottles.length || new Set(cpuThrottles).size!==cpuThrottles.length || cpuThrottles.some(rate=>![1,4].includes(rate))) throw Error('VF_CPU must list distinct rates of 1 or 4');
    const cdp=cpuThrottles.includes(4) ? await raw.context().newCDPSession(raw) : null;
    let currentThrottle=1;
    await raw.emulateMedia({ reducedMotion: 'no-preference' });
    await raw.addInitScript(logger,latency);
    const urls = {
        library: new URL('web/#/movies?topParentId=' + ids.movies + '&collectionType=movies', base).toString(),
        shows: new URL('web/#/tv?topParentId=' + ids.shows + '&collectionType=tvshows', base).toString(),
        poster: new URL('web/#/home', base).toString(), wide: new URL('web/#/home', base).toString(), seeall: null };
    const ready = s => s === 'library' || s === 'shows' ? selector(s) + ' .cardImageContainer' : s === 'seeall' ? '.mqh-grid .mqh-card[data-id]' : '.mqh-row:not(.mqh-skel) .mqh-card[data-id]';
    const open = async surface => {
        await raw.mouse.move(4, 4);
        await raw.goto('about:blank');
        await raw.goto(urls[surface] || urls.poster);
        await raw.waitForSelector(surface === 'seeall' && !urls.seeall ? ready('poster') : ready(surface), { timeout: 30000 });
        await sleep(surface === 'library' || surface === 'shows' ? 1500 : 2500);
        if (surface === 'seeall' && !urls.seeall) {
            await raw.evaluate(() => { const more = document.querySelector('.mqh-row--poster .mqh-more') || [...document.querySelectorAll('.mqh-more')].pop(); more.scrollIntoView({ block: 'center' }); more.click(); });
            await raw.waitForSelector(ready('seeall'), { timeout: 20000 });
            await sleep(1200);
            urls.seeall = await raw.evaluate(() => location.href);
        }
    };
    const cases = [];
    for(const cpuThrottle of cpuThrottles) for (const surface of SURFACES) for(let sample=0;sample<repeats;sample++) for (const where of PLACES) for (const spot of SPOTS) for (const hold of HOLDS) for (const offset of OFFSETS) cases.push({ cpuThrottle, sample, surface, where, spot, hold, offset });
    const results = [], dumps = {};
    const save = () => require('fs').writeFileSync(require('path').join(out, 'partial.json'), JSON.stringify({ result: results }));
    let at = null;
    for (const c of cases) {
        if(c.cpuThrottle!==currentThrottle) { await cdp.send('Emulation.setCPUThrottlingRate',{rate:c.cpuThrottle});currentThrottle=c.cpuThrottle;at=null; }
        const here = at === c.surface && await raw.evaluate(u => location.hash === new URL(u).hash, urls[c.surface]);
        if (!here) {
            try { await open(c.surface); at = c.surface; }
            catch (err) { results.push({ ...c, outcome: 'page not ready', error: String(err).slice(0, 200) }); save(); at = null; continue; }
        }
        await raw.mouse.move(4, 4);
        await sleep(260);
        const sel = selector(c.surface), wanted = PLACE[c.where];
        if (!dumps[c.surface]) {
            dumps[c.surface] = await raw.evaluate(s => { const n = document.querySelector(s); return n ? n.outerHTML.slice(0, 1800) : null; }, sel);
            require('fs').writeFileSync(require('path').join(out, 'dumps.json'), JSON.stringify(dumps, null, 1));
        }
        if (!await raw.evaluate(place, [sel, wanted])) {
            results.push({ ...c, outcome: 'no card', why: await raw.evaluate(s => {
                const cards = [...document.querySelectorAll(s)], b = document.querySelector('.mqh-browse'), g = document.querySelector('.mqh-grid');
                return { hash: location.hash.slice(0, 60), cards: cards.length, sized: cards.filter(n => n.getBoundingClientRect().height > 40).length, hiddenPage: cards.filter(n => n.closest('.page.hide')).length,
                    browse: !!b, browseBox: b && Math.round(b.getBoundingClientRect().height), grid: g && g.children.length, skeleton: !!document.querySelector('.mqh-browse .mqh-skel:not([hidden])'), scrollY: Math.round(scrollY), height: document.documentElement.scrollHeight,
                    pages: [...document.querySelectorAll('.page')].map(p => p.id + (p.classList.contains('hide') ? ':hide' : ':shown')).join(' ') };
            }, sel) });
            save();
            await sleep(400);
            continue;
        }
        await sleep(300);
        const r = await raw.evaluate(find, [sel, wanted, SPOT[c.spot], c.offset]);
        if (!r || !r.targetable) {
            results.push({ ...c, outcome: r ? 'card artwork is covered' : 'no card in view', selectedId: r && r.id });
            save();
            continue;
        }
        const { x, y } = r;
        await raw.mouse.move(x - 12, y - 6, { steps: 4 });
        await raw.mouse.move(x, y, { steps: 3 });
        if (c.offset >= 0) {
            if (!await raw.evaluate(() => window.__pc.ready)) {
                const observation=await raw.evaluate(([x,y])=>{
                    const pc=window.__pc, selected=pc.card, root=selected.closest('.libraryPage,.mqh-root');
                    const hit=document.elementFromPoint(x,y),card=hit && hit.closest('.mqh-card,.card');
                    return {route:location.hash,visibility:document.visibilityState,hit:hit && hit.tagName+'.'+String(hit.className),card:card && card.dataset.id,
                        sameCard:card===selected,connected:selected.isConnected,hoverClass:selected.classList.contains('mq-mouse-hover'),
                        bound:!!root?._mqPopBound,type:selected.dataset.type,hoverAt:pc.hoverAt,popAt:pc.popAt,visibleAt:pc.visibleAt,events:pc.events.slice(0,24),
                        previewId:document.querySelector('.mqh-pop:not(.is-leaving)')?.dataset.id,dialog:!!document.querySelector('.mqx-panel')};
                },[x,y]);
                results.push({ ...c, outcome: 'no preview', selectedId:r.id, at: [Math.round(x), Math.round(y)],observation });
                save();
                if (results.length >= 3 && results.slice(-3).every(v => v.outcome === 'no preview')) break;
                continue;
            }
        } else await sleep(DWELL + c.offset);
        await raw.mouse.down();
        if (JITTER) await raw.mouse.move(x + JITTER, y + JITTER);
        await sleep(c.hold);
        await raw.mouse.up();
        let quick = '';
        for (let wait = 0; wait < 1500 && !NAV.test(quick); wait += 100) { await sleep(100); quick = await raw.evaluate(() => location.hash); }
        const end = await raw.evaluate(() => {
            const p=window.__pc;
            return { pop: !!document.querySelector('.mqh-pop:not(.is-leaving)'), events:p.events.slice(0,24),
                previewMs:p.hoverAt!==null && p.visibleAt!==null ? Math.max(0,p.visibleAt-p.hoverAt-480) : null,
                clickMs:p.releaseAt!==null && p.navigationAt!==null ? p.navigationAt-p.releaseAt : null };
        });
        const opened = NAV.test(quick);
        const down = end.events.find(e => e.type === 'pointerdown');
        const played = /#\/video/.test(quick);
        const detailsId = opened && !played ? new URLSearchParams(quick.split('?')[1]).get('id') : null;
        const outcome = played ? 'STARTED PLAYING' : opened ? (detailsId === r.id ? 'opened' : 'opened another title') : end.pop ? 'nothing, preview stayed' : 'LOST, preview closed';
        results.push({ ...c, outcome, selectedId:r.id, detailsId,
            previewMs:end.previewMs,clickMs:end.clickMs,
            real: down && down.t, press: down && down.target, entering: down && down.entering, box: down && down.box,
            at: [Math.round(x), Math.round(y)], card: [r.l, r.t, r.l + r.w, r.t + r.h].map(Math.round), events: end.events });
        save();
        if (opened) {
            await raw.mouse.move(4, 4);
            await raw.goBack().catch(() => {});
            await sleep(600);
            const back = await raw.evaluate(u => location.hash === new URL(u).hash, urls[c.surface]);
            at = back && !played ? c.surface : null;
            if (back) await raw.waitForFunction(s => [...document.querySelectorAll(s)].some(n => !n.closest('.page.hide') && n.getBoundingClientRect().height > 40), selector(c.surface), { timeout: 20000 }).catch(() => { at = null; });
            await sleep(700);
        }
    }
    require('fs').writeFileSync(require('path').join(out, 'dumps.json'), JSON.stringify(dumps, null, 1));
    return latency ? {...assessLatency(results,cases),cpuThrottles,results} : results;
};

function pressKey({ surface, cpuThrottle, sample, where, spot, hold, offset }) {
    return JSON.stringify([surface, cpuThrottle, sample, where, spot, hold, offset]);
}

function assessLatency(results, cases) {
    const budget=require('../perf/budgets.json').interaction,errors=[],warnings=[],surfaces=[];
    const valid=value=>typeof value==='number'&&Number.isFinite(value)&&value>=0;
    const selectedDetails=row=>row.outcome==='opened'&&typeof row.selectedId==='string'&&row.selectedId.length>0&&row.detailsId===row.selectedId;
    const p95=values=>values.slice().sort((a,b)=>a-b)[Math.ceil(values.length*0.95)-1] ?? null;
    if(!results.length) errors.push('no interaction samples');
    const planned = new Set(cases.map(pressKey));
    const measured = new Set(results.map(pressKey));
    if (planned.size !== cases.length) errors.push('duplicate planned interaction');
    if (measured.size !== results.length) errors.push('duplicate measured interaction');
    if (cases.some(press => !measured.has(pressKey(press)))) errors.push('missing planned interaction');
    if (results.some(press => !planned.has(pressKey(press)))) errors.push('unplanned measured interaction');
    for(const cpuThrottle of new Set(results.map(r=>r.cpuThrottle || 1))) for(const surface of new Set(results.map(r=>r.surface))) {
        const rows=results.filter(r=>r.surface===surface && (r.cpuThrottle || 1)===cpuThrottle),previews=rows.filter(r=>r.offset>=0);
        const acceptsPlayback = !['library','poster'].includes(surface);
        if(rows.some(r=>!(selectedDetails(r) || acceptsPlayback && r.outcome==='STARTED PLAYING')||!valid(r.clickMs))) errors.push(surface+': missing expected navigation or click timing');
        if(previews.some(r=>!valid(r.previewMs))) errors.push(surface+': missing preview timing');
        if(rows.length<20||previews.length<20) errors.push(surface+': fewer than twenty click or preview samples');
        const result={surface,cpuThrottle,reportOnly:cpuThrottle!==1,clickSamples:rows.length,previewSamples:previews.length,previewP95Ms:p95(previews.map(r=>r.previewMs).filter(valid)),clickP95Ms:p95(rows.map(r=>r.clickMs).filter(valid))};
        // T-PERF budgets block at normal speed; throttled timings are reported
        // until device measurements establish their budgets. Functionality still blocks.
        const timingIssues=result.reportOnly ? warnings : errors;
        if(result.previewP95Ms>budget.previewP95Ms) timingIssues.push(surface+' '+cpuThrottle+'x: preview latency exceeds '+budget.previewP95Ms+' ms');
        if(result.clickP95Ms>budget.clickP95Ms) timingIssues.push(surface+' '+cpuThrottle+'x: click latency exceeds '+budget.clickP95Ms+' ms');
        surfaces.push(result);
    }
    return {passed:!errors.length,errors,warnings,surfaces};
}
module.exports.assessLatency=assessLatency;
module.exports.logger=logger;
module.exports.selector=selector;

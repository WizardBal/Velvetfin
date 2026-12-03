/* Real-browser Velvetfin journeys. Requires a live disposable rig and installed Chrome. */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { launch, sleep } = require('./playwright');
const mapping = require('./journeys.json');

function arg(name, fallback) { const i = process.argv.indexOf('--' + name); return i < 0 ? fallback : process.argv[i + 1]; }
function assert(condition, message) { if (!condition) throw new Error(message); }
async function signIn(page, base, user, password, expectedUserId) {
    const authWindow={start:Date.now(),end:Infinity,reason:'Stock Jellyfin SDK opens one tokenless socket before login; server rejects it, then native authenticated socket connects.'};
    (page.expectedNativeAuthWindows||=[]).push(authWindow);
    const action={kind:'sign-in',start:authWindow.start,completed:false};(page.nativeAuthenticationActions||=[]).push(action);
    try {
    await page.navigate(new URL('web/', base).toString());
    const deadline = Date.now() + 45000;
    let typed = false;
    while (Date.now() < deadline) {
        const state = await page.evaluate(() => ({
            form: Array.from(document.querySelectorAll('#txtManualName')).some(node=>node.getBoundingClientRect().width>0),
            manual: Array.from(document.querySelectorAll('.btnManual')).some((x) => { const r=x.getBoundingClientRect(); return r.width > 0 && r.height > 0; }),
            home: !!document.querySelector('.mqh-root')
            ,customize: !!document.querySelector('.mqx-hbtn')
        }));
        const stored=await credentials(page);
        if (!state.form && (state.home || state.customize) && stored && (!expectedUserId || stored.UserId?.toLowerCase()===expectedUserId.toLowerCase())) { const native=await page.evaluate(async()=>({uid:window.ApiClient.getCurrentUserId(),serverId:window.ApiClient.serverId(),userId:(await window.ApiClient.getCurrentUser()).Id}));assert(native.uid?.toLowerCase()===stored.UserId.toLowerCase()&&native.userId?.toLowerCase()===stored.UserId.toLowerCase()&&native.serverId,'Native signed-in actor does not match stored credentials');action.completed=true;action.completedAt=Date.now();action.userId=stored.UserId;action.serverId=native.serverId;action.nativeIdentity=native;action.tokenSha256=crypto.createHash('sha256').update(stored.AccessToken).digest('hex');authWindow.end=action.completedAt+500; return; }
        if (state.form && !typed) {
            typed = true;
            const name=page.raw.locator('#txtManualName:visible').last();
            const form=name.locator('xpath=ancestor::form');
            await name.fill(user);
            await form.locator('#txtManualPassword:visible').fill(password);
            await form.locator('button[type=submit]:visible,.button-submit:visible').first().click();
        } else if (state.manual && !typed) {
            try{await page.raw.locator('.btnManual:visible').first().click({timeout:1000});}catch(error){if(!await page.raw.locator('#txtManualName:visible').count())throw error;}
        }
        await sleep(250);
    }
    const failureDirectory=path.join(process.env.VELVETFIN_RIG_RUN||'.test-results','journeys');fs.mkdirSync(failureDirectory,{recursive:true});
    await page.screenshot(path.join(failureDirectory,'login-timeout-'+(page.rigEnvironment?.layout||'unknown')+'.png')).catch(()=>{});
    fs.writeFileSync(path.join(failureDirectory,'login-timeout-'+(page.rigEnvironment?.layout||'unknown')+'.json'),JSON.stringify(await page.evaluate(()=>({url:location.href,bodyClass:document.body.className,ids:Array.from(document.querySelectorAll('[id]')).map(x=>({id:x.id,className:x.className,visible:x.getBoundingClientRect().width>0})),homeMarkup:Array.from(document.querySelectorAll('[data-role=page],.homePage,.view')).map(x=>x.outerHTML.slice(0,20000)),text:document.body.innerText.slice(0,5000),inputs:Array.from(document.querySelectorAll('input')).map(x=>({id:x.id,type:x.type,visible:x.getBoundingClientRect().width>0})),buttons:Array.from(document.querySelectorAll('button,a')).map(x=>({text:x.textContent.trim(),className:x.className,aria:x.getAttribute('aria-label'),visible:x.getBoundingClientRect().width>0}))})),null,2));
    throw new Error('real Jellyfin login did not reach Velvetfin home within 45 seconds');
    } finally {
        if (!Number.isFinite(authWindow.end)) authWindow.end=Date.now();
    }
}
async function credentials(page) {
    return page.evaluate(() => {
        try { const store=JSON.parse(localStorage.getItem('jellyfin_credentials')||'{}'); const s=(store.Servers||[]).find((x)=>x.AccessToken); return s ? {UserId:s.UserId,AccessToken:s.AccessToken} : null; } catch (_) { return null; }
    });
}
async function domSummary(page) {
    return page.evaluate(() => ({url:location.href, roots:document.querySelectorAll('.mqh-root').length,
        heroes:document.querySelectorAll('.mqh-hero').length, cards:document.querySelectorAll('.mqh-root .mqh-card').length,
        loadedCards:document.querySelectorAll('.mqh-root .mqh-card[data-id]').length,
        rows:document.querySelectorAll('.mqh-root .mqh-row').length,
        cardBoxes:document.querySelectorAll('.mqh-root .cardBox').length, rootText:(document.querySelector('.mqh-root')?.innerText||'').slice(0,500),
        rootMarkup:(document.querySelector('.mqh-root')?.outerHTML||'').slice(0,1200),nativeCards:document.querySelectorAll('#indexPage:not(.hide) .card[data-id]').length,nativeDetails:!!document.querySelector('#itemDetailPage:not(.hide)'),nativeText:document.body.innerText.slice(0,500),
        customize:document.querySelectorAll('.mqx-hbtn').length, headerLinks:Array.from(document.querySelectorAll('header a, .skinHeader a, .headerTabs a')).map((a)=>({text:(a.textContent||'').trim(),href:a.getAttribute('href'),aria:a.getAttribute('aria-label')}))}));
}
async function apiGet(base, creds, pathName, {signal}={}) {
    const response = await fetch(new URL(pathName.replace(/^\/+/,''), base.endsWith('/')?base:base+'/'), {signal,headers:{
        'X-Emby-Token':creds.AccessToken, 'X-MediaBrowser-Token':creds.AccessToken,
        Authorization:`MediaBrowser Client="VelvetfinRig", Device="rig", DeviceId="velvetfin-rig", Version="1.0", Token="${creds.AccessToken}"`,
        Accept:'application/json'
    }});
    const body = await response.text();
    if (!response.ok) throw new Error(`server assertion ${pathName}: HTTP ${response.status}`);
    try { return JSON.parse(body); } catch (_) { return body; }
}
function assertRequestIdentity(requests, userId) {
    for (const request of requests) {
        const url = new URL(request.url);
        const id = url.searchParams.get('userId') || url.searchParams.get('UserId') || url.pathname.match(/\/Users\/([a-f0-9]{32})(?:\/|$)/i)?.[1];
        assert(!id || id.toLowerCase() === userId.toLowerCase(), 'request carries another account identity: ' + request.url);
    }
}
function verifyAccountPreferenceCache(observed, userId, confirmed) {
    const {actor, loadedFor, serverId, active, stored} = observed;
    assert(actor === userId && loadedFor === userId, 'active preferences do not belong to the signed-in account');
    assert(serverId && stored?.version === 1 && stored.serverId === serverId && stored.userId === userId,
        'device cache belongs to another account or server');
    const rows = (confirmed.CustomPrefs.rowsOff || '').split(',').filter(Boolean).sort();
    const accent = JSON.parse(confirmed.CustomPrefs.look || 'null')?.accent;
    for (const values of [active, stored.values]) {
        assert(Array.isArray(values?.rowsOff) && JSON.stringify([...values.rowsOff].sort()) === JSON.stringify(rows),
            'account cache did not retain the current server feed preferences');
        assert(values.look?.accent === accent, 'account cache did not retain the current server accent');
    }
}
function expectedNative(page, x) {
    const allowed = require('./native-warning-allowlist.json');
    const duringLogout=(page.expectedNativeWindows||[]).some(w=>x.at>=w.start&&x.at<=w.end);
    const duringAuth=(page.expectedNativeAuthWindows||[]).some(w=>x.at>=w.start&&x.at<=w.end);
    const expectedNetworkFault=(page.expectedNetworkWindows||[]).some(w=>x.at>=w.start&&x.at<=w.end)&&(/net::ERR_(?:CONNECTION_REFUSED|CONNECTION_CLOSED|EMPTY_RESPONSE|FAILED|ABORTED)/.test(x.text||'')||/WebSocket connection.*(?:closed|failed)/.test(x.text||'')||[404,503].includes(x.status)&&/\/Velvetfin\//.test(x.url||''));
    const nativeLogout = duringLogout && /^http:\/\/127\.0\.0\.1:\d+\/(?:jellyfin\/)?(System\/Info|UserViews|SyncPlay\/List)(\?|$)/.test(x.url||'') && (x.status===401||/status of 401/.test(x.text||'')) && (page.nativeTraffic||[]).some(t=>t.url===x.url&&[0,401].includes(t.status)&&/node_modules\.axios\.bundle\.js/.test(t.stack||'')&&!/velvetfin\/(?:velvetfin|boot)\.js/.test(t.stack||''));
    return require('./availability-faults').expected(page,x) || require('./availability-websocket').expected(page,x) || (!page.nativeAuthEvidenceEnabled&&nativeLogout) || expectedNetworkFault || allowed.some(rule=>(!page.nativeAuthEvidenceEnabled||!rule.during)&&(!rule.during||rule.during==='native-signout'&&duringLogout||rule.during==='native-authentication'&&duringAuth)&&new RegExp(rule.message).test(x.text||'')&&new RegExp(rule.source).test(x.url||''));
}
function checkConsole(page, starts = {}) {
    const allowed = require('./native-warning-allowlist.json');
    const auth=starts.authQualification||{startup:[],logout:[]},consoleIndices=new Set([...auth.startup,...auth.logout].map(x=>x.consoleIndex)),httpIndices=new Set(auth.logout.map(x=>x.httpIndex));
    const first=starts.console||0,context=starts.nativeHlsObservation,qualified=context?require('./native-hls-qualification').qualification(context,starts.runtimeVersion):null;
    const errors = page.console.slice(first).filter((x,i) => {const index=first+i,raw=context?.rawDiagnostics?.console?.[index],same=raw&&raw.type===x.type&&raw.text===x.text&&raw.url===x.url&&raw.at===x.at;const hls=qualified?.consoleIndex===index||qualified?.startupStall?.consoleIndex===index;return ['error','warning'].includes(String(x.type).toLowerCase())&&!consoleIndices.has(index)&&!expectedNative(page,x)&&!(hls&&same);});
    const exceptions = page.exceptions.slice(starts.exceptions || 0);
    const badResponses = page.badResponses.slice(starts.responses || 0).filter((x,i)=>!httpIndices.has((starts.responses||0)+i)&&!expectedNative(page,x));
    assert(!errors.length, 'browser console errors/warnings: ' + JSON.stringify(errors.slice(0,3)));
    assert(!exceptions.length, 'uncaught browser exceptions: ' + JSON.stringify(exceptions.slice(0,3)));
    assert(!badResponses.length, 'HTTP error responses: ' + JSON.stringify(badResponses.slice(0,3)));
}
function journeyBehaviorIds(id,mappedIds,f01Soak){
    // The focused soak bypasses normal J11 membership/child/sole-source checks.
    return id==='J-11'&&f01Soak?[]:[...mappedIds];
}
async function runOne(id, page, base, credentialsNow, outputDir) {
    credentialsNow = await credentials(page);
    const extra = require('./journeys-extra').handlers[id];
    const spec = mapping.journeys[id] || (extra ? {behaviorIds:[],implemented:true} : null);
    assert(spec, `unknown journey ${id}`);
    const started = Date.now();
    const reqStart = page.requests.length, consoleStart = page.console.length, exceptionStart = page.exceptions.length, responseStart = page.badResponses.length;
    const evidence = {journey:id, behaviorIds:journeyBehaviorIds(id,spec.behaviorIds,arg('f01-soak','false')==='true'), startedAt:new Date().toISOString(), dom:[], requests:[], server:{}, console:{}};
    evidence.steps=[];
    let stepRequestStart=reqStart;
    async function recordStep(name) {
        const {audit,geometry,screenshotEntry}=require('./audit');
        const environment=page.rigEnvironment||{engine:arg('engine','chromium'),layout:arg('layout','desktop')};
        const requestStartIndex=stepRequestStart,requests=page.requests.slice(stepRequestStart),phaseEnd=Date.now(),result={name,dom:await domSummary(page),requests,a11y:await audit(page),geometry:await geometry(page,{touch:environment.hasTouch===true||environment.layout.startsWith('mobile')}),performance:await require('./metrics').snapshot(page)};
        stepRequestStart=requestStartIndex+requests.length;
        const filename=path.join(outputDir,`${id}-${name.replace(/[^a-z0-9-]/gi,'_')}.png`);
        await page.screenshot(filename);result.screenshot=screenshotEntry(filename,id,environment.engine,environment.layout,name);
        const now=await credentials(page);if(now){if(id==='J-12'){
            const users=JSON.parse(fs.readFileSync(arg('people'),'utf8')).users,adult=users['adult-new']?.Id,child=users['child-pg']?.Id,bootstrap=page.nativeSessionBootstrap;
            assert(adult&&child&&String(credentialsNow?.UserId).toLowerCase()===String(adult).toLowerCase()&&String(now.UserId).toLowerCase()===String(adult).toLowerCase(),'J12 initial/restored owned adult identity differs');
            const phase={initialUserId:adult,initialTokenSha256:bootstrap?.tokenSha256,childUserId:child,serverId:bootstrap?.serverId,startAt:started,endAt:phaseEnd,actions:JSON.parse(JSON.stringify(page.nativeAuthenticationActions||[])),requests:result.requests};
            const problems=require('./j12-account-phases').errors(phase);assert(!problems.length,'J12 account phases invalid: '+JSON.stringify(problems));evidence.accountPhaseProof={...phase,requestStartIndex,requestEndIndex:requestStartIndex+result.requests.length,scope:'Actor IDs and observed action times only; request token headers are not assumed.'};
        }else if(id==='J-19'){
            const users=JSON.parse(fs.readFileSync(arg('people'),'utf8')).users,adult=users['adult-new']?.Id,admin=users.admin?.Id,bootstrap=page.nativeSessionBootstrap;
            assert(adult&&admin&&String(credentialsNow?.UserId).toLowerCase()===String(adult).toLowerCase()&&String(now.UserId).toLowerCase()===String(adult).toLowerCase(),'J19 initial/restored owned adult identity differs');
            const phase={initialUserId:adult,initialTokenSha256:bootstrap?.tokenSha256,adminUserId:admin,serverId:bootstrap?.serverId,startAt:started,endAt:phaseEnd,actions:JSON.parse(JSON.stringify(page.nativeAuthenticationActions||[])),requests:result.requests};
            const problems=require('./j19-account-phases').errors(phase);assert(!problems.length,'J19 account phases invalid: '+JSON.stringify(problems));evidence.accountPhaseProof={...phase,requestStartIndex,requestEndIndex:requestStartIndex+result.requests.length,scope:'Actor IDs and observed action times only; request token headers are not assumed.'};
        }else assertRequestIdentity(result.requests,now.UserId);result.server=await apiGet(base,now,'/Velvetfin/Settings');}
        evidence.steps.push(result);
        assert(result.a11y.passed,'Velvetfin accessibility violations or unresolved axe targets: '+JSON.stringify({owned:result.a11y.ownedViolations,classificationErrors:result.a11y.classificationErrors}));
        assert(result.geometry.passed,'Velvetfin geometry faults: '+JSON.stringify(result.geometry.faults));
    }
    Object.defineProperty(evidence,'recordStep',{value:recordStep});
    try {
        if (!spec.implemented && !extra && page.rigEnvironment?.layout!=='tv') throw new Error('explicit gap: journey is not yet implemented');
        if(page.rigEnvironment?.layout==='tv'){
            if(id==='J-16') {
                const capabilities=await require('./native-home-preview').capabilities(page);
                evidence.homePreview={schema:'native-home-preview/v1',capabilities,applicable:false,status:'not-applicable',reason:'tv-profile',samples:[]};
                evidence.libraryPreview={schema:'native-library-preview/v1',capabilities,applicable:false,status:'not-applicable',reason:'tv-profile'};
            }
            await require('./tv').run(id,page,base,evidence,recordStep);
        } else if (extra) {
            await extra(page,base,evidence);
            if(!evidence.steps.length)await recordStep('complete');
        } else if (id === 'J-01') {
            // proves: VF-0404
            const j01=require('./j01-observer'),oracle=await j01.oracle(base,credentialsNow);
            await page.waitFor(() => document.querySelector('#indexPage') && document.querySelector('.mqh-root'), {timeout:45000});
            await page.waitFor(() => document.querySelectorAll('.mqh-root .mqh-card').length > 0, {timeout:15000}).catch(()=>{});
            await page.waitFor(() => {
                const hero=document.querySelector('.mqh-hero .mqh-slide.is-active img');
                const card=document.querySelector('.mqh-root .mqh-card[data-id] img');
                const loaded=(image)=>image && image.complete && image.naturalWidth>0 && getComputedStyle(image).opacity==='1';
                return loaded(hero) && loaded(card) && hero.getBoundingClientRect().width>0 && card.getBoundingClientRect().width>0;
            }, {timeout:15000});
            const dom = await domSummary(page); evidence.dom.push(dom);
            assert(dom.roots === 1, `cold home has ${dom.roots} Velvetfin roots`);
            assert(dom.heroes === 1, `cold home has ${dom.heroes} Featured heroes`);
            assert(dom.loadedCards > 0, `cold home has no loaded media cards; requests=${JSON.stringify(page.requests.slice(reqStart).slice(-20))}`);
            const paint=await page.evaluate(()=>{
                const hero=document.querySelector('.mqh-hero .mqh-slide.is-active img');
                const card=document.querySelector('.mqh-root .mqh-card[data-id] img');
                const describe=(image)=>image?{complete:image.complete,naturalWidth:image.naturalWidth,naturalHeight:image.naturalHeight,opacity:getComputedStyle(image).opacity,box:{width:image.getBoundingClientRect().width,height:image.getBoundingClientRect().height}}:null;
                return {hero:describe(hero),card:describe(card),scrollY};
            });
            evidence.dom.push({paint});
            assert(paint.hero&&paint.hero.complete&&paint.hero.naturalWidth>0&&paint.hero.opacity==='1'&&paint.hero.box.width>0,'Featured art has not painted as fully opaque artwork');
            assert(paint.card&&paint.card.complete&&paint.card.naturalWidth>0&&paint.card.opacity==='1'&&paint.card.box.width>0,'home card art has not painted as fully opaque artwork');
            const me = await apiGet(base, credentialsNow, '/Users/Me');
            assert(me.Id === credentialsNow.UserId, 'server user identity differs from browser credentials');
            evidence.server.currentUserId = me.Id;
            evidence.j01={oracle,interactive:await j01.phase(page,oracle,()=>page.requests)};
            // The document-start proof and actual source-query multiplicity are both asserted by phase().
            // proves: VF-0479
            assert(!evidence.j01.interactive.errors.length,'J01 initial sign-in observation: '+JSON.stringify(evidence.j01.interactive.errors));
            evidence.behaviorIds=[...new Set([...evidence.behaviorIds,'VF-0479'])];
            await recordStep('home-painted');
            // The initial mount above is kept intact. Measure a separate authenticated
            // document only after the native v3 quiet barrier; login time is not a
            // navigation-start performance measurement.
            const chromium=page.rigEnvironment?.engine==='chromium',capture=chromium?await require('./performance-capture').beginCapture(page,{completeStacks:true}):null;
            try {
                const serverId=await page.evaluate(()=>window.ApiClient?.serverId?.());assert(serverId,'J01 native server identity missing');
                evidence.j01.warmup=chromium?await require('./performance-warmup').waitForWarmup(page,capture):await require('./j01-settled').wait(page,{userId:oracle.userId,serverId});
                evidence.j01.interactive=await j01.phase(page,oracle,()=>page.requests);
                assert(!evidence.j01.interactive.errors.length,'J01 settled sign-in observation: '+JSON.stringify(evidence.j01.interactive.errors));
                const start=page.requests.length;
                if(capture)await capture.armReload(evidence.j01.warmup);await page.reload();
                evidence.j01.coldReload=await j01.phase(page,oracle,()=>page.requests.slice(start));
                await sleep(500);evidence.j01.coldReload=await j01.phase(page,oracle,()=>page.requests.slice(start));
                assert((await credentials(page))?.UserId?.toLowerCase()===oracle.userId.toLowerCase(),'J01 reload changed browser actor');
                assert(!evidence.j01.coldReload.errors.length,'J01 authenticated cold reload observation: '+JSON.stringify(evidence.j01.coldReload.errors));
                evidence.j01.raw=await require('./metrics').snapshot(page);
                if(capture){evidence.j01.network=capture.snapshotAt(evidence.j01.raw);evidence.j01.network.preReloadWarmup=evidence.j01.warmup;}
                else evidence.j01.reloadSettled=await require('./j01-settled').wait(page,{userId:oracle.userId,serverId});
                const identityFile=arg('identity-file'),identity=identityFile?JSON.parse(fs.readFileSync(identityFile,'utf8')):null,tier=identity?.tier?.tier;
                const profile=tier==='small'?'small-lan':tier==='large'?'large-lan':null;
                const all=JSON.parse(fs.readFileSync(process.env.VELVETFIN_RIG_BUDGETS||path.resolve(__dirname,'../../../../tools/perf/budgets.json'),'utf8'));
                evidence.j01.artBudget={profile,limits:profile?{hero:all[profile].firstHeroMs,row:all[profile].firstRowMs}:null,applicability:profile?'LAN tier profile':'No matching guide budget; separate canonical nine-profile performance lane remains required.'};
                if(profile){const p=evidence.j01.coldReload.observation;assert(p.firstHero.at<=all[profile].firstHeroMs&&p.firstRow.at<=all[profile].firstRowMs,'J01 authenticated cold art exceeded '+profile+' budget');}
                await recordStep('authenticated-cold-reload');
            } finally {if(capture)await capture.close();}
        } else if (id === 'J-02') {
            // proves: VF-0405
            await page.waitFor(() => document.querySelector('.mqh-root'), {timeout:30000});
            await page.waitFor(() => document.querySelector('.mqh-root .mqh-card[data-id]'), {timeout:20000});
            const { before, homeHash } = await page.evaluate(() => {
                window.scrollTo(0, 500);
                return {before:scrollY, homeHash:location.hash};
            });
            const card = await page.evaluate(() => document.querySelector('.mqh-root .mqh-card[data-id]')?.getAttribute('data-id'));
            assert(card, 'home does not expose a clickable media card');
            await page.click((wanted) => Array.from(document.querySelectorAll('.mqh-root .mqh-card[data-id]')).find((x)=>x.getAttribute('data-id')===wanted), {args:[card]});
            await page.waitFor(() => document.querySelector('#itemDetailPage:not(.hide), #itemDetailPage.mq-detail-layout'), {timeout:20000});
            await recordStep('details');
            await page.evaluate(() => history.back());
            const minimumScroll = Math.max(0, before - 100);
            const returned = await page.evaluate(async (homeHash, minimumScroll, timeout) => {
                const deadline = Date.now() + timeout;
                for (;;) {
                    const roots = document.querySelectorAll('.mqh-root').length;
                    const heroes = document.querySelectorAll('.mqh-hero').length;
                    const root = document.querySelector('#indexPage:not(.hide) #homeTab:not(.hide) > .mqh-root');
                    const activeHome = !!root?.querySelector('.mqh-hero') && root.getClientRects().length > 0 && getComputedStyle(root).visibility === 'visible';
                    const after = scrollY, hash = location.hash;
                    const duplicate = roots > 1 || heroes > 1;
                    const ready = hash === homeHash && activeHome && roots === 1 && heroes === 1 && after >= minimumScroll;
                    const remaining = deadline - Date.now();
                    if (duplicate || ready || remaining <= 0) {
                        return {url:location.href, hash, activeHome, roots, heroes, after, timedOut:!duplicate && !ready};
                    }
                    await new Promise(resolve => setTimeout(resolve, Math.min(100, remaining)));
                }
            }, homeHash, minimumScroll, 20000);
            evidence.dom.push({before,...returned});
            const { hash, activeHome, roots, heroes, after } = returned;
            assert(roots <= 1 && heroes <= 1, `Back created duplicate home/hero roots: roots=${roots}, heroes=${heroes}`);
            assert(hash === homeHash && activeHome && roots === 1 && heroes === 1, `Back did not return to the visible Home: hash=${hash}, roots=${roots}, heroes=${heroes}`);
            assert(after >= minimumScroll, `home scroll not restored: before=${before}, after=${after}`);
            await recordStep('home-back');
        } else if (id === 'J-03') {
            const basePath = new URL('web/index.html#!/movies', base).toString();
            await page.navigate(basePath);
            await page.waitFor(() => document.querySelector('#moviesPage, .moviesPage, #itemsPage'), {timeout:20000});
            const favorite = await page.evaluate(() => Array.from(document.querySelectorAll('a[href]')).find((a)=>/favorites/i.test(`${a.textContent} ${a.getAttribute('aria-label')} ${a.title}`))?.getAttribute('href') || null);
            assert(favorite, 'feed header has no Favorites link');
            const beforeUrl = page.url;
            await page.click((href) => Array.from(document.querySelectorAll('a[href]')).find((a)=>a.getAttribute('href')===href && /favorites/i.test(`${a.textContent} ${a.getAttribute('aria-label')} ${a.title}`)), {args:[favorite]});
            await sleep(800);
            const after = await domSummary(page);
            assert(!/movies|itemsPage/i.test(after.url), `Favorites link stayed on feed route ${beforeUrl}`);
            evidence.dom.push({beforeUrl,favorite,after});
        } else if (id === 'J-04') {
            const current = page.url;
            await page.reload(); await page.waitFor(() => document.querySelector('.mqh-root') || document.querySelector('#itemDetailPage'), {timeout:30000});
            const dom=await domSummary(page); assert(dom.roots <= 1,'reload duplicated home root'); evidence.dom.push({current,...dom});
        } else if (id === 'J-10') {
            // proves: VF-0406
            const before = await apiGet(base, credentialsNow, '/Velvetfin/Settings');
            const preferenceBefore = await apiGet(base, credentialsNow, `/DisplayPreferences/velvetfin?userId=${credentialsNow.UserId}&client=velvetfin`);
            await page.click('.mqx-hbtn');
            await page.waitFor(() => { const panel=document.querySelector('.mqx-panel'); return panel && panel.getBoundingClientRect().width>0; }, {timeout:10000});
            const open = await page.evaluate(() => ({dialogs:document.querySelectorAll('.mqx-panel').length, visible:!!Array.from(document.querySelectorAll('.mqx-panel')).find((x)=>x.getBoundingClientRect().width>0)}));
            assert(open.dialogs === 1 && open.visible, 'Customize did not open exactly one visible dialog');
            await page.screenshot(path.join(outputDir,'J-10-customize-open.png'));
            await recordStep('customize-open');
            await page.press('Escape'); await sleep(250);
            const remaining = await page.evaluate(() => Array.from(document.querySelectorAll('.mqx-panel')).filter((x)=>x.getBoundingClientRect().width>0).length);
            assert(remaining === 0, 'Escape did not dismiss Customize');
            const after = await apiGet(base, credentialsNow, '/Velvetfin/Settings');
            assert(JSON.stringify(before) === JSON.stringify(after), 'dismissing Customize changed server settings');
            const preferenceAfter = await apiGet(base, credentialsNow, `/DisplayPreferences/velvetfin?userId=${credentialsNow.UserId}&client=velvetfin`);
            assert(JSON.stringify(preferenceBefore.CustomPrefs) === JSON.stringify(preferenceAfter.CustomPrefs), 'unchanged Customize modified server preferences');
            assert(!page.requests.slice(reqStart).some(x=>x.method==='POST'&&/DisplayPreferences\/velvetfin/.test(x.url)), 'unchanged Customize wrote preferences');
            evidence.server.settingsUnchanged = true; evidence.dom.push(open);
            await recordStep('customize-dismissed');
        } else if (id === 'J-11') {
            const people=JSON.parse(fs.readFileSync(arg('people'),'utf8')).users;
            if(arg('f01-soak','false')==='true'){
                evidence.server.hiddenLibraryProgress={trace:[]};
                evidence.hiddenLibraryProof=await require('./hidden-library-journey').f01Soak({page,base,progress:evidence.server.hiddenLibraryProgress});
                evidence.server.hiddenLibraryProof=evidence.hiddenLibraryProof;
            }else{
            evidence.server.hiddenLibraryProgress={trace:[]};evidence.hiddenLibraryProof=await require('./hidden-library-journey').run({page,base,adminPerson:people.admin,recordStep,progress:evidence.server.hiddenLibraryProgress});
            evidence.server.hiddenLibraryProof=evidence.hiddenLibraryProof;
            if(evidence.hiddenLibraryProof.settingsPolicy)evidence.behaviorIds.push('VF-0018','VF-0471');
            if(evidence.hiddenLibraryProof.settingsPolicy?.warmRestricted)evidence.behaviorIds.push('VF-0350');
            if (people['adult-new'] && credentialsNow.UserId.replace(/-/g,'').toLowerCase()===people['adult-new'].Id.replace(/-/g,'').toLowerCase() && page.rigEnvironment?.layout!=='tv') {
                const extra=require('./journeys-extra'), progress=evidence.server.hiddenLibraryProgress, auth=await fetch(new URL('Users/AuthenticateByName',base.endsWith('/')?base:base+'/'),{method:'POST',headers:{'Content-Type':'application/json',Authorization:'MediaBrowser Client="VelvetfinRig", Device="rig", DeviceId="j11-sole-source", Version="1.0"'},body:JSON.stringify({Username:people.admin.Name,Pw:people.admin.Password}),signal:AbortSignal.timeout(15000)});assert(auth.ok,'owned administrator login failed');const signed=await auth.json(),owner={UserId:signed.User?.Id,AccessToken:signed.AccessToken};
                assert(owner.UserId.replace(/-/g,'').toLowerCase()===people.admin.Id.replace(/-/g,'').toLowerCase()&&process.env.VELVETFIN_RIG_RUN&&process.env.VELVETFIN_RIG_RUNTIME_REGISTRY,'owned rig administrator or runtime missing');
                const workspace=path.resolve(process.env.VELVETFIN_WORKSPACE_ROOT||require('./playwright').ROOT),registryPath=path.resolve(process.env.VELVETFIN_RIG_RUNTIME_REGISTRY),registryBytes=fs.readFileSync(registryPath),summary=JSON.parse(fs.readFileSync(path.join(process.env.VELVETFIN_RIG_RUN,'run-summary.json'),'utf8')),registry=JSON.parse(registryBytes),web=extra.j12RuntimeWeb(workspace,registry,summary),sdkPath=path.join(web,'node_modules.@jellyfin.sdk.bundle.js'),sdk=fs.readFileSync(sdkPath,'utf8'),relative=file=>{const value=path.relative(workspace,file).split(path.sep).join('/');assert(value&&!value.startsWith('../')&&!path.isAbsolute(value),'Native source escaped workspace');return value;};
                const start=sdk.indexOf('renameVirtualFolder:');assert(start>=0,'Native rename operation missing');const contract=sdk.slice(start,start+2200);assert(contract.includes('/Library/VirtualFolders/Name')&&contract.includes('method:"POST"')&&contract.includes('.name=')&&contract.includes('.newName=')&&contract.includes('.refreshLibrary='),'Native library rename contract differs');
                const taskStart=sdk.indexOf('startTask:');assert(taskStart>=0,'Native scheduled-task start operation missing');const taskContract=sdk.slice(taskStart,taskStart+1500);assert(taskContract.includes('/ScheduledTasks/Running/{taskId}')&&taskContract.includes('method:"POST"'),'Native scheduled-task start contract differs');
                progress.soleSourceNativeSdk={runtimeRegistry:{path:relative(registryPath),sha256:crypto.createHash('sha256').update(registryBytes).digest('hex'),runtime:summary.runtime,minor:String(summary.runtimeVersion).split('.').slice(0,2).join('.')},nativeSource:{path:relative(sdkPath),sha256:crypto.createHash('sha256').update(sdk).digest('hex')}};
                // proves: VF-0328, VF-0335, VF-0336, VF-0337, VF-0338
                const sole=await require('./hidden-row-sole-source').run({page,base,user:credentialsNow,admin:owner,home:require('./hidden-library-journey').home,progress});
                evidence.behaviorIds=[...new Set([...evidence.behaviorIds,...sole.completed])];
            }
            }
        } else if (id === 'J-13') {
            // proves: VF-0408
            const first = await apiGet(base, credentialsNow, '/Users/Me');
            const saved = await page.evaluate(() => localStorage.getItem('jellyfin_credentials'));
            assert(saved && first.Id === credentialsNow.UserId, 'initial account identity missing');
            evidence.server.initialUserId=first.Id; evidence.dom.push(await domSummary(page));
            const firstPreferences=await apiGet(base,credentialsNow,`/DisplayPreferences/velvetfin?userId=${first.Id}&client=velvetfin`);
            const firstAccent=await page.evaluate(()=>getComputedStyle(document.documentElement).getPropertyValue('--mq-accent-rgb').trim());
            assertRequestIdentity(page.requests.slice(reqStart),first.Id);
            const secondName=arg('second-user'); const secondPassword=arg('second-password');
            assert(secondName && secondPassword, 'J-13 needs --second-user and --second-password');
            await logout(page);
            const secondRequestStart=page.requests.length;
            stepRequestStart=secondRequestStart;
            await signIn(page, base, secondName, secondPassword);
            const secondCredentials=await credentials(page); const second=await apiGet(base,secondCredentials,'/Users/Me');
            assert(second.Id !== first.Id, 'second person did not get a distinct server identity');
            const secondSnapshot=await domSummary(page);
            assert(secondSnapshot.roots===1, 'account switch left a duplicate or stale home root');
            const secondPreferences=await apiGet(base,secondCredentials,`/DisplayPreferences/velvetfin?userId=${second.Id}&client=velvetfin`);
            const secondLook=JSON.parse(secondPreferences.CustomPrefs.look||'null');
            assert(secondLook&&secondLook.accent,'fixture B must carry a distinct saved look');
            const expectedAccent=[1,3,5].map(index=>parseInt(secondLook.accent.slice(index,index+2),16)).join(' ');
            const secondAccent=await page.evaluate(()=>getComputedStyle(document.documentElement).getPropertyValue('--mq-accent-rgb').trim());
            assert(secondAccent===expectedAccent&&secondAccent!==firstAccent,'B boot did not paint its own saved accent');
            assert(secondPreferences.CustomPrefs.rowsOff!==firstPreferences.CustomPrefs.rowsOff,'fixture feed preferences are not distinct');
            const hiddenRows=(secondPreferences.CustomPrefs.rowsOff||'').split(',').filter(Boolean);
            assert(await page.evaluate(keys=>keys.every(key=>!document.querySelector('.mqh-row[data-row="'+key+'"]')),hiddenRows),'B rendered its personally disabled feed');
            // proves: VF-0340
            const cache = await page.evaluate(() => {
                const client = window.ApiClient, prefs = window.Velvetfin.prefs;
                const actor = client.getCurrentUserId(), serverId = client.serverId();
                const key = 'velvetfin:prefs:server:' + encodeURIComponent(serverId) + ':' + encodeURIComponent(actor);
                const stored = JSON.parse(localStorage.getItem(key));
                const choices = values => values && {rowsOff:values.rowsOff, look:{accent:values.look?.accent}};
                return {actor, serverId, loadedFor:prefs.loadedFor, active:choices(prefs.values),
                    stored:stored && {version:stored.version, serverId:stored.serverId, userId:stored.userId, values:choices(stored.values)}};
            });
            verifyAccountPreferenceCache(cache, second.Id, secondPreferences);
            evidence.server.secondAccountCache = cache;
            evidence.behaviorIds.push('VF-0340');
            assertRequestIdentity(page.requests.slice(secondRequestStart),second.Id);
            evidence.server.secondUserId=second.Id; evidence.dom.push(secondSnapshot);
            await recordStep('account-b');
            await logout(page);
            const restoredRequestStart=page.requests.length;
            stepRequestStart=restoredRequestStart;
            await signIn(page, base, arg('user'), arg('password'));
            const restored=await credentials(page); const restoredMe=await apiGet(base,restored,'/Users/Me');
            assert(restoredMe.Id===first.Id,'switching back did not restore the first user');
            const restoredPreferences=await apiGet(base,restored,`/DisplayPreferences/velvetfin?userId=${first.Id}&client=velvetfin`);
            const restoredAccent=await page.evaluate(()=>getComputedStyle(document.documentElement).getPropertyValue('--mq-accent-rgb').trim());
            // proves: VF-0389 -- different persisted colors/feeds survive Aâ†’Bâ†’A in one real client.
            assert(restoredAccent===firstAccent&&JSON.stringify(restoredPreferences.CustomPrefs)===JSON.stringify(firstPreferences.CustomPrefs),'A look/feed preferences were not restored after switching back');
            evidence.behaviorIds=[...new Set([...evidence.behaviorIds,'VF-0389'])];
            evidence.server.savedLooks={first:firstAccent,second:secondAccent,restored:restoredAccent,secondRowsOff:secondPreferences.CustomPrefs.rowsOff};
            assertRequestIdentity(page.requests.slice(restoredRequestStart),first.Id);
            evidence.server.restoredUserId=restoredMe.Id;
            await recordStep('account-a-restored');
        }
        await page.captureInitiators();
        if(['J-18','J-27'].includes(id)&&page.sessionDiagnostics){const snapshot=await page.sessionDiagnostics.finish();Object.assign(evidence,snapshot);evidence.environment=page.rigEnvironment;evidence.nativeHlsEvidence.productionIdentity=page.nativeHlsProductionIdentity;evidence.nativeHlsQualificationDiagnostic=require('./native-hls-assemble').assemble(evidence,process.env.VELVETFIN_RUNTIME_VERSION);const qualified=require('./native-hls-qualification').qualification(evidence,process.env.VELVETFIN_RUNTIME_VERSION);if(qualified){evidence.knownNativeHls={consoleIndex:qualified.consoleIndex,kind:'known-native-nonfatal-hls',sourceReferences:qualified.sourceReferences};if(qualified.startupStall)evidence.knownNativeHls.startupStall=qualified.startupStall;}}
        const authQualification=page.sessionDiagnostics?.qualify?await page.sessionDiagnostics.qualify():null;checkConsole(page, {console:consoleStart,exceptions:exceptionStart,responses:responseStart,nativeHlsObservation:evidence,runtimeVersion:process.env.VELVETFIN_RUNTIME_VERSION,authQualification});
        evidence.assertions=[];
        if(evidence.steps.length&&evidence.steps.every(s=>s.dom&&s.geometry?.passed&&s.a11y?.passed))evidence.assertions.push('visible');
        if(evidence.steps.length&&evidence.steps.every(s=>Array.isArray(s.requests)))evidence.assertions.push('requests');
        if(evidence.steps.length&&evidence.steps.every(s=>s.server&&typeof s.server==='object'))evidence.assertions.push('state');
        evidence.assertions.push('console');
        evidence.status='pass';
    } catch (error) { evidence.status='fail'; evidence.error=String(error && error.message || error); }
    evidence.durationMs=Date.now()-started;
    evidence.requests=page.requests.slice(reqStart);
    evidence.console={entries:page.console.slice(consoleStart),exceptions:page.exceptions.slice(exceptionStart),badResponses:page.badResponses.slice(responseStart)};
    evidence.nativeLogoutWindows=page.expectedNativeWindows||[];
    evidence.expectedNetworkWindows=page.expectedNetworkWindows||[];
    evidence.requestInitiators=page.nativeTraffic||[];
    const safeId=id.replace(/[^A-Za-z0-9-]/g,'_');
    try { await page.screenshot(path.join(outputDir, `${safeId}.png`)); evidence.screenshot=`${safeId}.png`; } catch (_) { }
    return evidence;
}

// Select the actor before runOne starts its request/identity bookkeeping.
// J28 visits real administrator routes; following ordinary journeys return to
// their original fixture actor instead of inheriting the administrator session.
async function runSelected(selected,page,base,user,password,people,out,actions={signIn,logout,credentials,runOne}) {
    const ordinary=Object.values(people||{}).find(person=>person.Name===user)||{Name:user,Password:password};
    const admin=people?.admin;
    if(selected.includes('J-28')){
        assert(admin?.Id&&admin.Name&&typeof admin.Password==='string','J28 owned admin fixture missing');
        if(selected.some(id=>id!=='J-28'))assert(ordinary.Id,'J28 mixed journeys require the original owned actor');
    }
    const results=[];let active=null;
    for(const id of selected){
        const person=id==='J-28'?admin:ordinary;
        let current=active?await actions.credentials(page):null;
        const normalize=value=>String(value||'').replace(/-/g,'').toLowerCase();
        if(active!==person||!current||(person.Id&&normalize(current.UserId)!==normalize(person.Id))){
            if(current)await actions.logout(page);
            await actions.signIn(page,base,person.Name,person.Password,person.Id);
            current=await actions.credentials(page);active=person;
        }
        assert(current?.AccessToken&&current.UserId,'Jellyfin login completed but no token is stored');
        if(person.Id)assert(normalize(current.UserId)===normalize(person.Id),'Journey fixture actor differs before '+id);
        results.push(await actions.runOne(id,page,base,current,out));
    }
    return results;
}

async function main() {
    const base=arg('base'); const user=arg('user'); const password=arg('password');
    const out=path.resolve(arg('output','.test-results/rig-journeys')); const chromePath=arg('chrome',process.env.CHROME_PATH||'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe');
    if(!base||!user||!password) throw new Error('usage: node run.js --base URL --user USER --password PASSWORD [--journeys J-01,J-02] [--output DIR]');
    fs.mkdirSync(out,{recursive:true});
    const selected=(arg('journeys','J-01,J-02,J-03,J-04,J-05,J-06,J-07,J-08,J-09,J-10,J-11,J-12,J-13')).split(',').map((x)=>x.trim());
    const engine=arg('engine','chromium'),layout=arg('layout','desktop');
    let results=[]; const browser=await launch({engine,layout,base,pidFile:arg('pid-file')});
    try { const page=await browser.newPage();
        if(selected.includes('J-01'))await page.context.addInitScript(require('./j01-observer').install);
        const people=selected.includes('J-28')?JSON.parse(fs.readFileSync(arg('people'),'utf8')).users:null;
        results=await runSelected(selected,page,base,user,password,people,out);
        const receipt={format:1,createdAt:new Date().toISOString(),base,selected,results,
            environment:{engine,layout,blockedExternalRequests:browser.blocked},
            passed:results.length===selected.length&&results.every((x)=>x.status==='pass'),behaviorIds:[...new Set(results.filter(x=>x.status==='pass').flatMap((x)=>x.behaviorIds))]};
        fs.writeFileSync(path.join(out,'journey-receipt.json'),JSON.stringify(receipt,null,2)+'\n');
        console.log(JSON.stringify({passed:receipt.passed,results:results.map(({journey,status,error,durationMs})=>({journey,status,error,durationMs})),receipt:path.join(out,'journey-receipt.json')}));
        process.exitCode=receipt.passed?0:1;
    } finally { await browser.close(); }
}
async function logout(page, {nativeOnly=false,base,expectedUserId}={}) {
    if(nativeOnly&&base&&expectedUserId){
        const home=new URL('web/#/home',base.replace(/\/$/,'')+'/');
        const view=await page.evaluate(()=>({url:location.href,timeOrigin:performance.timeOrigin}));
        const route=new URL(view.url);
        // Browser history can revisit the native login form with the session still active.
        if(route.origin===home.origin&&[home.pathname,home.pathname+'index.html'].includes(route.pathname)&&/^#\/login(?:\?|$)/.test(route.hash)){
            const readiness=await page.waitFor((entry,userId)=>{
                if(location.href!==entry.url||performance.timeOrigin!==entry.timeOrigin)return 'document changed';
                const activeUser=window.ApiClient?.getCurrentUserId?.();
                if(activeUser&&activeUser.toLowerCase()!==userId)return 'actor changed';
                const loginVisible=[...document.querySelectorAll('#loginPage #txtManualName, #loginPage .btnManual')]
                    .some(element=>element.getClientRects().length>0&&getComputedStyle(element).visibility==='visible');
                return activeUser&&loginVisible?'ready':false;
            },{timeout:5000},view,expectedUserId.toLowerCase());
            assert(readiness==='ready','Native login history changed before the outgoing account was ready');
            await page.navigate(home.href);
        }
    }
    // Use Jellyfin's own UI so its SDK, socket and account events are torn down
    // in the same order as a person's sign-out. Invalidating ApiClient's token
    // alone leaves the native in-memory session alive during pending requests.
    const window={start:Date.now(),end:Infinity,reason:'Real Jellyfin native Sign Out invalidates its token while native System/Info, UserViews and SyncPlay requests may still be in flight. Only captured native initiators without Velvetfin stack frames are expected 401s.'};
    (page.expectedNativeWindows||=([])).push(window);
    const before=await credentials(page).catch(()=>null),nativeBefore=typeof page.evaluate==='function'?await page.evaluate(()=>({uid:window.ApiClient?.getCurrentUserId?.(),serverId:window.ApiClient?.serverId?.()})).catch(()=>null):null,action={kind:'sign-out',start:window.start,completed:false,userId:before?.UserId,nativeBefore,tokenSha256:before?.AccessToken?crypto.createHash('sha256').update(before.AccessToken).digest('hex'):null};(page.nativeAuthenticationActions||=[]).push(action);
    try {
    let revocationProbe;
    if(page.nativeAuthEvidenceEnabled&&before?.AccessToken&&before?.UserId){try{revocationProbe=await require('./native-probe-auth').nativeHeaders(page,before.AccessToken);const url=new URL('Users/'+before.UserId,revocationProbe.base+'/').href,startedAt=Date.now(),response=await fetch(url,{headers:revocationProbe.headers,signal:AbortSignal.timeout(10000)}),bytes=Buffer.from(await response.arrayBuffer()),digest=crypto.createHash('sha256').update(bytes).digest('hex');let userId;try{userId=JSON.parse(bytes.toString('utf8')).Id;}catch{}assert(page.nativeAuthArtifactOutput,'native pre-revocation artifact directory missing');const name='native-auth-pre-revocation-'+crypto.randomUUID()+'.bin';fs.writeFileSync(path.join(page.nativeAuthArtifactOutput,name),bytes,{flag:'wx'});action.preRevocationControl={method:'GET',url,userId,tokenSha256:revocationProbe.tokenSha256,deviceIdSha256:revocationProbe.deviceIdSha256,headerSha256:revocationProbe.headerSha256,startedAt,completedAt:Date.now(),status:response.status,sha256:digest,byteLength:bytes.length,bodyArtifact:{path:name,sha256:digest,byteLength:bytes.length}};}catch(error){action.preRevocationControl={error:String(error)};}}
    const userMenu=page.raw.locator('.headerUserButton:visible,button[aria-controls="app-user-menu"]:visible').last();
    await userMenu.waitFor({state:'visible',timeout:15000});
    await userMenu.click();
    const signOut=page.raw.locator('.btnLogout:visible,[role=menuitem]:visible').filter({hasText:/sign out|\u062a\u0633\u062c\u064a\u0644 \u0627\u0644\u062e\u0631\u0648\u062c|\u30b5\u30a4\u30f3\u30a2\u30a6\u30c8|abmelden/i}).last();
    await signOut.waitFor({state:'visible',timeout:10000});
    await signOut.click();
    if(nativeOnly){
        await page.waitFor(()=>{let signed;try{signed=JSON.parse(localStorage.getItem('jellyfin_credentials')||'{}').Servers?.some(server=>server.AccessToken);}catch{}return !signed&&Array.from(document.querySelectorAll('#txtManualName,.btnManual')).some(node=>node.getBoundingClientRect().width>0);},{timeout:15000});
        (page.nativeLogoutEvidence||=[]).push(await page.evaluate(()=>({at:Date.now(),url:location.href,roots:document.querySelectorAll('.mqh-root').length,customize:document.querySelectorAll('.mqx-hbtn').length})));
    }else await page.waitFor(()=>!document.querySelector('.mqh-root')&&!document.querySelector('.mqx-hbtn'),{timeout:15000});
    await sleep(350);
    await page.captureInitiators();
    if(page.nativeAuthEvidenceEnabled&&before?.AccessToken&&before?.UserId){
        const logoutRequest=(page.requests||[]).filter(row=>row.method==='POST'&&/\/Sessions\/Logout$/i.test(new URL(row.url).pathname)).at(-1);
        if(logoutRequest&&revocationProbe){const url=new URL(logoutRequest.url);assert(['127.0.0.1','localhost','[::1]'].includes(url.hostname)&&['http:','https:'].includes(url.protocol),'Native revocation control is limited to the owned loopback');url.pathname=url.pathname.replace(/Sessions\/Logout$/i,'Users/'+before.UserId);url.search='';const startedAt=Date.now();try{const response=await fetch(url,{headers:revocationProbe.headers,signal:AbortSignal.timeout(10000)}),bytes=Buffer.from(await response.arrayBuffer());action.revocationControl={method:'GET',url:url.href,userId:before.UserId,tokenSha256:revocationProbe.tokenSha256,deviceIdSha256:revocationProbe.deviceIdSha256,headerSha256:revocationProbe.headerSha256,startedAt,completedAt:Date.now(),status:response.status,bodySha256:crypto.createHash('sha256').update(bytes).digest('hex')};}catch(error){action.revocationControl={method:'GET',url:url.href,userId:before.UserId,tokenSha256:action.tokenSha256,startedAt,completedAt:Date.now(),error:String(error)};}}
    }
    const after=await credentials(page).catch(()=>null);action.completed=true;action.completedAt=Date.now();action.remainingUserId=after?.UserId||null;action.remainingTokenSha256=after?.AccessToken?crypto.createHash('sha256').update(after.AccessToken).digest('hex'):null;
    window.end=action.completedAt+1000;
    } finally {
        if (!Number.isFinite(window.end)) window.end=Date.now();
    }
}
module.exports={journeyBehaviorIds,runSelected,signIn,credentials,domSummary,apiGet,checkConsole,expectedNative,runOne,logout,verifyAccountPreferenceCache};
if(require.main===module)main().catch((error)=>{console.error(error.stack||error);process.exitCode=1;});

// Run with: node --test tests/unit/check_details.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

class Element {
    constructor(tag = 'div') {
        this.tagName = tag;
        this.nodeType = 1;
        this.attrs = {};
        this.children = [];
        Object.defineProperty(this.children, 'item', {
            value: index => this.children.filter(child => child instanceof Element)[index] ?? null
        });
        this.style = {setProperty(name,value) {this[name]=value;},removeProperty(name){delete this[name];}};
        this.offsetHeight = 350;
        this.isConnected = true;
        this.listeners = new Map();
        this.inert = false;
    }
    set className(value) { this.attrs.class = value; }
    get className() { return this.attrs.class || ''; }
    get classList() {
        const self = this;
        const values = () => new Set(self.className.split(' ').filter(Boolean));
        return {
            contains(name) { return values().has(name); },
            add(...names) { const set = values(); names.forEach(n => set.add(n)); self.className = [...set].join(' '); },
            remove(...names) { const set = values(); names.forEach(n => set.delete(n)); self.className = [...set].join(' '); },
            toggle(name, on) { if (on) this.add(name); else this.remove(name); }
        };
    }
    setAttribute(name, value) { this.attrs[name] = String(value); }
    getAttribute(name) { return this.attrs[name] ?? null; }
    removeAttribute(name) { delete this.attrs[name]; }
    get localName() { return this.tagName; }
    get firstElementChild() { return this.children.item(0); }
    get parentNode() { return this.parentElement || null; }
    get nextSibling() { return this.parentNode?.children[this.parentNode.children.indexOf(this) + 1] || null; }
    get nextElementSibling() { return this.nextSibling; }
    append(...children) { for (const c of children) { if (c && typeof c === 'object') { if (c instanceof Element) c.remove(); c.parentElement = this; if (!c.ownerDocument) c.ownerDocument = this.ownerDocument; } this.children.push(c); } }
    replaceChildren(...children) {
        for (const child of this.children) {
            if (child && typeof child === 'object') child.parentElement = null;
        }
        this.children.length = 0;
        this.text = '';
        this.append(...children);
    }
    replaceWith(replacement) {
        if (!this.parentElement || replacement === this) return;
        this.parentElement.insertBefore(replacement, this);
        this.remove();
    }
    prepend(child) { this.insertBefore(child, this.children[0] || null); }
    insertBefore(child, anchor) {
        if (child === anchor) return;
        if (child instanceof Element) child.remove();
        const index = anchor ? this.children.indexOf(anchor) : this.children.length;
        assert(index >= 0, 'Sibling anchor must belong to this parent');
        child.parentElement = this;
        if (!child.ownerDocument) child.ownerDocument = this.ownerDocument;
        this.children.splice(index, 0, child);
    }
    remove() {
        if (this.parentNode) this.parentNode.children.splice(this.parentNode.children.indexOf(this), 1);
        this.parentElement = null;
    }
    addEventListener(type, fn) {
        if (!this.listeners.has(type)) this.listeners.set(type, new Set());
        this.listeners.get(type).add(fn);
    }
    removeEventListener(type, fn) { this.listeners.get(type)?.delete(fn); }
    emit(type, options = {}) {
        const event = { target: this, preventDefault() { this.prevented = true; }, stopPropagation() {}, ...options };
        for (const fn of [...(this.listeners.get(type) || [])]) fn(event);
        return event;
    }
    focus() { if (this.ownerDocument) this.ownerDocument.activeElement = this; }
    contains(node) { for (let n = node; n; n = n.parentNode) if (n === this) return true; return false; }
    querySelector(selector) {
        return this.querySelectorAll(selector)[0] || null;
    }
    querySelectorAll(selector) { return descendants(this).slice(1).filter(n => selector.startsWith('.') ? n.classList.contains(selector.slice(1)) : selector === '[data-src]' ? n.getAttribute('data-src') !== null : n.getAttribute('id') === selector.slice(1)); }
    set innerHTML(markup) { this.firstChild = new Element('svg'); this.firstChild.markup = markup; }
    set textContent(text) { this.replaceChildren(); this.text = text; }
    get textContent() { return this.text || this.children.map(c => c instanceof Element ? c.textContent : (typeof c === 'string' ? c : c.text || '')).join(''); }
    closest(selector) { return selector.startsWith('.') && this.classList.contains(selector.slice(1)) ? this : this.parentElement?.closest(selector); }
    getBoundingClientRect() { return {left:100,top:160,width:240,height:135,right:340,bottom:295}; }
}

function descendants(node) { return [node, ...node.children.filter(n => n instanceof Element).flatMap(descendants)]; }

let preparedRuntime;
function fixtureRuntime(sourcePath) {
    const source = require('./instrument.cjs').instrument(fs.readFileSync(sourcePath, 'utf8'), sourcePath);
    if (preparedRuntime?.sourcePath !== sourcePath || preparedRuntime.source !== source) {
        const exports = '\nwindow.check = { Details, Items, Pop, Data, Prefs, LibraryHover, Customize, Visibility, PrivateSettings, Look, Services, Home, Browse, BROWSE, Lazy, Hero, LogoTone, buildCard, cardsFor, fillRow, skeletonRow, buildRow, releaseTracks, sortItems, shuffle, uniqueBy, norm, duration, progress, remaining, episodeLabel, landscapeArt, backdropUrl, posterUrl, logoUrl, newEpisodesTag };';
        const prepared = require('./source-fixture.cjs').injectRuntimeExports(source, exports, {truncate:true});
        preparedRuntime = { sourcePath, source, script: new vm.Script(prepared, {filename:sourcePath}) };
    }
    return preparedRuntime.script;
}
const preparedChunks = new Map();
function fixtureChunk(sourcePath) {
    const source = require('./instrument.cjs').instrument(fs.readFileSync(sourcePath, 'utf8'), sourcePath);
    const cached = preparedChunks.get(sourcePath);
    if (!cached || cached.source !== source) {
        preparedChunks.set(sourcePath, { source, script: new vm.Script(source, {filename:sourcePath}) });
    }
    return preparedChunks.get(sourcePath).script;
}

function setup(options={}) {
    let uid = 'user';
    let request = async () => null;
    let calls = 0;
    let nativeDialog = null;
    let updateRequest = async () => ({});
    const updates = [];
    const frames = [];
    const observers = [];
    const location = {pathname:'/web/index.html',search:'',hash:'#/movies?topParentId=library'};
    const client = {
        serverId: () => 'server',
        getCurrentUserId: () => uid,
        getUrl: path => path,
        getItem(...args) { calls++; return request(...args); }
    };
    for (const method of ['markPlayed','markUnplayed','ajax']) client[method] = (...args) => {updates.push({method,args});return updateRequest(method,...args);};
    const page = new Element();
    page.setAttribute('id', 'itemDetailPage');
    const document = Object.assign(new Element('document'), { documentElement: new Element('html'), getElementById: () => null,
        createElement: tag => Object.assign(new Element(tag), {ownerDocument:document}),
        createElementNS: (namespaceURI, tag) => Object.assign(new Element(tag), {ownerDocument:document,namespaceURI}),
        createTextNode: text => ({ text }),
        querySelectorAll: selector => selector === '#itemDetailPage' ? [page] : [],
        querySelector: () => nativeDialog });
    page.ownerDocument = document;
    document.body = new Element('body');
    const scheduleTimeout = (...args) => { const timer = setTimeout(...args); timer.unref(); return timer; };
    const context = vm.createContext({
        console: {...console, warn() {}}, URLSearchParams, AbortController, Node: Element, setTimeout: scheduleTimeout, clearTimeout, location,
        getComputedStyle:element=>({getPropertyValue:()=> '24',...element._computed}),
        requestAnimationFrame: fn => frames.push(fn),
        MutationObserver: class { constructor(fn) { this.fn = fn; observers.push(this); } observe() { this.active = true; } disconnect() { this.active = false; } },
        window: { innerWidth: 1440, innerHeight:900, addEventListener() {}, matchMedia: () => ({ matches: false }), ApiClient: client,
            setTimeout: scheduleTimeout, clearTimeout },
        document
    });
    const sourcePath = require('./test_assets.cjs').assetPath('velvetfin.js', __filename);
    const detailsPath = require('./test_assets.cjs').assetPath('details.js', __filename);
    const repairsPath = require('./test_assets.cjs').assetPath('repairs.js', __filename);
    const browsePath = require('./test_assets.cjs').assetPath('browse.js', __filename);
    const servicesPath = require('./test_assets.cjs').assetPath('services.js', __filename);
    const previewPath = require('./test_assets.cjs').assetPath('preview.js', __filename);
    const sidebarPath = require('./test_assets.cjs').assetPath('sidebar.js', __filename);
    fixtureChunk(detailsPath).runInContext(context);
    fixtureChunk(repairsPath).runInContext(context);
    fixtureChunk(browsePath).runInContext(context);
    fixtureChunk(servicesPath).runInContext(context);
    fixtureChunk(previewPath).runInContext(context);
    fixtureChunk(sidebarPath).runInContext(context);
    fixtureRuntime(sourcePath).runInContext(context);
    context.window.check.PrivateSettings.defaultHidden = [];
    context.window.check.Prefs.unconfirmed = false;
    // These fragments begin with explicitly known, actor-owned fixture defaults.
    context.window.check.Prefs.values = context.window.check.Prefs.blank();
    context.window.check.Prefs.loadedScope = context.window.check.Prefs.scope();
    context.window.check.Prefs.loadedFor = context.window.check.Prefs.loadedScope.uid;
    context.window.check.Prefs.themeScope = context.window.check.Prefs.loadedScope;
    context.window.check.PrivateSettings.loadedScope = context.window.check.Prefs.scope();
    require('./instrument.cjs').collect(context);
    const { Details, Items, Pop, Data, Prefs, LibraryHover, Customize } = context.window.check;
    if(options.stubNextUp!==false)Data.nextUpFor = async () => ({ Id: 'next-episode', Type: 'Episode' });
    return { ...context.window.check, context, window:context.window, client, Prefs, LibraryHover, Customize, frames, document, page, location,
        nativeDispatcher(deps) {vm.runInContext(require('./native_dispatch.cjs').browserBundle(),context);return context.VelvetfinNativeTest.create(deps);},
        nativeMenu(deps) {vm.runInContext(require('./native_dispatch.cjs').browserBundle(),context);return context.VelvetfinNativeTest.createMenu({...deps,itemHelper:context.VelvetfinNativeTest.createItemHelper(deps)});},
        setRequest(fn) { request = fn; }, setUpdateRequest(fn) {updateRequest=fn;}, updates,
        switchUser() { uid = 'other-user'; },
        showNativeDialog(value) { nativeDialog = value ? new Element() : null; },
        flushMutations() { observers.filter(o => o.active).forEach(o => o.fn([])); },
        observers,
        calls: () => calls };
}

function within(promise, ms, message) {
    let timer;
    return Promise.race([
        Promise.resolve(promise),
        new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error(`${message} (timed out after ${ms} ms)`)), ms);
        })
    ]).finally(() => clearTimeout(timer));
}

module.exports={setup,Element,descendants,within};


